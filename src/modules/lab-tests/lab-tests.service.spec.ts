import { describe, expect, it, vi } from 'vitest';

import type { Database } from '../../db/client';
import type { AppConfigService } from '../../common/config/configuration';
import type { AuditService } from '../audit/audit.service';
import type { PatientNotificationsService } from '../patient-notifications/patient-notifications.service';
import type { PatientService } from '../patient/patient.service';
import type { PaymentMethodsService } from '../payment-methods/payment-methods.service';
import type { StripeService } from '../shop/stripe.service';
import { ReleaseTestResultSchema, UpdateTestOrderSchema } from './dto/lab-tests.dto';
import { LabTestsService } from './lab-tests.service';

/** A fake database: each awaited query takes the next result, in the order the code awaits them */
function fakeDb(results: unknown[][]) {
  const sets: unknown[] = [];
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
            if (prop === 'set' || prop === 'values') sets.push(args[0]);
            return chain();
          };
        },
      },
    );
  const db: Record<string, unknown> = {
    select: () => chain(),
    insert: () => chain(),
    update: () => chain(),
    transaction: (run: (tx: unknown) => Promise<unknown>) => run(db),
  };
  return { db: db as unknown as Database, sets };
}

const patients = { requireProfile: vi.fn().mockResolvedValue({ id: 'patient-1' }) } as unknown as PatientService;
const audit = { record: vi.fn().mockResolvedValue(undefined) } as unknown as AuditService;
const stripe = { isConfigured: false } as unknown as StripeService;
const config = { patientAppUrl: 'http://localhost:3000' } as unknown as AppConfigService;
const notify = vi.fn<PatientNotificationsService['notify']>().mockResolvedValue(undefined);
const notifications = { notify } as unknown as PatientNotificationsService;
const paymentMethods = { checkoutCustomerFor: vi.fn().mockResolvedValue(undefined) } as unknown as PaymentMethodsService;
const order = (status: string) => ({ id: 'order-1', patientId: 'patient-1', status });

describe('a patient viewing a test', () => {
  it('sees no result until it has been released', async () => {
    const { db } = fakeDb([[order('clinical_review')]]);
    const service = new LabTestsService(db, patients, audit, stripe, config, notifications, paymentMethods);
    expect((await service.getMyOrder('account-1', 'order-1')).result).toBeNull();
  });

  it('sees the reviewed result once it is available', async () => {
    const result = { findings: 'No infection detected', interpretation: 'x', nextStep: 'y', followUpRequired: false, reviewerName: 'Dr A', reviewedAt: new Date(), reviewedByStaffId: 'staff-1' };
    const { db } = fakeDb([[order('results_available')], [result]]);
    const service = new LabTestsService(db, patients, audit, stripe, config, notifications, paymentMethods);
    const viewed = await service.getMyOrder('account-1', 'order-1');
    expect(viewed.result).toMatchObject({ findings: 'No infection detected', reviewerName: 'Dr A' });
    expect(viewed.result).not.toHaveProperty('reviewedByStaffId');
  });
});

