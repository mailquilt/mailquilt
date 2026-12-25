import { Toasty } from "@cloudflare/kumo";
import type { InstanceSettings } from "@repo/domain";
import { QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { Deferred, Effect } from "effect";
import { http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { renderWithOrganizations } from "../organizations/test-organizations.tsx";
import { createTestQueryClient } from "../test-query-client.ts";
import { server } from "../test-setup.ts";
import { InstanceSettingsPage } from "./instance-settings-page.tsx";

const SETTINGS = "*/api/instance/settings";

const SAVED = {
  from: { email: "accounts@example.com", name: "Example Mail" },
  provider: "smtp",
  signsIn: true,
  smtp: { host: "smtp.example.com", port: 587, security: "starttls" },
  source: "settings",
} as const;

const TELEMETRY = { enabled: true, source: "settings" } as const;

const renderPage = () => {
  const root = createRootRoute({ component: Outlet });

  const router = createRouter({
    history: createMemoryHistory({ initialEntries: ["/instance"] }),
    routeTree: root.addChildren([
      createRoute({
        component: InstanceSettingsPage,
        getParentRoute: () => root,
        path: "/instance",
      }),
    ]),
  });

  const queryClient = createTestQueryClient({ retry: true });

  render(
    <QueryClientProvider client={queryClient}>
      <Toasty>
        <RouterProvider router={router} />
      </Toasty>
    </QueryClientProvider>
  );

  return queryClient;
};

const answerSettings = (
  settings: Omit<typeof InstanceSettings.Encoded, "telemetry"> & {
    readonly telemetry?: typeof InstanceSettings.Encoded.telemetry;
  }
) =>
  server.use(
    http.get(SETTINGS, () =>
      HttpResponse.json({ telemetry: TELEMETRY, ...settings })
    ),
    http.get("*/api/instance/organizations", () => HttpResponse.json([]))
  );

const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });

