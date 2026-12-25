import { mkdirSync, writeFileSync } from "node:fs";
import nodePath from "node:path";

import { mailquiltOpenApiDocument } from "@repo/contract";

const DOCS_ROOT = nodePath.resolve(import.meta.dirname, "..");

const OUTPUT_PATHS = [
  nodePath.resolve(DOCS_ROOT, "openapi.json"),
  nodePath.resolve(DOCS_ROOT, "public/specs/openapi.json"),
] as const;

const DOCUMENT = `${JSON.stringify(mailquiltOpenApiDocument(), null, 2)}\n`;

for (const outputPath of OUTPUT_PATHS) {
  mkdirSync(nodePath.dirname(outputPath), { recursive: true });
  writeFileSync(outputPath, DOCUMENT, "utf-8");
}
