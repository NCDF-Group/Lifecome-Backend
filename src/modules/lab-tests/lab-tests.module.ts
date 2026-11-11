import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { PatientModule } from '../patient/patient.module';
import { LabTestsAdminController } from './lab-tests-admin.controller';
import { LabTestsController } from './lab-tests.controller';
import { LabTestsService } from './lab-tests.service';

/** Tests and health checks: orders, their progress, and clinician-reviewed results. */
@Module({
  imports: [AuditModule, PatientModule],
  controllers: [LabTestsController, LabTestsAdminController],
  providers: [LabTestsService],
})
export class LabTestsModule {}
