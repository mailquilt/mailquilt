import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import {
  RENDERED_THEME_SCRIPT,
  rewriteInlineScripts,
} from "./inline-scripts.ts";

const DASHBOARD_DIR = import.meta.dirname;
const REPO_ROOT = path.resolve(DASHBOARD_DIR, "../..");
const CSS_BLOCK_COMMENT = /\/\*[\s\S]*?\*\//gu;
const CSS_CUSTOM_PROP = /(?<name>--[\w-]+)\s*:\s*(?<value>[^;]+);/gu;
const CSS_VAR_REF = /^var\((?<name>--[\w-]+)\)$/u;
const HEX_COLOR = /^#(?<r>[\da-f]{2})(?<g>[\da-f]{2})(?<b>[\da-f]{2})$/iu;
const MIN_NON_TEXT_CONTRAST = 3;
const SRGB_MAX_CHANNEL = 255;
const SRGB_LINEAR_THRESHOLD = 0.04045;
const SRGB_LINEAR_DIVISOR = 12.92;
const SRGB_GAMMA_OFFSET = 0.055;
const SRGB_GAMMA_DIVISOR = 1.055;
const SRGB_GAMMA_EXPONENT = 2.4;
const LUMINANCE_R = 0.2126;
const LUMINANCE_G = 0.7152;
const LUMINANCE_B = 0.0722;
const CONTRAST_OFFSET = 0.05;

const readRepoFile = (relativePath: string) =>
  readFileSync(path.join(REPO_ROOT, relativePath), "utf-8");

const sha256 = (value: string) =>
  `sha256-${createHash("sha256").update(value).digest("base64")}`;

const escapeRegExp = (value: string) =>
  value.replaceAll(/[.*+?^${}()|[\]\\]/gu, String.raw`\$&`);

const readCssTokens = (css: string, selector: string) => {
  const withoutComments = css.replaceAll(CSS_BLOCK_COMMENT, "");

  const blockPattern = new RegExp(
    `(?:^|\\n)${escapeRegExp(selector)}\\s*\\{(?<body>[^}]*)\\}`,
    "gu"
  );

  const tokens = new Map<string, string>();

  for (const block of withoutComments.matchAll(blockPattern)) {
    const body = block.groups?.body ?? "";

    for (const prop of body.matchAll(CSS_CUSTOM_PROP)) {
      const name = prop.groups?.name;
      const value = prop.groups?.value?.trim();

      if (name !== undefined && value !== undefined) {
        tokens.set(name, value);
      }
    }
  }

  return tokens;
};

const resolveToken = (
  tokens: ReadonlyMap<string, string>,
  fallback: ReadonlyMap<string, string>,
  name: string
) => {
  const raw = tokens.get(name) ?? fallback.get(name);

  if (raw === undefined) {
    throw new Error(`Missing CSS token ${name}`);
  }

  const ref = CSS_VAR_REF.exec(raw);

  if (ref?.groups?.name !== undefined) {
    const resolved =
      tokens.get(ref.groups.name) ?? fallback.get(ref.groups.name);

    if (resolved === undefined) {
      throw new Error(`Missing referenced CSS token ${ref.groups.name}`);
    }

    return resolved;
  }

  return raw;
};

const channelToLinear = (hexByte: string) => {
  const srgb = Number.parseInt(hexByte, 16) / SRGB_MAX_CHANNEL;

  if (srgb <= SRGB_LINEAR_THRESHOLD) {
    return srgb / SRGB_LINEAR_DIVISOR;
  }

  return (
    ((srgb + SRGB_GAMMA_OFFSET) / SRGB_GAMMA_DIVISOR) ** SRGB_GAMMA_EXPONENT
  );
};

const relativeLuminance = (hex: string) => {
  const match = HEX_COLOR.exec(hex);

  if (match?.groups === undefined) {
    throw new Error(`Expected 6-digit hex color, got "${hex}"`);
  }

  const r = channelToLinear(match.groups.r ?? "");
  const g = channelToLinear(match.groups.g ?? "");
  const b = channelToLinear(match.groups.b ?? "");

  return LUMINANCE_R * r + LUMINANCE_G * g + LUMINANCE_B * b;
};

const contrastRatio = (foreground: string, background: string) => {
  const lighter = Math.max(
    relativeLuminance(foreground),
    relativeLuminance(background)
  );

  const darker = Math.min(
    relativeLuminance(foreground),
    relativeLuminance(background)
  );

  return (lighter + CONTRAST_OFFSET) / (darker + CONTRAST_OFFSET);
};

