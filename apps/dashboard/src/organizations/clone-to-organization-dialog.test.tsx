import {
  AutomationIdSchema,
  CloneToOrganizationRequest,
  Organization,
  TemplateIdSchema,
} from "@repo/domain";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { Schema } from "effect";
import { http, HttpResponse } from "msw";
import { createRef } from "react";
import { describe, expect, it } from "vitest";

import { server } from "../test-setup.ts";
import { CloneToOrganizationDialog } from "./clone-to-organization-dialog.tsx";
import type { CloneTargetItem } from "./clone-to-organization-dialog.tsx";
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
      name: "Clone to another organization",
    });

    expect({
      adminRequired: Boolean(within(dialog).getByText("Admin required")),
      bolt: Boolean(within(dialog).getByText("Bolt Weekly")),
      item: Boolean(within(dialog).getByText("Brand newsletter")),
      late: Boolean(within(dialog).getByText("Late Gazette")),
    }).toStrictEqual({
      adminRequired: true,
      bolt: true,
      item: true,
      late: true,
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
      name: "Clone to another organization",
    });

    expect(
      within(dialog).getByText("No eligible destination organizations")
    ).toBeTruthy();
    expect(
      within(dialog)
        .getByRole("button", { name: "Clone template" })
        .hasAttribute("disabled")
    ).toBeTruthy();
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
      name: "Clone to another organization",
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
      name: "Clone to another organization",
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
      name: "Clone to another organization",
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
});
