import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';

import { CurrentStaff, JwtAuthGuard, Roles, RolesGuard, type StaffTokenPayload } from '../../common/auth/common-auth.module';
import { CreateCoveragePlanDto, CreatePayerDto, UpdatePayerDto } from './dto/payer.dto';
import { PayerAdminService } from './payer-admin.service';

/** `/admin/payers` - the HMOs patients can pick, and their coverage plans. */
@ApiTags('payer')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('platform_administrator', 'hmo_operations')
@Controller('admin/payers')
export class PayerAdminController {
  constructor(private readonly payerAdmin: PayerAdminService) {}

  @Get()
  list() {
    return this.payerAdmin.list();
  }

  @Get(':id')
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.payerAdmin.get(id);
  }

  /** New payers start hidden from patients until set live. */
  @Post()
  create(@CurrentStaff() staff: StaffTokenPayload, @Body() body: CreatePayerDto) {
    return this.payerAdmin.create(staff.sub, body);
  }

  /** `isLive: true` is refused until an integration is connected for the payer's code. */
  @Patch(':id')
  update(
    @CurrentStaff() staff: StaffTokenPayload,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: UpdatePayerDto,
  ) {
    return this.payerAdmin.update(staff.sub, id, body);
  }

  @Post(':id/coverage-plans')
  createCoveragePlan(
    @CurrentStaff() staff: StaffTokenPayload,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: CreateCoveragePlanDto,
  ) {
    return this.payerAdmin.createCoveragePlan(staff.sub, id, body);
  }
}
