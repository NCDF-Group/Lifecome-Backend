ALTER TYPE staff_account_status ADD VALUE IF NOT EXISTS 'pending' BEFORE 'active';
--> statement-breakpoint
CREATE TABLE staff_invitations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  staff_account_id uuid NOT NULL REFERENCES staff_accounts(id) ON DELETE CASCADE,
  token_hash text NOT NULL,
  created_by uuid NOT NULL REFERENCES staff_accounts(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  accepted_at timestamptz,
  revoked_at timestamptz
);
--> statement-breakpoint
CREATE UNIQUE INDEX staff_invitations_token_hash_idx ON staff_invitations USING btree (token_hash);
--> statement-breakpoint
CREATE INDEX staff_invitations_account_idx ON staff_invitations USING btree (staff_account_id);
--> statement-breakpoint
CREATE UNIQUE INDEX staff_invitations_one_open_idx ON staff_invitations USING btree (staff_account_id) WHERE accepted_at IS NULL AND revoked_at IS NULL;
