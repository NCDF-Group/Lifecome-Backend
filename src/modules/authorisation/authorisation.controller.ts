import { Body, Controller, Get, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';

import { CurrentPatientAccount, PatientAuthGuard, type PatientAccountToken } from '../../common/auth/common-auth.module';
import { Idempotent } from '../../common/interceptors/idempotent.decorator';
import { PatientService } from '../patient/patient.service';
import { AuthorisationService, type Authorisation } from './authorisation.service';
import { RequestAuthorisationDto } from './dto/authorisation.dto';

/** A patient's pre-authorisation requests to their health plan. Each patient reaches only their own. */
@ApiTags('authorisation')
@UseGuards(PatientAuthGuard)
@Controller('authorisations')
export class AuthorisationController {
  constructor(
    private readonly authorisationService: AuthorisationService,
    private readonly patients: PatientService,
  ) {}

  @Post()
  @Idempotent()
  async request(@CurrentPatientAccount() account: PatientAccountToken, @Body() body: RequestAuthorisationDto): Promise<Authorisation> {
    const patient = await this.patients.requireProfile(account.sub);
    return this.authorisationService.request(patient.id, body);
  }

  @Get(':id')
  async status(@CurrentPatientAccount() account: PatientAccountToken, @Param('id', ParseUUIDPipe) id: string): Promise<Authorisation> {
    const patient = await this.patients.requireProfile(account.sub);
    return this.authorisationService.refreshStatus(patient.id, id);
  }
}
