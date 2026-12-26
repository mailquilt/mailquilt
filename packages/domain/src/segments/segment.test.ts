import { assert, describe, it } from "@effect/vitest";
import { Schema } from "effect";

import { CampaignLists } from "../campaigns/campaign-content.ts";
import {
  CampaignIdSchema,
  ListIdSchema,
  SegmentIdSchema,
  TagIdSchema,
} from "../ids.ts";
import {
  collectSegmentReferences,
  countSegmentPredicates,
  MAX_SEGMENT_PREDICATES,
  SegmentDefinitionSchema,
  validateSegmentFieldPredicate,
} from "./segment.ts";

const decodeDefinition = Schema.decodeUnknownSync(SegmentDefinitionSchema);
const isDefinition = Schema.is(SegmentDefinitionSchema);
const isCampaignLists = Schema.is(CampaignLists);

const CAMPAIGN_A = CampaignIdSchema.make("cmp_01h455vb4pex5vsknk084sn02q");
const LIST_A = ListIdSchema.make("lst_01h455vb4pex5vsknk084sn02q");
const LIST_B = ListIdSchema.make("lst_01h455vb4pex5vsknk084sn02r");
const TAG_A = TagIdSchema.make("tag_01h455vb4pex5vsknk084sn02q");
const SEG_A = SegmentIdSchema.make("seg_01h455vb4pex5vsknk084sn02q");
const SEG_B = SegmentIdSchema.make("seg_01h455vb4pex5vsknk084sn02r");

