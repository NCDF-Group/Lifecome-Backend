import { pgTable, timestamp, uniqueIndex, uuid, index } from 'drizzle-orm/pg-core';

import { patients } from './patient.schema';
import { providers } from './provider.schema';
import { staffAccounts } from './staff.schema';

/**
 * The practitioners an administrator has assigned to look after a patient (their care team). A
 * clinician sees the patients assigned to their provider profile in their workspace.
 */
export const patientPractitioners = pgTable(
  'patient_practitioners',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    patientId: uuid('patient_id')
      .notNull()
      .references(() => patients.id, { onDelete: 'cascade' }),
    providerId: uuid('provider_id')
      .notNull()
      .references(() => providers.id, { onDelete: 'cascade' }),
    assignedByStaffId: uuid('assigned_by_staff_id').references(() => staffAccounts.id, { onDelete: 'set null' }),
    assignedAt: timestamp('assigned_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('patient_practitioners_patient_provider_idx').on(table.patientId, table.providerId),
    index('patient_practitioners_provider_idx').on(table.providerId),
  ],
);
