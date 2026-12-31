import {
  Organization,
  OrganizationIdSchema,
  TemplateIdSchema,
  TransactionalMessageIdSchema,
} from "@repo/domain";
import { QueryClientProvider } from "@tanstack/react-query";
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { Schema } from "effect";
import { http, HttpResponse } from "msw";
import { useState } from "react";
import { beforeEach, describe, expect, it } from "vitest";

import {
  ACME,
  organizationsHandler,
  renderWithOrganizations,
} from "../organizations/test-organizations.tsx";
import { createTestQueryClient } from "../test-query-client.ts";
import { server } from "../test-setup.ts";
import { useTransactionalPage } from "./transactional-api.ts";
import { TransactionalLookupPage } from "./transactional-lookup-page.tsx";
import type { TransactionalSearch } from "./transactional-search.ts";

const ORG = Schema.decodeUnknownSync(Organization)(ACME);
const ORG_B_ID = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02z");
const PROVIDER_ID = "pcn_01h455vb4pex5vsknk084sn02q";
const TEMPLATE_ID = TemplateIdSchema.make("tpl_01h455vb4pex5vsknk084sn02q");

const MSG_SCHED = TransactionalMessageIdSchema.make(
  "trx_01h455vb4pex5vsknk084sn02q"
);

const MSG_FAILED = TransactionalMessageIdSchema.make(
  "trx_01h455vb4pex5vsknk084sn02r"
);

const MSG_REDACTED = TransactionalMessageIdSchema.make(
  "trx_01h455vb4pex5vsknk084sn02s"
);

const MSG_REPLAYED = TransactionalMessageIdSchema.make(
  "trx_01h455vb4pex5vsknk084sn02t"
);

const MSG_SANDBOX = TransactionalMessageIdSchema.make(
  "trx_01h455vb4pex5vsknk084sn02v"
);

const baseMessage = {
  attachments: [],
  bcc: [],
  bodyRedactedAt: null,
  bodyRetentionDays: 30,
  cancelledAt: null,
  cc: [],
  complainedAt: null,
  createdAt: "2026-12-20T10:00:00.000Z",
  failedAt: null,
  failureDetail: null,
  failureReason: null,
  from: { email: "receipts@fernhill.co", name: "Fernhill Billing" },
  hardBouncedAt: null,
  headers: {},
  id: MSG_SCHED,
  providerConnectionId: PROVIDER_ID,
  providerMessageId: null,
  replayedFromMessageId: null,
  replyTo: null,
  sandbox: false,
  scheduledFor: null,
  sentAt: null,
  softBouncedAt: null,
  status: "sent" as const,
  subject: "Base subject",
  templateId: TEMPLATE_ID,
  to: "ada@example.com",
  updatedAt: "2026-12-20T10:00:00.000Z",
};

const EMPTY_SEARCH: TransactionalSearch = {};

const TransactionalPageProbe = ({
  orgId,
  search,
}: {
  readonly orgId: typeof ORG.id;
  readonly search: TransactionalSearch;
}) => {
  const query = useTransactionalPage(orgId, search);

  return (
    <div data-testid="total">
      {query.data === undefined ? "none" : String(query.data.total)}
    </div>
  );
};

const StatefulPage = ({
  initialSearch = EMPTY_SEARCH,
}: {
  readonly initialSearch?: TransactionalSearch;
}) => {
  const [search, setSearch] = useState<TransactionalSearch>(initialSearch);

  return (
    <TransactionalLookupPage
      onSearch={setSearch}
      organization={ORG}
      search={search}
    />
  );
};

const mockSupport = () => {
  server.use(
    organizationsHandler(),
    http.get(`*/api/organizations/${ORG.id}/provider-connections`, () =>
      HttpResponse.json([
        {
          createdAt: "2026-12-01T10:00:00.000Z",
          defaultForCampaigns: true,
          defaultForTransactional: true,
          emailsPerMinute: null,
          from: { email: "receipts@fernhill.co", name: "Fernhill Billing" },
          id: PROVIDER_ID,
          name: "Postmark Transactional",
          postmark: {
            messageStream: "outbound",
            streamType: "transactional",
            webhookConfigured: true,
            webhookSecretSaved: true,
          },
          provider: "postmark",
          updatedAt: "2026-12-01T10:00:00.000Z",
        },
      ])
    ),
    http.get(`*/api/organizations/${ORG.id}/sending-domains`, () =>
      HttpResponse.json([])
    ),
    http.get(`*/api/organizations/${ORG.id}/templates`, () =>
      HttpResponse.json({
        next: null,
        previous: null,
        start: 0,
        templates: [
          {
            createdAt: "2026-12-01T10:00:00.000Z",
            format: "html",
            hasUnpublishedChanges: false,
            id: TEMPLATE_ID,
            name: "Invoice Receipt",
            publishedVersionId: null,
            publishedVersionNumber: null,
            revision: 1,
            subject: "Invoice",
            updatedAt: "2026-12-01T10:00:00.000Z",
            defaultLocale: "en",
            locales: ["en"],
          },
        ],
        total: 1,
      })
    )
  );
};

