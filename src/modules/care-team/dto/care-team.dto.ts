import { z } from 'zod';

import { createZodDto } from '../../../common/validation/zod-dto';

export const AssignPractitionerSchema = z.object({
  providerId: z.uuid(),
});
export class AssignPractitionerDto extends createZodDto(AssignPractitionerSchema) {}
