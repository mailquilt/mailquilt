import { MailquiltApi } from "@repo/contract";
import { OrganizationIdSchema } from "@repo/domain";
import { ByteSize, Predicate, Schema, Stream } from "effect";
import type { SchemaAST } from "effect";
import { HttpApiError } from "effect/http-api";
import { http, HttpResponse } from "msw";
import { afterEach, describe, expect, it, vi } from "vitest";

import { callApi, TERMINAL_CLIENT_ERROR_TAGS } from "./api.ts";
import { server } from "./test-setup.ts";

const ORG_ID = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02q");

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

const isTerminalClientStatus = (status: number) =>
  status >= 400 && status < 500 && status !== 408;

const UPLOADED_JOB = {
  completedAt: null,
  createdAt: "2026-11-22T09:00:00.000Z",
  createdCount: 0,
  errorMessage: null,
  filename: "kit-subscribers.csv",
  headers: ["email"],
  id: "imp_01h455vb4pex5vsknk084sn02q",
  listIds: [],
  mapping: null,
  optedOutCount: 0,
  optOutUnsubscribed: false,
  pendingCount: 0,
  previewSummary: {
    complaint: 0,
    detectedTagCount: 0,
    hardBounce: 0,
    nonSubscribed: 0,
    optedOut: 0,
    sampleTags: [],
    subscribed: 1,
    unsubscribed: 0,
  },
  processedRows: 0,
  sampleRows: [["ada@example.com"]],
  skippedCount: 0,
  sourceFiles: [],
  sourcePlatform: "kit",
  startedAt: null,
  status: "pending_mapping",
  suppressedCount: 0,
  taggedCount: 0,
  totalRows: 1,
  unsubscribedCount: 0,
  updatedCount: 0,
};

describe("dashboard API client", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("materializes streaming upload bodies into Uint8Array without duplex so HTTP/1.1 browsers accept uploads", async () => {
    let receivedBody = "";

    server.use(
      http.post(
        "*/api/organizations/:organizationId/contact-imports",
        async ({ request }) => {
          receivedBody = await request.text();

          return HttpResponse.json(UPLOADED_JOB, { status: 201 });
        }
      )
    );

    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const csvBytes = new TextEncoder().encode("email\nada@example.com\n");

    const job = await callApi((client) =>
      client.contactImports.upload({
        params: { organizationId: ORG_ID },
        payload: Stream.make(csvBytes),
        query: { filename: "kit-subscribers.csv", sourcePlatform: "kit" },
      })
    );

    const init = fetchSpy.mock.calls.at(0)?.[1];

    expect(job.id).toBe(UPLOADED_JOB.id);
    expect(receivedBody).toBe("email\nada@example.com\n");
    expect(init?.body).toBeInstanceOf(Uint8Array);
    expect(init?.body).not.toBeInstanceOf(ReadableStream);
    expect(init !== undefined && "duplex" in init).toBeFalsy();
  });

  it("keeps TERMINAL_CLIENT_ERROR_TAGS in exact parity with all 4xx (excluding 408) contract and HttpApiError tags", () => {
    const contract4xxTags = new Set<string>();
    const contract5xxTags = new Set<string>();

    for (const group of Object.values(MailquiltApi.groups)) {
      for (const endpoint of Object.values(group.endpoints)) {
        for (const schema of endpoint.error) {
          const tag = extractSchemaTag(schema.ast);
          const status = extractHttpApiStatus(schema.ast);

          if (tag === undefined) {
            continue;
          }

          if (isTerminalClientStatus(status)) {
            contract4xxTags.add(tag);
          } else if (status >= 500) {
            contract5xxTags.add(tag);
          }
        }
      }
    }

    const builtIn4xxTags = new Set<string>([
      new HttpApiError.HttpApiPayloadTooLarge({
        limit: "maxBytes",
        size: ByteSize.bytes(0),
      })._tag,
    ]);

    for (const candidate of Object.values(HttpApiError)) {
      if (!Schema.isSchema(candidate)) {
        continue;
      }

      const status = extractHttpApiStatus(candidate.ast);
      const tag = extractSchemaTag(candidate.ast);

      if (tag !== undefined && isTerminalClientStatus(status)) {
        builtIn4xxTags.add(tag);
      }
    }

    const expectedTerminalTags = new Set([
      ...contract4xxTags,
      ...builtIn4xxTags,
    ]);

    const missingTags = [...expectedTerminalTags].filter(
      (tag) => !TERMINAL_CLIENT_ERROR_TAGS.has(tag)
    );

    const staleOrUnexpectedTags = [...TERMINAL_CLIENT_ERROR_TAGS].filter(
      (tag) => !expectedTerminalTags.has(tag)
    );

    const leakedServerTags = [...contract5xxTags].filter((tag) =>
      TERMINAL_CLIENT_ERROR_TAGS.has(tag)
    );

    expect(contract4xxTags.size).toBeGreaterThan(0);
    expect(contract5xxTags.size).toBeGreaterThan(0);
    expect(missingTags).toStrictEqual([]);
    expect(staleOrUnexpectedTags).toStrictEqual([]);
    expect(leakedServerTags).toStrictEqual([]);
  });
});
