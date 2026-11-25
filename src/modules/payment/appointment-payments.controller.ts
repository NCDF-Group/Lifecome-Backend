import { Body, Controller, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';

import { CurrentPatientAccount, PatientAuthGuard, type PatientAccountToken } from '../../common/auth/common-auth.module';
import type { PatientAppointmentRow } from '../booking/booking.service';
import { AppointmentPaymentsService, type AppointmentCheckout } from './appointment-payments.service';
import { ConfirmAppointmentPaymentDto, StartAppointmentCheckoutDto } from './dto/appointment-payment.dto';

/** `/appointments/:id/payment` - paying for a GP or wellbeing booking on Stripe's page. */
@ApiTags('payment')
@UseGuards(PatientAuthGuard)
@Controller('appointments/:appointmentId/payment')
export class AppointmentPaymentsController {
  constructor(private readonly payments: AppointmentPaymentsService) {}

  /** Stripe's payment page for the held booking; `confirmed: true` when there was nothing to pay. */
  @Post('checkout')
  @HttpCode(HttpStatus.OK)
  checkout(
    @CurrentPatientAccount() account: PatientAccountToken,
    @Param('appointmentId', ParseUUIDPipe) appointmentId: string,
    @Body() body: StartAppointmentCheckoutDto,
  ): Promise<AppointmentCheckout> {
    return this.payments.startCheckout(account.sub, appointmentId, body);
  }

  /** Checks the payment with Stripe once the patient is back, and confirms the booking if it was paid. */
  @Post('confirm')
  @HttpCode(HttpStatus.OK)
  confirm(
    @CurrentPatientAccount() account: PatientAccountToken,
    @Param('appointmentId', ParseUUIDPipe) appointmentId: string,
    @Body() body: ConfirmAppointmentPaymentDto,
  ): Promise<PatientAppointmentRow> {
    return this.payments.confirmPayment(account.sub, appointmentId, body.sessionId);
  }
}
