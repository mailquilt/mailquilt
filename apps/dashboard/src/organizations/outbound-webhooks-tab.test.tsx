import { Organization, RetryFailedJobInput } from "@repo/domain";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { Schema } from "effect";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import { createTestQueryClient } from "../test-query-client.ts";
import { server } from "../test-setup.ts";
import { OutboundWebhooksTab } from "./outbound-webhooks-tab.tsx";
import {
  ACME,
  organizationsHandler,
  renderWithOrganizations,
} from "./test-organizations.tsx";

const ADMIN_ORG = Schema.decodeUnknownSync(Organization)(ACME);
const NOW_ISO = "2026-12-26T12:00:00.000Z";

const WEBHOOKS_URL = `*/api/organizations/${ADMIN_ORG.id}/outbound-webhooks`;
const FAILED_JOBS_URL = `*/api/organizations/${ADMIN_ORG.id}/operations/failed-jobs`;

const RETRY_JOB_URL = `*/api/organizations/${ADMIN_ORG.id}/operations/failed-jobs/retry`;

const makeTestOutboundDelivery = (index: number) => ({
  attemptCount: 1,
  createdAt: NOW_ISO,
  deliveredAt: NOW_ISO,
  errorMessage: null,
  eventType: "contact.created",
  failedAt: null,
  httpStatus: 200,
  id: `owd_01h455vb4pex5vsknk084s${String(index).padStart(4, "0")}`,
  maxAttempts: 5,
  nextRetryAt: null,
  responseSnippet: "OK",
  status: "delivered",
  updatedAt: NOW_ISO,
  webhookId: "owh_01h455vb4pex5vsknk084sn02q",
  webhookUrl: "https://hooks.fernhill.example/mailquilt",
});

