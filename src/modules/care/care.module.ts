import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { PatientModule } from '../patient/patient.module';
import { PatientNotificationsModule } from '../patient-notifications/patient-notifications.module';
import { CareAdminController } from './care-admin.controller';
import { CareOperationsService } from './care-operations.service';
import { CareController } from './care.controller';
import { CareService } from './care.service';

@Module({
  imports: [AuditModule, PatientModule, PatientNotificationsModule],
  controllers: [CareController, CareAdminController],
  providers: [CareService, CareOperationsService],
  exports: [CareService],
})
export class CareModule {}
