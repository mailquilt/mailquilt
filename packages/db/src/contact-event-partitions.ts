import { ContactEventPartitions } from "@repo/core";
import { Layer } from "effect";

import { makeMonthlyPartitionsService } from "./monthly-partitions.ts";

/**
 * Makes and drops Contact Events' monthly partitions, guarding creation with
 * `to_regclass()` and using non-blocking `DETACH PARTITION ... CONCURRENTLY`
 * followed by `DROP TABLE IF EXISTS` under a bounded `lock_timeout`.
 */
export const contactEventPartitionsLayer = (options?: {
  readonly lockTimeout?: string;
}) =>
  Layer.effect(
    ContactEventPartitions,
    makeMonthlyPartitionsService(
      {
        advisoryLockKey: "create_contact_event_partitions",
        createFunction: "create_contact_event_partitions",
        parentTable: "contact_events",
        partitionPrefix: "contact_events_",
      },
      options
    )
  );

/** Makes and drops Contact Events' monthly partitions with the default 5s lock timeout. */
export const ContactEventPartitionsLive = contactEventPartitionsLayer();
