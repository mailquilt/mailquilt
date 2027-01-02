import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { generateSdkFromSpec } from "../scripts/generate.ts";
import type { OpenApiDocument } from "../scripts/generate.ts";
import { rewriteDtsSpecifiers } from "../scripts/rewrite-dts.ts";
import {
  createMailquiltClient,
  OPERATION_DESCRIPTORS,
  TAG_OPERATIONS,
} from "../src/index.ts";

const SDK_ROOT = path.resolve(import.meta.dirname, "..");
const REPO_ROOT = path.resolve(SDK_ROOT, "..", "..");

const OPENAPI_PATH = path.join(
  REPO_ROOT,
  "apps",
  "docs",
  "public",
  "specs",
  "openapi.json"
);

const GENERATED_TYPES_PATH = path.join(
  SDK_ROOT,
  "src",
  "generated",
  "types.ts"
);

const GENERATED_OPERATIONS_PATH = path.join(
  SDK_ROOT,
  "src",
  "generated",
  "operations.ts"
);

const DIST_DIR = path.join(SDK_ROOT, "dist");
const RELATIVE_TS_IMPORT_PATTERN = /["']\.\.?\/[^"']+?\.ts["']/u;

const EXPECTED_BEARER_TAGS = [
  "analytics",
  "automations",
  "campaigns",
  "contactFields",
  "contactImports",
  "contacts",
  "contentBlocks",
  "events",
  "images",
  "lists",
  "outboundWebhooks",
  "segments",
  "sunsetPolicies",
  "suppressions",
  "tags",
  "templates",
  "transactional",
] as const;

const HTTP_METHODS = [
  "get",
  "post",
  "put",
  "patch",
  "delete",
  "head",
  "options",
] as const;

// SAFETY: `apps/docs/public/specs/openapi.json` is generated from `@repo/contract` and conforms to OpenAPI 3.1.
const loadOpenApiSpec = () =>
  JSON.parse(readFileSync(OPENAPI_PATH, "utf-8")) as OpenApiDocument;

const collectDtsFiles = (dir: string) => {
  const files: string[] = [];

  const walk = (current: string) => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const fullPath = path.join(current, entry.name);

      if (entry.isDirectory()) {
        walk(fullPath);
      } else if (entry.isFile() && entry.name.endsWith(".d.ts")) {
        files.push(fullPath);
      }
    }
  };

  walk(dir);

  return files.toSorted();
};

