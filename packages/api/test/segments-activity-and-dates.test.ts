import { assert, layer } from "@effect/vitest";
import { CampaignIdSchema } from "@repo/domain";
import type { SegmentDefinition } from "@repo/domain";
import { Effect, Redacted } from "effect";
import { SqlClient } from "effect/sql";

import { ownOrganization } from "./accounts.ts";
import { TestApp } from "./harness.ts";

const SMTP_PAYLOAD = {
  credentials: {
    password: Redacted.make("secret"),
    username: Redacted.make("mailer"),
  },
  from: { email: "news@acme.example", name: "Acme" },
  name: "Relay",
  smtp: { host: "smtp.example.com", port: 587, security: "starttls" as const },
};

layer(TestApp, { timeout: "2 minutes" })(
  "Segments campaign_activity and contact_date predicates",
  (test) => {
    test.effect(
      "evaluates all six campaign_activity operators accurately and handles deleted draft campaigns safely",
      () =>
        Effect.gen(function* evaluateCampaignActivity() {
          const { client, params } = yield* ownOrganization;
          const { organizationId } = params;
          const sql = yield* SqlClient.SqlClient;

          const list = yield* client.lists.create({
            params,
            payload: { name: "Subscribers" },
          });

          const connection = yield* client.providerConnections.create({
            params,
            payload: SMTP_PAYLOAD,
          });

          const campaign = yield* client.campaigns.create({
            params,
            payload: {
              from: { email: "news@acme.example", name: "Acme" },
              html: "<p>Spring launch</p>",
              listIds: [list.id],
              providerConnectionId: connection.id,
              subject: "Spring launch",
            },
          });

          const draftToDelete = yield* client.campaigns.create({
            params,
            payload: {
              from: { email: "news@acme.example", name: "Acme" },
              html: "<p>Temporary draft</p>",
              listIds: [list.id],
              providerConnectionId: connection.id,
              subject: "Temporary draft",
            },
          });

          const alice = yield* client.contacts.create({
            params,
            payload: { email: "alice@example.com", listIds: [list.id] },
          });

          const bob = yield* client.contacts.create({
            params,
            payload: { email: "bob@example.com", listIds: [list.id] },
          });

          const carol = yield* client.contacts.create({
            params,
            payload: { email: "carol@example.com", listIds: [list.id] },
          });

          const dave = yield* client.contacts.create({
            params,
            payload: { email: "dave@example.com", listIds: [list.id] },
          });

          const eve = yield* client.contacts.create({
            params,
            payload: { email: "eve@example.com", listIds: [list.id] },
          });

          yield* sql`
            update campaigns
            set status = 'sent', sent_at = now(), recipients_total = 4, recipients_sent = 3, recipients_failed = 1
            where organization_id = ${organizationId} and id = ${campaign.id}
          `;

          yield* sql`
            insert into campaign_recipients (
              organization_id,
              campaign_id,
              contact_id,
              email,
              batch,
              status,
              processed_at,
              opened_at,
              clicked_at,
              human_clicked_at
            )
            values
              (${organizationId}, ${campaign.id}, ${alice.id}, ${alice.email}, 0, 'sent', now(), now(), now(), now()),
              (${organizationId}, ${campaign.id}, ${bob.id}, ${bob.email}, 0, 'sent', now(), now(), now(), null),
              (${organizationId}, ${campaign.id}, ${carol.id}, ${carol.email}, 0, 'sent', now(), null, null, null),
              (${organizationId}, ${campaign.id}, ${eve.id}, ${eve.email}, 0, 'failed', now(), null, null, null)
          `;

          const previewIds = (definition: SegmentDefinition) =>
            client.segments
              .preview({ params, payload: { definition }, query: {} })
              .pipe(
                Effect.map((page) =>
                  page.contacts.map((contact) => contact.id).toSorted()
                )
              );

          assert.deepStrictEqual(
            yield* previewIds({
              match: "all",
              rules: [
                {
                  campaignId: campaign.id,
                  kind: "campaign_activity",
                  operator: "received",
                },
              ],
            }),
            [alice.id, bob.id, carol.id].toSorted()
          );

          assert.deepStrictEqual(
            yield* previewIds({
              match: "all",
              rules: [
                {
                  campaignId: campaign.id,
                  kind: "campaign_activity",
                  operator: "not_received",
                },
              ],
            }),
            [dave.id, eve.id].toSorted()
          );

          assert.deepStrictEqual(
            yield* previewIds({
              match: "all",
              rules: [
                {
                  campaignId: campaign.id,
                  kind: "campaign_activity",
                  operator: "opened",
                },
              ],
            }),
            [alice.id, bob.id].toSorted()
          );

          assert.deepStrictEqual(
            yield* previewIds({
              match: "all",
              rules: [
                {
                  campaignId: campaign.id,
                  kind: "campaign_activity",
                  operator: "not_opened",
                },
              ],
            }),
            [carol.id]
          );

          assert.deepStrictEqual(
            yield* previewIds({
              match: "all",
              rules: [
                {
                  campaignId: campaign.id,
                  kind: "campaign_activity",
                  operator: "clicked",
                },
              ],
            }),
            [alice.id]
          );

          assert.deepStrictEqual(
            yield* previewIds({
              match: "all",
              rules: [
                {
                  campaignId: campaign.id,
                  kind: "campaign_activity",
                  operator: "not_clicked",
                },
              ],
            }),
            [bob.id, carol.id].toSorted()
          );

          assert.deepStrictEqual(
            yield* previewIds({
              match: "any",
              rules: [
                {
                  campaignId: campaign.id,
                  kind: "campaign_activity",
                  operator: "clicked",
                },
                {
                  campaignId: campaign.id,
                  kind: "campaign_activity",
                  operator: "not_opened",
                },
              ],
            }),
            [alice.id, carol.id].toSorted()
          );

          const saved = yield* client.segments.create({
            params,
            payload: {
              definition: {
                match: "all",
                rules: [
                  {
                    campaignId: campaign.id,
                    kind: "campaign_activity",
                    operator: "not_opened",
                  },
                ],
              },
              name: "Spring launch non-openers",
            },
          });

          const savedContacts = yield* client.segments.contacts({
            params: { ...params, segmentId: saved.id },
            query: {},
          });

          assert.deepStrictEqual(
            savedContacts.contacts.map((contact) => contact.id),
            [carol.id]
          );

          const draftSegment = yield* client.segments.create({
            params,
            payload: {
              definition: {
                match: "all",
                rules: [
                  {
                    campaignId: draftToDelete.id,
                    kind: "campaign_activity",
                    operator: "received",
                  },
                ],
              },
              name: "Draft campaign recipients",
            },
          });

          const draftNotReceivedSegment = yield* client.segments.create({
            params,
            payload: {
              definition: {
                match: "all",
                rules: [
                  {
                    campaignId: draftToDelete.id,
                    kind: "campaign_activity",
                    operator: "not_received",
                  },
                ],
              },
              name: "Draft campaign non-recipients",
            },
          });

          yield* client.campaigns.delete({
            params: { ...params, campaignId: draftToDelete.id },
          });

          const afterDelete = yield* client.segments.contacts({
            params: { ...params, segmentId: draftSegment.id },
            query: {},
          });

          const afterDeleteNotReceived = yield* client.segments.contacts({
            params: { ...params, segmentId: draftNotReceivedSegment.id },
            query: {},
          });

          assert.strictEqual(afterDelete.total, 0);
          assert.strictEqual(afterDeleteNotReceived.total, 0);

          const prunedNotReceivedSegment = yield* client.segments.create({
            params,
            payload: {
              definition: {
                match: "all",
                rules: [
                  {
                    campaignId: campaign.id,
                    kind: "campaign_activity",
                    operator: "not_received",
                  },
                ],
              },
              name: "Spring launch non-recipients",
            },
          });

          const beforePruneNotReceived = yield* client.segments.contacts({
            params: { ...params, segmentId: prunedNotReceivedSegment.id },
            query: {},
          });

          assert.deepStrictEqual(
            beforePruneNotReceived.contacts
              .map((contact) => contact.id)
              .toSorted(),
            [dave.id, eve.id].toSorted()
          );

          yield* sql`
            delete from campaign_recipients
            where organization_id = ${organizationId}
              and campaign_id = ${campaign.id}
          `;

          yield* sql`
            update campaigns
            set recipients_pruned_at = now()
            where organization_id = ${organizationId}
              and id = ${campaign.id}
          `;

          const afterPruneNotReceived = yield* client.segments.contacts({
            params: { ...params, segmentId: prunedNotReceivedSegment.id },
            query: {},
          });

          const afterPruneReceived = yield* previewIds({
            match: "all",
            rules: [
              {
                campaignId: campaign.id,
                kind: "campaign_activity",
                operator: "received",
              },
            ],
          });

          assert.strictEqual(afterPruneNotReceived.total, 0);
          assert.deepStrictEqual(afterPruneReceived, []);
        })
    );

    test.effect(
      "evaluates contact_date predicates for created_at and subscribed_at across relative and absolute UTC date windows",
      () =>
        Effect.gen(function* evaluateContactDates() {
          const { client, params } = yield* ownOrganization;
          const { organizationId } = params;
          const sql = yield* SqlClient.SqlClient;

          const mainList = yield* client.lists.create({
            params,
            payload: { name: "Main" },
          });

          const doiList = yield* client.lists.create({
            params,
            payload: { doubleOptIn: true, name: "Double opt-in" },
          });

          const recent = yield* client.contacts.create({
            params,
            payload: { email: "recent@example.com", listIds: [mainList.id] },
          });

          const exactDay = yield* client.contacts.create({
            params,
            payload: { email: "exact@example.com", listIds: [mainList.id] },
          });

          const veteran = yield* client.contacts.create({
            params,
            payload: { email: "veteran@example.com", listIds: [mainList.id] },
          });

          const pendingOnly = yield* client.contacts.create({
            params,
            payload: { email: "pending@example.com", listIds: [doiList.id] },
          });

          const unsubscribedOnly = yield* client.contacts.create({
            params,
            payload: {
              email: "unsubscribed@example.com",
              listIds: [mainList.id],
            },
          });

          const noList = yield* client.contacts.create({
            params,
            payload: { email: "nolist@example.com", listIds: [] },
          });

          yield* sql`
            update contacts
            set created_at = now() - interval '3 days'
            where organization_id = ${organizationId} and id = ${recent.id}
          `;

          yield* sql`
            update contacts
            set created_at = '2026-06-15T14:30:00Z'::timestamptz
            where organization_id = ${organizationId} and id = ${exactDay.id}
          `;

          yield* sql`
            update contacts
            set created_at = '2025-01-10T08:00:00Z'::timestamptz
            where organization_id = ${organizationId} and id = ${veteran.id}
          `;

          yield* sql`
            update contacts
            set created_at = '2025-03-01T00:00:00Z'::timestamptz
            where organization_id = ${organizationId} and id in (${pendingOnly.id}, ${unsubscribedOnly.id}, ${noList.id})
          `;

          yield* sql`
            update subscriptions
            set created_at = '2025-01-01T00:00:00Z'::timestamptz,
                consented_at = now() - interval '2 days'
            where organization_id = ${organizationId} and contact_id = ${recent.id}
          `;

          yield* sql`
            update subscriptions
            set created_at = '2025-02-01T00:00:00Z'::timestamptz,
                consented_at = '2026-06-15T23:59:59Z'::timestamptz
            where organization_id = ${organizationId} and contact_id = ${exactDay.id}
          `;

          yield* sql`
            update subscriptions
            set created_at = '2025-01-10T09:00:00Z'::timestamptz,
                consented_at = null,
                consent_source = null
            where organization_id = ${organizationId} and contact_id = ${veteran.id}
          `;

          yield* sql`
            update subscriptions
            set status = 'unsubscribed',
                consented_at = now() - interval '1 day'
            where organization_id = ${organizationId} and contact_id = ${unsubscribedOnly.id}
          `;

          const previewIds = (definition: SegmentDefinition) =>
            client.segments
              .preview({ params, payload: { definition }, query: {} })
              .pipe(
                Effect.map((page) =>
                  page.contacts.map((contact) => contact.id).toSorted()
                )
              );

          assert.deepStrictEqual(
            yield* previewIds({
              match: "all",
              rules: [
                {
                  days: 7,
                  field: "created_at",
                  kind: "contact_date",
                  operator: "within_last_days",
                },
              ],
            }),
            [recent.id]
          );

          assert.deepStrictEqual(
            yield* previewIds({
              match: "all",
              rules: [
                {
                  date: "2026-06-15",
                  field: "created_at",
                  kind: "contact_date",
                  operator: "on",
                },
              ],
            }),
            [exactDay.id]
          );

          assert.deepStrictEqual(
            yield* previewIds({
              match: "all",
              rules: [
                {
                  date: "2025-02-01",
                  field: "created_at",
                  kind: "contact_date",
                  operator: "before",
                },
              ],
            }),
            [veteran.id]
          );

          assert.deepStrictEqual(
            yield* previewIds({
              match: "all",
              rules: [
                {
                  date: "2026-06-15",
                  field: "created_at",
                  kind: "contact_date",
                  operator: "after",
                },
              ],
            }),
            [recent.id]
          );

          assert.deepStrictEqual(
            yield* previewIds({
              match: "all",
              rules: [
                {
                  days: 5,
                  field: "subscribed_at",
                  kind: "contact_date",
                  operator: "within_last_days",
                },
              ],
            }),
            [recent.id]
          );

          assert.deepStrictEqual(
            yield* previewIds({
              match: "all",
              rules: [
                {
                  date: "2026-06-15",
                  field: "subscribed_at",
                  kind: "contact_date",
                  operator: "on",
                },
              ],
            }),
            [exactDay.id]
          );

          assert.deepStrictEqual(
            yield* previewIds({
              match: "all",
              rules: [
                {
                  days: 300,
                  field: "subscribed_at",
                  kind: "contact_date",
                  operator: "more_than_days_ago",
                },
              ],
            }),
            [veteran.id]
          );

          assert.deepStrictEqual(
            yield* previewIds({
              match: "all",
              rules: [
                {
                  date: "2025-02-01",
                  field: "subscribed_at",
                  kind: "contact_date",
                  operator: "before",
                },
              ],
            }),
            [veteran.id]
          );

          assert.deepStrictEqual(
            yield* previewIds({
              match: "all",
              rules: [
                {
                  date: "2026-06-15",
                  field: "subscribed_at",
                  kind: "contact_date",
                  operator: "after",
                },
              ],
            }),
            [recent.id]
          );

          assert.deepStrictEqual(
            yield* previewIds({
              match: "any",
              rules: [
                {
                  date: "2026-06-15",
                  field: "created_at",
                  kind: "contact_date",
                  operator: "on",
                },
                {
                  days: 5,
                  field: "subscribed_at",
                  kind: "contact_date",
                  operator: "within_last_days",
                },
              ],
            }),
            [exactDay.id, recent.id].toSorted()
          );
        })
    );

    test.effect(
      "aggregates subscribed_at by earliest active subscription so multi-List Contacts partition cleanly without overlap",
      () =>
        Effect.gen(function* partitionMultiListContacts() {
          const { client, params } = yield* ownOrganization;
          const { organizationId } = params;
          const sql = yield* SqlClient.SqlClient;

          const listA = yield* client.lists.create({
            params,
            payload: { name: "List A" },
          });

          const listB = yield* client.lists.create({
            params,
            payload: { name: "List B" },
          });

          const multiList = yield* client.contacts.create({
            params,
            payload: {
              email: "multilist@example.com",
              listIds: [listA.id, listB.id],
            },
          });

          const recentOnly = yield* client.contacts.create({
            params,
            payload: { email: "recent-only@example.com", listIds: [listB.id] },
          });

          const resubscribed = yield* client.contacts.create({
            params,
            payload: {
              email: "resubscribed@example.com",
              listIds: [listA.id, listB.id],
            },
          });

          const noActive = yield* client.contacts.create({
            params,
            payload: { email: "no-active@example.com", listIds: [] },
          });

          yield* sql`
            update subscriptions
            set consented_at = now() - interval '180 days',
                created_at = now() - interval '180 days'
            where organization_id = ${organizationId}
              and contact_id = ${multiList.id}
              and list_id = ${listA.id}
          `;

          yield* sql`
            update subscriptions
            set consented_at = now() - interval '2 days',
                created_at = now() - interval '2 days'
            where organization_id = ${organizationId}
              and contact_id = ${multiList.id}
              and list_id = ${listB.id}
          `;

          yield* sql`
            update subscriptions
            set consented_at = now() - interval '2 days',
                created_at = now() - interval '2 days'
            where organization_id = ${organizationId}
              and contact_id = ${recentOnly.id}
              and list_id = ${listB.id}
          `;

          yield* sql`
            update subscriptions
            set status = 'unsubscribed',
                consented_at = now() - interval '180 days',
                created_at = now() - interval '180 days'
            where organization_id = ${organizationId}
              and contact_id = ${resubscribed.id}
              and list_id = ${listA.id}
          `;

          yield* sql`
            update subscriptions
            set consented_at = now() - interval '2 days',
                created_at = now() - interval '2 days'
            where organization_id = ${organizationId}
              and contact_id = ${resubscribed.id}
              and list_id = ${listB.id}
          `;

          const previewIds = (definition: SegmentDefinition) =>
            client.segments
              .preview({ params, payload: { definition }, query: {} })
              .pipe(
                Effect.map((page) =>
                  page.contacts.map((contact) => contact.id).toSorted()
                )
              );

          assert.deepStrictEqual(
            yield* previewIds({
              match: "all",
              rules: [
                {
                  days: 30,
                  field: "subscribed_at",
                  kind: "contact_date",
                  operator: "more_than_days_ago",
                },
              ],
            }),
            [multiList.id]
          );

          assert.deepStrictEqual(
            yield* previewIds({
              match: "all",
              rules: [
                {
                  days: 7,
                  field: "subscribed_at",
                  kind: "contact_date",
                  operator: "within_last_days",
                },
              ],
            }),
            [recentOnly.id, resubscribed.id].toSorted()
          );

          assert.deepStrictEqual(
            yield* previewIds({
              match: "any",
              rules: [
                {
                  days: 7,
                  field: "subscribed_at",
                  kind: "contact_date",
                  operator: "within_last_days",
                },
                {
                  kind: "email",
                  operator: "eq",
                  value: noActive.email,
                },
              ],
            }),
            [noActive.id, recentOnly.id, resubscribed.id].toSorted()
          );

          yield* sql`
            update subscriptions
            set consented_at = '2026-01-10T12:00:00Z'::timestamptz,
                created_at = '2026-01-10T12:00:00Z'::timestamptz
            where organization_id = ${organizationId}
              and contact_id = ${multiList.id}
              and list_id = ${listA.id}
          `;

          yield* sql`
            update subscriptions
            set consented_at = '2026-12-20T12:00:00Z'::timestamptz,
                created_at = '2026-12-20T12:00:00Z'::timestamptz
            where organization_id = ${organizationId}
              and contact_id in (${multiList.id}, ${recentOnly.id}, ${resubscribed.id})
              and list_id = ${listB.id}
          `;

          assert.deepStrictEqual(
            yield* previewIds({
              match: "all",
              rules: [
                {
                  date: "2026-06-01",
                  field: "subscribed_at",
                  kind: "contact_date",
                  operator: "before",
                },
              ],
            }),
            [multiList.id]
          );

          assert.deepStrictEqual(
            yield* previewIds({
              match: "all",
              rules: [
                {
                  date: "2026-06-01",
                  field: "subscribed_at",
                  kind: "contact_date",
                  operator: "after",
                },
              ],
            }),
            [recentOnly.id, resubscribed.id].toSorted()
          );
        })
    );

    test.effect(
      "rejects another Organization's real campaignId and unknown campaignId with CampaignNotFound across create, update, and preview",
      () =>
        Effect.gen(function* isolateForeignCampaigns() {
          const target = yield* ownOrganization;
          const intruder = yield* ownOrganization;

          const targetList = yield* target.client.lists.create({
            params: target.params,
            payload: { name: "Target list" },
          });

          const targetConnection =
            yield* target.client.providerConnections.create({
              params: target.params,
              payload: SMTP_PAYLOAD,
            });

          const targetCampaign = yield* target.client.campaigns.create({
            params: target.params,
            payload: {
              from: { email: "news@acme.example", name: "Acme" },
              html: "<p>Secret campaign</p>",
              listIds: [targetList.id],
              providerConnectionId: targetConnection.id,
              subject: "Secret campaign",
            },
          });

          const ownSegment = yield* intruder.client.segments.create({
            params: intruder.params,
            payload: {
              definition: {
                match: "all",
                rules: [{ kind: "opted_out", operator: "eq", value: false }],
              },
              name: "Own segment",
            },
          });

          const foreignCampaignDefinition: SegmentDefinition = {
            match: "all",
            rules: [
              {
                campaignId: targetCampaign.id,
                kind: "campaign_activity",
                operator: "opened",
              },
            ],
          };

          const nestedForeignCampaignDefinition: SegmentDefinition = {
            match: "all",
            rules: [
              {
                kind: "group",
                match: "any",
                rules: [
                  {
                    campaignId: targetCampaign.id,
                    kind: "campaign_activity",
                    operator: "received",
                  },
                ],
              },
            ],
          };

          const createForeign = yield* intruder.client.segments
            .create({
              params: intruder.params,
              payload: {
                definition: foreignCampaignDefinition,
                name: "Foreign campaign rule",
              },
            })
            .pipe(Effect.flip);

          const previewForeign = yield* intruder.client.segments
            .preview({
              params: intruder.params,
              payload: { definition: foreignCampaignDefinition },
              query: {},
            })
            .pipe(Effect.flip);

          const updateForeign = yield* intruder.client.segments
            .update({
              params: { ...intruder.params, segmentId: ownSegment.id },
              payload: {
                definition: nestedForeignCampaignDefinition,
                name: "Updated with foreign campaign",
              },
            })
            .pipe(Effect.flip);

          const missingCampaignId = CampaignIdSchema.make(
            "cmp_01h455vb4pex5vsknk084sn0zz"
          );

          const previewMissing = yield* intruder.client.segments
            .preview({
              params: intruder.params,
              payload: {
                definition: {
                  match: "all",
                  rules: [
                    {
                      campaignId: missingCampaignId,
                      kind: "campaign_activity",
                      operator: "clicked",
                    },
                  ],
                },
              },
              query: {},
            })
            .pipe(Effect.flip);

          assert.strictEqual(createForeign._tag, "CampaignNotFound");
          assert.strictEqual(previewForeign._tag, "CampaignNotFound");
          assert.strictEqual(updateForeign._tag, "CampaignNotFound");
          assert.strictEqual(previewMissing._tag, "CampaignNotFound");
        })
    );
  }
);
