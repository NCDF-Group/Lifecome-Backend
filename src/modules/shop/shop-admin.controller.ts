import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Query, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';

import { CurrentStaff, JwtAuthGuard, Roles, RolesGuard, type StaffTokenPayload } from '../../common/auth/common-auth.module';
import { ListShopOrdersQueryDto, UpdateShopOrderStatusDto } from './dto/shop.dto';
import { ShopAdminService } from './shop-admin.service';

/** `/admin/shop/orders` - retail orders only; prescription medicines never go through the shop. */
@ApiTags('shop')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('platform_administrator', 'support_agent')
@Controller('admin/shop/orders')
export class ShopAdminController {
  constructor(private readonly shopAdmin: ShopAdminService) {}

  @Get()
  list(@Query() query: ListShopOrdersQueryDto) {
    return this.shopAdmin.listOrders(query);
  }

  @Get(':id')
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.shopAdmin.getOrder(id);
  }

  /** processing -> dispatched -> delivered, or cancelled before dispatch. */
  @Patch(':id/status')
  updateStatus(
    @CurrentStaff() staff: StaffTokenPayload,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: UpdateShopOrderStatusDto,
  ) {
    return this.shopAdmin.updateStatus(staff.sub, id, body);
  }
}
