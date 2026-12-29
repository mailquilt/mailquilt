import { assert, layer } from "@effect/vitest";
import type { ListId } from "@repo/domain";
import { Effect, Exit } from "effect";

import { clientWithApiKey, ownOrganization } from "./accounts.ts";
import { newList } from "./campaign-emails.ts";
import { seedSubscribedContacts } from "./delivery-helpers.ts";
import { QueueWorker, TestApp } from "./harness.ts";
import { addReadySendingDomain } from "./ready-sending-domain.ts";

const NO_EXCLUDED_LISTS: readonly ListId[] = [];

const makeFooterRow = (text: string, syncedRowId?: string) => ({
  columns: [
    {
      blocks: [
        {
          id: "blk_footer_txt",
          props: {
            content: {
              content: [
                {
                  content: [{ text, type: "text" }],
                  type: "paragraph",
                },
              ],
              type: "doc",
            },
          },
          type: "text",
        },
      ],
      id: "col_footer_1",
      props: {},
      width: 100,
    },
  ],
  id: "row_footer_1",
  props:
    syncedRowId === undefined
      ? {}
      : { syncedRowId, syncedRowName: "Brand footer" },
});

const makeVisualDoc = (
  footerText: string,
  syncedRowId?: string,
  extraText?: string
) => {
  const rows = [];

  if (extraText !== undefined) {
    rows.push({
      columns: [
        {
          blocks: [
            {
              id: "blk_body_txt",
              props: {
                content: {
                  content: [
                    {
                      content: [{ text: extraText, type: "text" }],
                      type: "paragraph",
                    },
                  ],
                  type: "doc",
                },
              },
              type: "text",
            },
          ],
          id: "col_body_1",
          props: {},
          width: 100,
        },
      ],
      id: "row_body_1",
      props: {},
    });
  }

  rows.push(makeFooterRow(footerText, syncedRowId));

  return {
    kind: "blocks",
    rows,
    settings: {
      backgroundColor: "#ffffff",
      fontFamily: "Arial, Helvetica, sans-serif",
      width: 600,
    },
    version: 7,
  };
};

const variantAt = (
  campaign: {
    readonly abTest: {
      readonly variants: readonly {
        readonly document: unknown;
        readonly html: string | null;
      }[];
    } | null;
  },
  index: number
) => {
  const variant = campaign.abTest?.variants[index];

  if (variant === undefined) {
    return assert.fail(`Expected variant at index ${index}`);
  }

  return variant;
};

