import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';

import { CurrentStaff, JwtAuthGuard, Roles, RolesGuard, type StaffTokenPayload } from '../../common/auth/common-auth.module';
import {
  ListInsuranceEnquiriesQueryDto,
  ListInsurancePoliciesQueryDto,
  UpdateInsuranceEnquiryDto,
  VerifyInsurancePolicyDto,
} from './dto/insurance.dto';
import { InsuranceAdminService } from './insurance-admin.service';

/**
 * `/admin/insurance` - where HMO operations check the policies patients link against the insurer,
 * and follow up patients' enquiries about taking out cover.
 */
@ApiTags('insurance')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('platform_administrator', 'hmo_operations')
@Controller('admin/insurance')
export class InsuranceAdminController {
  constructor(private readonly insuranceAdmin: InsuranceAdminService) {}

  @Get('policies')
  listPolicies(@Query() query: ListInsurancePoliciesQueryDto) {
    return this.insuranceAdmin.listPolicies(query);
  }

  @Get('policies/:id')
  getPolicy(@Param('id', ParseUUIDPipe) id: string) {
    return this.insuranceAdmin.getPolicy(id);
  }

  /** Marks a pending policy verified (with the confirmed cover) or rejected. */
  @Post('policies/:id/verify')
  verifyPolicy(
    @CurrentStaff() staff: StaffTokenPayload,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: VerifyInsurancePolicyDto,
  ) {
    return this.insuranceAdmin.verifyPolicy(staff.sub, id, body);
  }

  /** Enquiries about taking out cover, waiting ones first, oldest first. */
  @Get('enquiries')
  listEnquiries(@Query() query: ListInsuranceEnquiriesQueryDto) {
    return this.insuranceAdmin.listEnquiries(query);
  }

  @Patch('enquiries/:id')
  updateEnquiry(
    @CurrentStaff() staff: StaffTokenPayload,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: UpdateInsuranceEnquiryDto,
  ) {
    return this.insuranceAdmin.updateEnquiry(staff.sub, id, body);
  }
}
