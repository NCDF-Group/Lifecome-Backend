import { Inject, Injectable } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';

import { DRIZZLE, type Database } from '../../db/client';
import { patients } from '../../db/schema';
import { NotificationsService } from '../notifications/notifications.service';
import { EMAIL_CATEGORY, type PatientEmail } from './patient-email.templates';
import { PatientPreferencesService } from './patient-preferences.service';

/**
 * Queues an email to a patient, if they've left that kind of update switched on. The notifications
 * queue renders and sends it (with retries) and records the outcome for /admin/notifications.
 * Never throws: an email is a courtesy, so a failure here must not undo the change that triggered it.
 */
@Injectable()
export class PatientEmailService {
  constructor(
    @Inject(DRIZZLE) private readonly db: Database,
    private readonly preferences: PatientPreferencesService,
    private readonly notifications: NotificationsService,
    @InjectPinoLogger(PatientEmailService.name) private readonly logger: PinoLogger,
  ) {}

  async send(patientId: string, email: PatientEmail): Promise<void> {
    try {
      if (!(await this.preferences.allows(patientId, EMAIL_CATEGORY[email.template]))) return;
      const [patient] = await this.db.select({ userAccountId: patients.userAccountId }).from(patients).where(eq(patients.id, patientId));
      if (!patient?.userAccountId) return;
      await this.notifications.enqueue({
        recipientUserAccountId: patient.userAccountId,
        channel: 'email',
        template: email.template,
        data: email.data,
      });
    } catch (error) {
      this.logger.error({ err: error, patientId, template: email.template }, 'Could not queue a patient email');
    }
  }
}
