import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query, StreamableFile, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';

import { CurrentStaff, JwtAuthGuard, Roles, RolesGuard, type StaffTokenPayload } from '../../common/auth/common-auth.module';
import { Idempotent } from '../../common/interceptors/idempotent.decorator';
import {
  CreateShopProductDto,
  ListShopOrdersQueryDto,
  ListShopProductsQueryDto,
  ListShopReturnsQueryDto,
  UpdateShopOrderStatusDto,
  UpdateShopProductDto,
  UpdateShopReturnDto,
} from './dto/shop.dto';
import { ShopAdminService } from './shop-admin.service';

/**
 * `/admin/shop` - the Wellbeing Shop for staff: the product catalogue, fulfilment and returns.
 * Retail products only; prescription medicines never go through the shop.
 */
@ApiTags('shop')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('platform_administrator', 'support_agent')
@Controller('admin/shop')
export class ShopAdminController {
  constructor(private readonly shopAdmin: ShopAdminService) {}

  // ---- Orders --------------------------------------------------------------------------------

  @Get('orders')
  listOrders(@Query() query: ListShopOrdersQueryDto) {
    return this.shopAdmin.listOrders(query);
  }

  @Get('orders/:id')
  getOrder(@Param('id', ParseUUIDPipe) id: string) {
    return this.shopAdmin.getOrder(id);
  }

  /** processing -> dispatched (with tracking) -> delivered, or cancelled before dispatch (refunds a paid order). */
  // Safe to send again with the same Idempotency-Key header (optional): a repeat gets the first result
  @Idempotent({ optional: true })
  @Patch('orders/:id/status')
  updateStatus(
    @CurrentStaff() staff: StaffTokenPayload,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: UpdateShopOrderStatusDto,
  ) {
    return this.shopAdmin.updateStatus(staff.sub, id, body);
  }

  // ---- Products ------------------------------------------------------------------------------

  /** Every product, including inactive ones */
  @Get('products')
  listProducts(@Query() query: ListShopProductsQueryDto) {
    return this.shopAdmin.listProducts(query);
  }

  @Get('products/:id')
  getProduct(@Param('id', ParseUUIDPipe) id: string) {
    return this.shopAdmin.getProduct(id);
  }

  @Post('products')
  createProduct(@CurrentStaff() staff: StaffTokenPayload, @Body() body: CreateShopProductDto) {
    return this.shopAdmin.createProduct(staff.sub, body);
  }

  /** Change any product detail, the price or stock, or hide it with `isActive: false` */
  @Patch('products/:id')
  updateProduct(
    @CurrentStaff() staff: StaffTokenPayload,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: UpdateShopProductDto,
  ) {
    return this.shopAdmin.updateProduct(staff.sub, id, body);
  }

  // ---- Returns -------------------------------------------------------------------------------

  @Get('returns')
  listReturns(@Query() query: ListShopReturnsQueryDto) {
    return this.shopAdmin.listReturns(query);
  }

  @Get('returns/:id')
  getReturn(@Param('id', ParseUUIDPipe) id: string) {
    return this.shopAdmin.getReturn(id);
  }

  /** The photo the patient sent with the return, if any */
  @Get('returns/:id/photo')
  async getReturnPhoto(@Param('id', ParseUUIDPipe) id: string): Promise<StreamableFile> {
    const photo = await this.shopAdmin.getReturnPhoto(id);
    return new StreamableFile(photo.image, { type: photo.contentType, length: photo.image.length });
  }

  /** submitted -> approved | rejected; approved -> refunded (refunds the card through Stripe) */
  // Safe to send again with the same Idempotency-Key header (optional): a repeat gets the first result
  @Idempotent({ optional: true })
  @Patch('returns/:id')
  updateReturn(
    @CurrentStaff() staff: StaffTokenPayload,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: UpdateShopReturnDto,
  ) {
    return this.shopAdmin.updateReturn(staff.sub, id, body);
  }
}
