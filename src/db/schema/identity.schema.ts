import { boolean, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';

import { userAccountStatusEnum } from './enums';

/** Authentication identity. Email is the sign-in identifier and is verified with an email OTP.
 * Names and optional phone contact details are collected after verification in the patient profile.
 */
export const userAccounts = pgTable(
  'user_accounts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    email: text('email').notNull(),
    phoneNumber: text('phone_number'),
    /** Basic contact names, collected after email verification in the patient profile. */
    firstName: text('first_name'),
    lastName: text('last_name'),
    /** Set at registration now that sign-up collects a password up front (see
     * `IdentityService.register`) - no longer a later, separate step. */
    passwordHash: text('password_hash'),
    status: userAccountStatusEnum('status').notNull().default('pending_verification'),
    /** Set when the sign-up email OTP is verified. */
    emailVerifiedAt: timestamp('email_verified_at', { withTimezone: true }),
    /** Legacy field retained for existing accounts; the current signup flow does not verify phones. */
    phoneVerifiedAt: timestamp('phone_verified_at', { withTimezone: true }),
    mfaEnabled: boolean('mfa_enabled').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('user_accounts_email_idx').on(table.email),
    // Nullable columns don't collide on NULL in a Postgres unique index, so this still allows
    // any number of accounts with no phone number at all.
    uniqueIndex('user_accounts_phone_number_idx').on(table.phoneNumber),
  ],
);

/** A single-use one-time-passcode challenge for email verification or password reset. */
export const otpChallenges = pgTable('otp_challenges', {
  id: uuid('id').primaryKey().defaultRandom(),
  userAccountId: uuid('user_account_id')
    .notNull()
    .references(() => userAccounts.id, { onDelete: 'cascade' }),
  codeHash: text('code_hash').notNull(),
  purpose: text('purpose').notNull().default('email_verification'),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  consumedAt: timestamp('consumed_at', { withTimezone: true }),
  attemptCount: text('attempt_count').notNull().default('0'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});
