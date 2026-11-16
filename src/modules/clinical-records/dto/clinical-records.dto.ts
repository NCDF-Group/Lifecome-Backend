import { createZodDto } from '../../../common/validation/zod-dto';
import { z } from 'zod';

export const CreateEncounterSchema = z.object({
  appointmentId: z.uuid(),
  patientId: z.uuid(),
  providerId: z.uuid(),
});
export class CreateEncounterDto extends createZodDto(CreateEncounterSchema) {}

export const CreateClinicalNoteSchema = z.object({
  authorProviderId: z.uuid(),
  body: z.string().min(1).max(20_000),
});
export class CreateClinicalNoteDto extends createZodDto(CreateClinicalNoteSchema) {}

export const SignClinicalNoteSchema = z.object({
  authorProviderId: z.uuid(),
});
export class SignClinicalNoteDto extends createZodDto(SignClinicalNoteSchema) {}

export const AmendClinicalNoteSchema = z.object({
  authorProviderId: z.uuid(),
  body: z.string().min(1).max(20_000),
});
export class AmendClinicalNoteDto extends createZodDto(AmendClinicalNoteSchema) {}

export const CreateCarePlanSchema = z.object({
  summary: z.string().min(1).max(10_000),
  followUpDueAt: z.iso.datetime().optional(),
});
export class CreateCarePlanDto extends createZodDto(CreateCarePlanSchema) {}

export const PRESCRIPTION_STATUSES = ['issued', 'sent_to_pharmacy', 'dispensed', 'cancelled'] as const;
export const REFERRAL_STATUSES = ['sent', 'accepted', 'appointment_arranged', 'completed', 'declined'] as const;

export const CreatePrescriptionSchema = z.object({
  prescribedByProviderId: z.uuid(),
  medicationName: z.string().min(1).max(300),
  instructions: z.string().min(1).max(2000),
  pharmacy: z.string().trim().min(1).max(300).optional(),
});
export class CreatePrescriptionDto extends createZodDto(CreatePrescriptionSchema) {}

export const UpdatePrescriptionSchema = z
  .object({
    status: z.enum(PRESCRIPTION_STATUSES).optional(),
    pharmacy: z.string().trim().min(1).max(300).nullable().optional(),
  })
  .refine((body) => Object.values(body).some((value) => value !== undefined), 'Nothing to update.');
export class UpdatePrescriptionDto extends createZodDto(UpdatePrescriptionSchema) {}

export const CreateReferralSchema = z.object({
  referredByProviderId: z.uuid(),
  reason: z.string().min(1).max(2000),
  referredToDescription: z.string().min(1).max(500),
  specialty: z.string().trim().min(1).max(200).optional(),
  nextStep: z.string().trim().min(1).max(1000).optional(),
});
export class CreateReferralDto extends createZodDto(CreateReferralSchema) {}

export const UpdateReferralSchema = z
  .object({
    status: z.enum(REFERRAL_STATUSES).optional(),
    nextStep: z.string().trim().min(1).max(1000).nullable().optional(),
  })
  .refine((body) => Object.values(body).some((value) => value !== undefined), 'Nothing to update.');
export class UpdateReferralDto extends createZodDto(UpdateReferralSchema) {}

export const CreateDiagnosticOrderSchema = z.object({
  orderedByProviderId: z.uuid(),
  testName: z.string().min(1).max(300),
});
export class CreateDiagnosticOrderDto extends createZodDto(CreateDiagnosticOrderSchema) {}

export const CreateDiagnosticResultSchema = z.object({
  originatingProviderName: z.string().min(1).max(300),
  resultSummary: z.string().max(10_000).optional(),
});
export class CreateDiagnosticResultDto extends createZodDto(CreateDiagnosticResultSchema) {}

export const ReviewDiagnosticResultSchema = z.object({
  reviewedByProviderId: z.uuid(),
});
export class ReviewDiagnosticResultDto extends createZodDto(ReviewDiagnosticResultSchema) {}
