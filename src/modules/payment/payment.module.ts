import { Module } from '@nestjs/common';

import { AuditModule } from '../audit/audit.module';
import { BookingModule } from '../booking/booking.module';
import { PatientModule } from '../patient/patient.module';
import { PaymentMethodsModule } from '../payment-methods/payment-methods.module';
import { StripeService } from '../shop/stripe.service';
import { AppointmentPaymentsController } from './appointment-payments.controller';
import { AppointmentPaymentsService } from './appointment-payments.service';
import { PaymentAdminController } from './payment-admin.controller';
import { PaymentController } from './payment.controller';
import { PaymentService } from './payment.service';

@Module({
  imports: [BookingModule, AuditModule, PatientModule, PaymentMethodsModule],
  controllers: [PaymentController, PaymentAdminController, AppointmentPaymentsController],
  // StripeService holds no state, so this module has its own (as LabTestsModule does)
  providers: [PaymentService, AppointmentPaymentsService, StripeService],
  // The shop's Stripe webhook hands booking payments to AppointmentPaymentsService
  exports: [PaymentService, AppointmentPaymentsService],
})
export class PaymentModule {}
