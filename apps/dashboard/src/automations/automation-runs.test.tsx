import {
  AutomationIdSchema,
  AutomationRunIdSchema,
  EventName,
  Organization,
  StepIdSchema,
} from "@repo/domain";
import type { AutomationDefinition, AutomationTrigger } from "@repo/domain";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { Schema } from "effect";
import { http, HttpResponse } from "msw";
import { createRef, useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  ACME,
  renderWithOrganizations,
} from "../organizations/test-organizations.tsx";
import { server } from "../test-setup.ts";
import type { AutomationLookup } from "./automation-dag.ts";
import { AutomationDetailPage } from "./automation-detail-page.tsx";
import type { AutomationDetailSearch } from "./automation-search.ts";
import { StepInspector } from "./step-inspector.tsx";

const organization = Schema.decodeUnknownSync(Organization)(ACME);
const AUT_ID = AutomationIdSchema.make("aut_01h455vb4pex5vsknk084sn02q");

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
        trackOpens: false,
      },
      {
        id: "wait_1",
        kind: "wait",
        nextStepId: null,
        schedule: { amount: 3, kind: "duration", unit: "days" },
      },
    ],
    trigger: {
      kind: "list_joined",
      listId: "lst_01h455vb4pex5vsknk084sn02q",
      reEntry: "once",
    },
  },
  id: AUT_ID,
  name: "New contact welcome",
  providerConnectionId: null,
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
        trackOpens: false,
      },
      {
        id: "wait_1",
        kind: "wait",
        nextStepId: null,
        schedule: { amount: 3, kind: "duration", unit: "days" },
      },
    ],
    trigger: {
      kind: "list_joined",
      listId: "lst_01h455vb4pex5vsknk084sn02q",
      reEntry: "once",
    },
    versionNumber: 2,
  },
  publishedVersionId: "auv_01h455vb4pex5vsknk084sn02q",
  status: "active",
  updatedAt: "2026-11-10T10:00:00.000Z",
};

const RUN_FAILED = {
  automationId: AUT_ID,
  completedAt: "2026-11-14T14:23:00.000Z",
  contactEmail: "tomasz.nowak@espresso.pl",
  contactId: "cnt_01h455vb4pex5vsknk084sn02q",
  currentStepId: "send_1",
  hopDepth: 0,
  id: "aur_01h455vb4pex5vsknk084sn02q",
  startedAt: "2026-11-14T14:22:00.000Z",
  status: "failed",
  updatedAt: "2026-11-14T14:23:00.000Z",
  versionId: "auv_01h455vb4pex5vsknk084sn02q",
  versionNumber: 2,
  wakeAt: null,
};

const RUN_WAITING = {
  automationId: AUT_ID,
  completedAt: null,
  contactEmail: "diego.morales@sunbelt.io",
  contactId: "cnt_01h455vb4pex5vsknk084sn02r",
  currentStepId: "wait_1",
  hopDepth: 0,
  id: "aur_01h455vb4pex5vsknk084sn02r",
  startedAt: "2026-11-15T09:14:00.000Z",
  status: "waiting",
  updatedAt: "2026-11-15T09:14:00.000Z",
  versionId: "auv_01h455vb4pex5vsknk084sn02q",
  versionNumber: 2,
  wakeAt: "2026-11-18T09:14:00.000Z",
};

const DEFAULT_RUNS_SEARCH: AutomationDetailSearch = { tab: "runs" };

const RunsHarness = ({
  initialSearch = DEFAULT_RUNS_SEARCH,
  onSearch,
}: {
  readonly initialSearch?: AutomationDetailSearch;
  readonly onSearch?: (next: AutomationDetailSearch) => void;
}) => {
  const [search, setSearch] = useState<AutomationDetailSearch>(initialSearch);

  return (
    <AutomationDetailPage
      automationId={AUT_ID}
      onSearchChange={(next) => {
        setSearch(next);
        onSearch?.(next);
      }}
      organization={organization}
      search={search}
    />
  );
};

