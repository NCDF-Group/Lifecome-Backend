import { randomUUID } from 'node:crypto';
import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import { and, eq, gt, inArray, isNull, lt, ne, or } from 'drizzle-orm';
import type Stripe from 'stripe';

import { AppConfigService } from '../../common/config/configuration';
import { AppException, NotFoundAppException } from '../../common/errors/app-exception';
import { DRIZZLE, type Database } from '../../db/client';
import { appointments, availabilitySlots, clinicalServices, paymentTransactions, userAccounts } from '../../db/schema';
import { AuditService } from '../audit/audit.service';
import { BookingService, type PatientAppointmentRow } from '../booking/booking.service';
import { PatientService } from '../patient/patient.service';
import { PaymentMethodsService } from '../payment-methods/payment-methods.service';
import { StripeService, paymentIntentIdOf, stripeIdempotencyKey } from '../shop/stripe.service';

type PaymentTransaction = typeof paymentTransactions.$inferSelect;

/** How long the patient has on Stripe's page; the time stays held for them meanwhile */
const CHECKOUT_HOLD_MINUTES = 35;

/** Attempts that haven't been paid yet */
const OPEN_STATUSES: PaymentTransaction['status'][] = ['initiated', 'pending'];
/** Attempts that can still turn out to have been paid (a replaced page can still be paid in another tab) */
const PAYABLE_STATUSES: PaymentTransaction['status'][] = ['initiated', 'pending', 'cancelled', 'failed'];

/** An address in the patient app, so Stripe can't be told to send the patient anywhere else */
const APP_PATH = /^\/portal\/[A-Za-z0-9/_?&=.%-]*$/;

export interface AppointmentCheckout {
  /** Stripe's payment page; absent when nothing needs paying and the booking is already confirmed */
  checkoutUrl?: string;
  confirmed: boolean;
}

/**
 * Self-pay card payments for GP and wellbeing bookings through Stripe Checkout, like the shop and
 * health checks. A booking is created holding its time (`slot_held`); paying confirms it. The amount
 * always comes from the booking's clinical service, never from the app. A payment that arrives for
 * a booking that can no longer be confirmed is refunded automatically.
 */
@Injectable()
export class AppointmentPaymentsService {
  private readonly logger = new Logger(AppointmentPaymentsService.name);

  constructor(
    @Inject(DRIZZLE) private readonly db: Database,
    private readonly booking: BookingService,
    private readonly patients: PatientService,
    private readonly paymentMethods: PaymentMethodsService,
    private readonly stripe: StripeService,
    private readonly audit: AuditService,
    private readonly config: AppConfigService,
  ) {}

  private appUrl(path: string, field: string): string {
    if (!APP_PATH.test(path) || path.includes('//')) {
      throw new AppException('INVALID_RETURN_PATH', `${field} must be a page in the patient app.`, HttpStatus.BAD_REQUEST);
    }
    return `${this.config.patientAppUrl}${path}`;
  }

