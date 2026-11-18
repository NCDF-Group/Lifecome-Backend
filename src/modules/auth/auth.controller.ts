import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post, Res } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { FastifyReply } from 'fastify';

import { AuthService, type StaffSession } from './auth.service';
import { StaffLoginDto } from './dto/auth.dto';
import { AcceptStaffInvitationDto } from '../staff/dto/staff.dto';
import { renderStaffInvitePage, STAFF_INVITE_CLIENT_CSS, STAFF_INVITE_CLIENT_JS } from './staff-invite-page';

@ApiTags('auth')
@Controller('admin/auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Post('login')
  login(@Body() body: StaffLoginDto): Promise<StaffSession> {
    return this.auth.login(body);
  }

  /** Browser page for a one-time staff password setup link. */
  @Get('invites/client.js')
  clientScript(@Res() reply: FastifyReply): FastifyReply {
    return reply.type('application/javascript; charset=utf-8').send(STAFF_INVITE_CLIENT_JS);
  }

  @Get('invites/client.css')
  clientStyles(@Res() reply: FastifyReply): FastifyReply {
    return reply.type('text/css; charset=utf-8').send(STAFF_INVITE_CLIENT_CSS);
  }

  @Get('invites/:token')
  async invitationPage(@Param('token') token: string, @Res() reply: FastifyReply): Promise<FastifyReply> {
    const preview = await this.auth.previewInvitation(token);
    return reply
      .code(preview.ok ? HttpStatus.OK : HttpStatus.GONE)
      .type('text/html; charset=utf-8')
      .send(renderStaffInvitePage(preview, token));
  }

  @Post('invites/:token/accept')
  @HttpCode(HttpStatus.OK)
  async acceptInvitation(@Param('token') token: string, @Body() body: AcceptStaffInvitationDto) {
    const staff = await this.auth.acceptInvitation(token, body);
    return { status: 'ok', staff, message: 'Password set. You can now sign in.' };
  }
}