describe("dashboard vite build and CSP parity", () => {
  it("matches DASHBOARD_THEME_SCRIPT_HASH in packages/api/src/security-headers.ts", () => {
    const securityHeaders = readRepoFile(
      "packages/api/src/security-headers.ts"
    );

    const hashMatch =
      /export const DASHBOARD_THEME_SCRIPT_HASH =\s*"(?<hash>sha256-[^"]+)";/u.exec(
        securityHeaders
      );

    expect(hashMatch?.groups?.hash).toBe(sha256(RENDERED_THEME_SCRIPT));
  });

  it("rewrites inline scripts while keeping external scripts and RENDERED_THEME_SCRIPT inline, without confusing data-src for src", () => {
    const seen: { readonly attrs: string; readonly body: string }[] = [];

    const html = [
      `<script src="/assets/app.js"></script>`,
      `<script>${RENDERED_THEME_SCRIPT}</script>`,
      `<script data-src="/not-external.js">console.log("data-src")</script>`,
      `<script>window.__A=1</script>`,
      `<script>window.__A=1</script>`,
    ].join("");

    const rewritten = rewriteInlineScripts(html, (attrs, body) => {
      seen.push({ attrs, body });

      return `<script${attrs} src="/assets/inline-${seen.length}.js"></script>`;
    });

    expect(seen).toStrictEqual([
      {
        attrs: ' data-src="/not-external.js"',
        body: 'console.log("data-src")',
      },
      { attrs: "", body: "window.__A=1" },
      { attrs: "", body: "window.__A=1" },
    ]);

    expect(rewritten).toBe(
      [
        `<script src="/assets/app.js"></script>`,
        `<script>${RENDERED_THEME_SCRIPT}</script>`,
        `<script data-src="/not-external.js" src="/assets/inline-1.js"></script>`,
        `<script src="/assets/inline-2.js"></script>`,
        `<script src="/assets/inline-3.js"></script>`,
      ].join("")
    );
  });

  it("keeps Kumo switch contrast ring, busy-button hover/press guards, and frame stacking isolation in styles.css", () => {
    const css = readFileSync(
      path.join(DASHBOARD_DIR, "src/styles.css"),
      "utf-8"
    );

    expect(css).toContain(
      '[data-theme="mailquilt"] [role="switch"]:not([data-checked], :focus-visible)'
    );
    expect(css).toMatch(
      /\[role="switch"\]:not\(\[data-checked\], :focus-visible\)\s*\{\s*--tw-ring-color:\s*var\(--mq-control-border\);/u
    );
    expect(css).not.toMatch(
      /\[role="switch"\]:not\(\[data-checked\]\)\s*\{\s*--color-kumo-interact:/u
    );
    expect(css).toMatch(/\.mq-frame-wrapper\s*\{[^}]*isolation:\s*auto;/u);
  });

  it("keeps control borders at or above 3:1 non-text contrast on base and elevated surfaces in light, dark, and frame themes", () => {
    const css = readFileSync(
      path.join(DASHBOARD_DIR, "src/styles.css"),
      "utf-8"
    );

    const light = readCssTokens(css, ':root[data-theme="mailquilt"]');

    const dark = readCssTokens(
      css,
      ':root[data-theme="mailquilt"][data-mode="dark"]'
    );

    const frame = readCssTokens(
      css,
      ".mq-frame,\n.mq-frame-bar,\n.mq-frame-wrapper [data-sidebar-backdrop] + nav"
    );

    const lightBorder = resolveToken(light, light, "--mq-control-border");
    const lightBase = resolveToken(light, light, "--color-kumo-base");
    const lightElevated = resolveToken(light, light, "--color-kumo-elevated");
    const darkBorder = resolveToken(dark, light, "--mq-control-border");
    const darkBase = resolveToken(dark, light, "--color-kumo-base");
    const darkElevated = resolveToken(dark, light, "--color-kumo-elevated");
    const frameBorder = resolveToken(frame, dark, "--mq-control-border");
    const frameLightBg = resolveToken(frame, light, "--color-kumo-base");
    const frameDarkBg = resolveToken(frame, dark, "--color-kumo-base");

    const checks = [
      {
        background: lightBase,
        border: lightBorder,
        ratio: contrastRatio(lightBorder, lightBase),
        surface: "light --color-kumo-base",
      },
      {
        background: lightElevated,
        border: lightBorder,
        ratio: contrastRatio(lightBorder, lightElevated),
        surface: "light --color-kumo-elevated",
      },
      {
        background: darkBase,
        border: darkBorder,
        ratio: contrastRatio(darkBorder, darkBase),
        surface: "dark --color-kumo-base",
      },
      {
        background: darkElevated,
        border: darkBorder,
        ratio: contrastRatio(darkBorder, darkElevated),
        surface: "dark --color-kumo-elevated",
      },
      {
        background: frameLightBg,
        border: frameBorder,
        ratio: contrastRatio(frameBorder, frameLightBg),
        surface: "frame light --color-kumo-base",
      },
      {
        background: frameDarkBg,
        border: frameBorder,
        ratio: contrastRatio(frameBorder, frameDarkBg),
        surface: "frame dark --color-kumo-base",
      },
    ];

    expect(checks).toHaveLength(6);
    expect(
      checks.filter(({ ratio }) => ratio < MIN_NON_TEXT_CONTRAST)
    ).toStrictEqual([]);
  });
});
