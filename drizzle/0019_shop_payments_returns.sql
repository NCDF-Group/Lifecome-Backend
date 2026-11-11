-- Wellbeing Shop: card payments through Stripe Checkout, order tracking, returns, and the catalogue
-- from the app designs in place of the products the API used to create itself.

ALTER TABLE "shop_products" ADD COLUMN IF NOT EXISTS "pack_size" text;
--> statement-breakpoint
ALTER TABLE "shop_products" ADD COLUMN IF NOT EXISTS "product_type" text;
--> statement-breakpoint

-- An order is now only paid once Stripe confirms it
ALTER TABLE "shop_orders" ALTER COLUMN "payment_status" SET DEFAULT 'pending';
--> statement-breakpoint
ALTER TABLE "shop_orders" ADD COLUMN IF NOT EXISTS "stripe_checkout_session_id" text;
--> statement-breakpoint
ALTER TABLE "shop_orders" ADD COLUMN IF NOT EXISTS "receipt_url" text;
--> statement-breakpoint
ALTER TABLE "shop_orders" ADD COLUMN IF NOT EXISTS "refunded_pence" integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE "shop_orders" ADD COLUMN IF NOT EXISTS "contact_email" text;
--> statement-breakpoint
ALTER TABLE "shop_orders" ADD COLUMN IF NOT EXISTS "tracking_carrier" text;
--> statement-breakpoint
ALTER TABLE "shop_orders" ADD COLUMN IF NOT EXISTS "tracking_number" text;
--> statement-breakpoint
ALTER TABLE "shop_orders" ADD COLUMN IF NOT EXISTS "paid_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "shop_orders" ADD COLUMN IF NOT EXISTS "dispatched_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "shop_orders" ADD COLUMN IF NOT EXISTS "delivered_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "shop_orders" ADD COLUMN IF NOT EXISTS "cancelled_at" timestamp with time zone;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "shop_orders" ADD CONSTRAINT "shop_orders_stripe_checkout_session_id_unique" UNIQUE("stripe_checkout_session_id");
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint

-- Before card payments existed every order was recorded as paid, although no payment was taken.
-- They are marked unpaid so nobody dispatches them as if they had been paid for.
UPDATE "shop_orders" SET "payment_status" = 'unpaid'
WHERE "payment_status" = 'paid' AND "stripe_checkout_session_id" IS NULL;
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "shop_returns" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"reference" text NOT NULL,
	"order_id" uuid NOT NULL,
	"patient_id" uuid NOT NULL,
	"items" jsonb NOT NULL,
	"reason" text NOT NULL,
	"details" text,
	"photo" bytea,
	"photo_content_type" text,
	"status" text DEFAULT 'submitted' NOT NULL,
	"refunded_pence" integer DEFAULT 0 NOT NULL,
	"staff_note" text,
	"terms_accepted_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "shop_returns_reference_unique" UNIQUE("reference")
);
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "shop_returns" ADD CONSTRAINT "shop_returns_order_id_shop_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."shop_orders"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "shop_returns" ADD CONSTRAINT "shop_returns_patient_id_patients_id_fk" FOREIGN KEY ("patient_id") REFERENCES "public"."patients"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "shop_returns_order_id_idx" ON "shop_returns" ("order_id");
--> statement-breakpoint

-- The products the API used to create itself are hidden; staff now manage the catalogue
UPDATE "shop_products" SET "is_active" = false
WHERE "sku" IN ('SUP-MAG-500', 'SUP-VITD3-2000', 'HRB-SLEEP-60', 'SUP-OMG3-1000', 'HRB-TEA-CHAM');
--> statement-breakpoint

-- The products in the app designs. Stock starts at 0, so nothing can be bought until staff enter
-- the real stock (PATCH /admin/shop/products/:id). Ingredients and directions are left for staff
-- to add from the product labels.
INSERT INTO "shop_products"
	("sku", "name", "slug", "category", "description", "pack_size", "product_type", "price_pence", "stock_quantity", "image_url", "is_prescription", "is_active")
VALUES
	('LC-VITD3-30', 'Vitamin D3', 'vitamin-d3-lc-vitd3-30', 'supplements', 'Vitamin D3 food supplement in a pack of 30 tablets.', '30 tablets', 'Food supplement', 800, 0, '/images/shop/vitamin-d3.svg', false, true),
	('LC-MAG-60', 'Magnesium', 'magnesium-lc-mag-60', 'supplements', 'Magnesium food supplement in a pack of 60 capsules.', '60 capsules', 'Food supplement', 1200, 0, '/images/shop/magnesium.svg', false, true),
	('LC-JOURNAL-A5', 'Wellbeing journal', 'wellbeing-journal-lc-journal-a5', 'everyday_wellbeing', 'An A5 journal with 90 undated pages.', 'A5 · 90 undated pages', 'Journal', 1600, 0, NULL, false, true),
	('LC-BOTTLE-500', 'Everyday water bottle', 'everyday-water-bottle-lc-bottle-500', 'everyday_wellbeing', 'A reusable 500 ml water bottle.', '500 ml', 'Reusable bottle', 1800, 0, NULL, false, true)
ON CONFLICT ("sku") DO NOTHING;
