import { Buffer } from "node:buffer";

import { expect, test } from "@playwright/test";
import type { APIRequestContext, Page } from "@playwright/test";

const MAILPIT_URL = process.env.MAILPIT_URL ?? "http://localhost:8325";

const MAILPIT_SMTP_HOST = process.env.MAILPIT_SMTP_HOST ?? "mailpit";

const MAILPIT_SMTP_PORT = process.env.MAILPIT_SMTP_PORT ?? "1025";

const ADMIN = {
  email: "grace@acme.example",
  name: "Grace",
  password: "a long smoke-test password",
};

const WEEKLY_LIST = "Weekly news";

const ONBOARDING_LIST = "Onboarding";

const VIP_SEGMENT = "VIP subscribers";

const CAMPAIGN_SUBJECT = "VIP weekly dispatch";

const WELCOME_AUTOMATION_NAME = "Welcome automation";

const WELCOME_SUBJECT = "Welcome to Acme";

const GETTING_STARTED_URL = "https://acme.example/getting-started";

const CLICK_FOLLOWUP_AUTOMATION_NAME = "Click follow-up";

const CLICK_FOLLOWUP_SUBJECT = "Thanks for clicking";

const TRANSACTIONAL_TEMPLATE_NAME = "Verification code";

const CONTACTS = {
  ada: "ada@example.com",
  alan: "alan@example.com",
  bounced: "bounced@example.com",
  complained: "complained@example.com",
  hedy: "hedy@example.com",
  optedOut: "optedout@example.com",
} as const;

const KIT_EXPORT_CSV = [
  "email,first_name,status,tags",
  `${CONTACTS.ada},Ada,active,"vip, launch"`,
  `${CONTACTS.alan},Alan,active,general`,
  `${CONTACTS.optedOut},Opted,unsubscribed,vip`,
  `${CONTACTS.bounced},Bounced,bounced,vip`,
  `${CONTACTS.complained},Complained,complained,vip`,
].join("\n");

