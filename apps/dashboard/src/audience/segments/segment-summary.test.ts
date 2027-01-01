import { CampaignIdSchema, SegmentDefinitionSchema } from "@repo/domain";
import { Schema } from "effect";
import { describe, expect, it } from "vitest";

import {
  buildAttributeOptions,
  compileDraftDefinition,
  defaultRuleForAttribute,
  definitionToDraft,
  hasInvalidEventRule,
  isActivityCampaignStatus,
  labelForAttribute,
  operatorOptionsFor,
  summarizeSegmentDefinition,
  validateEventRule,
  valueInputKind,
} from "./segment-summary.ts";
import type { SegmentContextData } from "./segment-summary.ts";

const SENT_CAMPAIGN_ID = CampaignIdSchema.make(
  "cmp_01h455vb4pex5vsknk084sn02q"
);

const DRAFT_CAMPAIGN_ID = CampaignIdSchema.make(
  "cmp_01h455vb4pex5vsknk084sn02r"
);

const CONTEXT: SegmentContextData = {
  campaigns: [
    {
      id: DRAFT_CAMPAIGN_ID,
      status: "draft",
      subject: "Upcoming draft",
    },
    {
      id: SENT_CAMPAIGN_ID,
      status: "sent",
      subject: "Spring launch",
    },
  ],
  fields: [],
  lists: [],
  tags: [],
};

const decodeDefinition = Schema.decodeUnknownSync(SegmentDefinitionSchema);

