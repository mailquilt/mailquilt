import { generateKeyPairSync } from "node:crypto";

import { Organization, ProviderConnectionIdSchema } from "@repo/domain";
import {
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { Schema } from "effect";
import { http, HttpResponse } from "msw";
import { useState } from "react";
import { describe, expect, it } from "vitest";

import {
  ACME,
  renderWithOrganizations,
} from "../organizations/test-organizations.tsx";
import { createTestQueryClient } from "../test-query-client.ts";
import { server } from "../test-setup.ts";
import { BouncesPage } from "./bounces-page.tsx";

const organization = Schema.decodeUnknownSync(Organization)(ACME);

const SES = {
  createdAt: "2026-11-27T09:00:00.000Z",
  defaultForCampaigns: true,
  defaultForTransactional: true,
  emailsPerMinute: null,
  from: { email: "news@acme.example", name: null },
  id: "pcn_01h455vb4pex5vsknk084sn02r",
  name: "SES (Ireland)",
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

const POSTMARK = {
  bounceMailbox: null,
  createdAt: "2026-11-22T09:00:00.000Z",
  defaultForCampaigns: false,
  defaultForTransactional: false,
  emailsPerMinute: null,
  from: { email: "news@acme.example", name: null },
  id: "pcn_01h455vb4pex5vsknk084sn02q",
  name: "Postmark",
  provider: "smtp",
  signsIn: true,
  webhookConfigured: false,
  smtp: { host: "smtp.postmarkapp.com", port: 587, security: "starttls" },
};

const ADDRESS = "https://mail.acme.example/api/webhooks/ses?token=1.abc.def";

const CONNECTIONS = "*/api/organizations/:organizationId/provider-connections";

const ADDRESS_URL = `${CONNECTIONS}/:providerConnectionId/ses-notifications-url`;

const MAILGUN_ADDRESS_URL = `${CONNECTIONS}/:providerConnectionId/mailgun-notifications-url`;

const MAILGUN_SETUP_URL = `${CONNECTIONS}/:providerConnectionId/mailgun-webhooks/setup`;

const MAILGUN_SIGNING_KEY_URL = `${CONNECTIONS}/:providerConnectionId/mailgun-webhooks/signing-key`;

const POSTMARK_ADDRESS_URL = `${CONNECTIONS}/:providerConnectionId/postmark-notifications-url`;

const POSTMARK_SETUP_URL = `${CONNECTIONS}/:providerConnectionId/postmark-webhooks/setup`;

const POSTMARK_SECRET_URL = `${CONNECTIONS}/:providerConnectionId/postmark-webhooks/secret`;

const SMTP_ADDRESS_URL = `${CONNECTIONS}/:providerConnectionId/smtp-notifications-url`;

const SMTP_BOUNCE_MAILBOX_URL = `${CONNECTIONS}/:providerConnectionId/smtp-bounce-mailbox`;

const SMTP_BOUNCE_VERIFY_URL = `${SMTP_BOUNCE_MAILBOX_URL}/verify`;

const SMTP_BOUNCE_POLL_URL = `${SMTP_BOUNCE_MAILBOX_URL}/poll`;

const SMTP_WEBHOOK_SECRET_URL = `${CONNECTIONS}/:providerConnectionId/smtp-webhooks/signing-secret`;

const SMTP_ADDRESS =
  "https://mail.acme.example/api/webhooks/smtp?token=1.smtp.sig";

const SMTP_MAILBOX_HEALTHY = {
  consecutiveFailures: 0,
  createdAt: "2026-12-20T09:00:00.000Z",
  folder: "INBOX",
  host: "imap.acme.example",
  lastError: null,
  lastPolledAt: null,
  nextPollAt: null,
  port: 993,
  returnPath: "bounces@acme.example",
  security: "tls",
  updatedAt: "2026-12-20T09:00:00.000Z",
  useVerp: true,
};

interface SmtpTestMailbox {
  readonly consecutiveFailures: number;
  readonly createdAt: string;
  readonly folder: string;
  readonly host: string;
  readonly lastError: string | null;
  readonly lastPolledAt: string | null;
  readonly nextPollAt: string | null;
  readonly port: number;
  readonly returnPath: string | null;
  readonly security: string;
  readonly updatedAt: string;
  readonly useVerp: boolean;
}

interface SmtpTestConnection {
  readonly bounceMailbox: SmtpTestMailbox | null;
  readonly createdAt: string;
  readonly defaultForCampaigns: boolean;
  readonly defaultForTransactional: boolean;
  readonly emailsPerMinute: number | null;
  readonly from: { readonly email: string; readonly name: string | null };
  readonly id: string;
  readonly name: string;
  readonly provider: string;
  readonly signsIn: boolean;
  readonly smtp: {
    readonly host: string;
    readonly port: number;
    readonly security: string;
  };
  readonly webhookConfigured: boolean;
}

const SENDGRID_ADDRESS_URL = `${CONNECTIONS}/:providerConnectionId/sendgrid-notifications-url`;

const SENDGRID_SETUP_URL = `${CONNECTIONS}/:providerConnectionId/sendgrid-webhooks/setup`;

const SENDGRID_PUBLIC_KEY_URL = `${CONNECTIONS}/:providerConnectionId/sendgrid-webhooks/public-key`;

const POSTMARK_CONFIGURED = {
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

const POSTMARK_MANUAL = {
  ...POSTMARK_CONFIGURED,
  id: "pcn_01h455vb4pex5vsknk084sn02t",
  name: "Postmark Manual",
  postmark: {
    messageStream: "outbound",
    streamType: "transactional",
    webhookConfigured: false,
  },
};

const POSTMARK_ADDRESS =
  "https://mail.acme.example/api/webhooks/postmark?token=1.pm.sig";

const MAILGUN_CONFIGURED = {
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

const MAILGUN_MANUAL = {
  ...MAILGUN_CONFIGURED,
  id: "pcn_01h455vb4pex5vsknk084sn02v",
  mailgun: {
    domain: "mg.acme.example",
    region: "us",
    webhookConfigured: false,
  },
  name: "Mailgun SendOnly",
};

const MAILGUN_ADDRESS =
  "https://mail.acme.example/api/webhooks/mailgun?token=1.mg.sig";

const SENDGRID_CONFIGURED = {
  createdAt: "2026-12-20T09:00:00.000Z",
  defaultForCampaigns: true,
  defaultForTransactional: true,
  emailsPerMinute: null,
  from: { email: "news@sg.acme.example", name: "Acme News" },
  id: "pcn_01h455vb4pex5vsknk084sn02x",
  name: "SendGrid Primary",
  provider: "sendgrid",
  sendgrid: {
    webhookConfigured: true,
    webhookId: "wh_sg_1",
  },
};

const SENDGRID_MANUAL = {
  ...SENDGRID_CONFIGURED,
  id: "pcn_01h455vb4pex5vsknk084sn02s",
  name: "SendGrid Manual",
  sendgrid: {
    webhookConfigured: false,
    webhookId: null,
  },
};

const SENDGRID_ADDRESS =
  "https://mail.acme.example/api/webhooks/sendgrid?token=1.sg.sig";

const renderBounces = (id: string) =>
  renderWithOrganizations(
    <BouncesPage
      organization={organization}
      providerConnectionId={ProviderConnectionIdSchema.make(id)}
    />
  );

const MailboxSaveBody = Schema.Struct({
  folder: Schema.String,
  host: Schema.String,
  port: Schema.Number,
  returnPath: Schema.NullOr(Schema.String),
  security: Schema.String,
  useVerp: Schema.Boolean,
});

const decodeMailboxSaveBody = Schema.decodeUnknownSync(MailboxSaveBody);

const SAVE_ERROR_STATUS = {
  BillingAccountReadOnly: 403,
  CredentialsRequired: 422,
  RateLimited: 429,
  RecentSignInRequired: 403,
} as const;

type SaveErrorPayload =
  | { readonly _tag: "RecentSignInRequired" }
  | { readonly _tag: "RateLimited"; readonly retryAfterSeconds: number }
  | { readonly _tag: "CredentialsRequired" }
  | { readonly _tag: "BillingAccountReadOnly" };

const findPollingSummary = (expected: string) =>
  screen.findByText(
    (_content, element) =>
      element?.getAttribute("aria-live") === "polite" &&
      element.textContent === expected
  );

const SmtpConnectionSwitcher = ({
  firstId,
  secondId,
}: {
  firstId: string;
  secondId: string;
}) => {
  const [selectedId, setSelectedId] = useState(firstId);

  return (
    <>
      <button onClick={() => setSelectedId(secondId)} type="button">
        Switch connection
      </button>
      <BouncesPage
        organization={organization}
        providerConnectionId={ProviderConnectionIdSchema.make(selectedId)}
      />
    </>
  );
};

describe("the steps for an SES connection's bounces and complaints", () => {
  it("gives the steps in the connection's Region, with its address hidden until shown", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(CONNECTIONS, () => HttpResponse.json([POSTMARK, SES])),
      http.get(ADDRESS_URL, ({ params }) =>
        params.providerConnectionId === SES.id
          ? HttpResponse.json({ url: ADDRESS })
          : HttpResponse.json(
              { _tag: "ProviderConnectionNotFound" },
              { status: 404 }
            )
      )
    );
    renderBounces(SES.id);

    await screen.findByRole("heading", {
      name: "Step 1: Create an SNS topic in eu-west-1",
    });

    expect(
      screen
        .getByRole("link", { name: /^Open SNS in eu-west-1/u })
        .getAttribute("href")
    ).toBe(
      "https://eu-west-1.console.aws.amazon.com/sns/v3/home?region=eu-west-1#/topics"
    );
    expect(document.body.textContent).toContain(
      "Standard topic in Europe (Ireland), the Region SES (Ireland) sends from"
    );
    expect(document.body.textContent).toContain(
      "allow the service ses.amazonaws.com to sns:Publish"
    );
    expect(document.body.textContent).not.toContain(ADDRESS);

    fireEvent.click(screen.getByRole("button", { name: "Show the address" }));

    await expect(screen.findByText(ADDRESS)).resolves.toBeTruthy();
  });

  it("says when the address didn't load, and shows it once Try again gets it", async () => {
    let shouldFail = true;

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(CONNECTIONS, () => HttpResponse.json([SES])),
      http.get(ADDRESS_URL, () =>
        shouldFail ? HttpResponse.error() : HttpResponse.json({ url: ADDRESS })
      )
    );
    renderBounces(SES.id);

    const failed = await screen.findByRole("alert");

    expect(failed.textContent).toContain("The address didn’t load.");

    shouldFail = false;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    fireEvent.click(
      await screen.findByRole("button", { name: "Show the address" })
    );

    await expect(screen.findByText(ADDRESS)).resolves.toBeTruthy();
  });

  it("links a GovCloud connection's steps to GovCloud's own console", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(CONNECTIONS, () =>
        HttpResponse.json([
          { ...SES, ses: { ...SES.ses, region: "us-gov-west-1" } },
        ])
      ),
      http.get(ADDRESS_URL, () => HttpResponse.json({ url: ADDRESS }))
    );
    renderBounces(SES.id);

    const sns = await screen.findByRole("link", {
      name: /^Open SNS in us-gov-west-1/u,
    });

    expect(sns.getAttribute("href")).toBe(
      "https://console.amazonaws-us-gov.com/sns/v3/home?region=us-gov-west-1#/topics"
    );
  });

  it("says when the connection isn't in the Organization", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(CONNECTIONS, () => HttpResponse.json([SES]))
    );
    renderBounces("pcn_00000000000000000000000000");

    await screen.findByRole("heading", { name: "This connection isn’t here" });

    expect(document.body.textContent).not.toContain("Have SES report them");
  });

  it("sets up, verifies, and saves an SMTP bounce mailbox with VERP gated on return path", async () => {
    let savedConnection: SmtpTestConnection = POSTMARK;
    let verifyCalls = 0;
    let lastSavePayload: unknown;

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(CONNECTIONS, () => HttpResponse.json([savedConnection])),
      http.get(SMTP_ADDRESS_URL, () =>
        HttpResponse.json({ url: SMTP_ADDRESS })
      ),
      http.post(SMTP_BOUNCE_VERIFY_URL, () => {
        verifyCalls += 1;

        if (verifyCalls === 1) {
          return HttpResponse.json(
            {
              _tag: "SendFailed",
              detail: "IMAP authentication failed",
              reason: "auth",
            },
            { status: 502 }
          );
        }

        return HttpResponse.json({
          folder: "INBOX",
          messageCount: 3,
          uidValidity: 42,
        });
      }),
      http.put(SMTP_BOUNCE_MAILBOX_URL, async ({ request }) => {
        lastSavePayload = await request.json();
        savedConnection = {
          ...savedConnection,
          bounceMailbox: SMTP_MAILBOX_HEALTHY,
        };

        return HttpResponse.json(savedConnection);
      })
    );
    renderBounces(POSTMARK.id);

    await screen.findByText("No bounce mailbox configured");
    fireEvent.click(
      screen.getByRole("button", { name: "Set up bounce mailbox" })
    );

    const verpSwitch = screen.getByRole("switch", {
      name: "Unique bounce address per email (VERP)",
    });

    expect(verpSwitch.hasAttribute("disabled")).toBeTruthy();

    fireEvent.change(screen.getByLabelText("Host"), {
      target: { value: "imap.acme.example" },
    });
    fireEvent.change(screen.getByLabelText("Username"), {
      target: { value: "bounces@acme.example" },
    });
    fireEvent.change(screen.getByLabelText("Password", { selector: "input" }), {
      target: { value: "super-secret-imap" },
    });
    fireEvent.change(screen.getByLabelText("Return path (optional)"), {
      target: { value: "bounces@acme.example" },
    });

    expect(verpSwitch.hasAttribute("disabled")).toBeFalsy();
    expect(document.body.textContent).toContain("bounces+<token>@acme.example");
    fireEvent.click(verpSwitch);

    fireEvent.click(screen.getByRole("button", { name: "Verify mailbox" }));
    await screen.findByText("IMAP authentication failed");

    fireEvent.click(screen.getByRole("button", { name: "Verify mailbox" }));
    await screen.findByText("Connected to INBOX (3 messages)");

    fireEvent.click(
      screen.getByRole("button", { name: "Save bounce mailbox" })
    );
    await findPollingSummary("Polling INBOX on imap.acme.example");
    expect(document.body.textContent).toContain("Not checked yet");
    expect(lastSavePayload).toMatchObject({
      folder: "INBOX",
      host: "imap.acme.example",
      port: 993,
      returnPath: "bounces@acme.example",
      security: "tls",
      useVerp: true,
    });
  });

  it("polls, edits (requiring new sign-in on host change), and removes a configured SMTP bounce mailbox", async () => {
    let savedConnection: SmtpTestConnection = {
      ...POSTMARK,
      bounceMailbox: SMTP_MAILBOX_HEALTHY,
    };

    let pollCalls = 0;
    let removeCalls = 0;

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(CONNECTIONS, () => HttpResponse.json([savedConnection])),
      http.get(SMTP_ADDRESS_URL, () =>
        HttpResponse.json({ url: SMTP_ADDRESS })
      ),
      http.post(SMTP_BOUNCE_POLL_URL, () => {
        pollCalls += 1;

        return HttpResponse.json({
          hasMore: true,
          processed: 4,
          recorded: 2,
          skipped: 2,
        });
      }),
      http.delete(SMTP_BOUNCE_MAILBOX_URL, () => {
        removeCalls += 1;
        savedConnection = {
          ...savedConnection,
          bounceMailbox: null,
        };

        return HttpResponse.json(savedConnection);
      })
    );
    renderBounces(POSTMARK.id);

    await findPollingSummary("Polling INBOX on imap.acme.example");
    fireEvent.click(screen.getByRole("button", { name: "Check now" }));
    await screen.findByText("Checked INBOX");
    expect(document.body.textContent).toContain(
      "Recorded 2 events from 4 messages. More messages waiting."
    );
    expect(pollCalls).toBe(1);

    fireEvent.click(screen.getByRole("button", { name: "Edit settings" }));

    const keepRadio = screen.getByRole("radio", {
      name: /Keep the saved username and password/u,
    });

    expect(keepRadio.getAttribute("aria-checked")).toBe("true");
    fireEvent.change(screen.getByLabelText("Host"), {
      target: { value: "imap2.acme.example" },
    });
    expect(
      screen
        .getByRole("radio", { name: /Enter a new username and password/u })
        .getAttribute("aria-checked")
    ).toBe("true");

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await findPollingSummary("Polling INBOX on imap.acme.example");

    fireEvent.click(
      screen.getByRole("button", { name: "Remove bounce mailbox" })
    );
    await screen.findByRole("alertdialog");
    fireEvent.click(screen.getByRole("button", { name: "Remove mailbox" }));
    await screen.findByText("No bounce mailbox configured");
    expect(removeCalls).toBe(1);
  });

  it("shows failing SMTP bounce mailbox error banner and failed checks badge", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(CONNECTIONS, () =>
        HttpResponse.json([
          {
            ...POSTMARK,
            bounceMailbox: {
              ...SMTP_MAILBOX_HEALTHY,
              consecutiveFailures: 3,
              lastError: "IMAP login rejected: invalid credentials",
            },
          },
        ])
      ),
      http.get(SMTP_ADDRESS_URL, () => HttpResponse.json({ url: SMTP_ADDRESS }))
    );
    renderBounces(POSTMARK.id);

    await screen.findByText("Bounce mailbox needs attention");
    expect(screen.getByText("3 failed checks")).toBeTruthy();
    expect(
      screen.getByText("IMAP login rejected: invalid credentials")
    ).toBeTruthy();
  });

  it("sets up, rotates, and removes an SMTP feedback webhook with address retry and validation", async () => {
    let savedConnection = POSTMARK;
    let shouldFailUrl = true;
    let savedSecret: unknown;

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(CONNECTIONS, () => HttpResponse.json([savedConnection])),
      http.get(SMTP_ADDRESS_URL, () =>
        shouldFailUrl
          ? HttpResponse.error()
          : HttpResponse.json({ url: SMTP_ADDRESS })
      ),
      http.put(SMTP_WEBHOOK_SECRET_URL, async ({ request }) => {
        savedSecret = await request.json();
        savedConnection = { ...savedConnection, webhookConfigured: true };

        return HttpResponse.json(savedConnection);
      }),
      http.delete(SMTP_WEBHOOK_SECRET_URL, () => {
        savedConnection = { ...savedConnection, webhookConfigured: false };

        return HttpResponse.json(savedConnection);
      })
    );
    renderBounces(POSTMARK.id);

    await screen.findByText("No feedback webhook configured");
    fireEvent.click(screen.getByRole("button", { name: "Set up webhook" }));

    const failed = await screen.findByRole("alert");

    expect(failed.textContent).toContain("The address didn’t load.");
    shouldFailUrl = false;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    fireEvent.click(
      await screen.findByRole("button", { name: "Show the address" })
    );
    await expect(screen.findByText(SMTP_ADDRESS)).resolves.toBeTruthy();

    fireEvent.change(
      screen.getByLabelText("Signing secret", { selector: "input" }),
      { target: { value: "too-short" } }
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Save signing secret" })
    );
    await screen.findByText("Use at least 16 characters.");

    fireEvent.change(
      screen.getByLabelText("Signing secret", { selector: "input" }),
      { target: { value: "test-aaaa-aaaa-aaaa" } }
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Save signing secret" })
    );

    await screen.findByText("Feedback webhook configured");
    expect(savedSecret).toStrictEqual({
      signingSecret: "test-aaaa-aaaa-aaaa",
    });

    fireEvent.click(
      screen.getByRole("button", { name: "Payload and signature format" })
    );
    await screen.findByText(/x-mailquilt-timestamp/u);
    expect(document.body.textContent).toContain("x-mailquilt-signature");

    fireEvent.click(screen.getByRole("button", { name: "Rotate secret" }));
    fireEvent.change(
      screen.getByLabelText("New signing secret", { selector: "input" }),
      { target: { value: "test-bbbb-bbbb-bbbb" } }
    );
    fireEvent.click(screen.getByRole("button", { name: "Save new secret" }));
    await screen.findByText("Rotated webhook signing secret");
    expect(savedSecret).toStrictEqual({
      signingSecret: "test-bbbb-bbbb-bbbb",
    });

    fireEvent.click(
      screen.getByRole("button", { name: "Remove feedback webhook" })
    );
    await screen.findByRole("alertdialog");
    fireEvent.click(screen.getByRole("button", { name: "Remove secret" }));
    await screen.findByText("No feedback webhook configured");
  });

  it("resets SMTP bounce form state and credentials when switching connections", async () => {
    const secondConnection = {
      ...POSTMARK,
      id: "pcn_01h455vb4pex5vsknk084sn02z",
      name: "Second SMTP",
    };

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(CONNECTIONS, () =>
        HttpResponse.json([POSTMARK, secondConnection])
      ),
      http.get(SMTP_ADDRESS_URL, () => HttpResponse.json({ url: SMTP_ADDRESS }))
    );

    renderWithOrganizations(
      <SmtpConnectionSwitcher
        firstId={POSTMARK.id}
        secondId={secondConnection.id}
      />
    );

    await screen.findByText("No bounce mailbox configured");
    fireEvent.click(
      screen.getByRole("button", { name: "Set up bounce mailbox" })
    );
    fireEvent.change(screen.getByLabelText("Host"), {
      target: { value: "imap-first.acme.example" },
    });
    fireEvent.change(screen.getByLabelText("Username"), {
      target: { value: "first@acme.example" },
    });
    fireEvent.change(screen.getByLabelText("Password", { selector: "input" }), {
      target: { value: "first-secret-pass" },
    });

    fireEvent.click(screen.getByRole("button", { name: "Switch connection" }));

    await screen.findByText("No bounce mailbox configured");
    expect(screen.queryByLabelText("Host")).toBeNull();

    fireEvent.click(
      screen.getByRole("button", { name: "Set up bounce mailbox" })
    );
    expect(screen.getByLabelText<HTMLInputElement>("Host").value).toBe("");
    expect(screen.getByLabelText<HTMLInputElement>("Username").value).toBe("");
    expect(
      screen.getByLabelText<HTMLInputElement>("Password", {
        selector: "input",
      }).value
    ).toBe("");
  });

  it("moves focus into setup, edit, and rotate forms when opened", async () => {
    let savedConnection: SmtpTestConnection = POSTMARK;

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(CONNECTIONS, () => HttpResponse.json([savedConnection])),
      http.get(SMTP_ADDRESS_URL, () => HttpResponse.json({ url: SMTP_ADDRESS }))
    );

    const queryClient = createTestQueryClient();

    renderWithOrganizations(
      <BouncesPage
        organization={organization}
        providerConnectionId={ProviderConnectionIdSchema.make(POSTMARK.id)}
      />,
      { queryClient }
    );

    await screen.findByText("No bounce mailbox configured");
    fireEvent.click(
      screen.getByRole("button", { name: "Set up bounce mailbox" })
    );
    expect(document.activeElement).toBe(screen.getByLabelText("Host"));

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    fireEvent.click(screen.getByRole("button", { name: "Set up webhook" }));
    expect(document.activeElement).toBe(
      screen.getByLabelText("Signing secret", { selector: "input" })
    );

    savedConnection = {
      ...POSTMARK,
      bounceMailbox: SMTP_MAILBOX_HEALTHY,
      webhookConfigured: true,
    };
    await queryClient.invalidateQueries();
    await findPollingSummary("Polling INBOX on imap.acme.example");

    fireEvent.click(screen.getByRole("button", { name: "Edit settings" }));
    expect(document.activeElement).toBe(screen.getByLabelText("Host"));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    fireEvent.click(screen.getByRole("button", { name: "Rotate secret" }));
    expect(document.activeElement).toBe(
      screen.getByLabelText("New signing secret", { selector: "input" })
    );
  });

  it("clears failed remove errors on cancel and failed check errors after saving edited mailbox", async () => {
    let savedConnection: SmtpTestConnection = {
      ...POSTMARK,
      bounceMailbox: SMTP_MAILBOX_HEALTHY,
      webhookConfigured: true,
    };

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(CONNECTIONS, () => HttpResponse.json([savedConnection])),
      http.get(SMTP_ADDRESS_URL, () =>
        HttpResponse.json({ url: SMTP_ADDRESS })
      ),
      http.delete(SMTP_BOUNCE_MAILBOX_URL, () =>
        HttpResponse.json({ _tag: "RecentSignInRequired" }, { status: 403 })
      ),
      http.delete(SMTP_WEBHOOK_SECRET_URL, () =>
        HttpResponse.json({ _tag: "RecentSignInRequired" }, { status: 403 })
      ),
      http.post(SMTP_BOUNCE_POLL_URL, () =>
        HttpResponse.json(
          { _tag: "RateLimited", retryAfterSeconds: 45 },
          { status: 429 }
        )
      ),
      http.put(SMTP_BOUNCE_MAILBOX_URL, async ({ request }) => {
        const body = decodeMailboxSaveBody(await request.json());

        savedConnection = {
          ...savedConnection,
          bounceMailbox: {
            ...SMTP_MAILBOX_HEALTHY,
            folder: body.folder,
            returnPath: body.returnPath,
            useVerp: body.useVerp,
          },
        };

        return HttpResponse.json(savedConnection);
      })
    );

    renderBounces(POSTMARK.id);

    await findPollingSummary("Polling INBOX on imap.acme.example");

    fireEvent.click(
      screen.getByRole("button", { name: "Remove bounce mailbox" })
    );
    await screen.findByRole("alertdialog");
    fireEvent.click(screen.getByRole("button", { name: "Remove mailbox" }));
    await screen.findByText(
      /Removing the bounce mailbox requires a sign-in within the last 10 minutes/u
    );
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => {
      expect(screen.queryByRole("alertdialog")).toBeNull();
    });

    fireEvent.click(
      screen.getByRole("button", { name: "Remove bounce mailbox" })
    );
    const removeMailboxDialog = await screen.findByRole("alertdialog");
    expect(within(removeMailboxDialog).queryByRole("alert")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => {
      expect(screen.queryByRole("alertdialog")).toBeNull();
    });

    fireEvent.click(
      screen.getByRole("button", { name: "Remove feedback webhook" })
    );
    await screen.findByRole("alertdialog");
    fireEvent.click(screen.getByRole("button", { name: "Remove secret" }));
    await screen.findByText(
      /Removing the webhook signing secret requires a sign-in within the last 10 minutes/u
    );
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => {
      expect(screen.queryByRole("alertdialog")).toBeNull();
    });

    fireEvent.click(
      screen.getByRole("button", { name: "Remove feedback webhook" })
    );
    const removeWebhookDialog = await screen.findByRole("alertdialog");
    expect(within(removeWebhookDialog).queryByRole("alert")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => {
      expect(screen.queryByRole("alertdialog")).toBeNull();
    });

    fireEvent.click(screen.getByRole("button", { name: "Check now" }));
    await screen.findByText(/Wait 45 seconds/u);

    fireEvent.click(screen.getByRole("button", { name: "Edit settings" }));
    fireEvent.change(screen.getByLabelText("Folder"), {
      target: { value: "Bounces" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await findPollingSummary("Polling Bounces on imap.acme.example");
    expect(screen.queryByText(/Wait 45 seconds/u)).toBeNull();
  });

  it("clears returnPath and omits credentials when editing folder with saved sign-in", async () => {
    let savedConnection: SmtpTestConnection = {
      ...POSTMARK,
      bounceMailbox: SMTP_MAILBOX_HEALTHY,
    };

    let lastSavePayload: unknown;

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(CONNECTIONS, () => HttpResponse.json([savedConnection])),
      http.get(SMTP_ADDRESS_URL, () =>
        HttpResponse.json({ url: SMTP_ADDRESS })
      ),
      http.put(SMTP_BOUNCE_MAILBOX_URL, async ({ request }) => {
        const raw: unknown = await request.json();
        const body = decodeMailboxSaveBody(raw);

        lastSavePayload = raw;
        savedConnection = {
          ...savedConnection,
          bounceMailbox: {
            ...SMTP_MAILBOX_HEALTHY,
            folder: body.folder,
            returnPath: body.returnPath,
            useVerp: body.useVerp,
          },
        };

        return HttpResponse.json(savedConnection);
      })
    );

    renderBounces(POSTMARK.id);

    await findPollingSummary("Polling INBOX on imap.acme.example");
    fireEvent.click(screen.getByRole("button", { name: "Edit settings" }));
    fireEvent.change(screen.getByLabelText("Folder"), {
      target: { value: "Bounces" },
    });
    fireEvent.change(screen.getByLabelText("Return path (optional)"), {
      target: { value: "" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));

    await findPollingSummary("Polling Bounces on imap.acme.example");
    expect(lastSavePayload).toStrictEqual({
      folder: "Bounces",
      host: "imap.acme.example",
      port: 993,
      returnPath: null,
      security: "tls",
      useVerp: false,
    });
    expect(lastSavePayload).not.toHaveProperty("credentials");
  });

  it("renders specific banners for RecentSignInRequired, RateLimited, CredentialsRequired, and BillingAccountReadOnly", async () => {
    let saveError: SaveErrorPayload = { _tag: "RecentSignInRequired" };

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(CONNECTIONS, () =>
        HttpResponse.json([
          { ...POSTMARK, bounceMailbox: SMTP_MAILBOX_HEALTHY },
        ])
      ),
      http.get(SMTP_ADDRESS_URL, () =>
        HttpResponse.json({ url: SMTP_ADDRESS })
      ),
      http.put(SMTP_BOUNCE_MAILBOX_URL, () =>
        HttpResponse.json(saveError, {
          status: SAVE_ERROR_STATUS[saveError._tag],
        })
      )
    );

    renderBounces(POSTMARK.id);

    await findPollingSummary("Polling INBOX on imap.acme.example");
    fireEvent.click(screen.getByRole("button", { name: "Edit settings" }));

    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await expect(
      screen.findByText(
        /Saving the bounce mailbox requires a sign-in within the last 10 minutes/u
      )
    ).resolves.toBeTruthy();

    saveError = { _tag: "RateLimited", retryAfterSeconds: 30 };
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await expect(screen.findByText(/Wait 30 seconds/u)).resolves.toBeTruthy();

    saveError = { _tag: "CredentialsRequired" };
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await expect(
      screen.findByText(
        "Changing the host, port, or encryption requires entering the username and password again."
      )
    ).resolves.toBeTruthy();

    saveError = { _tag: "BillingAccountReadOnly" };
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await expect(
      screen.findByText(
        "This organization is read-only. Pick a plan in Billing to manage the bounce mailbox."
      )
    ).resolves.toBeTruthy();
  });

  it("does not request the SMTP notifications address for a member", async () => {
    let asked = 0;

    const memberOrg = Schema.decodeUnknownSync(Organization)({
      ...ACME,
      role: "member",
    });

    server.use(
      http.get("*/api/organizations", () =>
        HttpResponse.json([{ ...ACME, role: "member" }])
      ),
      http.get(CONNECTIONS, () => HttpResponse.json([POSTMARK])),
      http.get(SMTP_ADDRESS_URL, () => {
        asked += 1;

        return HttpResponse.json(
          { _tag: "InsufficientRole", required: "admin" },
          { status: 403 }
        );
      })
    );

    renderWithOrganizations(
      <BouncesPage
        organization={memberOrg}
        providerConnectionId={ProviderConnectionIdSchema.make(POSTMARK.id)}
      />
    );

    await screen.findByRole("heading", { name: "Admin access required" });
    expect(asked).toBe(0);
  });

  it("does not request the notifications address and shows no error banner for a member", async () => {
    let asked = 0;

    const memberOrg = Schema.decodeUnknownSync(Organization)({
      ...ACME,
      role: "member",
    });

    server.use(
      http.get("*/api/organizations", () =>
        HttpResponse.json([{ ...ACME, role: "member" }])
      ),
      http.get(CONNECTIONS, () => HttpResponse.json([SES])),
      http.get(ADDRESS_URL, () => {
        asked += 1;

        return HttpResponse.json(
          { _tag: "InsufficientRole", required: "admin" },
          { status: 403 }
        );
      })
    );

    renderWithOrganizations(
      <BouncesPage
        organization={memberOrg}
        providerConnectionId={ProviderConnectionIdSchema.make(SES.id)}
      />
    );

    await screen.findByRole("heading", { name: "Admin access required" });

    expect(asked).toBe(0);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("does not retry InsufficientRole and shows a permission error when the notifications address is refused", async () => {
    let asked = 0;

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(CONNECTIONS, () => HttpResponse.json([SES])),
      http.get(ADDRESS_URL, () => {
        asked += 1;

        return HttpResponse.json(
          { _tag: "InsufficientRole", required: "admin" },
          { status: 403 }
        );
      })
    );
    renderBounces(SES.id);

    const alert = await screen.findByRole("alert");

    expect(alert.textContent).toContain(
      "Only an organization owner or admin can view this notifications address."
    );
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    expect(asked).toBe(1);
  });

  it("shows configured Mailgun webhook status and repairs webhooks on demand", async () => {
    let setupCalls = 0;

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(CONNECTIONS, () => HttpResponse.json([MAILGUN_CONFIGURED])),
      http.get(MAILGUN_ADDRESS_URL, () =>
        HttpResponse.json({ url: MAILGUN_ADDRESS })
      ),
      http.post(MAILGUN_SETUP_URL, () => {
        setupCalls += 1;

        return HttpResponse.json({
          eventsConfigured: ["permanent_fail", "temporary_fail", "complained"],
          reason: null,
          webhookConfigured: true,
        });
      })
    );

    renderBounces(MAILGUN_CONFIGURED.id);

    await screen.findByText("Webhook configured on mg.acme.example (EU)");
    expect(screen.getByText("HMAC-SHA256 verified")).toBeTruthy();

    const repairButton = screen.getByRole("button", {
      name: "Re-check or repair webhooks",
    });

    fireEvent.click(repairButton);

    await screen.findByText("Mailgun webhooks configured on mg.acme.example");
    expect(setupCalls).toBe(1);
  });

  it("shows manual Mailgun webhook setup, reveals masked URL, and saves signing key", async () => {
    let savedPayload: unknown;

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(CONNECTIONS, () => HttpResponse.json([MAILGUN_MANUAL])),
      http.get(MAILGUN_ADDRESS_URL, () =>
        HttpResponse.json({ url: MAILGUN_ADDRESS })
      ),
      http.put(MAILGUN_SIGNING_KEY_URL, async ({ request }) => {
        savedPayload = await request.json();

        return HttpResponse.json({
          ...MAILGUN_MANUAL,
          mailgun: { ...MAILGUN_MANUAL.mailgun, webhookConfigured: true },
        });
      })
    );

    renderBounces(MAILGUN_MANUAL.id);

    await screen.findByRole("heading", { name: "Manual webhook setup" });
    expect(screen.getByText("Send-only key")).toBeTruthy();
    expect(document.body.textContent).not.toContain(MAILGUN_ADDRESS);

    fireEvent.click(screen.getByRole("button", { name: "Show the address" }));
    await expect(screen.findByText(MAILGUN_ADDRESS)).resolves.toBeTruthy();

    fireEvent.change(
      screen.getByLabelText("Mailgun HTTP webhook signing key", {
        selector: "input",
      }),
      { target: { value: "test-sign-aaaa" } }
    );
    fireEvent.click(screen.getByRole("button", { name: "Save signing key" }));

    await screen.findByText("Saved Mailgun HTTP webhook signing key");
    expect(savedPayload).toStrictEqual({
      httpSigningKey: "test-sign-aaaa",
    });
  });

  it("shows configured Postmark webhook status without fetching URL and repairs webhook on demand", async () => {
    let urlCalls = 0;
    let setupCalls = 0;

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(CONNECTIONS, () => HttpResponse.json([POSTMARK_CONFIGURED])),
      http.get(POSTMARK_ADDRESS_URL, () => {
        urlCalls += 1;

        return HttpResponse.json({ url: POSTMARK_ADDRESS });
      }),
      http.post(POSTMARK_SETUP_URL, () => {
        setupCalls += 1;

        return HttpResponse.json({
          eventsConfigured: ["Bounce", "SpamComplaint"],
          reason: null,
          webhookConfigured: true,
        });
      })
    );

    renderBounces(POSTMARK_CONFIGURED.id);

    await screen.findByText("Webhook configured on broadcast (broadcast)");
    expect(screen.getByText("Secret header verified")).toBeTruthy();
    expect(urlCalls).toBe(0);

    fireEvent.click(
      screen.getByRole("button", { name: "Re-check or repair webhook" })
    );

    await screen.findByText("Postmark webhook configured on broadcast");
    expect(setupCalls).toBe(1);
  });

  it("shows manual Postmark webhook setup, reveals masked URL, and saves webhook secret", async () => {
    let savedPayload: unknown;

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(CONNECTIONS, () => HttpResponse.json([POSTMARK_MANUAL])),
      http.get(POSTMARK_ADDRESS_URL, () =>
        HttpResponse.json({ url: POSTMARK_ADDRESS })
      ),
      http.put(POSTMARK_SECRET_URL, async ({ request }) => {
        savedPayload = await request.json();

        return HttpResponse.json({
          ...POSTMARK_MANUAL,
          postmark: { ...POSTMARK_MANUAL.postmark, webhookConfigured: true },
        });
      })
    );

    renderBounces(POSTMARK_MANUAL.id);

    await screen.findByRole("heading", { name: "Manual webhook setup" });
    expect(document.body.textContent).not.toContain(POSTMARK_ADDRESS);

    fireEvent.click(screen.getByRole("button", { name: "Show the address" }));
    await expect(screen.findByText(POSTMARK_ADDRESS)).resolves.toBeTruthy();

    fireEvent.change(
      screen.getByLabelText("Postmark webhook secret", { selector: "input" }),
      { target: { value: "test-sec-aaaa" } }
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Save webhook secret" })
    );

    await screen.findByText("Saved Postmark webhook secret");
    expect(savedPayload).toStrictEqual({
      webhookSecret: "test-sec-aaaa",
    });
  });

  it("shows configured SendGrid ECDSA webhook status without fetching URL and repairs webhook on demand", async () => {
    let urlFetched = false;
    let setupCalls = 0;

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(CONNECTIONS, () => HttpResponse.json([SENDGRID_CONFIGURED])),
      http.get(SENDGRID_ADDRESS_URL, () => {
        urlFetched = true;

        return HttpResponse.json({ url: SENDGRID_ADDRESS });
      }),
      http.post(SENDGRID_SETUP_URL, () => {
        setupCalls += 1;

        return HttpResponse.json({
          reason: null,
          webhookConfigured: true,
          webhookId: "wh_sg_1",
        });
      })
    );

    renderBounces(SENDGRID_CONFIGURED.id);

    await screen.findByText("Signed Event Webhook configured");
    expect(screen.getByText("ECDSA verified")).toBeTruthy();
    expect(urlFetched).toBeFalsy();

    fireEvent.click(
      screen.getByRole("button", { name: "Re-check or repair webhook" })
    );

    await screen.findByText("SendGrid Event Webhook configured");
    expect(setupCalls).toBe(1);
  });

  it("shows manual SendGrid Event Webhook setup, reveals masked URL, and saves normalized ECDSA verification key", async () => {
    let savedPayload: unknown;

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(CONNECTIONS, () => HttpResponse.json([SENDGRID_MANUAL])),
      http.get(SENDGRID_ADDRESS_URL, () =>
        HttpResponse.json({ url: SENDGRID_ADDRESS })
      ),
      http.put(SENDGRID_PUBLIC_KEY_URL, async ({ request }) => {
        savedPayload = await request.json();

        return HttpResponse.json({
          ...SENDGRID_MANUAL,
          sendgrid: { ...SENDGRID_MANUAL.sendgrid, webhookConfigured: true },
        });
      })
    );

    renderBounces(SENDGRID_MANUAL.id);

    await screen.findByRole("heading", { name: "Manual webhook setup" });
    expect(document.body.textContent).not.toContain(SENDGRID_ADDRESS);

    fireEvent.click(screen.getByRole("button", { name: "Show the address" }));
    await expect(screen.findByText(SENDGRID_ADDRESS)).resolves.toBeTruthy();

    const { publicKey } = generateKeyPairSync("ec", {
      namedCurve: "prime256v1",
    });

    const spkiBase64 = publicKey
      .export({ format: "der", type: "spki" })
      .toString("base64");

    const spkiPem = publicKey
      .export({ format: "pem", type: "spki" })
      .toString();

    fireEvent.change(
      screen.getByLabelText("SendGrid ECDSA verification key", {
        selector: "input",
      }),
      {
        target: {
          value: spkiPem,
        },
      }
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Save verification key" })
    );

    await screen.findByText("Saved SendGrid ECDSA verification key");
    expect(savedPayload).toStrictEqual({
      webhookPublicKey: spkiBase64,
    });

    const guideLink = screen.getByRole("link", {
      name: "Read the guide (opens in a new tab)",
    });

    expect({
      href: guideLink.getAttribute("href"),
      rel: guideLink.getAttribute("rel"),
      target: guideLink.getAttribute("target"),
    }).toStrictEqual({
      href: "https://mailquilt.com/docs/providers/sendgrid",
      rel: "noopener noreferrer",
      target: "_blank",
    });
  });

  it("shows confirmed SNS status and collapses manual setup steps when snsConfirmedAt is persisted", async () => {
    const confirmedSes = {
      ...SES,
      ses: {
        ...SES.ses,
        configurationSetName: "mailquilt-feedback",
        snsConfirmedAt: "2026-12-20T14:30:00.000Z",
      },
    };

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(CONNECTIONS, () => HttpResponse.json([confirmedSes])),
      http.get(ADDRESS_URL, () => HttpResponse.json({ url: ADDRESS }))
    );

    renderBounces(confirmedSes.id);

    await screen.findByText(/SNS bounce and complaint routing confirmed/u);
    const trigger = screen.getByRole("button", { name: "Manual setup steps" });

    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    expect(document.body.textContent).not.toContain(
      "If you used 1-click AWS CloudFormation setup"
    );
  });

  it("generates a random secret for Postmark and SMTP manual webhooks, but not for Mailgun or SendGrid", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(CONNECTIONS, () => HttpResponse.json([POSTMARK_MANUAL])),
      http.get(POSTMARK_ADDRESS_URL, () =>
        HttpResponse.json({ url: POSTMARK_ADDRESS })
      )
    );

    renderBounces(POSTMARK_MANUAL.id);

    await screen.findByRole("heading", { name: "Manual webhook setup" });
    fireEvent.click(screen.getByRole("button", { name: "Generate secret" }));

    const secretInput = screen.getByLabelText("Postmark webhook secret", {
      selector: "input",
    });

    expect(secretInput).toHaveProperty(
      "value",
      expect.stringMatching(/^[0-9a-f]{48}$/u)
    );
    expect(screen.getByRole("button", { name: "Copy secret" })).toBeTruthy();

    cleanup();

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(CONNECTIONS, () => HttpResponse.json([POSTMARK])),
      http.get(SMTP_ADDRESS_URL, () => HttpResponse.json({ url: SMTP_ADDRESS }))
    );

    renderBounces(POSTMARK.id);

    fireEvent.click(
      await screen.findByRole("button", { name: "Set up webhook" })
    );
    fireEvent.click(screen.getByRole("button", { name: "Generate secret" }));

    expect(
      screen.getByLabelText("Signing secret", { selector: "input" })
    ).toHaveProperty("value", expect.stringMatching(/^[0-9a-f]{48}$/u));

    cleanup();

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(CONNECTIONS, () => HttpResponse.json([MAILGUN_MANUAL])),
      http.get(MAILGUN_ADDRESS_URL, () =>
        HttpResponse.json({ url: MAILGUN_ADDRESS })
      )
    );

    renderBounces(MAILGUN_MANUAL.id);

    await screen.findByRole("heading", { name: "Manual webhook setup" });
    expect(
      screen.queryByRole("button", { name: "Generate secret" })
    ).toBeNull();
    cleanup();

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(CONNECTIONS, () => HttpResponse.json([SENDGRID_MANUAL])),
      http.get(SENDGRID_ADDRESS_URL, () =>
        HttpResponse.json({ url: SENDGRID_ADDRESS })
      )
    );

    renderBounces(SENDGRID_MANUAL.id);

    await screen.findByRole("heading", { name: "Manual webhook setup" });
    expect(
      screen.queryByRole("button", { name: "Generate secret" })
    ).toBeNull();
  });

  it("copies the generated webhook signing secret to the clipboard with confirmation", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(CONNECTIONS, () => HttpResponse.json([POSTMARK_MANUAL])),
      http.get(POSTMARK_ADDRESS_URL, () =>
        HttpResponse.json({ url: POSTMARK_ADDRESS })
      )
    );

    renderBounces(POSTMARK_MANUAL.id);

    await screen.findByRole("heading", { name: "Manual webhook setup" });
    fireEvent.click(screen.getByRole("button", { name: "Generate secret" }));

    const secretInput = screen.getByLabelText("Postmark webhook secret", {
      selector: "input",
    });

    fireEvent.click(screen.getByRole("button", { name: "Copy secret" }));
    await screen.findByText("Copied the webhook signing secret");
    await expect(navigator.clipboard.readText()).resolves.toBe(
      secretInput.getAttribute("value") ?? ""
    );
  });

  it("shows Waiting for SNS confirmation with Check status when SES has a configuration set but no SNS confirmation", async () => {
    const sesWithConfigSetUnconfirmed = {
      ...SES,
      ses: {
        ...SES.ses,
        configurationSetName: "mailquilt-events",
        snsConfirmedAt: null,
      },
    };

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(CONNECTIONS, () =>
        HttpResponse.json([sesWithConfigSetUnconfirmed])
      ),
      http.get(ADDRESS_URL, () => HttpResponse.json({ url: ADDRESS }))
    );

    renderBounces(SES.id);

    await screen.findByRole("heading", {
      name: "Waiting for SNS confirmation",
    });
    expect(screen.getByRole("button", { name: "Check status" })).toBeDefined();
    expect(document.body.textContent).not.toContain(
      "already route to Mailquilt automatically"
    );
  });

  it("lazily loads the notifications address and rotates the signing key from the collapsed drawer on a configured Mailgun webhook", async () => {
    let urlCalls = 0;
    let savedPayload: unknown;

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(CONNECTIONS, () => HttpResponse.json([MAILGUN_CONFIGURED])),
      http.get(MAILGUN_ADDRESS_URL, () => {
        urlCalls += 1;

        return HttpResponse.json({ url: MAILGUN_ADDRESS });
      }),
      http.put(MAILGUN_SIGNING_KEY_URL, async ({ request }) => {
        savedPayload = await request.json();

        return HttpResponse.json(MAILGUN_CONFIGURED);
      })
    );

    renderBounces(MAILGUN_CONFIGURED.id);

    await screen.findByText("Webhook configured on mg.acme.example (EU)");
    expect(urlCalls).toBe(0);

    fireEvent.click(
      screen.getByRole("button", { name: "Update signing key manually" })
    );

    await waitFor(() => {
      expect(urlCalls).toBe(1);
    });

    fireEvent.change(
      screen.getByLabelText("Mailgun HTTP webhook signing key", {
        selector: "input",
      }),
      { target: { value: "rotated-mailgun-key" } }
    );
    fireEvent.click(screen.getByRole("button", { name: "Update signing key" }));

    await screen.findByText("Saved Mailgun HTTP webhook signing key");
    expect(savedPayload).toStrictEqual({
      httpSigningKey: "rotated-mailgun-key",
    });
  });

  it("rotates the webhook secret from the collapsed drawer on a configured Postmark webhook", async () => {
    let postmarkPayload: unknown;

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(CONNECTIONS, () => HttpResponse.json([POSTMARK_CONFIGURED])),
      http.get(POSTMARK_ADDRESS_URL, () =>
        HttpResponse.json({ url: POSTMARK_ADDRESS })
      ),
      http.put(POSTMARK_SECRET_URL, async ({ request }) => {
        postmarkPayload = await request.json();

        return HttpResponse.json(POSTMARK_CONFIGURED);
      })
    );

    renderBounces(POSTMARK_CONFIGURED.id);

    await screen.findByText("Webhook configured on broadcast (broadcast)");

    fireEvent.click(
      screen.getByRole("button", { name: "Update webhook secret manually" })
    );

    fireEvent.change(
      screen.getByLabelText("Postmark webhook secret", { selector: "input" }),
      { target: { value: "rotated-postmark-secret" } }
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Update webhook secret" })
    );

    await screen.findByText("Saved Postmark webhook secret");
    expect(postmarkPayload).toStrictEqual({
      webhookSecret: "rotated-postmark-secret",
    });
  });

  it("rotates the ECDSA verification key from the collapsed drawer on a configured SendGrid webhook", async () => {
    const { publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
    const pem = publicKey.export({ format: "pem", type: "spki" }).toString();
    let sendGridPayload: unknown;

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(CONNECTIONS, () => HttpResponse.json([SENDGRID_CONFIGURED])),
      http.get(SENDGRID_ADDRESS_URL, () =>
        HttpResponse.json({ url: SENDGRID_ADDRESS })
      ),
      http.put(SENDGRID_PUBLIC_KEY_URL, async ({ request }) => {
        sendGridPayload = await request.json();

        return HttpResponse.json(SENDGRID_CONFIGURED);
      })
    );

    renderBounces(SENDGRID_CONFIGURED.id);

    await screen.findByText("Signed Event Webhook configured");

    fireEvent.click(
      screen.getByRole("button", { name: "Update verification key manually" })
    );

    fireEvent.change(
      screen.getByLabelText("SendGrid ECDSA verification key", {
        selector: "input",
      }),
      { target: { value: pem } }
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Update verification key" })
    );

    await screen.findByText("Saved SendGrid ECDSA verification key");
    expect(sendGridPayload).toStrictEqual({
      webhookPublicKey: expect.any(String),
    });
  });

  it("clears stale automatic webhook error when saving signing key manually in MailgunBounces", async () => {
    const mailgunUnconfigured = {
      createdAt: "2026-12-20T09:00:00.000Z",
      defaultForCampaigns: true,
      defaultForTransactional: true,
      emailsPerMinute: null,
      from: { email: "news@mg.acme.example", name: null },
      id: "pcn_01h455vb4pex5vsknk084sn055",
      mailgun: {
        domain: "mg.acme.example",
        region: "us",
        webhookConfigured: false,
      },
      name: "Mailgun",
      provider: "mailgun",
    };

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(CONNECTIONS, () => HttpResponse.json([mailgunUnconfigured])),
      http.get(
        `${CONNECTIONS}/${mailgunUnconfigured.id}/mailgun-notifications-url`,
        () => HttpResponse.json({ url: "https://hooks.example/mg" })
      ),
      http.post(
        `${CONNECTIONS}/${mailgunUnconfigured.id}/mailgun-webhooks/setup`,
        () =>
          HttpResponse.json(
            { _tag: "RateLimited", retryAfterSeconds: 30 },
            { status: 429 }
          )
      ),
      http.put(
        `${CONNECTIONS}/${mailgunUnconfigured.id}/mailgun-webhooks/signing-key`,
        () =>
          HttpResponse.json(
            { _tag: "InsufficientRole", required: "admin" },
            { status: 403 }
          )
      )
    );

    renderBounces(mailgunUnconfigured.id);

    fireEvent.click(
      await screen.findByRole("button", { name: "Try automatic setup" })
    );
    await screen.findByText(/Too many requests.*30 seconds/u);

    fireEvent.change(
      screen.getByLabelText("Mailgun HTTP webhook signing key", {
        selector: "input",
      }),
      { target: { value: "signing-secret-value" } }
    );
    fireEvent.click(screen.getByRole("button", { name: "Save signing key" }));

    await screen.findByText(
      "Only an organization owner or admin can manage Mailgun webhooks."
    );
    expect(screen.queryByText(/Too many requests/u)).toBeNull();
  });

  it("keeps BounceMailboxForm open with unsaved edits when a background refetch updates updatedAt", async () => {
    const queryClient = createTestQueryClient();

    let currentMailbox = {
      ...SMTP_MAILBOX_HEALTHY,
      updatedAt: "2026-12-20T09:00:00.000Z",
    };

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(CONNECTIONS, () =>
        HttpResponse.json([
          {
            ...POSTMARK,
            bounceMailbox: currentMailbox,
          },
        ])
      ),
      http.get(SMTP_ADDRESS_URL, () => HttpResponse.json({ url: SMTP_ADDRESS }))
    );

    renderWithOrganizations(
      <BouncesPage
        organization={organization}
        providerConnectionId={ProviderConnectionIdSchema.make(POSTMARK.id)}
      />,
      { queryClient }
    );

    fireEvent.click(
      await screen.findByRole("button", { name: "Edit settings" })
    );

    const folderInput =
      await screen.findByLabelText<HTMLInputElement>("Folder");

    folderInput.focus();
    fireEvent.change(folderInput, { target: { value: "Bounces" } });

    currentMailbox = {
      ...currentMailbox,
      updatedAt: "2026-12-20T09:02:00.000Z",
    };

    await queryClient.invalidateQueries({
      queryKey: ["organizations", organization.id, "provider-connections"],
    });

    await waitFor(() => {
      expect(folderInput.value).toBe("Bounces");
      expect(document.activeElement).toBe(folderInput);
    });
  });
});
