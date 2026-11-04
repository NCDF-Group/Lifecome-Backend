import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';

import { CurrentStaff, JwtAuthGuard, Roles, RolesGuard, type StaffTokenPayload } from '../../common/auth/common-auth.module';
import {
  CreateClinicDto,
  ListMenopauseAssessmentsQueryDto,
  ReviewMenopauseAssessmentDto,
  UpdateClinicDto,
} from './dto/gp.dto';
import { GpAdminService } from './gp-admin.service';

/**
 * `/admin/gp` - the clinics patients can book in person, and the menopause assessments waiting for a
 * clinician. Assessments are health answers, so support agents and HMO operations are left out.
 */
@ApiTags('gp')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('platform_administrator', 'clinical_administrator')
@Controller('admin/gp')
export class GpAdminController {
  constructor(private readonly gpAdmin: GpAdminService) {}

  @Get('clinics')
  listClinics() {
    return this.gpAdmin.listClinics();
  }

  @Post('clinics')
  createClinic(@CurrentStaff() staff: StaffTokenPayload, @Body() body: CreateClinicDto) {
    return this.gpAdmin.createClinic(staff.sub, body);
  }

  @Patch('clinics/:id')
  updateClinic(
    @CurrentStaff() staff: StaffTokenPayload,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: UpdateClinicDto,
  ) {
    return this.gpAdmin.updateClinic(staff.sub, id, body);
  }

  @Get('menopause/assessments')
  listAssessments(@Query() query: ListMenopauseAssessmentsQueryDto) {
    return this.gpAdmin.listAssessments(query);
  }

  /** Returns the patient's answers; each read is written to the audit log. */
  @Get('menopause/assessments/:id')
  getAssessment(@CurrentStaff() staff: StaffTokenPayload, @Param('id', ParseUUIDPipe) id: string) {
    return this.gpAdmin.getAssessment(staff.sub, id);
  }

  @Post('menopause/assessments/:id/review')
  reviewAssessment(
    @CurrentStaff() staff: StaffTokenPayload,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: ReviewMenopauseAssessmentDto,
  ) {
    return this.gpAdmin.reviewAssessment(staff.sub, id, body);
  }
}
