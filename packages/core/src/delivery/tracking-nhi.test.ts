import { assert, describe, it } from "@effect/vitest";
import {
  AutomationRunIdSchema,
  CampaignIdSchema,
  classifyClickEvent,
  ContactIdSchema,
  OrganizationIdSchema,
  StepIdSchema,
} from "@repo/domain";
import {
  Clock,
  DateTime,
  Deferred,
  Duration,
  Effect,
  Fiber,
  Layer,
  Redacted,
} from "effect";
import { TestClock } from "effect/testing";

import { Automations } from "../automations/automations-port.ts";
import { PublicPagesUrl, PublicUrl } from "../instance/instance-config.ts";
import { Queue } from "../queue/queue.ts";
import { signedTokensLayer } from "../security/signed-tokens.ts";
import { plainTextOf } from "../shared/plain-text.ts";
import { makeClickBurstTracker } from "./tracking-burst.ts";
import {
  makeTrackingRecorderBatchedLayer,
  TrackingRecorder,
} from "./tracking-recorder.ts";
import {
  canaryTrackingUrl,
  injectCanaryLink,
  rewriteLinksForTracking,
  signClickToken,
  TrackingEvents,
  verifyClickToken,
} from "./tracking.ts";
import type { TrackingEventInput } from "./tracking.ts";

const ORG_ID = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02q");
const ORG_B_ID = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02r");
const CAMPAIGN_ID = CampaignIdSchema.make("cmp_01h455vb4pex5vsknk084sn02q");
const CONTACT_ID = ContactIdSchema.make("cnt_01h455vb4pex5vsknk084sn02q");

const CONCURRENT_CONTACT_IDS = [
  ContactIdSchema.make("cnt_01h455vb4pex5vsknk084sn020"),
  ContactIdSchema.make("cnt_01h455vb4pex5vsknk084sn021"),
  ContactIdSchema.make("cnt_01h455vb4pex5vsknk084sn022"),
  ContactIdSchema.make("cnt_01h455vb4pex5vsknk084sn023"),
  ContactIdSchema.make("cnt_01h455vb4pex5vsknk084sn024"),
  ContactIdSchema.make("cnt_01h455vb4pex5vsknk084sn025"),
  ContactIdSchema.make("cnt_01h455vb4pex5vsknk084sn026"),
  ContactIdSchema.make("cnt_01h455vb4pex5vsknk084sn027"),
] as const;

const RUN_ID = AutomationRunIdSchema.make("aur_01h455vb4pex5vsknk084sn02q");
const STEP_ID = StepIdSchema.make("step_send_1");

const CHROME_UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const BASE_TIME = DateTime.makeUnsafe("2026-12-26T10:00:00.000Z");

const atSec = (seconds: number) =>
  DateTime.makeUnsafe(DateTime.toEpochMillis(BASE_TIME) + seconds * 1000);

const TokensLayer = Layer.mergeAll(
  signedTokensLayer(
    Redacted.make("1:BwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwc=")
  ),
  Layer.succeed(PublicUrl, { origin: "https://app.mailquilt.example" }),
  Layer.succeed(PublicPagesUrl, {
    origin: "https://pages.mailquilt.example",
    separateDomain: true,
  })
);

