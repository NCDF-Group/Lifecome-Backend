import { describe, expect, it, vi } from 'vitest';
import type Stripe from 'stripe';

import type { AppConfigService } from '../../common/config/configuration';
import type { Database } from '../../db/client';
import type { AuditService } from '../audit/audit.service';
import type { PatientService } from '../patient/patient.service';
import type { PaymentMethodsService } from '../payment-methods/payment-methods.service';
import type { PatientNotificationsService } from '../patient-notifications/patient-notifications.service';
import type { PatientEmailService } from '../patient-preferences/patient-email.service';
import { CheckoutOrderSchema, CreateShopReturnSchema } from './dto/shop.dto';
import { ShopAdminService } from './shop-admin.service';
import { ShopService } from './shop.service';
import type { StripeService } from './stripe.service';

/**
 * A fake database: every query chain records its calls, and each awaited query takes the next
 * result from `results`, in the order the code awaits them.
 */
function fakeDb(results: unknown[][]) {
  const calls: { method: string; args: unknown[] }[] = [];
  const chain = (): unknown =>
    new Proxy(
      {},
      {
        get(_target, prop: string) {
          if (prop === 'then') {
            const result = results.shift() ?? [];
            return (resolve: (value: unknown) => void) => resolve(result);
          }
          return (...args: unknown[]) => {
            calls.push({ method: prop, args });
            return chain();
          };
        },
      },
    );
  const db: Record<string, unknown> = {
    select: (...args: unknown[]) => (calls.push({ method: 'select', args }), chain()),
    insert: (...args: unknown[]) => (calls.push({ method: 'insert', args }), chain()),
    update: (...args: unknown[]) => (calls.push({ method: 'update', args }), chain()),
    delete: (...args: unknown[]) => (calls.push({ method: 'delete', args }), chain()),
    transaction: (run: (tx: unknown) => Promise<unknown>) => run(db),
  };
  const argsOf = (method: string) => calls.filter((call) => call.method === method).map((call) => call.args[0]);
  return { db: db as unknown as Database, argsOf };
}

const patients = {
  requireProfile: vi.fn().mockResolvedValue({ id: 'patient-1' }),
  getByUserAccountId: vi.fn().mockResolvedValue({ id: 'patient-1' }),
} as unknown as PatientService;
/** The private order lookup, stubbed in the returns tests */
type OwnOrderLookup = { getOwnOrder: () => Promise<unknown> };

/** The patient's Stripe customer, so Stripe's page can offer their saved cards */
const paymentMethods = { checkoutCustomerFor: vi.fn().mockResolvedValue('cus_1') } as unknown as PaymentMethodsService;
const config = { patientAppUrl: 'https://app.example.com' } as AppConfigService;

function fakeStripe(configured = true) {
  return {
    isConfigured: configured,
    createCheckoutSession: vi.fn().mockResolvedValue({ id: 'cs_test_1', url: 'https://checkout.stripe.com/c/pay/cs_test_1' }),
    retrieveSession: vi.fn(),
    expireSession: vi.fn().mockResolvedValue(undefined),
    refund: vi.fn().mockResolvedValue({ id: 're_1' }),
  };
}

const basketItem = {
  id: 'bi-1',
  productId: 'prod-d3',
  name: 'Vitamin D3',
  sku: 'LC-VITD3-30',
  packSize: '30 tablets',
  productType: 'Food supplement',
  pricePence: 800,
  imageUrl: null,
  stockQuantity: 10,
  isActive: true,
  quantity: 2,
  available: true,
};
const basket = { basketId: 'b-1', items: [basketItem], itemCount: 2, subtotalPence: 1600, deliveryPence: 395, totalPence: 1995 };

const checkoutInput = CheckoutOrderSchema.parse({
  shippingAddress: { recipientName: 'Alex Taylor', addressLine1: '12 Example Road', city: 'London', postcode: 'sw1a1aa' },
  contactEmail: 'alex.taylor@example.com',
  acceptTerms: true,
});

