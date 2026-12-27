import { describe, expect, it } from "vitest";

import {
  createMailquiltClient,
  hasErrorTag,
  isMailquiltApiError,
  MailquiltApiError,
} from "../src/index.ts";
import type { FetchLike, JsonValue } from "../src/index.ts";

const TEST_ORG_ID = "org_01h455vb4pex5vsknk084sn02q";
const TEST_ALT_ORG_ID = "org_01h455vb4pex5vsknk084sn02r";
const TEST_CONTACT_ID = "cnt_01h455vb4pex5vsknk084sn02q";
const TEST_TEMPLATE_ID = "tpl_01h455vb4pex5vsknk084sn02q";
const TEST_API_KEY = "mq_aaaa_aaaa_aaaa_1111";

interface RecordedCall {
  readonly body: BodyInit | null | undefined;
  readonly headers: Headers;
  readonly method: string;
  readonly url: URL;
}

const jsonResponse = (
  payload: JsonValue,
  init?: { readonly headers?: Record<string, string>; readonly status?: number }
) =>
  Response.json(
    payload,
    init?.headers === undefined
      ? { status: init?.status ?? 200 }
      : { headers: init.headers, status: init.status ?? 200 }
  );

const extractRequestUrl = (input: RequestInfo | URL) => {
  if (input instanceof Request) {
    return input.url;
  }

  if (input instanceof URL) {
    return input.toString();
  }

  return input;
};

const createMockFetch = (
  handlers: readonly ((
    call: RecordedCall,
    signal: AbortSignal | null | undefined
  ) => Promise<Response> | Response)[]
) => {
  const calls: RecordedCall[] = [];
  let index = 0;

  const fetchImpl: FetchLike = (input, init) => {
    const call: RecordedCall = {
      body: init?.body,
      headers: new Headers(init?.headers),
      method: init?.method ?? "GET",
      url: new URL(extractRequestUrl(input)),
    };

    calls.push(call);

    const handler = handlers[index];

    index += 1;

    if (handler === undefined) {
      return Promise.reject(
        new Error(`Unexpected fetch call #${String(index)}`)
      );
    }

    return Promise.resolve(handler(call, init?.signal));
  };

  return { calls, fetchImpl };
};

