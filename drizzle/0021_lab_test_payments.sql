-- Tests and health checks: patients book and pay for a self-pay check themselves (Stripe Checkout),
-- from a price list staff keep up to date.
ALTER TABLE "test_orders" ADD COLUMN IF NOT EXISTS "location" text;
--> statement-breakpoint
ALTER TABLE "test_orders" ADD COLUMN IF NOT EXISTS "payment_status" text;
--> statement-breakpoint
ALTER TABLE "test_orders" ADD COLUMN IF NOT EXISTS "total_pence" integer;
--> statement-breakpoint
ALTER TABLE "test_orders" ADD COLUMN IF NOT EXISTS "stripe_checkout_session_id" text;
--> statement-breakpoint
ALTER TABLE "test_orders" ADD COLUMN IF NOT EXISTS "payment_reference" text;
--> statement-breakpoint
ALTER TABLE "test_orders" ADD COLUMN IF NOT EXISTS "receipt_url" text;
--> statement-breakpoint
ALTER TABLE "test_orders" ADD COLUMN IF NOT EXISTS "paid_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "test_orders" ADD COLUMN IF NOT EXISTS "has_symptoms" boolean;
--> statement-breakpoint
ALTER TABLE "test_orders" ADD COLUMN IF NOT EXISTS "notes" text;
--> statement-breakpoint
ALTER TABLE "test_orders" ADD COLUMN IF NOT EXISTS "notification_preference" text;
--> statement-breakpoint
ALTER TABLE "test_orders" ADD COLUMN IF NOT EXISTS "callback_preference" text;
--> statement-breakpoint
ALTER TABLE "test_orders" ADD COLUMN IF NOT EXISTS "terms_accepted_at" timestamp with time zone;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "test_orders" ADD CONSTRAINT "test_orders_stripe_checkout_session_id_unique" UNIQUE("stripe_checkout_session_id");
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "test_check_prices" (
	"check_type" text PRIMARY KEY NOT NULL,
	"price_pence" integer NOT NULL,
	"includes" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"location" text,
	"is_active" boolean DEFAULT true NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
