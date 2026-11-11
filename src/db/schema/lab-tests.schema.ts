import { boolean, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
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
