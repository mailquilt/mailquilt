import { assert, describe, it } from "@effect/vitest";

import {
  compileHtmlMergeTags,
  compileSubjectMergeTags,
  compileTextMergeTags,
  hasLiquidSyntax,
  MAX_MERGE_TAG_HTML_LENGTH,
  MAX_MERGE_TAG_SUBJECT_LENGTH,
  MAX_MERGE_TAG_SUBSTITUTIONS,
  renderCompiledHtmlMergeTags,
  renderCompiledSubjectMergeTags,
  renderCompiledTextMergeTags,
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
      renderMergeTagsSubject(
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
      renderMergeTagsSubject(
        "{{ missing | default: \"there\" }} / {{ empty | 'friend' }} / {{ blank | default: reader }} / {{ missing_null | fallback }} / {{ also_missing }}",
        context
      ),
      "there / friend / reader / fallback / "
    );
  });

  it("supports escaped quotes and closing braces inside quoted fallbacks", () => {
    assert.strictEqual(
      renderMergeTagsSubject(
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

  it("keeps Contact values inside unquoted HTML attributes", () => {
    const rendered = renderMergeTagsHtml(
      `<p title={{ first_name }} data-name=prefix-{{ first_name }} class="{{ first_name }}">{{ first_name }}</p>`,
      { fields: { first_name: "Ada Lovelace onclick=alert(1)" } }
    );

    assert.strictEqual(
      rendered,
      `<p title=Ada&#32;Lovelace&#32;onclick&#61;alert(1) data-name=prefix-Ada&#32;Lovelace&#32;onclick&#61;alert(1) class="Ada Lovelace onclick=alert(1)">Ada Lovelace onclick=alert(1)</p>`
    );
  });

  it("ignores quotes inside HTML comments so subsequent unquoted attributes stay escaped", () => {
    const rendered = renderMergeTagsHtml(
      `<!-- don't break attr="unclosed --><!-->--><p title={{ first_name }}>Hi</p>`,
      { fields: { first_name: "Ada onclick=alert(1)" } }
    );

    assert.strictEqual(
      rendered,
      `<!-- don't break attr="unclosed --><!-->--><p title=Ada&#32;onclick&#61;alert(1)>Hi</p>`
    );
  });

  it("handles HTML5 --!> and abrupt empty comments and stray < characters in text", () => {
    const withBangComment = renderMergeTagsHtml(
      `<!-- attr="unclosed --!><p title={{ first_name }}>1 < 2 and a < "b"</p><p data-x={{ first_name }}><<p data-y={{ first_name }}>`,
      { fields: { first_name: "Ada onclick=alert(1)" } }
    );

    assert.strictEqual(
      withBangComment,
      `<!-- attr="unclosed --!><p title=Ada&#32;onclick&#61;alert(1)>1 < 2 and a < "b"</p><p data-x=Ada&#32;onclick&#61;alert(1)><<p data-y=Ada&#32;onclick&#61;alert(1)>`
    );

    const withAbruptComments = renderMergeTagsHtml(
      `<!--><p title={{ first_name }}><!---><p data-x={{ first_name }}>`,
      { fields: { first_name: "Ada onclick=alert(1)" } }
    );

    assert.strictEqual(
      withAbruptComments,
      `<!--><p title=Ada&#32;onclick&#61;alert(1)><!---><p data-x=Ada&#32;onclick&#61;alert(1)>`
    );
  });

  it("ignores quotes and tags inside HTML5 RAWTEXT, RCDATA, and SCRIPT elements so subsequent unquoted attributes stay escaped", () => {
    const fields = { first_name: "Ada onclick=alert(1)" };

    assert.strictEqual(
      renderMergeTagsHtml(
        `<style>/* <x a=' */</style><p title={{ first_name }}>hi</p>`,
        { fields }
      ),
      `<style>/* <x a=' */</style><p title=Ada&#32;onclick&#61;alert(1)>hi</p>`
    );

    for (const element of [
      "style",
      "title",
      "textarea",
      "script",
      "xmp",
      "iframe",
      "noembed",
      "noframes",
    ]) {
      assert.strictEqual(
        renderMergeTagsHtml(
          `<${element}>/* <x a=' </${element}x> </${element}</${element} ><p title={{ first_name }}>hi</p>`,
          { fields }
        ),
        `<${element}>/* <x a=' </${element}x> </${element}</${element} ><p title=Ada&#32;onclick&#61;alert(1)>hi</p>`
      );
    }

    assert.strictEqual(
      renderMergeTagsHtml(
        `</style><p title={{ first_name }}>hi</p><textarea data-a={{ missing }} placeholder={{ first_name }}>/* <x a=' */</TEXTAREA/><p data-b={{ first_name }}>ok</p>`,
        { fields }
      ),
      `</style><p title=Ada&#32;onclick&#61;alert(1)>hi</p><textarea data-a="" placeholder=Ada&#32;onclick&#61;alert(1)>/* <x a=' */</TEXTAREA/><p data-b=Ada&#32;onclick&#61;alert(1)>ok</p>`
    );

    assert.strictEqual(
      renderMergeTagsHtml(
        `<style>/* {{ first_name }} <x a=' */</style><p title={{ first_name }}>hi</p>`,
        { fields }
      ),
      `<style>/* Ada onclick=alert(1) <x a=' */</style><p title=Ada&#32;onclick&#61;alert(1)>hi</p>`
    );
  });

  it("keeps HTML attribute parsing synchronized when an unquoted merge tag resolves to empty", () => {
    const withQuotedNext = renderMergeTagsHtml(
      `<p data-a={{ missing }} class="foo {{ evil }}">Hi</p>`,
      { fields: { evil: 'x onclick=alert(1) "' } }
    );

    assert.strictEqual(
      withQuotedNext,
      `<p data-a="" class="foo x onclick=alert(1) &quot;">Hi</p>`
    );

    const withMultipleEmpty = renderMergeTagsHtml(
      `<p data-a={{ a }}{{ b }} title={{ evil }}>Hi</p>`,
      { fields: { evil: "Ada onclick=alert(1)" } }
    );

    assert.strictEqual(
      withMultipleEmpty,
      `<p data-a="" title=Ada&#32;onclick&#61;alert(1)>Hi</p>`
    );

    const withSuffixAndAdjacent = renderMergeTagsHtml(
      `<p data-a={{ missing }}-suffix data-b={{ missing }}{{ first_name }}>Hi</p>`,
      { fields: { first_name: "Ada onclick=1" } }
    );

    assert.strictEqual(
      withSuffixAndAdjacent,
      `<p data-a=-suffix data-b=Ada&#32;onclick&#61;1>Hi</p>`
    );
  });

  it("renders merge tags wrapped in extra literal braces", () => {
    assert.strictEqual(
      renderMergeTagsSubject("{{{ first_name }}} and {{{{ first_name }}}}", {
        fields: { first_name: "Ada" },
      }),
      "{Ada} and {{Ada}}"
    );
  });

  it("blocks prototype-chain keys and ignores inherited prototype properties via Object.hasOwn while rendering own saved fields", () => {
    const proto = {
      inherited_name: "from-prototype",
      constructor: "from-prototype",
    };

    const fields: Record<string, string> = Object.assign(Object.create(proto), {
      constructor: "own-constructor",
      first_name: "Ada",
      prototype: "own-prototype",
    });

    const rendered = renderMergeTagsSubject(
      "[{{ first_name | safe }}][{{ inherited_name | safe }}][{{ constructor | safe }}][{{ prototype | safe }}][{{ __proto__ | safe }}][{{ toString | safe }}][{{ valueOf | safe }}]",
      { fields }
    );

    assert.strictEqual(rendered, "[Ada][safe][safe][safe][safe][safe][safe]");
  });

  it("leaves malformed, unclosed, and non-tag expressions untouched without executing code", () => {
    const template =
      "Keep {{ unclosed and {{ }} and {{ 1 + 1 }} and {{ alert(1) }} and {{ a..b }} and {{ name | 'unclosed }} and {{ first_name }}";

    assert.strictEqual(
      renderMergeTagsSubject(template, { fields: { first_name: "Ada" } }),
      "Keep {{ unclosed and {{ }} and {{ 1 + 1 }} and {{ alert(1) }} and {{ a..b }} and {{ name | 'unclosed }} and Ada"
    );
  });

  it("bounds HTML merge-tag expansion for large repeated tags while keeping trailing markup and attributes synchronized", () => {
    const template = `${"{{a}}".repeat(12_000)}<p title={{ a }}>tail</p>`;

    const rendered = renderMergeTagsHtml(template, {
      fields: { a: '"'.repeat(500) },
    });

    assert.isAtMost(rendered.length, MAX_MERGE_TAG_HTML_LENGTH);
    assert.isTrue(rendered.startsWith("&quot;"));
    assert.isTrue(rendered.endsWith('<p title="">tail</p>'));
  });

  it("caps total merge-tag substitutions per render even when each substituted value is short", () => {
    const rendered = renderMergeTagsHtml(
      `${"{{a}}".repeat(12_000)}<p>end</p>`,
      {
        fields: { a: "x" },
      }
    );

    assert.strictEqual(
      rendered,
      `${"x".repeat(MAX_MERGE_TAG_SUBSTITUTIONS)}<p>end</p>`
    );
  });

  it("bounds subject merge-tag expansion and stops expanding monotonically once the cap is reached", () => {
    const rendered = renderMergeTagsSubject("{{a}}".repeat(40), {
      fields: { a: "a".repeat(500) },
    });

    assert.isAtMost(rendered.length, MAX_MERGE_TAG_SUBJECT_LENGTH);
    assert.strictEqual(rendered, "a".repeat(500));

    const withSuffix = renderMergeTagsSubject(
      `${"{{a}}".repeat(38)}:{{b}}:end`,
      {
        fields: { a: "a".repeat(500), b: "tail" },
      }
    );

    assert.isAtMost(withSuffix.length, MAX_MERGE_TAG_SUBJECT_LENGTH);
    assert.strictEqual(withSuffix, `${"a".repeat(500)}::end`);
  });

  it("produces byte-identical output from compiled HTML and subject merge-tag templates across state-invariant and fallback cases", () => {
    const htmlTemplates = [
      '<p>Hello {{ first_name | default: "friend" }}, email {{ email }}</p>',
      "<p data-prefix=pre-{{ first_name }} title=\"{{ first_name }}\" data-sq='{{ first_name }}'>{{ first_name }}</p>",
      "<p title={{ first_name }}>non-state-invariant unquoted start</p>",
      "<!-- {{ first_name }} --><p>Hello {{ first_name }}</p>",
      `${"{{a}}".repeat(600)}<p>tail</p>`,
    ];

    const contexts = [
      {
        email: "ada@example.com",
        fields: { a: "x", first_name: "Ada <3 & Co" },
      },
      { email: "bob@example.com", fields: { a: "x", first_name: "" } },
      {
        email: "carol@example.com",
        fields: { a: "x", first_name: "Ada onclick=alert(1)" },
      },
    ];

    for (const template of htmlTemplates) {
      const compiled = compileHtmlMergeTags(template);

      for (const context of contexts) {
        assert.strictEqual(
          renderCompiledHtmlMergeTags(template, compiled, context),
          renderMergeTagsHtml(template, context)
        );
      }
    }

    assert.isTrue(compileHtmlMergeTags(htmlTemplates[0] ?? "").stateInvariant);
    assert.isTrue(compileHtmlMergeTags(htmlTemplates[1] ?? "").stateInvariant);
    assert.isFalse(compileHtmlMergeTags(htmlTemplates[2] ?? "").stateInvariant);
    assert.isFalse(compileHtmlMergeTags(htmlTemplates[3] ?? "").stateInvariant);

    const subjectTemplates = [
      "Welcome {{ first_name | 'friend' }} ({{ email }})",
      "Header {{ first_name }}\r\nBcc: nope@example.com",
      `${"{{a}}".repeat(40)}:{{ first_name }}`,
    ];

    for (const subject of subjectTemplates) {
      const compiled = compileSubjectMergeTags(subject);

      for (const context of [
        {
          email: "ada@example.com",
          fields: { a: "a".repeat(500), first_name: "Ada\r\nEvil" },
        },
        { email: "bob@example.com", fields: { a: "x", first_name: "" } },
      ]) {
        assert.strictEqual(
          renderCompiledSubjectMergeTags(subject, compiled, context),
          renderMergeTagsSubject(subject, context)
        );
      }
    }
  });

  it("renders plain-text merge tags raw and enforces length limits with compiled parity", () => {
    const context = {
      email: "ada@example.com",
      fields: {
        first_name: "Ada & Grace <VIP>\nLine 2",
        plan: "a".repeat(120_000),
      },
    };

    const template =
      "Hello {{ first_name | default: 'there' }} ({{ email }})\nPlan: {{ missing | default: 'free' }}";

    const expected =
      "Hello Ada & Grace <VIP>\nLine 2 (ada@example.com)\nPlan: free";

    assert.strictEqual(renderMergeTagsText(template, context), expected);
    assert.strictEqual(
      renderCompiledTextMergeTags(
        template,
        compileTextMergeTags(template),
        context
      ),
      expected
    );

    const amplified = "{{ plan }}".repeat(6);
    const renderedAmplified = renderMergeTagsText(amplified, context);

    assert.isAtMost(renderedAmplified.length, MAX_MERGE_TAG_HTML_LENGTH);
    assert.strictEqual(
      renderCompiledTextMergeTags(
        amplified,
        compileTextMergeTags(amplified),
        context
      ),
      renderedAmplified
    );
  });

  it("renders event.* scalar and nested merge tags across HTML, subject, and plain text with escaping, fallbacks, and prototype guards", () => {
    const context = {
      email: "ada@example.com",
      event: {
        amount: 49.5,
        cart: { currency: "USD", items_count: 3 },
        empty_str: "",
        flag: true,
        list: ["a", "b"],
        missing_val: null,
        nested_obj: { raw: "<b>bold</b>" },
        order_id: "ORD-42",
        xss: '<script>alert("x")</script>',
      },
      fields: { first_name: "Ada" },
    };

    assert.strictEqual(
      renderMergeTagsSubject(
        "Order {{ event.order_id }} ({{ event.cart.currency }} {{ event.amount }}) {{ event.missing | default: 'fallback' }}",
        context
      ),
      "Order ORD-42 (USD 49.5) fallback"
    );

    assert.strictEqual(
      renderMergeTagsHtml(
        '<p>{{ event.order_id }} {{ event.flag }} {{ event.cart.items_count }} {{ event.xss }} {{ event.missing_val | default: "none" }} {{ event.list | default: "skip-arr" }} {{ event.nested_obj | default: "skip-obj" }} {{ event.empty_str | default: "empty-fb" }}</p>',
        context
      ),
      "<p>ORD-42 true 3 &lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; none skip-arr skip-obj empty-fb</p>"
    );

    assert.strictEqual(
      renderMergeTagsText(
        "Order {{ event.order_id }}: {{ event.xss }} ({{ event.cart.currency }})",
        context
      ),
      'Order ORD-42: <script>alert("x")</script> (USD)'
    );

    assert.strictEqual(
      renderMergeTagsHtml(
        "<p>{{ event.__proto__ | default: 'blocked' }} {{ event.constructor | default: 'blocked' }} {{ event.prototype | default: 'blocked' }} {{ event.cart.__proto__ | default: 'blocked' }}</p>",
        context
      ),
      "<p>blocked blocked blocked blocked</p>"
    );

    const htmlTpl =
      '<p title="{{ event.xss }}">{{ event.order_id }} / {{ event.cart.currency }} / {{ event.unknown | default: "N/A" }}</p>';

    assert.strictEqual(
      renderCompiledHtmlMergeTags(
        htmlTpl,
        compileHtmlMergeTags(htmlTpl),
        context
      ),
      renderMergeTagsHtml(htmlTpl, context)
    );

    const subjTpl =
      "Hi {{ first_name }}: {{ event.order_id }} ({{ event.xss }})";

    assert.strictEqual(
      renderCompiledSubjectMergeTags(
        subjTpl,
        compileSubjectMergeTags(subjTpl),
        context
      ),
      renderMergeTagsSubject(subjTpl, context)
    );

    const textTpl =
      "Order {{ event.order_id }} {{ event.missing | default: 'none' }}";

    assert.strictEqual(
      renderCompiledTextMergeTags(
        textTpl,
        compileTextMergeTags(textTpl),
        context
      ),
      renderMergeTagsText(textTpl, context)
    );
  });

  it("detects Liquid output tags, control tags, both, and plain text", () => {
    assert.isTrue(hasLiquidSyntax("Hello {{ first_name }}"));
    assert.isTrue(hasLiquidSyntax("{% if vip %}VIP{% endif %}"));
    assert.isTrue(
      hasLiquidSyntax("{% if first_name %}Hi {{ first_name }}{% endif %}")
    );
    assert.isFalse(hasLiquidSyntax("Plain text with {braces} and % signs"));
    assert.isFalse(hasLiquidSyntax(""));
  });
});
