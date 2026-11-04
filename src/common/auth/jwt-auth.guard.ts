import { Injectable, UnauthorizedException, type CanActivate, type ExecutionContext } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';

import { staffRoleEnum } from '../../db/schema';
import { AppConfigService } from '../config/configuration';
import type { StaffTokenPayload } from './staff-token';

const STAFF_ROLES: readonly string[] = staffRoleEnum.enumValues;

/**
 * Verifies a `Bearer` JWT minted by `AuthService.login` and attaches its payload to
 * `request.staff`. This app has no session/cookie auth for staff — every admin-console request
 * carries this header (see the console's `lib/api/client.ts`, once wired up).
 *
 * Only a staff token gets through. It always verifies with `STAFF_JWT_SECRET` explicitly, whichever
 * `JwtService` Nest hands it, and the token must carry a staff role and no patient session id - so a
 * patient token is refused here even if the two secrets were ever configured to the same value.
 */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly jwt: JwtService,
    private readonly config: AppConfigService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<{
      headers: Record<string, string | string[] | undefined>;
      staff?: StaffTokenPayload;
    }>();

    const header = request.headers.authorization;
    const token = Array.isArray(header) ? header[0] : header;
    const bearer = token?.startsWith('Bearer ') ? token.slice('Bearer '.length) : undefined;

    if (!bearer) {
      throw new UnauthorizedException('Sign in required.');
    }

    let payload: Partial<StaffTokenPayload> & { sid?: unknown };
    try {
      payload = await this.jwt.verifyAsync(bearer, { secret: this.config.staffJwtSecret });
    } catch {
      throw new UnauthorizedException('Your session has expired. Sign in again.');
    }

    if (!isStaffToken(payload)) {
      throw new UnauthorizedException('Sign in with a staff account.');
    }
    request.staff = { sub: payload.sub, email: payload.email, role: payload.role };
    return true;
  }
}

/** A staff token names a staff role; a patient token never does, and is the only kind with a `sid`. */
export function isStaffToken(
  payload: Partial<StaffTokenPayload> & { sid?: unknown },
): payload is StaffTokenPayload & { sid?: undefined } {
  return (
    typeof payload.sub === 'string' &&
    typeof payload.email === 'string' &&
    typeof payload.role === 'string' &&
    STAFF_ROLES.includes(payload.role) &&
    payload.sid === undefined
  );
}