describe('staff moving a test on', () => {
  it('follows the collection, laboratory and review stages in order', async () => {
    const { db, sets } = fakeDb([[order('sample_collected')], [], [{ ...order('laboratory_processing') }]]);
    const service = new LabTestsService(db, patients, audit, stripe, config, notifications, paymentMethods);
    await service.adminUpdateOrder('staff-1', 'order-1', { status: 'laboratory_processing' });
    expect(sets[0]).toMatchObject({ status: 'laboratory_processing', laboratoryReceivedAt: expect.any(Date) });
  });

  it("can't skip straight to clinical review from the appointment", async () => {
    const { db } = fakeDb([[order('appointment_arranged')], []]);
    const service = new LabTestsService(db, patients, audit, stripe, config, notifications, paymentMethods);
    await expect(service.adminUpdateOrder('staff-1', 'order-1', { status: 'clinical_review' })).rejects.toMatchObject({ code: 'TEST_STATUS_NOT_ALLOWED' });
  });

  it("can't mark results available without releasing a result", () => {
    expect(UpdateTestOrderSchema.safeParse({ status: 'results_available' }).success).toBe(false);
  });

  it('releases a reviewed result, making it available to the patient', async () => {
    const input = ReleaseTestResultSchema.parse({ findings: 'No infection detected', interpretation: 'Timing affects what a result can exclude', nextStep: 'Repeat if symptoms continue' });
    const { db, sets } = fakeDb([[order('clinical_review')], [], [{ name: 'Dr A Clinician' }], [{ ...order('results_available') }], [{ id: 'result-1' }]]);
    const service = new LabTestsService(db, patients, audit, stripe, config, notifications, paymentMethods);
    const released = await service.adminReleaseResult('staff-1', 'order-1', input);
    expect(sets[0]).toMatchObject({ status: 'results_available', resultsAvailableAt: expect.any(Date) });
    expect(sets[1]).toMatchObject({ orderId: 'order-1', reviewedByStaffId: 'staff-1', reviewerName: 'Dr A Clinician', followUpRequired: false });
    expect(released).toMatchObject({ status: 'results_available', result: { id: 'result-1' } });
    // The patient is told it's ready, without the findings
    const told = notify.mock.calls.at(-1)?.[0];
    expect(told).toMatchObject({ patientId: 'patient-1', kind: 'record', actionTarget: 'test', actionRef: 'order-1', actionLabel: 'View result' });
    expect(told?.body).not.toMatch(/infection/i);
  });

  it('tells the patient when a sample is needed again, but not about each laboratory stage', async () => {
    notify.mockClear();
    const lab = fakeDb([[order('sample_collected')], [], [{ ...order('laboratory_processing') }]]);
    await new LabTestsService(lab.db, patients, audit, stripe, config, notifications, paymentMethods).adminUpdateOrder('staff-1', 'order-1', { status: 'laboratory_processing' });
    expect(notify).not.toHaveBeenCalled();

    const repeat = fakeDb([[order('laboratory_processing')], [], [{ ...order('repeat_sample_needed') }]]);
    await new LabTestsService(repeat.db, patients, audit, stripe, config, notifications, paymentMethods).adminUpdateOrder('staff-1', 'order-1', { status: 'repeat_sample_needed' });
    expect(notify).toHaveBeenCalledWith(expect.objectContaining({ patientId: 'patient-1', actionTarget: 'test', actionRef: 'order-1' }));
  });

  it("won't release a result before the test reaches clinical review", async () => {
    const { db } = fakeDb([[order('laboratory_processing')], []]);
    const service = new LabTestsService(db, patients, audit, stripe, config, notifications, paymentMethods);
    await expect(
      service.adminReleaseResult('staff-1', 'order-1', { findings: 'ab', interpretation: 'cd', nextStep: 'ef', followUpRequired: false }),
    ).rejects.toMatchObject({ code: 'TEST_NOT_IN_REVIEW' });
  });
});

