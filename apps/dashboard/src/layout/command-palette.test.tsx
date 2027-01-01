import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  makeContactFixture,
  makeListFixture,
} from "../audience/audience.fixture.ts";
import { authClient } from "../auth/auth-client.ts";
import {
  ACME,
  BOLT,
  organizationsHandler,
  renderInAppRouter,
} from "../organizations/test-organizations.tsx";
import { createTestQueryClient } from "../test-query-client.ts";
import { server } from "../test-setup.ts";
import { AppShell } from "./app-shell.tsx";
import {
  ADA_SESSION,
  emptyOrgEndpoints,
  instanceStatusHandler,
} from "./app.fixture.ts";
import { registerLeaveGuard } from "./leave-guard-registry.ts";
import { SignedInApp } from "./signed-in-app.tsx";

const ORGANIZATION = "*/api/organizations/:organizationId";

const makeCampaign = (
  id: string,
  subject: string,
  status: "draft" | "sent" = "sent"
) => ({
  archiveSlug: null,
  archivedAt: null,
  createdAt: "2026-12-01T10:00:00.000Z",
  defaultLocale: "en",
  excludedListIds: [],
  excludedSegmentIds: [],
  format: "html",
  from: null,
  id,
  listIds: [],
  localeVariants: [],
  pauseDetail: null,
  pauseReason: null,
  preheader: null,
  providerConnectionId: null,
  publishedToArchive: false,
  recipients: { failed: 0, sent: status === "sent" ? 42 : 0, total: 42 },
  replyTo: null,
  abState: null,
  abTest: null,
  revision: 1,
  sampleEvaluateAt: null,
  sampleEvaluatedAt: null,
  sampleFirst: false,
  sampleSize: null,
  schedule: null,
  segmentIds: [],
  sendingStartedAt: null,
  sentAt: status === "sent" ? "2026-12-02T10:00:00.000Z" : null,
  status,
  subject,
  trackClicks: false,
  trackOpens: false,
  utmConfig: null,
  warmupCurrentDayLimit: null,
  warmupDay: null,
  warmupDaySentCount: 0,
  warmupNextSliceAt: null,
  warmupRamp: null,
});

const makeContact = (id: string, email: string, listName?: string) =>
  makeContactFixture({
    email,
    id,
    subscriptions:
      listName === undefined
        ? []
        : [
            {
              consentExpiresAt: null,
              consentSource: "member",
              legalBasis: "express",
              consentedAt: "2026-12-01T10:00:00.000Z",
              createdAt: "2026-12-01T10:00:00.000Z",
              listId: "lst_01h455vb4pex5vsknk084sn02q",
              listName,
              status: "subscribed",
              updatedAt: "2026-12-01T10:00:00.000Z",
            },
          ],
  });

const makeList = (id: string, name: string, subscribed = 12) =>
  makeListFixture({
    id,
    name,
    subscriptions: { pending: 0, subscribed, unsubscribed: 0 },
  });

const makeTemplate = (id: string, name: string, subject: string | null) => ({
  createdAt: "2026-12-01T10:00:00.000Z",
  format: "html",
  hasUnpublishedChanges: false,
  id,
  name,
  publishedVersionId: null,
  publishedVersionNumber: null,
  revision: 1,
  subject,
  updatedAt: "2026-12-01T10:00:00.000Z",
  defaultLocale: "en",
  locales: ["en"],
});

const renderPaletteShell = (options?: {
  readonly children?: React.ReactNode;
  readonly initialEntries?: string[];
  readonly organizations?: Parameters<typeof organizationsHandler>[0];
}) => {
  server.use(
    http.get("*/api/auth/get-session", () => HttpResponse.json(ADA_SESSION)),
    organizationsHandler(options?.organizations ?? [ACME])
  );

  const router = renderInAppRouter(
    <SignedInApp>
      <AppShell>
        {options?.children ?? (
          <div>
            <button type="button">Page focus target</button>
          </div>
        )}
      </AppShell>
    </SignedInApp>,
    {
      initialEntries: options?.initialEntries,
      queryClient: createTestQueryClient({ retry: false }),
    }
  );

  act(() => authClient.$store.notify("$sessionSignal"));

  return router;
};

