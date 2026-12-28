import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

const SRC_DIR = import.meta.dirname;

const KUMO_STYLES_DIR = path.resolve(
  SRC_DIR,
  "../node_modules/@cloudflare/kumo/dist/styles"
);

const THEME_BLOCK = /@theme(?:\s+inline)?\s*\{(?<body>[^{}]*)\}/gu;
const KUMO_COLOR_VAR = /--color-(?<token>kumo-[a-z0-9-]+)\s*:/gu;
const KUMO_TEXT_COLOR_VAR = /--text-color-(?<token>kumo-[a-z0-9-]+)\s*:/gu;
const JS_COMMENTS = /\/\*[\s\S]*?\*\/|(?<![:\\])\/\/[^\n]*/gu;
const CSS_COMMENTS = /\/\*[\s\S]*?\*\//gu;

const KUMO_UTILITY_CLASS =
  /\b(?<prefix>bg|text|border|ring|stroke|fill|divide|outline|decoration|from|to|via|placeholder|accent|caret|shadow)-(?<token>kumo-[a-z0-9-]+)\b/gu;

const BANNED_UTILITY_CLASS =
  /\b(?:font-bold|tracking-(?:tighter|tight|normal|wide|wider|widest|\[[^\]]+\])|transition-colors)\b/gu;

const INPUT_TAG_START = /<(?:Input|input|Textarea|textarea|FormField)\b/gu;
const KUMO_INPUT_TAG_START = /<Input(?=\s|>)/gu;
const RAW_KUMO_BUTTON_TAG_START = /<Button(?=\s|>)/gu;
const BUTTON_TAG_START = /<(?:Button|BusyButton|LinkButton)(?=\s|>)/gu;
const PICKER_TAG_START = /<(?:SearchablePicker|LabeledSelect)(?=\s|>)/gu;
const DIV_TAG_START = /<div(?=\s|>)/gu;
const DROPDOWN_ITEM_START = /<DropdownMenu\.Item(?=\s|>)/gu;
const PRE_TAG_START = /<pre(?=\s|>)/gu;
const INLINE_MONO_TOKEN = /\bmq-inline-mono\b/u;
const LOADING_PROP = /\bloading(?:\s*=|\s|\/?>)/u;
const MAX_W_XS_TOKEN = /\bmax-w-xs\b/u;

const IMMEDIATELY_FOLLOWED_BY_PICKER =
  /^\s*<(?:SearchablePicker|LabeledSelect)\b/u;

const CHART_LIBRARY_IMPORT =
  /from\s+["'](?:@cloudflare\/kumo\/components\/chart|echarts(?:\/[^"']+)?)["']/u;

