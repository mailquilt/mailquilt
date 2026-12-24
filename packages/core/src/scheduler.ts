import { Context } from "effect";
import type { DateTime, Effect } from "effect";

import type { QueueMessage } from "./queue.ts";

/** One queue message paired with the UTC time it should become eligible for delivery. */
export interface ScheduledQueueMessage {
  readonly at: DateTime.Utc;
  readonly message: QueueMessage;
}

/**
 * Port: hands a message to the runtime's queue to be delivered, as `Queue`
 * delivers it, once `at` has come, as a pg-boss job with `startAfter`
 * (ADR 0017, ADR 0022). Like `enqueue`, it joins the database transaction it
 * runs in. It can't be taken back, so the message's handler checks it's still
 * wanted.
 */
export class Scheduler extends Context.Service<
  Scheduler,
  {
    readonly schedule: (
      message: QueueMessage,
      at: DateTime.Utc
    ) => Effect.Effect<void>;
    readonly scheduleMany?: (
      entries: readonly ScheduledQueueMessage[]
    ) => Effect.Effect<void>;
  }
>()("@repo/core/Scheduler") {}
