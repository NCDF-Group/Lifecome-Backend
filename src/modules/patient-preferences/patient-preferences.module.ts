import { Module } from '@nestjs/common';

import { NotificationsModule } from '../notifications/notifications.module';
import { PatientModule } from '../patient/patient.module';
import { PatientEmailService } from './patient-email.service';
import { PatientPreferencesController } from './patient-preferences.controller';
import { PatientPreferencesService } from './patient-preferences.service';
import { RemindersProcessor } from './reminders.processor';
import { RemindersService } from './reminders.service';

@Module({
  imports: [PatientModule, NotificationsModule],
  controllers: [PatientPreferencesController],
  providers: [PatientPreferencesService, PatientEmailService, RemindersService, RemindersProcessor],
  exports: [PatientPreferencesService, PatientEmailService],
})
export class PatientPreferencesModule {}
