import { createEmail, richText } from "@mailquilt/core";
import type { MailquiltEditor } from "@mailquilt/editor";
import {
  AutomationDraftSchema,
  AutomationIdSchema,
  Organization,
} from "@repo/domain";
import { useQueryClient } from "@tanstack/react-query";
import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { Schema } from "effect";
import { http, HttpResponse } from "msw";
import { useEffect, useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { requestLeaveWithUnsavedChanges } from "../layout/leave-guard-registry.ts";
import {
  ACME,
  BOLT,
  renderWithOrganizations,
} from "../organizations/test-organizations.tsx";
import { server } from "../test-setup.ts";
import { AutomationDetailPage } from "./automation-detail-page.tsx";
import type { AutomationDetailSearch } from "./automation-search.ts";

const organization = Schema.decodeUnknownSync(Organization)(ACME);
const AUT_ID = AutomationIdSchema.make("aut_01h455vb4pex5vsknk084sn02q");
const decodeDraft = Schema.decodeUnknownSync(AutomationDraftSchema);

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

const TEMPLATE_WELCOME = {
  createdAt: "2026-11-01T09:00:00.000Z",
  document: null,
  format: "html",
  html: "<h1>Welcome from template!</h1><p>Fresh beans await.</p>",
  id: "tpl_01h455vb4pex5vsknk084sn02q",
  mjml: null,
  name: "Welcome minimal",
  subject: "Welcome to Fernhill Coffee",
  text: "Welcome from template!",
  updatedAt: "2026-11-05T09:00:00.000Z",
};

interface MockAutomation {
  readonly createdAt: string;
  readonly draftDefinition: {
    readonly entryStepId: string | null;
    readonly steps: readonly object[];
    readonly trigger: {
      readonly kind: "list_joined";
      readonly listId: string;
      readonly reEntry: "once";
    };
  };
  readonly id: string;
  readonly name: string;
  readonly providerConnectionId: string | null;
  readonly publishedVersion: object | null;
  readonly publishedVersionId: string | null;
  readonly status: "active" | "archived" | "draft" | "paused";
  readonly updatedAt: string;
}

const DRAFT_AUTOMATION: MockAutomation = {
  createdAt: "2026-11-10T09:00:00.000Z",
  draftDefinition: {
    entryStepId: null,
    steps: [],
    trigger: {
      kind: "list_joined",
      listId: LIST_ROAST.id,
      reEntry: "once",
    },
  },
  id: AUT_ID,
  name: "New contact welcome",
  providerConnectionId: CONNECTION_SES.id,
  publishedVersion: null,
  publishedVersionId: null,
  status: "draft",
  updatedAt: "2026-11-10T09:00:00.000Z",
};

const ACTIVE_AUTOMATION = {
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
        nextStepId: "wait_1",
        providerConnectionId: null,
        replyTo: null,
        subject: "Welcome to Fernhill Coffee",
        text: null,
        trackClicks: true,
        trackOpens: true,
      },
      {
        id: "wait_1",
        kind: "wait",
        nextStepId: "branch_1",
        schedule: { amount: 3, kind: "duration", unit: "days" },
      },
      {
        condition: {
          excludeMachineOpens: true,
          kind: "opened_step",
          stepId: "send_1",
        },
        id: "branch_1",
        kind: "branch",
        noStepId: "exit_1",
        yesStepId: "add_tag_1",
      },
      {
        id: "add_tag_1",
        kind: "add_tag",
        nextStepId: null,
        tagId: TAG_ENGAGED.id,
      },
      {
        id: "exit_1",
        kind: "exit",
      },
    ],
    trigger: {
      kind: "list_joined",
      listId: LIST_ROAST.id,
      reEntry: "once",
    },
  },
  id: AUT_ID,
  name: "New contact welcome",
  providerConnectionId: CONNECTION_SES.id,
  publishedVersion: {
    automationId: AUT_ID,
    createdAt: "2026-11-10T10:00:00.000Z",
    entryStepId: "send_1",
    id: "auv_01h455vb4pex5vsknk084sn02q",
    steps: [
      {
        document: null,
        fromEmail: "hello@fernhillcoffee.com",
        fromName: "Fernhill Coffee",
        html: "<p>Welcome!</p>",
        id: "send_1",
        kind: "send",
        nextStepId: "wait_1",
        providerConnectionId: null,
        replyTo: null,
        subject: "Welcome to Fernhill Coffee",
        text: null,
        trackClicks: true,
        trackOpens: true,
      },
      {
        id: "wait_1",
        kind: "wait",
        nextStepId: "branch_1",
        schedule: { amount: 3, kind: "duration", unit: "days" },
      },
      {
        condition: {
          excludeMachineOpens: true,
          kind: "opened_step",
          stepId: "send_1",
        },
        id: "branch_1",
        kind: "branch",
        noStepId: "exit_1",
        yesStepId: "add_tag_1",
      },
      {
        id: "add_tag_1",
        kind: "add_tag",
        nextStepId: null,
        tagId: TAG_ENGAGED.id,
      },
      {
        id: "exit_1",
        kind: "exit",
      },
    ],
    trigger: {
      kind: "list_joined",
      listId: LIST_ROAST.id,
      reEntry: "once",
    },
    versionNumber: 2,
  },
  publishedVersionId: "auv_01h455vb4pex5vsknk084sn02q",
  status: "active",
  updatedAt: "2026-11-10T10:00:00.000Z",
};

const commonHandlers = () => [
  http.get("*/api/instance", () =>
    HttpResponse.json({
      hosted: false,
      imageUploadsEnabled: true,
      magicLinkEnabled: true,
      setUp: true,
      signUp: "invite-only",
      socialProviders: { github: false, google: false },
      publicPagesOrigin: null,
      telemetryEnvDisabled: false,
      trackingCnameTarget: null,
      turnstileSiteKey: null,
    })
  ),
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
  http.get("*/api/organizations/:organizationId/events/names", () =>
    HttpResponse.json([])
  ),
  http.get("*/api/organizations/:organizationId/provider-connections", () =>
    HttpResponse.json([CONNECTION_SES])
  ),
  http.get("*/api/organizations/:organizationId/sending-domains", () =>
    HttpResponse.json([DOMAIN_READY])
  ),
  http.get("*/api/organizations/:organizationId/templates", () =>
    HttpResponse.json({
      next: null,
      previous: null,
      start: 0,
      templates: [TEMPLATE_WELCOME],
      total: 1,
    })
  ),
  http.get(
    `*/api/organizations/:organizationId/templates/${TEMPLATE_WELCOME.id}`,
    () => HttpResponse.json(TEMPLATE_WELCOME)
  ),
  http.get("*/api/organizations/:organizationId/contacts", () =>
    HttpResponse.json({
      contacts: [],
      next: null,
      previous: null,
      start: 0,
      total: 0,
    })
  ),
  http.get(
    `*/api/organizations/:organizationId/automations/${AUT_ID}/runs`,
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
    `*/api/organizations/:organizationId/automations/${AUT_ID}/step-counts`,
    () => HttpResponse.json([])
  ),
];

const chooseSelectOption = async (
  combobox: HTMLElement,
  optionName: string
) => {
  fireEvent.click(combobox);

  const option = await screen.findByRole("option", { name: optionName });

  // WARNING: Base UI's Select picks an option on pointer release, which happy-dom only sends when asked.
  fireEvent.pointerDown(option, { pointerType: "mouse" });
  fireEvent.pointerUp(option, { pointerType: "mouse" });
  fireEvent.click(option);
};

const pickStep = async (
  buttonName: RegExp | string,
  menuName: RegExp,
  useLast = false
) => {
  const buttons = screen.getAllByRole("button", { name: buttonName });
  const target = useLast ? buttons.at(-1) : buttons.at(0);

  if (target !== undefined) {
    fireEvent.click(target);
  }

  const [item] = await screen.findAllByRole("menuitem", { name: menuName });

  if (item !== undefined) {
    fireEvent.click(item);
  }
};

