"use strict";
Object.defineProperty(exports, "__esModule", {
    value: true
});
Object.defineProperty(exports, "StaffService", {
    enumerable: true,
    get: function() {
        return StaffService;
    }
});
const _nodecrypto = require("node:crypto");
const _common = require("@nestjs/common");
const _drizzleorm = require("drizzle-orm");
const _configuration = require("../../common/config/configuration");
const _paginationdto = require("../../common/dto/pagination.dto");
const _emailservice = require("../../common/email/email.service");
const _templates = require("../../common/email/templates");
const _appexception = require("../../common/errors/app-exception");
const _imagetype = require("../../common/images/image-type");
const _password = require("../../common/security/password");
const _client = require("../../db/client");
const _schema = require("../../db/schema");
const _staffdto = require("./dto/staff.dto");
function _ts_decorate(decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") {
        r = Reflect.decorate(decorators, target, key, desc);
    } else {
        for(var i = decorators.length - 1; i >= 0; i--){
            if (d = decorators[i]) {
                r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
            }
        }
    }
    return c > 3 && r && Object.defineProperty(target, key, r), r;
}
function _ts_metadata(metadataKey, metadataValue) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") {
        return Reflect.metadata(metadataKey, metadataValue);
    }
}
function _ts_param(paramIndex, decorator) {
    return function(target, key) {
        decorator(target, key, paramIndex);
    };
}
const STAFF_INVITATION_TTL_MS = 2 * 60 * 1000;
function hashToken(token) {
    return (0, _nodecrypto.createHash)('sha256').update(token).digest('hex');
}
function toSummary(account) {
    const summary = {
        ...account
    };
    delete summary.passwordHash;
    return summary;
}
let StaffService = class StaffService {
    /** A clinician login must point at a real provider profile; no other role may carry one. */ async resolveProviderId(role, providerId) {
        if (role !== 'clinician') return null;
        if (!providerId) {
            throw new _appexception.AppException('CLINICIAN_PROVIDER_REQUIRED', 'A clinician account must be linked to a provider profile.', _common.HttpStatus.BAD_REQUEST);
        }
        const [provider] = await this.db.select({
            id: _schema.providers.id
        }).from(_schema.providers).where((0, _drizzleorm.eq)(_schema.providers.id, providerId));
        if (!provider) throw new _appexception.NotFoundAppException('Provider');
        return providerId;
    }
    /**
   * Staff accounts are never self-created: only the master admin creates them and assigns roles.
   * Checked against the database, not the token, so it holds even for a token minted before a change.
   */ async assertMaster(actorId) {
        const [actor] = await this.db.select({
            isMaster: _schema.staffAccounts.isMaster,
            status: _schema.staffAccounts.status
        }).from(_schema.staffAccounts).where((0, _drizzleorm.eq)(_schema.staffAccounts.id, actorId));
        if (!actor?.isMaster || actor.status !== 'active') {
            throw new _appexception.AppException('MASTER_ADMIN_REQUIRED', 'Only the master admin can create staff accounts or change roles.', _common.HttpStatus.FORBIDDEN);
        }
    }
    /**
   * Creates a pending staff account and a two-minute, one-time password-setup link. The temporary
   * password is returned only in this response for the master admin to share out of band; it is
   * never emailed or stored in plaintext. A staff member cannot sign in until the link is accepted.
   */ async createInvitation(actorId, input) {
        await this.assertMaster(actorId);
        const email = input.email.trim().toLowerCase();
        const providerId = await this.resolveProviderId(input.role, input.providerId);
        const [existing] = await this.db.select({
            id: _schema.staffAccounts.id
        }).from(_schema.staffAccounts).where((0, _drizzleorm.eq)(_schema.staffAccounts.email, email));
        if (existing) {
            throw new _appexception.AppException('STAFF_EMAIL_TAKEN', 'A staff account with this email already exists.', _common.HttpStatus.CONFLICT);
        }
        const token = (0, _nodecrypto.randomBytes)(32).toString('base64url');
        const temporaryPassword = input.temporaryPassword ?? (0, _nodecrypto.randomBytes)(18).toString('base64url');
        const passwordHash = await (0, _password.hashPassword)(temporaryPassword);
        const now = new Date();
        const expiresAt = new Date(now.getTime() + STAFF_INVITATION_TTL_MS);
        const [created, invitation] = await this.db.transaction(async (tx)=>{
            const [account] = await tx.insert(_schema.staffAccounts).values({
                email,
                passwordHash,
                fullName: input.fullName,
                role: input.role,
                providerId,
                status: 'pending'
            }).returning();
            const [invite] = await tx.insert(_schema.staffInvitations).values({
                staffAccountId: account.id,
                tokenHash: hashToken(token),
                createdBy: actorId,
                expiresAt
            }).returning();
            return [
                account,
                invite
            ];
        });
        const inviteUrl = `${this.config.staffInviteBaseUrl}/${token}`;
        const emailSent = await this.sendInvitationEmail(created, inviteUrl);
        return {
            inviteId: invitation.id,
            staff: toSummary(created),
            inviteUrl,
            expiresAt,
            temporaryPassword,
            emailSent
        };
    }
    /** Creates a fresh token and temporary password for a pending account whose previous link expired. */ async reissueInvitation(actorId, inviteId) {
        await this.assertMaster(actorId);
        const [previous] = await this.db.select().from(_schema.staffInvitations).where((0, _drizzleorm.eq)(_schema.staffInvitations.id, inviteId));
        if (!previous) throw new _appexception.NotFoundAppException('Staff invitation');
        const [account] = await this.db.select().from(_schema.staffAccounts).where((0, _drizzleorm.eq)(_schema.staffAccounts.id, previous.staffAccountId));
        if (!account) throw new _appexception.NotFoundAppException('Staff account');
        if (account.status !== 'pending' || previous.acceptedAt) {
            throw new _appexception.AppException('STAFF_INVITE_ALREADY_USED', 'This staff invitation is no longer pending.', _common.HttpStatus.CONFLICT);
        }
        const token = (0, _nodecrypto.randomBytes)(32).toString('base64url');
        const temporaryPassword = (0, _nodecrypto.randomBytes)(18).toString('base64url');
        const passwordHash = await (0, _password.hashPassword)(temporaryPassword);
        const now = new Date();
        const expiresAt = new Date(now.getTime() + STAFF_INVITATION_TTL_MS);
        const invitation = await this.db.transaction(async (tx)=>{
            await tx.update(_schema.staffInvitations).set({
                revokedAt: now
            }).where((0, _drizzleorm.and)((0, _drizzleorm.eq)(_schema.staffInvitations.staffAccountId, account.id), (0, _drizzleorm.isNull)(_schema.staffInvitations.acceptedAt), (0, _drizzleorm.isNull)(_schema.staffInvitations.revokedAt)));
            await tx.update(_schema.staffAccounts).set({
                passwordHash,
                updatedAt: now
            }).where((0, _drizzleorm.eq)(_schema.staffAccounts.id, account.id));
            const [created] = await tx.insert(_schema.staffInvitations).values({
                staffAccountId: account.id,
                tokenHash: hashToken(token),
                createdBy: actorId,
                expiresAt
            }).returning();
            return created;
        });
        const inviteUrl = `${this.config.staffInviteBaseUrl}/${token}`;
        const emailSent = await this.sendInvitationEmail(account, inviteUrl);
        return {
            inviteId: invitation.id,
            staff: toSummary({
                ...account,
                passwordHash
            }),
            inviteUrl,
            expiresAt,
            temporaryPassword,
            emailSent
        };
    }
    async sendInvitationEmail(account, inviteUrl) {
        return this.email.send({
            to: account.email,
            subject: 'Set up your LifeCome Live staff account',
            html: (0, _templates.renderEmailLayout)({
                heading: 'Finish setting up your staff account',
                bodyHtml: `
          <p style="margin:0 0 16px 0;">Hi ${(0, _templates.escapeHtml)(account.fullName)},</p>
          <p style="margin:0 0 16px 0;">You were invited to LifeCome Live as <strong>${(0, _templates.escapeHtml)(account.role)}</strong>.</p>
          <p style="margin:0 0 16px 0;">Use the link below within 2 minutes to create your password. Your temporary password is not included in this email.</p>
          <p style="margin:0 0 16px 0;"><a href="${(0, _templates.escapeHtml)(inviteUrl)}">Set your password</a></p>
          <p style="margin:0;">After setting your password, sign in with this email address and the password you created.</p>
        `
            })
        });
    }
    async previewInvitation(token) {
        const tokenHash = hashToken(token);
        const [row] = await this.db.select({
            id: _schema.staffInvitations.id,
            email: _schema.staffAccounts.email,
            fullName: _schema.staffAccounts.fullName,
            role: _schema.staffAccounts.role,
            status: _schema.staffAccounts.status,
            expiresAt: _schema.staffInvitations.expiresAt,
            acceptedAt: _schema.staffInvitations.acceptedAt,
            revokedAt: _schema.staffInvitations.revokedAt
        }).from(_schema.staffInvitations).innerJoin(_schema.staffAccounts, (0, _drizzleorm.eq)(_schema.staffInvitations.staffAccountId, _schema.staffAccounts.id)).where((0, _drizzleorm.eq)(_schema.staffInvitations.tokenHash, tokenHash));
        if (!row) return {
            ok: false,
            reason: 'invalid'
        };
        if (row.acceptedAt || row.status === 'active') return {
            ok: false,
            reason: 'accepted'
        };
        if (row.status !== 'pending') return {
            ok: false,
            reason: 'revoked'
        };
        if (row.revokedAt) return {
            ok: false,
            reason: 'revoked'
        };
        if (row.expiresAt.getTime() <= Date.now()) return {
            ok: false,
            reason: 'expired'
        };
        return {
            ok: true,
            id: row.id,
            email: row.email,
            fullName: row.fullName,
            role: row.role,
            expiresAt: row.expiresAt
        };
    }
    /** Atomically consumes a live link, sets the staff member's chosen password, and activates the account. */ async acceptInvitation(token, input) {
        const preview = await this.previewInvitation(token);
        if (!preview.ok) {
            const message = preview.reason === 'expired' ? 'This invitation link has expired.' : 'This invitation link is no longer valid.';
            throw new _appexception.AppException('STAFF_INVITE_INVALID', message, _common.HttpStatus.GONE);
        }
        const passwordHash = await (0, _password.hashPassword)(input.newPassword);
        const now = new Date();
        return this.db.transaction(async (tx)=>{
            const [claimed] = await tx.update(_schema.staffInvitations).set({
                acceptedAt: now
            }).where((0, _drizzleorm.and)((0, _drizzleorm.eq)(_schema.staffInvitations.id, preview.id), (0, _drizzleorm.isNull)(_schema.staffInvitations.acceptedAt), (0, _drizzleorm.isNull)(_schema.staffInvitations.revokedAt), (0, _drizzleorm.gt)(_schema.staffInvitations.expiresAt, now))).returning({
                staffAccountId: _schema.staffInvitations.staffAccountId
            });
            if (!claimed) {
                throw new _appexception.AppException('STAFF_INVITE_INVALID', 'This invitation link is no longer valid.', _common.HttpStatus.GONE);
            }
            const [updated] = await tx.update(_schema.staffAccounts).set({
                passwordHash,
                status: 'active',
                updatedAt: now
            }).where((0, _drizzleorm.and)((0, _drizzleorm.eq)(_schema.staffAccounts.id, claimed.staffAccountId), (0, _drizzleorm.eq)(_schema.staffAccounts.status, 'pending'))).returning();
            if (!updated) {
                throw new _appexception.AppException('STAFF_INVITE_INVALID', 'This invitation link is no longer valid.', _common.HttpStatus.GONE);
            }
            return toSummary(updated);
        });
    }
    async create(actorId, input) {
        await this.assertMaster(actorId);
        const providerId = await this.resolveProviderId(input.role, input.providerId);
        const [existing] = await this.db.select().from(_schema.staffAccounts).where((0, _drizzleorm.eq)(_schema.staffAccounts.email, input.email));
        if (existing) {
            throw new _appexception.AppException('STAFF_EMAIL_TAKEN', 'A staff account with this email already exists.', _common.HttpStatus.CONFLICT);
        }
        const passwordHash = await (0, _password.hashPassword)(input.password);
        const [created] = await this.db.insert(_schema.staffAccounts).values({
            email: input.email,
            passwordHash,
            fullName: input.fullName,
            role: input.role,
            providerId
        }).returning();
        // Deliberately no password in this email — whoever created the account already set it and
        // shares it with the new staff member directly. EmailService no-ops if Brevo isn't configured.
        await this.email.send({
            to: created.email,
            subject: 'Your LifeCome Live operations console account',
            html: (0, _templates.renderEmailLayout)({
                heading: 'Your console account is ready',
                bodyHtml: `
          <p style="margin:0 0 16px 0;">Hi ${(0, _templates.escapeHtml)(created.fullName)},</p>
          <p style="margin:0 0 16px 0;">An operations console account was created for you at LifeCome Live, with the role of <strong>${(0, _templates.escapeHtml)(created.role)}</strong>.</p>
          <p style="margin:0;">Sign in with this email address and the password you were given.</p>
        `
            })
        });
        return toSummary(created);
    }
    async list(query) {
        const conditions = [];
        if (query.role) conditions.push((0, _drizzleorm.eq)(_schema.staffAccounts.role, query.role));
        if (query.status) conditions.push((0, _drizzleorm.eq)(_schema.staffAccounts.status, query.status));
        const where = conditions.length > 0 ? (0, _drizzleorm.and)(...conditions) : undefined;
        const [{ total }] = await this.db.select({
            total: (0, _drizzleorm.count)()
        }).from(_schema.staffAccounts).where(where);
        const rows = await this.db.select().from(_schema.staffAccounts).where(where).orderBy((0, _drizzleorm.desc)(_schema.staffAccounts.createdAt)).limit(query.pageSize).offset((query.page - 1) * query.pageSize);
        return (0, _paginationdto.paginate)(rows.map(toSummary), total, query.page, query.pageSize);
    }
    async getById(id) {
        const [account] = await this.db.select().from(_schema.staffAccounts).where((0, _drizzleorm.eq)(_schema.staffAccounts.id, id));
        if (!account) throw new _appexception.NotFoundAppException('Staff account');
        return toSummary(account);
    }
    async update(actorId, id, input) {
        await this.assertMaster(actorId);
        const current = await this.getById(id); // 404s early if missing
        // The master can't be demoted or suspended from the console - that would leave nobody able to
        // manage staff. Their own name and photo stay editable through `/admin/staff/me`.
        if (current.isMaster) {
            throw new _appexception.AppException('MASTER_ADMIN_PROTECTED', "The master admin's role and status can't be changed from the console.", _common.HttpStatus.CONFLICT);
        }
        if (input.status === 'active' && current.status !== 'active') {
            const [openInvitation] = await this.db.select({
                id: _schema.staffInvitations.id
            }).from(_schema.staffInvitations).where((0, _drizzleorm.and)((0, _drizzleorm.eq)(_schema.staffInvitations.staffAccountId, id), (0, _drizzleorm.isNull)(_schema.staffInvitations.acceptedAt), (0, _drizzleorm.isNull)(_schema.staffInvitations.revokedAt)));
            if (current.status === 'pending' || openInvitation) {
                throw new _appexception.AppException('STAFF_INVITE_SETUP_REQUIRED', 'This staff member must finish password setup through the invitation link before activation.', _common.HttpStatus.CONFLICT);
            }
        }
        const patch = {
            ...input
        };
        if (input.role !== undefined || input.providerId !== undefined) {
            const role = input.role ?? current.role;
            patch.providerId = await this.resolveProviderId(role, input.providerId === undefined ? current.providerId : input.providerId);
        }
        const [updated] = await this.db.update(_schema.staffAccounts).set({
            ...patch,
            updatedAt: new Date()
        }).where((0, _drizzleorm.eq)(_schema.staffAccounts.id, id)).returning();
        return toSummary(updated);
    }
    /** Self-service: anyone may change their own name. Role and status are the master admin's to set. */ async updateOwnProfile(id, input) {
        const [updated] = await this.db.update(_schema.staffAccounts).set({
            fullName: input.fullName,
            updatedAt: new Date()
        }).where((0, _drizzleorm.eq)(_schema.staffAccounts.id, id)).returning();
        if (!updated) throw new _appexception.NotFoundAppException('Staff account');
        return toSummary(updated);
    }
    /** Self-service password change: the current password is required, so a stolen-but-unexpired
   * session token alone can't lock the real owner out. */ async changePassword(id, input) {
        const [account] = await this.db.select().from(_schema.staffAccounts).where((0, _drizzleorm.eq)(_schema.staffAccounts.id, id));
        if (!account) throw new _appexception.NotFoundAppException('Staff account');
        const valid = await (0, _password.verifyPassword)(input.currentPassword, account.passwordHash);
        if (!valid) {
            throw new _appexception.AppException('INVALID_CURRENT_PASSWORD', 'Your current password is incorrect.', _common.HttpStatus.BAD_REQUEST);
        }
        const passwordHash = await (0, _password.hashPassword)(input.newPassword);
        await this.db.update(_schema.staffAccounts).set({
            passwordHash,
            updatedAt: new Date()
        }).where((0, _drizzleorm.eq)(_schema.staffAccounts.id, id));
    }
    /** Replaces the staff member's profile photo. The bytes must really be the declared image type,
   * so a renamed file (or anything else) can't be stored and later served as an image. */ async setAvatar(id, input) {
        const image = Buffer.from(input.data, 'base64');
        if (image.length === 0 || image.length > _staffdto.MAX_AVATAR_BYTES) {
            throw new _appexception.AppException('AVATAR_TOO_LARGE', 'Profile photos must be under 512 KB.', _common.HttpStatus.BAD_REQUEST);
        }
        if (!(0, _imagetype.matchesImageType)(image, input.contentType)) {
            throw new _appexception.AppException('AVATAR_INVALID_IMAGE', 'That file is not a valid JPEG, PNG or WebP image.', _common.HttpStatus.BAD_REQUEST);
        }
        await this.getById(id);
        const now = new Date();
        return this.db.transaction(async (tx)=>{
            await tx.insert(_schema.staffAvatars).values({
                staffAccountId: id,
                contentType: input.contentType,
                image,
                updatedAt: now
            }).onConflictDoUpdate({
                target: _schema.staffAvatars.staffAccountId,
                set: {
                    contentType: input.contentType,
                    image,
                    updatedAt: now
                }
            });
            const [updated] = await tx.update(_schema.staffAccounts).set({
                avatarUpdatedAt: now,
                updatedAt: now
            }).where((0, _drizzleorm.eq)(_schema.staffAccounts.id, id)).returning();
            return toSummary(updated);
        });
    }
    async removeAvatar(id) {
        await this.getById(id);
        return this.db.transaction(async (tx)=>{
            await tx.delete(_schema.staffAvatars).where((0, _drizzleorm.eq)(_schema.staffAvatars.staffAccountId, id));
            const [updated] = await tx.update(_schema.staffAccounts).set({
                avatarUpdatedAt: null,
                updatedAt: new Date()
            }).where((0, _drizzleorm.eq)(_schema.staffAccounts.id, id)).returning();
            return toSummary(updated);
        });
    }
    async getAvatar(id) {
        const [avatar] = await this.db.select({
            contentType: _schema.staffAvatars.contentType,
            image: _schema.staffAvatars.image
        }).from(_schema.staffAvatars).where((0, _drizzleorm.eq)(_schema.staffAvatars.staffAccountId, id));
        if (!avatar) throw new _appexception.NotFoundAppException('Profile photo');
        return avatar;
    }
    /** Used by `AuthService.login` only — never returns the password hash outward. */ async verifyCredentials(email, password) {
        const [account] = await this.db.select().from(_schema.staffAccounts).where((0, _drizzleorm.eq)(_schema.staffAccounts.email, email));
        if (!account) return null;
        const valid = await (0, _password.verifyPassword)(password, account.passwordHash);
        if (!valid) return null;
        if (account.status === 'pending') {
            throw new _appexception.AppException('STAFF_PASSWORD_SETUP_REQUIRED', 'Use your invitation link to set a new password before signing in.', _common.HttpStatus.FORBIDDEN);
        }
        if (account.status !== 'active') return null;
        const [updated] = await this.db.update(_schema.staffAccounts).set({
            lastLoginAt: new Date()
        }).where((0, _drizzleorm.eq)(_schema.staffAccounts.id, account.id)).returning();
        return toSummary(updated);
    }
    constructor(db, email, config){
        this.db = db;
        this.email = email;
        this.config = config;
    }
};
StaffService = _ts_decorate([
    (0, _common.Injectable)(),
    _ts_param(0, (0, _common.Inject)(_client.DRIZZLE)),
    _ts_metadata("design:type", Function),
    _ts_metadata("design:paramtypes", [
        typeof Database === "undefined" ? Object : Database,
        typeof _emailservice.EmailService === "undefined" ? Object : _emailservice.EmailService,
        typeof _configuration.AppConfigService === "undefined" ? Object : _configuration.AppConfigService
    ])
], StaffService);

//# sourceMappingURL=staff.service.js.map