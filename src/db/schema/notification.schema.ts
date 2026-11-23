import { boolean, jsonb, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';

import { notificationDeliveryStatusEnum, patientNotificationKindEnum } from './enums';
import { userAccounts } from './identity.schema';
import { patients } from './patient.schema';

/**
 * A record of what `NotificationsService.enqueue` handed to the queue, and what became of it —
 * the queue itself (BullMQ/Redis) is not durable admin-console history, so this table is what
 * `/admin/notifications` reads from. Written on enqueue (`status: 'queued'`) and updated by
 * `NotificationsProcessor` once the job runs.
 */
export const notificationLogs = pgTable('notification_logs', {
  id: uuid('id').primaryKey().defaultRandom(),
  recipientUserAccountId: uuid('recipient_user_account_id')
    .notNull()
    .references(() => userAccounts.id, { onDelete: 'cascade' }),
  channel: text('channel').notNull(), // 'sms' | 'email' | 'push' | 'in_app'
  template: text('template').notNull(),
  status: notificationDeliveryStatusEnum('status').notNull().default('queued'),
  jobId: text('job_id'),
  failureReason: text('failure_reason'),
  metadata: jsonb('metadata').$type<Record<string, unknown>>().notNull().default({}),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/**
 * A patient's in-app notification feed (the bell in the mobile app): "your booking is confirmed", "the care
 * team replied". Unlike `notificationLogs` (delivery history for SMS/email), this is what the patient reads.
 */
export const patientNotifications = pgTable('patient_notifications', {
  id: uuid('id').primaryKey().defaultRandom(),
  patientId: uuid('patient_id')
    .notNull()
    .references(() => patients.id, { onDelete: 'cascade' }),
  kind: patientNotificationKindEnum('kind').notNull(),
  body: text('body').notNull(),
  /** Parts of `body` the app shows in bold (a clinician's name, a date). */
  highlights: text('highlights').array().notNull().default([]),
  /** A quoted snippet shown in a box under the body (e.g. the care team's reply). */
  preview: text('preview'),
  actionLabel: text('action_label'),
  /** Where the button leads: 'booking', 'messages', 'records', 'test', 'care_visits', 'wellbeing_session', 'order' or 'policy' (the app maps each to a page; `actionRef` is the item). */
  actionTarget: text('action_target'),
  actionRef: uuid('action_ref'),
  readAt: timestamp('read_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

/**
 * What the patient wants to hear about, from Profile > Notifications ("Stay informed") and Privacy &
 * permissions. No row means the defaults: service updates on, optional uses of their data off.
 */
export const patientPreferences = pgTable('patient_preferences', {
  patientId: uuid('patient_id')
    .primaryKey()
    .references(() => patients.id, { onDelete: 'cascade' }),
  /** Emails before GP, wellbeing, care and test visits */
  appointmentReminders: boolean('appointment_reminders').notNull().default(true),
  /** An email and in-app notification when the team replies */
  teamMessages: boolean('team_messages').notNull().default(true),
  /** Emails when a shop order is dispatched, delivered, cancelled or refunded */
  orderUpdates: boolean('order_updates').notNull().default(true),
  /** Emails when a linked insurance policy is verified or can't be verified */
  policyUpdates: boolean('policy_updates').notNull().default(true),
  /** Consent to tailor wellbeing suggestions from app activity; opt-in */
  personalisedSuggestions: boolean('personalised_suggestions').notNull().default(false),
  /** Consent to optional service and product news; opt-in */
  productUpdates: boolean('product_updates').notNull().default(false),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/**
 * One row per reminder sent, so each visit is reminded once. The key includes the start time, so a
 * rescheduled visit gets a fresh reminder.
 */
export const sentReminders = pgTable('sent_reminders', {
  eventKey: text('event_key').primaryKey(),
  patientId: uuid('patient_id')
    .notNull()
    .references(() => patients.id, { onDelete: 'cascade' }),
  sentAt: timestamp('sent_at', { withTimezone: true }).notNull().defaultNow(),
});