const RAW_CSS_PROPERTY_READ = /\.getPropertyValue\s*\(/u;
const RENDER_PROP = /\brender\s*=/u;
const MIN_W_0 = /\bmin-w-0\b/u;
const MAX_W_FULL = /\bmax-w-full\b/u;

const PRE_OVERFLOW_CONTAINMENT =
  /\b(?:overflow-x-auto|overflow-auto|overflow-hidden)\b/u;

const SMALL_INPUT_SIZE =
  /\bsize\s*=\s*(?:"(?:sm|xs)"|'(?:sm|xs)'|\{\s*["'](?:sm|xs)["']\s*\})/u;

const MAX_SM_TEXT_LG = /\bmax-sm:text-lg\b/u;
const MAX_SM_HEIGHT_11 = /\bmax-sm:h-11\b/u;
const POINTER_COARSE_TEXT_LG = /\bpointer-coarse:text-lg\b/u;
const POINTER_COARSE_HEIGHT_11 = /\bpointer-coarse:h-11\b/u;
const MAX_SM_FULL_WIDTH = /(?<![:\w-])max-sm:(?:w-full|flex-1)(?![\w-])/u;
const MAX_SM_JUSTIFY_CENTER = /(?<![:\w-])(?:max-sm:)?justify-center(?![\w-])/u;

const PIXEL_WIDTH_MEDIA_QUERY =
  /\(\s*(?:(?:min-|max-)?width\s*:\s*\d+(?:\.\d+)?px|width\s*[<>]=?\s*\d+(?:\.\d+)?px|\d+(?:\.\d+)?px\s*[<>]=?\s*width(?:\s*[<>]=?\s*\d+(?:\.\d+)?px)?)\s*\)|\b(?:min|max)-\[\d+(?:\.\d+)?px\]:/giu;

const POPUP_ABOVE_DIALOG_RULE =
  /:has\((?<selectors>[^)]*)\)\s*\[data-base-ui-portal\]\s*>\s*\[data-side\]\[data-align\]\s*\{\s*z-index:\s*62;/gu;

const DIALOG_SCROLL_CONTENT_RULE =
  /\[role="presentation"\]:has\(\s*>\s*\.mq-dialog-body\s*\)\s*\{(?<body>[^{}]*)\}/gu;

const DIALOG_BODY_RULE = /\.mq-dialog-body\s*\{(?<body>[^{}]*)\}/gu;

const MOBILE_INSPECTOR_Z_INDEX =
  /\.mq-auto-inspector\s*\{[^}]*position:\s*fixed;[^}]*z-index:\s*(?<zIndex>\d+);/gu;

const KICKER_MIDDOT =
  /\bkicker\s*:\s*(?:"[^"]*·[^"]*"|'[^']*·[^']*'|`[^`]*·[^`]*`)/gu;

const RAW_KUMO_SELECT_IMPORT =
  /import\s*\{[^}]*\bSelect\b[^}]*\}\s*from\s*["']@cloudflare\/kumo["']/u;

const readDashboardSourceFiles = () => {
  const entries = readdirSync(SRC_DIR, {
    encoding: "utf-8",
    recursive: true,
  });

  const files: { content: string; relativePath: string }[] = [];

  for (const entry of entries) {
    if (
      !(entry.endsWith(".ts") || entry.endsWith(".tsx")) ||
      entry.endsWith(".test.ts") ||
      entry.endsWith(".test.tsx") ||
      entry === "routeTree.gen.ts"
    ) {
      continue;
    }

    files.push({
      content: readFileSync(path.join(SRC_DIR, entry), "utf-8"),
      relativePath: entry,
    });
  }

  return files;
};

const loadDeclaredKumoTokens = () => {
  const css = [
    readFileSync(path.join(KUMO_STYLES_DIR, "theme-kumo.css"), "utf-8"),
    readFileSync(path.join(KUMO_STYLES_DIR, "kumo-binding.css"), "utf-8"),
    readFileSync(path.join(SRC_DIR, "styles.css"), "utf-8"),
  ].join("\n");

  const colorTokens = new Set<string>();
  const textColorTokens = new Set<string>();

  for (const block of css.matchAll(THEME_BLOCK)) {
    const body = block.groups?.body ?? "";

    for (const match of body.matchAll(KUMO_COLOR_VAR)) {
      const token = match.groups?.token;

      if (token) {
        colorTokens.add(token);
      }
    }

    for (const match of body.matchAll(KUMO_TEXT_COLOR_VAR)) {
      const token = match.groups?.token;

      if (token) {
        textColorTokens.add(token);
      }
    }
  }

  return { colorTokens, textColorTokens };
};

const extractOpeningTags = (source: string, tagStart: RegExp) => {
  const tags: { endIndex: number; tag: string }[] = [];

  for (const match of source.matchAll(tagStart)) {
    const start = match.index;
    let index = start + match[0].length;
    let braceDepth = 0;
    let quote: string | null = null;

    while (index < source.length) {
      const ch = source[index];

      if (quote) {
        if (ch === "\\") {
          index += 2;
          continue;
        }

        if (ch === quote) {
          quote = null;
        }
      } else if (ch === '"' || ch === "'" || ch === "`") {
        quote = ch;
      } else if (ch === "{") {
        braceDepth += 1;
      } else if (ch === "}") {
        braceDepth = Math.max(0, braceDepth - 1);
      } else if (ch === ">" && braceDepth === 0) {
        tags.push({
          endIndex: index + 1,
          tag: source.slice(start, index + 1),
        });
        break;
      }

      index += 1;
    }
  }

  return tags;
};

describe("Dashboard design-system invariants", () => {
  it("uses only Kumo utility classes backed by declared Tailwind v4 @theme tokens", () => {
    const { colorTokens, textColorTokens } = loadDeclaredKumoTokens();
    const invalid: string[] = [];

    for (const file of readDashboardSourceFiles()) {
      const code = file.content.replaceAll(JS_COMMENTS, "");

      for (const match of code.matchAll(KUMO_UTILITY_CLASS)) {
        const prefix = match.groups?.prefix;
        const token = match.groups?.token;

        if (!(prefix && token)) {
          continue;
        }

        const isValidColor = colorTokens.has(token);
        const isValidTextOnly = prefix === "text" && textColorTokens.has(token);

        if (!(isValidColor || isValidTextOnly)) {
          invalid.push(`${file.relativePath}: ${prefix}-${token}`);
        }
      }
    }

    expect(invalid).toStrictEqual([]);
  });

  it("forbids font-bold, tracking-* overrides, and hover transition-colors", () => {
    const violations: string[] = [];

    for (const file of readDashboardSourceFiles()) {
      const code = file.content.replaceAll(JS_COMMENTS, "");

      for (const match of code.matchAll(BANNED_UTILITY_CLASS)) {
        violations.push(`${file.relativePath}: ${match[0]}`);
      }
    }

    expect(violations).toStrictEqual([]);
  });

  it("never pairs inputs with mq-inline-mono (which shrinks 16px touch inputs below Safari's zoom threshold)", () => {
    const violations: string[] = [];

    for (const file of readDashboardSourceFiles()) {
      for (const { tag } of extractOpeningTags(file.content, INPUT_TAG_START)) {
        if (INLINE_MONO_TOKEN.test(tag)) {
          violations.push(`${file.relativePath}: ${tag.slice(0, 80)}`);
        }
      }
    }

    expect(violations).toStrictEqual([]);
  });

  it("never passes render= to DropdownMenu.Item (Kumo drops icon and children when render is set; use href instead)", () => {
    const violations: string[] = [];

    for (const file of readDashboardSourceFiles()) {
      const code = file.content.replaceAll(JS_COMMENTS, "");

      for (const { tag } of extractOpeningTags(code, DROPDOWN_ITEM_START)) {
        if (RENDER_PROP.test(tag)) {
          violations.push(`${file.relativePath}: ${tag.slice(0, 80)}`);
        }
      }
    }

    expect(violations).toStrictEqual([]);
  });

  it("uses rem-aligned width media queries instead of pixel widths in TS/TSX and styles.css (matching Tailwind v4 breakpoints under zoom)", () => {
    const violations: string[] = [];

    for (const file of readDashboardSourceFiles()) {
      const code = file.content.replaceAll(JS_COMMENTS, "");

      for (const match of code.matchAll(PIXEL_WIDTH_MEDIA_QUERY)) {
        violations.push(`${file.relativePath}: ${match[0]}`);
      }
    }

    const stylesCss = readFileSync(
      path.join(SRC_DIR, "styles.css"),
      "utf-8"
    ).replaceAll(CSS_COMMENTS, "");

    for (const match of stylesCss.matchAll(PIXEL_WIDTH_MEDIA_QUERY)) {
      violations.push(`styles.css: ${match[0]}`);
    }

    expect(violations).toStrictEqual([]);
  });

  it("pairs each touch text-lg variant on small <Input>s with its matching 44px touch height (preventing 16px clipping)", () => {
    const violations: string[] = [];

    for (const file of readDashboardSourceFiles()) {
      const code = file.content.replaceAll(JS_COMMENTS, "");

      for (const { tag } of extractOpeningTags(code, KUMO_INPUT_TAG_START)) {
        if (!SMALL_INPUT_SIZE.test(tag)) {
          continue;
        }

        const missingMaxSmHeight =
          MAX_SM_TEXT_LG.test(tag) && !MAX_SM_HEIGHT_11.test(tag);

        const missingPointerCoarseHeight =
          POINTER_COARSE_TEXT_LG.test(tag) &&
          !POINTER_COARSE_HEIGHT_11.test(tag);

        if (missingMaxSmHeight || missingPointerCoarseHeight) {
          violations.push(`${file.relativePath}: ${tag.slice(0, 80)}`);
        }
      }
    }

    expect(violations).toStrictEqual([]);
  });

  it("elevates portaled popups above both dialog and alertdialog overlays", () => {
    const stylesCss = readFileSync(
      path.join(SRC_DIR, "styles.css"),
      "utf-8"
    ).replaceAll(CSS_COMMENTS, "");

    const elevatedSelectors = [...stylesCss.matchAll(POPUP_ABOVE_DIALOG_RULE)]
      .map((match) => match.groups?.selectors ?? "")
      .join("\n");

    expect(elevatedSelectors).toContain('[role="dialog"] [data-popup-open]');
    expect(elevatedSelectors).toContain(
      '[role="alertdialog"] [data-popup-open]'
    );
  });

  it("layers mobile inspector bottom sheets strictly below modal dialog backdrops (z-index < 60)", () => {
    const stylesCss = readFileSync(
      path.join(SRC_DIR, "styles.css"),
      "utf-8"
    ).replaceAll(CSS_COMMENTS, "");

    const matches = [...stylesCss.matchAll(MOBILE_INSPECTOR_Z_INDEX)];

    expect(matches.length).toBeGreaterThan(0);

    for (const match of matches) {
      expect(Number(match.groups?.zIndex)).toBeLessThan(60);
    }
  });

  it("omits middot separators from automation blueprint preview kickers", () => {
    const blueprintsSource = readFileSync(
      path.join(SRC_DIR, "automations/automation-blueprints.ts"),
      "utf-8"
    ).replaceAll(JS_COMMENTS, "");

    const violations = [...blueprintsSource.matchAll(KICKER_MIDDOT)].map(
      (match) => match[0]
    );

    expect(violations).toStrictEqual([]);
  });

  it("imports Kumo Select only through LabeledSelect", () => {
    const violations: string[] = [];

    for (const file of readDashboardSourceFiles()) {
      if (file.relativePath === "audience/labeled-select.tsx") {
        continue;
      }

      const code = file.content.replaceAll(JS_COMMENTS, "");

      if (RAW_KUMO_SELECT_IMPORT.test(code)) {
        violations.push(file.relativePath);
      }
    }

    expect(violations).toStrictEqual([]);
  });

  it("centers label text on full-width mobile buttons (max-sm:w-full or max-sm:flex-1)", () => {
    const violations: string[] = [];
    let checked = 0;

    for (const file of readDashboardSourceFiles()) {
      const code = file.content.replaceAll(JS_COMMENTS, "");

      for (const { tag } of extractOpeningTags(code, BUTTON_TAG_START)) {
        if (!MAX_SM_FULL_WIDTH.test(tag)) {
          continue;
        }

        checked += 1;

        if (!MAX_SM_JUSTIFY_CENTER.test(tag)) {
          violations.push(`${file.relativePath}: ${tag.slice(0, 80)}`);
        }
      }
    }

    expect(checked).toBeGreaterThan(0);
    expect(violations).toStrictEqual([]);
  });

  it("constrains Kumo LayerDialog ScrollArea.Content and .mq-dialog-body horizontally so wide children never clip dialog edges", () => {
    const stylesCss = readFileSync(
      path.join(SRC_DIR, "styles.css"),
      "utf-8"
    ).replaceAll(CSS_COMMENTS, "");

    const scrollContentBodies = [
      ...stylesCss.matchAll(DIALOG_SCROLL_CONTENT_RULE),
    ]
      .map((match) => match.groups?.body ?? "")
      .join("\n");

    expect(scrollContentBodies).toContain("width: 100%");
    expect(scrollContentBodies).toContain("min-width: 0 !important");
    expect(scrollContentBodies).toContain("max-width: 100%");

    const dialogBodyRules = [...stylesCss.matchAll(DIALOG_BODY_RULE)]
      .map((match) => match.groups?.body ?? "")
      .join("\n");

    expect(dialogBodyRules).toContain("min-width: 0");
    expect(dialogBodyRules).toContain("max-width: 100%");
  });

  it("bounds every <pre> block with min-w-0, max-w-full, and horizontal overflow containment", () => {
    const violations: string[] = [];
    let checked = 0;

    for (const file of readDashboardSourceFiles()) {
      const code = file.content.replaceAll(JS_COMMENTS, "");

      for (const { tag } of extractOpeningTags(code, PRE_TAG_START)) {
        checked += 1;

        if (
          !(
            MIN_W_0.test(tag) &&
            MAX_W_FULL.test(tag) &&
            PRE_OVERFLOW_CONTAINMENT.test(tag)
          )
        ) {
          violations.push(`${file.relativePath}: ${tag.slice(0, 80)}`);
        }
      }
    }

    expect(checked).toBeGreaterThan(0);
    expect(violations).toStrictEqual([]);
  });

  it("never passes Kumo's loading prop to <Button> (use BusyButton for width-stable, focus-safe spinners)", () => {
    const violations: string[] = [];

    for (const file of readDashboardSourceFiles()) {
      const code = file.content.replaceAll(JS_COMMENTS, "");

      for (const { tag } of extractOpeningTags(
        code,
        RAW_KUMO_BUTTON_TAG_START
      )) {
        if (LOADING_PROP.test(tag)) {
          violations.push(`${file.relativePath}: ${tag.slice(0, 80)}`);
        }
      }
    }

    expect(violations).toStrictEqual([]);
  });

  it("normalizes CSS color tokens through analytics/chart-colors.ts in chart modules instead of raw getPropertyValue", () => {
    const violations: string[] = [];

    for (const file of readDashboardSourceFiles()) {
      if (file.relativePath === "analytics/chart-colors.ts") {
        continue;
      }

      const code = file.content.replaceAll(JS_COMMENTS, "");

      if (CHART_LIBRARY_IMPORT.test(code) && RAW_CSS_PROPERTY_READ.test(code)) {
        violations.push(file.relativePath);
      }
    }

    expect(violations).toStrictEqual([]);
  });

  it("never artificially caps <SearchablePicker> or <LabeledSelect> width with max-w-xs", () => {
    const violations: string[] = [];

    for (const file of readDashboardSourceFiles()) {
      const code = file.content.replaceAll(JS_COMMENTS, "");

      for (const { tag } of extractOpeningTags(code, PICKER_TAG_START)) {
        if (MAX_W_XS_TOKEN.test(tag)) {
          violations.push(`${file.relativePath}: ${tag.slice(0, 80)}`);
        }
      }

      for (const { endIndex, tag } of extractOpeningTags(code, DIV_TAG_START)) {
        if (
          MAX_W_XS_TOKEN.test(tag) &&
          IMMEDIATELY_FOLLOWED_BY_PICKER.test(code.slice(endIndex))
        ) {
          violations.push(`${file.relativePath}: ${tag.slice(0, 80)}`);
        }
      }
    }

    expect(violations).toStrictEqual([]);
  });
});
