import { assert, layer } from "@effect/vitest";
import { Effect, Exit, Predicate } from "effect";

import { ownOrganization } from "./accounts.ts";
import { TestApp } from "./harness.ts";
import { addReadySendingDomain } from "./ready-sending-domain.ts";

const POSTAL_ADDRESS = "Unit 3 & 4, Mill Lane\nBristol BS1 4XE";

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
  version: 7,
} as const;

const failTag = <A, E>(exit: Exit.Exit<A, E>) => {
  if (Exit.isSuccess(exit)) {
    return null;
  }

  const [first] = exit.cause.reasons;

  if (first !== undefined && first._tag === "Fail") {
    const { error } = first;

    if (Predicate.hasProperty(error, "_tag")) {
      return String(error._tag);
    }
  }

  return "unexpected";
};

layer(TestApp, { timeout: "30 seconds" })(
  "Campaign Studio API (visual format, flexible drafts, revision conflicts)",
  (it) => {
    it.effect(
      "creates, updates, duplicates, and reloads native visual Campaigns with flexible drafts (null from, 0 lists, null provider)",
      () =>
        Effect.gen(function* testVisualAndFlexibleDrafts() {
          const { client, params } = yield* ownOrganization;

          const created = yield* client.campaigns.create({
            params,
            payload: {
              document: VALID_EDITOR_DOCUMENT,
              excludedListIds: [],
              format: "visual",
              from: null,
              html: "<p>Hello from Mailquilt</p>",
              listIds: [],
              markdown: null,
              providerConnectionId: null,
              subject: "Flexible visual draft",
            },
          });

          assert.strictEqual(created.format, "visual");
          assert.strictEqual(created.from, null);
          assert.strictEqual(created.providerConnectionId, null);
          assert.deepStrictEqual(created.listIds, []);
          assert.strictEqual(created.revision, 1);
          assert.deepStrictEqual(created.document, VALID_EDITOR_DOCUMENT);

          const fetched = yield* client.campaigns.get({
            params: { ...params, campaignId: created.id },
          });

          assert.strictEqual(fetched.format, "visual");
          assert.strictEqual(fetched.revision, 1);
          assert.deepStrictEqual(fetched.document, VALID_EDITOR_DOCUMENT);

          const updated = yield* client.campaigns.update({
            params: { ...params, campaignId: created.id },
            payload: {
              document: VALID_EDITOR_DOCUMENT,
              excludedListIds: [],
              expectedRevision: 1,
              format: "visual",
              from: { email: "news@acme.example", name: "Acme News" },
              html: "<p>Updated visual content</p>",
              listIds: [],
              markdown: null,
              providerConnectionId: null,
              subject: "Updated flexible draft",
            },
          });

          assert.strictEqual(updated.revision, 2);
          assert.strictEqual(updated.from?.email, "news@acme.example");
          assert.strictEqual(updated.subject, "Updated flexible draft");

          const staleUpdate = yield* Effect.exit(
            client.campaigns.update({
              params: { ...params, campaignId: created.id },
              payload: {
                document: VALID_EDITOR_DOCUMENT,
                excludedListIds: [],
                expectedRevision: 1,
                format: "visual",
                from: null,
                html: "<p>Stale update</p>",
                listIds: [],
                markdown: null,
                providerConnectionId: null,
                subject: "Stale edit",
              },
            })
          );

          assert.strictEqual(failTag(staleUpdate), "CampaignRevisionConflict");

          const duplicated = yield* client.campaigns.duplicate({
            params: { ...params, campaignId: created.id },
          });

          assert.strictEqual(duplicated.format, "visual");
          assert.strictEqual(duplicated.revision, 1);
          assert.deepStrictEqual(duplicated.document, VALID_EDITOR_DOCUMENT);
          assert.strictEqual(duplicated.from?.email, "news@acme.example");
        })
    );

    it.effect(
      "rejects corrupt visual BlocksDocument payloads with InvalidTemplateContent",
      () =>
        Effect.gen(function* testCorruptVisualDoc() {
          const { client, params } = yield* ownOrganization;

          const exit = yield* Effect.exit(
            client.campaigns.create({
              params,
              payload: {
                document: { broken: true },
                excludedListIds: [],
                format: "visual",
                from: null,
                html: "<p>Broken</p>",
                listIds: [],
                markdown: null,
                providerConnectionId: null,
                subject: "Corrupt visual doc",
              },
            })
          );

          assert.strictEqual(failTag(exit), "InvalidTemplateContent");
        })
    );

    it.effect(
      "strictly enforces sender and audience on send, schedule, and testSend while allowing flexible drafts",
      () =>
        Effect.gen(function* testStrictDeliveryGates() {
          const { client, params } = yield* ownOrganization;

          yield* addReadySendingDomain({ client, params });
          yield* client.organizations.updatePostalAddress({
            params,
            payload: { postalAddress: POSTAL_ADDRESS },
          });

          const connection = yield* client.providerConnections.create({
            params,
            payload: {
              from: { email: "news@acme.example", name: "Acme News" },
              name: "Postmark",
              smtp: {
                host: "smtp.example.com",
                port: 587,
                security: "starttls",
              },
            },
          });

          const list = yield* client.lists.create({
            params,
            payload: { name: "Launch list" },
          });

          yield* client.contacts.create({
            params,
            payload: {
              email: "reader@example.com",
              listIds: [list.id],
            },
          });

          const draft = yield* client.campaigns.create({
            params,
            payload: {
              document: VALID_EDITOR_DOCUMENT,
              excludedListIds: [],
              format: "visual",
              from: null,
              html: "<p>Ready soon</p>",
              listIds: [],
              markdown: null,
              providerConnectionId: connection.id,
              subject: "Needs sender and audience",
            },
          });

          const campaignParams = { ...params, campaignId: draft.id };

          const schedulePayload = {
            localDateTime: "2030-06-15T12:00",
            timeZone: "UTC",
          };

          const sendMissingAudience = yield* Effect.exit(
            client.campaigns.send({ params: campaignParams })
          );

          assert.strictEqual(
            failTag(sendMissingAudience),
            "CampaignAudienceRequired"
          );

          const scheduleMissingAudience = yield* Effect.exit(
            client.campaigns.schedule({
              params: campaignParams,
              payload: schedulePayload,
            })
          );

          assert.strictEqual(
            failTag(scheduleMissingAudience),
            "CampaignAudienceRequired"
          );

          const testMissingSender = yield* Effect.exit(
            client.campaigns.testSend({
              params: campaignParams,
              payload: { to: "qa@acme.example" },
            })
          );

          assert.strictEqual(
            failTag(testMissingSender),
            "CampaignSenderRequired"
          );

          yield* client.campaigns.update({
            params: campaignParams,
            payload: {
              document: VALID_EDITOR_DOCUMENT,
              excludedListIds: [],
              expectedRevision: 1,
              format: "visual",
              from: null,
              html: "<p>Now has audience</p>",
              listIds: [list.id],
              markdown: null,
              providerConnectionId: connection.id,
              subject: "Still needs sender",
            },
          });

          const sendMissingSender = yield* Effect.exit(
            client.campaigns.send({ params: campaignParams })
          );

          assert.strictEqual(
            failTag(sendMissingSender),
            "CampaignSenderRequired"
          );

          const scheduleMissingSender = yield* Effect.exit(
            client.campaigns.schedule({
              params: campaignParams,
              payload: schedulePayload,
            })
          );

          assert.strictEqual(
            failTag(scheduleMissingSender),
            "CampaignSenderRequired"
          );

          yield* client.campaigns.update({
            params: campaignParams,
            payload: {
              document: VALID_EDITOR_DOCUMENT,
              excludedListIds: [],
              expectedRevision: 2,
              format: "visual",
              from: { email: "news@acme.example", name: "Acme News" },
              html: "<p>Fully ready</p>",
              listIds: [list.id],
              markdown: null,
              providerConnectionId: connection.id,
              subject: "Ready to schedule",
            },
          });

          const scheduled = yield* client.campaigns.schedule({
            params: campaignParams,
            payload: schedulePayload,
          });

          assert.strictEqual(scheduled.status, "scheduled");
        })
    );

    it.effect(
      "preserves visual format and document when creating a Campaign from a visual Template",
      () =>
        Effect.gen(function* testTemplateToVisualCampaign() {
          const { client, params } = yield* ownOrganization;

          const template = yield* client.templates.create({
            params,
            payload: {
              document: VALID_EDITOR_DOCUMENT,
              format: "visual",
              html: "<p>Hello from visual template</p>",
              name: "Visual Broadcast",
              subject: "From visual template",
            },
          });

          const list = yield* client.lists.create({
            params,
            payload: { name: "Subscribers" },
          });

          const connection = yield* client.providerConnections.create({
            params,
            payload: {
              from: { email: "news@acme.example", name: "Acme News" },
              name: "Postmark",
              smtp: {
                host: "smtp.example.com",
                port: 587,
                security: "starttls",
              },
            },
          });

          const created = yield* client.templates.createCampaign({
            params: { ...params, templateId: template.id },
            payload: {
              from: { email: "news@acme.example", name: "Acme News" },
              listIds: [list.id],
              providerConnectionId: connection.id,
            },
          });

          assert.strictEqual(created.format, "visual");
          assert.strictEqual(created.subject, "From visual template");
          assert.deepStrictEqual(created.document, VALID_EDITOR_DOCUMENT);
        })
    );
  }
);
