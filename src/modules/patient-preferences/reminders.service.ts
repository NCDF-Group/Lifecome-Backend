import { InjectQueue } from '@nestjs/bullmq';
import { Inject, Injectable, type OnApplicationBootstrap } from '@nestjs/common';
import type { Queue } from 'bullmq';
import { and, eq, gt, isNull, lte, or } from 'drizzle-orm';
import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';

import { DRIZZLE, type Database } from '../../db/client';
import { appointments, availabilitySlots, careVisits, sentReminders, testOrders } from '../../db/schema';
import { QUEUE_NAMES } from '../../queue/queue.module';
import { PatientEmailService } from './patient-email.service';
import type { VisitKind } from './patient-email.templates';

const SWEEP_EVERY_MS = 15 * 60 * 1000;
/** Visits starting within this window are reminded, so most reminders arrive about a day before */
const REMIND_WITHIN_MS = 24 * 60 * 60 * 1000;
/** Too close to the start for a reminder to help */
const SKIP_WITHIN_MS = 30 * 60 * 1000;

interface UpcomingVisit {
  key: string;
  patientId: string;
  kind: VisitKind;
  startsAt: Date;
  path: string;
}

/**
 * Emails a reminder before each GP appointment, wellbeing session, care visit and booked health check,
 * for patients who leave appointment reminders on. A scheduled job on the reminders queue runs the sweep
 * every 15 minutes; one scheduler id means restarts and extra instances never add a second one.
 */
@Injectable()
export class RemindersService implements OnApplicationBootstrap {
  constructor(
    @Inject(DRIZZLE) private readonly db: Database,
    @InjectQueue(QUEUE_NAMES.REMINDERS) private readonly queue: Queue,
    private readonly emails: PatientEmailService,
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

  /** Sends any reminders now due; returns how many were sent */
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
      await this.emails.send(visit.patientId, {
        template: 'patient.appointment_reminder',
        data: { kind: visit.kind, startsAt: visit.startsAt.toISOString(), path: visit.path },
      });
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
        .select({ id: testOrders.id, patientId: testOrders.patientId, startsAt: testOrders.appointmentAt })
        .from(testOrders)
        .where(
          and(
            eq(testOrders.status, 'appointment_arranged'),
            gt(testOrders.appointmentAt, from),
            lte(testOrders.appointmentAt, to),
            // A self-pay check only counts once paid; staff-arranged checks have no payment
            or(isNull(testOrders.paymentStatus), eq(testOrders.paymentStatus, 'paid')),
            // Patients choose how they hear about a test, for discretion; only email if they chose email
            eq(testOrders.notificationPreference, 'email'),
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
        };
      }),
      ...visits.map((row): UpcomingVisit => ({
        key: key('care_visit', row.id, row.startsAt),
        patientId: row.patientId,
        kind: 'care_visit',
        startsAt: row.startsAt,
        path: '/portal/services/care/visits',
      })),
      ...checks
        .filter((row): row is typeof row & { startsAt: Date } => row.startsAt !== null)
        .map((row): UpcomingVisit => ({
          key: key('test_order', row.id, row.startsAt),
          patientId: row.patientId,
          kind: 'health_check',
          startsAt: row.startsAt,
          path: `/portal/services/tests/my-tests/${row.id}`,
        })),
    ];
  }
}
