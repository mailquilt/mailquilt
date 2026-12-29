CREATE TABLE "organization_ai_integrations" (
	"organization_id" text PRIMARY KEY,
	"provider" text NOT NULL,
	"model" text NOT NULL,
	"base_url" text,
	"encrypted_api_key" text NOT NULL,
	"credentials_key_version" integer NOT NULL,
	"key_hint" text NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"last_verified_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "organization_ai_integrations_provider_check" CHECK ("provider" in ('openrouter', 'openai-compatible', 'openai', 'gemini', 'anthropic')),
	CONSTRAINT "organization_ai_integrations_model_check" CHECK (char_length("model") between 1 and 128),
	CONSTRAINT "organization_ai_integrations_base_url_check" CHECK ("base_url" is null or char_length("base_url") between 1 and 512),
	CONSTRAINT "organization_ai_integrations_custom_base_url_required_check" CHECK ("provider" <> 'openai-compatible' or "base_url" is not null),
	CONSTRAINT "organization_ai_integrations_credentials_key_version_check" CHECK ("credentials_key_version" > 0),
	CONSTRAINT "organization_ai_integrations_key_hint_check" CHECK (char_length("key_hint") between 1 and 32)
);
--> statement-breakpoint
ALTER TABLE "organization_ai_integrations" ADD CONSTRAINT "organization_ai_integrations_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE;