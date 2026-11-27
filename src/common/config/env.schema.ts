import { z } from 'zod';

/**
 * Validated at boot (see main.ts). The process refuses to start if a required variable is
 * missing or malformed, rather than failing later with a confusing runtime error.
 */
export const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(3001),
  CORS_ORIGIN: z
    .string()
    .default('http://localhost:3000')
    .transform((value) => value.split(',').map((origin) => origin.trim())),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),

  DATABASE_URL: z.url(),
  REDIS_URL: z.url().default('redis://localhost:6379'),

  SESSION_JWT_SECRET: z.string().min(16, 'SESSION_JWT_SECRET must be at least 16 characters'),

  // Patient session timeout (see common/auth/patient-session.service.ts). A session ends after
  // this many minutes with no activity, and in any case once its absolute lifetime has passed.
  PATIENT_SESSION_IDLE_TIMEOUT_MINUTES: z.coerce.number().int().min(1).max(24 * 60).default(15),
  PATIENT_SESSION_MAX_HOURS: z.coerce.number().int().min(1).max(24 * 30).default(12),

  // Signs the operations-console staff JWT (see common/auth/) — deliberately a separate secret
  // from SESSION_JWT_SECRET, which is only ever an OTP-hashing pepper for patient sign-in.
  STAFF_JWT_SECRET: z.string().min(16, 'STAFF_JWT_SECRET must be at least 16 characters'),
  // Absolute base URL for the one-time staff password setup page; the token is appended to it.
  STAFF_INVITE_BASE_URL: z.url().default('https://admin.lifecomelive.com/i'),

  // Integration credentials are optional in every environment except production, where the
  // relevant module (payment, notifications, consultation) fails fast if it is actually used
  // without one configured — see each module's README.
  PAYSTACK_SECRET_KEY: z.string().optional(),
  // Shared secret the payment gateway's webhook must present (`x-webhook-secret`). With it unset the
  // webhook is switched off entirely - an open webhook would let anyone mark a booking paid.
  PAYMENT_WEBHOOK_SECRET: z.preprocess((value) => (value === '' ? undefined : value), z.string().min(16).optional()),
  FLUTTERWAVE_SECRET_KEY: z.string().optional(),

  // Wellbeing Shop card payments through Stripe Checkout (see modules/shop/stripe.service.ts). With
  // STRIPE_SECRET_KEY unset, checkout is refused rather than an order being placed without payment.
  STRIPE_SECRET_KEY: z.preprocess((value) => (value === '' ? undefined : value), z.string().startsWith('sk_').optional()),
  // Signing secret of the Stripe webhook endpoint (`whsec_...`) for POST /shop/payments/webhook.
  STRIPE_WEBHOOK_SECRET: z.preprocess((value) => (value === '' ? undefined : value), z.string().startsWith('whsec_').optional()),
  // The patient web app. Every link in a patient email, and Stripe's return pages, start with it.
  // Left unset it is the live site in production and the local app in development (see validateEnv).
  PATIENT_APP_URL: z.preprocess((value) => (value === '' ? undefined : value), z.url().optional()),
  TERMII_API_KEY: z.string().optional(),
  DAILY_API_KEY: z.string().optional(),

  // Optional SMS notification delivery via httpSMS; account verification uses email.
  HTTPSMS_API_KEY: z.string().optional(),
  HTTPSMS_FROM_NUMBER: z.string().optional(),

  // Transactional email via Brevo (brevo.com) — see common/email/email.service.ts. Both must be
  // set together; without them, emails just log instead of sending. BREVO_SENDER_EMAIL must be a
  // verified sender in the Brevo account (Settings → Senders).
  BREVO_API_KEY: z.string().optional(),
  BREVO_SENDER_EMAIL: z.string().optional(),
  BREVO_SENDER_NAME: z.string().default('LifeCome Live'),
  // Until a payment provider is wired into the app, nothing marks a booking paid, so a patient could
  // never complete one. With this on, a patient may confirm their own held booking directly (no
  // payment taken). Leave OFF once Paystack/Flutterwave confirmation is live.
  ALLOW_SELF_CONFIRM_BOOKINGS: z.stringbool().default(false),
});

export type Env = Omit<z.infer<typeof envSchema>, 'PATIENT_APP_URL'> & { PATIENT_APP_URL: string };

export const LIVE_PATIENT_APP_URL = 'https://www.lifecomelive.com';
const LOCAL_PATIENT_APP_URL = 'http://localhost:3000';

const isLocalUrl = (url: string) => /^https?:\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0)(:\d+)?(\/|$)/i.test(url);

export function validateEnv(config: Record<string, unknown>): Env {
  const parsed = envSchema.safeParse(config);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((issue) => `  - ${issue.path.join('.')}: ${issue.message}`).join('\n');
    throw new Error(`Invalid environment configuration:\n${issues}`);
  }
  const production = parsed.data.NODE_ENV === 'production';
  const patientAppUrl = parsed.data.PATIENT_APP_URL ?? (production ? LIVE_PATIENT_APP_URL : LOCAL_PATIENT_APP_URL);
  // A local address in production would send patients' email links and Stripe returns to their own computer
  if (production && isLocalUrl(patientAppUrl)) {
    throw new Error(`Invalid environment configuration:\n  - PATIENT_APP_URL: ${patientAppUrl} is a local address; production needs the live site`);
  }
  return { ...parsed.data, PATIENT_APP_URL: patientAppUrl };
}
