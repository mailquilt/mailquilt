CREATE TABLE "images" (
	"id" text PRIMARY KEY,
	"organization_id" text NOT NULL,
	"storage_key" text NOT NULL UNIQUE,
	"content_type" text NOT NULL,
	"byte_size" integer NOT NULL,
	"filename" text NOT NULL,
	"uploaded_by_user_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "images_content_type_check" CHECK ("content_type" in ('image/png', 'image/jpeg', 'image/gif', 'image/webp')),
	CONSTRAINT "images_byte_size_check" CHECK ("byte_size" > 0 and "byte_size" <= 5242880)
);
--> statement-breakpoint
CREATE INDEX "images_organization_id_id_idx" ON "images" ("organization_id","id");--> statement-breakpoint
ALTER TABLE "images" ADD CONSTRAINT "images_organization_id_organizations_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "images" ADD CONSTRAINT "images_uploaded_by_user_id_users_id_fkey" FOREIGN KEY ("uploaded_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL;