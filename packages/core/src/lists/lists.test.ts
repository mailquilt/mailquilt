import { assert, describe, it } from "@effect/vitest";
import {
  ContactIdSchema,
  ListIdSchema,
  OrganizationIdSchema,
  OrganizationSuspended,
} from "@repo/domain";
import { Effect, Layer } from "effect";

import { CurrentOrganization } from "../organizations/current-organization.ts";
import { Organizations } from "../organizations/organizations.ts";
import { Queue } from "../queue/queue.ts";
import { Lists, resendListConfirmation } from "./lists.ts";

const ORG_ID = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02q");
const LIST_ID = ListIdSchema.make("lst_01h455vb4pex5vsknk084sn02q");
const CONTACT_ID = ContactIdSchema.make("cnt_01h455vb4pex5vsknk084sn02q");

describe(resendListConfirmation, () => {
  it.effect(
    "refuses to resend a confirmation email when the Organization is suspended",
    () =>
      Effect.gen(function* refuseSuspendedResend() {
        let enqueued = 0;
        let repositoryCalls = 0;

        const error = yield* resendListConfirmation(LIST_ID, CONTACT_ID).pipe(
          Effect.provide(
            Layer.mergeAll(
              Layer.succeed(CurrentOrganization, { id: ORG_ID }),
              Layer.mock(Organizations, {
                isSuspended: Effect.succeed(true),
              }),
              Layer.mock(Lists, {
                resendConfirmation: (_listId, _contactId, onPending) => {
                  repositoryCalls += 1;

                  return onPending();
                },
              }),
              Layer.succeed(Queue, {
                enqueue: (messages) =>
                  Effect.sync(() => {
                    enqueued += messages.length;
                  }),
              })
            )
          ),
          Effect.flip
        );

        assert.instanceOf(error, OrganizationSuspended);
        assert.strictEqual(repositoryCalls, 0);
        assert.strictEqual(enqueued, 0);
      })
  );
});
