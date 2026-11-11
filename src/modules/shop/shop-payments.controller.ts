import { Controller, Headers, HttpCode, HttpStatus, Post, Req, type RawBodyRequest } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import type { FastifyRequest } from 'fastify';

import { AppException } from '../../common/errors/app-exception';
import { ShopService } from './shop.service';
import { StripeService } from './stripe.service';

/**
 * `POST /shop/payments/webhook` - Stripe tells us a Checkout payment succeeded or expired. Only a
 * request signed with STRIPE_WEBHOOK_SECRET is trusted, so nobody else can mark an order paid.
 */
@ApiExcludeController()
@Controller('shop/payments')
export class ShopPaymentsController {
  constructor(
    private readonly shop: ShopService,
    private readonly stripe: StripeService,
  ) {}

  @Post('webhook')
  @HttpCode(HttpStatus.OK)
  async webhook(@Req() request: RawBodyRequest<FastifyRequest>, @Headers('stripe-signature') signature?: string) {
    if (!signature || !request.rawBody) {
      throw new AppException('WEBHOOK_SIGNATURE_MISSING', 'The webhook signature is missing.', HttpStatus.BAD_REQUEST);
    }
    const event = this.stripe.constructWebhookEvent(request.rawBody, signature);
    await this.shop.handleWebhookEvent(event);
    return { received: true };
  }
}
