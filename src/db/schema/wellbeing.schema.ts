import { sql } from 'drizzle-orm';
import { check, index, integer, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { patients } from './patient.schema';
import { staffAccounts } from './staff.schema';

/** Booked wellbeing sessions for the 3 wellbeing session types. */
export const wellbeingSessions = pgTable('wellbeing_sessions', {
  id: uuid('id').primaryKey().defaultRandom(),
  patientId: uuid('patient_id')
    .notNull()
    .references(() => patients.id, { onDelete: 'cascade' }),
  sessionType: text('session_type').notNull(), // 'lifestyle_coaching' | 'weight_loss' | 'healthy_eating' | 'stress_management'
  title: text('title').notNull(),
  coachName: text('coach_name').notNull(),
  scheduledAt: timestamp('scheduled_at', { withTimezone: true }).notNull(),
  durationMinutes: integer('duration_minutes').notNull().default(30),
  status: text('status').notNull().default('booked'), // 'booked' | 'completed' | 'cancelled'
  meetingLink: text('meeting_link'),
  notes: text('notes'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/**
 * A patient's wellbeing plan: one goal and its steps, one plan per patient. Separate from
 * `carePlans`, which belong to a clinical encounter - wellbeing support complements clinical care
 * and needs no encounter behind it.
 */
export const wellbeingPlans = pgTable(
  'wellbeing_plans',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    patientId: uuid('patient_id')
      .notNull()
      .references(() => patients.id, { onDelete: 'cascade' }),
    goal: text('goal').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [uniqueIndex('wellbeing_plans_patient_id_idx').on(table.patientId)],
);

export const wellbeingPlanSteps = pgTable(
  'wellbeing_plan_steps',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    planId: uuid('plan_id')
      .notNull()
      .references(() => wellbeingPlans.id, { onDelete: 'cascade' }),
    /** Stable identifier for logic that targets a step, e.g. a check-in completing `reflect`. */
    key: text('key').notNull(),
    position: integer('position').notNull(),
    title: text('title').notNull(),
    description: text('description').notNull(),
    completedAt: timestamp('completed_at', { withTimezone: true }),
  },
  (table) => [uniqueIndex('wellbeing_plan_steps_plan_key_idx').on(table.planId, table.key)],
);

/**
 * A patient's check-in, read by staff through the `/admin/wellbeing/check-ins` queue.
 * `reviewedAt` is null until someone has read it, so a null value is what makes it "pending".
 */
export const wellbeingCheckIns = pgTable(
  'wellbeing_check_ins',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    patientId: uuid('patient_id')
      .notNull()
      .references(() => patients.id, { onDelete: 'cascade' }),
    rating: integer('rating').notNull(), // 1 'needs support' to 5 'going well'
    wentWell: text('went_well'),
    helpWith: text('help_with'),
    reviewedAt: timestamp('reviewed_at', { withTimezone: true }),
    reviewedByStaffId: uuid('reviewed_by_staff_id').references(() => staffAccounts.id, { onDelete: 'set null' }),
    /** Internal to staff - never returned to the patient. */
    reviewNote: text('review_note'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check('wellbeing_check_ins_rating_range', sql`${table.rating} between 1 and 5`),
    index('wellbeing_check_ins_patient_created_idx').on(table.patientId, table.createdAt),
    index('wellbeing_check_ins_queue_idx').on(table.reviewedAt, table.rating, table.createdAt),
  ],
);
