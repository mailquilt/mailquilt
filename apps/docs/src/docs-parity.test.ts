import { readdirSync, readFileSync } from "node:fs";
import nodePath from "node:path";

import { MailquiltApi } from "@repo/contract";
import { API_KEY_SCOPES, MCP_OAUTH_SCOPES } from "@repo/domain";
import { Predicate, Schema } from "effect";
import type { SchemaAST } from "effect";
import { describe, expect, it } from "vitest";

const DOCS_ROOT = nodePath.resolve(import.meta.dirname, "..");
const REPO_ROOT = nodePath.resolve(DOCS_ROOT, "../..");
const DOCS_CONTENT_DIR = nodePath.resolve(DOCS_ROOT, "docs");
const OPENAPI_PATH = nodePath.resolve(DOCS_ROOT, "openapi.json");

const PUBLIC_OPENAPI_PATH = nodePath.resolve(
  DOCS_ROOT,
  "public/specs/openapi.json"
);

const API_REFERENCE_MDX_PATH = nodePath.resolve(
  DOCS_CONTENT_DIR,
  "api-reference/index.mdx"
);

const DPA_MDX_PATH = nodePath.resolve(DOCS_CONTENT_DIR, "legal/dpa.mdx");

const CONFIGURATION_MDX_PATH = nodePath.resolve(
  DOCS_CONTENT_DIR,
  "self-hosting/configuration.mdx"
);

const LEGAL_PAGES_PATH = nodePath.resolve(
  REPO_ROOT,
  "packages/api/src/legal/pages.ts"
);

const TELEMETRY_PORT_PATH = nodePath.resolve(
  REPO_ROOT,
  "packages/core/src/observability/telemetry-port.ts"
);

const TELEMETRY_DOC_PATH = nodePath.resolve(REPO_ROOT, "docs/telemetry.md");

const RETENTION_REPO_PATH = nodePath.resolve(
  REPO_ROOT,
  "packages/db/src/repositories/retention.ts"
);

const CONTRACT_ERRORS_PATH = nodePath.resolve(
  REPO_ROOT,
  "packages/contract/src/errors.ts"
);

const OPENAPI_OPERATION_FLOOR = 190;
const PLACEHOLDER_TYPEID_SUFFIX = "01h455vb4pex5vsknk084sn02q";

const OPENAPI_HTTP_METHODS = [
  "get",
  "put",
  "post",
  "delete",
  "options",
  "head",
  "patch",
  "trace",
] as const;

const FENCED_SHELL_BLOCK_RE = /```(?:bash|sh)[^\n]*\n(?<shell>[\s\S]*?)```/gu;
const CURL_COMMAND_SPLIT_RE = /\n(?=[ \t]*(?:[A-Z_]+=\$\()?curl\b)/u;
const CURL_DATA_FLAG_RE = /(?:--data(?:-raw)?|-d)\s+'(?<body>[^']*)'/u;
const CURL_METHOD_FLAG_RE = /-X\s+(?<method>[A-Z]+)/u;

const CURL_URL_RE =
  /(?:https?:\/\/[^/\s"']+\/api\/[^\s"']+|\$MQ_BASE[^\s"']+)/u;

const PLACEHOLDER_TYPEID_RE = /^(?<prefix>[a-z]{2,4})_\.\.\.$/u;
const SCOPE_TOKEN_RE = /`(?<scope>[a-z-]+:(?:read|write|send))`/gu;

const INLINE_4XX_TAG_RE =
  /\b(?<status>4\d{2})\s+`?(?<tag>[A-Z][a-z]+[A-Z][A-Za-z0-9]*)`?\b/gu;

