import {
  AutomationDraftSchema,
  AutomationIdSchema,
  Organization,
} from "@repo/domain";
import {
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { Schema } from "effect";
import { http, HttpResponse } from "msw";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  ACME,
  renderWithOrganizations,
} from "../organizations/test-organizations.tsx";
import { server } from "../test-setup.ts";
import { AutomationDetailPage } from "./automation-detail-page.tsx";

const organization = Schema.decodeUnknownSync(Organization)(ACME);
const AUT_ID = AutomationIdSchema.make("aut_01h455vb4pex5vsknk084sn02q");
const OTHER_AUT_ID = AutomationIdSchema.make("aut_01h455vb4pex5vsknk084sn02r");

const LIST_ROAST = {
  confirmationEmail: {
    body: "Confirm your subscription.",
    buttonLabel: "Confirm",
    providerConnectionId: null,
    subject: "Confirm",
  },
  createdAt: "2026-11-01T09:00:00.000Z",
  doubleOptIn: false,
  id: "lst_01h455vb4pex5vsknk084sn02q",
  lastImportedAt: null,
  lastSentAt: null,
  name: "Morning Roast Dispatch",
  signupFormUrl: null,
  subscriptions: { pending: 0, subscribed: 120, unsubscribed: 0 },
};

const TAG_ENGAGED = {
  contactCount: 12,
  createdAt: "2026-11-01T09:00:00.000Z",
  id: "tag_01h455vb4pex5vsknk084sn02q",
  name: "Engaged",
};

const FIELD_PLAN = {
  createdAt: "2026-11-01T09:00:00.000Z",
  id: "fld_01h455vb4pex5vsknk084sn02q",
  key: "plan",
  name: "Plan",
  type: "text",
};

const CONNECTION_SES = {
  createdAt: "2026-11-01T09:00:00.000Z",
  defaultForCampaigns: true,
  defaultForTransactional: false,
  emailsPerMinute: 600,
  from: { email: "hello@fernhillcoffee.com", name: "Fernhill Coffee" },
  id: "pcn_01h455vb4pex5vsknk084sn02q",
  name: "Amazon SES",
  provider: "ses",
  ses: {
    authMode: "access-key",
    configurationSetName: null,
    productionAccessEnabled: null,
    region: "us-east-1",
    roleArn: null,
    snsConfirmedAt: null,
  },
};

const DOMAIN_READY = {
  check: {
    checkedAt: "2026-11-10T09:00:00.000Z",
    dkim: [
      {
        name: "mailquilt._domainkey.fernhillcoffee.com",
        problem: null,
        selector: "mailquilt",
        status: "pass",
      },
    ],
    dmarc: {
      name: "_dmarc.fernhillcoffee.com",
      policy: "quarantine",
      problem: null,
      record: "v=DMARC1; p=quarantine",
      status: "pass",
    },
    dnsHost: "cloudflare",
    dnsZoneApex: "fernhillcoffee.com",
    returnPath: null,
    spf: {
      name: "fernhillcoffee.com",
      problem: null,
      record: "v=spf1 ~all",
      status: "pass",
    },
    status: "ready",
  },
  createdAt: "2026-11-01T09:00:00.000Z",
  dkimSelectors: ["mailquilt"],
  domain: "fernhillcoffee.com",
  id: "sdm_01h455vb4pex5vsknk084sn02q",
  returnPath: null,
};

const BRANCHING_AUTOMATION = {
  createdAt: "2026-11-10T09:00:00.000Z",
  draftDefinition: {
    entryStepId: "send_1",
    steps: [
      {
        document: null,
        fromEmail: "hello@fernhillcoffee.com",
        fromName: "Fernhill Coffee",
        html: "<p>Welcome!</p>",
        id: "send_1",
        kind: "send",
        nextStepId: "branch_1",
        providerConnectionId: null,
        replyTo: null,
        subject: "Welcome to Fernhill Coffee",
        text: null,
        trackClicks: true,
        trackOpens: false,
      },
      {
        condition: {
          excludeMachineOpens: true,
          kind: "opened_step",
          stepId: "send_1",
        },
        id: "branch_1",
        kind: "branch",
        noStepId: "wait_no",
        yesStepId: "tag_yes",
      },
      {
        id: "tag_yes",
        kind: "add_tag",
        nextStepId: null,
        tagId: TAG_ENGAGED.id,
      },
      {
        id: "wait_no",
        kind: "wait",
        nextStepId: "send_no",
        schedule: { amount: 2, kind: "duration", unit: "days" },
      },
      {
        document: null,
        fromEmail: "hello@fernhillcoffee.com",
        fromName: "Fernhill Coffee",
        html: "<p>Still here?</p>",
        id: "send_no",
        kind: "send",
        nextStepId: null,
        providerConnectionId: null,
        replyTo: null,
        subject: "Checking back in",
        text: null,
        trackClicks: false,
        trackOpens: false,
      },
    ],
    trigger: {
      kind: "list_joined",
      listId: LIST_ROAST.id,
      reEntry: "once",
    },
  },
  id: AUT_ID,
  name: "Welcome flow",
  providerConnectionId: CONNECTION_SES.id,
  publishedVersion: null,
  publishedVersionId: null,
  status: "draft",
  updatedAt: "2026-11-10T09:00:00.000Z",
};

