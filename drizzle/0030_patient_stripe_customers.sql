-- Each patient's customer record at Stripe, which holds their saved cards (Profile > Payment methods)
CREATE TABLE IF NOT EXISTS "patient_stripe_customers" (
	"patient_id" uuid PRIMARY KEY NOT NULL,
	"stripe_customer_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "patient_stripe_customers_stripe_customer_id_unique" UNIQUE("stripe_customer_id")
);--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "patient_stripe_customers" ADD CONSTRAINT "patient_stripe_customers_patient_id_patients_id_fk" FOREIGN KEY ("patient_id") REFERENCES "public"."patients"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