  /** Opens Stripe's payment page for the patient's held booking, or confirms it if there's nothing to pay */
  async startCheckout(accountId: string, appointmentId: string, paths: { successPath: string; cancelPath: string }): Promise<AppointmentCheckout> {
    const appointment = await this.booking.getForPatient(accountId, appointmentId);
    if (appointment.status === 'confirmed') return { confirmed: true };
    if (appointment.status !== 'slot_held') {
      throw new AppException('BOOKING_NOT_PAYABLE', 'This booking can no longer be paid for.', HttpStatus.CONFLICT);
    }
    if (appointment.startsAt.getTime() <= Date.now()) {
      throw new AppException('SLOT_IN_PAST', 'That time has already passed. Please book another.', HttpStatus.CONFLICT);
    }
    const successUrl = this.appUrl(paths.successPath, 'successPath');
    const cancelUrl = this.appUrl(paths.cancelPath, 'cancelPath');

    const [service] = await this.db.select().from(clinicalServices).where(eq(clinicalServices.id, appointment.clinicalServiceId));
    if (!service) throw new NotFoundAppException('Clinical service');
    if (service.basePriceKobo <= 0) {
      await this.booking.confirm(appointment.id);
      return { confirmed: true };
    }
    if (!this.stripe.isConfigured) {
      throw new AppException(
        'PAYMENTS_UNAVAILABLE',
        "Card payments aren't available yet, so your booking hasn't been confirmed.",
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }

    // A payment page already open for this booking is reused, so a patient can't be charged twice
    const open = await this.db
      .select()
      .from(paymentTransactions)
      .where(and(eq(paymentTransactions.appointmentId, appointment.id), inArray(paymentTransactions.status, OPEN_STATUSES)));
    for (const attempt of open) {
      const session = attempt.gatewayReference ? await this.stripe.retrieveSession(attempt.gatewayReference).catch(() => null) : null;
      if (session?.status === 'open' && session.url && session.amount_total === service.basePriceKobo) {
        return { checkoutUrl: session.url, confirmed: false };
      }
      if (session?.status === 'open') await this.stripe.expireSession(session.id).catch(() => undefined);
      if (session?.payment_status !== 'paid') await this.setStatus(attempt.id, 'cancelled');
    }

    await this.keepTimeHeld(appointment);

    const patient = await this.patients.requireProfile(accountId);
    const [account] = await this.db.select({ email: userAccounts.email }).from(userAccounts).where(eq(userAccounts.id, accountId));
    const [attempt] = await this.db
      .insert(paymentTransactions)
      .values({
        appointmentId: appointment.id,
        amountKobo: service.basePriceKobo,
        currency: 'GBP',
        status: 'pending',
        gateway: 'stripe',
        idempotencyKey: randomUUID(),
      })
      .returning();

    let session: Stripe.Checkout.Session;
    try {
      session = await this.stripe.createCheckoutSession({
        kind: 'appointment',
        // Each attempt is its own payment page, so a patient who came back can pay on a fresh one
        orderId: attempt.id,
        orderNumber: appointment.id,
        lines: [{ name: `${appointment.serviceName} with ${appointment.providerName}`, unitAmountPence: service.basePriceKobo, quantity: 1 }],
        customerEmail: account?.email,
        customerId: await this.paymentMethods.checkoutCustomerFor(patient, account?.email),
        successUrl: `${successUrl}${successUrl.includes('?') ? '&' : '?'}session_id={CHECKOUT_SESSION_ID}`,
        cancelUrl,
      });
    } catch (cause) {
      this.logger.error({ err: cause, appointmentId: appointment.id }, 'Could not start Stripe Checkout for a booking');
      await this.setStatus(attempt.id, 'failed');
      throw new AppException('PAYMENT_START_FAILED', "We couldn't open the payment page. Please try again.", HttpStatus.BAD_GATEWAY);
    }
    await this.db
      .update(paymentTransactions)
      .set({ gatewayReference: session.id, updatedAt: new Date() })
      .where(eq(paymentTransactions.id, attempt.id));
    if (!session.url) throw new AppException('PAYMENT_START_FAILED', "We couldn't open the payment page. Please try again.", HttpStatus.BAD_GATEWAY);
    return { checkoutUrl: session.url, confirmed: false };
  }

  /** Checks with Stripe when the patient comes back from paying. Safe to repeat. */
  async confirmPayment(accountId: string, appointmentId: string, sessionId: string): Promise<PatientAppointmentRow> {
    await this.booking.getForPatient(accountId, appointmentId);
    const [attempt] = await this.db
      .select()
      .from(paymentTransactions)
      .where(and(eq(paymentTransactions.appointmentId, appointmentId), eq(paymentTransactions.gatewayReference, sessionId)));
    if (!attempt) throw new NotFoundAppException('Payment');
    const session = await this.stripe.retrieveSession(sessionId);
    if (session.payment_status === 'paid') await this.settlePaid(session);
    return this.booking.getForPatient(accountId, appointmentId);
  }

  /** Stripe's events for booking payments (the shop's webhook endpoint hands them here) */
  async handleWebhookEvent(event: Stripe.Event): Promise<void> {
    switch (event.type) {
      case 'checkout.session.completed':
      case 'checkout.session.async_payment_succeeded': {
        if (event.data.object.payment_status !== 'paid') return;
        await this.settlePaid(await this.stripe.retrieveSession(event.data.object.id));
        return;
      }
      case 'checkout.session.expired':
      case 'checkout.session.async_payment_failed':
        await this.abandon(event.data.object);
        return;
      default:
        return;
    }
  }

  /** Records the payment and confirms the booking, or refunds it if the booking can't be confirmed now. Safe to repeat. */
  private async settlePaid(session: Stripe.Checkout.Session): Promise<void> {
    const attemptId = session.metadata?.orderId;
    if (!attemptId) return;
    const [attempt] = await this.db.select().from(paymentTransactions).where(eq(paymentTransactions.id, attemptId));
    if (!attempt) return;
    if (session.amount_total !== attempt.amountKobo || session.currency !== 'gbp') {
      this.logger.error({ attemptId, amount: session.amount_total, currency: session.currency }, 'Stripe amount does not match the booking');
      return;
    }

    // Only one of the webhook and the patient's return gets past this
    const [paid] = await this.db
      .update(paymentTransactions)
      .set({ status: 'successful', gatewayReference: session.id, updatedAt: new Date() })
      .where(and(eq(paymentTransactions.id, attempt.id), inArray(paymentTransactions.status, PAYABLE_STATUSES)))
      .returning();
    if (!paid) return;
    await this.audit.record({
      actorType: 'system',
      actorId: 'stripe',
      action: 'payment_state_change',
      resourceType: 'payment_transaction',
      resourceId: paid.id,
      metadata: { status: 'successful', appointmentId: paid.appointmentId },
    });

    const appointment = await this.booking.getById(paid.appointmentId);
    if (appointment.status === 'confirmed') {
      // Paid twice (e.g. in two tabs): the booking is already paid for, so this payment goes back
      const [other] = await this.db
        .select({ id: paymentTransactions.id })
        .from(paymentTransactions)
        .where(and(eq(paymentTransactions.appointmentId, appointment.id), eq(paymentTransactions.status, 'successful'), ne(paymentTransactions.id, paid.id)));
      if (other) await this.refund(paid, session, 'already_paid');
      return;
    }
    if (appointment.status === 'slot_held' && !(await this.slotTakenByAnother(appointment))) {
      await this.booking.confirm(appointment.id);
      return;
    }
    // Cancelled meanwhile, or the time went to someone else after the hold ran out
    await this.refund(paid, session, appointment.status === 'slot_held' ? 'slot_taken' : 'booking_not_active');
    if (appointment.status === 'slot_held') {
      await this.db.update(appointments).set({ status: 'cancelled', updatedAt: new Date() }).where(eq(appointments.id, appointment.id));
    }
  }

  private async refund(attempt: PaymentTransaction, session: Stripe.Checkout.Session, reason: string): Promise<void> {
    const intentId = paymentIntentIdOf(session);
    if (!intentId) {
      this.logger.error({ attemptId: attempt.id, reason }, 'A booking payment needs a refund but has no payment intent');
      return;
    }
    await this.stripe.refund(intentId, attempt.amountKobo, stripeIdempotencyKey('refund', 'appointment', attempt.id));
    await this.setStatus(attempt.id, 'refunded');
    await this.audit.record({
      actorType: 'system',
      actorId: 'stripe',
      action: 'payment_state_change',
      resourceType: 'payment_transaction',
      resourceId: attempt.id,
      metadata: { status: 'refunded', reason, appointmentId: attempt.appointmentId },
    });
  }

  /**
   * The patient came back from Stripe without paying. Their held booking is dropped and its time freed,
   * so they can pay again from the booking form. A payment that went through after all is kept and
   * confirms the booking instead. Safe to repeat.
   */
  async abandonForPatient(accountId: string, appointmentId: string): Promise<void> {
    const appointment = await this.booking.getForPatient(accountId, appointmentId);
    if (appointment.status !== 'slot_held') return;
    const open = await this.db
      .select()
      .from(paymentTransactions)
      .where(and(eq(paymentTransactions.appointmentId, appointment.id), inArray(paymentTransactions.status, OPEN_STATUSES)));
    for (const attempt of open) {
      const session = attempt.gatewayReference ? await this.stripe.retrieveSession(attempt.gatewayReference).catch(() => null) : null;
      if (session?.payment_status === 'paid') {
        await this.settlePaid(session);
        return;
      }
      // Closes Stripe's page, so it can't be paid later in another tab
      if (session?.status === 'open') await this.stripe.expireSession(session.id).catch(() => undefined);
      await this.setStatus(attempt.id, 'cancelled');
    }
    await this.releaseHold(appointment.id);
  }

  /** Stripe's page expired unpaid: the attempt ends and, if nothing else is open, the time is freed */
  private async abandon(session: Stripe.Checkout.Session): Promise<void> {
    const attemptId = session.metadata?.orderId;
    if (!attemptId) return;
    const [ended] = await this.db
      .update(paymentTransactions)
      .set({ status: 'cancelled', updatedAt: new Date() })
      .where(and(eq(paymentTransactions.id, attemptId), inArray(paymentTransactions.status, OPEN_STATUSES)))
      .returning();
    if (!ended) return;
    const stillOpen = await this.db
      .select({ id: paymentTransactions.id })
      .from(paymentTransactions)
      .where(and(eq(paymentTransactions.appointmentId, ended.appointmentId), inArray(paymentTransactions.status, OPEN_STATUSES)));
    if (stillOpen.length > 0) return;
    await this.releaseHold(ended.appointmentId);
  }

  /** Drops a booking that's still only holding its time, and frees the time unless someone else has it now */
  private async releaseHold(appointmentId: string): Promise<void> {
    const [cancelled] = await this.db
      .update(appointments)
      .set({ status: 'cancelled', updatedAt: new Date() })
      .where(and(eq(appointments.id, appointmentId), eq(appointments.status, 'slot_held')))
      .returning();
    if (cancelled && !(await this.slotTakenByAnother(cancelled))) {
      await this.db
        .update(availabilitySlots)
        .set({ heldUntil: null })
        .where(and(eq(availabilitySlots.id, cancelled.availabilitySlotId), eq(availabilitySlots.isBooked, false)));
    }
  }

  /** Another booking has confirmed this time, or held it after this booking's hold ran out */
  private async slotTakenByAnother(appointment: { id: string; availabilitySlotId: string; createdAt: Date }): Promise<boolean> {
    const [other] = await this.db
      .select({ id: appointments.id })
      .from(appointments)
      .where(
        and(
          eq(appointments.availabilitySlotId, appointment.availabilitySlotId),
          ne(appointments.id, appointment.id),
          or(eq(appointments.status, 'confirmed'), and(eq(appointments.status, 'slot_held'), gt(appointments.createdAt, appointment.createdAt))),
        ),
      );
    return Boolean(other);
  }

  /** Keeps the booking's time held while the patient is on Stripe's page */
  private async keepTimeHeld(appointment: PatientAppointmentRow): Promise<void> {
    if (await this.slotTakenByAnother(appointment)) {
      throw new AppException('SLOT_UNAVAILABLE', 'This time is no longer available. Please choose another.', HttpStatus.CONFLICT);
    }
    const heldUntil = new Date(Date.now() + CHECKOUT_HOLD_MINUTES * 60_000);
    const [held] = await this.db
      .update(availabilitySlots)
      .set({ heldUntil })
      .where(
        and(
          eq(availabilitySlots.id, appointment.availabilitySlotId),
          eq(availabilitySlots.isBooked, false),
          or(isNull(availabilitySlots.heldUntil), lt(availabilitySlots.heldUntil, heldUntil)),
        ),
      )
      .returning({ id: availabilitySlots.id });
    if (!held) throw new AppException('SLOT_UNAVAILABLE', 'This time is no longer available. Please choose another.', HttpStatus.CONFLICT);
  }

  private async setStatus(id: string, status: PaymentTransaction['status']): Promise<void> {
    await this.db.update(paymentTransactions).set({ status, updatedAt: new Date() }).where(eq(paymentTransactions.id, id));
  }
}
