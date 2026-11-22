import { createHash, randomBytes } from 'node:crypto';

import { HttpStatus, Inject, Injectable, Optional } from '@nestjs/common';
import { and, count, desc, eq, gt, isNull } from 'drizzle-orm';

import { AppConfigService } from '../../common/config/configuration';
import { paginate, type PaginatedResult } from '../../common/dto/pagination.dto';
import { EmailService } from '../../common/email/email.service';
import { escapeHtml, renderEmailLayout } from '../../common/email/templates';
import { AppException, NotFoundAppException } from '../../common/errors/app-exception';
import { matchesImageType } from '../../common/images/image-type';
import { hashPassword, verifyPassword } from '../../common/security/password';
import { DRIZZLE, type Database } from '../../db/client';
import { providers, staffAccounts, staffAvatars, staffInvitations } from '../../db/schema';
import { AuditService } from '../audit/audit.service';
import {
  MAX_AVATAR_BYTES,
  type ChangeOwnPasswordDto,
  type CreateStaffDto,
  type CreateStaffInvitationDto,
  type AcceptStaffInvitationDto,
  type ListStaffQueryDto,
  type UpdateOwnProfileDto,
  type UpdateStaffDto,
  type UploadAvatarDto,
} from './dto/staff.dto';

export type StaffAccount = typeof staffAccounts.$inferSelect;
export type StaffSummary = Omit<StaffAccount, 'passwordHash'>;

const STAFF_INVITATION_TTL_MS = 3 * 60 * 1000;

function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export type StaffInvitationPreview =
  | { ok: true; id: string; email: string; fullName: string; role: StaffAccount['role']; expiresAt: Date }
  | { ok: false; reason: 'invalid' | 'expired' | 'revoked' | 'accepted' };

export interface CreatedStaffInvitation {
  inviteId: string;
  staff: StaffSummary;
  inviteUrl: string;
  expiresAt: Date;
  temporaryPassword: string;
  emailSent: boolean;
}

function toSummary(account: StaffAccount): StaffSummary {
  const summary: Partial<StaffAccount> = { ...account };
  delete summary.passwordHash;
  return summary as StaffSummary;
}

/**
 * Operations-console staff accounts. Deliberately its own module rather than folded into
 * `IdentityModule` — see `staff.schema.ts` for why staff and patients are separate tables.
 */
@Injectable()
export class StaffService {
  constructor(
    @Inject(DRIZZLE) private readonly db: Database,
    private readonly email: EmailService,
    private readonly config: AppConfigService,
    @Optional() private readonly audit?: AuditService,
  ) {}

  /** A clinician login must point at a real provider profile; no other role may carry one. */
  private async resolveProviderId(role: StaffAccount['role'], providerId: string | null | undefined): Promise<string | null> {
    if (role !== 'clinician') return null;
    if (!providerId) {
      throw new AppException('CLINICIAN_PROVIDER_REQUIRED', 'A clinician account must be linked to a provider profile.', HttpStatus.BAD_REQUEST);
    }
    const [provider] = await this.db.select({ id: providers.id }).from(providers).where(eq(providers.id, providerId));
    if (!provider) throw new NotFoundAppException('Provider');
    return providerId;
  }

  /**
   * Staff accounts are never self-created: only the master admin creates them and assigns roles.
   * Checked against the database, not the token, so it holds even for a token minted before a change.
   */
  private async assertMaster(actorId: string): Promise<void> {
    const [actor] = await this.db
      .select({ isMaster: staffAccounts.isMaster, status: staffAccounts.status })
      .from(staffAccounts)
      .where(eq(staffAccounts.id, actorId));
    if (!actor?.isMaster || actor.status !== 'active') {
      throw new AppException(
        'MASTER_ADMIN_REQUIRED',
        'Only the master admin can create staff accounts or change roles.',
        HttpStatus.FORBIDDEN,
      );
    }
  }

