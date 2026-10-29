import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { and, eq, isNull } from 'drizzle-orm';

import { DRIZZLE, type Database } from '../../db/client';
import { patientSessions } from '../../db/schema';
import { AppConfigService } from '../config/configuration';
import { AppException } from '../errors/app-exception';

/** Activity is written at most this often, so a burst of requests costs one UPDATE, not one each. */
const ACTIVITY_WRITE_INTERVAL_MS = 60_000;

type PatientSessionRow = typeof patientSessions.$inferSelect;

export type PatientSessionEndReason = 'logout' | 'idle_timeout' | 'password_reset';

/** Session timing the patient app needs to warn before, and act on, a timeout. */
export interface PatientSessionStatus {
  sessionId: string;
  idleTimeoutSeconds: number;
  /** When the session ends if there is no further activity. */
  idleExpiresAt: Date;
  /** Absolute end of the session, however active the patient is. */
  expiresAt: Date;
}

/** Stable codes the patient app branches on (e.g. to say "signed out for inactivity"). */
export const PatientSessionErrorCodes = {
  SESSION_TIMEOUT: 'SESSION_TIMEOUT',
  SESSION_EXPIRED: 'SESSION_EXPIRED',
  SESSION_REVOKED: 'SESSION_REVOKED',
} as const;

type PatientSessionErrorCode = keyof typeof PatientSessionErrorCodes;

const SESSION_ERROR_MESSAGES: Record<PatientSessionErrorCode, string> = {
  SESSION_TIMEOUT: 'You were signed out after a period of inactivity. Sign in again.',
  SESSION_EXPIRED: 'Your session has expired. Sign in again.',
  SESSION_REVOKED: 'You have been signed out. Sign in again.',
};

export function patientSessionError(code: PatientSessionErrorCode): AppException {
  return new AppException(code, SESSION_ERROR_MESSAGES[code], HttpStatus.UNAUTHORIZED);
}

/**
 * Server-side patient sessions. A patient JWT alone can't be ended early, so each one carries the
 * id of a `patient_sessions` row (`sid`) and `PatientAuthGuard` checks that row on every request:
 * the session times out after `PATIENT_SESSION_IDLE_TIMEOUT_MINUTES` without an authenticated
 * request, ends at its absolute `expiresAt`, and can be revoked (sign-out, password reset).
 */
@Injectable()
export class PatientSessionService {
  constructor(
    @Inject(DRIZZLE) private readonly db: Database,
    private readonly config: AppConfigService,
  ) {}

  async start(userAccountId: string): Promise<PatientSessionStatus> {
    const now = new Date();
    const [session] = await this.db
      .insert(patientSessions)
      .values({
        userAccountId,
        lastActivityAt: now,
        expiresAt: new Date(now.getTime() + this.config.patientSessionMaxSeconds * 1000),
      })
      .returning();
    return this.toStatus(session);
  }

  /**
   * Checks the session behind a patient token and records activity on it. Throws a 401
   * `AppException` with a `PatientSessionErrorCodes` code when the session is no longer usable.
   * `forceTouch` always writes the activity time (the explicit "stay signed in" refresh).
   */
  async validate(
    sessionId: string,
    userAccountId: string,
    options: { forceTouch?: boolean } = {},
  ): Promise<PatientSessionStatus> {
    const [session] = await this.db
      .select()
      .from(patientSessions)
      .where(and(eq(patientSessions.id, sessionId), eq(patientSessions.userAccountId, userAccountId)));

    if (!session || session.revokedAt) {
      throw patientSessionError(session?.revokedReason === 'idle_timeout' ? 'SESSION_TIMEOUT' : 'SESSION_REVOKED');
    }

    const now = Date.now();
    if (session.expiresAt.getTime() <= now) {
      throw patientSessionError('SESSION_EXPIRED');
    }
    if (now - session.lastActivityAt.getTime() >= this.config.patientSessionIdleTimeoutSeconds * 1000) {
      await this.end(session.id, 'idle_timeout');
      throw patientSessionError('SESSION_TIMEOUT');
    }

    if (options.forceTouch || now - session.lastActivityAt.getTime() >= ACTIVITY_WRITE_INTERVAL_MS) {
      const [touched] = await this.db
        .update(patientSessions)
        .set({ lastActivityAt: new Date(now) })
        .where(eq(patientSessions.id, session.id))
        .returning();
      return this.toStatus(touched);
    }
    return this.toStatus(session);
  }

  async end(sessionId: string, reason: PatientSessionEndReason): Promise<void> {
    await this.db
      .update(patientSessions)
      .set({ revokedAt: new Date(), revokedReason: reason })
      .where(and(eq(patientSessions.id, sessionId), isNull(patientSessions.revokedAt)));
  }

  /** Signs the account out everywhere, e.g. after its password changes. */
  async endAllForAccount(userAccountId: string, reason: PatientSessionEndReason): Promise<void> {
    await this.db
      .update(patientSessions)
      .set({ revokedAt: new Date(), revokedReason: reason })
      .where(and(eq(patientSessions.userAccountId, userAccountId), isNull(patientSessions.revokedAt)));
  }

  private toStatus(session: PatientSessionRow): PatientSessionStatus {
    const idleTimeoutSeconds = this.config.patientSessionIdleTimeoutSeconds;
    const idleExpiresAt = new Date(
      Math.min(session.lastActivityAt.getTime() + idleTimeoutSeconds * 1000, session.expiresAt.getTime()),
    );
    return { sessionId: session.id, idleTimeoutSeconds, idleExpiresAt, expiresAt: session.expiresAt };
  }
}
