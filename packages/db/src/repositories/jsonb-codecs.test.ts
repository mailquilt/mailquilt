import { assert, describe, it } from "@effect/vitest";
import {
  AutomationDefinitionSchema,
  ListIdSchema,
  SendingDomainCheck,
  StepIdSchema,
  TagIdSchema,
  TrackingDomainCheck,
} from "@repo/domain";
import { DateTime, Effect, Schema } from "effect";

import {
  decodeAutomationDefinition,
  decodeAutomationSteps,
  decodeAutomationTrigger,
  decodeAutomationTriggerContext,
  encodeAutomationDefinitionJson,
  encodeAutomationStepsJson,
} from "./automations/shared.ts";
import { decodeSendingDomainCheckJson } from "./sending-domains.ts";

const LIST_ID = ListIdSchema.make("lst_01h455vb4pex5vsknk084sn02q");
const TAG_ID = TagIdSchema.make("tag_01h455vb4pex5vsknk084sn02q");
const TIMESTAMP = DateTime.makeUnsafe("2026-12-30T12:00:00.000Z");

const encodeAutomationDefinition = Schema.encodeSync(
  Schema.toCodecJson(AutomationDefinitionSchema)
);

const encodeAutomationSteps = Schema.encodeSync(
  Schema.toCodecJson(AutomationDefinitionSchema.fields.steps)
);

const encodeSendingDomainCheck = Schema.encodeSync(
  Schema.toCodecJson(SendingDomainCheck)
);

const encodeTrackingDomainCheck = Schema.encodeSync(
  Schema.toCodecJson(TrackingDomainCheck)
);

const decodeTrackingDomainCheck = Schema.decodeUnknownSync(
  Schema.toCodecJson(TrackingDomainCheck)
);

const parseJson = (serialized: string) => {
  const parsed: unknown = JSON.parse(serialized);

  return parsed;
};

describe("Postgres JSONB schema round-trips", () => {
  it.effect(
    "round-trips Automation definitions and steps containing wait-until timestamps",
    () =>
      Effect.gen(function* automationJsonbRoundTrip() {
        const definition = {
          entryStepId: StepIdSchema.make("wait_until_1"),
          steps: [
            {
              id: StepIdSchema.make("wait_until_1"),
              kind: "wait" as const,
              nextStepId: StepIdSchema.make("send_1"),
              schedule: {
                kind: "until" as const,
                until: TIMESTAMP,
              },
            },
            {
              document: null,
              fromEmail: "news@example.com",
              fromName: "Acme",
              html: "<p>Hello</p>",
              id: StepIdSchema.make("send_1"),
              kind: "send" as const,
              nextStepId: null,
              providerConnectionId: null,
              replyTo: null,
              subject: "Welcome",
              text: null,
              trackClicks: false,
              trackOpens: false,
            },
          ],
          trigger: {
            kind: "list_joined" as const,
            listId: LIST_ID,
            reEntry: "once" as const,
          },
        };

        const encodedDef = encodeAutomationDefinition(definition);
        const wireDef = parseJson(JSON.stringify(encodedDef));

        const wireSteps = parseJson(
          JSON.stringify(encodeAutomationSteps(definition.steps))
        );

        const repoDefJson = yield* encodeAutomationDefinitionJson(definition);

        const repoStepsJson = yield* encodeAutomationStepsJson(
          definition.steps
        );

        const repoWireDef = parseJson(JSON.stringify(repoDefJson));

        const repoWireSteps = parseJson(JSON.stringify(repoStepsJson));

        const decodedDef = yield* decodeAutomationDefinition(wireDef);
        const decodedSteps = yield* decodeAutomationSteps(wireSteps);

        assert.deepStrictEqual(decodedDef, definition);
        assert.deepStrictEqual(decodedSteps, definition.steps);
        assert.deepStrictEqual(
          yield* decodeAutomationDefinition(repoWireDef),
          definition
        );
        assert.deepStrictEqual(
          yield* decodeAutomationSteps(repoWireSteps),
          definition.steps
        );

        const triggerWire = parseJson(
          JSON.stringify({
            kind: "tag_added",
            reEntry: "when_not_active",
            tagId: TAG_ID,
          })
        );

        const decodedTrigger = yield* decodeAutomationTrigger(triggerWire);

        assert.deepStrictEqual(decodedTrigger, {
          kind: "tag_added",
          reEntry: "when_not_active",
          tagId: TAG_ID,
        });

        const contextWire = parseJson(
          JSON.stringify({
            eventName: "signed_up",
            eventProperties: { plan: "pro", seats: 3 },
            kind: "event_recorded",
          })
        );

        const decodedContext =
          yield* decodeAutomationTriggerContext(contextWire);

        assert.deepStrictEqual(decodedContext, {
          eventName: "signed_up",
          eventProperties: { plan: "pro", seats: 3 },
          kind: "event_recorded",
        });
      })
  );

  it.effect(
    "round-trips SendingDomainCheck and TrackingDomainCheck JSONB payloads",
    () =>
      Effect.gen(function* domainCheckJsonbRoundTrip() {
        const sendingCheck = {
          checkedAt: TIMESTAMP,
          dkim: [
            {
              name: "s1._domainkey.example.com",
              problem: null,
              selector: "s1",
              status: "pass",
            },
          ],
          dmarc: {
            name: "_dmarc.example.com",
            policy: "reject",
            problem: null,
            record: "v=DMARC1; p=reject",
            status: "pass",
          },
          dnsHost: "cloudflare",
          dnsZoneApex: "example.com",
          returnPath: null,
          spf: {
            name: "example.com",
            problem: null,
            record: "v=spf1 -all",
            status: "pass",
          },
          status: "ready",
        } satisfies typeof SendingDomainCheck.Type;

        const sendingWire = parseJson(
          JSON.stringify(encodeSendingDomainCheck(sendingCheck))
        );

        const decodedSending = yield* decodeSendingDomainCheckJson(sendingWire);

        assert.deepStrictEqual(decodedSending, sendingCheck);

        const trackingCheck = {
          checkedAt: TIMESTAMP,
          cnameTarget: "track.mailquilt.example",
          dnsHost: "cloudflare" as const,
          dnsZoneApex: "example.com",
          foundTargets: ["track.mailquilt.example"],
          problem: null,
          status: "verified" as const,
        };

        const trackingWire = parseJson(
          JSON.stringify(encodeTrackingDomainCheck(trackingCheck))
        );

        const decodedTracking = decodeTrackingDomainCheck(trackingWire);

        assert.deepStrictEqual(decodedTracking, trackingCheck);
      })
  );
});
