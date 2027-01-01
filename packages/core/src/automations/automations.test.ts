import { assert, describe, it } from "@effect/vitest";
import {
  Automation,
  AutomationIdSchema,
  AutomationRunIdSchema,
  AutomationVersionIdSchema,
  ContactIdSchema,
  Organization,
  OrganizationIdSchema,
  ProviderConnectionIdSchema,
  SendFailed,
  SendingDomainIdSchema,
  StepIdSchema,
} from "@repo/domain";
import {
  DateTime,
  Duration,
  Effect,
  Fiber,
  Layer,
  Option,
  Redacted,
  Ref,
} from "effect";
import { Dns } from "effect/net";
import { TestClock } from "effect/testing";

import { BillingAccounts } from "../billing/billing.ts";
import {
  DeploymentMode,
  PublicPagesUrl,
  PublicUrl,
} from "../instance/instance-config.ts";
import { CurrentMembership } from "../organizations/current-membership.ts";
import { CurrentOrganization } from "../organizations/current-organization.ts";
import { Organizations } from "../organizations/organizations.ts";
import { LettermintProvider } from "../providers/lettermint/lettermint-provider.ts";
import { MailgunProvider } from "../providers/mailgun/mailgun-provider.ts";
import { PostmarkProvider } from "../providers/postmark/postmark-provider.ts";
import { ProviderConnections } from "../providers/provider-connections.ts";
import { SendDeferred } from "../providers/send-errors.ts";
import { SendGridProvider } from "../providers/sendgrid/sendgrid-provider.ts";
import { SesProvider } from "../providers/ses/ses-provider.ts";
import { SmtpProvider } from "../providers/smtp/smtp-provider.ts";
import { Scheduler } from "../queue/scheduler.ts";
import { makeRateLimiterMemoryLive } from "../security/rate-limiter.ts";
import { SignedTokens } from "../security/signed-tokens.ts";
import { SendingDomains } from "../sending-domains/sending-domains.ts";
import { AdvanceAutomationRun } from "./advance-automation-run.ts";
import { Automations } from "./automations-port.ts";
import type { LoadedAutomationRun } from "./automations-port.ts";
import { advanceAutomationRun, sendAutomationStepTest } from "./automations.ts";

const ORG_ID = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02q");
const AUTOMATION_ID = AutomationIdSchema.make("aut_01h455vb4pex5vsknk084sn02q");

const VERSION_ID = AutomationVersionIdSchema.make(
  "auv_01h455vb4pex5vsknk084sn02q"
);

const RUN_ID = AutomationRunIdSchema.make("aur_01h455vb4pex5vsknk084sn02q");
const CONTACT_ID = ContactIdSchema.make("cnt_01h455vb4pex5vsknk084sn02q");

const CONNECTION_ID = ProviderConnectionIdSchema.make(
  "pcn_01h455vb4pex5vsknk084sn02q"
);

const TRIGGER_STEP_ID = StepIdSchema.make("step_wait");
const SEND_STEP_ID = StepIdSchema.make("step_send");

const makeRun = () =>
  ({
    automationId: AUTOMATION_ID,
    automationProviderConnectionId: CONNECTION_ID,
    automationStatus: "active",
    contactId: CONTACT_ID,
    currentStepId: SEND_STEP_ID,
    goal: null,
    hopDepth: 0,
    organizationName: "Acme",
    postalAddress: "123 Main St",
    runId: RUN_ID,
    status: "running",
    steps: [
      {
        document: null,
        fromEmail: "news@acme.example",
        fromName: "Acme",
        html: "<p>Hello</p>",
        id: SEND_STEP_ID,
        kind: "send",
        nextStepId: null,
        preheader: null,
        providerConnectionId: CONNECTION_ID,
        replyTo: null,
        subject: "Welcome",
        text: "Hello",
        trackClicks: false,
        trackOpens: false,
      },
    ],
    trackingDomain: null,
    trigger: {
      eventName: "signed_up",
      kind: "event_recorded",
      reEntry: "once",
    },
    triggerContext: {},
    versionId: VERSION_ID,
    wakeAt: null,
  }) satisfies LoadedAutomationRun;

