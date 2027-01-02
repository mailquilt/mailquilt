import { AutomationSimulationRequest } from "@repo/domain";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { Schema } from "effect";
import { http, HttpResponse } from "msw";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";

import {
  ACME,
  renderWithOrganizations,
} from "../organizations/test-organizations.tsx";
import { server } from "../test-setup.ts";
import { AutomationDetailPage } from "./automation-detail-page.tsx";
import type { AutomationDetailSearch } from "./automation-search.ts";
import { automationErrorMessage } from "./automations-api.ts";
import {
  AUT_ID,
  AUTOMATION_ORGANIZATION as organization,
  LIST_ROAST,
  TAG_ENGAGED,
} from "./test-automations.ts";

const LIST_ID = LIST_ROAST.id;
const VER_ID = "auv_01h455vb4pex5vsknk084sn02q";
const CON_ID = "cnt_01h455vb4pex5vsknk084sn02q";

const V2_AUTOMATION = {
  createdAt: "2026-12-01T10:00:00.000Z",
  draftDefinition: {
    entryStepId: "send_1",
    goal: {
      conditions: [
        {
          eventName: "order_placed",
          kind: "event_recorded",
          propertyFilter: null,
        },
      ],
    },
    steps: [
      {
        document: null,
        fromEmail: "hello@acme.example",
        fromName: "Acme",
        html: '<p>Order {{ event.order_id | default: "cart" }}</p>',
        id: "send_1",
        kind: "send",
        nextStepId: "wait_click",
        preheader: "Plan {{ event.plan }}",
        providerConnectionId: null,
        replyTo: null,
        subject: "Finish {{ event.order_id }}",
        text: "Order {{ event.order_id }}",
        trackClicks: true,
        trackOpens: false,
      },
      {
        condition: {
          kind: "clicked_step",
          stepId: "send_1",
          url: null,
        },
        id: "wait_click",
        kind: "wait_for_event",
        matchedStepId: "add_vip",
        timeout: { amount: 2, kind: "duration", unit: "days" },
        timeoutStepId: "split_1",
      },
      {
        id: "add_vip",
        kind: "add_to_list",
        listId: LIST_ID,
        nextStepId: null,
      },
      {
        id: "split_1",
        kind: "ab_split",
        pathAStepId: "rem_vip",
        pathBStepId: null,
        percentageA: 60,
      },
      {
        id: "rem_vip",
        kind: "remove_from_list",
        listId: LIST_ID,
        nextStepId: null,
      },
    ],
    trigger: {
      eventName: "checkout_started",
      kind: "event_recorded",
      reEntry: "when_not_active",
    },
  },
  id: AUT_ID,
  name: "Checkout recovery v2",
  providerConnectionId: null,
  publishedVersion: {
    automationId: AUT_ID,
    createdAt: "2026-12-01T10:00:00.000Z",
    entryStepId: "send_1",
    goal: {
      conditions: [
        {
          eventName: "order_placed",
          kind: "event_recorded",
          propertyFilter: null,
        },
      ],
    },
    id: VER_ID,
    steps: [
      {
        document: null,
        fromEmail: "hello@acme.example",
        fromName: "Acme",
        html: '<p>Order {{ event.order_id | default: "cart" }}</p>',
        id: "send_1",
        kind: "send",
        nextStepId: "wait_click",
        preheader: "Plan {{ event.plan }}",
        providerConnectionId: null,
        replyTo: null,
        subject: "Finish {{ event.order_id }}",
        text: "Order {{ event.order_id }}",
        trackClicks: true,
        trackOpens: false,
      },
      {
        condition: {
          kind: "clicked_step",
          stepId: "send_1",
          url: null,
        },
        id: "wait_click",
        kind: "wait_for_event",
        matchedStepId: "add_vip",
        timeout: { amount: 2, kind: "duration", unit: "days" },
        timeoutStepId: "split_1",
      },
      {
        id: "add_vip",
        kind: "add_to_list",
        listId: LIST_ID,
        nextStepId: null,
      },
      {
        id: "split_1",
        kind: "ab_split",
        pathAStepId: "rem_vip",
        pathBStepId: null,
        percentageA: 60,
      },
      {
        id: "rem_vip",
        kind: "remove_from_list",
        listId: LIST_ID,
        nextStepId: null,
      },
    ],
    trigger: {
      eventName: "checkout_started",
      kind: "event_recorded",
      reEntry: "when_not_active",
    },
    versionNumber: 1,
  },
  publishedVersionId: VER_ID,
  status: "active",
  updatedAt: "2026-12-01T10:00:00.000Z",
};

