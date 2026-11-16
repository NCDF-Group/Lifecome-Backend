import { boolean, integer, jsonb, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { patients } from './patient.schema';

/**
 * A test or health check for a patient, moving through the stages shown in "My tests & results".
 * checkType: 'general_health' | 'diabetes_cholesterol' | 'sexual_health' | 'blood_urine' | 'heart_breathing'
 * status: 'appointment_arranged' | 'sample_collected' | 'laboratory_processing' | 'clinical_review' |
 *         'results_available' | 'repeat_sample_needed' | 'cancelled'
 */
export const testOrders = pgTable('test_orders', {
  id: uuid('id').primaryKey().defaultRandom(),
  patientId: uuid('patient_id')
    .notNull()
    .references(() => patients.id, { onDelete: 'cascade' }),
  reference: text('reference').notNull().unique(),
  checkType: text('check_type').notNull(),
  status: text('status').notNull().default('appointment_arranged'),
  // 'self_pay' | 'membership' | 'employer' | 'insurance_authorisation' | 'pay_then_claim'
  fundingRoute: text('funding_route'),
  appointmentAt: timestamp('appointment_at', { withTimezone: true }),
  /** Where the sample is collected */
  location: text('location'),
  /**
   * Stripe payment for a self-pay check the patient booked themselves; null for a test staff arranged.
   * 'pending' | 'paid' | 'expired' | 'refunded' | 'partially_refunded' | 'unpaid'
   */
  paymentStatus: text('payment_status'),
  /** What the patient pays, in pence, fixed from the price list when the check was booked */
  totalPence: integer('total_pence'),
  stripeCheckoutSessionId: text('stripe_checkout_session_id').unique(),
  paymentReference: text('payment_reference'),
  receiptUrl: text('receipt_url'),
  paidAt: timestamp('paid_at', { withTimezone: true }),
  // What the patient told us when booking
  hasSymptoms: boolean('has_symptoms'),
  notes: text('notes'),
  /** 'in_app' | 'email' | 'sms' */
  notificationPreference: text('notification_preference'),
  /** 'ask_first' | 'yes' | 'no' */
  callbackPreference: text('callback_preference'),
  termsAcceptedAt: timestamp('terms_accepted_at', { withTimezone: true }),
  /** Shown to the patient when a result is taking longer than usual */
  delayNote: text('delay_note'),
  sampleCollectedAt: timestamp('sample_collected_at', { withTimezone: true }),
  laboratoryReceivedAt: timestamp('laboratory_received_at', { withTimezone: true }),
  resultsAvailableAt: timestamp('results_available_at', { withTimezone: true }),
  cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/** The clinician-reviewed result of a test order. Patients only see it once it is released. */
export const testResults = pgTable('test_results', {
  id: uuid('id').primaryKey().defaultRandom(),
  orderId: uuid('order_id')
    .notNull()
    .unique()
    .references(() => testOrders.id, { onDelete: 'cascade' }),
  findings: text('findings').notNull(),
  interpretation: text('interpretation').notNull(),
  nextStep: text('next_step').notNull(),
  /** The result needs a follow-up conversation or further care */
  followUpRequired: boolean('follow_up_required').notNull().default(false),
  reviewedByStaffId: uuid('reviewed_by_staff_id').notNull(),
  reviewerName: text('reviewer_name'),
  reviewedAt: timestamp('reviewed_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/** The self-pay fee for each check and what it includes, shown to the patient before they pay. */
export const testCheckPrices = pgTable('test_check_prices', {
  checkType: text('check_type').primaryKey(),
  pricePence: integer('price_pence').notNull(),
  includes: jsonb('includes').$type<string[]>().notNull().default([]),
  location: text('location'),
  /** An inactive check can't be booked online */
  isActive: boolean('is_active').notNull().default(true),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});
