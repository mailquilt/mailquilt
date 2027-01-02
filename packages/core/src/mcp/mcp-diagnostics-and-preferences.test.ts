import { assert, describe, it } from "@effect/vitest";
import {
  Automation,
  AutomationIdSchema,
  Contact,
  ContactIdSchema,
  ListIdSchema,
  OrganizationIdSchema,
  ProviderConnectionIdSchema,
  SunsetPolicy,
  SunsetPolicyIdSchema,
  SunsetPolicyState,
  UserIdSchema,
} from "@repo/domain";
import type { OutboundWebhookEvent } from "@repo/domain";
import { DateTime, Effect, Layer, Redacted, Schema } from "effect";
import { Base64 } from "effect/encoding";
import { TestClock } from "effect/testing";

import { Automations } from "../automations/automations-port.ts";
import { Campaigns } from "../campaigns/campaigns.ts";
import { Unsubscribes } from "../campaigns/unsubscribe.ts";
import { Contacts } from "../contacts/contacts.ts";
import { Suppressions } from "../contacts/suppressions.ts";
import {
  DeploymentMode,
  PublicPagesUrl,
  PublicUrl,
} from "../instance/instance-config.ts";
import { Lists } from "../lists/lists.ts";
import {
  Preferences,
  stopAllFromPreferences,
  unsubscribeFromList,
} from "../lists/preferences.ts";
import { CurrentOrganization } from "../organizations/current-organization.ts";
import { Organizations } from "../organizations/organizations.ts";
import { OutboundWebhooks } from "../outbound-webhooks/outbound-webhooks.ts";
import type { OutboundWebhookPayload } from "../outbound-webhooks/outbound-webhooks.ts";
import { ProviderConnections } from "../providers/provider-connections.ts";
import { Queue } from "../queue/queue.ts";
import { SignedTokens, signedTokensLayer } from "../security/signed-tokens.ts";
import { SendingDomains } from "../sending-domains/sending-domains.ts";
import { SunsetPolicies } from "../sunset/sunset-policies.ts";
import { Templates } from "../templates/templates.ts";
import { TransactionalMessages } from "../transactional/transactional-messages.ts";
import type { AuthenticatedMcpCaller } from "./mcp-oauth.ts";
import { McpApprovals } from "./mcp-ports.ts";
import { callMcpTool, readMcpResource } from "./mcp-tools.ts";

const ORG_ID = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02q");
const LIST_ID = ListIdSchema.make("lst_01h455vb4pex5vsknk084sn02q");
const CONTACT_1 = ContactIdSchema.make("cnt_01h455vb4pex5vsknk084sn02q");
const AUTOMATION_ID = AutomationIdSchema.make("aut_01h455vb4pex5vsknk084sn02q");

const CONN_ID = ProviderConnectionIdSchema.make(
  "pcn_01h455vb4pex5vsknk084sn02q"
);

const USER_ID = UserIdSchema.make("usr_01h455vb4pex5vsknk084sn02q");
const NOW = DateTime.makeUnsafe("2026-12-31T12:00:00.000Z");

const KEY_1 = `1:${Base64.encode(new Uint8Array(32).fill(9))}`;
const TOKENS_LAYER = signedTokensLayer(Redacted.make(KEY_1));

const BASE_INSTANCE = Layer.mergeAll(
  Layer.succeed(CurrentOrganization, { id: ORG_ID }),
  Layer.succeed(DeploymentMode, { hosted: false }),
  Layer.succeed(PublicUrl, new URL("https://app.acme.example")),
  Layer.succeed(PublicPagesUrl, {
    origin: "https://pages.acme.example",
    separateDomain: true,
  }),
  TOKENS_LAYER
);

const DiagnosedOutputSchema = Schema.Struct({
  contact: Schema.NullOr(
    Schema.Struct({
      snoozed: Schema.Boolean,
      snoozedUntil: Schema.NullOr(Schema.String),
      subscriptions: Schema.Array(
        Schema.Struct({
          consentExpired: Schema.Boolean,
          consentExpiresAt: Schema.NullOr(Schema.String),
          legalBasis: Schema.String,
          listId: Schema.String,
          status: Schema.String,
        })
      ),
    })
  ),
  findings: Schema.Array(Schema.String),
  suppression: Schema.NullOr(
    Schema.Struct({
      createdAt: Schema.NullOr(Schema.String),
      email: Schema.NullOr(Schema.String),
      erased: Schema.Boolean,
      id: Schema.NullOr(Schema.String),
      reason: Schema.String,
    })
  ),
});