const EMPTY_SEARCH: AutomationDetailSearch = {};

const DetailHarness = ({
  initialSearch = EMPTY_SEARCH,
}: {
  readonly initialSearch?: AutomationDetailSearch;
}) => {
  const [search, setSearch] = useState<AutomationDetailSearch>(initialSearch);

  return (
    <AutomationDetailPage
      automationId={AUT_ID}
      onSearchChange={setSearch}
      organization={organization}
      search={search}
    />
  );
};

const decodeSimulationRequest = Schema.decodeUnknownSync(
  AutomationSimulationRequest
);

const setupV2Handlers = (
  simulateSpy?: (body: typeof AutomationSimulationRequest.Type) => void
) => {
  server.use(
    http.get("*/api/organizations", () => HttpResponse.json([ACME])),
    http.get("*/api/organizations/:organizationId/lists", () =>
      HttpResponse.json([LIST_ROAST])
    ),
    http.get("*/api/organizations/:organizationId/tags", () =>
      HttpResponse.json([TAG_ENGAGED])
    ),
    http.get("*/api/organizations/:organizationId/contact-fields", () =>
      HttpResponse.json([])
    ),
    http.get("*/api/organizations/:organizationId/provider-connections", () =>
      HttpResponse.json([])
    ),
    http.get("*/api/organizations/:organizationId/sending-domains", () =>
      HttpResponse.json([])
    ),
    http.get("*/api/organizations/:organizationId/events/names", () =>
      HttpResponse.json([
        { count: 10, name: "checkout_started" },
        { count: 5, name: "order_placed" },
      ])
    ),
    http.get(
      "*/api/organizations/:organizationId/automations/:automationId",
      () => HttpResponse.json(V2_AUTOMATION)
    ),
    http.get(
      "*/api/organizations/:organizationId/automations/:automationId/step-counts",
      () => HttpResponse.json([])
    ),
    http.get(
      "*/api/organizations/:organizationId/automations/:automationId/runs/:runId/steps",
      () => HttpResponse.json([])
    ),
    http.get(
      "*/api/organizations/:organizationId/automations/:automationId/runs",
      () =>
        HttpResponse.json({
          next: null,
          previous: null,
          runs: [
            {
              automationId: AUT_ID,
              completedAt: "2026-12-02T12:00:00.000Z",
              contactEmail: "ada@example.com",
              contactId: CON_ID,
              currentStepId: null,
              exitDetail: "Goal met: event order_placed occurred.",
              exitReason: "goal_met",
              hopDepth: 0,
              id: "aur_01h455vb4pex5vsknk084sn02q",
              startedAt: "2026-12-02T10:00:00.000Z",
              status: "exited",
              updatedAt: "2026-12-02T12:00:00.000Z",
              versionId: VER_ID,
              versionNumber: 1,
              wakeAt: null,
            },
          ],
          start: 0,
          total: 1,
          versions: [
            {
              id: VER_ID,
              publishedAt: "2026-12-01T10:00:00.000Z",
              versionNumber: 1,
            },
          ],
        })
    ),
    http.get("*/api/organizations/:organizationId/contacts", () =>
      HttpResponse.json({
        contacts: [
          {
            addressFlags: [],
            addressVerificationStatus: null,
            addressVerifiedAt: null,
            createdAt: "2026-12-01T00:00:00.000Z",
            email: "ada@example.com",
            emailFrequency: "all",
            engagement: {
              bounced: 0,
              clicked: 0,
              complained: 0,
              humanClicked: 0,
              humanOpened: 0,
              lastClickedAt: null,
              lastHumanClickedAt: null,
              lastHumanOpenedAt: null,
              lastOpenedAt: null,
              lastSentAt: null,
              opened: 0,
              sent: 0,
              unsubscribed: 0,
            },
            fields: {},
            id: CON_ID,
            optedOutAt: null,
            openPixelAllowed: null,
            clickProfilingAllowed: null,
            snoozedUntil: null,
            subscriptions: [],
            suppression: null,
            tags: [],
            locale: null,
          },
        ],
        next: null,
        previous: null,
        start: 0,
        total: 1,
      })
    ),
    http.post(
      "*/api/organizations/:organizationId/automations/:automationId/simulate",
      async ({ request }) => {
        const body = decodeSimulationRequest(await request.json());
        simulateSpy?.(body);

        return HttpResponse.json({
          contactEmail: "ada@example.com",
          contactId: CON_ID,
          eligible: true,
          goalSummary: "Exits early when event order_placed occurs.",
          optedOut: false,
          steps: [
            {
              detail: "From hello@acme.example",
              emailPreview: {
                preheader: "Plan Pro",
                subject: "Finish ORD-42",
                text: "Order ORD-42",
              },
              kind: "send",
              outcome: "would-send",
              stepId: "send_1",
              title: "Finish ORD-42",
            },
            {
              detail: "Goal met: event order_placed occurred.",
              kind: "goal",
              outcome: "goal-met",
              stepId: null,
              title: "Exit-on-event goal",
            },
          ],
          stopReason: "Goal met",
          suppressedReason: null,
          version: "draft",
          versionNumber: null,
        });
      }
    )
  );
};

