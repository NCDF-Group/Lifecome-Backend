import { boolean, index, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';

import { userAccountStatusEnum } from './enums';

/**
 * Authentication identity. Email is the account identifier; phone number is what's verified at
 * sign-up (LifeCome Live uses SMS OTP there - see `IdentityService`) and doubles as the sign-in
 * contact channel. Name and password are collected in the same sign-up step, ahead of
 * verification, so `passwordHash` is set from the start rather than as a later step.
 * Clinical/demographic detail still lives on `patients`, one-to-one with this.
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
    /** @deprecated Unused now that verification is by phone/SMS (see `phoneVerifiedAt`) - kept
     * rather than dropped so this migration stays a pure addition, with nothing ambiguous for
     * drizzle-kit to ask about. Safe to actually drop in a later, standalone migration. */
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

/** A single-use one-time-passcode challenge for sign-up phone verification or password reset. */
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

/**
 * A signed-in patient session. The patient JWT carries this row's id as `sid`, and
 * `PatientSessionService` checks it on every authenticated request, so a session can end
 * server-side: after `PATIENT_SESSION_IDLE_TIMEOUT_MINUTES` without activity, once
 * `expiresAt` passes (absolute lifetime), on sign-out, or when the password is reset.
 */
export const patientSessions = pgTable(
  'patient_sessions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userAccountId: uuid('user_account_id')
      .notNull()
      .references(() => userAccounts.id, { onDelete: 'cascade' }),
    lastActivityAt: timestamp('last_activity_at', { withTimezone: true }).notNull().defaultNow(),
    /** Absolute end of the session, however active the patient is. */
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    /** `logout`, `idle_timeout` or `password_reset`. */
    revokedReason: text('revoked_reason'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('patient_sessions_user_account_id_idx').on(table.userAccountId)],
);
