-- mailquilt:no-transaction
CREATE TABLE IF NOT EXISTS "automation_run_waits" (
	"run_id" text PRIMARY KEY,
	"organization_id" text NOT NULL,
	"automation_id" text NOT NULL,
	"version_id" text NOT NULL,
	"contact_id" text NOT NULL,
	"step_id" text NOT NULL,
	"condition_kind" text NOT NULL,
	"event_name" text,
	"target_step_id" text,
	"delivery_id" text,
	"url" text,
	"exclude_machine_opens" boolean DEFAULT true NOT NULL,
	"property_filter" jsonb,
	"matched_step_id" text,
	"timeout_step_id" text,
	"timeout_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "automation_run_waits_condition_kind_check" CHECK ("condition_kind" in ('event_recorded', 'clicked_step', 'opened_step')),
	CONSTRAINT "automation_run_waits_event_name_check" CHECK (("condition_kind" = 'event_recorded') = ("event_name" is not null)),
	CONSTRAINT "automation_run_waits_delivery_pair_check" CHECK (("target_step_id" is null) = ("delivery_id" is null) and ("condition_kind" in ('clicked_step', 'opened_step')) = ("target_step_id" is not null)),
	CONSTRAINT "automation_run_waits_url_check" CHECK ("url" is null or "condition_kind" = 'clicked_step'),
	CONSTRAINT "automation_run_waits_property_filter_check" CHECK ("property_filter" is null or ("condition_kind" = 'event_recorded' and jsonb_typeof("property_filter") = 'object'))
);
--> statement-breakpoint
ALTER TABLE "automation_deliveries" ADD COLUMN IF NOT EXISTS "delivery_id" text;--> statement-breakpoint
ALTER TABLE "automation_runs" ADD COLUMN IF NOT EXISTS "exit_reason" text;--> statement-breakpoint
ALTER TABLE "automation_runs" ADD COLUMN IF NOT EXISTS "exit_detail" text;--> statement-breakpoint
ALTER TABLE "automation_versions" ADD COLUMN IF NOT EXISTS "goal" jsonb;--> statement-breakpoint
CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS "automation_deliveries_org_delivery_id_idx" ON "automation_deliveries" ("organization_id","delivery_id") WHERE "delivery_id" is not null;--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "automation_run_waits_organization_id_run_id_idx" ON "automation_run_waits" ("organization_id","run_id");--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "automation_run_waits_organization_id_automation_id_idx" ON "automation_run_waits" ("organization_id","automation_id");--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "automation_run_waits_organization_id_contact_id_idx" ON "automation_run_waits" ("organization_id","contact_id");--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "automation_run_waits_org_contact_event_idx" ON "automation_run_waits" ("organization_id","contact_id","event_name") WHERE "condition_kind" = 'event_recorded';--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "automation_run_waits_org_delivery_idx" ON "automation_run_waits" ("organization_id","contact_id","run_id","delivery_id") WHERE "delivery_id" is not null;--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "automation_runs_org_contact_active_idx" ON "automation_runs" ("organization_id","contact_id","id") WHERE "status" in ('running', 'waiting');--> statement-breakpoint
ALTER TABLE "automation_run_waits" DROP CONSTRAINT IF EXISTS "automation_run_waits_run_fkey", ADD CONSTRAINT "automation_run_waits_run_fkey" FOREIGN KEY ("organization_id","run_id") REFERENCES "automation_runs"("organization_id","id") ON DELETE CASCADE NOT VALID;--> statement-breakpoint
ALTER TABLE "automation_run_waits" VALIDATE CONSTRAINT "automation_run_waits_run_fkey";--> statement-breakpoint
ALTER TABLE "automation_run_waits" DROP CONSTRAINT IF EXISTS "automation_run_waits_automation_fkey", ADD CONSTRAINT "automation_run_waits_automation_fkey" FOREIGN KEY ("organization_id","automation_id") REFERENCES "automations"("organization_id","id") ON DELETE CASCADE NOT VALID;--> statement-breakpoint
ALTER TABLE "automation_run_waits" VALIDATE CONSTRAINT "automation_run_waits_automation_fkey";--> statement-breakpoint
ALTER TABLE "automation_run_waits" DROP CONSTRAINT IF EXISTS "automation_run_waits_contact_fkey", ADD CONSTRAINT "automation_run_waits_contact_fkey" FOREIGN KEY ("organization_id","contact_id") REFERENCES "contacts"("organization_id","id") ON DELETE CASCADE NOT VALID;--> statement-breakpoint
ALTER TABLE "automation_run_waits" VALIDATE CONSTRAINT "automation_run_waits_contact_fkey";--> statement-breakpoint
ALTER TABLE "automation_runs" DROP CONSTRAINT IF EXISTS "automation_runs_exit_reason_check", ADD CONSTRAINT "automation_runs_exit_reason_check" CHECK ("exit_reason" is null or "exit_reason" in ('exit_step', 'goal_met', 'consent_blocked', 'archived')) NOT VALID;--> statement-breakpoint
ALTER TABLE "automation_runs" VALIDATE CONSTRAINT "automation_runs_exit_reason_check";--> statement-breakpoint
ALTER TABLE "automation_runs" DROP CONSTRAINT IF EXISTS "automation_runs_exit_reason_status_check", ADD CONSTRAINT "automation_runs_exit_reason_status_check" CHECK ("exit_reason" is null or "status" = 'exited') NOT VALID;--> statement-breakpoint
ALTER TABLE "automation_runs" VALIDATE CONSTRAINT "automation_runs_exit_reason_status_check";--> statement-breakpoint
ALTER TABLE "automation_runs" DROP CONSTRAINT IF EXISTS "automation_runs_exit_detail_status_check", ADD CONSTRAINT "automation_runs_exit_detail_status_check" CHECK ("exit_detail" is null or "status" = 'exited') NOT VALID;--> statement-breakpoint
ALTER TABLE "automation_runs" VALIDATE CONSTRAINT "automation_runs_exit_detail_status_check";--> statement-breakpoint
ALTER TABLE "automation_versions" DROP CONSTRAINT IF EXISTS "automation_versions_goal_object_check", ADD CONSTRAINT "automation_versions_goal_object_check" CHECK ("goal" is null or jsonb_typeof("goal") = 'object') NOT VALID;--> statement-breakpoint
ALTER TABLE "automation_versions" VALIDATE CONSTRAINT "automation_versions_goal_object_check";--> statement-breakpoint
ALTER TABLE "subscriptions" DROP CONSTRAINT IF EXISTS "subscriptions_consent_source_check", ADD CONSTRAINT "subscriptions_consent_source_check" CHECK ("consent_source" in ('api', 'automation', 'double-opt-in', 'import', 'incoming-webhook', 'member', 'preferences', 'signup-form')) NOT VALID;--> statement-breakpoint
ALTER TABLE "subscriptions" VALIDATE CONSTRAINT "subscriptions_consent_source_check";--> statement-breakpoint
ALTER TABLE "contact_consent_events" DROP CONSTRAINT IF EXISTS "contact_consent_events_source_check", ADD CONSTRAINT "contact_consent_events_source_check" CHECK ("source" in ('signup-form', 'double-opt-in', 'import', 'member', 'preferences', 'unsubscribe-link', 'one-click', 'api', 'incoming-webhook', 'automation')) NOT VALID;--> statement-breakpoint
ALTER TABLE "contact_consent_events" VALIDATE CONSTRAINT "contact_consent_events_source_check";