describe("MailquiltClient configuration, security, and request building", () => {
  it("normalizes valid baseUrl and strips trailing slashes", () => {
    const client = createMailquiltClient({
      baseUrl: "https://mail.example.com/subpath///",
    });

    expect(client.baseUrl).toBe("https://mail.example.com/subpath");
  });

  it("rejects invalid, non-http, credentialed, or query/hash baseUrl values", () => {
    const invalidUrls = [
      ["", "baseUrl must not be empty"],
      ["ftp://mail.example.com", "Unsupported Mailquilt baseUrl protocol"],
      ["https://user:pass@mail.example.com", "embedded credentials"],
      ["https://mail.example.com?foo=bar", "query parameters"],
      ["https://mail.example.com#section", "URL fragment"],
    ] as const;

    for (const [baseUrl, expectedMessage] of invalidUrls) {
      expect(() => createMailquiltClient({ baseUrl })).toThrow(expectedMessage);
    }
  });

  it("rejects header injection control characters across all header surfaces", async () => {
    const { calls, fetchImpl } = createMockFetch([]);

    const syncErrors = [
      () =>
        createMailquiltClient({
          apiKey: "mq_aaaa\r\nX-Injected: 1",
          baseUrl: "https://mail.example.com",
        }),
      () =>
        createMailquiltClient({
          baseUrl: "https://mail.example.com",
          userAgent: "app/1.0\nEvil: true",
        }),
      () =>
        createMailquiltClient({
          baseUrl: "https://mail.example.com",
          defaultHeaders: { "X-Custom": "ok\r\nInjected: yes" },
        }),
      () =>
        createMailquiltClient({
          baseUrl: "https://mail.example.com",
          defaultHeaders: { "Bad Header": "value" },
        }),
    ].map((fn) => {
      try {
        fn();

        return "no-error";
      } catch (error) {
        return error instanceof Error ? error.message : String(error);
      }
    });

    const client = createMailquiltClient({
      apiKey: TEST_API_KEY,
      baseUrl: "https://mail.example.com",
      fetch: fetchImpl,
      organizationId: TEST_ORG_ID,
    });

    const asyncResults = await Promise.allSettled([
      client.contacts.list(undefined, {
        idempotencyKey: "key-1\r\nX-Bad: 1",
      }),
      client.contacts.list(undefined, {
        headers: { "X-Trace": "abc\nX-Injected: 1" },
      }),
      client.rawRequest({
        body: "data",
        contentType: "text/plain\r\nX-Bad: 1",
        method: "POST",
        path: "/api/custom",
      }),
    ]);

    expect({
      asyncRejected: asyncResults.every((entry) => entry.status === "rejected"),
      callCount: calls.length,
      syncRejected: syncErrors.every(
        (msg) =>
          msg.includes("control characters") ||
          msg.includes("invalid characters")
      ),
    }).toStrictEqual({
      asyncRejected: true,
      callCount: 0,
      syncRejected: true,
    });
  });

  it("injects Authorization Bearer header and default organizationId with per-call override", async () => {
    const { calls, fetchImpl } = createMockFetch([
      () => jsonResponse({ contacts: [], next: null, total: 0 }),
      () => jsonResponse({ contacts: [], next: null, total: 0 }),
    ]);

    const client = createMailquiltClient({
      apiKey: TEST_API_KEY,
      baseUrl: "https://mail.example.com",
      fetch: fetchImpl,
      organizationId: TEST_ORG_ID,
    });

    await client.contacts.list({ query: { search: "ada" } });
    await client.contacts.list({
      organizationId: TEST_ALT_ORG_ID,
      query: { after: TEST_CONTACT_ID },
    });

    expect(
      calls.map((call) => ({
        after: call.url.searchParams.get("after"),
        auth: call.headers.get("authorization"),
        pathname: call.url.pathname,
        search: call.url.searchParams.get("search"),
      }))
    ).toStrictEqual([
      {
        after: null,
        auth: `Bearer ${TEST_API_KEY}`,
        pathname: `/api/organizations/${TEST_ORG_ID}/contacts`,
        search: "ada",
      },
      {
        after: TEST_CONTACT_ID,
        auth: `Bearer ${TEST_API_KEY}`,
        pathname: `/api/organizations/${TEST_ALT_ORG_ID}/contacts`,
        search: null,
      },
    ]);
  });

  it("fails before fetch when organizationId is neither configured nor passed", async () => {
    const { calls, fetchImpl } = createMockFetch([]);

    const client = createMailquiltClient({
      baseUrl: "https://mail.example.com",
      fetch: fetchImpl,
    });

    await expect(client.contacts.list()).rejects.toThrow(
      'requires "organizationId"'
    );
    expect(calls).toHaveLength(0);
  });

  it("rejects path traversal, delimiters, encoded slashes, and origin overrides", async () => {
    const { calls, fetchImpl } = createMockFetch([]);

    expect(() =>
      createMailquiltClient({
        baseUrl: "https://mail.example.com",
        organizationId: "../other-org",
      })
    ).toThrow("forbidden path traversal");

    const client = createMailquiltClient({
      baseUrl: "https://mail.example.com",
      fetch: fetchImpl,
      organizationId: TEST_ORG_ID,
    });

    const badParams = [
      "   ",
      ".",
      "..",
      "//evil.com",
      "cnt/../../admin",
      "cnt?x=1",
      "cnt#frag",
      "cnt%2fadmin",
      "cnt%2e%2e",
      "cnt%5cadmin",
      "cnt\u0000bad",
    ];

    const badRawPaths = [
      "//evil.com/steal",
      "https://evil.com/steal",
      "/api/../admin",
      "/api/contacts?foo=bar",
      "/api/contacts#frag",
      "/api/%2fadmin",
      "/api/\\admin",
    ];

    const paramResults = await Promise.allSettled(
      badParams.map((contactId) => client.contacts.get({ contactId }))
    );

    const rawPathResults = await Promise.allSettled(
      badRawPaths.map((rawPath) =>
        client.rawRequest({ method: "GET", path: rawPath })
      )
    );

    expect({
      callCount: calls.length,
      paramRejectedCount: paramResults.filter((r) => r.status === "rejected")
        .length,
      rawPathRejectedCount: rawPathResults.filter(
        (r) => r.status === "rejected"
      ).length,
    }).toStrictEqual({
      callCount: 0,
      paramRejectedCount: badParams.length,
      rawPathRejectedCount: badRawPaths.length,
    });
  });

  it("serializes scalar and array query parameters cleanly and skips undefined", async () => {
    const { calls, fetchImpl } = createMockFetch([
      () => jsonResponse({ recipients: 42 }),
    ]);

    const client = createMailquiltClient({
      baseUrl: "https://mail.example.com",
      fetch: fetchImpl,
      organizationId: TEST_ORG_ID,
    });

    const result = await client.campaigns.countRecipients({
      query: {
        excludedListIds: undefined,
        listIds: ["lst_1", "lst_2"],
        segmentIds: ["seg_1"],
      },
    });

    expect({
      hasExcluded: calls[0]?.url.searchParams.has("excludedListIds"),
      listIds: calls[0]?.url.searchParams.getAll("listIds"),
      recipients: result.recipients,
      segmentIds: calls[0]?.url.searchParams.getAll("segmentIds"),
    }).toStrictEqual({
      hasExcluded: false,
      listIds: ["lst_1", "lst_2"],
      recipients: 42,
      segmentIds: ["seg_1"],
    });
  });

  it("handles 204 No Content and rawRequest text or unauthenticated health endpoints", async () => {
    const { fetchImpl } = createMockFetch([
      () => new Response(null, { status: 204 }),
      () => jsonResponse({ status: "ok" }),
      () =>
        new Response("email,status\nada@example.com,subscribed\n", {
          headers: { "content-type": "text/csv; charset=utf-8" },
          status: 200,
        }),
    ]);

    const client = createMailquiltClient({
      baseUrl: "https://mail.example.com",
      fetch: fetchImpl,
      organizationId: TEST_ORG_ID,
    });

    const removed = await client.contacts.remove({
      contactId: TEST_CONTACT_ID,
    });

    const health = await client.rawRequest<{ readonly status: string }>({
      method: "GET",
      path: "/health",
    });

    const csv = await client.rawRequest<string>({
      method: "GET",
      path: `/api/organizations/${TEST_ORG_ID}/contacts/export`,
      responseType: "text",
    });

    expect(removed).toBeUndefined();
    expect(health).toStrictEqual({ status: "ok" });
    expect(csv).toBe("email,status\nada@example.com,subscribed\n");
  });
});

