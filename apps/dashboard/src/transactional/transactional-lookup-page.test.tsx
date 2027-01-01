import {
  Organization,
  SendTransactionalMessageInput,
  TemplateIdSchema,
  TransactionalMessageIdSchema,
} from "@repo/domain";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { Schema } from "effect";
import { http, HttpResponse } from "msw";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  ACME,
  renderWithOrganizations,
} from "../organizations/test-organizations.tsx";
import { DEFAULT_SUPPRESSION_SYNC } from "../providers/test-providers.ts";
import { server } from "../test-setup.ts";
import { TransactionalLookupPage } from "./transactional-lookup-page.tsx";
import type { TransactionalSearch } from "./transactional-search.ts";

const ORG = Schema.decodeUnknownSync(Organization)(ACME);

const MSG_1 = TransactionalMessageIdSchema.make(
  "trx_01h455vb4pex5vsknk084sn02q"
);

const MSG_2 = TransactionalMessageIdSchema.make(
  "trx_01h455vb4pex5vsknk084sn02r"
);

const MSG_DEEP = TransactionalMessageIdSchema.make(
  "trx_01h455vb4pex5vsknk084sn02s"
);

const TEMPLATE_ID = TemplateIdSchema.make("tpl_01h455vb4pex5vsknk084sn02q");
const PROVIDER_ID = "pcn_01h455vb4pex5vsknk084sn02q";

const makeProvider = (defaultForTransactional: boolean) => ({
  createdAt: "2026-12-01T10:00:00.000Z",
  defaultForCampaigns: true,
  defaultForTransactional,
  emailsPerMinute: null,
  from: { email: "receipts@fernhill.co", name: "Fernhill" },
  id: PROVIDER_ID,
  name: "Postmark Transactional",
  provider: "postmark" as const,
  suppressionSync: DEFAULT_SUPPRESSION_SYNC,
  postmark: {
    messageStream: "outbound",
    streamType: "transactional" as const,
    webhookConfigured: true,
    webhookSecretSaved: true,
  },
  updatedAt: "2026-12-01T10:00:00.000Z",
});

const makeTemplate = () => ({
  createdAt: "2026-12-01T10:00:00.000Z",
  format: "html" as const,
  hasUnpublishedChanges: false,
  id: TEMPLATE_ID,
  name: "Password Reset",
  publishedVersionId: null,
  publishedVersionNumber: null,
  revision: 1,
  subject: "Reset your password",
  updatedAt: "2026-12-01T10:00:00.000Z",
  defaultLocale: "en",
  locales: ["en"],
});

interface MessageFixture {
  readonly attachments: readonly {
    readonly contentId: string | null;
    readonly contentType: string;
    readonly disposition: "attachment" | "inline";
    readonly filename: string;
    readonly sizeBytes: number;
  }[];
  readonly bcc: readonly string[];
  readonly bodyRedactedAt: string | null;
  readonly bodyRetentionDays: number;
  readonly cancelledAt: string | null;
  readonly cc: readonly string[];
  readonly complainedAt: string | null;
  readonly createdAt: string;
  readonly failedAt: string | null;
  readonly failureDetail: string | null;
  readonly failureReason:
    | "auth"
    | "blocked"
    | "failed"
    | "host-not-found"
    | "rejected"
    | "tls"
    | "unavailable"
    | "unreachable"
    | null;
  readonly from: { readonly email: string; readonly name: string | null };
  readonly hardBouncedAt: string | null;
  readonly headers: Readonly<Record<string, string>>;
  readonly id: typeof MSG_1;
  readonly providerConnectionId: string | null;
  readonly providerMessageId: string | null;
  readonly replayedFromMessageId: typeof MSG_1 | null;
  readonly replyTo: string | null;
  readonly sandbox: boolean;
  readonly scheduledFor: string | null;
  readonly sentAt: string | null;
  readonly softBouncedAt: string | null;
  readonly status:
    | "cancelled"
    | "failed"
    | "queued"
    | "sandbox"
    | "scheduled"
    | "sending"
    | "sent";
  readonly subject: string;
  readonly templateId: typeof TEMPLATE_ID | null;
  readonly to: string;
  readonly updatedAt: string;
}

