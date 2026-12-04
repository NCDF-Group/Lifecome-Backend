import { createHash, randomUUID } from 'node:crypto';

import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import Stripe from 'stripe';

import { AppConfigService } from '../../common/config/configuration';
import { AppException } from '../../common/errors/app-exception';

export interface CheckoutLine {
  name: string;
  unitAmountPence: number;
  quantity: number;
}

/** What a Checkout Session pays for, so the webhook can hand it to the right module */
export type CheckoutKind = 'shop_order' | 'test_order' | 'appointment' | 'card_setup';

export interface CreateCheckoutInput {
  /** Defaults to a Wellbeing Shop order */
  kind?: CheckoutKind;
  orderId: string;
  orderNumber: string;
  lines: CheckoutLine[];
  customerEmail?: string;
  /**
   * The patient's Stripe customer. When given, Stripe's page offers their saved cards and lets them
   * save the card they pay with; Stripe then already knows the email, so `customerEmail` is not sent.
   */
  customerId?: string;
  successUrl: string;
  cancelUrl: string;
}

/** Which kind of order a Stripe event is about; sessions created before kinds existed are shop orders */
export function checkoutKindOf(event: Stripe.Event): CheckoutKind {
  const object = event.data.object as { metadata?: Record<string, string> | null };
  const kind = object.metadata?.kind;
  return kind === 'test_order' || kind === 'appointment' || kind === 'card_setup' ? kind : 'shop_order';
}

/** Shortest life Stripe allows a Checkout Session; an abandoned payment page expires after it. */
const SESSION_LIFETIME_SECONDS = 30 * 60;

/**
 * How many times the Stripe library retries a request that failed on the network, timed out, hit a
 * lock (409) or got a 5xx. Each retry carries the same idempotency key, so Stripe never acts twice.
 */
const MAX_NETWORK_RETRIES = 2;
const REQUEST_TIMEOUT_MS = 30_000;
/** Stripe's limit on an idempotency key's length */
const MAX_KEY_LENGTH = 255;

/**
 * An idempotency key for one operation (https://docs.stripe.com/api/idempotent_requests). Stripe
 * keeps a key for at least 24 hours and returns the first result to any repeat with the same key, so
 * a key built from the operation and the record it acts on (an order, attempt or card id) keeps the
 * operation single even when we repeat it: after a timeout, a restart or a second click. Keys hold
 * only opaque ids, never personal details, as Stripe advises.
 */
export function stripeIdempotencyKey(operation: string, ...parts: string[]): string {
  const key = ['lifecome', operation, ...parts].join(':');
  if (key.length > MAX_KEY_LENGTH) throw new Error(`Stripe idempotency key is longer than ${MAX_KEY_LENGTH} characters: ${operation}`);
  return key;
}

/**
 * A short digest of request details for a key. Stripe refuses a repeated key whose parameters
 * differ, so details that can change between attempts (an email or name) go into the key as a digest:
 * the same details reuse the first result, new details are a new operation.
 */
export function digestOf(...values: (string | null | undefined)[]): string {
  return createHash('sha256')
    .update(values.map((value) => value ?? '').join('\u0000'))
    .digest('hex')
    .slice(0, 16);
}

/** Stripe refused a key reused with different parameters */
const isIdempotencyConflict = (cause: unknown) => cause instanceof Stripe.errors.StripeIdempotencyError;

/**
 * Wellbeing Shop card payments through Stripe Checkout. Card details are entered on Stripe's own
 * page and never reach LifeCome. Amounts always come from the order, never from the client.
 */
@Injectable()
export class StripeService {
  private readonly logger = new Logger(StripeService.name);
  private client: Stripe | null = null;

  constructor(private readonly config: AppConfigService) {}

  get isConfigured(): boolean {
    return Boolean(this.config.stripeSecretKey);
  }

