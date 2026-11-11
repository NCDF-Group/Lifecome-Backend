import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import Stripe from 'stripe';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import type { AppConfigService } from '../../common/config/configuration';
import { ShopPaymentsController } from './shop-payments.controller';
import { ShopService } from './shop.service';
import { StripeService } from './stripe.service';

const WEBHOOK_SECRET = 'whsec_test_secret_for_signature_checks';

/** Boots the webhook route on Fastify with raw bodies on, as main.ts does, and sends it signed events. */
describe('Stripe webhook', () => {
  let app: NestFastifyApplication;
  const handleWebhookEvent = vi.fn().mockResolvedValue(undefined);
  const signer = new Stripe('sk_test_signer');

  beforeAll(async () => {
    const config = { stripeSecretKey: 'sk_test_x', stripeWebhookSecret: WEBHOOK_SECRET } as AppConfigService;
    const moduleRef = await Test.createTestingModule({
      controllers: [ShopPaymentsController],
      providers: [
        { provide: StripeService, useValue: new StripeService(config) },
        { provide: ShopService, useValue: { handleWebhookEvent } },
      ],
    }).compile();
    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter(), { rawBody: true });
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  });

  afterAll(async () => {
    await app.close();
  });

  const payload = JSON.stringify({
    id: 'evt_1',
    object: 'event',
    type: 'checkout.session.completed',
    data: { object: { id: 'cs_test_1', object: 'checkout.session', payment_status: 'paid' } },
  });

  const post = (body: string, signature: string) =>
    app.inject({ method: 'POST', url: '/shop/payments/webhook', headers: { 'content-type': 'application/json', 'stripe-signature': signature }, payload: body });

  it('accepts an event signed with the webhook secret', async () => {
    const signature = signer.webhooks.generateTestHeaderString({ payload, secret: WEBHOOK_SECRET });
    const response = await post(payload, signature);
    expect(response.statusCode).toBe(200);
    expect(handleWebhookEvent).toHaveBeenCalledWith(expect.objectContaining({ id: 'evt_1', type: 'checkout.session.completed' }));
  });

  it('rejects an event signed with another secret, so nobody can mark an order paid', async () => {
    handleWebhookEvent.mockClear();
    const signature = signer.webhooks.generateTestHeaderString({ payload, secret: 'whsec_someone_else' });
    const response = await post(payload, signature);
    expect(response.statusCode).toBe(400);
    expect(handleWebhookEvent).not.toHaveBeenCalled();
  });

  it('rejects a signed event whose body was changed', async () => {
    handleWebhookEvent.mockClear();
    const signature = signer.webhooks.generateTestHeaderString({ payload, secret: WEBHOOK_SECRET });
    const response = await post(payload.replace('"paid"', '"unpaid"'), signature);
    expect(response.statusCode).toBe(400);
    expect(handleWebhookEvent).not.toHaveBeenCalled();
  });
});
