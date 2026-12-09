ALTER TABLE "instance" ADD COLUMN "telemetry_id" uuid DEFAULT gen_random_uuid() NOT NULL;--> statement-breakpoint
ALTER TABLE "instance" ADD COLUMN "telemetry_enabled" boolean DEFAULT true NOT NULL;