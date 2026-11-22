import { Body, Controller, Post, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';

import { CurrentPatientAccount, PatientAuthGuard, type PatientAccountToken } from '../../common/auth/common-auth.module';
import { PatientService } from '../patient/patient.service';
import { CheckEligibilityDto } from './dto/eligibility.dto';
import { EligibilityService, type EligibilityCheck } from './eligibility.service';

@ApiTags('eligibility')
@UseGuards(PatientAuthGuard)
@Controller('eligibility')
export class EligibilityController {
  constructor(
    private readonly eligibility: EligibilityService,
    private readonly patients: PatientService,
  ) {}

  /** View 09 — Check Service Eligibility, against one of the patient's own memberships. */
  @Post('check')
  async check(@CurrentPatientAccount() account: PatientAccountToken, @Body() body: CheckEligibilityDto): Promise<EligibilityCheck> {
    const patient = await this.patients.requireProfile(account.sub);
    return this.eligibility.check(patient.id, body.membershipId, body.clinicalServiceCode);
  }
}