const EMPTY_AUTOMATION = {
  ...BRANCHING_AUTOMATION,
  draftDefinition: {
    entryStepId: null,
    steps: [],
    trigger: BRANCHING_AUTOMATION.draftDefinition.trigger,
  },
  id: OTHER_AUT_ID,
  name: "Second flow",
};

const NO_ONLY_BRANCH_AUTOMATION = {
  ...BRANCHING_AUTOMATION,
  draftDefinition: {
    entryStepId: "branch_1",
    steps: [
      {
        condition: { kind: "has_tag", tagId: TAG_ENGAGED.id },
        id: "branch_1",
        kind: "branch",
        noStepId: "tag_no",
        yesStepId: null,
      },
      {
        id: "tag_no",
        kind: "add_tag",
        nextStepId: null,
        tagId: TAG_ENGAGED.id,
      },
    ],
    trigger: BRANCHING_AUTOMATION.draftDefinition.trigger,
  },
};

const commonHandlers = (
  automation:
    | typeof BRANCHING_AUTOMATION
    | typeof NO_ONLY_BRANCH_AUTOMATION = BRANCHING_AUTOMATION
) => [
  http.get("*/api/organizations", () => HttpResponse.json([ACME])),
  http.get("*/api/organizations/:organizationId/lists", () =>
    HttpResponse.json([LIST_ROAST])
  ),
  http.get("*/api/organizations/:organizationId/tags", () =>
    HttpResponse.json([TAG_ENGAGED])
  ),
  http.get("*/api/organizations/:organizationId/contact-fields", () =>
    HttpResponse.json([FIELD_PLAN])
  ),
  http.get("*/api/organizations/:organizationId/provider-connections", () =>
    HttpResponse.json([CONNECTION_SES])
  ),
  http.get("*/api/organizations/:organizationId/sending-domains", () =>
    HttpResponse.json([DOMAIN_READY])
  ),
  http.get(`*/api/organizations/:organizationId/automations/${AUT_ID}`, () =>
    HttpResponse.json(automation)
  ),
  http.get(
    `*/api/organizations/:organizationId/automations/${OTHER_AUT_ID}`,
    () => HttpResponse.json(EMPTY_AUTOMATION)
  ),
  http.get(
    "*/api/organizations/:organizationId/automations/:automationId/runs",
    () =>
      HttpResponse.json({
        next: null,
        previous: null,
        runs: [],
        start: 0,
        total: 0,
        versions: [],
      })
  ),
  http.get(
    "*/api/organizations/:organizationId/automations/:automationId/step-counts",
    () => HttpResponse.json([])
  ),
];

const SwitchableAutomationPage = () => {
  const [automationId, setAutomationId] = useState(AUT_ID);

  return (
    <>
      <button onClick={() => setAutomationId(OTHER_AUT_ID)} type="button">
        Switch automation
      </button>
      <AutomationDetailPage
        automationId={automationId}
        onSearchChange={() => {}}
        organization={organization}
        search={{}}
      />
    </>
  );
};

const pickMenuItem = async (buttonName: RegExp | string, menuName: RegExp) => {
  const button = await screen.findByRole("button", { name: buttonName });
  fireEvent.click(button);
  const [item] = await screen.findAllByRole("menuitem", { name: menuName });

  if (item !== undefined) {
    fireEvent.click(item);
  }
};

