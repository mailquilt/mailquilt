import { assert, describe, it } from "@effect/vitest";
import { Option, Schema } from "effect";

import { MAX_CAMPAIGN_HTML_BYTES } from "../campaigns/campaign-content.ts";
import {
  MAX_TEMPLATE_CONTENT_BYTES,
  MAX_TEMPLATE_SOURCE_BYTES,
  MAX_TEMPLATE_TEXT_BYTES,
  templateContentBytes,
  TemplateDraft,
} from "./template-content.ts";

const decodeDraft = Schema.decodeUnknownOption(TemplateDraft);

describe(TemplateDraft, () => {
  it("enforces format exclusivity between visual document, mjml source, and html-only templates", () => {
    const base = {
      html: "<p>Hello</p>",
      name: "Welcome",
    };

    assert.isTrue(
      Option.isSome(
        decodeDraft({
          ...base,
          document: { kind: "blocks", rows: [] },
          format: "visual",
        })
      )
    );
    assert.isTrue(
      Option.isSome(
        decodeDraft({
          ...base,
          document: { kind: "blocks", rows: [] },
          format: "visual",
          mjml: null,
        })
      )
    );
    assert.isTrue(Option.isNone(decodeDraft({ ...base, format: "visual" })));
    assert.isTrue(
      Option.isNone(
        decodeDraft({
          ...base,
          document: { kind: "blocks", rows: [] },
          format: "visual",
          mjml: "<mjml><mj-body /></mjml>",
        })
      )
    );

    assert.isTrue(
      Option.isSome(
        decodeDraft({
          ...base,
          format: "mjml",
          mjml: "<mjml><mj-body /></mjml>",
        })
      )
    );
    assert.isTrue(Option.isNone(decodeDraft({ ...base, format: "mjml" })));
    assert.isTrue(
      Option.isNone(
        decodeDraft({
          ...base,
          document: { kind: "blocks", rows: [] },
          format: "mjml",
          mjml: "<mjml><mj-body /></mjml>",
        })
      )
    );

    assert.isTrue(Option.isSome(decodeDraft({ ...base, format: "html" })));
    assert.isTrue(
      Option.isSome(
        decodeDraft({
          ...base,
          document: null,
          format: "html",
          mjml: null,
        })
      )
    );
    assert.isTrue(
      Option.isNone(
        decodeDraft({
          ...base,
          document: { kind: "blocks", rows: [] },
          format: "html",
        })
      )
    );
    assert.isTrue(
      Option.isNone(
        decodeDraft({
          ...base,
          format: "html",
          mjml: "<mjml><mj-body /></mjml>",
        })
      )
    );
  });

  it("decouples source, HTML, and plain-text limits so newsletters above 60 KiB save while oversized fields are rejected", () => {
    const realisticVisual = {
      document: { note: "a".repeat(45 * 1024) },
      format: "visual" as const,
      html: `<p>${"b".repeat(45 * 1024)}</p>`,
      name: "Rich Newsletter",
      text: "c".repeat(8 * 1024),
    };

    assert.isAbove(templateContentBytes(realisticVisual), 60 * 1024);
    assert.isTrue(Option.isSome(decodeDraft(realisticVisual)));

    const oversizedHtml = {
      document: { kind: "blocks", rows: [] },
      format: "visual" as const,
      html: "a".repeat(MAX_CAMPAIGN_HTML_BYTES - 1),
      name: "Oversized HTML",
    };

    assert.isTrue(Option.isNone(decodeDraft(oversizedHtml)));

    const oversizedDocument = {
      document: { note: "🚀".repeat(132_000) },
      format: "visual" as const,
      html: "<p>hi</p>",
      name: "Oversized Visual Document",
    };

    assert.isAbove(
      templateContentBytes(oversizedDocument),
      MAX_TEMPLATE_SOURCE_BYTES
    );
    assert.isTrue(Option.isNone(decodeDraft(oversizedDocument)));

    const oversizedMjml = {
      format: "mjml" as const,
      html: "<p>hi</p>",
      mjml: "a".repeat(MAX_TEMPLATE_SOURCE_BYTES - 1),
      name: "Oversized MJML",
    };

    assert.isTrue(Option.isNone(decodeDraft(oversizedMjml)));

    const oversizedText = {
      format: "html" as const,
      html: "<p>hi</p>",
      name: "Oversized Plain Text",
      text: "a".repeat(MAX_TEMPLATE_TEXT_BYTES - 1),
    };

    assert.isTrue(Option.isNone(decodeDraft(oversizedText)));

    const overCombined = {
      document: { note: "a".repeat(500 * 1024) },
      format: "visual" as const,
      html: "b".repeat(250 * 1024),
      name: "Over Combined Limit",
      text: "c".repeat(200 * 1024),
    };

    assert.isAbove(
      templateContentBytes(overCombined),
      MAX_TEMPLATE_CONTENT_BYTES
    );
    assert.isTrue(Option.isNone(decodeDraft(overCombined)));
  });
});
