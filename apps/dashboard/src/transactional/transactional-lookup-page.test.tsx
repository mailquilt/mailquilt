import {
  Organization,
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
import { server } from "../test-setup.ts";
import { TransactionalLookupPage } from "./transactional-lookup-page.tsx";
import { readTransactionalSearch } from "./transactional-search.ts";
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
  id: TEMPLATE_ID,
  name: "Password Reset",
  subject: "Reset your password",
  updatedAt: "2026-12-01T10:00:00.000Z",
});

interface MessageFixture {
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
  readonly id: typeof MSG_1;
  readonly providerConnectionId: string | null;
  readonly providerMessageId: string | null;
  readonly replyTo: string | null;
  readonly sentAt: string | null;
  readonly softBouncedAt: string | null;
  readonly status: "failed" | "queued" | "sending" | "sent";
  readonly subject: string;
  readonly templateId: typeof TEMPLATE_ID | null;
  readonly to: string;
  readonly updatedAt: string;
}

const makeMessage = (overrides: Partial<MessageFixture> = {}) => ({
  complainedAt: null,
  createdAt: "2026-12-20T10:00:00.000Z",
  failedAt: null,
  failureDetail: null,
  failureReason: null,
  from: { email: "no-reply@fernhill.co", name: "Fernhill" },
  hardBouncedAt: null,
  id: MSG_1,
  providerConnectionId: PROVIDER_ID,
  providerMessageId: "<msg-123@smtp.fernhill.co>",
  replyTo: null,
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

const mockSupportEndpoints = ({
  providers = [makeProvider(true)],
  templates = [makeTemplate()],
}: {
  readonly providers?: readonly unknown[];
  readonly templates?: readonly unknown[];
} = {}) => {
  server.use(
    http.get("*/api/organizations", () => HttpResponse.json([ACME])),
    http.get(`*/api/organizations/${ORG.id}/provider-connections`, () =>
      HttpResponse.json(providers)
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

  it("renders Developer Quickstart and no-default-provider banner on true empty state", async () => {
    mockSupportEndpoints({ providers: [], templates: [] });
    server.use(
      http.get(`*/api/organizations/${ORG.id}/transactional`, () =>
        HttpResponse.json(emptyPage())
      )
    );

    renderWithOrganizations(<StatefulTransactionalPage />);

    await expect(
      screen.findByRole("heading", {
        name: "Send your first transactional email",
      })
    ).resolves.toBeDefined();

    const banner = await screen.findByText(
      "No default transactional provider set"
    );

    const codeBlock = screen.getByText(/\/transactional\/send/u);

    expect({
      bannerShown: Boolean(banner),
      hasEndpoint: codeBlock.textContent?.includes(
        `/api/organizations/${ORG.id}/transactional/send`
      ),
      hasFallbackFrom: codeBlock.textContent?.includes("orders@yourdomain.com"),
      hasTemplateHint: Boolean(screen.getByText(/Using a template\?/u)),
      headerQuickstartButton: screen.queryByRole("button", {
        name: "API quickstart",
      }),
    }).toStrictEqual({
      bannerShown: true,
      hasEndpoint: true,
      hasFallbackFrom: true,
      hasTemplateHint: true,
      headerQuickstartButton: null,
    });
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
    expect(screen.getByText("Password Reset")).toBeDefined();
    expect(screen.getByText("Inline HTML")).toBeDefined();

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

  it("opens docked inspector with copyable IDs, resolved names, and auth failure link", async () => {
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

    const inspector = await screen.findByRole("complementary", {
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

    const inspector = await screen.findByRole("complementary", {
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

    const inspector = await screen.findByRole("complementary", {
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
});

describe(readTransactionalSearch, () => {
  it("keeps valid filters, drops invalid fields, and preserves only one cursor", () => {
    const parsed = readTransactionalSearch({
      after: MSG_1,
      before: MSG_2,
      messageId: "invalid",
      search: "ada",
      status: "failed",
      templateId: TEMPLATE_ID,
    });

    expect(parsed).toStrictEqual({
      after: MSG_1,
      search: "ada",
      status: "failed",
      templateId: TEMPLATE_ID,
    });
  });
});
