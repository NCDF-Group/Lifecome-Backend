import { sql } from 'drizzle-orm';
import { boolean, index, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';

import { bytea } from './columns';
import { staffAccountStatusEnum, staffRoleEnum } from './enums';
import { providers } from './provider.schema';

/**
 * Operations-console identity — deliberately separate from `userAccounts` (patient-only, the
 * "one patient identity" rule in `patient.schema.ts`). Staff sign in with email + password, not
 * phone + OTP, and have no clinical/demographic profile, so a parallel table is simpler than
 * bolting a role/account-kind discriminator onto `userAccounts`. See blueprint §2.3 for the roles.
 */
export const staffAccounts = pgTable(
  'staff_accounts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    email: text('email').notNull(),
    passwordHash: text('password_hash').notNull(),
    fullName: text('full_name').notNull(),
    role: staffRoleEnum('role').notNull(),
    /** For `clinician` accounts: the provider profile (the doctor's public listing, slots and
     * bookings) this login works as. Null for every other role. */
    providerId: uuid('provider_id').references(() => providers.id, { onDelete: 'set null' }),
    status: staffAccountStatusEnum('status').notNull().default('active'),
    /** The one master admin: the only account that can create staff accounts and change roles or
     * status. Set by `db:seed:staff` (or migration 0016 for an existing database), never via the API. */
    isMaster: boolean('is_master').notNull().default(false),
    lastLoginAt: timestamp('last_login_at', { withTimezone: true }),
    /** Set when a profile photo exists (the bytes are in `staffAvatars`); doubles as a cache-buster
     * for the image URL so a new upload isn't hidden behind the old one in the browser cache. */
    avatarUpdatedAt: timestamp('avatar_updated_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('staff_accounts_email_idx').on(table.email),
    // At most one master admin can ever exist
    uniqueIndex('staff_accounts_single_master_idx').on(table.isMaster).where(sql`${table.isMaster}`),
  ],
);

/**
 * Staff profile photos, kept out of `staffAccounts` so listing staff never drags image bytes along.
 * Stored in Postgres because there is no object storage wired up yet (see `documents/`); the
 * console downsizes each photo to 256px before upload, so rows stay small (tens of KB).
 */
export const staffAvatars = pgTable('staff_avatars', {
  staffAccountId: uuid('staff_account_id')
    .primaryKey()
    .references(() => staffAccounts.id, { onDelete: 'cascade' }),
  contentType: text('content_type').notNull(),
  image: bytea('image').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/** One-time onboarding links for staff accounts. Tokens are stored only as hashes. */
export const staffInvitations = pgTable(
  'staff_invitations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    staffAccountId: uuid('staff_account_id')
      .notNull()
      .references(() => staffAccounts.id, { onDelete: 'cascade' }),
    tokenHash: text('token_hash').notNull(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => staffAccounts.id, { onDelete: 'restrict' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    acceptedAt: timestamp('accepted_at', { withTimezone: true }),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
  },
  (table) => [
    uniqueIndex('staff_invitations_token_hash_idx').on(table.tokenHash),
    index('staff_invitations_account_idx').on(table.staffAccountId),
    uniqueIndex('staff_invitations_one_open_idx')
      .on(table.staffAccountId)
      .where(sql`${table.acceptedAt} IS NULL AND ${table.revokedAt} IS NULL`),
  ],
);
