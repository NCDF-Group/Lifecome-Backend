import { Controller, Headers, HttpCode, HttpStatus, Post, Req, type RawBodyRequest } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import type { FastifyRequest } from 'fastify';

import { AppException } from '../../common/errors/app-exception';
import { LabTestsService } from '../lab-tests/lab-tests.service';
import { AppointmentPaymentsService } from '../payment/appointment-payments.service';
import { ShopService } from './shop.service';
import { StripeWebhookEventsService } from './stripe-webhook-events.service';
import { StripeService, checkoutKindOf } from './stripe.service';

/**
 * `POST /shop/payments/webhook` - Stripe tells us a Checkout payment succeeded or expired. Only a
 * request signed with STRIPE_WEBHOOK_SECRET is trusted, so nobody else can mark an order paid.
 */
@ApiExcludeController()
@Controller('shop/payments')
export class ShopPaymentsController {
  constructor(
    private readonly shop: ShopService,
    private readonly tests: LabTestsService,
    private readonly appointments: AppointmentPaymentsService,
    private readonly stripe: StripeService,
    private readonly events: StripeWebhookEventsService,
  ) {}

  @Post('webhook')
  @HttpCode(HttpStatus.OK)
  async webhook(@Req() request: RawBodyRequest<FastifyRequest>, @Headers('stripe-signature') signature?: string) {
    if (!signature || !request.rawBody) {
      throw new AppException('WEBHOOK_SIGNATURE_MISSING', 'The webhook signature is missing.', HttpStatus.BAD_REQUEST);
    }
    const event = this.stripe.constructWebhookEvent(request.rawBody, signature);
    // Stripe can send an event again; a repeat is acknowledged without acting on it twice
    if (!(await this.events.claim(event))) return { received: true, duplicate: true };
    try {
      // One Stripe endpoint serves the shop, self-pay health checks and GP and wellbeing bookings. A saved
      // card (Payment methods) is confirmed when the patient comes back from Stripe, so its events need nothing here.
      const kind = checkoutKindOf(event);
      if (kind === 'test_order') await this.tests.handleWebhookEvent(event);
      else if (kind === 'appointment') await this.appointments.handleWebhookEvent(event);
      else if (kind === 'shop_order') await this.shop.handleWebhookEvent(event);
    } catch (cause) {
      // Not handled, so Stripe's retry must be: the claim is given back and Stripe sees the error
      await this.events.release(event.id);
      throw cause;
    }
    return { received: true };
  }
}