const baseLayers = (
  automationsLayer: Layer.Layer<Automations>,
  sesLayer: Layer.Layer<SesProvider>
) =>
  Layer.mergeAll(
    automationsLayer,
    sesLayer,
    Layer.succeed(CurrentOrganization, { id: ORG_ID }),
    Layer.succeed(DeploymentMode, { hosted: false }),
    Layer.succeed(PublicUrl, { origin: "https://mail.acme.example" }),
    Layer.succeed(PublicPagesUrl, {
      origin: "https://mail.acme.example",
      separateDomain: false,
    }),
    Layer.mock(Dns.Dns, {}),
    Layer.mock(MailgunProvider, {}),
    Layer.mock(LettermintProvider, {}),
    Layer.mock(PostmarkProvider, {}),
    Layer.mock(SendGridProvider, {}),
    Layer.mock(SmtpProvider, {}),
    Layer.mock(Scheduler, {}),
    Layer.mock(SignedTokens, {
      sign: (_purpose, payload) => Effect.succeed(`tok-${payload}`),
    }),
    Layer.mock(Organizations, {
      isSuspended: Effect.succeed(false),
    }),
    Layer.mock(BillingAccounts, {
      isOrganizationReadOnly: () => Effect.succeed(false),
    }),
    Layer.mock(SendingDomains, {
      find: () =>
        Effect.gen(function* findReadyDomain() {
          const now = yield* DateTime.now;

          return Option.some({
            check: {
              checkedAt: now,
              dkim: [
                {
                  name: "s1._domainkey.acme.example",
                  problem: null,
                  selector: "s1",
                  status: "pass" as const,
                },
              ],
              dmarc: {
                name: "_dmarc.acme.example",
                policy: "reject",
                problem: null,
                record: "v=DMARC1; p=reject",
                status: "pass" as const,
              },
              dnsHost: "cloudflare" as const,
              dnsZoneApex: "acme.example",
              returnPath: null,
              spf: {
                name: "acme.example",
                problem: null,
                record: "v=spf1 include:_spf.acme.example -all",
                status: "pass" as const,
              },
              status: "ready" as const,
            },
            createdAt: now,
            dkimSelectors: ["s1"] as const,
            domain: "acme.example",
            id: SendingDomainIdSchema.make("sdm_01h455vb4pex5vsknk084sn02q"),
            returnPath: null,
          });
        }),
    }),
    Layer.mock(ProviderConnections, {
      takeSendSlot: () => Effect.succeed(Option.some(DateTime.makeUnsafe(0))),
      withCredentials: () =>
        Effect.succeed({
          connection: {
            createdAt: DateTime.makeUnsafe(0),
            defaultForCampaigns: true,
            defaultForTransactional: true,
            emailsPerMinute: null,
            from: { email: "news@acme.example", name: "Acme" },
            id: CONNECTION_ID,
            name: "Test SES",
            provider: "ses" as const,
            ses: {
              authMode: "access-key" as const,
              bouncePreflight: null,
              configurationSetName: null,
              enforcementStatus: null,
              healthCheckedAt: null,
              productionAccessEnabled: true,
              region: "us-east-1",
              roleArn: null,
              sendingEnabled: null,
              snsConfirmedAt: null,
              tenantName: null,
              tenantStatus: null,
              tenantStatusCause: null,
              tenantStatusOrigin: null,
              tenantStatusUpdatedAt: null,
            },
          },
          credentials: {
            accessKeyId: Redacted.make("test-key"),
            secretAccessKey: Redacted.make("test-secret"),
          },
          provider: "ses" as const,
        }),
    })
  );

