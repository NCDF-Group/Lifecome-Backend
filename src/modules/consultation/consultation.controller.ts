import { Body, Controller, ForbiddenException, Get, HttpStatus, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';

import { CurrentPatientAccount, PatientAuthGuard, type PatientAccountToken } from '../../common/auth/common-auth.module';
import { AppException } from '../../common/errors/app-exception';
import { BookingService } from '../booking/booking.service';
import { ConsultationService, type ConsultationSession } from './consultation.service';
import type { DailyJoinCredentials } from './daily-call.provider';
import { TransitionConsultationDto } from './dto/consultation.dto';

/** States the patient's own device may move the session into; joining/connecting belongs to the clinician. */
const PATIENT_STATES = ['check_in_open', 'device_check', 'waiting', 'reconnecting', 'audio_fallback', 'ended'];

@ApiTags('consultation')
@UseGuards(PatientAuthGuard)
@Controller('appointments/:appointmentId/consultation')
export class ConsultationController {
  constructor(
    private readonly consultations: ConsultationService,
    private readonly booking: BookingService,
  ) {}

  /** View 18 — Consultation Waiting Room. */
  @Get()
  async get(
    @CurrentPatientAccount() account: PatientAccountToken,
    @Param('appointmentId', ParseUUIDPipe) appointmentId: string,
  ): Promise<ConsultationSession> {
    await this.booking.getForPatient(account.sub, appointmentId);
    return this.consultations.getOrCreateForAppointment(appointmentId);
  }

  /** View 19 — Video / Audio Consultation (and every waiting-room state in between). */
  @Post('transition')
  async transition(
    @CurrentPatientAccount() account: PatientAccountToken,
    @Param('appointmentId', ParseUUIDPipe) appointmentId: string,
    @Body() body: TransitionConsultationDto,
  ): Promise<ConsultationSession> {
    await this.booking.getForPatient(account.sub, appointmentId);
    if (!PATIENT_STATES.includes(body.status)) {
      throw new ForbiddenException('Only your clinician can move the consultation into that state.');
    }
    return this.consultations.transition(appointmentId, body.status);
  }

  /** A patient may receive a Daily token only after their clinician starts the call. */
  @Post('join')
  async join(
    @CurrentPatientAccount() account: PatientAccountToken,
    @Param('appointmentId', ParseUUIDPipe) appointmentId: string,
  ): Promise<DailyJoinCredentials> {
    const appointment = await this.booking.getForPatient(account.sub, appointmentId);
    if (appointment.status !== 'confirmed' || appointment.consultationMode === 'in_person') {
      throw new AppException(
        'CONSULTATION_NOT_AVAILABLE',
        'This appointment is not available for an online call.',
        HttpStatus.CONFLICT,
      );
    }
    return this.consultations.issuePatientJoinCredentials(appointmentId, account.sub);
  }
}
