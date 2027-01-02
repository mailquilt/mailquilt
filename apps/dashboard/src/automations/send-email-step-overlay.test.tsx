import {
  CampaignHtml,
  CampaignSubject,
  MailAddress,
  StepIdSchema,
} from "@repo/domain";
import type { AutomationSendStep } from "@repo/domain";
import { QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { createRef, useState } from "react";
import { describe, expect, it, vi } from "vitest";

import { homeInstanceHandler } from "../home/home.fixture.ts";
import {
  ACME,
  renderWithOrganizations,
} from "../organizations/test-organizations.tsx";
import { createTestQueryClient } from "../test-query-client.ts";
import { server } from "../test-setup.ts";
import { SendStepEmailEditorDialog } from "./send-email-dialogs.tsx";
import { AUTOMATION_ORGANIZATION } from "./test-automations.ts";

const SEND_STEP: AutomationSendStep = {
  document: null,
  format: "html",
  fromEmail: MailAddress.make("hello@fernhillcoffee.com"),
  fromName: null,
  html: CampaignHtml.make("<p>Hello</p>"),
  id: StepIdSchema.make("send_1"),
  kind: "send",
  markdown: null,
  nextStepId: null,
  preheader: null,
  providerConnectionId: null,
  replyTo: null,
  subject: CampaignSubject.make("Welcome"),
  text: "Hello",
  trackClicks: false,
  trackOpens: false,
};

const InertInspectorHarness = () => {
  const [editorOpen, setEditorOpen] = useState(false);
  const triggerRef = createRef<HTMLButtonElement>();

  return (
    <QueryClientProvider client={createTestQueryClient({ retry: false })}>
      <dialog
        aria-hidden={editorOpen || undefined}
        aria-label="Step inspector"
        aria-modal="true"
        inert={editorOpen}
        open
      >
        <button
          onClick={() => setEditorOpen(true)}
          ref={triggerRef}
          type="button"
        >
          Edit email
        </button>
      </dialog>
      <SendStepEmailEditorDialog
        fields={[]}
        finalFocus={triggerRef}
        initialDocument={null}
        onClose={() => setEditorOpen(false)}
        onSave={vi.fn<() => void>()}
        open={editorOpen}
        organization={AUTOMATION_ORGANIZATION}
        step={SEND_STEP}
      />
    </QueryClientProvider>
  );
};

describe("SendStepEmailEditorDialog overlay focus", () => {
  it("yields Tab and Escape to a sibling open modal dialog", () => {
    server.use(homeInstanceHandler());
    const onClose = vi.fn<() => void>();
    const finalFocus = createRef<HTMLElement>();

    render(
      <QueryClientProvider client={createTestQueryClient({ retry: false })}>
        <SendStepEmailEditorDialog
          fields={[]}
          finalFocus={finalFocus}
          initialDocument={null}
          onClose={onClose}
          onSave={vi.fn<() => void>()}
          open
          organization={AUTOMATION_ORGANIZATION}
          step={SEND_STEP}
        />
        <div aria-modal="true" role="alertdialog">
          <button type="button">Confirm update</button>
        </div>
      </QueryClientProvider>
    );

    const siblingButton = screen.getByRole("button", {
      name: "Confirm update",
    });

    siblingButton.focus();

    const tabEvent = new KeyboardEvent("keydown", {
      bubbles: true,
      cancelable: true,
      key: "Tab",
    });

    window.dispatchEvent(tabEvent);

    expect(tabEvent.defaultPrevented).toBeFalsy();
    expect(document.activeElement).toBe(siblingButton);

    fireEvent.keyDown(window, { key: "Escape" });

    expect(onClose).not.toHaveBeenCalled();
  });

  it("keeps Tab trap and Escape active when a preceding mobile inspector dialog is aria-hidden and inert", () => {
    server.use(homeInstanceHandler());
    const onClose = vi.fn<() => void>();
    const finalFocus = createRef<HTMLElement>();

    render(
      <QueryClientProvider client={createTestQueryClient({ retry: false })}>
        <dialog
          aria-hidden="true"
          aria-label="Step inspector"
          aria-modal="true"
          inert
          open
        >
          <button type="button">Inspector close</button>
        </dialog>
        <SendStepEmailEditorDialog
          fields={[]}
          finalFocus={finalFocus}
          initialDocument={null}
          onClose={onClose}
          onSave={vi.fn<() => void>()}
          open
          organization={AUTOMATION_ORGANIZATION}
          step={SEND_STEP}
        />
      </QueryClientProvider>
    );

    const editorDialog = screen.getByRole("dialog", {
      name: "Edit email content",
    });

    const inspectorButton = screen.getByRole("button", {
      hidden: true,
      name: "Inspector close",
    });

    inspectorButton.focus();

    expect(document.activeElement).not.toBe(inspectorButton);

    const active = document.activeElement;

    if (active instanceof HTMLElement) {
      active.blur();
    }

    const trapEvent = new KeyboardEvent("keydown", {
      bubbles: true,
      cancelable: true,
      key: "Tab",
    });

    window.dispatchEvent(trapEvent);

    expect(trapEvent.defaultPrevented).toBeTruthy();
    expect(editorDialog.contains(document.activeElement)).toBeTruthy();

    fireEvent.keyDown(window, { key: "Escape" });

    expect(onClose).toHaveBeenCalledOnce();
  });

  it("keeps Tab trap and Escape active when a preceding dialog lacks aria-hidden", () => {
    server.use(homeInstanceHandler());
    const onClose = vi.fn<() => void>();
    const finalFocus = createRef<HTMLElement>();

    render(
      <QueryClientProvider client={createTestQueryClient({ retry: false })}>
        <dialog aria-label="Step inspector" aria-modal="true" open>
          <button type="button">Inspector close</button>
        </dialog>
        <SendStepEmailEditorDialog
          fields={[]}
          finalFocus={finalFocus}
          initialDocument={null}
          onClose={onClose}
          onSave={vi.fn<() => void>()}
          open
          organization={AUTOMATION_ORGANIZATION}
          step={SEND_STEP}
        />
      </QueryClientProvider>
    );

    const editorDialog = screen.getByRole("dialog", {
      name: "Edit email content",
    });

    const visibleInspectorButton = screen.getByRole("button", {
      name: "Inspector close",
    });

    visibleInspectorButton.focus();

    const precedingTrapEvent = new KeyboardEvent("keydown", {
      bubbles: true,
      cancelable: true,
      key: "Tab",
    });

    window.dispatchEvent(precedingTrapEvent);

    expect(precedingTrapEvent.defaultPrevented).toBeTruthy();
    expect(editorDialog.contains(document.activeElement)).toBeTruthy();

    fireEvent.keyDown(window, { key: "Escape" });

    expect(onClose).toHaveBeenCalledOnce();
  });

  it("yields Tab and Escape to a following portaled role=dialog even with a preceding inspector dialog", () => {
    server.use(homeInstanceHandler());
    const onClose = vi.fn<() => void>();
    const finalFocus = createRef<HTMLElement>();

    render(
      <QueryClientProvider client={createTestQueryClient({ retry: false })}>
        <dialog
          aria-hidden="true"
          aria-label="Step inspector"
          aria-modal="true"
          inert
          open
        >
          <button type="button">Inspector close</button>
        </dialog>
        <SendStepEmailEditorDialog
          fields={[]}
          finalFocus={finalFocus}
          initialDocument={null}
          onClose={onClose}
          onSave={vi.fn<() => void>()}
          open
          organization={AUTOMATION_ORGANIZATION}
          step={SEND_STEP}
        />
      </QueryClientProvider>
    );

    const portaledDialog = document.createElement("div");
    portaledDialog.setAttribute("role", "dialog");
    portaledDialog.setAttribute("aria-modal", "true");
    const portaledButton = document.createElement("button");
    portaledButton.type = "button";
    portaledButton.textContent = "Portaled action";
    portaledDialog.append(portaledButton);
    document.body.append(portaledDialog);

    try {
      portaledButton.focus();

      const yieldedTabEvent = new KeyboardEvent("keydown", {
        bubbles: true,
        cancelable: true,
        key: "Tab",
      });

      window.dispatchEvent(yieldedTabEvent);

      expect(yieldedTabEvent.defaultPrevented).toBeFalsy();
      expect(document.activeElement).toBe(portaledButton);

      fireEvent.keyDown(window, { key: "Escape" });

      expect(onClose).not.toHaveBeenCalled();
    } finally {
      portaledDialog.remove();
    }
  });

  it("restores focus to the trigger button inside an inert mobile inspector dialog after closing", () => {
    server.use(homeInstanceHandler());
    render(<InertInspectorHarness />);

    const trigger = screen.getByRole("button", { name: "Edit email" });

    trigger.focus();
    fireEvent.click(trigger);

    expect(
      screen.getByRole("dialog", { name: "Edit email content" })
    ).toBeDefined();

    fireEvent.keyDown(window, { key: "Escape" });

    expect(
      screen.queryByRole("dialog", { name: "Edit email content" })
    ).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it("yields Tab and Shift+Tab inside LinkTriggerInsertPopover without closing it or stealing focus back into the dialog", async () => {
    const activeLinkTrigger = {
      createdAt: "2026-12-01T10:00:00.000Z",
      id: "aut_01h455vb4pex5vsknk084sn02a",
      name: "Pricing CTA",
      providerConnectionId: null,
      publishedVersionId: "auv_01h455vb4pex5vsknk084sn02a",
      publishedVersionNumber: 1,
      status: "active",
      triggerKind: "link_clicked",
      triggerUrl: "https://example.com/pricing",
      updatedAt: "2026-12-01T10:00:00.000Z",
    };

    server.use(
      homeInstanceHandler(),
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get("*/api/organizations/:organizationId/automations", () =>
        HttpResponse.json([activeLinkTrigger])
      )
    );

    const onClose = vi.fn<() => void>();
    const finalFocus = createRef<HTMLElement>();

    renderWithOrganizations(
      <SendStepEmailEditorDialog
        fields={[]}
        finalFocus={finalFocus}
        initialDocument={null}
        onClose={onClose}
        onSave={vi.fn<() => void>()}
        open
        organization={AUTOMATION_ORGANIZATION}
        step={SEND_STEP}
      />,
      { initialEntries: ["/automations/aut_01h455vb4pex5vsknk084sn02a"] }
    );

    fireEvent.click(
      await screen.findByRole("button", { name: "Insert link trigger" })
    );

    const triggerItem = await screen.findByRole("button", {
      name: /^Pricing CTA/u,
    });

    const copyButton = screen.getByRole("button", {
      name: "Copy URL for Pricing CTA",
    });

    const manageLink = screen.getByRole("link", { name: "Manage" });

    for (const target of [manageLink, triggerItem, copyButton]) {
      target.focus();

      const forwardTab = new KeyboardEvent("keydown", {
        bubbles: true,
        cancelable: true,
        key: "Tab",
      });

      window.dispatchEvent(forwardTab);

      expect(forwardTab.defaultPrevented).toBeFalsy();
      expect(document.activeElement).toBe(target);

      const backwardTab = new KeyboardEvent("keydown", {
        bubbles: true,
        cancelable: true,
        key: "Tab",
        shiftKey: true,
      });

      window.dispatchEvent(backwardTab);

      expect(backwardTab.defaultPrevented).toBeFalsy();
      expect(document.activeElement).toBe(target);
    }

    expect(
      screen.queryByRole("button", { name: /^Pricing CTA/u })
    ).not.toBeNull();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("yields Tab on the Retry button inside LinkTriggerInsertPopover when automations fail to load", async () => {
    server.use(
      homeInstanceHandler(),
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get("*/api/organizations/:organizationId/automations", () =>
        HttpResponse.json({ message: "boom" }, { status: 500 })
      )
    );

    const finalFocus = createRef<HTMLElement>();

    renderWithOrganizations(
      <SendStepEmailEditorDialog
        fields={[]}
        finalFocus={finalFocus}
        initialDocument={null}
        onClose={vi.fn<() => void>()}
        onSave={vi.fn<() => void>()}
        open
        organization={AUTOMATION_ORGANIZATION}
        step={SEND_STEP}
      />
    );

    fireEvent.click(
      await screen.findByRole("button", { name: "Insert link trigger" })
    );

    const retryButton = await screen.findByRole("button", {
      name: "Try again",
    });

    retryButton.focus();

    const tabEvent = new KeyboardEvent("keydown", {
      bubbles: true,
      cancelable: true,
      key: "Tab",
    });

    window.dispatchEvent(tabEvent);

    expect(tabEvent.defaultPrevented).toBeFalsy();
    expect(document.activeElement).toBe(retryButton);
  });

  it("keeps unapplied email edits intact when clicking Manage inside LinkTriggerInsertPopover", async () => {
    server.use(
      homeInstanceHandler(),
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get("*/api/organizations/:organizationId/automations", () =>
        HttpResponse.json([])
      )
    );

    const onClose = vi.fn<() => void>();
    const finalFocus = createRef<HTMLElement>();

    const router = renderWithOrganizations(
      <SendStepEmailEditorDialog
        fields={[]}
        finalFocus={finalFocus}
        initialDocument={null}
        onClose={onClose}
        onSave={vi.fn<() => void>()}
        open
        organization={AUTOMATION_ORGANIZATION}
        step={SEND_STEP}
      />,
      { initialEntries: ["/automations/aut_01h455vb4pex5vsknk084sn02a"] }
    );

    const htmlInput =
      await screen.findByLabelText<HTMLTextAreaElement>("Email HTML");

    fireEvent.change(htmlInput, {
      target: { value: "<p>Unsaved draft edit</p>" },
    });

    fireEvent.click(
      screen.getByRole("button", { name: "Insert link trigger" })
    );

    const manageLink = await screen.findByRole("link", { name: "Manage" });

    expect({
      href: manageLink.getAttribute("href"),
      rel: manageLink.getAttribute("rel"),
      target: manageLink.getAttribute("target"),
    }).toStrictEqual({
      href: "/automations",
      rel: "noopener noreferrer",
      target: "_blank",
    });

    let routerIntercepted = false;

    const suppressHappyDomNewTabFetch = (event: MouseEvent) => {
      routerIntercepted = event.defaultPrevented;
      event.preventDefault();
    };

    window.addEventListener("click", suppressHappyDomNewTabFetch, {
      once: true,
    });

    try {
      fireEvent.click(manageLink);
    } finally {
      window.removeEventListener("click", suppressHappyDomNewTabFetch);
    }

    expect({
      dialogStillOpen:
        screen.queryByRole("dialog", { name: "Edit email content" }) !== null,
      htmlValue: htmlInput.value,
      onCloseCalls: onClose.mock.calls.length,
      pathname: router.state.location.pathname,
      routerIntercepted,
    }).toStrictEqual({
      dialogStillOpen: true,
      htmlValue: "<p>Unsaved draft edit</p>",
      onCloseCalls: 0,
      pathname: "/automations/aut_01h455vb4pex5vsknk084sn02a",
      routerIntercepted: false,
    });
  });
});
