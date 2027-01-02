import { assert, layer } from "@effect/vitest";
import { ContactGdprExport, SUNSET_WARNING_EVENT_NAME } from "@repo/domain";
import { Effect, Schema } from "effect";
import { SqlClient } from "effect/sql";

import { signUpAndSignIn, uniqueEmail } from "./accounts.ts";
import { makeTestApp, TestApp } from "./harness.ts";

const decodeGdprExport = Schema.decodeUnknownEffect(
  Schema.toCodecJson(ContactGdprExport)
);

layer(TestApp, { timeout: 60_000 })(
  "Automated Sunset Policy API integration",
  (it) => {
    it.effect(
      "enforces >50% blast radius guard, TagInUse guard, cross-org isolation, win-back starter automation, and GDPR export human engagement timestamps",
      () =>
        Effect.gen(function* testSunsetApi() {
          const pg = yield* SqlClient.SqlClient;
          const { client: owner } = yield* signUpAndSignIn(uniqueEmail());

          const org = yield* owner.organizations.create({
            payload: { name: "Sunset API Org" },
          });

          const otherOrg = yield* owner.organizations.create({
            payload: { name: "Other Sunset Org" },
          });

          const list = yield* owner.lists.create({
            params: { organizationId: org.id },
            payload: { doubleOptIn: false, name: "Newsletter" },
          });

          const otherTag = yield* owner.tags.create({
            params: { organizationId: otherOrg.id },
            payload: { name: "Foreign Tag" },
          });

          const inactiveTag = yield* owner.tags.create({
            params: { organizationId: org.id },
            payload: { name: "Inactive" },
          });

          const initial = yield* owner.sunsetPolicies.get({
            params: { organizationId: org.id },
          });

          assert.deepStrictEqual(
            {
              enabled: initial.policy.enabled,
              inactivityDays: initial.policy.inactivityDays,
              runs: initial.recentRuns.length,
            },
            { enabled: false, inactivityDays: 180, runs: 0 }
          );

          const contact = yield* owner.contacts.create({
            params: { organizationId: org.id },
            payload: {
              email: "dormant@example.com",
              listIds: [list.id],
            },
          });

          yield* pg`
            update subscriptions
            set created_at = now() - interval '220 days',
              consented_at = now() - interval '220 days'
            where organization_id = ${org.id} and contact_id = ${contact.id}
          `;
          yield* pg`
            insert into contact_engagement (
              organization_id,
              contact_id,
              sent_count,
              last_human_clicked_at,
              last_human_opened_at
            )
            values (
              ${org.id},
              ${contact.id},
              10,
              now() - interval '210 days',
              now() - interval '205 days'
            )
            on conflict (contact_id) do update
              set sent_count = 10,
                last_human_clicked_at = now() - interval '210 days',
                last_human_opened_at = now() - interval '205 days'
          `;

          const crossTenantErr = yield* owner.sunsetPolicies
            .preview({
              params: { organizationId: org.id },
              payload: {
                action: "tag_only",
                engagementBasis: "verified_human_clicks",
                excludedListIds: [],
                inactivityDays: 180,
                minEmailsDelivered: 5,
                tagId: otherTag.id,
                warningDaysBefore: 14,
              },
            })
            .pipe(Effect.flip);

          assert.strictEqual(crossTenantErr._tag, "TagNotFound");

          const preview = yield* owner.sunsetPolicies.preview({
            params: { organizationId: org.id },
            payload: {
              action: "tag_only",
              engagementBasis: "verified_human_clicks",
              excludedListIds: [],
              inactivityDays: 180,
              minEmailsDelivered: 5,
              tagId: inactiveTag.id,
              warningDaysBefore: 14,
            },
          });

          assert.deepStrictEqual(
            {
              matchingCount: preview.matchingCount,
              requiresBlastRadiusConfirmation:
                preview.requiresBlastRadiusConfirmation,
              subscribedTotal: preview.subscribedTotal,
            },
            {
              matchingCount: 1,
              requiresBlastRadiusConfirmation: true,
              subscribedTotal: 1,
            }
          );

          const blocked = yield* owner.sunsetPolicies
            .update({
              params: { organizationId: org.id },
              payload: {
                action: "tag_only",
                enabled: true,
                engagementBasis: "verified_human_clicks",
                excludedListIds: [],
                inactivityDays: 180,
                minEmailsDelivered: 5,
                tagId: inactiveTag.id,
                warningDaysBefore: 14,
              },
            })
            .pipe(Effect.flip);

          assert.strictEqual(
            blocked._tag,
            "SunsetBlastRadiusConfirmationRequired"
          );

          const saved = yield* owner.sunsetPolicies.update({
            params: { organizationId: org.id },
            payload: {
              action: "tag_only",
              confirmBlastRadius: true,
              enabled: true,
              engagementBasis: "verified_human_clicks",
              excludedListIds: [],
              inactivityDays: 180,
              minEmailsDelivered: 5,
              tagId: inactiveTag.id,
              warningDaysBefore: 14,
            },
          });

          assert.isTrue(saved.enabled);

          const tagDeleteErr = yield* owner.tags
            .remove({
              params: { organizationId: org.id, tagId: inactiveTag.id },
            })
            .pipe(Effect.flip);

          assert.strictEqual(tagDeleteErr._tag, "TagInUse");

          const starter = yield* owner.sunsetPolicies.createWinBackAutomation({
            params: { organizationId: org.id },
          });

          const createdAutomation = yield* owner.automations.get({
            params: {
              automationId: starter.automationId,
              organizationId: org.id,
            },
          });

          assert.strictEqual(
            createdAutomation.draftDefinition.trigger.kind === "event_recorded"
              ? createdAutomation.draftDefinition.trigger.eventName
              : null,
            SUNSET_WARNING_EVENT_NAME
          );

          const gdprExportRaw = yield* owner.contacts.exportContact({
            params: { contactId: contact.id, organizationId: org.id },
          });

          const encoded = Schema.encodeSync(
            Schema.toCodecJson(ContactGdprExport)
          )(gdprExportRaw.body);

          const decoded = yield* decodeGdprExport(encoded);

          assert.isNotNull(decoded.contact.engagement.lastHumanClickedAt);
          assert.isNotNull(decoded.contact.engagement.lastHumanOpenedAt);
        })
    );
  }
);

