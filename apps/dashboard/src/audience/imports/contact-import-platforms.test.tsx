import { Organization } from "@repo/domain";
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { DateTime, Schema } from "effect";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  ACME,
  renderWithOrganizations,
} from "../../organizations/test-organizations.tsx";
import { server } from "../../test-setup.ts";
import { ContactImportPage } from "./contact-import-page.tsx";

const organization = Schema.decodeUnknownSync(Organization)(ACME);

const BASE_HANDLERS = [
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
        totalUniqueCount: 5,
        vendor: null,
      })
  ),
];

describe("Klaviyo, Beehiiv, and Brevo CSV platform picker and mapping", () => {
  beforeEach(() => {
    server.use(...BASE_HANDLERS);
  });

  afterEach(() => {
    cleanup();
  });

  it("renders Klaviyo, Beehiiv, and Brevo tiles as CSV-only sources with platform guidance", async () => {
    renderWithOrganizations(<ContactImportPage organization={organization} />);

    await screen.findByText("1. Choose export source");

    const seen: Record<
      string,
      { readonly hasApiTab: boolean; readonly heading: string }
    > = {};

    for (const label of ["Klaviyo", "Beehiiv", "Brevo"] as const) {
      fireEvent.click(
        screen.getByRole("button", { name: new RegExp(`^${label}\\b`, "u") })
      );

      seen[label] = {
        hasApiTab:
          screen.queryByRole("tab", { name: "Pull from API" }) !== null,
        heading:
          screen.getByRole("heading", { name: `2. Upload ${label} file` })
            .textContent ?? "",
      };
    }

    expect(seen).toStrictEqual({
      Beehiiv: { hasApiTab: false, heading: "2. Upload Beehiiv file" },
      Brevo: { hasApiTab: false, heading: "2. Upload Brevo file" },
      Klaviyo: { hasApiTab: false, heading: "2. Upload Klaviyo file" },
    });
  });

  it("uploads a Klaviyo CSV with sourcePlatform=klaviyo and renders status, suppression, and tag mapping", async () => {
    let uploadedPlatform: string | null = null;

    server.use(
      http.post(
        "*/api/organizations/:organizationId/contact-imports",
        ({ request }) => {
          uploadedPlatform = new URL(request.url).searchParams.get(
            "sourcePlatform"
          );

          return HttpResponse.json(
            {
              completedAt: null,
              createdAt: "2026-11-22T09:00:00.000Z",
              createdCount: 0,
              errorMessage: null,
              filename: "klaviyo-profiles.csv",
              headers: [
                "Email",
                "Email Marketing Consent",
                "Email Marketing Suppressions",
                "Tags",
              ],
              id: "imp_01h455vb4pex5vsknk084sn09k",
              listIds: [],
              mapping: null,
              optedOutCount: 0,
              optOutUnsubscribed: false,
              pendingCount: 0,
              previewSummary: {
                complaint: 1,
                detectedTagCount: 2,
                hardBounce: 1,
                nonSubscribed: 1,
                optedOut: 1,
                sampleTags: ["vip", "launch"],
                subscribed: 2,
                unsubscribed: 1,
              },
              processedRows: 0,
              sampleRows: [
                ["ada@example.com", "SUBSCRIBED", "[]", "vip, launch"],
              ],
              skippedCount: 0,
              sourceFiles: [],
              sourcePlatform: "klaviyo",
              startedAt: null,
              status: "pending_mapping",
              suppressedCount: 0,
              taggedCount: 0,
              totalRows: 7,
              unsubscribedCount: 0,
              updatedCount: 0,
            },
            { status: 201 }
          );
        }
      )
    );

    renderWithOrganizations(<ContactImportPage organization={organization} />);

    fireEvent.click(await screen.findByRole("button", { name: /^Klaviyo\b/u }));

    const fileInput = screen.getByLabelText("Import file");

    fireEvent.change(fileInput, {
      target: {
        files: [
          new File(
            ["Email,Email Marketing Consent\nada@example.com,SUBSCRIBED\n"],
            "klaviyo-profiles.csv",
            { type: "text/csv" }
          ),
        ],
      },
    });

    await screen.findByRole("heading", {
      name: "Klaviyo status & consent mapping",
    });

    await waitFor(() => {
      expect(uploadedPlatform).toBe("klaviyo");
    });

    expect({
      hasOptedOutHeading:
        screen.queryByText("Suppressed or opted-out rows") !== null,
      hasSuppressedHeading:
        screen.queryByText("Bounced & complained rows") !== null,
      hasTagPreview: screen.queryByText(/2 tags detected/u) !== null,
      mappedAsStatusCount: screen.getAllByText("Mapped as status").length,
    }).toStrictEqual({
      hasOptedOutHeading: true,
      hasSuppressedHeading: true,
      hasTagPreview: true,
      mappedAsStatusCount: 2,
    });
  });

  it.each([
    { id: "klaviyo", label: "Klaviyo" },
    { id: "beehiiv", label: "Beehiiv" },
    { id: "brevo", label: "Brevo" },
  ] as const)(
    "defaults optOutUnsubscribed to on for $label even when target lists exist",
    async (platform) => {
      const mockList = {
        confirmationEmail: {
          body: "Confirm subscription.",
          buttonLabel: "Confirm",
          providerConnectionId: null,
          subject: "Confirm",
        },
        createdAt: "2026-11-02T09:00:00.000Z",
        doubleOptIn: false,
        id: "lst_01h455vb4pex5vsknk084sn02q",
        lastImportedAt: null,
        lastSentAt: null,
        name: "Weekly Newsletter",
        publicTopicDescription: null,
        publicTopicEnabled: false,
        signupFormUrl: null,
        subscriptions: { pending: 0, subscribed: 5, unsubscribed: 0 },
      };

      server.use(
        http.get("*/api/organizations/:organizationId/lists", () =>
          HttpResponse.json([mockList])
        ),
        http.post("*/api/organizations/:organizationId/contact-imports", () =>
          HttpResponse.json(
            {
              completedAt: null,
              createdAt: "2026-11-22T09:00:00.000Z",
              createdCount: 0,
              errorMessage: null,
              filename: `${platform.id}.csv`,
              headers: ["Email", "Status"],
              id: "imp_01h455vb4pex5vsknk084sn09m",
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
                subscribed: 2,
                unsubscribed: 1,
              },
              processedRows: 0,
              sampleRows: [["ada@example.com", "unsubscribed"]],
              skippedCount: 0,
              sourceFiles: [],
              sourcePlatform: platform.id,
              startedAt: null,
              status: "pending_mapping",
              suppressedCount: 0,
              taggedCount: 0,
              totalRows: 3,
              unsubscribedCount: 0,
              updatedCount: 0,
            },
            { status: 201 }
          )
        )
      );

      renderWithOrganizations(
        <ContactImportPage organization={organization} />
      );

      fireEvent.click(
        await screen.findByRole("button", {
          name: new RegExp(`^${platform.label}\\b`, "u"),
        })
      );

      fireEvent.change(screen.getByLabelText("Import file"), {
        target: {
          files: [
            new File(
              ["Email,Status\nada@example.com,unsubscribed\n"],
              `${platform.id}.csv`,
              { type: "text/csv" }
            ),
          ],
        },
      });

      await screen.findByRole("heading", {
        name: `${platform.label} status & consent mapping`,
      });

      const toggle = screen.getByRole("switch", {
        name: "Also mark unsubscribed rows as organization-wide opt-out",
      });

      expect(toggle.getAttribute("aria-checked")).toBe("true");
    }
  );

  it("returns focus to the list search input after clearing selected lists and disables warning Add custom field while starting", async () => {
    const { StepMapping } = await import("./contact-import/step-mapping.tsx");
    const { ContactImport, List } = await import("@repo/domain");

    const job = Schema.decodeUnknownSync(ContactImport)({
      completedAt: null,
      createdAt: DateTime.makeUnsafe("2026-12-01T09:00:00.000Z"),
      createdCount: 0,
      errorMessage: null,
      filename: "listmonk.csv",
      headers: ["email", "attributes"],
      id: "imp_01h455vb4pex5vsknk084sn02r",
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
      sampleRows: [["ada@example.com", '{"company":"Acme"}']],
      skippedCount: 0,
      sourceFiles: [],
      sourcePlatform: "listmonk",
      startedAt: null,
      status: "pending_mapping",
      suppressedCount: 0,
      taggedCount: 0,
      totalRows: 1,
      unsubscribedCount: 0,
      updatedCount: 0,
    });

    const startGate = Promise.withResolvers<undefined>();

    server.use(
      ...BASE_HANDLERS,
      http.post(
        "*/api/organizations/:organizationId/contact-imports/:importId/start",
        async () => {
          await startGate.promise;

          return HttpResponse.json({
            ...job,
            status: "queued",
          });
        }
      )
    );

    renderWithOrganizations(
      <StepMapping
        customFields={[]}
        headingRef={{ current: null }}
        job={job}
        lists={[
          Schema.decodeUnknownSync(List)({
            confirmationEmail: {
              body: "Confirm",
              buttonLabel: "Confirm",
              providerConnectionId: null,
              subject: "Confirm",
            },
            createdAt: DateTime.makeUnsafe("2026-11-01T09:00:00.000Z"),
            doubleOptIn: false,
            id: "lst_01h455vb4pex5vsknk084sn02q",
            lastImportedAt: null,
            lastSentAt: null,
            name: "Weekly News",
            publicTopicDescription: null,
            publicTopicEnabled: false,
            signupFormUrl: null,
            subscriptions: { pending: 0, subscribed: 5, unsubscribed: 0 },
          }),
        ]}
        onCancel={() => {}}
        onStarted={() => {}}
        onStartingChange={() => {}}
        organization={organization}
      />
    );

    fireEvent.click(
      await screen.findByRole("option", { name: /Weekly News/u })
    );

    const clearButton = await screen.findByRole("button", {
      name: "Clear selection",
    });

    clearButton.focus();
    fireEvent.click(clearButton);

    await waitFor(() => {
      expect(document.activeElement).toBe(
        screen.getByPlaceholderText("Search lists")
      );
    });

    fireEvent.click(screen.getByRole("button", { name: /Start import/u }));

    await waitFor(() => {
      const addButtons = screen.getAllByRole("button", {
        name: "Add custom field",
      });

      expect(addButtons.length).toBeGreaterThanOrEqual(2);

      for (const button of addButtons) {
        expect(button.hasAttribute("disabled")).toBeTruthy();
      }
    });

    startGate.resolve(undefined);
  });
});