describe("Transactional parity inspector & feed UI", () => {
  beforeEach(() => {
    window.happyDOM?.setViewport({ height: 900, width: 1280 });
  });

  it("renders scheduled, sandbox, cc/bcc, attachment metadata, custom headers, and cancels a scheduled message via confirmation dialog", async () => {
    const scheduledMsg = {
      ...baseMessage,
      attachments: [
        {
          contentId: null,
          contentType: "application/pdf",
          disposition: "attachment" as const,
          filename: "invoice-42.pdf",
          sizeBytes: 2048,
        },
        {
          contentId: "logo@fernhill.co",
          contentType: "image/png",
          disposition: "inline" as const,
          filename: "logo.png",
          sizeBytes: 512,
        },
      ],
      bcc: ["audit@fernhill.co"],
      cc: ["billing@example.com"],
      headers: { "X-Entity-Ref-ID": "inv-42" },
      id: MSG_SCHED,
      scheduledFor: "2026-12-28T15:00:00.000Z",
      status: "scheduled" as const,
      subject: "Upcoming invoice",
    };

    const sandboxMsg = {
      ...baseMessage,
      id: MSG_SANDBOX,
      sandbox: true,
      status: "sandbox" as const,
      subject: "Staging dry-run",
    };

    let cancelled = false;

    mockSupport();
    server.use(
      http.get(`*/api/organizations/${ORG.id}/transactional`, () =>
        HttpResponse.json({
          messages: [
            cancelled
              ? {
                  ...scheduledMsg,
                  cancelledAt: "2026-12-20T10:05:00.000Z",
                  status: "cancelled",
                }
              : scheduledMsg,
            sandboxMsg,
          ],
          next: null,
          previous: null,
          start: 0,
          total: 2,
        })
      ),
      http.get(`*/api/organizations/${ORG.id}/transactional/${MSG_SCHED}`, () =>
        HttpResponse.json(
          cancelled
            ? {
                ...scheduledMsg,
                cancelledAt: "2026-12-20T10:05:00.000Z",
                status: "cancelled",
              }
            : scheduledMsg
        )
      ),
      http.get(
        `*/api/organizations/${ORG.id}/transactional/${MSG_SANDBOX}`,
        () => HttpResponse.json(sandboxMsg)
      ),
      http.post(
        `*/api/organizations/${ORG.id}/transactional/${MSG_SCHED}/cancel`,
        () => {
          cancelled = true;

          return HttpResponse.json({
            ...scheduledMsg,
            cancelledAt: "2026-12-20T10:05:00.000Z",
            status: "cancelled",
          });
        }
      )
    );

    renderWithOrganizations(
      <StatefulPage initialSearch={{ messageId: MSG_SCHED }} />
    );

    const inspector = await screen.findByRole("dialog", {
      name: "Message details",
    });

    await within(inspector).findByText("invoice-42.pdf");

    expect({
      hasAuditBcc: inspector.textContent?.includes("audit@fernhill.co"),
      hasBillingCc: inspector.textContent?.includes("billing@example.com"),
      hasHeader: inspector.textContent?.includes("X-Entity-Ref-ID: inv-42"),
      inlineChip: within(inspector).getByText("Inline").textContent,
    }).toStrictEqual({
      hasAuditBcc: true,
      hasBillingCc: true,
      hasHeader: true,
      inlineChip: "Inline",
    });

    fireEvent.click(
      within(inspector).getByRole("button", { name: "Cancel schedule" })
    );

    const dialog = await screen.findByRole("alertdialog", {
      name: "Cancel scheduled message?",
    });

    fireEvent.click(
      within(dialog).getByRole("button", { name: "Cancel schedule" })
    );

    await screen.findByText("Cancelled scheduled message");
    await expect(
      within(inspector).findAllByText("Cancelled")
    ).resolves.toHaveLength(2);

    const closeButton = within(inspector).getByRole("button", {
      name: "Close message details",
    });

    await waitFor(() => {
      expect(document.activeElement).toBe(closeButton);
    });

    fireEvent.keyDown(document, { key: "Escape" });

    await waitFor(() => {
      expect(
        screen.queryByRole("dialog", { name: "Message details" })
      ).toBeNull();
    });

    fireEvent.click(screen.getByRole("button", { name: /Staging dry-run/u }));

    const sandboxInspector = await screen.findByRole("dialog", {
      name: "Message details",
    });

    await expect(
      within(sandboxInspector).findByText("Sandbox dry-run")
    ).resolves.toBeDefined();
  });

  it("replays an unredacted failed message and disables replay with a notice when body is redacted", async () => {
    const failedMsg = {
      ...baseMessage,
      failedAt: "2026-12-20T10:02:00.000Z",
      failureDetail: "SMTP timeout",
      failureReason: "unreachable" as const,
      id: MSG_FAILED,
      status: "failed" as const,
      subject: "Retryable receipt",
    };

    const redactedMsg = {
      ...baseMessage,
      bodyRedactedAt: "2026-12-20T10:03:00.000Z",
      bodyRetentionDays: 0,
      failedAt: "2026-12-20T10:03:00.000Z",
      failureDetail: "550 unknown user",
      failureReason: "rejected" as const,
      id: MSG_REDACTED,
      status: "failed" as const,
      subject: "One-time code",
    };

    const replayedMsg = {
      ...baseMessage,
      id: MSG_REPLAYED,
      replayedFromMessageId: MSG_FAILED,
      status: "sent" as const,
      subject: "Retryable receipt",
    };

    let replayed = false;

    mockSupport();
    server.use(
      http.get(`*/api/organizations/${ORG.id}/transactional`, () =>
        HttpResponse.json({
          messages: replayed
            ? [replayedMsg, failedMsg, redactedMsg]
            : [failedMsg, redactedMsg],
          next: null,
          previous: null,
          start: 0,
          total: replayed ? 3 : 2,
        })
      ),
      http.get(
        `*/api/organizations/${ORG.id}/transactional/${MSG_REDACTED}`,
        () => HttpResponse.json(redactedMsg)
      ),
      http.get(
        `*/api/organizations/${ORG.id}/transactional/${MSG_FAILED}`,
        () => HttpResponse.json(failedMsg)
      ),
      http.get(
        `*/api/organizations/${ORG.id}/transactional/${MSG_REPLAYED}`,
        () => HttpResponse.json(replayedMsg)
      ),
      http.post(
        `*/api/organizations/${ORG.id}/transactional/${MSG_FAILED}/replay`,
        () => {
          replayed = true;

          return HttpResponse.json(
            {
              id: MSG_REPLAYED,
              sandbox: false,
              scheduledFor: null,
              status: "queued",
            },
            { status: 202 }
          );
        }
      )
    );

    renderWithOrganizations(
      <StatefulPage initialSearch={{ messageId: MSG_REDACTED }} />
    );

    const redactedInspector = await screen.findByRole("dialog", {
      name: "Message details",
    });

    await expect(
      within(redactedInspector).findByText(
        /Immediate 0-day redact-on-delivery is enabled for this message\./u
      )
    ).resolves.toBeDefined();

    const disabledReplay = within(redactedInspector).getByRole("button", {
      name: "Replay message",
    });

    expect(disabledReplay.hasAttribute("disabled")).toBeTruthy();
    expect(
      within(redactedInspector).getByText(
        "Cannot replay because the message body was redacted."
      )
    ).toBeDefined();

    fireEvent.click(
      within(redactedInspector).getByRole("button", {
        name: "Close message details",
      })
    );

    await waitFor(() => {
      expect(
        screen.queryByRole("dialog", { name: "Message details" })
      ).toBeNull();
    });

    fireEvent.click(screen.getByRole("button", { name: /Retryable receipt/u }));

    const failedInspector = await screen.findByRole("dialog", {
      name: "Message details",
    });

    const activeReplay = await within(failedInspector).findByRole("button", {
      name: "Replay message",
    });

    expect(activeReplay.hasAttribute("disabled")).toBeFalsy();
    fireEvent.click(activeReplay);

    await screen.findByText("Queued replay message");
    await expect(
      screen.findByRole("button", { name: MSG_FAILED })
    ).resolves.toBeDefined();
  });

  it("keeps placeholder data across search changes in the same org and clears it when switching organizations", async () => {
    const deferredFiltered = Promise.withResolvers<Response>();
    const deferredOrgB = Promise.withResolvers<Response>();

    server.use(
      http.get(`*/api/organizations/${ORG.id}/transactional`, ({ request }) => {
        const url = new URL(request.url);

        if (url.searchParams.get("search") === "invoice") {
          return deferredFiltered.promise;
        }

        return HttpResponse.json({
          messages: [],
          next: null,
          previous: null,
          start: 0,
          total: 42,
        });
      }),
      http.get(
        `*/api/organizations/${ORG_B_ID}/transactional`,
        () => deferredOrgB.promise
      )
    );

    const client = createTestQueryClient();

    const view = render(
      <QueryClientProvider client={client}>
        <TransactionalPageProbe orgId={ORG.id} search={EMPTY_SEARCH} />
      </QueryClientProvider>
    );

    await waitFor(() => {
      expect(within(view.container).getByTestId("total").textContent).toBe(
        "42"
      );
    });

    view.rerender(
      <QueryClientProvider client={client}>
        <TransactionalPageProbe orgId={ORG.id} search={{ search: "invoice" }} />
      </QueryClientProvider>
    );

    expect(within(view.container).getByTestId("total").textContent).toBe("42");

    deferredFiltered.resolve(
      HttpResponse.json({
        messages: [],
        next: null,
        previous: null,
        start: 0,
        total: 7,
      })
    );

    await waitFor(() => {
      expect(within(view.container).getByTestId("total").textContent).toBe("7");
    });

    view.rerender(
      <QueryClientProvider client={client}>
        <TransactionalPageProbe
          orgId={ORG_B_ID}
          search={{ search: "invoice" }}
        />
      </QueryClientProvider>
    );

    expect(within(view.container).getByTestId("total").textContent).toBe(
      "none"
    );

    deferredOrgB.resolve(
      HttpResponse.json({
        messages: [],
        next: null,
        previous: null,
        start: 0,
        total: 3,
      })
    );

    await waitFor(() => {
      expect(within(view.container).getByTestId("total").textContent).toBe("3");
    });
  });

  it("renders a phone bottom sheet and keeps it open when dismissing a nested Reschedule sheet on Escape", async () => {
    window.happyDOM?.setViewport({ height: 844, width: 390 });

    const scheduledMsg = {
      ...baseMessage,
      id: MSG_SCHED,
      scheduledFor: "2026-12-28T15:00:00.000Z",
      status: "scheduled" as const,
      subject: "Phone scheduled renewal",
    };

    mockSupport();
    server.use(
      http.get(`*/api/organizations/${ORG.id}/transactional`, () =>
        HttpResponse.json({
          messages: [scheduledMsg],
          next: null,
          previous: null,
          start: 0,
          total: 1,
        })
      ),
      http.get(`*/api/organizations/${ORG.id}/transactional/${MSG_SCHED}`, () =>
        HttpResponse.json(scheduledMsg)
      )
    );

    renderWithOrganizations(<StatefulPage />);

    const row = await screen.findByRole("button", {
      name: /Phone scheduled renewal/u,
    });

    fireEvent.click(row);

    const inspector = await screen.findByRole("dialog", {
      name: "Message details",
    });

    expect(inspector.dataset.swipeDirection).toBe("down");

    const reschedule = await within(inspector).findByRole("button", {
      name: "Reschedule",
    });

    fireEvent.click(reschedule);

    const rescheduleSheet = await screen.findByRole("dialog", {
      name: "Reschedule message",
    });

    fireEvent.keyDown(rescheduleSheet, { key: "Escape" });

    await waitFor(() => {
      expect(
        screen.queryByRole("dialog", { name: "Reschedule message" })
      ).toBeNull();
    });
    expect(
      screen.getByRole("dialog", { name: "Message details" })
    ).toBeDefined();
    await waitFor(() => {
      expect(document.activeElement).toBe(reschedule);
    });
  });

  it("closes nested desktop Reschedule and Cancel schedule dialogs on Escape before dismissing the inspector sheet", async () => {
    const scheduledMsg = {
      ...baseMessage,
      id: MSG_SCHED,
      scheduledFor: "2026-12-30T14:00:00.000Z",
      status: "scheduled" as const,
      subject: "Desktop scheduled renewal",
    };

    mockSupport();
    server.use(
      http.get(`*/api/organizations/${ORG.id}/transactional`, () =>
        HttpResponse.json({
          messages: [scheduledMsg],
          next: null,
          previous: null,
          start: 0,
          total: 1,
        })
      ),
      http.get(`*/api/organizations/${ORG.id}/transactional/${MSG_SCHED}`, () =>
        HttpResponse.json(scheduledMsg)
      )
    );

    renderWithOrganizations(<StatefulPage />);

    const row = await screen.findByRole("button", {
      name: /Desktop scheduled renewal/u,
    });

    fireEvent.click(row);

    const inspector = await screen.findByRole("dialog", {
      name: "Message details",
    });

    expect(inspector.dataset.swipeDirection).toBe("right");

    const reschedule = await within(inspector).findByRole("button", {
      name: "Reschedule",
    });

    fireEvent.click(reschedule);

    const rescheduleDialog = await screen.findByRole("dialog", {
      name: "Reschedule message",
    });

    fireEvent.keyDown(rescheduleDialog, { key: "Escape" });

    await waitFor(() => {
      expect(
        screen.queryByRole("dialog", { name: "Reschedule message" })
      ).toBeNull();
    });
    expect(
      screen.getByRole("dialog", { name: "Message details" })
    ).toBeDefined();
    await waitFor(() => {
      expect(document.activeElement).toBe(reschedule);
    });

    const cancel = within(inspector).getByRole("button", {
      name: "Cancel schedule",
    });

    fireEvent.click(cancel);

    const cancelDialog = await screen.findByRole("alertdialog", {
      name: "Cancel scheduled message?",
    });

    fireEvent.keyDown(cancelDialog, { key: "Escape" });

    await waitFor(() => {
      expect(
        screen.queryByRole("alertdialog", { name: "Cancel scheduled message?" })
      ).toBeNull();
    });
    expect(
      screen.getByRole("dialog", { name: "Message details" })
    ).toBeDefined();
    await waitFor(() => {
      expect(document.activeElement).toBe(cancel);
    });

    fireEvent.keyDown(document, { key: "Escape" });

    await waitFor(() => {
      expect(
        screen.queryByRole("dialog", { name: "Message details" })
      ).toBeNull();
    });
    await waitFor(() => {
      expect(document.activeElement).toBe(row);
    });
  });

  it("shows planVolumeLimitMessage when replaying a failed transactional message hits PlanVolumeLimitReached", async () => {
    const failedMsg = {
      ...baseMessage,
      failedAt: "2026-12-20T10:05:00.000Z",
      failureDetail: "Monthly hard cap reached.",
      failureReason: "rejected" as const,
      id: MSG_FAILED,
      status: "failed" as const,
      subject: "Quota blocked receipt",
    };

    mockSupport();
    server.use(
      http.get(`*/api/organizations/${ORG.id}/transactional`, () =>
        HttpResponse.json({
          messages: [failedMsg],
          next: null,
          previous: null,
          start: 0,
          total: 1,
        })
      ),
      http.get(
        `*/api/organizations/${ORG.id}/transactional/${MSG_FAILED}`,
        () => HttpResponse.json(failedMsg)
      ),
      http.post(
        `*/api/organizations/${ORG.id}/transactional/${MSG_FAILED}/replay`,
        () =>
          HttpResponse.json(
            {
              _tag: "PlanVolumeLimitReached",
              allowance: 5000,
              limit: 5000,
              plan: "agency",
              scope: "organization",
              sentCount: 5000,
            },
            { status: 409 }
          )
      )
    );

    renderWithOrganizations(
      <StatefulPage initialSearch={{ messageId: MSG_FAILED }} />
    );

    const inspector = await screen.findByRole("dialog", {
      name: "Message details",
    });

    const replayButton = await within(inspector).findByRole("button", {
      name: "Replay message",
    });

    fireEvent.click(replayButton);

    await screen.findByText(
      /This organization has reached its monthly hard send cap \(5,000 of 5,000 emails sent\)/u
    );
    expect(
      screen.queryByText(/Mailquilt couldn’t replay this message/u)
    ).toBeNull();
  });
});
