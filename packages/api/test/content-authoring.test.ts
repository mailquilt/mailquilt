import { assert, layer } from "@effect/vitest";
import { SmtpOutbox } from "@repo/core/testing";
import { ContentBlockIdSchema } from "@repo/domain";
import { Effect, Exit } from "effect";

import {
  clientWithApiKey,
  inviteAndJoin,
  ownOrganization,
} from "./accounts.ts";
import { QueueWorker, TestApp } from "./harness.ts";
import { addReadySendingDomain } from "./ready-sending-domain.ts";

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
                fontFamily: "georgia",
                footerAddress: "123 Market St",
                logoUrl: null,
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
              fontFamily: "georgia",
              footerAddress: "Fernhill Roasters, Portland, OR",
              logoUrl: "https://cdn.fernhill.example/logo.png",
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
});
