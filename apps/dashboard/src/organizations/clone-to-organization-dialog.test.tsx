import {
  AutomationIdSchema,
  CloneToOrganizationRequest,
  Organization,
  TemplateIdSchema,
} from "@repo/domain";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { Schema } from "effect";
import { http, HttpResponse } from "msw";
import { createRef, useState } from "react";
import { describe, expect, it } from "vitest";

import {
  UnsavedChangesDialog,
  useUnsavedChangesGuard,
} from "../layout/unsaved-changes-guard.tsx";
import { server } from "../test-setup.ts";
import { CloneToOrganizationDialog } from "./clone-to-organization-dialog.tsx";
import type { CloneTargetItem } from "./clone-to-organization-dialog.tsx";
import { useOrganizations } from "./organizations.tsx";
import {
  ACME,
  BOLT,
  LATE,
  organizationsHandler,
  renderWithOrganizations,
} from "./test-organizations.tsx";

const ACME_ORG = Schema.decodeSync(Organization)(ACME);
const MEMBER_LATE = { ...LATE, role: "member" as const };
const TEMPLATE_ID = TemplateIdSchema.make("tpl_01h455vb4pex5vsknk084sn02q");

const CLONED_TEMPLATE_ID = TemplateIdSchema.make(
  "tpl_01h455vb4pex5vsknk084sn02r"
);

const AUTOMATION_ID = AutomationIdSchema.make("aut_01h455vb4pex5vsknk084sn02q");

const CLONED_AUTOMATION_ID = AutomationIdSchema.make(
  "aut_01h455vb4pex5vsknk084sn02r"
);

const TEMPLATE_ITEM: CloneTargetItem = {
  id: TEMPLATE_ID,
  kind: "template",
  name: "Brand newsletter",
  subtitle: "Visual template · Draft",
};

const AUTOMATION_ITEM: CloneTargetItem = {
  id: AUTOMATION_ID,
  kind: "automation",
  name: "Onboarding welcome",
  subtitle: "List joined · Active",
};

const renderDialog = (
  item: CloneTargetItem,
  organizations: readonly object[] = [ACME, BOLT, MEMBER_LATE]
) => {
  server.use(organizationsHandler(organizations));
  const triggerRef = createRef<HTMLElement | null>();

  return renderWithOrganizations(
    <CloneToOrganizationDialog
      finalFocus={triggerRef}
      item={item}
      onExited={() => {}}
      onOpenChange={() => {}}
      open
      sourceOrganization={ACME_ORG}
    />
  );
};

const DirtyEditorHarness = () => {
  const { active } = useOrganizations();
  const guard = useUnsavedChangesGuard(true);
  const [open, setOpen] = useState(true);
  const triggerRef = createRef<HTMLElement | null>();

  return (
    <div>
      <span data-testid="active-org">{active?.id ?? "none"}</span>
      <button onClick={() => setOpen(true)} type="button">
        Reopen clone
      </button>
      <CloneToOrganizationDialog
        finalFocus={triggerRef}
        hasUnsavedChanges
        item={TEMPLATE_ITEM}
        onExited={() => {}}
        onOpenChange={setOpen}
        open={open}
        sourceOrganization={ACME_ORG}
      />
      <UnsavedChangesDialog guard={guard} />
    </div>
  );
};