  private get stripe(): Stripe {
    const key = this.config.stripeSecretKey;
    if (!key) {
      throw new AppException(
        'PAYMENTS_UNAVAILABLE',
        "Card payments aren't available yet, so your order hasn't been placed.",
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }
    this.client ??= new Stripe(key, { maxNetworkRetries: MAX_NETWORK_RETRIES, timeout: REQUEST_TIMEOUT_MS });
    return this.client;
  }

  /**
   * Runs one Stripe write. A key Stripe has seen with other parameters is reported as a conflict for
   * the patient to retry, not a crash; a replayed result is logged so repeats are visible.
   */
  private async write<T extends object>(operation: string, idempotencyKey: string, request: () => Promise<T>): Promise<T> {
    try {
      const result = await request();
      const headers = (result as { lastResponse?: { headers?: Record<string, string> } }).lastResponse?.headers;
      if (headers?.['idempotent-replayed'] === 'true') {
        this.logger.log({ operation, idempotencyKey }, 'Stripe returned the saved result of an earlier request');
      }
      return result;
    } catch (cause) {
      if (isIdempotencyConflict(cause)) {
        this.logger.error({ err: cause, operation, idempotencyKey }, 'Stripe refused a repeated idempotency key');
        throw new AppException(
          'PAYMENT_REQUEST_CONFLICT',
          'This payment request is already being handled. Please wait a moment and try again.',
          HttpStatus.CONFLICT,
        );
      }
      throw cause;
    }
  }

  /** One payment page per order or payment attempt, even if the request is repeated */
  createCheckoutSession(input: CreateCheckoutInput): Promise<Stripe.Checkout.Session> {
    const kind = input.kind ?? 'shop_order';
    const metadata = { kind, orderId: input.orderId, orderNumber: input.orderNumber };
    const idempotencyKey = stripeIdempotencyKey('checkout', kind, input.orderId);
    return this.write('checkout.sessions.create', idempotencyKey, () =>
      this.stripe.checkout.sessions.create(
        {
          mode: 'payment',
          currency: 'gbp',
          line_items: input.lines.map((line) => ({
            quantity: line.quantity,
            price_data: { currency: 'gbp', unit_amount: line.unitAmountPence, product_data: { name: line.name } },
          })),
          ...(input.customerId
            ? { customer: input.customerId, saved_payment_method_options: { payment_method_save: 'enabled' as const } }
            : input.customerEmail && { customer_email: input.customerEmail }),
          client_reference_id: input.orderId,
          metadata,
          payment_intent_data: { metadata },
          success_url: input.successUrl,
          cancel_url: input.cancelUrl,
          expires_at: Math.floor(Date.now() / 1000) + SESSION_LIFETIME_SECONDS,
        },
        { idempotencyKey },
      ),
    );
  }

  /** The session with its payment and charge, so the receipt link can be read */
  retrieveSession(sessionId: string): Promise<Stripe.Checkout.Session> {
    return this.stripe.checkout.sessions.retrieve(sessionId, { expand: ['payment_intent.latest_charge'] });
  }

  /** Ends an unpaid payment page, e.g. when the patient starts checkout again */
  async expireSession(sessionId: string): Promise<void> {
    const idempotencyKey = stripeIdempotencyKey('checkout-expire', sessionId);
    await this.write('checkout.sessions.expire', idempotencyKey, () => this.stripe.checkout.sessions.expire(sessionId, {}, { idempotencyKey }));
  }

  // --- Saved cards (Profile > Payment methods) ---

  /**
   * A Stripe customer for one patient. A repeated request with the same details gets the same
   * customer back, so a retry or two requests at once never make two.
   */
  createCustomer(input: { patientId: string; email?: string; name?: string }): Promise<Stripe.Customer> {
    const idempotencyKey = stripeIdempotencyKey('customer', input.patientId, digestOf(input.email, input.name));
    return this.write('customers.create', idempotencyKey, () =>
      this.stripe.customers.create({ email: input.email, name: input.name, metadata: { patientId: input.patientId } }, { idempotencyKey }),
    );
  }

  /** The customer's saved cards, newest first */
  async listCards(customerId: string): Promise<Stripe.PaymentMethod[]> {
    const cards = await this.stripe.customers.listPaymentMethods(customerId, { type: 'card', limit: 100 });
    return cards.data;
  }

  /**
   * Stripe's page for adding a card without paying anything. Each "Add a card" is its own page, so the
   * key is new per request and guards the library's retries of that one request.
   */
  createSetupSession(input: { customerId: string; successUrl: string; cancelUrl: string }): Promise<Stripe.Checkout.Session> {
    const idempotencyKey = stripeIdempotencyKey('card-setup', input.customerId, randomUUID());
    return this.write('checkout.sessions.create (setup)', idempotencyKey, () =>
      this.stripe.checkout.sessions.create(
        {
          mode: 'setup',
          // Stripe then offers the payment methods turned on in the dashboard that can be saved for GBP
          currency: 'gbp',
          customer: input.customerId,
          metadata: { kind: 'card_setup' },
          success_url: input.successUrl,
          cancel_url: input.cancelUrl,
          expires_at: Math.floor(Date.now() / 1000) + SESSION_LIFETIME_SECONDS,
        },
        { idempotencyKey },
      ),
    );
  }

  /** A finished card setup, with the card it saved */
  retrieveSetupSession(sessionId: string): Promise<Stripe.Checkout.Session> {
    return this.stripe.checkout.sessions.retrieve(sessionId, { expand: ['setup_intent'] });
  }

  /** Lets Stripe's payment page offer this card at later checkouts; the patient chose to save it */
  async offerCardAtCheckout(paymentMethodId: string): Promise<void> {
    const idempotencyKey = stripeIdempotencyKey('card-redisplay', paymentMethodId);
    await this.write('paymentMethods.update', idempotencyKey, () =>
      this.stripe.paymentMethods.update(paymentMethodId, { allow_redisplay: 'always' }, { idempotencyKey }),
    );
  }

  retrievePaymentMethod(paymentMethodId: string): Promise<Stripe.PaymentMethod> {
    return this.stripe.paymentMethods.retrieve(paymentMethodId);
  }

  /** Removes a saved card from the customer; it can't be used again */
  async detachCard(paymentMethodId: string): Promise<void> {
    const idempotencyKey = stripeIdempotencyKey('card-detach', paymentMethodId);
    await this.write('paymentMethods.detach', idempotencyKey, () => this.stripe.paymentMethods.detach(paymentMethodId, {}, { idempotencyKey }));
  }

  /**
   * Refunds part or all of a payment. `idempotencyKey` names what the refund is for (a cancelled
   * order, a return, a payment attempt), so the same refund is never paid out twice, however often
   * it's asked for.
   */
  refund(paymentIntentId: string, amountPence: number, idempotencyKey: string): Promise<Stripe.Refund> {
    return this.write('refunds.create', idempotencyKey, () =>
      this.stripe.refunds.create({ payment_intent: paymentIntentId, amount: amountPence }, { idempotencyKey }),
    );
  }

  /** Checks the webhook really came from Stripe, using the endpoint's signing secret */
  constructWebhookEvent(rawBody: Buffer, signature: string): Stripe.Event {
    const secret = this.config.stripeWebhookSecret;
    if (!secret) {
      throw new AppException('WEBHOOK_DISABLED', 'The Stripe webhook is not configured.', HttpStatus.SERVICE_UNAVAILABLE);
    }
    try {
      return this.stripe.webhooks.constructEvent(rawBody, signature, secret);
    } catch {
      throw new AppException('WEBHOOK_SIGNATURE_INVALID', 'The webhook signature is not valid.', HttpStatus.BAD_REQUEST);
    }
  }
}

/** The receipt Stripe sends the customer, once the session is paid and expanded */
export function receiptUrlOf(session: Stripe.Checkout.Session): string | null {
  const intent = session.payment_intent;
  if (!intent || typeof intent === 'string') return null;
  const charge = intent.latest_charge;
  return charge && typeof charge !== 'string' ? (charge.receipt_url ?? null) : null;
}

export function paymentIntentIdOf(session: Stripe.Checkout.Session): string | null {
  const intent = session.payment_intent;
  if (!intent) return null;
  return typeof intent === 'string' ? intent : intent.id;
}