const waitForShellLoaded = async () => {
  await screen.findByRole(
    "button",
    { name: /^Organization:/u },
    { timeout: 3000 }
  );
};

describe("command palette and global keyboard navigation", () => {
  beforeEach(() => {
    window.happyDOM?.setViewport({ height: 900, width: 1440 });
    server.use(...emptyOrgEndpoints(), instanceStatusHandler());
  });

  afterEach(() => {
    vi.useRealTimers();
    sessionStorage.clear();
    localStorage.clear();
  });

  it("opens with Cmd+K and Ctrl+K, closes with Escape, and restores focus to the previously focused element", async () => {
    renderPaletteShell();
    await waitForShellLoaded();

    const trigger = screen.getByRole("button", { name: "Page focus target" });
    trigger.focus();

    fireEvent.keyDown(window, { key: "k", metaKey: true });

    const combobox = await screen.findByRole("combobox", {
      name: "Search commands and workspace",
    });

    expect({
      autocomplete: combobox.getAttribute("aria-autocomplete"),
      expanded: combobox.getAttribute("aria-expanded"),
    }).toStrictEqual({
      autocomplete: "list",
      expanded: "true",
    });

    fireEvent.keyDown(combobox, { key: "Escape" });

    await waitFor(() => {
      expect(
        screen.queryByRole("combobox", {
          name: "Search commands and workspace",
        })
      ).toBeNull();
    });

    await expect.poll(() => document.activeElement).toBe(trigger);

    fireEvent.keyDown(window, { ctrlKey: true, key: "k" });
    await expect(
      screen.findByRole("combobox", { name: "Search commands and workspace" })
    ).resolves.toBeDefined();

    fireEvent.keyDown(window, { ctrlKey: true, key: "k" });
    await waitFor(() => {
      expect(
        screen.queryByRole("combobox", {
          name: "Search commands and workspace",
        })
      ).toBeNull();
    });
  });

  it("yields Cmd/Ctrl+K when defaultPrevented or originating inside mailquilt-editor or contenteditable", async () => {
    renderPaletteShell({
      children: (
        <div>
          <div contentEditable suppressContentEditableWarning>
            Editable block
          </div>
          <div data-testid="editor-host" />
        </div>
      ),
    });

    await waitForShellLoaded();

    const editable = screen.getByText("Editable block");
    editable.focus();
    fireEvent.keyDown(editable, { bubbles: true, key: "k", metaKey: true });

    const afterEditable = screen.queryByRole("combobox", {
      name: "Search commands and workspace",
    });

    const preventedEvent = new KeyboardEvent("keydown", {
      bubbles: true,
      cancelable: true,
      key: "k",
      metaKey: true,
    });

    preventedEvent.preventDefault();
    window.dispatchEvent(preventedEvent);

    const afterPrevented = screen.queryByRole("combobox", {
      name: "Search commands and workspace",
    });

    const host = screen.getByTestId("editor-host");
    const editorEl = document.createElement("mailquilt-editor");
    const shadow = editorEl.attachShadow({ mode: "open" });
    const inner = document.createElement("div");
    inner.setAttribute("contenteditable", "true");
    shadow.append(inner);
    host.append(editorEl);

    const shadowEvent = new KeyboardEvent("keydown", {
      bubbles: true,
      cancelable: true,
      composed: true,
      ctrlKey: true,
      key: "k",
    });

    inner.dispatchEvent(shadowEvent);

    expect({
      afterEditable,
      afterPrevented,
      afterShadow: screen.queryByRole("combobox", {
        name: "Search commands and workspace",
      }),
      shadowDefaultPrevented: shadowEvent.defaultPrevented,
    }).toStrictEqual({
      afterEditable: null,
      afterPrevented: null,
      afterShadow: null,
      shadowDefaultPrevented: false,
    });
  });

  it.each([
    ["c", "/campaigns"],
    ["a", "/automations"],
    ["l", "/lists"],
    ["t", "/templates"],
    ["o", "/contacts"],
    ["s", "/settings"],
    ["h", "/"],
  ] as const)(
    "navigates via g + %s chord to %s",
    async (secondKey, expectedPath) => {
      const startPath = expectedPath === "/" ? "/campaigns" : "/";
      const router = renderPaletteShell({ initialEntries: [startPath] });

      await waitForShellLoaded();

      fireEvent.keyDown(window, { key: "g" });
      fireEvent.keyDown(window, { key: secondKey });

      await expect
        .poll(() => router.state.location.pathname)
        .toBe(expectedPath);
    }
  );

  it("expires g chords after timeout, navigates via c, opens ? shortcuts on desktop, and suppresses inside inputs", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });

    const router = renderPaletteShell({
      children: (
        <div>
          <label htmlFor="draft-input">Draft title</label>
          <input id="draft-input" type="text" />
        </div>
      ),
      initialEntries: ["/"],
    });

    await waitForShellLoaded();

    fireEvent.keyDown(window, { key: "g" });
    act(() => {
      vi.advanceTimersByTime(1100);
    });
    fireEvent.keyDown(window, { key: "s" });
    expect(router.state.location.pathname).toBe("/");

    fireEvent.keyDown(window, { key: "c" });
    await expect
      .poll(() => router.state.location.pathname)
      .toBe("/campaigns/new");

    const input = screen.getByLabelText("Draft title");
    input.focus();
    fireEvent.keyDown(input, { bubbles: true, key: "g" });
    fireEvent.keyDown(input, { bubbles: true, key: "h" });
    fireEvent.keyDown(input, { bubbles: true, key: "?" });

    expect({
      pathnameAfterInputKeys: router.state.location.pathname,
      shortcutsDialogWhileTyping: screen.queryByRole("dialog", {
        name: "Keyboard shortcuts",
      }),
    }).toStrictEqual({
      pathnameAfterInputKeys: "/campaigns/new",
      shortcutsDialogWhileTyping: null,
    });

    input.blur();
    fireEvent.keyDown(window, { key: "?", shiftKey: true });

    const shortcutsDialog = await screen.findByRole("dialog", {
      name: "Keyboard shortcuts",
    });

    expect({
      hasCampaigns:
        within(shortcutsDialog).queryByText("Go to Campaigns") !== null,
      hasCommandPalette:
        within(shortcutsDialog).queryByText("Open command palette") !== null,
      hasNewCampaign:
        within(shortcutsDialog).queryByText("New campaign") !== null,
      hasUnimplementedNextRow:
        within(shortcutsDialog).queryByText("Next row") !== null,
    }).toStrictEqual({
      hasCampaigns: true,
      hasCommandPalette: true,
      hasNewCampaign: true,
      hasUnimplementedNextRow: false,
    });

    fireEvent.keyDown(shortcutsDialog, { key: "Escape" });
    await waitFor(() => {
      expect(
        screen.queryByRole("dialog", { name: "Keyboard shortcuts" })
      ).toBeNull();
    });
  });

  it("ignores non-modal toast notifications and closed overlays while blocking single-key shortcuts when a dialog, select listbox, popover, or IME composition is active", async () => {
    const router = renderPaletteShell({
      children: (
        <div>
          <section aria-label="Notifications">
            {/* oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- WARNING: mirrors Base UI Toast.Root's explicit role="dialog" attribute. */}
            <div aria-modal="false" role="dialog">
              Saved changes
            </div>
          </section>
          {/* oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- WARNING: mirrors kept-mounted closed Base UI dialog markup. */}
          <div data-closed="" hidden role="dialog">
            Closed dialog
          </div>
          <div data-testid="overlay-slot" />
        </div>
      ),
      initialEntries: ["/"],
    });

    await waitForShellLoaded();

    const composingEvent = new KeyboardEvent("keydown", {
      bubbles: true,
      cancelable: true,
      isComposing: true,
      key: "c",
    });

    window.dispatchEvent(composingEvent);
    expect(router.state.location.pathname).toBe("/");

    const slot = screen.getByTestId("overlay-slot");
    const positioner = document.createElement("div");
    positioner.dataset.side = "bottom";
    const listbox = document.createElement("div");
    listbox.setAttribute("role", "listbox");
    positioner.append(listbox);
    slot.append(positioner);

    fireEvent.keyDown(window, { key: "c" });
    fireEvent.keyDown(window, { key: "?", shiftKey: true });

    expect({
      pathnameWithOpenSelect: router.state.location.pathname,
      shortcutsWithOpenSelect: screen.queryByRole("dialog", {
        name: "Keyboard shortcuts",
      }),
    }).toStrictEqual({
      pathnameWithOpenSelect: "/",
      shortcutsWithOpenSelect: null,
    });

    positioner.remove();

    const popover = document.createElement("div");
    popover.dataset.kumoComponent = "Popover";
    popover.dataset.kumoPart = "popup";
    slot.append(popover);

    fireEvent.keyDown(window, { key: "c" });
    expect(router.state.location.pathname).toBe("/");

    popover.remove();

    fireEvent.keyDown(window, { key: "?", shiftKey: true });

    await expect(
      screen.findByRole("dialog", { name: "Keyboard shortcuts" })
    ).resolves.toBeDefined();
  });

  it("enforces ARIA combobox/listbox/group/option ownership and wraps keyboard navigation", async () => {
    const router = renderPaletteShell({
      initialEntries: ["/"],
      organizations: [ACME, BOLT],
    });

    await waitForShellLoaded();

    fireEvent.click(screen.getByRole("button", { name: /^Search \(/u }));

    const combobox = await screen.findByRole("combobox", {
      name: "Search commands and workspace",
    });

    const listbox = screen.getByRole("listbox", { name: "Search results" });
    const options = within(listbox).getAllByRole("option");

    const ariaStructureValid = [...listbox.children].every((child) => {
      const labelId = child.getAttribute("aria-labelledby");

      const validChildren = [...child.children].every((groupChild) =>
        ["presentation", "option"].includes(
          groupChild.getAttribute("role") ?? ""
        )
      );

      return (
        child.getAttribute("role") === "group" &&
        labelId !== null &&
        document.querySelector(`#${CSS.escape(labelId)}`) !== null &&
        validChildren
      );
    });

    fireEvent.keyDown(combobox, { key: "ArrowUp" });
    const afterArrowUp = combobox.getAttribute("aria-activedescendant");

    fireEvent.keyDown(combobox, { key: "ArrowDown" });
    const afterArrowDown = combobox.getAttribute("aria-activedescendant");

    fireEvent.keyDown(combobox, { key: "End" });
    const afterEnd = combobox.getAttribute("aria-activedescendant");

    fireEvent.keyDown(combobox, { key: "Home" });
    const afterHome = combobox.getAttribute("aria-activedescendant");

    expect({
      afterArrowDown,
      afterArrowUp,
      afterEnd,
      afterHome,
      ariaControlsMatchesListbox:
        combobox.getAttribute("aria-controls") === listbox.id,
      ariaStructureValid,
      firstOptionSelected: options[0]?.getAttribute("aria-selected"),
    }).toStrictEqual({
      afterArrowDown: options[0]?.id,
      afterArrowUp: options.at(-1)?.id,
      afterEnd: options.at(-1)?.id,
      afterHome: options[0]?.id,
      ariaControlsMatchesListbox: true,
      ariaStructureValid: true,
      firstOptionSelected: "true",
    });

    fireEvent.keyDown(combobox, { key: "Enter" });
    await expect
      .poll(() => router.state.location.pathname)
      .toBe("/campaigns/new");
  });

  it("switches organizations from the command palette and opens the keyboard shortcuts dialog from its footer", async () => {
    renderPaletteShell({
      initialEntries: ["/"],
      organizations: [ACME, BOLT],
    });

    await waitForShellLoaded();

    fireEvent.keyDown(window, { key: "k", metaKey: true });
    await screen.findByRole("combobox", {
      name: "Search commands and workspace",
    });

    fireEvent.click(screen.getByRole("option", { name: /Bolt Weekly/u }));

    await expect(
      screen.findByRole("button", { name: /^Organization: Bolt Weekly/u })
    ).resolves.toBeDefined();

    fireEvent.keyDown(window, { key: "k", metaKey: true });
    await screen.findByRole("combobox", {
      name: "Search commands and workspace",
    });

    fireEvent.click(screen.getByRole("button", { name: /\? Shortcuts/u }));

    await expect(
      screen.findByRole("dialog", { name: "Keyboard shortcuts" })
    ).resolves.toBeDefined();
  });

  it("shows loading and no-matches states and clears search back to focus", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const pendingSearch = Promise.withResolvers<undefined>();

    server.use(
      http.get(`${ORGANIZATION}/campaigns`, async ({ request }) => {
        if (new URL(request.url).searchParams.get("search") === "slow-query") {
          await pendingSearch.promise;
        }

        return HttpResponse.json({
          campaigns: [],
          next: null,
          previous: null,
          start: 0,
          total: 0,
        });
      })
    );

    renderPaletteShell();
    await waitForShellLoaded();

    fireEvent.keyDown(window, { key: "k", metaKey: true });

    const combobox = await screen.findByRole<HTMLInputElement>("combobox", {
      name: "Search commands and workspace",
    });

    fireEvent.change(combobox, { target: { value: "slow-query" } });

    expect({
      ariaControlsWhileLoading: combobox.getAttribute("aria-controls"),
      ariaExpandedWhileLoading: combobox.getAttribute("aria-expanded"),
      loadingVisible:
        screen.queryByText(
          "Searching campaigns, lists, templates, and contacts..."
        ) !== null,
    }).toStrictEqual({
      ariaControlsWhileLoading: null,
      ariaExpandedWhileLoading: "false",
      loadingVisible: true,
    });

    act(() => {
      vi.advanceTimersByTime(220);
      pendingSearch.resolve(undefined);
    });

    await expect(
      screen.findByText(/No matches for “slow-query”/u)
    ).resolves.toBeDefined();

    expect(combobox.getAttribute("aria-expanded")).toBe("false");

    fireEvent.click(screen.getByRole("button", { name: "Clear search" }));

    expect({
      focused: document.activeElement === combobox,
      value: combobox.value,
    }).toStrictEqual({
      focused: true,
      value: "",
    });
  });

  it("debounces live API search across campaigns, contacts, lists, and templates and recovers from partial errors", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const seenCampaignQueries: string[] = [];
    const seenTemplateQueries: string[] = [];

    server.use(
      http.get(`${ORGANIZATION}/campaigns`, ({ request }) => {
        const search = new URL(request.url).searchParams.get("search") ?? "";
        seenCampaignQueries.push(search);

        if (search === "spring") {
          return HttpResponse.json({
            campaigns: [
              makeCampaign(
                "cmp_01h455vb4pex5vsknk084sn02q",
                "Spring single-origin harvest is live",
                "sent"
              ),
              makeCampaign(
                "cmp_01h455vb4pex5vsknk084sn02r",
                "Spring tasting notes draft",
                "draft"
              ),
            ],
            next: null,
            previous: null,
            start: 0,
            total: 2,
          });
        }

        return HttpResponse.json({
          campaigns: [],
          next: null,
          previous: null,
          start: 0,
          total: 0,
        });
      }),
      http.get(`${ORGANIZATION}/contacts`, ({ request }) => {
        const search = new URL(request.url).searchParams.get("search") ?? "";

        if (search === "spring") {
          return HttpResponse.json({
            contacts: [
              makeContact(
                "cnt_01h455vb4pex5vsknk084sn02q",
                "spring@nordicpay.se",
                "Weekly Dispatch"
              ),
            ],
            next: null,
            previous: null,
            start: 0,
            total: 1,
          });
        }

        if (search === "partial-fail") {
          return HttpResponse.error();
        }

        return HttpResponse.json({
          contacts: [],
          next: null,
          previous: null,
          start: 0,
          total: 0,
        });
      }),
      http.get(`${ORGANIZATION}/lists`, () =>
        HttpResponse.json([
          makeList("lst_01h455vb4pex5vsknk084sn02q", "Spring Club", 128),
        ])
      ),
      http.get(`${ORGANIZATION}/templates`, ({ request }) => {
        const search = new URL(request.url).searchParams.get("search") ?? "";
        seenTemplateQueries.push(search);

        if (search === "spring" || search === "partial-fail") {
          return HttpResponse.json({
            next: null,
            previous: null,
            start: 0,
            templates: [
              makeTemplate(
                "tpl_01h455vb4pex5vsknk084sn02q",
                "Spring Welcome",
                "Welcome to Spring"
              ),
            ],
            total: 1,
          });
        }

        return HttpResponse.json({
          next: null,
          previous: null,
          start: 0,
          templates: [],
          total: 0,
        });
      })
    );

    renderPaletteShell();
    await waitForShellLoaded();

    fireEvent.keyDown(window, { key: "k", metaKey: true });

    const combobox = await screen.findByRole("combobox", {
      name: "Search commands and workspace",
    });

    fireEvent.change(combobox, { target: { value: "spring" } });
    act(() => {
      vi.advanceTimersByTime(220);
    });

    await Promise.all([
      screen.findByRole("option", {
        name: /Spring single-origin harvest is live/u,
      }),
      screen.findByRole("option", { name: /spring@nordicpay\.se/u }),
      screen.findByRole("option", { name: /Spring Club/u }),
      screen.findByRole("option", { name: /Spring Welcome/u }),
    ]);

    expect({
      campaignQuerySent: seenCampaignQueries.includes("spring"),
      hasContact:
        screen.queryByRole("option", { name: /spring@nordicpay\.se/u }) !==
        null,
      hasList: screen.queryByRole("option", { name: /Spring Club/u }) !== null,
      hasTemplate:
        screen.queryByRole("option", { name: /Spring Welcome/u }) !== null,
      templateQuerySent: seenTemplateQueries.includes("spring"),
    }).toStrictEqual({
      campaignQuerySent: true,
      hasContact: true,
      hasList: true,
      hasTemplate: true,
      templateQuerySent: true,
    });

    fireEvent.change(combobox, { target: { value: "" } });
    fireEvent.change(combobox, { target: { value: "zzzz-new" } });

    expect(
      screen.queryByRole("option", {
        name: /Spring single-origin harvest is live/u,
      })
    ).toBeNull();

    fireEvent.change(combobox, { target: { value: "partial-fail" } });
    act(() => {
      vi.advanceTimersByTime(220);
    });

    await expect(
      screen.findByRole("option", { name: /Spring Welcome/u })
    ).resolves.toBeDefined();
    await expect(
      screen.findByText("Couldn’t search contacts right now.")
    ).resolves.toBeDefined();
  });

  it("preserves original focus target when switching from shortcuts dialog to command palette with Cmd+K", async () => {
    renderPaletteShell();
    await waitForShellLoaded();

    const trigger = screen.getByRole("button", { name: "Page focus target" });
    trigger.focus();

    fireEvent.keyDown(window, { key: "?", shiftKey: true });
    await screen.findByRole("dialog", { name: "Keyboard shortcuts" });

    fireEvent.keyDown(window, { key: "k", metaKey: true });

    const combobox = await screen.findByRole("combobox", {
      name: "Search commands and workspace",
    });

    await waitFor(() => {
      expect(
        screen.queryByRole("dialog", { name: "Keyboard shortcuts" })
      ).toBeNull();
    });

    await expect.poll(() => document.activeElement).toBe(combobox);

    fireEvent.keyDown(combobox, { key: "Escape" });

    await waitFor(() => {
      expect(
        screen.queryByRole("combobox", {
          name: "Search commands and workspace",
        })
      ).toBeNull();
    });

    await expect.poll(() => document.activeElement).toBe(trigger);
  });

  it("opens from the mobile topbar Search button on phone viewports and disables ? shortcuts sheet on phone", async () => {
    window.happyDOM?.setViewport({ height: 844, width: 390 });
    renderPaletteShell();
    await screen.findByRole(
      "button",
      { name: "Page focus target" },
      { timeout: 3000 }
    );

    const mobileSearchButton = screen.getByRole("button", { name: "Search" });

    fireEvent.keyDown(window, { key: "?", shiftKey: true });
    expect(
      screen.queryByRole("dialog", { name: "Keyboard shortcuts" })
    ).toBeNull();

    fireEvent.click(mobileSearchButton);

    await expect(
      screen.findByRole("combobox", { name: "Search commands and workspace" })
    ).resolves.toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: "Close search" }));

    await waitFor(() => {
      expect(
        screen.queryByRole("combobox", {
          name: "Search commands and workspace",
        })
      ).toBeNull();
    });
  });

  it("blocks single-key shortcuts while focused inside a native dialog[open]", async () => {
    const router = renderPaletteShell({
      children: (
        <dialog aria-label="Native modal" aria-modal="true" open>
          <button type="button">Inside native dialog</button>
        </dialog>
      ),
      initialEntries: ["/lists"],
    });

    await waitForShellLoaded();

    const insideButton = screen.getByRole("button", {
      name: "Inside native dialog",
    });

    insideButton.focus();

    fireEvent.keyDown(insideButton, { bubbles: true, key: "c" });
    fireEvent.keyDown(insideButton, {
      bubbles: true,
      key: "?",
      shiftKey: true,
    });
    fireEvent.keyDown(insideButton, { bubbles: true, key: "g" });
    fireEvent.keyDown(insideButton, { bubbles: true, key: "h" });

    expect(router.state.location.pathname).toBe("/lists");
    expect(
      screen.queryByRole("dialog", { name: "Keyboard shortcuts" })
    ).toBeNull();
  });

  it("blocks Cmd/Ctrl+K when another modal dialog, alertdialog, or dialog[open] is open", async () => {
    renderPaletteShell({
      children: (
        <div>
          <button type="button">Page focus target</button>
          <div aria-modal="true" role="alertdialog">
            Destructive action
          </div>
          <section aria-label="Notifications">
            <div aria-modal="false" role="alertdialog">
              Toast
            </div>
          </section>
        </div>
      ),
    });

    await waitForShellLoaded();

    fireEvent.keyDown(window, { key: "k", metaKey: true });
    expect(
      screen.queryByRole("combobox", { name: "Search commands and workspace" })
    ).toBeNull();

    screen.getByText("Destructive action").remove();

    const nativeModal = document.createElement("dialog");
    nativeModal.setAttribute("open", "");
    nativeModal.setAttribute("aria-modal", "true");
    document.body.append(nativeModal);

    fireEvent.keyDown(window, { ctrlKey: true, key: "k" });
    expect(
      screen.queryByRole("combobox", { name: "Search commands and workspace" })
    ).toBeNull();

    nativeModal.remove();

    fireEvent.keyDown(window, { key: "k", metaKey: true });
    await expect(
      screen.findByRole("combobox", { name: "Search commands and workspace" })
    ).resolves.toBeDefined();
  });

  it("skips requestLeaveWithUnsavedChanges for same-location shortcuts and CommandPalette navigation", async () => {
    let leaveRequests = 0;

    const unregister = registerLeaveGuard({
      allowNextNavigation: () => {},
      requestLeave: () => {
        leaveRequests += 1;

        return true;
      },
    });

    try {
      renderPaletteShell({ initialEntries: ["/campaigns/new"] });
      await waitForShellLoaded();

      fireEvent.keyDown(window, { key: "c" });
      expect(leaveRequests).toBe(0);

      fireEvent.keyDown(window, { key: "k", metaKey: true });

      const combobox = await screen.findByRole("combobox", {
        name: "Search commands and workspace",
      });

      fireEvent.change(combobox, { target: { value: "New campaign" } });
      fireEvent.click(
        await screen.findByRole("option", { name: /New campaign/u })
      );

      await waitFor(() => {
        expect(
          screen.queryByRole("combobox", {
            name: "Search commands and workspace",
          })
        ).toBeNull();
      });

      expect(leaveRequests).toBe(0);
    } finally {
      unregister();
    }
  });

  it("restores focus when reopening CommandPalette with Cmd+K during shortcuts handoff", async () => {
    renderPaletteShell();
    await waitForShellLoaded();

    const trigger = screen.getByRole("button", { name: "Page focus target" });
    trigger.focus();

    fireEvent.keyDown(window, { key: "k", metaKey: true });
    await screen.findByRole("combobox", {
      name: "Search commands and workspace",
    });

    fireEvent.click(screen.getByRole("button", { name: /\? Shortcuts/u }));

    await screen.findByRole("dialog", { name: "Keyboard shortcuts" });

    fireEvent.keyDown(window, { key: "k", metaKey: true });

    const reopenedCombobox = await screen.findByRole("combobox", {
      name: "Search commands and workspace",
    });

    fireEvent.keyDown(reopenedCombobox, { key: "Escape" });

    await waitFor(() => {
      expect(
        screen.queryByRole("combobox", {
          name: "Search commands and workspace",
        })
      ).toBeNull();
    });

    await expect.poll(() => document.activeElement).toBe(trigger);
  });
});
