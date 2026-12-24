import { assert, describe, it } from "@effect/vitest";
import { OrganizationIdSchema, UserIdSchema } from "@repo/domain";
import {
  DateTime,
  Duration,
  Effect,
  Fiber,
  Layer,
  Logger,
  Option,
} from "effect";
import { TestClock } from "effect/testing";

import { CurrentUser } from "../account/current-user.ts";
import { StorageError } from "../images/storage-error.ts";
import { Storage } from "../images/storage.ts";
import { SystemMailer } from "../instance/system-mailer.ts";
import { CurrentOrganization } from "./current-organization.ts";
import { deleteOrganization, Organizations } from "./organizations.ts";

const ORG_ID = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02q");
const USER_ID = UserIdSchema.make("usr_1");

const EXPECTED_IMAGE_DELETE_CONCURRENCY = 8;

describe("deleteOrganization ordering and atomic image key cleanup", () => {
  it.effect(
    "sends owner security alert emails before deleting S3 objects returned by organizations.remove",
    () =>
      Effect.gen(function* testDeleteOrder() {
        const events: string[] = [];
        const now = yield* DateTime.now;

        const ports = Layer.mergeAll(
          Layer.succeed(CurrentOrganization, { id: ORG_ID }),
          Layer.succeed(CurrentUser, {
            email: "owner@example.com",
            id: USER_ID,
            ipAddress: Option.none(),
            signedInAt: now,
          }),
          Layer.mock(Organizations, {
            remove: Effect.sync(() => {
              events.push("db:remove");

              return {
                imageKeys: [
                  `organizations/${ORG_ID}/images/img_1`,
                  `organizations/${ORG_ID}/images/img_2`,
                ],
                organizationName: "Acme",
                ownerEmails: ["owner@example.com", "co-owner@example.com"],
              };
            }),
          }),
          Layer.succeed(SystemMailer, {
            send: (email) =>
              Effect.sync(() => {
                events.push(`alert:${email.to}`);
              }),
          }),
          Layer.succeed(Storage, {
            configured: true,
            delete: (key) =>
              Effect.sync(() => {
                events.push(`storage:delete:${key}`);
              }),
            get: () => Effect.die("unused"),
            put: () => Effect.die("unused"),
          })
        );

        yield* deleteOrganization.pipe(Effect.provide(ports));

        assert.deepStrictEqual(events, [
          "db:remove",
          "alert:owner@example.com",
          "alert:co-owner@example.com",
          `storage:delete:organizations/${ORG_ID}/images/img_1`,
          `storage:delete:organizations/${ORG_ID}/images/img_2`,
        ]);
      })
  );

  it.effect(
    "deletes Organization images with bounded concurrency rather than sequentially or unboundedly",
    () =>
      Effect.gen(function* testBoundedConcurrency() {
        const now = yield* DateTime.now;

        const imageKeys = Array.from(
          { length: 20 },
          (_, index) => `organizations/${ORG_ID}/images/img_${index + 1}`
        );

        const deletedKeys: string[] = [];
        let inFlight = 0;
        let maxInFlight = 0;

        const ports = Layer.mergeAll(
          Layer.succeed(CurrentOrganization, { id: ORG_ID }),
          Layer.succeed(CurrentUser, {
            email: "owner@example.com",
            id: USER_ID,
            ipAddress: Option.none(),
            signedInAt: now,
          }),
          Layer.mock(Organizations, {
            remove: Effect.succeed({
              imageKeys,
              organizationName: "Acme",
              ownerEmails: [],
            }),
          }),
          Layer.succeed(SystemMailer, {
            send: () => Effect.void,
          }),
          Layer.succeed(Storage, {
            configured: true,
            delete: (key) =>
              Effect.gen(function* deleteKeyWithDelay() {
                inFlight += 1;

                if (inFlight > maxInFlight) {
                  maxInFlight = inFlight;
                }

                yield* Effect.sleep(Duration.millis(10));
                deletedKeys.push(key);
              }).pipe(
                Effect.ensuring(
                  Effect.sync(() => {
                    inFlight -= 1;
                  })
                )
              ),
            get: () => Effect.die("unused"),
            put: () => Effect.die("unused"),
          })
        );

        const deleteFiber = yield* deleteOrganization.pipe(
          Effect.provide(ports),
          Effect.forkChild
        );

        for (const _key of imageKeys) {
          yield* TestClock.adjust(Duration.millis(10));
        }

        yield* Fiber.join(deleteFiber);

        assert.strictEqual(maxInFlight, EXPECTED_IMAGE_DELETE_CONCURRENCY);
        assert.strictEqual(inFlight, 0);
        assert.deepStrictEqual(deletedKeys.toSorted(), imageKeys.toSorted());
      })
  );

  it.effect(
    "logs warnings and continues deleting remaining Organization images when individual storage deletes fail",
    () =>
      Effect.gen(function* testBestEffortConcurrencyErrors() {
        const now = yield* DateTime.now;

        const imageKeys = Array.from(
          { length: 12 },
          (_, index) => `organizations/${ORG_ID}/images/img_${index + 1}`
        );

        const failingKeys = new Set([imageKeys[1], imageKeys[8]]);
        const deletedKeys: string[] = [];
        const logLines: string[] = [];

        const logger = Logger.formatJson.pipe(
          Logger.map((line) => logLines.push(line))
        );

        const ports = Layer.mergeAll(
          Layer.succeed(CurrentOrganization, { id: ORG_ID }),
          Layer.succeed(CurrentUser, {
            email: "owner@example.com",
            id: USER_ID,
            ipAddress: Option.none(),
            signedInAt: now,
          }),
          Layer.mock(Organizations, {
            remove: Effect.succeed({
              imageKeys,
              organizationName: "Acme",
              ownerEmails: [],
            }),
          }),
          Layer.succeed(SystemMailer, {
            send: () => Effect.void,
          }),
          Layer.succeed(Storage, {
            configured: true,
            delete: (key) =>
              failingKeys.has(key)
                ? Effect.fail(
                    new StorageError({
                      detail: "S3 503 SlowDown",
                      reason: "unavailable",
                    })
                  )
                : Effect.sync(() => {
                    deletedKeys.push(key);
                  }),
            get: () => Effect.die("unused"),
            put: () => Effect.die("unused"),
          }),
          Logger.layer([logger])
        );

        yield* deleteOrganization.pipe(Effect.provide(ports));

        assert.deepStrictEqual(
          deletedKeys.toSorted(),
          imageKeys.filter((key) => !failingKeys.has(key)).toSorted()
        );

        const warnings = logLines.filter((line) =>
          line.includes("Failed to delete organization image from storage")
        );

        assert.lengthOf(warnings, 2);
      })
  );
});