const TABLE_4XX_ROW_PREFIX_RE = /^\|\s*`(?<status>4\d{2})`\s*\|/u;
const PASCAL_BACKTICK_TAG_RE = /`(?<tag>[A-Z][a-z]+[A-Z][A-Za-z0-9]*)`/gu;
const TELEMETRY_EVENT_RE = /readonly event:\s*"(?<event>[a-z0-9_]+)"/gu;
const RETENTION_DELETE_FROM_RE = /delete from\s+(?<table>[a-z_]+)/gu;
const RETENTION_HELPER_DECL_RE = /^const (?<name>[A-Za-z0-9_]+) = \(/gmu;
const FUNCTION_CALL_RE = /\b(?<name>[A-Za-z0-9_]+)\s*\(/gu;

const RETENTION_EVENT_BLOCK_START = "if (eventCutoff !== null) {";
const RETENTION_CONFIRMATION_BLOCK_START = "const confirmationResult =";
const RETENTION_FIXED_BLOCK_START = "const skippedRowsResult =";
const RETENTION_EXPIRY_BLOCK_START = "const sessionsResult =";

const CONTRACT_ERROR_EXPORT_RE = /export const (?<tag>[A-Za-z0-9]+)Error\b/gu;

const OpenApiSpecSchema = Schema.Struct({
  info: Schema.Struct({
    title: Schema.String,
  }),
  paths: Schema.Record(
    Schema.String,
    Schema.Record(Schema.String, Schema.Json)
  ),
});

const JsonObjectSchema = Schema.Record(Schema.String, Schema.Json);

type RetentionTier = "13 months" | "365 days" | "90 days" | "Until expiration";

interface RetentionTableSpec {
  readonly legalPageLabel: string;
  readonly tier: RetentionTier;
}

const DPA_RETENTION_TABLE_SPECS = {
  altcha_consumed_challenges: {
    legalPageLabel: "consumed ALTCHA challenge hashes",
    tier: "Until expiration",
  },
  automation_deliveries: {
    legalPageLabel: "terminal Automation delivery records",
    tier: "13 months",
  },
  automation_run_steps: {
    legalPageLabel: "Automation Run step history",
    tier: "13 months",
  },
  billing_webhook_events: {
    legalPageLabel: "billing webhook deduplication records",
    tier: "90 days",
  },
  campaign_recipient_link_clicks: {
    legalPageLabel: "per-link click records",
    tier: "13 months",
  },
  confirmation_deliveries: {
    legalPageLabel: "double opt-in confirmation delivery logs",
    tier: "365 days",
  },
  confirmation_delivery_claims: {
    legalPageLabel: "deduplication claims",
    tier: "365 days",
  },
  consent_manager_withdrawals: {
    legalPageLabel: "consent manager withdrawal ledger",
    tier: "365 days",
  },
  contact_import_skipped_rows: {
    legalPageLabel: "Contact import skipped rows",
    tier: "90 days",
  },
  mcp_approval_requests: {
    legalPageLabel: "expired MCP human approval requests",
    tier: "Until expiration",
  },
  mcp_oauth_codes: {
    legalPageLabel: "MCP OAuth authorization codes",
    tier: "Until expiration",
  },
  mcp_oauth_tokens: {
    legalPageLabel: "expired or revoked MCP OAuth tokens",
    tier: "Until expiration",
  },
  outbound_webhook_deliveries: {
    legalPageLabel: "outbound webhook delivery logs",
    tier: "90 days",
  },
  provider_webhook_deliveries: {
    legalPageLabel: "incoming provider webhook delivery logs",
    tier: "90 days",
  },
  sessions: {
    legalPageLabel: "Expired authentication sessions",
    tier: "Until expiration",
  },
  transactional_messages: {
    legalPageLabel: "Transactional Message records",
    tier: "13 months",
  },
  verifications: {
    legalPageLabel: "verification tokens",
    tier: "Until expiration",
  },
} satisfies Record<string, RetentionTableSpec>;

const DPA_RETENTION_SPEC_MAP = new Map<string, RetentionTableSpec>(
  Object.entries(DPA_RETENTION_TABLE_SPECS)
);

const walkMdxFiles = (dir: string) => {
  const results: string[] = [];

  const visit = (currentDir: string) => {
    for (const entry of readdirSync(currentDir, { withFileTypes: true })) {
      const fullPath = nodePath.join(currentDir, entry.name);

      if (entry.isDirectory()) {
        visit(fullPath);
      } else if (entry.name.endsWith(".mdx")) {
        results.push(fullPath);
      }
    }
  };

  visit(dir);

  return results.toSorted();
};

const countOpenApiOperations = (spec: typeof OpenApiSpecSchema.Type) => {
  let count = 0;

  for (const pathItem of Object.values(spec.paths)) {
    for (const method of OPENAPI_HTTP_METHODS) {
      if (method in pathItem) {
        count += 1;
      }
    }
  }

  return count;
};

const hydrateJsonBodyPlaceholderIds = (rawJson: string) =>
  Schema.decodeUnknownSync(JsonObjectSchema)(
    JSON.parse(rawJson, (_key, value) =>
      Predicate.isString(value)
        ? value.replace(
            PLACEHOLDER_TYPEID_RE,
            `$<prefix>_${PLACEHOLDER_TYPEID_SUFFIX}`
          )
        : value
    )
  );

const collectAllowedTopLevelKeys = (ast: SchemaAST.AST) => {
  const keys = new Set<string>();

  const visit = (node: SchemaAST.AST) => {
    switch (node._tag) {
      case "Objects": {
        for (const prop of node.propertySignatures) {
          if (Predicate.isString(prop.name)) {
            keys.add(prop.name);
          }
        }

        break;
      }

      case "Union": {
        for (const member of node.types) {
          visit(member);
        }

        break;
      }

      case "Suspend": {
        visit(node.thunk());
        break;
      }

      case "Declaration": {
        for (const param of node.typeParameters) {
          visit(param);
        }

        break;
      }

      default: {
        break;
      }
    }
  };

  visit(ast);

  return keys;
};

interface ReflectedEndpoint {
  readonly groupName: string;
  readonly method: string;
  readonly name: string;
  readonly path: string;
  readonly payloadSchemas: readonly Schema.Top[];
}

const collectMailquiltEndpoints = () => {
  const endpoints: ReflectedEndpoint[] = [];

  for (const [groupName, group] of Object.entries(MailquiltApi.groups)) {
    for (const [name, endpoint] of Object.entries(group.endpoints)) {
      const jsonPayload = endpoint.payload.get("application/json");

      endpoints.push({
        groupName,
        method: endpoint.method.toUpperCase(),
        name,
        path: endpoint.path,
        payloadSchemas: jsonPayload?.schemas ?? [],
      });
    }
  }

  return endpoints;
};

const matchApiEndpoint = (
  endpoints: readonly ReflectedEndpoint[],
  method: string,
  rawUrl: string
) => {
  const [normalizedPath] = rawUrl
    .replace("$MQ_BASE", "/api/organizations/org_placeholder")
    .replace(/^https?:\/\/[^/]+/u, "")
    .split("?");

  if (normalizedPath === undefined) {
    return;
  }

  const segments = normalizedPath.split("/").filter(Boolean);

  for (const endpoint of endpoints) {
    if (endpoint.method !== method.toUpperCase()) {
      continue;
    }

    const endpointSegments = endpoint.path.split("/").filter(Boolean);

    if (endpointSegments.length !== segments.length) {
      continue;
    }

    const matches = endpointSegments.every(
      (segment, index) => segment.startsWith(":") || segment === segments[index]
    );

    if (matches) {
      return endpoint;
    }
  }
};

interface ExtractedCurlPayload {
  readonly body: string;
  readonly file: string;
  readonly method: string;
  readonly url: string;
}

const extractCurlJsonPayloads = (mdxFiles: readonly string[]) => {
  const extracted: ExtractedCurlPayload[] = [];

  for (const file of mdxFiles) {
    const content = readFileSync(file, "utf-8");
    const relativePath = nodePath.relative(REPO_ROOT, file);

    for (const block of content.matchAll(FENCED_SHELL_BLOCK_RE)) {
      const shellText = block.groups?.shell;

      if (shellText === undefined || !shellText.includes("curl")) {
        continue;
      }

      for (const command of shellText.split(CURL_COMMAND_SPLIT_RE)) {
        if (!command.includes("curl")) {
          continue;
        }

        const body = command.match(CURL_DATA_FLAG_RE)?.groups?.body;
        const url = command.match(CURL_URL_RE)?.[0];

        if (body === undefined || url === undefined) {
          continue;
        }

        const method = command.match(CURL_METHOD_FLAG_RE)?.groups?.method;

        extracted.push({
          body,
          file: relativePath,
          method: method ?? "POST",
          url,
        });
      }
    }
  }

  return extracted;
};

const extractSchemaTag = (ast: SchemaAST.AST) => {
  const sentinels = ast.annotations?.["~sentinels"];

  if (Array.isArray(sentinels)) {
    const match = sentinels.find(
      (entry): entry is { readonly key: string; readonly literal: string } =>
        Predicate.isObject(entry) &&
        Predicate.hasProperty(entry, "key") &&
        entry.key === "_tag" &&
        Predicate.hasProperty(entry, "literal") &&
        Predicate.isString(entry.literal)
    );

    if (match !== undefined) {
      return match.literal;
    }
  }

  return Predicate.isString(ast.annotations?.identifier)
    ? ast.annotations.identifier
    : undefined;
};

const extractHttpApiStatus = (ast: SchemaAST.AST) => {
  if (Predicate.isNumber(ast.annotations?.httpApiStatus)) {
    return ast.annotations.httpApiStatus;
  }

  if (Predicate.isNumber(ast.context?.annotations?.httpApiStatus)) {
    return ast.context.annotations.httpApiStatus;
  }

  return 500;
};

const collectContractErrorStatuses = () => {
  const statusByTag = new Map<string, number>();

  for (const group of Object.values(MailquiltApi.groups)) {
    for (const endpoint of Object.values(group.endpoints)) {
      for (const schema of endpoint.error) {
        const tag = extractSchemaTag(schema.ast);

        if (tag !== undefined && !statusByTag.has(tag)) {
          statusByTag.set(tag, extractHttpApiStatus(schema.ast));
        }
      }
    }
  }

  return statusByTag;
};

const parseTopLevelHelperBodies = (helpersSource: string) => {
  const declarations: { readonly index: number; readonly name: string }[] = [];

  for (const match of helpersSource.matchAll(RETENTION_HELPER_DECL_RE)) {
    const name = match.groups?.name;

    if (name !== undefined) {
      declarations.push({ index: match.index, name });
    }
  }

  const helperBodies = new Map<string, string>();

  for (const [index, decl] of declarations.entries()) {
    const nextStart = declarations[index + 1]?.index ?? helpersSource.length;

    helperBodies.set(decl.name, helpersSource.slice(decl.index, nextStart));
  }

  return helperBodies;
};

const collectHelperDeletesAndCalls = (
  helperBodies: ReadonlyMap<string, string>
) => {
  const directTables = new Map<string, ReadonlySet<string>>();
  const helperCalls = new Map<string, ReadonlySet<string>>();

  for (const [name, body] of helperBodies) {
    const deleted = new Set<string>();

    for (const match of body.matchAll(RETENTION_DELETE_FROM_RE)) {
      const tableName = match.groups?.table;

      if (tableName !== undefined) {
        deleted.add(tableName);
      }
    }

    directTables.set(name, deleted);

    const calls = new Set<string>();

    for (const match of body.matchAll(FUNCTION_CALL_RE)) {
      const callee = match.groups?.name;

      if (callee !== undefined && callee !== name && helperBodies.has(callee)) {
        calls.add(callee);
      }
    }

    helperCalls.set(name, calls);
  }

  return { directTables, helperCalls };
};

const resolveDeletedTablesForHelper = (
  startName: string,
  directTables: ReadonlyMap<string, ReadonlySet<string>>,
  helperCalls: ReadonlyMap<string, ReadonlySet<string>>
) => {
  const visited = new Set<string>();
  const stack = [startName];
  const collected = new Set<string>();

  while (stack.length > 0) {
    const current = stack.pop();

    if (current === undefined || visited.has(current)) {
      continue;
    }

    visited.add(current);

    for (const tableName of directTables.get(current) ?? []) {
      collected.add(tableName);
    }

    for (const callee of helperCalls.get(current) ?? []) {
      if (!visited.has(callee)) {
        stack.push(callee);
      }
    }
  }

  return collected;
};

const buildHelperDeletedTables = (helpersSource: string) => {
  const helperBodies = parseTopLevelHelperBodies(helpersSource);

  const { directTables, helperCalls } =
    collectHelperDeletesAndCalls(helperBodies);

  const resolvedTables = new Map<string, ReadonlySet<string>>();

  for (const name of helperBodies.keys()) {
    const collected = resolveDeletedTablesForHelper(
      name,
      directTables,
      helperCalls
    );

    if (collected.size > 0) {
      resolvedTables.set(name, collected);
    }
  }

  return resolvedTables;
};

const extractPrunedRetentionTables = (source: string) => {
  const eventStart = source.indexOf(RETENTION_EVENT_BLOCK_START);
  const confirmationStart = source.indexOf(RETENTION_CONFIRMATION_BLOCK_START);
  const fixedStart = source.indexOf(RETENTION_FIXED_BLOCK_START);
  const expiryStart = source.indexOf(RETENTION_EXPIRY_BLOCK_START);

  if (
    eventStart === -1 ||
    confirmationStart <= eventStart ||
    fixedStart <= confirmationStart ||
    expiryStart <= fixedStart
  ) {
    throw new Error(
      "Could not locate retention cutoff blocks in packages/db/src/repositories/retention.ts"
    );
  }

  const helperTables = buildHelperDeletedTables(source.slice(0, eventStart));
  const tables = new Map<string, RetentionTier>();

  const collectFromSegment = (segment: string, tier: RetentionTier) => {
    for (const match of segment.matchAll(RETENTION_DELETE_FROM_RE)) {
      const tableName = match.groups?.table;

      if (tableName !== undefined) {
        tables.set(tableName, tier);
      }
    }

    for (const match of segment.matchAll(FUNCTION_CALL_RE)) {
      const callee = match.groups?.name;

      const deletedByHelper =
        callee === undefined ? undefined : helperTables.get(callee);

      if (deletedByHelper !== undefined) {
        for (const tableName of deletedByHelper) {
          tables.set(tableName, tier);
        }
      }
    }
  };

  collectFromSegment(source.slice(eventStart, confirmationStart), "13 months");
  collectFromSegment(source.slice(confirmationStart, fixedStart), "365 days");
  collectFromSegment(source.slice(fixedStart, expiryStart), "90 days");
  collectFromSegment(source.slice(expiryStart), "Until expiration");

  return tables;
};

const findMarkdownTableRow = (markdown: string, windowMarker: string) =>
  markdown
    .split("\n")
    .find(
      (line) => line.startsWith("|") && line.includes(`**${windowMarker}**`)
    );

const findLegalDpaRow = (legalPagesSource: string, windowMarker: string) => {
  const dpaStart = legalPagesSource.indexOf("export const renderDpaPage");

  const dpaEnd = legalPagesSource.indexOf(
    "export const renderSubprocessorsPage"
  );

  if (dpaStart === -1 || dpaEnd <= dpaStart) {
    throw new Error(
      "Could not locate renderDpaPage in packages/api/src/legal/pages.ts"
    );
  }

  const dpaSection = legalPagesSource.slice(dpaStart, dpaEnd);
  const rows = dpaSection.split('"tr",');

  return rows.find((row) => row.includes(windowMarker));
};

const parseExportedErrorTags = (source: string) => {
  const tags = new Set<string>();

  for (const match of source.matchAll(CONTRACT_ERROR_EXPORT_RE)) {
    const tag = match.groups?.tag;

    if (tag !== undefined) {
      tags.add(tag);
    }
  }

  return tags;
};

const scanDocumentedScopes = (
  mdxFiles: readonly string[],
  apiRefContent: string,
  validScopes: ReadonlySet<string>
) => {
  const documentedScopes = new Set<string>();
  const scopeFailures: string[] = [];

  for (const file of mdxFiles) {
    const content = readFileSync(file, "utf-8");
    const relativePath = nodePath.relative(REPO_ROOT, file);

    for (const match of content.matchAll(SCOPE_TOKEN_RE)) {
      const scope = match.groups?.scope;

      if (scope === undefined) {
        continue;
      }

      documentedScopes.add(scope);

      if (!validScopes.has(scope)) {
        scopeFailures.push(`Unknown scope "${scope}" in ${relativePath}`);
      }
    }
  }

  for (const scope of API_KEY_SCOPES) {
    if (!apiRefContent.includes(`\`${scope}\``)) {
      scopeFailures.push(
        `Scope "${scope}" missing from apps/docs/docs/api-reference/index.mdx`
      );
    }
  }

  return { documentedScopes, scopeFailures };
};

const scanDocumented4xxErrorTags = (
  mdxFiles: readonly string[],
  apiRefContent: string,
  contractErrorStatuses: ReadonlyMap<string, number>
) => {
  const errorTagFailures: string[] = [];
  let checkedErrorTags = 0;

  const checkErrorTag = (location: string, status: number, tag: string) => {
    checkedErrorTags += 1;
    const expectedStatus = contractErrorStatuses.get(tag);

    if (expectedStatus !== status) {
      errorTagFailures.push(
        `${location}: ${status} ${tag} (contract: ${expectedStatus ?? "missing"})`
      );
    }
  };

  for (const file of mdxFiles) {
    const content = readFileSync(file, "utf-8");
    const relativePath = nodePath.relative(REPO_ROOT, file);

    for (const match of content.matchAll(INLINE_4XX_TAG_RE)) {
      const tag = match.groups?.tag;

      if (tag !== undefined) {
        checkErrorTag(relativePath, Number(match.groups?.status), tag);
      }
    }
  }

  for (const line of apiRefContent.split("\n")) {
    if (!line.endsWith("|")) {
      continue;
    }

    const rowMatch = line.match(TABLE_4XX_ROW_PREFIX_RE);
    const rawStatus = rowMatch?.groups?.status;

    if (rowMatch === null || rawStatus === undefined) {
      continue;
    }

    const cell = line.slice(rowMatch[0].length, -1);
    const status = Number(rawStatus);

    for (const tagMatch of cell.matchAll(PASCAL_BACKTICK_TAG_RE)) {
      const tag = tagMatch.groups?.tag;

      if (tag !== undefined) {
        checkErrorTag("api-reference/index.mdx table", status, tag);
      }
    }
  }

  return { checkedErrorTags, errorTagFailures };
};

const validateCurlPayload = (
  entry: ExtractedCurlPayload,
  endpoints: readonly ReflectedEndpoint[]
) => {
  const endpoint = matchApiEndpoint(endpoints, entry.method, entry.url);

  if (endpoint === undefined) {
    return `Unmatched curl endpoint ${entry.method} ${entry.url} in ${entry.file}`;
  }

  const [schema] = endpoint.payloadSchemas;

  if (schema === undefined) {
    return `Endpoint ${endpoint.groupName}.${endpoint.name} has no application/json payload schema`;
  }

  const parsed = Schema.decodeUnknownSync(JsonObjectSchema)(
    JSON.parse(entry.body)
  );

  const allowedTopLevelKeys = collectAllowedTopLevelKeys(schema.ast);

  if (allowedTopLevelKeys.size === 0) {
    return `Schema for ${endpoint.groupName}.${endpoint.name} yielded zero allowed top-level keys`;
  }

  const unknownTopLevelKeys = Object.keys(parsed).filter(
    (key) => !allowedTopLevelKeys.has(key)
  );

  if (unknownTopLevelKeys.length > 0) {
    return `Unknown top-level keys [${unknownTopLevelKeys.join(", ")}] in ${entry.file} for ${endpoint.groupName}.${endpoint.name}`;
  }

  const hydrated = hydrateJsonBodyPlaceholderIds(entry.body);

  try {
    Schema.decodeUnknownSync(Schema.make<Schema.Decoder<unknown>>(schema.ast))(
      hydrated,
      { onExcessProperty: "error" }
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);

    return `Schema decode failed in ${entry.file} for ${endpoint.groupName}.${endpoint.name}: ${message}`;
  }
};

describe("docs and contract parity", () => {
  it("keeps both OpenAPI specs above the 190-operation floor so Docs API cannot overwrite Product API", () => {
    const docsSpec = Schema.decodeUnknownSync(OpenApiSpecSchema)(
      JSON.parse(readFileSync(OPENAPI_PATH, "utf-8"))
    );

    const publicSpec = Schema.decodeUnknownSync(OpenApiSpecSchema)(
      JSON.parse(readFileSync(PUBLIC_OPENAPI_PATH, "utf-8"))
    );

    expect(docsSpec.info.title).toBe("Mailquilt API");
    expect(publicSpec.info.title).toBe("Mailquilt API");
    expect(countOpenApiOperations(docsSpec)).toBeGreaterThanOrEqual(
      OPENAPI_OPERATION_FLOOR
    );
    expect(countOpenApiOperations(publicSpec)).toBeGreaterThanOrEqual(
      OPENAPI_OPERATION_FLOOR
    );
  });

  it("validates every documented curl JSON payload strictly against its @repo/contract schema without unknown keys", () => {
    const mdxFiles = walkMdxFiles(DOCS_CONTENT_DIR);
    const curlPayloads = extractCurlJsonPayloads(mdxFiles);
    const endpoints = collectMailquiltEndpoints();

    expect(curlPayloads.length).toBeGreaterThanOrEqual(12);
    expect(
      curlPayloads.some((entry) =>
        entry.file.endsWith("apps/docs/docs/api-reference/index.mdx")
      )
    ).toBeTruthy();

    const failures: string[] = [];

    for (const entry of curlPayloads) {
      const failure = validateCurlPayload(entry, endpoints);

      if (failure !== undefined) {
        failures.push(failure);
      }
    }

    expect(failures).toStrictEqual([]);
  });

  it("keeps every documented API key scope and 4xx error tag in parity with @repo/contract", () => {
    const mdxFiles = walkMdxFiles(DOCS_CONTENT_DIR);

    const validScopes = new Set<string>([
      ...API_KEY_SCOPES,
      ...MCP_OAUTH_SCOPES,
    ]);

    const apiRefContent = readFileSync(API_REFERENCE_MDX_PATH, "utf-8");
    const contractErrorStatuses = collectContractErrorStatuses();

    const exportedErrorTags = parseExportedErrorTags(
      readFileSync(CONTRACT_ERRORS_PATH, "utf-8")
    );

    const scopeScan = scanDocumentedScopes(
      mdxFiles,
      apiRefContent,
      validScopes
    );

    const errorTagScan = scanDocumented4xxErrorTags(
      mdxFiles,
      apiRefContent,
      contractErrorStatuses
    );

    expect(contractErrorStatuses.size).toBe(exportedErrorTags.size);
    expect(scopeScan.scopeFailures).toStrictEqual([]);
    expect(errorTagScan.errorTagFailures).toStrictEqual([]);
    expect(scopeScan.documentedScopes.size).toBe(
      API_KEY_SCOPES.length + MCP_OAUTH_SCOPES.length
    );
    expect(errorTagScan.checkedErrorTags).toBeGreaterThan(0);
  });

  it("documents every telemetry event emitted by packages/core in docs/telemetry.md", () => {
    const portSource = readFileSync(TELEMETRY_PORT_PATH, "utf-8");
    const telemetryDoc = readFileSync(TELEMETRY_DOC_PATH, "utf-8");
    const eventNames = new Set<string>();

    for (const match of portSource.matchAll(TELEMETRY_EVENT_RE)) {
      const eventName = match.groups?.event;

      if (eventName !== undefined) {
        eventNames.add(eventName);
      }
    }

    expect(eventNames.size).toBeGreaterThan(0);

    const missingEvents = [...eventNames].filter(
      (eventName) => !telemetryDoc.includes(`\`${eventName}\``)
    );

    expect(missingEvents).toStrictEqual([]);
  });

  it("documents every table pruned by retention.ts consistently in dpa.mdx, configuration.mdx, and legal/pages.ts", () => {
    const retentionSource = readFileSync(RETENTION_REPO_PATH, "utf-8");
    const dpaMdx = readFileSync(DPA_MDX_PATH, "utf-8");
    const configurationMdx = readFileSync(CONFIGURATION_MDX_PATH, "utf-8");
    const legalPagesSource = readFileSync(LEGAL_PAGES_PATH, "utf-8");
    const prunedTables = extractPrunedRetentionTables(retentionSource);
    const failures: string[] = [];

    for (const [tableName, tier] of prunedTables) {
      const spec = DPA_RETENTION_SPEC_MAP.get(tableName);

      if (spec === undefined) {
        failures.push(
          `Missing DPA_RETENTION_TABLE_SPECS entry for ${tableName}`
        );
        continue;
      }

      if (spec.tier !== tier) {
        failures.push(
          `Tier mismatch for ${tableName}: retention.ts=${tier}, spec=${spec.tier}`
        );
      }

      const dpaRow = findMarkdownTableRow(dpaMdx, tier);

      if (dpaRow === undefined || !dpaRow.includes(`\`${tableName}\``)) {
        failures.push(
          `Table "${tableName}" missing from "${tier}" row in apps/docs/docs/legal/dpa.mdx`
        );
      }

      if (!configurationMdx.includes(`\`${tableName}\``)) {
        failures.push(
          `Table "${tableName}" missing from apps/docs/docs/self-hosting/configuration.mdx`
        );
      }

      const legalRow = findLegalDpaRow(legalPagesSource, tier);

      if (legalRow === undefined || !legalRow.includes(spec.legalPageLabel)) {
        failures.push(
          `Label "${spec.legalPageLabel}" for "${tableName}" missing from "${tier}" row in packages/api/src/legal/pages.ts`
        );
      }
    }

    expect(prunedTables.size).toBeGreaterThanOrEqual(10);
    expect([...prunedTables.keys()].toSorted()).toStrictEqual(
      [...DPA_RETENTION_SPEC_MAP.keys()].toSorted()
    );
    expect(failures).toStrictEqual([]);
  });
});
