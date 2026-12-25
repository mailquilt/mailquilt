import { Schema } from "effect";
import { describe, expect, it } from "vitest";

import { ListIdSchema, ProviderConnectionIdSchema } from "../ids.ts";
import { CampaignFromTemplateDraft } from "../templates/template-content.ts";
import {
  CampaignHtml,
  CampaignSubject,
  duplicateCampaignSubject,
  MAX_CAMPAIGN_SUBJECT_LENGTH,
} from "./campaign-content.ts";

const fits = Schema.is(CampaignHtml);

const KIB = 1024;

describe("a Campaign's HTML", () => {
  it.each([
    [
      "fits when it fills 60 KiB as a JSON string",
      () => "a".repeat(60 * KIB - 2),
      true,
    ],
    ["doesn't fit one byte over", () => "a".repeat(60 * KIB - 1), false],
    [
      "counts three-byte characters as three bytes",
      () => "界".repeat(23_000),
      false,
    ],
    [
      "counts quotes as JSON escapes them, two bytes each",
      () => '"'.repeat(31 * KIB),
      false,
    ],
    ["can't be empty", () => "", false],
    [
      "counts four-byte characters, such as emoji, as four bytes",
      () => "😀".repeat(15_360),
      false,
    ],
  ])("%s", (_, html, expected) => {
    expect(fits(html())).toBe(expected);
  });
});

describe("duplicating a Campaign's subject", () => {
  const validSubject = Schema.is(CampaignSubject);

  it.each([
    [
      "appends (copy) when it fits within the schema max length",
      "December roast",
      "December roast (copy)",
    ],
    [
      "keeps the full subject when adding (copy) lands exactly on the max length",
      "a".repeat(MAX_CAMPAIGN_SUBJECT_LENGTH - " (copy)".length),
      `${"a".repeat(MAX_CAMPAIGN_SUBJECT_LENGTH - " (copy)".length)} (copy)`,
    ],
    [
      "truncates a max-length subject cleanly to fit (copy)",
      "a".repeat(MAX_CAMPAIGN_SUBJECT_LENGTH),
      `${"a".repeat(193)} (copy)`,
    ],
    [
      "avoids splitting a surrogate pair at the truncation boundary",
      `${"a".repeat(192)}😀${"b".repeat(6)}`,
      `${"a".repeat(192)} (copy)`,
    ],
    [
      "trims trailing whitespace before appending (copy)",
      `${"a".repeat(192)} ${"b".repeat(7)}`,
      `${"a".repeat(192)} (copy)`,
    ],
  ])("%s", (_, input, expected) => {
    const result = duplicateCampaignSubject(input);

    expect(result).toBe(expected);
    expect(validSubject(result)).toBeTruthy();
  });
});

describe("CampaignFromTemplateDraft parity", () => {
  const listId = ListIdSchema.make("lst_01h455vb4pex5vsknk084sn02q");

  const connectionId = ProviderConnectionIdSchema.make(
    "pcn_01h455vb4pex5vsknk084sn02q"
  );

  it("preserves sampleFirst and enforces shared audience targeting rules", () => {
    const decode = Schema.decodeUnknownSync(CampaignFromTemplateDraft);

    const parsed = decode({
      from: { email: "news@acme.example" },
      listIds: [listId],
      providerConnectionId: connectionId,
      sampleFirst: true,
    });

    expect(parsed.sampleFirst).toBeTruthy();

    expect(() =>
      decode({
        excludedListIds: [listId],
        from: { email: "news@acme.example" },
        listIds: [listId],
        providerConnectionId: connectionId,
      })
    ).toThrow(/both sent to and left out/u);

    expect(() =>
      decode({
        from: { email: "news@acme.example" },
        providerConnectionId: connectionId,
      })
    ).toThrow(/at least one list or segment/u);
  });
});