describe(SegmentDefinitionSchema, () => {
  it("accepts a two-level rule tree with all predicate kinds and collects references", () => {
    const definition = decodeDefinition({
      match: "all",
      rules: [
        { kind: "email", operator: "ends_with", value: "@acme.example" },
        { kind: "list_subscription", listId: LIST_A, operator: "subscribed" },
        { kind: "tag", operator: "has", tagId: TAG_A },
        { kind: "opted_out", operator: "eq", value: false },
        { flag: "role", kind: "address_flag", operator: "not_has" },
        { kind: "address_flag", operator: "clean" },
        {
          eventName: "order_placed",
          kind: "event",
          operator: "occurred",
          property: { key: "plan", value: "pro" },
          withinDays: 30,
        },
        {
          eventName: "trial_expired",
          kind: "event",
          operator: "not_occurred",
        },
        {
          campaignId: CAMPAIGN_A,
          kind: "campaign_activity",
          operator: "opened",
        },
        {
          days: 14,
          field: "created_at",
          kind: "contact_date",
          operator: "within_last_days",
        },
        {
          date: "2026-01-01",
          field: "subscribed_at",
          kind: "contact_date",
          operator: "after",
        },
        {
          kind: "group",
          match: "any",
          rules: [
            { fieldKey: "plan", kind: "field", operator: "eq", value: "Pro" },
            { fieldKey: "company", kind: "field", operator: "is_set" },
            {
              days: 30,
              kind: "engagement",
              metric: "last_opened_at",
              operator: "within_last_days",
            },
            {
              kind: "engagement",
              metric: "sent_count",
              operator: "gte",
              value: 2,
            },
            {
              date: "2026-12-01",
              kind: "engagement",
              metric: "last_clicked_at",
              operator: "after",
            },
          ],
        },
      ],
    });

    assert.strictEqual(countSegmentPredicates(definition), 16);
    assert.deepStrictEqual(collectSegmentReferences(definition), {
      campaignIds: [CAMPAIGN_A],
      fieldKeys: ["company", "plan"],
      listIds: [LIST_A],
      tagIds: [TAG_A],
    });
  });

  it("rejects depth greater than 2 and more than 25 predicates", () => {
    assert.isFalse(
      isDefinition({
        match: "all",
        rules: [
          {
            kind: "group",
            match: "any",
            rules: [
              {
                kind: "group",
                match: "all",
                rules: [{ kind: "opted_out", operator: "eq", value: false }],
              },
            ],
          },
        ],
      })
    );

    const twentyFive = Array.from({ length: MAX_SEGMENT_PREDICATES }, () => ({
      kind: "opted_out" as const,
      operator: "eq" as const,
      value: false,
    }));

    assert.isTrue(isDefinition({ match: "all", rules: twentyFive }));

    assert.isFalse(
      isDefinition({
        match: "all",
        rules: [
          ...twentyFive,
          { kind: "opted_out", operator: "eq", value: true },
        ],
      })
    );

    assert.isFalse(isDefinition({ match: "all", rules: [] }));
  });

  it("rejects invalid calendar dates and out-of-range relative days", () => {
    assert.isFalse(
      isDefinition({
        match: "all",
        rules: [
          {
            date: "2026-02-29",
            kind: "engagement",
            metric: "last_opened_at",
            operator: "on",
          },
        ],
      })
    );

    assert.isFalse(
      isDefinition({
        match: "all",
        rules: [
          {
            days: 0,
            kind: "engagement",
            metric: "last_opened_at",
            operator: "within_last_days",
          },
        ],
      })
    );

    assert.isFalse(
      isDefinition({
        match: "all",
        rules: [
          {
            campaignId: "not_a_campaign_id",
            kind: "campaign_activity",
            operator: "received",
          },
        ],
      })
    );

    assert.isFalse(
      isDefinition({
        match: "all",
        rules: [
          {
            campaignId: CAMPAIGN_A,
            kind: "campaign_activity",
            operator: "bounced",
          },
        ],
      })
    );

    assert.isFalse(
      isDefinition({
        match: "all",
        rules: [
          {
            date: "2026-02-29",
            field: "created_at",
            kind: "contact_date",
            operator: "on",
          },
        ],
      })
    );

    assert.isFalse(
      isDefinition({
        match: "all",
        rules: [
          {
            days: 3651,
            field: "subscribed_at",
            kind: "contact_date",
            operator: "more_than_days_ago",
          },
        ],
      })
    );

    for (const operator of [
      "received",
      "not_received",
      "opened",
      "not_opened",
      "clicked",
      "not_clicked",
    ] as const) {
      assert.isTrue(
        isDefinition({
          match: "all",
          rules: [
            {
              campaignId: CAMPAIGN_A,
              kind: "campaign_activity",
              operator,
            },
          ],
        })
      );
    }

    for (const field of ["created_at", "subscribed_at"] as const) {
      assert.isTrue(
        isDefinition({
          match: "all",
          rules: [
            {
              days: 30,
              field,
              kind: "contact_date",
              operator: "within_last_days",
            },
            {
              days: 90,
              field,
              kind: "contact_date",
              operator: "more_than_days_ago",
            },
            {
              date: "2026-06-15",
              field,
              kind: "contact_date",
              operator: "before",
            },
            {
              date: "2026-06-15",
              field,
              kind: "contact_date",
              operator: "after",
            },
            {
              date: "2026-06-15",
              field,
              kind: "contact_date",
              operator: "on",
            },
          ],
        })
      );
    }
  });

  it("validates custom field predicate operators against field types", () => {
    assert.isTrue(
      validateSegmentFieldPredicate("number", {
        fieldKey: "seats",
        kind: "field",
        operator: "gte",
        value: 5,
      }).ok
    );

    assert.isFalse(
      validateSegmentFieldPredicate("text", {
        fieldKey: "plan",
        kind: "field",
        operator: "gt",
        value: "Pro",
      }).ok
    );

    assert.isFalse(
      validateSegmentFieldPredicate("boolean", {
        fieldKey: "active",
        kind: "field",
        operator: "contains",
        value: "true",
      }).ok
    );

    assert.isFalse(
      validateSegmentFieldPredicate("date", {
        fieldKey: "renewal",
        kind: "field",
        operator: "gte",
        value: "2026-02-30",
      }).ok
    );
  });
});

describe("CampaignLists targeting with Segments", () => {
  it("accepts Segment-only, List-only, and mixed targets while rejecting empty or overlapping sets", () => {
    assert.isTrue(
      isCampaignLists({
        excludedListIds: [],
        excludedSegmentIds: [],
        listIds: [],
        segmentIds: [SEG_A],
      })
    );

    assert.isTrue(
      isCampaignLists({
        excludedListIds: [LIST_B],
        excludedSegmentIds: [SEG_B],
        listIds: [LIST_A],
        segmentIds: [SEG_A],
      })
    );

    assert.isFalse(
      isCampaignLists({
        excludedListIds: [],
        excludedSegmentIds: [],
        listIds: [],
        segmentIds: [],
      })
    );

    assert.isFalse(
      isCampaignLists({
        excludedListIds: [LIST_A],
        excludedSegmentIds: [],
        listIds: [LIST_A],
        segmentIds: [],
      })
    );

    assert.isFalse(
      isCampaignLists({
        excludedListIds: [],
        excludedSegmentIds: [SEG_A],
        listIds: [],
        segmentIds: [SEG_A],
      })
    );
  });
});
