import { PaginationQuerySchema } from '../../../common/dto/pagination.dto';
import { createZodDto } from '../../../common/validation/zod-dto';
import { z } from 'zod';

export const WellbeingSessionTypeSchema = z.enum([
  'lifestyle_coaching',
  'weight_loss',
  'healthy_eating',
  'stress_management',
]);

export const BookWellbeingSessionSchema = z.object({
  sessionType: WellbeingSessionTypeSchema,
  coachName: z.string().min(2).max(100).optional(),
  scheduledAt: z.string(), // ISO date string
  durationMinutes: z.number().int().min(15).max(120).default(30),
  notes: z.string().max(1000).optional(),
});
export class BookWellbeingSessionDto extends createZodDto(BookWellbeingSessionSchema) {}

export const SaveWellbeingPlanSchema = z.object({
  goal: z.string().trim().min(3).max(200),
});
export class SaveWellbeingPlanDto extends createZodDto(SaveWellbeingPlanSchema) {}

export const UpdateWellbeingPlanStepSchema = z.object({
  completed: z.boolean(),
});
export class UpdateWellbeingPlanStepDto extends createZodDto(UpdateWellbeingPlanStepSchema) {}

export const CreateWellbeingCheckInSchema = z.object({
  rating: z.number().int().min(1).max(5),
  wentWell: z.string().trim().max(1000).optional(),
  helpWith: z.string().trim().max(1000).optional(),
});
export class CreateWellbeingCheckInDto extends createZodDto(CreateWellbeingCheckInSchema) {}

export const ListWellbeingCheckInsQuerySchema = PaginationQuerySchema.extend({
  status: z.enum(['pending', 'reviewed']).default('pending'),
});
export class ListWellbeingCheckInsQueryDto extends createZodDto(ListWellbeingCheckInsQuerySchema) {}

export const ReviewWellbeingCheckInSchema = z.object({
  note: z.string().trim().max(1000).optional(),
});
export class ReviewWellbeingCheckInDto extends createZodDto(ReviewWellbeingCheckInSchema) {}
