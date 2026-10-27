import { Body, Controller, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';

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
  constructor(private readonly identity: IdentityService) {}

<<<<<<< HEAD
  /** View 01 — Create Account. Collects email and password, then sends an email verification code. */
=======
  /** View 01 — Create Account. Collects name, email, mobile number and password in one step,
   * then sends the first verification OTP to the email address. */
>>>>>>> a829765c8d3575b6b278554f93afed9d8ca409c7
  @Post('register')
  register(@Body() body: RegisterDto): Promise<RegistrationResult> {
    return this.identity.register(body.email, body.password);
  }

  @Post('otp/request')
  requestOtp(@Body() body: RequestOtpDto): Promise<{ expiresAt: Date; emailSent: boolean }> {
    return this.identity.requestOtp(body.userAccountId);
  }

<<<<<<< HEAD
  /** View 02 — Verify Email. A successful verification signs the patient straight in. */
=======
  /** View 02 — Verify Email. The password was already set at registration, so a successful
   * verify signs the patient straight in. */
>>>>>>> a829765c8d3575b6b278554f93afed9d8ca409c7
  @Post('otp/verify')
  verifyOtp(@Body() body: VerifyOtpDto): Promise<PatientSession> {
    return this.identity.verifyOtp(body.userAccountId, body.code);
  }

  /** Welcome back — email+password sign-in. */
  @Post('login')
  login(@Body() body: PatientLoginDto): Promise<PatientSession> {
    return this.identity.login(body.email, body.password);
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
