import { Toasty } from "@cloudflare/kumo";
import {
  Campaign,
  CampaignIdSchema,
  ListIdSchema,
  Organization,
  OrganizationIdSchema,
  ProviderConnectionIdSchema,
} from "@repo/domain";
import { QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { DateTime, Schema } from "effect";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import { AccountContext } from "../layout/session-gates.tsx";
import type { Account } from "../layout/session-gates.tsx";
import { createTestQueryClient } from "../test-query-client.ts";
import { server } from "../test-setup.ts";
import { SendTestCampaignDialog } from "./send-test-campaign-dialog.tsx";

const ORG = Schema.decodeSync(Organization)({
  id: OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02q"),
  name: "Acme Newsletter",
  postalAddress: "100 Main St",
  role: "owner",
  suspendedAt: null,
  suspendedReason: null,
  trackingDomain: null,
});

const CAMPAIGN = Schema.decodeSync(Campaign)({
  createdAt: DateTime.makeUnsafe("2026-11-22T09:00:00Z"),
  excludedListIds: [],
  from: { email: "news@acme.example", name: "Acme" },
  html: "<p>Hello {{ email }}</p>",
  id: CampaignIdSchema.make("cmp_01h455vb4pex5vsknk084sn02q"),
  listIds: [ListIdSchema.make("lst_01h455vb4pex5vsknk084sn02q")],
  providerConnectionId: ProviderConnectionIdSchema.make(
    "pcn_01h455vb4pex5vsknk084sn02q"
  ),
  recipients: { failed: 0, sent: 0, total: 0 },
  replyTo: null,
  schedule: null,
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
});