describe('a patient booking a self-pay check', () => {
  it('is refused while card payments are not set up, so nothing is booked unpaid', async () => {
    const { db, sets } = fakeDb([]);
    const service = new LabTestsService(db, patients, audit, stripe, config, notifications, paymentMethods);
    await expect(
      service.createMyOrder('account-1', {
        checkType: 'sexual_health',
        appointmentAt: new Date(Date.now() + 86_400_000).toISOString(),
        fundingRoute: 'self_pay',
        hasSymptoms: false,
        notificationPreference: 'in_app',
        callbackPreference: 'ask_first',
        acceptTerms: true,
      }),
    ).rejects.toMatchObject({ code: 'PAYMENTS_UNAVAILABLE' });
    expect(sets).toHaveLength(0);
  });

  const booking = (clinicId?: string) => ({
    checkType: 'general_health' as const,
    appointmentAt: new Date(Date.now() + 86_400_000).toISOString(),
    fundingRoute: 'self_pay' as const,
    hasSymptoms: false,
    notificationPreference: 'in_app' as const,
    callbackPreference: 'ask_first' as const,
    ...(clinicId && { clinicId }),
    acceptTerms: true as const,
  });
  const check = { checkType: 'general_health', pricePence: 8900, includes: [], location: 'LifeCome Clinic, London', isActive: true };
  const payingStripe = {
    isConfigured: true,
    createCheckoutSession: vi.fn().mockResolvedValue({ id: 'cs_1', url: 'https://checkout.stripe.com/x' }),
    expireSession: vi.fn(),
  } as unknown as StripeService;

  it('is booked at the branch the patient chose', async () => {
    const branch = { name: 'LifeCome Manchester', address: '1 Oxford Road', postcode: 'M1 1AE' };
    const { db, sets } = fakeDb([[check], [branch], [], [{ id: 'order-1', reference: 'LC-TEST-1', totalPence: 8900 }], [{ email: 'p@example.com' }], []]);
    const service = new LabTestsService(db, patients, audit, payingStripe, config, notifications, paymentMethods);
    await service.createMyOrder('account-1', booking('c1a1c000-5eed-4000-8000-000000000001'));
    expect(sets[1]).toMatchObject({ location: 'LifeCome Manchester, 1 Oxford Road, M1 1AE' });
  });

  it('records a check paid to claim back later, so the receipt can say so', async () => {
    const branch = { name: 'LifeCome Manchester', address: '1 Oxford Road', postcode: 'M1 1AE' };
    const { db, sets } = fakeDb([[check], [branch], [], [{ id: 'order-1', reference: 'LC-TEST-1', totalPence: 8900 }], [{ email: 'p@example.com' }], []]);
    const service = new LabTestsService(db, patients, audit, payingStripe, config, notifications, paymentMethods);
    await service.createMyOrder('account-1', { ...booking('c1a1c000-5eed-4000-8000-000000000001'), fundingRoute: 'pay_then_claim' });
    expect(sets[1]).toMatchObject({ fundingRoute: 'pay_then_claim', paymentStatus: 'pending', totalPence: 8900 });
  });

  it("can't be booked at a branch that isn't taking bookings", async () => {
    const { db, sets } = fakeDb([[check], []]);
    const service = new LabTestsService(db, patients, audit, payingStripe, config, notifications, paymentMethods);
    await expect(service.createMyOrder('account-1', booking('c1a1c000-5eed-4000-8000-000000000001'))).rejects.toMatchObject({ code: 'CLINIC_UNAVAILABLE' });
    expect(sets).toHaveLength(0);
  });

  it('never sees Stripe references on their test', async () => {
    const paid = { ...order('appointment_arranged'), stripeCheckoutSessionId: 'cs_test_1', paymentReference: 'pi_1', paymentStatus: 'paid' };
    const { db } = fakeDb([[paid]]);
    const service = new LabTestsService(db, patients, audit, stripe, config, notifications, paymentMethods);
    const viewed = await service.getMyOrder('account-1', 'order-1');
    expect(viewed).not.toHaveProperty('stripeCheckoutSessionId');
    expect(viewed).not.toHaveProperty('paymentReference');
    expect(viewed.paymentStatus).toBe('paid');
  });

  it('is not booked when Stripe reports a different amount from the price', async () => {
    const { db, sets } = fakeDb([[{ ...order('appointment_arranged'), totalPence: 9900, paymentStatus: 'pending' }]]);
    const service = new LabTestsService(db, patients, audit, stripe, config, notifications, paymentMethods);
    await service.markPaid({ metadata: { orderId: 'order-1' }, amount_total: 100, currency: 'gbp' } as never);
    expect(sets).toHaveLength(0);
  });
});
