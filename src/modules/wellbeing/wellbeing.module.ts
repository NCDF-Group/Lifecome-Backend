import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { PatientModule } from '../patient/patient.module';
import { WellbeingAdminController } from './wellbeing-admin.controller';
import { WellbeingPlanController } from './wellbeing-plan.controller';
import { WellbeingPlanService } from './wellbeing-plan.service';
import { WellbeingController } from './wellbeing.controller';
import { WellbeingService } from './wellbeing.service';

@Module({
  imports: [AuditModule, PatientModule],
  controllers: [WellbeingController, WellbeingPlanController, WellbeingAdminController],
  providers: [WellbeingService, WellbeingPlanService],
  exports: [WellbeingService],
})
export class WellbeingModule {}
