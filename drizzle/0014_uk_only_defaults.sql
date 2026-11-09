ALTER TABLE "payment_transactions" ALTER COLUMN "currency" SET DEFAULT 'GBP';
--> statement-breakpoint
ALTER TABLE "patients" ALTER COLUMN "country" SET DEFAULT 'GB';
--> statement-breakpoint
ALTER TABLE "wellbeing_sessions" ALTER COLUMN "duration_minutes" SET DEFAULT 30;
--> statement-breakpoint
-- These prices were seeded in kobo, so read as pence they would be thousands of pounds. Only the
-- original seeded amounts are replaced, which leaves any price already set by hand alone.
UPDATE "clinical_services" SET "base_price_kobo" = 6500
WHERE ("code" = 'gp-consultation' AND "base_price_kobo" = 600000)
   OR ("code" = 'follow-up' AND "base_price_kobo" = 400000)
   OR ("code" = 'results-review' AND "base_price_kobo" = 400000)
   OR ("code" = 'referral-advice' AND "base_price_kobo" = 500000);