describe("automation flowchart builder", () => {
  beforeEach(() => {
    window.happyDOM?.setViewport({ height: 900, width: 1280 });
  });

  it("blocks publishing empty draft, then adds a Send step, copies template, edits HTML, previews, saves, and publishes", async () => {
    let current = { ...DRAFT_AUTOMATION };
    let publishCalls = 0;

    server.use(
      ...commonHandlers(),
      http.get(
        `*/api/organizations/:organizationId/automations/${AUT_ID}`,
        () => HttpResponse.json(current)
      ),
      http.put(
        `*/api/organizations/:organizationId/automations/${AUT_ID}`,
        async ({ request }) => {
          const parsed = decodeDraft(await request.json());

          current = {
            ...current,
            draftDefinition: {
              entryStepId: parsed.definition.entryStepId,
              steps: parsed.definition.steps,
              trigger: current.draftDefinition.trigger,
            },
            name: parsed.name,
          };

          return HttpResponse.json(current);
        }
      ),
      http.post(
        `*/api/organizations/:organizationId/automations/${AUT_ID}/publish`,
        () => {
          publishCalls += 1;
          current = {
            ...current,
            publishedVersion: {
              automationId: AUT_ID,
              createdAt: "2026-11-15T10:00:00.000Z",
              ...current.draftDefinition,
              id: "auv_01h455vb4pex5vsknk084sn02z",
              versionNumber: 1,
            },
            publishedVersionId: "auv_01h455vb4pex5vsknk084sn02z",
            status: "active",
          };

          return HttpResponse.json(current);
        }
      ),
      http.get(
        `*/api/organizations/:organizationId/automations/${AUT_ID}/step-counts`,
        () => HttpResponse.json([])
      ),
      http.get(
        `*/api/organizations/:organizationId/automations/${AUT_ID}/runs`,
        () =>
          HttpResponse.json({
            next: null,
            previous: null,
            runs: [],
            start: 0,
            total: 0,
            versions: [],
          })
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

    await screen.findByText("Add your first step");

    fireEvent.click(screen.getByRole("button", { name: "Publish" }));
    await expect(
      screen.findByText(/Add at least one step before publishing/u)
    ).resolves.toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Add step" }));

    const [sendMenuItem] = await screen.findAllByRole("menuitem", {
      name: /Send email/u,
    });

    if (sendMenuItem !== undefined) {
      fireEvent.click(sendMenuItem);
    }

    const inspector = await screen.findByRole("complementary", {
      name: "Send email step inspector",
    });

    fireEvent.click(
      within(inspector).getByRole("button", { name: "Copy template" })
    );
    fireEvent.click(
      await screen.findByRole("button", { name: /Welcome minimal/u })
    );

    await waitFor(() => {
      const subjectInput = within(inspector).getByLabelText("Subject");
      expect(
        subjectInput instanceof HTMLInputElement ? subjectInput.value : ""
      ).toBe("Welcome to Fernhill Coffee");
    });

    fireEvent.click(
      within(inspector).getByRole("button", { name: "Edit email" })
    );

    const editorDialog = await screen.findByRole("dialog", {
      name: "Edit email content",
    });

    fireEvent.change(within(editorDialog).getByLabelText("Email HTML"), {
      target: { value: "<h1>Hello {{ email }}</h1><p>Updated copy</p>" },
    });
    fireEvent.click(
      within(editorDialog).getByRole("button", { name: "Apply content" })
    );

    fireEvent.click(within(inspector).getByRole("button", { name: "Preview" }));
    await screen.findByRole("dialog", { name: "Email preview" });
    fireEvent.click(screen.getByRole("button", { name: "Close" }));

    fireEvent.change(within(inspector).getByLabelText("From address"), {
      target: { value: "hello@fernhillcoffee.com" },
    });

    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    await expect(
      screen.findByText("Saved automation draft")
    ).resolves.toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Publish" }));
    await expect(
      screen.findByText("Published New contact welcome v1")
    ).resolves.toBeTruthy();
    expect(publishCalls).toBe(1);
  });

  it("renders live per-step counts, Apple MPP notice on open branch, and handles Escape focus return", async () => {
    server.use(
      http.get(
        `*/api/organizations/:organizationId/automations/${AUT_ID}`,
        () => HttpResponse.json(ACTIVE_AUTOMATION)
      ),
      http.get(
        `*/api/organizations/:organizationId/automations/${AUT_ID}/step-counts`,
        () =>
          HttpResponse.json([
            {
              automationId: AUT_ID,
              entered: 1248,
              exited: 8,
              failed: 0,
              sent: 1240,
              stepId: "send_1",
              versionId: "auv_01h455vb4pex5vsknk084sn02q",
              waiting: 0,
            },
            {
              automationId: AUT_ID,
              entered: 1240,
              exited: 0,
              failed: 0,
              sent: 0,
              stepId: "wait_1",
              versionId: "auv_01h455vb4pex5vsknk084sn02q",
              waiting: 184,
            },
          ])
      ),
      http.get(
        `*/api/organizations/:organizationId/automations/${AUT_ID}/runs`,
        () =>
          HttpResponse.json({
            next: null,
            previous: null,
            runs: [],
            start: 0,
            total: 1248,
            versions: [],
          })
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

    const sendCard = await screen.findByRole("button", {
      name: /^Send email.*Welcome to Fernhill Coffee/u,
    });

    await expect(within(sendCard).findByText("1,248")).resolves.toBeTruthy();

    const branchCard = screen.getByRole("button", {
      name: /Opened "Welcome to Fernhill Coffee"/u,
    });

    fireEvent.click(branchCard);

    const branchInspector = await screen.findByRole("complementary", {
      name: "Branch step inspector",
    });

    expect(
      within(branchInspector).getByText("Apple Mail opens emails automatically")
    ).toBeTruthy();

    const defaultRadio = within(branchInspector).getByRole("radio", {
      name: /Opened, excluding automatic opens/u,
    });

    expect(
      defaultRadio instanceof HTMLInputElement ? defaultRadio.checked : false
    ).toBeTruthy();

    fireEvent.keyDown(window, { key: "Escape" });

    await waitFor(() => {
      expect(
        screen.queryByRole("complementary", { name: "Branch step inspector" })
      ).toBeNull();
    });
    expect(document.activeElement).toBe(branchCard);
  });

  it("renders publish validation errors from the server with a link to Domains", async () => {
    server.use(
      http.get(
        `*/api/organizations/:organizationId/automations/${AUT_ID}`,
        () =>
          HttpResponse.json({
            ...ACTIVE_AUTOMATION,
            draftDefinition: {
              ...ACTIVE_AUTOMATION.draftDefinition,
              steps: ACTIVE_AUTOMATION.draftDefinition.steps.map((step) =>
                step.id === "send_1"
                  ? { ...step, subject: "Updated welcome email" }
                  : step
              ),
            },
          })
      ),
      http.post(
        `*/api/organizations/:organizationId/automations/${AUT_ID}/publish`,
        () =>
          HttpResponse.json(
            {
              _tag: "SendingDomainNotReady",
              domain: "fernhillcoffee.com",
              sendingDomainId: DOMAIN_READY.id,
            },
            { status: 409 }
          )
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

    fireEvent.click(await screen.findByRole("button", { name: "Publish v3" }));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("cannot send yet");
    expect(
      within(alert)
        .getByRole("link", { name: "Go to Domains" })
        .getAttribute("href")
    ).toBe("/domains");
  });

  it("renders archived automations in read-only mode without add or save buttons", async () => {
    server.use(
      http.get(
        `*/api/organizations/:organizationId/automations/${AUT_ID}`,
        () =>
          HttpResponse.json({
            ...ACTIVE_AUTOMATION,
            status: "archived",
          })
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

    await expect(
      screen.findByText(/This automation is archived and read-only/u)
    ).resolves.toBeTruthy();

    expect(screen.queryByRole("button", { name: /Add step/u })).toBeNull();
    expect(screen.queryByRole("button", { name: /Publish/u })).toBeNull();
    expect(screen.getByRole("button", { name: "Duplicate" })).toBeTruthy();
  });

  it("edits trigger kinds and shows Apple MPP notice with excludeMachineOpens default on email_opened", async () => {
    server.use(
      http.get(
        `*/api/organizations/:organizationId/automations/${AUT_ID}`,
        () => HttpResponse.json(DRAFT_AUTOMATION)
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

    const triggerCard = await screen.findByRole("button", {
      name: /Trigger.*Joins list/u,
    });

    fireEvent.click(triggerCard);

    const inspector = await screen.findByRole("complementary", {
      name: "Trigger inspector",
    });

    await chooseSelectOption(
      within(inspector).getByRole("combobox", { name: "Trigger type" }),
      "Opened an email"
    );

    expect(
      within(inspector).getByText("Apple Mail opens emails automatically")
    ).toBeTruthy();

    const mppRadio = within(inspector).getByRole("radio", {
      name: /Opened, excluding automatic opens/u,
    });

    expect(
      mppRadio instanceof HTMLInputElement ? mppRadio.checked : false
    ).toBeTruthy();

    await chooseSelectOption(
      within(inspector).getByRole("combobox", { name: "Trigger type" }),
      "Event recorded"
    );

    const eventInput = within(inspector).getByLabelText("Event name");
    fireEvent.change(eventInput, { target: { value: "order.placed" } });

    await expect(
      screen.findByText("Event: order.placed")
    ).resolves.toBeTruthy();
  });

  it("adds all remaining step types across spine and Yes/No branches, then deletes a step cleanly", async () => {
    server.use(
      http.get(
        `*/api/organizations/:organizationId/automations/${AUT_ID}`,
        () => HttpResponse.json(DRAFT_AUTOMATION)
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

    await screen.findByText("Add your first step");

    await pickStep("Add step", /Wait/u);
    await pickStep(/Add step after Wait 1 day/u, /Branch/u);
    await pickStep("Add step at start of Yes branch", /Add tag/u);
    await pickStep("Add step at start of No branch", /Remove tag/u);
    await pickStep(/Add step after /u, /Update field/u, true);
    await pickStep(/Add step after /u, /Exit/u, true);

    expect(
      screen.getByRole("button", { name: /^Wait.*Wait 1 day/u })
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: /^Add tag/u })).toBeTruthy();
    expect(screen.getByRole("button", { name: /^Remove tag/u })).toBeTruthy();
    expect(screen.getByRole("button", { name: /^Exit/u })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /^Wait.*Wait 1 day/u }));

    const waitInspector = await screen.findByRole("complementary", {
      name: "Wait step inspector",
    });

    fireEvent.click(
      within(waitInspector).getByRole("button", { name: "Delete step" })
    );

    expect(
      screen.queryByRole("button", { name: /^Wait.*Wait 1 day/u })
    ).toBeNull();
  });

  it("transitions active automations through Pause, Resume, and Archive", async () => {
    let status: "active" | "archived" | "paused" = "active";

    server.use(
      http.get(
        `*/api/organizations/:organizationId/automations/${AUT_ID}`,
        () => HttpResponse.json({ ...ACTIVE_AUTOMATION, status })
      ),
      http.post(
        `*/api/organizations/:organizationId/automations/${AUT_ID}/pause`,
        () => {
          status = "paused";

          return HttpResponse.json({ ...ACTIVE_AUTOMATION, status });
        }
      ),
      http.post(
        `*/api/organizations/:organizationId/automations/${AUT_ID}/resume`,
        () => {
          status = "active";

          return HttpResponse.json({ ...ACTIVE_AUTOMATION, status });
        }
      ),
      http.post(
        `*/api/organizations/:organizationId/automations/${AUT_ID}/archive`,
        () => {
          status = "archived";

          return HttpResponse.json({ ...ACTIVE_AUTOMATION, status });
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

    fireEvent.click(await screen.findByRole("button", { name: "Pause" }));
    await expect(
      screen.findByText("Paused New contact welcome")
    ).resolves.toBeTruthy();

    fireEvent.click(await screen.findByRole("button", { name: "Resume" }));
    await expect(
      screen.findByText("Resumed New contact welcome")
    ).resolves.toBeTruthy();

    fireEvent.click(
      screen.getByRole("button", { name: "More automation actions" })
    );
    fireEvent.click(await screen.findByRole("menuitem", { name: "Archive" }));

    const dialog = await screen.findByRole("alertdialog", {
      name: "Archive automation",
    });

    fireEvent.click(
      within(dialog).getByRole("button", { name: "Archive automation" })
    );

    await expect(
      screen.findByText(/This automation is archived and read-only/u)
    ).resolves.toBeTruthy();
  });

  it("keeps focus while typing Subject and spaces in From name, and handles clearing Wait until date without crashing", async () => {
    server.use(
      http.get(
        `*/api/organizations/:organizationId/automations/${AUT_ID}`,
        () => HttpResponse.json(ACTIVE_AUTOMATION)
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
      await screen.findByRole("button", {
        name: /^Send email.*Welcome to Fernhill Coffee/u,
      })
    );

    const subjectInput = await screen.findByLabelText("Subject");
    subjectInput.focus();
    fireEvent.change(subjectInput, { target: { value: "Welcome v2" } });
    expect(document.activeElement).toBe(subjectInput);
    expect(
      subjectInput instanceof HTMLInputElement ? subjectInput.value : ""
    ).toBe("Welcome v2");

    const fromNameInput = screen.getByLabelText("From name");
    fireEvent.change(fromNameInput, { target: { value: "Fernhill " } });
    expect(
      fromNameInput instanceof HTMLInputElement ? fromNameInput.value : ""
    ).toBe("Fernhill ");
    fireEvent.change(fromNameInput, { target: { value: "Fernhill Coffee" } });
    expect(
      fromNameInput instanceof HTMLInputElement ? fromNameInput.value : ""
    ).toBe("Fernhill Coffee");

    fireEvent.click(
      screen.getByRole("button", { name: /^Wait.*Wait 3 days/u })
    );
    fireEvent.click(await screen.findByLabelText(/Until a date and time/u));

    const dateInput = await screen.findByLabelText("Date");
    fireEvent.change(dateInput, { target: { value: "" } });

    await expect(
      screen.findByText(/Enter a valid date as YYYY-MM-DD/u)
    ).resolves.toBeTruthy();
  });

  it("explains past-date Wait until behavior and persists the chosen timezone scoped by organization and automation", async () => {
    const otherAutId = "aut_01h455vb4pex5vsknk084sn02z";
    const scopedSlot = `mailquilt-wait-until-tz:${organization.id}:${AUT_ID}:wait_1`;
    const otherOrgSlot = `mailquilt-wait-until-tz:${BOLT.id}:${AUT_ID}:wait_1`;
    const otherAutSlot = `mailquilt-wait-until-tz:${organization.id}:${otherAutId}:wait_1`;
    const legacySlot = "mailquilt-wait-until-tz:wait_1";

    localStorage.clear();
    localStorage.setItem(otherOrgSlot, "Europe/London");
    localStorage.setItem(otherAutSlot, "America/Chicago");
    localStorage.setItem(legacySlot, "Australia/Sydney");

    server.use(
      http.get(
        `*/api/organizations/:organizationId/automations/${AUT_ID}`,
        () => HttpResponse.json(ACTIVE_AUTOMATION)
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
      await screen.findByRole("button", { name: /^Wait.*Wait 3 days/u })
    );
    fireEvent.click(await screen.findByLabelText(/Until a date and time/u));

    await expect(
      screen.findByText(
        /If this date and time has already passed when a contact reaches this step, Mailquilt skips the wait and continues immediately/u
      )
    ).resolves.toBeTruthy();

    expect(screen.queryByText(/London/u)).toBeNull();
    expect(screen.queryByText(/Chicago/u)).toBeNull();
    expect(screen.queryByText(/Sydney/u)).toBeNull();

    cleanup();
    localStorage.setItem(scopedSlot, "Asia/Tokyo");

    renderWithOrganizations(
      <AutomationDetailPage
        automationId={AUT_ID}
        onSearchChange={() => {}}
        organization={organization}
        search={{}}
      />
    );

    fireEvent.click(
      await screen.findByRole("button", { name: /^Wait.*Wait 3 days/u })
    );
    fireEvent.click(await screen.findByLabelText(/Until a date and time/u));

    await expect(screen.findByText(/Tokyo/u)).resolves.toBeTruthy();

    localStorage.clear();
  });

  it("persists a visual Send email step document across closing the inspector, saving, and reloading", async () => {
    const initialDoc = createEmail({
      settings: { preheader: "Original preheader" },
    });

    let current: MockAutomation = {
      ...ACTIVE_AUTOMATION,
      draftDefinition: {
        ...ACTIVE_AUTOMATION.draftDefinition,
        steps: ACTIVE_AUTOMATION.draftDefinition.steps.map((step) =>
          step.id === "send_1" ? { ...step, document: initialDoc } : step
        ),
        trigger: DRAFT_AUTOMATION.draftDefinition.trigger,
      },
      publishedVersion: {
        ...ACTIVE_AUTOMATION.publishedVersion,
        steps: ACTIVE_AUTOMATION.publishedVersion.steps.map((step) =>
          step.id === "send_1" ? { ...step, document: initialDoc } : step
        ),
      },
      status: "active",
    };

    let savedPayload: typeof AutomationDraftSchema.Type | null = null;

    server.use(
      ...commonHandlers(),
      http.get(
        `*/api/organizations/:organizationId/automations/${AUT_ID}`,
        () => HttpResponse.json(current)
      ),
      http.put(
        `*/api/organizations/:organizationId/automations/${AUT_ID}`,
        async ({ request }) => {
          const parsed = decodeDraft(await request.json());
          savedPayload = parsed;

          current = {
            ...current,
            draftDefinition: {
              entryStepId: parsed.definition.entryStepId,
              steps: parsed.definition.steps,
              trigger: current.draftDefinition.trigger,
            },
            name: parsed.name,
          };

          return HttpResponse.json(current);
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
      await screen.findByRole("button", {
        name: /^Send email.*Welcome to Fernhill Coffee/u,
      })
    );

    const inspector = await screen.findByRole("complementary", {
      name: "Send email step inspector",
    });

    fireEvent.click(
      within(inspector).getByRole("button", { name: "Edit email" })
    );

    const dialog = await screen.findByRole("dialog", {
      name: "Edit email content",
    });

    expect(
      within(dialog)
        .getByRole("tab", { name: "Visual editor" })
        .getAttribute("aria-selected")
    ).toBe("true");

    await vi.waitUntil(
      () => document.querySelector<MailquiltEditor>("mailquilt-editor") !== null
    );

    const editor = document.querySelector<MailquiltEditor>("mailquilt-editor");

    if (editor === null) {
      throw new Error("Expected <mailquilt-editor> to mount");
    }

    act(() => {
      editor.apply({
        blockType: "text",
        props: { content: richText("Persisted visual copy") },
        rowIndex: 0,
        type: "insertBlockInNewRow",
      });
    });

    fireEvent.click(
      within(dialog).getByRole("button", { name: "Apply content" })
    );

    await waitFor(() => {
      expect(
        screen.queryByRole("dialog", { name: "Edit email content" })
      ).toBeNull();
    });

    fireEvent.click(
      within(inspector).getByRole("button", { name: "Close inspector" })
    );

    await waitFor(() => {
      expect(
        screen.queryByRole("complementary", {
          name: "Send email step inspector",
        })
      ).toBeNull();
    });

    fireEvent.click(
      screen.getByRole("button", {
        name: /^Send email.*Welcome to Fernhill Coffee/u,
      })
    );

    const reopenedInspector = await screen.findByRole("complementary", {
      name: "Send email step inspector",
    });

    fireEvent.click(
      within(reopenedInspector).getByRole("button", { name: "Edit email" })
    );

    const reopenedDialog = await screen.findByRole("dialog", {
      name: "Edit email content",
    });

    expect(
      within(reopenedDialog)
        .getByRole("tab", { name: "Visual editor" })
        .getAttribute("aria-selected")
    ).toBe("true");

    await vi.waitUntil(() => {
      const mounted =
        document.querySelector<MailquiltEditor>("mailquilt-editor");

      return JSON.stringify(mounted?.value ?? {}).includes(
        "Persisted visual copy"
      );
    });

    fireEvent.click(
      within(reopenedDialog).getByRole("button", { name: "Cancel" })
    );

    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    await expect(
      screen.findByText("Saved automation draft")
    ).resolves.toBeTruthy();

    expect(JSON.stringify(savedPayload)).toContain("Persisted visual copy");

    cleanup();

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

    fireEvent.click(await screen.findByRole("button", { name: "Edit email" }));

    const reloadedDialog = await screen.findByRole("dialog", {
      name: "Edit email content",
    });

    expect(
      within(reloadedDialog)
        .getByRole("tab", { name: "Visual editor" })
        .getAttribute("aria-selected")
    ).toBe("true");

    await vi.waitUntil(() => {
      const mounted =
        document.querySelector<MailquiltEditor>("mailquilt-editor");

      return JSON.stringify(mounted?.value ?? {}).includes(
        "Persisted visual copy"
      );
    });
  });

  it("exports visual edits when switching Visual editor to HTML and warns before discarding manual HTML edits", async () => {
    const initialDoc = createEmail();

    let savedStep:
      | (typeof AutomationDraftSchema.Type)["definition"]["steps"][number]
      | undefined;

    server.use(
      ...commonHandlers(),
      http.get(
        `*/api/organizations/:organizationId/automations/${AUT_ID}`,
        () =>
          HttpResponse.json({
            ...ACTIVE_AUTOMATION,
            draftDefinition: {
              ...ACTIVE_AUTOMATION.draftDefinition,
              steps: ACTIVE_AUTOMATION.draftDefinition.steps.map((step) =>
                step.id === "send_1" ? { ...step, document: initialDoc } : step
              ),
            },
          })
      ),
      http.put(
        `*/api/organizations/:organizationId/automations/${AUT_ID}`,
        async ({ request }) => {
          const parsed = decodeDraft(await request.json());

          savedStep = parsed.definition.steps.find(
            (step) => step.id === "send_1"
          );

          return HttpResponse.json({
            ...ACTIVE_AUTOMATION,
            draftDefinition: parsed.definition,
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
      await screen.findByRole("button", {
        name: /^Send email.*Welcome to Fernhill Coffee/u,
      })
    );
    fireEvent.click(await screen.findByRole("button", { name: "Edit email" }));

    await vi.waitUntil(
      () => document.querySelector<MailquiltEditor>("mailquilt-editor") !== null
    );

    const editor = document.querySelector<MailquiltEditor>("mailquilt-editor");

    if (editor === null) {
      throw new Error("Expected <mailquilt-editor> to mount");
    }

    act(() => {
      editor.apply({
        blockType: "text",
        props: { content: richText("Exported visual headline") },
        rowIndex: 0,
        type: "insertBlockInNewRow",
      });
    });

    const dialog = screen.getByRole("dialog", { name: "Edit email content" });

    const htmlTab = within(dialog).getByRole("tab", { name: "HTML" });
    htmlTab.focus();
    fireEvent.click(htmlTab);

    const htmlArea =
      await within(dialog).findByLabelText<HTMLTextAreaElement>("Email HTML");

    await waitFor(() => {
      expect(htmlArea.value).toContain("Exported visual headline");
      expect(document.activeElement).toBe(htmlArea);
    });

    const textArea =
      within(dialog).getByLabelText<HTMLTextAreaElement>("Plain text");

    expect(textArea.value).toContain("Exported visual headline");

    fireEvent.change(htmlArea, {
      target: { value: "<p>Hand edited after export</p>" },
    });

    const visualTab = within(dialog).getByRole("tab", {
      name: "Visual editor",
    });

    visualTab.focus();
    fireEvent.click(visualTab);

    const warning = await within(dialog).findByRole("alertdialog");

    expect(warning.textContent).toContain("HTML edits");

    fireEvent.click(
      within(warning).getByRole("button", { name: "Stay in HTML" })
    );

    await waitFor(() => {
      expect(document.activeElement).toBe(visualTab);
    });

    fireEvent.click(
      within(dialog).getByRole("button", { name: "Apply content" })
    );

    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    await screen.findByText("Saved automation draft");

    expect(savedStep).toMatchObject({
      document: null,
      html: "<p>Hand edited after export</p>",
      id: "send_1",
      kind: "send",
    });
  });

  it("warns before discarding cleared HTML and shows the detach notice when editing raw HTML", async () => {
    const initialDoc = createEmail();

    server.use(
      http.get(
        `*/api/organizations/:organizationId/automations/${AUT_ID}`,
        () =>
          HttpResponse.json({
            ...ACTIVE_AUTOMATION,
            draftDefinition: {
              ...ACTIVE_AUTOMATION.draftDefinition,
              steps: ACTIVE_AUTOMATION.draftDefinition.steps.map((step) =>
                step.id === "send_1" ? { ...step, document: initialDoc } : step
              ),
            },
          })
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
      await screen.findByRole("button", {
        name: /^Send email.*Welcome to Fernhill Coffee/u,
      })
    );
    fireEvent.click(await screen.findByRole("button", { name: "Edit email" }));

    await vi.waitUntil(
      () => document.querySelector<MailquiltEditor>("mailquilt-editor") !== null
    );

    const dialog = screen.getByRole("dialog", { name: "Edit email content" });

    fireEvent.click(within(dialog).getByRole("tab", { name: "HTML" }));

    const htmlArea =
      await within(dialog).findByLabelText<HTMLTextAreaElement>("Email HTML");

    fireEvent.change(htmlArea, { target: { value: "" } });

    expect(
      within(dialog).getByText(
        "Applying raw HTML edits detaches the visual design and saves this step as HTML-only."
      )
    ).toBeTruthy();

    const visualTab = within(dialog).getByRole("tab", {
      name: "Visual editor",
    });

    visualTab.focus();
    fireEvent.click(visualTab);

    const clearedWarning = await within(dialog).findByRole("alertdialog");

    expect(clearedWarning.textContent).toContain("HTML edits");

    fireEvent.click(
      within(clearedWarning).getByRole("button", { name: "Discard HTML edits" })
    );

    await waitFor(() => {
      expect(document.activeElement).toBe(visualTab);
      expect(visualTab.getAttribute("aria-selected")).toBe("true");
    });
  });

  it("preserves the visual document on plain-text-only HTML edits and rejects combined content over 60 KB", async () => {
    const initialDoc = createEmail({
      settings: { preheader: "z".repeat(25_000) },
    });

    let savedStep:
      | (typeof AutomationDraftSchema.Type)["definition"]["steps"][number]
      | undefined;

    server.use(
      ...commonHandlers(),
      http.get(
        `*/api/organizations/:organizationId/automations/${AUT_ID}`,
        () =>
          HttpResponse.json({
            ...ACTIVE_AUTOMATION,
            draftDefinition: {
              ...ACTIVE_AUTOMATION.draftDefinition,
              steps: ACTIVE_AUTOMATION.draftDefinition.steps.map((step) =>
                step.id === "send_1" ? { ...step, document: initialDoc } : step
              ),
            },
          })
      ),
      http.put(
        `*/api/organizations/:organizationId/automations/${AUT_ID}`,
        async ({ request }) => {
          const parsed = decodeDraft(await request.json());

          savedStep = parsed.definition.steps.find(
            (step) => step.id === "send_1"
          );

          return HttpResponse.json({
            ...ACTIVE_AUTOMATION,
            draftDefinition: parsed.definition,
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
      await screen.findByRole("button", {
        name: /^Send email.*Welcome to Fernhill Coffee/u,
      })
    );
    fireEvent.click(await screen.findByRole("button", { name: "Edit email" }));

    await vi.waitUntil(
      () => document.querySelector<MailquiltEditor>("mailquilt-editor") !== null
    );

    const dialog = screen.getByRole("dialog", { name: "Edit email content" });

    fireEvent.click(within(dialog).getByRole("tab", { name: "HTML" }));

    const textArea =
      await within(dialog).findByLabelText<HTMLTextAreaElement>("Plain text");

    expect(within(dialog).getByText(/KB of 60 KB combined/u)).toBeTruthy();

    fireEvent.change(textArea, {
      target: { value: "t".repeat(12_000) },
    });

    fireEvent.click(
      within(dialog).getByRole("button", { name: "Apply content" })
    );

    await expect(within(dialog).findByRole("alert")).resolves.toHaveProperty(
      "textContent",
      expect.stringContaining(
        "60 KB limit (document, HTML, and plain text combined)"
      )
    );

    fireEvent.change(textArea, {
      target: { value: "Custom plain text override" },
    });

    expect(
      within(dialog).queryByText(
        "Applying raw HTML edits detaches the visual design and saves this step as HTML-only."
      )
    ).toBeNull();

    const visualTab = within(dialog).getByRole("tab", {
      name: "Visual editor",
    });

    visualTab.focus();
    fireEvent.click(visualTab);
    fireEvent.click(
      within(await within(dialog).findByRole("alertdialog")).getByRole(
        "button",
        { name: "Stay in HTML" }
      )
    );

    await waitFor(() => {
      expect(document.activeElement).toBe(visualTab);
    });

    fireEvent.click(
      within(dialog).getByRole("button", { name: "Apply content" })
    );

    await waitFor(() => {
      expect(
        screen.queryByRole("dialog", { name: "Edit email content" })
      ).toBeNull();
    });

    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    await screen.findByText("Saved automation draft");

    expect(savedStep).toMatchObject({
      document: expect.objectContaining({
        settings: expect.objectContaining({
          plainText: "Custom plain text override",
        }),
      }),
      kind: "send",
      text: "Custom plain text override",
    });
  });

  it("keeps mode tabs focusable during export and handles Visual-mode Tab and Escape focus flow", async () => {
    const initialDoc = createEmail();

    server.use(
      ...commonHandlers(),
      http.get(
        `*/api/organizations/:organizationId/automations/${AUT_ID}`,
        () =>
          HttpResponse.json({
            ...ACTIVE_AUTOMATION,
            draftDefinition: {
              ...ACTIVE_AUTOMATION.draftDefinition,
              steps: ACTIVE_AUTOMATION.draftDefinition.steps.map((step) =>
                step.id === "send_1" ? { ...step, document: initialDoc } : step
              ),
            },
          })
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
      await screen.findByRole("button", {
        name: /^Send email.*Welcome to Fernhill Coffee/u,
      })
    );
    fireEvent.click(await screen.findByRole("button", { name: "Edit email" }));

    await vi.waitUntil(
      () => document.querySelector<MailquiltEditor>("mailquilt-editor") !== null
    );

    const dialog = screen.getByRole("dialog", { name: "Edit email content" });
    const htmlTab = within(dialog).getByRole("tab", { name: "HTML" });

    const visualTab = within(dialog).getByRole("tab", {
      name: "Visual editor",
    });

    const closeButton = within(dialog).getByRole("button", {
      name: "Close email editor",
    });

    closeButton.focus();

    const tabFromClose = new KeyboardEvent("keydown", {
      bubbles: true,
      cancelable: true,
      key: "Tab",
    });

    window.dispatchEvent(tabFromClose);
    expect(tabFromClose.defaultPrevented).toBeFalsy();

    document.body.focus();

    const tabFromOutside = new KeyboardEvent("keydown", {
      bubbles: true,
      cancelable: true,
      key: "Tab",
    });

    window.dispatchEvent(tabFromOutside);
    expect({
      active: document.activeElement,
      prevented: tabFromOutside.defaultPrevented,
    }).toStrictEqual({
      active: visualTab,
      prevented: true,
    });

    const shiftTabFromVisual = new KeyboardEvent("keydown", {
      bubbles: true,
      cancelable: true,
      key: "Tab",
      shiftKey: true,
    });

    visualTab.focus();
    window.dispatchEvent(shiftTabFromVisual);
    expect(document.activeElement).not.toBe(htmlTab);

    const canceledEscape = new KeyboardEvent("keydown", {
      bubbles: true,
      cancelable: true,
      key: "Escape",
    });

    canceledEscape.preventDefault();
    window.dispatchEvent(canceledEscape);
    expect(
      screen.queryByRole("dialog", { name: "Edit email content" })
    ).not.toBeNull();

    htmlTab.focus();
    fireEvent.click(htmlTab);

    expect({
      active: document.activeElement,
      busy: htmlTab.getAttribute("aria-busy"),
      disabled: htmlTab.hasAttribute("disabled"),
      tabAriaDisabled: htmlTab.getAttribute("aria-disabled"),
    }).toStrictEqual({
      active: htmlTab,
      busy: "true",
      disabled: false,
      tabAriaDisabled: "true",
    });

    const htmlArea =
      await within(dialog).findByLabelText<HTMLTextAreaElement>("Email HTML");

    await waitFor(() => {
      expect(document.activeElement).toBe(htmlArea);
    });
  });

  it("opens Edit email in Visual editor after copying a visual template", async () => {
    const visualDoc = createEmail({
      settings: { preheader: "Template visual preheader" },
    });

    const visualTemplate = {
      ...TEMPLATE_WELCOME,
      document: visualDoc,
      format: "visual",
      id: "tpl_01h455vb4pex5vsknk084sn09r",
      name: "Visual welcome template",
    };

    server.use(
      http.get(
        `*/api/organizations/:organizationId/automations/${AUT_ID}`,
        () => HttpResponse.json(ACTIVE_AUTOMATION)
      ),
      http.get("*/api/organizations/:organizationId/templates", () =>
        HttpResponse.json({
          next: null,
          previous: null,
          start: 0,
          templates: [visualTemplate],
          total: 1,
        })
      ),
      http.get(
        `*/api/organizations/:organizationId/templates/${visualTemplate.id}`,
        () => HttpResponse.json(visualTemplate)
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
      await screen.findByRole("button", {
        name: /^Send email.*Welcome to Fernhill Coffee/u,
      })
    );

    const inspector = await screen.findByRole("complementary", {
      name: "Send email step inspector",
    });

    fireEvent.click(
      within(inspector).getByRole("button", { name: "Copy template" })
    );
    fireEvent.click(
      await screen.findByRole("button", { name: /Visual welcome template/u })
    );

    await waitFor(() => {
      expect(
        within(inspector).getByText("Copied from Visual welcome template")
      ).toBeTruthy();
    });

    fireEvent.click(
      within(inspector).getByRole("button", { name: "Edit email" })
    );

    const dialog = await screen.findByRole("dialog", {
      name: "Edit email content",
    });

    expect(
      within(dialog)
        .getByRole("tab", { name: "Visual editor" })
        .getAttribute("aria-selected")
    ).toBe("true");

    await vi.waitUntil(() => {
      const mounted =
        document.querySelector<MailquiltEditor>("mailquilt-editor");

      return JSON.stringify(mounted?.value ?? {}).includes(
        "Template visual preheader"
      );
    });
  });

  it("warns before switching HTML to Visual editor when custom HTML exists without a document", async () => {
    server.use(
      http.get(
        `*/api/organizations/:organizationId/automations/${AUT_ID}`,
        () => HttpResponse.json(ACTIVE_AUTOMATION)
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
      await screen.findByRole("button", {
        name: /^Send email.*Welcome to Fernhill Coffee/u,
      })
    );
    fireEvent.click(await screen.findByRole("button", { name: "Edit email" }));

    const dialog = await screen.findByRole("dialog", {
      name: "Edit email content",
    });

    const visualTab = within(dialog).getByRole("tab", {
      name: "Visual editor",
    });

    visualTab.focus();
    fireEvent.click(visualTab);

    const warning = await within(dialog).findByRole("alertdialog");
    expect(warning.textContent).toContain("custom HTML");

    fireEvent.click(
      within(warning).getByRole("button", { name: "Stay in HTML" })
    );

    await waitFor(() => {
      expect(document.activeElement).toBe(visualTab);
    });

    expect(
      within(dialog)
        .getByRole("tab", { name: "HTML" })
        .getAttribute("aria-selected")
    ).toBe("true");
    expect(
      within(dialog).getByLabelText<HTMLTextAreaElement>("Email HTML").value
    ).toBe("<p>Welcome!</p>");

    visualTab.focus();
    fireEvent.click(visualTab);
    fireEvent.click(
      within(await within(dialog).findByRole("alertdialog")).getByRole(
        "button",
        { name: "Switch to visual editor" }
      )
    );

    await waitFor(() => {
      expect(document.activeElement).toBe(visualTab);
    });

    expect(visualTab.getAttribute("aria-selected")).toBe("true");

    await vi.waitUntil(
      () => document.querySelector<MailquiltEditor>("mailquilt-editor") !== null
    );
  });

  it("warns before closing Edit email dialog with unapplied edits via Escape, backdrop, Cancel, or Close button", async () => {
    server.use(
      http.get(
        `*/api/organizations/:organizationId/automations/${AUT_ID}`,
        () => HttpResponse.json(ACTIVE_AUTOMATION)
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
      await screen.findByRole("button", {
        name: /^Send email.*Welcome to Fernhill Coffee/u,
      })
    );
    fireEvent.click(await screen.findByRole("button", { name: "Edit email" }));

    const cleanDialog = await screen.findByRole("dialog", {
      name: "Edit email content",
    });

    fireEvent.click(
      within(cleanDialog).getByRole("button", { name: "Cancel" })
    );
    await waitFor(() => {
      expect(
        screen.queryByRole("dialog", { name: "Edit email content" })
      ).toBeNull();
    });

    fireEvent.click(screen.getByRole("button", { name: "Edit email" }));

    const dialog = await screen.findByRole("dialog", {
      name: "Edit email content",
    });

    const htmlArea =
      within(dialog).getByLabelText<HTMLTextAreaElement>("Email HTML");

    fireEvent.change(htmlArea, {
      target: { value: "<p>Unapplied draft change</p>" },
    });

    htmlArea.focus();
    fireEvent.keyDown(window, { key: "Escape" });
    let confirm = await within(dialog).findByRole("alertdialog");
    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => {
      expect(within(dialog).queryByRole("alertdialog")).toBeNull();
      expect(document.activeElement).toBe(htmlArea);
    });
    expect(htmlArea.value).toBe("<p>Unapplied draft change</p>");

    const backdrop = dialog.querySelector("[data-editor-backdrop]");

    if (backdrop === null) {
      throw new Error("Expected editor backdrop element");
    }

    const closeButton = within(dialog).getByRole("button", {
      name: "Close email editor",
    });

    document.body.focus();
    fireEvent.click(backdrop);
    confirm = await within(dialog).findByRole("alertdialog");
    fireEvent.click(
      within(confirm).getByRole("button", { name: "Keep editing" })
    );
    await waitFor(() => {
      expect(within(dialog).queryByRole("alertdialog")).toBeNull();
      expect(document.activeElement).toBe(closeButton);
    });

    closeButton.focus();
    fireEvent.click(closeButton);
    confirm = await within(dialog).findByRole("alertdialog");
    fireEvent.click(
      within(confirm).getByRole("button", { name: "Keep editing" })
    );
    await waitFor(() => {
      expect(document.activeElement).toBe(closeButton);
    });

    const cancelButton = within(dialog).getByRole("button", { name: "Cancel" });
    cancelButton.focus();
    fireEvent.click(cancelButton);
    confirm = await within(dialog).findByRole("alertdialog");
    fireEvent.click(
      within(confirm).getByRole("button", { name: "Discard changes" })
    );

    await waitFor(() => {
      expect(
        screen.queryByRole("dialog", { name: "Edit email content" })
      ).toBeNull();
    });

    fireEvent.click(screen.getByRole("button", { name: "Edit email" }));

    const reopenedHtml =
      await screen.findByLabelText<HTMLTextAreaElement>("Email HTML");

    expect(reopenedHtml.value).toBe("<p>Welcome!</p>");
  });

  it("restores focus when closing Send test and Copy template dialogs and renders repeated sends in output", async () => {
    let sendCount = 0;

    const warnSpy = vi.spyOn(console, "warn");

    try {
      server.use(
        ...commonHandlers(),
        http.get(
          `*/api/organizations/:organizationId/automations/${AUT_ID}`,
          () => HttpResponse.json(ACTIVE_AUTOMATION)
        ),
        http.post(
          `*/api/organizations/:organizationId/automations/${AUT_ID}/test-send`,
          () => {
            sendCount += 1;

            return HttpResponse.json({ messageId: `msg_test_${sendCount}` });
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
        await screen.findByRole("button", {
          name: /^Send email.*Welcome to Fernhill Coffee/u,
        })
      );

      const inspector = await screen.findByRole("complementary", {
        name: "Send email step inspector",
      });

      const copyTemplateBtn = within(inspector).getByRole("button", {
        name: "Copy template",
      });

      copyTemplateBtn.focus();
      fireEvent.click(copyTemplateBtn);

      const templateDialog = await screen.findByRole("dialog", {
        name: "Copy from template",
      });

      fireEvent.click(
        within(templateDialog).getByRole("button", { name: "Close" })
      );

      await waitFor(() => {
        expect(
          screen.queryByRole("dialog", { name: "Copy from template" })
        ).toBeNull();
        expect(document.activeElement).toBe(copyTemplateBtn);
      });

      const sendTestBtn = within(inspector).getByRole("button", {
        name: "Send test",
      });

      sendTestBtn.focus();
      fireEvent.click(sendTestBtn);

      const testDialog = await screen.findByRole("dialog", {
        name: "Send a test email",
      });

      fireEvent.click(
        within(testDialog).getByRole("button", { name: "Send test" })
      );

      const firstMessage = await within(testDialog).findByText(/msg_test_1/u);
      const firstStatus = firstMessage.closest("output");

      const firstOutcome = {
        tagName: firstStatus?.tagName ?? null,
        text: firstStatus?.textContent ?? null,
      };

      const recipientInput =
        within(testDialog).getByLabelText("Recipient email");

      fireEvent.change(recipientInput, {
        target: { value: "second@example.com" },
      });

      const clearedAfterEdit = within(testDialog).queryByRole("status");

      fireEvent.click(
        within(testDialog).getByRole("button", { name: "Send test" })
      );

      const secondMessage = await within(testDialog).findByText(/msg_test_2/u);
      const secondStatus = secondMessage.closest("output");

      fireEvent.click(within(testDialog).getByRole("button", { name: "Done" }));

      await waitFor(() => {
        expect(
          screen.queryByRole("dialog", { name: "Send a test email" })
        ).toBeNull();
        expect(document.activeElement).toBe(sendTestBtn);
      });

      const labelWarnings = warnSpy.mock.calls
        .map((args) => args.map(String).join(" "))
        .filter((line) => /accessible|label/iu.test(line));

      expect({
        clearedAfterEdit,
        firstTag: firstOutcome.tagName,
        firstText: firstOutcome.text?.includes("msg_test_1"),
        labelWarnings,
        secondTag: secondStatus?.tagName ?? null,
        secondText: secondStatus?.textContent?.includes("msg_test_2") ?? false,
      }).toStrictEqual({
        clearedAfterEdit: null,
        firstTag: "OUTPUT",
        firstText: true,
        labelWarnings: [],
        secondTag: "OUTPUT",
        secondText: true,
      });
    } finally {
      warnSpy.mockRestore();
    }
  });

  it("moves focus to the enabled sibling reorder button when moving a step to a boundary", async () => {
    server.use(
      http.get(
        `*/api/organizations/:organizationId/automations/${AUT_ID}`,
        () => HttpResponse.json(ACTIVE_AUTOMATION)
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
      await screen.findByRole("button", { name: /^Wait.*3 days/u })
    );

    const inspector = await screen.findByRole("complementary", {
      name: "Wait step inspector",
    });

    const moveUp = within(inspector).getByRole("button", {
      name: "Move step up",
    });

    const moveDown = within(inspector).getByRole("button", {
      name: "Move step down",
    });

    moveUp.focus();
    fireEvent.click(moveUp);

    await waitFor(() => {
      expect(moveUp.hasAttribute("disabled")).toBeTruthy();
      expect(document.activeElement).toBe(moveDown);
    });
  });

  it("toggles between Draft and read-only Live versions and labels live step counts while editing a draft", async () => {
    const automationWithDraftChanges: MockAutomation = {
      ...ACTIVE_AUTOMATION,
      draftDefinition: {
        ...ACTIVE_AUTOMATION.draftDefinition,
        steps: ACTIVE_AUTOMATION.draftDefinition.steps.map((step) =>
          step.id === "send_1"
            ? { ...step, subject: "Updated draft welcome subject" }
            : step
        ),
        trigger: DRAFT_AUTOMATION.draftDefinition.trigger,
      },
      status: "active",
    };

    server.use(
      http.get(
        `*/api/organizations/:organizationId/automations/${AUT_ID}`,
        () => HttpResponse.json(automationWithDraftChanges)
      ),
      http.get(
        `*/api/organizations/:organizationId/automations/${AUT_ID}/step-counts`,
        () =>
          HttpResponse.json([
            {
              automationId: AUT_ID,
              entered: 1248,
              exited: 8,
              failed: 0,
              sent: 1240,
              stepId: "send_1",
              versionId: "auv_01h455vb4pex5vsknk084sn02q",
              waiting: 0,
            },
          ])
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

    const draftSendCard = await screen.findByRole("button", {
      name: /^Send email.*Updated draft welcome subject/u,
    });

    await waitFor(() => {
      expect(within(draftSendCard).getByText("v2:")).toBeTruthy();
      expect(within(draftSendCard).getByText("1,248")).toBeTruthy();
    });

    fireEvent.click(draftSendCard);
    await screen.findByRole("complementary", {
      name: "Send email step inspector",
    });

    fireEvent.click(screen.getByRole("tab", { name: "Live (v2)" }));

    const liveSendCard = await screen.findByRole("button", {
      name: /^Send email.*Welcome to Fernhill Coffee/u,
    });

    expect({
      addButtons: screen.queryAllByRole("button", { name: /^Add step/u })
        .length,
      backToDraftVisible:
        screen.queryByRole("button", { name: "Back to draft" }) !== null,
      discardVisible:
        screen.queryByRole("button", { name: "Discard draft" }) !== null,
      inspectorOpen: screen.queryByRole("complementary") !== null,
      liveBannerVisible:
        screen.queryByText(
          "Viewing live version v2 (read-only). New contacts follow these steps."
        ) !== null,
      readonlySeams: document.querySelectorAll(
        '.mq-seam-line[data-readonly="true"]'
      ).length,
    }).toStrictEqual({
      addButtons: 0,
      backToDraftVisible: true,
      discardVisible: false,
      inspectorOpen: false,
      liveBannerVisible: true,
      readonlySeams: 5,
    });

    fireEvent.click(liveSendCard);

    const liveInspector = await screen.findByRole("complementary", {
      name: "Send email step inspector",
    });

    expect({
      deleteVisible:
        within(liveInspector).queryByRole("button", { name: "Delete step" }) !==
        null,
      moveDownVisible:
        within(liveInspector).queryByRole("button", {
          name: "Move step down",
        }) !== null,
      moveUpVisible:
        within(liveInspector).queryByRole("button", {
          name: "Move step up",
        }) !== null,
    }).toStrictEqual({
      deleteVisible: false,
      moveDownVisible: false,
      moveUpVisible: false,
    });

    fireEvent.click(screen.getByRole("button", { name: "Back to draft" }));

    const backToDraftSendCard = await screen.findByRole("button", {
      name: /^Send email.*Updated draft welcome subject/u,
    });

    const draftTab = screen.getByRole("tab", { name: "Draft (v3)" });

    expect({
      addButtonsPresent:
        screen.queryAllByRole("button", { name: /^Add step/u }).length > 0,
      cardPresent: backToDraftSendCard !== null,
      discardVisible:
        screen.queryByRole("button", { name: "Discard draft" }) !== null,
      draftTabFocused: document.activeElement === draftTab,
      inspectorClosed: screen.queryByRole("complementary") === null,
    }).toStrictEqual({
      addButtonsPresent: true,
      cardPresent: true,
      discardVisible: true,
      draftTabFocused: true,
      inspectorClosed: true,
    });
  });

  it("resets back to editable Draft view automatically after publishing from Live preview", async () => {
    let current: MockAutomation = {
      ...ACTIVE_AUTOMATION,
      draftDefinition: {
        ...ACTIVE_AUTOMATION.draftDefinition,
        steps: ACTIVE_AUTOMATION.draftDefinition.steps.map((step) =>
          step.id === "send_1"
            ? { ...step, subject: "Updated draft welcome subject" }
            : step
        ),
        trigger: DRAFT_AUTOMATION.draftDefinition.trigger,
      },
      status: "active",
    };

    server.use(
      http.get(
        `*/api/organizations/:organizationId/automations/${AUT_ID}`,
        () => HttpResponse.json(current)
      ),
      http.post(
        `*/api/organizations/:organizationId/automations/${AUT_ID}/publish`,
        () => {
          current = {
            ...current,
            publishedVersion: {
              automationId: AUT_ID,
              createdAt: "2026-11-15T10:00:00.000Z",
              ...current.draftDefinition,
              id: "auv_01h455vb4pex5vsknk084sn02z",
              versionNumber: 3,
            },
            publishedVersionId: "auv_01h455vb4pex5vsknk084sn02z",
            status: "active",
          };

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

    fireEvent.click(await screen.findByRole("tab", { name: "Live (v2)" }));

    await screen.findByText(
      "Viewing live version v2 (read-only). New contacts follow these steps."
    );

    fireEvent.click(screen.getByRole("button", { name: "Publish v3" }));

    await screen.findByRole("button", {
      name: /^Send email.*Updated draft welcome subject/u,
    });

    expect({
      addButtonsPresent:
        screen.queryAllByRole("button", { name: /^Add step/u }).length > 0,
      liveBannerHidden:
        screen.queryByText(
          "Viewing live version v2 (read-only). New contacts follow these steps."
        ) === null,
      versionTabsHidden:
        screen.queryByRole("tablist", { name: "Automation version" }) === null,
    }).toStrictEqual({
      addButtonsPresent: true,
      liveBannerHidden: true,
      versionTabsHidden: true,
    });
  });

  it("simulates an automation for an eligible contact and toggles between Draft and Live versions", async () => {
    const contactPriya = {
      addressFlags: [],
      addressVerificationStatus: null,
      addressVerifiedAt: null,
      createdAt: "2026-11-01T09:00:00.000Z",
      email: "priya@fernhillcoffee.com",
      engagement: {
        bounced: 0,
        clicked: 2,
        complained: 0,
        lastClickedAt: null,
        lastOpenedAt: null,
        lastSentAt: null,
        opened: 5,
        sent: 6,
        unsubscribed: 0,
      },
      fields: { first_name: "Priya" },
      id: "cnt_01h455vb4pex5vsknk084sn02q",
      optedOutAt: null,
      subscriptions: [],
      suppression: null,
      tags: [],
    };

    const requestedVersions: string[] = [];

    server.use(
      http.get(
        `*/api/organizations/:organizationId/automations/${AUT_ID}`,
        () => HttpResponse.json(ACTIVE_AUTOMATION)
      ),
      http.get("*/api/organizations/:organizationId/contacts", () =>
        HttpResponse.json({
          contacts: [contactPriya],
          next: null,
          previous: null,
          start: 0,
          total: 1,
        })
      ),
      http.post(
        `*/api/organizations/:organizationId/automations/${AUT_ID}/simulate`,
        async ({ request }) => {
          const body = Schema.decodeUnknownSync(
            Schema.Struct({
              contactId: Schema.String,
              version: Schema.optionalKey(Schema.Literals(["draft", "live"])),
            })
          )(await request.json());

          const version = body.version ?? "draft";
          requestedVersions.push(version);

          return HttpResponse.json({
            contactEmail: contactPriya.email,
            contactId: contactPriya.id,
            eligible: true,
            optedOut: false,
            steps: [
              {
                detail: "Matches trigger Joins list Morning Roast Dispatch",
                kind: "trigger",
                outcome: "enters",
                stepId: null,
                title: "Joins list Morning Roast Dispatch",
              },
              {
                detail:
                  version === "live"
                    ? "Live subject line"
                    : "Draft subject line",
                kind: "send",
                outcome: "would-send",
                stepId: "send_1",
                title:
                  version === "live"
                    ? "Welcome to Fernhill Coffee"
                    : "Updated draft welcome",
              },
              {
                detail: "Pauses for 3 days",
                kind: "wait",
                outcome: "waiting",
                stepId: "wait_1",
                title: "Wait 3 days",
              },
              {
                detail: "Condition has not been met yet",
                kind: "branch",
                outcome: "no-branch",
                stepId: "branch_1",
                title: 'Opened "Welcome to Fernhill Coffee"',
              },
            ],
            stopReason: null,
            suppressedReason: null,
            version,
            versionNumber: version === "live" ? 2 : null,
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

    fireEvent.click(await screen.findByRole("button", { name: "Simulate" }));

    const dialog = await screen.findByRole("dialog", {
      name: "Simulate with a contact",
    });

    expect(
      within(dialog).getByText(/Choose a contact above to trace/u)
    ).toBeTruthy();

    await chooseSelectOption(
      within(dialog).getByRole("combobox", {
        name: /^Contact\b/u,
      }),
      contactPriya.email
    );

    await within(dialog).findByText("Updated draft welcome");

    const draftTrace = within(dialog).getByRole("list");

    expect({
      enters: within(draftTrace).getByText("Enters") !== null,
      noBranch: within(draftTrace).getByText("No branch") !== null,
      readOnlyHeader:
        within(dialog).queryByText(/Read-only trace against/u) !== null,
      statusBlocks: draftTrace.querySelectorAll("li svg").length,
      waiting: within(draftTrace).getByText("Waiting") !== null,
      wouldSend: within(draftTrace).getByText("Would send") !== null,
    }).toStrictEqual({
      enters: true,
      noBranch: true,
      readOnlyHeader: true,
      statusBlocks: 4,
      waiting: true,
      wouldSend: true,
    });

    fireEvent.click(within(dialog).getByRole("tab", { name: "Live (v2)" }));

    await within(dialog).findByText("Welcome to Fernhill Coffee");

    expect(requestedVersions).toStrictEqual(["draft", "live"]);

    fireEvent.click(within(dialog).getByRole("button", { name: "Done" }));

    await waitFor(() => {
      expect(
        screen.queryByRole("dialog", { name: "Simulate with a contact" })
      ).toBeNull();
    });
  });

  it("shows suppression details and stopped outcome in the simulator dialog", async () => {
    const contactSuppressed = {
      addressFlags: [],
      addressVerificationStatus: null,
      addressVerifiedAt: null,
      createdAt: "2026-11-01T09:00:00.000Z",
      email: "bounced@fernhillcoffee.com",
      engagement: {
        bounced: 1,
        clicked: 0,
        complained: 0,
        lastClickedAt: null,
        lastOpenedAt: null,
        lastSentAt: null,
        opened: 0,
        sent: 1,
        unsubscribed: 0,
      },
      fields: {},
      id: "cnt_01h455vb4pex5vsknk084sn02r",
      optedOutAt: null,
      subscriptions: [],
      suppression: {
        createdAt: "2026-11-02T09:00:00.000Z",
        id: "sup_01h455vb4pex5vsknk084sn02q",
        reason: "hard-bounce",
      },
      tags: [],
    };

    server.use(
      http.get(
        `*/api/organizations/:organizationId/automations/${AUT_ID}`,
        () => HttpResponse.json(ACTIVE_AUTOMATION)
      ),
      http.get("*/api/organizations/:organizationId/contacts", () =>
        HttpResponse.json({
          contacts: [contactSuppressed],
          next: null,
          previous: null,
          start: 0,
          total: 1,
        })
      ),
      http.post(
        `*/api/organizations/:organizationId/automations/${AUT_ID}/simulate`,
        () =>
          HttpResponse.json({
            contactEmail: contactSuppressed.email,
            contactId: contactSuppressed.id,
            eligible: false,
            optedOut: false,
            steps: [
              {
                detail: "Contact is suppressed (hard-bounce).",
                kind: "trigger",
                outcome: "stopped",
                stepId: null,
                title: "Joins list Morning Roast Dispatch",
              },
            ],
            stopReason: "Contact is suppressed (hard-bounce).",
            suppressedReason: "hard-bounce",
            version: "draft",
            versionNumber: null,
          })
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

    fireEvent.click(await screen.findByRole("button", { name: "Simulate" }));

    const dialog = await screen.findByRole("dialog", {
      name: "Simulate with a contact",
    });

    await chooseSelectOption(
      within(dialog).getByRole("combobox", {
        name: /^Contact\b/u,
      }),
      contactSuppressed.email
    );

    const stoppedLabel = await within(dialog).findByText("Stopped");

    expect({
      stoppedIsDanger: stoppedLabel.className.includes("text-kumo-danger"),
      suppressionNote:
        within(dialog).queryByText("Suppressed (Hard bounce)") !== null,
    }).toStrictEqual({
      stoppedIsDanger: true,
      suppressionNote: true,
    });
  });

  it("shows failed step counts in the flowchart footer when failed is greater than zero", async () => {
    server.use(
      http.get(
        `*/api/organizations/:organizationId/automations/${AUT_ID}`,
        () => HttpResponse.json(ACTIVE_AUTOMATION)
      ),
      http.get(
        `*/api/organizations/:organizationId/automations/${AUT_ID}/step-counts`,
        () =>
          HttpResponse.json([
            {
              automationId: AUT_ID,
              entered: 120,
              exited: 0,
              failed: 4,
              sent: 116,
              stepId: "send_1",
              versionId: "auv_01h455vb4pex5vsknk084sn02q",
              waiting: 0,
            },
          ])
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

    const sendCard = await screen.findByRole("button", {
      name: /^Send email.*Welcome to Fernhill Coffee/u,
    });

    const failedCount = await within(sendCard).findByText("4 failed");

    expect(failedCount.className).toContain("text-kumo-danger");
  });

  it("marks step-picker menu wrappers as presentation and closes the desktop popover on Tab", async () => {
    server.use(
      http.get(
        `*/api/organizations/:organizationId/automations/${AUT_ID}`,
        () => HttpResponse.json(DRAFT_AUTOMATION)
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

    const trigger = await screen.findByRole("button", { name: "Add step" });
    fireEvent.click(trigger);

    const menu = await screen.findByRole("menu", { name: "Add step" });
    const wrappers = [...menu.querySelectorAll(":scope > div")];

    expect(wrappers.length).toBeGreaterThan(0);

    for (const wrapper of wrappers) {
      expect(wrapper.getAttribute("role")).toBe("presentation");
    }

    const firstItem = within(menu).getByRole("menuitem", {
      name: /Send email/u,
    });

    firstItem.focus();
    fireEvent.keyDown(firstItem, { key: "Tab" });

    await expect
      .poll(() => screen.queryByRole("menu", { name: "Add step" }))
      .toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it("keeps Tab and Escape inside UnsavedChangesDialog when StepInspector is open on mobile", async () => {
    window.happyDOM?.setViewport({ height: 844, width: 390 });

    server.use(
      http.get(
        `*/api/organizations/:organizationId/automations/${AUT_ID}`,
        () => HttpResponse.json(ACTIVE_AUTOMATION)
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
      await screen.findByRole("button", {
        name: /^Send email.*Welcome to Fernhill Coffee/u,
      })
    );

    const inspector = await screen.findByRole("dialog", {
      name: "Send email step inspector",
    });

    const subjectInput = within(inspector).getByLabelText("Subject");
    fireEvent.change(subjectInput, { target: { value: "Edited subject" } });

    act(() => {
      requestLeaveWithUnsavedChanges(() => {});
    });

    const leaveDialog = await screen.findByRole("alertdialog", {
      name: "Leave without saving?",
    });

    const stayButton = within(leaveDialog).getByRole("button", {
      name: "Stay",
    });

    stayButton.focus();

    const tabEvent = new KeyboardEvent("keydown", {
      bubbles: true,
      cancelable: true,
      key: "Tab",
    });

    window.dispatchEvent(tabEvent);
    expect(tabEvent.defaultPrevented).toBeFalsy();
    expect(leaveDialog.contains(document.activeElement)).toBeTruthy();

    const escapeEvent = new KeyboardEvent("keydown", {
      bubbles: true,
      cancelable: true,
      key: "Escape",
    });

    window.dispatchEvent(escapeEvent);
    expect(escapeEvent.defaultPrevented).toBeFalsy();
    expect(
      document.querySelector('[aria-label="Send email step inspector"]')
    ).not.toBeNull();
  });

  it("does not steal Tab from an open portaled popup inside the mobile StepInspector", async () => {
    window.happyDOM?.setViewport({ height: 844, width: 390 });

    server.use(
      http.get(
        `*/api/organizations/:organizationId/automations/${AUT_ID}`,
        () => HttpResponse.json(ACTIVE_AUTOMATION)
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
      await screen.findByRole("button", {
        name: /^Send email.*Welcome to Fernhill Coffee/u,
      })
    );

    await screen.findByRole("dialog", {
      name: "Send email step inspector",
    });

    const portal = document.createElement("div");
    portal.dataset.popupOpen = "";
    const optionBtn = document.createElement("button");
    optionBtn.type = "button";
    optionBtn.textContent = "Popup item";
    portal.append(optionBtn);
    document.body.append(portal);

    try {
      optionBtn.focus();

      const tabEvent = new KeyboardEvent("keydown", {
        bubbles: true,
        cancelable: true,
        key: "Tab",
      });

      window.dispatchEvent(tabEvent);
      expect(tabEvent.defaultPrevented).toBeFalsy();
      expect(document.activeElement).toBe(optionBtn);
    } finally {
      portal.remove();
    }
  });

  it("clears pending Runs navigation on Keep editing and avoids stealing focus when discarding invalid edits to switch tabs", async () => {
    const StatefulDetail = () => {
      const [search, setSearch] = useState<AutomationDetailSearch>({});

      return (
        <AutomationDetailPage
          automationId={AUT_ID}
          onSearchChange={setSearch}
          organization={organization}
          search={search}
        />
      );
    };

    server.use(
      http.get(
        `*/api/organizations/:organizationId/automations/${AUT_ID}`,
        () => HttpResponse.json(ACTIVE_AUTOMATION)
      ),
      ...commonHandlers()
    );

    renderWithOrganizations(<StatefulDetail />);

    const sendCard = await screen.findByRole("button", {
      name: /^Send email.*Welcome to Fernhill Coffee/u,
    });

    fireEvent.click(sendCard);
    const subjectInput = await screen.findByLabelText("Subject");
    fireEvent.change(subjectInput, { target: { value: "" } });

    const runsTab = screen.getByRole("tab", { name: /^Runs/u });
    fireEvent.click(runsTab);

    fireEvent.click(
      await screen.findByRole("button", { name: "Keep editing" })
    );
    fireEvent.change(subjectInput, { target: { value: "Fixed subject" } });
    fireEvent.click(screen.getByRole("button", { name: "Done" }));

    await waitFor(() => {
      expect(
        screen.queryByRole("complementary", {
          name: "Send email step inspector",
        })
      ).toBeNull();
    });
    expect(runsTab.getAttribute("aria-selected")).toBe("false");

    fireEvent.click(
      screen.getByRole("button", { name: /^Send email.*Fixed subject/u })
    );
    fireEvent.change(await screen.findByLabelText("Subject"), {
      target: { value: "" },
    });
    fireEvent.click(runsTab);
    fireEvent.click(
      await screen.findByRole("button", { name: "Discard invalid edit" })
    );

    await waitFor(() => {
      expect(runsTab.getAttribute("aria-selected")).toBe("true");
    });
    expect(document.activeElement).not.toBe(sendCard);
  });

  it("reconciles clean drafts on background refetch, preserves dirty edits, and resets on archive transition", async () => {
    let currentAutomation = { ...ACTIVE_AUTOMATION };

    const RefetchHarness = () => {
      const queryClient = useQueryClient();

      return (
        <>
          <button
            onClick={() => {
              void queryClient.invalidateQueries({
                queryKey: [
                  "organizations",
                  organization.id,
                  "automations",
                  "one",
                  AUT_ID,
                ],
              });
            }}
            type="button"
          >
            Trigger refetch
          </button>
          <AutomationDetailPage
            automationId={AUT_ID}
            onSearchChange={() => {}}
            organization={organization}
            search={{}}
          />
        </>
      );
    };

    server.use(
      http.get(
        `*/api/organizations/:organizationId/automations/${AUT_ID}`,
        () => HttpResponse.json(currentAutomation)
      ),
      ...commonHandlers()
    );

    renderWithOrganizations(<RefetchHarness />);

    await screen.findByRole("heading", { name: "New contact welcome" });

    currentAutomation = {
      ...ACTIVE_AUTOMATION,
      name: "New contact welcome Renamed",
    };
    fireEvent.click(screen.getByRole("button", { name: "Trigger refetch" }));

    await screen.findByRole("heading", { name: "New contact welcome Renamed" });

    fireEvent.click(
      screen.getByRole("button", {
        name: /^Send email.*Welcome to Fernhill Coffee/u,
      })
    );
    fireEvent.change(await screen.findByLabelText("Subject"), {
      target: { value: "Dirty subject" },
    });

    currentAutomation = {
      ...ACTIVE_AUTOMATION,
      name: "Another Server Name",
    };
    fireEvent.click(screen.getByRole("button", { name: "Trigger refetch" }));

    await waitFor(() => {
      expect(screen.getByLabelText("Subject")).toHaveProperty(
        "value",
        "Dirty subject"
      );
    });

    currentAutomation = {
      ...ACTIVE_AUTOMATION,
      name: "Archived Welcome",
      status: "archived",
    };
    fireEvent.click(screen.getByRole("button", { name: "Trigger refetch" }));

    await screen.findByRole("heading", { name: "Archived Welcome" });
    expect(screen.queryByRole("button", { name: "Save draft" })).toBeNull();
  });

  it("switches back to Flow when clicking a step validation issue from the Runs tab", async () => {
    const invalidAutomation = {
      ...ACTIVE_AUTOMATION,
      draftDefinition: {
        ...ACTIVE_AUTOMATION.draftDefinition,
        steps: ACTIVE_AUTOMATION.draftDefinition.steps.map((step) =>
          step.id === "send_1"
            ? { ...step, fromEmail: "hello@unverified.example" }
            : step
        ),
      },
    };

    const StatefulDetail = () => {
      const [search, setSearch] = useState<AutomationDetailSearch>({});

      return (
        <AutomationDetailPage
          automationId={AUT_ID}
          onSearchChange={setSearch}
          organization={organization}
          search={search}
        />
      );
    };

    server.use(
      http.get(
        `*/api/organizations/:organizationId/automations/${AUT_ID}`,
        () => HttpResponse.json(invalidAutomation)
      ),
      ...commonHandlers()
    );

    renderWithOrganizations(<StatefulDetail />);

    fireEvent.click(await screen.findByRole("button", { name: "Publish v3" }));

    const alert = await screen.findByRole("alert");

    const issueButton = within(alert).getByRole("button", {
      name: /unverified\.example/u,
    });

    const runsTab = screen.getByRole("tab", { name: /^Runs/u });
    fireEvent.click(runsTab);
    expect(runsTab.getAttribute("aria-selected")).toBe("true");

    fireEvent.click(issueButton);

    await screen.findByRole("complementary", {
      name: "Send email step inspector",
    });
    expect(runsTab.getAttribute("aria-selected")).toBe("false");
  });

  it("invalidates pending step-deletion Undo toast when changing the automation provider connection", async () => {
    const secondConnection = {
      ...CONNECTION_SES,
      defaultForCampaigns: false,
      id: "pcn_01h455vb4pex5vsknk084sn02r",
      name: "Secondary SES",
    };

    server.use(
      http.get(
        `*/api/organizations/:organizationId/automations/${AUT_ID}`,
        () => HttpResponse.json(ACTIVE_AUTOMATION)
      ),
      http.get("*/api/organizations/:organizationId/provider-connections", () =>
        HttpResponse.json([CONNECTION_SES, secondConnection])
      ),
      ...commonHandlers().filter(
        (handler) => !String(handler.info.path).includes("provider-connections")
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
      await screen.findByRole("button", { name: /^Wait.*Wait 3 days/u })
    );
    fireEvent.click(await screen.findByRole("button", { name: "Delete step" }));
    await screen.findByRole("button", { name: "Undo" });

    fireEvent.click(screen.getByRole("button", { name: /Joins list:/u }));

    const triggerInspector = await screen.findByRole("complementary", {
      name: "Trigger inspector",
    });

    const providerSelect = within(triggerInspector).getByRole("combobox", {
      name: "Default provider connection",
    });

    await chooseSelectOption(providerSelect, "Secondary SES");

    await waitFor(() => {
      expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
    });
  });

  it("surfaces supporting query failures with retry on AutomationDetailPage instead of substituting empty arrays", async () => {
    let failTags = true;

    server.use(
      http.get(
        `*/api/organizations/:organizationId/automations/${AUT_ID}`,
        () => HttpResponse.json(ACTIVE_AUTOMATION)
      ),
      http.get("*/api/organizations/:organizationId/tags", () =>
        failTags
          ? HttpResponse.json({ message: "Database down" }, { status: 500 })
          : HttpResponse.json([TAG_ENGAGED])
      ),
      ...commonHandlers().filter(
        (handler) => !String(handler.info.path).endsWith("/tags")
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

    await screen.findByText("This automation didn’t load");
    expect(
      screen.getByText(
        "Mailquilt couldn’t load tags needed to open this automation. Check your connection, then try again.",
        { selector: "p:not(.sr-only)" }
      )
    ).toBeTruthy();

    failTags = false;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));

    await screen.findByRole("heading", { name: "New contact welcome" });
  });

  it("sends the unsaved draftProviderConnectionId from SendStepTestDialog when step inherits default", async () => {
    const secondConnection = {
      ...CONNECTION_SES,
      defaultForCampaigns: false,
      id: "pcn_01h455vb4pex5vsknk084sn02r",
      name: "Secondary SES",
    };

    let sentConnectionId: string | null | undefined;

    server.use(
      http.get(
        `*/api/organizations/:organizationId/automations/${AUT_ID}`,
        () => HttpResponse.json(ACTIVE_AUTOMATION)
      ),
      http.post(
        `*/api/organizations/:organizationId/automations/${AUT_ID}/test-send`,
        async ({ request }) => {
          // SAFETY: Test MSW handler inspects the JSON payload sent by SendStepTestDialog.
          const body = (await request.json()) as {
            readonly providerConnectionId: string | null;
          };

          sentConnectionId = body.providerConnectionId;

          return HttpResponse.json({ messageId: "msg_test_1" });
        }
      ),
      http.get("*/api/organizations/:organizationId/provider-connections", () =>
        HttpResponse.json([CONNECTION_SES, secondConnection])
      ),
      ...commonHandlers().filter(
        (handler) => !String(handler.info.path).includes("provider-connections")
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
      await screen.findByRole("button", { name: /Joins list:/u })
    );

    const triggerInspector = await screen.findByRole("complementary", {
      name: "Trigger inspector",
    });

    await chooseSelectOption(
      within(triggerInspector).getByRole("combobox", {
        name: "Default provider connection",
      }),
      "Secondary SES"
    );

    fireEvent.click(
      screen.getByRole("button", {
        name: /^Send email.*Welcome to Fernhill Coffee/u,
      })
    );
    fireEvent.click(await screen.findByRole("button", { name: "Send test" }));

    const testDialog = await screen.findByRole("dialog", {
      name: "Send a test email",
    });

    fireEvent.click(
      within(testDialog).getByRole("button", { name: "Send test" })
    );

    await waitFor(() => {
      expect(sentConnectionId).toBe(secondConnection.id);
    });
  });

  it("renders custom step.text in SendStepPreviewDialog plain-text mode", async () => {
    const withCustomText = {
      ...ACTIVE_AUTOMATION,
      draftDefinition: {
        ...ACTIVE_AUTOMATION.draftDefinition,
        steps: ACTIVE_AUTOMATION.draftDefinition.steps.map((step) =>
          step.id === "send_1"
            ? {
                ...step,
                text: "Hello {{ first_name | default: 'there' }} <{{ email }}>",
              }
            : step
        ),
      },
    };

    server.use(
      http.get(
        `*/api/organizations/:organizationId/automations/${AUT_ID}`,
        () => HttpResponse.json(withCustomText)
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
      await screen.findByRole("button", {
        name: /^Send email.*Welcome to Fernhill Coffee/u,
      })
    );
    fireEvent.click(await screen.findByRole("button", { name: "Preview" }));

    const dialog = await screen.findByRole("dialog", { name: "Email preview" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Plain text" }));

    await expect(
      within(dialog).findByText(/Hello there <preview@example\.com>/u)
    ).resolves.toBeTruthy();
  });

  it("rejects NUL characters and overlong plain text in HTML-only Edit email save mode", async () => {
    server.use(
      http.get(
        `*/api/organizations/:organizationId/automations/${AUT_ID}`,
        () => HttpResponse.json(ACTIVE_AUTOMATION)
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
      await screen.findByRole("button", {
        name: /^Send email.*Welcome to Fernhill Coffee/u,
      })
    );
    fireEvent.click(await screen.findByRole("button", { name: "Edit email" }));

    const dialog = await screen.findByRole("dialog", {
      name: "Edit email content",
    });

    const plainTextArea =
      await within(dialog).findByLabelText<HTMLTextAreaElement>("Plain text");

    fireEvent.change(plainTextArea, { target: { value: "Bad\0text" } });
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Apply content" })
    );

    await expect(
      within(dialog).findByText("Plain text cannot contain NUL characters.")
    ).resolves.toBeTruthy();
    expect(plainTextArea.getAttribute("aria-invalid")).toBe("true");

    fireEvent.change(plainTextArea, {
      target: { value: "a".repeat(62_000) },
    });
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Apply content" })
    );

    await expect(
      within(dialog).findByText("Plain text must stay under 60 KB.")
    ).resolves.toBeTruthy();
  });

  it("shows LoadFailed in template picker when loading page 2 fails with placeholder data", async () => {
    const page1Template = {
      ...TEMPLATE_WELCOME,
      id: "tpl_01h455vb4pex5vsknk084sn02q",
      name: "Page 1 Template",
    };

    server.use(
      http.get(
        `*/api/organizations/:organizationId/automations/${AUT_ID}`,
        () => HttpResponse.json(ACTIVE_AUTOMATION)
      ),
      http.get(
        "*/api/organizations/:organizationId/templates",
        ({ request }) => {
          const url = new URL(request.url);

          if (url.searchParams.has("after")) {
            return HttpResponse.json({ message: "Timeout" }, { status: 500 });
          }

          return HttpResponse.json({
            next: page1Template.id,
            previous: null,
            start: 0,
            templates: [page1Template],
            total: 2,
          });
        }
      ),
      ...commonHandlers().filter(
        (handler) => !String(handler.info.path).endsWith("/templates")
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
      await screen.findByRole("button", {
        name: /^Send email.*Welcome to Fernhill Coffee/u,
      })
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "Copy template" })
    );

    const dialog = await screen.findByRole("dialog", {
      name: "Copy from template",
    });

    await within(dialog).findByText("Page 1 Template");
    fireEvent.click(within(dialog).getByRole("button", { name: "Next page" }));

    await within(dialog).findByText("Templates didn’t load");
    expect(
      within(dialog).queryByPlaceholderText("Filter this page")
    ).toBeNull();
  });

  it("preserves numeric-looking string literals and aligns EventPropertyKey validation copy in BranchStepInspector", async () => {
    const eventAutomation = {
      ...ACTIVE_AUTOMATION,
      draftDefinition: {
        entryStepId: "branch_1",
        steps: [
          {
            condition: {
              kind: "event_property",
              operator: "eq",
              propertyKey: "code",
              value: "",
            },
            id: "branch_1",
            kind: "branch",
            noStepId: null,
            yesStepId: null,
          },
        ],
        trigger: {
          eventName: "order_placed",
          kind: "event_recorded",
          reEntry: "once",
        },
      },
    };

    let savedBody: {
      readonly definition: {
        readonly steps: readonly {
          readonly condition: { readonly value: unknown };
        }[];
      };
    } | null = null;

    server.use(
      http.get(
        `*/api/organizations/:organizationId/automations/${AUT_ID}`,
        () => HttpResponse.json(eventAutomation)
      ),
      http.put(
        `*/api/organizations/:organizationId/automations/${AUT_ID}`,
        async ({ request }) => {
          // SAFETY: Test MSW handler parses the saved draft payload from AutomationDetailPage.
          savedBody = (await request.json()) as typeof savedBody;

          return HttpResponse.json({
            ...eventAutomation,
            draftDefinition:
              savedBody?.definition ?? eventAutomation.draftDefinition,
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
      await screen.findByRole("button", { name: /Event code equals/u })
    );

    const inspector = await screen.findByRole("complementary", {
      name: "Branch step inspector",
    });

    const valueInput = within(inspector).getByLabelText("Value");
    fireEvent.change(valueInput, { target: { value: "007" } });
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));

    await waitFor(() => {
      expect(savedBody?.definition.steps[0]?.condition.value).toBe("007");
    });

    const keyInput = within(inspector).getByLabelText("Property name");
    fireEvent.change(keyInput, { target: { value: "__proto__" } });
    await expect(
      within(inspector).findByText("That event property key is reserved.")
    ).resolves.toBeTruthy();

    fireEvent.change(keyInput, { target: { value: "a".repeat(129) } });
    await expect(
      within(inspector).findByText(
        "Event property keys must be at most 128 characters."
      )
    ).resolves.toBeTruthy();
  });

  it("allows publishing when a sending domain is unchecked or previously blocked so the server checks DNS live", async () => {
    let publishCalls = 0;

    server.use(
      http.get(`*/api/organizations/:organizationId/sending-domains`, () =>
        HttpResponse.json([
          {
            ...DOMAIN_READY,
            check: null,
          },
        ])
      ),
      http.get(
        `*/api/organizations/:organizationId/automations/${AUT_ID}`,
        () =>
          HttpResponse.json({
            ...ACTIVE_AUTOMATION,
            draftDefinition: {
              ...ACTIVE_AUTOMATION.draftDefinition,
              steps: ACTIVE_AUTOMATION.draftDefinition.steps.map((step) =>
                step.id === "send_1"
                  ? { ...step, subject: "Updated welcome email" }
                  : step
              ),
            },
          })
      ),
      http.post(
        `*/api/organizations/:organizationId/automations/${AUT_ID}/publish`,
        () => {
          publishCalls += 1;

          return HttpResponse.json(
            {
              _tag: "SendingDomainNotReady",
              domain: "fernhillcoffee.com",
              sendingDomainId: DOMAIN_READY.id,
            },
            { status: 409 }
          );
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

    fireEvent.click(await screen.findByRole("button", { name: "Publish v3" }));

    const alert = await screen.findByRole("alert");
    expect(publishCalls).toBe(1);
    expect(alert.textContent).toContain("cannot send yet");
  });

  it("renders inspector scrim and add-step picker using rem-aligned media queries without mismatched Tailwind wrappers", async () => {
    const matchMediaSpy = vi.spyOn(window, "matchMedia");

    server.use(
      http.get(
        `*/api/organizations/:organizationId/automations/${AUT_ID}`,
        () => HttpResponse.json(ACTIVE_AUTOMATION)
      ),
      ...commonHandlers()
    );

    try {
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

      await screen.findByRole("complementary", {
        name: "Send email step inspector",
      });

      const queriesSeen = new Set(
        matchMediaSpy.mock.calls.map(([query]) => query)
      );

      expect({
        hasInspectorQuery: queriesSeen.has("(max-width: 79.999rem)"),
        hasPickerQuery: queriesSeen.has("(max-width: 39.999rem)"),
        scrim: document.querySelector(".z-60.bg-\\(--mq-scrim\\)"),
      }).toStrictEqual({
        hasInspectorQuery: true,
        hasPickerQuery: true,
        scrim: null,
      });
    } finally {
      matchMediaSpy.mockRestore();
    }
  });

  it("cycles Tab inside the mobile Add-Step sheet when (max-width: 39.999rem) matches without (max-width: 639px)", async () => {
    const originalFontSize = document.documentElement.style.fontSize;
    document.documentElement.style.fontSize = "20px";
    window.happyDOM?.setViewport({ height: 844, width: 640 });

    server.use(
      http.get(
        `*/api/organizations/:organizationId/automations/${AUT_ID}`,
        () => HttpResponse.json(DRAFT_AUTOMATION)
      ),
      ...commonHandlers()
    );

    try {
      renderWithOrganizations(
        <AutomationDetailPage
          automationId={AUT_ID}
          onSearchChange={() => {}}
          organization={organization}
          search={{}}
        />
      );

      fireEvent.click(await screen.findByRole("button", { name: "Add step" }));

      const sheet = await screen.findByRole("dialog", { name: "Add step" });
      const closeButton = within(sheet).getByRole("button", { name: "Close" });

      const cancelButton = within(sheet).getByRole("button", {
        name: "Cancel",
      });

      closeButton.focus();
      fireEvent.keyDown(closeButton, { key: "Tab", shiftKey: true });

      expect({
        active: document.activeElement,
        legacyMatches: window.matchMedia("(max-width: 639px)").matches,
        remMatches: window.matchMedia("(max-width: 39.999rem)").matches,
        sheetOpen: screen.queryByRole("dialog", { name: "Add step" }) !== null,
      }).toStrictEqual({
        active: cancelButton,
        legacyMatches: false,
        remMatches: true,
        sheetOpen: true,
      });

      fireEvent.keyDown(cancelButton, { key: "Tab" });

      expect({
        active: document.activeElement,
        sheetOpen: screen.queryByRole("dialog", { name: "Add step" }) !== null,
      }).toStrictEqual({
        active: closeButton,
        sheetOpen: true,
      });
    } finally {
      document.documentElement.style.fontSize = originalFontSize;
      window.happyDOM?.setViewport({ height: 768, width: 1024 });
    }
  });

  it("clears stale event property value on operator toggle and rejects NUL inline", async () => {
    const eventAutomation = {
      ...ACTIVE_AUTOMATION,
      draftDefinition: {
        entryStepId: "branch_1",
        steps: [
          {
            condition: {
              kind: "event_property",
              operator: "eq",
              propertyKey: "plan",
              value: "pro",
            },
            id: "branch_1",
            kind: "branch",
            noStepId: null,
            yesStepId: null,
          },
        ],
        trigger: {
          eventName: "order_placed",
          kind: "event_recorded",
          reEntry: "once",
        },
      },
    };

    server.use(
      http.get(
        `*/api/organizations/:organizationId/automations/${AUT_ID}`,
        () => HttpResponse.json(eventAutomation)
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
      await screen.findByRole("button", { name: /Event plan equals/u })
    );

    const inspector = await screen.findByRole("complementary", {
      name: "Branch step inspector",
    });

    const valueInput = within(inspector).getByLabelText("Value");
    expect(valueInput).toHaveProperty("value", "pro");

    fireEvent.change(valueInput, { target: { value: "bad\0value" } });
    await expect(
      within(inspector).findByText("Value cannot contain NUL characters.")
    ).resolves.toBeTruthy();

    await chooseSelectOption(
      within(inspector).getByRole("combobox", { name: "Operator" }),
      "Is set"
    );
    await waitFor(() => {
      expect(within(inspector).queryByLabelText("Value")).toBeNull();
    });

    await chooseSelectOption(
      within(inspector).getByRole("combobox", { name: "Operator" }),
      "Equals"
    );

    expect(within(inspector).getByLabelText("Value")).toHaveProperty(
      "value",
      ""
    );
    expect(
      within(inspector).queryByText("Value cannot contain NUL characters.")
    ).toBeNull();
  });

  it("matches Wait duration unit select height class with the duration input on phones", async () => {
    server.use(
      http.get(
        `*/api/organizations/:organizationId/automations/${AUT_ID}`,
        () => HttpResponse.json(ACTIVE_AUTOMATION)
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
      await screen.findByRole("button", { name: /^Wait.*Wait 3 days/u })
    );

    const inspector = await screen.findByRole("complementary", {
      name: "Wait step inspector",
    });

    const unitSelect = within(inspector).getByRole("combobox", {
      name: "Duration unit",
    });

    expect(unitSelect.className).toContain("max-sm:h-11");
    expect(unitSelect.className).toContain("pointer-coarse:h-11");
  });

  it("rejects NUL bytes in HTML email editor mode inline without throwing", async () => {
    server.use(
      http.get(
        `*/api/organizations/:organizationId/automations/${AUT_ID}`,
        () => HttpResponse.json(ACTIVE_AUTOMATION)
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
      await screen.findByRole("button", {
        name: /^Send email.*Welcome to Fernhill Coffee/u,
      })
    );
    fireEvent.click(await screen.findByRole("button", { name: "Edit email" }));

    const dialog = await screen.findByRole("dialog", {
      name: "Edit email content",
    });

    const htmlTextarea = await within(dialog).findByLabelText("Email HTML");
    fireEvent.change(htmlTextarea, { target: { value: "<p>hi\0</p>" } });
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Apply content" })
    );

    await expect(
      within(dialog).findByText("Email HTML cannot contain NUL characters.")
    ).resolves.toBeTruthy();
  });

  it("renders converging diamond DAG steps at most once with reference nodes", async () => {
    const mergeStep = {
      id: "add_merge",
      kind: "add_tag",
      nextStepId: null,
      tagId: "tag_01h455vb4pex5vsknk084sn02q",
    };

    const diamondAutomation = {
      ...ACTIVE_AUTOMATION,
      draftDefinition: {
        entryStepId: "b_1",
        steps: [
          {
            condition: {
              kind: "has_tag",
              tagId: "tag_01h455vb4pex5vsknk084sn02q",
            },
            id: "b_1",
            kind: "branch",
            noStepId: "b_2",
            yesStepId: "b_2",
          },
          {
            condition: {
              kind: "has_tag",
              tagId: "tag_01h455vb4pex5vsknk084sn02q",
            },
            id: "b_2",
            kind: "branch",
            noStepId: "add_merge",
            yesStepId: "add_merge",
          },
          mergeStep,
        ],
        trigger: ACTIVE_AUTOMATION.draftDefinition.trigger,
      },
    };

    server.use(
      http.get(
        `*/api/organizations/:organizationId/automations/${AUT_ID}`,
        () => HttpResponse.json(diamondAutomation)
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

    await screen.findByText("Continues to b_2");

    const outerBranchGrid = document.querySelector(".mq-branch-grid");
    const outerYesCol = outerBranchGrid?.children.item(0);
    const outerNoCol = outerBranchGrid?.children.item(1);
    const innerBranchGrid = outerYesCol?.querySelector(".mq-branch-grid");
    const innerYesCol = innerBranchGrid?.children.item(0);
    const innerNoCol = innerBranchGrid?.children.item(1);

    expect({
      addMergeCount: document.querySelectorAll('[data-step-id="add_merge"]')
        .length,
      b2Count: document.querySelectorAll('[data-step-id="b_2"]').length,
      innerNoHasAddMerge: Boolean(
        innerNoCol?.querySelector('[data-step-id="add_merge"]')
      ),
      innerNoHasStub:
        innerNoCol?.textContent?.includes("Continues to add_merge") ?? false,
      innerYesHasAddMerge: Boolean(
        innerYesCol?.querySelector('[data-step-id="add_merge"]')
      ),
      outerNoHasB2: Boolean(outerNoCol?.querySelector('[data-step-id="b_2"]')),
      outerNoHasStub:
        outerNoCol?.textContent?.includes("Continues to b_2") ?? false,
      outerYesHasAddMerge: Boolean(
        outerYesCol?.querySelector('[data-step-id="add_merge"]')
      ),
      outerYesHasB2: Boolean(
        outerYesCol?.querySelector('[data-step-id="b_2"]')
      ),
    }).toStrictEqual({
      addMergeCount: 1,
      b2Count: 1,
      innerNoHasAddMerge: false,
      innerNoHasStub: true,
      innerYesHasAddMerge: true,
      outerNoHasB2: false,
      outerNoHasStub: true,
      outerYesHasAddMerge: true,
      outerYesHasB2: true,
    });
  });

  it("closes StepInspector cleanly, clears invalid error, and unlocks mobile body scroll when background refetch removes the step", async () => {
    window.happyDOM?.setViewport({ height: 844, width: 390 });
    let stepRemoved = false;

    const removedAutomation = {
      ...ACTIVE_AUTOMATION,
      draftDefinition: {
        ...ACTIVE_AUTOMATION.draftDefinition,
        steps: ACTIVE_AUTOMATION.draftDefinition.steps
          .filter((s) => s.id !== "wait_1")
          .map((s) => (s.id === "send_1" ? { ...s, nextStepId: null } : s)),
      },
      updatedAt: "2026-11-11T10:00:00.000Z",
    };

    const queryClients: ReturnType<typeof useQueryClient>[] = [];

    const ClientCapture = () => {
      const client = useQueryClient();

      useEffect(() => {
        queryClients.push(client);
      }, [client]);

      return null;
    };

    server.use(
      http.get(
        `*/api/organizations/:organizationId/automations/${AUT_ID}`,
        () =>
          HttpResponse.json(stepRemoved ? removedAutomation : ACTIVE_AUTOMATION)
      ),
      ...commonHandlers()
    );

    try {
      renderWithOrganizations(
        <>
          <ClientCapture />
          <AutomationDetailPage
            automationId={AUT_ID}
            onSearchChange={() => {}}
            organization={organization}
            search={{}}
          />
        </>
      );

      fireEvent.click(
        await screen.findByRole("button", { name: /^Wait.*Wait 3 days/u })
      );

      const dialog = await screen.findByRole("dialog", {
        name: "Wait step inspector",
      });

      expect({
        ariaModal: dialog.getAttribute("aria-modal"),
        overflow: document.body.style.overflow,
        tagName: dialog.tagName,
      }).toStrictEqual({
        ariaModal: "true",
        overflow: "hidden",
        tagName: "DIALOG",
      });

      const durationInput = within(dialog).getByLabelText("Duration");
      fireEvent.change(durationInput, { target: { value: "0" } });
      await within(dialog).findByRole("alert");

      stepRemoved = true;

      await act(async () => {
        await queryClients.at(-1)?.invalidateQueries();
      });

      await waitFor(() => {
        expect(
          screen.queryByRole("dialog", { name: "Wait step inspector" })
        ).toBeNull();
      });

      expect({
        inspectorState:
          document.querySelector<HTMLElement>(".mq-auto-workspace")?.dataset
            .inspector,
        overflow: document.body.style.overflow,
      }).toStrictEqual({
        inspectorState: "closed",
        overflow: "",
      });

      fireEvent.click(screen.getByRole("button", { name: /^Send email/u }));
      await expect(
        screen.findByRole("dialog", { name: "Send email step inspector" })
      ).resolves.toBeTruthy();
    } finally {
      document.body.style.overflow = "";
      window.happyDOM?.setViewport({ height: 768, width: 1024 });
    }
  });

  it("ignores same-target clicks during invalid edits, clears selectedTarget when switching to Runs, and restores focus after DetailSubbar link navigation", async () => {
    server.use(
      http.get(
        `*/api/organizations/:organizationId/automations/${AUT_ID}`,
        () =>
          HttpResponse.json({
            ...ACTIVE_AUTOMATION,
            draftDefinition: {
              ...ACTIVE_AUTOMATION.draftDefinition,
              steps: ACTIVE_AUTOMATION.draftDefinition.steps.map((s) =>
                s.id === "send_1"
                  ? { ...s, fromEmail: "hello@unverified-example.com" }
                  : s
              ),
            },
          })
      ),
      http.get(
        `*/api/organizations/:organizationId/automations/${AUT_ID}/runs`,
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
      ...commonHandlers()
    );

    const Harness = () => {
      const [search, setSearch] = useState<AutomationDetailSearch>({});

      return (
        <AutomationDetailPage
          automationId={AUT_ID}
          onSearchChange={setSearch}
          organization={organization}
          search={search}
        />
      );
    };

    renderWithOrganizations(<Harness />);

    fireEvent.click(await screen.findByRole("button", { name: /Publish v3/u }));

    const alert = await screen.findByRole("alert");

    const fixLink = within(alert).getByRole("button", {
      name: /Send email step: Add and verify sending domain unverified-example\.com/u,
    });

    fireEvent.click(fixLink);

    const inspector = await screen.findByRole("complementary", {
      name: "Send email step inspector",
    });

    const subjectInput = within(inspector).getByLabelText("Subject");
    fireEvent.change(subjectInput, { target: { value: " " } });

    const sendBtn = document.querySelector<HTMLButtonElement>(
      '[data-step-id="send_1"]'
    );

    if (sendBtn === null) {
      throw new Error("Expected send_1 node button to be rendered.");
    }

    fireEvent.click(sendBtn);

    expect(
      within(inspector).queryByRole("button", { name: "Discard invalid edit" })
    ).toBeNull();

    fireEvent.click(
      within(inspector).getByRole("button", { name: "Close inspector" })
    );
    fireEvent.click(
      await within(inspector).findByRole("button", {
        name: "Discard invalid edit",
      })
    );

    await waitFor(() => {
      expect(
        screen.queryByRole("complementary", {
          name: "Send email step inspector",
        })
      ).toBeNull();
    });
    expect(document.activeElement).toBe(sendBtn);

    fireEvent.click(sendBtn);
    await screen.findByRole("complementary", {
      name: "Send email step inspector",
    });

    fireEvent.click(screen.getByRole("tab", { name: /Runs/u }));
    await screen.findByText("No runs yet");

    fireEvent.click(screen.getByRole("tab", { name: "Flow" }));
    await screen.findByRole("button", { name: /^Wait.*Wait 3 days/u });
    expect(
      screen.queryByRole("complementary", {
        name: "Send email step inspector",
      })
    ).toBeNull();
  });
});