  /**
   * Creates a pending staff account and a three-minute, one-time password-setup link. The temporary
   * password is returned only in this response for the master admin to share out of band; it is
   * never emailed or stored in plaintext. A staff member cannot sign in until the link is accepted.
   */
  async createInvitation(actorId: string, input: CreateStaffInvitationDto): Promise<CreatedStaffInvitation> {
    await this.assertMaster(actorId);
    const email = input.email.trim().toLowerCase();
    const providerId = await this.resolveProviderId(input.role, input.providerId);
    const [existing] = await this.db.select({ id: staffAccounts.id }).from(staffAccounts).where(eq(staffAccounts.email, email));
    if (existing) {
      throw new AppException('STAFF_EMAIL_TAKEN', 'A staff account with this email already exists.', HttpStatus.CONFLICT);
    }

    const token = randomBytes(32).toString('base64url');
    const temporaryPassword = input.temporaryPassword ?? randomBytes(18).toString('base64url');
    const passwordHash = await hashPassword(temporaryPassword);
    const now = new Date();
    const expiresAt = new Date(now.getTime() + STAFF_INVITATION_TTL_MS);
    const [created, invitation] = await this.db.transaction(async (tx) => {
      const [account] = await tx
        .insert(staffAccounts)
        .values({
          email,
          passwordHash,
          fullName: input.fullName,
          role: input.role,
          providerId,
          status: 'pending',
        })
        .returning();
      const [invite] = await tx
        .insert(staffInvitations)
        .values({
          staffAccountId: account.id,
          tokenHash: hashToken(token),
          createdBy: actorId,
          expiresAt,
        })
        .returning();
      return [account, invite] as const;
    });

    const inviteUrl = `${this.config.staffInviteBaseUrl}/${token}`;
    const emailSent = await this.sendInvitationEmail(created, inviteUrl);
    return {
      inviteId: invitation.id,
      staff: toSummary(created),
      inviteUrl,
      expiresAt,
      temporaryPassword,
      emailSent,
    };
  }

  /** Creates a fresh token and temporary password for a pending account whose previous link expired. */
  async reissueInvitation(actorId: string, inviteId: string): Promise<CreatedStaffInvitation> {
    await this.assertMaster(actorId);
    const [previous] = await this.db.select().from(staffInvitations).where(eq(staffInvitations.id, inviteId));
    if (!previous) throw new NotFoundAppException('Staff invitation');
    const [account] = await this.db.select().from(staffAccounts).where(eq(staffAccounts.id, previous.staffAccountId));
    if (!account) throw new NotFoundAppException('Staff account');
    if (account.status !== 'pending' || previous.acceptedAt) {
      throw new AppException('STAFF_INVITE_ALREADY_USED', 'This staff invitation is no longer pending.', HttpStatus.CONFLICT);
    }

    const token = randomBytes(32).toString('base64url');
    const temporaryPassword = randomBytes(18).toString('base64url');
    const passwordHash = await hashPassword(temporaryPassword);
    const now = new Date();
    const expiresAt = new Date(now.getTime() + STAFF_INVITATION_TTL_MS);
    const invitation = await this.db.transaction(async (tx) => {
      await tx
        .update(staffInvitations)
        .set({ revokedAt: now })
        .where(and(eq(staffInvitations.staffAccountId, account.id), isNull(staffInvitations.acceptedAt), isNull(staffInvitations.revokedAt)));
      await tx.update(staffAccounts).set({ passwordHash, updatedAt: now }).where(eq(staffAccounts.id, account.id));
      const [created] = await tx
        .insert(staffInvitations)
        .values({ staffAccountId: account.id, tokenHash: hashToken(token), createdBy: actorId, expiresAt })
        .returning();
      return created;
    });

    const inviteUrl = `${this.config.staffInviteBaseUrl}/${token}`;
    const emailSent = await this.sendInvitationEmail(account, inviteUrl);
    return {
      inviteId: invitation.id,
      staff: toSummary({ ...account, passwordHash }),
      inviteUrl,
      expiresAt,
      temporaryPassword,
      emailSent,
    };
  }

