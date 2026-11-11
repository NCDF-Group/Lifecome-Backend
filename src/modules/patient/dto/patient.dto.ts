import { createZodDto } from '../../../common/validation/zod-dto';
import { PaginationQuerySchema } from '../../../common/dto/pagination.dto';
import { z } from 'zod';

import { UK_MOBILE_MESSAGE, toUkMobile } from '../../../common/validation/uk-phone';

/**
 * The patient's mobile number: a UK mobile, stored as +447XXXXXXXXX. A +234 number is still accepted
 * so accounts registered in Nigeria before the service became UK-only can keep saving their profile.
 */
const ProfilePhoneSchema = z.string().transform((value, ctx) => {
  const ukMobile = toUkMobile(value);
  if (ukMobile) return ukMobile;
  const compact = value.replace(/[\s()-]/g, '');
  if (/^\+234\d{10}$/.test(compact)) return compact;
  ctx.addIssue({ code: 'custom', message: UK_MOBILE_MESSAGE });
  return z.NEVER;
});

export const ListPatientsQuerySchema = PaginationQuerySchema.extend({
  search: z.string().min(1).max(200).optional(),
});
export class ListPatientsQueryDto extends createZodDto(ListPatientsQuerySchema) {}

export const CreatePatientProfileSchema = z.object({
  userAccountId: z.uuid(),
  firstName: z.string().min(1).max(100),
  lastName: z.string().max(100).optional().nullable().or(z.literal('')),
  fullName: z.string().max(200).optional().nullable().or(z.literal('')),
  dateOfBirth: z.iso.date(),
  sex: z.string().max(30).optional(),
  city: z.string().max(100).optional(),
  state: z.string().max(100).optional(),
  /** ISO 3166-1 alpha-2 — the UK is `GB`, not `UK`. Omitted means `NG` (the column default). */
  country: z.enum(['NG', 'GB']).optional(),
  // 'insurance' stays accepted for patients who chose it before the insurance service was paused
  interests: z.array(z.enum(['gp_services', 'wellbeing', 'professional_care', 'tests_health_checks', 'insurance'])).optional(),
  address: z.string().max(255).optional(),
  bloodGroup: z.string().max(10).optional(),
  genotype: z.string().max(10).optional(),
  emergencyContactName: z.string().max(100).optional(),
  emergencyContactPhone: z.string().max(40).optional(),
  emergencyContactRelationship: z.string().max(50).optional(),
});
export class CreatePatientProfileDto extends createZodDto(CreatePatientProfileSchema) {}

export const UpdatePatientProfileSchema = CreatePatientProfileSchema.partial().omit({ userAccountId: true });
export class UpdatePatientProfileDto extends createZodDto(UpdatePatientProfileSchema) {}

/** `PUT /me/profile` - the signed-in patient creates or updates their own profile. */
export const UpsertMyProfileSchema = CreatePatientProfileSchema.omit({ userAccountId: true }).extend({
  firstName: z.string().max(100).optional().nullable().or(z.literal('')),
  phoneNumber: ProfilePhoneSchema.nullable().optional(),
});
export class UpsertMyProfileDto extends createZodDto(UpsertMyProfileSchema) {}

/** `PATCH /me/profile` - any subset of the profile fields (the profile must already exist). */
export const PatchMyProfileSchema = UpsertMyProfileSchema.partial();
export class PatchMyProfileDto extends createZodDto(PatchMyProfileSchema) {}

export const CreateDependantSchema = z.object({
  firstName: z.string().min(1).max(100),
  lastName: z.string().min(1).max(100),
  relationship: z.string().min(1).max(50),
  dateOfBirth: z.iso.date(),
  gender: z.string().max(30).optional(),
  bloodGroup: z.string().max(10).optional(),
  genotype: z.string().max(10).optional(),
  status: z.enum(['Covered', 'Approved', 'Pending']).default('Covered'),
});
export class CreateDependantDto extends createZodDto(CreateDependantSchema) {}

export const UpdateDependantSchema = CreateDependantSchema.partial();
export class UpdateDependantDto extends createZodDto(UpdateDependantSchema) {}
