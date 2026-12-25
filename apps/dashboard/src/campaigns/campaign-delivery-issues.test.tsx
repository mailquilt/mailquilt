import {
  CampaignIdSchema,
  CampaignReport,
  OrganizationIdSchema,
} from "@repo/domain";
import { fireEvent, screen, within } from "@testing-library/react";
import { Schema } from "effect";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  ACME,
  renderWithOrganizations,
} from "../organizations/test-organizations.tsx";
import { server } from "../test-setup.ts";
import { CampaignDeliveryIssues } from "./campaign-delivery-issues.tsx";
import { CAMPAIGN, DRAFT } from "./test-campaigns.ts";

const organizationId = OrganizationIdSchema.make(ACME.id);
const campaignId = CampaignIdSchema.make(DRAFT.id);
const ISSUES = `${CAMPAIGN}/issues`;

const CONTACT_A = "cnt_01h455vb4pex5vsknk084sn02a";
const CONTACT_B = "cnt_01h455vb4pex5vsknk084sn02b";
const CONTACT_C = "cnt_01h455vb4pex5vsknk084sn02c";

const makeReport = (overrides?: Partial<typeof CampaignReport.Type>) =>
  Schema.decodeUnknownSync(CampaignReport)({
    bounced: 0,
    clicked: 0,
    complained: 0,
    delivered: 100,
    failed: 0,
    feedbackTracked: true,
    hardBounced: 0,
    links: [],
    opened: 0,
    opensInflatedByPrivacyProtection: false,
    sent: 100,
    softBounced: 0,
    unsubscribed: 0,
    ...overrides,
  });

const emptyPage = () => ({
  issues: [],
  next: null,
  previous: null,
  start: 0,
  total: 0,
});

const cancelAnchorClick = (event: MouseEvent) => {
  if (event.target instanceof HTMLAnchorElement) {
    event.preventDefault();
  }
};

const renderIssues = (report: CampaignReport) =>
  renderWithOrganizations(
    <CampaignDeliveryIssues
      campaignId={campaignId}
      organizationId={organizationId}
      report={report}
    />
  );

