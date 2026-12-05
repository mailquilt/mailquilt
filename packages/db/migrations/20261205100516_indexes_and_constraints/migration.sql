CREATE UNIQUE INDEX "accounts_provider_id_account_id_key" ON "accounts" ("provider_id","account_id");--> statement-breakpoint
CREATE INDEX "api_keys_created_by_user_id_idx" ON "api_keys" ("created_by_user_id");--> statement-breakpoint
CREATE INDEX "campaign_lists_organization_id_list_id_idx" ON "campaign_lists" ("organization_id","list_id");--> statement-breakpoint
CREATE INDEX "campaigns_provider_connection_idx" ON "campaigns" ("organization_id","provider_connection_id");--> statement-breakpoint
CREATE INDEX "contact_field_values_organization_id_field_id_idx" ON "contact_field_values" ("organization_id","field_id");--> statement-breakpoint
CREATE INDEX "delivery_events_organization_id_campaign_id_contact_id_idx" ON "delivery_events" ("organization_id","campaign_id","contact_id");--> statement-breakpoint
CREATE INDEX "images_uploaded_by_user_id_idx" ON "images" ("uploaded_by_user_id");--> statement-breakpoint
CREATE INDEX "invitations_invited_by_user_id_idx" ON "invitations" ("invited_by_user_id");--> statement-breakpoint
CREATE INDEX "lists_confirmation_provider_connection_idx" ON "lists" ("organization_id","confirmation_provider_connection_id");--> statement-breakpoint
CREATE INDEX "security_events_actor_user_id_idx" ON "security_events" ("actor_user_id");--> statement-breakpoint
CREATE INDEX "sns_messages_organization_id_expires_at_idx" ON "sns_messages" ("organization_id","expires_at");--> statement-breakpoint
CREATE INDEX "users_email_lower_idx" ON "users" (lower("email"));--> statement-breakpoint
CREATE INDEX "verifications_expires_at_idx" ON "verifications" ("expires_at");--> statement-breakpoint
ALTER TABLE "campaign_recipients" ADD CONSTRAINT "campaign_recipients_failure_pair_check" CHECK (("failure_reason" is null) = ("failure_detail" is null));--> statement-breakpoint
ALTER TABLE "contact_imports" ADD CONSTRAINT "contact_imports_completed_at_check" CHECK (("status" in ('completed', 'failed')) = ("completed_at" is not null));--> statement-breakpoint
ALTER TABLE "contact_imports" ADD CONSTRAINT "contact_imports_error_message_check" CHECK (("status" = 'failed') = ("error_message" is not null));--> statement-breakpoint
ALTER TABLE "organizations" ADD CONSTRAINT "organizations_suspension_pair_check" CHECK (("suspended_at" is null) = ("suspended_reason" is null));--> statement-breakpoint
ALTER TABLE "two_factors" ADD CONSTRAINT "two_factors_failed_verification_count_check" CHECK ("failed_verification_count" >= 0);