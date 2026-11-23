import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { PatientModule } from '../patient/patient.module';
import { PatientNotificationsModule } from '../patient-notifications/patient-notifications.module';
import { PatientPreferencesModule } from '../patient-preferences/patient-preferences.module';
import { InsuranceAdminController } from './insurance-admin.controller';
import { InsuranceAdminService } from './insurance-admin.service';
import { InsuranceController } from './insurance.controller';
import { InsuranceService } from './insurance.service';

@Module({
  imports: [AuditModule, PatientModule, PatientNotificationsModule, PatientPreferencesModule],
  controllers: [InsuranceController, InsuranceAdminController],
  providers: [InsuranceService, InsuranceAdminService],
  exports: [InsuranceService],
})
export class InsuranceModule {}