describe("Automations v2 dashboard UI", () => {
  it("renders Goal, wait_for_event, ab_split, add_to_list, and remove_from_list steps and opens their inspectors", async () => {
    setupV2Handlers();
    renderWithOrganizations(<DetailHarness />);

    await screen.findByRole("heading", { name: "Checkout recovery v2" });

    expect({
      addToList: screen.queryByText("Add to list") !== null,
      goalEvent: screen.queryByText("order_placed") !== null,
      removeFromList: screen.queryByText("Remove from list") !== null,
      splitLabel: screen.queryByText("Random A/B split") !== null,
      splitRatio: screen.queryByText("Split 60% / 40%") !== null,
      waitForEvent: screen.queryByText("Wait for event") !== null,
    }).toStrictEqual({
      addToList: true,
      goalEvent: true,
      removeFromList: true,
      splitLabel: true,
      splitRatio: true,
      waitForEvent: true,
    });

    fireEvent.click(screen.getByRole("button", { name: /^Goal/u }));

    await waitFor(() => {
      expect(
        screen.getByRole("heading", { name: "Exit-on-event goal" })
      ).toBeTruthy();
    });
  });

  it("renders Goal met status and exitDetail in the Runs view", async () => {
    setupV2Handlers();
    renderWithOrganizations(<DetailHarness initialSearch={{ tab: "runs" }} />);

    const runButton = await screen.findByRole("button", {
      name: "Inspect run for ada@example.com, Goal met",
    });

    expect(screen.getAllByText("Goal met").length).toBeGreaterThan(0);

    fireEvent.click(runButton);

    await waitFor(() => {
      expect(
        screen.getByText("Goal met: event order_placed occurred.")
      ).toBeTruthy();
    });
  });

  it("sends sample eventProperties, waitForEventOutcome, and goalEventMet from AutomationSimulateDialog and renders emailPreview", async () => {
    const simulateSpy =
      vi.fn<(body: typeof AutomationSimulationRequest.Type) => void>();

    setupV2Handlers(simulateSpy);
    renderWithOrganizations(<DetailHarness />);

    fireEvent.click(await screen.findByRole("button", { name: "Simulate" }));

    const dialog = await screen.findByRole("dialog", {
      name: "Simulate with a contact",
    });

    const jsonBox = within(dialog).getByLabelText("Sample event properties");
    fireEvent.change(jsonBox, {
      target: { value: '{"order_id":"ORD-42","plan":"Pro"}' },
    });

    fireEvent.click(within(dialog).getByRole("tab", { name: "Matched" }));
    fireEvent.click(
      within(dialog).getByRole("switch", {
        name: "Simulate goal event occurring",
      })
    );

    const contactCombo = within(dialog).getByRole("combobox", {
      name: /^Contact\b/u,
    });

    fireEvent.click(contactCombo);

    const option = await screen.findByRole("option", {
      name: "ada@example.com",
    });

    fireEvent.pointerDown(option, { pointerType: "mouse" });
    fireEvent.pointerUp(option, { pointerType: "mouse" });
    fireEvent.click(option);

    await within(dialog).findByText("Subject: Finish ORD-42");

    expect(within(dialog).getByText("Preheader: Plan Pro")).toBeTruthy();
    expect(within(dialog).getByText("Goal met")).toBeTruthy();
    expect(simulateSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        contactId: CON_ID,
        eventProperties: { order_id: "ORD-42", plan: "Pro" },
        goalEventMet: true,
        waitForEventOutcome: "matched",
      })
    );
  });

  it("keeps focus while typing Goal event names and preserves remaining row errors when removing row 0", async () => {
    setupV2Handlers();
    renderWithOrganizations(<DetailHarness />);

    await screen.findByRole("heading", { name: "Checkout recovery v2" });
    fireEvent.click(screen.getByRole("button", { name: /^Goal/u }));

    await screen.findByRole("heading", { name: "Exit-on-event goal" });

    const firstInput = screen.getByLabelText<HTMLInputElement>("Event name");
    firstInput.focus();
    expect(document.activeElement).toBe(firstInput);

    for (const nextValue of ["p", "pa", "pai", "paid"]) {
      fireEvent.change(firstInput, { target: { value: nextValue } });
    }

    expect({
      focused: document.activeElement === firstInput,
      value: firstInput.value,
    }).toStrictEqual({ focused: true, value: "paid" });

    fireEvent.click(
      screen.getByRole("button", { name: "Add another goal event" })
    );

    const inputs = screen.getAllByLabelText<HTMLInputElement>("Event name");
    const [, secondInput] = inputs;

    expect(inputs).toHaveLength(2);

    if (secondInput !== undefined) {
      fireEvent.change(secondInput, { target: { value: "INVALID!" } });
    }

    fireEvent.click(
      screen.getByRole("button", { name: "Remove goal event 1" })
    );

    const remainingInputs =
      screen.getAllByLabelText<HTMLInputElement>("Event name");

    expect({
      alertVisible:
        screen.queryByText(
          "Use lowercase letters, numbers, dots, underscores, or hyphens."
        ) !== null,
      ariaInvalid: remainingInputs[0]?.getAttribute("aria-invalid"),
      count: remainingInputs.length,
      value: remainingInputs[0]?.value,
    }).toStrictEqual({
      alertVisible: true,
      ariaInvalid: "true",
      count: 1,
      value: "INVALID!",
    });
  });

  it("supports WAI-ARIA keyboard navigation on Wait for event simulation path tabs", async () => {
    setupV2Handlers();
    renderWithOrganizations(<DetailHarness />);

    fireEvent.click(await screen.findByRole("button", { name: "Simulate" }));

    const dialog = await screen.findByRole("dialog", {
      name: "Simulate with a contact",
    });

    const tablist = within(dialog).getByRole("tablist", {
      name: "Simulated wait for event path",
    });

    const timedOutTab = within(tablist).getByRole("tab", { name: "Timed out" });
    const matchedTab = within(tablist).getByRole("tab", { name: "Matched" });

    const activeTabName = () => {
      if (document.activeElement === matchedTab) {
        return "matched";
      }

      return document.activeElement === timedOutTab ? "timeout" : "other";
    };

    const tabSnapshot = () => ({
      active: activeTabName(),
      matchedSelected: matchedTab.getAttribute("aria-selected"),
      timedOutSelected: timedOutTab.getAttribute("aria-selected"),
    });

    timedOutTab.focus();
    const initial = tabSnapshot();

    fireEvent.keyDown(timedOutTab, { key: "ArrowRight" });
    const afterRight = tabSnapshot();

    fireEvent.keyDown(matchedTab, { key: "ArrowLeft" });
    const afterLeft = tabSnapshot();

    fireEvent.keyDown(timedOutTab, { key: "End" });
    const afterEnd = tabSnapshot();

    fireEvent.keyDown(matchedTab, { key: "Home" });
    const afterHome = tabSnapshot();

    expect({
      afterEnd,
      afterHome,
      afterLeft,
      afterRight,
      initial,
    }).toStrictEqual({
      afterEnd: {
        active: "matched",
        matchedSelected: "true",
        timedOutSelected: "false",
      },
      afterHome: {
        active: "timeout",
        matchedSelected: "false",
        timedOutSelected: "true",
      },
      afterLeft: {
        active: "timeout",
        matchedSelected: "false",
        timedOutSelected: "true",
      },
      afterRight: {
        active: "matched",
        matchedSelected: "true",
        timedOutSelected: "false",
      },
      initial: {
        active: "timeout",
        matchedSelected: "false",
        timedOutSelected: "true",
      },
    });
  });

  it("keeps selected timeout unit in WaitForEventStepInspectorBody when switching 400 hours to days and commits 300 days", async () => {
    setupV2Handlers();
    renderWithOrganizations(<DetailHarness />);

    await screen.findByRole("heading", { name: "Checkout recovery v2" });
    fireEvent.click(screen.getByRole("button", { name: /^Wait for event/u }));

    const amountInput =
      await screen.findByLabelText<HTMLInputElement>("Timeout after");

    const unitSelect = screen.getByRole("combobox", { name: "Timeout unit" });

    const pickUnit = async (label: "Days" | "Hours") => {
      fireEvent.click(unitSelect);
      const option = await screen.findByRole("option", { name: label });
      fireEvent.pointerDown(option, { pointerType: "mouse" });
      fireEvent.pointerUp(option, { pointerType: "mouse" });
      fireEvent.click(option);
    };

    await pickUnit("Hours");
    fireEvent.change(amountInput, { target: { value: "400" } });
    expect(amountInput.value).toBe("400");

    await pickUnit("Days");

    await waitFor(() => {
      expect(unitSelect.textContent).toContain("Days");
      expect(
        screen.getByText("Enter a whole number between 1 and 365.")
      ).toBeTruthy();
    });

    fireEvent.change(amountInput, { target: { value: "300" } });

    await waitFor(() => {
      expect(
        screen.queryByText("Enter a whole number between 1 and 365.")
      ).toBeNull();
      expect(unitSelect.textContent).toContain("Days");
      expect(screen.getByText(/300 days/u)).toBeTruthy();
    });
  });

  it("closes the step picker on Escape without closing StepInspector", async () => {
    setupV2Handlers();
    renderWithOrganizations(<DetailHarness />);

    await screen.findByRole("heading", { name: "Checkout recovery v2" });
    fireEvent.click(screen.getByRole("button", { name: /^Wait for event/u }));
    await screen.findByLabelText("Timeout after");

    const addButtons = screen.getAllByRole("button", {
      name: /^Add step/u,
    });

    const addButton = addButtons.at(0);

    expect(addButton).toBeDefined();

    if (addButton !== undefined) {
      fireEvent.click(addButton);
    }

    const menu = await screen.findByRole("menu", { name: "Add step" });

    expect(menu.closest("[data-popup-open]")).not.toBeNull();

    fireEvent.keyDown(window, { key: "Escape" });

    await waitFor(() => {
      expect(screen.queryByRole("menu", { name: "Add step" })).toBeNull();
    });
    expect(screen.getByLabelText("Timeout after")).toBeTruthy();
  });

  it("shows event properties input for non-event triggers with event_property branches, hides trace on invalid JSON, and maps ContactNotFound", async () => {
    const branchAutomation = {
      ...V2_AUTOMATION,
      draftDefinition: {
        entryStepId: "branch_1",
        goal: null,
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
            noStepId: "exit_1",
            yesStepId: "exit_1",
          },
          { id: "exit_1", kind: "exit" },
        ],
        trigger: { kind: "list_joined", listId: LIST_ID, reEntry: "once" },
      },
      publishedVersion: null,
      publishedVersionId: null,
      status: "draft",
    };

    setupV2Handlers();
    server.use(
      http.get(
        `*/api/organizations/:organizationId/automations/${AUT_ID}`,
        () => HttpResponse.json(branchAutomation)
      )
    );
    renderWithOrganizations(<DetailHarness />);

    await screen.findByRole("heading", { name: "Checkout recovery v2" });
    fireEvent.click(screen.getByRole("button", { name: "Simulate" }));

    const dialog = await screen.findByRole("dialog", {
      name: "Simulate with a contact",
    });

    const propsInput = await within(dialog).findByLabelText(
      /Sample event properties/u
    );

    const contactCombo = within(dialog).getByRole("combobox", {
      name: /^Contact\b/u,
    });

    fireEvent.click(contactCombo);

    const option = await screen.findByRole("option", {
      name: "ada@example.com",
    });

    fireEvent.pointerDown(option, { pointerType: "mouse" });
    fireEvent.pointerUp(option, { pointerType: "mouse" });
    fireEvent.click(option);
    await within(dialog).findByText("Subject: Finish ORD-42");

    fireEvent.change(propsInput, { target: { value: "{invalid" } });
    expect({
      errorShown:
        within(dialog).queryByText(
          "Fix the sample event properties JSON above to run the simulation."
        ) !== null,
      traceHidden:
        within(dialog).queryByText("Subject: Finish ORD-42") === null,
    }).toStrictEqual({ errorShown: true, traceHidden: true });

    const contactNotFoundErr = Object.assign(new Error("Missing"), {
      _tag: "ContactNotFound",
    });

    expect(automationErrorMessage(contactNotFoundErr, "fallback")).toBe(
      "This contact no longer exists."
    );
  });

  it("disables clicked_step and opened_step in BranchStepInspectorBody when no earlier Send step exists", async () => {
    const branchFirstAutomation = {
      ...V2_AUTOMATION,
      draftDefinition: {
        entryStepId: "branch_1",
        goal: null,
        steps: [
          {
            condition: { kind: "has_tag", tagId: TAG_ENGAGED.id },
            id: "branch_1",
            kind: "branch",
            noStepId: "exit_1",
            yesStepId: "exit_1",
          },
          { id: "exit_1", kind: "exit" },
        ],
        trigger: { kind: "list_joined", listId: LIST_ID, reEntry: "once" },
      },
      publishedVersion: null,
      publishedVersionId: null,
      status: "draft",
    };

    setupV2Handlers();
    server.use(
      http.get(
        `*/api/organizations/:organizationId/automations/${AUT_ID}`,
        () => HttpResponse.json(branchFirstAutomation)
      )
    );
    renderWithOrganizations(<DetailHarness />);

    await screen.findByRole("heading", { name: "Checkout recovery v2" });
    fireEvent.click(screen.getByRole("button", { name: /Has tag/u }));

    const conditionTrigger = await screen.findByRole("combobox", {
      name: "Condition",
    });

    fireEvent.click(conditionTrigger);

    const clickedOption = await screen.findByRole("option", {
      name: /Clicked a link/u,
    });

    const openedOption = screen.getByRole("option", {
      name: /Opened an earlier email/u,
    });

    expect({
      clickedDisabled: clickedOption.getAttribute("aria-disabled"),
      openedDisabled: openedOption.getAttribute("aria-disabled"),
    }).toStrictEqual({
      clickedDisabled: "true",
      openedDisabled: "true",
    });
  });
});
