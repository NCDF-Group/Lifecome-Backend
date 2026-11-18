import { z } from 'zod';

import { createZodDto } from '../../../common/validation/zod-dto';
import { PaginationQuerySchema } from '../../../common/dto/pagination.dto';

export const StaffRoleSchema = z.enum([
  'platform_administrator',
  'clinical_administrator',
  'hmo_operations',
  'support_agent',
  'clinician',
]);

export const StaffStatusSchema = z.enum(['pending', 'active', 'suspended']);

export const CreateStaffSchema = z.object({
  email: z.email(),
  password: z.string().min(10).max(200),
  fullName: z.string().min(1).max(200),
  role: StaffRoleSchema,
  /** Required for `clinician`: the provider profile this doctor's login works as. */
  providerId: z.uuid().optional(),
});
export class CreateStaffDto extends createZodDto(CreateStaffSchema) {}

export const UpdateStaffSchema = z.object({
  fullName: z.string().min(1).max(200).optional(),
  role: StaffRoleSchema.optional(),
  // Pending is reserved for the invitation flow and cannot be set manually from the console.
  status: z.enum(['active', 'suspended']).optional(),
  providerId: z.uuid().nullable().optional(),
});
export class UpdateStaffDto extends createZodDto(UpdateStaffSchema) {}

export const CreateStaffInvitationSchema = z.object({
  email: z.email(),
  fullName: z.string().trim().min(1).max(200),
  role: StaffRoleSchema,
  /** Required for `clinician`: the provider profile this doctor's login works as. */
  providerId: z.uuid().optional(),
  /** Optional administrator-chosen temporary password; otherwise a random one is generated. */
  temporaryPassword: z.string().min(10).max(200).optional(),
});
export class CreateStaffInvitationDto extends createZodDto(CreateStaffInvitationSchema) {}

export const AcceptStaffInvitationSchema = z
  .object({
    newPassword: z.string().min(10).max(200),
    confirmPassword: z.string().min(10).max(200),
  })
  .refine((input) => input.newPassword === input.confirmPassword, {
    path: ['confirmPassword'],
    message: 'Passwords do not match.',
  });
export class AcceptStaffInvitationDto extends createZodDto(AcceptStaffInvitationSchema) {}

/** `PATCH /admin/staff/me` — what a staff member may change about themselves. Email and role are
 * deliberately absent: email is the sign-in identity baked into the JWT, and role changes need a
 * platform_administrator (`PATCH /admin/staff/:id`). */
export const UpdateOwnProfileSchema = z.object({
  fullName: z.string().trim().min(1).max(200),
});
export class UpdateOwnProfileDto extends createZodDto(UpdateOwnProfileSchema) {}

export const ChangeOwnPasswordSchema = z.object({
  currentPassword: z.string().min(1).max(200),
  newPassword: z.string().min(10).max(200),
}).refine((input) => input.currentPassword !== input.newPassword, {
  path: ['newPassword'],
  message: 'Choose a password that is different from your current password.',
});
export class ChangeOwnPasswordDto extends createZodDto(ChangeOwnPasswordSchema) {}

export { MAX_AVATAR_BYTES, UploadAvatarDto } from '../../../common/dto/avatar.dto';

export const ListStaffQuerySchema = PaginationQuerySchema.extend({
  role: StaffRoleSchema.optional(),
  status: StaffStatusSchema.optional(),
});
export class ListStaffQueryDto extends createZodDto(ListStaffQuerySchema) {}
