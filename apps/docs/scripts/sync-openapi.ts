import { writeFileSync } from "node:fs";
import nodePath from "node:path";

import { mailquiltOpenApiDocument } from "@repo/contract";

const OUTPUT_PATH = nodePath.resolve(import.meta.dirname, "../openapi.json");
const DOCUMENT = `${JSON.stringify(mailquiltOpenApiDocument(), null, 2)}\n`;

writeFileSync(OUTPUT_PATH, DOCUMENT, "utf-8");
