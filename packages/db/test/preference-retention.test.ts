import { assert, layer } from "@effect/vitest";
import {
  asMemberOf,
  asSignedIn,
  Automations,
  Campaigns,
  Contacts,
  Invitations,
  McpOAuthStore,
  Organizations,
  Preferences,
  Segments,
  Sessions,
} from "@repo/core";
import {
  ContactIdSchema,
  InvitationIdSchema,
  ListIdSchema,
  OrganizationIdSchema,
  StepIdSchema,
  UserIdSchema,
} from "@repo/domain";
import { DateTime, Effect, Layer, Option } from "effect";
import { SecureRandom } from "effect/crypto";
import { SqlClient } from "effect/sql";

import { DatabaseLive } from "../src/database.ts";
import { makeAutomationsLive } from "../src/repositories/automations.ts";
import { CampaignsLive } from "../src/repositories/campaigns.ts";
import { ContactsLive } from "../src/repositories/contacts.ts";
import { InvitationsLive } from "../src/repositories/invitations.ts";
import { ListsLive } from "../src/repositories/lists.ts";
import { McpOAuthStoreLive } from "../src/repositories/mcp-oauth.ts";
import { OrganizationsLive } from "../src/repositories/organizations.ts";
import { PreferencesLive } from "../src/repositories/preferences.ts";
import { RateLimiterLive } from "../src/repositories/rate-limiter.ts";
import { SegmentsLive } from "../src/repositories/segments.ts";
import { migratedPgLayer, PostgresLive, testCipherLayer } from "./postgres.ts";

const OWNER_ID = UserIdSchema.make("usr_01h455vb4pex5vsknk084pr01a");
const ORG_ID = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084pr01a");
const PUBLIC_LIST = ListIdSchema.make("lst_01h455vb4pex5vsknk084pr01a");
const INTERNAL_LIST = ListIdSchema.make("lst_01h455vb4pex5vsknk084pr01b");
const SECOND_PUBLIC_LIST = ListIdSchema.make("lst_01h455vb4pex5vsknk084pr01c");
const CONTACT_ACTIVE = ContactIdSchema.make("cnt_01h455vb4pex5vsknk084pr01a");
const CONTACT_SNOOZED = ContactIdSchema.make("cnt_01h455vb4pex5vsknk084pr01b");
const NOW = DateTime.makeUnsafe("2026-12-31T12:00:00Z");

const TestLive = Layer.mergeAll(
  makeAutomationsLive(),
  CampaignsLive,
  ContactsLive,
  InvitationsLive,
  ListsLive,
  McpOAuthStoreLive,
  OrganizationsLive,
  PreferencesLive,
  RateLimiterLive,
  SegmentsLive,
  DatabaseLive,
  Layer.succeed(Sessions, {
    currentUser: Effect.succeed(
      Option.some({
        email: "owner@pr.example",
        id: OWNER_ID,
        ipAddress: Option.none(),
        signedInAt: NOW,
      })
    ),
  })
).pipe(
  Layer.provideMerge(DatabaseLive),
  Layer.provideMerge(testCipherLayer),
  Layer.provideMerge(SecureRandom.layerWebCrypto),
  Layer.provideMerge(migratedPgLayer),
  Layer.provide(PostgresLive)
);

const asOwner = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(asMemberOf(ORG_ID, "owner"), asSignedIn());

