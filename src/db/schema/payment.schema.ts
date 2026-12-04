import { integer, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';

import { paymentStatusEnum } from './enums';
import { appointments } from './booking.schema';
import { patients } from './patient.schema';

/**
 * A direct-pay transaction. The amount is always server-computed at intent-creation time — see
 * `payment.service.ts` — never trusted from the client (blueprint §13).
 */
export const paymentTransactions = pgTable('payment_transactions', {
  id: uuid('id').primaryKey().defaultRandom(),
  appointmentId: uuid('appointment_id')
    .notNull()
    .references(() => appointments.id, { onDelete: 'restrict' }),
  /** In the minor unit of `currency`, so pence for GBP. */
  amountKobo: integer('amount_kobo').notNull(),
  currency: text('currency').notNull().default('GBP'),
  status: paymentStatusEnum('status').notNull().default('initiated'),
  gateway: text('gateway').notNull(),
  gatewayReference: text('gateway_reference'),
  receiptNumber: text('receipt_number').unique(),
  idempotencyKey: text('idempotency_key').notNull().unique(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/**
 * The patient's customer record at Stripe, which holds the cards they've saved. Created the first time
 * they add a card or pay by card. Card details stay at Stripe: only Stripe's customer id is kept here.
 */
export const patientStripeCustomers = pgTable('patient_stripe_customers', {
  patientId: uuid('patient_id')
    .primaryKey()
    .references(() => patients.id, { onDelete: 'cascade' }),
  stripeCustomerId: text('stripe_customer_id').notNull().unique(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

/**
 * Stripe events already handled by the webhook. Stripe can send the same event more than once, so each
 * event id is claimed here before it's acted on, and a repeat delivery is acknowledged without acting
 * again. A claim is released if handling fails, so Stripe's next retry is handled in full.
 */
export const stripeWebhookEvents = pgTable('stripe_webhook_events', {
  eventId: text('event_id').primaryKey(),
  type: text('type').notNull(),
  receivedAt: timestamp('received_at', { withTimezone: true }).notNull().defaultNow(),
});
