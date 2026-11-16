import { Injectable } from '@nestjs/common';
import { ConfigService as NestConfigService } from '@nestjs/config';

import type { Env } from './env.schema';

/**
 * Thin, typed wrapper around @nestjs/config so the rest of the app injects `AppConfigService`
 * and gets autocomplete instead of stringly-typed `configService.get('SOME_KEY')` calls.
 */
@Injectable()
export class AppConfigService {
  constructor(private readonly config: NestConfigService<Env, true>) {}

  get isProduction(): boolean {
    return this.config.get('NODE_ENV', { infer: true }) === 'production';
  }

  get port(): number {
    return this.config.get('PORT', { infer: true });
  }

  get corsOrigins(): string[] {
    return this.config.get('CORS_ORIGIN', { infer: true });
  }

  get logLevel(): string {
    return this.config.get('LOG_LEVEL', { infer: true });
  }

  get databaseUrl(): string {
    return this.config.get('DATABASE_URL', { infer: true });
  }

  get redisUrl(): string {
    return this.config.get('REDIS_URL', { infer: true });
  }

  get sessionJwtSecret(): string {
    return this.config.get('SESSION_JWT_SECRET', { infer: true });
  }

  get staffJwtSecret(): string {
    return this.config.get('STAFF_JWT_SECRET', { infer: true });
  }

  get staffInviteBaseUrl(): string {
    return this.config.get('STAFF_INVITE_BASE_URL', { infer: true }).replace(/\/+$/, '');
  }

  get patientSessionIdleTimeoutSeconds(): number {
    return this.config.get('PATIENT_SESSION_IDLE_TIMEOUT_MINUTES', { infer: true }) * 60;
  }

  get patientSessionMaxSeconds(): number {
    return this.config.get('PATIENT_SESSION_MAX_HOURS', { infer: true }) * 60 * 60;
  }

  get allowSelfConfirmBookings(): boolean {
    return this.config.get('ALLOW_SELF_CONFIRM_BOOKINGS', { infer: true });
  }

  get paymentWebhookSecret(): string | undefined {
    return this.config.get('PAYMENT_WEBHOOK_SECRET', { infer: true });
  }

  get stripeSecretKey(): string | undefined {
    return this.config.get('STRIPE_SECRET_KEY', { infer: true });
  }

  get stripeWebhookSecret(): string | undefined {
    return this.config.get('STRIPE_WEBHOOK_SECRET', { infer: true });
  }

  /** The patient web app, without a trailing slash */
  get patientAppUrl(): string {
    return this.config.get('PATIENT_APP_URL', { infer: true }).replace(/\/+$/, '');
  }

  get paystackSecretKey(): string | undefined {
    return this.config.get('PAYSTACK_SECRET_KEY', { infer: true });
  }

  get httpsmsApiKey(): string | undefined {
    return this.config.get('HTTPSMS_API_KEY', { infer: true });
  }

  get httpsmsFromNumber(): string | undefined {
    return this.config.get('HTTPSMS_FROM_NUMBER', { infer: true });
  }

  get brevoApiKey(): string | undefined {
    return this.config.get('BREVO_API_KEY', { infer: true });
  }

  get brevoSenderEmail(): string | undefined {
    return this.config.get('BREVO_SENDER_EMAIL', { infer: true });
  }

  get brevoSenderName(): string {
    return this.config.get('BREVO_SENDER_NAME', { infer: true });
  }

  get dailyApiKey(): string | undefined {
    return this.config.get('DAILY_API_KEY', { infer: true });
  }
}
