import { Schema } from "effect";
import { describe, expect, it } from "vitest";

import {
  ContactTimelineCategorySchema,
  ContactTimelineCursor,
  ContactTimelineLimit,
  formatContactTimelineCursor,
  MAX_TIMELINE_PAGE_SIZE,
  parseContactTimelineCursor,
} from "./contact-timeline.ts";

describe("contact-timeline domain schemas", () => {
  it("formats and parses microsecond-exact composite timeline cursors", () => {
    const cursor = formatContactTimelineCursor(
      "2026-12-14T09:18:00.123456Z",
      "de:4096"
    );

    expect({
      decoded: Schema.decodeUnknownSync(ContactTimelineCursor)(cursor),
      parsed: parseContactTimelineCursor(cursor),
    }).toStrictEqual({
      decoded: cursor,
      parsed: {
        id: "de:4096",
        occurredAtIso: "2026-12-14T09:18:00.123456Z",
      },
    });
  });

  it("rejects malformed or impossible calendar dates in timeline cursors", () => {
    const invalidCursors = [
      "",
      "not-a-cursor",
      "2026-02-29T10:00:00.000000Z~de:1",
      "2026-13-01T10:00:00.000000Z~de:1",
      "2026-12-01T25:00:00.000000Z~de:1",
      "2026-12-01T10:00:00.000Z~de:1",
      "2026-12-01T10:00:00.000000Z~bad prefix:1",
      "2026-12-01T10:00:00.000000Z~de:id;drop table",
    ];

    expect(
      invalidCursors.map((candidate) => ({
        isValid: Schema.is(ContactTimelineCursor)(candidate),
        parsed: parseContactTimelineCursor(candidate),
      }))
    ).toStrictEqual(
      invalidCursors.map(() => ({ isValid: false, parsed: null }))
    );
  });

  it("enforces bounded timeline limits and valid categories", () => {
    expect({
      max: Schema.is(ContactTimelineLimit)(MAX_TIMELINE_PAGE_SIZE),
      min: Schema.is(ContactTimelineLimit)(1),
      overMax: Schema.is(ContactTimelineLimit)(MAX_TIMELINE_PAGE_SIZE + 1),
      unknownCategory: Schema.is(ContactTimelineCategorySchema)("unknown"),
      validCategories: ["all", "sends", "engagement", "consent", "events"].map(
        (category) => Schema.is(ContactTimelineCategorySchema)(category)
      ),
      zero: Schema.is(ContactTimelineLimit)(0),
    }).toStrictEqual({
      max: true,
      min: true,
      overMax: false,
      unknownCategory: false,
      validCategories: [true, true, true, true, true],
      zero: false,
    });
  });
});
