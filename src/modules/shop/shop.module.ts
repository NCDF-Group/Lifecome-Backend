import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { PatientModule } from '../patient/patient.module';
import { ShopAdminController } from './shop-admin.controller';
import { ShopAdminService } from './shop-admin.service';
import { ShopPaymentsController } from './shop-payments.controller';
import { ShopController } from './shop.controller';
import { ShopService } from './shop.service';
import { StripeService } from './stripe.service';

@Module({
  imports: [AuditModule, PatientModule],
  controllers: [ShopController, ShopPaymentsController, ShopAdminController],
  providers: [ShopService, ShopAdminService, StripeService],
  exports: [ShopService],
})
export class ShopModule {}
