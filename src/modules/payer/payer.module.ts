import { Module } from '@nestjs/common';

import { AuditModule } from '../audit/audit.module';
import { PatientModule } from '../patient/patient.module';
import { FakePayerAdapter } from './adapters/fake-payer.adapter';
import { PayerAdapterRegistry } from './adapters/payer-adapter.registry';
import { PayerAdminController } from './payer-admin.controller';
import { PayerAdminService } from './payer-admin.service';
import { PayerController } from './payer.controller';
import { PayerService } from './payer.service';

@Module({
  imports: [AuditModule, PatientModule],
  controllers: [PayerController, PayerAdminController],
  providers: [PayerService, PayerAdminService, PayerAdapterRegistry, FakePayerAdapter],
  exports: [PayerService, PayerAdapterRegistry],
})
export class PayerModule {}
