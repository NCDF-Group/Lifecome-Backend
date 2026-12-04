import { createZodDto } from '../../../common/validation/zod-dto';
import { z } from 'zod';

import { PaginationQuerySchema } from '../../../common/dto/pagination.dto';

export const CHECK_TYPES = ['general_health', 'diabetes_cholesterol', 'sexual_health', 'blood_urine', 'heart_breathing'] as const;
export const TEST_STATUSES = [
  'appointment_arranged',
  'sample_collected',
  'laboratory_processing',
  'clinical_review',
  'results_available',
  'repeat_sample_needed',
  'cancelled',
] as const;
export const FUNDING_ROUTES = ['self_pay', 'membership', 'employer', 'insurance_authorisation', 'pay_then_claim'] as const;
/** The routes a patient pays for on Stripe's page: self-pay, and paying now to claim back from an insurer or employer */
export const PAID_ONLINE_FUNDING_ROUTES = ['self_pay', 'pay_then_claim'] as const;

// --- Staff (admin/tests) ---

export const ListTestOrdersQuerySchema = PaginationQuerySchema.extend({
  status: z.enum(TEST_STATUSES).optional(),
  checkType: z.enum(CHECK_TYPES).optional(),
  patientId: z.uuid().optional(),
});
export class ListTestOrdersQueryDto extends createZodDto(ListTestOrdersQuerySchema) {}

/** Arranges a test for a patient, e.g. after a consultation. */
export const CreateTestOrderSchema = z.object({
  patientId: z.uuid(),
  checkType: z.enum(CHECK_TYPES),
  appointmentAt: z.string().datetime({ offset: true }).optional(),
  fundingRoute: z.enum(FUNDING_ROUTES).optional(),
});
export class CreateTestOrderDto extends createZodDto(CreateTestOrderSchema) {}

/**
 * Moves a test on, rebooks its appointment, or tells the patient it's delayed. `results_available`
 * isn't set here: it follows from releasing the reviewed result.
 */
export const UpdateTestOrderSchema = z
  .object({
    status: z.enum(['appointment_arranged', 'sample_collected', 'laboratory_processing', 'clinical_review', 'repeat_sample_needed', 'cancelled']).optional(),
    appointmentAt: z.string().datetime({ offset: true }).optional(),
    /** Send null to clear it */
    delayNote: z.string().trim().min(1).max(500).nullable().optional(),
  })
  .refine((body) => Object.values(body).some((value) => value !== undefined), 'Nothing to update.');
export class UpdateTestOrderDto extends createZodDto(UpdateTestOrderSchema) {}

/** The clinician's reviewed result. Releasing it makes it visible to the patient. */
export const ReleaseTestResultSchema = z.object({
  findings: z.string().trim().min(2).max(2000),
  interpretation: z.string().trim().min(2).max(2000),
  nextStep: z.string().trim().min(2).max(1000),
  followUpRequired: z.boolean().default(false),
});
export class ReleaseTestResultDto extends createZodDto(ReleaseTestResultSchema) {}

// --- Patient (tests) ---

export const NOTIFICATION_PREFERENCES = ['in_app', 'email', 'sms'] as const;
export const CALLBACK_PREFERENCES = ['ask_first', 'yes', 'no'] as const;


/**
 * The patient books and pays for a check, either as self-pay or to claim it back later. The fee always
 * comes from the price list, never from the client. Membership, employer and insurance cover are checked
 * by the team first, so they can't be booked here.
 */
export const CreatePatientTestOrderSchema = z.object({
  checkType: z.enum(CHECK_TYPES),
  appointmentAt: z.string().datetime({ offset: true }),
  fundingRoute: z.enum(PAID_ONLINE_FUNDING_ROUTES),
  hasSymptoms: z.boolean(),
  notes: z.string().trim().max(1000).optional(),
  notificationPreference: z.enum(NOTIFICATION_PREFERENCES),
  callbackPreference: z.enum(CALLBACK_PREFERENCES),
  /** The branch the patient chose for their visit; the price list's location is used without one */
  clinicId: z.uuid().optional(),
  acceptTerms: z.literal(true, { error: 'Please accept the terms and cancellation policy.' }),
});
export class CreatePatientTestOrderDto extends createZodDto(CreatePatientTestOrderSchema) {}
