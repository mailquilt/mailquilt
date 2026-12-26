import { assert, layer } from "@effect/vitest";
import { TemplateIdSchema } from "@repo/domain";
import { Effect } from "effect";

import {
  clientWithCookie,
  ownOrganization,
  send as request,
  signedInPerson,
} from "./accounts.ts";
import { TestApp } from "./harness.ts";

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

        const contentOver1M = yield* request(
          "POST",
          `/api/organizations/${params.organizationId}/templates`,
          {
            body: {
              format: "html",
              html: "x".repeat(1025 * 1024),
              name: "Too Big",
            },
            headers: { cookie },
          }
        );

        assert.strictEqual(contentOver1M.status, 413);
      })
  );
});