layer(makeTestApp({ hosted: true }), { timeout: 60_000 })(
  "Automated Sunset Policy hosted read-only guardrails (F3-8)",
  (it) => {
    it.effect(
      "allows pausing an enabled non-tag_only policy with leftover tag_id under read_only while refusing DB writes when already disabled",
      () =>
        Effect.gen(function* testHostedReadOnlyPauseSymmetry() {
          const pg = yield* SqlClient.SqlClient;
          const { client: owner } = yield* signUpAndSignIn(uniqueEmail());

          const orgA = yield* owner.organizations.create({
            payload: { name: "Sunset Read-Only A" },
          });

          const orgB = yield* owner.organizations.create({
            payload: { name: "Sunset Read-Only B" },
          });

          const tagA = yield* owner.tags.create({
            params: { organizationId: orgA.id },
            payload: { name: "Leftover Tag" },
          });

          yield* owner.sunsetPolicies.update({
            params: { organizationId: orgA.id },
            payload: {
              action: "unsubscribe_all_lists",
              confirmBlastRadius: true,
              enabled: true,
              engagementBasis: "verified_human_clicks",
              excludedListIds: [],
              inactivityDays: 180,
              minEmailsDelivered: 5,
              tagId: null,
              warningDaysBefore: 14,
            },
          });

          yield* pg`
            update sunset_policies
            set tag_id = ${tagA.id}
            where organization_id = ${orgA.id}
          `;

          yield* pg`
            update billing_accounts
            set status = 'read_only',
              read_only_since = now(),
              delete_after = now() + interval '30 days'
          `;

          const paused = yield* owner.sunsetPolicies.update({
            params: { organizationId: orgA.id },
            payload: {
              action: "unsubscribe_all_lists",
              enabled: false,
              engagementBasis: "verified_human_clicks",
              excludedListIds: [],
              inactivityDays: 180,
              minEmailsDelivered: 5,
              tagId: null,
              warningDaysBefore: 14,
            },
          });

          assert.deepStrictEqual(
            { enabled: paused.enabled, tagId: paused.tagId },
            { enabled: false, tagId: null }
          );

          const disabledInsertErr = yield* owner.sunsetPolicies
            .update({
              params: { organizationId: orgB.id },
              payload: {
                action: "unsubscribe_all_lists",
                enabled: false,
                engagementBasis: "verified_human_clicks",
                excludedListIds: [],
                inactivityDays: 180,
                minEmailsDelivered: 5,
                tagId: null,
                warningDaysBefore: 14,
              },
            })
            .pipe(Effect.flip);

          assert.strictEqual(disabledInsertErr._tag, "BillingAccountReadOnly");

          const [orgBRowCount] = yield* pg<{ readonly count: number }>`
            select count(*)::int as count
            from sunset_policies
            where organization_id = ${orgB.id}
          `;

          assert.strictEqual(orgBRowCount?.count, 0);
        })
    );
  }
);