const seedBase = Effect.gen(function* seedFixtures() {
  const pg = yield* SqlClient.SqlClient;

  yield* pg`
    insert into users (id, name, email)
    values (${OWNER_ID}, 'PR Owner', 'owner@pr.example')
    on conflict (id) do nothing
  `;
  yield* pg`
    insert into organizations (id, name, postal_address)
    values (${ORG_ID}, 'PR Org', '412 Cedar Lane')
    on conflict (id) do nothing
  `;
  yield* pg`
    insert into members (id, organization_id, user_id, role)
    values (${`mem_${ORG_ID}`}, ${ORG_ID}, ${OWNER_ID}, 'owner')
    on conflict (organization_id, user_id) do nothing
  `;
  yield* pg`
    insert into lists (id, organization_id, name, double_opt_in, public_topic_enabled, public_topic_description)
    values
      (${PUBLIC_LIST}, ${ORG_ID}, 'Weekly Roast', false, true, 'Weekly harvest notes.'),
      (${INTERNAL_LIST}, ${ORG_ID}, 'Internal VIP', false, false, null),
      (${SECOND_PUBLIC_LIST}, ${ORG_ID}, 'Brew Lab', false, true, 'Monthly teardowns.')
    on conflict (id) do update set
      public_topic_enabled = excluded.public_topic_enabled,
      public_topic_description = excluded.public_topic_description
  `;
  yield* pg`
    insert into contacts (id, organization_id, email, email_frequency, snoozed_until, opted_out_at)
    values
      (${CONTACT_ACTIVE}, ${ORG_ID}, 'active@pr.example', 'all', null, null),
      (${CONTACT_SNOOZED}, ${ORG_ID}, 'snoozed@pr.example', 'weekly', now() + interval '30 days', null)
    on conflict (id) do update set
      email_frequency = excluded.email_frequency,
      snoozed_until = excluded.snoozed_until,
      opted_out_at = excluded.opted_out_at
  `;
  yield* pg`
    insert into subscriptions (id, organization_id, contact_id, list_id, status)
    values
      ('sub_01h455vb4pex5vsknk084pr01a', ${ORG_ID}, ${CONTACT_ACTIVE}, ${PUBLIC_LIST}, 'subscribed'),
      ('sub_01h455vb4pex5vsknk084pr01b', ${ORG_ID}, ${CONTACT_SNOOZED}, ${PUBLIC_LIST}, 'subscribed')
    on conflict (list_id, contact_id) do update set
      status = 'subscribed'
  `;
});

