import { HttpStatus, Injectable } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';

import { AppConfigService } from '../../common/config/configuration';
import { AppException } from '../../common/errors/app-exception';
import { StaffService, type StaffSummary } from '../staff/staff.service';
import type { AcceptStaffInvitationDto } from '../staff/dto/staff.dto';
import type { StaffLoginDto } from './dto/auth.dto';

const TOKEN_TTL_SECONDS = 60 * 60 * 12; // matches CommonAuthModule's JwtModule signOptions.expiresIn

export interface StaffSession {
  accessToken: string;
  expiresIn: number;
  staff: StaffSummary;
}

/**
 * Staff sign-in (`/admin/auth/login`) — separate from `IdentityModule`'s patient sign-in. Only a
 * `staff_accounts` row can sign in here: patient accounts (`user_accounts`) are never looked up, so
 * a patient's email and password get the same "incorrect" answer as any unknown login.
 * `Lifecome-admin`'s `/login` page posts here once wired up (see that app's README, "Known gap:
 * admin auth").
 */
@Injectable()
export class AuthService {
  constructor(
    private readonly staff: StaffService,
    private readonly jwt: JwtService,
    private readonly config: AppConfigService,
  ) {}

  async login(input: StaffLoginDto): Promise<StaffSession> {
    const account = await this.staff.verifyCredentials(input.email, input.password);
    if (!account) {
      throw new AppException('INVALID_CREDENTIALS', 'Email or password is incorrect.', HttpStatus.UNAUTHORIZED);
    }

    // Signed with the staff secret explicitly, so this can never mint a token with the patient one
    const accessToken = await this.jwt.signAsync(
      { sub: account.id, email: account.email, role: account.role },
      { secret: this.config.staffJwtSecret, expiresIn: TOKEN_TTL_SECONDS },
    );
    return { accessToken, expiresIn: TOKEN_TTL_SECONDS, staff: account };
  }

  previewInvitation(token: string) {
    return this.staff.previewInvitation(token);
  }

  acceptInvitation(token: string, input: AcceptStaffInvitationDto): Promise<StaffSummary> {
    return this.staff.acceptInvitation(token, input);
  }
}
