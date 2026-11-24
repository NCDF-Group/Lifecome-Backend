import { z } from 'zod';

import { createZodDto } from '../../../common/validation/zod-dto';

/** Sent when the patient comes back from Stripe's "add a card" page; Stripe puts the id in the return address */
export const ConfirmCardSetupSchema = z
  .object({
    sessionId: z.string().regex(/^cs_[A-Za-z0-9_]+$/, 'Not a Stripe Checkout session id.').max(255),
  })
  .strict();
export class ConfirmCardSetupDto extends createZodDto(ConfirmCardSetupSchema) {}
