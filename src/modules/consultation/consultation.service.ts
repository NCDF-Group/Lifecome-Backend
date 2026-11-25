import { randomUUID } from 'node:crypto';

import { HttpStatus, Inject, Injectable, Optional } from '@nestjs/common';
import { eq } from 'drizzle-orm';

import { DRIZZLE, type Database } from '../../db/client';
import { appointments, consultationSessions } from '../../db/schema';
import { AppException, NotFoundAppException } from '../../common/errors/app-exception';
import { PatientNotificationsService } from '../patient-notifications/patient-notifications.service';
import { DailyCallProvider, type DailyJoinCredentials } from './daily-call.provider';

export type ConsultationSession = typeof consultationSessions.$inferSelect;
type ConsultationStatus = ConsultationSession['status'];

/**
 * The waiting-room state machine (blueprint §10.1):
 *
 *   BOOKED → CHECK_IN_OPEN → DEVICE_CHECK → WAITING → CLINICIAN_JOINING → CONNECTED → ENDED
 *                            ↘ SUPPORT / RECONNECT / AUDIO_FALLBACK ↗
 *
 * Only the transitions below are legal; anything else throws. Daily room and token creation lives
 * beside this lifecycle so credentials are scoped to one appointment.
 */
const ALLOWED_TRANSITIONS: Record<ConsultationStatus, ConsultationStatus[]> = {
  booked: ['check_in_open'],
  check_in_open: ['device_check'],
  device_check: ['waiting'],
  waiting: ['clinician_joining', 'reconnecting', 'ended'],
  clinician_joining: ['connected', 'reconnecting', 'ended'],
  connected: ['reconnecting', 'audio_fallback', 'ended'],
  reconnecting: ['connected', 'audio_fallback', 'waiting', 'ended'],
  audio_fallback: ['connected', 'ended'],
  ended: [],
};

@Injectable()
export class ConsultationService {
  constructor(
    @Inject(DRIZZLE) private readonly db: Database,
    private readonly notifications: PatientNotificationsService,
    @Optional() private readonly daily?: DailyCallProvider,
  ) {}

  async getOrCreateForAppointment(appointmentId: string): Promise<ConsultationSession> {
    const [existing] = await this.db
      .select()
      .from(consultationSessions)
      .where(eq(consultationSessions.appointmentId, appointmentId));
    if (existing) {
      if (existing.roomName?.startsWith('lc-')) return existing;
      const [updated] = await this.db
        .update(consultationSessions)
        .set({ roomName: `lc-${randomUUID()}` })
        .where(eq(consultationSessions.id, existing.id))
        .returning();
      return updated ?? existing;
    }

    const [created] = await this.db
      .insert(consultationSessions)
      .values({ appointmentId, roomName: `lc-${randomUUID()}` })
      .returning();
    return created;
  }

  /** The clinician starts the room; patients can join only after this transition. */
  async issueClinicianJoinCredentials(
    appointmentId: string,
    clinicianId: string,
    clinicianName: string,
  ): Promise<DailyJoinCredentials> {
    let session = await this.getOrCreateForAppointment(appointmentId);
    if (session.status === 'waiting') {
      session = await this.transition(appointmentId, 'clinician_joining');
      await this.tellPatientClinicianIsReady(appointmentId, clinicianName);
    } else if (!['clinician_joining', 'connected', 'reconnecting', 'audio_fallback'].includes(session.status)) {
      throw new AppException(
        'CONSULTATION_NOT_READY',
        'The patient must check in before you can start this consultation.',
        HttpStatus.CONFLICT,
      );
    }
    return this.createJoinCredentials(session, clinicianId, clinicianName);
  }

  /**
   * The patient is usually already in the waiting room, but if they stepped away this puts a
   * "Join now" in their notifications. A notification is a courtesy, so it never blocks the call.
   */
  private async tellPatientClinicianIsReady(appointmentId: string, clinicianName: string): Promise<void> {
    try {
      const [appointment] = await this.db
        .select({ patientId: appointments.patientId, serviceCategory: appointments.serviceCategory })
        .from(appointments)
        .where(eq(appointments.id, appointmentId));
      if (!appointment) return;
      // A wellbeing session is joined from its own page in the patient app
      const isWellbeing = appointment.serviceCategory === 'wellbeing';
      await this.notifications.notify({
        patientId: appointment.patientId,
        kind: 'call',
        body: `${clinicianName} has started your ${isWellbeing ? 'wellbeing session' : 'video appointment'} and is ready for you.`,
        highlights: [clinicianName],
        actionLabel: 'Join now',
        actionTarget: isWellbeing ? 'wellbeing_session' : 'booking',
        actionRef: appointmentId,
      });
    } catch {
      // Never let a notification stop the clinician joining
    }
  }

  /** Issue a short-lived room token after the clinician has started the consultation. */
  async issuePatientJoinCredentials(
    appointmentId: string,
    patientId: string,
  ): Promise<DailyJoinCredentials> {
    const session = await this.getOrCreateForAppointment(appointmentId);
    if (!['clinician_joining', 'connected', 'reconnecting', 'audio_fallback'].includes(session.status)) {
      throw new AppException(
        'CONSULTATION_NOT_STARTED',
        'Your clinician has not started the call yet.',
        HttpStatus.CONFLICT,
      );
    }
    return this.createJoinCredentials(session, patientId, 'Patient');
  }

  private async createJoinCredentials(
    session: ConsultationSession,
    participantId: string,
    participantName: string,
  ): Promise<DailyJoinCredentials> {
    if (!this.daily) {
      throw new AppException('DAILY_NOT_CONFIGURED', 'Video calls are not configured on this server yet.', 503);
    }
    if (!session.roomName) throw new NotFoundAppException('Consultation room');
    return this.daily.issueJoinCredentials(session.roomName, participantId, participantName);
  }

  async transition(appointmentId: string, to: ConsultationStatus): Promise<ConsultationSession> {
    const session = await this.getOrCreateForAppointment(appointmentId);
    const allowed = ALLOWED_TRANSITIONS[session.status];
    if (!allowed.includes(to)) {
      throw new AppException(
        'ILLEGAL_CONSULTATION_TRANSITION',
        `Cannot move a consultation from '${session.status}' to '${to}'.`,
        409,
      );
    }

    const patch: Partial<ConsultationSession> = { status: to };
    if (to === 'connected' && !session.startedAt) patch.startedAt = new Date();
    if (to === 'ended') patch.endedAt = new Date();

    const [updated] = await this.db
      .update(consultationSessions)
      .set(patch)
      .where(eq(consultationSessions.id, session.id))
      .returning();
    if (!updated) throw new NotFoundAppException('Consultation session');
    return updated;
  }
}