describe(OutboundWebhooksTab, () => {
  it("lists endpoints, creates a new endpoint, and reveals the one-time whsec_ signing secret", async () => {
    let createdCall = false;

    server.use(
      organizationsHandler([ACME]),
      http.get(WEBHOOKS_URL, () =>
        HttpResponse.json([
          {
            createdAt: NOW_ISO,
            description: "CRM sync",
            enabled: true,
            events: ["contact.created"],
            id: "owh_01h455vb4pex5vsknk084sn02q",
            lastDeliveredAt: NOW_ISO,
            lastDeliveryStatus: "delivered",
            updatedAt: NOW_ISO,
            url: "https://hooks.fernhill.example/mailquilt",
          },
        ])
      ),
      http.post(WEBHOOKS_URL, () => {
        createdCall = true;

        return HttpResponse.json(
          {
            secret: "whsec_aaaa_aaaa_aaaa_1111",
            webhook: {
              createdAt: NOW_ISO,
              description: "Billing hook",
              enabled: true,
              events: ["contact.created", "transactional.failed"],
              id: "owh_01h455vb4pex5vsknk084sn02r",
              lastDeliveredAt: null,
              lastDeliveryStatus: null,
              updatedAt: NOW_ISO,
              url: "https://api.fernhill.example/hooks",
            },
          },
          { status: 201 }
        );
      }),
      http.get(FAILED_JOBS_URL, () => HttpResponse.json({ jobs: [] }))
    );

    renderWithOrganizations(<OutboundWebhooksTab organization={ADMIN_ORG} />);

    await expect(
      screen.findByText("https://hooks.fernhill.example/mailquilt")
    ).resolves.toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Add endpoint" }));

    fireEvent.change(screen.getByLabelText("Endpoint URL"), {
      target: { value: "https://api.fernhill.example/hooks" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Create endpoint" }));

    await waitFor(() => {
      expect(createdCall).toBeTruthy();
    });

    await expect(
      screen.findByText("whsec_aaaa_aaaa_aaaa_1111")
    ).resolves.toBeTruthy();

    expect(
      screen.getByText("t.rawBody (timestamp + dot + raw JSON)")
    ).toBeTruthy();
  });

  it("disables Send test on disabled endpoints and notifies onViewChange when switching sub-views", async () => {
    const viewChanges: string[] = [];

    server.use(
      organizationsHandler([ACME]),
      http.get(WEBHOOKS_URL, () =>
        HttpResponse.json([
          {
            createdAt: NOW_ISO,
            description: "Paused endpoint",
            enabled: false,
            events: ["contact.created"],
            id: "owh_01h455vb4pex5vsknk084sn02z",
            lastDeliveredAt: null,
            lastDeliveryStatus: null,
            updatedAt: NOW_ISO,
            url: "https://disabled.fernhill.example/hook",
          },
        ])
      ),
      http.get(FAILED_JOBS_URL, () => HttpResponse.json({ jobs: [] }))
    );

    renderWithOrganizations(
      <OutboundWebhooksTab
        onViewChange={(next) => {
          viewChanges.push(next);
        }}
        organization={ADMIN_ORG}
        view="endpoints"
      />
    );

    await expect(
      screen.findByText("https://disabled.fernhill.example/hook")
    ).resolves.toBeTruthy();

    const sendTestButton = screen.getByRole("button", {
      name: /Send test unavailable while https:\/\/disabled\.fernhill\.example\/hook is disabled/u,
    });

    expect(
      sendTestButton.hasAttribute("disabled") ||
        sendTestButton.getAttribute("aria-disabled") === "true"
    ).toBeTruthy();

    fireEvent.click(screen.getByRole("tab", { name: /Failed/u }));

    expect(viewChanges).toStrictEqual(["failed-jobs"]);
  });

  it("requires explicit confirmation before resuming an auto-paused campaign and links aria-describedby on disabled Replay", async () => {
    const retriedPayloads: { id: string; kind: string }[] = [];

    server.use(
      organizationsHandler([ACME]),
      http.get(WEBHOOKS_URL, () => HttpResponse.json([])),
      http.get(FAILED_JOBS_URL, () =>
        HttpResponse.json({
          jobs: [
            {
              detail:
                "Hard bounce rate reached 4.2%, exceeding the 2% guardrail.",
              id: "cmp_01h455vb4pex5vsknk084sn02p",
              kind: "campaign",
              nonRetryableReason: null,
              occurredAt: NOW_ISO,
              pauseReason: "hard-bounce-rate",
              retryable: true,
              status: "paused",
              title: "December product update",
            },
            {
              detail: "SMTP timeout.",
              id: "trx_01h455vb4pex5vsknk084sn02t",
              kind: "transactional_message",
              nonRetryableReason:
                "Message body was redacted per your body retention policy and cannot be replayed.",
              occurredAt: NOW_ISO,
              pauseReason: null,
              retryable: false,
              status: "failed",
              title: "Password reset (alice@example.com)",
            },
          ],
        })
      ),
      http.post(RETRY_JOB_URL, async ({ request }) => {
        const parsed = Schema.decodeUnknownSync(RetryFailedJobInput)(
          await request.json()
        );

        retriedPayloads.push(parsed);

        return HttpResponse.json({
          id: parsed.id,
          kind: parsed.kind,
          replayedId: null,
          status: "sending",
        });
      })
    );

    renderWithOrganizations(
      <OutboundWebhooksTab initialView="failed-jobs" organization={ADMIN_ORG} />
    );

    await expect(
      screen.findByText("December product update")
    ).resolves.toBeTruthy();

    const replayButton = screen.getByRole("button", { name: "Replay" });
    const describedById = replayButton.getAttribute("aria-describedby");

    expect({
      describedText: describedById
        ? document.querySelector(`#${CSS.escape(describedById)}`)?.textContent
        : null,
      disabled: replayButton.hasAttribute("disabled"),
    }).toStrictEqual({
      describedText:
        "Message body was redacted per your body retention policy and cannot be replayed.",
      disabled: true,
    });

    fireEvent.click(screen.getByRole("button", { name: "Resume" }));

    expect(retriedPayloads).toHaveLength(0);
    await expect(
      screen.findByText("Resume auto-paused campaign?")
    ).resolves.toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Resume anyway" }));

    await waitFor(() => {
      expect(retriedPayloads).toStrictEqual([
        {
          id: "cmp_01h455vb4pex5vsknk084sn02p",
          kind: "campaign",
        },
      ]);
    });
  });

  it("shows SES tenant reinstatement copy when resuming a campaign paused by ses-tenant-disabled", async () => {
    const retriedPayloads: { id: string; kind: string }[] = [];

    server.use(
      organizationsHandler([ACME]),
      http.get(WEBHOOKS_URL, () => HttpResponse.json([])),
      http.get(FAILED_JOBS_URL, () =>
        HttpResponse.json({
          jobs: [
            {
              detail:
                'AWS SES disabled sending for tenant "client-acme" (Bounce rate exceeded limit).',
              id: "cmp_01h455vb4pex5vsknk084sn02z",
              kind: "campaign",
              nonRetryableReason: null,
              occurredAt: NOW_ISO,
              pauseReason: "ses-tenant-disabled",
              retryable: true,
              status: "paused",
              title: "January tenant digest",
            },
          ],
        })
      ),
      http.post(RETRY_JOB_URL, async ({ request }) => {
        const parsed = Schema.decodeUnknownSync(RetryFailedJobInput)(
          await request.json()
        );

        retriedPayloads.push(parsed);

        return HttpResponse.json({
          id: parsed.id,
          kind: parsed.kind,
          replayedId: null,
          status: "sending",
        });
      })
    );

    renderWithOrganizations(
      <OutboundWebhooksTab initialView="failed-jobs" organization={ADMIN_ORG} />
    );

    await expect(
      screen.findByText("January tenant digest")
    ).resolves.toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Resume" }));

    await expect(
      screen.findByText("Resume after SES tenant pause?")
    ).resolves.toBeTruthy();
    expect(screen.getByText("SES tenant sending paused")).toBeTruthy();
    expect(
      screen.getByText(
        /Confirm that the tenant is enabled or reinstated in AWS SES before resuming/u
      )
    ).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Resume sending" }));

    await waitFor(() => {
      expect(retriedPayloads).toStrictEqual([
        {
          id: "cmp_01h455vb4pex5vsknk084sn02z",
          kind: "campaign",
        },
      ]);
    });
  });

  it("renders failed jobs with 1-click Retry and disables redacted transactional jobs", async () => {
    let retriedPayload: { id: string; kind: string } | null = null;

    server.use(
      organizationsHandler([ACME]),
      http.get(WEBHOOKS_URL, () => HttpResponse.json([])),
      http.get(FAILED_JOBS_URL, () =>
        HttpResponse.json({
          jobs: [
            {
              detail: "Endpoint answered with HTTP 503.",
              id: "owd_01h455vb4pex5vsknk084sn02r",
              kind: "outbound_webhook_delivery",
              nonRetryableReason: null,
              occurredAt: NOW_ISO,
              retryable: true,
              status: "failed",
              title: "campaign.paused to https://ops.fernhill.example/alerts",
            },
            {
              detail: "SMTP timeout.",
              id: "trx_01h455vb4pex5vsknk084sn02t",
              kind: "transactional_message",
              nonRetryableReason:
                "Message body was redacted per your body retention policy and cannot be replayed.",
              occurredAt: NOW_ISO,
              retryable: false,
              status: "failed",
              title: "Password reset (alice@example.com)",
            },
          ],
        })
      ),
      http.post(RETRY_JOB_URL, async ({ request }) => {
        retriedPayload = Schema.decodeUnknownSync(RetryFailedJobInput)(
          await request.json()
        );

        return HttpResponse.json({
          id: "owd_01h455vb4pex5vsknk084sn02r",
          kind: "outbound_webhook_delivery",
          replayedId: null,
          status: "pending",
        });
      })
    );

    renderWithOrganizations(
      <OutboundWebhooksTab initialView="failed-jobs" organization={ADMIN_ORG} />
    );

    await expect(
      screen.findByText(
        "campaign.paused to https://ops.fernhill.example/alerts"
      )
    ).resolves.toBeTruthy();

    const replayButton = screen.getByRole("button", { name: "Replay" });
    expect(replayButton.hasAttribute("disabled")).toBeTruthy();

    const retryButton = screen.getByRole("button", { name: "Retry" });
    expect(retryButton.hasAttribute("disabled")).toBeFalsy();

    fireEvent.click(retryButton);

    await waitFor(() => {
      expect(retriedPayload).toStrictEqual({
        id: "owd_01h455vb4pex5vsknk084sn02r",
        kind: "outbound_webhook_delivery",
      });
    });
  });

  it("blocks non-admin members with an explanatory banner", async () => {
    server.use(organizationsHandler([ACME]));

    renderWithOrganizations(
      <OutboundWebhooksTab organization={{ ...ADMIN_ORG, role: "member" }} />
    );

    await expect(
      screen.findByText(
        "Only an organization owner or admin can manage outbound webhooks and failed jobs."
      )
    ).resolves.toBeTruthy();
  });

  it("keeps CursorPager mounted while fetching and subtracts PAGE_SIZE when paging backward from a partial final page", async () => {
    const page2Gate = Promise.withResolvers<undefined>();

    const page1Deliveries = Array.from({ length: 50 }, (_, idx) =>
      makeTestOutboundDelivery(idx + 1)
    );

    const page2Deliveries = Array.from({ length: 3 }, (_, idx) =>
      makeTestOutboundDelivery(idx + 51)
    );

    server.use(
      organizationsHandler([ACME]),
      http.get(WEBHOOKS_URL, () => HttpResponse.json([])),
      http.get(FAILED_JOBS_URL, () => HttpResponse.json({ jobs: [] })),
      http.get(`${WEBHOOKS_URL}/deliveries`, async ({ request }) => {
        const url = new URL(request.url);

        if (url.searchParams.get("after") !== null) {
          await page2Gate.promise;

          return HttpResponse.json({
            deliveries: page2Deliveries,
            nextCursor: null,
            prevCursor: page2Deliveries[0]?.id ?? null,
            total: 53,
            totalCapped: false,
          });
        }

        return HttpResponse.json({
          deliveries: page1Deliveries,
          nextCursor: page1Deliveries.at(-1)?.id ?? null,
          prevCursor: null,
          total: 53,
          totalCapped: false,
        });
      })
    );

    renderWithOrganizations(
      <OutboundWebhooksTab initialView="deliveries" organization={ADMIN_ORG} />
    );

    await expect(screen.findByText(/1–50 of 53/u)).resolves.toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: "Next page" }));

    expect(
      screen.getByRole("navigation", {
        name: "Pages of outbound webhook deliveries",
      })
    ).toBeDefined();
    expect(screen.getByText(/1–50 of 53/u)).toBeDefined();

    page2Gate.resolve(undefined);

    await expect(screen.findByText(/51–53 of 53/u)).resolves.toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: "Previous page" }));

    await expect(screen.findByText(/1–50 of 53/u)).resolves.toBeDefined();
  });

  it("returns focus to the row Delete button when cancelling DeleteOutboundWebhookDialog", async () => {
    server.use(
      organizationsHandler([ACME]),
      http.get(WEBHOOKS_URL, () =>
        HttpResponse.json([
          {
            createdAt: NOW_ISO,
            description: "CRM sync",
            enabled: true,
            events: ["contact.created"],
            id: "owh_01h455vb4pex5vsknk084sn02q",
            lastDeliveredAt: NOW_ISO,
            lastDeliveryStatus: "delivered",
            updatedAt: NOW_ISO,
            url: "https://hooks.fernhill.example/mailquilt",
          },
        ])
      ),
      http.get(FAILED_JOBS_URL, () => HttpResponse.json({ jobs: [] }))
    );

    renderWithOrganizations(<OutboundWebhooksTab organization={ADMIN_ORG} />);

    const menuButton = await screen.findByRole("button", {
      name: "More actions for https://hooks.fernhill.example/mailquilt",
    });

    menuButton.focus();
    fireEvent.click(menuButton);
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "Delete endpoint" })
    );

    const dialog = await screen.findByRole("alertdialog", {
      name: "Delete outbound webhook",
    });

    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));

    await waitFor(() => {
      expect(
        screen.queryByRole("alertdialog", { name: "Delete outbound webhook" })
      ).toBeNull();
    });

    await waitFor(() => {
      expect(document.activeElement).toBe(menuButton);
    });
  });

  it("clamps long error, response, and detail strings with expandable details across delivery and failed-job views", async () => {
    const longError = `Upstream receiver returned HTTP 500 with stack trace: ${"DatabaseConnectionTimeoutError ".repeat(10)}`;
    const longResponse = `{"error":"internal_server_error","traceId":"${"a".repeat(180)}"}`;
    const longProviderDetail = `SNS signature verification failed for message: ${"CertificateChainMismatch ".repeat(10)}`;
    const longFailedJobDetail = `Exhausted 5 delivery attempts: ${"ETIMEDOUT connect 203.0.113.42:443 ".repeat(8)}`;

    server.use(
      organizationsHandler([ACME]),
      http.get(WEBHOOKS_URL, () => HttpResponse.json([])),
      http.get(`${WEBHOOKS_URL}/deliveries`, () =>
        HttpResponse.json({
          deliveries: [
            {
              ...makeTestOutboundDelivery(1),
              deliveredAt: null,
              errorMessage: longError,
              failedAt: NOW_ISO,
              httpStatus: 500,
              responseSnippet: longResponse,
              status: "failed",
            },
          ],
          nextCursor: null,
          prevCursor: null,
          total: 1,
          totalCapped: false,
        })
      ),
      http.get(
        `*/api/organizations/${ADMIN_ORG.id}/operations/incoming-webhooks`,
        () =>
          HttpResponse.json({
            deliveries: [
              {
                detail: longProviderDetail,
                eventCount: 2,
                httpStatus: 500,
                id: "pwd_01h455vb4pex5vsknk084sn02q",
                processedAt: NOW_ISO,
                provider: "ses",
                providerConnectionId: "pcn_01h455vb4pex5vsknk084sn02q",
                providerConnectionName: "Amazon SES",
                receivedAt: NOW_ISO,
                retryable: true,
                status: "failed",
              },
              {
                detail: "Processed 1 bounce event.",
                eventCount: 1,
                httpStatus: 200,
                id: "pwd_01h455vb4pex5vsknk084sn02r",
                processedAt: NOW_ISO,
                provider: "postmark",
                providerConnectionId: "pcn_01h455vb4pex5vsknk084sn02r",
                providerConnectionName: "Postmark",
                receivedAt: NOW_ISO,
                retryable: false,
                status: "processed",
              },
            ],
            nextCursor: null,
            prevCursor: null,
            total: 2,
            totalCapped: false,
          })
      ),
      http.get(FAILED_JOBS_URL, () =>
        HttpResponse.json({
          jobs: [
            {
              detail: longFailedJobDetail,
              id: "owd_01h455vb4pex5vsknk084sn02r",
              kind: "outbound_webhook_delivery",
              nonRetryableReason: null,
              occurredAt: NOW_ISO,
              retryable: true,
              status: "failed",
              title: "contact.created to https://ops.fernhill.example/hook",
            },
          ],
        })
      )
    );

    renderWithOrganizations(
      <OutboundWebhooksTab initialView="deliveries" organization={ADMIN_ORG} />
    );

    const errorToggles = await screen.findAllByRole("button", {
      name: "Show full error",
    });

    const responseToggles = screen.getAllByRole("button", {
      name: "Show full response",
    });

    const initialExpanded = errorToggles[0]?.getAttribute("aria-expanded");
    const controlledId = errorToggles[0]?.getAttribute("aria-controls");

    const controlledText = controlledId
      ? document.querySelector(`#${CSS.escape(controlledId)}`)?.textContent
      : null;

    if (errorToggles[0] !== undefined) {
      fireEvent.click(errorToggles[0]);
    }

    const expandedAfterClick = screen
      .getByRole("button", { name: "Hide error" })
      .getAttribute("aria-expanded");

    fireEvent.click(screen.getByRole("tab", { name: /Provider/u }));

    const providerToggles = await screen.findAllByRole("button", {
      name: "Show full details",
    });

    const hasNoneAction = Boolean(screen.queryByText("None"));

    fireEvent.click(screen.getByRole("tab", { name: /Failed/u }));

    const failedToggles = await screen.findAllByRole("button", {
      name: "Show full details",
    });

    expect({
      controlledMatchesLongError: controlledText === longError,
      deliveryHasErrorToggle: errorToggles.length >= 1,
      deliveryHasResponseToggle: responseToggles.length >= 1,
      expandedAfterClick,
      failedToggleCount: failedToggles.length,
      hasNoneAction,
      initialExpanded,
      providerHasToggle: providerToggles.length >= 1,
    }).toStrictEqual({
      controlledMatchesLongError: true,
      deliveryHasErrorToggle: true,
      deliveryHasResponseToggle: true,
      expandedAfterClick: "true",
      failedToggleCount: 1,
      hasNoneAction: true,
      initialExpanded: "false",
      providerHasToggle: true,
    });
  });

  it("surfaces row-action failures as problem toasts without inline alert banners across all four sub-views", async () => {
    const endpointId = "owh_01h455vb4pex5vsknk084sn02q";

    const delivery = {
      ...makeTestOutboundDelivery(1),
      deliveredAt: null,
      errorMessage: "HTTP 503",
      failedAt: NOW_ISO,
      httpStatus: 503,
      status: "failed",
    };

    server.use(
      organizationsHandler([ACME]),
      http.get(WEBHOOKS_URL, () =>
        HttpResponse.json([
          {
            createdAt: NOW_ISO,
            description: "CRM sync",
            enabled: true,
            events: ["contact.created"],
            id: endpointId,
            lastDeliveredAt: NOW_ISO,
            lastDeliveryStatus: "delivered",
            updatedAt: NOW_ISO,
            url: "https://hooks.fernhill.example/mailquilt",
          },
        ])
      ),
      http.put(`${WEBHOOKS_URL}/${endpointId}`, () =>
        HttpResponse.json({ message: "Unavailable" }, { status: 503 })
      ),
      http.post(`${WEBHOOKS_URL}/${endpointId}/test`, () =>
        HttpResponse.json({ message: "Unavailable" }, { status: 503 })
      ),
      http.get(`${WEBHOOKS_URL}/deliveries`, () =>
        HttpResponse.json({
          deliveries: [delivery],
          nextCursor: null,
          prevCursor: null,
          total: 1,
          totalCapped: false,
        })
      ),
      http.post(`${WEBHOOKS_URL}/deliveries/${delivery.id}/retry`, () =>
        HttpResponse.json({ message: "Unavailable" }, { status: 503 })
      ),
      http.get(
        `*/api/organizations/${ADMIN_ORG.id}/operations/incoming-webhooks`,
        () =>
          HttpResponse.json({
            deliveries: [
              {
                detail: "Temporary timeout",
                eventCount: 1,
                httpStatus: 503,
                id: "pwd_01h455vb4pex5vsknk084sn02q",
                processedAt: NOW_ISO,
                provider: "ses",
                providerConnectionId: "pcn_01h455vb4pex5vsknk084sn02q",
                providerConnectionName: "Amazon SES",
                receivedAt: NOW_ISO,
                retryable: true,
                status: "failed",
              },
            ],
            nextCursor: null,
            prevCursor: null,
            total: 1,
            totalCapped: false,
          })
      ),
      http.post(
        `*/api/organizations/${ADMIN_ORG.id}/operations/incoming-webhooks/pwd_01h455vb4pex5vsknk084sn02q/retry`,
        () => HttpResponse.json({ message: "Unavailable" }, { status: 503 })
      ),
      http.get(FAILED_JOBS_URL, () =>
        HttpResponse.json({
          jobs: [
            {
              detail: "Endpoint answered with HTTP 503.",
              id: "owd_01h455vb4pex5vsknk084sn02r",
              kind: "outbound_webhook_delivery",
              nonRetryableReason: null,
              occurredAt: NOW_ISO,
              retryable: true,
              status: "failed",
              title: "campaign.paused to https://ops.fernhill.example/alerts",
            },
          ],
        })
      ),
      http.post(RETRY_JOB_URL, () =>
        HttpResponse.json({ message: "Unavailable" }, { status: 503 })
      )
    );

    renderWithOrganizations(<OutboundWebhooksTab organization={ADMIN_ORG} />);

    fireEvent.click(
      await screen.findByRole("switch", {
        name: "Enable https://hooks.fernhill.example/mailquilt",
      })
    );
    await screen.findByText(
      "Mailquilt couldn’t update that endpoint. Try again."
    );
    const toggleHadAlert = screen.queryByRole("alert") !== null;

    fireEvent.click(
      screen.getByRole("button", {
        name: "Send test to https://hooks.fernhill.example/mailquilt",
      })
    );
    await screen.findByText(
      "Mailquilt couldn’t queue the test ping. Try again."
    );
    const sendTestHadAlert = screen.queryByRole("alert") !== null;

    fireEvent.click(screen.getByRole("tab", { name: /Outbound deliveries/u }));

    const [deliveryRetry] = await screen.findAllByRole("button", {
      name: "Retry",
    });

    if (deliveryRetry !== undefined) {
      fireEvent.click(deliveryRetry);
    }

    await screen.findByText(
      "Mailquilt couldn’t retry that delivery. Try again."
    );
    const deliveryHadAlert = screen.queryByRole("alert") !== null;

    fireEvent.click(screen.getByRole("tab", { name: /Provider/u }));

    const [providerRetry] = await screen.findAllByRole("button", {
      name: "Retry",
    });

    if (providerRetry !== undefined) {
      fireEvent.click(providerRetry);
    }

    await screen.findByText(
      "Mailquilt couldn’t retry that provider webhook. Try again."
    );
    const providerHadAlert = screen.queryByRole("alert") !== null;

    fireEvent.click(screen.getByRole("tab", { name: /Failed/u }));
    fireEvent.click(await screen.findByRole("button", { name: "Retry" }));
    await screen.findByText(
      "Mailquilt couldn’t retry that job. Check its details and try again."
    );
    const failedJobHadAlert = screen.queryByRole("alert") !== null;

    expect({
      deliveryHadAlert,
      failedJobHadAlert,
      providerHadAlert,
      sendTestHadAlert,
      toggleHadAlert,
    }).toStrictEqual({
      deliveryHadAlert: false,
      failedJobHadAlert: false,
      providerHadAlert: false,
      sendTestHadAlert: false,
      toggleHadAlert: false,
    });
  });

  it("shows planVolumeLimitMessage and invalidates billing queries when retrying a failed job hits PlanVolumeLimitReached", async () => {
    server.use(
      organizationsHandler([ADMIN_ORG]),
      http.get(WEBHOOKS_URL, () => HttpResponse.json([])),
      http.get(FAILED_JOBS_URL, () =>
        HttpResponse.json({
          jobs: [
            {
              detail: "Monthly send cap reached.",
              id: "trx_01h455vb4pex5vsknk084sn02r",
              kind: "transactional_message",
              nonRetryableReason: null,
              occurredAt: NOW_ISO,
              retryable: true,
              status: "failed",
              title: "Receipt email to ada@example.com",
            },
          ],
        })
      ),
      http.post(RETRY_JOB_URL, () =>
        HttpResponse.json(
          {
            _tag: "PlanVolumeLimitReached",
            allowance: 1000,
            limit: 1000,
            plan: "agency",
            scope: "organization",
            sentCount: 1000,
          },
          { status: 409 }
        )
      )
    );

    const queryClient = createTestQueryClient();
    const billingKey = ["organizations", ADMIN_ORG.id, "billing"] as const;
    queryClient.setQueryData(billingKey, { cached: true });

    renderWithOrganizations(
      <OutboundWebhooksTab
        initialView="failed-jobs"
        organization={ADMIN_ORG}
      />,
      { queryClient }
    );

    fireEvent.click(await screen.findByRole("button", { name: "Replay" }));

    await screen.findByText(
      /This organization has reached its monthly hard send cap \(1,000 of 1,000 emails sent\)/u
    );

    expect(queryClient.getQueryState(billingKey)?.isInvalidated).toBeTruthy();
  });
});
