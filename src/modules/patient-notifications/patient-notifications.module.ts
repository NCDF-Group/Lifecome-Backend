import { Module } from '@nestjs/common';

import { PatientModule } from '../patient/patient.module';
import { PatientPreferencesModule } from '../patient-preferences/patient-preferences.module';
import { RemindersProcessor } from '../patient-preferences/reminders.processor';
import { RemindersService } from '../patient-preferences/reminders.service';
import { PatientNotificationsController } from './patient-notifications.controller';
import { PatientNotificationsService } from './patient-notifications.service';

@Module({
  imports: [PatientModule, PatientPreferencesModule],
  controllers: [PatientNotificationsController],
  // Visit reminders go out in-app and by email, so the sweep lives here, where both are in reach
  providers: [PatientNotificationsService, RemindersService, RemindersProcessor],
  exports: [PatientNotificationsService],
})
export class PatientNotificationsModule {}
