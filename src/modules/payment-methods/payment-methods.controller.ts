import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Post, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';

import { CurrentPatientAccount, PatientAuthGuard, type PatientAccountToken } from '../../common/auth/common-auth.module';
import { Idempotent } from '../../common/interceptors/idempotent.decorator';
import { ConfirmCardSetupDto } from './dto/payment-methods.dto';
import { PaymentMethodsService, type SavedCard } from './payment-methods.service';

/** `/me/payment-methods` - Profile > Payment methods: the patient's saved cards, held at Stripe. */
@ApiTags('payment-methods')
@UseGuards(PatientAuthGuard)
@Controller('me/payment-methods')
export class PaymentMethodsController {
  constructor(private readonly paymentMethods: PaymentMethodsService) {}

  @Get()
  list(@CurrentPatientAccount() account: PatientAccountToken): Promise<SavedCard[]> {
    return this.paymentMethods.listMine(account.sub);
  }

  /** Stripe's page for adding a card. The patient is sent there, then back to Payment methods. */
  // Safe to send again with the same Idempotency-Key header (optional): a repeat gets the first result
  @Idempotent({ optional: true })
  @Post('setup')
  @HttpCode(HttpStatus.OK)
  startSetup(@CurrentPatientAccount() account: PatientAccountToken): Promise<{ url: string }> {
    return this.paymentMethods.startSetup(account.sub);
  }

  /** Finishes adding a card once the patient is back from Stripe; returns the saved cards. */
  @Post('setup/confirm')
  @HttpCode(HttpStatus.OK)
  confirmSetup(@CurrentPatientAccount() account: PatientAccountToken, @Body() body: ConfirmCardSetupDto): Promise<SavedCard[]> {
    return this.paymentMethods.confirmSetup(account.sub, body.sessionId);
  }

  /** Removes a saved card; returns the cards left. */
  @Delete(':id')
  remove(@CurrentPatientAccount() account: PatientAccountToken, @Param('id') id: string): Promise<SavedCard[]> {
    return this.paymentMethods.removeMine(account.sub, id);
  }
}
