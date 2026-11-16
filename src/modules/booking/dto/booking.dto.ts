import { createZodDto } from '../../../common/validation/zod-dto';
import { PaginationQuerySchema } from '../../../common/dto/pagination.dto';
import { z } from 'zod';

export const BookingStatusSchema = z.enum([
  'slot_held',
  'confirmed',
  'rescheduled',
  'cancelled',
  'doctor_unavailable',
  'patient_no_show',
]);

export const ListAppointmentsQuerySchema = PaginationQuerySchema.extend({
  status: BookingStatusSchema.optional(),
  patientId: z.uuid().optional(),
  providerId: z.uuid().optional(),
});
export class ListAppointmentsQueryDto extends createZodDto(ListAppointmentsQuerySchema) {}

export const CreateAppointmentSchema = z.object({
  patientId: z.uuid(),
  providerId: z.uuid(),
  clinicalServiceId: z.uuid(),
  availabilitySlotId: z.uuid(),
  consultationMode: z.enum(['video', 'audio', 'in_person']).default('video'),
  presentingConcern: z.string().max(2000).optional(),
  fundingRoute: z.enum(['pay_per_visit', 'lifecome_benefits', 'workplace', 'membership']).default('pay_per_visit'),
  /** In-person visits only. */
  locationCity: z.string().max(100).optional(),
  clinicName: z.string().max(200).optional(),
  clinicAddress: z.string().max(300).optional(),
  arrivalInstructions: z.string().max(1000).optional(),
  serviceCategory: z.enum(['gp', 'menopause', 'care', 'wellbeing']).default('gp'),
  intake: z
    .object({
      reason: z.string().max(2000).optional(),
      medicinesAndAllergies: z.string().max(2000).optional(),
      accessibilitySupport: z.string().max(1000).optional(),
      callbackNumber: z.string().max(40).optional(),
      patientLocation: z.string().max(500).optional(),
      understoodRemoteLimits: z.boolean().optional(),
    })
    .optional(),
});
export class CreateAppointmentDto extends createZodDto(CreateAppointmentSchema) {}

/** `POST /appointments` - the patient comes from the session token, never from the body. */
export const CreateMyAppointmentSchema = CreateAppointmentSchema.omit({ patientId: true }).extend({
  /** In-clinic visits: the clinic the patient chose, checked against the time's clinic. */
  clinicId: z.uuid().optional(),
});
export class CreateMyAppointmentDto extends createZodDto(CreateMyAppointmentSchema) {}

export const RescheduleAppointmentSchema = z.object({
  newAvailabilitySlotId: z.uuid(),
});
export class RescheduleAppointmentDto extends createZodDto(RescheduleAppointmentSchema) {}