  /** Master-admin view of invitation history for the operations console. */
  async listInvitations() {
    const rows = await this.db
      .select({
        id: staffInvitations.id,
        staffAccountId: staffAccounts.id,
        email: staffAccounts.email,
        fullName: staffAccounts.fullName,
        role: staffAccounts.role,
        accountStatus: staffAccounts.status,
        createdAt: staffInvitations.createdAt,
        expiresAt: staffInvitations.expiresAt,
        acceptedAt: staffInvitations.acceptedAt,
        revokedAt: staffInvitations.revokedAt,
      })
      .from(staffInvitations)
      .innerJoin(staffAccounts, eq(staffInvitations.staffAccountId, staffAccounts.id))
      .orderBy(desc(staffInvitations.createdAt))
      .limit(100);

    return rows.map((row) => ({
      ...row,
      status: row.acceptedAt || row.accountStatus === 'active'
        ? 'accepted'
        : row.revokedAt
          ? 'revoked'
          : row.expiresAt.getTime() <= Date.now()
            ? 'expired'
            : 'pending',
    }));
  }

  /** Revoke an unused onboarding link while retaining its pending account for an audit-friendly reissue. */
  async revokeInvitation(actorId: string, inviteId: string): Promise<void> {
    await this.assertMaster(actorId);
    const [row] = await this.db
      .select({
        id: staffInvitations.id,
        accountStatus: staffAccounts.status,
        acceptedAt: staffInvitations.acceptedAt,
        revokedAt: staffInvitations.revokedAt,
      })
      .from(staffInvitations)
      .innerJoin(staffAccounts, eq(staffInvitations.staffAccountId, staffAccounts.id))
      .where(eq(staffInvitations.id, inviteId));
    if (!row) throw new NotFoundAppException('Staff invitation');
    if (row.acceptedAt || row.accountStatus !== 'pending') {
      throw new AppException('STAFF_INVITE_ALREADY_USED', 'This invitation can no longer be revoked.', HttpStatus.CONFLICT);
    }
    if (row.revokedAt) return;
    await this.db
      .update(staffInvitations)
      .set({ revokedAt: new Date() })
      .where(eq(staffInvitations.id, inviteId));
  }

  /** Delete an unactivated account after its invitation has been revoked, freeing the email for a new invite. */
  async deleteRevokedInvitationAccount(actorId: string, inviteId: string): Promise<void> {
    await this.assertMaster(actorId);
    const [row] = await this.db
      .select({
        staffAccountId: staffAccounts.id,
        accountStatus: staffAccounts.status,
        isMaster: staffAccounts.isMaster,
        acceptedAt: staffInvitations.acceptedAt,
        revokedAt: staffInvitations.revokedAt,
      })
      .from(staffInvitations)
      .innerJoin(staffAccounts, eq(staffInvitations.staffAccountId, staffAccounts.id))
      .where(eq(staffInvitations.id, inviteId));
    if (!row) throw new NotFoundAppException('Staff invitation');
    if (row.isMaster || row.acceptedAt || row.accountStatus !== 'pending') {
      throw new AppException(
        'STAFF_ACCOUNT_DELETE_NOT_ALLOWED',
        'Only a staff account that has not completed invitation setup can be deleted here.',
        HttpStatus.CONFLICT,
      );
    }
    if (!row.revokedAt) {
      throw new AppException('STAFF_INVITE_MUST_BE_REVOKED', 'Revoke the invitation before deleting its account.', HttpStatus.CONFLICT);
    }

    const [deleted] = await this.db
      .delete(staffAccounts)
      .where(and(eq(staffAccounts.id, row.staffAccountId), eq(staffAccounts.status, 'pending'), eq(staffAccounts.isMaster, false)))
      .returning({ id: staffAccounts.id });
    if (!deleted) throw new NotFoundAppException('Pending staff account');

    await this.audit?.record({
      actorType: 'staff',
      actorId,
      action: 'admin_action',
      resourceType: 'staff_account',
      resourceId: deleted.id,
      metadata: { action: 'pending_invitation_account_deleted', invitationId: inviteId },
    });
  }

