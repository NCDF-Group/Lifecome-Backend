-- Tests and health checks: each test's progress, and its clinician-reviewed result.
CREATE TABLE IF NOT EXISTS "test_orders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"patient_id" uuid NOT NULL,
	"reference" text NOT NULL,
	"check_type" text NOT NULL,
	"status" text DEFAULT 'appointment_arranged' NOT NULL,
	"funding_route" text,
	"appointment_at" timestamp with time zone,
	"delay_note" text,
	"sample_collected_at" timestamp with time zone,
	"laboratory_received_at" timestamp with time zone,
	"results_available_at" timestamp with time zone,
	"cancelled_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "test_orders_reference_unique" UNIQUE("reference")
);
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "test_orders" ADD CONSTRAINT "test_orders_patient_id_patients_id_fk" FOREIGN KEY ("patient_id") REFERENCES "public"."patients"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "test_orders_patient_id_idx" ON "test_orders" ("patient_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "test_results" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"order_id" uuid NOT NULL,
	"findings" text NOT NULL,
	"interpretation" text NOT NULL,
	"next_step" text NOT NULL,
	"follow_up_required" boolean DEFAULT false NOT NULL,
	"reviewed_by_staff_id" uuid NOT NULL,
	"reviewer_name" text,
	"reviewed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "test_results_order_id_unique" UNIQUE("order_id")
);
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "test_results" ADD CONSTRAINT "test_results_order_id_test_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."test_orders"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
