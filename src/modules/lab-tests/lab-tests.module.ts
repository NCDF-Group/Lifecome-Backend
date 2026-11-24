import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { PatientModule } from '../patient/patient.module';
import { PatientNotificationsModule } from '../patient-notifications/patient-notifications.module';
import { PaymentMethodsModule } from '../payment-methods/payment-methods.module';
import { StripeService } from '../shop/stripe.service';
import { LabTestsAdminController } from './lab-tests-admin.controller';
import { LabTestsController } from './lab-tests.controller';
import { LabTestsService } from './lab-tests.service';

/** Tests and health checks: the self-pay price list, orders and their payment, progress, and clinician-reviewed results. */
@Module({
  imports: [AuditModule, PatientModule, PatientNotificationsModule, PaymentMethodsModule],
  controllers: [LabTestsController, LabTestsAdminController],
  // StripeService holds no state, so this module has its own rather than importing ShopModule (which imports this one)
  providers: [LabTestsService, StripeService],
  exports: [LabTestsService],
})
export class LabTestsModule {}
