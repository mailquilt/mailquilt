import {
  Organization,
  TemplateIdSchema,
  TransactionalMessageIdSchema,
} from "@repo/domain";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { Schema } from "effect";
import { http, HttpResponse } from "msw";
import { useState } from "react";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import {
  ACME,
  organizationsHandler,
  renderWithOrganizations,
} from "../organizations/test-organizations.tsx";
import { server } from "../test-setup.ts";
import { TransactionalLookupPage } from "./transactional-lookup-page.tsx";
import type { TransactionalSearch } from "./transactional-search.ts";

const ORG = Schema.decodeUnknownSync(Organization)(ACME);
const PROVIDER_ID = "pcn_01h455vb4pex5vsknk084sn02q";
const TEMPLATE_ID = TemplateIdSchema.make("tpl_01h455vb4pex5vsknk084sn02q");

const NOW = new Date("2026-11-27T10:20:00.000Z");

const MSG_SCHED = TransactionalMessageIdSchema.make(
  "trx_01h455vb4pex5vsknk084sn02q"
);

const MSG_SENT = TransactionalMessageIdSchema.make(
  "trx_01h455vb4pex5vsknk084sn02r"
);

const MSG_FAILED = TransactionalMessageIdSchema.make(
  "trx_01h455vb4pex5vsknk084sn02s"
);

const MSG_CANCELLED = TransactionalMessageIdSchema.make(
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
  createdAt: "2026-11-27T09:00:00.000Z",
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
  scheduledFor: "2026-11-30T14:00:00.000Z",
  sentAt: null,
  softBouncedAt: null,
  status: "scheduled" as const,
  subject: "Upcoming invoice",
  templateId: TEMPLATE_ID,
  to: "ada@example.com",
  updatedAt: "2026-11-27T09:00:00.000Z",
};

const StatefulPage = ({
  initialSearch,
}: {
  readonly initialSearch: TransactionalSearch;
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
          createdAt: "2026-11-01T10:00:00.000Z",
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
          updatedAt: "2026-11-01T10:00:00.000Z",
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
            createdAt: "2026-11-01T10:00:00.000Z",
            format: "html",
            hasUnpublishedChanges: false,
            id: TEMPLATE_ID,
            name: "Invoice Receipt",
            publishedVersionId: null,
            publishedVersionNumber: null,
            revision: 1,
            subject: "Invoice",
            updatedAt: "2026-11-01T10:00:00.000Z",
            defaultLocale: "en",
            locales: ["en"],
          },
        ],
        total: 1,
      })
    )
  );
};

const openRescheduleDialog = async () => {
  const inspector = await screen.findByRole("dialog", {
    name: "Message details",
  });

  const rescheduleButton = await within(inspector).findByRole("button", {
    name: "Reschedule",
  });

  fireEvent.click(rescheduleButton);

  const dialog = await screen.findByRole("dialog", {
    name: "Reschedule message",
  });

  return { dialog, inspector, rescheduleButton };
};

const pickDay = async (dialog: HTMLElement, name: RegExp) => {
  fireEvent.click(within(dialog).getByRole("button", { name: /^Day /u }));
  fireEvent.click(await screen.findByRole("button", { name }));
};

const typeTime = (dialog: HTMLElement, value: string) =>
  fireEvent.change(within(dialog).getByLabelText("Time (24-hour)"), {
    target: { value },
  });

const submitForm = (dialog: HTMLElement) =>
  fireEvent.submit(dialog.querySelector("form") ?? document.body);

