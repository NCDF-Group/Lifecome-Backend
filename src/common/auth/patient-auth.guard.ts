import { Injectable, UnauthorizedException, type CanActivate, type ExecutionContext } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';

import { AppConfigService } from '../config/configuration';
import { PatientSessionService, patientSessionError, type PatientSessionStatus } from './patient-session.service';

/** The decoded patient session token attached to `request.patientAccount` by `PatientAuthGuard`. */
export interface PatientAccountToken {
  /** The `user_accounts.id` the patient signed in as. */
  sub: string;
  email: string;
  /** The `patient_sessions.id` this token belongs to. */
  sid: string;
}

/**
 * Guards patient-facing routes. Verifies a `Bearer` token minted by `IdentityService`
 * (`SESSION_JWT_SECRET`), then checks its server-side session (`PatientSessionService`), so an
 * idle, expired or signed-out session is refused even while the JWT itself is still valid.
 * Attaches the token as `request.patientAccount` and the session as `request.patientSession`.
 *
 * Self-contained on purpose: it always passes `SESSION_JWT_SECRET` explicitly, so it works from any
 * module no matter which `JwtService` (patient or the global, staff-secret one) Nest hands it - and a
 * staff token can never be accepted here, nor a patient token on a staff route.
 */
@Injectable()
export class PatientAuthGuard implements CanActivate {
  constructor(
    private readonly jwt: JwtService,
    private readonly config: AppConfigService,
    private readonly sessions: PatientSessionService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<{
      headers: Record<string, string | string[] | undefined>;
      patientAccount?: PatientAccountToken;
      patientSession?: PatientSessionStatus;
    }>();

    const header = request.headers.authorization;
    const value = Array.isArray(header) ? header[0] : header;
    const bearer = value?.startsWith('Bearer ') ? value.slice('Bearer '.length) : undefined;
    if (!bearer) throw new UnauthorizedException('Sign in required.');

    let payload: Partial<PatientAccountToken> & { role?: string };
    try {
      payload = await this.jwt.verifyAsync(bearer, { secret: this.config.sessionJwtSecret });
    } catch {
      throw patientSessionError('SESSION_EXPIRED');
    }
    // Staff tokens carry a `role`; patient tokens never do. Belt and braces on top of the
    // separate secrets.
    if (payload.role !== undefined || !payload.sub || !payload.email) {
      throw new UnauthorizedException('Sign in required.');
    }
    // Tokens minted before server-side sessions existed carry no `sid`; those patients sign in once more.
    if (!payload.sid) throw patientSessionError('SESSION_EXPIRED');

    request.patientSession = await this.sessions.validate(payload.sid, payload.sub);
    request.patientAccount = { sub: payload.sub, email: payload.email, sid: payload.sid };
    return true;
  }
}
