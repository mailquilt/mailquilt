CREATE TABLE "automation_deliveries" (
	"organization_id" text NOT NULL,
	"run_id" text,
	"step_id" text,
	"contact_id" text NOT NULL,
	"email" text NOT NULL,
	"provider_message_id" text,
	"opened_at" timestamp with time zone,
	"clicked_at" timestamp with time zone,
	"hard_bounced_at" timestamp with time zone,
	"soft_bounced_at" timestamp with time zone,
	"complained_at" timestamp with time zone,
	"unsubscribed_at" timestamp with time zone,
	"sent_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "automation_deliveries_pkey" PRIMARY KEY("run_id","step_id")
);
--> statement-breakpoint
CREATE TABLE "automation_run_steps" (
	"organization_id" text NOT NULL,
	"run_id" text,
	"step_id" text,
	"status" text NOT NULL,
	"detail" text,
	"executed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "automation_run_steps_pkey" PRIMARY KEY("run_id","step_id"),
	CONSTRAINT "automation_run_steps_status_check" CHECK ("status" in ('completed', 'waiting', 'skipped', 'failed'))
);
--> statement-breakpoint
CREATE TABLE "automation_runs" (
	"id" text PRIMARY KEY,
	"organization_id" text NOT NULL,
	"automation_id" text NOT NULL,
	"version_id" text NOT NULL,
	"contact_id" text NOT NULL,
	"status" text NOT NULL,
	"current_step_id" text,
	"wake_at" timestamp with time zone,
	"trigger_context" jsonb DEFAULT '{}' NOT NULL,
	"hop_depth" integer DEFAULT 0 NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"completed_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "automation_runs_organization_id_id_key" UNIQUE("organization_id","id"),
	CONSTRAINT "automation_runs_status_check" CHECK ("status" in ('running', 'waiting', 'paused', 'completed', 'exited', 'failed')),
	CONSTRAINT "automation_runs_hop_depth_check" CHECK ("hop_depth" >= 0),
	CONSTRAINT "automation_runs_completed_at_check" CHECK (("status" in ('completed', 'exited', 'failed')) = ("completed_at" is not null)),
	CONSTRAINT "automation_runs_trigger_context_object_check" CHECK (jsonb_typeof("trigger_context") = 'object')
);
--> statement-breakpoint
CREATE TABLE "automation_step_counts" (
	"organization_id" text,
	"automation_id" text NOT NULL,
	"version_id" text,
	"step_id" text,
	"entered" integer DEFAULT 0 NOT NULL,
	"waiting" integer DEFAULT 0 NOT NULL,
	"sent" integer DEFAULT 0 NOT NULL,
	"exited" integer DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "automation_step_counts_pkey" PRIMARY KEY("organization_id","version_id","step_id"),
	CONSTRAINT "automation_step_counts_non_negative_check" CHECK ("entered" >= 0 and "waiting" >= 0 and "sent" >= 0 and "exited" >= 0)
);
--> statement-breakpoint
CREATE TABLE "automation_versions" (
	"id" text PRIMARY KEY,
	"organization_id" text NOT NULL,
	"automation_id" text NOT NULL,
	"version_number" integer NOT NULL,
	"trigger" jsonb NOT NULL,
	"entry_step_id" text NOT NULL,
	"steps" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "automation_versions_organization_id_id_key" UNIQUE("organization_id","id"),
	CONSTRAINT "automation_versions_org_automation_version_key" UNIQUE("organization_id","automation_id","version_number"),
	CONSTRAINT "automation_versions_version_number_check" CHECK ("version_number" >= 1),
	CONSTRAINT "automation_versions_entry_step_id_check" CHECK (char_length("entry_step_id") between 1 and 64)
);
--> statement-breakpoint
CREATE TABLE "automations" (
	"id" text PRIMARY KEY,
	"organization_id" text NOT NULL,
	"name" text NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"draft_definition" jsonb NOT NULL,
	"published_version_id" text,
	"provider_connection_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "automations_organization_id_id_key" UNIQUE("organization_id","id"),
	CONSTRAINT "automations_status_check" CHECK ("status" in ('draft', 'active', 'paused', 'archived')),
	CONSTRAINT "automations_name_length_check" CHECK (char_length("name") between 1 and 100),
	CONSTRAINT "automations_name_trimmed_check" CHECK ("name" = btrim("name")),
	CONSTRAINT "automations_published_state_check" CHECK ("status" not in ('active', 'paused') or "published_version_id" is not null)
);
--> statement-breakpoint
ALTER TABLE "delivery_events" ADD COLUMN "automation_run_id" text;--> statement-breakpoint
ALTER TABLE "delivery_events" ADD COLUMN "automation_step_id" text;--> statement-breakpoint
ALTER TABLE "delivery_events" ADD COLUMN "likely_machine_open" boolean;--> statement-breakpoint
ALTER TABLE "delivery_events" ALTER COLUMN "campaign_id" DROP NOT NULL;--> statement-breakpoint
CREATE INDEX "automation_deliveries_organization_id_run_id_idx" ON "automation_deliveries" ("organization_id","run_id");--> statement-breakpoint
CREATE INDEX "automation_deliveries_organization_id_contact_id_idx" ON "automation_deliveries" ("organization_id","contact_id");--> statement-breakpoint
CREATE INDEX "automation_deliveries_provider_message_id_idx" ON "automation_deliveries" ("organization_id","provider_message_id") WHERE "provider_message_id" is not null;--> statement-breakpoint
CREATE INDEX "automation_deliveries_soft_bounces_idx" ON "automation_deliveries" ("organization_id",lower("email"),"soft_bounced_at") WHERE "soft_bounced_at" is not null;--> statement-breakpoint
CREATE INDEX "automation_run_steps_organization_id_run_id_idx" ON "automation_run_steps" ("organization_id","run_id");--> statement-breakpoint
CREATE INDEX "automation_runs_org_automation_id_idx" ON "automation_runs" ("organization_id","automation_id","id");--> statement-breakpoint
CREATE INDEX "automation_runs_org_version_id_idx" ON "automation_runs" ("organization_id","version_id");--> statement-breakpoint
CREATE INDEX "automation_runs_org_contact_id_idx" ON "automation_runs" ("organization_id","contact_id");--> statement-breakpoint
CREATE INDEX "automation_runs_org_automation_contact_status_idx" ON "automation_runs" ("organization_id","automation_id","contact_id","status");--> statement-breakpoint
CREATE INDEX "automation_runs_org_automation_status_wake_at_idx" ON "automation_runs" ("organization_id","automation_id","status","wake_at");--> statement-breakpoint
CREATE INDEX "automation_step_counts_organization_id_automation_id_idx" ON "automation_step_counts" ("organization_id","automation_id");--> statement-breakpoint
CREATE INDEX "automation_versions_organization_id_automation_id_idx" ON "automation_versions" ("organization_id","automation_id");--> statement-breakpoint
CREATE INDEX "automations_organization_id_status_idx" ON "automations" ("organization_id","status");--> statement-breakpoint
CREATE INDEX "automations_published_version_idx" ON "automations" ("organization_id","published_version_id");--> statement-breakpoint
CREATE INDEX "automations_provider_connection_idx" ON "automations" ("organization_id","provider_connection_id");--> statement-breakpoint
CREATE INDEX "delivery_events_org_automation_run_step_idx" ON "delivery_events" ("organization_id","automation_run_id","automation_step_id");--> statement-breakpoint
ALTER TABLE "automation_deliveries" ADD CONSTRAINT "automation_deliveries_run_fkey" FOREIGN KEY ("organization_id","run_id") REFERENCES "automation_runs"("organization_id","id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "automation_run_steps" ADD CONSTRAINT "automation_run_steps_run_fkey" FOREIGN KEY ("organization_id","run_id") REFERENCES "automation_runs"("organization_id","id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "automation_runs" ADD CONSTRAINT "automation_runs_automation_fkey" FOREIGN KEY ("organization_id","automation_id") REFERENCES "automations"("organization_id","id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "automation_runs" ADD CONSTRAINT "automation_runs_version_fkey" FOREIGN KEY ("organization_id","version_id") REFERENCES "automation_versions"("organization_id","id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "automation_runs" ADD CONSTRAINT "automation_runs_contact_fkey" FOREIGN KEY ("organization_id","contact_id") REFERENCES "contacts"("organization_id","id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "automation_step_counts" ADD CONSTRAINT "automation_step_counts_automation_fkey" FOREIGN KEY ("organization_id","automation_id") REFERENCES "automations"("organization_id","id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "automation_step_counts" ADD CONSTRAINT "automation_step_counts_version_fkey" FOREIGN KEY ("organization_id","version_id") REFERENCES "automation_versions"("organization_id","id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "automation_versions" ADD CONSTRAINT "automation_versions_automation_fkey" FOREIGN KEY ("organization_id","automation_id") REFERENCES "automations"("organization_id","id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "automations" ADD CONSTRAINT "automations_organization_id_organizations_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "automations" ADD CONSTRAINT "automations_provider_connection_fkey" FOREIGN KEY ("organization_id","provider_connection_id") REFERENCES "provider_connections"("organization_id","id") ON DELETE SET NULL ("provider_connection_id");--> statement-breakpoint
ALTER TABLE "automations" ADD CONSTRAINT "automations_published_version_fkey" FOREIGN KEY ("organization_id","published_version_id") REFERENCES "automation_versions"("organization_id","id") ON DELETE SET NULL ("published_version_id");--> statement-breakpoint
ALTER TABLE "delivery_events" ADD CONSTRAINT "delivery_events_owner_check" CHECK (("campaign_id" is not null and "automation_run_id" is null and "automation_step_id" is null) or ("campaign_id" is null and "automation_run_id" is not null and "automation_step_id" is not null));--> statement-breakpoint
ALTER TABLE "api_keys" DROP CONSTRAINT "api_keys_scopes_valid_check", ADD CONSTRAINT "api_keys_scopes_valid_check" CHECK ("scopes" <@ array['contacts:read', 'contacts:write', 'lists:read', 'lists:write', 'segments:read', 'segments:write', 'tags:read', 'tags:write', 'events:read', 'events:write', 'campaigns:read', 'campaigns:write', 'suppressions:read', 'suppressions:write', 'transactional:send', 'transactional:read', 'automations:read', 'automations:write']::text[]);