import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Put, Query, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';

import { CurrentStaff, JwtAuthGuard, Roles, RolesGuard, type StaffTokenPayload } from '../../common/auth/common-auth.module';
import { CreateTestOrderDto, ListTestOrdersQueryDto, ReleaseTestResultDto, UpdateTestOrderDto } from './dto/lab-tests.dto';
import { LabTestsService } from './lab-tests.service';

/**
 * `/admin/tests` - the clinical team arranges tests, moves them through collection, the laboratory
 * and review, and releases the reviewed result. These are health records, so only clinical staff.
 */
@ApiTags('tests')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('platform_administrator', 'clinical_administrator')
@Controller('admin/tests')
export class LabTestsAdminController {
  constructor(private readonly tests: LabTestsService) {}

  @Get('orders')
  list(@Query() query: ListTestOrdersQueryDto) {
    return this.tests.adminListOrders(query);
  }

  @Get('orders/:id')
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.tests.adminGetOrder(id);
  }

  @Post('orders')
  create(@CurrentStaff() staff: StaffTokenPayload, @Body() body: CreateTestOrderDto) {
    return this.tests.adminCreateOrder(staff.sub, body);
  }

  /** Moves the test on (sample collected, at the laboratory, in review, repeat sample, cancelled), rebooks it, or adds a delay note */
  @Patch('orders/:id')
  update(@CurrentStaff() staff: StaffTokenPayload, @Param('id', ParseUUIDPipe) id: string, @Body() body: UpdateTestOrderDto) {
    return this.tests.adminUpdateOrder(staff.sub, id, body);
  }

  /** Records the reviewed result and releases it to the patient */
  @Put('orders/:id/result')
  releaseResult(@CurrentStaff() staff: StaffTokenPayload, @Param('id', ParseUUIDPipe) id: string, @Body() body: ReleaseTestResultDto) {
    return this.tests.adminReleaseResult(staff.sub, id, body);
  }
}
