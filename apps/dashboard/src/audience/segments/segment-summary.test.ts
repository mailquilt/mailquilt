import { SegmentDefinitionSchema } from "@repo/domain";
import { Schema } from "effect";
import { describe, expect, it } from "vitest";

import {
  buildAttributeOptions,
  compileDraftDefinition,
  defaultRuleForAttribute,
  definitionToDraft,
  hasInvalidEventRule,
  operatorOptionsFor,
  summarizeSegmentDefinition,
  validateEventRule,
} from "./segment-summary.ts";
import type { SegmentContextData } from "./segment-summary.ts";

const CONTEXT: SegmentContextData = {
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
