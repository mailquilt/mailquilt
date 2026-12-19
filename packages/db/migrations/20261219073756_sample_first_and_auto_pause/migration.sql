ALTER TABLE "campaign_recipients" ADD COLUMN "is_sample" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "campaigns" ADD COLUMN "sample_first" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "campaigns" ADD COLUMN "sample_size" integer;--> statement-breakpoint
ALTER TABLE "campaigns" ADD COLUMN "sample_evaluate_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "campaigns" ADD COLUMN "sample_evaluated_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "campaigns" ADD COLUMN "pause_reason" text;--> statement-breakpoint
ALTER TABLE "campaigns" ADD COLUMN "pause_detail" text;--> statement-breakpoint
ALTER TABLE "campaigns" ADD COLUMN "auto_pause_overridden_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "lists" ADD COLUMN "last_sent_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "campaigns" ADD CONSTRAINT "campaigns_pause_reason_check" CHECK ("pause_reason" is null or "pause_reason" in ('manual', 'complaint-rate', 'hard-bounce-rate', 'sample-failed'));--> statement-breakpoint
ALTER TABLE "campaigns" ADD CONSTRAINT "campaigns_pause_detail_pair_check" CHECK (coalesce("pause_reason" in ('complaint-rate', 'hard-bounce-rate', 'sample-failed'), false) = ("pause_detail" is not null) and ("pause_detail" is null or btrim("pause_detail") <> ''));--> statement-breakpoint
ALTER TABLE "campaigns" ADD CONSTRAINT "campaigns_sample_size_check" CHECK ("sample_size" is null or "sample_size" > 0);--> statement-breakpoint
ALTER TABLE "campaigns" ADD CONSTRAINT "campaigns_sample_state_check" CHECK (("sample_size" is null or "sample_first") and ("sample_evaluate_at" is null or "sample_size" is not null) and ("sample_evaluated_at" is null or "sample_size" is not null));