const makeMessage = (overrides: Partial<MessageFixture> = {}) => ({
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
  from: { email: "no-reply@fernhill.co", name: "Fernhill" },
  hardBouncedAt: null,
  headers: {},
  id: MSG_1,
  providerConnectionId: PROVIDER_ID,
  providerMessageId: "<msg-123@smtp.fernhill.co>",
  replayedFromMessageId: null,
  replyTo: null,
  sandbox: false,
  scheduledFor: null,
  sentAt: "2026-12-20T10:00:02.000Z",
  softBouncedAt: null,
  status: "sent",
  subject: "Reset your password",
  templateId: TEMPLATE_ID,
  to: "ada@example.com",
  updatedAt: "2026-12-20T10:00:02.000Z",
  ...overrides,
});

const emptyPage = () => ({
  messages: [],
  next: null,
  previous: null,
  start: 0,
  total: 0,
});

const makeDomain = (
  status: "blocked" | "ready" | "warning" | null = "ready",
  domain = "fernhill.co"
) => ({
  check:
    status === null
      ? null
      : {
          checkedAt: "2026-12-01T10:00:00.000Z",
          dkim: [
            {
              name: `pm._domainkey.${domain}`,
              problem: status === "blocked" ? "missing" : null,
              selector: "pm",
              status: status === "blocked" ? "fail" : "pass",
            },
          ],
          dmarc: {
            name: `_dmarc.${domain}`,
            policy: "quarantine",
            problem: null,
            record: "v=DMARC1; p=quarantine",
            status: "pass",
          },
          dnsHost: "cloudflare",
          dnsZoneApex: domain,
          returnPath: null,
          spf: {
            name: domain,
            problem: null,
            record: "v=spf1 ~all",
            status: "pass",
          },
          status,
        },
  createdAt: "2026-12-01T10:00:00.000Z",
  dkimSelectors: ["pm"],
  domain,
  id: "sdm_01h455vb4pex5vsknk084sn02q",
  returnPath: null,
});

const mockSupportEndpoints = ({
  domains = [makeDomain("ready")],
  providers = [makeProvider(true)],
  templates = [makeTemplate()],
}: {
  readonly domains?: readonly unknown[];
  readonly providers?: readonly unknown[];
  readonly templates?: readonly unknown[];
} = {}) => {
  server.use(
    http.get("*/api/organizations", () => HttpResponse.json([ACME])),
    http.get(`*/api/organizations/${ORG.id}/provider-connections`, () =>
      HttpResponse.json(providers)
    ),
    http.get(`*/api/organizations/${ORG.id}/sending-domains`, () =>
      HttpResponse.json(domains)
    ),
    http.get(`*/api/organizations/${ORG.id}/templates`, () =>
      HttpResponse.json({
        next: null,
        previous: null,
        start: 0,
        templates,
        total: templates.length,
      })
    )
  );
};

const EMPTY_SEARCH: TransactionalSearch = {};

const StatefulTransactionalPage = ({
  initialSearch = EMPTY_SEARCH,
  onSearchSpy,
}: {
  readonly initialSearch?: TransactionalSearch;
  readonly onSearchSpy?: (next: TransactionalSearch) => void;
}) => {
  const [search, setSearch] = useState<TransactionalSearch>(initialSearch);

  return (
    <TransactionalLookupPage
      onSearch={(next) => {
        onSearchSpy?.(next);
        setSearch(next);
      }}
      organization={ORG}
      search={search}
    />
  );
};

