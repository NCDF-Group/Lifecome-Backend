import { Module } from '@nestjs/common';

import { NotificationsModule } from '../notifications/notifications.module';
import { PatientModule } from '../patient/patient.module';
import { PatientEmailService } from './patient-email.service';
import { PatientPreferencesController } from './patient-preferences.controller';
import { PatientPreferencesService } from './patient-preferences.service';

/** Visit reminders (reminders.service.ts) are registered in PatientNotificationsModule, as they also post in-app. */
@Module({
  imports: [PatientModule, NotificationsModule],
  controllers: [PatientPreferencesController],
  providers: [PatientPreferencesService, PatientEmailService],
  exports: [PatientPreferencesService, PatientEmailService],
})
export class PatientPreferencesModule {}
