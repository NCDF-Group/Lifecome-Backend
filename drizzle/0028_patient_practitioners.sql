-- The practitioners an administrator has assigned to a patient (their care team)
CREATE TABLE IF NOT EXISTS "patient_practitioners" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"patient_id" uuid NOT NULL,
	"provider_id" uuid NOT NULL,
	"assigned_by_staff_id" uuid,
	"assigned_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "patient_practitioners" ADD CONSTRAINT "patient_practitioners_patient_id_patients_id_fk" FOREIGN KEY ("patient_id") REFERENCES "public"."patients"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "patient_practitioners" ADD CONSTRAINT "patient_practitioners_provider_id_providers_id_fk" FOREIGN KEY ("provider_id") REFERENCES "public"."providers"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "patient_practitioners" ADD CONSTRAINT "patient_practitioners_assigned_by_staff_id_staff_accounts_id_fk" FOREIGN KEY ("assigned_by_staff_id") REFERENCES "public"."staff_accounts"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "patient_practitioners_patient_provider_idx" ON "patient_practitioners" USING btree ("patient_id","provider_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "patient_practitioners_provider_idx" ON "patient_practitioners" USING btree ("provider_id");