const decodeDiagnosedOutput = Schema.decodeUnknownSync(DiagnosedOutputSchema);

describe("Preference Center outbound webhooks and MCP diagnostic tools", () => {
  it.effect(
    "emits contact.unsubscribed and contact.opted_out from Preference Center only on actual transitions",
    () =>
      Effect.gen(function* preferencesWebhookTransitions() {
        const emitted: {
          readonly event: OutboundWebhookEvent;
          readonly payload: OutboundWebhookPayload;
        }[] = [];

        const token = yield* SignedTokens.pipe(
          Effect.flatMap((tokens) =>
            tokens.sign("preferences", `${ORG_ID}.${CONTACT_1}`)
          ),
          Effect.provide(TOKENS_LAYER)
        );

        let unsubOutcome: "unchanged" | "unsubscribed" = "unsubscribed";
        let optOutChanged = true;

        const layer = Layer.mergeAll(
          BASE_INSTANCE,
          Layer.mock(Queue, {
            enqueue: () => Effect.void,
          }),
          Layer.mock(OutboundWebhooks, {
            createDeliveriesForEvent: (event, payload) =>
              Effect.sync(() => {
                emitted.push({ event, payload });

                return 1;
              }),
          }),
          Layer.mock(Preferences, {
            unsubscribe: () => Effect.succeed(unsubOutcome),
          }),
          Layer.mock(Unsubscribes, {
            optOut: () =>
              Effect.succeed({
                action: "opt-out" as const,
                changed: optOutChanged,
                email: "alice@example.com",
                found: true as const,
              }),
          })
        );

        yield* unsubscribeFromList(token, LIST_ID).pipe(Effect.provide(layer));
        unsubOutcome = "unchanged";
        yield* unsubscribeFromList(token, LIST_ID).pipe(Effect.provide(layer));

        yield* stopAllFromPreferences(token).pipe(Effect.provide(layer));
        optOutChanged = false;
        yield* stopAllFromPreferences(token).pipe(Effect.provide(layer));

        assert.strictEqual(emitted.length, 2);
        assert.strictEqual(emitted[0]?.event, "contact.unsubscribed");
        assert.deepStrictEqual(emitted[0]?.payload.data, {
          contactId: CONTACT_1,
          listId: LIST_ID,
          source: "preferences",
        });
        assert.strictEqual(emitted[1]?.event, "contact.opted_out");
        assert.deepStrictEqual(emitted[1]?.payload.data, {
          contactId: CONTACT_1,
          source: "preferences",
        });
      })
  );

  it.effect(
    "diagnose_delivery and inspect_automation_run detect GDPR-erased keyed-hash Suppressions and CASL expired implied consent",
    () =>
      Effect.gen(function* mcpDiagnosticsCheck() {
        yield* TestClock.setTime(DateTime.toEpochMillis(NOW));
        const expiredAt = DateTime.makeUnsafe("2026-01-01T00:00:00.000Z");

        const expiredContact = new Contact({
          addressFlags: [],
          addressVerificationStatus: null,
          addressVerifiedAt: null,
          clickProfilingAllowed: null,
          createdAt: expiredAt,
          email: "expired@example.com",
          emailFrequency: "all",
          engagement: {
            bounced: 0,
            clicked: 0,
            complained: 0,
            humanClicked: 0,
            humanOpened: 0,
            lastClickedAt: null,
            lastHumanClickedAt: null,
            lastHumanOpenedAt: null,
            lastOpenedAt: null,
            lastSentAt: null,
            opened: 0,
            sent: 0,
            unsubscribed: 0,
          },
          fields: {},
          id: CONTACT_1,
          locale: null,
          openPixelAllowed: null,
          optedOutAt: null,
          snoozedUntil: null,
          subscriptions: [
            {
              consentExpiresAt: expiredAt,
              consentSource: "import",
              consentedAt: expiredAt,
              createdAt: expiredAt,
              legalBasis: "implied_purchase",
              listId: LIST_ID,
              listName: "Updates",
              status: "subscribed",
              updatedAt: expiredAt,
            },
          ],
          suppression: null,
          tags: [],
        });

        const automation = new Automation({
          createdAt: NOW,
          draftDefinition: {
            entryStepId: null,
            goal: null,
            steps: [],
            trigger: {
              eventName: "signed_up",
              kind: "event_recorded",
              reEntry: "once",
            },
          },
          id: AUTOMATION_ID,
          name: "Welcome Flow",
          providerConnectionId: CONN_ID,
          publishedVersion: null,
          publishedVersionId: null,
          status: "draft",
          updatedAt: NOW,
        });

        const caller: AuthenticatedMcpCaller = {
          authKind: "oauth",
          billingReadOnly: false,
          clientId: "cli_test",
          clientName: "Test Client",
          organizationId: ORG_ID,
          rateLimitKey: "oauth:test",
          scopes: ["mcp:read"],
          suspended: false,
          userId: USER_ID,
        };

        const layer = Layer.mergeAll(
          BASE_INSTANCE,
          Layer.mock(Campaigns, {}),
          Layer.mock(McpApprovals, {}),
          Layer.mock(Organizations, {}),
          Layer.mock(Lists, {}),
          Layer.mock(Templates, {}),
          Layer.mock(ProviderConnections, {
            all: Effect.succeed([]),
          }),
          Layer.mock(SendingDomains, {
            list: () => Effect.succeed([]),
          }),
          Layer.mock(TransactionalMessages, {
            page: () =>
              Effect.succeed({
                messages: [],
                next: null,
                previous: null,
                start: 0,
                total: 0,
                totalCapped: false,
              }),
          }),
          Layer.mock(Contacts, {
            page: (filter) =>
              Effect.succeed({
                contacts:
                  filter.search === "expired@example.com"
                    ? [expiredContact]
                    : [],
                next: null,
                previous: null,
                start: 0,
                total: filter.search === "expired@example.com" ? 1 : 0,
                totalCapped: false,
              }),
          }),
          Layer.mock(Suppressions, {
            page: () =>
              Effect.succeed({
                next: null,
                previous: null,
                start: 0,
                suppressions: [],
                total: 0,
                totalCapped: false,
              }),
            reasonByEmail: (email) =>
              Effect.succeed(
                email.toLowerCase() === "erased@example.com"
                  ? ("unsubscribed" as const)
                  : null
              ),
          }),
          Layer.mock(Automations, {
            get: () => Effect.succeed(automation),
            listRuns: () =>
              Effect.succeed({
                next: null,
                previous: null,
                runs: [],
                start: 0,
                total: 0,
                totalCapped: false,
                versions: [],
              }),
          })
        );

        const erasedDiagnosis = yield* callMcpTool(
          caller,
          "diagnose_delivery",
          {
            email: "erased@example.com",
          }
        ).pipe(Effect.provide(layer));

        if (!("structuredContent" in erasedDiagnosis)) {
          assert.fail("Expected structuredContent from diagnose_delivery");
        }

        const erasedStructured = decodeDiagnosedOutput(
          erasedDiagnosis.structuredContent
        );

        assert.deepStrictEqual(erasedStructured.suppression, {
          createdAt: null,
          email: null,
          erased: true,
          id: null,
          reason: "unsubscribed",
        });

        assert.isTrue(
          erasedStructured.findings.some((line) =>
            line.includes("GDPR-erased keyed-hash record")
          )
        );

        const autoInspect = yield* callMcpTool(
          caller,
          "inspect_automation_run",
          {
            automationId: AUTOMATION_ID,
            contactEmail: "erased@example.com",
          }
        ).pipe(Effect.provide(layer));

        if (!("structuredContent" in autoInspect)) {
          assert.fail("Expected structuredContent from inspect_automation_run");
        }

        assert.deepStrictEqual(
          autoInspect.structuredContent.contactEligibility,
          {
            email: "erased@example.com",
            exists: false,
            optedOut: false,
            snoozed: false,
            snoozedUntil: null,
            suppressed: true,
            suppressionReason: "unsubscribed",
          }
        );

        const expiredDiagnosis = yield* callMcpTool(
          caller,
          "diagnose_delivery",
          {
            email: "expired@example.com",
          }
        ).pipe(Effect.provide(layer));

        if (!("structuredContent" in expiredDiagnosis)) {
          assert.fail("Expected structuredContent from diagnose_delivery");
        }

        const expiredStructured = decodeDiagnosedOutput(
          expiredDiagnosis.structuredContent
        );

        assert.deepStrictEqual(expiredStructured.contact?.subscriptions, [
          {
            consentExpired: true,
            consentExpiresAt: "2026-01-01T00:00:00.000Z",
            legalBasis: "implied_purchase",
            listId: LIST_ID,
            status: "subscribed",
          },
        ]);

        assert.isTrue(
          expiredStructured.findings.some((line) =>
            line.includes("expired implied consent")
          )
        );
      })
  );

  it.effect(
    "diagnose_delivery and inspect_automation_run surface active Contact snooze deadlines",
    () =>
      Effect.gen(function* mcpSnoozeDiagnosticsCheck() {
        yield* TestClock.setTime(DateTime.toEpochMillis(NOW));
        const snoozedUntil = DateTime.makeUnsafe("2027-01-30T12:00:00.000Z");

        const snoozedContact = new Contact({
          addressFlags: [],
          addressVerificationStatus: null,
          addressVerifiedAt: null,
          clickProfilingAllowed: null,
          createdAt: NOW,
          email: "snoozed@example.com",
          emailFrequency: "all",
          engagement: {
            bounced: 0,
            clicked: 0,
            complained: 0,
            humanClicked: 0,
            humanOpened: 0,
            lastClickedAt: null,
            lastHumanClickedAt: null,
            lastHumanOpenedAt: null,
            lastOpenedAt: null,
            lastSentAt: null,
            opened: 0,
            sent: 0,
            unsubscribed: 0,
          },
          fields: {},
          id: CONTACT_1,
          locale: null,
          openPixelAllowed: null,
          optedOutAt: null,
          snoozedUntil,
          subscriptions: [
            {
              consentExpiresAt: null,
              consentSource: "member",
              consentedAt: NOW,
              createdAt: NOW,
              legalBasis: "express",
              listId: LIST_ID,
              listName: "Updates",
              status: "subscribed",
              updatedAt: NOW,
            },
          ],
          suppression: null,
          tags: [],
        });

        const automation = new Automation({
          createdAt: NOW,
          draftDefinition: {
            entryStepId: null,
            goal: null,
            steps: [],
            trigger: {
              eventName: "signed_up",
              kind: "event_recorded",
              reEntry: "once",
            },
          },
          id: AUTOMATION_ID,
          name: "Welcome Flow",
          providerConnectionId: CONN_ID,
          publishedVersion: null,
          publishedVersionId: null,
          status: "draft",
          updatedAt: NOW,
        });

        const caller: AuthenticatedMcpCaller = {
          authKind: "oauth",
          billingReadOnly: false,
          clientId: "cli_test",
          clientName: "Test Client",
          organizationId: ORG_ID,
          rateLimitKey: "oauth:test",
          role: "admin",
          scopes: ["mcp:read"],
          suspended: false,
          userId: USER_ID,
        };

        const layer = Layer.mergeAll(
          BASE_INSTANCE,
          Layer.mock(Campaigns, {}),
          Layer.mock(McpApprovals, {}),
          Layer.mock(Organizations, {}),
          Layer.mock(Lists, {}),
          Layer.mock(Templates, {}),
          Layer.mock(ProviderConnections, {
            all: Effect.succeed([]),
          }),
          Layer.mock(SendingDomains, {
            list: () => Effect.succeed([]),
          }),
          Layer.mock(TransactionalMessages, {
            page: () =>
              Effect.succeed({
                messages: [],
                next: null,
                previous: null,
                start: 0,
                total: 0,
                totalCapped: false,
              }),
          }),
          Layer.mock(Contacts, {
            page: () =>
              Effect.succeed({
                contacts: [snoozedContact],
                next: null,
                previous: null,
                start: 0,
                total: 1,
                totalCapped: false,
              }),
          }),
          Layer.mock(Suppressions, {
            page: () =>
              Effect.succeed({
                next: null,
                previous: null,
                start: 0,
                suppressions: [],
                total: 0,
                totalCapped: false,
              }),
            reasonByEmail: () => Effect.succeed(null),
          }),
          Layer.mock(Automations, {
            get: () => Effect.succeed(automation),
            listRuns: () =>
              Effect.succeed({
                next: null,
                previous: null,
                runs: [],
                start: 0,
                total: 0,
                totalCapped: false,
                versions: [],
              }),
          })
        );

        const diagnosis = yield* callMcpTool(caller, "diagnose_delivery", {
          email: "snoozed@example.com",
        }).pipe(Effect.provide(layer));

        if (!("structuredContent" in diagnosis)) {
          assert.fail("Expected structuredContent from diagnose_delivery");
        }

        const structured = decodeDiagnosedOutput(diagnosis.structuredContent);

        assert.strictEqual(structured.contact?.snoozed, true);
        assert.strictEqual(
          structured.contact?.snoozedUntil,
          "2027-01-30T12:00:00.000Z"
        );
        assert.isTrue(
          structured.findings.some((line) =>
            line.includes("snoozed until 2027-01-30T12:00:00.000Z")
          )
        );

        const autoInspect = yield* callMcpTool(
          caller,
          "inspect_automation_run",
          {
            automationId: AUTOMATION_ID,
            contactEmail: "snoozed@example.com",
          }
        ).pipe(Effect.provide(layer));

        if (!("structuredContent" in autoInspect)) {
          assert.fail("Expected structuredContent from inspect_automation_run");
        }

        assert.deepStrictEqual(
          autoInspect.structuredContent.contactEligibility,
          {
            email: "snoozed@example.com",
            exists: true,
            optedOut: false,
            snoozed: true,
            snoozedUntil: "2027-01-30T12:00:00.000Z",
            suppressed: false,
            suppressionReason: null,
          }
        );
      })
  );

  it.effect(
    "gates sunsetPolicy in inspect_workspace_health and mailquilt://workspace/health behind admin/owner role and contacts:read API key scope",
    () =>
      Effect.gen(function* mcpWorkspaceHealthSunsetAuth() {
        let sunsetStateCalls = 0;

        const layer = Layer.mergeAll(
          BASE_INSTANCE,
          Layer.mock(Automations, {}),
          Layer.mock(Contacts, {}),
          Layer.mock(Lists, {}),
          Layer.mock(McpApprovals, {}),
          Layer.mock(Organizations, {}),
          Layer.mock(Templates, {}),
          Layer.mock(ProviderConnections, {
            all: Effect.succeed([]),
          }),
          Layer.mock(SendingDomains, {
            list: () => Effect.succeed([]),
          }),
          Layer.mock(Campaigns, {
            overview: () =>
              Effect.succeed({
                delivered: { campaigns: 0, sent: 0, total: 0 },
                drafts: 0,
                hasActiveCampaign: false,
                nextScheduled: null,
                total: 0,
              }),
            page: () =>
              Effect.succeed({
                campaigns: [],
                next: null,
                previous: null,
                start: 0,
                total: 0,
                totalCapped: false,
              }),
          }),
          Layer.mock(TransactionalMessages, {
            page: () =>
              Effect.succeed({
                messages: [],
                next: null,
                previous: null,
                start: 0,
                total: 0,
                totalCapped: false,
              }),
          }),
          Layer.mock(Suppressions, {
            page: () =>
              Effect.succeed({
                next: null,
                previous: null,
                start: 0,
                suppressions: [],
                total: 0,
                totalCapped: false,
              }),
          }),
          Layer.mock(SunsetPolicies, {
            getState: () =>
              Effect.sync(() => {
                sunsetStateCalls += 1;

                return new SunsetPolicyState({
                  policy: new SunsetPolicy({
                    action: "unsubscribe_all_lists",
                    createdAt: NOW,
                    enabled: true,
                    engagementBasis: "verified_human_clicks",
                    excludedListIds: [],
                    id: SunsetPolicyIdSchema.make(
                      "sun_01h455vb4pex5vsknk084sn02q"
                    ),
                    inactivityDays: 90,
                    lastRunAt: null,
                    minEmailsDelivered: 5,
                    organizationId: ORG_ID,
                    tagId: null,
                    updatedAt: NOW,
                    warningDaysBefore: 14,
                  }),
                  recentRuns: [],
                });
              }),
          })
        );

        const baseOAuth = {
          authKind: "oauth" as const,
          billingReadOnly: false,
          clientId: "cli_test",
          clientName: "Test Client",
          organizationId: ORG_ID,
          rateLimitKey: "oauth:test",
          scopes: ["mcp:read"] as const,
          suspended: false,
          userId: USER_ID,
        };

        const memberCaller: AuthenticatedMcpCaller = {
          ...baseOAuth,
          role: "member",
        };

        const missingRoleCaller: AuthenticatedMcpCaller = {
          ...baseOAuth,
        };

        const adminCaller: AuthenticatedMcpCaller = {
          ...baseOAuth,
          role: "admin",
        };

        const keyWithoutContactsRead: AuthenticatedMcpCaller = {
          apiKeyScopes: [
            "campaigns:read",
            "transactional:read",
            "suppressions:read",
          ],
          authKind: "api_key",
          billingReadOnly: false,
          clientId: "api-key:no-contacts",
          clientName: "Health Key Without Contacts",
          organizationId: ORG_ID,
          rateLimitKey: "api-key:no-contacts",
          scopes: ["mcp:read"],
          suspended: false,
          userId: null,
        };

        const keyWithContactsRead: AuthenticatedMcpCaller = {
          ...keyWithoutContactsRead,
          apiKeyScopes: [
            "campaigns:read",
            "transactional:read",
            "suppressions:read",
            "contacts:read",
          ],
        };

        const memberHealth = yield* callMcpTool(
          memberCaller,
          "inspect_workspace_health",
          {}
        ).pipe(Effect.provide(layer));

        assert.isTrue("structuredContent" in memberHealth);

        if ("structuredContent" in memberHealth) {
          assert.isNull(memberHealth.structuredContent.sunsetPolicy);
        }

        const missingRoleResource = yield* readMcpResource(
          missingRoleCaller,
          "mailquilt://workspace/health"
        ).pipe(Effect.provide(layer));

        assert.strictEqual(missingRoleResource._tag, "Some");

        if (missingRoleResource._tag === "Some") {
          assert.isNull(
            JSON.parse(missingRoleResource.value.text).sunsetPolicy
          );
        }

        const keyNoContactsHealth = yield* callMcpTool(
          keyWithoutContactsRead,
          "inspect_workspace_health",
          {}
        ).pipe(Effect.provide(layer));

        assert.isTrue("structuredContent" in keyNoContactsHealth);

        if ("structuredContent" in keyNoContactsHealth) {
          assert.isNull(keyNoContactsHealth.structuredContent.sunsetPolicy);
        }

        assert.strictEqual(sunsetStateCalls, 0);

        const adminHealth = yield* callMcpTool(
          adminCaller,
          "inspect_workspace_health",
          {}
        ).pipe(Effect.provide(layer));

        assert.isTrue("structuredContent" in adminHealth);

        if ("structuredContent" in adminHealth) {
          assert.isNotNull(adminHealth.structuredContent.sunsetPolicy);
        }

        const keyWithContactsResource = yield* readMcpResource(
          keyWithContactsRead,
          "mailquilt://workspace/health"
        ).pipe(Effect.provide(layer));

        assert.strictEqual(keyWithContactsResource._tag, "Some");

        if (keyWithContactsResource._tag === "Some") {
          assert.isNotNull(
            JSON.parse(keyWithContactsResource.value.text).sunsetPolicy
          );
        }

        assert.strictEqual(sunsetStateCalls, 2);
      })
  );
});
