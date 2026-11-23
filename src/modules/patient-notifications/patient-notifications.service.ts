import { Inject, Injectable } from '@nestjs/common';
import { and, count, desc, eq, isNull } from 'drizzle-orm';
import { PinoLogger, InjectPinoLogger } from 'nestjs-pino';

import { NotFoundAppException } from '../../common/errors/app-exception';
import { DRIZZLE, type Database } from '../../db/client';
import { patientNotifications } from '../../db/schema';
import { PatientPreferencesService, type UpdateCategory } from '../patient-preferences/patient-preferences.service';
import { PatientService } from '../patient/patient.service';

export type PatientNotification = typeof patientNotifications.$inferSelect;
export type NewPatientNotification = Omit<typeof patientNotifications.$inferInsert, 'id' | 'readAt' | 'createdAt'> & {
  /** The "Stay informed" switch this answers to. Left out for service updates the patient always gets. */
  category?: UpdateCategory;
};

const FEED_LIMIT = 50;

const TIME_ZONE = 'Europe/London';
const dayFormat = new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: TIME_ZONE });
const clockFormat = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: TIME_ZONE });

/** A UK date and time as notifications word it: the day (shown in bold) and the full "day at time" phrase. */
export function notificationWhen(at: Date): { day: string; when: string } {
  const day = dayFormat.format(at);
  return { day, when: `${day} at ${clockFormat.format(at)}` };
}

/** The patient's in-app notification feed. */
@Injectable()
export class PatientNotificationsService {
  constructor(
    @Inject(DRIZZLE) private readonly db: Database,
    private readonly patients: PatientService,
    private readonly preferences: PatientPreferencesService,
    @InjectPinoLogger(PatientNotificationsService.name) private readonly logger: PinoLogger,
  ) {}

  /**
   * Adds a notification to a patient's feed. Never throws: a notification is a courtesy, so a failure
   * here must not undo the booking or reply that triggered it. With a `category`, the patient's
   * "Stay informed" switch for it decides whether the notification is added at all.
   */
  async notify({ category, ...input }: NewPatientNotification): Promise<void> {
    try {
      if (category && !(await this.preferences.allows(input.patientId, category))) return;
      await this.db.insert(patientNotifications).values(input);
    } catch (error) {
      this.logger.error({ err: error, patientId: input.patientId, kind: input.kind }, 'Could not record a patient notification');
    }
  }

  async list(accountId: string): Promise<{ items: PatientNotification[]; unreadCount: number }> {
    const patient = await this.patients.getByUserAccountId(accountId);
    if (!patient) return { items: [], unreadCount: 0 };

    const items = await this.db
      .select()
      .from(patientNotifications)
      .where(eq(patientNotifications.patientId, patient.id))
      .orderBy(desc(patientNotifications.createdAt))
      .limit(FEED_LIMIT);
    const [{ unread }] = await this.db
      .select({ unread: count() })
      .from(patientNotifications)
      .where(and(eq(patientNotifications.patientId, patient.id), isNull(patientNotifications.readAt)));
    return { items, unreadCount: unread };
  }

  async markRead(accountId: string, id: string): Promise<void> {
    const patient = await this.patients.requireProfile(accountId);
    const updated = await this.db
      .update(patientNotifications)
      .set({ readAt: new Date() })
      .where(and(eq(patientNotifications.id, id), eq(patientNotifications.patientId, patient.id), isNull(patientNotifications.readAt)))
      .returning({ id: patientNotifications.id });
    if (updated.length === 0) {
      // Already read, or not theirs: only the latter is an error, and it must look like "not found".
      const [existing] = await this.db
        .select({ id: patientNotifications.id })
        .from(patientNotifications)
        .where(and(eq(patientNotifications.id, id), eq(patientNotifications.patientId, patient.id)));
      if (!existing) throw new NotFoundAppException('Notification');
    }
  }

  async markAllRead(accountId: string): Promise<void> {
    const patient = await this.patients.getByUserAccountId(accountId);
    if (!patient) return;
    await this.db
      .update(patientNotifications)
      .set({ readAt: new Date() })
      .where(and(eq(patientNotifications.patientId, patient.id), isNull(patientNotifications.readAt)));
  }
}
