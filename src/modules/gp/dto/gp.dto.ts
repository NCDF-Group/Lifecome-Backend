import { createZodDto } from '../../../common/validation/zod-dto';
import { z } from 'zod';

import { PaginationQuerySchema } from '../../../common/dto/pagination.dto';

export const MenopauseAssessmentSchema = z.object({
  symptoms: z.record(z.string(), z.any()),
  hrtHistory: z.string().max(1000).optional(),
  medicalHistory: z.string().max(2000).optional(),
  currentMedications: z.string().max(1000).optional(),
  goals: z.string().max(1000).optional(),
});
export class MenopauseAssessmentDto extends createZodDto(MenopauseAssessmentSchema) {}

export const BookTreatmentReviewSchema = z.object({
  assessmentId: z.string().uuid().optional(),
  preferredChannel: z.enum(['video', 'audio', 'in_person']).default('video'),
  clinicId: z.string().uuid().optional(),
  preferredClinicianId: z.string().uuid().optional(),
  currentSymptomsSummary: z.string().max(1000).optional(),
});
export class BookTreatmentReviewDto extends createZodDto(BookTreatmentReviewSchema) {}

export const ClinicAvailabilityQuerySchema = z.object({
  /** Only clinicians with this specialty, e.g. "General Practitioner". */
  specialty: z.string().trim().min(1).max(100).optional(),
});
export class ClinicAvailabilityQueryDto extends createZodDto(ClinicAvailabilityQuerySchema) {}

export const CreateClinicSchema = z.object({
  name: z.string().min(2).max(200),
  city: z.string().min(2).max(100),
  address: z.string().min(5).max(300),
  postcode: z.string().min(3).max(20),
  phone: z.string().min(5).max(40),
  accessibilityDetails: z.string().max(500),
  directions: z.string().max(1000),
  arrivalInstructions: z.string().max(1000),
  /** Shown to patients as written, e.g. "Mon–Fri, 08:00–18:30". */
  openingHours: z.string().max(200).optional(),
});
export class CreateClinicDto extends createZodDto(CreateClinicSchema) {}

// --- Staff (admin/gp) ---

/** Any clinic field, plus `isActive` to take a clinic off (or back onto) the patients' list. */
export const UpdateClinicSchema = CreateClinicSchema.partial()
  .extend({ isActive: z.boolean().optional() })
  .refine((body) => Object.values(body).some((value) => value !== undefined), 'Nothing to update.');
export class UpdateClinicDto extends createZodDto(UpdateClinicSchema) {}

export const MENOPAUSE_ASSESSMENT_STATUSES = ['submitted', 'under_clinician_review', 'reviewed'] as const;

export const ListMenopauseAssessmentsQuerySchema = PaginationQuerySchema.extend({
  status: z.enum(MENOPAUSE_ASSESSMENT_STATUSES).optional(),
});
export class ListMenopauseAssessmentsQueryDto extends createZodDto(ListMenopauseAssessmentsQuerySchema) {}

/** Picks an assessment up for review, or records the outcome. The patient sees `clinicianFeedback`. */
export const ReviewMenopauseAssessmentSchema = z
  .object({
    status: z.enum(['under_clinician_review', 'reviewed']),
    clinicianFeedback: z.string().trim().min(1).max(4000).optional(),
    reviewedByProviderId: z.uuid().optional(),
  })
  .refine((body) => body.status !== 'reviewed' || body.clinicianFeedback, {
    message: 'Give the clinician feedback to mark the assessment reviewed.',
    path: ['clinicianFeedback'],
  });
export class ReviewMenopauseAssessmentDto extends createZodDto(ReviewMenopauseAssessmentSchema) {}
