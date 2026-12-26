import { assert, describe, it } from "@effect/vitest";

import { parseLiquidTemplate } from "./liquid-parser.ts";
import {
  compileHtmlMergeTags,
  compileSubjectMergeTags,
  compileTextMergeTags,
  MAX_LIQUID_DIAGNOSTICS,
  MAX_LIQUID_LOOP_ITEMS,
  MAX_LIQUID_TOTAL_ITERATIONS,
  MAX_MERGE_TAG_HTML_LENGTH,
  MAX_MERGE_TAG_SUBJECT_LENGTH,
  renderCompiledHtmlMergeTags,
  renderCompiledSubjectMergeTags,
  renderCompiledTextMergeTags,
  renderMergeTagsHtml,
  renderMergeTagsSubject,
  renderMergeTagsText,
  validateLiquidSyntax,
} from "./merge-tags.ts";

const JS_SCHEME = `${"java"}script:`;
const JS_XSS_URL = `${JS_SCHEME}alert(1)`;
const MAX_LINEAR_PARSE_MS = 500;

describe("bounded Liquid-subset engine", () => {
  it("supports contact.* and nested variable paths alongside legacy merge tags", () => {
    const context = {
      email: "ada@example.com",
      event: { order: { id: "ORD-9" } },
      fields: { first_name: "Ada", plan: "pro" },
      variables: {
        customer: { address: { city: "London" }, name: "Ada Lovelace" },
        tags: ["vip", "annual"],
      },
    };

    assert.strictEqual(
      renderMergeTagsSubject(
        "Hi {{ contact.first_name }} ({{ contact.email }}), {{ contact.fields.plan }}, {{ customer.address.city }}, tag0={{ tags[0] }}, order={{ event.order.id | default: 'N/A' }}",
        context
      ),
      "Hi Ada (ada@example.com), pro, London, tag0=vip, order=ORD-9"
    );
  });

  it("evaluates if / elsif / else / endif with truthiness, comparisons, contains, and boolean precedence", () => {
    const template =
      "{% if plan == 'enterprise' %}Enterprise{% elsif plan == 'pro' and seats >= 5 %}Pro Team{% elsif plan == 'pro' or trial %}Pro Solo{% else %}Free{% endif %}";

    assert.strictEqual(
      renderMergeTagsText(template, {
        fields: { plan: "enterprise", seats: 1 },
      }),
      "Enterprise"
    );
    assert.strictEqual(
      renderMergeTagsText(template, { fields: { plan: "pro", seats: 10 } }),
      "Pro Team"
    );
    assert.strictEqual(
      renderMergeTagsText(template, { fields: { plan: "pro", seats: 2 } }),
      "Pro Solo"
    );
    assert.strictEqual(
      renderMergeTagsText(template, { fields: { plan: "free", trial: true } }),
      "Pro Solo"
    );
    assert.strictEqual(
      renderMergeTagsText(template, { fields: { plan: "free", trial: false } }),
      "Free"
    );

    const precedence =
      "{% if (a or b) and not c %}yes{% else %}no{% endif %}|{% if a or b and c %}yes{% else %}no{% endif %}";

    assert.strictEqual(
      renderMergeTagsText(precedence, {
        fields: { a: true, b: false, c: false },
      }),
      "yes|yes"
    );
    assert.strictEqual(
      renderMergeTagsText(precedence, {
        fields: { a: false, b: true, c: true },
      }),
      "no|yes"
    );

    const operators =
      "{% if score > 10 and score <= 20 and code != 'bad' and title contains 'VIP' and tags contains 'gold' and empty_list == empty and items != empty %}ok{% endif %}";

    assert.strictEqual(
      renderMergeTagsText(operators, {
        variables: {
          code: "good",
          empty_list: [],
          items: [1],
          score: 15,
          tags: ["silver", "gold"],
          title: "Welcome VIP Member",
        },
      }),
      "ok"
    );

    assert.strictEqual(
      renderMergeTagsText(
        "{% if missing >= 0 or missing <= 0 or missing < 1 or missing > -1 %}bad{% else %}safe{% endif %}",
        {}
      ),
      "safe"
    );

    assert.strictEqual(
      renderMergeTagsText(
        "{% if zero %}z-true{% endif %}-{% if empty_str %}e-true{% else %}e-false{% endif %}-{% if empty_arr %}a-true{% else %}a-false{% endif %}-{% if missing == null %}n-true{% endif %}",
        { variables: { empty_arr: [], empty_str: "", zero: 0 } }
      ),
      "z-true-e-false-a-false-n-true"
    );
  });

  it("renders for loops with forloop metadata, else branch, limit, offset, reversed, and whitespace trim", () => {
    const context = {
      variables: {
        empty_items: [],
        items: [
          { name: "Alpha", price: 10 },
          { name: "Beta", price: 20 },
          { name: "Gamma", price: 30 },
          { name: "Delta", price: 40 },
        ],
      },
    };

    const basic =
      "{% for item in items limit: 2 offset: 1 %}{{ forloop.index }}/{{ forloop.index0 }}/{{ forloop.length }}({{ forloop.first }},{{ forloop.last }}):{{ item.name }}{% if not forloop.last %};{% endif %}{% endfor %}";

    assert.strictEqual(
      renderMergeTagsText(basic, context),
      "1/0/2(true,false):Beta;2/1/2(false,true):Gamma"
    );

    assert.strictEqual(
      renderMergeTagsText(
        "{% for item in items reversed limit: 2 %}{{ item.name }},{% endfor %}",
        context
      ),
      "Delta,Gamma,"
    );

    assert.strictEqual(
      renderMergeTagsText(
        "{% for item in empty_items %}{{ item.name }}{% else %}No items{% endfor %}",
        context
      ),
      "No items"
    );

    assert.strictEqual(
      renderMergeTagsText(
        "{% for item in missing %}{{ item }}{% else %}Fallback{% endfor %}|{% for item in not_arr %}{{ item }}{% else %}NonArray{% endfor %}",
        { variables: { not_arr: "hello" } }
      ),
      "Fallback|NonArray"
    );

    assert.strictEqual(
      renderMergeTagsText(
        "Items:  {%- for item in items limit: 2 -%}  {{- item.name -}}{%- if not forloop.last -%}, {% endif -%}{%- endfor -%}",
        context
      ),
      "Items:Alpha, Beta"
    );
  });

  it("supports nested loops with parentloop and strictly enforces depth, item, iteration, operation, and output caps", () => {
    const nested =
      "{% for group in groups %}[{{ group.name }}:{% for item in group.items %}{{ forloop.parentloop.index }}.{{ forloop.index }}={{ item }}{% if not forloop.last %},{% endif %}{% endfor %}]{% endfor %}";

    assert.strictEqual(
      renderMergeTagsText(nested, {
        variables: {
          groups: [
            { items: ["a", "b"], name: "G1" },
            { items: ["c"], name: "G2" },
          ],
        },
      }),
      "[G1:1.1=a,1.2=b][G2:2.1=c]"
    );

    const depth4 =
      "{% for a in l1 %}{% for b in l2 %}{% for c in l3 %}OK{% for d in l4 %}TOO_DEEP{% endfor %}{% endfor %}{% endfor %}{% endfor %}";

    const depth4Rendered = renderMergeTagsText(depth4, {
      variables: { l1: [1], l2: [1], l3: [1], l4: [1] },
    });

    assert.strictEqual(depth4Rendered, "OK");

    const bigList = Array.from({ length: 150 }, (_, i) => i + 1);

    const perLoopRendered = renderMergeTagsText(
      "{% for n in list %}x{% endfor %}",
      { variables: { list: bigList } }
    );

    assert.strictEqual(perLoopRendered.length, MAX_LIQUID_LOOP_ITEMS);

    const totalIterRendered = renderMergeTagsText(
      "{% for a in outer %}{% for b in inner %}x{% endfor %}{% endfor %}",
      {
        variables: {
          inner: Array.from({ length: 100 }, (_, i) => i),
          outer: Array.from({ length: 10 }, (_, i) => i),
        },
      }
    );

    assert.isAtMost(totalIterRendered.length, MAX_LIQUID_TOTAL_ITERATIONS);
    assert.isAbove(totalIterRendered.length, 400);

    const literalChunk = "A".repeat(10_000);

    const amplifiedHtml = renderMergeTagsHtml(
      `{% for n in list %}<p>${literalChunk}</p>{% endfor %}`,
      { variables: { list: Array.from({ length: 100 }, (_, i) => i) } }
    );

    assert.isAtMost(amplifiedHtml.length, MAX_MERGE_TAG_HTML_LENGTH);

    const amplifiedSubject = renderMergeTagsSubject(
      "{% for n in list %}{{ chunk }}{% endfor %}",
      {
        variables: {
          chunk: "S".repeat(200),
          list: Array.from({ length: 20 }, (_, i) => i),
        },
      }
    );

    assert.isAtMost(amplifiedSubject.length, MAX_MERGE_TAG_SUBJECT_LENGTH);
  });

  it("applies deterministic date, currency/money, and chained string/numeric filters safely", () => {
    const context = {
      variables: {
        bad_date: "2026-02-30",
        blank: "   ",
        created_at: "2026-05-04T14:05:09Z",
        epoch_sec: 1_777_903_509,
        items: ["a", "b", "c"],
        label: "  hELLO wORLD  ",
        offset_date: "2026-05-04T16:05:09+02:00",
        pi: Math.PI,
        price: 1234.5,
      },
    };

    assert.strictEqual(
      renderMergeTagsText(
        "{{ created_at | date: '%Y-%m-%d' }}|{{ created_at | date: '%B %d, %Y' }}|{{ created_at | date: '%b %e, %Y %H:%M %Z' }}|{{ offset_date | date: '%F %T' }}|{{ epoch_sec | date: '%Y-%m-%d' }}|{{ bad_date | date: '%Y-%m-%d' }}|{{ missing_date | date: '%Y-%m-%d' | default: 'TBD' }}",
        context
      ),
      "2026-05-04|May 04, 2026|May  4, 2026 14:05 UTC|2026-05-04 14:05:09|2026-05-04|2026-02-30|TBD"
    );

    assert.strictEqual(
      renderMergeTagsText(
        "{{ price | currency: 'USD', 'en-US' }}|{{ 19.5 | money: 'GBP', 'en-GB' }}|{{ 100 | currency: 'BAD!', 'bad_locale!!' }}|{{ 'not-num' | currency: 'USD' }}|{{ missing | currency: 'USD' | default: '$0.00' }}",
        context
      ),
      "$1,234.50|£19.50|$100.00|not-num|$0.00"
    );

    assert.strictEqual(
      renderMergeTagsText(
        "{{ label | strip | upcase }}|{{ label | strip | downcase }}|{{ label | strip | capitalize }}|{{ 'Hello World!' | truncate: 8 }}|{{ 'Hello World!' | truncate: 8, '…' }}|{{ items | size }}|{{ pi | round: 2 }}|{{ pi | round }}|{{ blank | default: 'guest' | upcase }}",
        context
      ),
      "HELLO WORLD|hello world|Hello world|Hello...|Hello W…|3|3.14|3|GUEST"
    );
  });

  it("prevents XSS, unquoted attribute breakout, and javascript:/vbscript:/data: URL injection inside loops and filters", () => {
    const template =
      '{% for item in items %}<a href="{{ item.url }}" data-label={{ item.name }} title="{{ item.name }}">{{ item.name }}</a><img src="{{ item.img }}"><a href="java{{ item.part }}">split</a>{% endfor %}';

    const context = {
      variables: {
        items: [
          {
            img: "data:text/html,<script>alert(1)</script>",
            name: '<b>X</b> onclick="alert(1)"',
            part: "script:alert(1)",
            url: "  JaVa\tScRiPt:alert(1)",
          },
          {
            img: "https://cdn.example.com/ok.png",
            name: "Safe Item",
            part: "docs",
            url: "https://example.com/order?id=1&ref=2",
          },
          {
            img: "vbscript:msgbox(1)",
            name: "Mail",
            part: "script:void(0)",
            url: "mailto:hi@example.com",
          },
        ],
      },
    };

    const rendered = renderMergeTagsHtml(template, context);

    assert.isFalse(rendered.toLowerCase().includes(JS_SCHEME));
    assert.isFalse(rendered.toLowerCase().includes("vbscript:"));
    assert.isFalse(rendered.toLowerCase().includes("data:text/html"));
    assert.include(
      rendered,
      '<a href="" data-label=&lt;b&gt;X&lt;/b&gt;&#32;onclick&#61;&quot;alert(1)&quot; title="&lt;b&gt;X&lt;/b&gt; onclick=&quot;alert(1)&quot;">&lt;b&gt;X&lt;/b&gt; onclick=&quot;alert(1)&quot;</a><img src=""><a href="java">split</a>'
    );
    assert.include(
      rendered,
      '<a href="https://example.com/order?id=1&amp;ref=2" data-label=Safe&#32;Item title="Safe Item">Safe Item</a><img src="https://cdn.example.com/ok.png"><a href="javadocs">split</a>'
    );
    assert.include(rendered, '<a href="mailto:hi@example.com"');

    const flatHref = '<a href="{{ url | strip | downcase }}">Go</a>';
    const flatCtx = { fields: { url: "  JAVASCRIPT:alert(1)  " } };
    const compiledFlat = compileHtmlMergeTags(flatHref);

    assert.isFalse(compiledFlat.stateInvariant);
    assert.strictEqual(
      renderMergeTagsHtml(flatHref, flatCtx),
      '<a href="">Go</a>'
    );
    assert.strictEqual(
      renderCompiledHtmlMergeTags(flatHref, compiledFlat, flatCtx),
      '<a href="">Go</a>'
    );

    const untakenBranch =
      '{% if false %}<div title="{% endif %}<p title={{ evil }}>ok</p>';

    assert.strictEqual(
      renderMergeTagsHtml(untakenBranch, {
        fields: { evil: "Ada onclick=alert(1)" },
      }),
      "<p title=Ada&#32;onclick&#61;alert(1)>ok</p>"
    );
  });

  it("blocks prototype-chain traversal across all contexts, loops, conditions, and filter arguments", () => {
    const context = {
      event: { a: { b: "ok" } },
      fields: { first_name: "Ada" },
      variables: {
        items: [{ name: "Widget" }],
        obj: { safe: "yes" },
      },
    };

    const rendered = renderMergeTagsText(
      "[{{ __proto__ }}][{{ constructor }}][{{ prototype }}][{{ obj.__proto__ }}][{{ obj.constructor }}][{{ obj.prototype }}][{{ contact.__proto__ }}][{% for item in items %}{{ item.constructor }}{{ item.__proto__ }}{{ forloop.constructor }}{% endfor %}][{% if obj.constructor %}bad{% else %}safe{% endif %}]",
      context
    );

    assert.strictEqual(rendered, "[][][][][][][][][safe]");
  });

  it("degrades malformed and unclosed Liquid tags safely and reports structured diagnostics via validateLiquidSyntax", () => {
    const okValidation = validateLiquidSyntax(
      "{% if items.size > 0 %}{% for item in items limit: 5 %}{{ item.name | upcase }}{% endfor %}{% else %}None{% endif %}"
    );

    assert.isTrue(okValidation.valid);
    assert.lengthOf(okValidation.diagnostics, 0);

    const unclosedIf = "Hi {% if vip %}{{ first_name }}";

    assert.strictEqual(
      renderMergeTagsText(unclosedIf, { fields: { first_name: "Ada" } }),
      "Hi {% if vip %}Ada"
    );

    const unclosedIfDiag = validateLiquidSyntax(unclosedIf);

    assert.isFalse(unclosedIfDiag.valid);
    assert.isTrue(
      unclosedIfDiag.diagnostics.some((d) => d.code === "unclosed_tag")
    );

    const unclosedFor = "Start {% for x in items %}REPEAT";

    assert.strictEqual(
      renderMergeTagsText(unclosedFor, {
        variables: { items: [1, 2, 3, 4, 5] },
      }),
      "Start {% for x in items %}REPEAT"
    );

    const unsupported = "{% assign x = 1 %}{{ x }}";
    const unsupportedDiag = validateLiquidSyntax(unsupported);

    assert.isFalse(unsupportedDiag.valid);
    assert.isTrue(
      unsupportedDiag.diagnostics.some((d) => d.code === "unknown_tag")
    );

    const mismatched = "{% if a %}{% for x in items %}{% endif %}{% endfor %}";
    const mismatchedDiag = validateLiquidSyntax(mismatched);

    assert.isFalse(mismatchedDiag.valid);
    assert.isTrue(
      mismatchedDiag.diagnostics.some((d) => d.code === "mismatched_tag")
    );

    const protoDiag = validateLiquidSyntax("{{ event.constructor }}");

    assert.isFalse(protoDiag.valid);
    assert.isTrue(
      protoDiag.diagnostics.some((d) => d.code === "forbidden_property")
    );

    const unknownFilterDiag = validateLiquidSyntax(
      "{{ name | upcase | custom_nope }}"
    );

    assert.isTrue(unknownFilterDiag.valid);
    assert.isTrue(
      unknownFilterDiag.diagnostics.some(
        (d) => d.code === "unknown_filter" && d.severity === "warning"
      )
    );

    const deepLoopsDiag = validateLiquidSyntax(
      "{% for a in x %}{% for b in x %}{% for c in x %}{% for d in x %}{% endfor %}{% endfor %}{% endfor %}{% endfor %}"
    );

    assert.isFalse(deepLoopsDiag.valid);
    assert.isTrue(
      deepLoopsDiag.diagnostics.some(
        (d) => d.code === "max_loop_depth_exceeded"
      )
    );
  });

  it("maintains byte-identical parity between compiled and uncompiled HTML, subject, and text Liquid templates", () => {
    const context = {
      email: "ada@example.com",
      fields: { first_name: "Ada", vip: true },
      variables: {
        items: [
          { name: "Pro <Plan>", price: 49.5, url: "https://example.com/pro" },
          { name: "Addon", price: 10, url: JS_XSS_URL },
        ],
      },
    };

    const htmlTpl =
      '{% if vip %}<p>Hi {{ first_name | upcase }}</p>{% endif %}<ul>{% for item in items %}<li><a href="{{ item.url }}">{{ item.name }}: {{ item.price | currency: "USD" }}</a></li>{% endfor %}</ul>';

    assert.strictEqual(
      renderCompiledHtmlMergeTags(
        htmlTpl,
        compileHtmlMergeTags(htmlTpl),
        context
      ),
      renderMergeTagsHtml(htmlTpl, context)
    );

    const subjTpl =
      "{% if vip %}VIP: {% endif %}Receipt for {{ first_name }} ({{ items | size }} items)\r\nInject: no";

    assert.strictEqual(
      renderCompiledSubjectMergeTags(
        subjTpl,
        compileSubjectMergeTags(subjTpl),
        context
      ),
      renderMergeTagsSubject(subjTpl, context)
    );

    const textTpl =
      "Hello {{ first_name }}\n{% for item in items %}- {{ item.name }} ({{ item.price | currency }})\n{% endfor %}";

    assert.strictEqual(
      renderCompiledTextMergeTags(
        textTpl,
        compileTextMergeTags(textTpl),
        context
      ),
      renderMergeTagsText(textTpl, context)
    );
  });

  it("blocks entity-obfuscated and whitespace-prefixed javascript: URL payloads across quoted and unquoted attributes", () => {
    const cases: readonly {
      readonly context: { readonly fields: Record<string, string> };
      readonly expected: string;
      readonly template: string;
    }[] = [
      {
        context: { fields: { a: " ", b: JS_XSS_URL } },
        expected: "<a href=&#32;>click</a>",
        template: "<a href={{ a }}{{ b }}>click</a>",
      },
      {
        context: { fields: { url: JS_XSS_URL } },
        expected: '<a href="&#x09;">click</a>',
        template: '<a href="&#x09;{{ url }}">click</a>',
      },
      {
        context: { fields: { p: "alert(1)" } },
        expected: '<a href="&#x6a;avascript:">click</a>',
        template: '<a href="&#x6a;avascript:{{ p }}">click</a>',
      },
      {
        context: { fields: { p: "alert(1)" } },
        expected: '<a href="javascript&#x3a;">click</a>',
        template: '<a href="javascript&#x3a;{{ p }}">click</a>',
      },
      {
        context: { fields: { p: "alert(1)" } },
        expected: '<a href="&#X6A;avascript&colon;">click</a>',
        template: '<a href="&#X6A;avascript&colon;{{ p }}">click</a>',
      },
      {
        context: { fields: { url: JS_XSS_URL } },
        expected: '<a href="&tab;&newline;&#x0a;">click</a>',
        template: '<a href="&tab;&newline;&#x0a;{{ url }}">click</a>',
      },
      {
        context: { fields: { p: "alert(1)" } },
        expected: `<a href="${"&#32;".repeat(20)}javascript:">click</a>`,
        template: `<a href="${"&#32;".repeat(20)}javascript:{{ p }}">click</a>`,
      },
      {
        context: { fields: { url: JS_XSS_URL } },
        expected: '<a href="&#x09">click</a>',
        template: '<a href="&#x09{{ url }}">click</a>',
      },
      {
        context: { fields: { id: "42" } },
        expected: '<a href="https&#x3a;//example.com/42">ok</a>',
        template: '<a href="https&#x3a;//example.com/{{ id }}">ok</a>',
      },
      {
        context: { fields: { id: "42" } },
        expected: '<a href="&sol;orders/42">ok</a>',
        template: '<a href="&sol;orders/{{ id }}">ok</a>',
      },
    ];

    for (const testCase of cases) {
      assert.strictEqual(
        renderMergeTagsHtml(testCase.template, testCase.context),
        testCase.expected
      );
    }
  });

  it("parses repeated unclosed delimiters, deep nesting, and long boolean chains in linear time without throwing", () => {
    const unclosedBlocks = "{% ".repeat(20_000);
    const blockStart = Date.now();
    const blockProgram = parseLiquidTemplate(unclosedBlocks);
    const blockElapsedMs = Date.now() - blockStart;

    assert.isBelow(blockElapsedMs, MAX_LINEAR_PARSE_MS);
    assert.lengthOf(blockProgram.diagnostics, MAX_LIQUID_DIAGNOSTICS);

    const unclosedOutputs = "{{ ".repeat(20_000);
    const outputStart = Date.now();
    const outputProgram = parseLiquidTemplate(unclosedOutputs);
    const outputElapsedMs = Date.now() - outputStart;

    assert.isBelow(outputElapsedMs, MAX_LINEAR_PARSE_MS);
    assert.lengthOf(outputProgram.diagnostics, MAX_LIQUID_DIAGNOSTICS);

    const trailingQuoteBlock = `${"{% ".repeat(20_000)}"%}`;
    const trailingQuoteBlockStart = Date.now();
    const trailingQuoteBlockProgram = parseLiquidTemplate(trailingQuoteBlock);
    const trailingQuoteBlockElapsedMs = Date.now() - trailingQuoteBlockStart;

    assert.isBelow(trailingQuoteBlockElapsedMs, MAX_LINEAR_PARSE_MS);
    assert.lengthOf(
      trailingQuoteBlockProgram.diagnostics,
      MAX_LIQUID_DIAGNOSTICS
    );

    const trailingCloseOutput = `${"{{ ".repeat(20_000)}}}`;
    const trailingCloseOutputStart = Date.now();
    const trailingCloseOutputProgram = parseLiquidTemplate(trailingCloseOutput);
    const trailingCloseOutputElapsedMs = Date.now() - trailingCloseOutputStart;

    assert.isBelow(trailingCloseOutputElapsedMs, MAX_LINEAR_PARSE_MS);
    assert.lengthOf(
      trailingCloseOutputProgram.diagnostics,
      MAX_LIQUID_DIAGNOSTICS
    );

    const quotedUnclosedBlocks = `${"{% '".repeat(20_000)}%}`;
    const quotedBlocksStart = Date.now();
    const quotedBlocksProgram = parseLiquidTemplate(quotedUnclosedBlocks);
    const quotedBlocksElapsedMs = Date.now() - quotedBlocksStart;

    assert.isBelow(quotedBlocksElapsedMs, MAX_LINEAR_PARSE_MS);
    assert.lengthOf(quotedBlocksProgram.diagnostics, MAX_LIQUID_DIAGNOSTICS);

    const compileOutputStart = Date.now();
    const compiledTrailingOutput = compileHtmlMergeTags(trailingCloseOutput);
    const compileOutputElapsedMs = Date.now() - compileOutputStart;

    assert.isBelow(compileOutputElapsedMs, MAX_LINEAR_PARSE_MS);
    assert.isTrue(compiledTrailingOutput.stateInvariant);
    assert.lengthOf(compiledTrailingOutput.tags, 0);

    const longChain = `{% if ${Array.from({ length: 40_000 }, () => "true").join(" and ")} %}ok{% endif %}`;
    const chainStart = Date.now();
    const chainProgram = parseLiquidTemplate(longChain);
    const chainRendered = renderMergeTagsText(longChain, {});
    const chainElapsedMs = Date.now() - chainStart;

    assert.isBelow(chainElapsedMs, MAX_LINEAR_PARSE_MS);
    assert.isTrue(
      chainProgram.diagnostics.some((d) => d.code === "invalid_tag")
    );
    assert.strictEqual(chainRendered, longChain);

    const deepIfs = "{% if true %}".repeat(500);
    const deepProgram = parseLiquidTemplate(deepIfs);

    assert.isTrue(
      deepProgram.diagnostics.some(
        (d) => d.code === "max_nesting_depth_exceeded"
      )
    );
    assert.strictEqual(renderMergeTagsText(deepIfs, {}), deepIfs);

    const manyOpsCondition = Array.from({ length: 15 }, () => "a == 1").join(
      " and "
    );

    const manyOpsTemplate = `{% for x in items %}{% if ${manyOpsCondition} %}Y{% endif %}{% endfor %}`;

    const manyOpsRendered = renderMergeTagsText(manyOpsTemplate, {
      variables: {
        a: 1,
        items: Array.from({ length: 100 }, (_, i) => i),
      },
    });

    assert.isAbove(manyOpsRendered.length, 50);
    assert.isBelow(manyOpsRendered.length, 100);
    assert.strictEqual(manyOpsRendered, "Y".repeat(manyOpsRendered.length));
  });

  it("resolves transactional variables named event, contact, and field alongside native namespaces", () => {
    const txContext = {
      email: "recipient@example.com",
      variables: {
        contact: { email: "fallback@example.com", name: "Ada" },
        event: { title: "Demo Call" },
        field: { label: "Size" },
      },
    };

    assert.strictEqual(
      renderMergeTagsText(
        "{{ event.title }}|{{ contact.name }}|{{ contact.email }}|{{ field.label }}",
        txContext
      ),
      "Demo Call|Ada|recipient@example.com|Size"
    );

    assert.strictEqual(
      renderMergeTagsText("{{ contact.email }}", {
        variables: { contact: { email: "fallback@example.com" } },
      }),
      "fallback@example.com"
    );

    assert.strictEqual(
      renderMergeTagsText("{{ event.id }}|{{ event.title }}", {
        event: { id: "evt_1" },
        variables: { event: { title: "Demo Call" } },
      }),
      "evt_1|Demo Call"
    );
  });

  it("preserves legacy multi-word and colon-containing fallbacks when the pipe is not a valid Liquid filter chain", () => {
    assert.strictEqual(
      renderMergeTagsText(
        "{{ first_name | Default User }}|{{ first_name | Money Saver }}|{{ first_name | Round Table }}|{{ first_name | friend: VIP }}",
        {}
      ),
      "Default User|Money Saver|Round Table|friend: VIP"
    );
  });

  it("parses date values with strict UTC determinism across ISO, RFC 2822, numeric epochs, and pass-through strings", () => {
    assert.strictEqual(
      renderMergeTagsText(
        "{{ iso_lower | date: '%Y-%m-%d %H:%M:%S' }}|{{ iso_space_short | date: '%Y-%m-%d %H:%M:%S' }}|{{ rfc_gmt | date: '%Y-%m-%d %H:%M:%S' }}|{{ rfc_offset | date: '%Y-%m-%d %H:%M:%S' }}|{{ human | date: '%Y-%m-%d' }}|{{ zero_str | date: '%Y-%m-%d' }}|{{ zero_num | date: '%Y-%m-%d' }}",
        {
          variables: {
            human: "May 4, 2026",
            iso_lower: "2026-05-04t14:05:09",
            iso_space_short: "2026-05-04 14:05",
            rfc_gmt: "Mon, 04 May 2026 14:05:09 GMT",
            rfc_offset: "Mon, 04 May 2026 16:05:09 +0200",
            zero_num: 0,
            zero_str: "0",
          },
        }
      ),
      "2026-05-04 14:05:09|2026-05-04 14:05:00|2026-05-04 14:05:09|2026-05-04 14:05:09|May 4, 2026|0|1970-01-01"
    );
  });
});
