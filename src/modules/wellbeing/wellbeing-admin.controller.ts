import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Query, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';

import { CurrentStaff, JwtAuthGuard, Roles, RolesGuard, type StaffTokenPayload } from '../../common/auth/common-auth.module';
import { ListWellbeingCheckInsQueryDto, ReviewWellbeingCheckInDto } from './dto/wellbeing.dto';
import { WellbeingPlanService } from './wellbeing-plan.service';

/**
 * `/admin/wellbeing/check-ins` - the queue where staff read patients' check-ins. These are health
 * answers, so support agents are left out, and so are clinicians, whose workspace only ever shows
 * their own patients while this queue spans every patient.
 */
@ApiTags('wellbeing')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('platform_administrator', 'clinical_administrator')
@Controller('admin/wellbeing/check-ins')
export class WellbeingAdminController {
  constructor(private readonly plans: WellbeingPlanService) {}

  @Get()
  list(@Query() query: ListWellbeingCheckInsQueryDto) {
    return this.plans.adminListCheckIns(query);
  }

  @Get(':id')
  get(@CurrentStaff() staff: StaffTokenPayload, @Param('id', ParseUUIDPipe) id: string) {
    return this.plans.adminGetCheckIn(staff.sub, id);
  }

  @Post(':id/review')
  review(
    @CurrentStaff() staff: StaffTokenPayload,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: ReviewWellbeingCheckInDto,
  ) {
    return this.plans.adminReviewCheckIn(staff.sub, id, body);
  }
}