const baseHandlers = () => [
  http.get("*/api/organizations", () => HttpResponse.json([ACME])),
  http.get("*/api/organizations/:organizationId/lists", () =>
    HttpResponse.json([])
  ),
  http.get("*/api/organizations/:organizationId/tags", () =>
    HttpResponse.json([])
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
  http.get(`*/api/organizations/:organizationId/automations/${AUT_ID}`, () =>
    HttpResponse.json(ACTIVE_AUTOMATION)
  ),
  http.get(
    `*/api/organizations/:organizationId/automations/${AUT_ID}/step-counts`,
    () => HttpResponse.json([])
  ),
];

describe("automation runs tab", () => {
  beforeEach(() => {
    window.happyDOM?.setViewport({ height: 900, width: 1280 });
  });

  it("opens run step history inspector and returns focus to row on Escape", async () => {
    server.use(
      ...baseHandlers(),
      http.get(
        `*/api/organizations/:organizationId/automations/${AUT_ID}/runs`,
        () =>
          HttpResponse.json({
            next: null,
            previous: null,
            runs: [RUN_FAILED],
            start: 0,
            total: 1,
            versions: [],
          })
      ),
      http.get(
        `*/api/organizations/:organizationId/automations/${AUT_ID}/runs/${RUN_FAILED.id}/steps`,
        () =>
          HttpResponse.json([
            {
              detail:
                "Provider returned 454 temporary TLS failure after 3 retries.",
              executedAt: "2026-11-14T14:23:00.000Z",
              runId: RUN_FAILED.id,
              status: "failed",
              stepId: "send_1",
            },
          ])
      )
    );

    renderWithOrganizations(<RunsHarness />);

    const runButton = await screen.findByRole("button", {
      name: /tomasz\.nowak@espresso\.pl/u,
    });

    fireEvent.click(runButton);

    const historyPanel = await screen.findByRole("complementary", {
      name: "Run step history",
    });

    await expect(
      within(historyPanel).findByText(
        "Provider returned 454 temporary TLS failure after 3 retries."
      )
    ).resolves.toBeTruthy();

    expect(
      within(historyPanel)
        .getByRole("link", { name: "View contact profile" })
        .getAttribute("href")
    ).toBe(`/contacts/${RUN_FAILED.contactId}`);

    fireEvent.keyDown(window, { key: "Escape" });

    await waitFor(() => {
      expect(
        screen.queryByRole("complementary", { name: "Run step history" })
      ).toBeNull();
    });
    expect(document.activeElement).toBe(runButton);
  });

  it("supports cursor paging and contact email search on runs", async () => {
    const requestedUrls: string[] = [];

    server.use(
      ...baseHandlers(),
      http.get(
        `*/api/organizations/:organizationId/automations/${AUT_ID}/runs`,
        ({ request }) => {
          requestedUrls.push(request.url);
          const url = new URL(request.url);
          const after = url.searchParams.get("after");
          const email = url.searchParams.get("email");

          if (email === "tomasz") {
            return HttpResponse.json({
              next: null,
              previous: null,
              runs: [RUN_FAILED],
              start: 0,
              total: 1,
              versions: [],
            });
          }

          if (after === RUN_FAILED.id) {
            return HttpResponse.json({
              next: null,
              previous: RUN_WAITING.id,
              runs: [RUN_WAITING],
              start: 1,
              total: 2,
              versions: [],
            });
          }

          return HttpResponse.json({
            next: RUN_FAILED.id,
            previous: null,
            runs: [RUN_FAILED],
            start: 0,
            total: 2,
            versions: [],
          });
        }
      )
    );

    renderWithOrganizations(<RunsHarness />);

    await screen.findByRole("button", { name: /tomasz\.nowak@espresso\.pl/u });

    fireEvent.click(screen.getByRole("button", { name: "Next page" }));
    await expect(
      screen.findByRole("button", { name: /diego\.morales@sunbelt\.io/u })
    ).resolves.toBeTruthy();

    const searchInput = screen.getByLabelText("Search by contact email");
    fireEvent.change(searchInput, { target: { value: "tomasz" } });
    fireEvent.submit(searchInput.closest("form") ?? document.body);

    await expect(
      screen.findByRole("button", { name: /tomasz\.nowak@espresso\.pl/u })
    ).resolves.toBeTruthy();
    expect(
      requestedUrls.some((url) => url.includes("email=tomasz"))
    ).toBeTruthy();
  });

  it("shows empty state when an automation has no runs yet", async () => {
    server.use(
      ...baseHandlers(),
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

    renderWithOrganizations(<RunsHarness />);

    await expect(
      screen.findByRole("heading", { name: "No runs yet" })
    ).resolves.toBeTruthy();
    expect(screen.getByRole("button", { name: "Back to flow" })).toBeTruthy();
  });

  it("labels exited runs as Exited and displays step status text in step history", async () => {
    const exitedRun = {
      ...RUN_FAILED,
      currentStepId: null,
      id: "aur_01h455vb4pex5vsknk084sn02z",
      status: "exited",
    };

    server.use(
      ...baseHandlers(),
      http.get(
        `*/api/organizations/:organizationId/automations/${AUT_ID}/runs`,
        () =>
          HttpResponse.json({
            next: null,
            previous: null,
            runs: [exitedRun],
            start: 0,
            total: 1,
            versions: [],
          })
      ),
      http.get(
        `*/api/organizations/:organizationId/automations/${AUT_ID}/runs/${exitedRun.id}/steps`,
        () =>
          HttpResponse.json([
            {
              detail: null,
              executedAt: "2026-11-14T14:23:00.000Z",
              runId: exitedRun.id,
              status: "completed",
              stepId: "send_1",
            },
          ])
      )
    );

    renderWithOrganizations(<RunsHarness />);

    const runButton = await screen.findByRole("button", {
      name: /tomasz\.nowak@espresso\.pl, Exited/u,
    });

    const row = runButton.closest('[role="row"]');
    expect(row?.textContent).not.toContain("Completed");

    fireEvent.click(runButton);

    const historyPanel = await screen.findByRole("complementary", {
      name: "Run step history",
    });

    await expect(
      within(historyPanel).findByText("Completed")
    ).resolves.toBeTruthy();
  });

  it("refetches automation runs when Refresh is clicked without dropping focus", async () => {
    let fetchCount = 0;

    server.use(
      ...baseHandlers(),
      http.get(
        `*/api/organizations/:organizationId/automations/${AUT_ID}/runs`,
        () => {
          fetchCount += 1;

          return HttpResponse.json({
            next: null,
            previous: null,
            runs: [RUN_WAITING],
            start: 0,
            total: 1,
            versions: [],
          });
        }
      )
    );

    renderWithOrganizations(<RunsHarness />);

    const refreshButton = await screen.findByRole("button", {
      name: "Refresh runs",
    });

    const before = fetchCount;
    refreshButton.focus();
    fireEvent.click(refreshButton);

    await waitFor(() => {
      expect(fetchCount).toBeGreaterThan(before);
    });
    expect(document.activeElement).toBe(refreshButton);
  });

  it("displays wakeAt, status-accurate completedAt, and hopDepth on waiting, completed, failed, and exited runs", async () => {
    const waitingNested = {
      ...RUN_WAITING,
      hopDepth: 2,
    };

    const completedRun = {
      ...RUN_FAILED,
      completedAt: "2026-11-16T12:30:00.000Z",
      contactEmail: "lin.chen@roast.io",
      currentStepId: null,
      hopDepth: 0,
      id: "aur_01h455vb4pex5vsknk084sn02s",
      status: "completed",
      wakeAt: null,
    };

    const exitedRun = {
      ...RUN_FAILED,
      completedAt: "2026-11-16T15:00:00.000Z",
      contactEmail: "marta.silva@beans.io",
      currentStepId: null,
      hopDepth: 0,
      id: "aur_01h455vb4pex5vsknk084sn02t",
      status: "exited",
      wakeAt: null,
    };

    server.use(
      ...baseHandlers(),
      http.get(
        `*/api/organizations/:organizationId/automations/${AUT_ID}/runs`,
        () =>
          HttpResponse.json({
            next: null,
            previous: null,
            runs: [waitingNested, completedRun, RUN_FAILED, exitedRun],
            start: 0,
            total: 4,
            versions: [],
          })
      ),
      http.get(
        `*/api/organizations/:organizationId/automations/${AUT_ID}/runs/:runId/steps`,
        () => HttpResponse.json([])
      )
    );

    renderWithOrganizations(<RunsHarness />);

    const failedRow = await screen.findByRole("button", {
      name: /tomasz\.nowak@espresso\.pl/u,
    });

    expect({
      hasCompleted: screen.getAllByText(/Completed /u).length > 0,
      hasExited: screen.getAllByText(/Exited /u).length > 0,
      hasFailed: screen.getAllByText(/Failed /u).length > 0,
      hasHopBadge: screen.getAllByText(/Hop 2\/5/u).length > 0,
      hasResumes: screen.getAllByText(/Resumes /u).length > 0,
    }).toStrictEqual({
      hasCompleted: true,
      hasExited: true,
      hasFailed: true,
      hasHopBadge: true,
      hasResumes: true,
    });

    fireEvent.click(failedRow);

    const failedInspector = await screen.findByRole("complementary", {
      name: "Run step history",
    });

    expect({
      inspectorCompletedLabel:
        within(failedInspector).queryByText(/Completed /u) !== null,
      inspectorFailedLabel:
        within(failedInspector).queryByText(/Failed /u) !== null,
    }).toStrictEqual({
      inspectorCompletedLabel: false,
      inspectorFailedLabel: true,
    });

    fireEvent.click(
      screen.getByRole("button", { name: /diego\.morales@sunbelt\.io/u })
    );

    const waitingInspector = await screen.findByRole("complementary", {
      name: "Run step history",
    });

    expect({
      inspectorHop: within(waitingInspector).queryByText("Hop 2/5") !== null,
      inspectorResumes:
        within(waitingInspector).queryByText(/Resumes /u) !== null,
    }).toStrictEqual({
      inspectorHop: true,
      inspectorResumes: true,
    });
  });

  it("populates the version filter from runsPage.versions across all published versions", async () => {
    server.use(
      ...baseHandlers(),
      http.get(
        `*/api/organizations/:organizationId/automations/${AUT_ID}/runs`,
        () =>
          HttpResponse.json({
            next: null,
            previous: null,
            runs: [RUN_FAILED],
            start: 0,
            total: 1,
            versions: [
              {
                id: "auv_01h455vb4pex5vsknk084sn02q",
                publishedAt: "2026-11-10T10:00:00.000Z",
                versionNumber: 2,
              },
              {
                id: "auv_01h455vb4pex5vsknk084sn02p",
                publishedAt: "2026-11-01T10:00:00.000Z",
                versionNumber: 1,
              },
            ],
          })
      )
    );

    renderWithOrganizations(<RunsHarness />);

    const versionSelect = await screen.findByRole("combobox", {
      name: "Filter by version",
    });

    fireEvent.click(versionSelect);

    await expect(
      screen.findByRole("option", { name: "Version 2" })
    ).resolves.toBeTruthy();
    await expect(
      screen.findByRole("option", { name: "Version 1" })
    ).resolves.toBeTruthy();
  });

  it("forwards stepId from the step filter and clears runId on filter change", async () => {
    const requestedUrls: string[] = [];
    const seenSearches: AutomationDetailSearch[] = [];

    server.use(
      ...baseHandlers(),
      http.get(
        `*/api/organizations/:organizationId/automations/${AUT_ID}/runs`,
        ({ request }) => {
          requestedUrls.push(request.url);
          const url = new URL(request.url);

          return HttpResponse.json({
            next: null,
            previous: null,
            runs:
              url.searchParams.get("stepId") === "wait_1"
                ? [RUN_WAITING]
                : [RUN_FAILED, RUN_WAITING],
            start: 0,
            total: url.searchParams.get("stepId") === "wait_1" ? 1 : 2,
            versions: [],
          });
        }
      ),
      http.get(
        `*/api/organizations/:organizationId/automations/${AUT_ID}/runs/:runId/steps`,
        () => HttpResponse.json([])
      )
    );

    renderWithOrganizations(
      <RunsHarness
        initialSearch={{
          runId: AutomationRunIdSchema.make(RUN_FAILED.id),
          tab: "runs",
        }}
        onSearch={(next) => {
          seenSearches.push(next);
        }}
      />
    );

    const stepSelect = await screen.findByRole("combobox", {
      name: "Filter by step",
    });

    fireEvent.click(stepSelect);

    const waitOption = await screen.findByRole("option", {
      name: /Wait:/u,
    });

    fireEvent.pointerDown(waitOption, { pointerType: "mouse" });
    fireEvent.pointerUp(waitOption, { pointerType: "mouse" });
    fireEvent.click(waitOption);

    await waitFor(() => {
      expect(
        requestedUrls.some((url) => url.includes("stepId=wait_1"))
      ).toBeTruthy();
    });
    expect(seenSearches.at(-1)).toMatchObject({
      runId: undefined,
      stepId: "wait_1",
      tab: "runs",
    });
  });

  it("persists runId in search and opens deep-linked run inspector not on current page", async () => {
    const deepLinkedRunId = "aur_01h455vb4pex5vsknk084sn02w";
    const seenSearches: AutomationDetailSearch[] = [];

    server.use(
      ...baseHandlers(),
      http.get(
        `*/api/organizations/:organizationId/automations/${AUT_ID}/runs`,
        () =>
          HttpResponse.json({
            next: null,
            previous: null,
            runs: [RUN_FAILED],
            start: 0,
            total: 2,
            versions: [],
          })
      ),
      http.get(
        `*/api/organizations/:organizationId/automations/${AUT_ID}/runs/${deepLinkedRunId}/steps`,
        () =>
          HttpResponse.json([
            {
              detail: "Deep-linked step recorded.",
              executedAt: "2026-11-14T15:00:00.000Z",
              runId: deepLinkedRunId,
              status: "completed",
              stepId: "send_1",
            },
          ])
      )
    );

    renderWithOrganizations(
      <div id="main" tabIndex={-1}>
        <RunsHarness
          initialSearch={{
            runId: AutomationRunIdSchema.make(deepLinkedRunId),
            tab: "runs",
          }}
          onSearch={(next) => {
            seenSearches.push(next);
          }}
        />
      </div>
    );

    const inspector = await screen.findByRole("complementary", {
      name: "Run step history",
    });

    await expect(
      within(inspector).findByText("Deep-linked step recorded.")
    ).resolves.toBeTruthy();

    fireEvent.keyDown(window, { key: "Escape" });

    await waitFor(() => {
      expect(
        screen.queryByRole("complementary", { name: "Run step history" })
      ).toBeNull();
    });
    expect(seenSearches.at(-1)).toMatchObject({
      runId: undefined,
      tab: "runs",
    });
    expect(document.activeElement?.id).toBe("main");
  });

  it("writes runId into onSearch when clicking a run row", async () => {
    const seenSearches: AutomationDetailSearch[] = [];

    server.use(
      ...baseHandlers(),
      http.get(
        `*/api/organizations/:organizationId/automations/${AUT_ID}/runs`,
        () =>
          HttpResponse.json({
            next: null,
            previous: null,
            runs: [RUN_FAILED],
            start: 0,
            total: 1,
            versions: [],
          })
      ),
      http.get(
        `*/api/organizations/:organizationId/automations/${AUT_ID}/runs/${RUN_FAILED.id}/steps`,
        () => HttpResponse.json([])
      )
    );

    renderWithOrganizations(
      <RunsHarness
        onSearch={(next) => {
          seenSearches.push(next);
        }}
      />
    );

    const runButton = await screen.findByRole("button", {
      name: /tomasz\.nowak@espresso\.pl/u,
    });

    fireEvent.click(runButton);

    await screen.findByRole("complementary", { name: "Run step history" });
    expect(seenSearches.at(-1)).toMatchObject({
      runId: RUN_FAILED.id,
      tab: "runs",
    });
  });
});

const EMPTY_LOOKUP: AutomationLookup = {
  connections: [],
  domains: [],
  fields: [],
  lists: [],
  tags: [],
};

const EVENT_DEFINITION: AutomationDefinition = {
  entryStepId: StepIdSchema.make("branch_1"),
  steps: [
    {
      condition: {
        kind: "event_property",
        operator: "is_set",
        propertyKey: "plan",
        value: null,
      },
      id: StepIdSchema.make("branch_1"),
      kind: "branch",
      noStepId: null,
      yesStepId: null,
    },
  ],
  trigger: {
    eventName: EventName.make("order_placed"),
    kind: "event_recorded",
    reEntry: "once",
  },
};

const EventTriggerInspectorHarness = () => {
  const [definition, setDefinition] = useState(EVENT_DEFINITION);
  const returnFocusRef = createRef<HTMLElement>();

  return (
    <StepInspector
      automationId={AUT_ID}
      definition={definition}
      lookup={EMPTY_LOOKUP}
      onClose={() => false}
      onDeleteStep={() => {}}
      onMoveStep={() => {}}
      onUpdateStep={(step) =>
        setDefinition((prev) => ({
          ...prev,
          steps: prev.steps.map((item) => (item.id === step.id ? step : item)),
        }))
      }
      onUpdateTrigger={(trigger: AutomationTrigger) =>
        setDefinition((prev) => ({ ...prev, trigger }))
      }
      organization={organization}
      readOnly={false}
      returnFocusRef={returnFocusRef}
      target={{ kind: "trigger" }}
    />
  );
};

const EventBranchInspectorHarness = () => {
  const [definition, setDefinition] = useState(EVENT_DEFINITION);
  const returnFocusRef = createRef<HTMLElement>();

  return (
    <StepInspector
      automationId={AUT_ID}
      definition={definition}
      lookup={EMPTY_LOOKUP}
      onClose={() => false}
      onDeleteStep={() => {}}
      onMoveStep={() => {}}
      onUpdateStep={(step) =>
        setDefinition((prev) => ({
          ...prev,
          steps: prev.steps.map((item) => (item.id === step.id ? step : item)),
        }))
      }
      onUpdateTrigger={(trigger: AutomationTrigger) =>
        setDefinition((prev) => ({ ...prev, trigger }))
      }
      organization={organization}
      readOnly={false}
      returnFocusRef={returnFocusRef}
      target={{ kind: "step", stepId: StepIdSchema.make("branch_1") }}
    />
  );
};

describe("step inspector event suggestions", () => {
  it("fetches org event names for an event trigger and fills the input on click", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get("*/api/organizations/:organizationId/events/names", () =>
        HttpResponse.json([
          {
            lastOccurredAt: "2026-11-15T10:00:00.000Z",
            name: "order_placed",
            propertyKeys: ["currency", "total_cents"],
          },
          {
            lastOccurredAt: "2026-11-14T10:00:00.000Z",
            name: "trial_started",
            propertyKeys: ["tier"],
          },
        ])
      )
    );

    renderWithOrganizations(<EventTriggerInspectorHarness />);

    const suggestion = await screen.findByRole("button", {
      name: "trial_started",
    });

    fireEvent.click(suggestion);

    const input = screen.getByLabelText("Event name");
    expect(input).toHaveProperty("value", "trial_started");
  });

  it("shows known property keys for the trigger event and fills property name on click", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get("*/api/organizations/:organizationId/events/names", () =>
        HttpResponse.json([
          {
            lastOccurredAt: "2026-11-15T10:00:00.000Z",
            name: "order_placed",
            propertyKeys: ["currency", "total_cents"],
          },
          {
            lastOccurredAt: "2026-11-14T10:00:00.000Z",
            name: "trial_started",
            propertyKeys: ["tier"],
          },
        ])
      )
    );

    renderWithOrganizations(<EventBranchInspectorHarness />);

    const propSuggestion = await screen.findByRole("button", {
      name: "total_cents",
    });

    expect(screen.queryByRole("button", { name: "tier" })).toBeNull();
    fireEvent.click(propSuggestion);

    const input = screen.getByLabelText("Property name");
    expect(input).toHaveProperty("value", "total_cents");
  });

  it("rejects overlong and NUL email searches inline in the Runs tab without calling onSearchChange", async () => {
    const onSearchChange = vi.fn<(next: AutomationDetailSearch) => void>();

    server.use(
      ...baseHandlers(),
      http.get(
        `*/api/organizations/:organizationId/automations/${AUT_ID}/runs`,
        () =>
          HttpResponse.json({
            next: null,
            previous: null,
            runs: [RUN_WAITING],
            start: 0,
            total: 1,
            versions: [],
          })
      )
    );

    renderWithOrganizations(
      <AutomationDetailPage
        automationId={AUT_ID}
        onSearchChange={onSearchChange}
        organization={organization}
        search={{ tab: "runs" }}
      />
    );

    const searchInput = await screen.findByLabelText("Search by contact email");
    const submitBtn = screen.getByRole("button", { name: "Search" });

    fireEvent.change(searchInput, { target: { value: "a".repeat(255) } });
    fireEvent.click(submitBtn);

    await expect(
      screen.findByText("Use at most 254 characters.")
    ).resolves.toBeTruthy();
    expect(searchInput.getAttribute("aria-invalid")).toBe("true");
    expect(onSearchChange).not.toHaveBeenCalled();

    fireEvent.change(searchInput, { target: { value: "ada\0@example.com" } });
    fireEvent.click(submitBtn);

    await expect(
      screen.findByText("Search text cannot contain NUL characters.")
    ).resolves.toBeTruthy();
    expect(onSearchChange).not.toHaveBeenCalled();
  });

  it("keeps the Runs filter toolbar mounted while clearing a zero-match filter over placeholder data", async () => {
    const unfilteredGate = Promise.withResolvers<undefined>();

    server.use(
      ...baseHandlers(),
      http.get(
        `*/api/organizations/:organizationId/automations/${AUT_ID}/runs`,
        async ({ request }) => {
          const url = new URL(request.url);

          if (url.searchParams.get("status") === "failed") {
            return HttpResponse.json({
              next: null,
              previous: null,
              runs: [],
              start: 0,
              total: 0,
              versions: [],
            });
          }

          await unfilteredGate.promise;

          return HttpResponse.json({
            next: null,
            previous: null,
            runs: [RUN_WAITING],
            start: 0,
            total: 1,
            versions: [],
          });
        }
      )
    );

    const Harness = () => {
      const [search, setSearch] = useState<AutomationDetailSearch>({
        status: "failed",
        tab: "runs",
      });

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

    const clearBtn = await screen.findByRole("button", {
      name: "Clear filters",
    });

    fireEvent.click(clearBtn);

    await waitFor(() => {
      expect(screen.getByLabelText("Search by contact email")).toBeTruthy();
    });
    expect(screen.queryByText("No runs yet")).toBeNull();

    unfilteredGate.resolve(undefined);

    await expect(
      screen.findByRole("button", { name: /diego\.morales@sunbelt\.io/u })
    ).resolves.toBeTruthy();
  });

  it("invalidates Runs queries when pausing and resuming an automation", async () => {
    let runStatus: "paused" | "waiting" = "waiting";
    let status: "active" | "paused" = "active";
    let runsFetches = 0;

    server.use(
      http.get(
        `*/api/organizations/:organizationId/automations/${AUT_ID}`,
        () => HttpResponse.json({ ...ACTIVE_AUTOMATION, status })
      ),
      http.post(
        `*/api/organizations/:organizationId/automations/${AUT_ID}/pause`,
        () => {
          status = "paused";
          runStatus = "paused";

          return HttpResponse.json({ ...ACTIVE_AUTOMATION, status });
        }
      ),
      http.post(
        `*/api/organizations/:organizationId/automations/${AUT_ID}/resume`,
        () => {
          status = "active";
          runStatus = "waiting";

          return HttpResponse.json({ ...ACTIVE_AUTOMATION, status });
        }
      ),
      http.get(
        `*/api/organizations/:organizationId/automations/${AUT_ID}/runs`,
        () => {
          runsFetches += 1;

          return HttpResponse.json({
            next: null,
            previous: null,
            runs: [{ ...RUN_WAITING, status: runStatus }],
            start: 0,
            total: 1,
            versions: [],
          });
        }
      ),
      ...baseHandlers().filter(
        (handler) =>
          !String(handler.info.path).endsWith(`/automations/${AUT_ID}`)
      )
    );

    renderWithOrganizations(
      <AutomationDetailPage
        automationId={AUT_ID}
        onSearchChange={() => {}}
        organization={organization}
        search={{ tab: "runs" }}
      />
    );

    await screen.findByText("Waiting");
    const fetchesBeforePause = runsFetches;

    fireEvent.click(screen.getByRole("button", { name: "Pause" }));

    await waitFor(() => {
      expect(runsFetches).toBeGreaterThan(fetchesBeforePause);
    });
    await expect(screen.findByText("Paused")).resolves.toBeTruthy();

    const fetchesBeforeResume = runsFetches;
    fireEvent.click(screen.getByRole("button", { name: "Resume" }));

    await waitFor(() => {
      expect(runsFetches).toBeGreaterThan(fetchesBeforeResume);
    });
    await expect(screen.findByText("Waiting")).resolves.toBeTruthy();
  });

  it("keeps focus inside RunHistoryInspector when retrying a failed step history load and uses dialog element on mobile", async () => {
    let failSteps = true;
    window.happyDOM?.setViewport({ height: 844, width: 390 });

    server.use(
      ...baseHandlers(),
      http.get(
        `*/api/organizations/:organizationId/automations/${AUT_ID}/runs`,
        () =>
          HttpResponse.json({
            next: null,
            previous: null,
            runs: [RUN_FAILED],
            start: 0,
            total: 1,
            versions: [],
          })
      ),
      http.get(
        `*/api/organizations/:organizationId/automations/${AUT_ID}/runs/${RUN_FAILED.id}/steps`,
        () =>
          failSteps
            ? HttpResponse.json({ message: "Boom" }, { status: 500 })
            : HttpResponse.json([
                {
                  detail: null,
                  executedAt: "2026-11-14T14:22:30.000Z",
                  runId: RUN_FAILED.id,
                  status: "completed",
                  stepId: "send_1",
                },
              ])
      )
    );

    try {
      renderWithOrganizations(
        <AutomationDetailPage
          automationId={AUT_ID}
          onSearchChange={() => {}}
          organization={organization}
          search={{
            runId: AutomationRunIdSchema.make(RUN_FAILED.id),
            tab: "runs",
          }}
        />
      );

      const dialog = await screen.findByRole("dialog", {
        name: "Run step history",
      });

      expect(dialog.tagName).toBe("DIALOG");
      expect(dialog.getAttribute("aria-modal")).toBe("true");

      const retryBtn = await within(dialog).findByRole("button", {
        name: "Try again",
      });

      retryBtn.focus();
      failSteps = false;
      fireEvent.click(retryBtn);

      await within(dialog).findByText(/Step history \(1 step recorded\)/u);

      const closeBtn = within(dialog).getByRole("button", {
        name: "Close step history",
      });

      expect(dialog.contains(document.activeElement)).toBeTruthy();
      expect(document.activeElement).toBe(closeBtn);
    } finally {
      window.happyDOM?.setViewport({ height: 768, width: 1024 });
    }
  });
});
