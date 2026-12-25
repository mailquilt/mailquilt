import { assert, describe, it } from "@effect/vitest";
import { Option, Schema } from "effect";

import {
  MAX_TEMPLATE_CONTENT_BYTES,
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

  it("enforces the 60 KiB combined UTF-8 byte cap across document, html, and text including multi-byte characters", () => {
    const emoji = "🚀";
    const document = { note: emoji.repeat(5000) };
    const html = `<p>${"€".repeat(6000)}</p>`;
    const usedBytes = templateContentBytes({ document, html });

    assert.isBelow(usedBytes, MAX_TEMPLATE_CONTENT_BYTES);

    const remaining = MAX_TEMPLATE_CONTENT_BYTES - usedBytes - 2;

    const atLimit = {
      document,
      format: "visual" as const,
      html,
      name: "Boundary Template",
      text: "a".repeat(remaining),
    };

    assert.strictEqual(
      templateContentBytes(atLimit),
      MAX_TEMPLATE_CONTENT_BYTES
    );
    assert.isTrue(Option.isSome(decodeDraft(atLimit)));

    const overByOneByte = {
      ...atLimit,
      text: "a".repeat(remaining + 1),
    };

    assert.strictEqual(
      templateContentBytes(overByOneByte),
      MAX_TEMPLATE_CONTENT_BYTES + 1
    );
    assert.isTrue(Option.isNone(decodeDraft(overByOneByte)));

    const overViaMultibyte = {
      document: { note: "🚀".repeat(16_000) },
      format: "visual" as const,
      html: "<p>hi</p>",
      name: "Multibyte Overflow",
    };

    assert.isBelow(
      JSON.stringify(overViaMultibyte.document).length,
      MAX_TEMPLATE_CONTENT_BYTES
    );
    assert.isAbove(
      templateContentBytes(overViaMultibyte),
      MAX_TEMPLATE_CONTENT_BYTES
    );
    assert.isTrue(Option.isNone(decodeDraft(overViaMultibyte)));
  });
});
