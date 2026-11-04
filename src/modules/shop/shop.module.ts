import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { PatientModule } from '../patient/patient.module';
import { ShopAdminController } from './shop-admin.controller';
import { ShopAdminService } from './shop-admin.service';
import { ShopController } from './shop.controller';
import { ShopService } from './shop.service';

@Module({
  imports: [AuditModule, PatientModule],
  controllers: [ShopController, ShopAdminController],
  providers: [ShopService, ShopAdminService],
  exports: [ShopService],
})
export class ShopModule {}