describe("NHI click token metadata, canary links, and burst tracker", () => {
  it.effect(
    "round-trips optional linkIndex and canary metadata while preserving legacy 4-tuple and 5-tuple click tokens",
    () =>
      Effect.gen(function* verifyClickTokenMetadata() {
        const legacyCampaignToken = yield* signClickToken({
          campaignId: CAMPAIGN_ID,
          contactId: CONTACT_ID,
          organizationId: ORG_ID,
          url: "https://example.com/legacy",
        });

        const decodedLegacy = yield* verifyClickToken(legacyCampaignToken);

        assert.deepStrictEqual(decodedLegacy, {
          campaignId: CAMPAIGN_ID,
          contactId: CONTACT_ID,
          organizationId: ORG_ID,
          url: "https://example.com/legacy",
        });

        const indexedToken = yield* signClickToken({
          campaignId: CAMPAIGN_ID,
          contactId: CONTACT_ID,
          linkIndex: 2,
          organizationId: ORG_ID,
          url: "https://example.com/item-2",
        });

        const decodedIndexed = yield* verifyClickToken(indexedToken);

        assert.deepStrictEqual(decodedIndexed, {
          campaignId: CAMPAIGN_ID,
          contactId: CONTACT_ID,
          linkIndex: 2,
          organizationId: ORG_ID,
          url: "https://example.com/item-2",
        });

        const autoCanaryToken = yield* signClickToken({
          automationRunId: RUN_ID,
          automationStepId: STEP_ID,
          canary: true,
          contactId: CONTACT_ID,
          organizationId: ORG_ID,
          url: "https://track.acme.example/",
        });

        const decodedAutoCanary = yield* verifyClickToken(autoCanaryToken);

        assert.deepStrictEqual(decodedAutoCanary, {
          automationRunId: RUN_ID,
          automationStepId: STEP_ID,
          canary: true,
          contactId: CONTACT_ID,
          organizationId: ORG_ID,
          url: "https://track.acme.example/",
        });
      }).pipe(Effect.provide(TokensLayer))
  );

  it.effect(
    "stamps sequential 0-based linkIndex during rewriteLinksForTracking and strips injected canary links from plain text",
    () =>
      Effect.gen(function* verifyRewriteAndCanary() {
        const html =
          '<html><body><p><a href="https://example.com/first">First</a> <a href="https://example.com/second">Second</a> <a href="https://example.com/third">Third</a></p></body></html>';

        const rewritten = yield* rewriteLinksForTracking(html, {
          campaignId: CAMPAIGN_ID,
          contactId: CONTACT_ID,
          organizationId: ORG_ID,
          trackingDomain: "track.acme.example",
        });

        const tokens = [
          ...rewritten.matchAll(/\/t\/c\?token=(?<token>[^"&]+)/gu),
        ].map((match) => match.groups?.token ?? "");

        assert.strictEqual(tokens.length, 3);

        const decoded = yield* Effect.all(
          tokens.map((token) => verifyClickToken(token))
        );

        assert.deepStrictEqual(
          decoded.map((item) => item.linkIndex),
          [0, 1, 2]
        );

        const canaryUrl = yield* canaryTrackingUrl(
          {
            campaignId: CAMPAIGN_ID,
            contactId: CONTACT_ID,
            organizationId: ORG_ID,
          },
          "track.acme.example"
        );

        const withCanary = injectCanaryLink(html, canaryUrl);

        assert.include(withCanary, 'data-mailquilt-canary="true"');
        assert.include(withCanary, 'aria-hidden="true"');
        assert.include(withCanary, 'tabindex="-1"');

        const plain = plainTextOf(withCanary);

        assert.notInclude(plain, "/t/c?token=");
        assert.include(plain, "First");
        assert.include(plain, "Third");
      }).pipe(Effect.provide(TokensLayer))
  );

  it("detects rapid 3-link bursts, sequential DOM order, canary correlation, and resets after the 10-second window", () => {
    const tracker = makeClickBurstTracker();

    const first = tracker.record(
      {
        campaignId: CAMPAIGN_ID,
        contactId: CONTACT_ID,
        linkIndex: 0,
        organizationId: ORG_ID,
        url: "https://example.com/1",
      },
      atSec(10)
    );

    assert.deepStrictEqual(first, {
      canaryCorrelated: false,
      recentDistinctLinkCount: 1,
      sequentialDomOrder: false,
    });

    const second = tracker.record(
      {
        campaignId: CAMPAIGN_ID,
        contactId: CONTACT_ID,
        linkIndex: 1,
        organizationId: ORG_ID,
        url: "https://example.com/2",
      },
      atSec(11)
    );

    assert.strictEqual(second.recentDistinctLinkCount, 2);
    assert.isFalse(second.sequentialDomOrder);

    const third = tracker.record(
      {
        campaignId: CAMPAIGN_ID,
        contactId: CONTACT_ID,
        linkIndex: 2,
        organizationId: ORG_ID,
        url: "https://example.com/3",
      },
      atSec(12)
    );

    assert.deepStrictEqual(third, {
      canaryCorrelated: false,
      recentDistinctLinkCount: 3,
      sequentialDomOrder: true,
    });

    const laterHuman = tracker.record(
      {
        campaignId: CAMPAIGN_ID,
        contactId: CONTACT_ID,
        linkIndex: 0,
        organizationId: ORG_ID,
        url: "https://example.com/1",
      },
      atSec(60)
    );

    assert.deepStrictEqual(laterHuman, {
      canaryCorrelated: false,
      recentDistinctLinkCount: 1,
      sequentialDomOrder: false,
    });
  });

  it.effect(
    "annotates all clicks in a batched multi-link burst before persistence and suppresses link_clicked triggers for non-human clicks",
    () =>
      Effect.gen(function* verifyBatchedLookaheadAndTriggerGating() {
        const observedBatchEvents: TrackingEventInput[] = [];
        const emittedTriggerUrls: string[] = [];

        const trackingLayer = Layer.succeed(TrackingEvents, {
          recordBatch: (events) =>
            Effect.sync(() => {
              observedBatchEvents.push(...events);

              return events.flatMap((event) => {
                if (event.kind !== "click") {
                  return [];
                }

                const isBurst = (event.recentDistinctLinkCount ?? 1) >= 3;

                return [
                  {
                    botReasons: isBurst ? (["rapid_link_burst"] as const) : [],
                    botScore: isBurst ? 60 : 0,
                    classification: isBurst
                      ? ("bot" as const)
                      : ("human" as const),
                    contactId: event.target.contactId,
                    kind: "click" as const,
                    url: event.target.url,
                  },
                ];
              });
            }),
          recordClick: () =>
            Effect.succeed({
              botReasons: [],
              botScore: 0,
              classification: "human" as const,
              recorded: true,
            }),
          recordOpen: () =>
            Effect.succeed({ likelyMachineOpen: false, recorded: true }),
        });

        const automationsLayer = Layer.mock(Automations, {
          activeTriggerKinds: () => Effect.succeed(new Set(["link_clicked"])),
          enrollMatching: (signal) =>
            Effect.sync(() => {
              if (signal.kind === "link_clicked") {
                emittedTriggerUrls.push(signal.url);
              }

              return [];
            }),
        });

        const queueLayer = Layer.mock(Queue, {
          enqueue: () => Effect.void,
        });

        const recorderLayer = makeTrackingRecorderBatchedLayer({
          batchSize: 100,
          flushInterval: Duration.minutes(5),
        }).pipe(
          Layer.provide(
            Layer.mergeAll(trackingLayer, automationsLayer, queueLayer)
          )
        );

        yield* Effect.gen(function* runBatchedSequence() {
          const recorder = yield* TrackingRecorder;

          for (let index = 0; index < 3; index += 1) {
            yield* recorder.recordClick(
              {
                campaignId: CAMPAIGN_ID,
                contactId: CONTACT_ID,
                linkIndex: index,
                organizationId: ORG_ID,
                url: `https://example.com/burst-${index}`,
              },
              { receivedAt: atSec(10 + index) }
            );
          }

          yield* recorder.flush;

          yield* recorder.recordClick(
            {
              campaignId: CAMPAIGN_ID,
              contactId: CONTACT_ID,
              linkIndex: 0,
              organizationId: ORG_ID,
              url: "https://example.com/burst-0",
            },
            { receivedAt: atSec(60) }
          );

          yield* recorder.flush;
        }).pipe(Effect.provide(recorderLayer), Effect.scoped);

        const burstClicks = observedBatchEvents.slice(0, 3);

        assert.strictEqual(burstClicks.length, 3);
        assert.isTrue(
          burstClicks.every(
            (event) =>
              event.kind === "click" &&
              event.recentDistinctLinkCount === 3 &&
              event.sequentialDomOrder === true
          )
        );

        assert.deepStrictEqual(emittedTriggerUrls, [
          "https://example.com/burst-0",
        ]);
      })
  );

  it("scores earlier burst entries before pruning when one batch spans > 10s or > 32 entries", () => {
    const trackerSpanningWindow = makeClickBurstTracker();

    const spanningBatch: readonly TrackingEventInput[] = [
      {
        kind: "click",
        receivedAt: atSec(10),
        signals: { userAgent: CHROME_UA },
        target: {
          campaignId: CAMPAIGN_ID,
          contactId: CONTACT_ID,
          linkIndex: 0,
          organizationId: ORG_ID,
          url: "https://example.com/a",
        },
      },
      {
        kind: "click",
        receivedAt: atSec(11),
        signals: { userAgent: CHROME_UA },
        target: {
          campaignId: CAMPAIGN_ID,
          contactId: CONTACT_ID,
          linkIndex: 1,
          organizationId: ORG_ID,
          url: "https://example.com/b",
        },
      },
      {
        kind: "click",
        receivedAt: atSec(12),
        signals: { userAgent: CHROME_UA },
        target: {
          campaignId: CAMPAIGN_ID,
          contactId: CONTACT_ID,
          linkIndex: 2,
          organizationId: ORG_ID,
          url: "https://example.com/c",
        },
      },
      {
        kind: "click",
        receivedAt: atSec(25),
        signals: { userAgent: CHROME_UA },
        target: {
          campaignId: CAMPAIGN_ID,
          contactId: CONTACT_ID,
          linkIndex: 0,
          organizationId: ORG_ID,
          url: "https://example.com/a",
        },
      },
    ];

    const annotatedSpanning =
      trackerSpanningWindow.annotateBatch(spanningBatch);

    for (const event of annotatedSpanning.slice(0, 3)) {
      assert.strictEqual(event.kind, "click");

      if (event.kind === "click") {
        assert.strictEqual(event.recentDistinctLinkCount, 3);
        assert.isTrue(event.sequentialDomOrder);
        assert.strictEqual(
          classifyClickEvent({
            clickedAt: event.receivedAt,
            recentDistinctLinkCount: event.recentDistinctLinkCount,
            sentAt: BASE_TIME,
            sequentialDomOrder: event.sequentialDomOrder,
            signals: event.signals,
          }).classification,
          "bot"
        );
      }
    }

    const laterEvent = annotatedSpanning.at(3);

    assert.isDefined(laterEvent);
    assert.strictEqual(laterEvent?.kind, "click");

    if (laterEvent?.kind === "click") {
      assert.strictEqual(laterEvent.recentDistinctLinkCount, 1);
      assert.isFalse(laterEvent.sequentialDomOrder);
      assert.strictEqual(
        classifyClickEvent({
          clickedAt: laterEvent.receivedAt,
          recentDistinctLinkCount: laterEvent.recentDistinctLinkCount,
          sentAt: BASE_TIME,
          sequentialDomOrder: laterEvent.sequentialDomOrder,
          signals: laterEvent.signals,
        }).classification,
        "human"
      );
    }

    const trackerLargeBurst = makeClickBurstTracker();

    const fortyLinkBatch: TrackingEventInput[] = Array.from(
      { length: 40 },
      (_, index) => ({
        kind: "click" as const,
        receivedAt: DateTime.makeUnsafe(
          DateTime.toEpochMillis(BASE_TIME) + 10_000 + index * 100
        ),
        signals: { userAgent: CHROME_UA },
        target: {
          campaignId: CAMPAIGN_ID,
          contactId: CONTACT_ID,
          linkIndex: index,
          organizationId: ORG_ID,
          url: `https://example.com/link-${index}`,
        },
      })
    );

    const annotatedForty = trackerLargeBurst.annotateBatch(fortyLinkBatch);

    assert.strictEqual(annotatedForty.length, 40);
    assert.isTrue(
      annotatedForty.every(
        (event) =>
          event.kind === "click" &&
          event.recentDistinctLinkCount === 40 &&
          event.sequentialDomOrder === true &&
          classifyClickEvent({
            clickedAt: event.receivedAt,
            recentDistinctLinkCount: event.recentDistinctLinkCount,
            sentAt: BASE_TIME,
            sequentialDomOrder: event.sequentialDomOrder,
            signals: event.signals,
          }).classification === "bot"
      )
    );
  });

  it.effect(
    "holds unsettled clicks across 250ms production flush ticks so a 3-link normal-UA burst spanning 1.2s is classified entirely as bot while a later human click still fires link_clicked",
    () =>
      Effect.gen(function* verifyCrossTickBurstSettlement() {
        const persistedClicks: {
          readonly classification: "bot" | "human" | "review";
          readonly recentDistinctLinkCount: number;
          readonly url: string;
        }[] = [];

        const emittedTriggerUrls: string[] = [];
        let persistedOpens = 0;

        const trackingLayer = Layer.succeed(TrackingEvents, {
          recordBatch: (events) =>
            Effect.sync(() =>
              events.map((event) => {
                if (event.kind === "open") {
                  persistedOpens += 1;

                  return {
                    contactId: event.target.contactId,
                    kind: "open" as const,
                    likelyMachineOpen: false,
                  };
                }

                const classified = classifyClickEvent({
                  canaryCorrelated: event.canaryCorrelated,
                  clickedAt: event.receivedAt,
                  isCanaryLink: event.target.canary === true,
                  recentDistinctLinkCount: event.recentDistinctLinkCount,
                  sentAt: BASE_TIME,
                  sequentialDomOrder: event.sequentialDomOrder,
                  signals: event.signals,
                });

                persistedClicks.push({
                  classification: classified.classification,
                  recentDistinctLinkCount: event.recentDistinctLinkCount ?? 1,
                  url: event.target.url,
                });

                return {
                  botReasons: classified.botReasons,
                  botScore: classified.botScore,
                  classification: classified.classification,
                  contactId: event.target.contactId,
                  kind: "click" as const,
                  url: event.target.url,
                };
              })
            ),
          recordClick: () =>
            Effect.succeed({
              botReasons: [],
              botScore: 0,
              classification: "human" as const,
              recorded: true,
            }),
          recordOpen: () =>
            Effect.succeed({ likelyMachineOpen: false, recorded: true }),
        });

        const automationsLayer = Layer.mock(Automations, {
          activeTriggerKinds: () => Effect.succeed(new Set(["link_clicked"])),
          enrollMatching: (signal) =>
            Effect.sync(() => {
              if (signal.kind === "link_clicked") {
                emittedTriggerUrls.push(signal.url);
              }

              return [];
            }),
        });

        const queueLayer = Layer.mock(Queue, {
          enqueue: () => Effect.void,
        });

        const recorderLayer = makeTrackingRecorderBatchedLayer({
          batchSize: 100,
          flushInterval: Duration.millis(250),
        }).pipe(
          Layer.provide(
            Layer.mergeAll(trackingLayer, automationsLayer, queueLayer)
          )
        );

        yield* TestClock.setTime(DateTime.toEpochMillis(BASE_TIME));

        yield* Effect.gen(function* runCrossTickSequence() {
          const recorder = yield* TrackingRecorder;

          yield* TestClock.adjust("10 seconds");

          yield* recorder.recordOpen({
            campaignId: CAMPAIGN_ID,
            contactId: CONTACT_ID,
            organizationId: ORG_ID,
          });

          yield* recorder.recordClick(
            {
              campaignId: CAMPAIGN_ID,
              contactId: CONTACT_ID,
              linkIndex: 0,
              organizationId: ORG_ID,
              url: "https://example.com/cross-tick-0",
            },
            { signals: { userAgent: CHROME_UA } }
          );

          yield* TestClock.adjust("600 millis");
          assert.strictEqual(persistedOpens, 1);
          assert.strictEqual(persistedClicks.length, 0);

          yield* recorder.recordClick(
            {
              campaignId: CAMPAIGN_ID,
              contactId: CONTACT_ID,
              linkIndex: 1,
              organizationId: ORG_ID,
              url: "https://example.com/cross-tick-1",
            },
            { signals: { userAgent: CHROME_UA } }
          );

          yield* TestClock.adjust("600 millis");
          assert.strictEqual(persistedClicks.length, 0);

          yield* recorder.recordClick(
            {
              campaignId: CAMPAIGN_ID,
              contactId: CONTACT_ID,
              linkIndex: 2,
              organizationId: ORG_ID,
              url: "https://example.com/cross-tick-2",
            },
            { signals: { userAgent: CHROME_UA } }
          );

          yield* TestClock.adjust("300 millis");
          assert.strictEqual(persistedClicks.length, 3);
          assert.isTrue(
            persistedClicks.every(
              (entry) =>
                entry.classification === "bot" &&
                entry.recentDistinctLinkCount === 3
            )
          );
          assert.deepStrictEqual(emittedTriggerUrls, []);

          yield* TestClock.adjust("13500 millis");

          yield* recorder.recordClick(
            {
              campaignId: CAMPAIGN_ID,
              contactId: CONTACT_ID,
              linkIndex: 0,
              organizationId: ORG_ID,
              url: "https://example.com/cross-tick-0",
            },
            { signals: { userAgent: CHROME_UA } }
          );

          yield* TestClock.adjust("2 seconds");
          assert.strictEqual(persistedClicks.length, 3);

          yield* TestClock.adjust("1250 millis");
          assert.strictEqual(persistedClicks.length, 4);
          assert.strictEqual(persistedClicks[3]?.classification, "human");
          assert.strictEqual(persistedClicks[3]?.recentDistinctLinkCount, 1);
          assert.deepStrictEqual(emittedTriggerUrls, [
            "https://example.com/cross-tick-0",
          ]);

          yield* recorder.recordClick(
            {
              campaignId: CAMPAIGN_ID,
              contactId: CONTACT_ID,
              linkIndex: 1,
              organizationId: ORG_ID,
              url: "https://example.com/shutdown-unsettled",
            },
            { signals: { userAgent: CHROME_UA } }
          );
        }).pipe(Effect.provide(recorderLayer), Effect.scoped);

        assert.strictEqual(persistedClicks.length, 5);
        assert.strictEqual(
          persistedClicks[4]?.url,
          "https://example.com/shutdown-unsettled"
        );
        assert.strictEqual(persistedClicks[4]?.classification, "human");
      })
  );

  it.effect(
    "settles a pending human click at 3s even while continuous full-batch open traffic keeps waking the worker every < 250ms",
    () =>
      Effect.gen(function* verifyPendingClickNotStarvedUnderFullBatches() {
        const persistedClicks: {
          readonly classification: "bot" | "human" | "review";
          readonly url: string;
        }[] = [];

        const emittedTriggerUrls: string[] = [];
        let persistedOpens = 0;

        const trackingLayer = Layer.succeed(TrackingEvents, {
          recordBatch: (events) =>
            Effect.sync(() =>
              events.map((event) => {
                if (event.kind === "open") {
                  persistedOpens += 1;

                  return {
                    contactId: event.target.contactId,
                    kind: "open" as const,
                    likelyMachineOpen: false,
                  };
                }

                const classified = classifyClickEvent({
                  canaryCorrelated: event.canaryCorrelated,
                  clickedAt: event.receivedAt,
                  isCanaryLink: event.target.canary === true,
                  recentDistinctLinkCount: event.recentDistinctLinkCount,
                  sentAt: BASE_TIME,
                  sequentialDomOrder: event.sequentialDomOrder,
                  signals: event.signals,
                });

                persistedClicks.push({
                  classification: classified.classification,
                  url: event.target.url,
                });

                return {
                  botReasons: classified.botReasons,
                  botScore: classified.botScore,
                  classification: classified.classification,
                  contactId: event.target.contactId,
                  kind: "click" as const,
                  url: event.target.url,
                };
              })
            ),
          recordClick: () =>
            Effect.succeed({
              botReasons: [],
              botScore: 0,
              classification: "human" as const,
              recorded: true,
            }),
          recordOpen: () =>
            Effect.succeed({ likelyMachineOpen: false, recorded: true }),
        });

        const automationsLayer = Layer.mock(Automations, {
          activeTriggerKinds: () => Effect.succeed(new Set(["link_clicked"])),
          enrollMatching: (signal) =>
            Effect.sync(() => {
              if (signal.kind === "link_clicked") {
                emittedTriggerUrls.push(signal.url);
              }

              return [];
            }),
        });

        const queueLayer = Layer.mock(Queue, {
          enqueue: () => Effect.void,
        });

        const batchSize = 4;

        const recorderLayer = makeTrackingRecorderBatchedLayer({
          batchSize,
          flushInterval: Duration.millis(250),
        }).pipe(
          Layer.provide(
            Layer.mergeAll(trackingLayer, automationsLayer, queueLayer)
          )
        );

        yield* TestClock.setTime(DateTime.toEpochMillis(BASE_TIME));

        yield* Effect.gen(function* runSustainedFullBatchTraffic() {
          const recorder = yield* TrackingRecorder;

          yield* TestClock.adjust("10 seconds");

          yield* recorder.recordClick(
            {
              campaignId: CAMPAIGN_ID,
              contactId: CONTACT_ID,
              linkIndex: 0,
              organizationId: ORG_ID,
              url: "https://example.com/sustained-human",
            },
            { signals: { userAgent: CHROME_UA } }
          );

          for (let wave = 0; wave < 25; wave += 1) {
            for (let openIndex = 0; openIndex < batchSize; openIndex += 1) {
              yield* recorder.recordOpen({
                campaignId: CAMPAIGN_ID,
                contactId: CONTACT_ID,
                organizationId: ORG_ID,
              });
            }

            yield* TestClock.adjust("100 millis");
          }

          assert.strictEqual(persistedOpens, 25 * batchSize);
          assert.strictEqual(persistedClicks.length, 0);

          for (let wave = 0; wave < 10; wave += 1) {
            for (let openIndex = 0; openIndex < batchSize; openIndex += 1) {
              yield* recorder.recordOpen({
                campaignId: CAMPAIGN_ID,
                contactId: CONTACT_ID,
                organizationId: ORG_ID,
              });
            }

            yield* TestClock.adjust("100 millis");
          }

          assert.strictEqual(persistedOpens, 35 * batchSize);
          assert.strictEqual(persistedClicks.length, 1);
          assert.strictEqual(
            persistedClicks[0]?.url,
            "https://example.com/sustained-human"
          );
          assert.strictEqual(persistedClicks[0]?.classification, "human");
          assert.deepStrictEqual(emittedTriggerUrls, [
            "https://example.com/sustained-human",
          ]);
        }).pipe(Effect.provide(recorderLayer), Effect.scoped);
      })
  );

  it.effect(
    "preserves exact per-Organization buffer counts and maxBufferSize under concurrent enqueue interleaving and interruption",
    () =>
      Effect.gen(function* verifyConcurrentEnqueueCapacityAndCounts() {
        const persistedBatchSizes: number[] = [];
        const persistedEvents: TrackingEventInput[] = [];

        const trackingLayer = Layer.succeed(TrackingEvents, {
          recordBatch: (events) =>
            Effect.sync(() => {
              persistedBatchSizes.push(events.length);
              persistedEvents.push(...events);

              return [];
            }),
          recordClick: () =>
            Effect.succeed({
              botReasons: [],
              botScore: 0,
              classification: "human" as const,
              recorded: true,
            }),
          recordOpen: () =>
            Effect.succeed({ likelyMachineOpen: false, recorded: true }),
        });

        const baseClock = yield* Clock.Clock;
        let pauseNextClockRead: Deferred.Deferred<undefined> | null = null;
        let clockReadStarted: Deferred.Deferred<undefined> | null = null;

        const yieldingClock: Clock.Clock = {
          currentTimeMillis: Effect.gen(function* readClockWithYield() {
            const started = clockReadStarted;
            const gate = pauseNextClockRead;

            if (started !== null && gate !== null) {
              clockReadStarted = null;
              pauseNextClockRead = null;
              yield* Deferred.succeed(started, undefined);
              yield* Deferred.await(gate);
            } else {
              yield* Effect.yieldNow;
            }

            return yield* baseClock.currentTimeMillis;
          }),
          currentTimeMillisUnsafe: () => baseClock.currentTimeMillisUnsafe(),
          currentTimeNanos: baseClock.currentTimeNanos,
          currentTimeNanosUnsafe: () => baseClock.currentTimeNanosUnsafe(),
          monotonicTimeNanos: baseClock.monotonicTimeNanos,
          monotonicTimeNanosUnsafe: () => baseClock.monotonicTimeNanosUnsafe(),
          sleep: (duration) => baseClock.sleep(duration),
        };

        const maxBufferSize = 4;
        const maxOrgBufferSize = 3;

        const recorderLayer = makeTrackingRecorderBatchedLayer({
          batchSize: 100,
          flushInterval: Duration.minutes(5),
          maxBufferSize,
          maxOrgBufferSize,
        }).pipe(Layer.provide(trackingLayer));

        yield* TestClock.setTime(DateTime.toEpochMillis(BASE_TIME));

        yield* Effect.gen(function* runConcurrentCapacityChecks() {
          const recorder = yield* TrackingRecorder;

          yield* Effect.all(
            CONCURRENT_CONTACT_IDS.map((contactId, index) =>
              recorder.recordClick(
                {
                  campaignId: CAMPAIGN_ID,
                  contactId,
                  linkIndex: 0,
                  organizationId: index < 4 ? ORG_ID : ORG_B_ID,
                  url: `https://example.com/concurrent-${index}`,
                },
                {
                  receivedAt: atSec(10),
                  signals: { userAgent: CHROME_UA },
                }
              )
            ),
            { concurrency: "unbounded" }
          );

          yield* recorder.flush;

          assert.isAtMost(persistedEvents.length, maxBufferSize);
          assert.strictEqual(persistedEvents.length, maxBufferSize);

          const orgACount = persistedEvents.filter(
            (event) => event.target.organizationId === ORG_ID
          ).length;

          const orgBCount = persistedEvents.filter(
            (event) => event.target.organizationId === ORG_B_ID
          ).length;

          assert.isAtMost(orgACount, maxOrgBufferSize);
          assert.isAtMost(orgBCount, maxOrgBufferSize);

          for (const orgId of [ORG_ID, ORG_B_ID]) {
            persistedEvents.length = 0;

            for (let index = 0; index < maxOrgBufferSize; index += 1) {
              yield* recorder.recordOpen(
                {
                  campaignId: CAMPAIGN_ID,
                  contactId: CONCURRENT_CONTACT_IDS[index] ?? CONTACT_ID,
                  organizationId: orgId,
                },
                { receivedAt: atSec(15) }
              );
            }

            yield* recorder.flush;

            assert.strictEqual(persistedEvents.length, maxOrgBufferSize);
          }

          persistedEvents.length = 0;

          for (let index = 0; index < maxOrgBufferSize; index += 1) {
            const started = yield* Deferred.make<undefined>();
            const gate = yield* Deferred.make<undefined>();

            clockReadStarted = started;
            pauseNextClockRead = gate;

            const fiber = yield* Effect.forkChild(
              recorder.recordClick(
                {
                  campaignId: CAMPAIGN_ID,
                  contactId: CONCURRENT_CONTACT_IDS[index] ?? CONTACT_ID,
                  linkIndex: 0,
                  organizationId: ORG_ID,
                  url: `https://example.com/interrupted-${index}`,
                },
                {
                  receivedAt: atSec(20),
                  signals: { userAgent: CHROME_UA },
                }
              )
            );

            yield* Deferred.await(started);
            yield* Fiber.interrupt(fiber);
          }

          for (let index = 0; index < maxOrgBufferSize; index += 1) {
            yield* recorder.recordOpen(
              {
                campaignId: CAMPAIGN_ID,
                contactId: CONCURRENT_CONTACT_IDS[index] ?? CONTACT_ID,
                organizationId: ORG_ID,
              },
              { receivedAt: atSec(30) }
            );
          }

          yield* recorder.flush;

          assert.strictEqual(persistedEvents.length, maxOrgBufferSize);
          assert.isTrue(
            persistedEvents.every(
              (event) =>
                event.kind === "open" && event.target.organizationId === ORG_ID
            )
          );
        }).pipe(
          Effect.provide(recorderLayer),
          Effect.provideService(Clock.Clock, yieldingClock),
          Effect.scoped
        );

        assert.isAbove(persistedBatchSizes.length, 0);
      })
  );
});
