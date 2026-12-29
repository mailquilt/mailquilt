import { assert, layer } from "@effect/vitest";
import { EmailLinkCheckerFixtures, SmtpOutbox } from "@repo/core/testing";
import { ContentBlockIdSchema, LINK_CHECK_RATE_LIMIT } from "@repo/domain";
import { Effect, Exit } from "effect";

import {
  clientWithApiKey,
  inviteAndJoin,
  ownOrganization,
} from "./accounts.ts";
import { QueueWorker, TestApp } from "./harness.ts";
import { addReadySendingDomain } from "./ready-sending-domain.ts";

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

const makeVisualDoc = (footerText: string, syncedRowId: string) => ({
  kind: "blocks",
  rows: [makeFooterRow(footerText, syncedRowId)],
  settings: {
    backgroundColor: "#ffffff",
    fontFamily: "Arial, Helvetica, sans-serif",
    width: 600,
  },
  version: 7,
});

const MISSING_BLOCK_ID = ContentBlockIdSchema.make(
  "blk_00000000000000000000000000"
);

layer(TestApp, { timeout: "120 seconds" })("content authoring", (it) => {
  it.effect(
    "configures Organization Brand Kit with RBAC, applies it to Markdown templates and versioning, and creates Markdown campaigns",
    () =>
      Effect.gen(function* testBrandKitAndMarkdownTemplates() {
        const { client, params } = yield* ownOrganization;
        const { organizationId } = params;
        const member = yield* inviteAndJoin(client, organizationId, "member");
        const admin = yield* inviteAndJoin(client, organizationId, "admin");

        const memberAttempt = yield* Effect.exit(
          member.client.organizations.updateBrandKit({
            params,
            payload: {
              brandKit: {
                accentColor: "#B45309",
                backgroundColor: "#FAF8F5",
                enforceBrandInCheck: true,
                fontFamily: "georgia",
                footerAddress: "123 Market St",
                lockEmailStyleForMembers: false,
                logoUrl: null,
                maxHtmlKilobytes: 102,
                primaryColor: "#1F2937",
                socialLinks: [],
                textColor: "#18181B",
              },
            },
          })
        );

        assert.isTrue(Exit.isFailure(memberAttempt));

        const updatedOrg = yield* admin.client.organizations.updateBrandKit({
          params,
          payload: {
            brandKit: {
              accentColor: "#B45309",
              backgroundColor: "#FAF8F5",
              enforceBrandInCheck: true,
              fontFamily: "georgia",
              footerAddress: "Fernhill Roasters, Portland, OR",
              lockEmailStyleForMembers: true,
              logoUrl: "https://cdn.fernhill.example/logo.png",
              maxHtmlKilobytes: 102,
              primaryColor: "#1F2937",
              socialLinks: [
                { label: "Website", url: "https://fernhill.example" },
              ],
              textColor: "#18181B",
            },
          },
        });

        assert.strictEqual(updatedOrg.brandKit?.primaryColor, "#1F2937");
        assert.strictEqual(updatedOrg.brandKit?.fontFamily, "georgia");
        assert.strictEqual(
          updatedOrg.brandKit?.footerAddress,
          "Fernhill Roasters, Portland, OR"
        );

        const template = yield* client.templates.create({
          params,
          payload: {
            format: "markdown",
            markdown:
              "# Hello {{ first_name }}\n\nTry our **spring roast** today.\n\n[[Shop now]](https://fernhill.example/spring)\n\n<script>alert(1)</script>",
            name: "Spring Markdown",
            subject: "Spring roast is here",
          },
        });

        assert.strictEqual(template.format, "markdown");
        assert.isNotNull(template.markdown);
        assert.include(template.html, "{{ first_name }}");
        assert.include(template.html, "#1F2937");
        assert.include(template.html, "Fernhill Roasters, Portland, OR");
        assert.include(template.html, "cdn.fernhill.example/logo.png");
        assert.notInclude(template.html, "<script>");
        assert.include(template.html, "&lt;script&gt;");

        const smuggledTemplate = yield* client.templates.create({
          params,
          payload: {
            format: "markdown",
            html: "<script>alert('smuggled')</script>",
            markdown: "# Clean heading",
            name: "Smuggle Check",
            subject: "Clean subject",
          },
        });

        assert.notInclude(smuggledTemplate.html, "<script>");
        assert.include(smuggledTemplate.html, "Clean heading");

        const published = yield* client.templates.publish({
          params: { organizationId, templateId: template.id },
          payload: { note: "Initial markdown release" },
        });

        assert.strictEqual(published.publishedVersionNumber, 1);

        const { publishedVersionId } = published;

        if (publishedVersionId === null) {
          return assert.fail("Expected publishedVersionId");
        }

        const v1 = yield* client.templates.getVersion({
          params: {
            organizationId,
            templateId: template.id,
            versionId: publishedVersionId,
          },
        });

        assert.strictEqual(v1.format, "markdown");
        assert.strictEqual(v1.markdown, template.markdown);

        const edited = yield* client.templates.update({
          params: { organizationId, templateId: template.id },
          payload: {
            format: "markdown",
            markdown: "# Updated heading\n\nSecond draft.",
            name: "Spring Markdown",
            subject: "Spring roast v2",
          },
        });

        assert.include(edited.html, "Updated heading");

        const rolledBack = yield* client.templates.rollback({
          params: {
            organizationId,
            templateId: template.id,
            versionId: publishedVersionId,
          },
          payload: { publish: false },
        });

        assert.strictEqual(rolledBack.format, "markdown");
        assert.strictEqual(rolledBack.markdown, template.markdown);
        assert.include(rolledBack.html, "spring roast");

        yield* addReadySendingDomain({ client, params });

        const connection = yield* client.providerConnections.create({
          params,
          payload: {
            from: { email: "hello@acme.example" },
            name: "SMTP primary",
            smtp: { host: "smtp.example.com", port: 587, security: "starttls" },
          },
        });

        const list = yield* client.lists.create({
          params,
          payload: { name: "Roast subscribers" },
        });

        const campaign = yield* client.templates.createCampaign({
          params: { organizationId, templateId: template.id },
          payload: {
            from: { email: "hello@acme.example", name: "Fernhill" },
            listIds: [list.id],
            providerConnectionId: connection.id,
            utmConfig: {
              campaign: "spring-2026",
              content: null,
              enabled: true,
              medium: "email",
              overwriteExisting: false,
              source: "mailquilt",
              term: null,
            },
          },
        });

        assert.strictEqual(campaign.format, "markdown");
        assert.strictEqual(campaign.markdown, template.markdown);
        assert.strictEqual(campaign.utmConfig?.enabled, true);
        assert.strictEqual(campaign.utmConfig?.campaign, "spring-2026");

        const cleared = yield* client.organizations.updateBrandKit({
          params,
          payload: { brandKit: null },
        });

        assert.isNull(cleared.brandKit);
      })
  );

  it.effect(
    "manages Saved Reusable Blocks with CRUD, category filter, API key scopes, and cross-organization isolation",
    () =>
      Effect.gen(function* testContentBlocks() {
        const orgA = yield* ownOrganization;
        const orgB = yield* ownOrganization;

        const created = yield* orgA.client.contentBlocks.create({
          params: orgA.params,
          payload: {
            category: "cta",
            content: "[[Get started]](https://acme.example/start)",
            format: "markdown",
            name: "Primary CTA",
          },
        });

        assert.match(created.id, /^blk_[0-7][0-9a-hjkmnp-tv-z]{25}$/u);
        assert.strictEqual(created.category, "cta");
        assert.strictEqual(created.format, "markdown");

        const sig = yield* orgA.client.contentBlocks.create({
          params: orgA.params,
          payload: {
            category: "signature",
            content: "<p>Best,<br/>The Acme Team</p>",
            format: "html",
            name: "Team signature",
          },
        });

        const all = yield* orgA.client.contentBlocks.list({
          params: orgA.params,
          query: {},
        });

        assert.strictEqual(all.length, 2);

        const ctaOnly = yield* orgA.client.contentBlocks.list({
          params: orgA.params,
          query: { category: "cta" },
        });

        assert.strictEqual(ctaOnly.length, 1);
        assert.strictEqual(ctaOnly[0]?.id, created.id);

        const updated = yield* orgA.client.contentBlocks.update({
          params: {
            blockId: created.id,
            organizationId: orgA.params.organizationId,
          },
          payload: {
            category: "callout",
            content: "> Updated callout copy",
            format: "markdown",
            name: "Updated Callout",
          },
        });

        assert.strictEqual(updated.category, "callout");
        assert.strictEqual(updated.name, "Updated Callout");

        const readOnlyKey = yield* orgA.client.apiKeys.create({
          params: orgA.params,
          payload: {
            name: "Blocks reader",
            scopes: ["templates:read"],
          },
        });

        const readerClient = yield* clientWithApiKey(readOnlyKey.token);

        const readerList = yield* readerClient.contentBlocks.list({
          params: orgA.params,
          query: {},
        });

        assert.strictEqual(readerList.length, 2);

        const readerWriteAttempt = yield* Effect.exit(
          readerClient.contentBlocks.create({
            params: orgA.params,
            payload: {
              category: "custom",
              content: "Denied",
              format: "markdown",
              name: "Should fail",
            },
          })
        );

        assert.isTrue(Exit.isFailure(readerWriteAttempt));

        const crossOrgAttempt = yield* Effect.exit(
          orgB.client.contentBlocks.get({
            params: {
              blockId: created.id,
              organizationId: orgB.params.organizationId,
            },
          })
        );

        assert.isTrue(Exit.isFailure(crossOrgAttempt));

        const missingAttempt = yield* Effect.exit(
          orgA.client.contentBlocks.get({
            params: {
              blockId: MISSING_BLOCK_ID,
              organizationId: orgA.params.organizationId,
            },
          })
        );

        assert.isTrue(Exit.isFailure(missingAttempt));

        yield* orgA.client.contentBlocks.remove({
          params: {
            blockId: sig.id,
            organizationId: orgA.params.organizationId,
          },
        });

        const remaining = yield* orgA.client.contentBlocks.list({
          params: orgA.params,
          query: {},
        });

        assert.strictEqual(remaining.length, 1);
      })
  );

  it.effect(
    "runs campaign preflight checks and applies automatic UTM tagging before click tracking on delivery",
    () =>
      Effect.gen(function* testPreflightAndUtmDelivery() {
        const { client, params } = yield* ownOrganization;
        const { organizationId } = params;
        const outbox = yield* SmtpOutbox;
        const worker = yield* QueueWorker;

        yield* addReadySendingDomain({ client, params });
        yield* client.organizations.updatePostalAddress({
          params,
          payload: { postalAddress: "412 Cedar Lane, Portland, OR" },
        });

        const connection = yield* client.providerConnections.create({
          params,
          payload: {
            from: { email: "news@acme.example" },
            name: "SMTP primary",
            smtp: { host: "smtp.example.com", port: 587, security: "starttls" },
          },
        });

        const list = yield* client.lists.create({
          params,
          payload: { name: "Product updates" },
        });

        yield* client.contacts.create({
          params,
          payload: {
            email: "maya@example.com",
            listIds: [list.id],
          },
        });

        const campaign = yield* client.campaigns.create({
          params,
          payload: {
            format: "markdown",
            from: { email: "news@acme.example", name: "Acme News" },
            html: "<script>alert('smuggled-campaign')</script>",
            listIds: [list.id],
            markdown:
              "# Weekly launch\n\nCheck out [the release notes](https://acme.example/release?ref=top#highlights) and [keep custom](https://acme.example/keep?utm_source=manual).\n\nEmail [support](mailto:help@acme.example).",
            preheader: "What shipped this week",
            providerConnectionId: connection.id,
            subject: "Weekly product update",
            trackClicks: false,
            trackOpens: false,
            utmConfig: {
              campaign: "weekly-launch",
              content: "hero",
              enabled: true,
              medium: "email",
              overwriteExisting: false,
              source: "mailquilt",
              term: null,
            },
          },
        });

        assert.notInclude(campaign.html, "<script>");
        assert.include(campaign.html, "Weekly launch");

        const preflight = yield* client.campaigns.preflight({
          params: {
            campaignId: campaign.id,
            organizationId,
          },
          payload: {
            html: '<p>Check <a href="http://insecure.example/page">insecure</a> and <a href="https://bit.ly/promo">short</a> <img src="https://cdn.acme.example/banner.png"></p>',
            preheader: null,
            subject: "ACT NOW FREE MONEY!!!",
          },
        });

        const codes = new Set(preflight.issues.map((issue) => issue.code));

        assert.isTrue(codes.has("insecure_http_link"));
        assert.isTrue(codes.has("url_shortener"));
        assert.isTrue(codes.has("missing_image_alt"));
        assert.isTrue(codes.has("all_caps_subject"));
        assert.isTrue(codes.has("excessive_punctuation"));
        assert.isTrue(codes.has("missing_preheader"));
        assert.strictEqual(preflight.status, "warning");

        const sent = yield* client.campaigns.send({
          params: {
            campaignId: campaign.id,
            organizationId,
          },
        });

        assert.strictEqual(sent.status, "sending");

        yield* worker.deliverAll;

        const delivered = yield* outbox.sent;

        const message = delivered.find(
          (item) => item.email.to === "maya@example.com"
        )?.email;

        assert.isDefined(message);

        const hrefs = [
          ...(message?.html?.matchAll(/href="(?<href>[^"]+)"/gu) ?? []),
        ].map(
          (match) => match.groups?.["href"]?.replaceAll("&amp;", "&") ?? ""
        );

        const releaseHref = hrefs.find((href) => href.includes("/release"));
        const keepHref = hrefs.find((href) => href.includes("/keep"));
        const mailtoHref = hrefs.find((href) => href.startsWith("mailto:"));

        if (releaseHref === undefined || keepHref === undefined) {
          return assert.fail("Expected release and keep links in email HTML");
        }

        assert.strictEqual(mailtoHref, "mailto:help@acme.example");

        const releaseUrl = new URL(releaseHref);

        assert.strictEqual(releaseUrl.searchParams.get("ref"), "top");
        assert.strictEqual(
          releaseUrl.searchParams.get("utm_source"),
          "mailquilt"
        );
        assert.strictEqual(releaseUrl.searchParams.get("utm_medium"), "email");
        assert.strictEqual(
          releaseUrl.searchParams.get("utm_campaign"),
          "weekly-launch"
        );
        assert.strictEqual(releaseUrl.searchParams.get("utm_content"), "hero");
        assert.strictEqual(releaseUrl.hash, "#highlights");

        const keepUrl = new URL(keepHref);

        assert.strictEqual(keepUrl.searchParams.get("utm_source"), "manual");
        assert.strictEqual(keepUrl.searchParams.get("utm_medium"), "email");
      })
  );

  it.effect(
    "propagates synced visual row updates strictly to draft Campaigns and draft Templates within the same Organization while leaving sent/scheduled Campaigns, published Template versions, and other Organizations untouched",
    () =>
      Effect.gen(function* testSyncedVisualBlocks() {
        const { client, params } = yield* ownOrganization;
        const { organizationId } = params;
        const otherOrg = yield* ownOrganization;

        const [connection, list] = yield* Effect.all([
          client.providerConnections.create({
            params,
            payload: {
              from: { email: "news@acme.example", name: "Acme" },
              name: "Synced SMTP",
              smtp: {
                host: "smtp.acme.example",
                port: 587,
                security: "starttls",
              },
            },
          }),
          client.lists.create({
            params,
            payload: { name: "Subscribers" },
          }),
          client.organizations.updatePostalAddress({
            params,
            payload: { postalAddress: "412 Cedar Lane, Portland, OR 97205" },
          }),
        ]);

        yield* addReadySendingDomain({ client, params });

        yield* client.contacts.create({
          params,
          payload: {
            email: "reader@example.com",
            listIds: [list.id],
          },
        });

        const initialRow = makeFooterRow("Old Cedar Footer");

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

        assert.strictEqual(syncedBlock.kind, "visual_row");
        assert.strictEqual(syncedBlock.version, 1);
        assert.strictEqual(syncedBlock.rowDocumentVersion, 7);

        const initialDoc = makeVisualDoc("Old Cedar Footer", syncedBlock.id);

        const [
          draftCampaign,
          sentCampaign,
          scheduledCampaign,
          visualTemplate,
          foreignDraftCampaign,
        ] = yield* Effect.all([
          client.campaigns.create({
            params,
            payload: {
              document: initialDoc,
              format: "visual",
              from: { email: "news@acme.example" },
              html: "<p>Old Cedar Footer</p>",
              listIds: [list.id],
              providerConnectionId: connection.id,
              subject: "Draft Campaign Using Footer",
            },
          }),
          client.campaigns.create({
            params,
            payload: {
              document: initialDoc,
              format: "visual",
              from: { email: "news@acme.example" },
              html: "<p>Old Cedar Footer</p>",
              listIds: [list.id],
              providerConnectionId: connection.id,
              subject: "Sent Campaign Using Footer",
            },
          }),
          client.campaigns.create({
            params,
            payload: {
              document: initialDoc,
              format: "visual",
              from: { email: "news@acme.example" },
              html: "<p>Old Cedar Footer</p>",
              listIds: [list.id],
              providerConnectionId: connection.id,
              subject: "Scheduled Campaign Using Footer",
            },
          }),
          client.templates.create({
            params,
            payload: {
              document: initialDoc,
              format: "visual",
              html: "<p>Old Cedar Footer</p>",
              name: "Monthly Dispatch Template",
              subject: "Monthly Dispatch",
            },
          }),
          otherOrg.client.campaigns.create({
            params: otherOrg.params,
            payload: {
              document: initialDoc,
              format: "visual",
              from: { email: "other@example.com" },
              html: "<p>Old Cedar Footer</p>",
              providerConnectionId: null,
              subject: "Other Org Draft",
            },
          }),
        ]);

        const publishedTemplate = yield* client.templates.publish({
          params: { organizationId, templateId: visualTemplate.id },
          payload: { note: "v1 frozen" },
        });

        const { publishedVersionId } = publishedTemplate;

        if (publishedVersionId === null) {
          return assert.fail("Expected publishedVersionId after publish");
        }

        const worker = yield* QueueWorker;

        yield* client.campaigns.send({
          params: { campaignId: sentCampaign.id, organizationId },
        });
        yield* worker.deliverAll;

        yield* client.campaigns.schedule({
          params: { campaignId: scheduledCampaign.id, organizationId },
          payload: { localDateTime: "2030-01-01T12:00", timeZone: "UTC" },
        });

        const usage = yield* client.contentBlocks.usage({
          params: { blockId: syncedBlock.id, organizationId },
        });

        assert.strictEqual(usage.blockName, "Brand footer");
        assert.strictEqual(usage.campaignsCount, 1);
        assert.strictEqual(usage.templatesCount, 1);
        assert.strictEqual(usage.totalDrafts, 2);
        assert.deepStrictEqual(
          usage.drafts.map((item) => item.id).toSorted(),
          [draftCampaign.id, visualTemplate.id].toSorted()
        );

        const crossOrgUsage = yield* Effect.exit(
          otherOrg.client.contentBlocks.usage({
            params: {
              blockId: syncedBlock.id,
              organizationId: otherOrg.params.organizationId,
            },
          })
        );

        assert.isTrue(Exit.isFailure(crossOrgUsage));

        const updatedRow = makeFooterRow(
          "Updated Burnside Footer",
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
        assert.strictEqual(syncedResult.updatedCampaigns.length, 1);
        assert.strictEqual(
          syncedResult.updatedCampaigns[0]?.id,
          draftCampaign.id
        );
        assert.strictEqual(syncedResult.updatedTemplates.length, 1);
        assert.strictEqual(
          syncedResult.updatedTemplates[0]?.id,
          visualTemplate.id
        );

        const [
          reloadedDraft,
          reloadedSent,
          reloadedScheduled,
          reloadedTemplate,
          frozenVersion,
          reloadedForeign,
        ] = yield* Effect.all([
          client.campaigns.get({
            params: { campaignId: draftCampaign.id, organizationId },
          }),
          client.campaigns.get({
            params: { campaignId: sentCampaign.id, organizationId },
          }),
          client.campaigns.get({
            params: { campaignId: scheduledCampaign.id, organizationId },
          }),
          client.templates.get({
            params: { organizationId, templateId: visualTemplate.id },
          }),
          client.templates.getVersion({
            params: {
              organizationId,
              templateId: visualTemplate.id,
              versionId: publishedVersionId,
            },
          }),
          otherOrg.client.campaigns.get({
            params: {
              campaignId: foreignDraftCampaign.id,
              organizationId: otherOrg.params.organizationId,
            },
          }),
        ]);

        assert.include(reloadedDraft.html, "Updated Burnside Footer");
        assert.include(
          JSON.stringify(reloadedDraft.document),
          "Updated Burnside Footer"
        );
        assert.strictEqual(
          reloadedDraft.revision,
          syncedResult.updatedCampaigns[0]?.revision
        );

        assert.include(reloadedSent.html, "Old Cedar Footer");
        assert.notInclude(reloadedSent.html, "Updated Burnside Footer");
        assert.include(reloadedScheduled.html, "Old Cedar Footer");
        assert.notInclude(reloadedScheduled.html, "Updated Burnside Footer");

        assert.include(reloadedTemplate.html, "Updated Burnside Footer");
        assert.include(reloadedTemplate.text, "Updated Burnside Footer");
        assert.isTrue(reloadedTemplate.hasUnpublishedChanges);
        assert.strictEqual(
          reloadedTemplate.revision,
          syncedResult.updatedTemplates[0]?.revision
        );
        assert.include(frozenVersion.html, "Old Cedar Footer");
        assert.notInclude(frozenVersion.html, "Updated Burnside Footer");

        assert.include(reloadedForeign.html, "Old Cedar Footer");
        assert.notInclude(reloadedForeign.html, "Updated Burnside Footer");
      })
  );

  it.effect(
    "rolls back synced visual block updates atomically when any referencing draft would exceed the rendered HTML size cap",
    () =>
      Effect.gen(function* testSyncedVisualRollback() {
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
            name: "Rollback footer",
            row: initialRow,
            rowDocumentVersion: 7,
          },
        });

        const smallDraft = yield* client.campaigns.create({
          params,
          payload: {
            document: makeVisualDoc("Compact footer", syncedBlock.id),
            format: "visual",
            from: null,
            html: "<p>Compact footer</p>",
            listIds: [],
            providerConnectionId: null,
            subject: "Small draft",
          },
        });

        const heavyParagraph = "x".repeat(235 * 1024);

        const nearCapDoc = {
          kind: "blocks",
          rows: [
            {
              columns: [
                {
                  blocks: [
                    {
                      id: "blk_heavy_txt",
                      props: {
                        content: {
                          content: [
                            {
                              content: [{ text: heavyParagraph, type: "text" }],
                              type: "paragraph",
                            },
                          ],
                          type: "doc",
                        },
                      },
                      type: "text",
                    },
                  ],
                  id: "col_heavy_1",
                  props: {},
                  width: 100,
                },
              ],
              id: "row_heavy_1",
              props: {},
            },
            makeFooterRow("Compact footer", syncedBlock.id),
          ],
          settings: {
            backgroundColor: "#ffffff",
            fontFamily: "Arial, Helvetica, sans-serif",
            width: 600,
          },
          version: 7,
        };

        const nearCapDraft = yield* client.campaigns.create({
          params,
          payload: {
            document: nearCapDoc,
            format: "visual",
            from: null,
            html: "<p>Near-cap visual draft</p>",
            listIds: [],
            providerConnectionId: null,
            subject: "Near-cap draft",
          },
        });

        const oversizedRow = makeFooterRow(
          `Oversized footer ${"y".repeat(45 * 1024)}`,
          syncedBlock.id
        );

        const syncExit = yield* Effect.exit(
          client.contentBlocks.sync({
            params: { blockId: syncedBlock.id, organizationId },
            payload: {
              row: oversizedRow,
              rowDocumentVersion: 7,
            },
          })
        );

        assert.isTrue(Exit.isFailure(syncExit));

        const [blockAfter, smallAfter, nearCapAfter] = yield* Effect.all([
          client.contentBlocks.get({
            params: { blockId: syncedBlock.id, organizationId },
          }),
          client.campaigns.get({
            params: { campaignId: smallDraft.id, organizationId },
          }),
          client.campaigns.get({
            params: { campaignId: nearCapDraft.id, organizationId },
          }),
        ]);

        assert.strictEqual(blockAfter.version, 1);
        assert.include(blockAfter.content, "Compact footer");
        assert.strictEqual(smallAfter.revision, smallDraft.revision);
        assert.include(smallAfter.html, "Compact footer");
        assert.notInclude(smallAfter.html, "Oversized footer");
        assert.strictEqual(nearCapAfter.revision, nearCapDraft.revision);
      })
  );

  it.effect(
    "verifies external links via session-only check-links endpoint, rejects SSRF/private URLs, deduplicates URLs, and enforces rate limiting",
    () =>
      Effect.gen(function* testCheckLinksEndpoint() {
        const { client, params } = yield* ownOrganization;
        const fixtures = yield* EmailLinkCheckerFixtures;

        yield* fixtures.clear;
        yield* fixtures.register("https://fernhill.example/missing", {
          ok: false,
          reason: "Not Found",
          status: 404,
        });

        const apiKey = yield* client.apiKeys.create({
          params,
          payload: { name: "LinkCheckKey", scopes: ["templates:read"] },
        });

        const keyClient = yield* clientWithApiKey(apiKey.token);

        const apiKeyExit = yield* Effect.exit(
          keyClient.templates.checkLinks({
            params,
            payload: { urls: ["https://fernhill.example/ok"] },
          })
        );

        assert.isTrue(Exit.isFailure(apiKeyExit));

        const response = yield* client.templates.checkLinks({
          params,
          payload: {
            urls: [
              "https://fernhill.example/ok",
              "https://fernhill.example/ok",
              "https://fernhill.example/missing",
              "http://127.0.0.1/secret",
              "http://169.254.169.254/latest/meta-data/",
              "file:///etc/passwd",
            ],
          },
        });

        assert.strictEqual(response.results.length, 5);
        assert.strictEqual(response.results[0]?.ok, true);
        assert.strictEqual(response.results[1]?.ok, false);
        assert.strictEqual(response.results[1]?.status, 404);
        assert.strictEqual(response.results[2]?.ok, false);
        assert.strictEqual(response.results[3]?.ok, false);
        assert.strictEqual(response.results[4]?.ok, false);

        for (
          let attempt = 1;
          attempt < LINK_CHECK_RATE_LIMIT.max;
          attempt += 1
        ) {
          yield* client.templates.checkLinks({
            params,
            payload: { urls: ["https://fernhill.example/ok"] },
          });
        }

        const limitedExit = yield* Effect.exit(
          client.templates.checkLinks({
            params,
            payload: { urls: ["https://fernhill.example/ok"] },
          })
        );

        assert.isTrue(Exit.isFailure(limitedExit));
      })
  );
});
