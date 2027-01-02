import { assert, describe, it } from "@effect/vitest";
import {
  CampaignIdSchema,
  ContactIdSchema,
  ListIdSchema,
  OrganizationIdSchema,
  UserIdSchema,
} from "@repo/domain";
import type { Organization } from "@repo/domain";
import { DateTime, Effect, Layer, Option, Predicate, Redacted } from "effect";

import { CurrentUser } from "../account/current-user.ts";
import { Campaigns, countRecipients } from "../campaigns/campaigns.ts";
import { Unsubscribes } from "../campaigns/unsubscribe.ts";
import { CurrentOrganization } from "../organizations/current-organization.ts";
import {
  asMemberOf,
  Organizations,
  updatePreferenceCenterSettings,
} from "../organizations/organizations.ts";
import { OutboundWebhooks } from "../outbound-webhooks/outbound-webhooks.ts";
import { Queue } from "../queue/queue.ts";
import { SignedTokens, signedTokensLayer } from "../security/signed-tokens.ts";
import {
  Preferences,
  resumeSnoozeFromPreferences,
  snoozeFromPreferences,
  snoozeFromUnsubscribe,
  updateFrequencyFromPreferences,
} from "./preferences.ts";

const ORG_ID = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02q");
const USER_ID = UserIdSchema.make("usr_01h455vb4pex5vsknk084sn02q");
const CONTACT_ID = ContactIdSchema.make("cnt_01h455vb4pex5vsknk084sn02q");
const CAMPAIGN_ID = CampaignIdSchema.make("cmp_01h455vb4pex5vsknk084sn02q");
const LIST_ID = ListIdSchema.make("lst_01h455vb4pex5vsknk084sn02q");

const SIGNING_KEYS = Redacted.make(
  `1:${Buffer.alloc(32, 9).toString("base64")}`
);

const SNOOZE_UNTIL = DateTime.makeUnsafe("2026-07-15T12:00:00.000Z");

const SAMPLE_ORG: Organization = {
  brandKit: null,
  grievanceOfficerContact: null,
  id: ORG_ID,
  legalFooter: null,
  name: "Fernhill Coffee",
  onboardingGoal: null,
  ownBillingAccount: true,
  postalAddress: "14 Mill Lane\nBristol BS1 4XE",
  preferenceCenterShowBrandLogo: true,
  preferenceCenterShowFrequency: false,
  privacyNoticeUrl: null,
  publicArchiveDescription: null,
  publicArchiveEnabled: false,
  publicArchiveSlug: null,
  publicArchiveTitle: null,
  publicPagesDomain: null,
  publicPagesDomainLastCheck: null,
  publicPagesDomainVerifiedAt: null,
  recipientLocale: "en",
  requireTwoFactor: false,
  role: "admin",
  snoozePresetsDays: [14, 60],
  suspendedAt: null,
  suspendedReason: null,
  trackingDomain: null,
  trackingDomainLastCheck: null,
  trackingDomainVerifiedAt: null,
  trackingPrivacyProfile: "standard",
  transactionalBodyRetentionDays: 30,
};

interface EmittedWebhookEvent {
  readonly days: number | undefined;
  readonly event: string;
  readonly source: string | undefined;
}