describe("Campaign delivery issues", () => {
  beforeEach(() => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME]))
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("selects the first non-zero issue category by default", async () => {
    const requestedTypes: string[] = [];

    server.use(
      http.get(ISSUES, ({ request }) => {
        const type = new URL(request.url).searchParams.get("type") ?? "";
        requestedTypes.push(type);

        return HttpResponse.json({
          issues: [
            {
              contactId: CONTACT_A,
              email: "soft@example.com",
              reason: "Mailbox full",
              recordedAt: "2026-11-24T10:45:00.000Z",
              suppressed: false,
              type: "soft-bounce",
            },
          ],
          next: null,
          previous: null,
          start: 0,
          total: 1,
        });
      })
    );

    renderIssues(
      makeReport({ bounced: 2, complained: 1, failed: 3, softBounced: 2 })
    );

    const softTab = await screen.findByRole("tab", { name: /Soft bounces/u });
    const row = await screen.findByRole("link", { name: "soft@example.com" });

    expect(softTab.getAttribute("aria-selected")).toBe("true");
    expect(requestedTypes).toStrictEqual(["soft-bounce"]);
    expect(row).toBeDefined();
  });

  it("renders contact links, deleted contact fallback, reasons, and suppression state", async () => {
    server.use(
      http.get(ISSUES, () =>
        HttpResponse.json({
          issues: [
            {
              contactId: CONTACT_A,
              email: "ada@example.com",
              reason: "550 User unknown",
              recordedAt: "2026-11-24T10:45:00.000Z",
              suppressed: true,
              type: "hard-bounce",
            },
            {
              contactId: CONTACT_B,
              email: null,
              reason: null,
              recordedAt: null,
              suppressed: false,
              type: "hard-bounce",
            },
          ],
          next: null,
          previous: null,
          start: 0,
          total: 2,
        })
      )
    );

    renderIssues(makeReport({ bounced: 2, hardBounced: 2 }));

    const contactLink = await screen.findByRole("link", {
      name: /ada@example\.com/u,
    });

    expect(contactLink.getAttribute("href")).toBe(`/contacts/${CONTACT_A}`);
    expect(screen.getByText("Deleted contact")).toBeDefined();
    expect(screen.getByText("550 User unknown")).toBeDefined();
    expect(screen.getByText("Suppressed")).toBeDefined();
    expect(screen.getByText("Not suppressed")).toBeDefined();
  });

  it("switches across all four tabs, resets the cursor, and shows an empty state with disabled export", async () => {
    const requests: string[] = [];

    server.use(
      http.get(ISSUES, ({ request }) => {
        const url = new URL(request.url);
        const type = url.searchParams.get("type") ?? "";
        const after = url.searchParams.get("after");
        requests.push(`${type}:${after ?? "start"}`);

        if (type === "hard-bounce" && after === null) {
          return HttpResponse.json({
            issues: [
              {
                contactId: CONTACT_A,
                email: "one@example.com",
                reason: "550",
                recordedAt: "2026-11-24T10:45:00.000Z",
                suppressed: true,
                type: "hard-bounce",
              },
            ],
            next: CONTACT_A,
            previous: null,
            start: 0,
            total: 2,
          });
        }

        if (type === "hard-bounce") {
          return HttpResponse.json({
            issues: [
              {
                contactId: CONTACT_B,
                email: "two@example.com",
                reason: "550",
                recordedAt: "2026-11-24T10:44:00.000Z",
                suppressed: true,
                type: "hard-bounce",
              },
            ],
            next: null,
            previous: CONTACT_B,
            start: 1,
            total: 2,
          });
        }

        if (type === "soft-bounce" || type === "failed") {
          return HttpResponse.json({
            issues: [
              {
                contactId: CONTACT_C,
                email: `${type}@example.com`,
                reason: `${type} detail`,
                recordedAt: "2026-11-24T10:43:00.000Z",
                suppressed: false,
                type,
              },
            ],
            next: null,
            previous: null,
            start: 0,
            total: 1,
          });
        }

        return HttpResponse.json(emptyPage());
      })
    );

    renderIssues(
      makeReport({
        bounced: 3,
        complained: 0,
        failed: 1,
        hardBounced: 2,
        softBounced: 1,
      })
    );

    await screen.findByRole("link", { name: "one@example.com" });
    fireEvent.click(screen.getByRole("button", { name: /next/iu }));
    await screen.findByRole("link", { name: "two@example.com" });

    fireEvent.click(screen.getByRole("tab", { name: /Soft bounces/u }));
    await screen.findByRole("link", { name: "soft-bounce@example.com" });

    fireEvent.click(screen.getByRole("tab", { name: /Complaints/u }));
    await screen.findByText("No complaints recorded");

    const exportButton = screen.getByRole("button", { name: "Export CSV" });
    expect(exportButton.hasAttribute("disabled")).toBeTruthy();

    fireEvent.click(screen.getByRole("tab", { name: /Couldn’t be sent/u }));
    await screen.findByRole("link", { name: "failed@example.com" });

    expect(requests).toStrictEqual([
      "hard-bounce:start",
      `hard-bounce:${CONTACT_A}`,
      "soft-bounce:start",
      "complaint:start",
      "failed:start",
    ]);
  });

  it("shows LoadFailed with a working Try again button when fetching issues fails", async () => {
    let attempts = 0;

    server.use(
      http.get(ISSUES, () => {
        attempts += 1;

        if (attempts === 1) {
          return HttpResponse.json(
            { _tag: "InternalServerError", message: "boom" },
            { status: 500 }
          );
        }

        return HttpResponse.json({
          issues: [
            {
              contactId: CONTACT_A,
              email: "recovered@example.com",
              reason: "550",
              recordedAt: "2026-11-24T10:45:00.000Z",
              suppressed: true,
              type: "hard-bounce",
            },
          ],
          next: null,
          previous: null,
          start: 0,
          total: 1,
        });
      })
    );

    renderIssues(makeReport({ bounced: 1, hardBounced: 1 }));

    const retry = await screen.findByRole("button", { name: "Try again" });
    fireEvent.click(retry);

    const email = await screen.findByRole("link", {
      name: "recovered@example.com",
    });

    expect(email).toBeDefined();
    expect(attempts).toBe(2);
  });

  it("exports all paginated rows as a formula-safe CSV file", async () => {
    const requestedCursors: (string | null)[] = [];
    let capturedFilename: string | undefined;

    const preventAnchorNav = (event: MouseEvent) => {
      if (
        event.target instanceof HTMLAnchorElement &&
        event.target.hasAttribute("download")
      ) {
        capturedFilename = event.target.download;
        event.preventDefault();
      }
    };

    const createObjectUrlSpy = vi.spyOn(URL, "createObjectURL");
    document.addEventListener("click", preventAnchorNav, true);

    try {
      server.use(
        http.get(ISSUES, ({ request }) => {
          const after = new URL(request.url).searchParams.get("after");
          requestedCursors.push(after);

          if (after === null) {
            return HttpResponse.json({
              issues: [
                {
                  contactId: CONTACT_A,
                  email: "first@example.com",
                  reason: '=HYPERLINK("https://evil.example","x")',
                  recordedAt: "2026-11-24T10:45:00.000Z",
                  suppressed: true,
                  type: "hard-bounce",
                },
              ],
              next: CONTACT_A,
              previous: null,
              start: 0,
              total: 2,
            });
          }

          return HttpResponse.json({
            issues: [
              {
                contactId: CONTACT_B,
                email: "second@example.com",
                reason: "Mailbox, rejected",
                recordedAt: null,
                suppressed: false,
                type: "hard-bounce",
              },
            ],
            next: null,
            previous: CONTACT_B,
            start: 1,
            total: 2,
          });
        })
      );

      renderIssues(makeReport({ bounced: 2, hardBounced: 2 }));

      await screen.findByRole("link", { name: "first@example.com" });
      const region = screen.getByRole("region", { name: "Delivery issues" });
      fireEvent.click(
        within(region).getByRole("button", { name: "Export CSV" })
      );

      await expect
        .poll(() => capturedFilename)
        .toBe(`campaign-${campaignId}-hard-bounce.csv`);

      const exportedBlob = createObjectUrlSpy.mock.calls[0]?.[0];

      const csv = exportedBlob instanceof Blob ? await exportedBlob.text() : "";

      expect(requestedCursors).toStrictEqual([null, null, CONTACT_A]);
      expect(csv).toContain('"\'=HYPERLINK(""https://evil.example"",""x"")"');
      expect(csv).toContain('"Mailbox, rejected"');
    } finally {
      document.removeEventListener("click", preventAnchorNav, true);
    }
  });

  it("caps delivery issue CSV export pagination at 100 pages and notifies the user", async () => {
    let exportCalls = 0;
    let exportStarted = false;

    document.addEventListener("click", cancelAnchorClick, true);

    try {
      server.use(
        http.get(ISSUES, () => {
          if (exportStarted) {
            exportCalls += 1;
          }

          const nextId = `cnt_${String(exportCalls).padStart(26, "0")}`;

          return HttpResponse.json({
            issues: [
              {
                contactId: CONTACT_A,
                email: "bounce@example.com",
                reason: "550",
                recordedAt: "2026-11-24T10:45:00.000Z",
                suppressed: true,
                type: "hard-bounce",
              },
            ],
            next: nextId,
            previous: null,
            start: 0,
            total: 5000,
          });
        })
      );

      renderIssues(makeReport({ bounced: 5000, hardBounced: 5000 }));

      await screen.findByRole("link", { name: "bounce@example.com" });
      exportStarted = true;
      exportCalls = 0;
      const region = screen.getByRole("region", { name: "Delivery issues" });
      fireEvent.click(
        within(region).getByRole("button", { name: "Export CSV" })
      );

      await expect(
        screen.findByText(/Exported first 100 issues/u)
      ).resolves.toBeDefined();
      expect(exportCalls).toBe(100);
    } finally {
      document.removeEventListener("click", cancelAnchorClick, true);
    }
  });

  it("renders a single category switcher without mismatched Tailwind sm visibility wrappers", async () => {
    const matchMediaSpy = vi.spyOn(window, "matchMedia");

    server.use(http.get(ISSUES, () => HttpResponse.json(emptyPage())));

    try {
      renderIssues(makeReport({ bounced: 1, hardBounced: 1 }));

      const tablist = await screen.findByRole("tablist", {
        name: "Delivery issue type",
      });

      const queriesSeen = matchMediaSpy.mock.calls.map(([query]) => query);

      expect({
        hasRemPhoneQuery: queriesSeen.includes("(max-width: 39.999rem)"),
        smBlockWrapper: tablist.closest(".sm\\:block"),
      }).toStrictEqual({
        hasRemPhoneQuery: true,
        smBlockWrapper: null,
      });
    } finally {
      matchMediaSpy.mockRestore();
    }
  });

  it("keeps LoadFailed mounted while retrying and preserves loaded rows on background refetch error", async () => {
    let calls = 0;
    const retryGate = Promise.withResolvers<undefined>();

    server.use(
      http.get(ISSUES, async () => {
        calls += 1;

        if (calls === 1) {
          return new HttpResponse(null, { status: 500 });
        }

        if (calls === 2) {
          await retryGate.promise;

          return HttpResponse.json({
            issues: [
              {
                contactId: CONTACT_A,
                email: "bounce@example.com",
                reason: "550",
                recordedAt: "2026-11-24T10:45:00.000Z",
                suppressed: true,
                type: "hard-bounce",
              },
            ],
            next: null,
            previous: null,
            start: 0,
            total: 1,
          });
        }

        return new HttpResponse(null, { status: 500 });
      })
    );

    renderIssues(makeReport({ bounced: 1, hardBounced: 1 }));

    await expect(
      screen.findByText("Couldn’t load delivery issues")
    ).resolves.toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(screen.getByText("Couldn’t load delivery issues")).toBeDefined();

    retryGate.resolve(undefined);

    await expect(
      screen.findByRole("link", { name: "bounce@example.com" })
    ).resolves.toBeDefined();
  });
});
