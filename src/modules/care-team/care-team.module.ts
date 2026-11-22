import { Module } from '@nestjs/common';

import { AuditModule } from '../audit/audit.module';
import { PatientModule } from '../patient/patient.module';
import { ProviderDirectoryModule } from '../provider-directory/provider-directory.module';
import { CareTeamAdminController } from './care-team.controller';
import { CareTeamService } from './care-team.service';

/** Assigning practitioners to patients from the operations console. */
@Module({
  imports: [AuditModule, PatientModule, ProviderDirectoryModule],
  controllers: [CareTeamAdminController],
  providers: [CareTeamService],
})
export class CareTeamModule {}
