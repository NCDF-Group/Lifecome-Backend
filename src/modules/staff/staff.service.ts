import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { and, count, desc, eq } from 'drizzle-orm';

import { paginate, type PaginatedResult } from '../../common/dto/pagination.dto';
import { EmailService } from '../../common/email/email.service';
import { escapeHtml, renderEmailLayout } from '../../common/email/templates';
import { AppException, NotFoundAppException } from '../../common/errors/app-exception';
import { matchesImageType } from '../../common/images/image-type';
import { hashPassword, verifyPassword } from '../../common/security/password';
import { DRIZZLE, type Database } from '../../db/client';
import { providers, staffAccounts, staffAvatars } from '../../db/schema';
import {
  MAX_AVATAR_BYTES,
  type ChangeOwnPasswordDto,
  type CreateStaffDto,
  type ListStaffQueryDto,
  type UpdateOwnProfileDto,
  type UpdateStaffDto,
  type UploadAvatarDto,
} from './dto/staff.dto';

export type StaffAccount = typeof staffAccounts.$inferSelect;
export type StaffSummary = Omit<StaffAccount, 'passwordHash'>;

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
    if (!account || account.status !== 'active') return null;

    const valid = await verifyPassword(password, account.passwordHash);
    if (!valid) return null;

    const [updated] = await this.db
      .update(staffAccounts)
      .set({ lastLoginAt: new Date() })
      .where(eq(staffAccounts.id, account.id))
      .returning();

    return toSummary(updated);
  }
}
