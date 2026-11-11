import { Controller, Get, Param, ParseUUIDPipe, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';

import { CurrentPatientAccount, PatientAuthGuard, type PatientAccountToken } from '../../common/auth/common-auth.module';
import { LabTestsService } from './lab-tests.service';

/** `/tests` - the patient's tests and health checks ("My tests & results"). */
@ApiTags('tests')
@UseGuards(PatientAuthGuard)
@Controller('tests')
export class LabTestsController {
  constructor(private readonly tests: LabTestsService) {}

  /** The patient's tests, newest first */
  @Get('orders')
  listOrders(@CurrentPatientAccount() account: PatientAccountToken) {
    return this.tests.listMyOrders(account.sub);
  }

  /** One test, with its result once a clinician has released it */
  @Get('orders/:id')
  getOrder(@CurrentPatientAccount() account: PatientAccountToken, @Param('id', ParseUUIDPipe) id: string) {
    return this.tests.getMyOrder(account.sub, id);
  }
}