layer(TestApp, { timeout: "120 seconds" })(
  "synced visual blocks across A/B variants and API key scopes",
  (it) => {
    it.effect(
      "tracks usage and syncs visual A/B content variants B/C without touching unrelated variants or non-draft campaigns",
      () =>
        Effect.gen(function* testSyncedAbVariants() {
          const { client, params } = yield* ownOrganization;
          const { organizationId } = params;

          const [connection, list] = yield* Effect.all([
            client.providerConnections.create({
              params,
              payload: {
                from: { email: "news@acme.example" },
                name: "AB Sync SMTP",
                smtp: {
                  host: "smtp.example.com",
                  port: 587,
                  security: "starttls",
                },
              },
            }),
            newList({ client, params }, "AB Sync List"),
            client.organizations.updatePostalAddress({
              params,
              payload: { postalAddress: "412 Cedar Lane, Portland, OR 97205" },
            }),
          ]);

          yield* addReadySendingDomain({ client, params });
          yield* seedSubscribedContacts(organizationId, list.id, "absync", 25);

          const initialRow = makeFooterRow("Old Shared Footer");

          const syncedBlock = yield* client.contentBlocks.create({
            params,
            payload: {
              category: "footer",
              content: JSON.stringify(initialRow),
              format: "visual",
              kind: "visual_row",
              name: "Brand footer",
              row: initialRow,
              rowDocumentVersion: 7,
            },
          });

          const docWithBlock = makeVisualDoc(
            "Old Shared Footer",
            syncedBlock.id
          );

          const docWithoutBlock = makeVisualDoc("Detached Variant C Footer");

          const [
            allVisualAbDraft,
            htmlPrimaryVisualB,
            visualPrimaryHtmlB,
            sentAbCampaign,
          ] = yield* Effect.all([
            client.campaigns.create({
              params,
              payload: {
                abTest: {
                  axis: "content",
                  evaluationWindowHours: 2,
                  samplePercent: 20,
                  variants: [
                    {
                      document: docWithBlock,
                      format: "visual",
                      html: "<p>Old Shared Footer A</p>",
                      id: "A",
                      subject: "AB A+B visual A",
                    },
                    {
                      document: docWithBlock,
                      format: "visual",
                      html: "<p>Old Shared Footer B</p>",
                      id: "B",
                      subject: "AB A+B visual B",
                    },
                    {
                      document: docWithoutBlock,
                      format: "visual",
                      html: "<p>Detached Variant C Footer</p>",
                      id: "C",
                      subject: "AB A+B visual C",
                    },
                  ],
                  winningMetric: "manual",
                },
                document: docWithBlock,
                excludedListIds: NO_EXCLUDED_LISTS,
                format: "visual",
                from: { email: "news@acme.example" },
                html: "<p>Old Shared Footer A</p>",
                listIds: [list.id],
                providerConnectionId: connection.id,
                subject: "AB A+B visual A",
              },
            }),
            client.campaigns.create({
              params,
              payload: {
                abTest: {
                  axis: "content",
                  evaluationWindowHours: 2,
                  samplePercent: 20,
                  variants: [
                    {
                      format: "html",
                      html: "<p>Primary HTML Variant A</p>",
                      id: "A",
                      subject: "AB HTML A / Visual B",
                    },
                    {
                      document: docWithBlock,
                      format: "visual",
                      html: "<p>Old Shared Footer B Only</p>",
                      id: "B",
                      subject: "AB HTML A / Visual B (var B)",
                    },
                  ],
                  winningMetric: "manual",
                },
                excludedListIds: NO_EXCLUDED_LISTS,
                format: "html",
                from: { email: "news@acme.example" },
                html: "<p>Primary HTML Variant A</p>",
                listIds: [list.id],
                providerConnectionId: connection.id,
                subject: "AB HTML A / Visual B",
              },
            }),
            client.campaigns.create({
              params,
              payload: {
                abTest: {
                  axis: "content",
                  evaluationWindowHours: 2,
                  samplePercent: 20,
                  variants: [
                    {
                      document: docWithBlock,
                      format: "visual",
                      html: "<p>Old Shared Footer A Only</p>",
                      id: "A",
                      subject: "AB Visual A / HTML B",
                    },
                    {
                      format: "html",
                      html: "<p>Untouched HTML Variant B</p>",
                      id: "B",
                      subject: "AB Visual A / HTML B (var B)",
                    },
                  ],
                  winningMetric: "manual",
                },
                document: docWithBlock,
                excludedListIds: NO_EXCLUDED_LISTS,
                format: "visual",
                from: { email: "news@acme.example" },
                html: "<p>Old Shared Footer A Only</p>",
                listIds: [list.id],
                providerConnectionId: connection.id,
                subject: "AB Visual A / HTML B",
              },
            }),
            client.campaigns.create({
              params,
              payload: {
                abTest: {
                  axis: "content",
                  evaluationWindowHours: 2,
                  samplePercent: 20,
                  variants: [
                    {
                      format: "html",
                      html: "<p>Sent Primary HTML A</p>",
                      id: "A",
                      subject: "Sent AB Campaign",
                    },
                    {
                      document: docWithBlock,
                      format: "visual",
                      html: "<p>Old Shared Footer Sent B</p>",
                      id: "B",
                      subject: "Sent AB Campaign B",
                    },
                  ],
                  winningMetric: "manual",
                },
                excludedListIds: NO_EXCLUDED_LISTS,
                format: "html",
                from: { email: "news@acme.example" },
                html: "<p>Sent Primary HTML A</p>",
                listIds: [list.id],
                providerConnectionId: connection.id,
                subject: "Sent AB Campaign",
              },
            }),
          ]);

          const worker = yield* QueueWorker;

          yield* client.campaigns.send({
            params: { campaignId: sentAbCampaign.id, organizationId },
          });
          yield* worker.deliverAll;

          const usage = yield* client.contentBlocks.usage({
            params: { blockId: syncedBlock.id, organizationId },
          });

          assert.strictEqual(usage.campaignsCount, 3);
          assert.strictEqual(usage.totalDrafts, 3);
          assert.deepStrictEqual(
            usage.drafts.map((item) => item.id).toSorted(),
            [
              allVisualAbDraft.id,
              htmlPrimaryVisualB.id,
              visualPrimaryHtmlB.id,
            ].toSorted()
          );

          const updatedRow = makeFooterRow(
            "Updated Global Footer",
            syncedBlock.id
          );

          const syncedResult = yield* client.contentBlocks.sync({
            params: { blockId: syncedBlock.id, organizationId },
            payload: {
              row: updatedRow,
              rowDocumentVersion: 7,
            },
          });

          assert.strictEqual(syncedResult.block.version, 2);
          assert.strictEqual(syncedResult.updatedCampaigns.length, 3);

          const [reloadedAll, reloadedHtmlA, reloadedVisualA, reloadedSent] =
            yield* Effect.all([
              client.campaigns.get({
                params: { campaignId: allVisualAbDraft.id, organizationId },
              }),
              client.campaigns.get({
                params: { campaignId: htmlPrimaryVisualB.id, organizationId },
              }),
              client.campaigns.get({
                params: { campaignId: visualPrimaryHtmlB.id, organizationId },
              }),
              client.campaigns.get({
                params: { campaignId: sentAbCampaign.id, organizationId },
              }),
            ]);

          const allVariantB = variantAt(reloadedAll, 1);
          const allVariantC = variantAt(reloadedAll, 2);
          const htmlAVariantB = variantAt(reloadedHtmlA, 1);
          const visualAVariantB = variantAt(reloadedVisualA, 1);
          const sentVariantB = variantAt(reloadedSent, 1);

          assert.strictEqual(
            reloadedAll.revision,
            allVisualAbDraft.revision + 1
          );
          assert.include(reloadedAll.html, "Updated Global Footer");
          assert.include(allVariantB.html ?? "", "Updated Global Footer");
          assert.include(
            JSON.stringify(allVariantB.document),
            "Updated Global Footer"
          );
          assert.strictEqual(
            allVariantC.html,
            "<p>Detached Variant C Footer</p>"
          );
          assert.include(
            JSON.stringify(allVariantC.document),
            "Detached Variant C Footer"
          );

          assert.strictEqual(
            reloadedHtmlA.revision,
            htmlPrimaryVisualB.revision + 1
          );
          assert.strictEqual(
            reloadedHtmlA.html,
            "<p>Primary HTML Variant A</p>"
          );
          assert.strictEqual(reloadedHtmlA.format, "html");
          assert.include(htmlAVariantB.html ?? "", "Updated Global Footer");
          assert.include(
            JSON.stringify(htmlAVariantB.document),
            "Updated Global Footer"
          );

          assert.strictEqual(
            reloadedVisualA.revision,
            visualPrimaryHtmlB.revision + 1
          );
          assert.include(reloadedVisualA.html, "Updated Global Footer");
          assert.strictEqual(
            visualAVariantB.html,
            "<p>Untouched HTML Variant B</p>"
          );

          assert.strictEqual(
            sentVariantB.html,
            "<p>Old Shared Footer Sent B</p>"
          );
          assert.notInclude(
            JSON.stringify(sentVariantB.document),
            "Updated Global Footer"
          );
        })
    );

    it.effect(
      "rolls back synced visual block updates atomically when Variant B exceeds the rendered HTML size cap",
      () =>
        Effect.gen(function* testSyncedVariantBRollback() {
          const { client, params } = yield* ownOrganization;
          const { organizationId } = params;

          const initialRow = makeFooterRow("Compact footer");

          const syncedBlock = yield* client.contentBlocks.create({
            params,
            payload: {
              category: "footer",
              content: JSON.stringify(initialRow),
              format: "visual",
              kind: "visual_row",
              name: "Variant B rollback footer",
              row: initialRow,
              rowDocumentVersion: 7,
            },
          });

          const docWithBlock = makeVisualDoc("Compact footer", syncedBlock.id);

          const heavyDoc = makeVisualDoc(
            "Compact footer",
            syncedBlock.id,
            "x".repeat(235 * 1024)
          );

          const abDraft = yield* client.campaigns.create({
            params,
            payload: {
              abTest: {
                axis: "content",
                evaluationWindowHours: 2,
                samplePercent: 20,
                variants: [
                  {
                    document: docWithBlock,
                    format: "visual",
                    html: "<p>Compact footer A</p>",
                    id: "A",
                    subject: "Rollback A",
                  },
                  {
                    document: heavyDoc,
                    format: "visual",
                    html: "<p>Near-cap B</p>",
                    id: "B",
                    subject: "Rollback B",
                  },
                ],
                winningMetric: "manual",
              },
              document: docWithBlock,
              format: "visual",
              from: null,
              html: "<p>Compact footer A</p>",
              listIds: [],
              providerConnectionId: null,
              subject: "Rollback A",
            },
          });

          const oversizedRow = makeFooterRow(
            `Oversized ${"y".repeat(45 * 1024)}`,
            syncedBlock.id
          );

          const syncExit = yield* Effect.exit(
            client.contentBlocks.sync({
              params: { blockId: syncedBlock.id, organizationId },
              payload: { row: oversizedRow, rowDocumentVersion: 7 },
            })
          );

          assert.isTrue(Exit.isFailure(syncExit));

          const [blockAfter, abAfter] = yield* Effect.all([
            client.contentBlocks.get({
              params: { blockId: syncedBlock.id, organizationId },
            }),
            client.campaigns.get({
              params: { campaignId: abDraft.id, organizationId },
            }),
          ]);

          assert.strictEqual(blockAfter.version, 1);
          assert.strictEqual(abAfter.revision, abDraft.revision);
          assert.include(abAfter.html, "Compact footer A");
          assert.strictEqual(
            abAfter.abTest?.variants[1]?.html,
            "<p>Near-cap B</p>"
          );
        })
    );

    it.effect(
      "requires both templates and campaigns scopes for API keys calling content block usage and sync",
      () =>
        Effect.gen(function* testContentBlockCrossResourceScopes() {
          const { client, params } = yield* ownOrganization;
          const { organizationId } = params;

          const initialRow = makeFooterRow("Scoped Footer v1");

          const syncedBlock = yield* client.contentBlocks.create({
            params,
            payload: {
              category: "footer",
              content: JSON.stringify(initialRow),
              format: "visual",
              kind: "visual_row",
              name: "Scoped footer",
              row: initialRow,
              rowDocumentVersion: 7,
            },
          });

          const initialDoc = makeVisualDoc("Scoped Footer v1", syncedBlock.id);

          const [draftCampaign, draftTemplate] = yield* Effect.all([
            client.campaigns.create({
              params,
              payload: {
                document: initialDoc,
                format: "visual",
                from: null,
                html: "<p>Scoped Footer v1</p>",
                listIds: [],
                providerConnectionId: null,
                subject: "Scoped Draft Campaign",
              },
            }),
            client.templates.create({
              params,
              payload: {
                document: initialDoc,
                format: "visual",
                html: "<p>Scoped Footer v1</p>",
                name: "Scoped Draft Template",
                subject: "Scoped Template",
              },
            }),
          ]);

          const [
            templatesReadKey,
            campaignsReadKey,
            bothReadKey,
            templatesWriteKey,
            campaignsWriteKey,
            bothWriteKey,
          ] = yield* Effect.all([
            client.apiKeys.create({
              params,
              payload: { name: "Templates R", scopes: ["templates:read"] },
            }),
            client.apiKeys.create({
              params,
              payload: { name: "Campaigns R", scopes: ["campaigns:read"] },
            }),
            client.apiKeys.create({
              params,
              payload: {
                name: "Both R",
                scopes: ["templates:read", "campaigns:read"],
              },
            }),
            client.apiKeys.create({
              params,
              payload: { name: "Templates W", scopes: ["templates:write"] },
            }),
            client.apiKeys.create({
              params,
              payload: { name: "Campaigns W", scopes: ["campaigns:write"] },
            }),
            client.apiKeys.create({
              params,
              payload: {
                name: "Both W",
                scopes: ["templates:write", "campaigns:write"],
              },
            }),
          ]);

          const [
            templatesReadClient,
            campaignsReadClient,
            bothReadClient,
            templatesWriteClient,
            campaignsWriteClient,
            bothWriteClient,
          ] = yield* Effect.all([
            clientWithApiKey(templatesReadKey.token),
            clientWithApiKey(campaignsReadKey.token),
            clientWithApiKey(bothReadKey.token),
            clientWithApiKey(templatesWriteKey.token),
            clientWithApiKey(campaignsWriteKey.token),
            clientWithApiKey(bothWriteKey.token),
          ]);

          const templatesOnlyUsage = yield* Effect.flip(
            templatesReadClient.contentBlocks.usage({
              params: { blockId: syncedBlock.id, organizationId },
            })
          );

          assert.strictEqual(templatesOnlyUsage._tag, "InsufficientScope");

          const campaignsOnlyUsage = yield* Effect.flip(
            campaignsReadClient.contentBlocks.usage({
              params: { blockId: syncedBlock.id, organizationId },
            })
          );

          assert.strictEqual(campaignsOnlyUsage._tag, "InsufficientScope");

          const bothUsage = yield* bothReadClient.contentBlocks.usage({
            params: { blockId: syncedBlock.id, organizationId },
          });

          assert.strictEqual(bothUsage.campaignsCount, 1);
          assert.strictEqual(bothUsage.templatesCount, 1);

          const updatedRow = makeFooterRow("Scoped Footer v2", syncedBlock.id);

          const templatesOnlySync = yield* Effect.flip(
            templatesWriteClient.contentBlocks.sync({
              params: { blockId: syncedBlock.id, organizationId },
              payload: { row: updatedRow, rowDocumentVersion: 7 },
            })
          );

          assert.strictEqual(templatesOnlySync._tag, "InsufficientScope");

          const campaignsOnlySync = yield* Effect.flip(
            campaignsWriteClient.contentBlocks.sync({
              params: { blockId: syncedBlock.id, organizationId },
              payload: { row: updatedRow, rowDocumentVersion: 7 },
            })
          );

          assert.strictEqual(campaignsOnlySync._tag, "InsufficientScope");

          const [blockBefore, campaignBefore, templateBefore] =
            yield* Effect.all([
              client.contentBlocks.get({
                params: { blockId: syncedBlock.id, organizationId },
              }),
              client.campaigns.get({
                params: { campaignId: draftCampaign.id, organizationId },
              }),
              client.templates.get({
                params: { organizationId, templateId: draftTemplate.id },
              }),
            ]);

          assert.strictEqual(blockBefore.version, 1);
          assert.strictEqual(campaignBefore.revision, draftCampaign.revision);
          assert.strictEqual(templateBefore.revision, draftTemplate.revision);

          const bothSync = yield* bothWriteClient.contentBlocks.sync({
            params: { blockId: syncedBlock.id, organizationId },
            payload: { row: updatedRow, rowDocumentVersion: 7 },
          });

          assert.strictEqual(bothSync.block.version, 2);
          assert.strictEqual(bothSync.updatedCampaigns.length, 1);
          assert.strictEqual(bothSync.updatedTemplates.length, 1);
        })
    );
  }
);
