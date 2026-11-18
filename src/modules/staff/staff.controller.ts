import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  StreamableFile,
  UseGuards,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';

import { AllowClinician, CurrentStaff, JwtAuthGuard, Roles, RolesGuard, type StaffTokenPayload } from '../../common/auth/common-auth.module';
import {
  ChangeOwnPasswordDto,
  CreateStaffDto,
  CreateStaffInvitationDto,
  ListStaffQueryDto,
  UpdateOwnProfileDto,
  UpdateStaffDto,
  UploadAvatarDto,
} from './dto/staff.dto';
import { StaffService, type StaffSummary } from './staff.service';

/** `/admin/staff` — the "Staff & roles" page in the operations console. */
@ApiTags('staff')
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('admin/staff')
export class StaffController {
  constructor(private readonly staff: StaffService) {}

  // The `me` routes are declared before `:id` so `me` is never parsed as an id. Any signed-in staff
  // member can use them on their own account, whatever their role.
  @AllowClinician()
  @Get('me')
  me(@CurrentStaff() staff: StaffTokenPayload): Promise<StaffSummary> {
    return this.staff.getById(staff.sub);
  }

  @AllowClinician()
  @Patch('me')
  updateMe(@CurrentStaff() staff: StaffTokenPayload, @Body() body: UpdateOwnProfileDto): Promise<StaffSummary> {
    return this.staff.updateOwnProfile(staff.sub, body);
  }

  @AllowClinician()
  @Post('me/password')
  @HttpCode(HttpStatus.NO_CONTENT)
  changeMyPassword(@CurrentStaff() staff: StaffTokenPayload, @Body() body: ChangeOwnPasswordDto): Promise<void> {
    return this.staff.changePassword(staff.sub, body);
  }

  @AllowClinician()
  @Put('me/avatar')
  setMyAvatar(@CurrentStaff() staff: StaffTokenPayload, @Body() body: UploadAvatarDto): Promise<StaffSummary> {
    return this.staff.setAvatar(staff.sub, body);
  }

  @AllowClinician()
  @Delete('me/avatar')
  removeMyAvatar(@CurrentStaff() staff: StaffTokenPayload): Promise<StaffSummary> {
    return this.staff.removeAvatar(staff.sub);
  }

  /** Master admin only - there is no other way to create a staff account. */
  @Roles('platform_administrator')
  @Post()
  create(@CurrentStaff() staff: StaffTokenPayload, @Body() body: CreateStaffDto): Promise<StaffSummary> {
    return this.staff.create(staff.sub, body);
  }

  /** Creates a pending staff account, a three-minute password-setup link, and a one-time temporary password. */
  @Roles('platform_administrator')
  @Post('invitations')
  createInvitation(
    @CurrentStaff() staff: StaffTokenPayload,
    @Body() body: CreateStaffInvitationDto,
  ) {
    return this.staff.createInvitation(staff.sub, body);
  }

  /** Rotates an expired or unused invitation and creates a fresh temporary password. */
  @Roles('platform_administrator')
  @Post('invitations/:id/reissue')
  reissueInvitation(@CurrentStaff() staff: StaffTokenPayload, @Param('id', ParseUUIDPipe) id: string) {
    return this.staff.reissueInvitation(staff.sub, id);
  }

  @Roles('platform_administrator')
  @Get('invitations')
  listInvitations() {
    return this.staff.listInvitations();
  }

  @Roles('platform_administrator')
  @Delete('invitations/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  revokeInvitation(@CurrentStaff() staff: StaffTokenPayload, @Param('id', ParseUUIDPipe) id: string): Promise<void> {
    return this.staff.revokeInvitation(staff.sub, id);
  }

  @Roles('platform_administrator')
  @Delete('invitations/:id/account')
  @HttpCode(HttpStatus.NO_CONTENT)
  deleteRevokedInvitationAccount(
    @CurrentStaff() staff: StaffTokenPayload,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<void> {
    return this.staff.deleteRevokedInvitationAccount(staff.sub, id);
  }

  @Get()
  list(@Query() query: ListStaffQueryDto) {
    return this.staff.list(query);
  }

  /** Any signed-in staff member can see a colleague's photo (e.g. in the staff list). */
  @AllowClinician()
  @Get(':id/avatar')
  async getAvatar(@Param('id', ParseUUIDPipe) id: string): Promise<StreamableFile> {
    const avatar = await this.staff.getAvatar(id);
    return new StreamableFile(avatar.image, { type: avatar.contentType, length: avatar.image.length });
  }

  @Get(':id')
  get(@Param('id', ParseUUIDPipe) id: string): Promise<StaffSummary> {
    return this.staff.getById(id);
  }

  /** Master admin only: assigns roles, suspends or reactivates. The master's own account is protected. */
  @Roles('platform_administrator')
  @Patch(':id')
  update(
    @CurrentStaff() staff: StaffTokenPayload,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: UpdateStaffDto,
  ): Promise<StaffSummary> {
    return this.staff.update(staff.sub, id, body);
  }
}
