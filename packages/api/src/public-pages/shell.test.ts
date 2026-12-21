import { createHash } from "node:crypto";

import { assert, describe, it } from "@effect/vitest";

import { page, THEME_SCRIPT, THEME_SCRIPT_HASH } from "./shell.ts";

describe("public pages", () => {
  it("allow their theme script by the script's own hash, so the policy blocks any other", () => {
    assert.strictEqual(
      THEME_SCRIPT_HASH,
      `sha256-${createHash("sha256").update(THEME_SCRIPT).digest("base64")}`
    );
  });

  it("gates Report abuse, DPA, and Subprocessors footer links on runtime flags", () => {
    const defaultHtml = page({ body: "Body", title: "Title" });

    assert.notInclude(defaultHtml, 'href="/abuse"');
    assert.notInclude(defaultHtml, 'href="/legal/dpa"');
    assert.notInclude(defaultHtml, 'href="/legal/subprocessors"');
    assert.include(defaultHtml, 'href="/legal/terms"');
    assert.include(defaultHtml, 'href="/legal/privacy"');
    assert.include(defaultHtml, 'href="/legal/acceptable-use"');

    const selfHostedWithAbuse = page({
      body: "Body",
      footer: { hosted: false, showAbuseLink: true },
      title: "Title",
    });

    assert.include(selfHostedWithAbuse, 'href="/abuse"');
    assert.notInclude(selfHostedWithAbuse, 'href="/legal/dpa"');
    assert.notInclude(selfHostedWithAbuse, 'href="/legal/subprocessors"');

    const hostedWithoutAbuse = page({
      body: "Body",
      footer: { hosted: true, showAbuseLink: false },
      title: "Title",
    });

    assert.notInclude(hostedWithoutAbuse, 'href="/abuse"');
    assert.include(hostedWithoutAbuse, 'href="/legal/dpa"');
    assert.include(hostedWithoutAbuse, 'href="/legal/subprocessors"');

    const hostedWithAbuse = page({
      body: "Body",
      footer: { hosted: true, showAbuseLink: true },
      title: "Title",
    });

    assert.include(hostedWithAbuse, 'href="/abuse"');
    assert.include(hostedWithAbuse, 'href="/legal/dpa"');
    assert.include(hostedWithAbuse, 'href="/legal/subprocessors"');
  });
});