  private async sendInvitationEmail(account: StaffAccount, inviteUrl: string): Promise<boolean> {
    return this.email.send({
      to: account.email,
      subject: 'Set up your LifeCome Live staff account',
      html: renderEmailLayout({
        heading: 'Finish setting up your staff account',
        bodyHtml: `
          <p style="margin:0 0 16px 0;">Hi ${escapeHtml(account.fullName)},</p>
          <p style="margin:0 0 16px 0;">You were invited to LifeCome Live as <strong>${escapeHtml(account.role)}</strong>.</p>
          <p style="margin:0 0 16px 0;">Use the link below within 3 minutes to create your password. Your temporary password is not included in this email.</p>
          <p style="margin:0 0 16px 0;"><a href="${escapeHtml(inviteUrl)}">Set your password</a></p>
          <p style="margin:0;">After setting your password, sign in with this email address and the password you created.</p>
        `,
      }),
    });
  }

  async previewInvitation(token: string): Promise<StaffInvitationPreview> {
    const tokenHash = hashToken(token);
    const [row] = await this.db
      .select({
        id: staffInvitations.id,
        email: staffAccounts.email,
        fullName: staffAccounts.fullName,
        role: staffAccounts.role,
        status: staffAccounts.status,
        expiresAt: staffInvitations.expiresAt,
        acceptedAt: staffInvitations.acceptedAt,
        revokedAt: staffInvitations.revokedAt,
      })
      .from(staffInvitations)
      .innerJoin(staffAccounts, eq(staffInvitations.staffAccountId, staffAccounts.id))
      .where(eq(staffInvitations.tokenHash, tokenHash));
    if (!row) return { ok: false, reason: 'invalid' };
    if (row.acceptedAt || row.status === 'active') return { ok: false, reason: 'accepted' };
    if (row.status !== 'pending') return { ok: false, reason: 'revoked' };
    if (row.revokedAt) return { ok: false, reason: 'revoked' };
    if (row.expiresAt.getTime() <= Date.now()) return { ok: false, reason: 'expired' };
    return { ok: true, id: row.id, email: row.email, fullName: row.fullName, role: row.role, expiresAt: row.expiresAt };
  }

  /** Atomically consumes a live link, sets the staff member's chosen password, and activates the account. */
  async acceptInvitation(token: string, input: AcceptStaffInvitationDto): Promise<StaffSummary> {
    const preview = await this.previewInvitation(token);
    if (!preview.ok) {
      const message = preview.reason === 'expired' ? 'This invitation link has expired.' : 'This invitation link is no longer valid.';
      throw new AppException('STAFF_INVITE_INVALID', message, HttpStatus.GONE);
    }

    const passwordHash = await hashPassword(input.newPassword);
    const now = new Date();
    return this.db.transaction(async (tx) => {
      const [claimed] = await tx
        .update(staffInvitations)
        .set({ acceptedAt: now })
        .where(
          and(
            eq(staffInvitations.id, preview.id),
            isNull(staffInvitations.acceptedAt),
            isNull(staffInvitations.revokedAt),
            gt(staffInvitations.expiresAt, now),
          ),
        )
        .returning({ staffAccountId: staffInvitations.staffAccountId });
      if (!claimed) {
        throw new AppException('STAFF_INVITE_INVALID', 'This invitation link is no longer valid.', HttpStatus.GONE);
      }

      const [updated] = await tx
        .update(staffAccounts)
        .set({ passwordHash, status: 'active', updatedAt: now })
        .where(and(eq(staffAccounts.id, claimed.staffAccountId), eq(staffAccounts.status, 'pending')))
        .returning();
      if (!updated) {
        throw new AppException('STAFF_INVITE_INVALID', 'This invitation link is no longer valid.', HttpStatus.GONE);
      }
      return toSummary(updated);
    });
  }

