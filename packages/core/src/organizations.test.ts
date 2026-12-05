import { assert, describe, it } from "@effect/vitest";
import { OrganizationIdSchema, UserIdSchema } from "@repo/domain";
import { DateTime, Effect, Layer, Option } from "effect";

import { CurrentOrganization } from "./current-organization.ts";
import { CurrentUser } from "./current-user.ts";
import { deleteOrganization, Organizations } from "./organizations.ts";
import { Storage } from "./storage.ts";
import { SystemMailer } from "./system-mailer.ts";

const ORG_ID = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02q");
const USER_ID = UserIdSchema.make("usr_1");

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
});
