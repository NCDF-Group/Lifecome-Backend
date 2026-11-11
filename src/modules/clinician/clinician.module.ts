import { Module } from '@nestjs/common';

import { ConsultationModule } from '../consultation/consultation.module';
import { ClinicianController } from './clinician.controller';
import { ClinicianService } from './clinician.service';

@Module({
  imports: [ConsultationModule],
  controllers: [ClinicianController],
  providers: [ClinicianService],
})
export class ClinicianModule {}
