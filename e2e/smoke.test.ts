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

const SUBSCRIBER_EMAIL = "ada@example.com";

const CAMPAIGN_SUBJECT = "Weekly dispatch";

const CAMPAIGN_BODY_TEXT = "Smoke test update for subscribed contacts.";

const UNSUBSCRIBE_LINK_PATTERN =
  /href="https?:\/\/[^"]+\/unsubscribe\?token=[^"]+"/u;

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

const fetchMailpitMessage = async (
  request: APIRequestContext,
  messageId: string
) => {
  const response = await request.get(
    `${MAILPIT_URL}/api/v1/message/${encodeURIComponent(messageId)}`
  );

  expect(response.ok()).toBe(true);
  const body: MailpitMessageResponse = await response.json();

  return body;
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

const addSubscribedContact = async (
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

const sendCampaign = async (page: Page) => {
  await page.goto("/campaigns/new");
  await page.getByLabel("Subject", { exact: true }).fill(CAMPAIGN_SUBJECT);
  await page.getByRole("tab", { name: "HTML" }).click();
  await page
    .getByLabel("HTML", { exact: true })
    .fill(`<h1>${CAMPAIGN_SUBJECT}</h1><p>${CAMPAIGN_BODY_TEXT}</p>`);

  await page.getByRole("button", { name: "Review & send" }).click();

  const reviewDrawer = page.getByRole("dialog", { name: "Review & send" });
  // WARNING: NewCampaignPage pre-selects the organization's sole List automatically.
  await expect(reviewDrawer.getByText(WEEKLY_LIST)).toBeVisible();
  await reviewDrawer.getByRole("button", { name: "Send now" }).click();

  await page
    .getByRole("dialog", { name: "Send this campaign now?" })
    .getByRole("button", { name: "Send now" })
    .click();

  await expect(
    page.getByRole("strong").filter({ hasText: /^Sent$/u })
  ).toBeVisible({ timeout: 30_000 });
};

test("sets up an install, sends a Campaign to a subscribed Contact, and delivers it to Mailpit", async ({
  page,
  request,
}) => {
  await test.step("Set up install, Organization, postal address, Mailpit SMTP connection, and Sending Domain", async () => {
    await setUpInstall(page);
    await createOrganization(page);
    await addPostalAddress(page);
    await connectMailpit(page);
    await addSendingDomain(page);
  });

  await test.step("Create a List, subscribe a Contact, and send a Campaign", async () => {
    await createList(page, WEEKLY_LIST);
    await addSubscribedContact(page, SUBSCRIBER_EMAIL, WEEKLY_LIST);
    await sendCampaign(page);
  });

  await test.step("Verify the Campaign arrives in Mailpit with expected subject, body, and unsubscribe link", async () => {
    const summary = await waitForMailpitMessage(
      request,
      SUBSCRIBER_EMAIL,
      CAMPAIGN_SUBJECT
    );

    const message = await fetchMailpitMessage(request, summary.ID);

    expect(message.Subject).toBe(CAMPAIGN_SUBJECT);
    expect(message.HTML ?? "").toContain(CAMPAIGN_BODY_TEXT);
    expect(message.HTML ?? "").toMatch(UNSUBSCRIBE_LINK_PATTERN);
  });
});
