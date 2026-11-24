import { describe, expect, it, vi } from 'vitest';

import type { AppConfigService } from '../../common/config/configuration';
import type { Database } from '../../db/client';
import type { PatientService } from '../patient/patient.service';
import type { StripeService } from '../shop/stripe.service';
import { PaymentMethodsService } from './payment-methods.service';

/** Each awaited query resolves to the next entry of `results` */
function fakeDb(results: unknown[][]) {
  const chain = (): unknown =>
    new Proxy(
      {},
      {
        get(_target, prop: string) {
          if (prop === 'then') {
            const result = results.shift() ?? [];
            return (resolve: (value: unknown) => void) => resolve(result);
          }
          return () => chain();
        },
      },
    );
  return chain() as Database;
}

const patient = { id: 'patient-1', firstName: 'Ada', lastName: 'Lovelace' };
const patients = {
  requireProfile: vi.fn().mockResolvedValue(patient),
  getByUserAccountId: vi.fn().mockResolvedValue(patient),
} as unknown as PatientService;
const config = { patientAppUrl: 'https://www.lifecomelive.com' } as unknown as AppConfigService;

const card = {
  id: 'pm_123',
  created: 1_795_000_000,
  card: { brand: 'visa', last4: '4242', exp_month: 12, exp_year: 2029, wallet: null },
};

function fakeStripe(overrides: Record<string, unknown> = {}) {
  return {
    isConfigured: true,
    listCards: vi.fn().mockResolvedValue([card]),
    offerCardAtCheckout: vi.fn().mockResolvedValue(undefined),
    detachCard: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  } as unknown as StripeService & Record<string, ReturnType<typeof vi.fn>>;
}

const stored = [{ id: 'cus_mine' }];

describe('saved cards', () => {
  it('lists nothing, without asking Stripe, before the patient has a Stripe customer', async () => {
    const stripe = fakeStripe();
    const service = new PaymentMethodsService(fakeDb([[]]), patients, stripe, config);
    expect(await service.listMine('account-1')).toEqual([]);
    expect(stripe.listCards).not.toHaveBeenCalled();
  });

  it('shows only the safe card details', async () => {
    const service = new PaymentMethodsService(fakeDb([stored]), patients, fakeStripe(), config);
    expect(await service.listMine('account-1')).toEqual([
      { id: 'pm_123', brand: 'visa', last4: '4242', expMonth: 12, expYear: 2029, wallet: null, addedAt: expect.any(String) },
    ]);
  });

  it("won't confirm another customer's card setup", async () => {
    const stripe = fakeStripe({
      retrieveSetupSession: vi.fn().mockResolvedValue({ mode: 'setup', status: 'complete', customer: 'cus_other', setup_intent: { payment_method: 'pm_x' } }),
    });
    const service = new PaymentMethodsService(fakeDb([stored]), patients, stripe, config);
    await expect(service.confirmSetup('account-1', 'cs_test_1')).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(stripe.offerCardAtCheckout).not.toHaveBeenCalled();
  });

  it('offers a newly saved card at later checkouts', async () => {
    const stripe = fakeStripe({
      retrieveSetupSession: vi.fn().mockResolvedValue({ mode: 'setup', status: 'complete', customer: 'cus_mine', setup_intent: { payment_method: 'pm_123' } }),
    });
    const service = new PaymentMethodsService(fakeDb([stored]), patients, stripe, config);
    expect(await service.confirmSetup('account-1', 'cs_test_1')).toHaveLength(1);
    expect(stripe.offerCardAtCheckout).toHaveBeenCalledWith('pm_123');
  });

  it("says so when the patient left Stripe's page before saving", async () => {
    const stripe = fakeStripe({
      retrieveSetupSession: vi.fn().mockResolvedValue({ mode: 'setup', status: 'open', customer: 'cus_mine', setup_intent: null }),
    });
    const service = new PaymentMethodsService(fakeDb([stored]), patients, stripe, config);
    await expect(service.confirmSetup('account-1', 'cs_test_1')).rejects.toMatchObject({ code: 'CARD_SETUP_INCOMPLETE' });
  });

  it("won't remove a card that belongs to another customer", async () => {
    const stripe = fakeStripe({ retrievePaymentMethod: vi.fn().mockResolvedValue({ ...card, customer: 'cus_other' }) });
    const service = new PaymentMethodsService(fakeDb([stored]), patients, stripe, config);
    await expect(service.removeMine('account-1', 'pm_123')).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(stripe.detachCard).not.toHaveBeenCalled();
  });

  it('removes one of their own cards', async () => {
    const stripe = fakeStripe({ retrievePaymentMethod: vi.fn().mockResolvedValue({ ...card, customer: 'cus_mine' }) });
    const service = new PaymentMethodsService(fakeDb([stored]), patients, stripe, config);
    await service.removeMine('account-1', 'pm_123');
    expect(stripe.detachCard).toHaveBeenCalledWith('pm_123');
  });

  it('still lets checkout open with just the email if Stripe cannot create the customer', async () => {
    const stripe = fakeStripe({ createCustomer: vi.fn().mockRejectedValue(new Error('Stripe is down')) });
    const service = new PaymentMethodsService(fakeDb([[]]), patients, stripe, config);
    expect(await service.checkoutCustomerFor(patient as never, 'ada@example.com')).toBeUndefined();
  });
});
