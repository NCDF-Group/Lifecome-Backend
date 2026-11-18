-- Profile > Notifications ("Stay informed") and the optional Privacy & permissions choices. No row means
-- the defaults: service updates on, optional uses of the patient's data off.
CREATE TABLE IF NOT EXISTS "patient_preferences" (
	"patient_id" uuid PRIMARY KEY NOT NULL,
	"appointment_reminders" boolean DEFAULT true NOT NULL,
	"team_messages" boolean DEFAULT true NOT NULL,
	"order_updates" boolean DEFAULT true NOT NULL,
	"policy_updates" boolean DEFAULT true NOT NULL,
	"personalised_suggestions" boolean DEFAULT false NOT NULL,
	"product_updates" boolean DEFAULT false NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "patient_preferences" ADD CONSTRAINT "patient_preferences_patient_id_patients_id_fk" FOREIGN KEY ("patient_id") REFERENCES "public"."patients"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
-- One row per visit reminder sent; the key includes the start time so a rescheduled visit is reminded again
CREATE TABLE IF NOT EXISTS "sent_reminders" (
	"event_key" text PRIMARY KEY NOT NULL,
	"patient_id" uuid NOT NULL,
	"sent_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "sent_reminders" ADD CONSTRAINT "sent_reminders_patient_id_patients_id_fk" FOREIGN KEY ("patient_id") REFERENCES "public"."patients"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
