import { createZodDto } from '../../../common/validation/zod-dto';
import { z } from 'zod';

import { PaginationQuerySchema } from '../../../common/dto/pagination.dto';

// UK number, written as 07700 900123 or +44 7700 900123
const UK_PHONE = /^(?:\+44|0)\d{9,10}$/;

export const LinkInsurancePolicySchema = z.object({
  providerName: z.string().trim().min(2).max(100),
  policyNumber: z.string().trim().min(3).max(100),
  policyHolderName: z.string().trim().min(2).max(100),
  dateOfBirth: z
    .string()
    .date()
    .refine((value) => new Date(`${value}T00:00:00Z`).getTime() < Date.now(), 'The date of birth must be in the past.')
    .optional(),
  postalCode: z.string().optional(),
  /** The patient agrees to the policy being checked with the insurer */
  verificationConsent: z.literal(true, { error: 'Agree to the policy being checked with your insurer.' }),
});
export class LinkInsurancePolicyDto extends createZodDto(LinkInsurancePolicySchema) {}

export const INSURANCE_INTERESTS = ['health_insurance', 'care_cover', 'personal_protection'] as const;

/** An enquiry about taking out cover, passed to the LifeCome insurance team */
export const CreateInsuranceEnquirySchema = z.object({
  interest: z.enum(INSURANCE_INTERESTS),
  forWhom: z.enum(['myself', 'someone_else']),
  name: z.string().trim().min(2).max(120),
  email: z.email().max(200),
  phone: z
    .string()
    .transform((value) => value.replace(/[\s()-]/g, ''))
    .pipe(z.string().regex(UK_PHONE, 'Enter a UK phone number.')),
  consentToShare: z.literal(true, { error: 'Agree to share these details with the insurance team.' }),
});
export class CreateInsuranceEnquiryDto extends createZodDto(CreateInsuranceEnquirySchema) {}

export const CheckServiceCoverSchema = z.object({
  policyId: z.string().uuid(),
  serviceCode: z.string().min(2).max(100), // e.g. 'gp-consultation', 'care-assessment', 'menopause-review'
});
export class CheckServiceCoverDto extends createZodDto(CheckServiceCoverSchema) {}

// --- Staff (admin/insurance) ---

export const POLICY_VERIFICATION_STATUSES = ['verification_pending', 'verified', 'rejected'] as const;

export const ListInsurancePoliciesQuerySchema = PaginationQuerySchema.extend({
  verificationStatus: z.enum(POLICY_VERIFICATION_STATUSES).optional(),
});
export class ListInsurancePoliciesQueryDto extends createZodDto(ListInsurancePoliciesQuerySchema) {}

/**
 * The outcome of checking a linked policy with its insurer. `verified` is what lets `check-cover`
 * report a service as funded, so the cover confirmed with the insurer replaces the sample terms.
 */
export const VerifyInsurancePolicySchema = z
  .object({
    decision: z.enum(['verified', 'rejected']),
    coverageDetails: z.record(z.string(), z.unknown()).optional(),
    startDate: z.string().date().optional(),
    renewalDate: z.string().date().optional(),
    providerContactPhone: z.string().trim().min(5).max(40).optional(),
    providerContactEmail: z.email().optional(),
  })
  .refine((body) => body.decision !== 'verified' || body.coverageDetails, {
    message: 'Give the cover confirmed with the insurer to verify the policy.',
    path: ['coverageDetails'],
  });
export class VerifyInsurancePolicyDto extends createZodDto(VerifyInsurancePolicySchema) {}

export const INSURANCE_ENQUIRY_STATUSES = ['submitted', 'contacted', 'closed'] as const;

export const ListInsuranceEnquiriesQuerySchema = PaginationQuerySchema.extend({
  status: z.enum(INSURANCE_ENQUIRY_STATUSES).optional(),
});
export class ListInsuranceEnquiriesQueryDto extends createZodDto(ListInsuranceEnquiriesQuerySchema) {}

export const UpdateInsuranceEnquirySchema = z.object({
  status: z.enum(['contacted', 'closed']),
});
export class UpdateInsuranceEnquiryDto extends createZodDto(UpdateInsuranceEnquirySchema) {}
