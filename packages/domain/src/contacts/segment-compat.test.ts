import { Schema } from "effect";
import { describe, expect, it } from "vitest";

import { ContactIdSchema } from "../ids.ts";
import {
  normalizeSegmentEventName,
  normalizeSegmentTraitKey,
  resolveSegmentIdentifyTarget,
  resolveSegmentTrackTarget,
  sanitizeSegmentTrackProperties,
  SegmentIdentifyPayload,
  SegmentTrackPayload,
} from "./segment-compat.ts";

describe("segment-compat helpers and schemas", () => {
  it("normalizes Segment event names while preserving already valid EventNames", () => {
    expect({
      alreadyValid: normalizeSegmentEventName("order.placed-v2"),
      punctuation: normalizeSegmentEventName("  User Signed Up!  "),
      punctuationOnly: normalizeSegmentEventName("!!!"),
      slash: normalizeSegmentEventName("Plan / Tier Upgraded"),
      spaced: normalizeSegmentEventName("Order Completed"),
    }).toStrictEqual({
      alreadyValid: "order.placed-v2",
      punctuation: "user_signed_up",
      punctuationOnly: null,
      slash: "plan_tier_upgraded",
      spaced: "order_completed",
    });
  });

  it("converts camelCase and kebab-case Segment trait keys to snake_case", () => {
    expect({
      camel: normalizeSegmentTraitKey("firstName"),
      empty: normalizeSegmentTraitKey(""),
      invalid: normalizeSegmentTraitKey("bad$key"),
      kebab: normalizeSegmentTraitKey("plan-tier"),
      plain: normalizeSegmentTraitKey("company"),
      snake: normalizeSegmentTraitKey("user_id"),
    }).toStrictEqual({
      camel: "first_name",
      empty: null,
      invalid: null,
      kebab: "plan_tier",
      plain: "company",
      snake: "user_id",
    });
  });

  it("resolves Segment identify and track targets across email, nested email, contactId, and userId", () => {
    const contactId = ContactIdSchema.make("cnt_01h455vb4pex5vsknk084sn02q");

    expect({
      identifyEmailInTraits: resolveSegmentIdentifyTarget({
        traits: { email: "ada@acme.example" },
        userId: "usr_42",
      }),
      identifyEmailUserId: resolveSegmentIdentifyTarget({
        userId: "ada@acme.example",
      }),
      identifyExternalUserId: resolveSegmentIdentifyTarget({
        userId: "usr_42",
      }),
      trackContactId: resolveSegmentTrackTarget({ contactId }),
      trackContactIdUserId: resolveSegmentTrackTarget({ userId: contactId }),
      trackNestedEmail: resolveSegmentTrackTarget({
        properties: { email: "grace@acme.example" },
        userId: "usr_99",
      }),
    }).toStrictEqual({
      identifyEmailInTraits: { email: "ada@acme.example", kind: "email" },
      identifyEmailUserId: { email: "ada@acme.example", kind: "email" },
      identifyExternalUserId: { kind: "userId", userId: "usr_42" },
      trackContactId: { contactId, kind: "contactId" },
      trackContactIdUserId: { contactId, kind: "contactId" },
      trackNestedEmail: { email: "grace@acme.example", kind: "email" },
    });
  });

  it("sanitizes Segment track properties to shallow primitives within limits", () => {
    expect(
      sanitizeSegmentTrackProperties({
        active: true,
        amount: 49.5,
        coupon: null,
        nested: { sku: "abc" },
        plan: "pro",
        tags: ["a", "b"],
      })
    ).toStrictEqual({
      active: true,
      amount: 49.5,
      coupon: null,
      plan: "pro",
    });
  });

  it("validates SegmentIdentifyPayload and SegmentTrackPayload target rules", () => {
    expect({
      identifyMissingTarget: Schema.is(SegmentIdentifyPayload)({
        traits: { firstName: "Ada" },
      }),
      identifyValid: Schema.is(SegmentIdentifyPayload)({
        traits: { email: "ada@acme.example", firstName: "Ada" },
        userId: "usr_1",
      }),
      trackBadEvent: Schema.is(SegmentTrackPayload)({
        email: "ada@acme.example",
        event: "!!!",
      }),
      trackMissingTarget: Schema.is(SegmentTrackPayload)({
        event: "Order Completed",
      }),
      trackValid: Schema.is(SegmentTrackPayload)({
        event: "Order Completed",
        properties: { total: 42 },
        userId: "usr_1",
      }),
    }).toStrictEqual({
      identifyMissingTarget: false,
      identifyValid: true,
      trackBadEvent: false,
      trackMissingTarget: false,
      trackValid: true,
    });
  });
});
