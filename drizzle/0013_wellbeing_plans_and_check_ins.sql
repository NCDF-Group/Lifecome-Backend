CREATE TABLE IF NOT EXISTS "wellbeing_plans" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"patient_id" uuid NOT NULL,
	"goal" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "wellbeing_plan_steps" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"plan_id" uuid NOT NULL,
	"key" text NOT NULL,
	"position" integer NOT NULL,
	"title" text NOT NULL,
	"description" text NOT NULL,
	"completed_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "wellbeing_check_ins" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"patient_id" uuid NOT NULL,
	"rating" integer NOT NULL,
	"went_well" text,
	"help_with" text,
	"reviewed_at" timestamp with time zone,
	"reviewed_by_staff_id" uuid,
	"review_note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "wellbeing_check_ins_rating_range" CHECK ("rating" between 1 and 5)
);
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "wellbeing_plans" ADD CONSTRAINT "wellbeing_plans_patient_id_patients_id_fk" FOREIGN KEY ("patient_id") REFERENCES "public"."patients"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "wellbeing_plan_steps" ADD CONSTRAINT "wellbeing_plan_steps_plan_id_wellbeing_plans_id_fk" FOREIGN KEY ("plan_id") REFERENCES "public"."wellbeing_plans"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "wellbeing_check_ins" ADD CONSTRAINT "wellbeing_check_ins_patient_id_patients_id_fk" FOREIGN KEY ("patient_id") REFERENCES "public"."patients"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "wellbeing_check_ins" ADD CONSTRAINT "wellbeing_check_ins_reviewed_by_staff_id_staff_accounts_id_fk" FOREIGN KEY ("reviewed_by_staff_id") REFERENCES "public"."staff_accounts"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "wellbeing_plans_patient_id_idx" ON "wellbeing_plans" USING btree ("patient_id");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "wellbeing_plan_steps_plan_key_idx" ON "wellbeing_plan_steps" USING btree ("plan_id","key");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "wellbeing_check_ins_patient_created_idx" ON "wellbeing_check_ins" USING btree ("patient_id","created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "wellbeing_check_ins_queue_idx" ON "wellbeing_check_ins" USING btree ("reviewed_at","rating","created_at");
