import { randomUUID } from 'node:crypto';

import { HttpStatus, Inject, Injectable, Optional } from '@nestjs/common';
import { and, desc, eq, gt, inArray, lte } from 'drizzle-orm';

import { AppException, NotFoundAppException } from '../../common/errors/app-exception';
import { DRIZZLE, type Database } from '../../db/client';
import { patientCalls, staffAccounts } from '../../db/schema';
import { AuditService } from '../audit/audit.service';
import { DailyCallProvider, type DailyJoinCredentials } from '../consultation/daily-call.provider';
import { PatientNotificationsService } from '../patient-notifications/patient-notifications.service';
import { PatientService } from '../patient/patient.service';

export type PatientCallRow = typeof patientCalls.$inferSelect;
type PatientCallStatus = PatientCallRow['status'];

/** How long the patient's portal rings before the call counts as missed. */
export const RING_SECONDS = 45;
/** A connected call older than its Daily room (4 hours) can no longer be in progress. */
const CALL_LIFETIME_MS = 4 * 60 * 60 * 1000;
const FINAL_STATUSES: PatientCallStatus[] = ['declined', 'missed', 'cancelled', 'ended'];
/** Accounts that can't sign in can't answer, so they are never rung. */
const UNREACHABLE_ACCOUNT_STATUSES = ['suspended', 'closed'];

/** What either side of the call is shown. The room name never leaves the server. */
export interface PatientCallView {
  id: string;
  patientId: string;
  status: PatientCallStatus;
  callerName: string;
  createdAt: Date;
  /** When the patient's portal stops ringing. */
  ringsUntil: Date;
  answeredAt: Date | null;
  endedAt: Date | null;
}

export interface PatientCallWithCredentials {
  call: PatientCallView;
  credentials: DailyJoinCredentials;
}

const ringEnd = (call: Pick<PatientCallRow, 'createdAt'>) => new Date(call.createdAt.getTime() + RING_SECONDS * 1000);

/** A call's length as a notification words it: "under a minute", "1 minute", "1 hour 5 minutes". */
export function callLength(from: Date, to: Date): string {
  const minutes = Math.floor((to.getTime() - from.getTime()) / 60_000);
  if (minutes < 1) return 'under a minute';
  const plural = (n: number, unit: string) => `${n} ${unit}${n === 1 ? '' : 's'}`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours === 0) return plural(minutes, 'minute');
  return rest === 0 ? plural(hours, 'hour') : `${plural(hours, 'hour')} ${plural(rest, 'minute')}`;
}

export function toView(call: PatientCallRow): PatientCallView {
  return {
    id: call.id,
    patientId: call.patientId,
    status: call.status,
    callerName: call.callerName,
    createdAt: call.createdAt,
    ringsUntil: ringEnd(call),
    answeredAt: call.answeredAt,
    endedAt: call.endedAt,
  };
}

/**
 * Video calls staff place to a patient from the operations console. The patient's portal polls for
 * a ringing call, and either side can hang up. A call nobody answers within `RING_SECONDS` becomes
 * `missed` the next time either side looks at it, and the patient is told in their notifications.
 */
@Injectable()
export class PatientCallsService {
  constructor(
    @Inject(DRIZZLE) private readonly db: Database,
    private readonly patients: PatientService,
    private readonly notifications: PatientNotificationsService,
    private readonly audit: AuditService,
    @Optional() private readonly daily?: DailyCallProvider,
  ) {}

  // ---- Staff -----------------------------------------------------------------------------------

