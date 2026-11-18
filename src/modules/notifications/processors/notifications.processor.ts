import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Inject } from '@nestjs/common';
import type { Job } from 'bullmq';
import { eq } from 'drizzle-orm';
import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';

import { AppConfigService } from '../../../common/config/configuration';
import { EmailService } from '../../../common/email/email.service';
import { DRIZZLE, type Database } from '../../../db/client';
import { notificationLogs, userAccounts } from '../../../db/schema';
import { QUEUE_NAMES } from '../../../queue/queue.module';
import { PATIENT_EMAIL_TEMPLATES, renderPatientEmail, type PatientEmail } from '../../patient-preferences/patient-email.templates';
import type { NotificationJobData } from '../notifications.service';

/**
 * Sends what `NotificationsService.enqueue` queued and records the outcome on its `notification_logs`
 * row, so `/admin/notifications` shows what actually happened.
 *
 * Patient emails (`patient.*` templates) are rendered and sent through Brevo. A failed send is retried
 * by the queue; with no email provider configured the row is marked failed straight away, since retrying
 * can't help. Other templates have no provider yet, so they're only logged - never with the full `data`
 * payload, which may carry patient information (blueprint §15).
 */
@Processor(QUEUE_NAMES.NOTIFICATIONS)
export class NotificationsProcessor extends WorkerHost {
  constructor(
    @InjectPinoLogger(NotificationsProcessor.name) private readonly logger: PinoLogger,
    @Inject(DRIZZLE) private readonly db: Database,
    private readonly email: EmailService,
    private readonly config: AppConfigService,
  ) {
    super();
  }

  async process(job: Job<NotificationJobData>): Promise<void> {
    const { channel, template, recipientUserAccountId, logId } = job.data;
    try {
      if (channel === 'email' && (PATIENT_EMAIL_TEMPLATES as string[]).includes(template)) {
        const failure = await this.sendPatientEmail(job.data);
        if (failure) {
          await this.mark(logId, 'failed', failure);
          return;
        }
      } else {
        this.logger.info({ channel, template, recipientUserAccountId, jobId: job.id }, 'Notification would be sent here');
      }
      await this.mark(logId, 'sent');
    } catch (error) {
      await this.mark(logId, 'failed', error instanceof Error ? error.message : 'Unknown error');
      throw error;
    }
  }

  /** Resolves to a reason when the email can never be sent; throws when a retry might succeed. */
  private async sendPatientEmail(job: NotificationJobData): Promise<string | null> {
    if (!this.config.brevoApiKey || !this.config.brevoSenderEmail) return 'Email provider not configured';
    const [account] = await this.db.select({ email: userAccounts.email }).from(userAccounts).where(eq(userAccounts.id, job.recipientUserAccountId));
    if (!account?.email) return 'The account has no email address';

    const { subject, html } = renderPatientEmail({ template: job.template, data: job.data } as PatientEmail, this.config.patientAppUrl);
    const sent = await this.email.send({ to: account.email, subject, html });
    if (!sent) throw new Error('The email provider did not accept the message');
    return null;
  }

  private async mark(logId: string, status: 'sent' | 'failed', failureReason?: string): Promise<void> {
    await this.db
      .update(notificationLogs)
      .set({ status, ...(failureReason && { failureReason }), updatedAt: new Date() })
      .where(eq(notificationLogs.id, logId));
  }
}
