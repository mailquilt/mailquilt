import { assert, describe, it } from "@effect/vitest";
import {
  CampaignIdSchema,
  ContactIdSchema,
  OrganizationIdSchema,
} from "@repo/domain";
import { DateTime, Duration, Effect, Layer } from "effect";

import {
  makeTrackingRecorderBatchedLayer,
  TrackingRecorder,
} from "./tracking-recorder.ts";
import { TrackingEvents } from "./tracking.ts";

const ORG_A = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02q");
const ORG_B = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02r");
const CAMP_A = CampaignIdSchema.make("cmp_01h455vb4pex5vsknk084sn02q");
const CAMP_B = CampaignIdSchema.make("cmp_01h455vb4pex5vsknk084sn02r");
const CONTACT_A = ContactIdSchema.make("cnt_01h455vb4pex5vsknk084sn02q");
const CONTACT_B = ContactIdSchema.make("cnt_01h455vb4pex5vsknk084sn02r");
const NOW = DateTime.makeUnsafe("2026-12-25T06:00:00.000Z");

describe("makeTrackingRecorderBatchedLayer tenant isolation", () => {
  it.effect(
    "prevents one Organization flooding the buffer from evicting another Organization's events",
    () =>
      Effect.gen(function* verifyPerOrgBufferQuota() {
        const persisted: {
          readonly organizationId: string;
          readonly contactId: string;
        }[] = [];

        const trackingLayer = Layer.succeed(TrackingEvents, {
          recordBatch: (events) =>
            Effect.sync(() => {
              for (const event of events) {
                persisted.push({
                  contactId: event.target.contactId,
                  organizationId: event.target.organizationId,
                });
              }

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

        const recorderLayer = makeTrackingRecorderBatchedLayer({
          batchSize: 100,
          flushInterval: Duration.minutes(5),
          maxBufferSize: 8,
          maxOrgBufferSize: 2,
        }).pipe(Layer.provide(trackingLayer));

        yield* Effect.gen(function* runFlood() {
          const recorder = yield* TrackingRecorder;

          yield* recorder.recordOpen(
            {
              campaignId: CAMP_B,
              contactId: CONTACT_B,
              organizationId: ORG_B,
            },
            { receivedAt: NOW }
          );

          for (let index = 0; index < 10; index += 1) {
            yield* recorder.recordOpen(
              {
                campaignId: CAMP_A,
                contactId: CONTACT_A,
                organizationId: ORG_A,
              },
              { receivedAt: NOW }
            );
          }

          yield* recorder.flush;
        }).pipe(Effect.provide(recorderLayer), Effect.scoped);

        const orgBEvents = persisted.filter(
          (entry) => entry.organizationId === ORG_B
        );

        const orgAEvents = persisted.filter(
          (entry) => entry.organizationId === ORG_A
        );

        assert.strictEqual(orgBEvents.length, 1);
        assert.strictEqual(orgAEvents.length, 2);
      })
  );
});
