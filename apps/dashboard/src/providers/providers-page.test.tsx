import { Organization, ProviderConnectionIdSchema } from "@repo/domain";
import type { ProviderConnectionId } from "@repo/domain";
import { focusManager } from "@tanstack/react-query";
import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { Deferred, Effect, Schema } from "effect";
import { http, HttpResponse } from "msw";
import { useState } from "react";
import { describe, expect, it } from "vitest";

import {
  ACME,
  renderWithOrganizations,
} from "../organizations/test-organizations.tsx";
import { server } from "../test-setup.ts";
import { ProvidersPage } from "./providers-page.tsx";

const organization = Schema.decodeUnknownSync(Organization)(ACME);

const POSTMARK = {
  bounceMailbox: null,
  createdAt: "2026-11-22T09:00:00.000Z",
  from: { email: "news@acme.example", name: "Acme News" },
  id: "pcn_01h455vb4pex5vsknk084sn02q",
  name: "Postmark",
  provider: "smtp",
  signsIn: true,
  webhookConfigured: false,
  emailsPerMinute: null,
  defaultForCampaigns: false,
  defaultForTransactional: false,
  smtp: { host: "smtp.postmarkapp.com", port: 587, security: "starttls" },
};

const SES = {
  createdAt: "2026-11-27T09:00:00.000Z",
  defaultForCampaigns: true,
  defaultForTransactional: true,
  emailsPerMinute: null,
  from: { email: "news@acme.example", name: null },
  id: "pcn_01h455vb4pex5vsknk084sn02s",
  name: "SES",
  provider: "ses",
  ses: {
    authMode: "access-key",
    configurationSetName: null,
    productionAccessEnabled: null,
    region: "eu-west-1",
    roleArn: null,
    snsConfirmedAt: null,
  },
};

const missingFrom = (row: HTMLElement, texts: readonly string[]) =>
  texts.filter((text) => !(row.textContent ?? "").includes(text));

const TestEmailRequest = Schema.Struct({ to: Schema.String });

const CONNECTIONS = "*/api/organizations/:organizationId/provider-connections";

const TEST_EMAILS = `${CONNECTIONS}/:providerConnectionId/test-emails`;

const withConnections = (connections: readonly object[]) =>
  server.use(
    http.get("*/api/organizations", () => HttpResponse.json([ACME])),
    http.get(CONNECTIONS, () => HttpResponse.json(connections))
  );

const renderPage = (
  props: Partial<React.ComponentProps<typeof ProvidersPage>> = {}
) =>
  renderWithOrganizations(
    <ProvidersPage
      organization={organization}
      testEmailTo="ada@acme.example"
      {...props}
    />
  );

const sendTestEmail = async () => {
  fireEvent.click(
    await screen.findByRole("button", { name: "Send test for Postmark" })
  );
  const to = await screen.findByLabelText("Send to");

  expect(to).toHaveProperty("value", "ada@acme.example");
  fireEvent.submit(to.closest("form") ?? document.body);
};

