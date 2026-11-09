import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Put, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';

import { CurrentPatientAccount, PatientAuthGuard, type PatientAccountToken } from '../../common/auth/common-auth.module';
import { CreateWellbeingCheckInDto, SaveWellbeingPlanDto, UpdateWellbeingPlanStepDto } from './dto/wellbeing.dto';
import { WellbeingPlanService } from './wellbeing-plan.service';

/** The patient's own wellbeing plan and check-ins, always from the session token. */
@ApiTags('wellbeing')
@UseGuards(PatientAuthGuard)
@Controller('wellbeing')
export class WellbeingPlanController {
  constructor(private readonly plans: WellbeingPlanService) {}

  @Get('plan')
  getPlan(@CurrentPatientAccount() account: PatientAccountToken) {
    return this.plans.getMyPlan(account.sub);
  }

  @Put('plan')
  savePlan(@CurrentPatientAccount() account: PatientAccountToken, @Body() body: SaveWellbeingPlanDto) {
    return this.plans.savePlan(account.sub, body);
  }

  @Patch('plan/steps/:id')
  updateStep(
    @CurrentPatientAccount() account: PatientAccountToken,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: UpdateWellbeingPlanStepDto,
  ) {
    return this.plans.updateStep(account.sub, id, body);
  }

  @Post('check-ins')
  submitCheckIn(@CurrentPatientAccount() account: PatientAccountToken, @Body() body: CreateWellbeingCheckInDto) {
    return this.plans.submitCheckIn(account.sub, body);
  }

  @Get('check-ins')
  listCheckIns(@CurrentPatientAccount() account: PatientAccountToken) {
    return this.plans.listMyCheckIns(account.sub);
  }
}
