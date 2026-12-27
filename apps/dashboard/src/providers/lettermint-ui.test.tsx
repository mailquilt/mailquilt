import { Organization, ProviderConnectionIdSchema } from "@repo/domain";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { Schema } from "effect";
import { http, HttpResponse } from "msw";
import { describe, expect, it, vi } from "vitest";

import {
  ACME,
  organizationsHandler,
  renderWithOrganizations,
} from "../organizations/test-organizations.tsx";
import { server } from "../test-setup.ts";
import { BouncesPage } from "./bounces-page.tsx";
import { ConnectionForm } from "./connection-form.tsx";
import type { ConnectionFormResult } from "./connection-form/types-and-validation.ts";
import { ProvidersPage } from "./providers-page.tsx";
import { CONNECTIONS_API, makeLettermintConnection } from "./test-providers.ts";

const organization = Schema.decodeUnknownSync(Organization)(ACME);

const WebhookSecretPayloadSchema = Schema.Struct({
  webhookSecret: Schema.optionalKey(Schema.String),
});

describe("Lettermint EU provider UI", () => {
  it("renders a Lettermint connection with EU routes and webhook status on ProvidersPage", async () => {
    const lettermint = makeLettermintConnection({
      defaultForCampaigns: true,
      defaultForTransactional: true,
      lettermint: {
        broadcastRoute: "broadcast",
        sandboxRoute: null,
        transactionalRoute: "transactional",
        webhookConfigured: true,
      },
      name: "Lettermint EU",
    });

    server.use(
      organizationsHandler([ACME]),
      http.get(CONNECTIONS_API, () => HttpResponse.json([lettermint]))
    );

    renderWithOrganizations(
      <ProvidersPage
        organization={organization}
        testEmailTo="ada@acme.example"
      />
    );

    const row = await screen.findByRole("row", { name: /^Lettermint EU/u });

    expect(row.textContent).toContain("Lettermint EU");
    expect(row.textContent).toContain("transactional");
    expect(row.textContent).toContain("broadcast");
  });

  it("discovers Lettermint routes and submits a dual-stream connection", async () => {
    const onSubmit = vi.fn<(connection: ConnectionFormResult) => void>();

    server.use(
      organizationsHandler([ACME]),
      http.post(`${CONNECTIONS_API}/inspect`, () =>
        HttpResponse.json({
          canListDomains: true,
          canListRoutes: true,
          domains: [
            {
              dkimSelectors: ["lm1", "lm2"],
              dns: {
                dkim: true,
                dmarc: true,
                spf: true,
              },
              domain: "acme.example",
              returnPath: "lm.acme.example",
              state: "verified",
              verified: true,
            },
          ],
          hasBroadcastRoute: true,
          hasSandboxRoute: false,
          provider: "lettermint",
          routes: [
            {
              id: "transactional",
              isDefault: true,
              name: "Default Transactional",
              routeType: "transactional",
            },
            {
              id: "broadcast",
              isDefault: false,
              name: "Marketing Broadcast",
              routeType: "broadcast",
            },
          ],
        })
      )
    );

    renderWithOrganizations(
      <ConnectionForm
        busy={false}
        busyLabel="Connecting…"
        cancelHref="/providers"
        chooseProvider
        failureMessage={() => {
          // WARNING: intentionally empty for test submit inspection.
        }}
        onSubmit={onSubmit}
        organizationId={organization.id}
        senderDescription={() => "The address your emails appear to come from."}
        senderExample={{ email: "news@acme.example", name: "Acme News" }}
        submitLabel="Connect"
      />
    );

    fireEvent.click(await screen.findByRole("radio", { name: /Lettermint/u }));

    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "Lettermint EU" },
    });
    fireEvent.change(
      screen.getByLabelText("Lettermint API token", { selector: "input" }),
      {
        target: { value: "lm_aaaa_aaaa_aaaa_1111" },
      }
    );

    fireEvent.click(
      screen.getByRole("button", { name: /Check token and discover routes/u })
    );

    await expect(screen.findByText(/acme\.example/u)).resolves.toBeTruthy();

    fireEvent.click(
      screen.getByRole("button", { name: "transactional (Transactional)" })
    );
    fireEvent.click(
      screen.getByRole("button", { name: "broadcast (Broadcast)" })
    );

    fireEvent.change(screen.getByLabelText("From email"), {
      target: { value: "news@acme.example" },
    });

    fireEvent.click(screen.getByRole("button", { name: "Connect" }));

    await waitFor(() => {
      expect(onSubmit).toHaveBeenCalledOnce();
    });

    expect(onSubmit.mock.calls[0]?.[0]).toMatchObject({
      lettermint: {
        broadcastRoute: "broadcast",
        transactionalRoute: "transactional",
      },
      name: "Lettermint EU",
      provider: "lettermint",
    });
  });

  it("loads the Lettermint webhook URL and saves a signing secret on BouncesPage", async () => {
    const connection = makeLettermintConnection({
      id: "pcn_01h455vb4pex5vsknk084sn02s",
      lettermint: {
        broadcastRoute: "broadcast",
        sandboxRoute: null,
        transactionalRoute: "transactional",
        webhookConfigured: false,
      },
      name: "Lettermint EU",
    });

    let savedSecret: string | null = null;

    server.use(
      organizationsHandler([ACME]),
      http.get(CONNECTIONS_API, () =>
        HttpResponse.json([
          {
            ...connection,
            lettermint: {
              ...connection.lettermint,
              webhookConfigured: savedSecret !== null,
            },
          },
        ])
      ),
      http.get(`${CONNECTIONS_API}/:id/lettermint-notifications-url`, () =>
        HttpResponse.json({
          url: "https://mail.acme.example/api/webhooks/lettermint?token=lm_tok_aaaa",
        })
      ),
      http.put(
        `${CONNECTIONS_API}/:id/lettermint-webhooks/secret`,
        async ({ request }) => {
          const body = Schema.decodeUnknownSync(WebhookSecretPayloadSchema)(
            await request.json()
          );

          savedSecret = body.webhookSecret ?? null;

          return HttpResponse.json({
            ...connection,
            lettermint: {
              ...connection.lettermint,
              webhookConfigured: true,
            },
          });
        }
      )
    );

    renderWithOrganizations(
      <BouncesPage
        organization={organization}
        providerConnectionId={ProviderConnectionIdSchema.make(connection.id)}
      />
    );

    await screen.findByRole("heading", { name: "Connect Lettermint webhooks" });

    fireEvent.change(
      screen.getByLabelText("Lettermint webhook signing secret", {
        selector: "input",
      }),
      {
        target: { value: "lm_whsec_aaaa_aaaa_aaaa" },
      }
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Save signing secret" })
    );

    await waitFor(() => {
      expect(savedSecret).toBe("lm_whsec_aaaa_aaaa_aaaa");
    });
  });

  it("requires re-entering the API token and warns about webhook reset when editing Lettermint routes", async () => {
    const existing = makeLettermintConnection({
      lettermint: {
        broadcastRoute: "broadcast",
        sandboxRoute: null,
        transactionalRoute: "default",
        webhookConfigured: true,
      },
      name: "Lettermint EU",
    });

    const onSubmit = vi.fn<(connection: ConnectionFormResult) => void>();

    server.use(organizationsHandler([ACME]));

    renderWithOrganizations(
      <ConnectionForm
        busy={false}
        busyLabel="Saving…"
        cancelHref="/providers"
        connection={existing}
        failureMessage={() => {
          // WARNING: intentionally empty for test submit inspection.
        }}
        onSubmit={onSubmit}
        organizationId={organization.id}
        senderDescription={() => "The address your emails appear to come from."}
        senderExample={{ email: "news@acme.example", name: "Acme News" }}
        submitLabel="Save changes"
      />
    );

    const broadcastInput = await screen.findByLabelText(
      "Broadcast route (optional)"
    );

    expect(
      screen.queryByLabelText("Lettermint API token", { selector: "input" })
    ).toBeNull();

    fireEvent.change(broadcastInput, {
      target: { value: "marketing-eu" },
    });

    await expect(
      screen.findByLabelText("Lettermint API token", {
        selector: "input",
      })
    ).resolves.toBeTruthy();
    expect(screen.getByText(/webhook signing secret/iu)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));

    await waitFor(() => {
      expect(screen.getByText("Enter the Lettermint API token.")).toBeTruthy();
    });
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("shows the top Campaigns-default warning banner when a transactional-only Lettermint connection is Campaigns default", async () => {
    const transactionalOnlyLettermint = makeLettermintConnection({
      defaultForCampaigns: true,
      defaultForTransactional: true,
      lettermint: {
        broadcastRoute: null,
        sandboxRoute: null,
        transactionalRoute: "default",
        webhookConfigured: true,
      },
      name: "Lettermint Transactional",
    });

    server.use(
      organizationsHandler([ACME]),
      http.get(CONNECTIONS_API, () =>
        HttpResponse.json([transactionalOnlyLettermint])
      )
    );

    renderWithOrganizations(
      <ProvidersPage
        organization={organization}
        testEmailTo="ada@acme.example"
      />
    );

    const banner = await screen.findByRole("alert", {
      name: "Lettermint Broadcast route missing",
    });

    expect(banner.textContent).toContain(
      "Lettermint Transactional is set as Campaigns default, but has no Broadcast route configured"
    );

    const row = screen.getByRole("row", { name: /^Lettermint Transactional/u });

    expect(row.textContent).toContain("Transactional only");
  });

  it("confirms before removing a configured Lettermint webhook signing secret", async () => {
    let deleteCalled = false;

    const configured = makeLettermintConnection({
      lettermint: {
        broadcastRoute: "broadcast",
        sandboxRoute: null,
        transactionalRoute: "default",
        webhookConfigured: true,
      },
      name: "Lettermint EU",
    });

    let current = configured;

    server.use(
      organizationsHandler([ACME]),
      http.get(CONNECTIONS_API, () => HttpResponse.json([current])),
      http.get(
        `${CONNECTIONS_API}/${configured.id}/lettermint-notifications-url`,
        () =>
          HttpResponse.json({
            notificationsUrl: "https://mail.example/api/webhooks/lettermint",
          })
      ),
      http.delete(
        `${CONNECTIONS_API}/${configured.id}/lettermint-webhooks/secret`,
        () => {
          deleteCalled = true;
          current = {
            ...configured,
            lettermint: { ...configured.lettermint, webhookConfigured: false },
          };

          return HttpResponse.json(current);
        }
      )
    );

    renderWithOrganizations(
      <BouncesPage
        organization={organization}
        providerConnectionId={ProviderConnectionIdSchema.make(configured.id)}
      />
    );

    await screen.findByText(/HMAC-SHA256 webhook signing secret saved/iu);
    fireEvent.click(screen.getByText("Webhook URL and signing secret"));
    fireEvent.click(
      await screen.findByRole("button", { name: "Remove signing secret" })
    );

    expect(deleteCalled).toBeFalsy();
    await screen.findByRole("alertdialog", {
      name: "Remove webhook signing secret?",
    });
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(deleteCalled).toBeFalsy();

    fireEvent.click(
      await screen.findByRole("button", { name: "Remove signing secret" })
    );
    await screen.findByRole("alertdialog", {
      name: "Remove webhook signing secret?",
    });
    fireEvent.click(screen.getByRole("button", { name: "Remove secret" }));

    await screen.findByText("Connect Lettermint webhooks");
    expect(deleteCalled).toBeTruthy();
    expect(document.activeElement).not.toBe(document.body);
  });
});
