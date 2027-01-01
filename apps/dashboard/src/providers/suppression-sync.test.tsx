import { Organization, ProviderConnectionSchema } from "@repo/domain";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { DateTime, Schema } from "effect";
import { describe, expect, it, vi } from "vitest";

import {
  ACME,
  organizationsHandler,
  renderWithOrganizations,
} from "../organizations/test-organizations.tsx";
import { server } from "../test-setup.ts";
import { ConnectionForm } from "./connection-form.tsx";
import type { ConnectionFormResult } from "./connection-form/types-and-validation.ts";
import { makeSesConnection, makeSmtpConnection } from "./test-providers.ts";

const organization = Schema.decodeUnknownSync(Organization)(ACME);

const decodeConnection = Schema.decodeUnknownSync(ProviderConnectionSchema);

const toDate = (iso: string) => DateTime.makeUnsafe(iso);

const noopFailureMessage = () => "";

describe("Provider Edit downstream suppression sync UI", () => {
  it("renders amber retry banner with lastError and local reassurance for Amazon SES", async () => {
    server.use(organizationsHandler([ACME]));

    const ses = decodeConnection({
      ...makeSesConnection({ name: "Primary SES" }),
      createdAt: toDate("2026-11-27T09:00:00.000Z"),
      suppressionSync: {
        enabled: false,
        includeUnsubscribes: false,
        lastError: "SES rate limited suppression sync (HTTP 429).",
        lastErrorAt: toDate("2026-12-28T10:30:00.000Z"),
        retryingCount: 2,
      },
    });

    renderWithOrganizations(
      <ConnectionForm
        busy={false}
        busyLabel="Saving…"
        cancelHref="/providers"
        chooseProvider={false}
        connection={ses}
        failureMessage={noopFailureMessage}
        onSubmit={vi.fn<(connection: ConnectionFormResult) => void>()}
        organizationId={organization.id}
        senderDescription={() => "Sender description"}
        senderExample={{ email: "news@acme.example", name: "Acme News" }}
        submitLabel="Save changes"
      />
    );

    await expect(
      screen.findByText("Downstream suppression sync")
    ).resolves.toBeTruthy();
    expect(screen.getByText("Suppression sync is retrying")).toBeTruthy();
    expect(
      screen.getByText(/SES rate limited suppression sync \(HTTP 429\)\./u)
    ).toBeTruthy();
    expect(
      screen.getByText(
        /Mailquilt continues blocking these addresses locally\./u
      )
    ).toBeTruthy();
  });

  it("renders failed banner title when lastError exists with zero retrying jobs", async () => {
    server.use(organizationsHandler([ACME]));

    const ses = decodeConnection({
      ...makeSesConnection({ name: "Primary SES" }),
      createdAt: toDate("2026-11-27T09:00:00.000Z"),
      suppressionSync: {
        enabled: true,
        includeUnsubscribes: false,
        lastError: "SES rejected suppression sync credentials (HTTP 403).",
        lastErrorAt: toDate("2026-12-28T10:30:00.000Z"),
        retryingCount: 0,
      },
    });

    renderWithOrganizations(
      <ConnectionForm
        busy={false}
        busyLabel="Saving…"
        cancelHref="/providers"
        chooseProvider={false}
        connection={ses}
        failureMessage={noopFailureMessage}
        onSubmit={vi.fn<(connection: ConnectionFormResult) => void>()}
        organizationId={organization.id}
        senderDescription={() => "Sender description"}
        senderExample={{ email: "news@acme.example", name: "Acme News" }}
        submitLabel="Save changes"
      />
    );

    await expect(
      screen.findByText("Suppression sync failed")
    ).resolves.toBeTruthy();
    expect(screen.queryByText("Suppression sync is retrying")).toBeNull();
    expect(
      screen.getByText(
        /SES rejected suppression sync credentials \(HTTP 403\)\./u
      )
    ).toBeTruthy();
  });

  it("enables nested opt-out checkbox when switch turns on and submits suppressionSync", async () => {
    const onSubmit = vi.fn<(connection: ConnectionFormResult) => void>();

    server.use(organizationsHandler([ACME]));

    const ses = decodeConnection({
      ...makeSesConnection({ name: "Primary SES" }),
      createdAt: toDate("2026-11-27T09:00:00.000Z"),
    });

    renderWithOrganizations(
      <ConnectionForm
        busy={false}
        busyLabel="Saving…"
        cancelHref="/providers"
        chooseProvider={false}
        connection={ses}
        failureMessage={noopFailureMessage}
        onSubmit={onSubmit}
        organizationId={organization.id}
        senderDescription={() => "Sender description"}
        senderExample={{ email: "news@acme.example", name: "Acme News" }}
        submitLabel="Save changes"
      />
    );

    const syncSwitch = await screen.findByRole("switch", {
      name: "Sync suppressions to Amazon SES",
    });

    const unsubCheckbox = screen.getByRole("checkbox", {
      name: "Also sync marketing unsubscribes and opt-outs",
    });

    expect(
      unsubCheckbox.getAttribute("aria-disabled") === "true" ||
        Object.hasOwn(unsubCheckbox.dataset, "disabled")
    ).toBeTruthy();

    fireEvent.click(syncSwitch);
    await waitFor(() => {
      const refreshed = screen.getByRole("checkbox", {
        name: "Also sync marketing unsubscribes and opt-outs",
      });

      expect(
        refreshed.getAttribute("aria-disabled") === "true" ||
          Object.hasOwn(refreshed.dataset, "disabled")
      ).toBeFalsy();
    });

    const nativeInput = screen
      .getByRole("checkbox", {
        name: "Also sync marketing unsubscribes and opt-outs",
      })
      .parentElement?.querySelector('input[type="checkbox"]');

    if (nativeInput !== null && nativeInput !== undefined) {
      fireEvent.click(nativeInput);
    }

    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));

    await waitFor(() => {
      expect(onSubmit).toHaveBeenCalledOnce();
    });

    expect(onSubmit.mock.calls[0]?.[0]).toMatchObject({
      provider: "ses",
      suppressionSync: {
        enabled: true,
        includeUnsubscribes: true,
      },
    });
  });

  it("renders a calm unsupported note with zero toggles for SMTP", async () => {
    server.use(organizationsHandler([ACME]));

    const smtp = decodeConnection({
      ...makeSmtpConnection({ name: "Backup SMTP" }),
      createdAt: toDate("2026-11-22T09:00:00.000Z"),
    });

    renderWithOrganizations(
      <ConnectionForm
        busy={false}
        busyLabel="Saving…"
        cancelHref="/providers"
        chooseProvider={false}
        connection={smtp}
        failureMessage={noopFailureMessage}
        onSubmit={vi.fn<(connection: ConnectionFormResult) => void>()}
        organizationId={organization.id}
        senderDescription={() => "Sender description"}
        senderExample={{ email: "news@acme.example", name: "Acme News" }}
        submitLabel="Save changes"
      />
    );

    await expect(
      screen.findByText("Downstream suppression sync")
    ).resolves.toBeTruthy();
    expect(
      screen.getByText(/isn’t available for custom SMTP connections/u)
    ).toBeTruthy();
    expect(screen.queryByRole("switch")).toBeNull();
  });

  it("renders a calm unsupported note with zero toggles for Lettermint", async () => {
    server.use(organizationsHandler([ACME]));

    const lettermint = decodeConnection({
      createdAt: toDate("2026-12-20T09:00:00.000Z"),
      defaultForCampaigns: false,
      defaultForTransactional: false,
      emailsPerMinute: null,
      from: { email: "news@eu.acme.example", name: "Acme" },
      id: "pcn_01h455vb4pex5vsknk084sn02z",
      lettermint: {
        broadcastRoute: "broadcast",
        sandboxRoute: null,
        transactionalRoute: "default",
        webhookConfigured: true,
      },
      name: "Lettermint EU",
      provider: "lettermint",
    });

    renderWithOrganizations(
      <ConnectionForm
        busy={false}
        busyLabel="Saving…"
        cancelHref="/providers"
        chooseProvider={false}
        connection={lettermint}
        failureMessage={noopFailureMessage}
        onSubmit={vi.fn<(connection: ConnectionFormResult) => void>()}
        organizationId={organization.id}
        senderDescription={() => "Sender description"}
        senderExample={{ email: "news@eu.acme.example", name: "Acme" }}
        submitLabel="Save changes"
      />
    );

    await expect(
      screen.findByText("Downstream suppression sync")
    ).resolves.toBeTruthy();
    expect(screen.getByText(/isn’t available for Lettermint/u)).toBeTruthy();
    expect(screen.queryByRole("switch")).toBeNull();
  });
});
