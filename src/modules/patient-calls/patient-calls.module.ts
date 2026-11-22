import { Module } from '@nestjs/common';

import { AuditModule } from '../audit/audit.module';
import { ConsultationModule } from '../consultation/consultation.module';
import { PatientNotificationsModule } from '../patient-notifications/patient-notifications.module';
import { PatientModule } from '../patient/patient.module';
import { PatientCallsAdminController, PatientCallsController } from './patient-calls.controller';
import { PatientCallsService } from './patient-calls.service';

/** Video calls staff place to a patient from the operations console, outside any appointment. */
@Module({
  imports: [AuditModule, ConsultationModule, PatientModule, PatientNotificationsModule],
  controllers: [PatientCallsAdminController, PatientCallsController],
  providers: [PatientCallsService],
})
export class PatientCallsModule {}