  async place(staffId: string, patientId: string): Promise<PatientCallWithCredentials> {
    const daily = this.requireDaily();
    const patient = await this.patients.adminGetById(patientId);
    if (UNREACHABLE_ACCOUNT_STATUSES.includes(patient.accountStatus)) {
      throw new AppException('PATIENT_UNAVAILABLE', 'This patient account is not active, so it cannot receive calls.', HttpStatus.CONFLICT);
    }
    const [staff] = await this.db
      .select({ fullName: staffAccounts.fullName })
      .from(staffAccounts)
      .where(eq(staffAccounts.id, staffId));
    if (!staff) throw new NotFoundAppException('Staff account');

    await this.expireStale(patientId);
    const [busy] = await this.db
      .select({ id: patientCalls.id })
      .from(patientCalls)
      .where(
        and(
          eq(patientCalls.patientId, patientId),
          inArray(patientCalls.status, ['ringing', 'connected']),
          gt(patientCalls.createdAt, new Date(Date.now() - CALL_LIFETIME_MS)),
        ),
      )
      .limit(1);
    if (busy) {
      throw new AppException('PATIENT_BUSY', 'This patient is already on a call. Try again when it has ended.', HttpStatus.CONFLICT);
    }

    const [call] = await this.db
      .insert(patientCalls)
      .values({ patientId, staffAccountId: staffId, callerName: staff.fullName, roomName: `lc-call-${randomUUID()}` })
      .returning();

    let credentials: DailyJoinCredentials;
    try {
      credentials = await daily.issueJoinCredentials(call.roomName, staffId, staff.fullName);
    } catch (error) {
      // Without a room the patient must never be rung
      await this.db.update(patientCalls).set({ status: 'cancelled', endedAt: new Date() }).where(eq(patientCalls.id, call.id));
      throw error;
    }

    await this.audit.record({
      actorType: 'staff',
      actorId: staffId,
      action: 'admin_action',
      resourceType: 'patient_call',
      resourceId: call.id,
      metadata: { event: 'call_placed', patientId },
    });
    return { call: toView(call), credentials };
  }

  async getForStaff(staffId: string, callId: string): Promise<PatientCallView> {
    return toView(await this.refresh(await this.requireStaffCall(staffId, callId)));
  }

  /** Hanging up: a call still ringing is cancelled, one under way is ended. */
  async endForStaff(staffId: string, callId: string): Promise<PatientCallView> {
    const call = await this.refresh(await this.requireStaffCall(staffId, callId));
    if (call.status === 'ringing') return toView(await this.move(call, 'cancelled'));
    if (call.status === 'connected') return toView(await this.move(call, 'ended'));
    return toView(call);
  }

  // ---- Patient ---------------------------------------------------------------------------------

  /** The call ringing for this patient right now, if any. */
  async incoming(accountId: string): Promise<PatientCallView | null> {
    const patient = await this.patients.getByUserAccountId(accountId);
    if (!patient) return null;
    await this.expireStale(patient.id);
    const [call] = await this.db
      .select()
      .from(patientCalls)
      .where(and(eq(patientCalls.patientId, patient.id), eq(patientCalls.status, 'ringing')))
      .orderBy(desc(patientCalls.createdAt))
      .limit(1);
    return call ? toView(call) : null;
  }

  async getForPatient(accountId: string, callId: string): Promise<PatientCallView> {
    return toView(await this.refresh(await this.requirePatientCall(accountId, callId)));
  }

  /** Answering, or rejoining a call already answered (after a reload), returns a pass into the room. */
  async answer(accountId: string, callId: string): Promise<PatientCallWithCredentials> {
    const daily = this.requireDaily();
    const patient = await this.patients.requireProfile(accountId);
    let call = await this.refresh(await this.requirePatientCall(accountId, callId));
    if (call.status !== 'ringing' && call.status !== 'connected') {
      throw new AppException('CALL_NOT_AVAILABLE', 'This call has ended.', HttpStatus.CONFLICT);
    }
    const name = `${patient.firstName} ${patient.lastName}`.trim() || 'Patient';
    const credentials = await daily.issueJoinCredentials(call.roomName, patient.id, name);
    if (call.status === 'ringing') {
      call = await this.move(call, 'connected');
      // The caller hung up in the same moment
      if (call.status !== 'connected') throw new AppException('CALL_NOT_AVAILABLE', 'This call has ended.', HttpStatus.CONFLICT);
    }
    return { call: toView(call), credentials };
  }

  async decline(accountId: string, callId: string): Promise<PatientCallView> {
    const call = await this.refresh(await this.requirePatientCall(accountId, callId));
    return toView(call.status === 'ringing' ? await this.move(call, 'declined') : call);
  }