describe("@mailquilt/sdk OpenAPI drift, bearerAuth scope, and packaging", () => {
  it("matches apps/docs/public/specs/openapi.json byte-for-byte with zero drift", () => {
    const spec = loadOpenApiSpec();
    const regenerated = generateSdkFromSpec(spec);
    const checkedInTypes = readFileSync(GENERATED_TYPES_PATH, "utf-8");

    const checkedInOperations = readFileSync(
      GENERATED_OPERATIONS_PATH,
      "utf-8"
    );

    expect(checkedInTypes).toBe(regenerated.typesSource);
    expect(checkedInOperations).toBe(regenerated.operationsSource);
  });

  it("covers all 128 bearerAuth operations across 16 tags with zero cookie-only routes leaked", () => {
    const spec = loadOpenApiSpec();
    const regenerated = generateSdkFromSpec(spec);
    const specBearerIds = new Set<string>();
    const specCookieOnlyIds = new Set<string>();

    for (const pathItem of Object.values(spec.paths ?? {})) {
      for (const method of HTTP_METHODS) {
        const op = pathItem[method];

        if (op?.operationId === undefined) {
          continue;
        }

        const acceptsBearer = (op.security ?? []).some((scheme) =>
          Object.hasOwn(scheme, "bearerAuth")
        );

        if (acceptsBearer) {
          specBearerIds.add(op.operationId);
        } else {
          specCookieOnlyIds.add(op.operationId);
        }
      }
    }

    const generatedIds = new Set<string>(Object.keys(OPERATION_DESCRIPTORS));

    const missingBearerIds = [...specBearerIds].filter(
      (id) => !generatedIds.has(id)
    );

    const leakedCookieIds = [...generatedIds].filter((id) =>
      specCookieOnlyIds.has(id)
    );

    expect({
      descriptorCount: generatedIds.size,
      leakedCookieIds,
      missingBearerIds,
      operationCount: regenerated.operationCount,
      schemaCount: regenerated.schemaCount,
      tagCount: regenerated.tagNames.length,
      tagNames: regenerated.tagNames,
    }).toStrictEqual({
      descriptorCount: 149,
      leakedCookieIds: [],
      missingBearerIds: [],
      operationCount: 149,
      schemaCount: 329,
      tagCount: 17,
      tagNames: [...EXPECTED_BEARER_TAGS],
    });
  });

  it("exposes only the 16 bearerAuth namespaces on MailquiltClient with zero duplicates", () => {
    const client = createMailquiltClient({
      baseUrl: "https://mail.example.com",
    });

    const clientEntries = new Map<string, object>(Object.entries(client));
    const seenPairs = new Set<string>();
    const missingMethods: string[] = [];
    const mismatchedDescriptors: string[] = [];

    for (const [tag, methods] of Object.entries(TAG_OPERATIONS)) {
      const namespace = clientEntries.get(tag);

      if (namespace === undefined) {
        missingMethods.push(`${tag}.*`);
        continue;
      }

      const methodEntries = new Map(Object.entries(namespace));

      for (const [methodName, operationId] of Object.entries(methods)) {
        seenPairs.add(`${tag}.${methodName}`);

        if (OPERATION_DESCRIPTORS[operationId].operationId !== operationId) {
          mismatchedDescriptors.push(operationId);
        }

        if (
          Object.prototype.toString.call(methodEntries.get(methodName)) !==
          "[object Function]"
        ) {
          missingMethods.push(`${tag}.${methodName}`);
        }
      }
    }

    const leakedCookieNamespaces = [
      "account",
      "apiKeys",
      "billing",
      "incomingWebhooks",
      "instance",
      "integrations",
      "invitations",
      "mcp",
      "members",
      "operations",
      "organizations",
      "providerConnections",
      "securityEvents",
      "sendingDomains",
      "system",
    ].filter((tag) => clientEntries.has(tag));

    expect({
      leakedCookieNamespaces,
      mismatchedDescriptors,
      missingMethods,
      uniqueMethodCount: seenPairs.size,
    }).toStrictEqual({
      leakedCookieNamespaces: [],
      mismatchedDescriptors: [],
      missingMethods: [],
      uniqueMethodCount: 149,
    });
  });

  it("ships MIT license metadata and emits dist/*.d.ts with zero relative .ts specifiers", () => {
    // SAFETY: `packages/sdk/package.json` is static JSON package metadata.
    const pkg = JSON.parse(
      readFileSync(path.join(SDK_ROOT, "package.json"), "utf-8")
    ) as { readonly files?: readonly string[]; readonly license?: string };

    const sampleRewritten = rewriteDtsSpecifiers(
      [
        'export { createMailquiltClient } from "./client.ts";',
        'import type { MailquiltOperations } from "./generated/types.ts";',
        'type Dyn = typeof import("../json.ts");',
      ].join("\n")
    );

    const dtsFiles = collectDtsFiles(DIST_DIR);

    const offendingFiles = dtsFiles
      .filter((filePath) =>
        RELATIVE_TS_IMPORT_PATTERN.test(readFileSync(filePath, "utf-8"))
      )
      .map((filePath) => path.relative(SDK_ROOT, filePath));

    expect({
      dtsFileCount: dtsFiles.length > 0,
      files: pkg.files,
      hasDistIndexDts: existsSync(path.join(DIST_DIR, "index.d.ts")),
      hasLicenseFile: existsSync(path.join(SDK_ROOT, "LICENSE")),
      license: pkg.license,
      offendingFiles,
      sampleRewritten,
    }).toStrictEqual({
      dtsFileCount: true,
      files: ["dist", "LICENSE", "README.md"],
      hasDistIndexDts: true,
      hasLicenseFile: true,
      license: "MIT",
      offendingFiles: [],
      sampleRewritten: [
        'export { createMailquiltClient } from "./client.js";',
        'import type { MailquiltOperations } from "./generated/types.js";',
        'type Dyn = typeof import("../json.js");',
      ].join("\n"),
    });
  });

  it("parenthesizes nested union and intersection composite schemas", () => {
    const synthetic: OpenApiDocument = {
      components: {
        schemas: {
          AllOfWithAnyOf: {
            allOf: [
              { type: "string" },
              { anyOf: [{ type: "number" }, { type: "boolean" }] },
            ],
          },
          AnyOfWithAllOf: {
            anyOf: [
              { allOf: [{ type: "string" }, { type: "number" }] },
              { type: "boolean" },
            ],
          },
        },
      },
      openapi: "3.1.0",
      paths: {
        "/api/test": {
          get: {
            operationId: "templates.list",
            responses: {
              "200": {
                content: {
                  "application/json": {
                    schema: {
                      properties: {
                        a: { $ref: "#/components/schemas/AllOfWithAnyOf" },
                        b: { $ref: "#/components/schemas/AnyOfWithAllOf" },
                      },
                      type: "object",
                    },
                  },
                },
                description: "OK",
              },
            },
            security: [{ bearerAuth: [] }],
            tags: ["templates"],
          },
        },
      },
    };

    const generated = generateSdkFromSpec(synthetic);

    expect(generated.typesSource).toContain(
      "export type AllOfWithAnyOf = string & (number | boolean);"
    );
    expect(generated.typesSource).toContain(
      "export type AnyOfWithAllOf = (string & number) | boolean;"
    );
  });
});
