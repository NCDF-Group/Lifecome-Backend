import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { PatientModule } from '../patient/patient.module';
import { GpAdminController } from './gp-admin.controller';
import { GpAdminService } from './gp-admin.service';
import { GpController } from './gp.controller';
import { GpService } from './gp.service';

@Module({
  imports: [AuditModule, PatientModule],
  controllers: [GpController, GpAdminController],
  providers: [GpService, GpAdminService],
  exports: [GpService],
})
export class GpModule {}