describe("MailquiltClient binary uploads (contactImports.upload and images.upload)", () => {
  it("transmits raw CSV string and sliced ZIP bytes on contactImports.upload with exact Content-Type", async () => {
    const { calls, fetchImpl } = createMockFetch([
      () =>
        jsonResponse(
          {
            columns: ["email", "first_name"],
            createdAt: "2026-01-01T00:00:00.000Z",
            filename: "subscribers.csv",
            id: "imp_01h455vb4pex5vsknk084sn02q",
            status: "uploaded",
            totalRows: 1,
          },
          { status: 201 }
        ),
      () =>
        jsonResponse(
          {
            columns: ["Email Address"],
            createdAt: "2026-01-01T00:00:00.000Z",
            filename: "mailchimp.zip",
            id: "imp_01h455vb4pex5vsknk084sn02r",
            status: "uploaded",
            totalRows: 10,
          },
          { status: 201 }
        ),
    ]);

    const client = createMailquiltClient({
      apiKey: TEST_API_KEY,
      baseUrl: "https://mail.example.com",
      defaultHeaders: { "Content-Type": "application/json" },
      fetch: fetchImpl,
      organizationId: TEST_ORG_ID,
    });

    const csvPayload = "email,first_name\nada@example.com,Ada\n";

    await client.contactImports.upload({
      body: csvPayload,
      contentType: "text/csv",
      query: { filename: "subscribers.csv", sourcePlatform: "csv" },
    });

    const backing = new Uint8Array([0xff, 0x50, 0x4b, 0x03, 0x04, 0xee]);
    const zipSlice = backing.subarray(1, 5);

    await client.contactImports.upload({
      body: zipSlice,
      contentType: "application/zip",
      query: { filename: "mailchimp.zip", sourcePlatform: "mailchimp" },
    });

    expect({
      csvBody: calls[0]?.body,
      csvContentType: calls[0]?.headers.get("content-type"),
      csvPlatform: calls[0]?.url.searchParams.get("sourcePlatform"),
      zipBytes: [
        ...(calls[1]?.body instanceof Uint8Array ? calls[1].body : []),
      ],
      zipContentType: calls[1]?.headers.get("content-type"),
      zipIsUint8Array: calls[1]?.body instanceof Uint8Array,
    }).toStrictEqual({
      csvBody: csvPayload,
      csvContentType: "text/csv",
      csvPlatform: "csv",
      zipBytes: [0x50, 0x4b, 0x03, 0x04],
      zipContentType: "application/zip",
      zipIsUint8Array: true,
    });
  });

  it("transmits raw PNG Uint8Array, JPEG ArrayBuffer, and FormData rawRequest without JSON.stringify", async () => {
    const { calls, fetchImpl } = createMockFetch([
      () =>
        jsonResponse(
          {
            bytes: 4,
            contentType: "image/png",
            createdAt: "2026-01-01T00:00:00.000Z",
            filename: "logo.png",
            height: 10,
            id: "img_01h455vb4pex5vsknk084sn02q",
            url: "https://mail.example.com/i/logo.png",
            width: 10,
          },
          { status: 201 }
        ),
      () =>
        jsonResponse(
          {
            bytes: 4,
            contentType: "image/jpeg",
            createdAt: "2026-01-01T00:00:00.000Z",
            filename: "hero.jpg",
            height: 20,
            id: "img_01h455vb4pex5vsknk084sn02r",
            url: "https://mail.example.com/i/hero.jpg",
            width: 20,
          },
          { status: 201 }
        ),
      () => jsonResponse({ ok: true }),
    ]);

    const client = createMailquiltClient({
      baseUrl: "https://mail.example.com",
      fetch: fetchImpl,
      organizationId: TEST_ORG_ID,
    });

    const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);

    await client.images.upload({
      body: pngBytes,
      contentType: "image/png",
      query: { filename: "logo.png" },
    });

    const jpegBuffer = new Uint8Array([0xff, 0xd8, 0xff, 0xe0]).buffer;

    await client.images.upload({
      body: jpegBuffer,
      contentType: "image/jpeg",
      query: { filename: "hero.jpg" },
    });

    const formData = new FormData();

    formData.set("note", "multipart-check");
    await client.rawRequest({
      body: formData,
      method: "POST",
      path: "/api/custom-upload",
    });

    expect({
      formBodyIsFormData: calls[2]?.body === formData,
      formHasContentType: calls[2]?.headers.has("content-type"),
      jpegBodyMatches: calls[1]?.body === jpegBuffer,
      jpegContentType: calls[1]?.headers.get("content-type"),
      pngBytes: [
        ...(calls[0]?.body instanceof Uint8Array ? calls[0].body : []),
      ],
      pngContentType: calls[0]?.headers.get("content-type"),
      pngIsUint8Array: calls[0]?.body instanceof Uint8Array,
    }).toStrictEqual({
      formBodyIsFormData: true,
      formHasContentType: false,
      jpegBodyMatches: true,
      jpegContentType: "image/jpeg",
      pngBytes: [0x89, 0x50, 0x4e, 0x47],
      pngContentType: "image/png",
      pngIsUint8Array: true,
    });
  });
});

