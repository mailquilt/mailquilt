import { DeliveryEventPartitions } from "@repo/core";
import { Layer } from "effect";

import { makeMonthlyPartitionsService } from "./monthly-partitions.ts";

/**
 * Makes and drops delivery events' monthly partitions, guarding creation with
 * `to_regclass()` and using non-blocking `DETACH PARTITION ... CONCURRENTLY`
 * followed by `DROP TABLE IF EXISTS` under a bounded `lock_timeout`.
 */
export const deliveryEventPartitionsLayer = (options?: {
  readonly lockTimeout?: string;
}) =>
  Layer.effect(
    DeliveryEventPartitions,
    makeMonthlyPartitionsService(
      {
        advisoryLockKey: "create_delivery_event_partitions",
        createFunction: "create_delivery_event_partitions",
        parentTable: "delivery_events",
        partitionPrefix: "delivery_events_",
      },
      options
    )
  );

/** Makes and drops delivery events' monthly partitions with the default 5s lock timeout. */
export const DeliveryEventPartitionsLive = deliveryEventPartitionsLayer();
