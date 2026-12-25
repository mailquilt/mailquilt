import { assert, describe, it } from "@effect/vitest";
import {
  DEFAULT_ADDRESS_CHECK_SETTINGS,
  ListIdSchema,
  StepIdSchema,
  TagIdSchema,
} from "@repo/domain";
import type { SendingDomainCheck, TrackingDomainCheck } from "@repo/domain";
import { DateTime, Effect } from "effect";

import {
  decodeAutomationDefinition,
  decodeAutomationSteps,
  decodeAutomationTrigger,
  decodeAutomationTriggerContext,
  encodeAutomationDefinitionJson,
  encodeAutomationStepsJson,
} from "./automations/shared.ts";
import { decodeMapping } from "./incoming-webhooks.ts";
import {
  decodeAddressCheckSettings,
  decodeTrackingDomainCheck,
  encodeTrackingDomainCheck,
} from "./organizations.ts";
import {
  decodeStoredSesAccountJson,
  encodeAccount,
} from "./provider-connections.ts";
import { decodeDefinition } from "./segments.ts";
import {
  decodeSendingDomainCheckJson,
  encodeCheck,
} from "./sending-domains.ts";

const LIST_ID = ListIdSchema.make("lst_01h455vb4pex5vsknk084sn02q");
const TAG_ID = TagIdSchema.make("tag_01h455vb4pex5vsknk084sn02q");
const TIMESTAMP = DateTime.makeUnsafe("2026-12-30T12:00:00.000Z");

const parseJson = (serialized: string) => {
  const parsed: unknown = JSON.parse(serialized);

  return parsed;
};

describe("Postgres JSONB repository codecs", () => {
  it.effect(
    "round-trips Automation definitions, steps, triggers, and trigger context containing wait-until timestamps",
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

        const repoDefJson = yield* encodeAutomationDefinitionJson(definition);

        const repoStepsJson = yield* encodeAutomationStepsJson(
          definition.steps
        );

        const repoWireDef = parseJson(JSON.stringify(repoDefJson));
        const repoWireSteps = parseJson(JSON.stringify(repoStepsJson));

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

        assert.deepStrictEqual(yield* decodeAutomationTrigger(triggerWire), {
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

        assert.deepStrictEqual(
          yield* decodeAutomationTriggerContext(contextWire),
          {
            eventName: "signed_up",
            eventProperties: { plan: "pro", seats: 3 },
            kind: "event_recorded",
          }
        );
      })
  );

  it.effect(
    "round-trips StoredSesAccountJson with a non-null snsConfirmedAt timestamp",
    () =>
      Effect.gen(function* sesAccountJsonbRoundTrip() {
        const account = {
          authMode: "access-key" as const,
          configurationSetName: "mailquilt-events",
          region: "us-east-1",
          roleArn: null,
          snsConfirmedAt: TIMESTAMP,
        };

        const encoded = yield* encodeAccount(account);
        const wire = parseJson(JSON.stringify(encoded));
        const decoded = yield* decodeStoredSesAccountJson(wire);

        assert.deepStrictEqual(decoded, account);

        const legacyWire = parseJson(JSON.stringify({ region: "eu-west-1" }));
        const decodedLegacy = yield* decodeStoredSesAccountJson(legacyWire);

        assert.deepStrictEqual(decodedLegacy, {
          authMode: "access-key",
          configurationSetName: null,
          region: "eu-west-1",
          roleArn: null,
          snsConfirmedAt: null,
        });
      })
  );

  it.effect(
    "round-trips SendingDomainCheck and TrackingDomainCheck via real repository codecs",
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

        const encodedSending = yield* encodeCheck(sendingCheck);
        const sendingWire = parseJson(JSON.stringify(encodedSending));
        const decodedSending = yield* decodeSendingDomainCheckJson(sendingWire);

        assert.deepStrictEqual(decodedSending, sendingCheck);

        const trackingCheck = {
          checkedAt: TIMESTAMP,
          cnameTarget: "track.mailquilt.example",
          dnsHost: "cloudflare",
          dnsZoneApex: "example.com",
          foundTargets: ["track.mailquilt.example"],
          problem: null,
          status: "verified",
        } satisfies typeof TrackingDomainCheck.Type;

        const encodedTracking = yield* encodeTrackingDomainCheck(trackingCheck);
        const trackingWire = parseJson(JSON.stringify(encodedTracking));
        const decodedTracking = yield* decodeTrackingDomainCheck(trackingWire);

        assert.deepStrictEqual(decodedTracking, trackingCheck);
      })
  );

  it.effect(
    "decodes segments.definition, incoming_webhooks.mapping, and organizations.address_check_settings via real repository codecs",
    () =>
      Effect.gen(function* otherJsonbCodecsRoundTrip() {
        const segmentWire = parseJson(
          JSON.stringify({
            match: "all",
            rules: [
              {
                kind: "list_subscription",
                listId: LIST_ID,
                operator: "subscribed",
              },
            ],
          })
        );

        const decodedSegment = yield* decodeDefinition(segmentWire);

        assert.deepStrictEqual(decodedSegment, {
          match: "all",
          rules: [
            {
              kind: "list_subscription",
              listId: LIST_ID,
              operator: "subscribed",
            },
          ],
        });

        const mappingWire = parseJson(
          JSON.stringify({
            customFields: { plan: "data.plan" },
            dynamicTagPath: "data.tag",
            emailPath: "data.email",
            event: {
              name: "order_placed",
              properties: { amount: "data.amount" },
            },
            listId: LIST_ID,
            tagIds: [TAG_ID],
          })
        );

        const decodedMapping = yield* decodeMapping(mappingWire);

        assert.deepStrictEqual(decodedMapping, {
          customFields: { plan: "data.plan" },
          dynamicTagPath: "data.tag",
          emailPath: "data.email",
          event: {
            name: "order_placed",
            properties: { amount: "data.amount" },
          },
          listId: LIST_ID,
          tagIds: [TAG_ID],
        });

        const settingsWire = parseJson(
          JSON.stringify(DEFAULT_ADDRESS_CHECK_SETTINGS)
        );

        const decodedSettings = yield* decodeAddressCheckSettings(settingsWire);

        assert.deepStrictEqual(decodedSettings, DEFAULT_ADDRESS_CHECK_SETTINGS);
      })
  );
});
