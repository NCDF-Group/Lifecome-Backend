import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import type Stripe from 'stripe';

import { AppConfigService } from '../../common/config/configuration';
import { AppException, NotFoundAppException } from '../../common/errors/app-exception';
import { DRIZZLE, type Database } from '../../db/client';
import { patientStripeCustomers, patients, userAccounts } from '../../db/schema';
import { PatientService } from '../patient/patient.service';
import { StripeService } from '../shop/stripe.service';

type Patient = typeof patients.$inferSelect;

/** Profile > Payment methods in the patient web app; Stripe sends the patient back here */
const PAYMENT_METHODS_APP_PATH = '/portal/profile/payment-methods';

const PAYMENT_METHOD_ID = /^pm_[A-Za-z0-9_]+$/;

/** A saved card as the patient sees it. The full number never leaves Stripe. */
export interface SavedCard {
  id: string;
  /** Stripe's brand code: visa, mastercard, amex, discover, diners, jcb, unionpay, unknown */
  brand: string;
  last4: string;
  expMonth: number;
  expYear: number;
  /** apple_pay, google_pay, … when the card was saved from a wallet */
  wallet: string | null;
  addedAt: string;
}

const toSavedCard = (method: Stripe.PaymentMethod): SavedCard | null => {
  const card = method.card;
  if (!card) return null;
  return {
    id: method.id,
    brand: card.brand,
    last4: card.last4,
    expMonth: card.exp_month,
    expYear: card.exp_year,
    wallet: card.wallet?.type ?? null,
    addedAt: new Date(method.created * 1000).toISOString(),
  };
};

const idOf = (value: string | { id: string } | null | undefined) => (typeof value === 'string' ? value : (value?.id ?? null));

/** Stripe answers "No such …" for an id that doesn't exist, or belongs to another account */
const isMissing = (error: unknown) => (error as { code?: string } | null)?.code === 'resource_missing';

/**
 * The patient's saved cards. Cards are entered on Stripe's own page and stay at Stripe; LifeCome keeps
 * only the patient's Stripe customer id. Saved cards are offered on Stripe's payment page at checkout.
 */
@Injectable()
export class PaymentMethodsService {
  private readonly logger = new Logger(PaymentMethodsService.name);

  constructor(
    @Inject(DRIZZLE) private readonly db: Database,
    private readonly patients: PatientService,
    private readonly stripe: StripeService,
    private readonly config: AppConfigService,
  ) {}

  private async storedCustomerId(patientId: string): Promise<string | null> {
    const [row] = await this.db
      .select({ id: patientStripeCustomers.stripeCustomerId })
      .from(patientStripeCustomers)
      .where(eq(patientStripeCustomers.patientId, patientId));
    return row?.id ?? null;
  }

  /** The patient's Stripe customer, created the first time it's needed */
  async customerIdFor(patient: Patient, email?: string | null): Promise<string> {
    const stored = await this.storedCustomerId(patient.id);
    if (stored) return stored;
    const name = `${patient.firstName} ${patient.lastName}`.trim();
    const customer = await this.stripe.createCustomer({ patientId: patient.id, email: email ?? undefined, name: name || undefined });
    // Two requests at once get the same customer from Stripe (same idempotency key); only one row is kept
    await this.db
      .insert(patientStripeCustomers)
      .values({ patientId: patient.id, stripeCustomerId: customer.id })
      .onConflictDoNothing({ target: patientStripeCustomers.patientId });
    return (await this.storedCustomerId(patient.id)) ?? customer.id;
  }

  /**
   * The customer to pass to a checkout, so Stripe offers the patient's saved cards. A checkout still
   * opens without one (with just the email) if Stripe can't create the customer.
   */
  async checkoutCustomerFor(patient: Patient, email?: string | null): Promise<string | undefined> {
    try {
      return await this.customerIdFor(patient, email);
    } catch (cause) {
      this.logger.warn({ err: cause, patientId: patient.id }, 'Could not get a Stripe customer for checkout');
      return undefined;
    }
  }

