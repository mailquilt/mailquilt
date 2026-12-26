import { Organization } from "@repo/domain";
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { Schema } from "effect";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  ACME,
  renderWithOrganizations,
} from "../../organizations/test-organizations.tsx";
import { server } from "../../test-setup.ts";
import { ContactImportPage } from "./contact-import-page.tsx";

const organization = Schema.decodeUnknownSync(Organization)(ACME);

const IMPORT_ID = "imp_01h455vb4pex5vsknk084sn09a";

const STAGED_MAILCHIMP_JOB = {
  completedAt: null,
  createdAt: "2026-11-22T09:00:00.000Z",
  createdCount: 0,
  errorMessage: null,
  filename: "mailchimp-weekly-newsletter.csv",
  headers: ["Email Address", "status", "FNAME", "TAGS"],
  id: IMPORT_ID,
  listIds: [],
  mapping: null,
  optedOutCount: 0,
  optOutUnsubscribed: false,
  pendingCount: 0,
  previewSummary: {
    complaint: 0,
    detectedTagCount: 2,
    hardBounce: 1,
    nonSubscribed: 0,
    optedOut: 0,
    sampleTags: ["VIP", "Founders"],
    subscribed: 12,
    unsubscribed: 3,
  },
  processedRows: 0,
  sampleRows: [["ada@example.com", "subscribed", "Ada", '"VIP","Founders"']],
  skippedCount: 0,
  sourceFiles: [],
  sourcePlatform: "mailchimp",
  startedAt: null,
  status: "pending_mapping",
  suppressedCount: 0,
  taggedCount: 0,
  totalRows: 16,
  unsubscribedCount: 0,
  updatedCount: 0,
};

const EMPTY_LISTS_AND_SUPPRESSIONS = [
  http.get("*/api/organizations", () => HttpResponse.json([ACME])),
  http.get("*/api/organizations/:organizationId/lists", () =>
    HttpResponse.json([])
  ),
  http.get("*/api/organizations/:organizationId/contact-fields", () =>
    HttpResponse.json([])
  ),
  http.get("*/api/organizations/:organizationId/tags", () =>
    HttpResponse.json([])
  ),
  http.get("*/api/organizations/:organizationId/suppressions", () =>
    HttpResponse.json({
      next: null,
      previous: null,
      start: 0,
      suppressions: [],
      total: 1,
    })
  ),
  http.get("*/api/organizations/:organizationId/contact-imports", () =>
    HttpResponse.json({
      imports: [],
      next: null,
      previous: null,
      start: 0,
      total: 0,
    })
  ),
  http.get(
    "*/api/organizations/:organizationId/contact-imports/:importId/verification-estimate",
    () =>
      HttpResponse.json({
        alreadyMailedCount: 0,
        billableCount: 0,
        cachedCount: 0,
        enabled: false,
        onlyUnmailed: true,
        totalUniqueCount: 16,
        vendor: null,
      })
  ),
];