describe('checkout', () => {
  it('tidies the postcode and needs the shop terms agreed', () => {
    expect(checkoutInput.shippingAddress.postcode).toBe('SW1A 1AA');
    expect(CheckoutOrderSchema.safeParse({ ...checkoutInput, acceptTerms: false }).success).toBe(false);
    expect(
      CheckoutOrderSchema.safeParse({ ...checkoutInput, shippingAddress: { ...checkoutInput.shippingAddress, postcode: '12345' } }).success,
    ).toBe(false);
  });

  it('refuses to place an order when card payments are not set up', async () => {
    const { db, argsOf } = fakeDb([]);
    const service = new ShopService(db, patients, fakeStripe(false) as unknown as StripeService, config, paymentMethods);
    await expect(service.checkout('account-1', checkoutInput)).rejects.toMatchObject({ code: 'PAYMENTS_UNAVAILABLE' });
    expect(argsOf('insert')).toHaveLength(0);
  });

  it('refuses a basket with more than is in stock', async () => {
    const { db } = fakeDb([]);
    const service = new ShopService(db, patients, fakeStripe() as unknown as StripeService, config, paymentMethods);
    vi.spyOn(service, 'getBasket').mockResolvedValue({ ...basket, items: [{ ...basketItem, stockQuantity: 1 }] } as never);
    await expect(service.checkout('account-1', checkoutInput)).rejects.toMatchObject({ code: 'NOT_ENOUGH_STOCK' });
  });

  it('saves the order as awaiting payment and opens Stripe for the basket total', async () => {
    const order = { id: 'order-1', orderNumber: 'LC-SHOP-ABC123', totalPence: 1995 };
    const { db, argsOf } = fakeDb([[order], [], []]);
    const stripe = fakeStripe();
    const service = new ShopService(db, patients, stripe as unknown as StripeService, config, paymentMethods);
    vi.spyOn(service, 'getBasket').mockResolvedValue(basket as never);
    vi.spyOn(service as unknown as { abandonUnpaidOrders: () => Promise<void> }, 'abandonUnpaidOrders').mockResolvedValue();

    const result = await service.checkout('account-1', checkoutInput);

    const orderValues = argsOf('values').find((values) => (values as { orderNumber?: string }).orderNumber);
    expect(orderValues).toMatchObject({ status: 'pending', paymentStatus: 'pending', totalPence: 1995, contactEmail: 'alex.taylor@example.com' });
    expect(stripe.createCheckoutSession).toHaveBeenCalledWith(
      expect.objectContaining({
        orderId: 'order-1',
        lines: [
          { name: 'Vitamin D3', unitAmountPence: 800, quantity: 2 },
          { name: 'Standard delivery', unitAmountPence: 395, quantity: 1 },
        ],
        successUrl: expect.stringContaining('https://app.example.com/portal/services/wellbeing/shop/orders/order-1/confirmed'),
      }),
    );
    expect(result).toEqual({ order, checkoutUrl: 'https://checkout.stripe.com/c/pay/cs_test_1' });
  });
});

describe('payment confirmation', () => {
  const session = (amount: number) =>
    ({ id: 'cs_test_1', metadata: { orderId: 'order-1' }, amount_total: amount, currency: 'gbp', payment_intent: 'pi_1' }) as unknown as Stripe.Checkout.Session;
  const order = { id: 'order-1', totalPence: 1995, paymentStatus: 'pending', patientId: 'patient-1' };

  it('does not mark an order paid when Stripe took a different amount', async () => {
    const { db, argsOf } = fakeDb([[order]]);
    const service = new ShopService(db, patients, fakeStripe() as unknown as StripeService, config, paymentMethods);
    await service.markPaid(session(100));
    expect(argsOf('update')).toHaveLength(0);
  });

  it('marks the order paid, takes the items out of stock and empties the basket', async () => {
    const { db, argsOf } = fakeDb([[order], [{ ...order, paymentStatus: 'paid' }], [{ productId: 'prod-d3', quantity: 2 }], [], [{ id: 'b-1' }], []]);
    const service = new ShopService(db, patients, fakeStripe() as unknown as StripeService, config, paymentMethods);
    await service.markPaid(session(1995));

    expect(argsOf('set')[0]).toMatchObject({ status: 'processing', paymentStatus: 'paid', paymentReference: 'pi_1' });
    expect(argsOf('update')).toHaveLength(2); // the order, then the product's stock
    expect(argsOf('delete')).toHaveLength(1); // the basket items
  });

  it('does nothing more for a payment it has already recorded', async () => {
    const { db, argsOf } = fakeDb([[order], []]);
    const service = new ShopService(db, patients, fakeStripe() as unknown as StripeService, config, paymentMethods);
    await service.markPaid(session(1995));
    expect(argsOf('update')).toHaveLength(1);
    expect(argsOf('delete')).toHaveLength(0);
  });
});

