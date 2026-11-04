-- The care plan shows which days visits happen and when they start.
ALTER TABLE "care_arrangements" ADD COLUMN IF NOT EXISTS "visit_days" jsonb;
--> statement-breakpoint
ALTER TABLE "care_arrangements" ADD COLUMN IF NOT EXISTS "visit_start_time" text;
