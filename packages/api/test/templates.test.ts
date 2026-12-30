import { assert, layer } from "@effect/vitest";
import { SmtpOutbox } from "@repo/core/testing";
import { TemplateIdSchema, TemplateVersionIdSchema } from "@repo/domain";
import { Effect } from "effect";

import {
  clientWithApiKey,
  clientWithCookie,
  ownOrganization,
  send as request,
  signedInPerson,
  uniqueEmail,
} from "./accounts.ts";
import { QueueWorker, TestApp } from "./harness.ts";
import { addReadySendingDomain } from "./ready-sending-domain.ts";

const VALID_EDITOR_DOCUMENT = {
  kind: "blocks",
  rows: [
    {
      columns: [
        {
          blocks: [
            {
              id: "blk_01",
              props: {
                content: {
                  content: [
                    {
                      content: [{ text: "Hello from Mailquilt", type: "text" }],
                      type: "paragraph",
                    },
                  ],
                  type: "doc",
                },
              },
              type: "text",
            },
          ],
          id: "col_01",
          props: {},
          width: 100,
        },
      ],
      id: "row_01",
      props: {},
    },
  ],
  settings: {
    backgroundColor: "#ffffff",
    fontFamily: "Arial, Helvetica, sans-serif",
    width: 600,
  },
  version: 4,
} as const;

const SAMPLE_MJML =
  "<mjml><mj-body><mj-section><mj-column><mj-text>Weekly digest</mj-text></mj-column></mj-section></mj-body></mjml>";

const MISSING_TEMPLATE_ID = TemplateIdSchema.make(
  "tpl_00000000000000000000000000"
);

const MISSING_VERSION_ID = TemplateVersionIdSchema.make(
  "tpv_00000000000000000000000000"
);