describe('returns', () => {
  const input = CreateShopReturnSchema.parse({
    items: [{ orderItemId: '5b1d2c3e-1111-4a2b-9c3d-000000000001', quantity: 1 }],
    reason: 'arrived_damaged',
    acceptTerms: true,
  });
  const orderItem = { id: '5b1d2c3e-1111-4a2b-9c3d-000000000001', productName: 'Vitamin D3', quantity: 1, unitPricePence: 800 };

  it('needs the return terms agreed', () => {
    expect(CreateShopReturnSchema.safeParse({ ...input, acceptTerms: false }).success).toBe(false);
  });

  it('only accepts returns once the order has been dispatched', async () => {
    const { db } = fakeDb([]);
    const service = new ShopService(db, patients, fakeStripe() as unknown as StripeService, config, paymentMethods);
    vi.spyOn(service as unknown as OwnOrderLookup, 'getOwnOrder').mockResolvedValue({ id: 'order-1', status: 'processing', paymentStatus: 'paid' });
    await expect(service.createReturn('account-1', 'order-1', input)).rejects.toMatchObject({ code: 'ORDER_NOT_RETURNABLE' });
  });

  it('refuses to return an item already in a return request', async () => {
    const { db } = fakeDb([[orderItem], [{ items: [{ orderItemId: orderItem.id, quantity: 1 }] }]]);
    const service = new ShopService(db, patients, fakeStripe() as unknown as StripeService, config, paymentMethods);
    vi.spyOn(service as unknown as OwnOrderLookup, 'getOwnOrder').mockResolvedValue({ id: 'order-1', status: 'delivered', paymentStatus: 'paid' });
    await expect(service.createReturn('account-1', 'order-1', input)).rejects.toMatchObject({ code: 'RETURN_QUANTITY_TOO_HIGH' });
  });

  it('saves the return with the item price, for the refund later', async () => {
    const { db, argsOf } = fakeDb([[orderItem], [], [{ id: 'ret-1', reference: 'LC-RET-ABC123' }]]);
    const service = new ShopService(db, patients, fakeStripe() as unknown as StripeService, config, paymentMethods);
    vi.spyOn(service as unknown as OwnOrderLookup, 'getOwnOrder').mockResolvedValue({ id: 'order-1', patientId: 'patient-1', status: 'delivered', paymentStatus: 'paid' });

    const created = await service.createReturn('account-1', 'order-1', input);
    expect(argsOf('values')[0]).toMatchObject({
      reason: 'arrived_damaged',
      status: 'submitted',
      items: [{ orderItemId: orderItem.id, productName: 'Vitamin D3', quantity: 1, unitPricePence: 800 }],
    });
    expect(created).toMatchObject({ reference: 'LC-RET-ABC123', hasPhoto: false });
  });
});

describe('staff fulfilment', () => {
  const emails = { send: vi.fn().mockResolvedValue(undefined) } as unknown as PatientEmailService;
  const notifications = { notify: vi.fn().mockResolvedValue(undefined) } as unknown as PatientNotificationsService;
  const audit = { record: vi.fn().mockResolvedValue(undefined) } as unknown as AuditService;

  it("can't dispatch an order that hasn't been paid for", async () => {
    const { db } = fakeDb([[{ id: 'order-1', status: 'pending', paymentStatus: 'pending' }]]);
    const service = new ShopAdminService(db, audit, fakeStripe() as unknown as StripeService, emails, notifications);
    await expect(service.updateStatus('staff-1', 'order-1', { status: 'dispatched' })).rejects.toMatchObject({ code: 'ORDER_STATUS_NOT_ALLOWED' });
  });

  it('refunds a paid order in full when it is cancelled', async () => {
    const paidOrder = { id: 'order-1', status: 'processing', paymentStatus: 'paid', paymentReference: 'pi_1', totalPence: 1995, refundedPence: 0 };
    const { db } = fakeDb([[paidOrder], [{ ...paidOrder, status: 'cancelled' }], [{ ...paidOrder, status: 'cancelled', paymentStatus: 'refunded' }]]);
    const stripe = fakeStripe();
    const service = new ShopAdminService(db, audit, stripe as unknown as StripeService, emails, notifications);

    const result = await service.updateStatus('staff-1', 'order-1', { status: 'cancelled' });
    expect(stripe.refund).toHaveBeenCalledWith('pi_1', 1995, 'lifecome:refund:shop-order-cancel:order-1');
    expect(result).toMatchObject({ paymentStatus: 'refunded' });
  });

  it('refunds an approved return for the returned items, and no more than is left', async () => {
    const request = { id: 'ret-1', orderId: 'order-1', status: 'approved', items: [{ unitPricePence: 800, quantity: 1 }] };
    const order = { id: 'order-1', paymentReference: 'pi_1', totalPence: 1995, refundedPence: 0 };
    const stripe = fakeStripe();

    const { db } = fakeDb([[order], [], [{ ...request, status: 'refunded' }]]);
    const service = new ShopAdminService(db, audit, stripe as unknown as StripeService, emails, notifications);
    vi.spyOn(service, 'getReturn').mockResolvedValue(request as never);
    await service.updateReturn('staff-1', 'ret-1', { status: 'refunded' });
    expect(stripe.refund).toHaveBeenCalledWith('pi_1', 800, 'lifecome:refund:shop-return:ret-1');

    const { db: db2 } = fakeDb([[{ ...order, refundedPence: 1500 }]]);
    const service2 = new ShopAdminService(db2, audit, stripe as unknown as StripeService, emails, notifications);
    vi.spyOn(service2, 'getReturn').mockResolvedValue(request as never);
    await expect(service2.updateReturn('staff-1', 'ret-1', { status: 'refunded' })).rejects.toMatchObject({ code: 'REFUND_TOO_HIGH' });
  });
});
