import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { LabTestsModule } from '../lab-tests/lab-tests.module';
import { PatientModule } from '../patient/patient.module';
import { PatientNotificationsModule } from '../patient-notifications/patient-notifications.module';
import { PatientPreferencesModule } from '../patient-preferences/patient-preferences.module';
import { PaymentModule } from '../payment/payment.module';
import { PaymentMethodsModule } from '../payment-methods/payment-methods.module';
import { ShopAdminController } from './shop-admin.controller';
import { ShopAdminService } from './shop-admin.service';
import { ShopPaymentsController } from './shop-payments.controller';
import { ShopController } from './shop.controller';
import { ShopService } from './shop.service';
import { StripeWebhookEventsService } from './stripe-webhook-events.service';
import { StripeService } from './stripe.service';

@Module({
  // The Stripe webhook hands health-check payments to LabTestsModule
  imports: [AuditModule, PatientModule, LabTestsModule, PatientNotificationsModule, PatientPreferencesModule, PaymentMethodsModule, PaymentModule],
  controllers: [ShopController, ShopPaymentsController, ShopAdminController],
  providers: [ShopService, ShopAdminService, StripeService, StripeWebhookEventsService],
  exports: [ShopService],
})
export class ShopModule {}
