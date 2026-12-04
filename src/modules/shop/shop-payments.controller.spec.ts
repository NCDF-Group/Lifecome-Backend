import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import Stripe from 'stripe';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import type { AppConfigService } from '../../common/config/configuration';
import { LabTestsService } from '../lab-tests/lab-tests.service';
import { AppointmentPaymentsService } from '../payment/appointment-payments.service';
import { ShopPaymentsController } from './shop-payments.controller';
import { ShopService } from './shop.service';
import { StripeWebhookEventsService } from './stripe-webhook-events.service';
import { StripeService } from './stripe.service';

const WEBHOOK_SECRET = 'whsec_test_secret_for_signature_checks';

/** The handled-events table, in memory: an event id can be claimed once until it's released */
function fakeEvents() {
  const claimed = new Set<string>();
  return {
    claim: vi.fn((event: { id: string }) => {
      if (claimed.has(event.id)) return Promise.resolve(false);
      claimed.add(event.id);
      return Promise.resolve(true);
    }),
    release: vi.fn((eventId: string) => {
      claimed.delete(eventId);
      return Promise.resolve();
    }),
  };
}

/** Boots the webhook route on Fastify with raw bodies on, as main.ts does, and sends it signed events. */
describe('Stripe webhook', () => {
  let app: NestFastifyApplication;
  const handleWebhookEvent = vi.fn().mockResolvedValue(undefined);
  const handleTestWebhookEvent = vi.fn().mockResolvedValue(undefined);
  const signer = new Stripe('sk_test_signer');

  beforeAll(async () => {
    const config = { stripeSecretKey: 'sk_test_x', stripeWebhookSecret: WEBHOOK_SECRET } as AppConfigService;
    const moduleRef = await Test.createTestingModule({
      controllers: [ShopPaymentsController],
      providers: [
        { provide: StripeService, useValue: new StripeService(config) },
        { provide: ShopService, useValue: { handleWebhookEvent } },
        { provide: LabTestsService, useValue: { handleWebhookEvent: handleTestWebhookEvent } },
        { provide: AppointmentPaymentsService, useValue: { handleWebhookEvent: vi.fn() } },
        { provide: StripeWebhookEventsService, useValue: fakeEvents() },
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

describe('Stripe webhook routing', () => {
  /** Sends one signed event with this metadata kind, and reports which handler got it */
  async function route(kind: string) {
    const config = { stripeSecretKey: 'sk_test_x', stripeWebhookSecret: WEBHOOK_SECRET } as AppConfigService;
    const handlers = {
      shop: vi.fn().mockResolvedValue(undefined),
      tests: vi.fn().mockResolvedValue(undefined),
      appointments: vi.fn().mockResolvedValue(undefined),
    };
    const moduleRef = await Test.createTestingModule({
      controllers: [ShopPaymentsController],
      providers: [
        { provide: StripeService, useValue: new StripeService(config) },
        { provide: ShopService, useValue: { handleWebhookEvent: handlers.shop } },
        { provide: LabTestsService, useValue: { handleWebhookEvent: handlers.tests } },
        { provide: AppointmentPaymentsService, useValue: { handleWebhookEvent: handlers.appointments } },
        { provide: StripeWebhookEventsService, useValue: fakeEvents() },
      ],
    }).compile();
    const app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter(), { rawBody: true });
    await app.init();
    await app.getHttpAdapter().getInstance().ready();

    const payload = JSON.stringify({
      id: 'evt_2',
      object: 'event',
      type: 'checkout.session.completed',
      data: { object: { id: 'cs_test_2', object: 'checkout.session', payment_status: 'paid', metadata: { kind, orderId: 'order-1' } } },
    });
    const signature = new Stripe('sk_test_signer').webhooks.generateTestHeaderString({ payload, secret: WEBHOOK_SECRET });
    const response = await app.inject({
      method: 'POST',
      url: '/shop/payments/webhook',
      headers: { 'content-type': 'application/json', 'stripe-signature': signature },
      payload,
    });
    await app.close();
    expect(response.statusCode).toBe(200);
    return handlers;
  }

  it('hands a health-check payment to Tests and health checks, not the shop', async () => {
    const handlers = await route('test_order');
    expect(handlers.tests).toHaveBeenCalledWith(expect.objectContaining({ id: 'evt_2' }));
    expect(handlers.shop).not.toHaveBeenCalled();
  });

  it('hands a GP or wellbeing booking payment to booking payments', async () => {
    const handlers = await route('appointment');
    expect(handlers.appointments).toHaveBeenCalledWith(expect.objectContaining({ id: 'evt_2' }));
    expect(handlers.shop).not.toHaveBeenCalled();
    expect(handlers.tests).not.toHaveBeenCalled();
  });

  it('leaves a saved-card setup alone', async () => {
    const handlers = await route('card_setup');
    expect(handlers.shop).not.toHaveBeenCalled();
    expect(handlers.tests).not.toHaveBeenCalled();
    expect(handlers.appointments).not.toHaveBeenCalled();
  });
});

describe('Stripe sending the same event again', () => {
  const config = { stripeSecretKey: 'sk_test_x', stripeWebhookSecret: WEBHOOK_SECRET } as AppConfigService;
  const signer = new Stripe('sk_test_signer');
  const payload = JSON.stringify({
    id: 'evt_3',
    object: 'event',
    type: 'checkout.session.completed',
    data: { object: { id: 'cs_test_3', object: 'checkout.session', payment_status: 'paid', metadata: { kind: 'shop_order', orderId: 'order-3' } } },
  });

  async function boot(handleWebhookEvent: ReturnType<typeof vi.fn>) {
    const moduleRef = await Test.createTestingModule({
      controllers: [ShopPaymentsController],
      providers: [
        { provide: StripeService, useValue: new StripeService(config) },
        { provide: ShopService, useValue: { handleWebhookEvent } },
        { provide: LabTestsService, useValue: { handleWebhookEvent: vi.fn() } },
        { provide: AppointmentPaymentsService, useValue: { handleWebhookEvent: vi.fn() } },
        { provide: StripeWebhookEventsService, useValue: fakeEvents() },
      ],
    }).compile();
    const app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter(), { rawBody: true });
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    const deliver = () =>
      app.inject({
        method: 'POST',
        url: '/shop/payments/webhook',
        headers: { 'content-type': 'application/json', 'stripe-signature': signer.webhooks.generateTestHeaderString({ payload, secret: WEBHOOK_SECRET }) },
        payload,
      });
    return { app, deliver };
  }

  it('acts on an event once, and acknowledges the repeat', async () => {
    const handleWebhookEvent = vi.fn().mockResolvedValue(undefined);
    const { app, deliver } = await boot(handleWebhookEvent);
    const first = await deliver();
    const repeat = await deliver();
    await app.close();
    expect(first.statusCode).toBe(200);
    expect(repeat.statusCode).toBe(200);
    expect(repeat.json()).toMatchObject({ received: true, duplicate: true });
    expect(handleWebhookEvent).toHaveBeenCalledTimes(1);
  });

  it("handles Stripe's retry in full when the first delivery failed", async () => {
    const handleWebhookEvent = vi.fn().mockRejectedValueOnce(new Error('database unavailable')).mockResolvedValue(undefined);
    const { app, deliver } = await boot(handleWebhookEvent);
    const failed = await deliver();
    const retried = await deliver();
    await app.close();
    expect(failed.statusCode).toBe(500);
    expect(retried.statusCode).toBe(200);
    expect(retried.json()).toEqual({ received: true });
    expect(handleWebhookEvent).toHaveBeenCalledTimes(2);
  });
});
