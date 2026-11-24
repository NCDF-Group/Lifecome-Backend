import { Module } from '@nestjs/common';

import { PatientModule } from '../patient/patient.module';
import { StripeService } from '../shop/stripe.service';
import { PaymentMethodsController } from './payment-methods.controller';
import { PaymentMethodsService } from './payment-methods.service';

/** Saved cards. The shop and health-check checkouts use it so Stripe offers the patient's cards. */
@Module({
  imports: [PatientModule],
  controllers: [PaymentMethodsController],
  // StripeService holds no state, so this module has its own (as LabTestsModule does)
  providers: [PaymentMethodsService, StripeService],
  exports: [PaymentMethodsService],
})
export class PaymentMethodsModule {}