  async create(actorId: string, input: CreateStaffDto): Promise<StaffSummary> {
    await this.assertMaster(actorId);
    const providerId = await this.resolveProviderId(input.role, input.providerId);
    const [existing] = await this.db.select().from(staffAccounts).where(eq(staffAccounts.email, input.email));
    if (existing) {
      throw new AppException('STAFF_EMAIL_TAKEN', 'A staff account with this email already exists.', HttpStatus.CONFLICT);
    }

    const passwordHash = await hashPassword(input.password);
    const [created] = await this.db
      .insert(staffAccounts)
      .values({ email: input.email, passwordHash, fullName: input.fullName, role: input.role, providerId })
      .returning();

    // Deliberately no password in this email — whoever created the account already set it and
    // shares it with the new staff member directly. EmailService no-ops if Brevo isn't configured.
    await this.email.send({
      to: created.email,
      subject: 'Your LifeCome Live operations console account',
      html: renderEmailLayout({
        heading: 'Your console account is ready',
        bodyHtml: `
          <p style="margin:0 0 16px 0;">Hi ${escapeHtml(created.fullName)},</p>
          <p style="margin:0 0 16px 0;">An operations console account was created for you at LifeCome Live, with the role of <strong>${escapeHtml(created.role)}</strong>.</p>
          <p style="margin:0;">Sign in with this email address and the password you were given.</p>
        `,
      }),
    });

    return toSummary(created);
  }

  async list(query: ListStaffQueryDto): Promise<PaginatedResult<StaffSummary>> {
    const conditions = [];
    if (query.role) conditions.push(eq(staffAccounts.role, query.role));
    if (query.status) conditions.push(eq(staffAccounts.status, query.status));
    const where = conditions.length > 0 ? and(...conditions) : undefined;

    const [{ total }] = await this.db.select({ total: count() }).from(staffAccounts).where(where);
    const rows = await this.db
      .select()
      .from(staffAccounts)
      .where(where)
      .orderBy(desc(staffAccounts.createdAt))
      .limit(query.pageSize)
      .offset((query.page - 1) * query.pageSize);

    return paginate(rows.map(toSummary), total, query.page, query.pageSize);
  }

  async getById(id: string): Promise<StaffSummary> {
    const [account] = await this.db.select().from(staffAccounts).where(eq(staffAccounts.id, id));
    if (!account) throw new NotFoundAppException('Staff account');
    return toSummary(account);
  }

  async update(actorId: string, id: string, input: UpdateStaffDto): Promise<StaffSummary> {
    await this.assertMaster(actorId);
    const current = await this.getById(id); // 404s early if missing
    // The master can't be demoted or suspended from the console - that would leave nobody able to
    // manage staff. Their own name and photo stay editable through `/admin/staff/me`.
    if (current.isMaster) {
      throw new AppException(
        'MASTER_ADMIN_PROTECTED',
        "The master admin's role and status can't be changed from the console.",
        HttpStatus.CONFLICT,
      );
    }
    if (input.status === 'active' && current.status !== 'active') {
      const [openInvitation] = await this.db
        .select({ id: staffInvitations.id })
        .from(staffInvitations)
        .where(
          and(
            eq(staffInvitations.staffAccountId, id),
            isNull(staffInvitations.acceptedAt),
            isNull(staffInvitations.revokedAt),
          ),
        );
      if (current.status === 'pending' || openInvitation) {
        throw new AppException(
          'STAFF_INVITE_SETUP_REQUIRED',
          'This staff member must finish password setup through the invitation link before activation.',
          HttpStatus.CONFLICT,
        );
      }
    }
    const patch: Partial<StaffAccount> = { ...input };
    if (input.role !== undefined || input.providerId !== undefined) {
      const role = input.role ?? current.role;
      patch.providerId = await this.resolveProviderId(role, input.providerId === undefined ? current.providerId : input.providerId);
    }
    const [updated] = await this.db
      .update(staffAccounts)
      .set({ ...patch, updatedAt: new Date() })
      .where(eq(staffAccounts.id, id))
      .returning();
    return toSummary(updated);
  }

  /** Self-service: anyone may change their own name. Role and status are the master admin's to set. */
  async updateOwnProfile(id: string, input: UpdateOwnProfileDto): Promise<StaffSummary> {
    const [updated] = await this.db
      .update(staffAccounts)
      .set({ fullName: input.fullName, updatedAt: new Date() })
      .where(eq(staffAccounts.id, id))
      .returning();
    if (!updated) throw new NotFoundAppException('Staff account');
    return toSummary(updated);
  }

