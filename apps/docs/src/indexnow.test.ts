import { readFileSync } from "node:fs";
import path from "node:path";

import { Schema } from "effect";
import { describe, expect, it } from "vitest";

import {
  buildIndexNowPayloads,
  extractSitemapUrls,
  parseIndexNowKey,
} from "./indexnow.ts";

const REPO_ROOT = path.resolve(import.meta.dirname, "..", "..", "..");

const TurboDocsBuildConfig = Schema.Struct({
  tasks: Schema.Struct({
    "docs#build": Schema.Struct({
      env: Schema.Array(Schema.String),
    }),
  }),
});

describe("IndexNow helpers", () => {
  it("declares INDEXNOW_KEY in turbo.json docs#build env so Turbo strict mode forwards it", () => {
    const turboConfig = Schema.decodeUnknownSync(TurboDocsBuildConfig)(
      JSON.parse(readFileSync(path.resolve(REPO_ROOT, "turbo.json"), "utf-8"))
    );

    expect(turboConfig.tasks["docs#build"].env).toContain("INDEXNOW_KEY");
  });

  it("validates 8–128 char alphanumeric/hyphen keys and rejects invalid ones", () => {
    expect(parseIndexNowKey("test-key-1111")).toBe("test-key-1111");
    expect(parseIndexNowKey("  valid-key-0000  ")).toBe("valid-key-0000");
    expect(parseIndexNowKey("short")).toBeNull();
    expect(parseIndexNowKey("bad/key/path")).toBeNull();
    expect(parseIndexNowKey(undefined)).toBeNull();
  });

  it("extracts unique same-origin URLs from sitemap.xml and builds valid batch payloads", () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url><loc>https://mailquilt.com/</loc></url>
  <url><loc>https://mailquilt.com/pricing</loc></url>
  <url><loc>https://mailquilt.com/pricing</loc></url>
  <url><loc>https://other.example/ignored</loc></url>
</urlset>`;

    const urls = extractSitemapUrls(xml, "https://mailquilt.com");

    expect(urls).toStrictEqual([
      "https://mailquilt.com/",
      "https://mailquilt.com/pricing",
    ]);

    const sampleKey = "test-key-0000";

    expect(
      buildIndexNowPayloads({
        key: sampleKey,
        siteUrl: "https://mailquilt.com/",
        urls,
      })
    ).toStrictEqual([
      {
        host: "mailquilt.com",
        key: sampleKey,
        keyLocation: `https://mailquilt.com/${sampleKey}.txt`,
        urlList: ["https://mailquilt.com/", "https://mailquilt.com/pricing"],
      },
    ]);
  });
});
