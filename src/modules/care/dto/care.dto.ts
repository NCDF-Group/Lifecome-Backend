import { createZodDto } from '../../../common/validation/zod-dto';
import { z } from 'zod';

import { PaginationQuerySchema } from '../../../common/dto/pagination.dto';

export const CARE_PREFERRED_DAYS = ['weekdays', 'mon_wed_fri', 'tue_thu', 'weekends', 'every_day', 'flexible'] as const;
export const CARE_PREFERRED_TIMES = ['morning', 'afternoon', 'evening', 'overnight', 'flexible'] as const;
export const CARE_START_WINDOWS = ['asap', 'two_weeks', 'one_month', 'not_sure'] as const;
export const CARE_ASSESSMENT_FORMATS = ['telephone', 'video', 'home_visit'] as const;
export const CARE_REQUEST_STATUSES = ['submitted', 'under_review', 'assessment_scheduled', 'completed', 'cancelled'] as const;

// UK number, written as 07700 900123 or +44 7700 900123
const UK_PHONE = /^(?:\+44|0)\d{9,10}$/;

export const CareAssessmentRequestSchema = z.object({
  forWhom: z.enum(['myself', 'someone_else']).default('myself'),
  recipientName: z.string().max(200).optional(),
  recipientRelationship: z.string().max(100).optional(),
  authorityEstablished: z.boolean().default(false),
  postcode: z.string().min(2).max(20),
  supportRequested: z.array(z.string()).min(1),
  preferredContactMethod: z.enum(['phone', 'email', 'in_app']).default('phone'),
  preferredContactTimes: z.string().max(200).optional(),
  accessibilityNeeds: z.string().max(1000).optional(),
  additionalNotes: z.string().max(2000).optional(),
  // When support would help. Optional so older clients that don't ask keep working.
  preferredDays: z.enum(CARE_PREFERRED_DAYS).optional(),
  preferredTime: z.enum(CARE_PREFERRED_TIMES).optional(),
  startWindow: z.enum(CARE_START_WINDOWS).optional(),
  contactNumber: z
    .string()
    .transform((value) => value.replace(/[\s()-]/g, ''))
    .pipe(z.string().regex(UK_PHONE, 'Enter a UK phone number.'))
    .optional(),
  contactConsent: z.boolean().default(false),
});
export class CareAssessmentRequestDto extends createZodDto(CareAssessmentRequestSchema) {}

export const RequestChangeCareArrangementSchema = z.object({
  changeType: z.enum(['schedule_change', 'support_level', 'provider_preference', 'cancellation', 'other']),
  details: z.string().min(5).max(2000),
  requestedEffectiveDate: z.string().optional(),
});
export class RequestChangeCareArrangementDto extends createZodDto(RequestChangeCareArrangementSchema) {}

export const CancelCareVisitSchema = z.object({
  reason: z.string().min(3).max(1000),
});
export class CancelCareVisitDto extends createZodDto(CancelCareVisitSchema) {}

export const ChangeCareVisitSchema = z.object({
  requestedDate: z.string(),
  reason: z.string().min(3).max(1000),
});
export class ChangeCareVisitDto extends createZodDto(ChangeCareVisitSchema) {}

export const CareUrgentReportSchema = z.object({
  visitId: z.string().uuid().optional(),
  issueType: z.enum(['missed_visit', 'caregiver_late', 'immediate_assistance', 'other']),
  description: z.string().min(5).max(2000),
});
export class CareUrgentReportDto extends createZodDto(CareUrgentReportSchema) {}

// --- Staff (admin/care) ---

export const ListCareAssessmentRequestsQuerySchema = PaginationQuerySchema.extend({
  status: z.enum(CARE_REQUEST_STATUSES).optional(),
});
export class ListCareAssessmentRequestsQueryDto extends createZodDto(ListCareAssessmentRequestsQuerySchema) {}

/** Moves a request on, or books its assessment. Booking a time marks it assessment_scheduled. */
export const UpdateCareAssessmentRequestSchema = z
  .object({
    status: z.enum(['under_review', 'assessment_scheduled', 'completed', 'cancelled']).optional(),
    scheduledAssessmentAt: z.string().datetime({ offset: true }).optional(),
    coordinatorName: z.string().trim().min(1).max(200).optional(),
    assessmentFormat: z.enum(CARE_ASSESSMENT_FORMATS).optional(),
    nextAction: z.string().trim().min(1).max(500).optional(),
  })
  .refine((body) => Object.values(body).some((value) => value !== undefined), 'Nothing to update.');
export class UpdateCareAssessmentRequestDto extends createZodDto(UpdateCareAssessmentRequestSchema) {}

/** A coordinator's proposed care package, shown to the patient for review. */
export const CARE_WEEKDAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'] as const;