  /** Self-service password change: the current password is required, so a stolen-but-unexpired
   * session token alone can't lock the real owner out. */
  async changePassword(id: string, input: ChangeOwnPasswordDto): Promise<void> {
    const [account] = await this.db.select().from(staffAccounts).where(eq(staffAccounts.id, id));
    if (!account) throw new NotFoundAppException('Staff account');

    const valid = await verifyPassword(input.currentPassword, account.passwordHash);
    if (!valid) {
      throw new AppException('INVALID_CURRENT_PASSWORD', 'Your current password is incorrect.', HttpStatus.BAD_REQUEST);
    }

    const passwordHash = await hashPassword(input.newPassword);
    await this.db
      .update(staffAccounts)
      .set({ passwordHash, updatedAt: new Date() })
      .where(eq(staffAccounts.id, id));
  }

  /** Replaces the staff member's profile photo. The bytes must really be the declared image type,
   * so a renamed file (or anything else) can't be stored and later served as an image. */
  async setAvatar(id: string, input: UploadAvatarDto): Promise<StaffSummary> {
    const image = Buffer.from(input.data, 'base64');
    if (image.length === 0 || image.length > MAX_AVATAR_BYTES) {
      throw new AppException('AVATAR_TOO_LARGE', 'Profile photos must be under 512 KB.', HttpStatus.BAD_REQUEST);
    }
    if (!matchesImageType(image, input.contentType)) {
      throw new AppException('AVATAR_INVALID_IMAGE', 'That file is not a valid JPEG, PNG or WebP image.', HttpStatus.BAD_REQUEST);
    }

    await this.getById(id);
    const now = new Date();
    return this.db.transaction(async (tx) => {
      await tx
        .insert(staffAvatars)
        .values({ staffAccountId: id, contentType: input.contentType, image, updatedAt: now })
        .onConflictDoUpdate({
          target: staffAvatars.staffAccountId,
          set: { contentType: input.contentType, image, updatedAt: now },
        });
      const [updated] = await tx
        .update(staffAccounts)
        .set({ avatarUpdatedAt: now, updatedAt: now })
        .where(eq(staffAccounts.id, id))
        .returning();
      return toSummary(updated);
    });
  }

  async removeAvatar(id: string): Promise<StaffSummary> {
    await this.getById(id);
    return this.db.transaction(async (tx) => {
      await tx.delete(staffAvatars).where(eq(staffAvatars.staffAccountId, id));
      const [updated] = await tx
        .update(staffAccounts)
        .set({ avatarUpdatedAt: null, updatedAt: new Date() })
        .where(eq(staffAccounts.id, id))
        .returning();
      return toSummary(updated);
    });
  }

  async getAvatar(id: string): Promise<{ contentType: string; image: Buffer }> {
    const [avatar] = await this.db
      .select({ contentType: staffAvatars.contentType, image: staffAvatars.image })
      .from(staffAvatars)
      .where(eq(staffAvatars.staffAccountId, id));
    if (!avatar) throw new NotFoundAppException('Profile photo');
    return avatar;
  }

  /** Used by `AuthService.login` only — never returns the password hash outward. */
  async verifyCredentials(email: string, password: string): Promise<StaffSummary | null> {
    const [account] = await this.db.select().from(staffAccounts).where(eq(staffAccounts.email, email));
    if (!account) return null;

    const valid = await verifyPassword(password, account.passwordHash);
    if (!valid) return null;
    if (account.status === 'pending') {
      throw new AppException(
        'STAFF_PASSWORD_SETUP_REQUIRED',
        'Use your invitation link to set a new password before signing in.',
        HttpStatus.FORBIDDEN,
      );
    }
    if (account.status !== 'active') return null;

    const [updated] = await this.db
      .update(staffAccounts)
      .set({ lastLoginAt: new Date() })
      .where(eq(staffAccounts.id, account.id))
      .returning();

    return toSummary(updated);
  }
}
