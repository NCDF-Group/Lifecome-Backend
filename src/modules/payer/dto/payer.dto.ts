import { createZodDto } from '../../../common/validation/zod-dto';
import { z } from 'zod';

export const VerifyMembershipSchema = z.object({
  payerCode: z.string().min(1),
  memberId: z.string().min(1),
});
export class VerifyMembershipDto extends createZodDto(VerifyMembershipSchema) {}

// --- Staff (admin/payers) ---

const PAYER_INTEGRATION_MODES = ['realtime_api', 'secure_batch_file', 'operations_portal'] as const;

/**
 * A payer starts hidden from patients (`isLive: false`). Its adapter credentials are deployment config,
 * not something staff type into the console, so `adapterConfig` is deliberately not settable here.
 */
export const CreatePayerSchema = z.object({
  code: z
    .string()
    .trim()
    .min(2)
    .max(50)
    .regex(/^[A-Z0-9_]+$/, 'Use capital letters, digits and underscores, e.g. LIFECOME_HMO.'),
  name: z.string().trim().min(1).max(200),
  integrationMode: z.enum(PAYER_INTEGRATION_MODES),
  displayOrder: z.number().int().min(0).max(10_000).optional(),
});
export class CreatePayerDto extends createZodDto(CreatePayerSchema) {}

export const UpdatePayerSchema = z
  .object({
    name: z.string().trim().min(1).max(200).optional(),
    integrationMode: z.enum(PAYER_INTEGRATION_MODES).optional(),
    displayOrder: z.number().int().min(0).max(10_000).optional(),
    isLive: z.boolean().optional(),
  })
  .refine((body) => Object.values(body).some((value) => value !== undefined), 'Nothing to update.');
export class UpdatePayerDto extends createZodDto(UpdatePayerSchema) {}

export const CreateCoveragePlanSchema = z
  .object({
    planCode: z.string().trim().min(1).max(50),
    name: z.string().trim().min(1).max(200),
    benefitRules: z.record(z.string(), z.unknown()).optional(),
    effectiveFrom: z.string().date().optional(),
    effectiveTo: z.string().date().optional(),
  })
  .refine((body) => !body.effectiveFrom || !body.effectiveTo || body.effectiveFrom <= body.effectiveTo, {
    message: 'The plan must start before it ends.',
    path: ['effectiveTo'],
  });
export class CreateCoveragePlanDto extends createZodDto(CreateCoveragePlanSchema) {}
