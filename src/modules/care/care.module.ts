import { Module } from '@nestjs/common';
import { PatientModule } from '../patient/patient.module';
import { CareAdminController } from './care-admin.controller';
import { CareController } from './care.controller';
import { CareService } from './care.service';

@Module({
  imports: [PatientModule],
  controllers: [CareController, CareAdminController],
  providers: [CareService],
  exports: [CareService],
})
export class CareModule {}
