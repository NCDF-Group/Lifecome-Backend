import { z } from 'zod';

import { PaginationQuerySchema } from '../../../common/dto/pagination.dto';
import { createZodDto } from '../../../common/validation/zod-dto';

export const ClinicianAppointmentsQuerySchema = PaginationQuerySchema.extend({
  /** `upcoming` = starts now or later (soonest first); `past` = already started (latest first). */
  scope: z.enum(['upcoming', 'past', 'all']).default('upcoming'),
  status: z.enum(['slot_held', 'confirmed', 'rescheduled', 'cancelled', 'doctor_unavailable', 'patient_no_show']).optional(),
});
export class ClinicianAppointmentsQueryDto extends createZodDto(ClinicianAppointmentsQuerySchema) {}

export const ClinicianCreateSlotSchema = z.object({
  startsAt: z.iso.datetime(),
  durationMinutes: z.number().int().positive().max(240).default(30),
  /** An in-clinic time at this clinic; left out for an online (video or phone) time. */
  clinicId: z.uuid().optional(),
});
export class ClinicianCreateSlotDto extends createZodDto(ClinicianCreateSlotSchema) {}

/** Several times at once, e.g. a morning split into 30-minute appointments. */
export const ClinicianCreateSlotsSchema = z.object({
  startsAt: z.array(z.iso.datetime()).min(1).max(100),
  durationMinutes: z.number().int().positive().max(240).default(30),
  clinicId: z.uuid().optional(),
});
export class ClinicianCreateSlotsDto extends createZodDto(ClinicianCreateSlotsSchema) {}

export const ClinicianPatientsQuerySchema = PaginationQuerySchema.extend({
  search: z.string().min(1).max(200).optional(),
});
export class ClinicianPatientsQueryDto extends createZodDto(ClinicianPatientsQuerySchema) {}
