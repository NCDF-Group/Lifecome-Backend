-- In-clinic GP: opening hours for each clinic, and which clinic an appointment time is at.
ALTER TABLE "operating_clinics" ADD COLUMN IF NOT EXISTS "opening_hours" text;
--> statement-breakpoint
ALTER TABLE "availability_slots" ADD COLUMN IF NOT EXISTS "clinic_id" uuid;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "availability_slots" ADD CONSTRAINT "availability_slots_clinic_id_operating_clinics_id_fk" FOREIGN KEY ("clinic_id") REFERENCES "public"."operating_clinics"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "availability_slots_clinic_id_idx" ON "availability_slots" ("clinic_id");