const createStrictWebIdlFetch = (
  receivers: (typeof globalThis | undefined)[],
  preconnect: typeof globalThis.fetch.preconnect
) => {
  const strictFetch = function strictFetch(
    this: typeof globalThis | undefined,
    _input: RequestInfo | URL
  ) {
    if (this !== undefined && this !== globalThis) {
      throw new TypeError("Illegal invocation");
    }

    receivers.push(this);

    return Promise.resolve(
      jsonResponse({ contacts: [], next: null, total: 0 })
    );
  };

  return Object.assign(strictFetch, { preconnect });
};

describe("MailquiltClient error discrimination, secret hygiene, and safe retries", () => {
  it("decodes _tag errors with isMailquiltApiError, isTag, and hasErrorTag while scrubbing apiKey", async () => {
    const { fetchImpl } = createMockFetch([
      () =>
        jsonResponse(
          {
            _tag: "TemplateRevisionConflict",
            detail: `Expected revision 3 while authenticating ${TEST_API_KEY}`,
          },
          {
            headers: { "x-request-id": "req_01h455vb4pex5vsknk084sn02q" },
            status: 409,
          }
        ),
    ]);

    const client = createMailquiltClient({
      apiKey: TEST_API_KEY,
      baseUrl: "https://mail.example.com",
      fetch: fetchImpl,
      organizationId: TEST_ORG_ID,
    });

    let caught: unknown;

    try {
      await client.templates.publish({
        body: { expectedRevision: 3 },
        templateId: TEST_TEMPLATE_ID,
      });
    } catch (error) {
      caught = error;
    }

    if (!isMailquiltApiError(caught)) {
      throw new Error("Expected MailquiltApiError to be thrown.");
    }

    expect({
      code: caught.code,
      hasConflictTag: hasErrorTag(caught, "TemplateRevisionConflict"),
      hasOtherTag: hasErrorTag(caught, "TemplateVariablesInvalid"),
      isRetryable: caught.isRetryable,
      isRevisionConflict: caught.isTag("TemplateRevisionConflict"),
      jsonContainsSecret: JSON.stringify(caught).includes(TEST_API_KEY),
      messageContainsRedacted: caught.message.includes("[redacted]"),
      messageContainsSecret: caught.message.includes(TEST_API_KEY),
      requestId: caught.requestId,
      status: caught.status,
    }).toStrictEqual({
      code: "TemplateRevisionConflict",
      hasConflictTag: true,
      hasOtherTag: false,
      isRetryable: false,
      isRevisionConflict: true,
      jsonContainsSecret: false,
      messageContainsRedacted: true,
      messageContainsSecret: false,
      requestId: "req_01h455vb4pex5vsknk084sn02q",
      status: 409,
    });
  });

  it("retries GET on 429 respecting clamped Retry-After and rejects negative or NaN Retry-After", async () => {
    const delays: number[] = [];

    const { calls, fetchImpl } = createMockFetch([
      () =>
        jsonResponse(
          { _tag: "RateLimited", retryAfterSeconds: 2 },
          { headers: { "retry-after": "2" }, status: 429 }
        ),
      () =>
        jsonResponse(
          { _tag: "RateLimited", retryAfterSeconds: -10 },
          { headers: { "retry-after": "-10" }, status: 429 }
        ),
      () =>
        jsonResponse(
          { _tag: "RateLimited" },
          { headers: { "retry-after": "999999" }, status: 429 }
        ),
      () => jsonResponse({ contacts: [], next: null, total: 0 }),
    ]);

    const client = createMailquiltClient({
      apiKey: TEST_API_KEY,
      baseUrl: "https://mail.example.com",
      fetch: fetchImpl,
      maxRetries: 3,
      organizationId: TEST_ORG_ID,
      random: () => 0.5,
      sleep: (ms) => {
        delays.push(ms);

        return Promise.resolve();
      },
    });

    const page = await client.contacts.list();

    expect(page.total).toBe(0);
    expect(calls).toHaveLength(4);
    expect(delays).toStrictEqual([2000, 375, 60_000]);
  });

  it("refuses to retry non-idempotent POST without idempotencyKey", async () => {
    const delays: number[] = [];

    const noKeyMock = createMockFetch([
      () => jsonResponse({ _tag: "StorageUnavailable" }, { status: 503 }),
      () => jsonResponse({ id: "trx_should_not_run" }, { status: 202 }),
    ]);

    const clientWithoutKey = createMailquiltClient({
      apiKey: TEST_API_KEY,
      baseUrl: "https://mail.example.com",
      fetch: noKeyMock.fetchImpl,
      maxRetries: 2,
      organizationId: TEST_ORG_ID,
      sleep: (ms) => {
        delays.push(ms);

        return Promise.resolve();
      },
    });

    await expect(
      clientWithoutKey.transactional.send({
        body: {
          fromEmail: "noreply@example.com",
          html: "<p>Hello</p>",
          subject: "Hi",
          to: "ada@example.com",
        },
      })
    ).rejects.toThrow(MailquiltApiError);

    expect(noKeyMock.calls).toHaveLength(1);
    expect(delays).toHaveLength(0);
  });

  it("invokes default and custom fetch without binding this to MailquiltClient", async () => {
    const originalFetch = globalThis.fetch;
    const observedReceivers: (typeof globalThis | undefined)[] = [];
    const customReceivers: (typeof globalThis | undefined)[] = [];

    const strictGlobalFetch = createStrictWebIdlFetch(
      observedReceivers,
      originalFetch.preconnect
    );

    const strictCustomFetch = createStrictWebIdlFetch(
      customReceivers,
      originalFetch.preconnect
    );

    try {
      // oxlint-disable-next-line landmines-testing/no-test-doubles -- Node/Bun fetch does not throw WebIDL Illegal invocation when bound to a non-global receiver.
      globalThis.fetch = strictGlobalFetch;

      const defaultClient = createMailquiltClient({
        apiKey: TEST_API_KEY,
        baseUrl: "https://mail.example.com",
        organizationId: TEST_ORG_ID,
      });

      const explicitGlobalClient = createMailquiltClient({
        apiKey: TEST_API_KEY,
        baseUrl: "https://mail.example.com",
        fetch: globalThis.fetch,
        organizationId: TEST_ORG_ID,
      });

      const customClient = createMailquiltClient({
        apiKey: TEST_API_KEY,
        baseUrl: "https://mail.example.com",
        fetch: strictCustomFetch,
        organizationId: TEST_ORG_ID,
      });

      await defaultClient.contacts.list();
      await explicitGlobalClient.contacts.list();
      await customClient.contacts.list();

      expect(observedReceivers).toStrictEqual([globalThis, globalThis]);
      expect(customReceivers).toStrictEqual([undefined]);
    } finally {
      // oxlint-disable-next-line landmines-testing/no-test-doubles -- restores globalThis.fetch after simulating browser WebIDL Illegal invocation.
      globalThis.fetch = originalFetch;
    }
  });

  it("retries only endpoints carrying their server-enforced idempotency key", async () => {
    const delays: number[] = [];

    const mock = createMockFetch([
      () => jsonResponse({ _tag: "StorageUnavailable" }, { status: 503 }),
      () =>
        jsonResponse(
          { id: "trx_01h455vb4pex5vsknk084sn02q", status: "queued" },
          { status: 202 }
        ),
      () => jsonResponse({ _tag: "StorageUnavailable" }, { status: 503 }),
      () =>
        jsonResponse(
          { id: "trx_01h455vb4pex5vsknk084sn02r", status: "queued" },
          { status: 202 }
        ),
      () => jsonResponse({ _tag: "StorageUnavailable" }, { status: 503 }),
      () => jsonResponse({ messages: [] }, { status: 202 }),
      () => jsonResponse({ _tag: "StorageUnavailable" }, { status: 503 }),
      () =>
        jsonResponse({ id: "evt_01h455vb4pex5vsknk084sn02q" }, { status: 201 }),
      () => jsonResponse({ _tag: "StorageUnavailable" }, { status: 503 }),
      () =>
        jsonResponse({ id: "evt_01h455vb4pex5vsknk084sn02r" }, { status: 201 }),
    ]);

    const client = createMailquiltClient({
      apiKey: TEST_API_KEY,
      baseUrl: "https://mail.example.com",
      fetch: mock.fetchImpl,
      maxRetries: 1,
      organizationId: TEST_ORG_ID,
      random: () => 0,
      sleep: (ms) => {
        delays.push(ms);

        return Promise.resolve();
      },
    });

    const sentViaOption = await client.transactional.send(
      {
        body: {
          fromEmail: "noreply@example.com",
          html: "<p>Hello</p>",
          subject: "Hi",
          to: "ada@example.com",
        },
      },
      { idempotencyKey: "order-1042" }
    );

    const sentViaHeader = await client.transactional.send({
      body: {
        fromEmail: "noreply@example.com",
        html: "<p>Hello</p>",
        subject: "Hi",
        to: "ada@example.com",
      },
      headers: { "idempotency-key": "order-1043" },
    });

    await client.transactional.sendBatch({
      body: {
        messages: [
          {
            fromEmail: "noreply@example.com",
            html: "<p>Batch 1</p>",
            idempotencyKey: "batch-item-1",
            subject: "Hi",
            to: "ada@example.com",
          },
          {
            fromEmail: "noreply@example.com",
            html: "<p>Batch 2</p>",
            idempotencyKey: "batch-item-2",
            subject: "Hi",
            to: "grace@example.com",
          },
        ],
      },
    });

    await client.events.track({
      body: {
        email: "ada@example.com",
        event: "order.placed",
        messageId: "track-1042",
      },
    });

    await client.events.create({
      body: {
        email: "ada@example.com",
        idempotencyKey: "event-1042",
        name: "order.placed",
      },
    });

    expect({
      delays,
      keys: mock.calls.map((c) => c.headers.get("idempotency-key")),
      sentIds: [sentViaOption.id, sentViaHeader.id],
    }).toStrictEqual({
      delays: [125, 125, 125, 125, 125],
      keys: [
        "order-1042",
        "order-1042",
        "order-1043",
        "order-1043",
        null,
        null,
        null,
        null,
        null,
        null,
      ],
      sentIds: [
        "trx_01h455vb4pex5vsknk084sn02q",
        "trx_01h455vb4pex5vsknk084sn02r",
      ],
    });
  });

  it("refuses to retry mutations that ignore the Idempotency-Key header or lack complete body dedup keys", async () => {
    const delays: number[] = [];

    const mock = createMockFetch([
      () => jsonResponse({ _tag: "StorageUnavailable" }, { status: 503 }),
      () => jsonResponse({ _tag: "StorageUnavailable" }, { status: 503 }),
      () => jsonResponse({ _tag: "StorageUnavailable" }, { status: 503 }),
      () => jsonResponse({ _tag: "StorageUnavailable" }, { status: 503 }),
      () => jsonResponse({ _tag: "StorageUnavailable" }, { status: 503 }),
      () => jsonResponse({ _tag: "StorageUnavailable" }, { status: 503 }),
      () => jsonResponse({ _tag: "StorageUnavailable" }, { status: 503 }),
    ]);

    const client = createMailquiltClient({
      apiKey: TEST_API_KEY,
      baseUrl: "https://mail.example.com",
      fetch: mock.fetchImpl,
      maxRetries: 2,
      organizationId: TEST_ORG_ID,
      sleep: (ms) => {
        delays.push(ms);

        return Promise.resolve();
      },
    });

    const attempts = [
      () =>
        client.events.track(
          {
            body: {
              email: "ada@example.com",
              event: "order.placed",
            },
          },
          { idempotencyKey: "ignored-header-key" }
        ),
      () =>
        client.events.track({
          body: {
            email: "ada@example.com",
            event: "order.placed",
            messageId: "   ",
          },
        }),
      () =>
        client.events.create(
          {
            body: {
              email: "ada@example.com",
              name: "order.placed",
            },
          },
          { idempotencyKey: "ignored-header-key" }
        ),
      () =>
        client.transactional.sendBatch(
          {
            body: {
              messages: [
                {
                  fromEmail: "noreply@example.com",
                  html: "<p>One</p>",
                  idempotencyKey: "batch-item-1",
                  subject: "Hi",
                  to: "ada@example.com",
                },
                {
                  fromEmail: "noreply@example.com",
                  html: "<p>Two</p>",
                  subject: "Hi",
                  to: "grace@example.com",
                },
              ],
            },
          },
          { idempotencyKey: "ignored-header-key" }
        ),
      () =>
        client.transactional.sendBatch(
          {
            body: {
              messages: [
                {
                  fromEmail: "noreply@example.com",
                  html: "<p>Blank</p>",
                  idempotencyKey: "   ",
                  subject: "Hi",
                  to: "ada@example.com",
                },
              ],
            },
          },
          { idempotencyKey: "ignored-header-key" }
        ),
      () =>
        client.contacts.identify(
          {
            body: {
              email: "ada@example.com",
            },
          },
          { idempotencyKey: "ignored-header-key" }
        ),
      () =>
        client.rawRequest({
          body: { ok: true },
          idempotencyKey: "raw-header-key",
          method: "POST",
          path: `/api/organizations/${TEST_ORG_ID}/transactional/send`,
        }),
    ];

    const outcomes = await Promise.allSettled(
      attempts.map((attempt) => attempt())
    );

    expect(
      outcomes.map((outcome) => ({
        isApiError:
          outcome.status === "rejected" &&
          outcome.reason instanceof MailquiltApiError,
        status: outcome.status,
      }))
    ).toStrictEqual(
      attempts.map(() => ({ isApiError: true, status: "rejected" }))
    );

    expect(mock.calls).toHaveLength(attempts.length);
    expect(delays).toHaveLength(0);
  });

  it("honors caller AbortSignal before fetch and during retry sleep", async () => {
    const controller = new AbortController();

    controller.abort(new DOMException("User cancelled", "AbortError"));

    const { calls, fetchImpl } = createMockFetch([]);

    const client = createMailquiltClient({
      apiKey: TEST_API_KEY,
      baseUrl: "https://mail.example.com",
      fetch: fetchImpl,
      organizationId: TEST_ORG_ID,
    });

    await expect(
      client.contacts.list(undefined, { signal: controller.signal })
    ).rejects.toThrow("User cancelled");
    expect(calls).toHaveLength(0);

    const retryController = new AbortController();

    const retryMock = createMockFetch([
      () => jsonResponse({ _tag: "StorageUnavailable" }, { status: 503 }),
    ]);

    const retryClient = createMailquiltClient({
      apiKey: TEST_API_KEY,
      baseUrl: "https://mail.example.com",
      fetch: retryMock.fetchImpl,
      maxRetries: 2,
      organizationId: TEST_ORG_ID,
      sleep: (_ms, signal) => {
        retryController.abort(
          new DOMException("Cancelled mid-retry", "AbortError")
        );

        return Promise.reject(
          signal?.reason instanceof Error
            ? signal.reason
            : new DOMException("Aborted", "AbortError")
        );
      },
    });

    await expect(
      retryClient.contacts.list(undefined, { signal: retryController.signal })
    ).rejects.toThrow("Cancelled mid-retry");
    expect(retryMock.calls).toHaveLength(1);
  });

  it("supports typed client.request(operationId, ...) and retries transient network errors with timeout cleanup", async () => {
    const delays: number[] = [];

    const networkMock = createMockFetch([
      () => Promise.reject(new TypeError("socket closed")),
      () => jsonResponse({ contacts: [], next: null, total: 1 }),
    ]);

    const retryClient = createMailquiltClient({
      apiKey: TEST_API_KEY,
      baseUrl: "https://mail.example.com",
      fetch: networkMock.fetchImpl,
      maxRetries: 1,
      organizationId: TEST_ORG_ID,
      random: () => 0,
      sleep: (ms) => {
        delays.push(ms);

        return Promise.resolve();
      },
    });

    const listResult = await retryClient.request("contacts.list");

    const timeoutMock = createMockFetch([
      (_call, signal) => {
        const stream = new ReadableStream<Response>({
          start(controller) {
            signal?.addEventListener(
              "abort",
              () => {
                controller.error(
                  signal.reason instanceof Error
                    ? signal.reason
                    : new DOMException("Timed out", "TimeoutError")
                );
              },
              { once: true }
            );
          },
        });

        return stream
          .getReader()
          .read()
          .then(() => jsonResponse({ contacts: [], next: null, total: 0 }));
      },
    ]);

    const timeoutClient = createMailquiltClient({
      apiKey: TEST_API_KEY,
      baseUrl: "https://mail.example.com",
      fetch: timeoutMock.fetchImpl,
      maxRetries: 0,
      organizationId: TEST_ORG_ID,
      timeoutMs: 15,
    });

    await expect(timeoutClient.contacts.list()).rejects.toThrow(
      /timed out|timeout/iu
    );
    expect(listResult.total).toBe(1);
    expect(delays).toStrictEqual([125]);
  });

  it("returns empty string and empty ArrayBuffer on 200 responses with content-length 0", async () => {
    const { fetchImpl } = createMockFetch([
      () =>
        new Response("", {
          headers: { "content-length": "0" },
          status: 200,
        }),
      () =>
        new Response(new ArrayBuffer(0), {
          headers: { "content-length": "0" },
          status: 200,
        }),
    ]);

    const client = createMailquiltClient({
      apiKey: TEST_API_KEY,
      baseUrl: "https://mail.example.com",
      fetch: fetchImpl,
      organizationId: TEST_ORG_ID,
    });

    const text = await client.rawRequest<string>({
      method: "GET",
      path: "/empty-text",
      responseType: "text",
    });

    const buffer = await client.rawRequest<ArrayBuffer>({
      method: "GET",
      path: "/empty-bytes",
      responseType: "arrayBuffer",
    });

    expect(text).toBe("");
    expect(buffer).toBeInstanceOf(ArrayBuffer);
    expect(buffer.byteLength).toBe(0);
  });

  it("throws MailquiltApiError with code InvalidResponse when a 200 JSON response contains non-JSON text", async () => {
    const { fetchImpl } = createMockFetch([
      () =>
        new Response("<!doctype html><html><body>SPA</body></html>", {
          headers: {
            "content-type": "text/html",
            "x-request-id": "req_bad_json",
          },
          status: 200,
        }),
    ]);

    const client = createMailquiltClient({
      apiKey: TEST_API_KEY,
      baseUrl: "https://mail.example.com",
      fetch: fetchImpl,
      organizationId: TEST_ORG_ID,
    });

    await expect(client.contacts.list()).rejects.toMatchObject({
      code: "InvalidResponse",
      isRetryable: false,
      name: "MailquiltApiError",
      requestId: "req_bad_json",
      status: 200,
    });
  });
});
