import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post, Query, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';

import { CurrentStaff, JwtAuthGuard, Roles, RolesGuard, type StaffTokenPayload } from '../../common/auth/common-auth.module';
import { AppException } from '../../common/errors/app-exception';
import { ConsultationService } from '../consultation/consultation.service';
import type { DailyJoinCredentials } from '../consultation/daily-call.provider';
import { TransitionConsultationDto } from '../consultation/dto/consultation.dto';
import { ClinicianService } from './clinician.service';
import {
  ClinicianAppointmentsQueryDto,
  ClinicianCreateSlotDto,
  ClinicianCreateSlotsDto,
  ClinicianPatientsQueryDto,
} from './dto/clinician.dto';

/** `/clinician` - the doctor's own workspace in the operations console. Clinician accounts only. */
@ApiTags('clinician')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('clinician')
@Controller('clinician')
export class ClinicianController {
  constructor(
    private readonly clinician: ClinicianService,
    private readonly consultations: ConsultationService,
  ) {}

  @Get('me')
  me(@CurrentStaff() staff: StaffTokenPayload) {
    return this.clinician.me(staff.sub);
  }

  @Get('appointments')
  appointments(@CurrentStaff() staff: StaffTokenPayload, @Query() query: ClinicianAppointmentsQueryDto) {
    return this.clinician.listAppointments(staff.sub, query);
  }

  @Get('appointments/:id')
  appointment(@CurrentStaff() staff: StaffTokenPayload, @Param('id', ParseUUIDPipe) id: string) {
    return this.clinician.getAppointment(staff.sub, id);
  }

  @Post('appointments/:id/consultation/join')
  async joinConsultation(
    @CurrentStaff() staff: StaffTokenPayload,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<DailyJoinCredentials> {
    const appointment = await this.clinician.getAppointment(staff.sub, id);
    if (appointment.status !== 'confirmed' || appointment.consultationMode === 'in_person') {
      throw new AppException(
        'CONSULTATION_NOT_AVAILABLE',
        'This appointment is not available for an online call.',
        HttpStatus.CONFLICT,
      );
    }
    const { provider } = await this.clinician.me(staff.sub);
    return this.consultations.issueClinicianJoinCredentials(id, staff.sub, provider.displayName);
  }

  @Post('appointments/:id/consultation/transition')
  async transitionConsultation(
    @CurrentStaff() staff: StaffTokenPayload,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: TransitionConsultationDto,
  ) {
    await this.clinician.getAppointment(staff.sub, id);
    if (!['connected', 'reconnecting', 'audio_fallback', 'ended'].includes(body.status)) {
      throw new AppException(
        'INVALID_CLINICIAN_CONSULTATION_TRANSITION',
        'Clinicians can only update the active call state.',
        HttpStatus.FORBIDDEN,
      );
    }
    return this.consultations.transition(id, body.status);
  }

  @Get('availability')
  availability(@CurrentStaff() staff: StaffTokenPayload) {
    return this.clinician.listSlots(staff.sub);
  }

  @Post('availability')
  addSlot(@CurrentStaff() staff: StaffTokenPayload, @Body() body: ClinicianCreateSlotDto) {
    return this.clinician.createSlot(staff.sub, body);
  }

  /** Several times at once; all are saved or none are. */
  @Post('availability/batch')
  addSlots(@CurrentStaff() staff: StaffTokenPayload, @Body() body: ClinicianCreateSlotsDto) {
    return this.clinician.createSlots(staff.sub, body);
  }

  /** Active clinics, for offering in-person times. */
  @Get('clinics')
  clinics(@CurrentStaff() staff: StaffTokenPayload) {
    return this.clinician.listClinics(staff.sub);
  }

  /** Patients an administrator has assigned to this clinician. */
  @Get('patients')
  patients(@CurrentStaff() staff: StaffTokenPayload, @Query() query: ClinicianPatientsQueryDto) {
    return this.clinician.listPatients(staff.sub, query);
  }

  @Delete('availability/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  removeSlot(@CurrentStaff() staff: StaffTokenPayload, @Param('id', ParseUUIDPipe) id: string): Promise<void> {
    return this.clinician.deleteSlot(staff.sub, id);
  }
}
