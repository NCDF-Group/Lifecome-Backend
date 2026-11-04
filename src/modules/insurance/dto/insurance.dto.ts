import { createZodDto } from '../../../common/validation/zod-dto';
import { z } from 'zod';

import { PaginationQuerySchema } from '../../../common/dto/pagination.dto';

export const RequestInsuranceQuoteSchema = z.object({
  productId: z.string().uuid().optional(),
  productCode: z.string().optional(),
  age: z.number().int().min(18).max(100),
  postcode: z.string().min(2).max(20),
  coverageLevel: z.enum(['individual', 'couple', 'family']).default('individual'),
  email: z.string().email(),
  phone: z.string().optional(),
});
export class RequestInsuranceQuoteDto extends createZodDto(RequestInsuranceQuoteSchema) {}

export const LinkInsurancePolicySchema = z.object({
  providerName: z.string().min(2).max(100),
  policyNumber: z.string().min(3).max(100),
  policyHolderName: z.string().min(2).max(100),
  dateOfBirth: z.string().optional(),
  postalCode: z.string().optional(),
});
export class LinkInsurancePolicyDto extends createZodDto(LinkInsurancePolicySchema) {}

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
