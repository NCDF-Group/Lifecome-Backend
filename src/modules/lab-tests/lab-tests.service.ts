import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import { and, asc, count, desc, eq, inArray, isNull, notInArray, or, sql, type SQL } from 'drizzle-orm';
import { customAlphabet } from 'nanoid';
import type Stripe from 'stripe';

import { AppConfigService } from '../../common/config/configuration';
import { paginate } from '../../common/dto/pagination.dto';
import { AppException, NotFoundAppException } from '../../common/errors/app-exception';
import { assertTransition, type TransitionMap } from '../../common/errors/assert-transition';
import { DRIZZLE, type Database } from '../../db/client';
import { operatingClinics, patients, staffAccounts, testCheckPrices, testOrders, testResults, userAccounts } from '../../db/schema';
import { AuditService } from '../audit/audit.service';
import { PatientNotificationsService, notificationWhen } from '../patient-notifications/patient-notifications.service';
import { PatientService } from '../patient/patient.service';
import { PaymentMethodsService } from '../payment-methods/payment-methods.service';
import { StripeService, paymentIntentIdOf, receiptUrlOf } from '../shop/stripe.service';
import {
  CHECK_TYPES,
  type CreatePatientTestOrderDto,
  type CreateTestOrderDto,
  type ListTestOrdersQueryDto,
  type ReleaseTestResultDto,
  type UpdateTestOrderDto,
} from './dto/lab-tests.dto';

const nanoidRef = customAlphabet('0123456789ABCDEFGHJKLMNPQRSTUVWXYZ', 6);
const patientName = sql<string>`${patients.firstName} || ' ' || ${patients.lastName}`;

type TestOrder = typeof testOrders.$inferSelect;
type TestResult = typeof testResults.$inferSelect;
type CheckType = (typeof CHECK_TYPES)[number];

/** Where each check lives in the patient web app; Stripe returns the patient here */
const CHECK_APP_PATHS: Record<CheckType, string> = {
  general_health: '/portal/services/tests/general-health',
  diabetes_cholesterol: '/portal/services/tests/diabetes-cholesterol',
  sexual_health: '/portal/services/tests/sexual-health',
  blood_urine: '/portal/services/tests/blood-urine',
  heart_breathing: '/portal/services/tests/heart-breathing',
};
const MY_TESTS_APP_PATH = '/portal/services/tests/my-tests';

export const CHECK_NAMES: Record<CheckType, string> = {
  general_health: 'General Health Check',
  diabetes_cholesterol: 'Diabetes & Cholesterol',
  sexual_health: 'Sexual Health Check',
  blood_urine: 'Blood & Urine Tests',
  heart_breathing: 'Heart & Breathing',
};

/** How far ahead a self-pay check can be booked */
const MAX_BOOKING_DAYS_AHEAD = 90;

/** Self-pay checks still being paid for, or abandoned at the payment page, aren't shown in "My tests" */
export const UNPLACED_PAYMENT_STATUSES = ['pending', 'expired'];

const isCheckType = (value: string): value is CheckType => (CHECK_TYPES as readonly string[]).includes(value);

/** A test as the patient sees it: without Stripe's internal references */
const toPatientOrder = ({ stripeCheckoutSessionId: _session, paymentReference: _reference, ...order }: TestOrder) => order;

/**
 * How a test moves through "My tests & results". A test reaches `results_available` only when a
 * reviewed result is released, so a patient never sees a result nobody has reviewed.
 */
export const TEST_TRANSITIONS: TransitionMap = {
  appointment_arranged: ['sample_collected', 'cancelled'],
  sample_collected: ['laboratory_processing', 'repeat_sample_needed', 'cancelled'],
  laboratory_processing: ['clinical_review', 'repeat_sample_needed'],
  clinical_review: ['repeat_sample_needed'],
  repeat_sample_needed: ['appointment_arranged', 'cancelled'],
};

/** A result as the patient sees it */
const toPatientResult = (result: TestResult | undefined) =>
  result
    ? {
        findings: result.findings,
        interpretation: result.interpretation,
        nextStep: result.nextStep,
        followUpRequired: result.followUpRequired,
        reviewerName: result.reviewerName,
        reviewedAt: result.reviewedAt,
      }
    : null;

@Injectable()
export class LabTestsService {
  private readonly logger = new Logger(LabTestsService.name);

  constructor(
    @Inject(DRIZZLE) private readonly db: Database,
    private readonly patients: PatientService,
    private readonly audit: AuditService,
    private readonly stripe: StripeService,
    private readonly config: AppConfigService,
    private readonly notifications: PatientNotificationsService,
    private readonly paymentMethods: PaymentMethodsService,
  ) {}

