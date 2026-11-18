import { Body, Controller, Get, Patch, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';

import { CurrentPatientAccount, PatientAuthGuard, type PatientAccountToken } from '../../common/auth/common-auth.module';
import { PatchMyPreferencesDto } from './dto/patient-preferences.dto';
import { PatientPreferencesService, type PatientPreferences } from './patient-preferences.service';

/** `/me/preferences` - Profile > Notifications ("Stay informed") and the optional privacy choices. */
@ApiTags('preferences')
@UseGuards(PatientAuthGuard)
@Controller('me/preferences')
export class PatientPreferencesController {
  constructor(private readonly preferences: PatientPreferencesService) {}

  @Get()
  get(@CurrentPatientAccount() account: PatientAccountToken): Promise<PatientPreferences> {
    return this.preferences.getMine(account.sub);
  }

  @Patch()
  update(@CurrentPatientAccount() account: PatientAccountToken, @Body() body: PatchMyPreferencesDto): Promise<PatientPreferences> {
    return this.preferences.updateMine(account.sub, body);
  }
}
