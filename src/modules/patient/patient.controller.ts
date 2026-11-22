import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';

import { NotFoundAppException } from '../../common/errors/app-exception';
import { CurrentPatientAccount, PatientAuthGuard, type PatientAccountToken } from '../../common/auth/common-auth.module';
import { CreatePatientProfileDto, UpdatePatientProfileDto } from './dto/patient.dto';
import { PatientService, type Patient } from './patient.service';

/**
 * Direct `/patients` routes — used by client libraries and web/mobile apps that fetch or update
 * profiles by patient ID or account ID. A patient only ever reaches their own profile: anyone
 * else's looks exactly like one that doesn't exist.
 */
@ApiTags('patient')
@UseGuards(PatientAuthGuard)
@Controller('patients')
export class PatientController {
  constructor(private readonly patients: PatientService) {}

  @Post()
  create(@CurrentPatientAccount() account: PatientAccountToken, @Body() body: CreatePatientProfileDto): Promise<Patient> {
    return this.patients.createProfile({ ...body, userAccountId: account.sub });
  }

  @Get(':id')
  get(@CurrentPatientAccount() account: PatientAccountToken, @Param('id', ParseUUIDPipe) id: string): Promise<Patient> {
    return this.ownProfile(account, id);
  }

  @Patch(':id')
  async update(
    @CurrentPatientAccount() account: PatientAccountToken,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: UpdatePatientProfileDto,
  ): Promise<Patient> {
    const profile = await this.ownProfile(account, id);
    return this.patients.update(profile.id, body);
  }

  private async ownProfile(account: PatientAccountToken, id: string): Promise<Patient> {
    const profile = await this.patients.getById(id);
    if (profile.userAccountId !== account.sub) throw new NotFoundAppException('Patient');
    return profile;
  }
}
