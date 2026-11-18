"use strict";
Object.defineProperty(exports, "__esModule", {
    value: true
});
function _export(target, all) {
    for(var name in all)Object.defineProperty(target, name, {
        enumerable: true,
        get: Object.getOwnPropertyDescriptor(all, name).get
    });
}
_export(exports, {
    get envSchema () {
        return envSchema;
    },
    get validateEnv () {
        return validateEnv;
    }
});
const _zod = require("zod");
const envSchema = _zod.z.object({
    NODE_ENV: _zod.z.enum([
        'development',
        'test',
        'production'
    ]).default('development'),
    PORT: _zod.z.coerce.number().int().positive().default(3001),
    CORS_ORIGIN: _zod.z.string().default('http://localhost:3000').transform((value)=>value.split(',').map((origin)=>origin.trim())),
    LOG_LEVEL: _zod.z.enum([
        'fatal',
        'error',
        'warn',
        'info',
        'debug',
        'trace'
    ]).default('info'),
    DATABASE_URL: _zod.z.url(),
    REDIS_URL: _zod.z.url().default('redis://localhost:6379'),
    SESSION_JWT_SECRET: _zod.z.string().min(16, 'SESSION_JWT_SECRET must be at least 16 characters'),
    // Patient session timeout (see common/auth/patient-session.service.ts). A session ends after
    // this many minutes with no activity, and in any case once its absolute lifetime has passed.
    PATIENT_SESSION_IDLE_TIMEOUT_MINUTES: _zod.z.coerce.number().int().min(1).max(24 * 60).default(15),
    PATIENT_SESSION_MAX_HOURS: _zod.z.coerce.number().int().min(1).max(24 * 30).default(12),
    // Signs the operations-console staff JWT (see common/auth/) — deliberately a separate secret
    // from SESSION_JWT_SECRET, which is only ever an OTP-hashing pepper for patient sign-in.
    STAFF_JWT_SECRET: _zod.z.string().min(16, 'STAFF_JWT_SECRET must be at least 16 characters'),
    // Absolute base URL for the one-time staff password setup page; the token is appended to it.
    STAFF_INVITE_BASE_URL: _zod.z.url().default('https://api.lifecomelive.com/api/v1/admin/auth/invites'),
    // Integration credentials are optional in every environment except production, where the
    // relevant module (payment, notifications, consultation) fails fast if it is actually used
    // without one configured — see each module's README.
    PAYSTACK_SECRET_KEY: _zod.z.string().optional(),
    // Shared secret the payment gateway's webhook must present (`x-webhook-secret`). With it unset the
    // webhook is switched off entirely - an open webhook would let anyone mark a booking paid.
    PAYMENT_WEBHOOK_SECRET: _zod.z.preprocess((value)=>value === '' ? undefined : value, _zod.z.string().min(16).optional()),
    FLUTTERWAVE_SECRET_KEY: _zod.z.string().optional(),
    // Wellbeing Shop card payments through Stripe Checkout (see modules/shop/stripe.service.ts). With
    // STRIPE_SECRET_KEY unset, checkout is refused rather than an order being placed without payment.
    STRIPE_SECRET_KEY: _zod.z.preprocess((value)=>value === '' ? undefined : value, _zod.z.string().startsWith('sk_').optional()),
    // Signing secret of the Stripe webhook endpoint (`whsec_...`) for POST /shop/payments/webhook.
    STRIPE_WEBHOOK_SECRET: _zod.z.preprocess((value)=>value === '' ? undefined : value, _zod.z.string().startsWith('whsec_').optional()),
    // Where Stripe sends the patient back after paying: the patient web app.
    PATIENT_APP_URL: _zod.z.url().default('http://localhost:3000'),
    TERMII_API_KEY: _zod.z.string().optional(),
    DAILY_API_KEY: _zod.z.string().optional(),
    // Optional SMS notification delivery via httpSMS; account verification uses email.
    HTTPSMS_API_KEY: _zod.z.string().optional(),
    HTTPSMS_FROM_NUMBER: _zod.z.string().optional(),
    // Transactional email via Brevo (brevo.com) — see common/email/email.service.ts. Both must be
    // set together; without them, emails just log instead of sending. BREVO_SENDER_EMAIL must be a
    // verified sender in the Brevo account (Settings → Senders).
    BREVO_API_KEY: _zod.z.string().optional(),
    BREVO_SENDER_EMAIL: _zod.z.string().optional(),
    BREVO_SENDER_NAME: _zod.z.string().default('LifeCome Live'),
    // Until a payment provider is wired into the app, nothing marks a booking paid, so a patient could
    // never complete one. With this on, a patient may confirm their own held booking directly (no
    // payment taken). Leave OFF once Paystack/Flutterwave confirmation is live.
    ALLOW_SELF_CONFIRM_BOOKINGS: _zod.z.stringbool().default(false)
});
function validateEnv(config) {
    const parsed = envSchema.safeParse(config);
    if (!parsed.success) {
        const issues = parsed.error.issues.map((issue)=>`  - ${issue.path.join('.')}: ${issue.message}`).join('\n');
        throw new Error(`Invalid environment configuration:\n${issues}`);
    }
    return parsed.data;
}

//# sourceMappingURL=env.schema.js.map