describe("Live-API contact import panel", () => {
  beforeEach(() => {
    server.use(...EMPTY_LISTS_AND_SUPPRESSIONS);
  });

  afterEach(() => {
    cleanup();
  });

  it("shows Pull from API mode for Mailchimp, Kit, and listmonk only, and hides it for CSV-only platforms", async () => {
    renderWithOrganizations(<ContactImportPage organization={organization} />);

    await screen.findByText("1. Choose export source");

    const hasMailchimpTabs =
      screen.queryByRole("tab", { name: "Upload file" }) !== null &&
      screen.queryByRole("tab", { name: "Pull from API" }) !== null;

    fireEvent.click(screen.getByRole("button", { name: /^Kit\b/u }));

    const hasKitTab =
      screen.queryByRole("tab", { name: "Pull from API" }) !== null;

    fireEvent.click(screen.getByRole("button", { name: /^listmonk\b/u }));

    const hasListmonkTab =
      screen.queryByRole("tab", { name: "Pull from API" }) !== null;

    fireEvent.click(screen.getByRole("button", { name: /^Substack\b/u }));

    const hasSubstackTab =
      screen.queryByRole("tab", { name: "Pull from API" }) !== null;

    fireEvent.click(screen.getByRole("button", { name: /^Standard CSV\b/u }));

    const hasCsvTab =
      screen.queryByRole("tab", { name: "Pull from API" }) !== null;

    expect({
      hasCsvTab,
      hasKitTab,
      hasListmonkTab,
      hasMailchimpTabs,
      hasSubstackTab,
    }).toStrictEqual({
      hasCsvTab: false,
      hasKitTab: true,
      hasListmonkTab: true,
      hasMailchimpTabs: true,
      hasSubstackTab: false,
    });
  });

  it("validates Mailchimp datacenter suffix and listmonk https:// URL client-side before calling the API", async () => {
    let calls = 0;

    server.use(
      http.post(
        "*/api/organizations/:organizationId/contact-imports/live/lists",
        () => {
          calls += 1;

          return HttpResponse.json({ lists: [] });
        }
      )
    );

    renderWithOrganizations(<ContactImportPage organization={organization} />);

    await screen.findByText("1. Choose export source");

    fireEvent.click(screen.getByRole("tab", { name: "Pull from API" }));

    const keyInput = screen.getByLabelText("Mailchimp API key");

    fireEvent.change(keyInput, {
      target: { value: "bad-0000000000.evil" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Fetch lists" }));

    await expect(
      screen.findByText(/datacenter suffix/iu)
    ).resolves.toBeTruthy();
    expect(calls).toBe(0);

    fireEvent.click(screen.getByRole("button", { name: /^listmonk\b/u }));
    fireEvent.change(screen.getByLabelText("listmonk HTTPS URL"), {
      target: { value: "http://lists.example.com" },
    });
    fireEvent.change(screen.getByLabelText("API username"), {
      target: { value: "api-user" },
    });
    fireEvent.change(screen.getByLabelText("API token"), {
      target: { value: "lm-00000000" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Fetch lists" }));

    await expect(
      screen.findByText(/valid https:\/\/ URL/iu)
    ).resolves.toBeTruthy();
    expect(calls).toBe(0);
  });

  it("fetches Mailchimp audiences, pulls contacts into a staged import, and transitions seamlessly to Step 2 mapping", async () => {
    let pullBody: unknown;

    server.use(
      http.post(
        "*/api/organizations/:organizationId/contact-imports/live/lists",
        () =>
          HttpResponse.json({
            lists: [
              {
                id: "aud_news",
                kind: "audience",
                memberCount: 16,
                name: "Weekly Newsletter",
              },
            ],
          })
      ),
      http.post(
        "*/api/organizations/:organizationId/contact-imports/live/pull",
        async ({ request }) => {
          pullBody = await request.json();

          return HttpResponse.json(STAGED_MAILCHIMP_JOB, { status: 201 });
        }
      )
    );

    renderWithOrganizations(<ContactImportPage organization={organization} />);

    await screen.findByText("1. Choose export source");

    fireEvent.click(screen.getByRole("tab", { name: "Pull from API" }));

    const keyInput = screen.getByLabelText("Mailchimp API key");

    expect(keyInput.getAttribute("type")).toBe("password");
    fireEvent.click(screen.getByRole("button", { name: "Show API key" }));
    expect(keyInput.getAttribute("type")).toBe("text");

    fireEvent.change(keyInput, {
      target: { value: "mc-00000000-us14" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Fetch lists" }));

    const pullButton = await screen.findByRole("button", {
      name: "Pull into staged import",
    });

    expect(screen.getByText("Weekly Newsletter")).toBeTruthy();

    fireEvent.click(pullButton);

    await waitFor(() => {
      expect(
        screen.getByRole("heading", { name: "Review Mailchimp import" })
      ).toBeTruthy();
    });

    expect(pullBody).toStrictEqual({
      apiKey: "mc-00000000-us14",
      platform: "mailchimp",
      sourceId: "aud_news",
      sourceName: "Weekly Newsletter",
    });
  });

  it("clears fetched lists when credentials change and surfaces server LiveImportFailed errors", async () => {
    let attempt = 0;

    server.use(
      http.post(
        "*/api/organizations/:organizationId/contact-imports/live/lists",
        () => {
          attempt += 1;

          if (attempt === 1) {
            return HttpResponse.json({
              lists: [
                {
                  id: "all",
                  kind: "all",
                  memberCount: null,
                  name: "All subscribers",
                },
                {
                  id: "tag:10",
                  kind: "tag",
                  memberCount: null,
                  name: "VIP",
                },
              ],
            });
          }

          return HttpResponse.json(
            {
              _tag: "LiveImportFailed",
              detail:
                "Kit rejected those credentials. Check your API key or token and permissions.",
              reason: "auth",
            },
            { status: 502 }
          );
        }
      )
    );

    renderWithOrganizations(<ContactImportPage organization={organization} />);

    await screen.findByText("1. Choose export source");

    fireEvent.click(screen.getByRole("button", { name: /^Kit\b/u }));
    fireEvent.click(screen.getByRole("tab", { name: "Pull from API" }));

    const kitInput = screen.getByLabelText("Kit v4 API key");

    fireEvent.change(kitInput, {
      target: { value: "kit-00000000" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Fetch lists" }));

    await expect(
      screen.findByRole("button", { name: "Pull into staged import" })
    ).resolves.toBeTruthy();

    fireEvent.change(kitInput, {
      target: { value: "kit-11111111" },
    });

    expect(
      screen.queryByRole("button", { name: "Pull into staged import" })
    ).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Fetch lists" }));

    await expect(
      screen.findByText(/Kit rejected those credentials/iu)
    ).resolves.toBeTruthy();
  });

  it("focuses the source picker after Fetch lists, clamps >200-char sourceName, disables mode tabs while busy, and hides SuppressionsFirstCallout in API mode", async () => {
    let pullBody: unknown;
    const listsGate = Promise.withResolvers<undefined>();

    const overlongName = `  ${"X".repeat(120)}\0${"Y".repeat(120)}  `;

    server.use(
      http.get("*/api/organizations/:organizationId/suppressions", () =>
        HttpResponse.json({
          next: null,
          previous: null,
          start: 0,
          suppressions: [],
          total: 0,
        })
      ),
      http.post(
        "*/api/organizations/:organizationId/contact-imports/live/lists",
        async () => {
          await listsGate.promise;

          return HttpResponse.json({
            lists: [
              {
                id: "tag:99",
                kind: "tag",
                memberCount: null,
                name: overlongName,
              },
            ],
          });
        }
      ),
      http.post(
        "*/api/organizations/:organizationId/contact-imports/live/pull",
        async ({ request }) => {
          pullBody = await request.json();

          return HttpResponse.json(
            { ...STAGED_MAILCHIMP_JOB, sourcePlatform: "kit" },
            { status: 201 }
          );
        }
      )
    );

    renderWithOrganizations(<ContactImportPage organization={organization} />);

    await screen.findByText("1. Choose export source");

    fireEvent.click(screen.getByRole("button", { name: /^Kit\b/u }));

    await expect(
      screen.findByText(/Importing a CSV of active subscribers only/iu)
    ).resolves.toBeTruthy();

    fireEvent.click(screen.getByRole("tab", { name: "Pull from API" }));

    expect(
      screen.queryByText(/Importing a CSV of active subscribers only/iu)
    ).toBeNull();

    fireEvent.change(screen.getByLabelText("Kit v4 API key"), {
      target: { value: "kit-22222222" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Fetch lists" }));

    await waitFor(() => {
      const uploadTab = screen.getByRole("tab", { name: "Upload file" });
      const apiTab = screen.getByRole("tab", { name: "Pull from API" });

      expect(uploadTab.getAttribute("aria-disabled")).toBe("true");
      expect(apiTab.getAttribute("aria-disabled")).toBe("true");
    });

    listsGate.resolve(undefined);

    const pullButton = await screen.findByRole("button", {
      name: "Pull into staged import",
    });

    await waitFor(() => {
      const pickerTrigger = screen.getByRole("button", {
        name: /Subscribers to pull/iu,
      });

      expect(document.activeElement).toBe(pickerTrigger);
    });

    fireEvent.click(pullButton);

    await waitFor(() => {
      expect(
        screen.getByRole("heading", { name: "Review Kit import" })
      ).toBeTruthy();
    });

    expect(pullBody).toStrictEqual({
      apiKey: "kit-22222222",
      platform: "kit",
      sourceId: "tag:99",
      sourceName: `${"X".repeat(120)}${"Y".repeat(80)}`,
    });
  });
});
