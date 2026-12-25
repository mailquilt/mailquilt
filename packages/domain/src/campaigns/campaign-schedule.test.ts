import { assert, describe, it } from "@effect/vitest";
import { DateTime, Option, Schema } from "effect";

import { scheduledInstant, ScheduleRequest } from "./campaign-schedule.ts";

const decodeSchedule = Schema.decodeUnknownOption(ScheduleRequest);

describe("campaign schedule validation and DST resolution", () => {
  it("validates real leap-day dates and rejects non-existent calendar dates and unknown time zones", () => {
    assert.isTrue(
      Option.isSome(
        decodeSchedule({
          localDateTime: "2024-02-29T09:00",
          timeZone: "UTC",
        })
      )
    );
    assert.isTrue(
      Option.isNone(
        decodeSchedule({
          localDateTime: "2026-02-29T09:00",
          timeZone: "UTC",
        })
      )
    );
    assert.isTrue(
      Option.isNone(
        decodeSchedule({
          localDateTime: "2026-04-31T09:00",
          timeZone: "UTC",
        })
      )
    );
    assert.isTrue(
      Option.isNone(
        decodeSchedule({
          localDateTime: "2026-12-01T09:00",
          timeZone: "Mars/Olympus_Mons",
        })
      )
    );
  });

  it("picks the first occurrence on DST fall-back and shifts forward across DST spring-forward gaps", () => {
    const fallBack = scheduledInstant({
      localDateTime: "2026-11-01T01:30",
      timeZone: "America/New_York",
    });

    assert.isTrue(Option.isSome(fallBack));

    if (Option.isSome(fallBack)) {
      assert.strictEqual(
        DateTime.formatIso(fallBack.value),
        "2026-11-01T05:30:00.000Z"
      );
    }

    const springForward = scheduledInstant({
      localDateTime: "2026-03-08T02:30",
      timeZone: "America/New_York",
    });

    assert.isTrue(Option.isSome(springForward));

    if (Option.isSome(springForward)) {
      assert.strictEqual(
        DateTime.formatIso(springForward.value),
        "2026-03-08T07:30:00.000Z"
      );
    }
  });
});