const TRACKED_CLICK_LINK_PATTERN =
  /href="(?<url>https?:\/\/[^"]+\/t\/c\?token=[^"]+)"/u;

const MAILPIT_POLL_TIMEOUT_MS = 30_000;

interface MailpitSearchSummary {
  readonly ID: string;
  readonly Subject: string;
}

interface MailpitSearchResponse {
  readonly messages?: readonly MailpitSearchSummary[];
}

interface MailpitMessageResponse {
  readonly HTML?: string;
  readonly Subject?: string;
}

interface IdAndName {
  readonly id: string;
  readonly name: string;
}

interface ContactRecord {
  readonly email: string;
  readonly id: string;
  readonly optedOutAt: string | null;
  readonly suppression: { readonly reason: string } | null;
  readonly tags: readonly IdAndName[];
}

interface ContactsPageResponse {
  readonly contacts: readonly ContactRecord[];
}

interface SuppressionRecord {
  readonly email: string;
  readonly reason: string;
}

interface SuppressionsPageResponse {
  readonly suppressions: readonly SuppressionRecord[];
}

interface AutomationRunRecord {
  readonly contactEmail: string;
  readonly id: string;
  readonly status: string;
}

interface AutomationRunsResponse {
  readonly runs: readonly AutomationRunRecord[];
}

interface AutomationRunStepRecord {
  readonly status: string;
  readonly stepId: string;
}

interface CreatedApiKeyResponse {
  readonly token: string;
}

interface CreatedTemplateResponse {
  readonly id: string;
}

interface TransactionalAcceptedResponse {
  readonly id: string;
  readonly status: string;
}

interface TransactionalMessageResponse {
  readonly id: string;
  readonly status: string;
}

interface ApiErrorResponse {
  readonly _tag?: string;
  readonly reason?: string;
}

const mailpitQueryUrl = (query: string) =>
  `${MAILPIT_URL}/api/v1/search?query=${encodeURIComponent(query)}`;

const fetchMailpitMessages = async (
  request: APIRequestContext,
  query: string
) => {
  const response = await request.get(mailpitQueryUrl(query));
  expect(response.ok()).toBe(true);
  const body: MailpitSearchResponse = await response.json();

  return body.messages ?? [];
};

const waitForMailpitMessage = async (
  request: APIRequestContext,
  to: string,
  subject: string
) => {
  let matched: MailpitSearchSummary | undefined;

  await expect
    .poll(
      async () => {
        const messages = await fetchMailpitMessages(
          request,
          `to:"${to}" subject:"${subject}"`
        );

        matched = messages.find((message) => message.Subject === subject);

        return matched?.ID ?? null;
      },
      { timeout: MAILPIT_POLL_TIMEOUT_MS }
    )
    .not.toBeNull();

  if (matched === undefined) {
    throw new Error(`Expected Mailpit message "${subject}" for ${to}.`);
  }

  return matched;
};

const fetchMailpitMessageHtml = async (
  request: APIRequestContext,
  messageId: string
) => {
  const response = await request.get(
    `${MAILPIT_URL}/api/v1/message/${encodeURIComponent(messageId)}`
  );

  expect(response.ok()).toBe(true);
  const body: MailpitMessageResponse = await response.json();

  return body.HTML ?? "";
};

const setUpInstall = async (page: Page) => {
  await page.goto("/");
  await page.getByLabel("Your name").fill(ADMIN.name);
  await page.getByLabel("Email").fill(ADMIN.email);
  await page.getByLabel("Password", { exact: true }).fill(ADMIN.password);
  await page.getByRole("button", { name: "Create admin account" }).click();
  await expect(page).toHaveURL(/\/instance$/u);
};

const createOrganization = async (page: Page) => {
  await page.goto("/");
  await page.getByLabel("Organization name").fill("Acme");
  await page.getByRole("button", { name: "Create organization" }).click();
  await expect(page.getByText("Acme is ready")).toBeVisible();
};

const addPostalAddress = async (page: Page) => {
  await page.goto("/settings");
  await page
    .getByRole("textbox", { name: "Postal address" })
    .fill("1 Smoke Test Lane\nTestville");
  await page
    .getByRole("region", { name: "Postal address" })
    .getByRole("button", { name: "Save changes" })
    .click();
  await expect(page.getByText("Saved the postal address")).toBeVisible();
};

const connectMailpit = async (page: Page) => {
  await page.goto("/providers/new");
  await page.getByRole("radio", { name: /^SMTP server/u }).check();
  await page.getByLabel("Name", { exact: true }).fill("Mailpit");
  await page.getByLabel("Host", { exact: true }).fill(MAILPIT_SMTP_HOST);
  await page.getByLabel("Port", { exact: true }).fill(MAILPIT_SMTP_PORT);
  await page.getByRole("radio", { name: "None" }).check();
  await page
    .getByRole("checkbox", { name: "This server doesn’t need a sign-in" })
    .check();
  await page
    .getByLabel("From email", { exact: true })
    .fill("news@acme.example");
  await page.getByRole("button", { name: "Connect" }).click();
  await page
    .getByRole("dialog", { name: "Send a test email" })
    .getByRole("button", { name: "Cancel" })
    .click();
};

// WARNING: acme.example has no real DNS; its records come from DEV_DNS_RECORDS in e2e/smoke.env, which the selector must match.
const addSendingDomain = async (page: Page) => {
  await page.goto("/domains/new");
  await page
    .getByRole("textbox", { exact: true, name: "Domain" })
    .fill("acme.example");
  await page.getByLabel("Selector 1").fill("mailquilt");
  await page.getByRole("button", { name: "Add domain" }).click();
  await expect(page.getByText("Ready", { exact: true })).toBeVisible();
};

const createList = async (page: Page, name: string) => {
  await page.goto("/lists");
  await page.getByRole("button", { name: "New list" }).first().click();
  await page.getByLabel("List name").fill(name);
  await page.getByRole("button", { name: "Create list" }).click();
  await expect(page.getByRole("cell", { exact: true, name })).toBeVisible();
};

const importKitSwitcherExport = async (page: Page) => {
  await page.goto("/contacts/import");
  await page.getByRole("button", { name: /^Kit\b/u }).click();
  await page.getByLabel("Import file").setInputFiles({
    buffer: Buffer.from(KIT_EXPORT_CSV, "utf-8"),
    mimeType: "text/csv",
    name: "kit-subscribers.csv",
  });

  await expect(
    page.getByRole("heading", { name: "Kit status & consent mapping" })
  ).toBeVisible();

  await page
    .getByRole("switch", {
      name: "Also mark unsubscribed rows as organization-wide opt-out",
    })
    .click();

  await page
    .getByRole("option", { name: new RegExp(`^${WEEKLY_LIST}\\b`, "u") })
    .click();
  await page.getByRole("button", { name: "Start import (5 rows)" }).click();

  await expect(
    page.getByRole("heading", { level: 1, name: "Kit import complete" })
  ).toBeVisible({ timeout: 30_000 });
};

const buildVipSegment = async (page: Page) => {
  await page.goto("/segments/new");
  await page.getByLabel("Name", { exact: true }).fill(VIP_SEGMENT);

  await page.getByRole("button", { name: /^Attribute /u }).click();
  await page.getByRole("option", { exact: true, name: "Tag" }).click();

  await page.getByRole("button", { name: /^Tag /u }).click();
  await page.getByRole("option", { name: /^vip\b/u }).click();

  await expect(page.getByText(CONTACTS.ada)).toBeVisible();
  await expect(
    page.getByText(
      "1 emailable (subscribed to at least one list; excludes suppressed and opted-out)"
    )
  ).toBeVisible();

  await page.getByRole("button", { name: "Save segment" }).click();
  await expect(page).toHaveURL(/\/segments\/seg_/u);
};

const sendVipSegmentCampaign = async (page: Page) => {
  await page.goto("/campaigns/new");
  await page.getByRole("button", { name: "Add list or segment" }).click();
  await page
    .getByRole("option", { name: new RegExp(`^${VIP_SEGMENT}\\b`, "u") })
    .click();
  await page.getByRole("button", { name: "Add list or segment" }).click();

  await page.getByLabel("Subject", { exact: true }).fill(CAMPAIGN_SUBJECT);
  await page
    .getByLabel("Content", { exact: true })
    .fill(
      "<h1>VIP weekly dispatch</h1><p>Exclusive update for subscribed VIP contacts.</p>"
    );
  await page.getByRole("button", { name: "Save draft" }).click();

  await page.getByRole("button", { name: "Send now" }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Send now" })
    .click();

  await expect(page.getByText(/^Sent$/u)).toBeVisible({ timeout: 30_000 });
};

const configureAndPublishSendAutomation = async (
  page: Page,
  options: {
    readonly html: string;
    readonly name: string;
    readonly subject: string;
    readonly trackClicks: boolean;
  }
) => {
  await page.getByRole("button", { name: "Add step" }).click();
  await page
    .getByRole("menuitem", { name: /Send email/u })
    .first()
    .click();

  const inspector = page.getByRole("complementary", {
    name: "Send email step inspector",
  });

  await inspector.getByLabel("Subject", { exact: true }).fill(options.subject);
  await inspector
    .getByLabel("From address", { exact: true })
    .fill("news@acme.example");

  if (options.trackClicks) {
    await inspector.getByRole("switch", { name: "Track link clicks" }).click();
  }

  await inspector.getByRole("button", { name: "Edit email" }).click();

  const editorDialog = page.getByRole("dialog", { name: "Edit email content" });

  await editorDialog.getByLabel("Email HTML").fill(options.html);
  await editorDialog.getByRole("button", { name: "Apply content" }).click();
  await expect(editorDialog).toBeHidden();

  await page.getByRole("button", { name: "Save draft" }).click();
  await expect(page.getByText("Saved automation draft")).toBeVisible();

  await page.getByRole("button", { name: "Publish" }).click();
  await expect(page.getByText(`Published ${options.name} v1`)).toBeVisible();

  const urlParts = new URL(page.url()).pathname.split("/");
  const automationId = urlParts.at(-1);

  if (automationId === undefined || !automationId.startsWith("aut_")) {
    throw new Error(`Expected automation ID in URL, got ${page.url()}`);
  }

  return automationId;
};

const createWelcomeAutomation = async (page: Page) => {
  await page.goto("/automations");
  await page.getByRole("button", { name: "New automation" }).first().click();

  const dialog = page.getByRole("dialog", { name: "New automation" });

  await dialog.getByLabel("Automation name").fill(WELCOME_AUTOMATION_NAME);
  await dialog.getByRole("button", { name: /^List /u }).click();
  await page
    .getByRole("option", { exact: true, name: ONBOARDING_LIST })
    .click();
  await dialog.getByRole("button", { name: "Create automation" }).click();
  await expect(page).toHaveURL(/\/automations\/aut_/u);

  return configureAndPublishSendAutomation(page, {
    html: `<h1>Welcome to Acme</h1><p><a href="${GETTING_STARTED_URL}">Get started</a></p>`,
    name: WELCOME_AUTOMATION_NAME,
    subject: WELCOME_SUBJECT,
    trackClicks: true,
  });
};

const createClickFollowUpAutomation = async (page: Page) => {
  await page.goto("/automations");
  await page.getByRole("button", { name: "New automation" }).first().click();

  const dialog = page.getByRole("dialog", { name: "New automation" });

  await dialog
    .getByLabel("Automation name")
    .fill(CLICK_FOLLOWUP_AUTOMATION_NAME);
  await dialog.getByRole("combobox", { name: "Starter trigger" }).click();
  await page
    .getByRole("option", { exact: true, name: "Clicked a link in an email" })
    .click();
  await dialog.getByLabel("Link URL (optional)").fill(GETTING_STARTED_URL);
  await dialog.getByRole("button", { name: "Create automation" }).click();
  await expect(page).toHaveURL(/\/automations\/aut_/u);

  return configureAndPublishSendAutomation(page, {
    html: "<p>Glad you checked out the getting started guide.</p>",
    name: CLICK_FOLLOWUP_AUTOMATION_NAME,
    subject: CLICK_FOLLOWUP_SUBJECT,
    trackClicks: false,
  });
};

const addContactToListThroughUi = async (
  page: Page,
  email: string,
  listName: string
) => {
  await page.goto("/contacts");
  await page.getByRole("button", { name: "Add contact" }).first().click();

  const dialog = page.getByRole("dialog", { name: "Add a contact" });

  await dialog.getByLabel("Email address").fill(email);
  await dialog.getByRole("option", { name: listName }).click();
  await dialog.getByRole("button", { name: "Add contact" }).click();
  await expect(dialog).toBeHidden();
};

const waitForAutomationRunStatus = async (
  page: Page,
  organizationId: string,
  automationId: string,
  email: string,
  expectedStatus: string
) => {
  let matchedRun: AutomationRunRecord | undefined;

  await expect
    .poll(
      async () => {
        const response = await page.request.get(
          `/api/organizations/${organizationId}/automations/${automationId}/runs?email=${encodeURIComponent(email)}`
        );

        expect(response.ok()).toBe(true);
        const body: AutomationRunsResponse = await response.json();

        matchedRun = body.runs.find((run) => run.contactEmail === email);

        return matchedRun?.status ?? null;
      },
      { timeout: MAILPIT_POLL_TIMEOUT_MS }
    )
    .toBe(expectedStatus);

  if (matchedRun === undefined) {
    throw new Error(`Expected automation run for ${email}.`);
  }

  return matchedRun;
};

const waitForTransactionalSent = async (
  request: APIRequestContext,
  organizationId: string,
  apiKey: string,
  messageId: string
) => {
  await expect
    .poll(
      async () => {
        const response = await request.get(
          `/api/organizations/${organizationId}/transactional/${messageId}`,
          { headers: { authorization: `Bearer ${apiKey}` } }
        );

        expect(response.ok()).toBe(true);
        const body: TransactionalMessageResponse = await response.json();

        return body.status;
      },
      { timeout: MAILPIT_POLL_TIMEOUT_MS }
    )
    .toBe("sent");
};

test("switcher import, Segment Campaign, Welcome + click Automations, and Transactional Messages honor consent and Suppression rules end to end", async ({
  page,
  request,
}) => {
  await test.step("Set up install, Organization, Mailpit Provider Connection, Sending Domain, and Lists", async () => {
    await setUpInstall(page);
    await createOrganization(page);
    await addPostalAddress(page);
    await connectMailpit(page);
    await addSendingDomain(page);
    await createList(page, WEEKLY_LIST);
    await createList(page, ONBOARDING_LIST);
  });

  await test.step("Import a Kit switcher export preserving Subscriptions, Tags, Opt-outs, and Suppressions", async () => {
    await importKitSwitcherExport(page);
  });

  const orgsResponse = await page.request.get("/api/organizations");
  expect(orgsResponse.ok()).toBe(true);
  const organizations: readonly IdAndName[] = await orgsResponse.json();
  const organizationId = organizations[0]?.id;

  if (organizationId === undefined) {
    throw new Error("Expected Acme organization to exist.");
  }

  const listsResponse = await page.request.get(
    `/api/organizations/${organizationId}/lists`
  );

  expect(listsResponse.ok()).toBe(true);
  const lists: readonly IdAndName[] = await listsResponse.json();

  const onboardingListId = lists.find(
    (list) => list.name === ONBOARDING_LIST
  )?.id;

  if (onboardingListId === undefined) {
    throw new Error(`Expected list "${ONBOARDING_LIST}" to exist.`);
  }

  const contactsResponse = await page.request.get(
    `/api/organizations/${organizationId}/contacts`
  );

  expect(contactsResponse.ok()).toBe(true);
  const contactsPage: ContactsPageResponse = await contactsResponse.json();

  const contactsByEmail = new Map(
    contactsPage.contacts.map((contact) => [contact.email, contact])
  );

  const suppressionsResponse = await page.request.get(
    `/api/organizations/${organizationId}/suppressions`
  );

  expect(suppressionsResponse.ok()).toBe(true);

  const suppressionsPage: SuppressionsPageResponse =
    await suppressionsResponse.json();

  const suppressionsByEmail = new Map(
    suppressionsPage.suppressions.map((entry) => [entry.email, entry])
  );

  await test.step("Verify imported Contacts preserved Tags, Opt-outs, and bounce/complaint Suppressions", () => {
    const ada = contactsByEmail.get(CONTACTS.ada);
    const alan = contactsByEmail.get(CONTACTS.alan);
    const optedOut = contactsByEmail.get(CONTACTS.optedOut);

    expect(ada?.tags.map((tag) => tag.name).toSorted()).toStrictEqual([
      "launch",
      "vip",
    ]);
    expect(alan?.tags.map((tag) => tag.name)).toStrictEqual(["general"]);
    expect(optedOut?.optedOutAt).not.toBeNull();
    expect(optedOut?.tags.map((tag) => tag.name)).toStrictEqual(["vip"]);
    expect(contactsByEmail.has(CONTACTS.bounced)).toBe(false);
    expect(contactsByEmail.has(CONTACTS.complained)).toBe(false);
    expect(suppressionsByEmail.get(CONTACTS.bounced)?.reason).toBe(
      "hard-bounce"
    );
    expect(suppressionsByEmail.get(CONTACTS.complained)?.reason).toBe(
      "complaint"
    );
  });

  await test.step("Build a VIP Segment targeting imported Contacts and send a Segment Campaign", async () => {
    await buildVipSegment(page);
    await sendVipSegmentCampaign(page);
    await waitForMailpitMessage(request, CONTACTS.ada, CAMPAIGN_SUBJECT);
  });

  let welcomeAutomationId = "";
  let clickFollowUpAutomationId = "";

  await test.step("Create and publish Welcome and click-triggered follow-up Automations", async () => {
    welcomeAutomationId = await createWelcomeAutomation(page);
    clickFollowUpAutomationId = await createClickFollowUpAutomation(page);
  });

  await test.step("Trigger Welcome Automation, follow tracked click link, and verify consent/Suppression enforcement", async () => {
    await addContactToListThroughUi(page, CONTACTS.hedy, ONBOARDING_LIST);

    const optedOutContact = contactsByEmail.get(CONTACTS.optedOut);

    if (optedOutContact === undefined) {
      throw new Error("Expected imported opted-out contact.");
    }

    const enrollOptedOutResponse = await page.request.post(
      `/api/organizations/${organizationId}/lists/${onboardingListId}/subscriptions`,
      {
        data: { contactIds: [optedOutContact.id] },
      }
    );

    expect(enrollOptedOutResponse.ok()).toBe(true);

    const enrollBouncedResponse = await page.request.post(
      `/api/organizations/${organizationId}/contacts`,
      {
        data: { email: CONTACTS.bounced, listIds: [onboardingListId] },
      }
    );

    expect(enrollBouncedResponse.status()).toBe(201);

    const welcomeMessage = await waitForMailpitMessage(
      request,
      CONTACTS.hedy,
      WELCOME_SUBJECT
    );

    await waitForAutomationRunStatus(
      page,
      organizationId,
      welcomeAutomationId,
      CONTACTS.hedy,
      "completed"
    );

    const optedOutRun = await waitForAutomationRunStatus(
      page,
      organizationId,
      welcomeAutomationId,
      CONTACTS.optedOut,
      "exited"
    );

    const bouncedRun = await waitForAutomationRunStatus(
      page,
      organizationId,
      welcomeAutomationId,
      CONTACTS.bounced,
      "exited"
    );

    const optedOutStepsResponse = await page.request.get(
      `/api/organizations/${organizationId}/automations/${welcomeAutomationId}/runs/${optedOutRun.id}/steps`
    );

    const bouncedStepsResponse = await page.request.get(
      `/api/organizations/${organizationId}/automations/${welcomeAutomationId}/runs/${bouncedRun.id}/steps`
    );

    const optedOutSteps: readonly AutomationRunStepRecord[] =
      await optedOutStepsResponse.json();

    const bouncedSteps: readonly AutomationRunStepRecord[] =
      await bouncedStepsResponse.json();

    expect(optedOutSteps.map((step) => step.status)).toStrictEqual(["skipped"]);
    expect(bouncedSteps.map((step) => step.status)).toStrictEqual(["skipped"]);

    const welcomeHtml = await fetchMailpitMessageHtml(
      request,
      welcomeMessage.ID
    );

    const clickMatch = TRACKED_CLICK_LINK_PATTERN.exec(welcomeHtml);
    const trackedClickUrl = clickMatch?.groups?.url?.replaceAll("&amp;", "&");

    expect(trackedClickUrl).toBeDefined();

    if (trackedClickUrl === undefined) {
      throw new Error(
        "Expected rewritten click-tracking URL in Welcome email."
      );
    }

    const clickRedirect = await request.get(trackedClickUrl, {
      maxRedirects: 0,
    });

    expect(clickRedirect.status()).toBe(302);
    expect(clickRedirect.headers().location).toBe(GETTING_STARTED_URL);

    await waitForMailpitMessage(request, CONTACTS.hedy, CLICK_FOLLOWUP_SUBJECT);
    await waitForAutomationRunStatus(
      page,
      organizationId,
      clickFollowUpAutomationId,
      CONTACTS.hedy,
      "completed"
    );
  });

  await test.step("Send Transactional Messages through a scoped API key and verify Opt-out vs Suppression rules", async () => {
    const templateResponse = await page.request.post(
      `/api/organizations/${organizationId}/templates`,
      {
        data: {
          format: "html",
          html: "<p>Use code <strong>{{ code }}</strong> for {{ email }}.</p>",
          name: TRANSACTIONAL_TEMPLATE_NAME,
          subject: "Your code {{ code }}",
        },
      }
    );

    expect(templateResponse.status()).toBe(201);
    const template: CreatedTemplateResponse = await templateResponse.json();

    const apiKeyResponse = await page.request.post(
      `/api/organizations/${organizationId}/api-keys`,
      {
        data: {
          name: "Transactional smoke key",
          scopes: ["transactional:send", "transactional:read"],
        },
      }
    );

    expect(apiKeyResponse.status()).toBe(201);
    const createdKey: CreatedApiKeyResponse = await apiKeyResponse.json();

    const sendOptedOutResponse = await request.post(
      `/api/organizations/${organizationId}/transactional/send`,
      {
        data: {
          templateId: template.id,
          to: CONTACTS.optedOut,
          variables: { code: "4829" },
        },
        headers: {
          authorization: `Bearer ${createdKey.token}`,
          "idempotency-key": "smoke-trx-opted-out",
        },
      }
    );

    expect(sendOptedOutResponse.status()).toBe(202);

    const optedOutTx: TransactionalAcceptedResponse =
      await sendOptedOutResponse.json();

    const sendAdaResponse = await request.post(
      `/api/organizations/${organizationId}/transactional/send`,
      {
        data: {
          templateId: template.id,
          to: CONTACTS.ada,
          variables: { code: "1024" },
        },
        headers: {
          authorization: `Bearer ${createdKey.token}`,
          "idempotency-key": "smoke-trx-ada",
        },
      }
    );

    expect(sendAdaResponse.status()).toBe(202);
    const adaTx: TransactionalAcceptedResponse = await sendAdaResponse.json();

    const sendBouncedResponse = await request.post(
      `/api/organizations/${organizationId}/transactional/send`,
      {
        data: {
          templateId: template.id,
          to: CONTACTS.bounced,
          variables: { code: "9999" },
        },
        headers: {
          authorization: `Bearer ${createdKey.token}`,
          "idempotency-key": "smoke-trx-bounced",
        },
      }
    );

    expect(sendBouncedResponse.status()).toBe(422);
    const bouncedError: ApiErrorResponse = await sendBouncedResponse.json();

    expect(bouncedError).toMatchObject({
      _tag: "RecipientSuppressed",
      reason: "hard-bounce",
    });

    const sendComplainedResponse = await request.post(
      `/api/organizations/${organizationId}/transactional/send`,
      {
        data: {
          templateId: template.id,
          to: CONTACTS.complained,
          variables: { code: "9998" },
        },
        headers: {
          authorization: `Bearer ${createdKey.token}`,
          "idempotency-key": "smoke-trx-complained",
        },
      }
    );

    expect(sendComplainedResponse.status()).toBe(422);

    const complainedError: ApiErrorResponse =
      await sendComplainedResponse.json();

    expect(complainedError).toMatchObject({
      _tag: "RecipientSuppressed",
      reason: "complaint",
    });

    await waitForTransactionalSent(
      request,
      organizationId,
      createdKey.token,
      optedOutTx.id
    );
    await waitForTransactionalSent(
      request,
      organizationId,
      createdKey.token,
      adaTx.id
    );

    await waitForMailpitMessage(request, CONTACTS.optedOut, "Your code 4829");
    await waitForMailpitMessage(request, CONTACTS.ada, "Your code 1024");
  });

  await test.step("Audit every Contact's Mailpit inbox against consent, Opt-out, and Suppression rules", async () => {
    const expectedSubjectsByContact: readonly (readonly [
      string,
      readonly string[],
    ])[] = [
      [CONTACTS.ada, [CAMPAIGN_SUBJECT, "Your code 1024"]],
      [CONTACTS.alan, []],
      [CONTACTS.hedy, [CLICK_FOLLOWUP_SUBJECT, WELCOME_SUBJECT]],
      [CONTACTS.optedOut, ["Your code 4829"]],
      [CONTACTS.bounced, []],
      [CONTACTS.complained, []],
    ];

    const observed = await Promise.all(
      expectedSubjectsByContact.map(async ([email]) => {
        const messages = await fetchMailpitMessages(request, `to:"${email}"`);

        return [
          email,
          messages.map((message) => message.Subject).toSorted(),
        ] as const;
      })
    );

    expect(observed).toStrictEqual(
      expectedSubjectsByContact.map(([email, subjects]) => [
        email,
        subjects.toSorted(),
      ])
    );
  });
});
