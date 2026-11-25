import { HttpStatus, Injectable } from '@nestjs/common';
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
 * Wellbeing Shop card payments through Stripe Checkout. Card details are entered on Stripe's own
 * page and never reach LifeCome. Amounts always come from the order, never from the client.
 */
@Injectable()
export class StripeService {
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
    this.client ??= new Stripe(key);
    return this.client;
  }

  createCheckoutSession(input: CreateCheckoutInput): Promise<Stripe.Checkout.Session> {
    const kind = input.kind ?? 'shop_order';
    const metadata = { kind, orderId: input.orderId, orderNumber: input.orderNumber };
    return this.stripe.checkout.sessions.create(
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
      // One payment page per order, even if the request is retried
      { idempotencyKey: `${kind.replace('_', '-')}-${input.orderId}` },
    );
  }

  /** The session with its payment and charge, so the receipt link can be read */
  retrieveSession(sessionId: string): Promise<Stripe.Checkout.Session> {
    return this.stripe.checkout.sessions.retrieve(sessionId, { expand: ['payment_intent.latest_charge'] });
  }

  /** Ends an unpaid payment page, e.g. when the patient starts checkout again */
  async expireSession(sessionId: string): Promise<void> {
    await this.stripe.checkout.sessions.expire(sessionId);
  }

  // --- Saved cards (Profile > Payment methods) ---

  /** A Stripe customer for one patient; the idempotency key stops a retried request making two */
  createCustomer(input: { patientId: string; email?: string; name?: string }): Promise<Stripe.Customer> {
    return this.stripe.customers.create(
      { email: input.email, name: input.name, metadata: { patientId: input.patientId } },
      { idempotencyKey: `customer-${input.patientId}` },
    );
  }

  /** The customer's saved cards, newest first */
  async listCards(customerId: string): Promise<Stripe.PaymentMethod[]> {
    const cards = await this.stripe.customers.listPaymentMethods(customerId, { type: 'card', limit: 100 });
    return cards.data;
  }

  /** Stripe's page for adding a card without paying anything */
  createSetupSession(input: { customerId: string; successUrl: string; cancelUrl: string }): Promise<Stripe.Checkout.Session> {
    return this.stripe.checkout.sessions.create({
      mode: 'setup',
      // Stripe then offers the payment methods turned on in the dashboard that can be saved for GBP
      currency: 'gbp',
      customer: input.customerId,
      metadata: { kind: 'card_setup' },
      success_url: input.successUrl,
      cancel_url: input.cancelUrl,
      expires_at: Math.floor(Date.now() / 1000) + SESSION_LIFETIME_SECONDS,
    });
  }

  /** A finished card setup, with the card it saved */
  retrieveSetupSession(sessionId: string): Promise<Stripe.Checkout.Session> {
    return this.stripe.checkout.sessions.retrieve(sessionId, { expand: ['setup_intent'] });
  }

  /** Lets Stripe's payment page offer this card at later checkouts; the patient chose to save it */
  async offerCardAtCheckout(paymentMethodId: string): Promise<void> {
    await this.stripe.paymentMethods.update(paymentMethodId, { allow_redisplay: 'always' });
  }

  retrievePaymentMethod(paymentMethodId: string): Promise<Stripe.PaymentMethod> {
    return this.stripe.paymentMethods.retrieve(paymentMethodId);
  }

  /** Removes a saved card from the customer; it can't be used again */
  async detachCard(paymentMethodId: string): Promise<void> {
    await this.stripe.paymentMethods.detach(paymentMethodId);
  }

  refund(paymentIntentId: string, amountPence: number, idempotencyKey: string): Promise<Stripe.Refund> {
    return this.stripe.refunds.create({ payment_intent: paymentIntentId, amount: amountPence }, { idempotencyKey });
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
