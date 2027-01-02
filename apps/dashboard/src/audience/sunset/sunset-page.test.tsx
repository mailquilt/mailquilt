import { Organization } from "@repo/domain";
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { Schema } from "effect";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import {
  ACME,
  renderWithOrganizations,
} from "../../organizations/test-organizations.tsx";
import { server } from "../../test-setup.ts";
import { SunsetPolicyPage } from "./sunset-page.tsx";

const ORG = Schema.decodeUnknownSync(Organization)({ ...ACME, role: "admin" });

const MEMBER_ORG = Schema.decodeUnknownSync(Organization)({
  ...ACME,
  role: "member",
});

describe(SunsetPolicyPage, () => {
  it("blocks member role cleanly without calling admin endpoints", async () => {
    let fetched = false;

    server.use(
      http.get("*/api/organizations", () =>
        HttpResponse.json([{ ...ACME, role: "member" }])
      ),
      http.get(`*/api/organizations/${MEMBER_ORG.id}/sunset-policy`, () => {
        fetched = true;

        return HttpResponse.json({ _tag: "InsufficientRole" }, { status: 403 });
      })
    );

    renderWithOrganizations(<SunsetPolicyPage organization={MEMBER_ORG} />);

    await screen.findByText("Admin access required");
    expect(fetched).toBeFalsy();
  });

  it("renders dry-run impact metrics, enforces >50% blast radius confirmation, and widens to 180 days", async () => {
    let lastPreviewInactivityDays = 90;
    let savedEnabled = false;

    server.use(
      http.get("*/api/organizations", () =>
        HttpResponse.json([{ ...ACME, role: "admin" }])
      ),
      http.get(`*/api/organizations/${ORG.id}/sunset-policy`, () =>
        HttpResponse.json({
          policy: {
            action: "unsubscribe_all_lists",
            createdAt: "2027-01-01T00:00:00.000Z",
            enabled: false,
            engagementBasis: "verified_human_clicks",
            excludedListIds: [],
            id: "sun_01h455vb4pex5vsknk084sn02q",
            inactivityDays: 90,
            lastRunAt: "2027-01-02T04:00:00.000Z",
            minEmailsDelivered: 5,
            organizationId: ORG.id,
            tagId: null,
            updatedAt: "2027-01-01T00:00:00.000Z",
            warningDaysBefore: 14,
          },
          recentRuns: [
            {
              errorDetail: null,
              evaluatedCount: 40,
              finishedAt: "2027-01-02T04:01:00.000Z",
              id: "snr_01h455vb4pex5vsknk084sn02q",
              skippedSnoozedCount: 3,
              startedAt: "2027-01-02T04:00:00.000Z",
              status: "completed",
              sunsettedCount: 12,
              warnedCount: 8,
            },
          ],
        })
      ),
      http.get(`*/api/organizations/${ORG.id}/lists`, () =>
        HttpResponse.json([])
      ),
      http.get(`*/api/organizations/${ORG.id}/tags`, () =>
        HttpResponse.json([])
      ),
      http.post(
        `*/api/organizations/${ORG.id}/sunset-policy/preview`,
        async ({ request }) => {
          const body = Schema.decodeUnknownSync(
            Schema.Struct({ inactivityDays: Schema.Number })
          )(await request.json());

          lastPreviewInactivityDays = body.inactivityDays;

          if (body.inactivityDays < 180) {
            return HttpResponse.json({
              inWinBackWindow: 8,
              matchingCount: 75,
              percentage: 75,
              requiresBlastRadiusConfirmation: true,
              sampleContacts: [],
              skippedSnoozed: 3,
              subscribedTotal: 100,
            });
          }

          return HttpResponse.json({
            inWinBackWindow: 4,
            matchingCount: 20,
            percentage: 20,
            requiresBlastRadiusConfirmation: false,
            sampleContacts: [],
            skippedSnoozed: 3,
            subscribedTotal: 100,
          });
        }
      ),
      http.put(
        `*/api/organizations/${ORG.id}/sunset-policy`,
        async ({ request }) => {
          const body = Schema.decodeUnknownSync(
            Schema.Struct({ enabled: Schema.Boolean })
          )(await request.json());

          savedEnabled = body.enabled;

          return HttpResponse.json({
            action: "unsubscribe_all_lists",
            createdAt: "2027-01-01T00:00:00.000Z",
            enabled: body.enabled,
            engagementBasis: "verified_human_clicks",
            excludedListIds: [],
            id: "sun_01h455vb4pex5vsknk084sn02q",
            inactivityDays: 180,
            lastRunAt: "2027-01-02T04:00:00.000Z",
            minEmailsDelivered: 5,
            organizationId: ORG.id,
            tagId: null,
            updatedAt: "2027-01-02T04:05:00.000Z",
            warningDaysBefore: 14,
          });
        }
      )
    );

    renderWithOrganizations(<SunsetPolicyPage organization={ORG} />);

    await screen.findByText(
      "High impact: over 50% of subscribed contacts match"
    );

    const enableButton = screen.getByRole("button", {
      name: "Enable sunset policy",
    });

    expect(enableButton.hasAttribute("disabled")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Widen to 180 days" }));

    await waitFor(() => {
      expect(lastPreviewInactivityDays).toBe(180);
    });

    await waitFor(() => {
      expect(enableButton.hasAttribute("disabled")).toBeFalsy();
    });

    fireEvent.click(enableButton);

    await waitFor(() => {
      expect(savedEnabled).toBeTruthy();
    });
  });

  it("creates a starter win-back automation in one click", async () => {
    let winBackCreated = false;

    server.use(
      http.get("*/api/organizations", () =>
        HttpResponse.json([{ ...ACME, role: "admin" }])
      ),
      http.get(`*/api/organizations/${ORG.id}/sunset-policy`, () =>
        HttpResponse.json({
          policy: {
            action: "unsubscribe_all_lists",
            createdAt: null,
            enabled: false,
            engagementBasis: "verified_human_clicks",
            excludedListIds: [],
            id: null,
            inactivityDays: 180,
            lastRunAt: null,
            minEmailsDelivered: 5,
            organizationId: ORG.id,
            tagId: null,
            updatedAt: null,
            warningDaysBefore: 14,
          },
          recentRuns: [],
        })
      ),
      http.get(`*/api/organizations/${ORG.id}/lists`, () =>
        HttpResponse.json([])
      ),
      http.get(`*/api/organizations/${ORG.id}/tags`, () =>
        HttpResponse.json([])
      ),
      http.post(`*/api/organizations/${ORG.id}/sunset-policy/preview`, () =>
        HttpResponse.json({
          inWinBackWindow: 0,
          matchingCount: 10,
          percentage: 10,
          requiresBlastRadiusConfirmation: false,
          sampleContacts: [],
          skippedSnoozed: 0,
          subscribedTotal: 100,
        })
      ),
      http.post(
        `*/api/organizations/${ORG.id}/sunset-policy/win-back-automation`,
        () => {
          winBackCreated = true;

          return HttpResponse.json(
            {
              automationId: "aut_01h455vb4pex5vsknk084sn02q",
              name: "Sunset win-back",
            },
            { status: 201 }
          );
        }
      )
    );

    renderWithOrganizations(<SunsetPolicyPage organization={ORG} />);

    const cta = await screen.findByRole("button", {
      name: "Create win-back automation",
    });

    fireEvent.click(cta);

    await waitFor(() => {
      expect(winBackCreated).toBeTruthy();
    });
  });

  it("guards route navigation and win-back creation when sunset policy edits are unsaved, and allows leaving when clean or saved", async () => {
    let winBackCreated = false;

    let currentPolicy = {
      action: "unsubscribe_all_lists" as const,
      createdAt: "2027-01-01T00:00:00.000Z",
      enabled: false,
      engagementBasis: "verified_human_clicks" as const,
      excludedListIds: [],
      id: "sun_01h455vb4pex5vsknk084sn02q",
      inactivityDays: 180,
      lastRunAt: null,
      minEmailsDelivered: 5,
      organizationId: ORG.id,
      tagId: null,
      updatedAt: "2027-01-01T00:00:00.000Z",
      warningDaysBefore: 14,
    };

    server.use(
      http.get("*/api/organizations", () =>
        HttpResponse.json([{ ...ACME, role: "admin" }])
      ),
      http.get(`*/api/organizations/${ORG.id}/sunset-policy`, () =>
        HttpResponse.json({
          policy: currentPolicy,
          recentRuns: [],
        })
      ),
      http.get(`*/api/organizations/${ORG.id}/lists`, () =>
        HttpResponse.json([])
      ),
      http.get(`*/api/organizations/${ORG.id}/tags`, () =>
        HttpResponse.json([])
      ),
      http.post(`*/api/organizations/${ORG.id}/sunset-policy/preview`, () =>
        HttpResponse.json({
          inWinBackWindow: 0,
          matchingCount: 10,
          percentage: 10,
          requiresBlastRadiusConfirmation: false,
          sampleContacts: [],
          skippedSnoozed: 0,
          subscribedTotal: 100,
        })
      ),
      http.put(
        `*/api/organizations/${ORG.id}/sunset-policy`,
        async ({ request }) => {
          const body = Schema.decodeUnknownSync(
            Schema.Struct({
              enabled: Schema.Boolean,
              minEmailsDelivered: Schema.Number,
            })
          )(await request.json());

          currentPolicy = {
            ...currentPolicy,
            enabled: body.enabled,
            minEmailsDelivered: body.minEmailsDelivered,
          };

          return HttpResponse.json(currentPolicy);
        }
      ),
      http.post(
        `*/api/organizations/${ORG.id}/sunset-policy/win-back-automation`,
        () => {
          winBackCreated = true;

          return HttpResponse.json(
            {
              automationId: "aut_01h455vb4pex5vsknk084sn02q",
              name: "Sunset win-back",
            },
            { status: 201 }
          );
        }
      )
    );

    const router = renderWithOrganizations(
      <SunsetPolicyPage organization={ORG} />,
      { initialEntries: ["/contacts/sunset"] }
    );

    const minEmailsInput = await screen.findByLabelText<HTMLInputElement>(
      "Minimum emails delivered"
    );

    fireEvent.change(minEmailsInput, { target: { value: "10" } });

    void router.navigate({ to: "/contacts" });

    await screen.findByRole("alertdialog", { name: "Leave without saving?" });
    expect(router.state.location.pathname).toBe("/contacts/sunset");

    fireEvent.click(screen.getByRole("button", { name: "Stay" }));

    await waitFor(() => {
      expect(
        screen.queryByRole("alertdialog", { name: "Leave without saving?" })
      ).toBeNull();
    });
    expect(minEmailsInput.value).toBe("10");

    fireEvent.click(
      screen.getByRole("button", { name: "Create win-back automation" })
    );

    await screen.findByRole("alertdialog", { name: "Leave without saving?" });
    expect(winBackCreated).toBeFalsy();

    fireEvent.click(screen.getByRole("button", { name: "Stay" }));

    await waitFor(() => {
      expect(
        screen.queryByRole("alertdialog", { name: "Leave without saving?" })
      ).toBeNull();
    });
    expect(winBackCreated).toBeFalsy();

    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    await screen.findByText("Sunset policy saved");

    void router.navigate({ to: "/contacts" });

    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/contacts");
    });
    expect(
      screen.queryByRole("alertdialog", { name: "Leave without saving?" })
    ).toBeNull();

    cleanup();

    const winBackRouter = renderWithOrganizations(
      <SunsetPolicyPage organization={ORG} />,
      { initialEntries: ["/contacts/sunset"] }
    );

    const secondInput = await screen.findByLabelText<HTMLInputElement>(
      "Minimum emails delivered"
    );

    fireEvent.change(secondInput, { target: { value: "12" } });
    fireEvent.click(
      screen.getByRole("button", { name: "Create win-back automation" })
    );

    await screen.findByRole("alertdialog", { name: "Leave without saving?" });
    fireEvent.click(screen.getByRole("button", { name: "Leave page" }));

    await waitFor(() => {
      expect(winBackCreated).toBeTruthy();
      expect(winBackRouter.state.location.pathname).toBe(
        "/automations/aut_01h455vb4pex5vsknk084sn02q"
      );
    });
  });
});
