-- Hand-edited after drizzle-kit generate: make campaign_lists_list_fkey
-- DEFERRABLE INITIALLY DEFERRED so DELETE FROM organizations still cascades
-- both lists and campaigns -> campaign_lists before commit while standalone
-- List deletion cannot silently remove campaign_lists rows and break Campaigns.
ALTER TABLE "campaign_lists"
  DROP CONSTRAINT "campaign_lists_list_fkey",
  ADD CONSTRAINT "campaign_lists_list_fkey"
    FOREIGN KEY ("organization_id", "list_id")
    REFERENCES "public"."lists"("organization_id", "id")
    ON DELETE NO ACTION
    ON UPDATE NO ACTION
    DEFERRABLE INITIALLY DEFERRED;
