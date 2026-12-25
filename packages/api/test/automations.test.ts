import { assert, layer } from "@effect/vitest";
import { MailquiltApi } from "@repo/contract";
import { AdvanceAutomationRun } from "@repo/core";
import { DnsZone, SesOutbox, SmtpOutbox } from "@repo/core/testing";
import {
  ContactEmail,
  MAX_CONCURRENT_RUNS_PER_CONTACT,
  MAX_TEMPLATE_CONTENT_BYTES,
} from "@repo/domain";
import type { AutomationStep } from "@repo/domain";
import { sesBounce, sesComplaint } from "@repo/providers/testing";
import { Clock, DateTime, Effect, Schema } from "effect";
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";
import { HttpApiClient } from "effect/http-api";
import { SqlClient } from "effect/sql";
import { TestClock } from "effect/testing";

import { ownOrganization, uniqueEmail } from "./accounts.ts";
import { newList } from "./campaign-emails.ts";
import {
  APP_URL,
  AppFetch,
  AppFetchWithClock,
  QueueWorker,
  TestApp,
} from "./harness.ts";
import {
  addReadySendingDomain,
  READY_SELECTOR,
} from "./ready-sending-domain.ts";
import { notification, postSignedSns, sesSetup } from "./sns-helpers.ts";

const FAST_SMTP = {
  from: { email: "hello@acme.example", name: "Acme" },
  name: "Automation SMTP",
  smtp: { host: "smtp.acme.example", port: 587, security: "starttls" },
} as const;

