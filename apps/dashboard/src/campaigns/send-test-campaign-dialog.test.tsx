import { Toasty } from "@cloudflare/kumo";
import {
  Campaign,
  MAX_CONTACT_SEARCH_LENGTH,
  Organization,
} from "@repo/domain";
import { QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { DateTime, Schema } from "effect";
import { http, HttpResponse } from "msw";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AccountContext } from "../layout/session-gates.tsx";
import type { Account } from "../layout/session-gates.tsx";
import { ACME } from "../organizations/test-organizations.tsx";
import { createTestQueryClient } from "../test-query-client.ts";
import { server } from "../test-setup.ts";
import { SendTestCampaignDialog } from "./send-test-campaign-dialog.tsx";
import { DRAFT } from "./test-campaigns.ts";

const ORG = Schema.decodeUnknownSync(Organization)(ACME);

const CAMPAIGN = Schema.decodeUnknownSync(Campaign)({
  ...DRAFT,
  createdAt: DateTime.makeUnsafe(DRAFT.createdAt),
  html: "<p>Hello {{ email }}</p>",
  subject: "November issue",
});

const ACCOUNT: Account = {
  email: "ada@acme.example",
  id: "usr_1",
  instanceAdmin: false,
  name: "Ada",
  twoFactorEnabled: false,
};

const renderDialog = () =>
  render(
    <QueryClientProvider client={createTestQueryClient()}>
      <Toasty>
        <AccountContext value={ACCOUNT}>
          <SendTestCampaignDialog
            campaign={CAMPAIGN}
            connectionName="Postmark"
            finalFocus={{ current: null }}
            onOpenChange={() => {}}
            open
            organization={ORG}
          />
        </AccountContext>
      </Toasty>
    </QueryClientProvider>
  );