  // --- Price list ---

  async listChecks() {
    return this.db
      .select({ checkType: testCheckPrices.checkType, pricePence: testCheckPrices.pricePence, includes: testCheckPrices.includes, location: testCheckPrices.location })
      .from(testCheckPrices)
      .where(eq(testCheckPrices.isActive, true))
      .orderBy(asc(testCheckPrices.checkType));
  }

  /** A check's self-pay fee; a check with no active price can't be booked online */
  async getCheck(checkType: string) {
    const [check] = isCheckType(checkType)
      ? await this.db
          .select()
          .from(testCheckPrices)
          .where(and(eq(testCheckPrices.checkType, checkType), eq(testCheckPrices.isActive, true)))
      : [];
    if (!check) throw new NotFoundAppException('Health check');
    return { checkType: check.checkType, pricePence: check.pricePence, includes: check.includes, location: check.location };
  }

  // --- Patient ---

  async listMyOrders(accountId: string) {
    const patient = await this.patients.getByUserAccountId(accountId);
    if (!patient) return [];
    const orders = await this.db
      .select()
      .from(testOrders)
      .where(
        and(
          eq(testOrders.patientId, patient.id),
          or(isNull(testOrders.paymentStatus), notInArray(testOrders.paymentStatus, UNPLACED_PAYMENT_STATUSES)),
        ),
      )
      .orderBy(desc(testOrders.createdAt));
    return orders.map(toPatientOrder);
  }

  private async getOwnOrder(accountId: string, id: string) {
    const patient = await this.patients.requireProfile(accountId);
    const [order] = await this.db
      .select()
      .from(testOrders)
      .where(and(eq(testOrders.id, id), eq(testOrders.patientId, patient.id)));
    if (!order) throw new NotFoundAppException('Test');
    return order;
  }

  /** The order, and its result once it has been released */
  async getMyOrder(accountId: string, id: string) {
    const order = await this.getOwnOrder(accountId, id);
    if (order.status !== 'results_available') return { ...toPatientOrder(order), result: null };
    const [result] = await this.db.select().from(testResults).where(eq(testResults.orderId, order.id));
    return { ...toPatientOrder(order), result: toPatientResult(result) };
  }

  /** Where the patient goes for a check booked at a branch: only an open branch can be chosen */
  private async branchLocation(clinicId: string): Promise<string> {
    const [clinic] = await this.db
      .select({ name: operatingClinics.name, address: operatingClinics.address, postcode: operatingClinics.postcode })
      .from(operatingClinics)
      .where(and(eq(operatingClinics.id, clinicId), eq(operatingClinics.isActive, true)));
    if (!clinic) throw new AppException('CLINIC_UNAVAILABLE', "That branch isn't taking bookings. Please choose another.", HttpStatus.BAD_REQUEST);
    return `${clinic.name}, ${clinic.address}, ${clinic.postcode}`;
  }

