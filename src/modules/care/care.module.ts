import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { PatientModule } from '../patient/patient.module';
import { CareAdminController } from './care-admin.controller';
import { CareOperationsService } from './care-operations.service';
import { CareController } from './care.controller';
import { CareService } from './care.service';

@Module({
  imports: [AuditModule, PatientModule],
  controllers: [CareController, CareAdminController],
  providers: [CareService, CareOperationsService],
  exports: [CareService],
})
export class CareModule {}