describe("segment-summary event predicates", () => {
  it("lists Event under the Events group with occurred and not_occurred operators", () => {
    const options = buildAttributeOptions(CONTEXT.fields);

    expect(options).toContainEqual({
      group: "Events",
      id: "event",
      label: "Event",
    });

    expect(operatorOptionsFor("event", CONTEXT.fields)).toStrictEqual([
      { id: "occurred", label: "has occurred" },
      { id: "not_occurred", label: "has not occurred" },
    ]);
  });

  it("creates clean default draft state for a new event rule", () => {
    const rule = defaultRuleForAttribute("event", CONTEXT, "rule_event");

    expect(rule).toStrictEqual({
      attribute: "event",
      eventDays: "30",
      eventPropertyEnabled: false,
      eventPropertyKey: "",
      eventPropertyType: "string",
      eventPropertyValue: "",
      eventWindow: "any_time",
      id: "rule_event",
      operator: "occurred",
      value: "",
    });
  });

  it("round-trips event predicates with time windows and all primitive property types", () => {
    const definition = decodeDefinition({
      match: "all",
      rules: [
        {
          eventName: "order_placed",
          kind: "event",
          operator: "occurred",
          property: { key: "plan", value: "wholesale" },
          withinDays: 30,
        },
        {
          eventName: "churn_requested",
          kind: "event",
          operator: "not_occurred",
          withinDays: 90,
        },
        {
          eventName: "invoice.paid",
          kind: "event",
          operator: "occurred",
          property: { key: "amount", value: 49.5 },
        },
        {
          eventName: "account-verified",
          kind: "event",
          operator: "occurred",
          property: { key: "vip", value: true },
        },
        {
          eventName: "trial_ended",
          kind: "event",
          operator: "occurred",
          property: { key: "coupon", value: null },
        },
        {
          eventName: "promo_redeemed",
          kind: "event",
          operator: "occurred",
          property: { key: "code", value: "42" },
        },
      ],
    });

    const draft = definitionToDraft(definition);
    const compiled = compileDraftDefinition(draft, CONTEXT);

    expect(compiled).toStrictEqual({
      definition,
      ok: true,
    });
    expect(hasInvalidEventRule(draft)).toBeFalsy();
    expect(summarizeSegmentDefinition(definition, CONTEXT)).toBe(
      "Event order_placed occurred within last 30d (plan = wholesale), Event churn_requested did not occur within last 90d, Event invoice.paid occurred (amount = 49.5), Event account-verified occurred (vip = true), Event trial_ended occurred (coupon = null), Event promo_redeemed occurred (code = 42)"
    );
  });

  it("validates event name, relative days, and property key/value fields", () => {
    expect(
      validateEventRule({
        attribute: "event",
        eventDays: "0",
        eventPropertyEnabled: true,
        eventPropertyKey: "",
        eventPropertyValue: "   ",
        eventWindow: "within_last",
        id: "rule_1",
        operator: "occurred",
        value: "Order Placed!",
      })
    ).toStrictEqual({
      days: "Enter between 1 and 3650 days.",
      eventName:
        "Event names use lowercase letters, numbers, dots, underscores, or hyphens.",
      propertyKey: "Enter a property name, or remove the property filter.",
      propertyValue:
        "Enter a value for the property filter, or remove the property filter.",
    });

    expect(
      validateEventRule({
        attribute: "event",
        eventDays: "3651",
        eventPropertyEnabled: true,
        eventPropertyKey: "__proto__",
        eventPropertyType: "number",
        eventPropertyValue: "abc",
        eventWindow: "within_last",
        id: "rule_2",
        operator: "not_occurred",
        value: "",
      })
    ).toStrictEqual({
      days: "Enter between 1 and 3650 days.",
      eventName: "Enter an event name.",
      propertyKey: "That property name is reserved.",
      propertyValue: "Enter a valid number for the property filter.",
    });
  });

  it("round-trips empty strings and scientific-notation numbers and flags escaped NUL bytes inline", () => {
    const definition = decodeDefinition({
      match: "all",
      rules: [
        {
          eventName: "form_submitted",
          kind: "event",
          operator: "occurred",
          property: { key: "referrer", value: "" },
        },
        {
          eventName: "metric_recorded",
          kind: "event",
          operator: "occurred",
          property: { key: "delta", value: 1e-7 },
        },
        {
          eventName: "metric_recorded",
          kind: "event",
          operator: "occurred",
          property: { key: "scale", value: 1e21 },
        },
        {
          eventName: "code_entered",
          kind: "event",
          operator: "occurred",
          property: { key: "raw", value: "1e-7" },
        },
      ],
    });

    const draft = definitionToDraft(definition);

    expect(hasInvalidEventRule(draft)).toBeFalsy();
    expect(compileDraftDefinition(draft, CONTEXT)).toStrictEqual({
      definition,
      ok: true,
    });

    expect(
      validateEventRule({
        attribute: "event",
        eventPropertyEnabled: true,
        eventPropertyKey: "note",
        eventPropertyType: "string",
        eventPropertyValue: "x\0y",
        eventWindow: "any_time",
        id: "rule_nul",
        operator: "occurred",
        value: "order_placed",
      }).propertyValue
    ).toBe("Property values cannot contain null characters.");
  });

  it("fails validation when a list or tag condition references a deleted item", () => {
    const missingList = compileDraftDefinition(
      {
        match: "all",
        rules: [
          {
            attribute: "list_subscription",
            id: "rule_missing_list",
            kind: "rule",
            operator: "subscribed",
            value: "lst_01h455vb4pex5vsknk084sn0zz",
          },
        ],
      },
      CONTEXT
    );

    const missingTag = compileDraftDefinition(
      {
        match: "all",
        rules: [
          {
            attribute: "tag",
            id: "rule_missing_tag",
            kind: "rule",
            operator: "has",
            value: "tag_01h455vb4pex5vsknk084sn0zz",
          },
        ],
      },
      CONTEXT
    );

    expect({
      listError: missingList.ok ? undefined : missingList.error,
      listOk: missingList.ok,
      tagError: missingTag.ok ? undefined : missingTag.error,
      tagOk: missingTag.ok,
    }).toStrictEqual({
      listError:
        "This list no longer exists. Replace or remove this condition.",
      listOk: false,
      tagError: "This tag no longer exists. Replace or remove this condition.",
      tagOk: false,
    });
  });
});

