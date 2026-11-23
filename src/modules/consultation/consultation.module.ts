import { Module } from '@nestjs/common';

import { BookingModule } from '../booking/booking.module';
import { PatientNotificationsModule } from '../patient-notifications/patient-notifications.module';
import { ConsultationController } from './consultation.controller';
import { ConsultationService } from './consultation.service';
import { DailyCallProvider } from './daily-call.provider';

@Module({
  imports: [BookingModule, PatientNotificationsModule],
  controllers: [ConsultationController],
  providers: [ConsultationService, DailyCallProvider],
  exports: [ConsultationService, DailyCallProvider],
})
export class ConsultationModule {}
