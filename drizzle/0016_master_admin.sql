-- One master admin: the only staff account that can create staff accounts and change roles.
-- The partial unique index means at most one account can ever carry the flag.
ALTER TABLE "staff_accounts" ADD COLUMN IF NOT EXISTS "is_master" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "staff_accounts_single_master_idx" ON "staff_accounts" ("is_master") WHERE "is_master";
--> statement-breakpoint
-- An existing database keeps working: its oldest active platform administrator (normally the one
-- created by db:seed:staff) becomes the master, unless a master is already set.
UPDATE "staff_accounts" SET "is_master" = true
WHERE "id" = (
  SELECT "id" FROM "staff_accounts"
  WHERE "role" = 'platform_administrator' AND "status" = 'active'
  ORDER BY "created_at" ASC
  LIMIT 1
)
AND NOT EXISTS (SELECT 1 FROM "staff_accounts" WHERE "is_master");