describe("Instance settings", () => {
  beforeEach(() => {
    server.use(
      http.get("*/api/instance", () =>
        HttpResponse.json({
          hosted: false,
          imageUploadsEnabled: false,
          magicLinkEnabled: false,
          setUp: true,
          signUp: "invite-only",
          socialProviders: { github: false, google: false },
          publicPagesOrigin: null,
          telemetryEnvDisabled: false,
          trackingCnameTarget: null,
          turnstileSiteKey: null,
        })
      )
    );
  });

  it("tells someone who isn't the instance admin that the settings aren't theirs", async () => {
    server.use(
      http.get(SETTINGS, () =>
        HttpResponse.json({ _tag: "InstanceAdminRequired" }, { status: 403 })
      )
    );
    renderPage();

    await expect(
      screen.findByText(
        "Only the person who runs this Mailquilt can see or change its settings."
      )
    ).resolves.toBeDefined();

    const headings = screen.getAllByRole("heading", { level: 1 });

    expect(headings).toHaveLength(1);
    expect(headings[0]?.textContent).toBe("Instance settings");
    expect(screen.queryByText("Who can sign up")).toBeNull();
  });

  it("asks for the settings once when the session has ended", async () => {
    let asked = 0;
    server.use(
      http.get(SETTINGS, () => {
        asked += 1;

        return HttpResponse.json({ _tag: "SignInRequired" }, { status: 401 });
      })
    );
    renderPage();

    await expect(
      screen.findByRole("button", { name: "Try again" })
    ).resolves.toBeDefined();
    expect(asked).toBe(1);
  });

  it("keeps Try again in place, and focused, while it tries again", async () => {
    let failing = true;
    let answer = false;
    server.use(
      http.get(SETTINGS, async () => {
        if (failing) {
          return HttpResponse.error();
        }

        await vi.waitUntil(() => answer, { timeout: 5000 });

        return HttpResponse.json({
          signUp: "invite-only",
          systemMailer: SAVED,
          telemetry: TELEMETRY,
        });
      }),
      http.get("*/api/instance/organizations", () => HttpResponse.json([]))
    );
    renderPage();

    const retry = await screen.findByRole(
      "button",
      { name: "Try again" },
      { timeout: 3000 }
    );

    expect(
      screen.getByRole("heading", { name: "Instance settings didn’t load" })
    ).toBeDefined();

    failing = false;
    retry.focus();
    fireEvent.click(retry);

    const trying = await screen.findByRole("button", { name: "Trying again…" });

    expect(trying).toBe(retry);
    expect(document.activeElement).toBe(retry);

    answer = true;

    await expect(
      screen.findAllByText("Who can sign up")
    ).resolves.not.toHaveLength(0);
  });

  it("opens sign-up to anyone with the address", async () => {
    let saved: unknown;
    answerSettings({ signUp: "invite-only", systemMailer: SAVED });
    server.use(
      http.put(`${SETTINGS}/sign-up`, async ({ request }) => {
        saved = await request.json();

        return HttpResponse.json({
          signUp: "open",
          systemMailer: SAVED,
          telemetry: TELEMETRY,
        });
      })
    );
    renderPage();

    fireEvent.click(
      await screen.findByRole("radio", { name: /^Anyone with the address/u })
    );
    fireEvent.click(
      within(screen.getByRole("region", { name: "Who can sign up" })).getByRole(
        "button",
        { name: "Save changes" }
      )
    );

    await expect(
      screen.findByText("Saved who can sign up")
    ).resolves.toBeDefined();
    expect(saved).toStrictEqual({ signUp: "open" });
  });

  it("keeps a choice made while a save is still running, and saves once at a time", async () => {
    let saves = 0;

    const { promise: answered, resolve: answer } =
      Promise.withResolvers<undefined>();

    answerSettings({ signUp: "invite-only", systemMailer: SAVED });
    server.use(
      http.put(`${SETTINGS}/sign-up`, async () => {
        saves += 1;
        await answered;

        return HttpResponse.json({
          signUp: "open",
          systemMailer: SAVED,
          telemetry: TELEMETRY,
        });
      })
    );
    renderPage();

    const section = within(
      await screen.findByRole("region", { name: "Who can sign up" })
    );

    fireEvent.click(section.getByRole("radio", { name: /^Anyone/u }));
    fireEvent.click(section.getByRole("button", { name: "Save changes" }));
    await expect.poll(() => saves).toBe(1);

    fireEvent.click(section.getByRole("radio", { name: /^Invite only/u }));
    fireEvent.click(section.getByRole("button", { name: "Saving…" }));
    answer(undefined);

    await expect(
      screen.findByText("Saved who can sign up")
    ).resolves.toBeDefined();
    expect(saves).toBe(1);
    expect(
      section
        .getByRole("radio", { name: /^Invite only/u })
        .getAttribute("aria-checked")
    ).toBe("true");
  });

  it("adds the server account emails go out through, with its sign-in", async () => {
    let saved: unknown;
    answerSettings({ signUp: "invite-only", systemMailer: null });
    server.use(
      http.put(`${SETTINGS}/system-mailer`, async ({ request }) => {
        saved = await request.json();

        return HttpResponse.json({
          signUp: "invite-only",
          systemMailer: SAVED,
          telemetry: TELEMETRY,
        });
      }),
      http.get("*/api/instance/organizations", () => HttpResponse.json([]))
    );
    renderPage();

    await expect(
      screen.findByText("Account emails aren’t being sent.")
    ).resolves.toBeDefined();

    type("Host", "smtp.example.com");
    type("Username", "user");
    type("Password", "secret");
    type("From email", "accounts@example.com");
    fireEvent.click(screen.getByRole("button", { name: "Save provider" }));

    await expect(
      screen.findByText("Saved account-email settings")
    ).resolves.toBeDefined();
    expect(saved).toStrictEqual({
      credentials: { password: "secret", username: "user" },
      from: { email: "accounts@example.com", name: null },
      provider: "smtp",
      smtp: { host: "smtp.example.com", port: 587, security: "starttls" },
    });
  });

  it("edits a saved Amazon SES System Mailer without showing a configuration set field", async () => {
    let saved: unknown;

    const savedSes = {
      from: { email: "accounts@example.com", name: "Example Mail" },
      provider: "ses",
      ses: { region: "eu-west-1" },
      source: "settings",
    } as const;

    answerSettings({ signUp: "invite-only", systemMailer: savedSes });
    server.use(
      http.put(`${SETTINGS}/system-mailer`, async ({ request }) => {
        saved = await request.json();

        return HttpResponse.json({
          signUp: "invite-only",
          systemMailer: {
            ...savedSes,
            from: { email: "accounts@example.com", name: "Renamed" },
          },
          telemetry: TELEMETRY,
        });
      }),
      http.get("*/api/instance/organizations", () => HttpResponse.json([]))
    );
    renderPage();

    await expect(
      screen.findByRole("radio", { name: /^Amazon SES/u })
    ).resolves.toBeDefined();
    expect(screen.queryByLabelText("Configuration set (optional)")).toBeNull();

    type("From name (optional)", "Renamed");
    fireEvent.click(
      within(screen.getByRole("region", { name: "Account emails" })).getByRole(
        "button",
        { name: "Save changes" }
      )
    );

    await expect(
      screen.findByText("Saved account-email settings")
    ).resolves.toBeDefined();
    expect(saved).toStrictEqual({
      from: { email: "accounts@example.com", name: "Renamed" },
      provider: "ses",
      ses: { region: "eu-west-1" },
    });
  });

  it("shows Amazon SES set by environment variables, with nothing to change", async () => {
    answerSettings({
      signUp: "invite-only",
      systemMailer: {
        from: { email: "accounts@example.com", name: "Example Mail" },
        provider: "ses",
        ses: { region: "eu-west-1" },
        source: "environment",
      },
    });
    renderPage();

    await expect(screen.findByText("SYSTEM_MAILER_*")).resolves.toBeDefined();
    const listText = document.querySelector("dl")?.textContent ?? "";

    expect(listText).toContain("ProviderAmazon SES");
    expect(listText).toContain("Region");
    expect(listText).toContain("Access keyConfigured");
    expect(screen.queryByLabelText("Access key ID")).toBeNull();
  });

  it("shows a server set by environment variables, with nothing to change", async () => {
    answerSettings({
      signUp: "invite-only",
      systemMailer: { ...SAVED, source: "environment" },
    });
    renderPage();

    await expect(screen.findByText("SYSTEM_MAILER_*")).resolves.toBeDefined();
    expect(document.querySelector("dl")?.textContent).toContain(
      "Serversmtp.example.com:587EncryptionSTARTTLS"
    );
    expect(screen.queryByLabelText("Host")).toBeNull();
  });

  it("shows all five providers on /instance without Recommended chips or org-only webhook controls", async () => {
    answerSettings({ signUp: "invite-only", systemMailer: null });
    renderPage();

    const section = within(
      await screen.findByRole("region", { name: "Account emails" })
    );

    const radios = [
      section.getByRole("radio", { name: /^Amazon SES/u }),
      section.getByRole("radio", { name: /^Postmark/u }),
      section.getByRole("radio", { name: /^Mailgun/u }),
      section.getByRole("radio", { name: /^SendGrid/u }),
      section.getByRole("radio", { name: /^SMTP server/u }),
    ];

    const ordered = radios.every((radio, index) => {
      if (index === 0) {
        return true;
      }

      const previous = radios[index - 1];

      return (
        previous !== undefined &&
        previous.compareDocumentPosition(radio) ===
          Node.DOCUMENT_POSITION_FOLLOWING
      );
    });

    expect({
      ordered,
      recommended: section.queryByText("Recommended"),
      sandboxNote: section.queryByText("Still in AWS SES sandbox?"),
      webhooks: section.queryByText("Bounces and complaints"),
    }).toStrictEqual({
      ordered: true,
      recommended: null,
      sandboxNote: null,
      webhooks: null,
    });
  });

  it("saves Postmark, Mailgun, and SendGrid system mailers from /instance with clean payloads", async () => {
    const savedPayloads: unknown[] = [];

    answerSettings({ signUp: "invite-only", systemMailer: null });
    server.use(
      http.put(`${SETTINGS}/system-mailer`, async ({ request }) => {
        const body = await request.json();
        savedPayloads.push(body);

        return HttpResponse.json({
          signUp: "invite-only",
          systemMailer: SAVED,
          telemetry: TELEMETRY,
        });
      })
    );
    renderPage();

    const section = within(
      await screen.findByRole("region", { name: "Account emails" })
    );

    fireEvent.click(section.getByRole("radio", { name: /^Postmark/u }));

    const postmarkChecks = {
      messageStream:
        section.getByLabelText<HTMLInputElement>("Message stream ID").value,
      senderHint:
        section.queryByText(
          "Use an address on a sender signature or domain verified in Postmark."
        ) !== null,
      streamBroadcast: section.queryByRole("radio", { name: "Broadcast" }),
      streamType: section.queryByText("Stream type"),
      webhooks: section.queryByText("Bounces and complaints"),
    };

    fireEvent.change(
      section.getByLabelText("Server API token", { selector: "input" }),
      { target: { value: "pm-token-123" } }
    );
    type("From email", "accounts@example.com");
    fireEvent.click(section.getByRole("button", { name: "Save provider" }));

    await screen.findByText("Saved account-email settings");

    cleanup();
    answerSettings({ signUp: "invite-only", systemMailer: null });
    renderPage();

    const mailgunSection = within(
      await screen.findByRole("region", { name: "Account emails" })
    );

    fireEvent.click(mailgunSection.getByRole("radio", { name: /^Mailgun/u }));

    const mailgunChecks = {
      discoveredCopy: mailgunSection.queryByText(
        /Pick a discovered domain above/u
      ),
      senderHint:
        mailgunSection.queryByText(
          "Use an address on your verified Mailgun sending domain."
        ) !== null,
      webhooks: mailgunSection.queryByText("Bounces and complaints"),
    };

    fireEvent.click(mailgunSection.getByRole("radio", { name: "EU" }));
    fireEvent.change(
      mailgunSection.getByLabelText("Mailgun API key", { selector: "input" }),
      { target: { value: "mg-key-456" } }
    );
    type("Sending domain", "mg.example.com");
    type("From email", "accounts@mg.example.com");
    fireEvent.click(
      mailgunSection.getByRole("button", { name: "Save provider" })
    );

    await screen.findByText("Saved account-email settings");

    cleanup();
    answerSettings({ signUp: "invite-only", systemMailer: null });
    renderPage();

    const sendGridSection = within(
      await screen.findByRole("region", { name: "Account emails" })
    );

    fireEvent.click(sendGridSection.getByRole("radio", { name: /^SendGrid/u }));

    const sendGridChecks = {
      senderHint:
        sendGridSection.queryByText(
          "Use an address on a verified sender or authenticated domain in SendGrid."
        ) !== null,
      webhooks: sendGridSection.queryByText("Bounces and complaints"),
    };

    fireEvent.change(
      sendGridSection.getByLabelText("SendGrid API key", { selector: "input" }),
      { target: { value: "SG.key-789" } }
    );
    type("From email", "accounts@example.com");
    fireEvent.click(
      sendGridSection.getByRole("button", { name: "Save provider" })
    );

    await screen.findByText("Saved account-email settings");

    expect({
      mailgunChecks,
      postmarkChecks,
      savedPayloads,
      sendGridChecks,
    }).toStrictEqual({
      mailgunChecks: {
        discoveredCopy: null,
        senderHint: true,
        webhooks: null,
      },
      postmarkChecks: {
        messageStream: "outbound",
        senderHint: true,
        streamBroadcast: null,
        streamType: null,
        webhooks: null,
      },
      savedPayloads: [
        {
          credentials: { serverToken: "pm-token-123" },
          from: { email: "accounts@example.com", name: null },
          postmark: { messageStream: "outbound", streamType: "transactional" },
          provider: "postmark",
        },
        {
          credentials: { apiKey: "mg-key-456" },
          from: { email: "accounts@mg.example.com", name: null },
          mailgun: { domain: "mg.example.com", region: "eu" },
          provider: "mailgun",
        },
        {
          credentials: { apiKey: "SG.key-789" },
          from: { email: "accounts@example.com", name: null },
          provider: "sendgrid",
        },
      ],
      sendGridChecks: {
        senderHint: true,
        webhooks: null,
      },
    });
  });

  it("edits saved Postmark, Mailgun, and SendGrid system mailers keeping credentials and omitting webhook warnings", async () => {
    const savedPayloads: unknown[] = [];

    server.use(
      http.put(`${SETTINGS}/system-mailer`, async ({ request }) => {
        savedPayloads.push(await request.json());

        return HttpResponse.json({
          signUp: "invite-only",
          systemMailer: SAVED,
          telemetry: TELEMETRY,
        });
      })
    );

    answerSettings({
      signUp: "invite-only",
      systemMailer: {
        from: { email: "accounts@example.com", name: "Example Mail" },
        postmark: {
          messageStream: "transactional-custom",
          streamType: "transactional",
        },
        provider: "postmark",
        source: "settings",
      },
    });
    renderPage();

    const postmarkSection = within(
      await screen.findByRole("region", { name: "Account emails" })
    );

    const postmarkInitial = {
      messageStream:
        postmarkSection.getByLabelText<HTMLInputElement>("Message stream ID")
          .value,
      streamType: postmarkSection.queryByText("Stream type"),
      testButton:
        postmarkSection.queryByRole("button", { name: "Send test email" }) !==
        null,
      tokenInput: postmarkSection.queryByLabelText("Server API token", {
        selector: "input",
      }),
      webhooks: postmarkSection.queryByText("Bounces and complaints"),
    };

    type("Message stream ID", "outbound-2");

    const postmarkChanged = {
      enterNewChecked: postmarkSection
        .getByRole("radio", { name: "Enter a new one" })
        .getAttribute("aria-checked"),
      resetWarning: postmarkSection.queryByText(
        "Webhook registration will reset"
      ),
    };

    type("Message stream ID", "transactional-custom");
    fireEvent.click(
      postmarkSection.getByRole("radio", { name: "Keep the saved one" })
    );
    fireEvent.change(postmarkSection.getByLabelText("From name (optional)"), {
      target: { value: "Postmark Renamed" },
    });
    fireEvent.click(
      postmarkSection.getByRole("button", { name: "Save changes" })
    );
    await screen.findByText("Saved account-email settings");

    cleanup();

    answerSettings({
      signUp: "invite-only",
      systemMailer: {
        from: { email: "accounts@mg.example.com", name: "Mailgun Mail" },
        mailgun: { domain: "mg.example.com", region: "us" },
        provider: "mailgun",
        source: "settings",
      },
    });
    renderPage();

    const mailgunSection = within(
      await screen.findByRole("region", { name: "Account emails" })
    );

    const mailgunKeyInput = mailgunSection.queryByLabelText("Mailgun API key", {
      selector: "input",
    });

    type("Sending domain", "mg2.example.com");

    const mailgunChanged = {
      enterNewChecked: mailgunSection
        .getByRole("radio", { name: "Enter a new one" })
        .getAttribute("aria-checked"),
      resetWarning: mailgunSection.queryByText(
        "Webhook registration will reset"
      ),
    };

    type("Sending domain", "mg.example.com");
    fireEvent.click(
      mailgunSection.getByRole("radio", { name: "Keep the saved one" })
    );
    fireEvent.change(mailgunSection.getByLabelText("From name (optional)"), {
      target: { value: "Mailgun Renamed" },
    });
    fireEvent.click(
      mailgunSection.getByRole("button", { name: "Save changes" })
    );
    await screen.findByText("Saved account-email settings");

    cleanup();

    answerSettings({
      signUp: "invite-only",
      systemMailer: {
        from: { email: "accounts@example.com", name: "SendGrid Mail" },
        provider: "sendgrid",
        source: "settings",
      },
    });
    renderPage();

    const sendGridSection = within(
      await screen.findByRole("region", { name: "Account emails" })
    );

    const sendGridKeyInput = sendGridSection.queryByLabelText(
      "SendGrid API key",
      { selector: "input" }
    );

    fireEvent.change(sendGridSection.getByLabelText("From name (optional)"), {
      target: { value: "SendGrid Renamed" },
    });
    fireEvent.click(
      sendGridSection.getByRole("button", { name: "Save changes" })
    );
    await screen.findByText("Saved account-email settings");

    expect({
      mailgunChanged,
      mailgunKeyInput,
      postmarkChanged,
      postmarkInitial,
      savedPayloads,
      sendGridKeyInput,
    }).toStrictEqual({
      mailgunChanged: { enterNewChecked: "true", resetWarning: null },
      mailgunKeyInput: null,
      postmarkChanged: { enterNewChecked: "true", resetWarning: null },
      postmarkInitial: {
        messageStream: "transactional-custom",
        streamType: null,
        testButton: true,
        tokenInput: null,
        webhooks: null,
      },
      savedPayloads: [
        {
          from: { email: "accounts@example.com", name: "Postmark Renamed" },
          postmark: {
            messageStream: "transactional-custom",
            streamType: "transactional",
          },
          provider: "postmark",
        },
        {
          from: { email: "accounts@mg.example.com", name: "Mailgun Renamed" },
          mailgun: { domain: "mg.example.com", region: "us" },
          provider: "mailgun",
        },
        {
          from: { email: "accounts@example.com", name: "SendGrid Renamed" },
          provider: "sendgrid",
        },
      ],
      sendGridKeyInput: null,
    });
  });

  it("shows environment-configured Postmark, Mailgun, and SendGrid system mailers as read-only with readiness rows", async () => {
    answerSettings({
      signUp: "invite-only",
      systemMailer: {
        from: { email: "accounts@example.com", name: "Example Mail" },
        postmark: {
          messageStream: "outbound",
          streamType: "transactional",
        },
        provider: "postmark",
        source: "environment",
      },
    });
    renderPage();

    await screen.findByText("SYSTEM_MAILER_*");

    const postmark = {
      dl: document.querySelector("dl")?.textContent ?? "",
      readiness:
        screen.getByRole("region", { name: "Instance readiness" })
          .textContent ?? "",
      testButton:
        screen.queryByRole("button", { name: "Send test email" }) !== null,
      tokenInput: screen.queryByLabelText("Server API token"),
    };

    cleanup();

    answerSettings({
      signUp: "invite-only",
      systemMailer: {
        from: { email: "accounts@mg.example.com", name: null },
        mailgun: { domain: "mg.example.com", region: "eu" },
        provider: "mailgun",
        source: "environment",
      },
    });
    renderPage();

    await screen.findByText("SYSTEM_MAILER_*");

    const mailgun = {
      dl: document.querySelector("dl")?.textContent ?? "",
      readiness:
        screen.getByRole("region", { name: "Instance readiness" })
          .textContent ?? "",
    };

    cleanup();

    answerSettings({
      signUp: "invite-only",
      systemMailer: {
        from: { email: "accounts@example.com", name: null },
        provider: "sendgrid",
        source: "environment",
      },
    });
    renderPage();

    await screen.findByText("SYSTEM_MAILER_*");

    const sendgrid = {
      dl: document.querySelector("dl")?.textContent ?? "",
      readiness:
        screen.getByRole("region", { name: "Instance readiness" })
          .textContent ?? "",
    };

    expect({
      mailgunDlHas: mailgun.dl.includes(
        "ProviderMailgunRegionEUDomainmg.example.comAPI keyConfigured"
      ),
      mailgunReadinessHas: /Mailgun \(EU, mg\.example\.com\)/u.test(
        mailgun.readiness
      ),
      postmarkDlHas: postmark.dl.includes(
        "ProviderPostmarkMessage streamoutboundStream typeTransactionalServer tokenConfigured"
      ),
      postmarkReadinessHas: /Postmark \(outbound\)/u.test(postmark.readiness),
      postmarkTestButton: postmark.testButton,
      postmarkTokenInput: postmark.tokenInput,
      sendgridDlHas: sendgrid.dl.includes("ProviderSendGridAPI keyConfigured"),
      sendgridReadinessHas: sendgrid.readiness.includes("SendGrid"),
    }).toStrictEqual({
      mailgunDlHas: true,
      mailgunReadinessHas: true,
      postmarkDlHas: true,
      postmarkReadinessHas: true,
      postmarkTestButton: true,
      postmarkTokenInput: null,
      sendgridDlHas: true,
      sendgridReadinessHas: true,
    });
  });

  it("lists organizations and lets an instance admin suspend and unsuspend them", async () => {
    let suspendPayload: unknown;
    let unsuspended = false;

    const activeOrg = {
      createdAt: "2026-12-01T10:00:00.000Z",
      id: "org_01h455vb4pex5vsknk084sn02q",
      name: "Fernhill Coffee",
      postalAddress: null,
      suspendedAt: null,
      suspendedReason: null,
      trackingDomain: "track.fernhillcoffee.com",
    };

    const suspendedOrg = {
      ...activeOrg,
      suspendedAt: "2026-12-04T10:00:00.000Z",
      suspendedReason: "High spam complaint rate",
    };

    answerSettings({ signUp: "invite-only", systemMailer: SAVED });
    server.use(
      http.get("*/api/instance/organizations", () =>
        HttpResponse.json([activeOrg])
      ),
      http.post(
        `*/api/instance/organizations/${activeOrg.id}/suspend`,
        async ({ request }) => {
          suspendPayload = await request.json();

          return HttpResponse.json(suspendedOrg);
        }
      ),
      http.post(
        `*/api/instance/organizations/${activeOrg.id}/unsuspend`,
        () => {
          unsuspended = true;

          return HttpResponse.json(activeOrg);
        }
      )
    );

    renderPage();

    await expect(screen.findByText("Fernhill Coffee")).resolves.toBeDefined();

    fireEvent.click(
      screen.getByRole("button", { name: "Suspend Fernhill Coffee" })
    );
    fireEvent.change(await screen.findByLabelText("Suspension reason"), {
      target: { value: "High spam complaint rate" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Suspend organization" })
    );

    await screen.findByText("Suspended");
    expect(suspendPayload).toStrictEqual({
      reason: "High spam complaint rate",
    });

    fireEvent.click(
      screen.getByRole("button", { name: "Unsuspend Fernhill Coffee" })
    );
    await screen.findByRole("button", { name: "Suspend Fernhill Coffee" });
    expect(unsuspended).toBeTruthy();
    expect(screen.queryByText("Suspended")).toBeNull();
  });

  it("shows an error when saving who can sign up fails", async () => {
    answerSettings({ signUp: "invite-only", systemMailer: SAVED });
    server.use(http.put(`${SETTINGS}/sign-up`, () => HttpResponse.error()));
    renderPage();

    const section = within(
      await screen.findByRole("region", { name: "Who can sign up" })
    );

    fireEvent.click(section.getByRole("radio", { name: /^Anyone/u }));
    fireEvent.click(section.getByRole("button", { name: "Save changes" }));

    await expect(section.findByRole("alert")).resolves.toHaveProperty(
      "textContent",
      "Mailquilt couldn’t save who can sign up. Check your connection, then try again."
    );
  });

  it.each([
    [
      "environment variables now set the server on the host",
      () =>
        HttpResponse.json(
          { _tag: "SystemMailerFromEnvironment" },
          { status: 409 }
        ),
      "Environment variables on the server now set this. Reload the page to see them.",
    ],
    [
      "the server can't be reached",
      () => HttpResponse.error(),
      "Mailquilt couldn’t save the account-email provider. Check your connection, then try again.",
    ],
  ])(
    "shows an error when saving the account-email server fails because %s",
    async (_, fail, message) => {
      answerSettings({ signUp: "invite-only", systemMailer: SAVED });
      server.use(http.put(`${SETTINGS}/system-mailer`, fail));
      renderPage();

      const section = within(
        await screen.findByRole("region", { name: "Account emails" })
      );

      fireEvent.click(section.getByRole("button", { name: "Save changes" }));

      await expect(section.findByRole("alert")).resolves.toHaveProperty(
        "textContent",
        message
      );
    }
  );

  it("keeps focus off document.body when saving the account-email server remounts the form", async () => {
    answerSettings({ signUp: "invite-only", systemMailer: SAVED });
    server.use(
      http.put(`${SETTINGS}/system-mailer`, () =>
        HttpResponse.json({
          signUp: "invite-only",
          systemMailer: SAVED,
          telemetry: TELEMETRY,
        })
      )
    );
    renderPage();

    const section = within(
      await screen.findByRole("region", { name: "Account emails" })
    );

    const submit = section.getByRole("button", { name: "Save changes" });

    submit.focus();
    fireEvent.click(submit);

    await expect(
      screen.findByText("Saved account-email settings")
    ).resolves.toBeDefined();
    await expect
      .poll(() => document.activeElement)
      .toBe(section.getByRole("button", { name: "Save changes" }));
  });

  it("maps RateLimited errors via matchApiError across instance mutations", async () => {
    const activeOrg = {
      createdAt: "2026-12-01T10:00:00.000Z",
      id: "org_01h455vb4pex5vsknk084sn02q",
      name: "Fernhill Coffee",
      postalAddress: null,
      suspendedAt: "2026-12-04T10:00:00.000Z",
      suspendedReason: "High spam complaint rate",
      trackingDomain: null,
    };

    answerSettings({ signUp: "invite-only", systemMailer: SAVED });
    server.use(
      http.get("*/api/instance/organizations", () =>
        HttpResponse.json([activeOrg])
      ),
      http.put(`${SETTINGS}/sign-up`, () =>
        HttpResponse.json(
          { _tag: "RateLimited", retryAfterSeconds: 30 },
          { status: 429 }
        )
      ),
      http.post(`*/api/instance/organizations/${activeOrg.id}/unsuspend`, () =>
        HttpResponse.json({ _tag: "OrganizationNotFound" }, { status: 404 })
      )
    );
    renderPage();

    const signUpSection = within(
      await screen.findByRole("region", { name: "Who can sign up" })
    );

    fireEvent.click(signUpSection.getByRole("radio", { name: /^Anyone/u }));
    fireEvent.click(
      signUpSection.getByRole("button", { name: "Save changes" })
    );

    await expect(signUpSection.findByRole("alert")).resolves.toHaveProperty(
      "textContent",
      "Too many requests. Wait 30 seconds and try again."
    );

    fireEvent.click(
      screen.getByRole("button", { name: "Unsuspend Fernhill Coffee" })
    );

    await expect(
      screen.findByText(
        "That organization no longer exists. Refresh to see the current list."
      )
    ).resolves.toBeDefined();
  });

  it("keeps System Mailer save pending when switching providers mid-flight", async () => {
    const saveStarted = Deferred.makeUnsafe<boolean>();
    const releaseSave = Deferred.makeUnsafe<boolean>();
    let putCount = 0;

    try {
      answerSettings({ signUp: "invite-only", systemMailer: SAVED });
      server.use(
        http.put(`${SETTINGS}/system-mailer`, async () => {
          putCount += 1;
          Deferred.doneUnsafe(saveStarted, Effect.succeed(true));
          await Effect.runPromise(Deferred.await(releaseSave));

          return HttpResponse.json({
            signUp: "invite-only",
            systemMailer: SAVED,
            telemetry: TELEMETRY,
          });
        })
      );
      renderPage();

      const section = within(
        await screen.findByRole("region", { name: "Account emails" })
      );

      const submit = section.getByRole("button", { name: "Save changes" });

      fireEvent.click(submit);
      await Effect.runPromise(Deferred.await(saveStarted));

      await expect.poll(() => submit.getAttribute("aria-busy")).toBe("true");

      fireEvent.click(section.getByRole("radio", { name: /^Amazon SES/u }));

      expect(submit.getAttribute("aria-busy")).toBe("true");
      expect(putCount).toBe(1);

      Deferred.doneUnsafe(releaseSave, Effect.succeed(true));

      await expect(
        screen.findByText("Saved account-email settings")
      ).resolves.toBeDefined();
    } finally {
      Deferred.doneUnsafe(releaseSave, Effect.succeed(true));
    }
  });

  it("saves anonymous usage telemetry immediately on toggle, ignores clicks while saving, and shows a toast", async () => {
    let saves = 0;
    let saved: unknown;

    const { promise: answered, resolve: answer } =
      Promise.withResolvers<undefined>();

    answerSettings({ signUp: "invite-only", systemMailer: SAVED });
    server.use(
      http.put(`${SETTINGS}/telemetry`, async ({ request }) => {
        saves += 1;
        saved = await request.json();
        await answered;

        return HttpResponse.json({
          signUp: "invite-only",
          systemMailer: SAVED,
          telemetry: { enabled: false, source: "settings" },
        });
      })
    );
    renderPage();

    const section = within(
      await screen.findByRole("region", { name: "Usage telemetry" })
    );

    const toggle = section.getByRole("switch", {
      name: "Send anonymous usage telemetry",
    });

    expect(toggle.getAttribute("aria-checked")).toBe("true");
    fireEvent.click(toggle);
    await expect.poll(() => saves).toBe(1);

    fireEvent.click(toggle);
    answer(undefined);

    await expect(
      screen.findByText("Usage telemetry turned off")
    ).resolves.toBeDefined();
    expect({
      checked: toggle.getAttribute("aria-checked"),
      saved,
      saves,
    }).toStrictEqual({
      checked: "false",
      saved: { enabled: false },
      saves: 1,
    });
  });

  it("shows telemetry disabled by environment variables as read-only", async () => {
    answerSettings({
      signUp: "invite-only",
      systemMailer: SAVED,
      telemetry: { enabled: false, source: "environment" },
    });
    renderPage();

    const section = within(
      await screen.findByRole("region", { name: "Usage telemetry" })
    );

    expect(section.getByText("Disabled")).toBeDefined();
    expect(section.getByText("DISABLE_TELEMETRY")).toBeDefined();
    expect(section.getByText("DO_NOT_TRACK")).toBeDefined();
    expect(section.queryByRole("switch")).toBeNull();
  });

  it("reverts the switch and shows an error when toggling usage telemetry fails", async () => {
    answerSettings({ signUp: "invite-only", systemMailer: SAVED });
    server.use(
      http.put(`${SETTINGS}/telemetry`, () =>
        HttpResponse.json(
          { _tag: "TelemetryDisabledByEnvironment" },
          { status: 409 }
        )
      )
    );
    renderPage();

    const section = within(
      await screen.findByRole("region", { name: "Usage telemetry" })
    );

    const toggle = section.getByRole("switch", {
      name: "Send anonymous usage telemetry",
    });

    fireEvent.click(toggle);

    await expect(section.findByRole("alert")).resolves.toHaveProperty(
      "textContent",
      "Environment variables on the server now disable telemetry. Reload the page to see them."
    );
    expect(toggle.getAttribute("aria-checked")).toBe("true");
  });

  it("shows a validation summary for Account emails when fields are incomplete", async () => {
    answerSettings({ signUp: "invite-only", systemMailer: null });
    renderPage();

    const section = within(
      await screen.findByRole("region", { name: "Account emails" })
    );

    fireEvent.click(section.getByRole("button", { name: "Save provider" }));

    await expect(
      section.findByText(/Fix \d+ fields? to save provider\./u)
    ).resolves.toBeDefined();
  });

  it("warns when open sign-up is selected or active without Account emails, still saves open sign-up, and clears the warning and syncs instance status once configured", async () => {
    let savedSignUp: unknown;

    answerSettings({ signUp: "invite-only", systemMailer: null });
    server.use(
      http.put(`${SETTINGS}/sign-up`, async ({ request }) => {
        savedSignUp = await request.json();

        return HttpResponse.json({
          signUp: "open",
          systemMailer: null,
          telemetry: TELEMETRY,
        });
      }),
      http.put(`${SETTINGS}/system-mailer`, () =>
        HttpResponse.json({
          signUp: "open",
          systemMailer: SAVED,
          telemetry: TELEMETRY,
        })
      )
    );
    const queryClient = renderPage();

    const signUpSection = within(
      await screen.findByRole("region", { name: "Who can sign up" })
    );

    const signUpRegion = screen.getByRole("region", {
      name: "Who can sign up",
    });

    await expect
      .poll(() =>
        queryClient.getQueryData<{ readonly magicLinkEnabled: boolean }>([
          "instance",
        ])
      )
      .toMatchObject({ magicLinkEnabled: false });

    expect({
      initialOutputMounted: signUpRegion.querySelector("output") !== null,
      initialWarning: signUpSection.queryByText(
        "Account emails aren’t configured yet."
      ),
    }).toStrictEqual({
      initialOutputMounted: true,
      initialWarning: null,
    });

    fireEvent.click(signUpSection.getByRole("radio", { name: /^Anyone/u }));

    expect({
      description: signUpSection.queryByText(
        "People who sign up can’t verify their email address until Account emails is configured below."
      ),
      title: signUpSection.queryByText("Account emails aren’t configured yet."),
    }).toStrictEqual({
      description: expect.anything(),
      title: expect.anything(),
    });

    fireEvent.click(
      signUpSection.getByRole("button", { name: "Save changes" })
    );

    await screen.findByText("Saved who can sign up");

    type("Host", "smtp.example.com");
    type("Username", "user");
    type("Password", "secret");
    type("From email", "accounts@example.com");
    fireEvent.click(screen.getByRole("button", { name: "Save provider" }));

    await screen.findByText("Saved account-email settings");

    const afterSaveWarning = signUpSection.queryByText(
      "Account emails aren’t configured yet."
    );

    const afterSaveOutputMounted =
      signUpRegion.querySelector("output") !== null;

    const cachedStatusAfterSave = queryClient.getQueryData<{
      readonly magicLinkEnabled: boolean;
      readonly signUp: string;
    }>(["instance"]);

    cleanup();
    answerSettings({ signUp: "open", systemMailer: null });
    renderPage();

    const activeOpenSection = within(
      await screen.findByRole("region", { name: "Who can sign up" })
    );

    const activeOpenWarning = activeOpenSection.queryByText(
      "Account emails aren’t configured yet."
    );

    cleanup();
    answerSettings({
      signUp: "open",
      systemMailer: { ...SAVED, source: "environment" },
    });
    renderPage();

    const envMailerSection = within(
      await screen.findByRole("region", { name: "Who can sign up" })
    );

    expect({
      activeOpenWarning: activeOpenWarning !== null,
      afterSaveOutputMounted,
      afterSaveWarning,
      cachedMagicLinkEnabled: cachedStatusAfterSave?.magicLinkEnabled,
      cachedSignUp: cachedStatusAfterSave?.signUp,
      envMailerWarning: envMailerSection.queryByText(
        "Account emails aren’t configured yet."
      ),
      savedSignUp,
    }).toStrictEqual({
      activeOpenWarning: true,
      afterSaveOutputMounted: true,
      afterSaveWarning: null,
      cachedMagicLinkEnabled: true,
      cachedSignUp: "open",
      envMailerWarning: null,
      savedSignUp: { signUp: "open" },
    });
  });

  it("warns that invitations, password resets, and sign-up confirmations require Account emails when unconfigured", async () => {
    answerSettings({ signUp: "invite-only", systemMailer: null });
    renderPage();

    const section = within(
      await screen.findByRole("region", { name: "Account emails" })
    );

    expect(
      section.getByText(
        "Team invitations, password resets, and sign-up confirmations can’t be sent until you configure a provider."
      )
    ).toBeDefined();
    expect(
      section.queryByRole("button", { name: "Send test email" })
    ).toBeNull();
  });

  it("sends a test email for saved and environment-configured Account emails", async () => {
    const sentTo: unknown[] = [];
    answerSettings({
      signUp: "invite-only",
      systemMailer: { ...SAVED, source: "environment" },
    });
    server.use(
      http.post(`${SETTINGS}/system-mailer/test`, async ({ request }) => {
        sentTo.push(await request.json());

        return HttpResponse.json({ messageId: "msg_sys_123" });
      })
    );
    renderPage();

    const section = within(
      await screen.findByRole("region", { name: "Account emails" })
    );

    fireEvent.click(section.getByRole("button", { name: "Send test email" }));

    const dialog = await screen.findByRole("dialog", {
      name: "Send a test email",
    });

    fireEvent.change(within(dialog).getByLabelText("Send to"), {
      target: { value: "admin@example.com" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Send" }));

    await expect(
      within(dialog).findByText("Account-email provider accepted the email")
    ).resolves.toBeDefined();
    expect(sentTo).toStrictEqual([{ to: "admin@example.com" }]);
  });

  it("re-focuses the outcome box on repeated test email sends", async () => {
    let attempts = 0;
    answerSettings({
      signUp: "invite-only",
      systemMailer: { ...SAVED, source: "environment" },
    });
    server.use(
      http.post(`${SETTINGS}/system-mailer/test`, () => {
        attempts += 1;

        return HttpResponse.json({ messageId: `msg_sys_${attempts}` });
      })
    );
    renderPage();

    const section = within(
      await screen.findByRole("region", { name: "Account emails" })
    );

    fireEvent.click(section.getByRole("button", { name: "Send test email" }));

    const dialog = await screen.findByRole("dialog", {
      name: "Send a test email",
    });

    fireEvent.change(within(dialog).getByLabelText("Send to"), {
      target: { value: "admin@example.com" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Send" }));

    await within(dialog).findByText(
      "Account-email provider accepted the email"
    );

    const firstOutcome =
      within(dialog).getByRole("status").parentElement?.parentElement;

    const sendAgain = within(dialog).getByRole("button", {
      name: "Send again",
    });

    sendAgain.focus();
    fireEvent.click(sendAgain);

    await expect.poll(() => attempts).toBe(2);
    await expect
      .poll(() => {
        const active = document.activeElement;

        return (
          active !== null &&
          active !== firstOutcome &&
          active.textContent?.includes(
            "Account-email provider accepted the email"
          ) === true
        );
      })
      .toBeTruthy();
  });

  it("searches, filters by status, and paginates organizations", async () => {
    const orgs = Array.from({ length: 6 }, (_, index) => ({
      createdAt: "2026-12-01T00:00:00.000Z",
      id: `org_01h455vb4pex5vsknk084sn02${index}`,
      name: index === 5 ? "Zephyr Suspended" : `Org ${index + 1}`,
      postalAddress: null,
      suspendedAt: index === 5 ? "2026-12-05T00:00:00.000Z" : null,
      suspendedReason: index === 5 ? "Abuse review" : null,
      trackingDomain: null,
    }));

    answerSettings({ signUp: "invite-only", systemMailer: SAVED });
    server.use(
      http.get("*/api/instance/organizations", () => HttpResponse.json(orgs))
    );

    renderPage();

    const section = within(
      await screen.findByRole("region", { name: "Organizations 6" })
    );

    expect({
      firstPageHasOrg1: section.queryByText("Org 1") !== null,
      firstPageHasZephyr: section.queryByText("Zephyr Suspended") !== null,
    }).toStrictEqual({
      firstPageHasOrg1: true,
      firstPageHasZephyr: false,
    });

    fireEvent.click(
      section.getByRole("button", { name: "Next organizations page" })
    );
    expect(section.getByText("Zephyr Suspended")).toBeDefined();

    fireEvent.change(section.getByLabelText("Search organizations"), {
      target: { value: "Abuse review" },
    });
    expect({
      countText: section.getByText("1–1 of 1 organization").textContent,
      hasMatch: section.queryByText("Zephyr Suspended") !== null,
    }).toStrictEqual({
      countText: "1–1 of 1 organization",
      hasMatch: true,
    });

    fireEvent.change(section.getByLabelText("Search organizations"), {
      target: { value: "no-such-org" },
    });
    expect(
      section.getByText("No organizations match your search or status filter.")
    ).toBeDefined();
    fireEvent.click(section.getByRole("button", { name: "Clear filters" }));
    expect(section.getByText("Org 1")).toBeDefined();
  });

  it("shows the self-hosted post-setup exit card with Continue to Home when no organizations exist yet", async () => {
    answerSettings({ signUp: "invite-only", systemMailer: null });
    server.use(http.get("*/api/organizations", () => HttpResponse.json([])));

    renderWithOrganizations(<InstanceSettingsPage />, {
      initialEntries: ["/instance"],
    });

    const cardHeading = await screen.findByRole("heading", {
      name: "Your admin account is ready",
    });

    expect(cardHeading).toBeDefined();
    expect(
      screen.getByText(
        "Running solo? Head straight to Home to name your organization. Configure Account emails below whenever you want password resets, campaign pause alerts, or team invitations."
      )
    ).toBeDefined();
    expect(
      screen
        .getByRole("link", { name: "Continue to Home" })
        .getAttribute("href")
    ).toBe("/");
    expect(
      screen.getByRole("heading", { name: "Account emails" })
    ).toBeDefined();
  });

  it("keeps Who can sign up Save changes secondary and disabled until changed", async () => {
    answerSettings({ signUp: "invite-only", systemMailer: null });
    renderPage();

    const section = within(
      await screen.findByRole("region", { name: "Who can sign up" })
    );

    const save = section.getByRole("button", { name: "Save changes" });

    const buttonState = () => ({
      disabled: save.hasAttribute("disabled"),
      primary: (save.getAttribute("style") ?? "").includes(
        "--color-kumo-brand"
      ),
    });

    expect(buttonState()).toStrictEqual({ disabled: true, primary: false });

    fireEvent.click(section.getByRole("radio", { name: /^Anyone/u }));
    expect(buttonState()).toStrictEqual({ disabled: false, primary: true });

    fireEvent.click(section.getByRole("radio", { name: /^Invite only/u }));
    expect(buttonState()).toStrictEqual({ disabled: true, primary: false });
  });

  it("shows Instance readiness rows on self-hosted installs for unconfigured, SES, and SMTP states, and hides on hosted", async () => {
    answerSettings({ signUp: "invite-only", systemMailer: null });
    renderPage();

    const unconfigured = within(
      await screen.findByRole("region", { name: "Instance readiness" })
    );

    const unconfiguredSnapshot = {
      accountDetail:
        unconfigured.queryByText(
          "Not configured. Configure a provider above for password resets, campaign pause alerts, and team invitations."
        ) !== null,
      notSet: unconfigured.queryByText("Not set") !== null,
      optional: unconfigured.queryByText("Optional") !== null,
      reminder: unconfigured.queryByText("Reminder") !== null,
    };

    cleanup();

    server.use(
      http.get("*/api/instance", () =>
        HttpResponse.json({
          hosted: false,
          imageUploadsEnabled: true,
          magicLinkEnabled: true,
          publicPagesOrigin: null,
          setUp: true,
          signUp: "invite-only",
          socialProviders: { github: false, google: false },
          telemetryEnvDisabled: false,
          trackingCnameTarget: null,
          turnstileSiteKey: null,
        })
      )
    );
    answerSettings({
      signUp: "invite-only",
      systemMailer: {
        from: { email: "accounts@example.com", name: "Mailquilt" },
        provider: "ses",
        ses: { region: "us-east-1" },
        source: "settings",
      },
    });
    renderPage();

    const sesReady = within(
      await screen.findByRole("region", { name: "Instance readiness" })
    );

    const sesSnapshot = {
      enabled: sesReady.queryByText("Enabled") !== null,
      ready: sesReady.queryByText("Ready") !== null,
      region: sesReady.queryByText(/Amazon SES \(us-east-1\)/u) !== null,
    };

    cleanup();

    answerSettings({
      signUp: "invite-only",
      systemMailer: SAVED,
    });
    renderPage();

    const smtpReadySection = await screen.findByRole("region", {
      name: "Instance readiness",
    });

    const smtpHasHost = /SMTP \(smtp\.example\.com\)/u.test(
      smtpReadySection.textContent ?? ""
    );

    cleanup();

    server.use(
      http.get("*/api/instance", () =>
        HttpResponse.json({
          hosted: true,
          imageUploadsEnabled: true,
          magicLinkEnabled: true,
          publicPagesOrigin: "https://mail.mailquilt.app",
          setUp: true,
          signUp: "open",
          socialProviders: { github: true, google: true },
          telemetryEnvDisabled: false,
          trackingCnameTarget: "track.mailquilt.app",
          turnstileSiteKey: null,
        })
      ),
      http.get("*/api/instance/billing-accounts", () => HttpResponse.json([]))
    );
    answerSettings({ signUp: "open", systemMailer: SAVED });
    renderPage();

    await screen.findByRole("region", { name: "Usage telemetry" });

    expect({
      hostedHasReadiness:
        screen.queryByRole("region", { name: "Instance readiness" }) !== null,
      sesSnapshot,
      smtpHasHost,
      unconfiguredSnapshot,
    }).toStrictEqual({
      hostedHasReadiness: false,
      sesSnapshot: { enabled: true, ready: true, region: true },
      smtpHasHost: true,
      unconfiguredSnapshot: {
        accountDetail: true,
        notSet: true,
        optional: true,
        reminder: true,
      },
    });
  });

  it("sets aria-busy via transitioning on the usage telemetry switch while saving", async () => {
    const pending = Promise.withResolvers<Response>();

    answerSettings({
      signUp: "open",
      systemMailer: SAVED,
      telemetry: { ...TELEMETRY, enabled: false },
    });
    server.use(
      http.put("*/api/instance/settings/telemetry", () => pending.promise)
    );
    renderPage();

    const toggle = await screen.findByRole("switch", {
      name: "Send anonymous usage telemetry",
    });

    fireEvent.click(toggle);

    await expect.poll(() => toggle.getAttribute("aria-busy")).toBe("true");
    pending.resolve(
      HttpResponse.json({
        signUp: "open",
        systemMailer: SAVED,
        telemetry: { ...TELEMETRY, enabled: true },
      })
    );
    await expect.poll(() => toggle.getAttribute("aria-busy")).toBeNull();
  });
});
