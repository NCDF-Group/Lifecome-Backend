-- More kinds of in-app notification for the patient's bell: calls, shop orders, visit reminders and insurance policy decisions
ALTER TYPE "public"."patient_notification_kind" ADD VALUE IF NOT EXISTS 'call';--> statement-breakpoint
ALTER TYPE "public"."patient_notification_kind" ADD VALUE IF NOT EXISTS 'order';--> statement-breakpoint
ALTER TYPE "public"."patient_notification_kind" ADD VALUE IF NOT EXISTS 'reminder';--> statement-breakpoint
ALTER TYPE "public"."patient_notification_kind" ADD VALUE IF NOT EXISTS 'policy';
