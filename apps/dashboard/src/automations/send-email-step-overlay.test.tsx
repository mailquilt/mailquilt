import {
  CampaignHtml,
  CampaignSubject,
  MailAddress,
  StepIdSchema,
} from "@repo/domain";
import type { AutomationSendStep } from "@repo/domain";
import { QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { createRef } from "react";
import { describe, expect, it, vi } from "vitest";

import { homeInstanceHandler } from "../home/home.fixture.ts";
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
});
