import { Module } from '@nestjs/common';
import { APP_FILTER, APP_INTERCEPTOR, APP_PIPE } from '@nestjs/core';
import { nanoid } from 'nanoid';
import { LoggerModule } from 'nestjs-pino';
import { stdSerializers } from 'pino';

import { CommonAuthModule } from './common/auth/common-auth.module';
import { ConfigModule } from './common/config/config.module';
import { AppConfigService } from './common/config/configuration';
import { HttpExceptionFilter } from './common/filters/http-exception.filter';
import { IdempotencyInterceptor } from './common/interceptors/idempotency.interceptor';
import { ZodValidationPipe } from './common/validation/zod-validation.pipe';
import { DrizzleModule } from './db/client';
import { QueueModule } from './queue/queue.module';
import { RedisModule } from './queue/redis.module';

import { AdminDashboardModule } from './modules/admin-dashboard/admin-dashboard.module';
import { AuditModule } from './modules/audit/audit.module';
import { AuthModule } from './modules/auth/auth.module';
import { AuthorisationModule } from './modules/authorisation/authorisation.module';
import { BookingModule } from './modules/booking/booking.module';
import { CareCoordinationModule } from './modules/care-coordination/care-coordination.module';
import { ClinicianModule } from './modules/clinician/clinician.module';
import { ClinicalRecordsModule } from './modules/clinical-records/clinical-records.module';
import { ConsentModule } from './modules/consent/consent.module';
import { ConsultationModule } from './modules/consultation/consultation.module';
import { DocumentsModule } from './modules/documents/documents.module';
import { EligibilityModule } from './modules/eligibility/eligibility.module';
import { HealthModule } from './modules/health/health.module';
import { IdentityModule } from './modules/identity/identity.module';
import { MessagingModule } from './modules/messaging/messaging.module';
import { NotificationsModule } from './modules/notifications/notifications.module';
import { PatientModule } from './modules/patient/patient.module';
import { PatientCallsModule } from './modules/patient-calls/patient-calls.module';
import { CareTeamModule } from './modules/care-team/care-team.module';
import { PatientNotificationsModule } from './modules/patient-notifications/patient-notifications.module';
import { PatientPreferencesModule } from './modules/patient-preferences/patient-preferences.module';
import { PaymentMethodsModule } from './modules/payment-methods/payment-methods.module';
import { PayerModule } from './modules/payer/payer.module';
import { PaymentModule } from './modules/payment/payment.module';
import { ProviderDirectoryModule } from './modules/provider-directory/provider-directory.module';
import { SchedulingModule } from './modules/scheduling/scheduling.module';
import { ServiceCatalogueModule } from './modules/service-catalogue/service-catalogue.module';
import { StaffModule } from './modules/staff/staff.module';
import { ServiceHubModule } from './modules/service-hub/service-hub.module';
import { GpModule } from './modules/gp/gp.module';
import { CareModule } from './modules/care/care.module';
import { WellbeingModule } from './modules/wellbeing/wellbeing.module';
import { ShopModule } from './modules/shop/shop.module';
import { LabTestsModule } from './modules/lab-tests/lab-tests.module';
import { InsuranceModule } from './modules/insurance/insurance.module';
import { VisitsModule } from './modules/visits/visits.module';

@Module({
  imports: [
    // --- Cross-cutting infrastructure ---
    ConfigModule,
    LoggerModule.forRootAsync({
      imports: [ConfigModule],
      inject: [AppConfigService],
      useFactory: (config: AppConfigService) => ({
        pinoHttp: {
          level: config.logLevel,
          serializers: {
            req: (request) => {
              const serialized = stdSerializers.req(request);
              const isInviteRequest = /\/admin\/auth\/invites\/[^/?]+/.test(serialized.url);
              return {
                ...serialized,
                // Invite URLs carry a bearer token. Keep the route useful in logs while never
                // persisting that token in request logs.
                url: isInviteRequest
                  ? serialized.url.replace(/(\/admin\/auth\/invites\/)[^/?]+/g, '$1[redacted]')
                  : serialized.url,
                params: isInviteRequest && serialized.params?.token
                  ? { ...serialized.params, token: '[redacted]' }
                  : serialized.params,
              };
            },
          },
          // Reuses an inbound correlation id if the caller sent one, otherwise mints one — the
          // same id is then echoed back by CorrelationIdMiddleware (blueprint §7.1).
          genReqId: (req: { headers: Record<string, string | string[] | undefined> }) => {
            const header = req.headers['x-correlation-id'];
            return (Array.isArray(header) ? header[0] : header) ?? nanoid();
          },
          redact: {
            paths: [
              'req.headers.authorization',
              'req.headers.cookie',
              'req.body.code', // OTP code
              'req.body.password',
            ],
            censor: '[redacted]',
          },
          transport: config.isProduction ? undefined : { target: 'pino-pretty', options: { singleLine: true } },
        },
      }),
    }),
    DrizzleModule,
    RedisModule,
    QueueModule,
    CommonAuthModule,

    // --- Domain modules (blueprint §7) ---
    AuditModule,
    IdentityModule,
    PatientModule,
    PatientNotificationsModule,
    PatientPreferencesModule,
    PaymentMethodsModule,
    PayerModule,
    EligibilityModule,
    AuthorisationModule,
    ServiceCatalogueModule,
    ProviderDirectoryModule,
    SchedulingModule,
    BookingModule,
    PaymentModule,
    ConsultationModule,
    PatientCallsModule,
    CareTeamModule,
    ClinicalRecordsModule,
    ClinicianModule,
    CareCoordinationModule,
    MessagingModule,
    NotificationsModule,
    DocumentsModule,
    ConsentModule,

    // --- Launch services & service hubs (15 October 2026 update) ---
    ServiceHubModule,
    GpModule,
    CareModule,
    WellbeingModule,
    ShopModule,
    LabTestsModule,
    InsuranceModule,
    VisitsModule,

    // --- Operations console (blueprint §2.3 — Lifecome-admin) ---
    StaffModule,
    AuthModule,
    AdminDashboardModule,

    HealthModule,
  ],
  providers: [
    { provide: APP_PIPE, useClass: ZodValidationPipe },
    { provide: APP_FILTER, useClass: HttpExceptionFilter },
    { provide: APP_INTERCEPTOR, useClass: IdempotencyInterceptor },
  ],
})
export class AppModule {}
