import { createZodDto } from '../../../common/validation/zod-dto';
import { z } from 'zod';

export const CreateSlotSchema = z.object({
  providerId: z.uuid(),
  startsAt: z.iso.datetime(),
  durationMinutes: z.number().int().positive().max(240).default(30),
  /** For an in-clinic time: the clinic it's at. Left out for an online time. */
  clinicId: z.uuid().optional(),
});
export class CreateSlotDto extends createZodDto(CreateSlotSchema) {}

export const HoldSlotSchema = z.object({
  slotId: z.uuid(),
});
export class HoldSlotDto extends createZodDto(HoldSlotSchema) {}

export const AvailabilityQuerySchema = z.object({
  /** Times at this clinic. Without it, only the clinician's online times are listed. */
  clinicId: z.uuid().optional(),
});
export class AvailabilityQueryDto extends createZodDto(AvailabilityQuerySchema) {}
