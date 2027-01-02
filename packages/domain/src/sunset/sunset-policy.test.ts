import { describe, expect, it } from "@effect/vitest";
import { Schema } from "effect";

import {
  ConsentEventActionSchema,
  ConsentEventSourceSchema,
} from "../contacts/consent-event.ts";
import { ListIdSchema, OrganizationIdSchema, TagIdSchema } from "../ids.ts";
import { SegmentDefinitionSchema } from "../segments/segment.ts";
import {
  computeSunsetBlastRadius,
  DEFAULT_SUNSET_INACTIVITY_DAYS,
  DEFAULT_SUNSET_MIN_EMAILS_DELIVERED,
  defaultSunsetPolicy,
  SunsetPolicyConfigInput,
  UpdateSunsetPolicyInput,
} from "./sunset-policy.ts";

const ORG_ID = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02q");
const LIST_A = ListIdSchema.make("lst_01h455vb4pex5vsknk084sn02q");
const TAG_A = TagIdSchema.make("tag_01h455vb4pex5vsknk084sn02q");

describe("SunsetPolicy domain schemas", () => {
  it("builds safe disabled defaults for an Organization", () => {
    const policy = defaultSunsetPolicy(ORG_ID);

    expect({
      action: policy.action,
      enabled: policy.enabled,
      engagementBasis: policy.engagementBasis,
      excludedListIds: policy.excludedListIds,
      id: policy.id,
      inactivityDays: policy.inactivityDays,
      minEmailsDelivered: policy.minEmailsDelivered,
      tagId: policy.tagId,
      warningDaysBefore: policy.warningDaysBefore,
    }).toStrictEqual({
      action: "unsubscribe_all_lists",
      enabled: false,
      engagementBasis: "verified_human_clicks",
      excludedListIds: [],
      id: null,
      inactivityDays: DEFAULT_SUNSET_INACTIVITY_DAYS,
      minEmailsDelivered: DEFAULT_SUNSET_MIN_EMAILS_DELIVERED,
      tagId: null,
      warningDaysBefore: null,
    });
  });

  it("computes the >50% blast radius threshold accurately", () => {
    expect([
      computeSunsetBlastRadius(0, 0),
      computeSunsetBlastRadius(50, 100),
      computeSunsetBlastRadius(51, 100),
      computeSunsetBlastRadius(2, 3),
    ]).toStrictEqual([
      { percentage: 0, requiresBlastRadiusConfirmation: false },
      { percentage: 50, requiresBlastRadiusConfirmation: false },
      { percentage: 51, requiresBlastRadiusConfirmation: true },
      { percentage: 66.7, requiresBlastRadiusConfirmation: true },
    ]);
  });

  it("accepts valid UpdateSunsetPolicyInput payloads", () => {
    const decode = Schema.decodeUnknownSync(UpdateSunsetPolicyInput);

    const parsed = decode({
      action: "tag_only",
      confirmBlastRadius: true,
      enabled: true,
      engagementBasis: "human_clicks_or_non_machine_opens",
      excludedListIds: [LIST_A],
      inactivityDays: 90,
      minEmailsDelivered: 3,
      tagId: TAG_A,
      warningDaysBefore: 14,
    });

    expect({
      confirmBlastRadius: parsed.confirmBlastRadius,
      inactivityDays: parsed.inactivityDays,
      warningDaysBefore: parsed.warningDaysBefore,
    }).toStrictEqual({
      confirmBlastRadius: true,
      inactivityDays: 90,
      warningDaysBefore: 14,
    });
  });

  it("rejects out-of-range bounds and duplicate excludedListIds", () => {
    const decodeUpdate = Schema.decodeUnknownSync(UpdateSunsetPolicyInput);
    const decodeConfig = Schema.decodeUnknownSync(SunsetPolicyConfigInput);

    expect(() =>
      decodeUpdate({
        action: "unsubscribe_all_lists",
        enabled: true,
        engagementBasis: "verified_human_clicks",
        excludedListIds: [],
        inactivityDays: 29,
        minEmailsDelivered: 5,
        tagId: null,
        warningDaysBefore: null,
      })
    ).toThrow(/at least 30 days/u);

    expect(() =>
      decodeUpdate({
        action: "unsubscribe_all_lists",
        enabled: true,
        engagementBasis: "verified_human_clicks",
        excludedListIds: [LIST_A, LIST_A],
        inactivityDays: 180,
        minEmailsDelivered: 5,
        tagId: null,
        warningDaysBefore: null,
      })
    ).toThrow(/only be listed once/u);

    expect(() =>
      decodeConfig({
        action: "opt_out",
        engagementBasis: "clicks_or_opens_with_mpp_caveat",
        excludedListIds: [],
        inactivityDays: 180,
        minEmailsDelivered: 0,
        tagId: null,
        warningDaysBefore: 31,
      })
    ).toThrow(/at least 1/u);
  });

  it("accepts verified-human engagement timestamps in Segment definitions and sunset consent events", () => {
    const decodeSegment = Schema.decodeUnknownSync(SegmentDefinitionSchema);

    const definition = decodeSegment({
      match: "all",
      rules: [
        {
          days: 90,
          kind: "engagement",
          metric: "last_human_clicked_at",
          operator: "more_than_days_ago",
        },
        {
          kind: "engagement",
          metric: "last_human_opened_at",
          operator: "is_empty",
        },
      ],
    });

    expect({
      ruleCount: definition.rules.length,
      source: Schema.decodeUnknownSync(ConsentEventSourceSchema)("sunset"),
      taggedAction: Schema.decodeUnknownSync(ConsentEventActionSchema)(
        "sunset_tagged"
      ),
      warnedAction: Schema.decodeUnknownSync(ConsentEventActionSchema)(
        "sunset_warned"
      ),
    }).toStrictEqual({
      ruleCount: 2,
      source: "sunset",
      taggedAction: "sunset_tagged",
      warnedAction: "sunset_warned",
    });
  });
});