  private async accountEmail(accountId: string): Promise<string | null> {
    const [account] = await this.db.select({ email: userAccounts.email }).from(userAccounts).where(eq(userAccounts.id, accountId));
    return account?.email ?? null;
  }

  private async cardsOf(customerId: string): Promise<SavedCard[]> {
    const methods = await this.stripe.listCards(customerId);
    return methods.map(toSavedCard).filter((card): card is SavedCard => card !== null);
  }

  async listMine(accountId: string): Promise<SavedCard[]> {
    const patient = await this.patients.getByUserAccountId(accountId);
    if (!patient || !this.stripe.isConfigured) return [];
    const customerId = await this.storedCustomerId(patient.id);
    return customerId ? this.cardsOf(customerId) : [];
  }

  /** Opens Stripe's page for adding a card; nothing is charged */
  async startSetup(accountId: string): Promise<{ url: string }> {
    const patient = await this.patients.requireProfile(accountId);
    if (!this.stripe.isConfigured) {
      throw new AppException('PAYMENTS_UNAVAILABLE', "Saving a card isn't available yet.", HttpStatus.SERVICE_UNAVAILABLE);
    }
    const customerId = await this.customerIdFor(patient, await this.accountEmail(accountId));
    const appUrl = `${this.config.patientAppUrl}${PAYMENT_METHODS_APP_PATH}`;
    const session = await this.stripe.createSetupSession({
      customerId,
      successUrl: `${appUrl}?setup={CHECKOUT_SESSION_ID}`,
      cancelUrl: `${appUrl}?setup=cancelled`,
    });
    if (!session.url) {
      throw new AppException('CARD_SETUP_FAILED', "We couldn't open the page to add a card. Please try again.", HttpStatus.BAD_GATEWAY);
    }
    return { url: session.url };
  }

  /** Called when the patient comes back from Stripe. Safe to repeat. */
  async confirmSetup(accountId: string, sessionId: string): Promise<SavedCard[]> {
    const patient = await this.patients.requireProfile(accountId);
    const customerId = await this.storedCustomerId(patient.id);
    if (!customerId) throw new NotFoundAppException('Card setup');

    let session: Stripe.Checkout.Session;
    try {
      session = await this.stripe.retrieveSetupSession(sessionId);
    } catch (cause) {
      if (isMissing(cause)) throw new NotFoundAppException('Card setup');
      throw cause;
    }
    // Another patient's session is treated as not there at all
    if (session.mode !== 'setup' || idOf(session.customer) !== customerId) throw new NotFoundAppException('Card setup');
    if (session.status !== 'complete') {
      throw new AppException('CARD_SETUP_INCOMPLETE', "Your card wasn't saved. Please try again.", HttpStatus.CONFLICT);
    }

    const intent = session.setup_intent;
    const paymentMethodId = typeof intent === 'object' && intent ? idOf(intent.payment_method) : null;
    if (paymentMethodId) await this.stripe.offerCardAtCheckout(paymentMethodId);
    return this.cardsOf(customerId);
  }

  async removeMine(accountId: string, paymentMethodId: string): Promise<SavedCard[]> {
    const patient = await this.patients.requireProfile(accountId);
    const customerId = await this.storedCustomerId(patient.id);
    if (!customerId || !PAYMENT_METHOD_ID.test(paymentMethodId)) throw new NotFoundAppException('Card');

    let method: Stripe.PaymentMethod;
    try {
      method = await this.stripe.retrievePaymentMethod(paymentMethodId);
    } catch (cause) {
      if (isMissing(cause)) throw new NotFoundAppException('Card');
      throw cause;
    }
    if (idOf(method.customer) !== customerId) throw new NotFoundAppException('Card');

    await this.stripe.detachCard(paymentMethodId);
    return this.cardsOf(customerId);
  }
}