describe(SendTestCampaignDialog, () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("does not submit the send form when pressing Enter inside the contact email filter", async () => {
    let sentRequests = 0;

    server.use(
      http.get(`*/api/organizations/${ORG.id}/contacts`, () =>
        HttpResponse.json({
          contacts: [],
          next: "cnt_01h455vb4pex5vsknk084sn02q",
          previous: null,
          start: 0,
          total: 25,
        })
      ),
      http.post(
        `*/api/organizations/${ORG.id}/campaigns/${CAMPAIGN.id}/test-send`,
        () => {
          sentRequests += 1;

          return HttpResponse.json({
            messageId: "<test@acme.example>",
            to: ACCOUNT.email,
          });
        }
      )
    );

    renderDialog();

    fireEvent.click(
      await screen.findByRole("combobox", { name: /Fill merge tags as/u })
    );

    const filterInput = await screen.findByLabelText(
      "Filter test contacts by email"
    );

    const enterEvent = new KeyboardEvent("keydown", {
      bubbles: true,
      cancelable: true,
      key: "Enter",
    });

    fireEvent(filterInput, enterEvent);

    expect(enterEvent.defaultPrevented).toBeTruthy();
    expect(sentRequests).toBe(0);
  });

  it("debounces contact search, caps input at MAX_CONTACT_SEARCH_LENGTH, and waits for debounce before resetting page cursor", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const requestedUrls: string[] = [];

    server.use(
      http.get(`*/api/organizations/${ORG.id}/contacts`, ({ request }) => {
        const url = new URL(request.url);
        requestedUrls.push(
          `${url.searchParams.get("search") ?? ""}:${url.searchParams.get("after") ?? ""}`
        );

        return HttpResponse.json({
          contacts: [],
          next: "cnt_01h455vb4pex5vsknk084sn02q",
          previous:
            url.searchParams.get("after") === null
              ? null
              : "cnt_01h455vb4pex5vsknk084sn02p",
          start: 0,
          total: 60,
        });
      })
    );

    renderDialog();

    fireEvent.click(
      await screen.findByRole("combobox", { name: /Fill merge tags as/u })
    );

    const filterInput = await screen.findByLabelText<HTMLInputElement>(
      "Filter test contacts by email"
    );

    expect(filterInput.maxLength).toBe(MAX_CONTACT_SEARCH_LENGTH);
    const initialCount = requestedUrls.length;

    fireEvent.change(filterInput, { target: { value: "a" } });
    fireEvent.change(filterInput, {
      target: { value: "x".repeat(MAX_CONTACT_SEARCH_LENGTH + 20) },
    });
    expect(requestedUrls).toHaveLength(initialCount);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(300);
    });

    expect({
      count: requestedUrls.length,
      searchLength: requestedUrls.at(-1)?.split(":")[0]?.length,
    }).toStrictEqual({
      count: initialCount + 1,
      searchLength: MAX_CONTACT_SEARCH_LENGTH,
    });

    fireEvent.change(filterInput, { target: { value: "ali" } });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300);
    });

    fireEvent.click(await screen.findByRole("button", { name: "Next" }));
    await expect
      .poll(() => requestedUrls.at(-1))
      .toBe("ali:cnt_01h455vb4pex5vsknk084sn02q");

    const countBeforeTyping = requestedUrls.length;
    fireEvent.change(filterInput, { target: { value: "bob" } });
    expect(requestedUrls).toHaveLength(countBeforeTyping);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(300);
    });

    await expect
      .poll(() => requestedUrls.slice(countBeforeTyping))
      .toStrictEqual(["bob:"]);
  });

  it("moves focus to the picker container instead of body when retrying contact loading succeeds", async () => {
    let attempts = 0;

    server.use(
      http.get(`*/api/organizations/${ORG.id}/contacts`, () => {
        attempts += 1;

        if (attempts === 1) {
          return HttpResponse.error();
        }

        return HttpResponse.json({
          contacts: [],
          next: null,
          previous: null,
          start: 0,
          total: 0,
        });
      })
    );

    renderDialog();

    const retry = await screen.findByRole("button", { name: "Try again" });

    retry.focus();
    fireEvent.click(retry);

    await expect
      .poll(() => screen.queryByText("Couldn’t load contacts."))
      .toBeNull();
    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement?.getAttribute("tabindex")).toBe("-1");
  });

  it("validates recipient email, sends to a teammate address, and clears stale confirmation on edit", async () => {
    const payloads: unknown[] = [];

    server.use(
      http.get(`*/api/organizations/${ORG.id}/contacts`, () =>
        HttpResponse.json({
          contacts: [],
          next: null,
          previous: null,
          start: 0,
          total: 0,
        })
      ),
      http.post(
        `*/api/organizations/${ORG.id}/campaigns/${CAMPAIGN.id}/test-send`,
        async ({ request }) => {
          payloads.push(await request.json());

          return HttpResponse.json({
            messageId: "<custom@acme.example>",
          });
        }
      )
    );

    renderDialog();

    const input =
      await screen.findByLabelText<HTMLInputElement>("Recipient email");

    const initialEmail = input.value;

    fireEvent.change(input, { target: { value: "not-an-email" } });
    fireEvent.click(screen.getByRole("button", { name: "Send test" }));

    const validationAlert = await screen.findByRole("alert");
    const payloadsAfterInvalid = payloads.length;

    fireEvent.change(input, { target: { value: "litmus@test.example" } });
    const alertAfterEdit = screen.queryByRole("alert");

    fireEvent.click(screen.getByRole("button", { name: "Send test" }));

    const statusNode = await screen.findByRole("status");
    const statusText = statusNode.textContent;

    fireEvent.change(input, { target: { value: "qa@acme.example" } });

    expect({
      alertAfterEdit,
      initialEmail,
      payloads,
      payloadsAfterInvalid,
      statusAfterEdit: screen.queryByRole("status"),
      statusText,
      validationText: validationAlert.textContent,
    }).toStrictEqual({
      alertAfterEdit: null,
      initialEmail: ACCOUNT.email,
      payloads: [{ to: "litmus@test.example" }],
      payloadsAfterInvalid: 0,
      statusAfterEdit: null,
      statusText: expect.stringContaining("Sent to litmus@test.example"),
      validationText: "Enter a valid email address.",
    });
  });
});