const TRACK_OPEN_SRC = /src="(?<url>https?:\/\/[^"]+\/t\/o\?[^"]+)"/u;
const TRACK_CLICK_HREF = /href="(?<url>https?:\/\/[^"]+\/t\/c\?[^"]+)"/u;
const ANGLE_BRACKET_URL = /^<(?<url>[^>\s]+)>$/u;

const decodeHtmlEntities = (value: string) => value.replaceAll("&amp;", "&");

const extractOpenPixelUrl = (html: string) => {
  const match = TRACK_OPEN_SRC.exec(html);

  if (match?.groups?.url === undefined) {
    assert.fail(`Expected open tracking pixel URL in HTML: ${html}`);
  }

  return decodeHtmlEntities(match.groups.url);
};

const extractClickUrls = (html: string) => {
  const urls: string[] = [];
  const pattern = new RegExp(TRACK_CLICK_HREF.source, "gu");

  for (const match of html.matchAll(pattern)) {
    const url = match.groups?.url;

    if (url !== undefined) {
      urls.push(decodeHtmlEntities(url));
    }
  }

  return urls;
};

const extractUnsubscribeUrl = (headers: Readonly<Record<string, string>>) => {
  const header = headers["List-Unsubscribe"];

  if (header === undefined) {
    assert.fail("Expected List-Unsubscribe header");
  }

  const match = ANGLE_BRACKET_URL.exec(header.trim());

  if (match?.groups?.url === undefined) {
    assert.fail(`Expected angle-bracket URL in List-Unsubscribe: ${header}`);
  }

  return match.groups.url;
};

const clockedApiClient = (token: string) =>
  Effect.gen(function* makeClockedApiClient() {
    const fetchWithClock = yield* AppFetchWithClock;
    const context = yield* Effect.context<never>();
    const run = Effect.runPromiseWith(context);

    const clockedFetch: typeof globalThis.fetch = (input, init) =>
      run(fetchWithClock(input, init));

    return yield* HttpApiClient.make(MailquiltApi, {
      baseUrl: APP_URL,
      transformClient: HttpClient.mapRequest(
        HttpClientRequest.setHeader("authorization", `Bearer ${token}`)
      ),
    }).pipe(
      Effect.provide(FetchHttpClient.layer),
      Effect.provideService(FetchHttpClient.Fetch, clockedFetch)
    );
  });

const setUpAutomationOrg = (domain = "acme.example") =>
  Effect.gen(function* setupOrg() {
    const owner = yield* ownOrganization;
    const { client, params } = owner;

    yield* client.organizations.updatePostalAddress({
      params,
      payload: { postalAddress: "14 Mill Lane\nBristol BS1 4XE" },
    });

    const connection = yield* client.providerConnections.create({
      params,
      payload: {
        ...FAST_SMTP,
        from: { email: `hello@${domain}`, name: "Acme" },
      },
    });

    const sendingDomain = yield* addReadySendingDomain(owner, domain);
    const list = yield* newList(owner, "Subscribers");

    return {
      ...owner,
      connection,
      domain,
      list,
      sendingDomain,
    };
  });

const startOwnClock = Effect.gen(function* initClock() {
  const now = yield* TestClock.withLive(Clock.currentTimeMillis);

  yield* TestClock.setTime(now);

  return now;
});

const decodeMachineOpenRows = Schema.decodeUnknownSync(
  Schema.Array(
    Schema.Struct({
      automation_run_id: Schema.NullOr(Schema.String),
      automation_step_id: Schema.NullOr(Schema.String),
      kind: Schema.String,
      likely_machine_open: Schema.NullOr(Schema.Boolean),
    })
  )
);

const decodeDeliveryStatusRows = Schema.decodeUnknownSync(
  Schema.Array(
    Schema.Struct({
      complained_at: Schema.NullOr(Schema.Unknown),
      hard_bounced_at: Schema.NullOr(Schema.Unknown),
      provider_message_id: Schema.NullOr(Schema.String),
      soft_bounced_at: Schema.NullOr(Schema.Unknown),
      unsubscribed_at: Schema.NullOr(Schema.Unknown),
    })
  )
);

const firstSendStepDocument = (steps: readonly AutomationStep[]) => {
  const [first] = steps;

  return first?.kind === "send" ? first.document : "other";
};

const makeSendStep = (input: {
  readonly fromEmail: string;
  readonly fromName?: string | null;
  readonly html: string;
  readonly id: string;
  readonly nextStepId: string | null;
  readonly replyTo?: string | null;
  readonly subject: string;
  readonly trackClicks?: boolean;
  readonly trackOpens?: boolean;
}) => ({
  fromEmail: input.fromEmail,
  fromName: input.fromName ?? "Acme",
  html: input.html,
  id: input.id,
  kind: "send" as const,
  nextStepId: input.nextStepId,
  providerConnectionId: null,
  replyTo: input.replyTo ?? null,
  subject: input.subject,
  text: null,
  trackClicks: input.trackClicks ?? false,
  trackOpens: input.trackOpens ?? false,
});

const assertWelcomeEmailRendered = (
  email:
    | {
        readonly headers?: Readonly<Record<string, string>>;
        readonly html?: string;
        readonly subject: string;
      }
    | undefined
) => {
  if (email === undefined) {
    assert.fail("Expected welcome email to be sent");
  }

  assert.strictEqual(email.subject, "Welcome Ada");
  assert.include(email.html ?? "", "Hi Ada");
  assert.include(email.html ?? "", "14 Mill Lane");
  assert.include(email.html ?? "", "/t/o?");
  assert.strictEqual(
    email.headers?.["List-Unsubscribe-Post"],
    "List-Unsubscribe=One-Click"
  );
  assert.isDefined(email.headers?.["List-Unsubscribe"]);
};

layer(TestApp, { timeout: "3 minutes" })(
  "Core Automations backend & runtime engine",
  (test) => {
    test.effect(
      "executes a full welcome series (list_joined -> send -> wait -> branch(clicked_step) -> send/add_tag vs update_field/exit) with cursor-paged runs, step history, and step counts",
      () =>
        Effect.gen(function* welcomeSeriesFlow() {
          yield* startOwnClock;

          const { client, domain, list, params } = yield* setUpAutomationOrg(
            "welcome-series.example"
          );

          const outbox = yield* SmtpOutbox;
          const worker = yield* QueueWorker;
          const fetchWithClock = yield* AppFetchWithClock;

          const engagedTag = yield* client.tags.create({
            params,
            payload: { name: "Clicked Welcome" },
          });

          const firstNameField = yield* client.contactFields.create({
            params,
            payload: {
              key: "first_name",
              name: "First Name",
              type: "text",
            },
          });

          const statusField = yield* client.contactFields.create({
            params,
            payload: {
              key: "onboarding_path",
              name: "Onboarding Path",
              type: "text",
            },
          });

          const automation = yield* client.automations.create({
            params,
            payload: {
              definition: {
                entryStepId: "send_welcome",
                steps: [
                  makeSendStep({
                    fromEmail: `hello@${domain}`,
                    fromName: "Acme Welcome",
                    html: '<p>Hi {{first_name}}, visit <a href="https://acme.example/start">Getting Started</a></p>',
                    id: "send_welcome",
                    nextStepId: "wait_two_hours",
                    replyTo: `replies@${domain}`,
                    subject: "Welcome {{first_name}}",
                    trackClicks: true,
                    trackOpens: true,
                  }),
                  {
                    id: "wait_two_hours",
                    kind: "wait",
                    nextStepId: "branch_clicked",
                    schedule: {
                      amount: 2,
                      kind: "duration",
                      unit: "hours",
                    },
                  },
                  {
                    condition: {
                      kind: "clicked_step",
                      stepId: "send_welcome",
                      url: null,
                    },
                    id: "branch_clicked",
                    kind: "branch",
                    noStepId: "mark_cold",
                    yesStepId: "tag_engaged",
                  },
                  {
                    id: "tag_engaged",
                    kind: "add_tag",
                    nextStepId: "send_followup",
                    tagId: engagedTag.id,
                  },
                  makeSendStep({
                    fromEmail: `hello@${domain}`,
                    fromName: "Acme Welcome",
                    html: "<p>Glad you clicked, {{first_name}}!</p>",
                    id: "send_followup",
                    nextStepId: null,
                    subject: "Next steps for {{first_name}}",
                  }),
                  {
                    fieldKey: statusField.key,
                    id: "mark_cold",
                    kind: "update_field",
                    nextStepId: "exit_cold",
                    value: "no_click",
                  },
                  {
                    id: "exit_cold",
                    kind: "exit",
                  },
                ],
                trigger: {
                  kind: "list_joined",
                  listId: list.id,
                  reEntry: "once",
                },
              },
              name: "Welcome Series",
            },
          });

          assert.strictEqual(automation.status, "draft");
          assert.isNull(automation.publishedVersionId);

          const published = yield* client.automations.publish({
            params: { ...params, automationId: automation.id },
          });

          assert.strictEqual(published.status, "active");
          assert.isNotNull(published.publishedVersionId);
          assert.strictEqual(published.publishedVersion?.versionNumber, 1);

          const clickerEmail = ContactEmail.make(uniqueEmail());
          const nonClickerEmail = ContactEmail.make(uniqueEmail());

          const clicker = yield* client.contacts.create({
            params,
            payload: {
              email: clickerEmail,
              fields: { [firstNameField.key]: "Ada" },
              listIds: [list.id],
            },
          });

          const nonClicker = yield* client.contacts.create({
            params,
            payload: {
              email: nonClickerEmail,
              fields: { [firstNameField.key]: "Grace" },
              listIds: [list.id],
            },
          });

          yield* worker.deliverAll;

          const sentAfterWelcome = (yield* outbox.sent).filter(
            (entry) =>
              entry.email.to === clickerEmail ||
              entry.email.to === nonClickerEmail
          );

          assert.strictEqual(sentAfterWelcome.length, 2);

          const clickerWelcome = sentAfterWelcome.find(
            (entry) => entry.email.to === clickerEmail
          );

          assertWelcomeEmailRendered(clickerWelcome?.email);

          const [clickUrl] = extractClickUrls(clickerWelcome?.email.html ?? "");

          if (clickUrl === undefined) {
            assert.fail("Expected tracked click URL");
          }

          const clickResponse = yield* fetchWithClock(clickUrl, {
            redirect: "manual",
          });

          assert.strictEqual(clickResponse.status, 302);
          assert.strictEqual(
            clickResponse.headers.get("location"),
            "https://acme.example/start"
          );

          const waitingRuns = yield* client.automations.listRuns({
            params: { ...params, automationId: automation.id },
            query: { status: "waiting" },
          });

          assert.strictEqual(waitingRuns.runs.length, 2);

          yield* TestClock.adjust("1 hour");
          yield* worker.deliverAll;

          const stillWaiting = yield* client.automations.listRuns({
            params: { ...params, automationId: automation.id },
            query: { status: "waiting" },
          });

          assert.strictEqual(stillWaiting.runs.length, 2);

          yield* TestClock.adjust("2 hours");
          yield* worker.deliverAll;

          const allSent = (yield* outbox.sent).filter(
            (entry) =>
              entry.email.to === clickerEmail ||
              entry.email.to === nonClickerEmail
          );

          assert.strictEqual(allSent.length, 3);
          assert.isDefined(
            allSent.find(
              (entry) =>
                entry.email.to === clickerEmail &&
                entry.email.subject === "Next steps for Ada"
            )
          );

          const updatedClicker = yield* client.contacts.get({
            params: { ...params, contactId: clicker.id },
          });

          assert.deepStrictEqual(
            updatedClicker.tags.map((tag) => tag.id),
            [engagedTag.id]
          );

          const updatedNonClicker = yield* client.contacts.get({
            params: { ...params, contactId: nonClicker.id },
          });

          assert.strictEqual(
            updatedNonClicker.fields[statusField.key],
            "no_click"
          );

          const page1 = yield* client.automations.listRuns({
            params: { ...params, automationId: automation.id },
            query: {},
          });

          assert.strictEqual(page1.runs.length, 2);

          const filteredByEmail = yield* client.automations.listRuns({
            params: { ...params, automationId: automation.id },
            query: { email: clickerEmail },
          });

          assert.strictEqual(filteredByEmail.runs.length, 1);
          assert.strictEqual(filteredByEmail.runs[0]?.status, "completed");

          const exitedRuns = yield* client.automations.listRuns({
            params: { ...params, automationId: automation.id },
            query: {
              status: "exited",
              versionId: published.publishedVersionId ?? undefined,
            },
          });

          assert.strictEqual(exitedRuns.runs.length, 1);
          assert.strictEqual(exitedRuns.runs[0]?.contactId, nonClicker.id);

          const [clickerRun] = filteredByEmail.runs;

          if (clickerRun === undefined) {
            assert.fail("Expected clicker run");
          }

          const clickerSteps = yield* client.automations.getRunSteps({
            params: {
              ...params,
              automationId: automation.id,
              runId: clickerRun.id,
            },
          });

          assert.deepStrictEqual(
            clickerSteps.map((step) => step.stepId),
            [
              "send_welcome",
              "wait_two_hours",
              "branch_clicked",
              "tag_engaged",
              "send_followup",
            ]
          );

          const counts = yield* client.automations.getStepCounts({
            params: { ...params, automationId: automation.id },
            query: {
              versionId: published.publishedVersionId ?? undefined,
            },
          });

          const countByStep = new Map(
            counts.map((item) => [item.stepId, item])
          );

          assert.strictEqual(countByStep.get("send_welcome")?.sent, 2);
          assert.strictEqual(countByStep.get("wait_two_hours")?.waiting, 0);
          assert.strictEqual(countByStep.get("send_followup")?.sent, 1);
          assert.strictEqual(countByStep.get("exit_cold")?.exited, 1);
        }).pipe(Effect.provide(TestClock.layer()))
    );

    test.effect(
      "classifies machine opens on /t/o (Apple MPP, GoogleImageProxy, YahooMailProxy, and sub-2s opens) and gates email_opened and link_clicked triggers accurately",
      () =>
        Effect.gen(function* machineOpenAndClickTriggers() {
          yield* startOwnClock;

          const { client, domain, list, params } = yield* setUpAutomationOrg(
            "tracking-triggers.example"
          );

          const outbox = yield* SmtpOutbox;
          const worker = yield* QueueWorker;
          const fetchWithClock = yield* AppFetchWithClock;
          const sql = yield* SqlClient.SqlClient;

          const humanOpenTag = yield* client.tags.create({
            params,
            payload: { name: "Human Opened" },
          });

          const anyOpenTag = yield* client.tags.create({
            params,
            payload: { name: "Any Opened" },
          });

          const specificClickTag = yield* client.tags.create({
            params,
            payload: { name: "Clicked Pricing" },
          });

          const anyClickTag = yield* client.tags.create({
            params,
            payload: { name: "Clicked Any" },
          });

          const senderAutomation = yield* client.automations.create({
            params,
            payload: {
              definition: {
                entryStepId: "send_initial",
                steps: [
                  makeSendStep({
                    fromEmail: `hello@${domain}`,
                    html: '<p><a href="https://acme.example/pricing">Pricing</a> <a href="https://acme.example/docs">Docs</a></p>',
                    id: "send_initial",
                    nextStepId: null,
                    subject: "Tracking Test Email",
                    trackClicks: true,
                    trackOpens: true,
                  }),
                ],
                trigger: {
                  kind: "list_joined",
                  listId: list.id,
                  reEntry: "once",
                },
              },
              name: "Initial Sender",
            },
          });

          const humanOpenAutomation = yield* client.automations.create({
            params,
            payload: {
              definition: {
                entryStepId: "tag_human",
                steps: [
                  {
                    id: "tag_human",
                    kind: "add_tag",
                    nextStepId: null,
                    tagId: humanOpenTag.id,
                  },
                ],
                trigger: {
                  excludeMachineOpens: true,
                  kind: "email_opened",
                  reEntry: "once",
                },
              },
              name: "Human Open Trigger",
            },
          });

          const allOpenAutomation = yield* client.automations.create({
            params,
            payload: {
              definition: {
                entryStepId: "tag_all",
                steps: [
                  {
                    id: "tag_all",
                    kind: "add_tag",
                    nextStepId: null,
                    tagId: anyOpenTag.id,
                  },
                ],
                trigger: {
                  excludeMachineOpens: false,
                  kind: "email_opened",
                  reEntry: "once",
                },
              },
              name: "All Open Trigger",
            },
          });

          const pricingClickAutomation = yield* client.automations.create({
            params,
            payload: {
              definition: {
                entryStepId: "tag_pricing",
                steps: [
                  {
                    id: "tag_pricing",
                    kind: "add_tag",
                    nextStepId: null,
                    tagId: specificClickTag.id,
                  },
                ],
                trigger: {
                  kind: "link_clicked",
                  reEntry: "once",
                  url: "https://acme.example/pricing",
                },
              },
              name: "Pricing Click Trigger",
            },
          });

          const anyClickAutomation = yield* client.automations.create({
            params,
            payload: {
              definition: {
                entryStepId: "tag_any_click",
                steps: [
                  {
                    id: "tag_any_click",
                    kind: "add_tag",
                    nextStepId: null,
                    tagId: anyClickTag.id,
                  },
                ],
                trigger: {
                  kind: "link_clicked",
                  reEntry: "once",
                  url: null,
                },
              },
              name: "Any Click Trigger",
            },
          });

          for (const auto of [
            senderAutomation,
            humanOpenAutomation,
            allOpenAutomation,
            pricingClickAutomation,
            anyClickAutomation,
          ]) {
            yield* client.automations.publish({
              params: { ...params, automationId: auto.id },
            });
          }

          const contactEmail = ContactEmail.make(uniqueEmail());

          const contact = yield* client.contacts.create({
            params,
            payload: { email: contactEmail, listIds: [list.id] },
          });

          yield* worker.deliverAll;

          const sent = (yield* outbox.sent).find(
            (entry) => entry.email.to === contactEmail
          );

          assert.isDefined(sent);

          const openUrl = extractOpenPixelUrl(sent?.email.html ?? "");
          const clickUrls = extractClickUrls(sent?.email.html ?? "");

          assert.strictEqual(clickUrls.length, 2);

          yield* fetchWithClock(openUrl, {
            headers: {
              "user-agent":
                "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/120.0.0.0",
            },
          });
          yield* worker.deliverAll;

          yield* TestClock.adjust("5 seconds");

          yield* fetchWithClock(openUrl, {
            headers: { "user-agent": "Mozilla/5.0" },
          });
          yield* fetchWithClock(openUrl, {
            headers: { "user-agent": "GoogleImageProxy" },
          });
          yield* fetchWithClock(openUrl, {
            headers: { "user-agent": "YahooMailProxy" },
          });
          yield* worker.deliverAll;

          const afterMachineOpens = yield* client.contacts.get({
            params: { ...params, contactId: contact.id },
          });

          assert.deepStrictEqual(
            afterMachineOpens.tags.map((tag) => tag.id),
            [anyOpenTag.id]
          );

          yield* fetchWithClock(openUrl, {
            headers: {
              "user-agent":
                "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/124.0.0.0 Safari/537.36",
            },
          });
          yield* worker.deliverAll;

          const afterHumanOpen = yield* client.contacts.get({
            params: { ...params, contactId: contact.id },
          });

          assert.deepStrictEqual(
            afterHumanOpen.tags.map((tag) => tag.id).toSorted(),
            [anyOpenTag.id, humanOpenTag.id].toSorted()
          );

          const openEvents = decodeMachineOpenRows(
            yield* sql`
              select automation_run_id, automation_step_id, kind, likely_machine_open
              from delivery_events
              where organization_id = ${params.organizationId}
                and contact_id = ${contact.id}
                and kind = 'opened'
              order by id asc
            `
          );

          assert.strictEqual(openEvents.length, 5);
          assert.deepStrictEqual(
            openEvents.map((row) => row.likely_machine_open),
            [true, true, true, true, false]
          );
          assert.isNotNull(openEvents[0]?.automation_run_id);
          assert.strictEqual(openEvents[0]?.automation_step_id, "send_initial");

          const [pricingClickUrl, docsClickUrl] = clickUrls;

          const docsRes = yield* fetchWithClock(docsClickUrl ?? assert.fail(), {
            redirect: "manual",
          });

          assert.strictEqual(
            docsRes.headers.get("location"),
            "https://acme.example/docs"
          );
          yield* worker.deliverAll;

          const afterDocsClick = yield* client.contacts.get({
            params: { ...params, contactId: contact.id },
          });

          assert.isTrue(
            afterDocsClick.tags.some((tag) => tag.id === anyClickTag.id)
          );
          assert.isFalse(
            afterDocsClick.tags.some((tag) => tag.id === specificClickTag.id)
          );

          const pricingRes = yield* fetchWithClock(
            pricingClickUrl ?? assert.fail(),
            { redirect: "manual" }
          );

          assert.strictEqual(
            pricingRes.headers.get("location"),
            "https://acme.example/pricing"
          );
          yield* worker.deliverAll;

          const afterPricingClick = yield* client.contacts.get({
            params: { ...params, contactId: contact.id },
          });

          assert.isTrue(
            afterPricingClick.tags.some((tag) => tag.id === specificClickTag.id)
          );
        }).pipe(Effect.provide(TestClock.layer()))
    );

    test.effect(
      "enforces ADR 0026 send-time consent boundary: event_recorded sends to zero-Subscription Contacts, blocks all-unsubscribed/pending/Opt-out/Suppressed Contacts, and blocks zero-Subscription Contacts on non-Event Automations",
      () =>
        Effect.gen(function* consentBoundaryTest() {
          const { client, domain, list, params } = yield* setUpAutomationOrg(
            "consent-boundary.example"
          );

          const outbox = yield* SmtpOutbox;
          const worker = yield* QueueWorker;

          const proTag = yield* client.tags.create({
            params,
            payload: { name: "Pro Plan" },
          });

          const triggerTag = yield* client.tags.create({
            params,
            payload: { name: "Non-Event Trigger" },
          });

          const eventAutomation = yield* client.automations.create({
            params,
            payload: {
              definition: {
                entryStepId: "branch_plan",
                steps: [
                  {
                    condition: {
                      kind: "event_property",
                      operator: "eq",
                      propertyKey: "plan",
                      value: "pro",
                    },
                    id: "branch_plan",
                    kind: "branch",
                    noStepId: "send_onboarding",
                    yesStepId: "tag_pro",
                  },
                  {
                    id: "tag_pro",
                    kind: "add_tag",
                    nextStepId: "send_onboarding",
                    tagId: proTag.id,
                  },
                  makeSendStep({
                    fromEmail: `hello@${domain}`,
                    html: "<p>Welcome to Acme onboarding!</p>",
                    id: "send_onboarding",
                    nextStepId: null,
                    subject: "Event Onboarding",
                  }),
                ],
                trigger: {
                  eventName: "account.created",
                  kind: "event_recorded",
                  reEntry: "always",
                },
              },
              name: "Event Onboarding",
            },
          });

          const tagAutomation = yield* client.automations.create({
            params,
            payload: {
              definition: {
                entryStepId: "send_tag_email",
                steps: [
                  makeSendStep({
                    fromEmail: `hello@${domain}`,
                    html: "<p>Tag triggered email</p>",
                    id: "send_tag_email",
                    nextStepId: null,
                    subject: "Tag Trigger Email",
                  }),
                ],
                trigger: {
                  kind: "tag_added",
                  reEntry: "once",
                  tagId: triggerTag.id,
                },
              },
              name: "Tag Email Flow",
            },
          });

          yield* client.automations.publish({
            params: { ...params, automationId: eventAutomation.id },
          });
          yield* client.automations.publish({
            params: { ...params, automationId: tagAutomation.id },
          });

          const brandNewEmail = ContactEmail.make(uniqueEmail());

          yield* client.events.create({
            params,
            payload: {
              email: brandNewEmail,
              name: "account.created",
              properties: { plan: "pro" },
            },
          });

          const unsubscribedEmail = ContactEmail.make(uniqueEmail());

          const unsubContact = yield* client.contacts.create({
            params,
            payload: { email: unsubscribedEmail, listIds: [list.id] },
          });

          yield* client.contacts.unsubscribe({
            params: { ...params, contactId: unsubContact.id, listId: list.id },
          });

          yield* client.events.create({
            params,
            payload: {
              email: unsubscribedEmail,
              name: "account.created",
              properties: { plan: "free" },
            },
          });

          const doiList = yield* client.lists.create({
            params,
            payload: { doubleOptIn: true, name: "Pending DOI" },
          });

          const pendingEmail = ContactEmail.make(uniqueEmail());

          yield* client.contacts.create({
            params,
            payload: { email: pendingEmail, listIds: [doiList.id] },
          });

          yield* client.events.create({
            params,
            payload: {
              email: pendingEmail,
              name: "account.created",
              properties: { plan: "free" },
            },
          });

          const suppressedEmail = ContactEmail.make(uniqueEmail());

          yield* client.suppressions.add({
            params,
            payload: { emails: [suppressedEmail] },
          });

          yield* client.events.create({
            params,
            payload: {
              email: suppressedEmail,
              name: "account.created",
              properties: { plan: "free" },
            },
          });

          const zeroSubForTagEmail = ContactEmail.make(uniqueEmail());

          const zeroSubForTag = yield* client.contacts.create({
            params,
            payload: { email: zeroSubForTagEmail, listIds: [] },
          });

          yield* client.contacts.addTag({
            params: {
              ...params,
              contactId: zeroSubForTag.id,
              tagId: triggerTag.id,
            },
          });

          yield* TestClock.withLive(worker.deliverAll);

          const onboardingSent = (yield* outbox.sent).filter(
            (entry) => entry.email.subject === "Event Onboarding"
          );

          assert.deepStrictEqual(
            onboardingSent.map((entry) => entry.email.to),
            [brandNewEmail]
          );

          const tagSent = (yield* outbox.sent).filter(
            (entry) => entry.email.subject === "Tag Trigger Email"
          );

          assert.strictEqual(tagSent.length, 0);

          const brandNewContacts = yield* client.contacts.list({
            params,
            query: { search: brandNewEmail },
          });

          const [brandNewContact] = brandNewContacts.contacts;

          if (brandNewContact === undefined) {
            assert.fail("Expected auto-created contact from event");
          }

          const brandNewDetail = yield* client.contacts.get({
            params: { ...params, contactId: brandNewContact.id },
          });

          assert.deepStrictEqual(
            brandNewDetail.tags.map((tag) => tag.id),
            [proTag.id]
          );
        })
    );

    test.effect(
      "pins in-flight Runs to their starting immutable version when an active Automation is edited and re-published, and enforces draft-only deletion and publish guardrails",
      () =>
        Effect.gen(function* immutableVersionPinning() {
          yield* startOwnClock;

          const owner = yield* ownOrganization;
          const { client, params } = owner;
          const outbox = yield* SmtpOutbox;
          const worker = yield* QueueWorker;
          const domain = "version-pinning.example";

          const connection = yield* client.providerConnections.create({
            params,
            payload: {
              ...FAST_SMTP,
              from: { email: `hello@${domain}`, name: "Acme" },
            },
          });

          const list = yield* newList(owner, "Pinning List");

          const automation = yield* client.automations.create({
            params,
            payload: {
              definition: {
                entryStepId: "wait_step",
                steps: [
                  {
                    id: "wait_step",
                    kind: "wait",
                    nextStepId: "send_step",
                    schedule: {
                      amount: 30,
                      kind: "duration",
                      unit: "minutes",
                    },
                  },
                  makeSendStep({
                    fromEmail: `hello@${domain}`,
                    html: "<p>Version 1 content</p>",
                    id: "send_step",
                    nextStepId: null,
                    subject: "Version 1 Subject",
                  }),
                ],
                trigger: {
                  kind: "list_joined",
                  listId: list.id,
                  reEntry: "once",
                },
              },
              name: "Versioned Flow",
              providerConnectionId: connection.id,
            },
          });

          const missingDomainError = yield* client.automations
            .publish({ params: { ...params, automationId: automation.id } })
            .pipe(Effect.flip);

          assert.strictEqual(missingDomainError._tag, "SendingDomainRequired");

          yield* addReadySendingDomain(owner, domain);

          const missingPostalError = yield* client.automations
            .publish({ params: { ...params, automationId: automation.id } })
            .pipe(Effect.flip);

          assert.strictEqual(missingPostalError._tag, "PostalAddressRequired");

          yield* client.organizations.updatePostalAddress({
            params,
            payload: { postalAddress: "14 Mill Lane\nBristol BS1 4XE" },
          });

          const v1 = yield* client.automations.publish({
            params: { ...params, automationId: automation.id },
          });

          assert.strictEqual(v1.publishedVersion?.versionNumber, 1);

          const deletePublishedErr = yield* client.automations
            .remove({ params: { ...params, automationId: automation.id } })
            .pipe(Effect.flip);

          assert.strictEqual(deletePublishedErr._tag, "AutomationNotDraft");

          const draftToDelete = yield* client.automations.create({
            params,
            payload: {
              definition: {
                entryStepId: "step_exit",
                steps: [{ id: "step_exit", kind: "exit" }],
                trigger: {
                  kind: "list_joined",
                  listId: list.id,
                  reEntry: "once",
                },
              },
              name: "Disposable Draft",
            },
          });

          yield* client.automations.remove({
            params: { ...params, automationId: draftToDelete.id },
          });

          const emailV1 = ContactEmail.make(uniqueEmail());

          yield* client.contacts.create({
            params,
            payload: { email: emailV1, listIds: [list.id] },
          });

          yield* worker.deliverAll;

          yield* client.automations.update({
            params: { ...params, automationId: automation.id },
            payload: {
              definition: {
                entryStepId: "wait_step",
                steps: [
                  {
                    id: "wait_step",
                    kind: "wait",
                    nextStepId: "send_step",
                    schedule: {
                      amount: 30,
                      kind: "duration",
                      unit: "minutes",
                    },
                  },
                  makeSendStep({
                    fromEmail: `hello@${domain}`,
                    html: "<p>Version 2 content</p>",
                    id: "send_step",
                    nextStepId: null,
                    subject: "Version 2 Subject",
                  }),
                ],
                trigger: {
                  kind: "list_joined",
                  listId: list.id,
                  reEntry: "once",
                },
              },
              name: "Versioned Flow",
              providerConnectionId: connection.id,
            },
          });

          const v2 = yield* client.automations.publish({
            params: { ...params, automationId: automation.id },
          });

          assert.strictEqual(v2.publishedVersion?.versionNumber, 2);

          const emailV2 = ContactEmail.make(uniqueEmail());

          yield* client.contacts.create({
            params,
            payload: { email: emailV2, listIds: [list.id] },
          });

          yield* worker.deliverAll;
          yield* TestClock.adjust("35 minutes");
          yield* worker.deliverAll;

          const sent = yield* outbox.sent;
          const sentForV1 = sent.find((entry) => entry.email.to === emailV1);
          const sentForV2 = sent.find((entry) => entry.email.to === emailV2);

          assert.strictEqual(sentForV1?.email.subject, "Version 1 Subject");
          assert.strictEqual(sentForV2?.email.subject, "Version 2 Subject");
        }).pipe(Effect.provide(TestClock.layer()))
    );

    test.effect(
      "freezes waits on pause, ignores stale jobs while paused, catches up elapsed waits on resume, and exits waiting runs cleanly on archive",
      () =>
        Effect.gen(function* pauseResumeArchiveLifecycle() {
          yield* startOwnClock;

          const { client, domain, list, params } = yield* setUpAutomationOrg(
            "pause-resume.example"
          );

          const outbox = yield* SmtpOutbox;
          const worker = yield* QueueWorker;

          const automation = yield* client.automations.create({
            params,
            payload: {
              definition: {
                entryStepId: "wait_20m",
                steps: [
                  {
                    id: "wait_20m",
                    kind: "wait",
                    nextStepId: "send_after_wait",
                    schedule: {
                      amount: 20,
                      kind: "duration",
                      unit: "minutes",
                    },
                  },
                  makeSendStep({
                    fromEmail: `hello@${domain}`,
                    html: "<p>Post-wait message</p>",
                    id: "send_after_wait",
                    nextStepId: null,
                    subject: "Post-Wait Subject",
                  }),
                ],
                trigger: {
                  kind: "list_joined",
                  listId: list.id,
                  reEntry: "once",
                },
              },
              name: "Pause Resume Flow",
            },
          });

          yield* client.automations.publish({
            params: { ...params, automationId: automation.id },
          });

          const firstEmail = ContactEmail.make(uniqueEmail());

          yield* client.contacts.create({
            params,
            payload: { email: firstEmail, listIds: [list.id] },
          });
          yield* worker.deliverAll;

          yield* TestClock.adjust("15 minutes");

          const secondEmail = ContactEmail.make(uniqueEmail());

          yield* client.contacts.create({
            params,
            payload: { email: secondEmail, listIds: [list.id] },
          });
          yield* worker.deliverAll;

          const paused = yield* client.automations.pause({
            params: { ...params, automationId: automation.id },
          });

          assert.strictEqual(paused.status, "paused");

          const pausedRuns = yield* client.automations.listRuns({
            params: { ...params, automationId: automation.id },
            query: { status: "paused" },
          });

          assert.strictEqual(pausedRuns.runs.length, 2);

          const pausedTriggerEmail = ContactEmail.make(uniqueEmail());

          yield* client.contacts.create({
            params,
            payload: { email: pausedTriggerEmail, listIds: [list.id] },
          });

          yield* TestClock.adjust("10 minutes");
          yield* worker.deliverAll;

          assert.strictEqual(
            (yield* outbox.sent).filter(
              (entry) => entry.email.subject === "Post-Wait Subject"
            ).length,
            0
          );

          const apiKey = yield* client.apiKeys.create({
            params,
            payload: {
              name: "Clocked Resume Key",
              scopes: ["automations:read", "automations:write"],
            },
          });

          const clockedClient = yield* clockedApiClient(apiKey.token);

          const resumed = yield* clockedClient.automations.resume({
            params: { ...params, automationId: automation.id },
          });

          assert.strictEqual(resumed.status, "active");

          yield* worker.deliverAll;

          const afterResume = (yield* outbox.sent).filter(
            (entry) => entry.email.subject === "Post-Wait Subject"
          );

          assert.deepStrictEqual(
            afterResume.map((entry) => entry.email.to),
            [firstEmail]
          );

          const archived = yield* client.automations.archive({
            params: { ...params, automationId: automation.id },
          });

          assert.strictEqual(archived.status, "archived");

          const runsAfterArchive = yield* client.automations.listRuns({
            params: { ...params, automationId: automation.id },
            query: {},
          });

          const secondRun = runsAfterArchive.runs.find(
            (run) => run.contactEmail === secondEmail
          );

          assert.strictEqual(secondRun?.status, "exited");

          const countsAfterArchive = yield* client.automations.getStepCounts({
            params: { ...params, automationId: automation.id },
            query: {},
          });

          const waitCountsAfterArchive = countsAfterArchive.find(
            (entry) => entry.stepId === "wait_20m"
          );

          assert.strictEqual(waitCountsAfterArchive?.waiting, 0);
          assert.strictEqual(waitCountsAfterArchive?.exited, 1);

          yield* TestClock.adjust("30 minutes");
          yield* worker.deliverAll;

          assert.strictEqual(
            (yield* outbox.sent).filter(
              (entry) => entry.email.to === secondEmail
            ).length,
            0
          );
        }).pipe(Effect.provide(TestClock.layer()))
    );

    test.effect(
      "enforces re-entry policies (once, when_not_active, always capped at 10 concurrent runs), 5-hop loop guard, self-trigger guard, and once-per-run Send Step idempotency",
      () =>
        Effect.gen(function* reEntryLoopGuardAndIdempotency() {
          yield* startOwnClock;

          const { client, domain, list, params } = yield* setUpAutomationOrg(
            "reentry-loop.example"
          );

          const outbox = yield* SmtpOutbox;
          const worker = yield* QueueWorker;

          const onceAuto = yield* client.automations.create({
            params,
            payload: {
              definition: {
                entryStepId: "step_exit",
                steps: [{ id: "step_exit", kind: "exit" }],
                trigger: {
                  eventName: "reentry.once",
                  kind: "event_recorded",
                  reEntry: "once",
                },
              },
              name: "Re-entry Once",
            },
          });

          const whenNotActiveAuto = yield* client.automations.create({
            params,
            payload: {
              definition: {
                entryStepId: "wait_10m",
                steps: [
                  {
                    id: "wait_10m",
                    kind: "wait",
                    nextStepId: null,
                    schedule: {
                      amount: 10,
                      kind: "duration",
                      unit: "minutes",
                    },
                  },
                ],
                trigger: {
                  eventName: "reentry.when_not_active",
                  kind: "event_recorded",
                  reEntry: "when_not_active",
                },
              },
              name: "Re-entry When Not Active",
            },
          });

          const alwaysAuto = yield* client.automations.create({
            params,
            payload: {
              definition: {
                entryStepId: "wait_1h",
                steps: [
                  {
                    id: "wait_1h",
                    kind: "wait",
                    nextStepId: null,
                    schedule: {
                      amount: 1,
                      kind: "duration",
                      unit: "hours",
                    },
                  },
                ],
                trigger: {
                  eventName: "reentry.always",
                  kind: "event_recorded",
                  reEntry: "always",
                },
              },
              name: "Re-entry Always",
            },
          });

          for (const auto of [onceAuto, whenNotActiveAuto, alwaysAuto]) {
            yield* client.automations.publish({
              params: { ...params, automationId: auto.id },
            });
          }

          const contactEmail = ContactEmail.make(uniqueEmail());

          yield* client.events.create({
            params,
            payload: { email: contactEmail, name: "reentry.once" },
          });
          yield* worker.deliverAll;
          yield* client.events.create({
            params,
            payload: { email: contactEmail, name: "reentry.once" },
          });
          yield* worker.deliverAll;

          const onceRuns = yield* client.automations.listRuns({
            params: { ...params, automationId: onceAuto.id },
            query: {},
          });

          assert.strictEqual(onceRuns.runs.length, 1);

          yield* client.events.create({
            params,
            payload: { email: contactEmail, name: "reentry.when_not_active" },
          });
          yield* worker.deliverAll;
          yield* client.events.create({
            params,
            payload: { email: contactEmail, name: "reentry.when_not_active" },
          });
          yield* worker.deliverAll;

          const whileActiveRuns = yield* client.automations.listRuns({
            params: { ...params, automationId: whenNotActiveAuto.id },
            query: {},
          });

          assert.strictEqual(whileActiveRuns.runs.length, 1);

          yield* TestClock.adjust("15 minutes");
          yield* worker.deliverAll;

          yield* client.events.create({
            params,
            payload: { email: contactEmail, name: "reentry.when_not_active" },
          });
          yield* worker.deliverAll;

          const afterCompleteRuns = yield* client.automations.listRuns({
            params: { ...params, automationId: whenNotActiveAuto.id },
            query: {},
          });

          assert.strictEqual(afterCompleteRuns.runs.length, 2);

          for (
            let index = 0;
            index < MAX_CONCURRENT_RUNS_PER_CONTACT + 2;
            index += 1
          ) {
            yield* client.events.create({
              params,
              payload: { email: contactEmail, name: "reentry.always" },
            });
          }

          yield* worker.deliverAll;

          const alwaysRuns = yield* client.automations.listRuns({
            params: { ...params, automationId: alwaysAuto.id },
            query: {},
          });

          assert.strictEqual(
            alwaysRuns.runs.length,
            MAX_CONCURRENT_RUNS_PER_CONTACT
          );

          const hopTags = [];

          for (let hop = 0; hop <= 7; hop += 1) {
            const tag = yield* client.tags.create({
              params,
              payload: { name: `Hop Tag ${hop}` },
            });

            hopTags.push(tag);
          }

          const hopAutos = [];

          for (let hop = 0; hop < 7; hop += 1) {
            const fromTag = hopTags[hop] ?? assert.fail();
            const toTag = hopTags[hop + 1] ?? assert.fail();

            const hopAuto = yield* client.automations.create({
              params,
              payload: {
                definition: {
                  entryStepId: "add_next_hop",
                  steps: [
                    {
                      id: "add_next_hop",
                      kind: "add_tag",
                      nextStepId: null,
                      tagId: toTag.id,
                    },
                  ],
                  trigger: {
                    kind: "tag_added",
                    reEntry: "always",
                    tagId: fromTag.id,
                  },
                },
                name: `Hop Automation ${hop}`,
              },
            });

            yield* client.automations.publish({
              params: { ...params, automationId: hopAuto.id },
            });
            hopAutos.push(hopAuto);
          }

          const selfTag = yield* client.tags.create({
            params,
            payload: { name: "Self Loop Tag" },
          });

          const selfAuto = yield* client.automations.create({
            params,
            payload: {
              definition: {
                entryStepId: "remove_then_readd",
                steps: [
                  {
                    id: "remove_then_readd",
                    kind: "remove_tag",
                    nextStepId: "readd_self",
                    tagId: selfTag.id,
                  },
                  {
                    id: "readd_self",
                    kind: "add_tag",
                    nextStepId: null,
                    tagId: selfTag.id,
                  },
                ],
                trigger: {
                  kind: "tag_added",
                  reEntry: "always",
                  tagId: selfTag.id,
                },
              },
              name: "Self Trigger Guard",
            },
          });

          yield* client.automations.publish({
            params: { ...params, automationId: selfAuto.id },
          });

          const hopContact = yield* client.contacts.create({
            params,
            payload: { email: uniqueEmail(), listIds: [list.id] },
          });

          yield* client.contacts.addTag({
            params: {
              ...params,
              contactId: hopContact.id,
              tagId: (hopTags[0] ?? assert.fail()).id,
            },
          });
          yield* client.contacts.addTag({
            params: {
              ...params,
              contactId: hopContact.id,
              tagId: selfTag.id,
            },
          });

          yield* worker.deliverAll;

          const fifthHopRuns = yield* client.automations.listRuns({
            params: {
              ...params,
              automationId: (hopAutos[5] ?? assert.fail()).id,
            },
            query: {},
          });

          const sixthHopRuns = yield* client.automations.listRuns({
            params: {
              ...params,
              automationId: (hopAutos[6] ?? assert.fail()).id,
            },
            query: {},
          });

          const selfRuns = yield* client.automations.listRuns({
            params: { ...params, automationId: selfAuto.id },
            query: {},
          });

          assert.strictEqual(fifthHopRuns.runs.length, 1);
          assert.strictEqual(sixthHopRuns.runs.length, 0);
          assert.strictEqual(selfRuns.runs.length, 1);

          const idempotentAuto = yield* client.automations.create({
            params,
            payload: {
              definition: {
                entryStepId: "send_once",
                steps: [
                  makeSendStep({
                    fromEmail: `hello@${domain}`,
                    html: "<p>Sent strictly once</p>",
                    id: "send_once",
                    nextStepId: null,
                    subject: "Idempotent Delivery",
                  }),
                ],
                trigger: {
                  kind: "list_joined",
                  listId: list.id,
                  reEntry: "once",
                },
              },
              name: "Idempotent Send",
            },
          });

          yield* client.automations.publish({
            params: { ...params, automationId: idempotentAuto.id },
          });

          const idemEmail = ContactEmail.make(uniqueEmail());

          yield* client.contacts.create({
            params,
            payload: { email: idemEmail, listIds: [list.id] },
          });

          yield* worker.deliverAll;

          const idemRuns = yield* client.automations.listRuns({
            params: { ...params, automationId: idempotentAuto.id },
            query: {},
          });

          const [idemRun] = idemRuns.runs;

          if (idemRun === undefined) {
            assert.fail("Expected idempotent run");
          }

          yield* worker.deliver(
            new AdvanceAutomationRun({
              expectedStepId: "send_once",
              expectedWakeAt: null,
              organizationId: params.organizationId,
              runId: idemRun.id,
            })
          );

          const idemDelivered = (yield* outbox.sent).filter(
            (entry) =>
              entry.email.to === idemEmail &&
              entry.email.subject === "Idempotent Delivery"
          );

          assert.strictEqual(idemDelivered.length, 1);
        }).pipe(Effect.provide(TestClock.layer()))
    );

    test.effect(
      "refuses deleting a List with 409 ListInUse when referenced by an active or paused Automation, fires tag_removed and field_changed triggers, and handles /unsubscribe for List vs non-List Automations",
      () =>
        Effect.gen(function* listInUseTriggersAndUnsubscribe() {
          yield* startOwnClock;

          const { client, domain, list, params } = yield* setUpAutomationOrg(
            "list-and-unsub.example"
          );

          const outbox = yield* SmtpOutbox;
          const worker = yield* QueueWorker;
          const fetchApp = yield* AppFetch;
          const sql = yield* SqlClient.SqlClient;

          const protectedList = yield* newList(
            { client, params },
            "Protected Trigger List"
          );

          const listAuto = yield* client.automations.create({
            params,
            payload: {
              definition: {
                entryStepId: "send_first",
                steps: [
                  makeSendStep({
                    fromEmail: `hello@${domain}`,
                    html: "<p>First list email</p>",
                    id: "send_first",
                    nextStepId: "wait_1h",
                    subject: "List Unsub First",
                  }),
                  {
                    id: "wait_1h",
                    kind: "wait",
                    nextStepId: "send_second",
                    schedule: {
                      amount: 1,
                      kind: "duration",
                      unit: "hours",
                    },
                  },
                  makeSendStep({
                    fromEmail: `hello@${domain}`,
                    html: "<p>Second list email</p>",
                    id: "send_second",
                    nextStepId: null,
                    subject: "List Unsub Second",
                  }),
                ],
                trigger: {
                  kind: "list_joined",
                  listId: protectedList.id,
                  reEntry: "once",
                },
              },
              name: "List Protected Flow",
            },
          });

          const draftOnlyList = yield* newList(
            { client, params },
            "Draft Only List"
          );

          yield* client.automations.create({
            params,
            payload: {
              definition: {
                entryStepId: "step_exit",
                steps: [{ id: "step_exit", kind: "exit" }],
                trigger: {
                  kind: "list_joined",
                  listId: draftOnlyList.id,
                  reEntry: "once",
                },
              },
              name: "Draft Trigger Only",
            },
          });

          yield* client.lists.remove({
            params: { ...params, listId: draftOnlyList.id },
          });

          yield* client.automations.publish({
            params: { ...params, automationId: listAuto.id },
          });

          const blockedActive = yield* client.lists
            .remove({ params: { ...params, listId: protectedList.id } })
            .pipe(Effect.flip);

          assert.strictEqual(blockedActive._tag, "ListInUse");

          if (blockedActive._tag === "ListInUse") {
            assert.deepStrictEqual(blockedActive.automations, [
              {
                id: listAuto.id,
                name: "List Protected Flow",
                status: "active",
              },
            ]);
          }

          yield* client.automations.pause({
            params: { ...params, automationId: listAuto.id },
          });

          const blockedPaused = yield* client.lists
            .remove({ params: { ...params, listId: protectedList.id } })
            .pipe(Effect.flip);

          assert.strictEqual(blockedPaused._tag, "ListInUse");

          if (blockedPaused._tag === "ListInUse") {
            assert.strictEqual(blockedPaused.automations[0]?.status, "paused");
          }

          yield* client.automations.resume({
            params: { ...params, automationId: listAuto.id },
          });

          const listUnsubEmail = ContactEmail.make(uniqueEmail());

          const listUnsubContact = yield* client.contacts.create({
            params,
            payload: { email: listUnsubEmail, listIds: [protectedList.id] },
          });

          yield* worker.deliverAll;

          const firstListSent = (yield* outbox.sent).find(
            (entry) =>
              entry.email.to === listUnsubEmail &&
              entry.email.subject === "List Unsub First"
          );

          assert.isDefined(firstListSent);

          const listUnsubUrl = extractUnsubscribeUrl(
            firstListSent?.email.headers ?? {}
          );

          const oneClickRes = yield* Effect.promise(() =>
            fetchApp(listUnsubUrl, {
              body: "List-Unsubscribe=One-Click",
              headers: {
                "content-type": "application/x-www-form-urlencoded",
              },
              method: "POST",
            })
          );

          assert.strictEqual(oneClickRes.status, 200);

          const contactAfterListUnsub = yield* client.contacts.get({
            params: { ...params, contactId: listUnsubContact.id },
          });

          assert.isNull(contactAfterListUnsub.optedOutAt);
          assert.strictEqual(
            contactAfterListUnsub.subscriptions.find(
              (sub) => sub.listId === protectedList.id
            )?.status,
            "unsubscribed"
          );

          yield* TestClock.adjust("2 hours");
          yield* worker.deliverAll;

          assert.strictEqual(
            (yield* outbox.sent).filter(
              (entry) =>
                entry.email.to === listUnsubEmail &&
                entry.email.subject === "List Unsub Second"
            ).length,
            0
          );

          yield* client.automations.archive({
            params: { ...params, automationId: listAuto.id },
          });

          yield* client.lists.remove({
            params: { ...params, listId: protectedList.id },
          });

          const nonListAuto = yield* client.automations.create({
            params,
            payload: {
              definition: {
                entryStepId: "send_non_list",
                steps: [
                  makeSendStep({
                    fromEmail: `hello@${domain}`,
                    html: "<p>Event triggered email</p>",
                    id: "send_non_list",
                    nextStepId: null,
                    subject: "Non-List Unsub",
                  }),
                ],
                trigger: {
                  eventName: "nonlist.unsub",
                  kind: "event_recorded",
                  reEntry: "once",
                },
              },
              name: "Non-List Opt-Out Flow",
            },
          });

          yield* client.automations.publish({
            params: { ...params, automationId: nonListAuto.id },
          });

          const optOutEmail = ContactEmail.make(uniqueEmail());

          const optOutContact = yield* client.contacts.create({
            params,
            payload: { email: optOutEmail, listIds: [list.id] },
          });

          yield* client.events.create({
            params,
            payload: { email: optOutEmail, name: "nonlist.unsub" },
          });

          yield* worker.deliverAll;

          const nonListSent = (yield* outbox.sent).find(
            (entry) =>
              entry.email.to === optOutEmail &&
              entry.email.subject === "Non-List Unsub"
          );

          assert.isDefined(nonListSent);

          const nonListUnsubUrl = extractUnsubscribeUrl(
            nonListSent?.email.headers ?? {}
          );

          const getUnsubPage = yield* Effect.promise(() =>
            fetchApp(nonListUnsubUrl)
          );

          assert.strictEqual(getUnsubPage.status, 200);

          const postUnsubPage = yield* Effect.promise(() =>
            fetchApp(nonListUnsubUrl, {
              body: "",
              headers: {
                "content-type": "application/x-www-form-urlencoded",
              },
              method: "POST",
            })
          );

          assert.strictEqual(postUnsubPage.status, 200);

          const contactAfterOptOut = yield* client.contacts.get({
            params: { ...params, contactId: optOutContact.id },
          });

          assert.isNotNull(contactAfterOptOut.optedOutAt);

          const unsubDeliveries = decodeDeliveryStatusRows(
            yield* sql`
              select complained_at, hard_bounced_at, provider_message_id, soft_bounced_at, unsubscribed_at
              from automation_deliveries
              where organization_id = ${params.organizationId}
                and contact_id = ${optOutContact.id}
            `
          );

          assert.strictEqual(unsubDeliveries.length, 1);
          assert.isNotNull(unsubDeliveries[0]?.unsubscribed_at);

          const removableTag = yield* client.tags.create({
            params,
            payload: { name: "Removable Trigger Tag" },
          });

          const resultTag = yield* client.tags.create({
            params,
            payload: { name: "Tag Removed Result" },
          });

          const tierField = yield* client.contactFields.create({
            params,
            payload: { key: "tier", name: "Tier", type: "text" },
          });

          const fieldResultTag = yield* client.tags.create({
            params,
            payload: { name: "Tier Upgraded Result" },
          });

          const tagRemovedAuto = yield* client.automations.create({
            params,
            payload: {
              definition: {
                entryStepId: "attach_res",
                steps: [
                  {
                    id: "attach_res",
                    kind: "add_tag",
                    nextStepId: null,
                    tagId: resultTag.id,
                  },
                ],
                trigger: {
                  kind: "tag_removed",
                  reEntry: "once",
                  tagId: removableTag.id,
                },
              },
              name: "Tag Removed Flow",
            },
          });

          const fieldChangedAuto = yield* client.automations.create({
            params,
            payload: {
              definition: {
                entryStepId: "branch_tier",
                steps: [
                  {
                    condition: {
                      fieldKey: tierField.key,
                      kind: "field_value",
                      operator: "eq",
                      value: "enterprise",
                    },
                    id: "branch_tier",
                    kind: "branch",
                    noStepId: null,
                    yesStepId: "attach_field_res",
                  },
                  {
                    id: "attach_field_res",
                    kind: "add_tag",
                    nextStepId: null,
                    tagId: fieldResultTag.id,
                  },
                ],
                trigger: {
                  fieldKey: tierField.key,
                  kind: "field_changed",
                  reEntry: "once",
                  value: null,
                },
              },
              name: "Field Changed Flow",
            },
          });

          yield* client.automations.publish({
            params: { ...params, automationId: tagRemovedAuto.id },
          });
          yield* client.automations.publish({
            params: { ...params, automationId: fieldChangedAuto.id },
          });

          const triggerContact = yield* client.contacts.create({
            params,
            payload: { email: uniqueEmail(), listIds: [list.id] },
          });

          yield* client.contacts.addTag({
            params: {
              ...params,
              contactId: triggerContact.id,
              tagId: removableTag.id,
            },
          });
          yield* client.contacts.removeTag({
            params: {
              ...params,
              contactId: triggerContact.id,
              tagId: removableTag.id,
            },
          });
          yield* client.contacts.update({
            params: { ...params, contactId: triggerContact.id },
            payload: { fields: { [tierField.key]: "enterprise" } },
          });

          yield* worker.deliverAll;

          const updatedTriggerContact = yield* client.contacts.get({
            params: { ...params, contactId: triggerContact.id },
          });

          assert.deepStrictEqual(
            updatedTriggerContact.tags.map((tag) => tag.id).toSorted(),
            [fieldResultTag.id, resultTag.id].toSorted()
          );
        }).pipe(Effect.provide(TestClock.layer()))
    );

    test.effect(
      "processes SES SNS hard bounces, 7-day 3-soft-bounce thresholds, and complaints for Automation deliveries and caches Sending Domain DNS checks for 15 minutes",
      () =>
        Effect.gen(function* sesFeedbackAndDnsCache() {
          yield* startOwnClock;

          const { client, connectionId, listId, params, url } = yield* sesSetup;
          const sesOutbox = yield* SesOutbox;
          const worker = yield* QueueWorker;
          const sql = yield* SqlClient.SqlClient;
          const zone = yield* DnsZone;

          const sesAuto = yield* client.automations.create({
            params,
            payload: {
              definition: {
                entryStepId: "send_ses",
                steps: [
                  makeSendStep({
                    fromEmail: "hello@acme.example",
                    fromName: "Acme SES",
                    html: "<p>SES Automation email</p>",
                    id: "send_ses",
                    nextStepId: null,
                    subject: "SES Automation",
                  }),
                ],
                trigger: {
                  kind: "list_joined",
                  listId,
                  reEntry: "always",
                },
              },
              name: "SES Feedback Flow",
              providerConnectionId: connectionId,
            },
          });

          yield* client.automations.publish({
            params: { ...params, automationId: sesAuto.id },
          });

          const hardBounceEmail = ContactEmail.make(uniqueEmail());
          const complaintEmail = ContactEmail.make(uniqueEmail());

          const hardBounceContact = yield* client.contacts.create({
            params,
            payload: { email: hardBounceEmail, listIds: [listId] },
          });

          yield* worker.deliverAll;
          yield* TestClock.adjust("1 second");

          const complaintContact = yield* client.contacts.create({
            params,
            payload: { email: complaintEmail, listIds: [listId] },
          });

          yield* worker.deliverAll;

          const sent = yield* sesOutbox.sent;

          const hardBounceSent = sent.find(
            (entry) => entry.email.to === hardBounceEmail
          );

          const complaintSent = sent.find(
            (entry) => entry.email.to === complaintEmail
          );

          assert.isDefined(hardBounceSent);
          assert.isDefined(complaintSent);

          const [hardBounceDelivery] = decodeDeliveryStatusRows(
            yield* sql`
              select complained_at, hard_bounced_at, provider_message_id, soft_bounced_at, unsubscribed_at
              from automation_deliveries
              where organization_id = ${params.organizationId}
                and contact_id = ${hardBounceContact.id}
            `
          );

          const [complaintDelivery] = decodeDeliveryStatusRows(
            yield* sql`
              select complained_at, hard_bounced_at, provider_message_id, soft_bounced_at, unsubscribed_at
              from automation_deliveries
              where organization_id = ${params.organizationId}
                and contact_id = ${complaintContact.id}
            `
          );

          assert.isNotNull(hardBounceDelivery?.provider_message_id);
          assert.isNotNull(complaintDelivery?.provider_message_id);

          const hardBounceStatus = yield* postSignedSns(
            url,
            notification(
              sesBounce(
                hardBounceDelivery?.provider_message_id ?? assert.fail(),
                "Permanent"
              )
            )
          );

          assert.strictEqual(hardBounceStatus, 200);

          const complaintStatus = yield* postSignedSns(
            url,
            notification(
              sesComplaint(
                complaintDelivery?.provider_message_id ?? assert.fail()
              )
            )
          );

          assert.strictEqual(complaintStatus, 200);

          const [updatedHardBounce] = decodeDeliveryStatusRows(
            yield* sql`
              select complained_at, hard_bounced_at, provider_message_id, soft_bounced_at, unsubscribed_at
              from automation_deliveries
              where organization_id = ${params.organizationId}
                and contact_id = ${hardBounceContact.id}
            `
          );

          const [updatedComplaint] = decodeDeliveryStatusRows(
            yield* sql`
              select complained_at, hard_bounced_at, provider_message_id, soft_bounced_at, unsubscribed_at
              from automation_deliveries
              where organization_id = ${params.organizationId}
                and contact_id = ${complaintContact.id}
            `
          );

          assert.isNotNull(updatedHardBounce?.hard_bounced_at);
          assert.isNotNull(updatedComplaint?.complained_at);

          const suppressions = yield* client.suppressions.list({
            params,
            query: {},
          });

          assert.strictEqual(
            suppressions.suppressions.find(
              (item) => item.email === hardBounceEmail
            )?.reason,
            "hard-bounce"
          );
          assert.strictEqual(
            suppressions.suppressions.find(
              (item) => item.email === complaintEmail
            )?.reason,
            "complaint"
          );

          yield* client.automations.pause({
            params: { ...params, automationId: sesAuto.id },
          });

          const softBounceAuto = yield* client.automations.create({
            params,
            payload: {
              definition: {
                entryStepId: "send_soft",
                steps: [
                  makeSendStep({
                    fromEmail: "hello@acme.example",
                    fromName: "Acme SES",
                    html: "<p>Soft bounce test</p>",
                    id: "send_soft",
                    nextStepId: null,
                    subject: "SES Soft Bounce",
                  }),
                ],
                trigger: {
                  eventName: "soft.bounce.trigger",
                  kind: "event_recorded",
                  reEntry: "always",
                },
              },
              name: "SES Soft Bounce Flow",
              providerConnectionId: connectionId,
            },
          });

          yield* client.automations.publish({
            params: { ...params, automationId: softBounceAuto.id },
          });

          const softEmail = ContactEmail.make(uniqueEmail());

          const softContact = yield* client.contacts.create({
            params,
            payload: { email: softEmail, listIds: [listId] },
          });

          yield* worker.deliverAll;
          yield* TestClock.adjust("1 second");

          for (let attempt = 1; attempt <= 3; attempt += 1) {
            yield* client.events.create({
              params,
              payload: { email: softEmail, name: "soft.bounce.trigger" },
            });
            yield* TestClock.adjust("1 minute");
            yield* worker.deliverAll;
          }

          const softDeliveries = decodeDeliveryStatusRows(
            yield* sql`
              select complained_at, hard_bounced_at, provider_message_id, soft_bounced_at, unsubscribed_at
              from automation_deliveries
              where organization_id = ${params.organizationId}
                and contact_id = ${softContact.id}
              order by sent_at asc
            `
          );

          assert.strictEqual(softDeliveries.length, 3);

          const nowDate = DateTime.toDateUtc(yield* DateTime.now);

          for (const delivery of softDeliveries) {
            const status = yield* postSignedSns(
              url,
              notification(
                sesBounce(
                  delivery.provider_message_id ?? assert.fail(),
                  "Transient"
                ),
                nowDate
              )
            );

            assert.strictEqual(status, 200);
          }

          const suppressionsAfterSoft = yield* client.suppressions.list({
            params,
            query: {},
          });

          assert.strictEqual(
            suppressionsAfterSoft.suppressions.find(
              (item) => item.email === softEmail
            )?.reason,
            "soft-bounce"
          );

          yield* zone.set(`${READY_SELECTOR}._domainkey.acme.example`, []);

          const cachedPublishAuto = yield* client.automations.create({
            params,
            payload: {
              definition: {
                entryStepId: "send_cached",
                steps: [
                  makeSendStep({
                    fromEmail: "hello@acme.example",
                    html: "<p>Cached DNS check</p>",
                    id: "send_cached",
                    nextStepId: null,
                    subject: "Cached DNS",
                  }),
                ],
                trigger: {
                  kind: "list_joined",
                  listId,
                  reEntry: "once",
                },
              },
              name: "Cached DNS Flow",
              providerConnectionId: connectionId,
            },
          });

          const apiKey = yield* client.apiKeys.create({
            params,
            payload: {
              name: "DNS Cache Key",
              scopes: ["automations:read", "automations:write"],
            },
          });

          const clockedClient = yield* clockedApiClient(apiKey.token);

          const publishedWithinCache = yield* clockedClient.automations.publish(
            {
              params: { ...params, automationId: cachedPublishAuto.id },
            }
          );

          assert.strictEqual(publishedWithinCache.status, "active");

          yield* TestClock.adjust("16 minutes");

          const staleDnsError = yield* clockedClient.automations
            .publish({
              params: { ...params, automationId: cachedPublishAuto.id },
            })
            .pipe(Effect.flip);

          assert.strictEqual(staleDnsError._tag, "SendingDomainNotReady");
        }).pipe(Effect.provide(TestClock.layer()))
    );

    test.effect(
      "persists optional visual editor document on Send steps across create, update, and publish",
      () =>
        Effect.gen(function* testVisualSendStepPersistence() {
          const { client, domain, list, params } = yield* setUpAutomationOrg(
            "visual-steps.example"
          );

          const validV4Document = {
            kind: "blocks",
            rows: [
              {
                columns: [
                  {
                    blocks: [
                      {
                        id: "blk_01",
                        props: {
                          content: {
                            content: [
                              {
                                content: [
                                  { text: "Visual hello", type: "text" },
                                ],
                                type: "paragraph",
                              },
                            ],
                            type: "doc",
                          },
                        },
                        type: "text",
                      },
                    ],
                    id: "col_01",
                    props: {},
                    width: 100,
                  },
                ],
                id: "row_01",
                props: {},
              },
            ],
            settings: {
              backgroundColor: "#ffffff",
              fontFamily: "Arial, Helvetica, sans-serif",
              width: 600,
            },
            version: 4,
          } as const;

          const created = yield* client.automations.create({
            params,
            payload: {
              definition: {
                entryStepId: "send_visual",
                steps: [
                  {
                    ...makeSendStep({
                      fromEmail: `hello@${domain}`,
                      html: "<p>Visual hello</p>",
                      id: "send_visual",
                      nextStepId: null,
                      subject: "Visual subject",
                    }),
                    document: validV4Document,
                  },
                ],
                trigger: {
                  kind: "list_joined",
                  listId: list.id,
                  reEntry: "once",
                },
              },
              name: "Visual Welcome",
            },
          });

          assert.include(firstSendStepDocument(created.draftDefinition.steps), {
            kind: "blocks",
            version: 7,
          });

          const reloaded = yield* client.automations.get({
            params: { ...params, automationId: created.id },
          });

          assert.include(
            firstSendStepDocument(reloaded.draftDefinition.steps),
            {
              version: 7,
            }
          );

          const published = yield* client.automations.publish({
            params: { ...params, automationId: created.id },
          });

          assert.include(
            firstSendStepDocument(published.publishedVersion?.steps ?? []),
            {
              version: 7,
            }
          );

          const updatedToHtml = yield* client.automations.update({
            params: { ...params, automationId: created.id },
            payload: {
              definition: {
                entryStepId: "send_visual",
                steps: [
                  makeSendStep({
                    fromEmail: `hello@${domain}`,
                    html: "<p>Switched to raw HTML</p>",
                    id: "send_visual",
                    nextStepId: null,
                    subject: "Visual subject",
                  }),
                ],
                trigger: {
                  kind: "list_joined",
                  listId: list.id,
                  reEntry: "once",
                },
              },
              name: "Visual Welcome",
            },
          });

          assert.isNull(
            firstSendStepDocument(updatedToHtml.draftDefinition.steps)
          );
          assert.include(
            firstSendStepDocument(updatedToHtml.publishedVersion?.steps ?? []),
            { version: 7 }
          );
        })
    );

    test.effect(
      "reads and publishes legacy draft and version JSONB rows missing document as null",
      () =>
        Effect.gen(function* testLegacySendStepWithoutDocument() {
          const { client, domain, list, params } = yield* setUpAutomationOrg(
            "legacy-steps.example"
          );

          const sql = yield* SqlClient.SqlClient;

          const legacyAuto = yield* client.automations.create({
            params,
            payload: {
              definition: {
                entryStepId: "send_legacy",
                steps: [
                  makeSendStep({
                    fromEmail: `hello@${domain}`,
                    html: "<p>Legacy HTML</p>",
                    id: "send_legacy",
                    nextStepId: null,
                    subject: "Legacy subject",
                  }),
                ],
                trigger: {
                  kind: "list_joined",
                  listId: list.id,
                  reEntry: "once",
                },
              },
              name: "Legacy Flow",
            },
          });

          yield* sql`
            update automations
            set draft_definition = jsonb_set(
              draft_definition,
              '{steps,0}',
              (draft_definition -> 'steps' -> 0) - 'document'
            )
            where organization_id = ${params.organizationId}
              and id = ${legacyAuto.id}
          `;

          const legacyLoaded = yield* client.automations.get({
            params: { ...params, automationId: legacyAuto.id },
          });

          assert.isNull(
            firstSendStepDocument(legacyLoaded.draftDefinition.steps)
          );

          const legacyListed = yield* client.automations.list({ params });
          assert.isTrue(legacyListed.some((item) => item.id === legacyAuto.id));

          const legacyPublished = yield* client.automations.publish({
            params: { ...params, automationId: legacyAuto.id },
          });

          assert.isNull(
            firstSendStepDocument(legacyPublished.publishedVersion?.steps ?? [])
          );

          yield* sql`
            update automation_versions
            set steps = jsonb_set(steps, '{0}', (steps -> 0) - 'document')
            where organization_id = ${params.organizationId}
              and automation_id = ${legacyAuto.id}
          `;

          const legacyVersionReloaded = yield* client.automations.get({
            params: { ...params, automationId: legacyAuto.id },
          });

          assert.isNull(
            firstSendStepDocument(
              legacyVersionReloaded.publishedVersion?.steps ?? []
            )
          );
        })
    );

    test.effect(
      "rejects invalid, HTML-kind, NUL-containing, and oversized combined Send step documents",
      () =>
        Effect.gen(function* testVisualSendStepValidation() {
          const { client, domain, list, params } = yield* setUpAutomationOrg(
            "visual-validation.example"
          );

          const appFetch = yield* AppFetch;

          const invalidDocError = yield* client.automations
            .create({
              params,
              payload: {
                definition: {
                  entryStepId: "send_bad",
                  steps: [
                    {
                      ...makeSendStep({
                        fromEmail: `hello@${domain}`,
                        html: "<p>Broken</p>",
                        id: "send_bad",
                        nextStepId: null,
                        subject: "Broken",
                      }),
                      document: { kind: "not-a-valid-document", version: 999 },
                    },
                  ],
                  trigger: {
                    kind: "list_joined",
                    listId: list.id,
                    reEntry: "once",
                  },
                },
                name: "Bad doc",
              },
            })
            .pipe(Effect.flip);

          assert.strictEqual(
            invalidDocError._tag,
            "AutomationInvalidDefinition"
          );

          const htmlKindError = yield* client.automations
            .create({
              params,
              payload: {
                definition: {
                  entryStepId: "send_wrong_kind",
                  steps: [
                    {
                      ...makeSendStep({
                        fromEmail: `hello@${domain}`,
                        html: "<p>Wrong kind</p>",
                        id: "send_wrong_kind",
                        nextStepId: null,
                        subject: "Wrong kind",
                      }),
                      document: {
                        html: "<p>Wrong kind</p>",
                        kind: "html",
                        settings: {},
                        version: 7,
                      },
                    },
                  ],
                  trigger: {
                    kind: "list_joined",
                    listId: list.id,
                    reEntry: "once",
                  },
                },
                name: "Wrong kind doc",
              },
            })
            .pipe(Effect.flip);

          assert.strictEqual(htmlKindError._tag, "AutomationInvalidDefinition");

          const apiKey = yield* client.apiKeys.create({
            params,
            payload: {
              name: "Visual validation key",
              scopes: ["automations:write"],
            },
          });

          const nulResponse = yield* Effect.promise(() =>
            appFetch(
              `${APP_URL}/api/organizations/${params.organizationId}/automations`,
              {
                body: JSON.stringify({
                  definition: {
                    entryStepId: "send_nul",
                    steps: [
                      {
                        ...makeSendStep({
                          fromEmail: `hello@${domain}`,
                          html: "<p>Nul</p>",
                          id: "send_nul",
                          nextStepId: null,
                          subject: "Nul",
                        }),
                        document: {
                          kind: "blocks",
                          rows: [{ note: "bad\0text" }],
                          settings: {},
                          version: 7,
                        },
                      },
                    ],
                    trigger: {
                      kind: "list_joined",
                      listId: list.id,
                      reEntry: "once",
                    },
                  },
                  name: "NUL doc",
                }),
                headers: {
                  authorization: `Bearer ${apiKey.token}`,
                  "content-type": "application/json",
                },
                method: "POST",
              }
            )
          );

          assert.strictEqual(nulResponse.status, 400);

          const oversizedBody = JSON.stringify({
            definition: {
              entryStepId: "send_big",
              steps: [
                {
                  ...makeSendStep({
                    fromEmail: `hello@${domain}`,
                    html: `<p>${"a".repeat(12_000)}</p>`,
                    id: "send_big",
                    nextStepId: null,
                    subject: "Big",
                  }),
                  document: {
                    kind: "blocks",
                    padding: "x".repeat(MAX_TEMPLATE_CONTENT_BYTES - 10_000),
                    rows: [],
                    settings: {},
                    version: 7,
                  },
                },
              ],
              trigger: {
                kind: "list_joined",
                listId: list.id,
                reEntry: "once",
              },
            },
            name: "Oversized combined doc",
          });

          assert.isBelow(oversizedBody.length, 64 * 1024);

          const oversizedResponse = yield* Effect.promise(() =>
            appFetch(
              `${APP_URL}/api/organizations/${params.organizationId}/automations`,
              {
                body: oversizedBody,
                headers: {
                  authorization: `Bearer ${apiKey.token}`,
                  "content-type": "application/json",
                },
                method: "POST",
              }
            )
          );

          assert.strictEqual(oversizedResponse.status, 400);
        })
    );

    test.effect(
      "sends a test email for a Send step with default session email, custom recipient, overrides, and automations:write API key",
      () =>
        Effect.gen(function* verifyAutomationStepTestSend() {
          const { client, domain, list, params } = yield* setUpAutomationOrg(
            "auto-test-send.example"
          );

          const outbox = yield* SmtpOutbox;
          const beforeCount = (yield* outbox.sent).length;
          const appFetch = yield* AppFetch;

          const automation = yield* client.automations.create({
            params,
            payload: {
              definition: {
                entryStepId: "send_1",
                steps: [
                  makeSendStep({
                    fromEmail: `hello@${domain}`,
                    html: "<p>Hi {{ email }}</p>",
                    id: "send_1",
                    nextStepId: null,
                    subject: "Saved subject",
                  }),
                ],
                trigger: {
                  kind: "list_joined",
                  listId: list.id,
                  reEntry: "once",
                },
              },
              name: "Test Send Flow",
            },
          });

          const sentDefault = yield* client.automations.testSend({
            params: { ...params, automationId: automation.id },
            payload: {
              stepId: "send_1",
            },
          });

          assert.isTrue(sentDefault.messageId.length > 0);

          const sentCustom = yield* client.automations.testSend({
            params: { ...params, automationId: automation.id },
            payload: {
              html: "<p>Draft override</p>",
              stepId: "send_1",
              subject: "Override subject",
              to: "custom@example.com",
            },
          });

          assert.isTrue(sentCustom.messageId.length > 0);

          const apiKey = yield* client.apiKeys.create({
            params,
            payload: {
              name: "Automation test sender",
              scopes: ["automations:write"],
            },
          });

          const missingToRes = yield* Effect.promise(() =>
            appFetch(
              `${APP_URL}/api/organizations/${params.organizationId}/automations/${automation.id}/test-send`,
              {
                body: JSON.stringify({ stepId: "send_1" }),
                headers: {
                  authorization: `Bearer ${apiKey.token}`,
                  "content-type": "application/json",
                },
                method: "POST",
              }
            )
          );

          assert.strictEqual(missingToRes.status, 422);

          const keySendRes = yield* Effect.promise(() =>
            appFetch(
              `${APP_URL}/api/organizations/${params.organizationId}/automations/${automation.id}/test-send`,
              {
                body: JSON.stringify({
                  stepId: "send_1",
                  to: "apikey@example.com",
                }),
                headers: {
                  authorization: `Bearer ${apiKey.token}`,
                  "content-type": "application/json",
                },
                method: "POST",
              }
            )
          );

          assert.strictEqual(keySendRes.status, 200);

          const recorded = (yield* outbox.sent).slice(beforeCount);

          assert.strictEqual(recorded.length, 3);
          assert.strictEqual(recorded[1]?.email.to, "custom@example.com");
          assert.strictEqual(
            recorded[1]?.email.subject,
            "[Test] Override subject"
          );
          assert.strictEqual(recorded[2]?.email.to, "apikey@example.com");

          const unsavedMissing = yield* client.automations
            .testSend({
              params: { ...params, automationId: automation.id },
              payload: {
                stepId: "send_unsaved",
                to: "unsaved@example.com",
              },
            })
            .pipe(Effect.flip);

          assert.strictEqual(
            unsavedMissing._tag,
            "AutomationInvalidDefinition"
          );

          const nonSendStep = yield* client.automations.create({
            params,
            payload: {
              definition: {
                entryStepId: "wait_1",
                steps: [
                  {
                    id: "wait_1",
                    kind: "wait",
                    nextStepId: null,
                    schedule: { amount: 1, kind: "duration", unit: "hours" },
                  },
                ],
                trigger: {
                  kind: "list_joined",
                  listId: list.id,
                  reEntry: "once",
                },
              },
              name: "Wait Only Flow",
            },
          });

          const nonSendResult = yield* client.automations
            .testSend({
              params: { ...params, automationId: nonSendStep.id },
              payload: {
                fromEmail: `hello@${domain}`,
                html: "<p>Should fail</p>",
                stepId: "wait_1",
                subject: "Should fail",
                to: "unsaved@example.com",
              },
            })
            .pipe(Effect.flip);

          assert.strictEqual(nonSendResult._tag, "AutomationInvalidDefinition");

          const sentUnsaved = yield* client.automations.testSend({
            params: { ...params, automationId: automation.id },
            payload: {
              fromEmail: `hello@${domain}`,
              html: "<p>Unsaved step body</p>",
              stepId: "send_unsaved",
              subject: "Unsaved step subject",
              to: "unsaved@example.com",
            },
          });

          assert.isTrue(sentUnsaved.messageId.length > 0);

          const afterUnsaved = (yield* outbox.sent).slice(beforeCount);
          assert.strictEqual(afterUnsaved.length, 4);
          assert.strictEqual(afterUnsaved[3]?.email.to, "unsaved@example.com");
          assert.strictEqual(
            afterUnsaved[3]?.email.subject,
            "[Test] Unsaved step subject"
          );
        })
    );

    test.effect(
      "simulates draft and live versions read-only with branch evaluation, opt-out/suppression handling, and zero side effects",
      () =>
        Effect.gen(function* simulateAutomationTest() {
          const { client, domain, params } = yield* setUpAutomationOrg(
            "sim-automation.example"
          );

          const outbox = yield* SmtpOutbox;
          const sentBefore = (yield* outbox.sent).length;

          const list = yield* newList({ client, params }, "Simulation List");

          const vipTag = yield* client.tags.create({
            params,
            payload: { name: "vip" },
          });

          const eligibleContact = yield* client.contacts.create({
            params,
            payload: {
              email: uniqueEmail(),
              listIds: [list.id],
            },
          });

          yield* client.contacts.addTag({
            params: {
              ...params,
              contactId: eligibleContact.id,
              tagId: vipTag.id,
            },
          });

          const suppressedEmail = uniqueEmail();

          const suppressedContact = yield* client.contacts.create({
            params,
            payload: {
              email: suppressedEmail,
              listIds: [list.id],
            },
          });

          yield* client.contacts.addTag({
            params: {
              ...params,
              contactId: suppressedContact.id,
              tagId: vipTag.id,
            },
          });

          yield* client.suppressions.add({
            params,
            payload: { emails: [suppressedEmail] },
          });

          const optedOutContact = yield* client.contacts.create({
            params,
            payload: {
              email: uniqueEmail(),
              listIds: [list.id],
            },
          });

          yield* client.contacts.addTag({
            params: {
              ...params,
              contactId: optedOutContact.id,
              tagId: vipTag.id,
            },
          });

          const sql = yield* SqlClient.SqlClient;
          yield* sql`
            update contacts
            set opted_out_at = now()
            where organization_id = ${params.organizationId}
              and id = ${optedOutContact.id}
          `;

          const automation = yield* client.automations.create({
            params,
            payload: {
              definition: {
                entryStepId: "wait_1",
                steps: [
                  {
                    id: "wait_1",
                    kind: "wait",
                    nextStepId: "branch_1",
                    schedule: { amount: 2, kind: "duration", unit: "days" },
                  },
                  {
                    condition: { kind: "has_tag", tagId: vipTag.id },
                    id: "branch_1",
                    kind: "branch",
                    noStepId: "exit_no",
                    yesStepId: "send_vip",
                  },
                  {
                    fromEmail: `hello@${domain}`,
                    fromName: "Acme",
                    html: "<p>Welcome VIP</p>",
                    id: "send_vip",
                    kind: "send",
                    nextStepId: "exit_yes",
                    providerConnectionId: null,
                    replyTo: null,
                    subject: "VIP Welcome",
                    text: "Welcome VIP",
                    trackClicks: false,
                    trackOpens: false,
                  },
                  {
                    id: "exit_yes",
                    kind: "exit",
                  },
                  {
                    id: "exit_no",
                    kind: "exit",
                  },
                ],
                trigger: {
                  kind: "list_joined",
                  listId: list.id,
                  reEntry: "once",
                },
              },
              name: "Simulate Flow",
            },
          });

          const liveBeforePublish = yield* client.automations
            .simulate({
              params: { ...params, automationId: automation.id },
              payload: { contactId: eligibleContact.id, version: "live" },
            })
            .pipe(Effect.flip);

          assert.strictEqual(
            liveBeforePublish._tag,
            "AutomationVersionNotFound"
          );

          const draftEligible = yield* client.automations.simulate({
            params: { ...params, automationId: automation.id },
            payload: { contactId: eligibleContact.id },
          });

          assert.strictEqual(draftEligible.version, "draft");
          assert.strictEqual(draftEligible.versionNumber, null);
          assert.strictEqual(draftEligible.eligible, true);
          assert.strictEqual(draftEligible.optedOut, false);
          assert.strictEqual(draftEligible.suppressedReason, null);
          assert.strictEqual(draftEligible.stopReason, null);
          assert.deepStrictEqual(
            draftEligible.steps.map((step) => ({
              kind: step.kind,
              outcome: step.outcome,
              stepId: step.stepId,
            })),
            [
              { kind: "trigger", outcome: "enters", stepId: null },
              { kind: "wait", outcome: "waiting", stepId: "wait_1" },
              { kind: "branch", outcome: "yes-branch", stepId: "branch_1" },
              { kind: "send", outcome: "would-send", stepId: "send_vip" },
              { kind: "exit", outcome: "exits", stepId: "exit_yes" },
            ]
          );

          const draftSuppressed = yield* client.automations.simulate({
            params: { ...params, automationId: automation.id },
            payload: { contactId: suppressedContact.id },
          });

          assert.strictEqual(draftSuppressed.eligible, false);
          assert.strictEqual(draftSuppressed.suppressedReason, "manual");
          assert.strictEqual(draftSuppressed.steps[0]?.outcome, "stopped");
          assert.deepStrictEqual(
            draftSuppressed.steps.map((entry) => ({
              kind: entry.kind,
              outcome: entry.outcome,
              stepId: entry.stepId,
            })),
            [
              { kind: "trigger", outcome: "stopped", stepId: null },
              { kind: "wait", outcome: "waiting", stepId: "wait_1" },
              { kind: "branch", outcome: "yes-branch", stepId: "branch_1" },
              { kind: "send", outcome: "skipped", stepId: "send_vip" },
            ]
          );

          const draftOptedOut = yield* client.automations.simulate({
            params: { ...params, automationId: automation.id },
            payload: { contactId: optedOutContact.id },
          });

          assert.strictEqual(draftOptedOut.eligible, false);
          assert.strictEqual(draftOptedOut.optedOut, true);
          assert.strictEqual(draftOptedOut.steps[0]?.outcome, "stopped");
          assert.strictEqual(draftOptedOut.steps.at(-1)?.kind, "send");
          assert.strictEqual(draftOptedOut.steps.at(-1)?.outcome, "skipped");

          const published = yield* client.automations.publish({
            params: { ...params, automationId: automation.id },
          });

          const liveEligible = yield* client.automations.simulate({
            params: { ...params, automationId: automation.id },
            payload: { contactId: eligibleContact.id, version: "live" },
          });

          assert.strictEqual(liveEligible.version, "live");
          assert.strictEqual(
            liveEligible.versionNumber,
            published.publishedVersion?.versionNumber ?? null
          );

          const runs = yield* client.automations.listRuns({
            params: { ...params, automationId: automation.id },
            query: {},
          });

          assert.strictEqual(runs.total, 0);
          assert.strictEqual(runs.versions.length, 1);
          assert.strictEqual(
            runs.versions[0]?.id,
            published.publishedVersionId
          );
          assert.strictEqual((yield* outbox.sent).length, sentBefore);
        })
    );

    test.effect(
      "lists version summaries, filters runs by stepId, and returns failed counts in step-counts",
      () =>
        Effect.gen(function* runEnhancementsTest() {
          const { client, domain, params } = yield* setUpAutomationOrg(
            "runs-enhance.example"
          );

          const list = yield* newList({ client, params }, "Runs Filter List");

          const contactA = yield* client.contacts.create({
            params,
            payload: { email: uniqueEmail(), listIds: [list.id] },
          });

          const contactB = yield* client.contacts.create({
            params,
            payload: { email: uniqueEmail(), listIds: [list.id] },
          });

          const automation = yield* client.automations.create({
            params,
            payload: {
              definition: {
                entryStepId: "send_1",
                steps: [
                  {
                    fromEmail: `hello@${domain}`,
                    fromName: "Acme",
                    html: "<p>Step 1</p>",
                    id: "send_1",
                    kind: "send",
                    nextStepId: "wait_1",
                    providerConnectionId: null,
                    replyTo: null,
                    subject: "Step 1",
                    text: "Step 1",
                    trackClicks: false,
                    trackOpens: false,
                  },
                  {
                    id: "wait_1",
                    kind: "wait",
                    nextStepId: null,
                    schedule: { amount: 1, kind: "duration", unit: "days" },
                  },
                ],
                trigger: {
                  kind: "list_joined",
                  listId: list.id,
                  reEntry: "once",
                },
              },
              name: "Runs Filter Flow",
            },
          });

          const published = yield* client.automations.publish({
            params: { ...params, automationId: automation.id },
          });

          const versionId = published.publishedVersionId;

          if (versionId === null) {
            assert.fail("Expected published versionId");
          }

          const sql = yield* SqlClient.SqlClient;
          const runAId = "aur_01h455vb4pex5vsknk084sn901";
          const runBId = "aur_01h455vb4pex5vsknk084sn902";

          yield* sql`
            insert into automation_runs (
              id, organization_id, automation_id, version_id, contact_id,
              status, current_step_id, hop_depth, trigger_context, completed_at
            ) values
              (${runAId}, ${params.organizationId}, ${automation.id}, ${versionId}, ${contactA.id}, 'failed', 'send_1', 0, '{}'::jsonb, now()),
              (${runBId}, ${params.organizationId}, ${automation.id}, ${versionId}, ${contactB.id}, 'waiting', 'wait_1', 0, '{}'::jsonb, null)
          `;

          yield* sql`
            insert into automation_run_steps (
              organization_id, run_id, step_id, status, detail
            ) values
              (${params.organizationId}, ${runAId}, 'send_1', 'failed', 'SMTP rejected'),
              (${params.organizationId}, ${runBId}, 'send_1', 'completed', null)
          `;

          yield* sql`
            update automation_step_counts
            set failed = 1
            where organization_id = ${params.organizationId}
              and automation_id = ${automation.id}
              and version_id = ${versionId}
              and step_id = 'send_1'
          `;

          const filteredByWait = yield* client.automations.listRuns({
            params: { ...params, automationId: automation.id },
            query: { stepId: "wait_1" },
          });

          assert.strictEqual(filteredByWait.total, 1);
          assert.strictEqual(filteredByWait.runs[0]?.id, runBId);
          assert.strictEqual(filteredByWait.versions.length, 1);
          assert.strictEqual(filteredByWait.versions[0]?.id, versionId);
          assert.strictEqual(filteredByWait.versions[0]?.versionNumber, 1);

          const filteredBySend = yield* client.automations.listRuns({
            params: { ...params, automationId: automation.id },
            query: { stepId: "send_1" },
          });

          assert.strictEqual(filteredBySend.total, 2);

          const counts = yield* client.automations.getStepCounts({
            params: { ...params, automationId: automation.id },
            query: { versionId },
          });

          const sendCount = counts.find((row) => row.stepId === "send_1");
          const waitCount = counts.find((row) => row.stepId === "wait_1");

          assert.strictEqual(sendCount?.failed, 1);
          assert.strictEqual(waitCount?.failed, 0);
        })
    );

    test.effect(
      "keeps a paused Automation paused when republished, suppresses no-op field_changed triggers, and keeps archive step counts with exited <= entered",
      () =>
        Effect.gen(function* testPausedRepublishNoOpFieldAndArchiveCounts() {
          const { client, params } = yield* setUpAutomationOrg(
            "paused-republish.example"
          );

          const field = yield* client.contactFields.create({
            params,
            payload: { key: "tier", name: "Tier", type: "text" },
          });

          const list = yield* newList({ client, params }, "Archive Count List");

          const contact = yield* client.contacts.create({
            params,
            payload: {
              email: uniqueEmail(),
              fields: { [field.key]: "gold" },
              listIds: [list.id],
            },
          });

          const automation = yield* client.automations.create({
            params,
            payload: {
              definition: {
                entryStepId: "wait_1",
                steps: [
                  {
                    id: "wait_1",
                    kind: "wait",
                    nextStepId: null,
                    schedule: { amount: 1, kind: "duration", unit: "days" },
                  },
                ],
                trigger: {
                  fieldKey: field.key,
                  kind: "field_changed",
                  reEntry: "always",
                  value: null,
                },
              },
              name: "Tier Watcher",
            },
          });

          const publishedV1 = yield* client.automations.publish({
            params: { ...params, automationId: automation.id },
          });

          assert.strictEqual(publishedV1.status, "active");

          const paused = yield* client.automations.pause({
            params: { ...params, automationId: automation.id },
          });

          assert.strictEqual(paused.status, "paused");

          yield* client.automations.update({
            params: { ...params, automationId: automation.id },
            payload: {
              definition: {
                entryStepId: "wait_1",
                steps: [
                  {
                    id: "wait_1",
                    kind: "wait",
                    nextStepId: null,
                    schedule: { amount: 2, kind: "duration", unit: "days" },
                  },
                ],
                trigger: {
                  fieldKey: field.key,
                  kind: "field_changed",
                  reEntry: "always",
                  value: null,
                },
              },
              name: "Tier Watcher",
            },
          });

          const republished = yield* client.automations.publish({
            params: { ...params, automationId: automation.id },
          });

          assert.strictEqual(republished.status, "paused");
          assert.strictEqual(republished.publishedVersion?.versionNumber, 2);

          const resumed = yield* client.automations.resume({
            params: { ...params, automationId: automation.id },
          });

          assert.strictEqual(resumed.status, "active");

          yield* client.contacts.update({
            params: { ...params, contactId: contact.id },
            payload: { fields: { [field.key]: "gold" } },
          });

          const runsAfterNoOp = yield* client.automations.listRuns({
            params: { ...params, automationId: automation.id },
            query: {},
          });

          assert.strictEqual(runsAfterNoOp.total, 0);

          yield* client.contacts.update({
            params: { ...params, contactId: contact.id },
            payload: { fields: { [field.key]: "platinum" } },
          });

          const runsAfterChange = yield* client.automations.listRuns({
            params: { ...params, automationId: automation.id },
            query: {},
          });

          assert.strictEqual(runsAfterChange.total, 1);

          yield* client.automations.archive({
            params: { ...params, automationId: automation.id },
          });

          const versionId = republished.publishedVersionId;

          if (versionId === null) {
            assert.fail("Expected published versionId");
          }

          const stepCounts = yield* client.automations.getStepCounts({
            params: { ...params, automationId: automation.id },
            query: { versionId },
          });

          const waitCounts = stepCounts.find((row) => row.stepId === "wait_1");

          assert.isDefined(waitCounts);
          assert.strictEqual(waitCounts?.exited, 1);
          assert.isAtMost(waitCounts?.exited ?? 0, waitCounts?.entered ?? 0);
        })
    );

    test.effect(
      "supports create, update, list, publish, simulate, and run for an Automation with a wait-until step",
      () =>
        Effect.gen(function* waitUntilEndToEnd() {
          const nowMs = yield* startOwnClock;
          const now = DateTime.makeUnsafe(nowMs);
          const initialUntil = DateTime.addDuration(now, "2 hours");
          const updatedUntil = DateTime.addDuration(now, "4 hours");

          const { client, list, params } = yield* setUpAutomationOrg(
            "wait-until-flow.example"
          );

          const worker = yield* QueueWorker;

          const doneTag = yield* client.tags.create({
            params,
            payload: { name: "After Until" },
          });

          const created = yield* client.automations.create({
            params,
            payload: {
              definition: {
                entryStepId: "wait_until_1",
                steps: [
                  {
                    id: "wait_until_1",
                    kind: "wait",
                    nextStepId: "tag_1",
                    schedule: { kind: "until", until: initialUntil },
                  },
                  {
                    id: "tag_1",
                    kind: "add_tag",
                    nextStepId: null,
                    tagId: doneTag.id,
                  },
                ],
                trigger: {
                  kind: "list_joined",
                  listId: list.id,
                  reEntry: "once",
                },
              },
              name: "Wait Until Launch",
            },
          });

          const updated = yield* client.automations.update({
            params: { ...params, automationId: created.id },
            payload: {
              definition: {
                entryStepId: "wait_until_1",
                steps: [
                  {
                    id: "wait_until_1",
                    kind: "wait",
                    nextStepId: "tag_1",
                    schedule: { kind: "until", until: updatedUntil },
                  },
                  {
                    id: "tag_1",
                    kind: "add_tag",
                    nextStepId: null,
                    tagId: doneTag.id,
                  },
                ],
                trigger: {
                  kind: "list_joined",
                  listId: list.id,
                  reEntry: "once",
                },
              },
              name: "Wait Until Launch",
            },
          });

          const [updatedWait] = updated.draftDefinition.steps;

          assert.strictEqual(updatedWait?.kind, "wait");

          if (
            updatedWait?.kind === "wait" &&
            updatedWait.schedule.kind === "until"
          ) {
            assert.strictEqual(
              DateTime.toEpochMillis(updatedWait.schedule.until),
              DateTime.toEpochMillis(updatedUntil)
            );
          }

          const listed = yield* client.automations.list({ params });

          assert.isTrue(listed.some((item) => item.id === created.id));

          yield* client.automations.publish({
            params: { ...params, automationId: created.id },
          });

          const contact = yield* client.contacts.create({
            params,
            payload: {
              email: uniqueEmail(),
              listIds: [list.id],
            },
          });

          const simulated = yield* client.automations.simulate({
            params: { ...params, automationId: created.id },
            payload: { contactId: contact.id, version: "live" },
          });

          assert.strictEqual(simulated.eligible, true);
          assert.strictEqual(simulated.steps[1]?.kind, "wait");
          assert.strictEqual(simulated.steps[1]?.outcome, "waiting");

          yield* worker.deliverAll;

          const waitingRuns = yield* client.automations.listRuns({
            params: { ...params, automationId: created.id },
            query: {},
          });

          const [waitingRun] = waitingRuns.runs;

          assert.strictEqual(waitingRuns.total, 1);
          assert.strictEqual(waitingRun?.status, "waiting");
          assert.strictEqual(
            waitingRun?.wakeAt === null || waitingRun?.wakeAt === undefined
              ? null
              : DateTime.toEpochMillis(waitingRun.wakeAt),
            DateTime.toEpochMillis(updatedUntil)
          );

          yield* TestClock.adjust("4 hours");
          yield* worker.deliverAll;

          const finishedRuns = yield* client.automations.listRuns({
            params: { ...params, automationId: created.id },
            query: {},
          });

          assert.strictEqual(finishedRuns.runs[0]?.status, "completed");

          const refreshedContact = yield* client.contacts.get({
            params: { ...params, contactId: contact.id },
          });

          assert.isTrue(
            refreshedContact.tags.some((tag) => tag.id === doneTag.id)
          );
        }).pipe(Effect.provide(TestClock.layer()))
    );

    test.effect(
      "refuses deleting a List with 409 ListInUse when an older pinned version has an active waiting Run after republishing to another trigger",
      () =>
        Effect.gen(function* pinnedVersionBlocksListDelete() {
          yield* startOwnClock;

          const owner = yield* setUpAutomationOrg("pinned-list-delete.example");

          const { client, list: oldList, params } = owner;

          const otherList = yield* newList(owner, "New Trigger List");

          const worker = yield* QueueWorker;

          const automation = yield* client.automations.create({
            params,
            payload: {
              definition: {
                entryStepId: "wait_1",
                steps: [
                  {
                    id: "wait_1",
                    kind: "wait",
                    nextStepId: null,
                    schedule: { amount: 2, kind: "duration", unit: "days" },
                  },
                ],
                trigger: {
                  kind: "list_joined",
                  listId: oldList.id,
                  reEntry: "once",
                },
              },
              name: "Republished List Flow",
            },
          });

          yield* client.automations.publish({
            params: { ...params, automationId: automation.id },
          });

          yield* client.contacts.create({
            params,
            payload: {
              email: uniqueEmail(),
              listIds: [oldList.id],
            },
          });

          yield* worker.deliverAll;

          const waitingRuns = yield* client.automations.listRuns({
            params: { ...params, automationId: automation.id },
            query: {},
          });

          assert.strictEqual(waitingRuns.total, 1);
          assert.strictEqual(waitingRuns.runs[0]?.status, "waiting");

          yield* client.automations.update({
            params: { ...params, automationId: automation.id },
            payload: {
              definition: {
                entryStepId: "wait_1",
                steps: [
                  {
                    id: "wait_1",
                    kind: "wait",
                    nextStepId: null,
                    schedule: { amount: 2, kind: "duration", unit: "days" },
                  },
                ],
                trigger: {
                  kind: "list_joined",
                  listId: otherList.id,
                  reEntry: "once",
                },
              },
              name: "Republished List Flow",
            },
          });

          const republished = yield* client.automations.publish({
            params: { ...params, automationId: automation.id },
          });

          assert.strictEqual(republished.publishedVersion?.versionNumber, 2);

          const blocked = yield* client.lists
            .remove({ params: { ...params, listId: oldList.id } })
            .pipe(Effect.flip);

          assert.strictEqual(blocked._tag, "ListInUse");

          if (blocked._tag === "ListInUse") {
            assert.deepStrictEqual(blocked.automations, [
              {
                id: automation.id,
                name: "Republished List Flow",
                status: "active",
              },
            ]);
          }
        }).pipe(Effect.provide(TestClock.layer()))
    );

    test.effect(
      "does not re-trigger field_changed Automations when an update_field step writes the same non-null value already stored on the Contact",
      () =>
        Effect.gen(function* unchangedUpdateFieldDoesNotRetrigger() {
          yield* startOwnClock;

          const { client, params } = yield* setUpAutomationOrg(
            "unchanged-field-step.example"
          );

          const worker = yield* QueueWorker;

          const planField = yield* client.contactFields.create({
            params,
            payload: {
              key: "plan",
              name: "Plan",
              type: "text",
            },
          });

          const triggerTag = yield* client.tags.create({
            params,
            payload: { name: "Trigger Update" },
          });

          const watcherTag = yield* client.tags.create({
            params,
            payload: { name: "Field Changed" },
          });

          const watcher = yield* client.automations.create({
            params,
            payload: {
              definition: {
                entryStepId: "tag_watched",
                steps: [
                  {
                    id: "tag_watched",
                    kind: "add_tag",
                    nextStepId: null,
                    tagId: watcherTag.id,
                  },
                ],
                trigger: {
                  fieldKey: planField.key,
                  kind: "field_changed",
                  reEntry: "always",
                  value: null,
                },
              },
              name: "Plan Change Watcher",
            },
          });

          const updater = yield* client.automations.create({
            params,
            payload: {
              definition: {
                entryStepId: "update_plan",
                steps: [
                  {
                    fieldKey: planField.key,
                    id: "update_plan",
                    kind: "update_field",
                    nextStepId: null,
                    value: "pro",
                  },
                ],
                trigger: {
                  kind: "tag_added",
                  reEntry: "once",
                  tagId: triggerTag.id,
                },
              },
              name: "Same Value Updater",
            },
          });

          const contact = yield* client.contacts.create({
            params,
            payload: {
              email: uniqueEmail(),
              fields: { [planField.key]: "pro" },
            },
          });

          yield* client.automations.publish({
            params: { ...params, automationId: watcher.id },
          });
          yield* client.automations.publish({
            params: { ...params, automationId: updater.id },
          });

          yield* client.contacts.addTag({
            params: {
              ...params,
              contactId: contact.id,
              tagId: triggerTag.id,
            },
          });

          yield* worker.deliverAll;

          const updaterRuns = yield* client.automations.listRuns({
            params: { ...params, automationId: updater.id },
            query: {},
          });

          assert.strictEqual(updaterRuns.total, 1);
          assert.strictEqual(updaterRuns.runs[0]?.status, "completed");

          const watcherRuns = yield* client.automations.listRuns({
            params: { ...params, automationId: watcher.id },
            query: {},
          });

          assert.strictEqual(watcherRuns.total, 0);
        }).pipe(Effect.provide(TestClock.layer()))
    );
  }
);
