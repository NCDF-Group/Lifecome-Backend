import { Body, Controller, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';

import { CurrentPatientAccount, PatientAuthGuard, type PatientAccountToken } from '../../common/auth/common-auth.module';
import { Idempotent } from '../../common/interceptors/idempotent.decorator';
import { CreatePatientTestOrderDto } from './dto/lab-tests.dto';
import { LabTestsService } from './lab-tests.service';

/** `/tests` - the patient's tests and health checks: booking a self-pay check and "My tests & results". */
@ApiTags('tests')
@UseGuards(PatientAuthGuard)
@Controller('tests')
export class LabTestsController {
  constructor(private readonly tests: LabTestsService) {}

  /** Every check that can be booked online, with its self-pay fee */
  @Get('checks')
  listChecks() {
    return this.tests.listChecks();
  }

  /** One check's self-pay fee, what it includes and where it's collected */
  @Get('checks/:checkType')
  getCheck(@Param('checkType') checkType: string) {
    return this.tests.getCheck(checkType);
  }

  /** The patient's tests, newest first */
  @Get('orders')
  listOrders(@CurrentPatientAccount() account: PatientAccountToken) {
    return this.tests.listMyOrders(account.sub);
  }

  /**
   * Books a self-pay check as awaiting payment and returns `checkoutUrl`, Stripe's payment page.
   * The check is only booked once Stripe confirms the payment.
   */
  // Safe to send again with the same Idempotency-Key header (optional): a repeat gets the first result
  @Idempotent({ optional: true })
  @Post('orders')
  createOrder(@CurrentPatientAccount() account: PatientAccountToken, @Body() body: CreatePatientTestOrderDto) {
    return this.tests.createMyOrder(account.sub, body);
  }

  /** One test, with its result once a clinician has released it */
  @Get('orders/:id')
  getOrder(@CurrentPatientAccount() account: PatientAccountToken, @Param('id', ParseUUIDPipe) id: string) {
    return this.tests.getMyOrder(account.sub, id);
  }

  /** Checks the payment with Stripe when the patient comes back from the payment page */
  @Post('orders/:id/confirm-payment')
  @HttpCode(HttpStatus.OK)
  confirmPayment(@CurrentPatientAccount() account: PatientAccountToken, @Param('id', ParseUUIDPipe) id: string) {
    return this.tests.confirmMyPayment(account.sub, id);
  }
}