describe("segment-summary campaign activity and contact date predicates", () => {
  it("lists Campaign activity, Created at, and Subscribed at with expected operators and defaults", () => {
    const options = buildAttributeOptions(CONTEXT.fields);

    expect(
      options.filter((item) =>
        [
          "campaign_activity",
          "contact_date:created_at",
          "contact_date:subscribed_at",
        ].includes(item.id)
      )
    ).toStrictEqual([
      { group: "Contact", id: "contact_date:created_at", label: "Created at" },
      {
        group: "Contact",
        id: "contact_date:subscribed_at",
        label: "Subscribed at",
      },
      {
        group: "Engagement",
        id: "campaign_activity",
        label: "Campaign activity",
      },
    ]);

    expect({
      activityOps: operatorOptionsFor("campaign_activity", CONTEXT.fields).map(
        (op) => op.id
      ),
      dateOps: operatorOptionsFor(
        "contact_date:created_at",
        CONTEXT.fields
      ).map((op) => op.id),
      statusEligibility: {
        cancelled: isActivityCampaignStatus("cancelled"),
        draft: isActivityCampaignStatus("draft"),
        paused: isActivityCampaignStatus("paused"),
        scheduled: isActivityCampaignStatus("scheduled"),
        sending: isActivityCampaignStatus("sending"),
        sent: isActivityCampaignStatus("sent"),
      },
    }).toStrictEqual({
      activityOps: [
        "received",
        "not_received",
        "opened",
        "not_opened",
        "clicked",
        "not_clicked",
      ],
      dateOps: [
        "within_last_days",
        "more_than_days_ago",
        "after",
        "before",
        "on",
      ],
      statusEligibility: {
        cancelled: true,
        draft: false,
        paused: true,
        scheduled: false,
        sending: true,
        sent: true,
      },
    });

    expect({
      campaignDefault: defaultRuleForAttribute(
        "campaign_activity",
        CONTEXT,
        "rule_cmp"
      ),
      dateDefault: defaultRuleForAttribute(
        "contact_date:subscribed_at",
        CONTEXT,
        "rule_sub"
      ),
    }).toStrictEqual({
      campaignDefault: {
        attribute: "campaign_activity",
        id: "rule_cmp",
        operator: "opened",
        value: SENT_CAMPAIGN_ID,
      },
      dateDefault: {
        attribute: "contact_date:subscribed_at",
        id: "rule_sub",
        operator: "within_last_days",
        value: "30",
      },
    });
  });

  it("round-trips campaign_activity and contact_date predicates and summarizes them cleanly", () => {
    const definition = decodeDefinition({
      match: "all",
      rules: [
        {
          campaignId: SENT_CAMPAIGN_ID,
          kind: "campaign_activity",
          operator: "not_opened",
        },
        {
          days: 14,
          field: "created_at",
          kind: "contact_date",
          operator: "within_last_days",
        },
        {
          days: 90,
          field: "subscribed_at",
          kind: "contact_date",
          operator: "more_than_days_ago",
        },
        {
          date: "2026-06-15",
          field: "created_at",
          kind: "contact_date",
          operator: "on",
        },
        {
          date: "2026-01-01",
          field: "subscribed_at",
          kind: "contact_date",
          operator: "after",
        },
      ],
    });

    const draft = definitionToDraft(definition);
    const compiled = compileDraftDefinition(draft, CONTEXT);

    expect(compiled).toStrictEqual({ definition, ok: true });
    expect(summarizeSegmentDefinition(definition, CONTEXT)).toBe(
      "Did not open Spring launch, Created within 14d, Subscribed > 90d ago, Created on 2026-06-15, Subscribed > 2026-01-01"
    );
  });

  it("handles missing, deleted, and unpaged campaigns plus invalid contact dates cleanly", () => {
    const missingCampaignId = CampaignIdSchema.make(
      "cmp_01h455vb4pex5vsknk084sn0zz"
    );

    const deletedCompiled = compileDraftDefinition(
      {
        match: "all",
        rules: [
          {
            attribute: "campaign_activity",
            id: "rule_del",
            kind: "rule",
            operator: "opened",
            value: missingCampaignId,
          },
        ],
      },
      CONTEXT
    );

    expect(deletedCompiled).toStrictEqual({
      error:
        "This campaign no longer exists. Replace or remove this condition.",
      ok: false,
    });

    expect(
      summarizeSegmentDefinition(
        {
          match: "all",
          rules: [
            {
              campaignId: missingCampaignId,
              kind: "campaign_activity",
              operator: "clicked",
            },
          ],
        },
        CONTEXT
      )
    ).toBe("Clicked a deleted campaign");

    const incompleteContext: SegmentContextData = {
      ...CONTEXT,
      campaignsIncomplete: true,
    };

    expect(
      compileDraftDefinition(
        {
          match: "all",
          rules: [
            {
              attribute: "campaign_activity",
              id: "rule_old",
              kind: "rule",
              operator: "received",
              value: missingCampaignId,
            },
          ],
        },
        incompleteContext
      )
    ).toStrictEqual({
      definition: {
        match: "all",
        rules: [
          {
            campaignId: missingCampaignId,
            kind: "campaign_activity",
            operator: "received",
          },
        ],
      },
      ok: true,
    });

    expect(
      compileDraftDefinition(
        {
          match: "all",
          rules: [
            {
              attribute: "contact_date:created_at",
              id: "rule_bad_days",
              kind: "rule",
              operator: "within_last_days",
              value: "0",
            },
          ],
        },
        CONTEXT
      )
    ).toStrictEqual({
      error: "Enter between 1 and 3650 days.",
      ok: false,
    });

    expect(
      compileDraftDefinition(
        {
          match: "all",
          rules: [
            {
              attribute: "contact_date:subscribed_at",
              id: "rule_bad_date",
              kind: "rule",
              operator: "before",
              value: "2026-02-29",
            },
          ],
        },
        CONTEXT
      )
    ).toStrictEqual({
      error: "Choose a valid date.",
      ok: false,
    });
  });

  it("keeps failed campaign IDs visible and valid instead of treating them as deleted", () => {
    const failedCampaignId = CampaignIdSchema.make(
      "cmp_01h455vb4pex5vsknk084sn02v"
    );

    const failedContext: SegmentContextData = {
      ...CONTEXT,
      failedCampaignIds: new Set([failedCampaignId]),
    };

    expect(
      summarizeSegmentDefinition(
        {
          match: "all",
          rules: [
            {
              campaignId: failedCampaignId,
              kind: "campaign_activity",
              operator: "opened",
            },
          ],
        },
        failedContext
      )
    ).toBe(`Opened ${failedCampaignId}`);

    expect(
      compileDraftDefinition(
        {
          match: "all",
          rules: [
            {
              attribute: "campaign_activity",
              id: "rule_failed_fetch",
              kind: "rule",
              operator: "opened",
              value: failedCampaignId,
            },
          ],
        },
        failedContext
      )
    ).toStrictEqual({
      definition: {
        match: "all",
        rules: [
          {
            campaignId: failedCampaignId,
            kind: "campaign_activity",
            operator: "opened",
          },
        ],
      },
      ok: true,
    });
  });

  it("maps open and click tracking predicates to tracking_allowed instead of opted_out", () => {
    expect(valueInputKind("open_pixel_allowed", "eq", CONTEXT.fields)).toBe(
      "tracking_allowed"
    );
    expect(
      valueInputKind("click_profiling_allowed", "eq", CONTEXT.fields)
    ).toBe("tracking_allowed");
    expect(valueInputKind("opted_out", "eq", CONTEXT.fields)).toBe("opted_out");

    const definition = decodeDefinition({
      match: "all",
      rules: [
        { kind: "open_pixel_allowed", operator: "eq", value: true },
        { kind: "click_profiling_allowed", operator: "eq", value: false },
      ],
    });

    expect(summarizeSegmentDefinition(definition, CONTEXT)).toBe(
      "Open pixel allowed, Click tracking blocked"
    );
  });

  it("maps and summarizes legal_basis and consent_expires_within_days predicates", () => {
    expect(valueInputKind("legal_basis", "eq", CONTEXT.fields)).toBe(
      "legal_basis"
    );
    expect(
      valueInputKind(
        "consent_expires_within_days",
        "within_days",
        CONTEXT.fields
      )
    ).toBe("days");

    const definition = decodeDefinition({
      match: "all",
      rules: [
        { kind: "legal_basis", operator: "eq", value: "implied_purchase" },
        {
          days: 30,
          kind: "consent_expires_within_days",
          operator: "within_days",
        },
      ],
    });

    expect(summarizeSegmentDefinition(definition, CONTEXT)).toBe(
      "Legal basis is Implied purchase, Consent expires within next 30 days"
    );
  });

  it("summarizes unresolved null listId predicates as an unassigned list rather than a deleted list", () => {
    const definition = decodeDefinition({
      match: "all",
      rules: [
        { kind: "list_subscription", listId: null, operator: "subscribed" },
        { kind: "list_subscription", listId: null, operator: "pending" },
        { kind: "list_subscription", listId: null, operator: "unsubscribed" },
        { kind: "list_subscription", listId: null, operator: "not_in" },
        {
          kind: "list_subscription",
          listId: "lst_01h455vb4pex5vsknk084sn0zz",
          operator: "subscribed",
        },
      ],
    });

    expect(summarizeSegmentDefinition(definition, CONTEXT)).toBe(
      "List an unassigned list, Pending on an unassigned list, Unsubscribed from an unassigned list, Not on an unassigned list, List a deleted list"
    );
  });

  it("handles unresolved cloned custom-field predicates with an Unassigned field label, option, and validation prompt", () => {
    const definition = decodeDefinition({
      match: "all",
      rules: [{ fieldKey: null, kind: "field", operator: "is_set" }],
    });

    const draft = definitionToDraft(definition);
    const options = buildAttributeOptions(CONTEXT.fields, "field:");

    const deletedOptions = buildAttributeOptions(
      CONTEXT.fields,
      "field:removed_key"
    );

    expect({
      attribute:
        draft.rules[0]?.kind === "rule" ? draft.rules[0].attribute : "",
      compiledUnassigned: compileDraftDefinition(draft, CONTEXT),
      compiledDeleted: compileDraftDefinition(
        {
          match: "all",
          rules: [
            {
              attribute: "field:removed_key",
              id: "rule_deleted_field",
              kind: "rule",
              operator: "is_set",
              value: "",
            },
          ],
        },
        CONTEXT
      ),
      deletedOption: deletedOptions.find(
        (option) => option.id === "field:removed_key"
      ),
      labelDeleted: labelForAttribute("field:removed_key", CONTEXT.fields),
      labelUnassigned: labelForAttribute("field:", CONTEXT.fields),
      unassignedOption: options.find((option) => option.id === "field:"),
    }).toStrictEqual({
      attribute: "field:",
      compiledDeleted: {
        error:
          'Custom field "removed_key" no longer exists. Replace or remove this condition.',
        ok: false,
      },
      compiledUnassigned: {
        error: "Choose a custom field for this condition.",
        ok: false,
      },
      deletedOption: {
        detail: "Deleted field",
        group: "Custom fields",
        id: "field:removed_key",
        label: "removed_key",
      },
      labelDeleted: "removed_key",
      labelUnassigned: "Unassigned field",
      unassignedOption: {
        detail: "Needs field",
        group: "Custom fields",
        id: "field:",
        label: "Unassigned field",
      },
    });
  });
});
