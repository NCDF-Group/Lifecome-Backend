"use strict";
Object.defineProperty(exports, "__esModule", {
    value: true
});
function _export(target, all) {
    for(var name in all)Object.defineProperty(target, name, {
        enumerable: true,
        get: Object.getOwnPropertyDescriptor(all, name).get
    });
}
_export(exports, {
    get staffAccounts () {
        return staffAccounts;
    },
    get staffAvatars () {
        return staffAvatars;
    },
    get staffInvitations () {
        return staffInvitations;
    }
});
const _drizzleorm = require("drizzle-orm");
const _pgcore = require("drizzle-orm/pg-core");
const _columns = require("./columns");
const _enums = require("./enums");
const _providerschema = require("./provider.schema");
const staffAccounts = (0, _pgcore.pgTable)('staff_accounts', {
    id: (0, _pgcore.uuid)('id').primaryKey().defaultRandom(),
    email: (0, _pgcore.text)('email').notNull(),
    passwordHash: (0, _pgcore.text)('password_hash').notNull(),
    fullName: (0, _pgcore.text)('full_name').notNull(),
    role: (0, _enums.staffRoleEnum)('role').notNull(),
    /** For `clinician` accounts: the provider profile (the doctor's public listing, slots and
     * bookings) this login works as. Null for every other role. */ providerId: (0, _pgcore.uuid)('provider_id').references(()=>_providerschema.providers.id, {
        onDelete: 'set null'
    }),
    status: (0, _enums.staffAccountStatusEnum)('status').notNull().default('active'),
    /** The one master admin: the only account that can create staff accounts and change roles or
     * status. Set by `db:seed:staff` (or migration 0016 for an existing database), never via the API. */ isMaster: (0, _pgcore.boolean)('is_master').notNull().default(false),
    lastLoginAt: (0, _pgcore.timestamp)('last_login_at', {
        withTimezone: true
    }),
    /** Set when a profile photo exists (the bytes are in `staffAvatars`); doubles as a cache-buster
     * for the image URL so a new upload isn't hidden behind the old one in the browser cache. */ avatarUpdatedAt: (0, _pgcore.timestamp)('avatar_updated_at', {
        withTimezone: true
    }),
    createdAt: (0, _pgcore.timestamp)('created_at', {
        withTimezone: true
    }).notNull().defaultNow(),
    updatedAt: (0, _pgcore.timestamp)('updated_at', {
        withTimezone: true
    }).notNull().defaultNow()
}, (table)=>[
        (0, _pgcore.uniqueIndex)('staff_accounts_email_idx').on(table.email),
        // At most one master admin can ever exist
        (0, _pgcore.uniqueIndex)('staff_accounts_single_master_idx').on(table.isMaster).where((0, _drizzleorm.sql)`${table.isMaster}`)
    ]);
const staffAvatars = (0, _pgcore.pgTable)('staff_avatars', {
    staffAccountId: (0, _pgcore.uuid)('staff_account_id').primaryKey().references(()=>staffAccounts.id, {
        onDelete: 'cascade'
    }),
    contentType: (0, _pgcore.text)('content_type').notNull(),
    image: (0, _columns.bytea)('image').notNull(),
    updatedAt: (0, _pgcore.timestamp)('updated_at', {
        withTimezone: true
    }).notNull().defaultNow()
});
const staffInvitations = (0, _pgcore.pgTable)('staff_invitations', {
    id: (0, _pgcore.uuid)('id').primaryKey().defaultRandom(),
    staffAccountId: (0, _pgcore.uuid)('staff_account_id').notNull().references(()=>staffAccounts.id, {
        onDelete: 'cascade'
    }),
    tokenHash: (0, _pgcore.text)('token_hash').notNull(),
    createdBy: (0, _pgcore.uuid)('created_by').notNull().references(()=>staffAccounts.id, {
        onDelete: 'restrict'
    }),
    createdAt: (0, _pgcore.timestamp)('created_at', {
        withTimezone: true
    }).notNull().defaultNow(),
    expiresAt: (0, _pgcore.timestamp)('expires_at', {
        withTimezone: true
    }).notNull(),
    acceptedAt: (0, _pgcore.timestamp)('accepted_at', {
        withTimezone: true
    }),
    revokedAt: (0, _pgcore.timestamp)('revoked_at', {
        withTimezone: true
    })
}, (table)=>[
        (0, _pgcore.uniqueIndex)('staff_invitations_token_hash_idx').on(table.tokenHash),
        (0, _pgcore.index)('staff_invitations_account_idx').on(table.staffAccountId),
        (0, _pgcore.uniqueIndex)('staff_invitations_one_open_idx').on(table.staffAccountId).where((0, _drizzleorm.sql)`${table.acceptedAt} IS NULL AND ${table.revokedAt} IS NULL`)
    ]);

//# sourceMappingURL=staff.schema.js.map