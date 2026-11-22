import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';

import { CurrentStaff, JwtAuthGuard, Roles, RolesGuard, type StaffTokenPayload } from '../../common/auth/common-auth.module';
import { CareTeamService, type AssignedPractitioner } from './care-team.service';
import { AssignPractitionerDto } from './dto/care-team.dto';

/** `/admin/patients/:patientId/practitioners` - the practitioners assigned to look after a patient. */
@ApiTags('care-team')
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('admin/patients/:patientId/practitioners')
export class CareTeamAdminController {
  constructor(private readonly careTeam: CareTeamService) {}

  @Get()
  list(@Param('patientId', ParseUUIDPipe) patientId: string): Promise<AssignedPractitioner[]> {
    return this.careTeam.listForPatient(patientId);
  }

  @Roles('platform_administrator', 'clinical_administrator')
  @Post()
  assign(
    @CurrentStaff() staff: StaffTokenPayload,
    @Param('patientId', ParseUUIDPipe) patientId: string,
    @Body() body: AssignPractitionerDto,
  ): Promise<AssignedPractitioner[]> {
    return this.careTeam.assign(staff.sub, patientId, body.providerId);
  }

  @Roles('platform_administrator', 'clinical_administrator')
  @Delete(':providerId')
  unassign(
    @CurrentStaff() staff: StaffTokenPayload,
    @Param('patientId', ParseUUIDPipe) patientId: string,
    @Param('providerId', ParseUUIDPipe) providerId: string,
  ): Promise<AssignedPractitioner[]> {
    return this.careTeam.unassign(staff.sub, patientId, providerId);
  }
}
