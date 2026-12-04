import Stripe from 'stripe';
import { describe, expect, it, vi } from 'vitest';

import type { AppConfigService } from '../../common/config/configuration';
import { StripeService, digestOf, stripeIdempotencyKey } from './stripe.service';

const config = { stripeSecretKey: 'sk_test_x' } as AppConfigService;

/** A StripeService whose Stripe client is a set of mocks, so the options of each call can be read */
function setup() {
  const client = {
    checkout: { sessions: { create: vi.fn().mockResolvedValue({ id: 'cs_1' }), expire: vi.fn().mockResolvedValue({ id: 'cs_1' }) } },
    customers: { create: vi.fn().mockResolvedValue({ id: 'cus_1' }) },
    paymentMethods: { update: vi.fn().mockResolvedValue({ id: 'pm_1' }), detach: vi.fn().mockResolvedValue({ id: 'pm_1' }) },
    refunds: { create: vi.fn().mockResolvedValue({ id: 're_1' }) },
  };
  const service = new StripeService(config);
  (service as unknown as { client: unknown }).client = client;
  return { service, client };
}

/** The idempotency key a mocked Stripe call was made with */
const keyOf = (call: unknown[]) => (call[call.length - 1] as { idempotencyKey?: string }).idempotencyKey;

describe('idempotency keys on Stripe requests', () => {
  it('opens one payment page per order, however often it is asked for', async () => {
    const { service, client } = setup();
    const input = { kind: 'test_order' as const, orderId: 'order-1', orderNumber: 'LC-TEST-1', lines: [], successUrl: 'https://x/s', cancelUrl: 'https://x/c' };
    await service.createCheckoutSession(input);
    await service.createCheckoutSession(input);
    const keys = client.checkout.sessions.create.mock.calls.map(keyOf);
    expect(keys).toEqual(['lifecome:checkout:test_order:order-1', 'lifecome:checkout:test_order:order-1']);
  });

  it('keys closing a payment page, saving a card for reuse and removing a card by what they act on', async () => {
    const { service, client } = setup();
    await service.expireSession('cs_9');
    await service.offerCardAtCheckout('pm_9');
    await service.detachCard('pm_9');
    expect(keyOf(client.checkout.sessions.expire.mock.calls[0])).toBe('lifecome:checkout-expire:cs_9');
    expect(keyOf(client.paymentMethods.update.mock.calls[0])).toBe('lifecome:card-redisplay:pm_9');
    expect(keyOf(client.paymentMethods.detach.mock.calls[0])).toBe('lifecome:card-detach:pm_9');
  });

  it('gets the same customer back for the same details, and never puts the email in the key', async () => {
    const { service, client } = setup();
    await service.createCustomer({ patientId: 'p-1', email: 'jo@example.com', name: 'Jo Bloggs' });
    await service.createCustomer({ patientId: 'p-1', email: 'jo@example.com', name: 'Jo Bloggs' });
    await service.createCustomer({ patientId: 'p-1', email: 'new@example.com', name: 'Jo Bloggs' });
    const [first, same, changed] = client.customers.create.mock.calls.map(keyOf);
    expect(first).toBe(same);
    expect(changed).not.toBe(first);
    expect(first).toBe(`lifecome:customer:p-1:${digestOf('jo@example.com', 'Jo Bloggs')}`);
    expect(first).not.toContain('jo@example.com');
  });

  it('gives each "Add a card" its own page', async () => {
    const { service, client } = setup();
    const input = { customerId: 'cus_1', successUrl: 'https://x/s', cancelUrl: 'https://x/c' };
    await service.createSetupSession(input);
    await service.createSetupSession(input);
    const [first, second] = client.checkout.sessions.create.mock.calls.map(keyOf);
    expect(first).toMatch(/^lifecome:card-setup:cus_1:/);
    expect(second).not.toBe(first);
  });

  it('sends a refund with the key that names what it is for', async () => {
    const { service, client } = setup();
    await service.refund('pi_1', 500, stripeIdempotencyKey('refund', 'shop-return', 'ret-1'));
    expect(client.refunds.create).toHaveBeenCalledWith({ payment_intent: 'pi_1', amount: 500 }, { idempotencyKey: 'lifecome:refund:shop-return:ret-1' });
  });

  it('reports a key Stripe has seen with other details as a conflict to try again', async () => {
    const { service, client } = setup();
    client.refunds.create.mockRejectedValue(
      new Stripe.errors.StripeIdempotencyError({ type: 'idempotency_error', message: 'Keys for idempotent requests can only be used with the same parameters' }),
    );
    await expect(service.refund('pi_1', 700, 'lifecome:refund:shop-return:ret-1')).rejects.toMatchObject({ code: 'PAYMENT_REQUEST_CONFLICT' });
  });

  it("refuses a key longer than Stripe's 255-character limit", () => {
    expect(() => stripeIdempotencyKey('refund', 'x'.repeat(260))).toThrow(/255/);
  });
});
