-- Enquiries about taking out cover, handled by the LifeCome insurance team.
CREATE TABLE IF NOT EXISTS "insurance_enquiries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"patient_id" uuid NOT NULL,
	"reference" text NOT NULL,
	"interest" text NOT NULL,
	"for_whom" text NOT NULL,
	"contact_name" text NOT NULL,
	"contact_email" text NOT NULL,
	"contact_phone" text NOT NULL,
	"consent_at" timestamp with time zone NOT NULL,
	"status" text DEFAULT 'submitted' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "insurance_enquiries_reference_unique" UNIQUE("reference")
);
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "insurance_enquiries" ADD CONSTRAINT "insurance_enquiries_patient_id_patients_id_fk" FOREIGN KEY ("patient_id") REFERENCES "public"."patients"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "insurance_enquiries_patient_id_idx" ON "insurance_enquiries" ("patient_id");
--> statement-breakpoint
-- Linking a policy keeps the policyholder's date of birth (to match it with the insurer) and when the
-- patient agreed to the check.
ALTER TABLE "insurance_policies" ADD COLUMN IF NOT EXISTS "policyholder_date_of_birth" date;
--> statement-breakpoint
ALTER TABLE "insurance_policies" ADD COLUMN IF NOT EXISTS "verification_consent_at" timestamp with time zone;
--> statement-breakpoint
-- Insurer contact details and procedures were filled with placeholders. They now come only from
-- verification, so the placeholders are cleared and no longer the default.
ALTER TABLE "insurance_policies" ALTER COLUMN "provider_contact_phone" DROP DEFAULT;
--> statement-breakpoint
ALTER TABLE "insurance_policies" ALTER COLUMN "provider_contact_phone" DROP NOT NULL;
--> statement-breakpoint
ALTER TABLE "insurance_policies" ALTER COLUMN "provider_contact_email" DROP DEFAULT;
--> statement-breakpoint
ALTER TABLE "insurance_policies" ALTER COLUMN "provider_contact_email" DROP NOT NULL;
--> statement-breakpoint
ALTER TABLE "insurance_policies" ALTER COLUMN "claims_procedure" DROP DEFAULT;
--> statement-breakpoint
ALTER TABLE "insurance_policies" ALTER COLUMN "claims_procedure" DROP NOT NULL;
--> statement-breakpoint
ALTER TABLE "insurance_policies" ALTER COLUMN "cancellation_route" DROP DEFAULT;
--> statement-breakpoint
ALTER TABLE "insurance_policies" ALTER COLUMN "cancellation_route" DROP NOT NULL;
--> statement-breakpoint
UPDATE "insurance_policies" SET "provider_contact_phone" = NULL WHERE "provider_contact_phone" = '+44 800 001 002';
--> statement-breakpoint
UPDATE "insurance_policies" SET "provider_contact_email" = NULL WHERE "provider_contact_email" = 'support@insurance-provider.co.uk';
--> statement-breakpoint
UPDATE "insurance_policies" SET "claims_procedure" = NULL WHERE "claims_procedure" = 'Submit claims directly through provider portal or contact claims support line.';
--> statement-breakpoint
UPDATE "insurance_policies" SET "cancellation_route" = NULL WHERE "cancellation_route" = 'Contact provider directly at least 14 days prior to monthly renewal.';
--> statement-breakpoint
-- Policies still waiting for verification were given sample cover terms and a one-year period when
-- linked. None of it came from an insurer, so it is cleared.
UPDATE "insurance_policies" SET "coverage_details" = NULL, "start_date" = NULL, "renewal_date" = NULL
WHERE "verification_status" = 'verification_pending' AND "verified_at" IS NULL;
--> statement-breakpoint
-- The example products named real insurers with invented benefits and prices. They are hidden;
-- products are now only the ones staff add from the approved catalogue.
UPDATE "insurance_products" SET "is_active" = false
WHERE "code" IN ('LC-ESSENTIAL-HEALTH', 'LC-COMPREHENSIVE-CARE', 'LC-EVERYDAY-CASHPLAN');
