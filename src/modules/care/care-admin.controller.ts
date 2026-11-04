import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';

import { CurrentStaff, JwtAuthGuard, Roles, RolesGuard, type StaffTokenPayload } from '../../common/auth/common-auth.module';
import { CareOperationsService } from './care-operations.service';
import { CareService } from './care.service';
import {
  CreateCareProposalDto,
  CreateCareVisitDto,
  ListCareArrangementsQueryDto,
  ListCareAssessmentRequestsQueryDto,
  ListCareUrgentReportsQueryDto,
  ListCareVisitsQueryDto,
  UpdateCareArrangementDto,
  UpdateCareAssessmentRequestDto,
  UpdateCareUrgentReportDto,
  UpdateCareVisitDto,
} from './dto/care.dto';

/**
 * `/admin/care` - where the care coordination team works through patients' care requests: booking
 * the assessment, then drafting the care package the patient reviews and accepts in the app. After
 * that, it runs the arrangement, books its visits and handles urgent reports about them.
 * Requests hold health and contact details, so support agents are left out.
 */
@ApiTags('care')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('platform_administrator', 'clinical_administrator')
@Controller('admin/care')
export class CareAdminController {
  constructor(
    private readonly careService: CareService,
    private readonly operations: CareOperationsService,
  ) {}

  @Get('assessment-requests')
  list(@Query() query: ListCareAssessmentRequestsQueryDto) {
    return this.careService.adminListAssessmentRequests(query);
  }

  @Get('assessment-requests/:id')
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.careService.adminGetAssessmentRequest(id);
  }

  /** Moves the request on, or books the assessment (time, coordinator and format). */
  @Patch('assessment-requests/:id')
  update(@Param('id', ParseUUIDPipe) id: string, @Body() body: UpdateCareAssessmentRequestDto) {
    return this.careService.adminUpdateAssessmentRequest(id, body);
  }

  /** Drafts the care package for the patient to review. */
  @Post('assessment-requests/:id/proposal')
  createProposal(@Param('id', ParseUUIDPipe) id: string, @Body() body: CreateCareProposalDto) {
    return this.careService.adminCreateProposal(id, body);
  }

  // ---- Arrangements --------------------------------------------------------------------------

  @Get('arrangements')
  listArrangements(@Query() query: ListCareArrangementsQueryDto) {
    return this.operations.listArrangements(query);
  }

  @Get('arrangements/:id')
  getArrangement(@Param('id', ParseUUIDPipe) id: string) {
    return this.operations.getArrangement(id);
  }

  /** Pauses, resumes, completes or cancels an arrangement, or sets its review date. */
  @Patch('arrangements/:id')
  updateArrangement(
    @CurrentStaff() staff: StaffTokenPayload,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: UpdateCareArrangementDto,
  ) {
    return this.operations.updateArrangement(staff.sub, id, body);
  }

  /** Books a visit under an active arrangement; it then shows in the patient's care visits. */
  @Post('arrangements/:id/visits')
  createVisit(
    @CurrentStaff() staff: StaffTokenPayload,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: CreateCareVisitDto,
  ) {
    return this.operations.createVisit(staff.sub, id, body);
  }

  // ---- Visits --------------------------------------------------------------------------------

  @Get('visits')
  listVisits(@Query() query: ListCareVisitsQueryDto) {
    return this.operations.listVisits(query);
  }

  @Patch('visits/:id')
  updateVisit(
    @CurrentStaff() staff: StaffTokenPayload,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: UpdateCareVisitDto,
  ) {
    return this.operations.updateVisit(staff.sub, id, body);
  }

  // ---- Urgent reports ------------------------------------------------------------------------

  @Get('urgent-reports')
  listUrgentReports(@Query() query: ListCareUrgentReportsQueryDto) {
    return this.operations.listUrgentReports(query);
  }

  /** Includes the patient's phone and email; each read is written to the audit log. */
  @Get('urgent-reports/:id')
  getUrgentReport(@CurrentStaff() staff: StaffTokenPayload, @Param('id', ParseUUIDPipe) id: string) {
    return this.operations.getUrgentReport(staff.sub, id);
  }

  @Patch('urgent-reports/:id')
  updateUrgentReport(
    @CurrentStaff() staff: StaffTokenPayload,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: UpdateCareUrgentReportDto,
  ) {
    return this.operations.updateUrgentReport(staff.sub, id, body);
  }
}
