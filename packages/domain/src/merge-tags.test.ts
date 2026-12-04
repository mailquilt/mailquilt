import { assert, describe, it } from "@effect/vitest";

import {
  renderMergeTagsHtml,
  renderMergeTagsSubject,
  renderMergeTagsText,
} from "./merge-tags.ts";

describe("merge-tag rendering", () => {
  it("substitutes email, custom fields, field.<key>, and typed values", () => {
    const context = {
      email: "ada@example.com",
      fields: {
        active: false,
        first_name: "Ada",
        joined_on: "2026-05-01",
        seats: 0,
      },
    };

    assert.strictEqual(
      renderMergeTagsText(
        "Hi {{ first_name }} ({{ EMAIL }}), org field={{ field.first_name }}, seats={{ seats | default: 'none' }}, active={{ active | default: 'yes' }}, joined={{ joined_on }}",
        context
      ),
      "Hi Ada (ada@example.com), org field=Ada, seats=0, active=false, joined=2026-05-01"
    );
  });

  it("uses fallbacks when a field is missing, null, empty, or whitespace-only", () => {
    const context = {
      email: "ada@example.com",
      fields: {
        blank: "   ",
        empty: "",
        missing_null: null,
      },
    };

    assert.strictEqual(
      renderMergeTagsText(
        "{{ missing | default: \"there\" }} / {{ empty | 'friend' }} / {{ blank | default: reader }} / {{ missing_null | fallback }} / {{ also_missing }}",
        context
      ),
      "there / friend / reader / fallback / "
    );
  });

  it("supports escaped quotes and closing braces inside quoted fallbacks", () => {
    assert.strictEqual(
      renderMergeTagsText(
        '{{ first_name | default: "O\\"Brien }} \\\\ Co" }}',
        {}
      ),
      'O"Brien }} \\ Co'
    );
  });

  it("HTML-escapes Contact values and fallbacks in HTML mode to prevent XSS", () => {
    const xss = `<script>alert("xss")</script>&'`;

    const rendered = renderMergeTagsHtml(
      `<p>Hi {{ first_name }}</p><p>{{ missing | default: "<img src=x onerror=alert(1)>" }}</p>`,
      {
        email: "ada@example.com",
        fields: { first_name: xss },
      }
    );

    assert.strictEqual(
      rendered,
      "<p>Hi &lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;&amp;&#39;</p><p>&lt;img src=x onerror=alert(1)&gt;</p>"
    );
  });

  it("does not HTML-escape values in plain-text mode", () => {
    const rendered = renderMergeTagsText(
      "Hi {{ first_name }} from {{ company | default: 'A & B <Co>' }}",
      {
        fields: { first_name: `O'Brien & "Co"` },
      }
    );

    assert.strictEqual(rendered, `Hi O'Brien & "Co" from A & B <Co>`);
  });

  it("renders raw values in Subject mode while stripping CR and LF to prevent header injection", () => {
    const rendered = renderMergeTagsSubject(
      "Welcome {{ first_name }}\r\nBcc: evil@example.com",
      {
        fields: { first_name: "Ada\r\nCc: attacker@example.com\n& Co" },
      }
    );

    assert.strictEqual(
      rendered,
      "Welcome AdaCc: attacker@example.com& CoBcc: evil@example.com"
    );
    assert.isFalse(rendered.includes("\r"));
    assert.isFalse(rendered.includes("\n"));
  });

  it("ignores prototype-chain and prototype-pollution keys via Object.hasOwn", () => {
    const polluted: Record<string, string> = Object.fromEntries([
      ["__proto__", "evil"],
      ["constructor", "evil"],
      ["prototype", "evil"],
    ]);

    const rendered = renderMergeTagsText(
      "[{{ constructor | safe }}][{{ __proto__ | safe }}][{{ prototype | safe }}][{{ toString | safe }}][{{ valueOf | safe }}][{{ hasOwnProperty }}]",
      { fields: polluted }
    );

    assert.strictEqual(rendered, "[safe][safe][safe][safe][safe][]");
  });

  it("leaves malformed, unclosed, and non-tag expressions untouched without executing code", () => {
    const template =
      "Keep {{ unclosed and {{ }} and {{ 1 + 1 }} and {{ alert(1) }} and {{ a.b.c }} and {{ name | 'unclosed }} and {{ first_name }}";

    assert.strictEqual(
      renderMergeTagsText(template, { fields: { first_name: "Ada" } }),
      "Keep {{ unclosed and {{ }} and {{ 1 + 1 }} and {{ alert(1) }} and {{ a.b.c }} and {{ name | 'unclosed }} and Ada"
    );
  });
});
