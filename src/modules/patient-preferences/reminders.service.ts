import { InjectQueue } from '@nestjs/bullmq';
import { Inject, Injectable, type OnApplicationBootstrap } from '@nestjs/common';
import type { Queue } from 'bullmq';
import { and, eq, gt, isNull, lte, or } from 'drizzle-orm';
import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';

import { DRIZZLE, type Database } from '../../db/client';
import { appointments, availabilitySlots, careVisits, sentReminders, testOrders } from '../../db/schema';
import { QUEUE_NAMES } from '../../queue/queue.module';
import { PatientNotificationsService, notificationWhen } from '../patient-notifications/patient-notifications.service';
import { PatientEmailService } from './patient-email.service';
import type { VisitKind } from './patient-email.templates';

const SWEEP_EVERY_MS = 15 * 60 * 1000;
/** Visits starting within this window are reminded, so most reminders arrive about a day before */
const REMIND_WITHIN_MS = 24 * 60 * 60 * 1000;
/** Too close to the start for a reminder to help */
const SKIP_WITHIN_MS = 30 * 60 * 1000;

const VISIT_NAMES: Record<VisitKind, string> = {
  gp_appointment: 'GP appointment',
  wellbeing_session: 'wellbeing session',
  care_visit: 'care visit',
  health_check: 'health check appointment',
};

interface UpcomingVisit {
  key: string;
  patientId: string;
  kind: VisitKind;
  startsAt: Date;
  path: string;
  /** Where the in-app reminder's button leads (see `patient_notifications.action_target`) */
  target: { actionTarget: string; actionRef: string | null };
  /** A health check is only emailed when the patient chose email; everything else always is */
  sendEmail: boolean;
}

/**
 * Reminds patients before each GP appointment, wellbeing session, care visit and booked health check,
 * in their notifications and by email, if they leave appointment reminders on. A scheduled job on the
 * reminders queue runs the sweep every 15 minutes; one scheduler id means restarts and extra instances
 * never add a second one. Registered in PatientNotificationsModule, which can reach both channels.
 */
@Injectable()
export class RemindersService implements OnApplicationBootstrap {
  constructor(
    @Inject(DRIZZLE) private readonly db: Database,
    @InjectQueue(QUEUE_NAMES.REMINDERS) private readonly queue: Queue,
    private readonly emails: PatientEmailService,
    private readonly notifications: PatientNotificationsService,
    @InjectPinoLogger(RemindersService.name) private readonly logger: PinoLogger,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    try {
      await this.queue.upsertJobScheduler('visit-reminders', { every: SWEEP_EVERY_MS }, { name: 'sweep', opts: { removeOnComplete: 100, removeOnFail: 100 } });
    } catch (error) {
      // Without Redis there's no sweep, but the API itself must still start
      this.logger.error({ err: error }, 'Could not schedule visit reminders');
    }
  }

  /** Sends any reminders now due; returns how many visits were reminded */
  async sweep(now = new Date()): Promise<number> {
    const from = new Date(now.getTime() + SKIP_WITHIN_MS);
    const to = new Date(now.getTime() + REMIND_WITHIN_MS);
    let sent = 0;
    for (const visit of await this.upcomingVisits(from, to)) {
      // Claiming the key first means a visit is reminded at most once, even if two sweeps overlap
      const [claimed] = await this.db
        .insert(sentReminders)
        .values({ eventKey: visit.key, patientId: visit.patientId })
        .onConflictDoNothing()
        .returning({ key: sentReminders.eventKey });
      if (!claimed) continue;

      // Never names the test or the reason for the visit: notifications can show on a shared screen
      const { day, when } = notificationWhen(visit.startsAt);
      await this.notifications.notify({
        patientId: visit.patientId,
        kind: 'reminder',
        category: 'appointmentReminders',
        body: `Reminder: your ${VISIT_NAMES[visit.kind]} is on ${when}.`,
        highlights: [day],
        actionLabel: 'View details',
        ...visit.target,
      });
      if (visit.sendEmail) {
        await this.emails.send(visit.patientId, {
          template: 'patient.appointment_reminder',
          data: { kind: visit.kind, startsAt: visit.startsAt.toISOString(), path: visit.path },
        });
      }
      sent += 1;
    }
    return sent;
  }

  private async upcomingVisits(from: Date, to: Date): Promise<UpcomingVisit[]> {
    const [bookings, visits, checks] = await Promise.all([
      this.db
        .select({ id: appointments.id, patientId: appointments.patientId, serviceCategory: appointments.serviceCategory, startsAt: availabilitySlots.startsAt })
        .from(appointments)
        .innerJoin(availabilitySlots, eq(appointments.availabilitySlotId, availabilitySlots.id))
        .where(and(eq(appointments.status, 'confirmed'), gt(availabilitySlots.startsAt, from), lte(availabilitySlots.startsAt, to))),
      this.db
        .select({ id: careVisits.id, patientId: careVisits.patientId, startsAt: careVisits.scheduledStartsAt })
        .from(careVisits)
        .where(and(eq(careVisits.status, 'scheduled'), gt(careVisits.scheduledStartsAt, from), lte(careVisits.scheduledStartsAt, to))),
      this.db
        .select({
          id: testOrders.id,
          patientId: testOrders.patientId,
          startsAt: testOrders.appointmentAt,
          notificationPreference: testOrders.notificationPreference,
        })
        .from(testOrders)
        .where(
          and(
            eq(testOrders.status, 'appointment_arranged'),
            gt(testOrders.appointmentAt, from),
            lte(testOrders.appointmentAt, to),
            // A self-pay check only counts once paid; staff-arranged checks have no payment
            or(isNull(testOrders.paymentStatus), eq(testOrders.paymentStatus, 'paid')),
          ),
        ),
    ]);

    const key = (kind: string, id: string, startsAt: Date) => `${kind}:${id}:${startsAt.toISOString()}`;
    return [
      ...bookings.map((row): UpcomingVisit => {
        const wellbeing = row.serviceCategory === 'wellbeing';
        return {
          key: key('appointment', row.id, row.startsAt),
          patientId: row.patientId,
          kind: wellbeing ? 'wellbeing_session' : 'gp_appointment',
          startsAt: row.startsAt,
          path: wellbeing ? `/portal/services/wellbeing/sessions/${row.id}` : `/portal/appointments/${row.id}`,
          target: { actionTarget: wellbeing ? 'wellbeing_session' : 'booking', actionRef: row.id },
          sendEmail: true,
        };
      }),
      ...visits.map((row): UpcomingVisit => ({
        key: key('care_visit', row.id, row.startsAt),
        patientId: row.patientId,
        kind: 'care_visit',
        startsAt: row.startsAt,
        path: `/portal/services/care/visits/${row.id}`,
        target: { actionTarget: 'care_visits', actionRef: null },
        sendEmail: true,
      })),
      ...checks
        .filter((row): row is typeof row & { startsAt: Date } => row.startsAt !== null)
        .map((row): UpcomingVisit => ({
          key: key('test_order', row.id, row.startsAt),
          patientId: row.patientId,
          kind: 'health_check',
          startsAt: row.startsAt,
          path: `/portal/services/tests/my-tests/${row.id}`,
          target: { actionTarget: 'test', actionRef: row.id },
          // Patients choose how they hear about a test, for discretion: the in-app reminder is discreet, email only if chosen
          sendEmail: row.notificationPreference === 'email',
        })),
    ];
  }
}