  async endForPatient(accountId: string, callId: string): Promise<PatientCallView> {
    const call = await this.refresh(await this.requirePatientCall(accountId, callId));
    if (call.status === 'ringing') return toView(await this.move(call, 'declined'));
    if (call.status === 'connected') return toView(await this.move(call, 'ended'));
    return toView(call);
  }

  // ---- Internals -------------------------------------------------------------------------------

  private requireDaily(): DailyCallProvider {
    if (!this.daily) {
      throw new AppException('DAILY_NOT_CONFIGURED', 'Video calls are not configured on this server yet.', HttpStatus.SERVICE_UNAVAILABLE);
    }
    return this.daily;
  }

  private async requireStaffCall(staffId: string, callId: string): Promise<PatientCallRow> {
    const [call] = await this.db
      .select()
      .from(patientCalls)
      .where(and(eq(patientCalls.id, callId), eq(patientCalls.staffAccountId, staffId)));
    if (!call) throw new NotFoundAppException('Call');
    return call;
  }

  private async requirePatientCall(accountId: string, callId: string): Promise<PatientCallRow> {
    const patient = await this.patients.getByUserAccountId(accountId);
    if (!patient) throw new NotFoundAppException('Call');
    const [call] = await this.db
      .select()
      .from(patientCalls)
      .where(and(eq(patientCalls.id, callId), eq(patientCalls.patientId, patient.id)));
    if (!call) throw new NotFoundAppException('Call');
    return call;
  }

  /** A ringing call past its ring time is missed. */
  private async refresh(call: PatientCallRow): Promise<PatientCallRow> {
    return call.status === 'ringing' && ringEnd(call) <= new Date() ? this.move(call, 'missed') : call;
  }

  /** Marks every unanswered call to this patient that has stopped ringing as missed. */
  private async expireStale(patientId: string): Promise<void> {
    const stale = await this.db
      .select()
      .from(patientCalls)
      .where(
        and(
          eq(patientCalls.patientId, patientId),
          eq(patientCalls.status, 'ringing'),
          lte(patientCalls.createdAt, new Date(Date.now() - RING_SECONDS * 1000)),
        ),
      );
    for (const call of stale) await this.move(call, 'missed');
  }

  /**
   * Moves a call on from the status it was read with. The update applies only if nobody moved it
   * first (the patient answering as the caller hangs up); otherwise the current row is returned.
   */
  private async move(call: PatientCallRow, to: PatientCallStatus): Promise<PatientCallRow> {
    if (FINAL_STATUSES.includes(call.status)) return call;
    const now = new Date();
    const patch: Partial<PatientCallRow> = { status: to };
    if (to === 'connected') patch.answeredAt = now;
    if (FINAL_STATUSES.includes(to)) patch.endedAt = now;

    const [updated] = await this.db
      .update(patientCalls)
      .set(patch)
      .where(and(eq(patientCalls.id, call.id), eq(patientCalls.status, call.status)))
      .returning();
    if (!updated) {
      const [current] = await this.db.select().from(patientCalls).where(eq(patientCalls.id, call.id));
      if (!current) throw new NotFoundAppException('Call');
      return current;
    }
    // Unanswered, whether it rang out or the caller hung up first: either way the patient missed it
    if (to === 'missed' || (to === 'cancelled' && call.status === 'ringing')) {
      await this.notifications.notify({
        patientId: call.patientId,
        kind: 'call',
        body: `You missed a video call from ${call.callerName} at LifeCome Health. They may call again, or you can message us.`,
        highlights: [call.callerName],
        actionLabel: 'Message us',
        actionTarget: 'messages',
      });
    }
    // A call that was under way: a call-log entry with how long it lasted, whichever side hung up
    if (to === 'ended' && call.status === 'connected') {
      const length = callLength(updated.answeredAt ?? call.answeredAt ?? now, updated.endedAt ?? now);
      await this.notifications.notify({
        patientId: call.patientId,
        kind: 'call',
        body: `Video call with ${call.callerName} at LifeCome Health ended. Duration: ${length}.`,
        highlights: [call.callerName, length],
        actionLabel: 'Message us',
        actionTarget: 'messages',
      });
    }
    return updated;
  }
}