layer(TestApp, { timeout: "120 seconds" })("templates", (it) => {
  it.effect(
    "stores visual editor document, rendered HTML, and generated plain text, plus raw HTML and MJML alternatives, and lists them newest first",
    () =>
      Effect.gen(function* testTemplateFormatsAndCrud() {
        const { client, params } = yield* ownOrganization;

        const visual = yield* client.templates.create({
          params,
          payload: {
            document: VALID_EDITOR_DOCUMENT,
            format: "visual",
            html: "<h1>Spring update</h1><p>Hello from Mailquilt</p>",
            name: "Spring newsletter",
            subject: "Spring update",
            text: "Spring update\n\nHello from Mailquilt",
          },
        });

        assert.strictEqual(visual.name, "Spring newsletter");
        assert.strictEqual(visual.format, "visual");
        assert.strictEqual(visual.subject, "Spring update");
        assert.isNotNull(visual.document);
        assert.strictEqual(visual.document?.["kind"], "blocks");
        assert.strictEqual(visual.document?.["version"], 7);
        assert.isNull(visual.mjml);
        assert.strictEqual(
          visual.html,
          "<h1>Spring update</h1><p>Hello from Mailquilt</p>"
        );
        assert.strictEqual(
          visual.text,
          "Spring update\n\nHello from Mailquilt"
        );

        const rawHtml = yield* client.templates.create({
          params,
          payload: {
            format: "html",
            html: "<p>Plain <strong>HTML</strong> notice with a <a href='https://example.com'>link</a>.</p>",
            name: "Plain HTML alert",
          },
        });

        assert.strictEqual(rawHtml.format, "html");
        assert.isNull(rawHtml.subject);
        assert.isNull(rawHtml.document);
        assert.isNull(rawHtml.mjml);
        assert.include(rawHtml.text, "Plain HTML notice");
        assert.include(rawHtml.text, "https://example.com");

        const mjml = yield* client.templates.create({
          params,
          payload: {
            format: "mjml",
            html: "<div><p>Weekly digest</p></div>",
            mjml: SAMPLE_MJML,
            name: "MJML digest",
            subject: "Your weekly digest",
          },
        });

        assert.strictEqual(mjml.format, "mjml");
        assert.isNull(mjml.document);
        assert.strictEqual(mjml.mjml, SAMPLE_MJML);
        assert.strictEqual(mjml.text, "Weekly digest");

        const page = yield* client.templates.list({ params, query: {} });

        assert.strictEqual(page.total, 3);
        assert.deepStrictEqual(
          page.templates.map((template) => template.id),
          [mjml.id, rawHtml.id, visual.id]
        );

        const loaded = yield* client.templates.get({
          params: { ...params, templateId: visual.id },
        });

        assert.strictEqual(loaded.id, visual.id);
        assert.strictEqual(loaded.html, visual.html);
        assert.strictEqual(loaded.text, visual.text);

        const updated = yield* client.templates.update({
          params: { ...params, templateId: rawHtml.id },
          payload: {
            format: "mjml",
            html: "<p>Converted to MJML</p>",
            mjml: SAMPLE_MJML,
            name: "Converted digest",
            subject: "Converted",
          },
        });

        assert.strictEqual(updated.name, "Converted digest");
        assert.strictEqual(updated.format, "mjml");
        assert.strictEqual(updated.mjml, SAMPLE_MJML);
        assert.isNull(updated.document);
        assert.strictEqual(updated.text, "Converted to MJML");

        yield* client.templates.remove({
          params: { ...params, templateId: mjml.id },
        });

        const missing = yield* Effect.flip(
          client.templates.get({
            params: { ...params, templateId: mjml.id },
          })
        );

        assert.strictEqual(missing._tag, "TemplateNotFound");
      })
  );

  it.effect(
    "rejects invalid Mailquilt editor documents and missing templates",
    () =>
      Effect.gen(function* testInvalidTemplateContent() {
        const { client, params } = yield* ownOrganization;

        const invalidDoc = yield* Effect.flip(
          client.templates.create({
            params,
            payload: {
              document: { kind: "not-a-valid-document", version: 999 },
              format: "visual",
              html: "<p>Broken</p>",
              name: "Broken visual",
            },
          })
        );

        assert.strictEqual(invalidDoc._tag, "InvalidTemplateContent");

        const htmlKindInVisual = yield* Effect.flip(
          client.templates.create({
            params,
            payload: {
              document: {
                html: "<p>Full HTML doc</p>",
                kind: "html",
                settings: {},
                version: 7,
              },
              format: "visual",
              html: "<p>Full HTML doc</p>",
              name: "Wrong visual kind",
            },
          })
        );

        assert.strictEqual(htmlKindInVisual._tag, "InvalidTemplateContent");

        const missing = yield* Effect.flip(
          client.templates.get({
            params: { ...params, templateId: MISSING_TEMPLATE_ID },
          })
        );

        assert.strictEqual(missing._tag, "TemplateNotFound");

        const oversizedGeneratedText = yield* Effect.flip(
          client.templates.create({
            params,
            payload: {
              format: "mjml",
              html: `<p>${"a".repeat(220 * 1024)}</p>`,
              mjml: `<mjml><mj-body><mj-section><mj-column><mj-text>${"b".repeat(500 * 1024)}</mj-text></mj-column></mj-section></mj-body></mjml>`,
              name: "Too large with generated text",
            },
          })
        );

        assert.strictEqual(
          oversizedGeneratedText._tag,
          "InvalidTemplateContent"
        );
      })
  );

  it.effect(
    "creates a Campaign by copying a Template's content so editing or deleting the Template never changes the Campaign",
    () =>
      Effect.gen(function* testCampaignCopyIndependence() {
        const { client, params } = yield* ownOrganization;

        const list = yield* client.lists.create({
          params,
          payload: { name: "Newsletter" },
        });

        const connection = yield* client.providerConnections.create({
          params,
          payload: {
            from: { email: "news@example.com" },
            name: "Primary SMTP",
            smtp: { host: "smtp.example.com", port: 587, security: "starttls" },
          },
        });

        const template = yield* client.templates.create({
          params,
          payload: {
            document: VALID_EDITOR_DOCUMENT,
            format: "visual",
            html: "<p>Original template HTML v1</p>",
            name: "Launch announcement",
            subject: "Launch day",
          },
        });

        const inherited = yield* client.templates.createCampaign({
          params: { ...params, templateId: template.id },
          payload: {
            excludedListIds: [],
            from: { email: "news@example.com" },
            listIds: [list.id],
            providerConnectionId: connection.id,
          },
        });

        assert.strictEqual(inherited.subject, "Launch day");
        assert.strictEqual(inherited.html, "<p>Original template HTML v1</p>");
        assert.strictEqual(inherited.status, "draft");

        const overridden = yield* client.templates.createCampaign({
          params: { ...params, templateId: template.id },
          payload: {
            excludedListIds: [],
            from: { email: "news@example.com" },
            listIds: [list.id],
            providerConnectionId: connection.id,
            subject: "Custom campaign subject",
          },
        });

        assert.strictEqual(overridden.subject, "Custom campaign subject");
        assert.strictEqual(overridden.html, "<p>Original template HTML v1</p>");

        yield* client.templates.update({
          params: { ...params, templateId: template.id },
          payload: {
            document: VALID_EDITOR_DOCUMENT,
            format: "visual",
            html: "<p>Updated template HTML v2</p>",
            name: "Launch announcement v2",
            subject: "Updated subject",
          },
        });

        const afterEdit = yield* client.campaigns.get({
          params: { ...params, campaignId: inherited.id },
        });

        assert.strictEqual(afterEdit.subject, "Launch day");
        assert.strictEqual(afterEdit.html, "<p>Original template HTML v1</p>");

        yield* client.templates.remove({
          params: { ...params, templateId: template.id },
        });

        const afterDelete = yield* client.campaigns.get({
          params: { ...params, campaignId: overridden.id },
        });

        assert.strictEqual(afterDelete.subject, "Custom campaign subject");
        assert.strictEqual(
          afterDelete.html,
          "<p>Original template HTML v1</p>"
        );

        const subjectless = yield* client.templates.create({
          params,
          payload: {
            format: "html",
            html: "<p>No default subject</p>",
            name: "Subjectless",
          },
        });

        const missingSubject = yield* Effect.flip(
          client.templates.createCampaign({
            params: { ...params, templateId: subjectless.id },
            payload: {
              excludedListIds: [],
              from: { email: "news@example.com" },
              listIds: [list.id],
              providerConnectionId: connection.id,
            },
          })
        );

        assert.strictEqual(missingSubject._tag, "InvalidTemplateContent");
      })
  );

  it.effect(
    "accepts >64 KiB visual templates and >64 KiB campaign HTML on content routes up to 1 MiB while keeping the 64 KiB cap on ordinary routes",
    () =>
      Effect.gen(function* testContentBodyCaps() {
        const cookie = yield* signedInPerson;
        const client = yield* clientWithCookie(cookie);

        const organization = yield* client.organizations.create({
          payload: { name: "Acme Content Caps" },
        });

        const params = { organizationId: organization.id };

        const largeDocument = {
          ...VALID_EDITOR_DOCUMENT,
          rows: [
            {
              columns: [
                {
                  blocks: [
                    {
                      id: "blk_01",
                      props: {
                        content: {
                          content: [
                            {
                              content: [
                                { text: "a".repeat(45 * 1024), type: "text" },
                              ],
                              type: "paragraph",
                            },
                          ],
                          type: "doc",
                        },
                      },
                      type: "text",
                    },
                  ],
                  id: "col_01",
                  props: {},
                  width: 100,
                },
              ],
              id: "row_01",
              props: {},
            },
          ],
        };

        const largeHtml = `<html><body><p>${"b".repeat(45 * 1024)}</p></body></html>`;

        const savedTemplate = yield* client.templates.create({
          params,
          payload: {
            document: largeDocument,
            format: "visual",
            html: largeHtml,
            name: "Large Visual Newsletter",
            subject: "Big issue",
          },
        });

        assert.strictEqual(savedTemplate.html.length, largeHtml.length);

        const list = yield* client.lists.create({
          params,
          payload: { name: "Large Campaign Audience" },
        });

        const connection = yield* client.providerConnections.create({
          params,
          payload: {
            from: { email: "news@example.com" },
            name: "SMTP Relay",
            smtp: { host: "smtp.example.com", port: 587, security: "starttls" },
          },
        });

        const largeCampaignHtml = `<html><body><p>${"c".repeat(110 * 1024)}</p></body></html>`;

        const savedCampaign = yield* client.campaigns.create({
          params,
          payload: {
            from: { email: "news@example.com" },
            html: largeCampaignHtml,
            listIds: [list.id],
            preheader: "Previewing a large issue",
            providerConnectionId: connection.id,
            subject: "Large HTML Campaign",
          },
        });

        assert.strictEqual(savedCampaign.html.length, largeCampaignHtml.length);
        assert.strictEqual(savedCampaign.preheader, "Previewing a large issue");

        const ordinaryOver64K = yield* request(
          "POST",
          `/api/organizations/${params.organizationId}/lists`,
          {
            body: { name: "x".repeat(66 * 1024) },
            headers: { cookie },
          }
        );

        assert.strictEqual(ordinaryOver64K.status, 413);

        const templateOver8M = yield* request(
          "POST",
          `/api/organizations/${params.organizationId}/templates`,
          {
            body: {
              format: "html",
              html: "x".repeat(8 * 1024 * 1024 + 1024),
              name: "Too Big",
            },
            headers: { cookie },
          }
        );

        assert.strictEqual(templateOver8M.status, 413);
      })
  );

  it.effect(
    "publishes immutable versions, tracks unpublished draft changes, enforces optimistic revision locks, rolls back safely, and isolates versions across Organizations",
    () =>
      Effect.gen(function* testTemplateVersioningAndRollback() {
        const owner = yield* ownOrganization;
        const { client, params } = owner;

        const created = yield* client.templates.create({
          params,
          payload: {
            format: "html",
            html: "<p>Hello {{ first_name }} — v1</p>",
            name: "Password Reset",
            requiredVariables: [
              {
                description: "Recipient first name",
                key: "first_name",
                required: true,
                type: "string",
              },
              { key: "reset_code", required: true, type: "number" },
            ],
            subject: "Reset your password v1",
          },
        });

        assert.strictEqual(created.revision, 1);
        assert.isNull(created.publishedVersionId);
        assert.isNull(created.publishedVersionNumber);
        assert.isFalse(created.hasUnpublishedChanges);
        assert.strictEqual(created.requiredVariables.length, 2);

        const publishedV1 = yield* client.templates.publish({
          params: { ...params, templateId: created.id },
          payload: {
            expectedRevision: created.revision,
            note: "Initial production release",
          },
        });

        assert.strictEqual(publishedV1.revision, 2);
        assert.isNotNull(publishedV1.publishedVersionId);
        assert.isTrue(publishedV1.publishedVersionId?.startsWith("tpv_"));
        assert.strictEqual(publishedV1.publishedVersionNumber, 1);
        assert.isFalse(publishedV1.hasUnpublishedChanges);

        const v1Id = publishedV1.publishedVersionId ?? assert.fail();

        const staleUpdate = yield* Effect.flip(
          client.templates.update({
            params: { ...params, templateId: created.id },
            payload: {
              expectedRevision: 1,
              format: "html",
              html: "<p>Stale write</p>",
              name: "Password Reset",
            },
          })
        );

        assert.strictEqual(staleUpdate._tag, "TemplateRevisionConflict");

        if (staleUpdate._tag === "TemplateRevisionConflict") {
          assert.strictEqual(staleUpdate.expectedRevision, 1);
          assert.strictEqual(staleUpdate.currentRevision, 2);
        }

        const draftEdited = yield* client.templates.update({
          params: { ...params, templateId: created.id },
          payload: {
            expectedRevision: 2,
            format: "html",
            html: "<p>Hello {{ first_name }} — v2 draft</p>",
            name: "Password Reset",
            requiredVariables: [
              { key: "first_name", required: true, type: "string" },
            ],
            subject: "Reset your password v2",
          },
        });

        assert.strictEqual(draftEdited.revision, 3);
        assert.strictEqual(draftEdited.publishedVersionId, v1Id);
        assert.strictEqual(draftEdited.publishedVersionNumber, 1);
        assert.isTrue(draftEdited.hasUnpublishedChanges);

        const v1Snapshot = yield* client.templates.getVersion({
          params: { ...params, templateId: created.id, versionId: v1Id },
        });

        assert.strictEqual(v1Snapshot.versionNumber, 1);
        assert.strictEqual(v1Snapshot.note, "Initial production release");
        assert.strictEqual(
          v1Snapshot.html,
          "<p>Hello {{ first_name }} — v1</p>"
        );
        assert.strictEqual(v1Snapshot.requiredVariables.length, 2);

        const stalePublish = yield* Effect.flip(
          client.templates.publish({
            params: { ...params, templateId: created.id },
            payload: { expectedRevision: 2 },
          })
        );

        assert.strictEqual(stalePublish._tag, "TemplateRevisionConflict");

        const publishedV2 = yield* client.templates.publish({
          params: { ...params, templateId: created.id },
          payload: { expectedRevision: 3, note: "Simplified copy" },
        });

        assert.strictEqual(publishedV2.revision, 4);
        assert.strictEqual(publishedV2.publishedVersionNumber, 2);
        assert.isFalse(publishedV2.hasUnpublishedChanges);
        const v2Id = publishedV2.publishedVersionId ?? assert.fail();

        const versionsPage = yield* client.templates.listVersions({
          params: { ...params, templateId: created.id },
          query: {},
        });

        assert.strictEqual(versionsPage.total, 2);
        assert.deepStrictEqual(
          versionsPage.versions.map((v) => v.versionNumber),
          [2, 1]
        );

        const rolledDraft = yield* client.templates.rollback({
          params: { ...params, templateId: created.id, versionId: v1Id },
          payload: { expectedRevision: 4, publish: false },
        });

        assert.strictEqual(rolledDraft.revision, 5);
        assert.strictEqual(
          rolledDraft.html,
          "<p>Hello {{ first_name }} — v1</p>"
        );
        assert.strictEqual(rolledDraft.publishedVersionId, v2Id);
        assert.strictEqual(rolledDraft.publishedVersionNumber, 2);
        assert.isTrue(rolledDraft.hasUnpublishedChanges);

        const staleRollback = yield* Effect.flip(
          client.templates.rollback({
            params: { ...params, templateId: created.id, versionId: v1Id },
            payload: { expectedRevision: 4, publish: true },
          })
        );

        assert.strictEqual(staleRollback._tag, "TemplateRevisionConflict");

        const rolledPublished = yield* client.templates.rollback({
          params: { ...params, templateId: created.id, versionId: v1Id },
          payload: { expectedRevision: 5, publish: true },
        });

        assert.strictEqual(rolledPublished.revision, 6);
        assert.strictEqual(rolledPublished.publishedVersionNumber, 3);
        assert.isFalse(rolledPublished.hasUnpublishedChanges);
        assert.strictEqual(
          rolledPublished.html,
          "<p>Hello {{ first_name }} — v1</p>"
        );

        const v3Id = rolledPublished.publishedVersionId ?? assert.fail();

        const v3Snapshot = yield* client.templates.getVersion({
          params: { ...params, templateId: created.id, versionId: v3Id },
        });

        assert.strictEqual(v3Snapshot.note, "Rolled back to v1");

        const missingVersion = yield* Effect.flip(
          client.templates.getVersion({
            params: {
              ...params,
              templateId: created.id,
              versionId: MISSING_VERSION_ID,
            },
          })
        );

        assert.strictEqual(missingVersion._tag, "TemplateVersionNotFound");

        const apiKeyRead = yield* client.apiKeys.create({
          params,
          payload: { name: "Templates Reader", scopes: ["templates:read"] },
        });

        const readClient = yield* clientWithApiKey(apiKeyRead.token);

        const readVersions = yield* readClient.templates.listVersions({
          params: { ...params, templateId: created.id },
          query: {},
        });

        assert.strictEqual(readVersions.total, 3);

        const outsider = yield* ownOrganization;

        const foreignVersion = yield* Effect.flip(
          outsider.client.templates.getVersion({
            params: {
              organizationId: outsider.params.organizationId,
              templateId: created.id,
              versionId: v1Id,
            },
          })
        );

        assert.strictEqual(foreignVersion._tag, "TemplateNotFound");

        yield* client.templates.remove({
          params: { ...params, templateId: created.id },
        });

        const deletedTemplate = yield* Effect.flip(
          client.templates.get({
            params: { ...params, templateId: created.id },
          })
        );

        assert.strictEqual(deletedTemplate._tag, "TemplateNotFound");
      })
  );

  it.effect(
    "isolates live Transactional sends to the published Template version, keeps unpublished drafts backward-compatible, and synchronously enforces requiredVariables",
    () =>
      Effect.gen(function* testTransactionalPublishedVersionAndVariables() {
        const owner = yield* ownOrganization;
        const { client, params } = owner;
        const domain = "versioned-tx.example";

        yield* client.providerConnections.create({
          params,
          payload: {
            from: { email: `noreply@${domain}`, name: "Acme Support" },
            name: "Transactional SMTP",
            smtp: {
              host: "smtp.acme.example",
              port: 587,
              security: "starttls",
            },
          },
        });

        yield* addReadySendingDomain(owner, domain);

        const outbox = yield* SmtpOutbox;
        const worker = yield* QueueWorker;

        const template = yield* client.templates.create({
          params,
          payload: {
            format: "html",
            html: "<p>Draft body for {{ first_name }}</p>",
            name: "Receipt",
            requiredVariables: [
              { key: "first_name", required: true, type: "string" },
              { key: "amount", required: true, type: "number" },
              { key: "items", required: true, type: "array" },
              { key: "meta", required: false, type: "object" },
            ],
            subject: "Receipt Draft {{ first_name }}",
          },
        });

        const invalidMissing = yield* Effect.flip(
          client.transactional.send({
            headers: {},
            params,
            payload: {
              templateId: template.id,
              to: uniqueEmail(),
              variables: { first_name: "Ada" },
            },
          })
        );

        assert.strictEqual(invalidMissing._tag, "TemplateVariablesInvalid");

        if (invalidMissing._tag === "TemplateVariablesInvalid") {
          assert.deepStrictEqual(invalidMissing.missing, ["amount", "items"]);
          assert.deepStrictEqual(invalidMissing.invalid, []);
        }

        const invalidType = yield* Effect.flip(
          client.transactional.send({
            headers: {},
            params,
            payload: {
              templateId: template.id,
              to: uniqueEmail(),
              variables: {
                amount: "not-a-number",
                first_name: "Ada",
                items: { wrong: true },
                meta: "should-be-object",
              },
            },
          })
        );

        assert.strictEqual(invalidType._tag, "TemplateVariablesInvalid");

        if (invalidType._tag === "TemplateVariablesInvalid") {
          assert.deepStrictEqual(invalidType.missing, []);
          assert.deepStrictEqual(
            invalidType.invalid.map((entry) => entry.key),
            ["amount", "items", "meta"]
          );
        }

        const draftSentBefore = (yield* outbox.sent).length;

        const legacyDraftSend = yield* client.transactional.send({
          headers: {},
          params,
          payload: {
            templateId: template.id,
            to: uniqueEmail(),
            variables: {
              amount: 49,
              first_name: "Ada",
              items: [{ sku: "coffee-1" }],
              meta: { currency: "USD" },
            },
          },
        });

        yield* worker.deliverAll;
        const afterLegacy = yield* outbox.sent;
        assert.strictEqual(afterLegacy.length, draftSentBefore + 1);
        assert.include(
          afterLegacy.at(-1)?.email.html ?? "",
          "Draft body for Ada"
        );
        assert.isTrue(legacyDraftSend.id.startsWith("trx_"));

        yield* client.templates.publish({
          params: { ...params, templateId: template.id },
          payload: { note: "Live v1" },
        });

        yield* client.templates.update({
          params: { ...params, templateId: template.id },
          payload: {
            format: "html",
            html: "<p>UNPUBLISHED BROKEN DRAFT {{ first_name }}</p>",
            name: "Receipt",
            requiredVariables: [
              { key: "brand_new_draft_var", required: true, type: "string" },
            ],
            subject: "Unpublished Draft Subject",
          },
        });

        const countBeforeLive = (yield* outbox.sent).length;

        yield* client.transactional.send({
          headers: {},
          params,
          payload: {
            templateId: template.id,
            to: uniqueEmail(),
            variables: {
              amount: 99,
              first_name: "Grace",
              items: [{ sku: "tea-2" }],
            },
          },
        });

        yield* worker.deliverAll;
        const afterLive = yield* outbox.sent;
        assert.strictEqual(afterLive.length, countBeforeLive + 1);
        assert.strictEqual(
          afterLive.at(-1)?.email.subject,
          "Receipt Draft Grace"
        );
        assert.include(
          afterLive.at(-1)?.email.html ?? "",
          "Draft body for Grace"
        );
        assert.notInclude(
          afterLive.at(-1)?.email.html ?? "",
          "UNPUBLISHED BROKEN DRAFT"
        );

        yield* client.templates.publish({
          params: { ...params, templateId: template.id },
          payload: { note: "Promote v2" },
        });

        const rejectedAfterV2 = yield* Effect.flip(
          client.transactional.send({
            headers: {},
            params,
            payload: {
              templateId: template.id,
              to: uniqueEmail(),
              variables: {
                amount: 99,
                first_name: "Grace",
                items: [{ sku: "tea-2" }],
              },
            },
          })
        );

        assert.strictEqual(rejectedAfterV2._tag, "TemplateVariablesInvalid");

        if (rejectedAfterV2._tag === "TemplateVariablesInvalid") {
          assert.deepStrictEqual(rejectedAfterV2.missing, [
            "brand_new_draft_var",
          ]);
        }
      })
  );

  it.effect(
    "imports Mailchimp HTML and MJML templates in dry-run and save modes with >64 KiB body support and sanitization",
    () =>
      Effect.gen(function* testTemplateMigrationImport() {
        const cookie = yield* signedInPerson;
        const client = yield* clientWithCookie(cookie);

        const organization = yield* client.organizations.create({
          payload: { name: "Import Migration Org" },
        });

        const params = { organizationId: organization.id };

        const mailchimpHtml = `<!DOCTYPE html>
<html>
<head><title>Welcome *|FNAME|*</title><script>alert(1)</script></head>
<body>
  <div class="mcnPreviewText" style="display:none;max-height:0;overflow:hidden;">Sneak peek</div>
  <img src="https://mcusercontent.com/org/hero.png" alt="Hero" />
  <p>Hello *|TITLE:FNAME|*!</p>
  <a href="*|UNSUB|*">Unsubscribe</a>
  <p>*|MC:TOC|*</p>
</body>
</html>`;

        const preview = yield* client.templates.import({
          params,
          payload: {
            dryRun: true,
            format: "html",
            platform: "auto",
            source: mailchimpHtml,
          },
        });

        assert.isNull(preview.template);
        assert.strictEqual(preview.report.detectedPlatform, "mailchimp");
        assert.strictEqual(preview.report.name, "Welcome {{ first_name }}");
        assert.strictEqual(preview.report.subject, "Welcome {{ first_name }}");
        assert.strictEqual(preview.report.preheader, "Sneak peek");
        assert.strictEqual(preview.report.strippedElementCount, 1);
        assert.strictEqual(preview.report.externalImageCount, 1);
        assert.strictEqual(preview.report.convertedTagCount, 2);
        assert.notInclude(preview.report.html, "<script>");

        const beforeSave = yield* client.templates.list({ params, query: {} });

        assert.strictEqual(beforeSave.total, 0);

        const savedHtml = yield* client.templates.import({
          params,
          payload: {
            dryRun: false,
            format: "html",
            name: "Imported Welcome",
            platform: "mailchimp",
            source: mailchimpHtml,
          },
        });

        assert.isNotNull(savedHtml.template);
        assert.strictEqual(savedHtml.template?.name, "Imported Welcome");
        assert.strictEqual(savedHtml.template?.format, "html");
        assert.include(
          savedHtml.template?.html ?? "",
          "{{ first_name | capitalize }}"
        );
        assert.include(savedHtml.template?.text ?? "", "Hello");

        const largeMjml = `<mjml><mj-head><mj-title>Big MJML</mj-title></mj-head><mj-body><mj-section><mj-column><mj-text>${"a".repeat(80 * 1024)} {{ person.first_name }}</mj-text></mj-column></mj-section></mj-body></mjml>`;

        const savedMjml = yield* client.templates.import({
          params,
          payload: {
            format: "mjml",
            platform: "klaviyo",
            source: largeMjml,
          },
        });

        assert.isNotNull(savedMjml.template);
        assert.strictEqual(savedMjml.template?.format, "mjml");
        assert.include(savedMjml.template?.mjml ?? "", "{{ first_name }}");

        const emptyAfterSanitize = yield* Effect.flip(
          client.templates.import({
            params,
            payload: {
              format: "html",
              source: "<script>alert(1)</script>",
            },
          })
        );

        assert.strictEqual(emptyAfterSanitize._tag, "InvalidTemplateContent");

        const oversizedCombinedDryRun = yield* Effect.flip(
          client.templates.import({
            params,
            payload: {
              compiledHtml: `<p>${"b".repeat(220 * 1024)}</p>`,
              dryRun: true,
              format: "mjml",
              source: `<mjml><mj-body><mj-text>${"a".repeat(500 * 1024)}</mj-text></mj-body></mjml>`,
            },
          })
        );

        assert.strictEqual(
          oversizedCombinedDryRun._tag,
          "InvalidTemplateContent"
        );

        const over1M = yield* request(
          "POST",
          `/api/organizations/${params.organizationId}/templates/import`,
          {
            body: {
              format: "html",
              source: `<p>${"z".repeat(1025 * 1024)}</p>`,
            },
            headers: { cookie },
          }
        );

        assert.strictEqual(over1M.status, 413);
      })
  );
});