describe("automation destructive step confirmations and Undo", () => {
  beforeEach(() => {
    window.happyDOM?.setViewport({ height: 900, width: 1280 });
  });

  afterEach(() => {
    cleanup();
  });

  it("confirms branch deletion with exact Yes/No impact, returns focus on Cancel, deletes on Confirm, and restores via Undo", async () => {
    server.use(...commonHandlers());

    renderWithOrganizations(
      <AutomationDetailPage
        automationId={AUT_ID}
        onSearchChange={() => {}}
        organization={organization}
        search={{}}
      />
    );

    const branchCard = await screen.findByRole("button", {
      name: /^Branch.*Opened "Welcome to Fernhill Coffee"/u,
    });

    fireEvent.click(branchCard);

    const inspector = await screen.findByRole("complementary", {
      name: "Branch step inspector",
    });

    const deleteBtn = within(inspector).getByRole("button", {
      name: "Delete step",
    });

    fireEvent.click(deleteBtn);

    const dialog = await screen.findByRole("alertdialog", {
      name: "Delete branch step",
    });

    expect(
      within(dialog).getByText(
        "Deleting this branch keeps the Yes path (1 step) connected and removes 2 steps from the No path, including 1 Send email step."
      )
    ).toBeTruthy();

    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));

    await waitFor(() => {
      expect(document.activeElement).toBe(deleteBtn);
    });

    fireEvent.click(deleteBtn);

    const reopened = await screen.findByRole("alertdialog", {
      name: "Delete branch step",
    });

    fireEvent.click(
      within(reopened).getByRole("button", { name: "Delete step" })
    );

    await waitFor(() => {
      expect(
        screen.queryByRole("button", { name: /^Send email.*Checking back in/u })
      ).toBeNull();
    });

    expect(
      document.activeElement instanceof HTMLElement
        ? document.activeElement.dataset.stepId
        : undefined
    ).toBe("tag_yes");

    const undoButton = await screen.findByRole("button", { name: "Undo" });
    fireEvent.click(undoButton);

    await expect(
      screen.findByRole("button", { name: /^Send email.*Checking back in/u })
    ).resolves.toBeTruthy();
  });

  it("reopens the deleted branch step inspector after clicking Undo", async () => {
    server.use(...commonHandlers());

    renderWithOrganizations(
      <AutomationDetailPage
        automationId={AUT_ID}
        onSearchChange={() => {}}
        organization={organization}
        search={{}}
      />
    );

    fireEvent.click(
      await screen.findByRole("button", {
        name: /^Branch.*Opened "Welcome to Fernhill Coffee"/u,
      })
    );

    const inspector = await screen.findByRole("complementary", {
      name: "Branch step inspector",
    });

    fireEvent.click(
      within(inspector).getByRole("button", { name: "Delete step" })
    );

    const dialog = await screen.findByRole("alertdialog", {
      name: "Delete branch step",
    });

    fireEvent.click(
      within(dialog).getByRole("button", { name: "Delete step" })
    );
    fireEvent.click(await screen.findByRole("button", { name: "Undo" }));

    await expect(
      screen.findByRole("complementary", { name: "Branch step inspector" })
    ).resolves.toBeTruthy();
    expect(
      screen.getByRole("button", { name: /^Send email.*Checking back in/u })
    ).toBeTruthy();
  });

  it("keeps the inspector open when pressing Escape inside the delete confirmation dialog", async () => {
    server.use(...commonHandlers());

    renderWithOrganizations(
      <AutomationDetailPage
        automationId={AUT_ID}
        onSearchChange={() => {}}
        organization={organization}
        search={{}}
      />
    );

    fireEvent.click(
      await screen.findByRole("button", {
        name: /^Branch.*Opened "Welcome to Fernhill Coffee"/u,
      })
    );

    const inspector = await screen.findByRole("complementary", {
      name: "Branch step inspector",
    });

    const deleteBtn = within(inspector).getByRole("button", {
      name: "Delete step",
    });

    fireEvent.click(deleteBtn);
    await screen.findByRole("alertdialog", { name: "Delete branch step" });

    fireEvent.keyDown(document.activeElement ?? document.body, {
      key: "Escape",
    });

    await waitFor(() => {
      expect(screen.queryByRole("alertdialog")).toBeNull();
    });

    expect(
      screen.getByRole("complementary", { name: "Branch step inspector" })
    ).toBeTruthy();
    await waitFor(() => {
      expect(document.activeElement).toBe(deleteBtn);
    });
  });

  it("states accurately when deleting a branch that only has a No path", async () => {
    server.use(...commonHandlers(NO_ONLY_BRANCH_AUTOMATION));

    renderWithOrganizations(
      <AutomationDetailPage
        automationId={AUT_ID}
        onSearchChange={() => {}}
        organization={organization}
        search={{}}
      />
    );

    fireEvent.click(
      await screen.findByRole("button", { name: /^Branch.*Has tag: Engaged/u })
    );

    const inspector = await screen.findByRole("complementary", {
      name: "Branch step inspector",
    });

    fireEvent.click(
      within(inspector).getByRole("button", { name: "Delete step" })
    );

    const dialog = await screen.findByRole("alertdialog", {
      name: "Delete branch step",
    });

    expect(
      within(dialog).getByText(
        "Deleting this branch keeps the No path (1 step) connected. The Yes path is empty, so no other steps will be removed."
      )
    ).toBeTruthy();
  });

  it("confirms deletion of a send step with custom content and deletes a fresh default send step immediately with Undo", async () => {
    server.use(...commonHandlers());

    renderWithOrganizations(
      <AutomationDetailPage
        automationId={AUT_ID}
        onSearchChange={() => {}}
        organization={organization}
        search={{}}
      />
    );

    fireEvent.click(
      await screen.findByRole("button", {
        name: /^Send email.*Welcome to Fernhill Coffee/u,
      })
    );

    const sendInspector = await screen.findByRole("complementary", {
      name: "Send email step inspector",
    });

    fireEvent.click(
      within(sendInspector).getByRole("button", { name: "Delete step" })
    );

    const dialog = await screen.findByRole("alertdialog", {
      name: "Delete email step",
    });

    expect(
      within(dialog).getByText(
        "Delete “Welcome to Fernhill Coffee” and its email content? Any step after it stays connected."
      )
    ).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));

    await pickMenuItem("Add step after Engaged", /Send email/u);

    const freshInspector = await screen.findByRole("complementary", {
      name: "Send email step inspector",
    });

    fireEvent.click(
      within(freshInspector).getByRole("button", { name: "Delete step" })
    );

    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(
      screen.queryByRole("button", { name: /^Send email.*New email/u })
    ).toBeNull();

    fireEvent.click(await screen.findByRole("button", { name: "Undo" }));

    await expect(
      screen.findByRole("button", { name: /^Send email.*New email/u })
    ).resolves.toBeTruthy();
  });

  it("confirms mid-chain Exit insertion with exact downstream counts, restores focus on Cancel, and restores pruned steps via Undo", async () => {
    server.use(...commonHandlers());

    renderWithOrganizations(
      <AutomationDetailPage
        automationId={AUT_ID}
        onSearchChange={() => {}}
        organization={organization}
        search={{}}
      />
    );

    const addAfterWelcome = await screen.findByRole("button", {
      name: "Add step after Welcome to Fernhill Coffee",
    });

    fireEvent.click(addAfterWelcome);

    const [exitItem] = await screen.findAllByRole("menuitem", {
      name: /Exit/u,
    });

    if (exitItem !== undefined) {
      fireEvent.click(exitItem);
    }

    const dialog = await screen.findByRole("alertdialog", {
      name: "Insert Exit step",
    });

    expect(
      within(dialog).getByText(
        "Inserting an Exit step here ends the automation early and removes 4 downstream steps, including 1 Send email step and 1 branch."
      )
    ).toBeTruthy();

    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));

    await waitFor(() => {
      expect(document.activeElement).toBe(addAfterWelcome);
    });

    fireEvent.click(addAfterWelcome);

    const [reopenedExitItem] = await screen.findAllByRole("menuitem", {
      name: /Exit/u,
    });

    if (reopenedExitItem !== undefined) {
      fireEvent.click(reopenedExitItem);
    }

    const reopened = await screen.findByRole("alertdialog", {
      name: "Insert Exit step",
    });

    fireEvent.click(
      within(reopened).getByRole("button", { name: "Insert Exit" })
    );

    await waitFor(() => {
      expect(
        screen.queryByRole("button", { name: /^Send email.*Checking back in/u })
      ).toBeNull();
    });

    await waitFor(() => {
      expect(document.activeElement).not.toBe(document.body);
    });

    fireEvent.click(await screen.findByRole("button", { name: "Undo" }));

    await expect(
      screen.findByRole("button", { name: /^Send email.*Checking back in/u })
    ).resolves.toBeTruthy();
  });

  it("keeps the inspector closed and focuses the inserted Exit card after pruning insertion", async () => {
    server.use(...commonHandlers());

    renderWithOrganizations(
      <AutomationDetailPage
        automationId={AUT_ID}
        onSearchChange={() => {}}
        organization={organization}
        search={{}}
      />
    );

    await pickMenuItem("Add step after Welcome to Fernhill Coffee", /Exit/u);

    const dialog = await screen.findByRole("alertdialog", {
      name: "Insert Exit step",
    });

    fireEvent.click(
      within(dialog).getByRole("button", { name: "Insert Exit" })
    );

    const exitCard = await screen.findByRole("button", {
      name: /^Exit.*End automation run/u,
    });

    expect(
      screen.queryByRole("complementary", { name: "Exit step inspector" })
    ).toBeNull();
    await waitFor(() => {
      expect(document.activeElement).toBe(exitCard);
    });
  });

  it("keeps focus on Close inspector when Undo restores an already selected step", async () => {
    server.use(...commonHandlers());

    renderWithOrganizations(
      <AutomationDetailPage
        automationId={AUT_ID}
        onSearchChange={() => {}}
        organization={organization}
        search={{}}
      />
    );

    const welcomeCard = await screen.findByRole("button", {
      name: /^Send email.*Welcome to Fernhill Coffee/u,
    });

    fireEvent.click(welcomeCard);
    await screen.findByRole("complementary", {
      name: "Send email step inspector",
    });

    await pickMenuItem("Add step after Welcome to Fernhill Coffee", /Exit/u);

    const dialog = await screen.findByRole("alertdialog", {
      name: "Insert Exit step",
    });

    fireEvent.click(
      within(dialog).getByRole("button", { name: "Insert Exit" })
    );
    await screen.findByRole("button", { name: /^Exit.*End automation run/u });

    fireEvent.click(welcomeCard);

    const inspector = await screen.findByRole("complementary", {
      name: "Send email step inspector",
    });

    const closeBtn = within(inspector).getByRole("button", {
      name: "Close inspector",
    });

    const undoButton = await screen.findByRole("button", { name: "Undo" });
    undoButton.focus();
    fireEvent.click(undoButton);

    await waitFor(() => {
      expect(document.activeElement).toBe(closeBtn);
    });
    expect(
      screen.getByRole("button", { name: /^Send email.*Checking back in/u })
    ).toBeTruthy();
  });

  it("confirms Exit insertion at the start of a Yes branch with existing steps and restores on Undo", async () => {
    server.use(...commonHandlers());

    renderWithOrganizations(
      <AutomationDetailPage
        automationId={AUT_ID}
        onSearchChange={() => {}}
        organization={organization}
        search={{}}
      />
    );

    await pickMenuItem("Add step at start of Yes branch", /Exit/u);

    const dialog = await screen.findByRole("alertdialog", {
      name: "Insert Exit step",
    });

    expect(
      within(dialog).getByText(
        "Inserting an Exit step at the start of the Yes path ends that path early and removes 1 downstream step."
      )
    ).toBeTruthy();

    fireEvent.click(
      within(dialog).getByRole("button", { name: "Insert Exit" })
    );

    await waitFor(() => {
      expect(
        screen.queryByRole("button", { name: /^Add tag.*Engaged/u })
      ).toBeNull();
    });

    fireEvent.click(await screen.findByRole("button", { name: "Undo" }));

    await expect(
      screen.findByRole("button", { name: /^Add tag.*Engaged/u })
    ).resolves.toBeTruthy();
  });

  it("inserts Exit at the tail without a confirmation dialog", async () => {
    server.use(...commonHandlers());

    renderWithOrganizations(
      <AutomationDetailPage
        automationId={AUT_ID}
        onSearchChange={() => {}}
        organization={organization}
        search={{}}
      />
    );

    await pickMenuItem("Add step after Checking back in", /Exit/u);

    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(
      screen.getByRole("button", { name: /^Exit.*End automation run/u })
    ).toBeTruthy();
  });

  it("invalidates Undo after a subsequent edit, after saving, and when switching automations", async () => {
    server.use(
      ...commonHandlers(),
      http.put(
        `*/api/organizations/:organizationId/automations/${AUT_ID}`,
        async ({ request }) => {
          const decoded = Schema.decodeUnknownOption(AutomationDraftSchema)(
            await request.json()
          );

          if (decoded._tag === "None") {
            return HttpResponse.json(BRANCHING_AUTOMATION);
          }

          return HttpResponse.json({
            ...BRANCHING_AUTOMATION,
            draftDefinition: decoded.value.definition,
            name: decoded.value.name,
          });
        }
      )
    );

    renderWithOrganizations(<SwitchableAutomationPage />);

    fireEvent.click(
      await screen.findByRole("button", { name: /^Wait.*Wait 2 days/u })
    );

    const waitInspector = await screen.findByRole("complementary", {
      name: "Wait step inspector",
    });

    fireEvent.click(
      within(waitInspector).getByRole("button", { name: "Delete step" })
    );
    await screen.findByRole("button", { name: "Undo" });

    await pickMenuItem("Add step after Engaged", /Wait/u);

    await waitFor(() => {
      expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
    });

    const newWaitInspector = await screen.findByRole("complementary", {
      name: "Wait step inspector",
    });

    fireEvent.click(
      within(newWaitInspector).getByRole("button", { name: "Delete step" })
    );
    await screen.findByRole("button", { name: "Undo" });

    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));

    await waitFor(() => {
      expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
    });

    fireEvent.click(
      await screen.findByRole("button", {
        name: /^Send email.*Checking back in/u,
      })
    );

    const sendInspector = await screen.findByRole("complementary", {
      name: "Send email step inspector",
    });

    fireEvent.click(
      within(sendInspector).getByRole("button", { name: "Delete step" })
    );

    const confirmDialog = await screen.findByRole("alertdialog", {
      name: "Delete email step",
    });

    fireEvent.click(
      within(confirmDialog).getByRole("button", { name: "Delete step" })
    );
    await screen.findByRole("button", { name: "Undo" });

    fireEvent.click(screen.getByRole("button", { name: "Switch automation" }));

    await waitFor(() => {
      expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
    });
  });

  it("invalidates Undo when renaming after a deletion so the rename cannot be lost", async () => {
    let renamedTo: string | null = null;

    server.use(
      ...commonHandlers(),
      http.put(
        `*/api/organizations/:organizationId/automations/${AUT_ID}`,
        async ({ request }) => {
          const parsed = Schema.decodeUnknownSync(AutomationDraftSchema)(
            await request.json()
          );

          renamedTo = parsed.name;

          return HttpResponse.json({
            ...BRANCHING_AUTOMATION,
            name: parsed.name,
          });
        }
      )
    );

    renderWithOrganizations(
      <AutomationDetailPage
        automationId={AUT_ID}
        onSearchChange={() => {}}
        organization={organization}
        search={{}}
      />
    );

    fireEvent.click(
      await screen.findByRole("button", { name: /^Wait.*Wait 2 days/u })
    );

    const waitInspector = await screen.findByRole("complementary", {
      name: "Wait step inspector",
    });

    fireEvent.click(
      within(waitInspector).getByRole("button", { name: "Delete step" })
    );
    await screen.findByRole("button", { name: "Undo" });

    await pickMenuItem("More automation actions", /Rename/u);

    const renameDialog = await screen.findByRole("dialog", {
      name: "Rename automation",
    });

    const input = within(renameDialog).getByLabelText("Automation name");
    fireEvent.change(input, { target: { value: "Welcome flow renamed" } });
    fireEvent.click(
      within(renameDialog).getByRole("button", { name: "Rename" })
    );

    await waitFor(() => {
      expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
    });
    expect({
      headingPresent:
        screen.queryByRole("heading", { name: "Welcome flow renamed" }) !==
        null,
      renamedTo,
      saveDraftPresent:
        screen.queryByRole("button", { name: "Save draft" }) !== null,
    }).toStrictEqual({
      headingPresent: true,
      renamedTo: "Welcome flow renamed",
      saveDraftPresent: true,
    });
  });

  it("persists Rename immediately on a clean active automation without triggering Publish or Save draft", async () => {
    let current = {
      ...BRANCHING_AUTOMATION,
      publishedVersion: {
        automationId: AUT_ID,
        createdAt: "2026-11-10T10:00:00.000Z",
        entryStepId: BRANCHING_AUTOMATION.draftDefinition.entryStepId,
        id: "auv_01h455vb4pex5vsknk084sn02q",
        steps: BRANCHING_AUTOMATION.draftDefinition.steps,
        trigger: BRANCHING_AUTOMATION.draftDefinition.trigger,
        versionNumber: 1,
      },
      publishedVersionId: "auv_01h455vb4pex5vsknk084sn02q",
      status: "active" as const,
    };

    let putCount = 0;

    server.use(
      http.get(
        `*/api/organizations/:organizationId/automations/${AUT_ID}`,
        () => HttpResponse.json(current)
      ),
      http.put(
        `*/api/organizations/:organizationId/automations/${AUT_ID}`,
        async ({ request }) => {
          putCount += 1;

          const parsed = Schema.decodeUnknownSync(AutomationDraftSchema)(
            await request.json()
          );

          current = { ...current, name: parsed.name };

          return HttpResponse.json(current);
        }
      ),
      ...commonHandlers()
    );

    renderWithOrganizations(
      <AutomationDetailPage
        automationId={AUT_ID}
        onSearchChange={() => {}}
        organization={organization}
        search={{}}
      />
    );

    await screen.findByRole("heading", { name: "Welcome flow" });
    await pickMenuItem("More automation actions", /Rename/u);

    const renameDialog = await screen.findByRole("dialog", {
      name: "Rename automation",
    });

    fireEvent.change(within(renameDialog).getByLabelText("Automation name"), {
      target: { value: "Welcome flow v2 name" },
    });
    fireEvent.click(
      within(renameDialog).getByRole("button", { name: "Rename" })
    );

    await screen.findByRole("heading", { name: "Welcome flow v2 name" });

    expect({
      hasDraftBanner: screen.queryByText(/Draft changes/u) !== null,
      hasPublish: screen.queryByRole("button", { name: /Publish/u }) !== null,
      hasSaveDraft:
        screen.queryByRole("button", { name: "Save draft" }) !== null,
      putCount,
    }).toStrictEqual({
      hasDraftBanner: false,
      hasPublish: false,
      hasSaveDraft: false,
      putCount: 1,
    });
  });

  it("asks for destructive confirmation before discarding unpublished draft changes", async () => {
    let putCalls = 0;

    const current = {
      ...BRANCHING_AUTOMATION,
      publishedVersion: {
        automationId: AUT_ID,
        createdAt: "2026-11-10T10:00:00.000Z",
        entryStepId: BRANCHING_AUTOMATION.draftDefinition.entryStepId,
        id: "auv_01h455vb4pex5vsknk084sn02q",
        steps: BRANCHING_AUTOMATION.draftDefinition.steps,
        trigger: BRANCHING_AUTOMATION.draftDefinition.trigger,
        versionNumber: 1,
      },
      publishedVersionId: "auv_01h455vb4pex5vsknk084sn02q",
      status: "active" as const,
    };

    server.use(
      http.get(
        `*/api/organizations/:organizationId/automations/${AUT_ID}`,
        () => HttpResponse.json(current)
      ),
      http.put(
        `*/api/organizations/:organizationId/automations/${AUT_ID}`,
        async ({ request }) => {
          putCalls += 1;

          const parsed = Schema.decodeUnknownSync(AutomationDraftSchema)(
            await request.json()
          );

          return HttpResponse.json({
            ...current,
            draftDefinition: parsed.definition,
            name: parsed.name,
          });
        }
      ),
      ...commonHandlers()
    );

    renderWithOrganizations(
      <AutomationDetailPage
        automationId={AUT_ID}
        onSearchChange={() => {}}
        organization={organization}
        search={{}}
      />
    );

    fireEvent.click(
      await screen.findByRole("button", { name: /^Wait.*Wait 2 days/u })
    );

    const waitInspector = await screen.findByRole("complementary", {
      name: "Wait step inspector",
    });

    fireEvent.click(
      within(waitInspector).getByRole("button", { name: "Delete step" })
    );

    fireEvent.click(
      await screen.findByRole("button", { name: "Discard draft" })
    );

    const confirmDialog = await screen.findByRole("alertdialog", {
      name: "Discard draft changes?",
    });

    fireEvent.click(
      within(confirmDialog).getByRole("button", { name: "Cancel" })
    );

    await waitFor(() => {
      expect(
        screen.queryByRole("alertdialog", { name: "Discard draft changes?" })
      ).toBeNull();
    });
    expect(putCalls).toBe(0);

    fireEvent.click(screen.getByRole("button", { name: "Discard draft" }));

    const confirmAgain = await screen.findByRole("alertdialog", {
      name: "Discard draft changes?",
    });

    fireEvent.click(
      within(confirmAgain).getByRole("button", { name: "Discard draft" })
    );

    await screen.findByRole("button", { name: /^Wait.*Wait 2 days/u });
    expect(putCalls).toBe(1);
  });

  it("restores a clean draft state when undoing a deletion made from a clean draft", async () => {
    server.use(...commonHandlers());

    renderWithOrganizations(
      <AutomationDetailPage
        automationId={AUT_ID}
        onSearchChange={() => {}}
        organization={organization}
        search={{}}
      />
    );

    const waitCard = await screen.findByRole("button", {
      name: /^Wait.*Wait 2 days/u,
    });

    expect(screen.queryByRole("button", { name: "Save draft" })).toBeNull();

    fireEvent.click(waitCard);

    const waitInspector = await screen.findByRole("complementary", {
      name: "Wait step inspector",
    });

    fireEvent.click(
      within(waitInspector).getByRole("button", { name: "Delete step" })
    );

    expect(screen.getByRole("button", { name: "Save draft" })).toBeTruthy();

    fireEvent.click(await screen.findByRole("button", { name: "Undo" }));

    await waitFor(() => {
      expect(screen.queryByRole("button", { name: "Save draft" })).toBeNull();
    });
    expect(
      screen.getByRole("button", { name: /^Wait.*Wait 2 days/u })
    ).toBeTruthy();
  });

  it("closes the first Undo toast when deleting a second step and only undoes the second step", async () => {
    server.use(...commonHandlers());

    renderWithOrganizations(
      <AutomationDetailPage
        automationId={AUT_ID}
        onSearchChange={() => {}}
        organization={organization}
        search={{}}
      />
    );

    fireEvent.click(
      await screen.findByRole("button", { name: /^Wait.*Wait 2 days/u })
    );

    const waitInspector = await screen.findByRole("complementary", {
      name: "Wait step inspector",
    });

    fireEvent.click(
      within(waitInspector).getByRole("button", { name: "Delete step" })
    );
    await screen.findByText("Deleted Wait step");

    fireEvent.click(
      await screen.findByRole("button", { name: /^Add tag.*Engaged/u })
    );

    const tagInspector = await screen.findByRole("complementary", {
      name: "Add tag step inspector",
    });

    fireEvent.click(
      within(tagInspector).getByRole("button", { name: "Delete step" })
    );

    await waitFor(() => {
      expect(screen.queryByText("Deleted Wait step")).toBeNull();
    });
    expect(screen.getByText("Deleted Add tag step")).toBeTruthy();

    fireEvent.click(await screen.findByRole("button", { name: "Undo" }));

    await expect(
      screen.findByRole("button", { name: /^Add tag.*Engaged/u })
    ).resolves.toBeTruthy();
    expect(
      screen.queryByRole("button", { name: /^Wait.*Wait 2 days/u })
    ).toBeNull();
  });

  it("clears stale delete mutation errors when reopening the Delete draft dialog", async () => {
    server.use(
      ...commonHandlers(),
      http.delete(
        `*/api/organizations/:organizationId/automations/${AUT_ID}`,
        () => HttpResponse.json({ message: "Delete boom" }, { status: 500 })
      )
    );

    renderWithOrganizations(
      <AutomationDetailPage
        automationId={AUT_ID}
        onSearchChange={() => {}}
        organization={organization}
        search={{}}
      />
    );

    await screen.findByRole("heading", { name: "Welcome flow" });

    await pickMenuItem("More automation actions", /Delete draft/u);

    const deleteDialog = await screen.findByRole("alertdialog", {
      name: "Delete draft automation",
    });

    fireEvent.click(
      within(deleteDialog).getByRole("button", { name: "Delete draft" })
    );
    await within(deleteDialog).findByRole("alert");

    fireEvent.click(
      within(deleteDialog).getByRole("button", { name: "Keep automation" })
    );
    await waitFor(() => {
      expect(
        screen.queryByRole("alertdialog", { name: "Delete draft automation" })
      ).toBeNull();
    });

    await pickMenuItem("More automation actions", /Delete draft/u);

    const reopenedDelete = await screen.findByRole("alertdialog", {
      name: "Delete draft automation",
    });

    expect(within(reopenedDelete).queryByRole("alert")).toBeNull();
  });

  it("clears stale archive mutation errors when reopening the Archive dialog", async () => {
    const activeAutomation = {
      ...BRANCHING_AUTOMATION,
      publishedVersion: {
        automationId: AUT_ID,
        createdAt: "2026-11-10T10:00:00.000Z",
        entryStepId: BRANCHING_AUTOMATION.draftDefinition.entryStepId,
        id: "auv_01h455vb4pex5vsknk084sn02q",
        steps: BRANCHING_AUTOMATION.draftDefinition.steps,
        trigger: BRANCHING_AUTOMATION.draftDefinition.trigger,
        versionNumber: 1,
      },
      publishedVersionId: "auv_01h455vb4pex5vsknk084sn02q",
      status: "active" as const,
    };

    server.use(
      http.get(
        `*/api/organizations/:organizationId/automations/${AUT_ID}`,
        () => HttpResponse.json(activeAutomation)
      ),
      http.post(
        `*/api/organizations/:organizationId/automations/${AUT_ID}/archive`,
        () => HttpResponse.json({ message: "Archive boom" }, { status: 500 })
      ),
      ...commonHandlers()
    );

    renderWithOrganizations(
      <AutomationDetailPage
        automationId={AUT_ID}
        onSearchChange={() => {}}
        organization={organization}
        search={{}}
      />
    );

    await screen.findByRole("heading", { name: "Welcome flow" });

    await pickMenuItem("More automation actions", /Archive/u);

    const archiveDialog = await screen.findByRole("alertdialog", {
      name: "Archive automation",
    });

    fireEvent.click(
      within(archiveDialog).getByRole("button", { name: "Archive automation" })
    );
    await within(archiveDialog).findByRole("alert");

    fireEvent.click(
      within(archiveDialog).getByRole("button", { name: "Keep automation" })
    );
    await waitFor(() => {
      expect(
        screen.queryByRole("alertdialog", { name: "Archive automation" })
      ).toBeNull();
    });

    await pickMenuItem("More automation actions", /Archive/u);

    const reopenedArchive = await screen.findByRole("alertdialog", {
      name: "Archive automation",
    });

    expect(within(reopenedArchive).queryByRole("alert")).toBeNull();
  });
});
