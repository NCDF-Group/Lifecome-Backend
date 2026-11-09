import { z } from 'zod';

export const UK_MOBILE_MESSAGE = 'Enter a UK mobile number, like 07700 900123.';

/**
 * A UK mobile number in any usual form - "07700 900123", "7700 900123", "+44 7700 900123",
 * "+44 (0)7700 900123" or "447700900123" - as "+447700900123". Null if it isn't a UK mobile.
 */
export function toUkMobile(value: string): string | null {
  const compact = value.replace(/[\s()-]/g, '');
  const match = /^(?:\+?440?|0)?(7\d{9})$/.exec(compact);
  return match ? `+44${match[1]}` : null;
}

/** Accepts a UK mobile number in any usual form and stores it as +447XXXXXXXXX. */
export const UkMobileSchema = z.string().transform((value, ctx) => {
  const mobile = toUkMobile(value);
  if (!mobile) {
    ctx.addIssue({ code: 'custom', message: UK_MOBILE_MESSAGE });
    return z.NEVER;
  }
  return mobile;
});