describe("Transactional message reschedule dialog", () => {
  beforeAll(() => {
    vi.stubEnv("TZ", "Europe/London");
  });

  beforeEach(() => {
    window.happyDOM?.setViewport({ height: 900, width: 1280 });
    vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
    mockSupport();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  afterAll(() => {
    vi.unstubAllEnvs();
  });

  it("reschedules a scheduled message, updates the inspector timestamp, shows toast, and restores focus to Reschedule", async () => {
    const payloads: unknown[] = [];
    let currentMessage = baseMessage;

    server.use(
      http.get(`*/api/organizations/${ORG.id}/transactional`, () =>
        HttpResponse.json({
          messages: [currentMessage],
          next: null,
          previous: null,
          start: 0,
          total: 1,
        })
      ),
      http.get(`*/api/organizations/${ORG.id}/transactional/${MSG_SCHED}`, () =>
        HttpResponse.json(currentMessage)
      ),
      http.patch(
        `*/api/organizations/${ORG.id}/transactional/${MSG_SCHED}/schedule`,
        async ({ request }) => {
          const raw = await request.json();

          const decoded = Schema.decodeUnknownSync(
            Schema.Struct({ sendAt: Schema.String })
          )(raw);

          payloads.push(raw);
          currentMessage = {
            ...currentMessage,
            scheduledFor: decoded.sendAt,
            updatedAt: "2026-11-27T10:21:00.000Z",
          };

          return HttpResponse.json(currentMessage);
        }
      )
    );

    renderWithOrganizations(
      <StatefulPage initialSearch={{ messageId: MSG_SCHED }} />
    );

    const { dialog, inspector, rescheduleButton } =
      await openRescheduleDialog();

    const saveButton = within(dialog).getByRole("button", {
      name: "Save new time",
    });

    submitForm(dialog);

    expect({
      disabledInitially: saveButton.hasAttribute("disabled"),
      hasSubtitle: dialog.textContent?.includes(
        "Moves the scheduled delivery to ada@example.com. Choose any time up to 30 days ahead."
      ),
      initialTime: within(dialog)
        .getByLabelText("Time (24-hour)")
        .getAttribute("value"),
      noOpPayloads: payloads,
    }).toStrictEqual({
      disabledInitially: true,
      hasSubtitle: true,
      initialTime: "14:00",
      noOpPayloads: [],
    });

    await pickDay(dialog, /November 29/u);
    typeTime(dialog, "16:30");

    expect({
      disabledAfterEdit: saveButton.hasAttribute("disabled"),
      hasCurrentSchedule: dialog.textContent?.includes(
        "Currently scheduled for Monday, Nov 30 at 14:00."
      ),
      hasPreviewTime: dialog.textContent?.includes("Sunday, Nov 29 at 16:30"),
    }).toStrictEqual({
      disabledAfterEdit: false,
      hasCurrentSchedule: true,
      hasPreviewTime: true,
    });

    submitForm(dialog);

    await screen.findByText("Rescheduled message");

    await waitFor(() => {
      expect(
        screen.queryByRole("dialog", { name: "Reschedule message" })
      ).toBeNull();
    });

    await waitFor(() => {
      expect(document.activeElement).toBe(rescheduleButton);
    });

    expect({
      feedUpdated: screen
        .getByRole("table", { hidden: true, name: "Transactional messages" })
        .textContent?.includes("Nov 29"),
      inspectorUpdated: inspector.textContent?.includes("Nov 29, 2026"),
      payloads,
    }).toStrictEqual({
      feedUpdated: true,
      inspectorUpdated: true,
      payloads: [{ sendAt: "2026-11-29T16:30:00.000Z" }],
    });
  });

  it("restores focus to Reschedule when closed with Cancel without closing the inspector", async () => {
    server.use(
      http.get(`*/api/organizations/${ORG.id}/transactional`, () =>
        HttpResponse.json({
          messages: [baseMessage],
          next: null,
          previous: null,
          start: 0,
          total: 1,
        })
      ),
      http.get(`*/api/organizations/${ORG.id}/transactional/${MSG_SCHED}`, () =>
        HttpResponse.json(baseMessage)
      )
    );

    renderWithOrganizations(
      <StatefulPage initialSearch={{ messageId: MSG_SCHED }} />
    );

    const { dialog, inspector, rescheduleButton } =
      await openRescheduleDialog();

    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));

    await waitFor(() => {
      expect(
        screen.queryByRole("dialog", { name: "Reschedule message" })
      ).toBeNull();
    });

    await waitFor(() => {
      expect(document.activeElement).toBe(rescheduleButton);
    });

    expect(inspector.isConnected).toBeTruthy();
  });

  it("blocks past times and times beyond 30 days ahead client-side without sending a network request", async () => {
    let calls = 0;

    server.use(
      http.get(`*/api/organizations/${ORG.id}/transactional`, () =>
        HttpResponse.json({
          messages: [baseMessage],
          next: null,
          previous: null,
          start: 0,
          total: 1,
        })
      ),
      http.get(`*/api/organizations/${ORG.id}/transactional/${MSG_SCHED}`, () =>
        HttpResponse.json(baseMessage)
      ),
      http.patch(
        `*/api/organizations/${ORG.id}/transactional/${MSG_SCHED}/schedule`,
        () => {
          calls += 1;

          return HttpResponse.json(baseMessage);
        }
      )
    );

    renderWithOrganizations(
      <StatefulPage initialSearch={{ messageId: MSG_SCHED }} />
    );

    const { dialog } = await openRescheduleDialog();

    await pickDay(dialog, /November 27/u);
    typeTime(dialog, "9:00");

    await expect(
      within(dialog).findByText("9:00 has passed. It’s 10:20 now.")
    ).resolves.toBeDefined();

    submitForm(dialog);
    expect(calls).toBe(0);

    fireEvent.click(within(dialog).getByRole("button", { name: /^Day /u }));
    fireEvent.click(
      await screen.findByRole("button", { name: "Go to the Next Month" })
    );
    fireEvent.click(
      await screen.findByRole("button", { name: /December 28/u })
    );
    typeTime(dialog, "12:00");

    await expect(
      within(dialog).findByText("Choose a time within 30 days from now.")
    ).resolves.toBeDefined();

    submitForm(dialog);
    expect(calls).toBe(0);
  });

  it("handles server-side ScheduleInPast and TransactionalScheduleTooFar as inline field errors without duplicate alert banners", async () => {
    let attempt = 0;

    server.use(
      http.get(`*/api/organizations/${ORG.id}/transactional`, () =>
        HttpResponse.json({
          messages: [baseMessage],
          next: null,
          previous: null,
          start: 0,
          total: 1,
        })
      ),
      http.get(`*/api/organizations/${ORG.id}/transactional/${MSG_SCHED}`, () =>
        HttpResponse.json(baseMessage)
      ),
      http.patch(
        `*/api/organizations/${ORG.id}/transactional/${MSG_SCHED}/schedule`,
        () => {
          attempt += 1;

          if (attempt === 1) {
            return HttpResponse.json(
              { _tag: "ScheduleInPast" },
              { status: 422 }
            );
          }

          return HttpResponse.json(
            { _tag: "TransactionalScheduleTooFar", maxDays: 30 },
            { status: 422 }
          );
        }
      )
    );

    renderWithOrganizations(
      <StatefulPage initialSearch={{ messageId: MSG_SCHED }} />
    );

    const { dialog } = await openRescheduleDialog();

    typeTime(dialog, "15:00");
    submitForm(dialog);

    await expect(
      within(dialog).findByText(
        "Mailquilt’s server says that time has passed. Check your device’s clock, or choose a later time."
      )
    ).resolves.toBeDefined();
    expect(within(dialog).getAllByRole("alert")).toHaveLength(1);

    typeTime(dialog, "16:00");
    submitForm(dialog);

    await expect(
      within(dialog).findByText("Choose a time within 30 days from now.")
    ).resolves.toBeDefined();
    expect(within(dialog).getAllByRole("alert")).toHaveLength(1);
  });

  it("handles TransactionalMessageNotScheduled by showing an alert banner, refreshing the inspector, and focusing close on dismiss", async () => {
    let alreadySent = false;

    const sentMessage = {
      ...baseMessage,
      sentAt: "2026-11-27T10:19:00.000Z",
      status: "sent" as const,
      updatedAt: "2026-11-27T10:19:00.000Z",
    };

    server.use(
      http.get(`*/api/organizations/${ORG.id}/transactional`, () =>
        HttpResponse.json({
          messages: [alreadySent ? sentMessage : baseMessage],
          next: null,
          previous: null,
          start: 0,
          total: 1,
        })
      ),
      http.get(`*/api/organizations/${ORG.id}/transactional/${MSG_SCHED}`, () =>
        HttpResponse.json(alreadySent ? sentMessage : baseMessage)
      ),
      http.patch(
        `*/api/organizations/${ORG.id}/transactional/${MSG_SCHED}/schedule`,
        () => {
          alreadySent = true;

          return HttpResponse.json(
            { _tag: "TransactionalMessageNotScheduled" },
            { status: 409 }
          );
        }
      )
    );

    renderWithOrganizations(
      <StatefulPage initialSearch={{ messageId: MSG_SCHED }} />
    );

    const { dialog, inspector } = await openRescheduleDialog();

    typeTime(dialog, "15:30");
    submitForm(dialog);

    await expect(
      within(dialog).findByText(
        "This message is no longer scheduled. It may have already been sent or cancelled."
      )
    ).resolves.toBeDefined();

    await waitFor(() => {
      expect(
        within(inspector).queryByRole("button", { name: "Reschedule" })
      ).toBeNull();
    });

    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));

    const closeButton = within(inspector).getByRole("button", {
      name: "Close message details",
    });

    await waitFor(() => {
      expect(document.activeElement).toBe(closeButton);
    });
  });

  it("shows plain-English error banners for BillingAccountReadOnly and OrganizationSuspended", async () => {
    let attempt = 0;

    server.use(
      http.get(`*/api/organizations/${ORG.id}/transactional`, () =>
        HttpResponse.json({
          messages: [baseMessage],
          next: null,
          previous: null,
          start: 0,
          total: 1,
        })
      ),
      http.get(`*/api/organizations/${ORG.id}/transactional/${MSG_SCHED}`, () =>
        HttpResponse.json(baseMessage)
      ),
      http.patch(
        `*/api/organizations/${ORG.id}/transactional/${MSG_SCHED}/schedule`,
        () => {
          attempt += 1;

          if (attempt === 1) {
            return HttpResponse.json(
              { _tag: "BillingAccountReadOnly" },
              { status: 403 }
            );
          }

          return HttpResponse.json(
            { _tag: "OrganizationSuspended" },
            { status: 403 }
          );
        }
      )
    );

    renderWithOrganizations(
      <StatefulPage initialSearch={{ messageId: MSG_SCHED }} />
    );

    const { dialog } = await openRescheduleDialog();

    typeTime(dialog, "15:00");
    submitForm(dialog);

    await expect(
      within(dialog).findByText(
        "This organization is read-only. Go to Billing to pick or reactivate a plan."
      )
    ).resolves.toBeDefined();

    typeTime(dialog, "16:00");
    submitForm(dialog);

    await expect(
      within(dialog).findByText(
        "Sending for this organization is suspended. Contact your instance administrator before rescheduling."
      )
    ).resolves.toBeDefined();
  });

  it.each([
    {
      id: MSG_SENT,
      message: {
        ...baseMessage,
        id: MSG_SENT,
        scheduledFor: null,
        sentAt: "2026-11-27T09:05:00.000Z",
        status: "sent" as const,
        subject: "Sent invoice",
      },
      status: "sent",
    },
    {
      id: MSG_FAILED,
      message: {
        ...baseMessage,
        failedAt: "2026-11-27T09:05:00.000Z",
        failureDetail: "SMTP timeout",
        failureReason: "unreachable" as const,
        id: MSG_FAILED,
        scheduledFor: null,
        status: "failed" as const,
        subject: "Failed invoice",
      },
      status: "failed",
    },
    {
      id: MSG_CANCELLED,
      message: {
        ...baseMessage,
        cancelledAt: "2026-11-27T09:05:00.000Z",
        id: MSG_CANCELLED,
        status: "cancelled" as const,
        subject: "Cancelled invoice",
      },
      status: "cancelled",
    },
    {
      id: MSG_SANDBOX,
      message: {
        ...baseMessage,
        id: MSG_SANDBOX,
        sandbox: true,
        scheduledFor: null,
        status: "sandbox" as const,
        subject: "Sandbox invoice",
      },
      status: "sandbox",
    },
  ])(
    "does not render Reschedule for $status messages",
    async ({ id, message }) => {
      server.use(
        http.get(`*/api/organizations/${ORG.id}/transactional`, () =>
          HttpResponse.json({
            messages: [message],
            next: null,
            previous: null,
            start: 0,
            total: 1,
          })
        ),
        http.get(`*/api/organizations/${ORG.id}/transactional/${id}`, () =>
          HttpResponse.json(message)
        )
      );

      renderWithOrganizations(
        <StatefulPage initialSearch={{ messageId: id }} />
      );

      const inspector = await screen.findByRole("dialog", {
        name: "Message details",
      });

      await within(inspector).findByText(message.subject);

      expect(
        within(inspector).queryByRole("button", { name: "Reschedule" })
      ).toBeNull();
    }
  );

  it.each([
    {
      label: "past scheduledFor",
      now: new Date("2026-11-27T10:20:10.000Z"),
      scheduledFor: "2026-11-27T10:15:00.000Z",
    },
    {
      label: "same-minute future scheduledFor with non-zero seconds",
      now: new Date("2026-11-27T10:20:10.000Z"),
      scheduledFor: "2026-11-27T10:20:45.000Z",
    },
  ])(
    "opens cleanly on the next valid minute when $label",
    async ({ now, scheduledFor }) => {
      vi.setSystemTime(now);
      const nearMessage = { ...baseMessage, scheduledFor };

      server.use(
        http.get(`*/api/organizations/${ORG.id}/transactional`, () =>
          HttpResponse.json({
            messages: [nearMessage],
            next: null,
            previous: null,
            start: 0,
            total: 1,
          })
        ),
        http.get(
          `*/api/organizations/${ORG.id}/transactional/${MSG_SCHED}`,
          () => HttpResponse.json(nearMessage)
        )
      );

      renderWithOrganizations(
        <StatefulPage initialSearch={{ messageId: MSG_SCHED }} />
      );

      const { dialog } = await openRescheduleDialog();

      const saveButton = within(dialog).getByRole("button", {
        name: "Save new time",
      });

      expect({
        alerts: within(dialog).queryAllByRole("alert").length,
        initialTime: within(dialog)
          .getByLabelText("Time (24-hour)")
          .getAttribute("value"),
        saveDisabled: saveButton.hasAttribute("disabled"),
      }).toStrictEqual({
        alerts: 0,
        initialTime: "10:21",
        saveDisabled: false,
      });
    }
  );
});
