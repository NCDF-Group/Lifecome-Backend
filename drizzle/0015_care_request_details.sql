-- Care requests keep the schedule preferences and contact details asked for in the request form,
-- and the assessment arranged from them. Care arrangements keep the structured terms of the proposal
-- and when the patient accepted it.
ALTER TABLE "care_assessment_requests" ADD COLUMN IF NOT EXISTS "preferred_days" text;
--> statement-breakpoint
ALTER TABLE "care_assessment_requests" ADD COLUMN IF NOT EXISTS "preferred_time" text;
--> statement-breakpoint
ALTER TABLE "care_assessment_requests" ADD COLUMN IF NOT EXISTS "start_window" text;
--> statement-breakpoint
ALTER TABLE "care_assessment_requests" ADD COLUMN IF NOT EXISTS "contact_number" text;
--> statement-breakpoint
ALTER TABLE "care_assessment_requests" ADD COLUMN IF NOT EXISTS "contact_consent" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
ALTER TABLE "care_assessment_requests" ADD COLUMN IF NOT EXISTS "coordinator_name" text;
--> statement-breakpoint
ALTER TABLE "care_assessment_requests" ADD COLUMN IF NOT EXISTS "assessment_format" text;
--> statement-breakpoint
ALTER TABLE "care_arrangements" ADD COLUMN IF NOT EXISTS "visits_per_week" integer;
--> statement-breakpoint
ALTER TABLE "care_arrangements" ADD COLUMN IF NOT EXISTS "visit_duration_minutes" integer;
--> statement-breakpoint
ALTER TABLE "care_arrangements" ADD COLUMN IF NOT EXISTS "hourly_rate_pence" integer;
--> statement-breakpoint
ALTER TABLE "care_arrangements" ADD COLUMN IF NOT EXISTS "weekly_total_pence" integer;
--> statement-breakpoint
ALTER TABLE "care_arrangements" ADD COLUMN IF NOT EXISTS "accepted_at" timestamp with time zone;
