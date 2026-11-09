import { UnauthorizedException, type ExecutionContext } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { describe, expect, it, vi } from 'vitest';

import type { AppConfigService } from '../config/configuration';
import type { StaffService } from '../../modules/staff/staff.service';
import { AuthService } from '../../modules/auth/auth.service';
import { JwtAuthGuard } from './jwt-auth.guard';

const STAFF_SECRET = 'staff-secret-for-tests-0001';
const PATIENT_SECRET = 'patient-secret-for-tests-01';
const config = { staffJwtSecret: STAFF_SECRET } as AppConfigService;
const jwt = new JwtService();
const guard = new JwtAuthGuard(jwt, config);

function contextWith(token: string) {
  const request: { headers: Record<string, string>; staff?: unknown } = { headers: { authorization: `Bearer ${token}` } };
  const context = { switchToHttp: () => ({ getRequest: () => request }) } as unknown as ExecutionContext;
  return { context, request };
}

describe('JwtAuthGuard', () => {
  it('lets a staff token through and attaches only the staff fields', async () => {
    const token = await jwt.signAsync({ sub: 's-1', email: 'a@lifecome.test', role: 'support_agent', extra: 1 }, { secret: STAFF_SECRET });
    const { context, request } = contextWith(token);
    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(request.staff).toEqual({ sub: 's-1', email: 'a@lifecome.test', role: 'support_agent' });
  });

  it('refuses a patient token signed with the patient secret', async () => {
    const token = await jwt.signAsync({ sub: 'u-1', email: 'p@lifecome.test', sid: 'sess-1' }, { secret: PATIENT_SECRET });
    await expect(guard.canActivate(contextWith(token).context)).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('refuses a patient-shaped token even if the secrets were configured the same', async () => {
    const token = await jwt.signAsync({ sub: 'u-1', email: 'p@lifecome.test', sid: 'sess-1' }, { secret: STAFF_SECRET });
    await expect(guard.canActivate(contextWith(token).context)).rejects.toThrow('Sign in with a staff account.');
  });

  it('refuses a token with a role that is not a staff role', async () => {
    const token = await jwt.signAsync({ sub: 'u-1', email: 'p@lifecome.test', role: 'patient' }, { secret: STAFF_SECRET });
    await expect(guard.canActivate(contextWith(token).context)).rejects.toThrow('Sign in with a staff account.');
  });

  it('refuses a request with no token', async () => {
    const context = { switchToHttp: () => ({ getRequest: () => ({ headers: {} }) }) } as unknown as ExecutionContext;
    await expect(guard.canActivate(context)).rejects.toThrow('Sign in required.');
  });
});

describe('staff sign-in', () => {
  it('refuses anyone without a staff account, patients included', async () => {
    const staff = { verifyCredentials: vi.fn().mockResolvedValue(null) } as unknown as StaffService;
    const auth = new AuthService(staff, jwt, config);
    await expect(auth.login({ email: 'patient@lifecome.test', password: 'their-app-password' })).rejects.toMatchObject({
      code: 'INVALID_CREDENTIALS',
    });
  });

  it('mints a token the staff guard accepts', async () => {
    const account = { id: 's-2', email: 'admin@lifecome.test', role: 'platform_administrator' };
    const staff = { verifyCredentials: vi.fn().mockResolvedValue(account) } as unknown as StaffService;
    const session = await new AuthService(staff, jwt, config).login({ email: account.email, password: 'x' });
    await expect(guard.canActivate(contextWith(session.accessToken).context)).resolves.toBe(true);
  });
});
