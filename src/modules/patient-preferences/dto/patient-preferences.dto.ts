import { z } from 'zod';

import { createZodDto } from '../../../common/validation/zod-dto';

/** Any of the patient's choices; only the ones sent are changed. */
export const PatchMyPreferencesSchema = z
  .object({
    appointmentReminders: z.boolean(),
    teamMessages: z.boolean(),
    orderUpdates: z.boolean(),
    policyUpdates: z.boolean(),
    personalisedSuggestions: z.boolean(),
    productUpdates: z.boolean(),
  })
  .partial()
  .strict()
  .refine((body) => Object.keys(body).length > 0, { message: 'Send at least one preference to change.' });
export class PatchMyPreferencesDto extends createZodDto(PatchMyPreferencesSchema) {}
