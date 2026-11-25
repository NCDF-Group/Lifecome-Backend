import { z } from 'zod';

import { createZodDto } from '../../../common/validation/zod-dto';

const appPath = z.string().startsWith('/portal/').max(500);

/** Where Stripe sends the patient afterwards: pages in the patient app, checked again by the service */
export const StartAppointmentCheckoutSchema = z
  .object({
    successPath: appPath,
    cancelPath: appPath,
  })
  .strict();
export class StartAppointmentCheckoutDto extends createZodDto(StartAppointmentCheckoutSchema) {}

/** Stripe puts the Checkout session id in the address the patient comes back to */
export const ConfirmAppointmentPaymentSchema = z
  .object({
    sessionId: z.string().regex(/^cs_[A-Za-z0-9_]+$/, 'Not a Stripe Checkout session id.').max(255),
  })
  .strict();
export class ConfirmAppointmentPaymentDto extends createZodDto(ConfirmAppointmentPaymentSchema) {}
