-- Stripe events the webhook has handled, so an event Stripe sends again is not acted on twice
CREATE TABLE IF NOT EXISTS "stripe_webhook_events" (
	"event_id" text PRIMARY KEY NOT NULL,
	"type" text NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL
);