describe("Transactional page", () => {
  beforeEach(() => {
    window.happyDOM?.setViewport({ height: 900, width: 1280 });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("renders sandbox dry-run test form when no provider is connected, validates To email inline, submits sandbox payload, and shows sandbox cURL", async () => {
    const sentPayloads: (typeof SendTransactionalMessageInput.Type)[] = [];
    let listCalls = 0;

    mockSupportEndpoints({ domains: [], providers: [], templates: [] });
    server.use(
      http.get(`*/api/organizations/${ORG.id}/transactional`, () => {
        listCalls += 1;

        return HttpResponse.json(
          listCalls === 1
            ? emptyPage()
            : {
                messages: [
                  makeMessage({
                    id: MSG_1,
                    templateId: null,
                    to: "ada@example.com",
                  }),
                ],
                next: null,
                previous: null,
                start: 0,
                total: 1,
              }
        );
      }),
      http.post(
        `*/api/organizations/${ORG.id}/transactional/send`,
        async ({ request }) => {
          const decoded = Schema.decodeUnknownSync(
            SendTransactionalMessageInput
          )(await request.json());

          sentPayloads.push(decoded);

          return HttpResponse.json(
            { id: MSG_1, sandbox: true, scheduledFor: null, status: "sandbox" },
            { status: 202 }
          );
        }
      )
    );

    renderWithOrganizations(<StatefulTransactionalPage />);
    await screen.findByRole("heading", { name: "Send a sandbox test" });
    const code = screen.getByText(/\/transactional\/send/u).textContent ?? "";

    expect(
      [
        screen.queryByText("No provider or DNS needed yet") !== null,
        screen
          .getByRole("link", { name: "Connect a provider" })
          .getAttribute("href") === "/providers/new",
        screen.queryByText("No default transactional provider set") === null,
        screen.queryByRole("button", { name: "API quickstart" }) === null,
        code.includes(`/api/organizations/${ORG.id}/transactional/send`),
        code.includes('"sandbox": true'),
        !code.includes("fromEmail"),
      ].every(Boolean)
    ).toBeTruthy();

    const toInput = screen.getByLabelText("To email");
    fireEvent.change(toInput, { target: { value: "not-an-email" } });
    fireEvent.click(screen.getByRole("button", { name: "Send sandbox test" }));
    const toAlert = await screen.findByText("Enter a valid email address.");
    const toErrLocal = Boolean(toInput.parentElement?.contains(toAlert));

    fireEvent.change(toInput, { target: { value: "ada@example.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Send sandbox test" }));
    await screen.findByText("Sandbox accepted");

    expect(
      [
        toErrLocal,
        sentPayloads.length === 1,
        sentPayloads[0]?.sandbox === true,
        sentPayloads[0]?.fromEmail === undefined,
        sentPayloads[0]?.providerConnectionId === undefined,
        sentPayloads[0]?.to === "ada@example.com",
        screen.queryByText("Sandbox mode (sandbox@mailquilt.invalid)") !== null,
      ].every(Boolean)
    ).toBeTruthy();
  });

  it("blocks in-browser test send when provider exists but sending domain is not added", async () => {
    mockSupportEndpoints({
      domains: [],
      providers: [makeProvider(true)],
      templates: [],
    });
    server.use(
      http.get(`*/api/organizations/${ORG.id}/transactional`, () =>
        HttpResponse.json(emptyPage())
      )
    );

    renderWithOrganizations(<StatefulTransactionalPage />);

    const domainLink = await screen.findByRole("link", {
      name: "Verify a sending domain",
    });

    expect(domainLink.getAttribute("href")).toBe("/domains");
    expect(
      screen.queryByRole("button", { name: "Send test email" })
    ).toBeNull();
    expect(
      screen.queryByRole("link", { name: "Connect a provider" })
    ).toBeNull();
  });

  it("sends a browser test email, shows confirmation row, supports Send another, and jumps to log via View in log", async () => {
    const sentPayloads: (typeof SendTransactionalMessageInput.Type)[] = [];
    let listCalls = 0;

    mockSupportEndpoints({
      domains: [makeDomain("ready")],
      providers: [makeProvider(true)],
      templates: [],
    });
    server.use(
      http.get(`*/api/organizations/${ORG.id}/transactional`, () => {
        listCalls += 1;

        if (listCalls === 1) {
          return HttpResponse.json(emptyPage());
        }

        return HttpResponse.json({
          messages: [
            makeMessage({
              id: MSG_1,
              subject: "Test transactional email from Mailquilt",
              templateId: null,
              to: "ada@example.com",
            }),
          ],
          next: null,
          previous: null,
          start: 0,
          total: 1,
        });
      }),
      http.post(
        `*/api/organizations/${ORG.id}/transactional/send`,
        async ({ request }) => {
          sentPayloads.push(
            Schema.decodeUnknownSync(SendTransactionalMessageInput)(
              await request.json()
            )
          );

          return HttpResponse.json(
            { id: MSG_1, sandbox: false, scheduledFor: null, status: "queued" },
            { status: 202 }
          );
        }
      ),
      http.get(`*/api/organizations/${ORG.id}/transactional/${MSG_1}`, () =>
        HttpResponse.json(
          makeMessage({
            id: MSG_1,
            subject: "Test transactional email from Mailquilt",
            templateId: null,
            to: "ada@example.com",
          })
        )
      )
    );

    renderWithOrganizations(<StatefulTransactionalPage />);

    const toInput = await screen.findByLabelText("To email");

    if (!(toInput instanceof HTMLInputElement)) {
      throw new Error("Expected To email to be an input");
    }

    expect(toInput.value).toBe("ada@example.com");

    fireEvent.click(screen.getByRole("button", { name: "Send test email" }));

    await expect(screen.findByText(/Sent to/u)).resolves.toBeDefined();
    expect({
      messageIdShown: screen.queryByText(MSG_1) !== null,
      payload: sentPayloads[0],
    }).toStrictEqual({
      messageIdShown: true,
      payload: expect.objectContaining({
        fromEmail: "receipts@fernhill.co",
        providerConnectionId: PROVIDER_ID,
        subject: "Test transactional email from Mailquilt",
        to: "ada@example.com",
      }),
    });

    fireEvent.click(screen.getByRole("button", { name: "Send another" }));
    await screen.findByRole("button", { name: "Send test email" });
    expect(screen.getByRole("button", { name: "View log" })).toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: "Send test email" }));

    const viewInLog = await screen.findByRole("button", {
      name: "View in log",
    });

    fireEvent.click(viewInLog);

    const inspector = await screen.findByRole("dialog", {
      name: "Message details",
    });

    await expect(
      within(inspector).findByText("Test transactional email from Mailquilt")
    ).resolves.toBeDefined();
  });

  it("validates invalid recipient emails inline and surfaces API failure details for retry", async () => {
    mockSupportEndpoints({
      domains: [makeDomain("ready")],
      providers: [makeProvider(true)],
      templates: [],
    });
    server.use(
      http.get(`*/api/organizations/${ORG.id}/transactional`, () =>
        HttpResponse.json(emptyPage())
      ),
      http.post(`*/api/organizations/${ORG.id}/transactional/send`, () =>
        HttpResponse.json(
          {
            _tag: "RecipientSuppressed",
            reason: "hard-bounce",
          },
          { status: 422 }
        )
      )
    );

    renderWithOrganizations(<StatefulTransactionalPage />);

    const toInput = await screen.findByLabelText("To email");

    fireEvent.change(toInput, { target: { value: "not-an-email" } });
    fireEvent.click(screen.getByRole("button", { name: "Send test email" }));

    await expect(
      screen.findByText("Enter a valid email address.")
    ).resolves.toBeDefined();
    expect(toInput.getAttribute("aria-invalid")).toBe("true");

    fireEvent.change(toInput, {
      target: { value: "recipient@invalid.test" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send test email" }));

    await expect(
      screen.findByText("Couldn’t send test email")
    ).resolves.toBeDefined();
    expect(
      screen.getByText(
        "recipient@invalid.test is suppressed because of a prior hard bounce. View Suppressions or try another address."
      )
    ).toBeDefined();
    expect(toInput.getAttribute("aria-invalid")).toBe("true");
  });

  it("prefills default transactional provider email and opens/closes API quickstart dialog when messages exist", async () => {
    mockSupportEndpoints({ providers: [makeProvider(true)], templates: [] });
    server.use(
      http.get(`*/api/organizations/${ORG.id}/transactional`, () =>
        HttpResponse.json({
          messages: [makeMessage()],
          next: null,
          previous: null,
          start: 0,
          total: 1,
        })
      )
    );

    renderWithOrganizations(<StatefulTransactionalPage />);

    await screen.findByRole("button", {
      name: /Inspect message to ada@example\.com/u,
    });

    expect(
      screen.queryByText("No default transactional provider set")
    ).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "API quickstart" }));

    const dialog = await screen.findByRole("dialog", {
      name: "API quickstart",
    });

    expect(
      within(dialog).getByText(/\/transactional\/send/u).textContent
    ).toContain("receipts@fernhill.co");
    expect(
      within(dialog).getByRole("link", { name: "Manage API keys" })
    ).toBeDefined();
    expect(
      within(dialog).getByRole("link", { name: "Provider connections" })
    ).toBeDefined();

    fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));
    await waitFor(() => {
      expect(
        screen.queryByRole("dialog", { name: "API quickstart" })
      ).toBeNull();
    });
  });

  it("renders activity feed with resolved template names, filters, and filtered empty clear action", async () => {
    const requestedUrls: string[] = [];
    mockSupportEndpoints();
    server.use(
      http.get(`*/api/organizations/${ORG.id}/transactional`, ({ request }) => {
        requestedUrls.push(request.url);
        const url = new URL(request.url);

        if (url.searchParams.get("search") === "missing") {
          return HttpResponse.json(emptyPage());
        }

        return HttpResponse.json({
          messages: [
            makeMessage(),
            makeMessage({
              id: MSG_2,
              status: "failed",
              subject: "Receipt #1042",
              templateId: null,
              to: "grace@example.com",
            }),
          ],
          next: null,
          previous: null,
          start: 0,
          total: 2,
        });
      })
    );

    renderWithOrganizations(<StatefulTransactionalPage />);

    await screen.findByRole("button", {
      name: /Inspect message to ada@example\.com/u,
    });
    expect({
      graceRow:
        screen.queryByRole("button", {
          name: /Inspect message to grace@example\.com, Failed, Receipt #1042/u,
        }) !== null,
      inlineHtml: screen.queryByText("Inline HTML") !== null,
      passwordReset: screen.queryByText("Password Reset") !== null,
    }).toStrictEqual({
      graceRow: true,
      inlineHtml: true,
      passwordReset: true,
    });

    const searchInput = screen.getByRole("searchbox", {
      name: "Search transactional messages",
    });

    fireEvent.change(searchInput, { target: { value: "missing" } });
    fireEvent.submit(searchInput);

    await expect(
      screen.findByText("No matching transactional messages")
    ).resolves.toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    await expect(
      screen.findByRole("button", {
        name: /Inspect message to ada@example\.com/u,
      })
    ).resolves.toBeDefined();
    expect(
      requestedUrls.some((url) => url.includes("search=missing"))
    ).toBeTruthy();
  });

  it("forwards status and templateId filters to the list API", async () => {
    const requestedUrls: string[] = [];
    mockSupportEndpoints();
    server.use(
      http.get(`*/api/organizations/${ORG.id}/transactional`, ({ request }) => {
        requestedUrls.push(request.url);

        return HttpResponse.json({
          messages: [makeMessage({ status: "failed" })],
          next: null,
          previous: null,
          start: 0,
          total: 1,
        });
      })
    );

    renderWithOrganizations(
      <StatefulTransactionalPage
        initialSearch={{ status: "failed", templateId: TEMPLATE_ID }}
      />
    );

    await screen.findByRole("button", {
      name: /Inspect message to ada@example\.com, Failed/u,
    });

    expect(
      requestedUrls.some(
        (url) =>
          url.includes("status=failed") &&
          url.includes(`templateId=${TEMPLATE_ID}`)
      )
    ).toBeTruthy();
  });

  it("pages forward and backward using cursor pagination", async () => {
    const onSearchSpy = vi.fn<(next: TransactionalSearch) => void>();
    mockSupportEndpoints();
    server.use(
      http.get(`*/api/organizations/${ORG.id}/transactional`, ({ request }) => {
        const url = new URL(request.url);

        if (url.searchParams.get("after") === MSG_1) {
          return HttpResponse.json({
            messages: [
              makeMessage({
                id: MSG_2,
                subject: "Second page email",
                to: "grace@example.com",
              }),
            ],
            next: null,
            previous: MSG_2,
            start: 1,
            total: 2,
          });
        }

        return HttpResponse.json({
          messages: [makeMessage()],
          next: MSG_1,
          previous: null,
          start: 0,
          total: 2,
        });
      })
    );

    renderWithOrganizations(
      <StatefulTransactionalPage onSearchSpy={onSearchSpy} />
    );

    await screen.findByRole("button", {
      name: /Inspect message to ada@example\.com/u,
    });

    fireEvent.click(screen.getByRole("button", { name: "Next page" }));
    await expect(
      screen.findByRole("button", {
        name: /Inspect message to grace@example\.com/u,
      })
    ).resolves.toBeDefined();
    expect(onSearchSpy).toHaveBeenCalledWith({ after: MSG_1 });

    fireEvent.click(screen.getByRole("button", { name: "Previous page" }));
    await expect(
      screen.findByRole("button", {
        name: /Inspect message to ada@example\.com/u,
      })
    ).resolves.toBeDefined();
    expect(onSearchSpy).toHaveBeenCalledWith({ before: MSG_2 });
  });

  it("opens inspector sheet with copyable IDs, resolved names, and auth failure link", async () => {
    mockSupportEndpoints();
    server.use(
      http.get(`*/api/organizations/${ORG.id}/transactional`, () =>
        HttpResponse.json({
          messages: [
            makeMessage({
              failedAt: "2026-12-20T10:00:05.000Z",
              failureDetail: "Invalid API token",
              failureReason: "auth",
              status: "failed",
            }),
          ],
          next: null,
          previous: null,
          start: 0,
          total: 1,
        })
      ),
      http.get(`*/api/organizations/${ORG.id}/transactional/${MSG_1}`, () =>
        HttpResponse.json(
          makeMessage({
            failedAt: "2026-12-20T10:00:05.000Z",
            failureDetail: "Invalid API token",
            failureReason: "auth",
            status: "failed",
          })
        )
      )
    );

    renderWithOrganizations(<StatefulTransactionalPage />);

    const rowButton = await screen.findByRole("button", {
      name: /Inspect message to ada@example\.com/u,
    });

    fireEvent.click(rowButton);

    const inspector = await screen.findByRole("dialog", {
      name: "Message details",
    });

    await expect(
      within(inspector).findByText("Postmark Transactional")
    ).resolves.toBeDefined();
    expect(
      within(inspector).getByRole("button", {
        name: `Copy message ID ${MSG_1}`,
      })
    ).toBeDefined();
    expect(
      within(inspector).getByRole("button", {
        name: "Copy provider message ID <msg-123@smtp.fernhill.co>",
      })
    ).toBeDefined();
    expect(
      within(inspector)
        .getByRole("link", { name: "Check provider credentials" })
        .getAttribute("href")
    ).toBe("/providers");
    expect(
      within(inspector)
        .getByRole("link", { name: "Password Reset" })
        .getAttribute("href")
    ).toBe(`/templates/${TEMPLATE_ID}`);
  });

  it("links blocked suppression and domain failures to the right remediation page", async () => {
    mockSupportEndpoints();
    server.use(
      http.get(`*/api/organizations/${ORG.id}/transactional`, () =>
        HttpResponse.json(emptyPage())
      ),
      http.get(`*/api/organizations/${ORG.id}/transactional/${MSG_1}`, () =>
        HttpResponse.json(
          makeMessage({
            failureDetail: "Recipient is suppressed",
            failureReason: "blocked",
            status: "failed",
          })
        )
      ),
      http.get(`*/api/organizations/${ORG.id}/transactional/${MSG_2}`, () =>
        HttpResponse.json(
          makeMessage({
            failureDetail: "Sending domain verification failed",
            failureReason: "blocked",
            id: MSG_2,
            status: "failed",
          })
        )
      )
    );

    renderWithOrganizations(
      <StatefulTransactionalPage initialSearch={{ messageId: MSG_1 }} />
    );

    await expect(
      screen.findByRole("link", { name: "View suppressions" })
    ).resolves.toBeDefined();
    expect(
      screen
        .getByRole("link", { name: "View suppressions" })
        .getAttribute("href")
    ).toBe("/suppressions");

    renderWithOrganizations(
      <StatefulTransactionalPage initialSearch={{ messageId: MSG_2 }} />
    );

    const domainLink = await screen.findByRole("link", {
      name: "Check sending domains",
    });

    expect(domainLink.getAttribute("href")).toBe("/domains");
  });

  it("polls every 3s while queued until the message settles to sent", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let fetches = 0;
    const secondFetch = Promise.withResolvers<boolean>();

    mockSupportEndpoints();
    server.use(
      http.get(`*/api/organizations/${ORG.id}/transactional`, () =>
        HttpResponse.json({
          messages: [
            makeMessage({
              providerMessageId: null,
              sentAt: null,
              status: "queued",
            }),
          ],
          next: null,
          previous: null,
          start: 0,
          total: 1,
        })
      ),
      http.get(`*/api/organizations/${ORG.id}/transactional/${MSG_1}`, () => {
        fetches += 1;

        if (fetches === 1) {
          return HttpResponse.json(
            makeMessage({
              providerMessageId: null,
              sentAt: null,
              status: "queued",
            })
          );
        }

        secondFetch.resolve(true);

        return HttpResponse.json(makeMessage({ status: "sent" }));
      })
    );

    renderWithOrganizations(
      <StatefulTransactionalPage initialSearch={{ messageId: MSG_1 }} />
    );

    const inspector = await screen.findByRole("dialog", {
      name: "Message details",
    });

    await expect(within(inspector).findByText("Queued")).resolves.toBeDefined();

    await vi.advanceTimersByTimeAsync(3000);
    await secondFetch.promise;

    await expect(
      within(inspector).findByText("Sent", { selector: "span" })
    ).resolves.toBeDefined();
    expect(fetches).toBe(2);

    await vi.advanceTimersByTimeAsync(3000);
    expect(fetches).toBe(2);
  });

  it("supports deep-linking a messageId not present on page 1 and handles 404", async () => {
    mockSupportEndpoints();
    server.use(
      http.get(`*/api/organizations/${ORG.id}/transactional`, () =>
        HttpResponse.json({
          messages: [makeMessage({ id: MSG_1, subject: "Page 1 email" })],
          next: null,
          previous: null,
          start: 0,
          total: 1,
        })
      ),
      http.get(`*/api/organizations/${ORG.id}/transactional/${MSG_DEEP}`, () =>
        HttpResponse.json(
          makeMessage({
            id: MSG_DEEP,
            providerConnectionId: "pcn_01h455vb4pex5vsknk084sn99z",
            subject: "Deep-linked receipt",
            to: "linus@example.com",
          })
        )
      ),
      http.get(`*/api/organizations/${ORG.id}/transactional/${MSG_2}`, () =>
        HttpResponse.json(
          { _tag: "TransactionalMessageNotFound" },
          { status: 404 }
        )
      )
    );

    renderWithOrganizations(
      <StatefulTransactionalPage initialSearch={{ messageId: MSG_DEEP }} />
    );

    const inspector = await screen.findByRole("dialog", {
      name: "Message details",
    });

    await expect(
      within(inspector).findByText("Deep-linked receipt")
    ).resolves.toBeDefined();
    expect(within(inspector).getByText("Removed connection")).toBeDefined();

    renderWithOrganizations(
      <StatefulTransactionalPage initialSearch={{ messageId: MSG_2 }} />
    );
    await expect(screen.findByText("Message not found")).resolves.toBeDefined();
  });

  it("resolves template names across multiple pages instead of dropping names past page 1", async () => {
    const PAGE_2_TEMPLATE_ID = TemplateIdSchema.make(
      "tpl_01h455vb4pex5vsknk084sn02r"
    );

    mockSupportEndpoints();
    server.use(
      http.get(`*/api/organizations/${ORG.id}/templates`, ({ request }) => {
        const after = new URL(request.url).searchParams.get("after");

        if (after === null) {
          return HttpResponse.json({
            next: TEMPLATE_ID,
            previous: null,
            start: 0,
            templates: [makeTemplate()],
            total: 2,
          });
        }

        return HttpResponse.json({
          next: null,
          previous: PAGE_2_TEMPLATE_ID,
          start: 1,
          templates: [
            {
              ...makeTemplate(),
              id: PAGE_2_TEMPLATE_ID,
              name: "Page Two Receipt",
            },
          ],
          total: 2,
        });
      }),
      http.get(`*/api/organizations/${ORG.id}/transactional`, () =>
        HttpResponse.json({
          messages: [
            makeMessage({
              subject: "Second page template email",
              templateId: PAGE_2_TEMPLATE_ID,
            }),
          ],
          next: null,
          previous: null,
          start: 0,
          total: 1,
        })
      )
    );

    renderWithOrganizations(<StatefulTransactionalPage />);

    await expect(screen.findByText("Page Two Receipt")).resolves.toBeDefined();
  });

  it("surfaces sending-domain query failures in the quickstart test-send prerequisite check", async () => {
    mockSupportEndpoints();
    server.use(
      http.get(`*/api/organizations/${ORG.id}/sending-domains`, () =>
        HttpResponse.error()
      ),
      http.get(`*/api/organizations/${ORG.id}/transactional`, () =>
        HttpResponse.json(emptyPage())
      )
    );

    renderWithOrganizations(<StatefulTransactionalPage />);

    await expect(
      screen.findByText(
        "Couldn’t load your provider or sending domain settings."
      )
    ).resolves.toBeDefined();
  });

  it("shows an advisory notice and still submits test send when sending domain is unchecked or previously blocked", async () => {
    let submittedCount = 0;

    mockSupportEndpoints({
      domains: [makeDomain("blocked")],
      providers: [makeProvider(true)],
      templates: [],
    });
    server.use(
      http.get(`*/api/organizations/${ORG.id}/transactional`, () =>
        HttpResponse.json(emptyPage())
      ),
      http.post(`*/api/organizations/${ORG.id}/transactional/send`, () => {
        submittedCount += 1;

        return HttpResponse.json(
          {
            _tag: "SendingDomainNotReady",
            domain: "fernhillcoffee.com",
            sendingDomainId: "sdm_01h455vb4pex5vsknk084sn02q",
          },
          { status: 409 }
        );
      })
    );

    renderWithOrganizations(<StatefulTransactionalPage />);

    const toInput = await screen.findByLabelText("To email");
    expect(screen.getByText(/re-check its DNS records live/u)).toBeDefined();

    fireEvent.change(toInput, { target: { value: "ada@example.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Send test email" }));

    await expect(screen.findByRole("alert")).resolves.toBeDefined();
    expect(submittedCount).toBe(1);
  });

  it("opens modal sheet without unmounting Recent sends, steps rows with Previous/Next, and restores focus", async () => {
    const first = makeMessage({
      id: MSG_1,
      subject: "First message subject",
      to: "ada@example.com",
    });

    const second = makeMessage({
      id: MSG_2,
      status: "failed",
      subject: "Second message subject",
      to: "grace@example.com",
    });

    mockSupportEndpoints();
    server.use(
      http.get(`*/api/organizations/${ORG.id}/transactional`, () =>
        HttpResponse.json({
          messages: [first, second],
          next: null,
          previous: null,
          start: 0,
          total: 2,
        })
      ),
      http.get(`*/api/organizations/${ORG.id}/transactional/${MSG_1}`, () =>
        HttpResponse.json(first)
      ),
      http.get(`*/api/organizations/${ORG.id}/transactional/${MSG_2}`, () =>
        HttpResponse.json(second)
      )
    );

    renderWithOrganizations(<StatefulTransactionalPage />);

    const tableBefore = await screen.findByRole("table", {
      name: "Transactional messages",
    });

    const firstRow = screen.getByRole("button", {
      name: /Inspect message to ada@example\.com/u,
    });

    const secondRow = screen.getByRole("button", {
      name: /Inspect message to grace@example\.com/u,
    });

    fireEvent.click(firstRow);

    const inspector = await screen.findByRole("dialog", {
      name: "Message details",
    });

    await within(inspector).findByText("First message subject");
    expect(
      screen.getByRole("table", {
        hidden: true,
        name: "Transactional messages",
      })
    ).toBe(tableBefore);

    const prev = within(inspector).getByRole("button", {
      name: "Previous message",
    });

    const next = within(inspector).getByRole("button", {
      name: "Next message",
    });

    expect([
      prev.hasAttribute("disabled"),
      next.hasAttribute("disabled"),
    ]).toStrictEqual([true, false]);

    next.focus();
    fireEvent.click(next);

    await within(inspector).findByText("Second message subject");
    expect([
      document.activeElement === prev,
      prev.hasAttribute("disabled"),
      next.hasAttribute("disabled"),
    ]).toStrictEqual([true, false, true]);

    fireEvent.click(
      within(inspector).getByRole("button", { name: "Close message details" })
    );

    await waitFor(() => {
      expect(
        screen.queryByRole("dialog", { name: "Message details" })
      ).toBeNull();
    });
    await waitFor(() => {
      expect(document.activeElement).toBe(secondRow);
    });
  });
});
