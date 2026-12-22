import { OrganizationIdSchema } from "@repo/domain";
import { Stream } from "effect";
import { http, HttpResponse } from "msw";
import { afterEach, describe, expect, it, vi } from "vitest";

import { callApi } from "./api.ts";
import { server } from "./test-setup.ts";

const ORG_ID = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02q");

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
});