describe("advanceAutomationRun retry semantics", () => {
  it.effect(
    "ignores stale expectedStepId on attempt > 1 for running Runs, releases claim, and fails with BatchDeferred on SendDeferred",
    () =>
      Effect.gen(function* deferredRetry() {
        const released = yield* Ref.make<readonly string[]>([]);

        const automationsLayer = Layer.mock(Automations, {
          claimSendStep: () =>
            Effect.succeed({
              _tag: "claimed" as const,
              contactEmail: "ada@example.com",
              contactFields: {},
              organizationName: "Acme",
              postalAddress: "123 Main St",
              trackingDomain: null,
              trackingDomainVerifiedAt: null,
            }),
          loadRun: () => Effect.succeed(Option.some(makeRun())),
          preflightSendStep: () => Effect.succeed({ _tag: "ready" as const }),
          releaseSendStepClaim: (input) =>
            Ref.update(released, (existing) => [...existing, input.stepId]),
        });

        const sesLayer = Layer.mock(SesProvider, {
          maxSendRate: () => Effect.succeed(Option.none()),
          send: () =>
            Effect.fail(
              new SendDeferred({
                failed: new SendFailed({
                  detail: "Rate limited",
                  reason: "unavailable",
                }),
              })
            ),
        });

        const message = new AdvanceAutomationRun({
          expectedStepId: TRIGGER_STEP_ID,
          expectedWakeAt: null,
          organizationId: ORG_ID,
          runId: RUN_ID,
        });

        const firstAttempt = yield* advanceAutomationRun(message, 1).pipe(
          Effect.provide(baseLayers(automationsLayer, sesLayer))
        );

        assert.isUndefined(firstAttempt);
        assert.deepStrictEqual(yield* Ref.get(released), []);

        const retryError = yield* advanceAutomationRun(message, 2).pipe(
          Effect.provide(baseLayers(automationsLayer, sesLayer)),
          Effect.flip
        );

        assert.strictEqual(retryError._tag, "BatchDeferred");
        assert.deepStrictEqual(yield* Ref.get(released), [SEND_STEP_ID]);
      })
  );

  it.effect(
    "fails with BatchStillSending when a Send Step claim is already in_flight",
    () =>
      Effect.gen(function* inFlightRetry() {
        const automationsLayer = Layer.mock(Automations, {
          loadRun: () => Effect.succeed(Option.some(makeRun())),
          preflightSendStep: () =>
            Effect.succeed({ _tag: "in_flight" as const }),
        });

        const sesLayer = Layer.mock(SesProvider, {
          maxSendRate: () => Effect.succeed(Option.none()),
        });

        const message = new AdvanceAutomationRun({
          expectedStepId: SEND_STEP_ID,
          expectedWakeAt: null,
          organizationId: ORG_ID,
          runId: RUN_ID,
        });

        const error = yield* advanceAutomationRun(message, 2).pipe(
          Effect.provide(baseLayers(automationsLayer, sesLayer)),
          Effect.flip
        );

        assert.strictEqual(error._tag, "BatchStillSending");
      })
  );

  it.effect(
    "wakes a waiting Run when expectedWakeAt matches even if the worker clock trails wakeAt",
    () =>
      Effect.gen(function* clockSkewWake() {
        const wakeAt = DateTime.makeUnsafe("2026-12-25T12:00:05.000Z");
        const completed = yield* Ref.make<readonly string[]>([]);

        const waitingRun: LoadedAutomationRun = {
          ...makeRun(),
          currentStepId: TRIGGER_STEP_ID,
          status: "waiting",
          steps: [
            {
              id: TRIGGER_STEP_ID,
              kind: "wait",
              nextStepId: SEND_STEP_ID,
              schedule: { amount: 5, kind: "duration", unit: "minutes" },
            },
            ...makeRun().steps,
          ],
          wakeAt,
        };

        const automationsLayer = Layer.mock(Automations, {
          completeWaitStep: (input) =>
            Ref.update(completed, (items) => [...items, input.stepId]).pipe(
              Effect.as(false)
            ),
          loadRun: () => Effect.succeed(Option.some(waitingRun)),
        });

        const sesLayer = Layer.mock(SesProvider, {});

        const matchingMessage = new AdvanceAutomationRun({
          expectedStepId: TRIGGER_STEP_ID,
          expectedWakeAt: wakeAt,
          organizationId: ORG_ID,
          runId: RUN_ID,
        });

        yield* advanceAutomationRun(matchingMessage, 1).pipe(
          Effect.provide(baseLayers(automationsLayer, sesLayer))
        );

        assert.deepStrictEqual(yield* Ref.get(completed), [TRIGGER_STEP_ID]);

        yield* Ref.set(completed, []);

        const nullExpectedMessage = new AdvanceAutomationRun({
          expectedStepId: TRIGGER_STEP_ID,
          expectedWakeAt: null,
          organizationId: ORG_ID,
          runId: RUN_ID,
        });

        yield* advanceAutomationRun(nullExpectedMessage, 1).pipe(
          Effect.provide(baseLayers(automationsLayer, sesLayer))
        );

        assert.deepStrictEqual(yield* Ref.get(completed), []);

        const mismatchedMessage = new AdvanceAutomationRun({
          expectedStepId: TRIGGER_STEP_ID,
          expectedWakeAt: DateTime.makeUnsafe("2026-12-25T11:59:00.000Z"),
          organizationId: ORG_ID,
          runId: RUN_ID,
        });

        yield* advanceAutomationRun(mismatchedMessage, 1).pipe(
          Effect.provide(baseLayers(automationsLayer, sesLayer))
        );

        assert.deepStrictEqual(yield* Ref.get(completed), []);
      })
  );

  it.effect(
    "preflights consent and run status before running DNS lookups, volume checks, credential loads, or send-slot reservations",
    () =>
      Effect.gen(function* preflightOrdering() {
        const events = yield* Ref.make<readonly string[]>([]);

        const automationsLayer = Layer.mock(Automations, {
          claimSendStep: () =>
            Ref.update(events, (items) => [...items, "claim"]).pipe(
              Effect.andThen(Effect.die("should not claim after block"))
            ),
          loadRun: () => Effect.succeed(Option.some(makeRun())),
          preflightSendStep: () =>
            Ref.update(events, (items) => [...items, "preflight"]).pipe(
              Effect.as({ _tag: "blocked_consent" as const })
            ),
        });

        const trackingBilling = Layer.mock(BillingAccounts, {
          checkSendVolume: () =>
            Ref.update(events, (items) => [...items, "volume"]),
          isCurrentOrganizationReadOnly: Effect.succeed(false),
        });

        const trackingSendingDomains = Layer.mock(SendingDomains, {
          find: () =>
            Ref.update(events, (items) => [...items, "dns"]).pipe(
              Effect.as(Option.none())
            ),
        });

        const trackingConnections = Layer.mock(ProviderConnections, {
          takeSendSlot: () =>
            Ref.update(events, (items) => [...items, "slot"]).pipe(
              Effect.as(Option.some(DateTime.makeUnsafe(0)))
            ),
          withCredentials: () =>
            Ref.update(events, (items) => [...items, "creds"]).pipe(
              Effect.andThen(Effect.die("should not load credentials"))
            ),
        });

        const message = new AdvanceAutomationRun({
          expectedStepId: SEND_STEP_ID,
          expectedWakeAt: null,
          organizationId: ORG_ID,
          runId: RUN_ID,
        });

        yield* advanceAutomationRun(message, 1).pipe(
          Effect.provide(
            Layer.mergeAll(
              baseLayers(automationsLayer, Layer.mock(SesProvider, {})),
              Layer.succeed(DeploymentMode, { hosted: true }),
              trackingBilling,
              trackingSendingDomains,
              trackingConnections
            )
          )
        );

        assert.deepStrictEqual(yield* Ref.get(events), ["preflight"]);
      })
  );

  it.effect(
    "claims the Send Step only after takeSendSlot and sleep so a Contact opting out during slot wait is not emailed",
    () =>
      Effect.gen(function* claimAfterSlotWait() {
        const events = yield* Ref.make<readonly string[]>([]);
        const slotAt = DateTime.makeUnsafe("2026-12-25T12:00:05.000Z");

        yield* TestClock.setTime(
          DateTime.toEpochMillis(
            DateTime.makeUnsafe("2026-12-25T12:00:00.000Z")
          )
        );

        const automationsLayer = Layer.mock(Automations, {
          claimSendStep: () =>
            Ref.update(events, (items) => [...items, "claim"]).pipe(
              Effect.as({ _tag: "blocked_consent" as const })
            ),
          loadRun: () => Effect.succeed(Option.some(makeRun())),
          preflightSendStep: () =>
            Ref.update(events, (items) => [...items, "preflight"]).pipe(
              Effect.as({ _tag: "ready" as const })
            ),
        });

        const trackingSendingDomains = Layer.mock(SendingDomains, {
          find: () =>
            Effect.gen(function* findReadyDomain() {
              yield* Ref.update(events, (items) => [...items, "dns"]);
              const now = yield* DateTime.now;

              return Option.some({
                check: {
                  checkedAt: now,
                  dkim: [
                    {
                      name: "s1._domainkey.acme.example",
                      problem: null,
                      selector: "s1",
                      status: "pass" as const,
                    },
                  ],
                  dmarc: {
                    name: "_dmarc.acme.example",
                    policy: "reject",
                    problem: null,
                    record: "v=DMARC1; p=reject",
                    status: "pass" as const,
                  },
                  dnsHost: "cloudflare" as const,
                  dnsZoneApex: "acme.example",
                  returnPath: null,
                  spf: {
                    name: "acme.example",
                    problem: null,
                    record: "v=spf1 include:_spf.acme.example -all",
                    status: "pass" as const,
                  },
                  status: "ready" as const,
                },
                createdAt: now,
                dkimSelectors: ["s1"] as const,
                domain: "acme.example",
                id: SendingDomainIdSchema.make(
                  "sdm_01h455vb4pex5vsknk084sn02q"
                ),
                returnPath: null,
              });
            }),
        });

        const trackingConnections = Layer.mock(ProviderConnections, {
          takeSendSlot: () =>
            Ref.update(events, (items) => [...items, "slot"]).pipe(
              Effect.as(Option.some(slotAt))
            ),
          withCredentials: () =>
            Ref.update(events, (items) => [...items, "creds"]).pipe(
              Effect.as({
                connection: {
                  createdAt: DateTime.makeUnsafe(0),
                  defaultForCampaigns: true,
                  defaultForTransactional: true,
                  emailsPerMinute: 12,
                  from: { email: "news@acme.example", name: "Acme" },
                  id: CONNECTION_ID,
                  name: "Test SES",
                  provider: "ses" as const,
                  ses: {
                    authMode: "access-key" as const,
                    bouncePreflight: null,
                    configurationSetName: null,
                    enforcementStatus: null,
                    healthCheckedAt: null,
                    productionAccessEnabled: true,
                    region: "us-east-1",
                    roleArn: null,
                    sendingEnabled: null,
                    snsConfirmedAt: null,
                    tenantName: null,
                    tenantStatus: null,
                    tenantStatusCause: null,
                    tenantStatusOrigin: null,
                    tenantStatusUpdatedAt: null,
                  },
                },
                credentials: {
                  accessKeyId: Redacted.make("test-key"),
                  secretAccessKey: Redacted.make("test-secret"),
                },
                provider: "ses" as const,
              })
            ),
        });

        const trackingSes = Layer.mock(SesProvider, {
          maxSendRate: () => Effect.succeed(Option.none()),
          send: () =>
            Ref.update(events, (items) => [...items, "send"]).pipe(
              Effect.andThen(Effect.die("should not send after opt-out"))
            ),
        });

        const message = new AdvanceAutomationRun({
          expectedStepId: SEND_STEP_ID,
          expectedWakeAt: null,
          organizationId: ORG_ID,
          runId: RUN_ID,
        });

        const fiber = yield* advanceAutomationRun(message, 1).pipe(
          Effect.provide(
            Layer.mergeAll(
              baseLayers(automationsLayer, trackingSes),
              trackingSendingDomains,
              trackingConnections
            )
          ),
          Effect.forkChild
        );

        yield* TestClock.adjust(Duration.seconds(5));
        yield* Fiber.join(fiber);

        assert.deepStrictEqual(yield* Ref.get(events), [
          "preflight",
          "dns",
          "creds",
          "slot",
          "creds",
          "claim",
        ]);
      })
  );

  it.effect(
    "releases the Send Step claim when rendering fails before sendThrough begins",
    () =>
      Effect.gen(function* releaseOnPreSendDefect() {
        const released = yield* Ref.make<readonly string[]>([]);

        const automationsLayer = Layer.mock(Automations, {
          claimSendStep: () =>
            Effect.succeed({
              _tag: "claimed" as const,
              contactEmail: "ada@example.com",
              contactFields: {},
              organizationName: "Acme",
              postalAddress: "123 Main St",
              trackingDomain: null,
              trackingDomainVerifiedAt: null,
            }),
          loadRun: () => Effect.succeed(Option.some(makeRun())),
          preflightSendStep: () => Effect.succeed({ _tag: "ready" as const }),
          releaseSendStepClaim: (input) =>
            Ref.update(released, (items) => [...items, input.stepId]),
        });

        const crashingTokens = Layer.mock(SignedTokens, {
          sign: () => Effect.die(new Error("boom before send")),
        });

        const message = new AdvanceAutomationRun({
          expectedStepId: SEND_STEP_ID,
          expectedWakeAt: null,
          organizationId: ORG_ID,
          runId: RUN_ID,
        });

        const exit = yield* advanceAutomationRun(message, 1).pipe(
          Effect.provide(
            Layer.mergeAll(
              baseLayers(
                automationsLayer,
                Layer.mock(SesProvider, {
                  maxSendRate: () => Effect.succeed(Option.none()),
                })
              ),
              crashingTokens
            )
          ),
          Effect.exit
        );

        assert.isTrue(exit._tag === "Failure");
        assert.deepStrictEqual(yield* Ref.get(released), [SEND_STEP_ID]);
      })
  );

  it.effect(
    "fails with BatchDeferred on transient DNS error without claiming or releasing a Send Step",
    () =>
      Effect.gen(function* dnsRetryBeforeClaim() {
        const claimed = yield* Ref.make<readonly string[]>([]);
        const released = yield* Ref.make<readonly string[]>([]);

        const automationsLayer = Layer.mock(Automations, {
          claimSendStep: (input) =>
            Ref.update(claimed, (items) => [...items, input.stepId]).pipe(
              Effect.andThen(Effect.die("should not claim before DNS"))
            ),
          loadRun: () => Effect.succeed(Option.some(makeRun())),
          preflightSendStep: () => Effect.succeed({ _tag: "ready" as const }),
          releaseSendStepClaim: (input) =>
            Ref.update(released, (items) => [...items, input.stepId]),
        });

        const failingDomain = Layer.mock(SendingDomains, {
          find: () =>
            Effect.gen(function* findUncheckedDomain() {
              const now = yield* DateTime.now;

              return Option.some({
                check: null,
                createdAt: now,
                dkimSelectors: ["s1"] as const,
                domain: "acme.example",
                id: SendingDomainIdSchema.make(
                  "sdm_01h455vb4pex5vsknk084sn02q"
                ),
                returnPath: null,
              });
            }),
        });

        const failingDns = Layer.succeed(
          Dns.Dns,
          Dns.make({
            lookup: () => Effect.die("Unexpected lookup"),
            resolve: (hostname, recordType) =>
              Effect.fail(
                new Dns.DnsError({
                  hostname,
                  method: "resolve",
                  reason: "Timeout",
                  recordType,
                })
              ),
          })
        );

        const message = new AdvanceAutomationRun({
          expectedStepId: SEND_STEP_ID,
          expectedWakeAt: null,
          organizationId: ORG_ID,
          runId: RUN_ID,
        });

        const error = yield* advanceAutomationRun(message, 1).pipe(
          Effect.provide(
            Layer.mergeAll(
              baseLayers(automationsLayer, Layer.mock(SesProvider, {})),
              failingDomain,
              failingDns
            )
          ),
          Effect.flip
        );

        assert.strictEqual(error._tag, "BatchDeferred");
        assert.deepStrictEqual(yield* Ref.get(claimed), []);
        assert.deepStrictEqual(yield* Ref.get(released), []);
      })
  );

  it.effect(
    "loads Contact custom fields and renders raw merge tags when explicit step.text is the only field containing merge tags",
    () =>
      Effect.gen(function* testExplicitTextOnlyMergeTags() {
        let sawLoadContactFields: boolean | undefined;
        let sentText = "";

        const run = {
          ...makeRun(),
          steps: [
            {
              document: null,
              fromEmail: "news@acme.example",
              fromName: "Acme",
              html: "<p>Static HTML</p>",
              id: SEND_STEP_ID,
              kind: "send" as const,
              nextStepId: null,
              preheader: null,
              providerConnectionId: CONNECTION_ID,
              replyTo: null,
              subject: "Static subject",
              text: "Hi {{ first_name | default: 'there' }}!",
              trackClicks: false,
              trackOpens: false,
            },
          ],
        } satisfies LoadedAutomationRun;

        const automationsLayer = Layer.mock(Automations, {
          claimSendStep: (input) => {
            sawLoadContactFields = input.loadContactFields;

            return Effect.succeed({
              _tag: "claimed" as const,
              contactEmail: "ada@example.com",
              contactFields: { first_name: "Ada & Co <VIP>" },
              organizationName: "Acme",
              postalAddress: "123 Main St",
              trackingDomain: null,
              trackingDomainVerifiedAt: null,
            });
          },
          loadRun: () => Effect.succeed(Option.some(run)),
          preflightSendStep: () => Effect.succeed({ _tag: "ready" as const }),
          recordSendStepSent: () => Effect.succeed(true),
        });

        const sesLayer = Layer.mock(SesProvider, {
          maxSendRate: () => Effect.succeed(Option.none()),
          send: (_settings, email) => {
            sentText = email.text ?? "";

            return Effect.succeed({ messageId: "msg-text-only" });
          },
        });

        const message = new AdvanceAutomationRun({
          expectedStepId: SEND_STEP_ID,
          expectedWakeAt: null,
          organizationId: ORG_ID,
          runId: RUN_ID,
        });

        yield* advanceAutomationRun(message, 1).pipe(
          Effect.provide(baseLayers(automationsLayer, sesLayer))
        );

        assert.isTrue(sawLoadContactFields);
        assert.include(sentText, "Hi Ada & Co <VIP>!");
        assert.notInclude(sentText, "{{");
      })
  );

  it.effect.each([
    {
      expected: true,
      field: "html",
      html: "<p>{% if event.vip %}VIP{% else %}Standard{% endif %}</p>",
      preheader: null,
      subject: "Static subject",
      text: "Static text",
    },
    {
      expected: true,
      field: "subject",
      html: "<p>Static HTML</p>",
      preheader: null,
      subject: "{% if event.vip %}VIP update{% else %}Update{% endif %}",
      text: "Static text",
    },
    {
      expected: true,
      field: "preheader",
      html: "<p>Static HTML</p>",
      preheader: "{% if event.vip %}VIP preview{% else %}Preview{% endif %}",
      subject: "Static subject",
      text: "Static text",
    },
    {
      expected: true,
      field: "text",
      html: "<p>Static HTML</p>",
      preheader: null,
      subject: "Static subject",
      text: "{% if event.vip %}VIP text{% else %}Text{% endif %}",
    },
    {
      expected: false,
      field: "none",
      html: "<p>Static HTML</p>",
      preheader: "Static preview",
      subject: "Static subject",
      text: "Static text",
    },
  ])(
    "sets loadContactFields=$expected when only $field contains Liquid control tags",
    ({ expected, html, preheader, subject, text }) =>
      Effect.gen(function* testLiquidControlTagFieldLoading() {
        let sawLoadContactFields: boolean | undefined;

        const run = {
          ...makeRun(),
          steps: [
            {
              document: null,
              fromEmail: "news@acme.example",
              fromName: "Acme",
              html,
              id: SEND_STEP_ID,
              kind: "send" as const,
              nextStepId: null,
              preheader,
              providerConnectionId: CONNECTION_ID,
              replyTo: null,
              subject,
              text,
              trackClicks: false,
              trackOpens: false,
            },
          ],
        } satisfies LoadedAutomationRun;

        const automationsLayer = Layer.mock(Automations, {
          claimSendStep: (input) => {
            sawLoadContactFields = input.loadContactFields;

            return Effect.succeed({
              _tag: "claimed" as const,
              contactEmail: "ada@example.com",
              contactFields: {},
              organizationName: "Acme",
              postalAddress: "123 Main St",
              trackingDomain: null,
              trackingDomainVerifiedAt: null,
            });
          },
          loadRun: () => Effect.succeed(Option.some(run)),
          preflightSendStep: () => Effect.succeed({ _tag: "ready" as const }),
          recordSendStepSent: () => Effect.succeed(true),
        });

        const sesLayer = Layer.mock(SesProvider, {
          maxSendRate: () => Effect.succeed(Option.none()),
          send: () => Effect.succeed({ messageId: "msg-control-tags" }),
        });

        const message = new AdvanceAutomationRun({
          expectedStepId: SEND_STEP_ID,
          expectedWakeAt: null,
          organizationId: ORG_ID,
          runId: RUN_ID,
        });

        yield* advanceAutomationRun(message, 1).pipe(
          Effect.provide(baseLayers(automationsLayer, sesLayer))
        );

        assert.strictEqual(sawLoadContactFields, expected);
      })
  );

  it.effect(
    "renders Liquid control tags in HTML when sending an automation step test email",
    () =>
      Effect.gen(function* testAutomationStepTestControlTags() {
        let sentHtml = "";

        const now = yield* DateTime.now;

        const automationsLayer = Layer.mock(Automations, {
          get: () =>
            Effect.succeed(
              new Automation({
                createdAt: now,
                draftDefinition: {
                  entryStepId: SEND_STEP_ID,
                  goal: null,
                  steps: [
                    {
                      document: null,
                      fromEmail: "news@acme.example",
                      fromName: "Acme",
                      html: "<p>{% if event.vip %}VIP body{% else %}Standard body{% endif %}</p>",
                      id: SEND_STEP_ID,
                      kind: "send",
                      nextStepId: null,
                      preheader: null,
                      providerConnectionId: CONNECTION_ID,
                      replyTo: null,
                      subject: "Test control tags",
                      text: null,
                      trackClicks: false,
                      trackOpens: false,
                    },
                  ],
                  trigger: {
                    eventName: "signed_up",
                    kind: "event_recorded",
                    reEntry: "once",
                  },
                },
                id: AUTOMATION_ID,
                name: "Test automation",
                providerConnectionId: CONNECTION_ID,
                publishedVersion: null,
                publishedVersionId: null,
                status: "draft",
                updatedAt: now,
              })
            ),
        });

        const sesLayer = Layer.mock(SesProvider, {
          maxSendRate: () => Effect.succeed(Option.none()),
          send: (_settings, email) => {
            sentHtml = email.html ?? "";

            return Effect.succeed({ messageId: "msg-test-control-tags" });
          },
        });

        const orgLayer = Layer.mock(Organizations, {
          current: Effect.succeed(
            new Organization({
              brandKit: null,
              id: ORG_ID,
              legalFooter: null,
              name: "Acme",
              onboardingGoal: null,
              ownBillingAccount: false,
              requireTwoFactor: false,
              trackingPrivacyProfile: "standard",
              postalAddress: "123 Main St",
              publicArchiveDescription: null,
              publicArchiveEnabled: false,
              publicArchiveSlug: null,
              publicArchiveTitle: null,
              recipientLocale: "en",
              role: "owner",
              suspendedAt: null,
              suspendedReason: null,
              trackingDomain: null,
              trackingDomainLastCheck: null,
              trackingDomainVerifiedAt: null,
              transactionalBodyRetentionDays: 30,
            })
          ),
          isSuspended: Effect.succeed(false),
        });

        const dnsLayer = Dns.layerStatic({
          records: {
            "_dmarc.acme.example": [
              Dns.makeRecordUnsafe("TXT", { chunks: ["v=DMARC1; p=reject"] }),
            ],
            "acme.example": [
              Dns.makeRecordUnsafe("TXT", {
                chunks: ["v=spf1 include:_spf.acme.example -all"],
              }),
            ],
            "s1._domainkey.acme.example": [
              Dns.makeRecordUnsafe("TXT", {
                chunks: ["v=DKIM1; k=rsa; p=MIGfMA0"],
              }),
            ],
          },
        });

        const domainsLayer = Layer.mock(SendingDomains, {
          find: () =>
            Effect.succeed(
              Option.some({
                check: {
                  checkedAt: now,
                  dkim: [
                    {
                      name: "s1._domainkey.acme.example",
                      problem: null,
                      selector: "s1",
                      status: "pass" as const,
                    },
                  ],
                  dmarc: {
                    name: "_dmarc.acme.example",
                    policy: "reject",
                    problem: null,
                    record: "v=DMARC1; p=reject",
                    status: "pass" as const,
                  },
                  dnsHost: "cloudflare" as const,
                  dnsZoneApex: "acme.example",
                  returnPath: null,
                  spf: {
                    name: "acme.example",
                    problem: null,
                    record: "v=spf1 include:_spf.acme.example -all",
                    status: "pass" as const,
                  },
                  status: "ready" as const,
                },
                createdAt: now,
                dkimSelectors: ["s1"] as const,
                domain: "acme.example",
                id: SendingDomainIdSchema.make(
                  "sdm_01h455vb4pex5vsknk084sn02q"
                ),
                returnPath: null,
              })
            ),
          saveCheck: (_id, check) =>
            Effect.succeed({
              check,
              createdAt: now,
              dkimSelectors: ["s1"] as const,
              domain: "acme.example",
              id: SendingDomainIdSchema.make("sdm_01h455vb4pex5vsknk084sn02q"),
              returnPath: null,
            }),
        });

        const testLayers = Layer.mergeAll(
          baseLayers(automationsLayer, sesLayer),
          dnsLayer,
          domainsLayer,
          orgLayer,
          Layer.succeed(CurrentMembership, { actor: "member", role: "owner" }),
          makeRateLimiterMemoryLive()
        );

        yield* sendAutomationStepTest(AUTOMATION_ID, {
          eventProperties: { vip: true },
          stepId: SEND_STEP_ID,
          to: "ada@example.com",
        }).pipe(Effect.provide(testLayers));

        assert.include(sentHtml, "VIP body");
        assert.notInclude(sentHtml, "Standard body");
        assert.notInclude(sentHtml, "{%");
      })
  );

  it.effect(
    "stops advancing when recordSendStepSent returns false after a lost claim",
    () =>
      Effect.gen(function* testLostClaimDoesNotAdvance() {
        const nextStepId = StepIdSchema.make("send_step_2");
        let loadCalls = 0;
        let sendCalls = 0;

        const run = {
          ...makeRun(),
          steps: [
            {
              document: null,
              fromEmail: "news@acme.example",
              fromName: "Acme",
              html: "<p>First</p>",
              id: SEND_STEP_ID,
              kind: "send" as const,
              nextStepId,
              preheader: null,
              providerConnectionId: CONNECTION_ID,
              replyTo: null,
              subject: "First",
              text: null,
              trackClicks: false,
              trackOpens: false,
            },
            {
              document: null,
              fromEmail: "news@acme.example",
              fromName: "Acme",
              html: "<p>Second</p>",
              id: nextStepId,
              kind: "send" as const,
              nextStepId: null,
              preheader: null,
              providerConnectionId: CONNECTION_ID,
              replyTo: null,
              subject: "Second",
              text: null,
              trackClicks: false,
              trackOpens: false,
            },
          ],
        } satisfies LoadedAutomationRun;

        const automationsLayer = Layer.mock(Automations, {
          claimSendStep: () =>
            Effect.succeed({
              _tag: "claimed" as const,
              contactEmail: "ada@example.com",
              contactFields: {},
              organizationName: "Acme",
              postalAddress: "123 Main St",
              trackingDomain: null,
              trackingDomainVerifiedAt: null,
            }),
          loadRun: () => {
            loadCalls += 1;

            return Effect.succeed(
              Option.some({
                ...run,
                currentStepId: loadCalls === 1 ? SEND_STEP_ID : nextStepId,
              })
            );
          },
          preflightSendStep: () => Effect.succeed({ _tag: "ready" as const }),
          recordSendStepSent: () => Effect.succeed(false),
        });

        const sesLayer = Layer.mock(SesProvider, {
          maxSendRate: () => Effect.succeed(Option.none()),
          send: () => {
            sendCalls += 1;

            return Effect.succeed({ messageId: "msg-lost-claim" });
          },
        });

        const message = new AdvanceAutomationRun({
          expectedStepId: SEND_STEP_ID,
          expectedWakeAt: null,
          organizationId: ORG_ID,
          runId: RUN_ID,
        });

        yield* advanceAutomationRun(message, 1).pipe(
          Effect.provide(baseLayers(automationsLayer, sesLayer))
        );

        assert.strictEqual(loadCalls, 1);
        assert.strictEqual(sendCalls, 1);
      })
  );
});
