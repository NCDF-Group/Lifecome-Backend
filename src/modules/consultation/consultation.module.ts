import { Module } from '@nestjs/common';

import { BookingModule } from '../booking/booking.module';
import { ConsultationController } from './consultation.controller';
import { ConsultationService } from './consultation.service';
import { DailyCallProvider } from './daily-call.provider';

@Module({
  imports: [BookingModule],
  controllers: [ConsultationController],
  providers: [ConsultationService, DailyCallProvider],
  exports: [ConsultationService, DailyCallProvider],
})
export class ConsultationModule {}