describe("providers page", () => {
  it("leads an Organization with no provider to connect one", async () => {
    withConnections([]);
    renderPage();

    await expect(
      screen.findByText("No provider connected yet")
    ).resolves.toBeTruthy();
    expect(
      screen
        .getByRole("link", { name: "Connect a provider" })
        .getAttribute("href")
    ).toBe("/providers/new");
  });

  it("asks for the connections once when the session has ended", async () => {
    let asked = 0;
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(CONNECTIONS, () => {
        asked += 1;

        return HttpResponse.json({ _tag: "SignInRequired" }, { status: 401 });
      })
    );
    renderPage();

    await expect(
      screen.findByRole("heading", { name: "Your providers didn’t load" })
    ).resolves.toBeDefined();
    expect(asked).toBe(1);
  });

  it("shows who each connection sends as, through which server, and how securely", async () => {
    withConnections([
      POSTMARK,
      {
        ...POSTMARK,
        from: { email: "news@acme.example", name: null },
        id: "pcn_01h455vb4pex5vsknk084sn02r",
        name: "Office relay",
        signsIn: false,
        smtp: { host: "relay.acme.internal", port: 25, security: "none" },
      },
    ]);
    renderPage();

    const postmark = await screen.findByRole("row", { name: /^Postmark/u });
    const relay = screen.getByRole("row", { name: /^Office relay/u });

    expect(within(postmark).getByText("Acme News")).toBeTruthy();
    expect(postmark.textContent).toContain("news@acme.example");
    expect(postmark.textContent).toContain("smtp.postmarkapp.com:587");
    expect(postmark.textContent).toContain("STARTTLS, with sign-in");
    expect(relay.textContent).toContain("Not encrypted, without sign-in");
  });

  it("shows an SES account, each connection's sending rate, and which one new Campaigns start with", async () => {
    withConnections([{ ...POSTMARK, emailsPerMinute: 30 }, SES]);
    renderPage();

    const postmark = await screen.findByRole("row", { name: /^Postmark/u });
    const ses = screen.getByRole("row", { name: /^SES/u });

    expect(
      missingFrom(postmark, ["SMTP server, connected", "30 emails a minute"])
    ).toStrictEqual([]);
    expect(postmark.textContent).not.toContain("Campaigns default");
    expect(postmark.textContent).not.toContain("Transactional default");
    expect({
      campaignsDefault: ses.textContent?.includes("Campaigns default"),
      missing: missingFrom(ses, [
        "Amazon SES, connected",
        "Amazon SES, eu-west-1",
        "Your SES account’s limit",
        "HTTPS, with an access key",
        "Default",
      ]),
      transactionalDefault: ses.textContent?.includes("Transactional default"),
    }).toStrictEqual({
      campaignsDefault: false,
      missing: [],
      transactionalDefault: false,
    });
  });

  it("shows a single Default chip when a connection holds both defaults, and split badges otherwise", async () => {
    const campaignOnly = {
      ...POSTMARK,
      defaultForCampaigns: true,
      defaultForTransactional: false,
      id: "pcn_01h455vb4pex5vsknk084sn031",
      name: "Campaign SMTP",
    };

    const transactionalOnly = {
      ...POSTMARK,
      defaultForCampaigns: false,
      defaultForTransactional: true,
      id: "pcn_01h455vb4pex5vsknk084sn032",
      name: "Transactional SMTP",
    };

    withConnections([POSTMARK, campaignOnly, transactionalOnly, SES]);
    renderPage();

    const noneRow = await screen.findByRole("row", { name: /^Postmark/u });
    const campaignRow = screen.getByRole("row", { name: /^Campaign SMTP/u });

    const transactionalRow = screen.getByRole("row", {
      name: /^Transactional SMTP/u,
    });

    const bothRow = screen.getByRole("row", { name: /^SES/u });

    expect({
      bothCampaign: bothRow.textContent?.includes("Campaigns default"),
      bothDefault: bothRow.textContent?.includes("Default"),
      bothTransactional: bothRow.textContent?.includes("Transactional default"),
      campaignOnlyCampaign:
        campaignRow.textContent?.includes("Campaigns default"),
      campaignOnlyTransactional: campaignRow.textContent?.includes(
        "Transactional default"
      ),
      noneCampaign: noneRow.textContent?.includes("Campaigns default"),
      noneTransactional: noneRow.textContent?.includes("Transactional default"),
      transactionalOnlyCampaign:
        transactionalRow.textContent?.includes("Campaigns default"),
      transactionalOnlyTransactional: transactionalRow.textContent?.includes(
        "Transactional default"
      ),
    }).toStrictEqual({
      bothCampaign: false,
      bothDefault: true,
      bothTransactional: false,
      campaignOnlyCampaign: true,
      campaignOnlyTransactional: false,
      noneCampaign: false,
      noneTransactional: false,
      transactionalOnlyCampaign: false,
      transactionalOnlyTransactional: true,
    });
  });

  it("offers Bounces and complaints in both SES and SMTP connection menus", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(CONNECTIONS, () => HttpResponse.json([POSTMARK, SES]))
    );
    renderPage();

    fireEvent.click(
      await screen.findByRole("button", { name: "More for SES" })
    );

    const sesBounces = await screen.findByRole("menuitem", {
      name: "Bounces and complaints",
    });

    expect(sesBounces.getAttribute("href")).toBe(
      `/providers/${SES.id}/bounces`
    );

    fireEvent.keyDown(document.activeElement ?? document.body, {
      key: "Escape",
    });
    fireEvent.click(screen.getByRole("button", { name: "More for Postmark" }));

    const smtpBounces = await screen.findByRole("menuitem", {
      name: "Bounces and complaints",
    });

    expect(smtpBounces.getAttribute("href")).toBe(
      `/providers/${POSTMARK.id}/bounces`
    );
  });

  it("shows a quiet SMTP feedback sub-line only when configured or failing", async () => {
    const baseMailbox = {
      consecutiveFailures: 0,
      createdAt: "2026-12-20T09:00:00.000Z",
      folder: "INBOX",
      host: "imap.acme.example",
      lastError: null,
      lastPolledAt: null,
      nextPollAt: null,
      port: 993,
      returnPath: null,
      security: "tls",
      updatedAt: "2026-12-20T09:00:00.000Z",
      useVerp: false,
    };

    withConnections([
      POSTMARK,
      {
        ...POSTMARK,
        bounceMailbox: baseMailbox,
        id: "pcn_01h455vb4pex5vsknk084sn021",
        name: "SMTP Mailbox",
      },
      {
        ...POSTMARK,
        id: "pcn_01h455vb4pex5vsknk084sn022",
        name: "SMTP Webhook",
        webhookConfigured: true,
      },
      {
        ...POSTMARK,
        bounceMailbox: baseMailbox,
        id: "pcn_01h455vb4pex5vsknk084sn023",
        name: "SMTP Both",
        webhookConfigured: true,
      },
      {
        ...POSTMARK,
        bounceMailbox: {
          ...baseMailbox,
          consecutiveFailures: 2,
          lastError: "Auth failed",
        },
        id: "pcn_01h455vb4pex5vsknk084sn024",
        name: "SMTP Failing",
      },
    ]);
    renderPage();

    const plainRow = await screen.findByRole("row", { name: /^Postmark/u });
    const mailboxRow = screen.getByRole("row", { name: /^SMTP Mailbox/u });
    const webhookRow = screen.getByRole("row", { name: /^SMTP Webhook/u });
    const bothRow = screen.getByRole("row", { name: /^SMTP Both/u });
    const failingRow = screen.getByRole("row", { name: /^SMTP Failing/u });

    expect({
      both: bothRow.textContent?.includes("Bounce mailbox and webhook"),
      failing: failingRow.textContent?.includes("Bounce mailbox check failing"),
      mailbox: mailboxRow.textContent?.includes("Bounce mailbox"),
      plainHasCampaignBadge:
        plainRow.textContent?.includes("Campaigns default"),
      plainHasMailbox: plainRow.textContent?.includes("Bounce mailbox"),
      plainHasTransactionalBadge: plainRow.textContent?.includes(
        "Transactional default"
      ),
      plainHasWebhook: plainRow.textContent?.includes("Feedback webhook"),
      webhook: webhookRow.textContent?.includes("Feedback webhook"),
    }).toStrictEqual({
      both: true,
      failing: true,
      mailbox: true,
      plainHasCampaignBadge: false,
      plainHasMailbox: false,
      plainHasTransactionalBadge: false,
      plainHasWebhook: false,
      webhook: true,
    });
  });

  it("makes another connection the default for new Campaigns from its menu", async () => {
    let made = "";
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(CONNECTIONS, () =>
        HttpResponse.json(
          [POSTMARK, SES].map((connection) => ({
            ...connection,
            defaultForCampaigns:
              made === ""
                ? connection.defaultForCampaigns
                : connection.id === made,
          }))
        )
      ),
      http.put(
        `${CONNECTIONS}/:providerConnectionId/campaign-default`,
        ({ params }) => {
          made = String(params.providerConnectionId);

          return HttpResponse.json({ ...POSTMARK, defaultForCampaigns: true });
        }
      )
    );
    renderPage();

    fireEvent.click(
      await screen.findByRole("button", { name: "More for SES" })
    );

    expect(
      screen.queryByRole("menuitem", {
        name: "Make default for new Campaigns",
      })
    ).toBeNull();

    fireEvent.keyDown(document.activeElement ?? document.body, {
      key: "Escape",
    });
    fireEvent.click(screen.getByRole("button", { name: "More for Postmark" }));
    fireEvent.click(
      await screen.findByRole("menuitem", {
        name: "Make default for new Campaigns",
      })
    );

    await expect(
      screen.findByText("New Campaigns now start with Postmark")
    ).resolves.toBeTruthy();
    const postmarkRow = screen.getByRole("row", { name: /^Postmark/u });
    const sesRow = screen.getByRole("row", { name: /^SES/u });

    expect({
      made,
      postmarkCampaign: postmarkRow.textContent?.includes("Campaigns default"),
      postmarkTransactional: postmarkRow.textContent?.includes(
        "Transactional default"
      ),
      sesCampaign: sesRow.textContent?.includes("Campaigns default"),
      sesTransactional: sesRow.textContent?.includes("Transactional default"),
    }).toStrictEqual({
      made: POSTMARK.id,
      postmarkCampaign: true,
      postmarkTransactional: false,
      sesCampaign: false,
      sesTransactional: true,
    });
  });

  it("makes another connection the default for Transactional from its menu", async () => {
    let made = "";
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(CONNECTIONS, () =>
        HttpResponse.json(
          [POSTMARK, SES].map((connection) => ({
            ...connection,
            defaultForTransactional:
              made === ""
                ? connection.defaultForTransactional
                : connection.id === made,
          }))
        )
      ),
      http.put(
        `${CONNECTIONS}/:providerConnectionId/transactional-default`,
        ({ params }) => {
          made = String(params.providerConnectionId);

          return HttpResponse.json({
            ...POSTMARK,
            defaultForTransactional: true,
          });
        }
      )
    );
    renderPage();

    fireEvent.click(
      await screen.findByRole("button", { name: "More for SES" })
    );

    expect(
      screen.queryByRole("menuitem", {
        name: "Make default for Transactional",
      })
    ).toBeNull();

    fireEvent.keyDown(document.activeElement ?? document.body, {
      key: "Escape",
    });
    fireEvent.click(screen.getByRole("button", { name: "More for Postmark" }));
    fireEvent.click(
      await screen.findByRole("menuitem", {
        name: "Make default for Transactional",
      })
    );

    await expect(
      screen.findByText("Made Postmark the default for transactional emails")
    ).resolves.toBeTruthy();

    const postmarkRow = screen.getByRole("row", { name: /^Postmark/u });
    const sesRow = screen.getByRole("row", { name: /^SES/u });

    expect({
      made,
      postmarkCampaign: postmarkRow.textContent?.includes("Campaigns default"),
      postmarkTransactional: postmarkRow.textContent?.includes(
        "Transactional default"
      ),
      sesCampaign: sesRow.textContent?.includes("Campaigns default"),
      sesTransactional: sesRow.textContent?.includes("Transactional default"),
    }).toStrictEqual({
      made: POSTMARK.id,
      postmarkCampaign: false,
      postmarkTransactional: true,
      sesCampaign: true,
      sesTransactional: false,
    });

    fireEvent.click(screen.getByRole("button", { name: "More for Postmark" }));

    expect(
      screen.queryByRole("menuitem", {
        name: "Make default for Transactional",
      })
    ).toBeNull();

    fireEvent.keyDown(document.activeElement ?? document.body, {
      key: "Escape",
    });
    fireEvent.click(screen.getByRole("button", { name: "More for SES" }));

    await expect(
      screen.findByRole("menuitem", {
        name: "Make default for Transactional",
      })
    ).resolves.toBeTruthy();
  });

  it("opens a connection's Edit page without reloading the app", async () => {
    withConnections([POSTMARK]);
    const router = renderPage();

    fireEvent.click(
      await screen.findByRole("button", { name: "More for Postmark" })
    );
    fireEvent.click(await screen.findByRole("menuitem", { name: "Edit" }));

    await waitFor(() =>
      expect(router.state.location.pathname).toBe(
        `/providers/${POSTMARK.id}/edit`
      )
    );
  });

  it("sends a test email to the person's own address and says it was accepted", async () => {
    let sentTo = "";
    withConnections([POSTMARK]);
    server.use(
      http.post(TEST_EMAILS, async ({ request }) => {
        sentTo = Schema.decodeUnknownSync(TestEmailRequest)(
          await request.json()
        ).to;

        return HttpResponse.json({ messageId: "<abc@acme.example>" });
      })
    );
    renderPage();

    await sendTestEmail();

    const sent = await screen.findByRole("status");

    expect(sent.textContent).toContain("Postmark accepted the email");
    expect(sentTo).toBe("ada@acme.example");
    fireEvent.click(screen.getByRole("button", { name: "Message ID" }));
    await expect(screen.findByText("<abc@acme.example>")).resolves.toBeTruthy();
  });

  it("says why the provider refused, in the server's words, and offers to edit", async () => {
    withConnections([POSTMARK]);
    server.use(
      http.post(TEST_EMAILS, () =>
        HttpResponse.json(
          {
            _tag: "SendFailed",
            detail:
              "Invalid login: 535 5.7.8 Authentication credentials invalid",
            reason: "auth",
          },
          { status: 502 }
        )
      )
    );
    renderPage();

    await sendTestEmail();

    const alert = await screen.findByRole("alert");

    expect(alert.textContent).toContain(
      "The server refused the username or password"
    );
    expect(document.activeElement).toBe(alert);
    expect(alert.textContent).toContain("535 5.7.8");
    expect(
      screen.getByRole("link", { name: "Edit connection" }).getAttribute("href")
    ).toBe(`/providers/${POSTMARK.id}/edit`);
  });

  it("keeps the last result on screen while sending again", async () => {
    const secondArrived = Deferred.makeUnsafe<boolean>();
    const answerSecond = Deferred.makeUnsafe<boolean>();
    let requests = 0;
    withConnections([POSTMARK]);
    server.use(
      http.post(TEST_EMAILS, async () => {
        requests += 1;

        if (requests === 2) {
          Deferred.doneUnsafe(secondArrived, Effect.succeed(true));
          await Effect.runPromise(Deferred.await(answerSecond));
        }

        return HttpResponse.json({ messageId: "<abc@acme.example>" });
      })
    );
    renderPage();

    await sendTestEmail();
    await screen.findByRole("status");
    fireEvent.submit(
      screen.getByLabelText("Send to").closest("form") ?? document.body
    );
    await act(() =>
      Effect.runPromise(
        Deferred.await(secondArrived).pipe(
          Effect.andThen(Effect.sleep("1 millis"))
        )
      )
    );

    expect(screen.getByText("Postmark accepted the email")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Close" })).toBeTruthy();
    Deferred.doneUnsafe(answerSecond, Effect.succeed(true));
  });

  it("says when the person has sent too many test emails", async () => {
    withConnections([POSTMARK]);
    server.use(
      http.post(TEST_EMAILS, () =>
        HttpResponse.json(
          { _tag: "RateLimited", retryAfterSeconds: 240 },
          { status: 429 }
        )
      )
    );
    renderPage();

    await sendTestEmail();

    const alert = await screen.findByRole("alert");

    expect(alert.textContent).toContain(
      "You’ve sent 10 test emails in the last 10 minutes"
    );
    expect(alert.textContent).toContain("Try again in 4 minutes.");
  });

  it("opens a just-connected connection's test by itself, as the next step", async () => {
    withConnections([POSTMARK]);
    renderPage({
      justConnected: ProviderConnectionIdSchema.make(POSTMARK.id),
    });

    const dialog = await screen.findByRole("dialog");

    expect(dialog.textContent).toContain(
      "Postmark is connected. Send yourself a test to check it works."
    );
    expect(screen.getByLabelText("Send to")).toHaveProperty(
      "value",
      "ada@acme.example"
    );
  });

  it("says only what Mailquilt found when no server answered", async () => {
    withConnections([POSTMARK]);
    server.use(
      http.post(TEST_EMAILS, () =>
        HttpResponse.json(
          {
            _tag: "SendFailed",
            detail: "smtp.postmarkapp.com has no address.",
            reason: "host-not-found",
          },
          { status: 502 }
        )
      )
    );
    renderPage();

    await sendTestEmail();

    const alert = await screen.findByRole("alert");

    expect(alert.textContent).toContain("smtp.postmarkapp.com doesn’t exist");
    expect(alert.textContent).not.toContain("What the server said");
  });

  it("tells an SES account that couldn't be reached to check its Region, not a host and port", async () => {
    withConnections([SES]);
    server.use(
      http.post(TEST_EMAILS, () =>
        HttpResponse.json(
          {
            _tag: "SendFailed",
            detail:
              "SES didn't answer: getaddrinfo ENOTFOUND email.eu-west-1.amazonaws.com",
            reason: "unreachable",
          },
          { status: 502 }
        )
      )
    );
    renderPage();

    fireEvent.click(
      await screen.findByRole("button", { name: /^Send test for SES/u })
    );
    fireEvent.change(await screen.findByLabelText("Send to"), {
      target: { value: "ada@acme.example" },
    });
    fireEvent.submit(
      screen.getByLabelText("Send to").closest("form") ?? document.body
    );

    const alert = await screen.findByRole("alert");

    expect(alert.textContent).toContain(
      "Check the connection’s Region, and that this Mailquilt server can reach AWS."
    );
    expect(alert.textContent).not.toContain("host and port");
  });

  it("offers to make a sole connection the default for new Campaigns once the default was deleted", async () => {
    withConnections([POSTMARK]);
    renderPage();

    fireEvent.click(
      await screen.findByRole("button", { name: "More for Postmark" })
    );

    await expect(
      screen.findByRole("menuitem", { name: "Make default for new Campaigns" })
    ).resolves.toBeTruthy();
  });

  it("says a connection isn't the default yet when making it so failed", async () => {
    withConnections([POSTMARK, SES]);
    server.use(
      http.put(`${CONNECTIONS}/:providerConnectionId/campaign-default`, () =>
        HttpResponse.error()
      )
    );
    renderPage();

    fireEvent.click(
      await screen.findByRole("button", { name: "More for Postmark" })
    );
    fireEvent.click(
      await screen.findByRole("menuitem", {
        name: "Make default for new Campaigns",
      })
    );

    await expect(
      screen.findByText("Postmark isn’t the default yet")
    ).resolves.toBeTruthy();
    expect(screen.getByRole("row", { name: /^SES/u }).textContent).toContain(
      "Default"
    );
  });

  it("keeps the just-connected note after the page forgets the news", async () => {
    withConnections([POSTMARK]);

    const ArrivedFromConnect = () => {
      const [news, setNews] = useState<ProviderConnectionId | undefined>(
        ProviderConnectionIdSchema.make(POSTMARK.id)
      );

      return (
        <>
          {news === undefined ? <p>The URL forgot the news.</p> : null}
          <ProvidersPage
            justConnected={news}
            onNewsShown={() => setNews(undefined)}
            organization={organization}
            testEmailTo="ada@acme.example"
          />
        </>
      );
    };

    renderWithOrganizations(<ArrivedFromConnect />);

    await screen.findByText("The URL forgot the news.");

    await expect(
      screen.findByText(
        "Postmark is connected. Send yourself a test to check it works."
      )
    ).resolves.toBeDefined();
  });

  it("deletes a connection after asking", async () => {
    let connections: readonly object[] = [POSTMARK];
    withConnections([]);
    server.use(
      http.get(CONNECTIONS, () => HttpResponse.json(connections)),
      http.delete(`${CONNECTIONS}/:providerConnectionId`, () => {
        connections = [];

        return new HttpResponse(null, { status: 204 });
      })
    );
    renderPage();

    fireEvent.click(
      await screen.findByRole("button", { name: "More for Postmark" })
    );
    fireEvent.click(await screen.findByRole("menuitem", { name: "Delete" }));
    fireEvent.click(
      await screen.findByRole("button", { name: "Delete connection" })
    );

    await expect(
      screen.findByText("No provider connected yet")
    ).resolves.toBeTruthy();
    expect(document.activeElement?.textContent).toBe("Deleted Postmark.");
  });

  it("says the deletion couldn't be confirmed when the server can't be reached", async () => {
    withConnections([POSTMARK]);
    server.use(
      http.delete(`${CONNECTIONS}/:providerConnectionId`, () =>
        HttpResponse.error()
      )
    );
    renderPage();

    fireEvent.click(
      await screen.findByRole("button", { name: "More for Postmark" })
    );
    fireEvent.click(await screen.findByRole("menuitem", { name: "Delete" }));
    fireEvent.click(
      await screen.findByRole("button", { name: "Delete connection" })
    );

    await expect(screen.findByRole("alert")).resolves.toHaveProperty(
      "textContent",
      "Mailquilt couldn’t confirm that Postmark was deleted. Try again."
    );
    expect(
      screen.getByRole("row", { hidden: true, name: /^Postmark/u })
    ).toBeTruthy();
  });

  it("counts a connection someone else already deleted as deleted", async () => {
    let connections: readonly object[] = [POSTMARK];
    withConnections([]);
    server.use(
      http.get(CONNECTIONS, () => HttpResponse.json(connections)),
      http.delete(`${CONNECTIONS}/:providerConnectionId`, () => {
        connections = [];

        return HttpResponse.json(
          { _tag: "ProviderConnectionNotFound" },
          { status: 404 }
        );
      })
    );
    renderPage();

    fireEvent.click(
      await screen.findByRole("button", { name: "More for Postmark" })
    );
    fireEvent.click(await screen.findByRole("menuitem", { name: "Delete" }));
    fireEvent.click(
      await screen.findByRole("button", { name: "Delete connection" })
    );

    await expect(
      screen.findByText("No provider connected yet")
    ).resolves.toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("hides provider management controls for a member", async () => {
    const memberOrg = Schema.decodeUnknownSync(Organization)({
      ...ACME,
      role: "member",
    });

    server.use(
      http.get("*/api/organizations", () =>
        HttpResponse.json([{ ...ACME, role: "member" }])
      ),
      http.get(CONNECTIONS, () => HttpResponse.json([POSTMARK, SES]))
    );
    renderPage({ organization: memberOrg });

    await expect(screen.findByText("Postmark")).resolves.toBeTruthy();
    expect({
      connectLink: screen.queryByRole("link", { name: "Connect a provider" }),
      makeTransactionalItem: screen.queryByRole("menuitem", {
        name: "Make default for Transactional",
      }),
      moreButton: screen.queryByRole("button", { name: "More for Postmark" }),
      sendTestButton: screen.queryByRole("button", {
        name: "Send test for Postmark",
      }),
      sesMissingBadges: missingFrom(
        screen.getByRole("row", { name: /^SES/u }),
        ["Default"]
      ),
    }).toStrictEqual({
      connectLink: null,
      makeTransactionalItem: null,
      moreButton: null,
      sendTestButton: null,
      sesMissingBadges: [],
    });
  });

  it("shows a permission message when sending a test email returns InsufficientRole", async () => {
    withConnections([POSTMARK]);
    server.use(
      http.post(TEST_EMAILS, () =>
        HttpResponse.json(
          { _tag: "InsufficientRole", required: "admin" },
          { status: 403 }
        )
      )
    );
    renderPage();

    await sendTestEmail();

    const alert = await screen.findByRole("alert");

    expect(alert.textContent).toContain(
      "Only an organization owner or admin can send test emails"
    );
    expect(alert.textContent).not.toContain("couldn’t reach the server");
  });

  it("opens StepUpReauthDialog on RecentSignInRequired when making a connection default and retries after confirmation", async () => {
    let campaignAttempts = 0;
    let transactionalAttempts = 0;
    let stepUpConfirmed = false;

    withConnections([POSTMARK, SES]);
    server.use(
      http.get("*/api/auth/get-session", () =>
        HttpResponse.json({
          session: {
            createdAt: new Date().toISOString(),
            expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
            id: "ses_01h455vb4pex5vsknk084sn02q",
            updatedAt: new Date().toISOString(),
            userId: "usr_01h455vb4pex5vsknk084sn02q",
          },
          user: {
            email: "ada@acme.example",
            emailVerified: true,
            id: "usr_01h455vb4pex5vsknk084sn02q",
            name: "Ada Lovelace",
          },
        })
      ),
      http.get("*/api/account/step-up", () =>
        HttpResponse.json({
          hasPassword: true,
          socialProviders: [],
          twoFactorEnabled: false,
        })
      ),
      http.post("*/api/account/step-up", () => {
        stepUpConfirmed = true;

        return HttpResponse.json({
          signedInAt: new Date().toISOString(),
        });
      }),
      http.put(`${CONNECTIONS}/:providerConnectionId/campaign-default`, () => {
        campaignAttempts += 1;

        if (!stepUpConfirmed) {
          return HttpResponse.json(
            { _tag: "RecentSignInRequired" },
            { status: 403 }
          );
        }

        return HttpResponse.json({ ...POSTMARK, defaultForCampaigns: true });
      }),
      http.put(
        `${CONNECTIONS}/:providerConnectionId/transactional-default`,
        () => {
          transactionalAttempts += 1;

          if (!stepUpConfirmed) {
            return HttpResponse.json(
              { _tag: "RecentSignInRequired" },
              { status: 403 }
            );
          }

          return HttpResponse.json({
            ...POSTMARK,
            defaultForTransactional: true,
          });
        }
      )
    );
    renderPage();

    fireEvent.click(
      await screen.findByRole("button", { name: "More for Postmark" })
    );
    fireEvent.click(
      await screen.findByRole("menuitem", {
        name: "Make default for new Campaigns",
      })
    );

    const dialog = await screen.findByRole("dialog", {
      name: "Confirm your password",
    });

    expect(dialog.textContent).toContain("last 10 minutes");

    fireEvent.change(within(dialog).getByLabelText("Password"), {
      target: { value: "correct-horse-battery-staple" },
    });
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Confirm sign-in" })
    );

    await screen.findByText("New Campaigns now start with Postmark");
    expect(campaignAttempts).toBe(2);

    stepUpConfirmed = false;
    fireEvent.click(
      await screen.findByRole("button", { name: "More for Postmark" })
    );
    fireEvent.click(
      await screen.findByRole("menuitem", {
        name: "Make default for Transactional",
      })
    );

    const secondDialog = await screen.findByRole("dialog", {
      name: "Confirm your password",
    });

    fireEvent.change(within(secondDialog).getByLabelText("Password"), {
      target: { value: "correct-horse-battery-staple" },
    });
    fireEvent.click(
      within(secondDialog).getByRole("button", { name: "Confirm sign-in" })
    );

    await screen.findByText(
      "Made Postmark the default for transactional emails"
    );
    expect(transactionalAttempts).toBe(2);
  });

  it("shows 10-minute recent sign-in guidance when deleting a connection returns RecentSignInRequired", async () => {
    withConnections([POSTMARK]);
    server.use(
      http.delete(`${CONNECTIONS}/:providerConnectionId`, () =>
        HttpResponse.json({ _tag: "RecentSignInRequired" }, { status: 403 })
      )
    );
    renderPage();

    fireEvent.click(
      await screen.findByRole("button", { name: "More for Postmark" })
    );
    fireEvent.click(await screen.findByRole("menuitem", { name: "Delete" }));
    fireEvent.click(
      await screen.findByRole("button", { name: "Delete connection" })
    );

    const alert = await screen.findByRole("alert");

    expect(alert.textContent).toContain("last 10 minutes");
    expect(alert.textContent).not.toContain("couldn’t confirm");
  });

  it("ignores duplicate Make default clicks while a request is pending", async () => {
    const gate = Deferred.makeUnsafe<boolean>();
    let requests = 0;

    withConnections([POSTMARK, SES]);
    server.use(
      http.put(
        `${CONNECTIONS}/:providerConnectionId/campaign-default`,
        async () => {
          requests += 1;
          await Effect.runPromise(Deferred.await(gate));

          return HttpResponse.json({ ...POSTMARK, defaultForCampaigns: true });
        }
      )
    );
    renderPage();

    fireEvent.click(
      await screen.findByRole("button", { name: "More for Postmark" })
    );
    fireEvent.click(
      await screen.findByRole("menuitem", {
        name: "Make default for new Campaigns",
      })
    );

    await expect.poll(() => requests).toBe(1);

    fireEvent.click(screen.getByRole("button", { name: "More for Postmark" }));

    const item = await screen.findByRole("menuitem", {
      name: "Make default for new Campaigns",
    });

    expect(item.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(item);
    expect(requests).toBe(1);

    Deferred.doneUnsafe(gate, Effect.succeed(true));
    await expect(
      screen.findByText("New Campaigns now start with Postmark")
    ).resolves.toBeTruthy();
  });

  it("shows SES unconfirmed-send copy on failed and never claims an email may arrive when credentials are unreadable", async () => {
    withConnections([SES]);
    server.use(
      http.post(TEST_EMAILS, () =>
        HttpResponse.json(
          {
            _tag: "SendFailed",
            detail: "SES accepted the email but didn't say its ID.",
            reason: "failed",
          },
          { status: 502 }
        )
      )
    );
    renderPage();

    fireEvent.click(
      await screen.findByRole("button", { name: "Send test for SES" })
    );
    const to = await screen.findByLabelText("Send to");

    fireEvent.submit(to.closest("form") ?? document.body);

    const sesAlert = await screen.findByRole("alert");

    expect(sesAlert.textContent).toContain(
      "SES didn’t confirm it sent the email"
    );
    expect(sesAlert.textContent).toContain("What went wrong");

    server.use(
      http.post(TEST_EMAILS, () =>
        HttpResponse.json(
          {
            _tag: "SendFailed",
            detail:
              "The provider connection's credentials couldn't be read. Re-enter them and try again.",
            reason: "failed",
          },
          { status: 502 }
        )
      )
    );

    fireEvent.click(screen.getByRole("button", { name: "Send again" }));

    await expect
      .poll(() => screen.getByRole("alert").textContent)
      .toContain("Mailquilt couldn’t read the saved credentials");
    expect(screen.getByRole("alert").textContent).toContain(
      "No email was sent."
    );
    expect(screen.getByRole("alert").textContent).not.toContain(
      "It may still arrive"
    );
  });

  it("clears a make-default problem toast when a refetch shows the connection became the campaign default", async () => {
    let connections: readonly object[] = [POSTMARK, SES];

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(CONNECTIONS, () => HttpResponse.json(connections)),
      http.put(`${CONNECTIONS}/:providerConnectionId/campaign-default`, () =>
        HttpResponse.error()
      )
    );
    renderPage();

    fireEvent.click(
      await screen.findByRole("button", { name: "More for Postmark" })
    );
    fireEvent.click(
      await screen.findByRole("menuitem", {
        name: "Make default for new Campaigns",
      })
    );

    const notifications = within(
      screen.getByRole("region", { name: "Notifications" })
    );

    await expect(
      notifications.findByText("Postmark isn’t the default yet")
    ).resolves.toBeTruthy();

    connections = [
      { ...POSTMARK, defaultForCampaigns: true },
      { ...SES, defaultForCampaigns: false },
    ];

    act(() => {
      focusManager.setFocused(false);
      focusManager.setFocused(true);
    });

    await expect
      .poll(() => notifications.queryByText("Postmark isn’t the default yet"))
      .toBeNull();
  });

  it("shows read-only billing copy when making a connection default for Transactional returns BillingAccountReadOnly and keeps prior badges", async () => {
    let connections: readonly object[] = [POSTMARK, SES];

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(CONNECTIONS, () => HttpResponse.json(connections)),
      http.put(
        `${CONNECTIONS}/:providerConnectionId/transactional-default`,
        () =>
          HttpResponse.json({ _tag: "BillingAccountReadOnly" }, { status: 403 })
      )
    );
    renderPage();

    fireEvent.click(
      await screen.findByRole("button", { name: "More for Postmark" })
    );
    fireEvent.click(
      await screen.findByRole("menuitem", {
        name: "Make default for Transactional",
      })
    );

    const notifications = within(
      screen.getByRole("region", { name: "Notifications" })
    );

    await expect(
      notifications.findByText(
        "Postmark isn’t the default for transactional emails yet"
      )
    ).resolves.toBeTruthy();
    expect(
      notifications.getByText(/This organization is read-only/u)
    ).toBeTruthy();
    expect(screen.getByRole("row", { name: /^SES/u }).textContent).toContain(
      "Default"
    );
    expect(
      screen.getByRole("row", { name: /^Postmark/u }).textContent
    ).not.toContain("Transactional default");

    connections = [
      { ...POSTMARK, defaultForTransactional: true },
      { ...SES, defaultForTransactional: false },
    ];

    act(() => {
      focusManager.setFocused(false);
      focusManager.setFocused(true);
    });

    await expect
      .poll(() =>
        notifications.queryByText(
          "Postmark isn’t the default for transactional emails yet"
        )
      )
      .toBeNull();
  });

  it("ignores duplicate Make default for Transactional clicks while a request is pending", async () => {
    const gate = Deferred.makeUnsafe<boolean>();
    let requests = 0;

    withConnections([POSTMARK, SES]);
    server.use(
      http.put(
        `${CONNECTIONS}/:providerConnectionId/transactional-default`,
        async () => {
          requests += 1;
          await Effect.runPromise(Deferred.await(gate));

          return HttpResponse.json({
            ...POSTMARK,
            defaultForTransactional: true,
          });
        }
      )
    );
    renderPage();

    fireEvent.click(
      await screen.findByRole("button", { name: "More for Postmark" })
    );
    fireEvent.click(
      await screen.findByRole("menuitem", {
        name: "Make default for Transactional",
      })
    );

    await expect.poll(() => requests).toBe(1);

    fireEvent.click(screen.getByRole("button", { name: "More for Postmark" }));

    const item = await screen.findByRole("menuitem", {
      name: "Make default for Transactional",
    });

    expect(item.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(item);
    expect(requests).toBe(1);

    Deferred.doneUnsafe(gate, Effect.succeed(true));
    await expect(
      screen.findByText("Made Postmark the default for transactional emails")
    ).resolves.toBeTruthy();
  });

  it("shows Mailgun connection details and offers Bounces and complaints in its actions menu", async () => {
    const mailgun = {
      createdAt: "2026-12-20T09:00:00.000Z",
      defaultForCampaigns: true,
      defaultForTransactional: true,
      emailsPerMinute: null,
      from: { email: "news@mg.acme.example", name: "Acme News" },
      id: "pcn_01h455vb4pex5vsknk084sn02w",
      mailgun: {
        domain: "mg.acme.example",
        region: "eu",
        webhookConfigured: true,
      },
      name: "Mailgun EU",
      provider: "mailgun",
    };

    withConnections([mailgun]);
    renderPage();

    const mailgunLabel = await screen.findByText("Mailgun EU");
    const row = mailgunLabel.closest("tr");

    expect(row).not.toBeNull();
    expect(
      missingFrom(row ?? document.body, [
        "Mailgun EU",
        "Mailgun, connected",
        "Mailgun EU, mg.acme.example",
        "HTTPS, with an API key",
      ])
    ).toStrictEqual([]);

    fireEvent.click(
      screen.getByRole("button", { name: "More for Mailgun EU" })
    );

    const bouncesItem = await screen.findByRole("menuitem", {
      name: "Bounces and complaints",
    });

    expect(bouncesItem.getAttribute("href")).toBe(
      `/providers/${mailgun.id}/bounces`
    );
  });

  it("shows Postmark connection details and offers Bounces and complaints in its actions menu", async () => {
    const postmark = {
      createdAt: "2026-12-20T09:00:00.000Z",
      defaultForCampaigns: true,
      defaultForTransactional: true,
      emailsPerMinute: null,
      from: { email: "news@pm.acme.example", name: "Acme News" },
      id: "pcn_01h455vb4pex5vsknk084sn02r",
      name: "Postmark Broadcast",
      postmark: {
        messageStream: "broadcast",
        streamType: "broadcast",
        webhookConfigured: true,
      },
      provider: "postmark",
    };

    withConnections([postmark]);
    renderPage();

    const postmarkLabel = await screen.findByText("Postmark Broadcast");
    const row = postmarkLabel.closest("tr");

    expect(row).not.toBeNull();
    expect(
      missingFrom(row ?? document.body, [
        "Postmark Broadcast",
        "Postmark, connected",
        "Postmark, broadcast",
        "HTTPS, with a Server API token",
      ])
    ).toStrictEqual([]);

    fireEvent.click(
      screen.getByRole("button", { name: "More for Postmark Broadcast" })
    );

    const bouncesItem = await screen.findByRole("menuitem", {
      name: "Bounces and complaints",
    });

    expect(bouncesItem.getAttribute("href")).toBe(
      `/providers/${postmark.id}/bounces`
    );
  });

  it("shows SendGrid connection details and offers Bounces and complaints in its actions menu", async () => {
    const sendgrid = {
      createdAt: "2026-12-20T09:00:00.000Z",
      defaultForCampaigns: true,
      defaultForTransactional: true,
      emailsPerMinute: null,
      from: { email: "news@sg.acme.example", name: "Acme News" },
      id: "pcn_01h455vb4pex5vsknk084sn02y",
      name: "SendGrid Primary",
      provider: "sendgrid",
      sendgrid: {
        webhookConfigured: true,
        webhookId: "wh_sg_1",
      },
    };

    withConnections([sendgrid]);
    renderPage();

    const sendgridLabel = await screen.findByText("SendGrid Primary");
    const row = sendgridLabel.closest("tr");

    expect(row).not.toBeNull();
    expect(
      missingFrom(row ?? document.body, [
        "SendGrid Primary",
        "SendGrid, connected",
        "SendGrid (api.sendgrid.com)",
        "HTTPS, with an API key",
      ])
    ).toStrictEqual([]);

    fireEvent.click(
      screen.getByRole("button", { name: "More for SendGrid Primary" })
    );

    const bouncesItem = await screen.findByRole("menuitem", {
      name: "Bounces and complaints",
    });

    expect(bouncesItem.getAttribute("href")).toBe(
      `/providers/${sendgrid.id}/bounces`
    );
  });

  it("shows webhook health for Mailgun, Postmark, and SendGrid rows and links unconfigured webhooks to bounces setup", async () => {
    const mailgunUnconfigured = {
      createdAt: "2026-12-20T09:00:00.000Z",
      defaultForCampaigns: false,
      defaultForTransactional: false,
      emailsPerMinute: null,
      from: { email: "news@mg.acme.example", name: "Acme News" },
      id: "pcn_01h455vb4pex5vsknk084sn02w",
      mailgun: {
        domain: "mg.acme.example",
        region: "eu",
        webhookConfigured: false,
      },
      name: "Mailgun Unconfigured",
      provider: "mailgun",
    };

    const postmarkConfigured = {
      createdAt: "2026-12-20T09:00:00.000Z",
      defaultForCampaigns: false,
      defaultForTransactional: false,
      emailsPerMinute: null,
      from: { email: "news@pm.acme.example", name: "Acme News" },
      id: "pcn_01h455vb4pex5vsknk084sn02r",
      name: "Postmark Configured",
      postmark: {
        messageStream: "broadcast",
        streamType: "broadcast",
        webhookConfigured: true,
      },
      provider: "postmark",
    };

    const sendgridUnconfigured = {
      createdAt: "2026-12-20T09:00:00.000Z",
      defaultForCampaigns: false,
      defaultForTransactional: false,
      emailsPerMinute: null,
      from: { email: "news@sg.acme.example", name: "Acme News" },
      id: "pcn_01h455vb4pex5vsknk084sn02y",
      name: "SendGrid Unconfigured",
      provider: "sendgrid",
      sendgrid: {
        webhookConfigured: false,
        webhookId: null,
      },
    };

    withConnections([
      mailgunUnconfigured,
      postmarkConfigured,
      sendgridUnconfigured,
      SES,
    ]);
    renderPage();

    const mailgunRow = await screen.findByRole("row", {
      name: /^Mailgun Unconfigured/u,
    });

    const postmarkRow = screen.getByRole("row", {
      name: /^Postmark Configured/u,
    });

    const sendgridRow = screen.getByRole("row", {
      name: /^SendGrid Unconfigured/u,
    });

    const sesRow = screen.getByRole("row", { name: /^SES/u });

    expect(
      within(mailgunRow)
        .getByRole("link", {
          name: "Webhook not set up for Mailgun Unconfigured",
        })
        .getAttribute("href")
    ).toBe(`/providers/${mailgunUnconfigured.id}/bounces`);
    expect(
      within(sendgridRow)
        .getByRole("link", {
          name: "Webhook not set up for SendGrid Unconfigured",
        })
        .getAttribute("href")
    ).toBe(`/providers/${sendgridUnconfigured.id}/bounces`);
    expect(postmarkRow.textContent).toContain("Webhook configured");
    expect(sesRow.textContent).not.toContain("Webhook not set up");
  });

  it("shows Webhook not set up as plain warning text instead of a link for a member", async () => {
    const memberOrg = Schema.decodeUnknownSync(Organization)({
      ...ACME,
      role: "member",
    });

    const mailgunUnconfigured = {
      createdAt: "2026-12-20T09:00:00.000Z",
      defaultForCampaigns: false,
      defaultForTransactional: false,
      emailsPerMinute: null,
      from: { email: "news@mg.acme.example", name: "Acme News" },
      id: "pcn_01h455vb4pex5vsknk084sn02w",
      mailgun: {
        domain: "mg.acme.example",
        region: "eu",
        webhookConfigured: false,
      },
      name: "Mailgun Unconfigured",
      provider: "mailgun",
    };

    server.use(
      http.get("*/api/organizations", () =>
        HttpResponse.json([{ ...ACME, role: "member" }])
      ),
      http.get(CONNECTIONS, () => HttpResponse.json([mailgunUnconfigured]))
    );
    renderPage({ organization: memberOrg });

    const row = await screen.findByRole("row", {
      name: /^Mailgun Unconfigured/u,
    });

    expect(row.textContent).toContain("Webhook not set up");
    expect(
      within(row).queryByRole("link", { name: /Webhook not set up/u })
    ).toBeNull();
  });

  it("mentions missing webhook setup instead of only connected when opening a just-connected unconfigured API provider", async () => {
    const mailgunUnconfigured = {
      createdAt: "2026-12-20T09:00:00.000Z",
      defaultForCampaigns: false,
      defaultForTransactional: false,
      emailsPerMinute: null,
      from: { email: "news@mg.acme.example", name: "Acme News" },
      id: "pcn_01h455vb4pex5vsknk084sn02w",
      mailgun: {
        domain: "mg.acme.example",
        region: "eu",
        webhookConfigured: false,
      },
      name: "Mailgun Unconfigured",
      provider: "mailgun",
    };

    withConnections([mailgunUnconfigured]);
    renderPage({
      justConnected: ProviderConnectionIdSchema.make(mailgunUnconfigured.id),
    });

    const dialog = await screen.findByRole("dialog");

    expect(dialog.textContent).toContain("webhooks aren’t set up yet");
  });

  it("tailors SES unavailable and tls test-email errors instead of showing SMTP copy", async () => {
    let attempt = 0;

    withConnections([SES]);
    server.use(
      http.post(TEST_EMAILS, () => {
        attempt += 1;

        return HttpResponse.json(
          {
            _tag: "SendFailed",
            detail:
              attempt === 1
                ? "SES returned 503 ServiceUnavailable"
                : "TLS handshake failed",
            reason: attempt === 1 ? "unavailable" : "tls",
          },
          { status: 502 }
        );
      })
    );
    renderPage();

    fireEvent.click(
      await screen.findByRole("button", { name: /^Send test for SES/u })
    );
    fireEvent.change(await screen.findByLabelText("Send to"), {
      target: { value: "ada@acme.example" },
    });
    fireEvent.submit(
      screen.getByLabelText("Send to").closest("form") ?? document.body
    );

    const firstAlert = await screen.findByRole("alert");

    expect(firstAlert.textContent).toContain(
      "Amazon SES couldn’t accept the email right now"
    );
    expect(firstAlert.textContent).not.toContain("SMTP");

    fireEvent.click(screen.getByRole("button", { name: "Send again" }));

    await expect
      .poll(() => screen.getByRole("alert").textContent)
      .toContain("TLS connection to Amazon SES");
    expect(screen.getByRole("alert").textContent).not.toContain("STARTTLS");
    expect(screen.queryByRole("link", { name: "Edit connection" })).toBeNull();
  });

  it("shows Amazon SES Sandbox status in Server, below-table callout, preview template, and clipboard copy", async () => {
    const sandboxSes = {
      ...SES,
      name: "Amazon SES (Oregon)",
      ses: {
        ...SES.ses,
        productionAccessEnabled: false,
        region: "us-west-2",
        snsConfirmedAt: "2026-12-10T09:00:00.000Z",
      },
    };

    withConnections([sandboxSes]);
    renderPage();

    const row = await screen.findByRole("row", {
      name: /^Amazon SES \(Oregon\)/u,
    });

    const callout = screen.getByRole("region", {
      name: "Amazon SES Sandbox mode",
    });

    const consoleLink = within(callout).getByRole("link", {
      name: /Open AWS console/u,
    });

    expect({
      consoleHref: consoleLink.getAttribute("href"),
      consoleRel: consoleLink.getAttribute("rel"),
      hasConnectedText: row.textContent?.includes("Connected Nov 27"),
      hasDefaultChip: row.textContent?.includes("Default"),
      hasPreviewSummary:
        within(callout).queryByText("Preview request template") !== null,
      hasRedundantProvider: row.textContent?.includes("Amazon SES, connected"),
      hasRfc8058: callout.textContent?.includes("RFC 8058"),
      hasSandboxInServer: row.textContent?.includes("Sandbox, 200/day"),
      heading: within(callout).getByRole("heading", {
        name: "Amazon SES (Oregon) is in Sandbox mode",
      }).textContent,
    }).toStrictEqual({
      consoleHref:
        "https://us-west-2.console.aws.amazon.com/ses/home?region=us-west-2#/account",
      consoleRel: "noopener noreferrer",
      hasConnectedText: true,
      hasDefaultChip: true,
      hasPreviewSummary: true,
      hasRedundantProvider: false,
      hasRfc8058: true,
      hasSandboxInServer: true,
      heading: "Amazon SES (Oregon) is in Sandbox mode",
    });

    fireEvent.click(
      within(callout).getByRole("button", {
        name: "Copy AWS request template",
      })
    );

    await expect(navigator.clipboard.readText()).resolves.toContain(
      "acme.example"
    );
  });

  it("handles multiple sandboxed Amazon SES connections with per-region AWS console links", async () => {
    const sesOregon = {
      ...SES,
      id: "pcn_01h455vb4pex5vsknk084sn041",
      name: "Amazon SES (Oregon)",
      ses: {
        ...SES.ses,
        productionAccessEnabled: false,
        region: "us-west-2",
      },
    };

    const sesIreland = {
      ...SES,
      defaultForCampaigns: false,
      defaultForTransactional: false,
      id: "pcn_01h455vb4pex5vsknk084sn042",
      name: "Amazon SES (Ireland)",
      ses: {
        ...SES.ses,
        productionAccessEnabled: false,
        region: "eu-west-1",
      },
    };

    withConnections([sesOregon, sesIreland]);
    renderPage();

    const callout = await screen.findByRole("region", {
      name: "Amazon SES Sandbox mode",
    });

    expect(
      within(callout).getByRole("heading", {
        name: "2 Amazon SES connections are in Sandbox mode",
      })
    ).toBeTruthy();
    expect(
      within(callout).getAllByRole("link", { name: /Open AWS console/u })
    ).toHaveLength(2);
  });

  it("hides the Sandbox banner and Server status when productionAccessEnabled is true or null", async () => {
    const productionSes = {
      ...SES,
      ses: {
        ...SES.ses,
        productionAccessEnabled: true,
      },
    };

    const unknownSes = {
      ...SES,
      defaultForCampaigns: false,
      defaultForTransactional: false,
      id: "pcn_01h455vb4pex5vsknk084sn043",
      name: "SES Unknown",
      ses: {
        ...SES.ses,
        productionAccessEnabled: null,
      },
    };

    withConnections([productionSes, unknownSes]);
    renderPage();

    await screen.findByRole("row", { name: /^SES Unknown/u });
    expect(
      screen.queryByRole("region", { name: "Amazon SES Sandbox mode" })
    ).toBeNull();
    expect(screen.queryByText("Sandbox, 200/day")).toBeNull();
  });

  it("maps BillingAccountReadOnly and OrganizationSuspended cleanly in TestEmailDialog", async () => {
    let responseTag = "BillingAccountReadOnly";

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(CONNECTIONS, () => HttpResponse.json([POSTMARK])),
      http.post(`${CONNECTIONS}/:providerConnectionId/test-emails`, () =>
        HttpResponse.json({ _tag: responseTag }, { status: 403 })
      )
    );
    renderPage();

    fireEvent.click(
      await screen.findByRole("button", { name: "Send test for Postmark" })
    );

    const dialog = await screen.findByRole("dialog", {
      name: "Send a test email",
    });

    fireEvent.click(within(dialog).getByRole("button", { name: "Send" }));

    await expect(
      within(dialog).findByRole("heading", {
        name: "This organization is read-only",
      })
    ).resolves.toBeDefined();
    expect(
      within(dialog).getByText(
        "Go to Billing to pick or reactivate a plan, then try sending test emails again."
      )
    ).toBeDefined();

    responseTag = "OrganizationSuspended";
    fireEvent.click(within(dialog).getByRole("button", { name: "Send again" }));

    await expect(
      within(dialog).findByRole("heading", {
        name: "Sending for this organization is suspended",
      })
    ).resolves.toBeDefined();
    expect(
      within(dialog).getByText(
        "Contact your instance administrator to lift the suspension before sending test emails."
      )
    ).toBeDefined();
  });
});
