import { Toasty } from "@cloudflare/kumo";
import {
  Campaign,
  CampaignIdSchema,
  ListIdSchema,
  MAX_CONTACT_SEARCH_LENGTH,
  Organization,
  OrganizationIdSchema,
  ProviderConnectionIdSchema,
} from "@repo/domain";
import { QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { DateTime, Deferred, Effect, Schema } from "effect";
import { http, HttpResponse } from "msw";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AccountContext } from "../layout/session-gates.tsx";
import type { Account } from "../layout/session-gates.tsx";
import { createTestQueryClient } from "../test-query-client.ts";
import { server } from "../test-setup.ts";
import { SendTestCampaignDialog } from "./send-test-campaign-dialog.tsx";

const ORG = Schema.decodeSync(Organization)({
  id: OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02q"),
  name: "Acme Newsletter",
  onboardingGoal: null,
  ownBillingAccount: true,
  postalAddress: "100 Main St",
  role: "owner",
  suspendedAt: null,
  suspendedReason: null,
  trackingDomain: null,
  trackingDomainLastCheck: null,
  trackingDomainVerifiedAt: null,
});

const CAMPAIGN = Schema.decodeSync(Campaign)({
  createdAt: DateTime.makeUnsafe("2026-11-22T09:00:00Z"),
  excludedListIds: [],
  excludedSegmentIds: [],
  from: { email: "news@acme.example", name: "Acme" },
  html: "<p>Hello {{ email }}</p>",
  id: CampaignIdSchema.make("cmp_01h455vb4pex5vsknk084sn02q"),
  listIds: [ListIdSchema.make("lst_01h455vb4pex5vsknk084sn02q")],
  pauseDetail: null,
  pauseReason: null,
  providerConnectionId: ProviderConnectionIdSchema.make(
    "pcn_01h455vb4pex5vsknk084sn02q"
  ),
  recipients: { failed: 0, sent: 0, total: 0 },
  replyTo: null,
  sampleEvaluateAt: null,
  sampleEvaluatedAt: null,
  sampleFirst: false,
  sampleSize: null,
  schedule: null,
  segmentIds: [],
  sendingStartedAt: null,
  sentAt: null,
  status: "draft",
  subject: "November issue",
  trackClicks: false,
  trackOpens: false,
});

const ACCOUNT: Account = {
  email: "ada@acme.example",
  id: "usr_1",
  instanceAdmin: false,
  name: "Ada",
  twoFactorEnabled: false,
};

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

  it("debounces contact search queries and caps search input at MAX_CONTACT_SEARCH_LENGTH", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const queries: string[] = [];
    const searchReceived = Deferred.makeUnsafe<string>();

    server.use(
      http.get(`*/api/organizations/${ORG.id}/contacts`, ({ request }) => {
        const search = new URL(request.url).searchParams.get("search") ?? "";
        queries.push(search);

        if (search !== "") {
          Deferred.doneUnsafe(searchReceived, Effect.succeed(search));
        }

        return HttpResponse.json({
          contacts: [],
          next: "cnt_01h455vb4pex5vsknk084sn02q",
          previous: null,
          start: 0,
          total: 60,
        });
      })
    );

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

    fireEvent.click(
      await screen.findByRole("combobox", { name: /Fill merge tags as/u })
    );

    const filterInput = await screen.findByLabelText<HTMLInputElement>(
      "Filter test contacts by email"
    );

    expect(filterInput.maxLength).toBe(MAX_CONTACT_SEARCH_LENGTH);
    const initialCount = queries.length;

    fireEvent.change(filterInput, { target: { value: "a" } });
    fireEvent.change(filterInput, { target: { value: "ad" } });
    fireEvent.change(filterInput, {
      target: { value: "x".repeat(MAX_CONTACT_SEARCH_LENGTH + 20) },
    });

    expect(queries).toHaveLength(initialCount);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(300);
    });

    const searched = await Effect.runPromise(Deferred.await(searchReceived));

    expect(queries).toHaveLength(initialCount + 1);
    expect(searched).toHaveLength(MAX_CONTACT_SEARCH_LENGTH);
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

    const retry = await screen.findByRole("button", { name: "Try again" });

    retry.focus();
    fireEvent.click(retry);

    await expect
      .poll(() => screen.queryByText("Couldn’t load contacts."))
      .toBeNull();
    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement?.getAttribute("tabindex")).toBe("-1");
  });

  it("waits for the search debounce before resetting the page cursor", async () => {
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

    fireEvent.click(
      await screen.findByRole("combobox", { name: /Fill merge tags as/u })
    );

    const filterInput = await screen.findByLabelText<HTMLInputElement>(
      "Filter test contacts by email"
    );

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

    await expect.poll(() => requestedUrls.at(-1)).toBe("bob:");
    expect(requestedUrls.slice(countBeforeTyping)).toStrictEqual(["bob:"]);
  });

  it("validates recipient email and clears the error once edited", async () => {
    let sentRequests = 0;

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
        () => {
          sentRequests += 1;

          return HttpResponse.json({ messageId: "<unused@acme.example>" });
        }
      )
    );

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

    const input =
      await screen.findByLabelText<HTMLInputElement>("Recipient email");

    expect(input.value).toBe(ACCOUNT.email);

    fireEvent.change(input, { target: { value: "not-an-email" } });
    fireEvent.click(screen.getByRole("button", { name: "Send test" }));

    await expect(screen.findByRole("alert")).resolves.toHaveProperty(
      "textContent",
      "Enter a valid email address."
    );
    expect(sentRequests).toBe(0);

    fireEvent.change(input, { target: { value: "litmus@test.example" } });
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("sends to a custom teammate address and clears stale confirmation on edit", async () => {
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

    const input =
      await screen.findByLabelText<HTMLInputElement>("Recipient email");

    fireEvent.change(input, { target: { value: "litmus@test.example" } });
    fireEvent.click(screen.getByRole("button", { name: "Send test" }));

    const status = await screen.findByRole("status");
    expect(status.textContent).toContain("Sent to litmus@test.example");
    expect(payloads).toStrictEqual([{ to: "litmus@test.example" }]);

    fireEvent.change(input, { target: { value: "qa@acme.example" } });
    expect(screen.queryByRole("status")).toBeNull();
  });
});