  /**
   * Saves a check the patient pays for (self-pay, or pay and claim back) as awaiting payment and opens a Stripe Checkout page for it. It only
   * appears in "My tests" once Stripe confirms the payment (webhook or `confirmMyPayment`).
   */
  async createMyOrder(accountId: string, input: CreatePatientTestOrderDto) {
    if (!this.stripe.isConfigured) {
      throw new AppException(
        'PAYMENTS_UNAVAILABLE',
        "Card payments aren't available yet, so your check hasn't been booked.",
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }
    const patient = await this.patients.requireProfile(accountId);
    const check = await this.getCheck(input.checkType);

    const appointmentAt = new Date(input.appointmentAt);
    const latest = Date.now() + MAX_BOOKING_DAYS_AHEAD * 24 * 60 * 60 * 1000;
    if (appointmentAt.getTime() <= Date.now() || appointmentAt.getTime() > latest) {
      throw new AppException('APPOINTMENT_TIME_INVALID', 'Choose an appointment time in the next 90 days.', HttpStatus.BAD_REQUEST);
    }

    const location = input.clinicId ? await this.branchLocation(input.clinicId) : check.location;

    await this.abandonUnpaidOrders(patient.id);

    const now = new Date();
    const [order] = await this.db
      .insert(testOrders)
      .values({
        patientId: patient.id,
        reference: `LC-TEST-${nanoidRef()}`,
        checkType: input.checkType,
        status: 'appointment_arranged',
        fundingRoute: input.fundingRoute,
        appointmentAt,
        location,
        paymentStatus: 'pending',
        totalPence: check.pricePence,
        hasSymptoms: input.hasSymptoms,
        notes: input.notes || null,
        notificationPreference: input.notificationPreference,
        callbackPreference: input.callbackPreference,
        termsAcceptedAt: now,
      })
      .returning();

    const [account] = await this.db.select({ email: userAccounts.email }).from(userAccounts).where(eq(userAccounts.id, accountId));
    const appUrl = this.config.patientAppUrl;
    // Lets Stripe's page offer the patient's saved cards, and save this one if they choose
    const customerId = await this.paymentMethods.checkoutCustomerFor(patient, account?.email);
    let session: Stripe.Checkout.Session;
    try {
      session = await this.stripe.createCheckoutSession({
        kind: 'test_order',
        orderId: order.id,
        orderNumber: order.reference,
        lines: [{ name: CHECK_NAMES[input.checkType], unitAmountPence: check.pricePence, quantity: 1 }],
        customerEmail: account?.email,
        customerId,
        successUrl: `${appUrl}${MY_TESTS_APP_PATH}/${order.id}/confirmed?session_id={CHECKOUT_SESSION_ID}`,
        cancelUrl: `${appUrl}${CHECK_APP_PATHS[input.checkType]}/book?step=5&payment=cancelled`,
      });
    } catch (cause) {
      this.logger.error({ err: cause, orderId: order.id }, 'Could not start Stripe Checkout for a health check');
      await this.db
        .update(testOrders)
        .set({ status: 'cancelled', paymentStatus: 'expired', cancelledAt: new Date(), updatedAt: new Date() })
        .where(eq(testOrders.id, order.id));
      throw new AppException('PAYMENT_START_FAILED', "We couldn't open the payment page. Please try again.", HttpStatus.BAD_GATEWAY);
    }

    await this.db.update(testOrders).set({ stripeCheckoutSessionId: session.id, updatedAt: new Date() }).where(eq(testOrders.id, order.id));

    return {
      order: { id: order.id, reference: order.reference, totalPence: order.totalPence },
      checkoutUrl: session.url,
    };
  }

  /** Earlier checks the patient left at the payment page; their pages are closed so only one can be paid */
  private async abandonUnpaidOrders(patientId: string) {
    const unpaid = await this.db
      .update(testOrders)
      .set({ status: 'cancelled', paymentStatus: 'expired', cancelledAt: new Date(), updatedAt: new Date() })
      .where(and(eq(testOrders.patientId, patientId), eq(testOrders.paymentStatus, 'pending')))
      .returning({ sessionId: testOrders.stripeCheckoutSessionId });
    for (const { sessionId } of unpaid) {
      if (!sessionId) continue;
      // Already expired or paid sessions can't be expired; a late payment is still honoured by markPaid
      await this.stripe.expireSession(sessionId).catch(() => undefined);
    }
  }

  /** Called when the patient comes back from Stripe, in case the webhook hasn't arrived yet. */
  async confirmMyPayment(accountId: string, id: string) {
    const order = await this.getOwnOrder(accountId, id);
    if (order.paymentStatus && UNPLACED_PAYMENT_STATUSES.includes(order.paymentStatus) && order.stripeCheckoutSessionId) {
      const session = await this.stripe.retrieveSession(order.stripeCheckoutSessionId);
      if (session.payment_status === 'paid') await this.markPaid(session);
    }
    return this.getMyOrder(accountId, id);
  }

  /** Stripe events for health-check payments, handed over by the shared Stripe webhook */
  async handleWebhookEvent(event: Stripe.Event) {
    switch (event.type) {
      case 'checkout.session.completed':
      case 'checkout.session.async_payment_succeeded': {
        const session = event.data.object;
        if (session.payment_status !== 'paid') return;
        // Re-read with the charge expanded, for the receipt link
        await this.markPaid(await this.stripe.retrieveSession(session.id));
        return;
      }
      case 'checkout.session.expired':
      case 'checkout.session.async_payment_failed':
        await this.markExpired(event.data.object);
        return;
      default:
        return;
    }
  }

  /** Books the check once it's paid for. Safe to repeat. */
  async markPaid(session: Stripe.Checkout.Session) {
    const orderId = session.metadata?.orderId ?? session.client_reference_id;
    if (!orderId) return;
    const [order] = await this.db.select().from(testOrders).where(eq(testOrders.id, orderId));
    if (!order) return;
    if (session.amount_total !== order.totalPence || session.currency !== 'gbp') {
      this.logger.error({ orderId, paid: session.amount_total, expected: order.totalPence }, 'Stripe amount does not match the health check');
      return;
    }
    const now = new Date();
    // A payment made on a page we had already closed is still honoured
    await this.db
      .update(testOrders)
      .set({
        status: 'appointment_arranged',
        paymentStatus: 'paid',
        paymentReference: paymentIntentIdOf(session),
        receiptUrl: receiptUrlOf(session),
        paidAt: now,
        cancelledAt: null,
        updatedAt: now,
      })
      .where(and(eq(testOrders.id, orderId), inArray(testOrders.paymentStatus, UNPLACED_PAYMENT_STATUSES)));
  }

  private async markExpired(session: Stripe.Checkout.Session) {
    const orderId = session.metadata?.orderId ?? session.client_reference_id;
    if (!orderId) return;
    await this.db
      .update(testOrders)
      .set({ status: 'cancelled', paymentStatus: 'expired', cancelledAt: new Date(), updatedAt: new Date() })
      .where(and(eq(testOrders.id, orderId), eq(testOrders.paymentStatus, 'pending')));
  }

  // --- Staff ---

  private record(staffId: string, resourceId: string, metadata: Record<string, unknown>) {
    return this.audit.record({ actorType: 'staff', actorId: staffId, action: 'admin_action', resourceType: 'test_order', resourceId, metadata });
  }

  /**
   * Tells the patient, in their notifications, that their test has moved on. Never names the test or
   * the result: a notification can show on a shared screen, so it only says there's an update to see.
   */
  private async notifyPatient(order: TestOrder, update: 'arranged' | 'moved' | 'sample_collected' | 'repeat_sample_needed' | 'cancelled' | 'result_ready') {
    const at = order.appointmentAt ? notificationWhen(order.appointmentAt) : null;
    type Message = { kind: 'booking' | 'record'; body: string; highlights: string[] } | null;
    const messages: Record<typeof update, Message> = {
      arranged: at
        ? { kind: 'booking', body: `Your test appointment is arranged for ${at.when}.`, highlights: [at.day] }
        : { kind: 'booking', body: "Your test has been arranged. We'll be in touch with the appointment details.", highlights: [] },
      moved: at
        ? { kind: 'booking', body: `Your test appointment has moved to ${at.when}.`, highlights: [at.day] }
        : null,
      sample_collected: { kind: 'record', body: "We've received your sample. We'll let you know as soon as your result is ready.", highlights: [] },
      repeat_sample_needed: { kind: 'record', body: "We need another sample to complete your test. We'll be in touch to arrange it.", highlights: [] },
      cancelled: { kind: 'booking', body: 'Your test has been cancelled.', highlights: [] },
      result_ready: { kind: 'record', body: 'Your test result has been reviewed by a clinician and is ready to view.', highlights: [] },
    };
    const message = messages[update];
    if (!message) return;
    await this.notifications.notify({
      patientId: order.patientId,
      kind: message.kind,
      body: message.body,
      highlights: message.highlights,
      actionLabel: update === 'result_ready' ? 'View result' : 'View test',
      actionTarget: 'test',
      actionRef: order.id,
    });
  }

  async adminListOrders(query: ListTestOrdersQueryDto) {
    const conditions: SQL[] = [];
    if (query.status) conditions.push(eq(testOrders.status, query.status));
    if (query.checkType) conditions.push(eq(testOrders.checkType, query.checkType));
    if (query.patientId) conditions.push(eq(testOrders.patientId, query.patientId));
    const where = conditions.length > 0 ? and(...conditions) : undefined;
    const [items, [{ total }]] = await Promise.all([
      this.db
        .select({ order: testOrders, patientName })
        .from(testOrders)
        .innerJoin(patients, eq(testOrders.patientId, patients.id))
        .where(where)
        .orderBy(desc(testOrders.updatedAt))
        .limit(query.pageSize)
        .offset((query.page - 1) * query.pageSize),
      this.db.select({ total: count() }).from(testOrders).where(where),
    ]);
    return paginate(
      items.map(({ order, patientName: name }) => ({ ...order, patientName: name })),
      total,
      query.page,
      query.pageSize,
    );
  }

  async adminGetOrder(id: string): Promise<TestOrder & { result: TestResult | null }> {
    const [order] = await this.db.select().from(testOrders).where(eq(testOrders.id, id));
    if (!order) throw new NotFoundAppException('Test');
    const [result] = await this.db.select().from(testResults).where(eq(testResults.orderId, id));
    return { ...order, result: result ?? null };
  }

  async adminCreateOrder(staffId: string, input: CreateTestOrderDto) {
    const [patient] = await this.db.select({ id: patients.id }).from(patients).where(eq(patients.id, input.patientId));
    if (!patient) throw new NotFoundAppException('Patient');
    const [order] = await this.db
      .insert(testOrders)
      .values({
        patientId: patient.id,
        reference: `LC-TEST-${nanoidRef()}`,
        checkType: input.checkType,
        status: 'appointment_arranged',
        fundingRoute: input.fundingRoute ?? null,
        appointmentAt: input.appointmentAt ? new Date(input.appointmentAt) : null,
      })
      .returning();
    await this.record(staffId, order.id, { event: 'created', checkType: order.checkType });
    await this.notifyPatient(order, 'arranged');
    return order;
  }

  async adminUpdateOrder(staffId: string, id: string, input: UpdateTestOrderDto) {
    const order = await this.adminGetOrder(id);
    if (order.status === 'results_available' || order.status === 'cancelled') {
      throw new AppException('TEST_CLOSED', `This test is already ${order.status.replace('_', ' ')}.`, HttpStatus.CONFLICT);
    }
    if (input.status) assertTransition(TEST_TRANSITIONS, order.status, input.status, 'TEST_STATUS_NOT_ALLOWED');

    const now = new Date();
    const [updated] = await this.db
      .update(testOrders)
      .set({
        ...(input.status && { status: input.status }),
        ...(input.status === 'sample_collected' && { sampleCollectedAt: now }),
        ...(input.status === 'laboratory_processing' && { laboratoryReceivedAt: now }),
        ...(input.status === 'cancelled' && { cancelledAt: now }),
        // A repeat sample starts the collection again
        ...(input.status === 'appointment_arranged' && { sampleCollectedAt: null, laboratoryReceivedAt: null }),
        ...(input.appointmentAt && { appointmentAt: new Date(input.appointmentAt) }),
        ...(input.delayNote !== undefined && { delayNote: input.delayNote }),
        updatedAt: now,
      })
      // Conditional on the status read above, so two staff can't move the same test at once
      .where(and(eq(testOrders.id, id), eq(testOrders.status, order.status)))
      .returning();
    if (!updated) {
      throw new AppException('TEST_CHANGED', 'Someone else updated this test. Reload it and try again.', HttpStatus.CONFLICT);
    }
    await this.record(staffId, id, { from: order.status, to: input.status ?? order.status });

    // The laboratory and review stages show in "My tests" but aren't worth a notification each
    const moved = Boolean(input.appointmentAt) && order.appointmentAt?.getTime() !== updated.appointmentAt?.getTime();
    if (input.status === 'appointment_arranged') await this.notifyPatient(updated, 'arranged');
    else if (input.status === 'sample_collected' || input.status === 'repeat_sample_needed' || input.status === 'cancelled') {
      await this.notifyPatient(updated, input.status);
    } else if (moved && updated.status === 'appointment_arranged') await this.notifyPatient(updated, 'moved');
    return updated;
  }

  /** Records the clinician's reviewed result and releases it to the patient. */
  async adminReleaseResult(staffId: string, id: string, input: ReleaseTestResultDto) {
    const order = await this.adminGetOrder(id);
    if (order.status !== 'clinical_review') {
      throw new AppException('TEST_NOT_IN_REVIEW', 'A result can only be released once the test is in clinical review.', HttpStatus.CONFLICT);
    }
    const [reviewer] = await this.db.select({ name: staffAccounts.fullName }).from(staffAccounts).where(eq(staffAccounts.id, staffId));
    const now = new Date();

    const releasedOrder = await this.db.transaction(async (tx) => {
      const [released] = await tx
        .update(testOrders)
        .set({ status: 'results_available', resultsAvailableAt: now, delayNote: null, updatedAt: now })
        .where(and(eq(testOrders.id, id), eq(testOrders.status, 'clinical_review')))
        .returning();
      if (!released) {
        throw new AppException('TEST_CHANGED', 'Someone else updated this test. Reload it and try again.', HttpStatus.CONFLICT);
      }
      const [result] = await tx
        .insert(testResults)
        .values({ orderId: id, ...input, reviewedByStaffId: staffId, reviewerName: reviewer?.name ?? null, reviewedAt: now })
        .returning();
      await this.record(staffId, id, { event: 'result_released', followUpRequired: input.followUpRequired });
      return { ...released, result };
    });
    // Only once the result is committed, so the patient is never told about one they can't open
    await this.notifyPatient(releasedOrder, 'result_ready');
    return releasedOrder;
  }
}