layer(TestLive)(
  "Preference Center, Snooze & Email Frequency DB invariants",
  (it) => {
    it.effect(
      "excludes snoozed Contacts from Campaign recipient count/summary and Segment emailable checks while supporting frequency filtering",
      () =>
        Effect.gen(function* verifySnoozeAndFrequencyEligibility() {
          yield* seedBase;

          const campaigns = yield* Campaigns;
          const segments = yield* Segments;
          const countSummary = campaigns.countRecipientSummary;

          if (countSummary === undefined) {
            return assert.fail("expected countRecipientSummary");
          }

          const summary = yield* countSummary({
            excludedListIds: [],
            excludedSegmentIds: [],
            listIds: [PUBLIC_LIST],
            segmentIds: [],
          }).pipe(asOwner);

          assert.strictEqual(summary.recipients, 1);
          assert.strictEqual(summary.snoozedExcluded, 1);

          const weeklyOnly = yield* countSummary({
            emailFrequency: "weekly",
            excludedListIds: [],
            excludedSegmentIds: [],
            listIds: [PUBLIC_LIST],
            segmentIds: [],
          }).pipe(asOwner);

          assert.strictEqual(weeklyOnly.recipients, 0);
          assert.strictEqual(weeklyOnly.snoozedExcluded, 1);

          const snoozedPreview = yield* segments
            .preview(
              {
                match: "all",
                rules: [{ kind: "snoozed", operator: "eq", value: true }],
              },
              {}
            )
            .pipe(asOwner);

          assert.strictEqual(snoozedPreview.total, 1);
          assert.strictEqual(snoozedPreview.emailable, 0);

          const freqPreview = yield* segments
            .preview(
              {
                match: "all",
                rules: [
                  { kind: "email_frequency", operator: "eq", value: "weekly" },
                ],
              },
              {}
            )
            .pipe(asOwner);

          assert.strictEqual(freqPreview.total, 1);
        })
    );

    it.effect(
      "exposes only Public Topics + existing Subscriptions, blocks internal List opt-in, lifts Opt-out atomically on Topic opt-in, and records consent events for snooze/resume/frequency",
      () =>
        Effect.gen(function* verifyPreferencesAndConsentEvents() {
          yield* seedBase;

          const pg = yield* SqlClient.SqlClient;
          const preferences = yield* Preferences;
          const organizations = yield* Organizations;
          const contacts = yield* Contacts;

          if (
            organizations.updatePreferenceCenterSettings === undefined ||
            preferences.snooze === undefined ||
            preferences.resumeSnooze === undefined ||
            preferences.updateEmailFrequency === undefined
          ) {
            return assert.fail(
              "expected preference retention repository methods"
            );
          }

          const updatedOrg = yield* organizations
            .updatePreferenceCenterSettings({
              preferenceCenterShowBrandLogo: true,
              preferenceCenterShowFrequency: true,
              snoozePresetsDays: [14, 60],
            })
            .pipe(asOwner);

          assert.deepStrictEqual(updatedOrg.snoozePresetsDays, [14, 60]);
          assert.isTrue(updatedOrg.preferenceCenterShowBrandLogo);

          const prefsBefore = yield* preferences
            .preferencesOf(CONTACT_ACTIVE)
            .pipe(asOwner);

          assert.isTrue(Option.isSome(prefsBefore));

          if (Option.isSome(prefsBefore)) {
            const listIds = prefsBefore.value.lists.map((item) => item.id);

            assert.include(listIds, PUBLIC_LIST);
            assert.include(listIds, SECOND_PUBLIC_LIST);
            assert.notInclude(listIds, INTERNAL_LIST);
          }

          let internalCallbackFired = false;

          yield* preferences
            .subscribe(CONTACT_ACTIVE, INTERNAL_LIST, undefined, () =>
              Effect.sync(() => {
                internalCallbackFired = true;
              })
            )
            .pipe(asOwner);

          assert.isFalse(internalCallbackFired);

          const internalSubs = yield* pg<{ readonly id: string }>`
            select id
            from subscriptions
            where organization_id = ${ORG_ID}
              and contact_id = ${CONTACT_ACTIVE}
              and list_id = ${INTERNAL_LIST}
          `;

          assert.strictEqual(internalSubs.length, 0);

          const snoozed = yield* preferences
            .snooze(CONTACT_ACTIVE, 14, {
              source: "preferences",
            })
            .pipe(asOwner);

          assert.isTrue(Option.isSome(snoozed));

          const resumed = yield* preferences
            .resumeSnooze(CONTACT_ACTIVE)
            .pipe(asOwner);

          assert.isTrue(resumed.found);
          assert.isTrue(resumed.changed);

          const freqUpdated = yield* preferences
            .updateEmailFrequency(CONTACT_ACTIVE, "monthly")
            .pipe(asOwner);

          assert.isTrue(freqUpdated.found);
          assert.isTrue(freqUpdated.changed);

          yield* pg`
            update contacts
            set opted_out_at = now()
            where organization_id = ${ORG_ID} and id = ${CONTACT_ACTIVE}
          `;

          const liftedViaTopic = yield* preferences
            .subscribe(CONTACT_ACTIVE, SECOND_PUBLIC_LIST)
            .pipe(asOwner);

          assert.isTrue(liftedViaTopic);

          const events = yield* pg<{ readonly action: string }>`
            select action
            from contact_consent_events
            where organization_id = ${ORG_ID} and contact_id = ${CONTACT_ACTIVE}
            order by occurred_at asc, id asc
          `;

          const actions = events.map((row) => row.action);

          assert.include(actions, "snoozed");
          assert.include(actions, "snooze_resumed");
          assert.include(actions, "frequency_updated");

          const exported = yield* contacts
            .exportBatch({}, undefined, 10)
            .pipe(asOwner);

          const activeExport = exported.rows.find(
            (contact) => contact.email === "active@pr.example"
          );

          assert.isDefined(activeExport);
          assert.strictEqual(activeExport?.emailFrequency, "monthly");
          assert.isNull(activeExport?.snoozedUntil);
          assert.isNull(activeExport?.optedOutAt);
        })
    );

    it.effect(
      "returns persisted Preference Center settings on invitation acceptance for existing and new accounts",
      () =>
        Effect.gen(function* testInvitationAcceptReturnsPersistedSettings() {
          const pg = yield* SqlClient.SqlClient;
          const invitationsRepo = yield* Invitations;
          const organizationsRepo = yield* Organizations;

          assert.isDefined(organizationsRepo.updatePreferenceCenterSettings);

          if (organizationsRepo.updatePreferenceCenterSettings === undefined) {
            return;
          }

          yield* organizationsRepo
            .updatePreferenceCenterSettings({
              preferenceCenterShowBrandLogo: false,
              preferenceCenterShowFrequency: false,
              snoozePresetsDays: [14, 90],
            })
            .pipe(asOwner);

          const existingInviteeId = UserIdSchema.make(
            "usr_01h455vb4pex5vsknk084pr09a"
          );

          const existingInviteId = InvitationIdSchema.make(
            "inv_01h455vb4pex5vsknk084pr09a"
          );

          const newAccountInviteId = InvitationIdSchema.make(
            "inv_01h455vb4pex5vsknk084pr09b"
          );

          yield* pg`
            insert into users (id, name, email)
            values (${existingInviteeId}, 'Existing Invitee', 'existing-invitee@pr.example')
            on conflict (id) do nothing
          `;

          yield* pg`
            insert into invitations (id, organization_id, email, role, invited_by_user_id, expires_at)
            values
              (${existingInviteId}, ${ORG_ID}, 'existing-invitee@pr.example', 'member', ${OWNER_ID}, now() + interval '7 days'),
              (${newAccountInviteId}, ${ORG_ID}, 'new-invitee@pr.example', 'admin', ${OWNER_ID}, now() + interval '7 days')
          `;

          const joinedExisting = yield* invitationsRepo.accept(
            existingInviteId,
            existingInviteeId
          );

          assert.strictEqual(
            joinedExisting.preferenceCenterShowBrandLogo,
            false
          );
          assert.strictEqual(
            joinedExisting.preferenceCenterShowFrequency,
            false
          );
          assert.deepStrictEqual(joinedExisting.snoozePresetsDays, [14, 90]);

          const joinedNew = yield* invitationsRepo.acceptWithNewAccount({
            invitationId: newAccountInviteId,
            name: "New Invitee",
            passwordHash: "scrypt$fakehash",
          });

          assert.strictEqual(
            joinedNew.organization.preferenceCenterShowBrandLogo,
            false
          );
          assert.strictEqual(
            joinedNew.organization.preferenceCenterShowFrequency,
            false
          );
          assert.deepStrictEqual(
            joinedNew.organization.snoozePresetsDays,
            [14, 90]
          );
        })
    );

    it.effect(
      "extends active snoozes up to 365 days, enforces org presets/frequency visibility, skips opted-out & idempotent snoozes, blocks snoozed contacts in automation simulation, and loads OAuth grant role",
      () =>
        Effect.gen(function* verifySnoozeGuardsSimulationAndRole() {
          yield* seedBase;

          const pg = yield* SqlClient.SqlClient;
          const preferences = yield* Preferences;
          const organizations = yield* Organizations;
          const automations = yield* Automations;
          const mcpOAuth = yield* McpOAuthStore;

          if (
            organizations.updatePreferenceCenterSettings === undefined ||
            preferences.snooze === undefined ||
            preferences.updateEmailFrequency === undefined
          ) {
            return assert.fail("expected preference retention methods");
          }

          yield* organizations
            .updatePreferenceCenterSettings({
              preferenceCenterShowBrandLogo: true,
              preferenceCenterShowFrequency: false,
              snoozePresetsDays: [14, 60],
            })
            .pipe(asOwner);

          const disabledFreq = yield* preferences
            .updateEmailFrequency(CONTACT_ACTIVE, "weekly")
            .pipe(asOwner);

          assert.deepStrictEqual(disabledFreq, {
            changed: false,
            found: false,
          });

          const disallowedPreset = yield* preferences
            .snooze(CONTACT_ACTIVE, 30, { source: "preferences" })
            .pipe(asOwner);

          assert.isTrue(Option.isNone(disallowedPreset));

          const firstSnooze = yield* preferences
            .snooze(CONTACT_ACTIVE, 60, { source: "preferences" })
            .pipe(asOwner);

          assert.isTrue(Option.isSome(firstSnooze));

          if (
            Option.isNone(firstSnooze) ||
            firstSnooze.value.snoozedUntil === null
          ) {
            return assert.fail("expected initial snooze deadline");
          }

          assert.isTrue(firstSnooze.value.changed);

          const extendedSnooze = yield* preferences
            .snooze(CONTACT_ACTIVE, 14, { source: "preferences" })
            .pipe(asOwner);

          assert.isTrue(Option.isSome(extendedSnooze));

          if (
            Option.isNone(extendedSnooze) ||
            extendedSnooze.value.snoozedUntil === null
          ) {
            return assert.fail("expected extended snooze deadline");
          }

          assert.isTrue(extendedSnooze.value.changed);
          assert.isAbove(
            DateTime.toEpochMillis(extendedSnooze.value.snoozedUntil) -
              DateTime.toEpochMillis(firstSnooze.value.snoozedUntil),
            13 * 86_400_000
          );

          const unsubRetryOnLongerSnooze = yield* preferences
            .snooze(CONTACT_ACTIVE, 30, { source: "unsubscribe-link" })
            .pipe(asOwner);

          assert.isTrue(Option.isSome(unsubRetryOnLongerSnooze));

          if (Option.isSome(unsubRetryOnLongerSnooze)) {
            assert.isFalse(unsubRetryOnLongerSnooze.value.changed);
          }

          yield* pg`
            update contacts
            set snoozed_until = now() + interval '365 days'
            where organization_id = ${ORG_ID} and id = ${CONTACT_ACTIVE}
          `;

          const cappedRetry = yield* preferences
            .snooze(CONTACT_ACTIVE, 60, { source: "preferences" })
            .pipe(asOwner);

          assert.isTrue(Option.isSome(cappedRetry));

          if (Option.isSome(cappedRetry)) {
            assert.isFalse(cappedRetry.value.changed);
          }

          const optedOutContact = ContactIdSchema.make(
            "cnt_01h455vb4pex5vsknk084pr01c"
          );

          yield* pg`
            insert into contacts (id, organization_id, email, email_frequency, snoozed_until, opted_out_at)
            values (${optedOutContact}, ${ORG_ID}, 'opted-out@pr.example', 'all', null, now())
            on conflict (id) do update set snoozed_until = null, opted_out_at = now()
          `;

          const optedOutSnooze = yield* preferences
            .snooze(optedOutContact, 14, { source: "preferences" })
            .pipe(asOwner);

          assert.isTrue(Option.isSome(optedOutSnooze));

          if (Option.isSome(optedOutSnooze)) {
            assert.isFalse(optedOutSnooze.value.changed);
            assert.isNull(optedOutSnooze.value.snoozedUntil);
          }

          const optedOutEvents = yield* pg<{ readonly action: string }>`
            select action
            from contact_consent_events
            where organization_id = ${ORG_ID}
              and contact_id = ${optedOutContact}
              and action = 'snoozed'
          `;

          assert.strictEqual(optedOutEvents.length, 0);

          const stepId = StepIdSchema.make("send_welcome");

          const createdAuto = yield* automations
            .create({
              definition: {
                entryStepId: stepId,
                goal: null,
                steps: [
                  {
                    format: "html",
                    fromEmail: "hello@pr.example",
                    fromName: "PR Org",
                    html: "<p>Welcome!</p>",
                    id: stepId,
                    kind: "send",
                    markdown: null,
                    nextStepId: null,
                    preheader: null,
                    providerConnectionId: null,
                    replyTo: null,
                    subject: "Welcome",
                    text: null,
                    trackClicks: false,
                    trackOpens: false,
                  },
                ],
                trigger: {
                  kind: "list_joined",
                  listId: PUBLIC_LIST,
                  reEntry: "once",
                },
              },
              name: "Snooze Sim Flow",
              providerConnectionId: null,
            })
            .pipe(asOwner);

          const snoozedSim = yield* automations
            .simulate(createdAuto.id, {
              contactId: CONTACT_SNOOZED,
              version: "draft",
            })
            .pipe(asOwner);

          assert.isFalse(snoozedSim.eligible);
          assert.include(
            snoozedSim.stopReason ?? "",
            "paused marketing emails"
          );
          assert.strictEqual(snoozedSim.steps[1]?.outcome, "skipped");

          const memberUserId = UserIdSchema.make(
            "usr_01h455vb4pex5vsknk084pr01m"
          );

          yield* pg`
            insert into users (id, name, email)
            values (${memberUserId}, 'PR Member', 'member@pr.example')
            on conflict (id) do nothing
          `;
          yield* pg`
            insert into members (id, organization_id, user_id, role)
            values ('mem_01h455vb4pex5vsknk084pr01m', ${ORG_ID}, ${memberUserId}, 'member')
            on conflict (organization_id, user_id) do update set role = 'member'
          `;

          const tokenNow = yield* DateTime.now;
          const accessHash = "pr3_member_access_token_hash_test";

          yield* mcpOAuth.createTokenGrant({
            accessTokenExpiresAt: DateTime.add(tokenNow, { hours: 1 }),
            accessTokenHash: accessHash,
            clientHost: "client.example",
            clientId: "https://client.example/meta.json",
            clientName: "Test MCP Client",
            organizationId: ORG_ID,
            refreshTokenExpiresAt: DateTime.add(tokenNow, { days: 30 }),
            refreshTokenHash: "pr3_member_refresh_token_hash_test",
            scopes: ["mcp:read"],
            userId: memberUserId,
          });

          const grant = yield* mcpOAuth.findActiveGrantByAccessTokenHash(
            accessHash,
            tokenNow
          );

          assert.isTrue(Option.isSome(grant));

          if (Option.isSome(grant)) {
            assert.strictEqual(grant.value.role, "member");
          }
        })
    );
  }
);
