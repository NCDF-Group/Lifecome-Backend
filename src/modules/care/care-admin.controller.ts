import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';

import { JwtAuthGuard, Roles, RolesGuard } from '../../common/auth/common-auth.module';
import { CareService } from './care.service';
import {
  CreateCareProposalDto,
  ListCareAssessmentRequestsQueryDto,
  UpdateCareAssessmentRequestDto,
} from './dto/care.dto';

/**
 * `/admin/care` - where the care coordination team works through patients' care requests: booking
 * the assessment, then drafting the care package the patient reviews and accepts in the app.
 * Requests hold health and contact details, so support agents are left out.
 */
@ApiTags('care')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('platform_administrator', 'clinical_administrator')
@Controller('admin/care')
export class CareAdminController {
  constructor(private readonly careService: CareService) {}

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
}
