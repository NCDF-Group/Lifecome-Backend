import { index, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';

import { consultationStatusEnum, patientCallStatusEnum } from './enums';
import { appointments } from './booking.schema';
import { patients } from './patient.schema';
import { staffAccounts } from './staff.schema';

/**
 * RTC session metadata only — never the media itself (no recording by default; blueprint §10).
 * `roomToken` is short-lived and issued per participant, not stored beyond its own lifetime in
 * practice; kept here only as a reference to the last-issued room name for reconnects.
 */
export const consultationSessions = pgTable('consultation_sessions', {
  id: uuid('id').primaryKey().defaultRandom(),
  appointmentId: uuid('appointment_id')
    .notNull()
    .unique()
    .references(() => appointments.id, { onDelete: 'cascade' }),
  status: consultationStatusEnum('status').notNull().default('booked'),
  roomName: text('room_name'),
  startedAt: timestamp('started_at', { withTimezone: true }),
  endedAt: timestamp('ended_at', { withTimezone: true }),
});

/**
 * A video call a staff member places to a patient from the operations console, outside any
 * appointment. Metadata only, like `consultationSessions`: the media is never stored.
 */
export const patientCalls = pgTable(
  'patient_calls',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    patientId: uuid('patient_id')
      .notNull()
      .references(() => patients.id, { onDelete: 'cascade' }),
    staffAccountId: uuid('staff_account_id').references(() => staffAccounts.id, { onDelete: 'set null' }),
    /** The caller's name as the patient saw it, kept even if the staff account is later removed. */
    callerName: text('caller_name').notNull(),
    roomName: text('room_name').notNull(),
    status: patientCallStatusEnum('status').notNull().default('ringing'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    answeredAt: timestamp('answered_at', { withTimezone: true }),
    endedAt: timestamp('ended_at', { withTimezone: true }),
  },
  (table) => [index('patient_calls_patient_status_idx').on(table.patientId, table.status)],
);