/** The days of the week visits happen, each once, kept in week order */
const VisitDaysSchema = z
  .array(z.enum(CARE_WEEKDAYS))
  .min(1)
  .max(7)
  .refine((days) => new Set(days).size === days.length, 'Each day can only be given once.')
  .transform((days) => CARE_WEEKDAYS.filter((day) => days.includes(day)));

/** 24-hour UK time a visit starts, e.g. "09:00" */
const VisitStartTimeSchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use a 24-hour time, like 09:00.');

export const CreateCareProposalSchema = z.object({
  serviceType: z.string().trim().min(1).max(200),
  visitsPerWeek: z.number().int().min(1).max(28),
  visitDurationMinutes: z.number().int().min(15).max(24 * 60),
  hourlyRatePence: z.number().int().min(0).max(100_000),
  proposedStartDate: z.string().date().optional(),
  scheduleDescription: z.string().trim().min(1).max(500).optional(),
  fundingBasis: z.string().trim().min(1).max(200).optional(),
  visitDays: VisitDaysSchema.optional(),
  visitStartTime: VisitStartTimeSchema.optional(),
});
export class CreateCareProposalDto extends createZodDto(CreateCareProposalSchema) {}

export const CARE_ARRANGEMENT_STATUSES = ['review_pending', 'active', 'paused', 'completed', 'cancelled'] as const;
export const CARE_VISIT_STATUSES = ['scheduled', 'in_progress', 'completed', 'cancelled', 'missed'] as const;
export const CARE_URGENT_REPORT_STATUSES = ['reported', 'in_investigation', 'resolved'] as const;

const atLeastOneField = (body: Record<string, unknown>) => Object.values(body).some((value) => value !== undefined);

export const ListCareArrangementsQuerySchema = PaginationQuerySchema.extend({
  status: z.enum(CARE_ARRANGEMENT_STATUSES).optional(),
});
export class ListCareArrangementsQueryDto extends createZodDto(ListCareArrangementsQuerySchema) {}

/** Pauses, resumes, ends or cancels an arrangement. Only the patient's acceptance makes a proposal active. */
export const UpdateCareArrangementSchema = z
  .object({
    status: z.enum(['active', 'paused', 'completed', 'cancelled']).optional(),
    reviewDate: z.string().date().optional(),
    careTeamContact: z.string().trim().min(1).max(200).optional(),
    visitDays: VisitDaysSchema.optional(),
    visitStartTime: VisitStartTimeSchema.optional(),
  })
  .refine(atLeastOneField, 'Nothing to update.');
export class UpdateCareArrangementDto extends createZodDto(UpdateCareArrangementSchema) {}

/** A visit booked under an active arrangement. The urgent contact is required so no visit carries a placeholder number. */
export const CreateCareVisitSchema = z.object({
  careWorkerName: z.string().trim().min(1).max(200),
  scheduledStartsAt: z.string().datetime({ offset: true }),
  durationMinutes: z.number().int().min(15).max(24 * 60).optional(),
  address: z.string().trim().min(5).max(300),
  postcode: z.string().trim().min(2).max(20),
  urgentContactPhone: z.string().trim().min(5).max(40),
  notes: z.string().trim().max(1000).optional(),
});
export class CreateCareVisitDto extends createZodDto(CreateCareVisitSchema) {}

export const ListCareVisitsQuerySchema = PaginationQuerySchema.extend({
  status: z.enum(CARE_VISIT_STATUSES).optional(),
  arrangementId: z.uuid().optional(),
});
export class ListCareVisitsQueryDto extends createZodDto(ListCareVisitsQuerySchema) {}

export const UpdateCareVisitSchema = z
  .object({
    status: z.enum(['in_progress', 'completed', 'cancelled', 'missed']).optional(),
    careWorkerName: z.string().trim().min(1).max(200).optional(),
    scheduledStartsAt: z.string().datetime({ offset: true }).optional(),
    durationMinutes: z.number().int().min(15).max(24 * 60).optional(),
    notes: z.string().trim().max(1000).optional(),
  })
  .refine(atLeastOneField, 'Nothing to update.');
export class UpdateCareVisitDto extends createZodDto(UpdateCareVisitSchema) {}

export const ListCareUrgentReportsQuerySchema = PaginationQuerySchema.extend({
  status: z.enum(CARE_URGENT_REPORT_STATUSES).optional(),
});
export class ListCareUrgentReportsQueryDto extends createZodDto(ListCareUrgentReportsQuerySchema) {}

export const UpdateCareUrgentReportSchema = z.object({
  status: z.enum(['in_investigation', 'resolved']),
});
export class UpdateCareUrgentReportDto extends createZodDto(UpdateCareUrgentReportSchema) {}
