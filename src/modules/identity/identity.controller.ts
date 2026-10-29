import { Body, Controller, HttpCode, HttpStatus, Post, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';

import {
  CurrentPatientAccount,
  PatientAuthGuard,
  PatientSessionService,
  type PatientAccountToken,
  type PatientSessionStatus,
} from '../../common/auth/common-auth.module';
import {
  ConfirmPasswordResetDto,
  PatientLoginDto,
  RegisterDto,
  RequestOtpDto,
  RequestPasswordResetDto,
  VerifyOtpDto,
  VerifyPasswordResetCodeDto,
} from './dto/register.dto';
import { IdentityService, type PatientSession, type RegistrationResult } from './identity.service';

@ApiTags('identity')
@Controller('identity')
export class IdentityController {
  constructor(
    private readonly identity: IdentityService,
    private readonly sessions: PatientSessionService,
  ) {}

  /** View 01 — Create Account. Collects name, email, mobile number and password in one step,
   * then sends the first verification OTP to the email address. */
  @Post('register')
  register(@Body() body: RegisterDto): Promise<RegistrationResult> {
    return this.identity.register(body.email, body.password, {
      firstName: body.firstName,
      lastName: body.lastName,
      phoneNumber: body.phoneNumber,
    });
  }

  @Post('otp/request')
  requestOtp(@Body() body: RequestOtpDto): Promise<{ expiresAt: Date; emailSent: boolean }> {
    return this.identity.requestOtp(body.userAccountId);
  }

  /** View 02 — Verify Email. The password was already set at registration, so a successful
   * verify signs the patient straight in. */
  @Post('otp/verify')
  verifyOtp(@Body() body: VerifyOtpDto): Promise<PatientSession> {
    return this.identity.verifyOtp(body.userAccountId, body.code);
  }

  /** Welcome back — email+password sign-in. */
  @Post('login')
  login(@Body() body: PatientLoginDto): Promise<PatientSession> {
    return this.identity.login(body.email, body.password);
  }

  /** "Stay signed in" / activity heartbeat - restarts the idle timeout and returns the new timing.
   * Fails with `SESSION_TIMEOUT` (401) if the session has already timed out. */
  @Post('session/refresh')
  @UseGuards(PatientAuthGuard)
  refreshSession(
    @CurrentPatientAccount() account: PatientAccountToken,
  ): Promise<Omit<PatientSessionStatus, 'sessionId'>> {
    return this.sessions
      .validate(account.sid, account.sub, { forceTouch: true })
      .then(({ idleTimeoutSeconds, idleExpiresAt, expiresAt }) => ({ idleTimeoutSeconds, idleExpiresAt, expiresAt }));
  }

  /** Sign out - ends the session server-side, so its token stops working immediately. */
  @Post('logout')
  @UseGuards(PatientAuthGuard)
  @HttpCode(HttpStatus.NO_CONTENT)
  logout(@CurrentPatientAccount() account: PatientAccountToken): Promise<void> {
    return this.sessions.end(account.sid, 'logout');
  }

  /** Forgot password, step 1 — always responds the same whether or not the email has an account. */
  @Post('password-reset/request')
  requestPasswordReset(@Body() body: RequestPasswordResetDto): Promise<{ expiresAt: Date }> {
    return this.identity.requestPasswordReset(body.email);
  }

  /** Forgot password, step 2 — checks the code without consuming it (see `confirmPasswordReset`). */
  @Post('password-reset/verify')
  verifyPasswordResetCode(@Body() body: VerifyPasswordResetCodeDto): Promise<void> {
    return this.identity.verifyPasswordResetCode(body.email, body.code);
  }

  /** Forgot password, step 3 — consumes the code and sets the new password. */
  @Post('password-reset/confirm')
  confirmPasswordReset(@Body() body: ConfirmPasswordResetDto): Promise<void> {
    return this.identity.confirmPasswordReset(body.email, body.code, body.newPassword);
  }
}
