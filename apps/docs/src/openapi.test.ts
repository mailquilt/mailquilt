import { readFileSync } from "node:fs";
import nodePath from "node:path";

import { mailquiltOpenApiDocument } from "@repo/contract";
import { describe, expect, it } from "vitest";

const DOCS_ROOT = nodePath.resolve(import.meta.dirname, "..");
const OPENAPI_PATH = nodePath.resolve(DOCS_ROOT, "openapi.json");

const PUBLIC_OPENAPI_PATH = nodePath.resolve(
  DOCS_ROOT,
  "public/specs/openapi.json"
);

const OVERLAY_PATH = nodePath.resolve(DOCS_ROOT, "overlays/openapi.yaml");

describe("OpenAPI documentation sync", () => {
  it("keeps apps/docs/openapi.json and public/specs/openapi.json in sync with mailquiltOpenApiDocument()", () => {
    const expected = mailquiltOpenApiDocument();
    const actual: unknown = JSON.parse(readFileSync(OPENAPI_PATH, "utf-8"));

    const actualPublic: unknown = JSON.parse(
      readFileSync(PUBLIC_OPENAPI_PATH, "utf-8")
    );

    expect(
      actual,
      "apps/docs/openapi.json is out of date; run `bun run --filter docs sync-openapi`."
    ).toStrictEqual(expected);

    expect(
      actualPublic,
      "apps/docs/public/specs/openapi.json is out of date; run `bun run --filter docs sync-openapi`."
    ).toStrictEqual(expected);
  });

  it("declares an x-displayName in the OpenAPI overlay for every tag in the contract", () => {
    const spec = mailquiltOpenApiDocument();
    const overlay = readFileSync(OVERLAY_PATH, "utf-8");

    expect(spec.tags.length).toBeGreaterThan(0);

    for (const tag of spec.tags) {
      expect(
        overlay,
        `Missing tag display-name overlay entry for "${tag.name}" in apps/docs/overlays/openapi.yaml`
      ).toContain(`name=='${tag.name}'`);
    }

    expect(overlay).toContain("https://");
  });
});
