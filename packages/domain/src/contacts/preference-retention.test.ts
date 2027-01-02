import { assert, describe, it } from "@effect/vitest";
import { DateTime, Option, Schema } from "effect";

import { CampaignRecipientCountQuery } from "../campaigns/campaign-content.ts";
import {
  analyzeEmailPreflight,
  EmailPreflightReport,
} from "../campaigns/email-preflight.ts";
import { PublicTopicDescription } from "../lists/list.ts";
import { isSafeBrandLogoUrl } from "../organizations/brand-kit.ts";
import {
  ALLOWED_SNOOZE_PRESET_DAYS,
  DEFAULT_SNOOZE_PRESETS_DAYS,
  PreferenceCenterSettingsInput,
  SnoozePresetsDaysSchema,
} from "../organizations/organization.ts";
import { SegmentPredicateSchema } from "../segments/segment.ts";
import {
  ConsentEventActionSchema,
  ConsentEventMetadataSchema,
} from "./consent-event.ts";
import { isContactSnoozed } from "./contact.ts";
import { EMAIL_FREQUENCIES, EmailFrequencySchema } from "./email-frequency.ts";

const decodePresets = Schema.decodeUnknownOption(SnoozePresetsDaysSchema);

const decodeSettings = Schema.decodeUnknownOption(
  PreferenceCenterSettingsInput
);

const decodeTopicDescription = Schema.decodeUnknownOption(
  PublicTopicDescription
);

const decodeFrequency = Schema.decodeUnknownOption(EmailFrequencySchema);
const decodePredicate = Schema.decodeUnknownOption(SegmentPredicateSchema);

const decodeAction = Schema.decodeUnknownOption(ConsentEventActionSchema);
const decodeMetadata = Schema.decodeUnknownOption(ConsentEventMetadataSchema);

const decodeCountQuery = Schema.decodeUnknownOption(
  CampaignRecipientCountQuery
);

const NOW = DateTime.makeUnsafe("2026-06-15T12:00:00.000Z");

describe("Preference Center, Contact Snooze & Email Frequency domain schemas", () => {
  it("evaluates isContactSnoozed strictly against now()", () => {
    assert.isFalse(isContactSnoozed({ snoozedUntil: null }, NOW));
    assert.isFalse(
      isContactSnoozed(
        { snoozedUntil: DateTime.makeUnsafe("2026-06-15T11:59:59.000Z") },
        NOW
      )
    );
    assert.isFalse(isContactSnoozed({ snoozedUntil: NOW }, NOW));
    assert.isTrue(
      isContactSnoozed(
        { snoozedUntil: DateTime.makeUnsafe("2026-06-15T12:00:01.000Z") },
        NOW
      )
    );
  });

  it("validates allowed Snooze presets and rejects empty or unsupported days", () => {
    assert.deepStrictEqual(ALLOWED_SNOOZE_PRESET_DAYS, [7, 14, 30, 60, 90]);
    assert.deepStrictEqual(DEFAULT_SNOOZE_PRESETS_DAYS, [7, 30, 60]);

    const valid = decodePresets([7, 30, 90]);

    assert.isTrue(Option.isSome(valid));
    assert.isTrue(Option.isNone(decodePresets([])));
    assert.isTrue(Option.isNone(decodePresets([45])));
    assert.isTrue(Option.isNone(decodePresets([7, 7])));

    const settings = decodeSettings({
      preferenceCenterShowBrandLogo: true,
      preferenceCenterShowFrequency: false,
      snoozePresetsDays: [14, 60],
    });

    assert.isTrue(Option.isSome(settings));
  });

  it("validates PublicTopicDescription up to 300 characters", () => {
    assert.isTrue(Option.isSome(decodeTopicDescription("Weekly releases.")));
    assert.isTrue(Option.isSome(decodeTopicDescription("a".repeat(300))));
    assert.isTrue(Option.isNone(decodeTopicDescription("a".repeat(301))));
  });

  it("validates EmailFrequencySchema and Segment snoozed/email_frequency predicates", () => {
    assert.deepStrictEqual(EMAIL_FREQUENCIES, ["all", "weekly", "monthly"]);

    for (const freq of EMAIL_FREQUENCIES) {
      assert.isTrue(Option.isSome(decodeFrequency(freq)));
    }

    assert.isTrue(Option.isNone(decodeFrequency("daily")));

    const snoozedPred = decodePredicate({
      kind: "snoozed",
      operator: "eq",
      value: true,
    });

    assert.isTrue(Option.isSome(snoozedPred));

    const freqPred = decodePredicate({
      kind: "email_frequency",
      operator: "neq",
      value: "monthly",
    });

    assert.isTrue(Option.isSome(freqPred));

    assert.isTrue(
      Option.isNone(
        decodePredicate({
          kind: "email_frequency",
          operator: "eq",
          value: "daily",
        })
      )
    );
  });

  it("supports optional emailFrequency on CampaignRecipientCountQuery and snoozedExcluded on EmailPreflightReport", () => {
    const parsed = decodeCountQuery({
      emailFrequency: "weekly",
      listIds: ["lst_01h455vb4pex5vsknk084sn02q"],
    });

    assert.isTrue(Option.isSome(parsed));

    if (Option.isSome(parsed)) {
      assert.strictEqual(parsed.value.emailFrequency, "weekly");
    }

    const baseReport = analyzeEmailPreflight({
      html: "<p>Hello world</p>",
      subject: "Weekly digest",
    });

    const report = new EmailPreflightReport({
      ...baseReport,
      snoozedExcluded: 4,
    });

    assert.strictEqual(report.snoozedExcluded, 4);
  });

  it("decodes snooze and frequency consent event actions and metadata", () => {
    for (const action of ["snoozed", "snooze_resumed", "frequency_updated"]) {
      assert.isTrue(Option.isSome(decodeAction(action)));
    }

    assert.isTrue(
      Option.isSome(
        decodeMetadata({
          days: 30,
          snoozedUntil: "2026-07-15T12:00:00.000Z",
        })
      )
    );
    assert.isTrue(
      Option.isSome(
        decodeMetadata({
          emailFrequency: "weekly",
          previousEmailFrequency: "all",
        })
      )
    );
  });

  it("validates safe HTTPS Brand Kit logo URLs for public pages", () => {
    const scriptUrl = ["java", "script:alert(1)"].join("");

    assert.isTrue(isSafeBrandLogoUrl("https://cdn.example.test/logo.png"));
    assert.isFalse(isSafeBrandLogoUrl("http://cdn.example.test/logo.png"));
    assert.isFalse(isSafeBrandLogoUrl(scriptUrl));
    assert.isFalse(isSafeBrandLogoUrl("data:image/png;base64,abc"));
    assert.isFalse(isSafeBrandLogoUrl(""));
  });
});