describe(CloneToOrganizationDialog, () => {
  it("lists eligible and ineligible organizations, clones a template, and navigates on Open", async () => {
    let sentPayload: typeof CloneToOrganizationRequest.Type | null = null;

    server.use(
      http.post(
        `*/api/organizations/${ACME.id}/templates/${TEMPLATE_ID}/clone`,
        async ({ request }) => {
          sentPayload = Schema.decodeUnknownSync(CloneToOrganizationRequest)(
            await request.json()
          );

          return HttpResponse.json(
            {
              summary: {
                matched: [
                  {
                    detail: "Copied 2 internal images to destination storage.",
                    kind: "image",
                    label: "2 images",
                    status: "copied",
                  },
                  {
                    detail: "Locked brand regions stayed intact.",
                    kind: "locked_region",
                    label: "2 locked brand regions",
                    status: "preserved",
                  },
                ],
                unresolved: [],
              },
              targetOrganizationId: BOLT.id,
              template: {
                createdAt: "2026-12-01T00:00:00.000Z",
                document: null,
                format: "html",
                hasUnpublishedChanges: false,
                html: "<p>Hi</p>",
                id: CLONED_TEMPLATE_ID,
                markdown: null,
                mjml: null,
                name: "Brand newsletter",
                publishedVersionId: null,
                publishedVersionNumber: null,
                requiredVariables: [],
                revision: 1,
                subject: "Hello",
                text: "Hi",
                updatedAt: "2026-12-01T00:00:00.000Z",
                defaultLocale: "en",
                locales: ["en"],
                localeVariants: [],
              },
            },
            { status: 201 }
          );
        }
      )
    );

    const router = renderDialog(TEMPLATE_ITEM);

    const dialog = await screen.findByRole("dialog", {
      name: "Clone “Brand newsletter”",
    });

    expect({
      adminRequired: Boolean(within(dialog).getByText("Admin required")),
      bolt: Boolean(within(dialog).getByText("Bolt Weekly")),
      countLabel: Boolean(within(dialog).getByText("2 organizations")),
      late: Boolean(within(dialog).getByText("Late Gazette")),
      subtitle: Boolean(within(dialog).getByText("Visual template · Draft")),
    }).toStrictEqual({
      adminRequired: true,
      bolt: true,
      countLabel: true,
      late: true,
      subtitle: true,
    });

    fireEvent.click(
      within(dialog).getByRole("button", { name: "Clone template" })
    );

    await waitFor(() =>
      expect(sentPayload).toStrictEqual({ targetOrganizationId: BOLT.id })
    );

    await screen.findByRole("heading", { name: "Cloned to Bolt Weekly" });
    expect({
      copiedHeader: Boolean(
        within(dialog).getByText("Copied to destination (2)")
      ),
      images: Boolean(within(dialog).getByText("2 images")),
      locks: Boolean(within(dialog).getByText("2 locked brand regions")),
    }).toStrictEqual({
      copiedHeader: true,
      images: true,
      locks: true,
    });

    fireEvent.click(
      within(dialog).getByRole("button", { name: "Open in Bolt Weekly" })
    );

    await waitFor(() =>
      expect(router.state.location.pathname).toBe(
        `/templates/${CLONED_TEMPLATE_ID}`
      )
    );
  });

  it("shows empty destination state when no other eligible organizations exist", async () => {
    renderDialog(TEMPLATE_ITEM, [ACME, MEMBER_LATE]);

    const dialog = await screen.findByRole("dialog", {
      name: "Clone “Brand newsletter”",
    });

    expect(
      within(dialog).getByText("No eligible destination organizations")
    ).toBeTruthy();
    expect(
      within(dialog).queryByRole("button", { name: "Clone template" })
    ).toBeNull();
    expect(within(dialog).getByRole("button", { name: "Close" })).toBeTruthy();
  });

  it("marks destination ineligible and disables CTA after a 403 InsufficientRole response", async () => {
    server.use(
      http.post(
        `*/api/organizations/${ACME.id}/templates/${TEMPLATE_ID}/clone`,
        () =>
          HttpResponse.json(
            {
              _tag: "InsufficientRole",
              actual: "member",
              required: "admin",
            },
            { status: 403 }
          )
      )
    );

    renderDialog(TEMPLATE_ITEM, [ACME, BOLT]);

    const dialog = await screen.findByRole("dialog", {
      name: "Clone “Brand newsletter”",
    });

    fireEvent.click(
      within(dialog).getByRole("button", { name: "Clone template" })
    );

    const alert = await within(dialog).findByRole("alert");
    expect(alert.textContent).toMatch(/Admin or owner access is required/u);
    expect(within(dialog).getByText("Admin required")).toBeTruthy();
    expect(
      within(dialog)
        .getByRole("button", { name: "Clone template" })
        .hasAttribute("disabled")
    ).toBeTruthy();
  });

  it("disables Clone CTA while an ineligible org error is active even when another eligible org remains, and re-enables on selecting another org", async () => {
    server.use(
      http.post(
        `*/api/organizations/${ACME.id}/templates/${TEMPLATE_ID}/clone`,
        () =>
          HttpResponse.json(
            {
              _tag: "InsufficientRole",
              actual: "member",
              required: "admin",
            },
            { status: 403 }
          )
      )
    );

    renderDialog(TEMPLATE_ITEM, [ACME, BOLT, LATE]);

    const dialog = await screen.findByRole("dialog", {
      name: "Clone “Brand newsletter”",
    });

    fireEvent.click(
      within(dialog).getByRole("button", { name: "Clone template" })
    );

    await within(dialog).findByRole("alert");
    expect(
      within(dialog)
        .getByRole("button", { name: "Clone template" })
        .hasAttribute("disabled")
    ).toBeTruthy();

    fireEvent.click(
      within(dialog).getByRole("button", { name: /Late Gazette/u })
    );
    expect(
      within(dialog)
        .getByRole("button", { name: "Clone template" })
        .hasAttribute("disabled")
    ).toBeFalsy();
  });

  it("marks destination Different account without downgrading role after a hosted CrossOrganizationCloneNotAllowed 403", async () => {
    server.use(
      http.post(
        `*/api/organizations/${ACME.id}/templates/${TEMPLATE_ID}/clone`,
        () =>
          HttpResponse.json(
            {
              _tag: "CrossOrganizationCloneNotAllowed",
              detail:
                "Cross-organization cloning is only allowed between organizations in the same billing account.",
              reason: "different_billing_account",
            },
            { status: 403 }
          )
      )
    );

    renderDialog(TEMPLATE_ITEM, [ACME, BOLT]);

    const dialog = await screen.findByRole("dialog", {
      name: "Clone “Brand newsletter”",
    });

    fireEvent.click(
      within(dialog).getByRole("button", { name: "Clone template" })
    );

    const alert = await within(dialog).findByRole("alert");
    expect(alert.textContent).toMatch(/same billing account/u);
    expect(within(dialog).getByText("Different account")).toBeTruthy();
    expect(within(dialog).queryByText("Admin required")).toBeNull();
    expect(within(dialog).getByText("Owner")).toBeTruthy();
    expect(
      within(dialog)
        .getByRole("button", { name: "Clone template" })
        .hasAttribute("disabled")
    ).toBeTruthy();
  });

  it("renders both Needs attention and Matched automatically sections for cloned automations", async () => {
    server.use(
      http.post(
        `*/api/organizations/${ACME.id}/automations/${AUTOMATION_ID}/clone`,
        () =>
          HttpResponse.json(
            {
              automation: {
                createdAt: "2026-12-01T00:00:00.000Z",
                draftDefinition: {
                  entryStepId: null,
                  steps: [],
                  trigger: {
                    kind: "list_joined",
                    listId: null,
                    reEntry: "once",
                  },
                },
                id: CLONED_AUTOMATION_ID,
                name: "Onboarding welcome",
                providerConnectionId: null,
                publishedVersion: null,
                publishedVersionId: null,
                status: "draft",
                updatedAt: "2026-12-01T00:00:00.000Z",
              },
              summary: {
                matched: [
                  {
                    detail: "Matched tag “VIP” in destination organization.",
                    kind: "tag",
                    label: "Tag “VIP”",
                    status: "remapped",
                  },
                ],
                unresolved: [
                  {
                    actionLabel: "Needs list",
                    detail: "Trigger list “Main” was not found in destination.",
                    kind: "list",
                    label: "Trigger list",
                  },
                  {
                    actionLabel: "Needs domain",
                    detail: "Sender domain is not verified in destination.",
                    kind: "domain",
                    label: "Sender address",
                  },
                ],
              },
              targetOrganizationId: BOLT.id,
            },
            { status: 201 }
          )
      )
    );

    renderDialog(AUTOMATION_ITEM);

    const dialog = await screen.findByRole("dialog", {
      name: "Clone “Onboarding welcome”",
    });

    fireEvent.click(
      within(dialog).getByRole("button", { name: "Clone automation" })
    );

    await screen.findByRole("heading", { name: "Cloned to Bolt Weekly" });
    expect({
      matched: Boolean(within(dialog).getByText("Matched automatically (1)")),
      needsAttention: Boolean(within(dialog).getByText("Needs attention (2)")),
      needsDomain: Boolean(within(dialog).getByText("Needs domain")),
      needsList: Boolean(within(dialog).getByText("Needs list")),
      tag: Boolean(within(dialog).getByText("Tag “VIP”")),
    }).toStrictEqual({
      matched: true,
      needsAttention: true,
      needsDomain: true,
      needsList: true,
      tag: true,
    });
  });

  it("constrains selection to filtered organizations, disables submit when none match, and ignores Enter in the filter input", async () => {
    const requestedTargets: string[] = [];

    server.use(
      http.post(
        `*/api/organizations/${ACME.id}/templates/${TEMPLATE_ID}/clone`,
        async ({ request }) => {
          const payload = Schema.decodeUnknownSync(CloneToOrganizationRequest)(
            await request.json()
          );

          requestedTargets.push(payload.targetOrganizationId);

          return HttpResponse.json(
            {
              summary: { matched: [], unresolved: [] },
              targetOrganizationId: payload.targetOrganizationId,
              template: {
                createdAt: "2026-12-01T00:00:00.000Z",
                defaultLocale: "en",
                document: null,
                format: "html",
                hasUnpublishedChanges: false,
                html: "<p>Hi</p>",
                id: CLONED_TEMPLATE_ID,
                localeVariants: [],
                locales: ["en"],
                markdown: null,
                mjml: null,
                name: "Brand newsletter",
                publishedVersionId: null,
                publishedVersionNumber: null,
                requiredVariables: [],
                revision: 1,
                subject: "Hello",
                text: "Hi",
                updatedAt: "2026-12-01T00:00:00.000Z",
              },
            },
            { status: 201 }
          );
        }
      )
    );

    renderDialog(TEMPLATE_ITEM, [ACME, BOLT, LATE]);

    const dialog = await screen.findByRole("dialog", {
      name: "Clone “Brand newsletter”",
    });

    const filterInput = within(dialog).getByLabelText("Filter organizations");

    const submitBtn = within(dialog).getByRole("button", {
      name: "Clone template",
    });

    fireEvent.change(filterInput, { target: { value: "Nonexistent" } });
    fireEvent.keyDown(filterInput, { key: "Enter" });
    expect({
      disabledWhenEmpty: submitBtn.hasAttribute("disabled"),
      emptyMessage: Boolean(
        within(dialog).getByText("No organizations match your filter.")
      ),
      requestedTargetsAfterEmpty: [...requestedTargets],
    }).toStrictEqual({
      disabledWhenEmpty: true,
      emptyMessage: true,
      requestedTargetsAfterEmpty: [],
    });

    fireEvent.change(filterInput, { target: { value: "Late" } });

    const enterEvent = new KeyboardEvent("keydown", {
      bubbles: true,
      cancelable: true,
      key: "Enter",
    });

    filterInput.dispatchEvent(enterEvent);
    expect({
      disabledWhenMatched: submitBtn.hasAttribute("disabled"),
      enterPrevented: enterEvent.defaultPrevented,
      requestedTargetsAfterEnter: [...requestedTargets],
    }).toStrictEqual({
      disabledWhenMatched: false,
      enterPrevented: true,
      requestedTargetsAfterEnter: [],
    });

    fireEvent.click(submitBtn);
    await waitFor(() => expect(requestedTargets).toStrictEqual([LATE.id]));
  });

  it("prompts via useUnsavedChangesGuard before switching orgs and navigating on Open in destination", async () => {
    server.use(
      organizationsHandler([ACME, BOLT]),
      http.post(
        `*/api/organizations/${ACME.id}/templates/${TEMPLATE_ID}/clone`,
        () =>
          HttpResponse.json(
            {
              summary: { matched: [], unresolved: [] },
              targetOrganizationId: BOLT.id,
              template: {
                createdAt: "2026-12-01T00:00:00.000Z",
                defaultLocale: "en",
                document: null,
                format: "html",
                hasUnpublishedChanges: false,
                html: "<p>Hi</p>",
                id: CLONED_TEMPLATE_ID,
                localeVariants: [],
                locales: ["en"],
                markdown: null,
                mjml: null,
                name: "Brand newsletter",
                publishedVersionId: null,
                publishedVersionNumber: null,
                requiredVariables: [],
                revision: 1,
                subject: "Hello",
                text: "Hi",
                updatedAt: "2026-12-01T00:00:00.000Z",
              },
            },
            { status: 201 }
          )
      )
    );

    const router = renderWithOrganizations(<DirtyEditorHarness />);

    const dialog = await screen.findByRole("dialog", {
      name: "Clone “Brand newsletter”",
    });

    fireEvent.click(
      within(dialog).getByRole("button", { name: "Clone template" })
    );

    await within(dialog).findByRole("heading", {
      name: "Cloned to Bolt Weekly",
    });

    fireEvent.click(
      within(dialog).getByRole("button", { name: "Open in Bolt Weekly" })
    );

    const leaveDialog = await screen.findByRole("alertdialog", {
      name: "Leave without saving?",
    });

    expect(screen.getByTestId("active-org").textContent).toBe(ACME.id);

    fireEvent.click(within(leaveDialog).getByRole("button", { name: "Stay" }));
    expect(screen.getByTestId("active-org").textContent).toBe(ACME.id);
    expect(router.state.location.pathname).toBe("/");

    fireEvent.click(screen.getByRole("button", { name: "Reopen clone" }));

    const reopenedDialog = await screen.findByRole("dialog", {
      name: "Cloned to Bolt Weekly",
    });

    fireEvent.click(
      within(reopenedDialog).getByRole("button", {
        name: "Open in Bolt Weekly",
      })
    );

    const leaveDialogAgain = await screen.findByRole("alertdialog", {
      name: "Leave without saving?",
    });

    fireEvent.click(
      within(leaveDialogAgain).getByRole("button", { name: "Leave page" })
    );

    await waitFor(() => {
      expect(screen.getByTestId("active-org").textContent).toBe(BOLT.id);
      expect(router.state.location.pathname).toBe(
        `/templates/${CLONED_TEMPLATE_ID}`
      );
    });
  });

  it("names the destination organization when cloning fails with OrganizationTwoFactorRequired", async () => {
    let attempt = 0;

    server.use(
      http.post(
        `*/api/organizations/${ACME.id}/templates/${TEMPLATE_ID}/clone`,
        () => {
          attempt += 1;

          return HttpResponse.json(
            {
              _tag: "OrganizationTwoFactorRequired",
              detail:
                attempt === 1
                  ? "This organization requires two-factor authentication. Set up 2FA on your account to continue."
                  : "Enroll an authenticator app before cloning.",
              organizationId: BOLT.id,
              organizationName: BOLT.name,
            },
            { status: 403 }
          );
        }
      )
    );

    renderDialog(TEMPLATE_ITEM, [ACME, BOLT]);

    const dialog = await screen.findByRole("dialog", {
      name: "Clone “Brand newsletter”",
    });

    const submitButton = within(dialog).getByRole("button", {
      name: "Clone template",
    });

    fireEvent.click(submitButton);

    await expect(
      within(dialog).findByText(
        `${BOLT.name} requires two-factor authentication. Set up 2FA on your account before cloning here.`
      )
    ).resolves.toBeDefined();

    fireEvent.click(submitButton);

    await expect(
      within(dialog).findByText(
        `${BOLT.name}: Enroll an authenticator app before cloning.`
      )
    ).resolves.toBeDefined();
  });
});
