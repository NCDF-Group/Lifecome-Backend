import { Controller, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';

import {
  CurrentPatientAccount,
  CurrentStaff,
  JwtAuthGuard,
  PatientAuthGuard,
  Roles,
  RolesGuard,
  type PatientAccountToken,
  type StaffTokenPayload,
} from '../../common/auth/common-auth.module';
import { PatientCallsService, type PatientCallView, type PatientCallWithCredentials } from './patient-calls.service';

/** `/admin/patients/:patientId/calls` and `/admin/calls/:id` - ringing a patient and hanging up. */
@ApiTags('patient-calls')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('platform_administrator', 'clinical_administrator', 'support_agent')
@Controller('admin')
export class PatientCallsAdminController {
  constructor(private readonly calls: PatientCallsService) {}

  /** Rings the patient's portal and returns the caller's own pass into the video room. */
  @Post('patients/:patientId/calls')
  place(
    @CurrentStaff() staff: StaffTokenPayload,
    @Param('patientId', ParseUUIDPipe) patientId: string,
  ): Promise<PatientCallWithCredentials> {
    return this.calls.place(staff.sub, patientId);
  }

  /** Polled by the caller while it rings, to see whether the patient answered. */
  @Get('calls/:id')
  get(@CurrentStaff() staff: StaffTokenPayload, @Param('id', ParseUUIDPipe) id: string): Promise<PatientCallView> {
    return this.calls.getForStaff(staff.sub, id);
  }

  @Post('calls/:id/end')
  @HttpCode(HttpStatus.OK)
  end(@CurrentStaff() staff: StaffTokenPayload, @Param('id', ParseUUIDPipe) id: string): Promise<PatientCallView> {
    return this.calls.endForStaff(staff.sub, id);
  }
}

/** `/me/calls` - calls from the LifeCome team to the signed-in patient. */
@ApiTags('patient-calls')
@UseGuards(PatientAuthGuard)
@Controller('me/calls')
export class PatientCallsController {
  constructor(private readonly calls: PatientCallsService) {}

  /** Polled by the portal: the call ringing right now, or `{ call: null }`. */
  @Get('incoming')
  async incoming(@CurrentPatientAccount() account: PatientAccountToken): Promise<{ call: PatientCallView | null }> {
    return { call: await this.calls.incoming(account.sub) };
  }

  @Get(':id')
  get(@CurrentPatientAccount() account: PatientAccountToken, @Param('id', ParseUUIDPipe) id: string): Promise<PatientCallView> {
    return this.calls.getForPatient(account.sub, id);
  }

  /** Answers a ringing call, or rejoins one already answered; returns the patient's pass into the room. */
  @Post(':id/answer')
  @HttpCode(HttpStatus.OK)
  answer(
    @CurrentPatientAccount() account: PatientAccountToken,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<PatientCallWithCredentials> {
    return this.calls.answer(account.sub, id);
  }

  @Post(':id/decline')
  @HttpCode(HttpStatus.OK)
  decline(@CurrentPatientAccount() account: PatientAccountToken, @Param('id', ParseUUIDPipe) id: string): Promise<PatientCallView> {
    return this.calls.decline(account.sub, id);
  }

  @Post(':id/end')
  @HttpCode(HttpStatus.OK)
  end(@CurrentPatientAccount() account: PatientAccountToken, @Param('id', ParseUUIDPipe) id: string): Promise<PatientCallView> {
    return this.calls.endForPatient(account.sub, id);
  }
}
