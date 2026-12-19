-- Hand-edited after drizzle-kit generate: preserve DEFERRABLE INITIALLY DEFERRED
-- on campaign_lists_list_fkey so DELETE FROM organizations still cascades both
-- lists and campaigns -> campaign_lists before commit while standalone List
-- deletion cascades draft/sent/cancelled campaign_lists links cleanly.
ALTER TABLE "lists" ADD COLUMN "last_imported_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "campaign_lists"
  DROP CONSTRAINT "campaign_lists_list_fkey",
  ADD CONSTRAINT "campaign_lists_list_fkey"
    FOREIGN KEY ("organization_id", "list_id")
    REFERENCES "public"."lists"("organization_id", "id")
    ON DELETE CASCADE
    ON UPDATE NO ACTION
    DEFERRABLE INITIALLY DEFERRED;
