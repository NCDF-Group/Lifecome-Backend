import { describe, expect, it, vi } from 'vitest';
import type Stripe from 'stripe';

import type { AppConfigService } from '../../common/config/configuration';
import type { Database } from '../../db/client';
import type { AuditService } from '../audit/audit.service';
import type { BookingService } from '../booking/booking.service';
import type { PatientService } from '../patient/patient.service';
import type { PaymentMethodsService } from '../payment-methods/payment-methods.service';
import type { StripeService } from '../shop/stripe.service';
import { AppointmentPaymentsService } from './appointment-payments.service';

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

const attempt = { id: 'attempt-1', appointmentId: 'appt-1', amountKobo: 6500, status: 'pending' };
const paidSession = {
  id: 'cs_test_1',
  payment_status: 'paid',
  amount_total: 6500,
  currency: 'gbp',
  metadata: { kind: 'appointment', orderId: 'attempt-1' },
  payment_intent: 'pi_1',
} as unknown as Stripe.Checkout.Session;
const completed = { type: 'checkout.session.completed', data: { object: paidSession } } as unknown as Stripe.Event;

const audit = { record: vi.fn().mockResolvedValue(undefined) } as unknown as AuditService;
const config = { patientAppUrl: 'https://www.lifecomelive.com' } as unknown as AppConfigService;
const patients = {} as PatientService;
const paymentMethods = {} as PaymentMethodsService;

function setup(dbResults: unknown[][], appointmentStatus: string) {
  const booking = {
    getById: vi.fn().mockResolvedValue({ id: 'appt-1', status: appointmentStatus, availabilitySlotId: 'slot-1', createdAt: new Date() }),
    confirm: vi.fn().mockResolvedValue(undefined),
    getForPatient: vi.fn().mockResolvedValue({ id: 'appt-1', status: 'slot_held', startsAt: new Date(Date.now() + 86_400_000) }),
  };
  const stripe = {
    isConfigured: true,
    retrieveSession: vi.fn().mockResolvedValue(paidSession),
    refund: vi.fn().mockResolvedValue({}),
    expireSession: vi.fn().mockResolvedValue(undefined),
  };
  const service = new AppointmentPaymentsService(
    fakeDb(dbResults),
    booking as unknown as BookingService,
    patients,
    paymentMethods,
    stripe as unknown as StripeService,
    audit,
    config,
  );
  return { service, booking, stripe };
}

describe('paying for a booking', () => {
  it('confirms the held booking once Stripe says it is paid', async () => {
    const { service, booking, stripe } = setup([[attempt], [{ ...attempt, status: 'successful' }], []], 'slot_held');
    await service.handleWebhookEvent(completed);
    expect(booking.confirm).toHaveBeenCalledWith('appt-1');
    expect(stripe.refund).not.toHaveBeenCalled();
  });

  it('counts a payment once when the webhook and the patient return both report it', async () => {
    // The status update finds nothing left to change: the other caller already recorded it
    const { service, booking } = setup([[attempt], []], 'slot_held');
    await service.handleWebhookEvent(completed);
    expect(booking.confirm).not.toHaveBeenCalled();
  });

  it('refunds a payment for a booking that was cancelled meanwhile', async () => {
    const { service, booking, stripe } = setup([[attempt], [{ ...attempt, status: 'successful' }], []], 'cancelled');
    await service.handleWebhookEvent(completed);
    expect(booking.confirm).not.toHaveBeenCalled();
    expect(stripe.refund).toHaveBeenCalledWith('pi_1', 6500, 'lifecome:refund:appointment:attempt-1');
  });

  it('refunds when the time went to another patient after the hold ran out', async () => {
    const { service, booking, stripe } = setup([[attempt], [{ ...attempt, status: 'successful' }], [{ id: 'appt-2' }], [], []], 'slot_held');
    await service.handleWebhookEvent(completed);
    expect(booking.confirm).not.toHaveBeenCalled();
    expect(stripe.refund).toHaveBeenCalled();
  });

  it("ignores a Stripe amount that doesn't match the booking", async () => {
    const { service, booking } = setup([[{ ...attempt, amountKobo: 4500 }]], 'slot_held');
    await service.handleWebhookEvent(completed);
    expect(booking.confirm).not.toHaveBeenCalled();
  });

  it('only sends the patient back to pages in the patient app', async () => {
    const { service } = setup([], 'slot_held');
    await expect(
      service.startCheckout('account-1', 'appt-1', { successPath: '/portal//evil.example', cancelPath: '/portal/appointments' }),
    ).rejects.toMatchObject({ code: 'INVALID_RETURN_PATH' });
  });

  it('closes the unpaid Stripe page and frees the time when the patient comes back without paying', async () => {
    const openSession = { ...paidSession, payment_status: 'unpaid', status: 'open' };
    const { service, booking, stripe } = setup(
      [[{ ...attempt, gatewayReference: 'cs_test_1' }], [], [{ id: 'appt-1', availabilitySlotId: 'slot-1', createdAt: new Date() }], [], []],
      'slot_held',
    );
    stripe.retrieveSession.mockResolvedValue(openSession);
    await service.abandonForPatient('account-1', 'appt-1');
    expect(stripe.expireSession).toHaveBeenCalledWith('cs_test_1');
    expect(booking.confirm).not.toHaveBeenCalled();
  });

  it('keeps a payment that went through just before the patient came back, and confirms the booking', async () => {
    const { service, booking, stripe } = setup(
      [[{ ...attempt, gatewayReference: 'cs_test_1' }], [attempt], [{ ...attempt, status: 'successful' }], []],
      'slot_held',
    );
    await service.abandonForPatient('account-1', 'appt-1');
    expect(booking.confirm).toHaveBeenCalledWith('appt-1');
    expect(stripe.expireSession).not.toHaveBeenCalled();
  });
});