describe("Preference retention use cases", () => {
  it.effect(
    "snoozes from /preferences, records source=preferences, and emits contact.snoozed webhook",
    () =>
      Effect.gen(function* testSnoozeFromPreferences() {
        const tokensLayer = signedTokensLayer(SIGNING_KEYS);
        const emittedEvents: EmittedWebhookEvent[] = [];
        let capturedSource: string | undefined;
        let capturedDays: number | undefined;

        const token = yield* Effect.gen(function* sign() {
          const tokens = yield* SignedTokens;

          return yield* tokens.sign("preferences", `${ORG_ID}.${CONTACT_ID}`);
        }).pipe(Effect.provide(tokensLayer));

        const result = yield* snoozeFromPreferences(token, 30).pipe(
          Effect.provide(
            Layer.mergeAll(
              tokensLayer,
              Layer.mock(Preferences, {
                snooze: (_contactId, days, options) => {
                  capturedDays = days;
                  capturedSource = options?.source;

                  return Effect.succeed(
                    Option.some({ changed: true, snoozedUntil: SNOOZE_UNTIL })
                  );
                },
              }),
              Layer.mock(Queue, {
                enqueue: () => Effect.void,
              }),
              Layer.mock(OutboundWebhooks, {
                createDeliveriesForEvent: (event, payload) => {
                  const data = Predicate.isObject(payload.data)
                    ? payload.data
                    : {};

                  emittedEvents.push({
                    days:
                      "days" in data && Predicate.isNumber(data.days)
                        ? data.days
                        : undefined,
                    event,
                    source:
                      "source" in data && Predicate.isString(data.source)
                        ? data.source
                        : undefined,
                  });

                  return Effect.succeed(1);
                },
              })
            )
          )
        );

        assert.strictEqual(capturedDays, 30);
        assert.strictEqual(capturedSource, "preferences");
        assert.strictEqual(
          result.snoozedUntil === null
            ? null
            : DateTime.formatIso(result.snoozedUntil),
          "2026-07-15T12:00:00.000Z"
        );
        assert.strictEqual(emittedEvents.length, 1);
        assert.strictEqual(emittedEvents[0]?.event, "contact.snoozed");
        assert.strictEqual(emittedEvents[0]?.days, 30);
        assert.strictEqual(emittedEvents[0]?.source, "preferences");
      })
  );

  it.effect(
    "skips contact.snoozed outbound webhook when snooze reports changed=false (idempotent retry or opted-out contact)",
    () =>
      Effect.gen(function* testSnoozeNoOpSkipsWebhook() {
        const tokensLayer = signedTokensLayer(SIGNING_KEYS);
        const emittedEvents: EmittedWebhookEvent[] = [];

        const prefToken = yield* Effect.gen(function* signPref() {
          const tokens = yield* SignedTokens;

          return yield* tokens.sign("preferences", `${ORG_ID}.${CONTACT_ID}`);
        }).pipe(Effect.provide(tokensLayer));

        const unsubToken = yield* Effect.gen(function* signUnsub() {
          const tokens = yield* SignedTokens;

          return yield* tokens.sign(
            "unsubscribe",
            `${ORG_ID}.${CAMPAIGN_ID}.${CONTACT_ID}`
          );
        }).pipe(Effect.provide(tokensLayer));

        const deps = Layer.mergeAll(
          tokensLayer,
          Layer.mock(Unsubscribes, {
            unsubscriptionOf: () =>
              Effect.succeed(
                Option.some({
                  email: "reader@example.test",
                  listNames: ["Weekly Digest"],
                  optOutOnUnsubscribe: false,
                  optedOut: false,
                  organizationName: "Fernhill Coffee",
                  recipientLocale: "en",
                  snoozedUntil: null,
                  subscribed: true,
                })
              ),
          }),
          Layer.mock(Preferences, {
            snooze: () =>
              Effect.succeed(
                Option.some({ changed: false, snoozedUntil: null })
              ),
          }),
          Layer.mock(Queue, {
            enqueue: () => Effect.void,
          }),
          Layer.mock(OutboundWebhooks, {
            createDeliveriesForEvent: (event) => {
              emittedEvents.push({ days: undefined, event, source: undefined });

              return Effect.succeed(1);
            },
          })
        );

        const prefResult = yield* snoozeFromPreferences(prefToken, 30).pipe(
          Effect.provide(deps)
        );

        const unsubResult = yield* snoozeFromUnsubscribe(unsubToken, 30).pipe(
          Effect.provide(deps)
        );

        assert.isFalse(prefResult.changed);
        assert.isFalse(unsubResult.changed);
        assert.strictEqual(emittedEvents.length, 0);
      })
  );

  it.effect(
    "rejects invalid snooze durations and resumes snooze / updates frequency from /preferences",
    () =>
      Effect.gen(function* testResumeAndFrequency() {
        const tokensLayer = signedTokensLayer(SIGNING_KEYS);
        let resumed = false;
        let updatedFrequency: string | undefined;

        const token = yield* Effect.gen(function* sign() {
          const tokens = yield* SignedTokens;

          return yield* tokens.sign("preferences", `${ORG_ID}.${CONTACT_ID}`);
        }).pipe(Effect.provide(tokensLayer));

        const deps = Layer.mergeAll(
          tokensLayer,
          Layer.mock(Preferences, {
            resumeSnooze: () => {
              resumed = true;

              return Effect.succeed({ changed: true, found: true });
            },
            updateEmailFrequency: (_contactId, frequency) => {
              updatedFrequency = frequency;

              return Effect.succeed({ changed: true, found: true });
            },
          })
        );

        const invalidOutcome = yield* snoozeFromPreferences(token, 45).pipe(
          Effect.result,
          Effect.provide(deps)
        );

        assert.strictEqual(invalidOutcome._tag, "Failure");

        yield* resumeSnoozeFromPreferences(token).pipe(Effect.provide(deps));
        yield* updateFrequencyFromPreferences(token, "weekly").pipe(
          Effect.provide(deps)
        );

        assert.isTrue(resumed);
        assert.strictEqual(updatedFrequency, "weekly");
      })
  );

  it.effect(
    "snoozes for 30 days from /unsubscribe with source=unsubscribe-link and emits contact.snoozed",
    () =>
      Effect.gen(function* testSnoozeFromUnsubscribe() {
        const tokensLayer = signedTokensLayer(SIGNING_KEYS);
        const emittedEvents: EmittedWebhookEvent[] = [];
        let capturedSource: string | undefined;

        const token = yield* Effect.gen(function* sign() {
          const tokens = yield* SignedTokens;

          return yield* tokens.sign(
            "unsubscribe",
            `${ORG_ID}.${CAMPAIGN_ID}.${CONTACT_ID}`
          );
        }).pipe(Effect.provide(tokensLayer));

        const outcome = yield* snoozeFromUnsubscribe(token, 30).pipe(
          Effect.provide(
            Layer.mergeAll(
              tokensLayer,
              Layer.mock(Unsubscribes, {
                unsubscriptionOf: () =>
                  Effect.succeed(
                    Option.some({
                      email: "reader@example.test",
                      listNames: ["Weekly Digest"],
                      optOutOnUnsubscribe: false,
                      optedOut: false,
                      organizationName: "Fernhill Coffee",
                      recipientLocale: "en",
                      snoozedUntil: null,
                      subscribed: true,
                    })
                  ),
              }),
              Layer.mock(Preferences, {
                snooze: (_contactId, _days, options) => {
                  capturedSource = options?.source;

                  return Effect.succeed(
                    Option.some({ changed: true, snoozedUntil: SNOOZE_UNTIL })
                  );
                },
              }),
              Layer.mock(Queue, {
                enqueue: () => Effect.void,
              }),
              Layer.mock(OutboundWebhooks, {
                createDeliveriesForEvent: (event, payload) => {
                  const data = Predicate.isObject(payload.data)
                    ? payload.data
                    : {};

                  emittedEvents.push({
                    days:
                      "days" in data && Predicate.isNumber(data.days)
                        ? data.days
                        : undefined,
                    event,
                    source:
                      "source" in data && Predicate.isString(data.source)
                        ? data.source
                        : undefined,
                  });

                  return Effect.succeed(1);
                },
              })
            )
          )
        );

        assert.strictEqual(capturedSource, "unsubscribe-link");
        assert.strictEqual(
          outcome.snoozedUntil === null
            ? null
            : DateTime.formatIso(outcome.snoozedUntil),
          "2026-07-15T12:00:00.000Z"
        );
        assert.strictEqual(emittedEvents.length, 1);
        assert.strictEqual(emittedEvents[0]?.event, "contact.snoozed");
        assert.strictEqual(emittedEvents[0]?.source, "unsubscribe-link");
      })
  );

  it.effect(
    "returns snoozedExcluded from countRecipientSummary and falls back cleanly when absent",
    () =>
      Effect.gen(function* testCountRecipientsSummary() {
        const withSummary = yield* countRecipients({
          emailFrequency: "weekly",
          excludedListIds: [],
          excludedSegmentIds: [],
          listIds: [LIST_ID],
          segmentIds: [],
        }).pipe(
          Effect.provideService(CurrentOrganization, { id: ORG_ID }),
          Effect.provide(
            Layer.mock(Campaigns, {
              countRecipientSummary: () =>
                Effect.succeed({ recipients: 12, snoozedExcluded: 3 }),
            })
          )
        );

        assert.deepStrictEqual(withSummary, {
          recipients: 12,
          snoozedExcluded: 3,
        });

        const fallback = yield* countRecipients({
          excludedListIds: [],
          excludedSegmentIds: [],
          listIds: [LIST_ID],
          segmentIds: [],
        }).pipe(
          Effect.provideService(CurrentOrganization, { id: ORG_ID }),
          Effect.provide(
            Layer.mock(Campaigns, {
              countRecipients: () => Effect.succeed(8),
            })
          )
        );

        assert.deepStrictEqual(fallback, { recipients: 8, snoozedExcluded: 0 });
      })
  );

  it.effect("enforces admin role on updatePreferenceCenterSettings", () =>
    Effect.gen(function* testPreferenceCenterRoleGuard() {
      let currentRole: "admin" | "member" = "member";

      const orgLayer = Layer.mergeAll(
        Layer.succeed(CurrentUser, {
          email: "member@fernhill.example",
          id: USER_ID,
          ipAddress: Option.none(),
          signedInAt: SNOOZE_UNTIL,
        }),
        Layer.mock(Organizations, {
          accessOf: () =>
            Effect.succeed(
              Option.some({
                billingReadOnly: false,
                requireTwoFactor: false,
                role: currentRole,
                suspended: false,
              })
            ),
          updatePreferenceCenterSettings: () => Effect.succeed(SAMPLE_ORG),
        })
      );

      const memberResult = yield* updatePreferenceCenterSettings({
        preferenceCenterShowBrandLogo: true,
        preferenceCenterShowFrequency: false,
        snoozePresetsDays: [14, 60],
      }).pipe(
        asMemberOf(ORG_ID, "admin"),
        Effect.result,
        Effect.provide(orgLayer)
      );

      assert.strictEqual(memberResult._tag, "Failure");

      currentRole = "admin";

      const adminResult = yield* updatePreferenceCenterSettings({
        preferenceCenterShowBrandLogo: true,
        preferenceCenterShowFrequency: false,
        snoozePresetsDays: [14, 60],
      }).pipe(asMemberOf(ORG_ID, "admin"), Effect.provide(orgLayer));

      assert.deepStrictEqual(adminResult.snoozePresetsDays, [14, 60]);
      assert.isTrue(adminResult.preferenceCenterShowBrandLogo);
      assert.isFalse(adminResult.preferenceCenterShowFrequency);
    })
  );
});
