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

const readRepoFile = (relativePath: string) =>
  readFileSync(path.join(REPO_ROOT, relativePath), "utf-8");

const sha256 = (value: string) =>
  `sha256-${createHash("sha256").update(value).digest("base64")}`;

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

  it("preserves Forced Colors focus outlines on :focus-visible form controls without breaking programmatic #main focus", () => {
    const css = readFileSync(
      path.join(DASHBOARD_DIR, "src/styles.css"),
      "utf-8"
    );

    const focusVisibleBlocks = [
      ...css.matchAll(
        /(?<selector>[^{}]*:focus-visible[^{]*)\{(?<declarations>[^}]*)\}/gu
      ),
    ];

    expect(focusVisibleBlocks.length).toBeGreaterThan(0);

    for (const match of focusVisibleBlocks) {
      expect(
        match.groups?.declarations,
        `Rule "${match.groups?.selector?.trim()}" should not suppress focus outlines with outline: none`
      ).not.toMatch(/\boutline\s*:\s*(?:none|0)\b/u);
    }

    expect(css).toMatch(
      /\[data-slot="input-group"\]:not\(:has\(\[aria-invalid="true"\]\)\):has\(\s*input:focus-visible\s*\)\s*\{[^}]*outline:\s*2px solid transparent;[^}]*box-shadow:/u
    );
    expect(css).toMatch(
      /:not\(\[aria-invalid="true"\],\s*\[class~="!ring-kumo-danger"\]\):focus-visible/u
    );
    expect(css).toMatch(/\.mq-page:focus\s*\{\s*outline:\s*none;\s*\}/u);
    expect(css).toMatch(/\.mq-state :is\(h1,\s*h2\)\s*\{/u);
  });

  it("preserves exact script offsets after UTF-16 length-changing characters", () => {
    const prefix = "<p>İstanbul</p>";
    const html = `${prefix}<SCRIPT>window.x = 1;</SCRIPT><script src="/app.js"></script><script>${RENDERED_THEME_SCRIPT}</script>`;
    const seen: { readonly attrs: string; readonly body: string }[] = [];

    const rewritten = rewriteInlineScripts(html, (attrs, body) => {
      seen.push({ attrs, body });

      return `<script${attrs} src="/inline-0.js"></script>`;
    });

    expect(seen).toStrictEqual([{ attrs: "", body: "window.x = 1;" }]);
    expect(rewritten).toBe(
      `${prefix}<script src="/inline-0.js"></script><script src="/app.js"></script><script>${RENDERED_THEME_SCRIPT}</script>`
    );
  });
});
