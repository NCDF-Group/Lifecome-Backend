import { Body, Controller, Get, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';

import { JwtAuthGuard, Roles, RolesGuard } from '../../common/auth/common-auth.module';
import { CareCoordinationService, type CareTask } from './care-coordination.service';
import { CreateCareTaskDto } from './dto/care-coordination.dto';

/** Care tasks between the people looking after a patient. Staff only: patients never reach these. */
@ApiTags('care-coordination')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('platform_administrator', 'clinical_administrator')
@Controller('care-tasks')
export class CareCoordinationController {
  constructor(private readonly careCoordination: CareCoordinationService) {}

  @Post()
  create(@Body() body: CreateCareTaskDto): Promise<CareTask> {
    return this.careCoordination.create(body);
  }

  @Get('patients/:patientId')
  listForPatient(@Param('patientId', ParseUUIDPipe) patientId: string): Promise<CareTask[]> {
    return this.careCoordination.listForPatient(patientId);
  }

  @Get('providers/:providerId')
  listForProvider(@Param('providerId', ParseUUIDPipe) providerId: string): Promise<CareTask[]> {
    return this.careCoordination.listForProvider(providerId);
  }

  @Post(':id/complete')
  complete(@Param('id', ParseUUIDPipe) id: string): Promise<CareTask> {
    return this.careCoordination.complete(id);
  }
}
