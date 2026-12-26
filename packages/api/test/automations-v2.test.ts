import { assert, layer } from "@effect/vitest";
import { SmtpOutbox } from "@repo/core/testing";
import { ContactEmail } from "@repo/domain";
import { Effect, Schema } from "effect";
import { SqlClient } from "effect/sql";
import { TestClock } from "effect/testing";

import { ownOrganization, startOwnClock, uniqueEmail } from "./accounts.ts";
import { newList } from "./campaign-emails.ts";
import { AppFetchWithClock, QueueWorker, TestApp } from "./harness.ts";
import { addReadySendingDomain } from "./ready-sending-domain.ts";

const FAST_SMTP = {
  from: { email: "hello@acme.example", name: "Acme" },
  name: "Automation v2 SMTP",
  smtp: { host: "smtp.acme.example", port: 587, security: "starttls" },
} as const;

const TRACK_OPEN_SRC = /src="(?<url>https?:\/\/[^"]+\/t\/o\?[^"]+)"/u;
const TRACK_CLICK_HREF = /href="(?<url>https?:\/\/[^"]+\/t\/c\?[^"]+)"/u;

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

const setUpAutomationOrg = (domain = "v2.example") =>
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

    return { ...owner, connection, domain, list, sendingDomain };
  });

const makeSendStep = (input: {
  readonly fromEmail: string;
  readonly html: string;
  readonly id: string;
  readonly nextStepId: string | null;
  readonly preheader?: string | null;
  readonly subject: string;
  readonly text?: string | null;
  readonly trackClicks?: boolean;
  readonly trackOpens?: boolean;
}) => ({
  fromEmail: input.fromEmail,
  fromName: "Acme",
  html: input.html,
  id: input.id,
  kind: "send" as const,
  nextStepId: input.nextStepId,
  preheader: input.preheader ?? null,
  providerConnectionId: null,
  replyTo: null,
  subject: input.subject,
  text: input.text ?? null,
  trackClicks: input.trackClicks ?? false,
  trackOpens: input.trackOpens ?? false,
});

const decodeConsentSourceRows = Schema.decodeUnknownSync(
  Schema.Array(
    Schema.Struct({
      action: Schema.String,
      source: Schema.String,
    })
  )
);

const decodeWaitCountRows = Schema.decodeUnknownSync(
  Schema.Array(Schema.Struct({ count: Schema.NumberFromString }))
);

layer(TestApp, { timeout: "3 minutes" })(
  "Automations v2 (event.*, wait_for_event, Exit-on-Event Goal, list & A/B steps)",
  (test) => {
    test.effect(
      "renders event.* merge tags across subject, preheader, HTML, and plain text with escaping, fallbacks, prototype guards, and dry-run simulation",
      () =>
        Effect.gen(function* testEventMergeTags() {
          yield* startOwnClock;

          const { client, domain, list, params } =
            yield* setUpAutomationOrg("event-tags.example");

          const outbox = yield* SmtpOutbox;
          const worker = yield* QueueWorker;

          const automation = yield* client.automations.create({
            params,
            payload: {
              definition: {
                entryStepId: "send_receipt",
                steps: [
                  makeSendStep({
                    fromEmail: `hello@${domain}`,
                    html: '<p>Order {{ event.order_id }} on {{ event.plan }} ({{ event.xss }}). Fallback: {{ event.missing | default: "none" }} Proto: {{ event.__proto__ | default: "safe" }} {{ event.constructor | default: "safe" }}</p>',
                    id: "send_receipt",
                    nextStepId: null,
                    preheader:
                      "Plan {{ event.plan | default: 'Basic' }} — {{ event.order_id }}",
                    subject:
                      "Receipt {{ event.order_id }} ({{ event.plan | default: 'Starter' }})",
                    text: "Order {{ event.order_id }} raw={{ event.xss }} fallback={{ event.missing | default: 'none' }}",
                  }),
                ],
                trigger: {
                  eventName: "checkout_started",
                  kind: "event_recorded",
                  reEntry: "once",
                },
              },
              name: "Event Tags Email",
            },
          });

          yield* client.automations.publish({
            params: { ...params, automationId: automation.id },
          });

          const email = ContactEmail.make(uniqueEmail());

          const contact = yield* client.contacts.create({
            params,
            payload: { email, listIds: [list.id] },
          });

          const sim = yield* client.automations.simulate({
            params: { ...params, automationId: automation.id },
            payload: {
              contactId: contact.id,
              eventProperties: {
                order_id: "ORD-SIM-1",
                plan: "Pro",
                xss: "<b>bold</b>",
              },
              version: "live",
            },
          });

          const simSendStep = sim.steps.find(
            (step) => step.stepId === "send_receipt"
          );

          assert.isDefined(simSendStep?.emailPreview);
          assert.strictEqual(
            simSendStep?.emailPreview?.subject,
            "Receipt ORD-SIM-1 (Pro)"
          );
          assert.strictEqual(
            simSendStep?.emailPreview?.preheader,
            "Plan Pro — ORD-SIM-1"
          );
          assert.include(
            simSendStep?.emailPreview?.text ?? "",
            "Order ORD-SIM-1 raw=<b>bold</b> fallback=none"
          );

          yield* client.events.create({
            params,
            payload: {
              email,
              name: "checkout_started",
              properties: {
                order_id: "ORD-77",
                plan: "Agency",
                xss: '<script>alert("x")</script>',
              },
            },
          });

          yield* worker.deliverAll;

          const sent = (yield* outbox.sent).find(
            (entry) => entry.email.to === email
          );

          assert.isDefined(sent);
          assert.strictEqual(sent?.email.subject, "Receipt ORD-77 (Agency)");
          assert.include(sent?.email.html ?? "", "Plan Agency — ORD-77");
          assert.include(
            sent?.email.html ?? "",
            "&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;"
          );
          assert.include(
            sent?.email.html ?? "",
            "Fallback: none Proto: safe safe"
          );
          assert.include(
            sent?.email.text ?? "",
            'Order ORD-77 raw=<script>alert("x")</script> fallback=none'
          );
        }).pipe(Effect.provide(TestClock.layer()))
    );

    test.effect(
      "resolves wait_for_event custom event wake, timeout branch, duplicate no-op, and single-winner event-vs-timeout race atomically",
      () =>
        Effect.gen(function* testWaitForEventCustom() {
          yield* startOwnClock;

          const { client, list, params } = yield* setUpAutomationOrg(
            "wait-custom.example"
          );

          const worker = yield* QueueWorker;
          const sql = yield* SqlClient.SqlClient;

          const matchedTag = yield* client.tags.create({
            params,
            payload: { name: "Converted" },
          });

          const timedOutTag = yield* client.tags.create({
            params,
            payload: { name: "Timed Out" },
          });

          const automation = yield* client.automations.create({
            params,
            payload: {
              definition: {
                entryStepId: "wait_paid",
                steps: [
                  {
                    condition: {
                      eventName: "invoice_paid",
                      kind: "event_recorded",
                      propertyFilter: {
                        operator: "gte",
                        propertyKey: "amount",
                        value: 50,
                      },
                    },
                    id: "wait_paid",
                    kind: "wait_for_event",
                    matchedStepId: "tag_matched",
                    timeout: { amount: 1, kind: "duration", unit: "hours" },
                    timeoutStepId: "tag_timeout",
                  },
                  {
                    id: "tag_matched",
                    kind: "add_tag",
                    nextStepId: null,
                    tagId: matchedTag.id,
                  },
                  {
                    id: "tag_timeout",
                    kind: "add_tag",
                    nextStepId: null,
                    tagId: timedOutTag.id,
                  },
                ],
                trigger: {
                  kind: "list_joined",
                  listId: list.id,
                  reEntry: "once",
                },
              },
              name: "Invoice Wait",
            },
          });

          yield* client.automations.publish({
            params: { ...params, automationId: automation.id },
          });

          const matchedContact = yield* client.contacts.create({
            params,
            payload: {
              email: ContactEmail.make(uniqueEmail()),
              listIds: [list.id],
            },
          });

          const timedOutContact = yield* client.contacts.create({
            params,
            payload: {
              email: ContactEmail.make(uniqueEmail()),
              listIds: [list.id],
            },
          });

          const raceContact = yield* client.contacts.create({
            params,
            payload: {
              email: ContactEmail.make(uniqueEmail()),
              listIds: [list.id],
            },
          });

          yield* worker.deliverAll;

          yield* client.events.create({
            params,
            payload: {
              email: matchedContact.email,
              name: "invoice_paid",
              properties: { amount: 10 },
            },
          });
          yield* worker.deliverAll;

          const stillWaiting = yield* client.contacts.get({
            params: { ...params, contactId: matchedContact.id },
          });

          assert.deepStrictEqual(stillWaiting.tags, []);

          yield* client.events.create({
            params,
            payload: {
              email: matchedContact.email,
              name: "invoice_paid",
              properties: { amount: 99 },
            },
          });
          yield* client.events.create({
            params,
            payload: {
              email: matchedContact.email,
              name: "invoice_paid",
              properties: { amount: 120 },
            },
          });
          yield* worker.deliverAll;

          const afterMatch = yield* client.contacts.get({
            params: { ...params, contactId: matchedContact.id },
          });

          assert.deepStrictEqual(
            afterMatch.tags.map((t) => t.id),
            [matchedTag.id]
          );

          yield* TestClock.adjust("61 minutes");

          yield* Effect.all(
            [
              client.events.create({
                params,
                payload: {
                  email: raceContact.email,
                  name: "invoice_paid",
                  properties: { amount: 75 },
                },
              }),
              worker.deliverAll,
            ],
            { concurrency: "unbounded" }
          );
          yield* worker.deliverAll;

          yield* client.events.create({
            params,
            payload: {
              email: timedOutContact.email,
              name: "invoice_paid",
              properties: { amount: 200 },
            },
          });
          yield* worker.deliverAll;

          const afterTimeout = yield* client.contacts.get({
            params: { ...params, contactId: timedOutContact.id },
          });

          assert.deepStrictEqual(
            afterTimeout.tags.map((t) => t.id),
            [timedOutTag.id]
          );

          const afterRace = yield* client.contacts.get({
            params: { ...params, contactId: raceContact.id },
          });

          assert.strictEqual(afterRace.tags.length, 1);
          assert.isTrue(
            afterRace.tags[0]?.id === matchedTag.id ||
              afterRace.tags[0]?.id === timedOutTag.id
          );

          const waitRows = decodeWaitCountRows(
            yield* sql`select count(*)::text as count from automation_run_waits where automation_id = ${automation.id}`
          );

          assert.strictEqual(waitRows[0]?.count, 0);
        }).pipe(Effect.provide(TestClock.layer()))
    );

    test.effect(
      "correlates wait_for_event clicked_step and opened_step strictly to THIS run's delivery and verified human clicks only",
      () =>
        Effect.gen(function* testExecutionScopedDeliveryWait() {
          yield* startOwnClock;

          const { client, domain, params } = yield* setUpAutomationOrg(
            "wait-delivery.example"
          );

          const outbox = yield* SmtpOutbox;
          const worker = yield* QueueWorker;
          const fetchWithClock = yield* AppFetchWithClock;

          const clickedTag = yield* client.tags.create({
            params,
            payload: { name: "Human Clicked This Run" },
          });

          const clickTimeoutTag = yield* client.tags.create({
            params,
            payload: { name: "Click Timed Out" },
          });

          const openedTag = yield* client.tags.create({
            params,
            payload: { name: "Human Opened This Run" },
          });

          const clickWaitAuto = yield* client.automations.create({
            params,
            payload: {
              definition: {
                entryStepId: "send_offer",
                steps: [
                  makeSendStep({
                    fromEmail: `hello@${domain}`,
                    html: '<p><a href="https://acme.example/offer">Claim offer</a></p>',
                    id: "send_offer",
                    nextStepId: "wait_click",
                    subject: "Offer {{ event.run_label }}",
                    trackClicks: true,
                    trackOpens: false,
                  }),
                  {
                    condition: {
                      kind: "clicked_step",
                      stepId: "send_offer",
                      url: null,
                    },
                    id: "wait_click",
                    kind: "wait_for_event",
                    matchedStepId: "tag_clicked",
                    timeout: { amount: 2, kind: "duration", unit: "hours" },
                    timeoutStepId: "tag_timeout",
                  },
                  {
                    id: "tag_clicked",
                    kind: "add_tag",
                    nextStepId: null,
                    tagId: clickedTag.id,
                  },
                  {
                    id: "tag_timeout",
                    kind: "add_tag",
                    nextStepId: null,
                    tagId: clickTimeoutTag.id,
                  },
                ],
                trigger: {
                  eventName: "offer_requested",
                  kind: "event_recorded",
                  reEntry: "always",
                },
              },
              name: "Click Wait Scoped",
            },
          });

          const openWaitAuto = yield* client.automations.create({
            params,
            payload: {
              definition: {
                entryStepId: "send_welcome",
                steps: [
                  makeSendStep({
                    fromEmail: `hello@${domain}`,
                    html: "<p>Welcome aboard</p>",
                    id: "send_welcome",
                    nextStepId: "wait_open",
                    subject: "Welcome Open Wait",
                    trackClicks: false,
                    trackOpens: true,
                  }),
                  {
                    condition: {
                      excludeMachineOpens: true,
                      kind: "opened_step",
                      stepId: "send_welcome",
                    },
                    id: "wait_open",
                    kind: "wait_for_event",
                    matchedStepId: "tag_opened",
                    timeout: { amount: 2, kind: "duration", unit: "hours" },
                    timeoutStepId: null,
                  },
                  {
                    id: "tag_opened",
                    kind: "add_tag",
                    nextStepId: null,
                    tagId: openedTag.id,
                  },
                ],
                trigger: {
                  eventName: "open_wait_start",
                  kind: "event_recorded",
                  reEntry: "once",
                },
              },
              name: "Open Wait Scoped",
            },
          });

          yield* client.automations.publish({
            params: { ...params, automationId: clickWaitAuto.id },
          });
          yield* client.automations.publish({
            params: { ...params, automationId: openWaitAuto.id },
          });

          const contactEmail = ContactEmail.make(uniqueEmail());

          yield* client.events.create({
            params,
            payload: {
              email: contactEmail,
              name: "offer_requested",
              properties: { run_label: "Run-1" },
            },
          });
          yield* worker.deliverAll;

          yield* client.events.create({
            params,
            payload: {
              email: contactEmail,
              name: "offer_requested",
              properties: { run_label: "Run-2" },
            },
          });
          yield* worker.deliverAll;

          const allSent = yield* outbox.sent;

          const run1Email = allSent.find(
            (e) =>
              e.email.to === contactEmail && e.email.subject === "Offer Run-1"
          );

          const run2Email = allSent.find(
            (e) =>
              e.email.to === contactEmail && e.email.subject === "Offer Run-2"
          );

          assert.isDefined(run1Email);
          assert.isDefined(run2Email);

          const [run1ClickUrl] = extractClickUrls(run1Email?.email.html ?? "");
          const [run2ClickUrl] = extractClickUrls(run2Email?.email.html ?? "");

          assert.isDefined(run1ClickUrl);
          assert.isDefined(run2ClickUrl);

          yield* fetchWithClock(run1ClickUrl ?? "", {
            headers: {
              "sec-purpose": "prefetch",
              "user-agent": "Microsoft Office Protocol Discovery",
            },
          });
          yield* TestClock.adjust("4 seconds");
          yield* worker.deliverAll;

          const runsAfterBot = yield* client.automations.listRuns({
            params: { ...params, automationId: clickWaitAuto.id },
            query: {},
          });

          assert.strictEqual(
            runsAfterBot.runs.filter((r) => r.status === "waiting").length,
            2
          );

          yield* TestClock.adjust("10 seconds");
          yield* fetchWithClock(run1ClickUrl ?? "", {
            headers: {
              "user-agent":
                "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36",
            },
          });
          yield* TestClock.adjust("4 seconds");
          yield* worker.deliverAll;

          const runsAfterRun1HumanClick = yield* client.automations.listRuns({
            params: { ...params, automationId: clickWaitAuto.id },
            query: {},
          });

          assert.strictEqual(
            runsAfterRun1HumanClick.runs.filter((r) => r.status === "completed")
              .length,
            1
          );
          assert.strictEqual(
            runsAfterRun1HumanClick.runs.filter((r) => r.status === "waiting")
              .length,
            1
          );

          yield* fetchWithClock(run2ClickUrl ?? "", {
            headers: {
              "user-agent":
                "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36",
            },
          });
          yield* TestClock.adjust("4 seconds");
          yield* worker.deliverAll;

          const runsAfterRun2HumanClick = yield* client.automations.listRuns({
            params: { ...params, automationId: clickWaitAuto.id },
            query: {},
          });

          assert.strictEqual(
            runsAfterRun2HumanClick.runs.filter((r) => r.status === "completed")
              .length,
            2
          );

          yield* client.events.create({
            params,
            payload: { email: contactEmail, name: "open_wait_start" },
          });
          yield* worker.deliverAll;

          const openEmail = (yield* outbox.sent).find(
            (e) =>
              e.email.to === contactEmail &&
              e.email.subject === "Welcome Open Wait"
          );

          assert.isDefined(openEmail);
          const openUrl = extractOpenPixelUrl(openEmail?.email.html ?? "");

          yield* TestClock.adjust("5 seconds");
          yield* fetchWithClock(openUrl, {
            headers: { "user-agent": "GoogleImageProxy" },
          });
          yield* worker.deliverAll;

          const openRunsAfterMachine = yield* client.automations.listRuns({
            params: { ...params, automationId: openWaitAuto.id },
            query: {},
          });

          assert.strictEqual(openRunsAfterMachine.runs[0]?.status, "waiting");

          yield* fetchWithClock(openUrl, {
            headers: {
              "user-agent":
                "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36",
            },
          });
          yield* worker.deliverAll;

          const openRunsAfterHuman = yield* client.automations.listRuns({
            params: { ...params, automationId: openWaitAuto.id },
            query: {},
          });

          assert.strictEqual(openRunsAfterHuman.runs[0]?.status, "completed");
        }).pipe(Effect.provide(TestClock.layer()))
    );

    test.effect(
      "exits both delay (wait) and wait_for_event runs early with exitReason=goal_met when Exit-on-Event Goal fires",
      () =>
        Effect.gen(function* testExitOnEventGoal() {
          yield* startOwnClock;

          const { client, domain, params } =
            yield* setUpAutomationOrg("goal.example");

          const outbox = yield* SmtpOutbox;
          const worker = yield* QueueWorker;

          const goalDef = {
            conditions: [
              {
                eventName: "order_placed",
                kind: "event_recorded" as const,
                propertyFilter: null,
              },
            ],
          };

          const delayGoalAuto = yield* client.automations.create({
            params,
            payload: {
              definition: {
                entryStepId: "send_1",
                goal: goalDef,
                steps: [
                  makeSendStep({
                    fromEmail: `hello@${domain}`,
                    html: "<p>Step 1 reminder</p>",
                    id: "send_1",
                    nextStepId: "delay_1",
                    subject: "Reminder 1",
                  }),
                  {
                    id: "delay_1",
                    kind: "wait",
                    nextStepId: "send_2",
                    schedule: { amount: 2, kind: "duration", unit: "days" },
                  },
                  makeSendStep({
                    fromEmail: `hello@${domain}`,
                    html: "<p>Should never send</p>",
                    id: "send_2",
                    nextStepId: null,
                    subject: "Reminder 2 NEVER",
                  }),
                ],
                trigger: {
                  eventName: "cart_abandoned",
                  kind: "event_recorded",
                  reEntry: "once",
                },
              },
              name: "Delay With Goal",
            },
          });

          const waitEventGoalAuto = yield* client.automations.create({
            params,
            payload: {
              definition: {
                entryStepId: "wait_ev",
                goal: goalDef,
                steps: [
                  {
                    condition: {
                      eventName: "order_placed",
                      kind: "event_recorded",
                      propertyFilter: null,
                    },
                    id: "wait_ev",
                    kind: "wait_for_event",
                    matchedStepId: "send_after_wait",
                    timeout: { amount: 2, kind: "duration", unit: "days" },
                    timeoutStepId: "send_after_wait",
                  },
                  makeSendStep({
                    fromEmail: `hello@${domain}`,
                    html: "<p>Should never send after goal</p>",
                    id: "send_after_wait",
                    nextStepId: null,
                    subject: "After Wait NEVER",
                  }),
                ],
                trigger: {
                  eventName: "cart_abandoned",
                  kind: "event_recorded",
                  reEntry: "once",
                },
              },
              name: "WaitForEvent With Goal",
            },
          });

          yield* client.automations.publish({
            params: { ...params, automationId: delayGoalAuto.id },
          });
          yield* client.automations.publish({
            params: { ...params, automationId: waitEventGoalAuto.id },
          });

          const email = ContactEmail.make(uniqueEmail());

          yield* client.events.create({
            params,
            payload: { email, name: "cart_abandoned" },
          });
          yield* worker.deliverAll;

          yield* client.events.create({
            params,
            payload: { email, name: "order_placed" },
          });
          yield* worker.deliverAll;

          yield* TestClock.adjust("3 days");
          yield* worker.deliverAll;

          const sentSubjects = (yield* outbox.sent)
            .filter((e) => e.email.to === email)
            .map((e) => e.email.subject);

          assert.deepStrictEqual(sentSubjects, ["Reminder 1"]);

          const delayRuns = yield* client.automations.listRuns({
            params: { ...params, automationId: delayGoalAuto.id },
            query: {},
          });

          assert.strictEqual(delayRuns.runs[0]?.status, "exited");
          assert.strictEqual(delayRuns.runs[0]?.exitReason, "goal_met");
          assert.include(delayRuns.runs[0]?.exitDetail ?? "", "order_placed");

          const waitRuns = yield* client.automations.listRuns({
            params: { ...params, automationId: waitEventGoalAuto.id },
            query: {},
          });

          assert.strictEqual(waitRuns.runs[0]?.status, "exited");
          assert.strictEqual(waitRuns.runs[0]?.exitReason, "goal_met");

          const contactsPage = yield* client.contacts.list({
            params,
            query: { search: email },
          });

          const contactId = contactsPage.contacts[0]?.id;
          assert.isDefined(contactId);

          if (contactId !== undefined) {
            const sim = yield* client.automations.simulate({
              params: { ...params, automationId: delayGoalAuto.id },
              payload: { contactId, goalEventMet: true, version: "live" },
            });

            assert.isTrue(
              sim.steps.some((step) => step.outcome === "goal-met")
            );
            assert.isNotNull(sim.goalSummary);
          }
        }).pipe(Effect.provide(TestClock.layer()))
    );

    test.effect(
      "enforces monotonic consent on add_to_list, logs audit events on remove_from_list, routes ab_split, blocks cross-org Lists, and decodes legacy JSONB",
      () =>
        Effect.gen(function* testListAndAbSteps() {
          yield* startOwnClock;
          const orgA = yield* setUpAutomationOrg("list-ab.example");
          const orgB = yield* setUpAutomationOrg("other-org.example");
          const { client, params } = orgA;

          const worker = yield* QueueWorker;
          const outbox = yield* SmtpOutbox;
          const sql = yield* SqlClient.SqlClient;

          const targetList = yield* newList(orgA, "VIP Buyers");

          const doiList = yield* client.lists.create({
            params,
            payload: { doubleOptIn: true, name: "DOI Buyers" },
          });

          const deletedList = yield* newList(orgA, "Soon Deleted");

          const crossOrgAttempt = yield* client.automations
            .create({
              params,
              payload: {
                definition: {
                  entryStepId: "add_foreign",
                  steps: [
                    {
                      id: "add_foreign",
                      kind: "add_to_list",
                      listId: orgB.list.id,
                      nextStepId: null,
                    },
                  ],
                  trigger: {
                    eventName: "cross_org_test",
                    kind: "event_recorded",
                    reEntry: "once",
                  },
                },
                name: "Cross Org Reject",
              },
            })
            .pipe(Effect.flip);

          assert.strictEqual(crossOrgAttempt._tag, "ListNotFound");

          const tagA = yield* client.tags.create({
            params,
            payload: { name: "Path A" },
          });

          const tagB = yield* client.tags.create({
            params,
            payload: { name: "Path B" },
          });

          const addAuto = yield* client.automations.create({
            params,
            payload: {
              definition: {
                entryStepId: "add_vip",
                steps: [
                  {
                    id: "add_vip",
                    kind: "add_to_list",
                    listId: targetList.id,
                    nextStepId: "add_doi",
                  },
                  {
                    id: "add_doi",
                    kind: "add_to_list",
                    listId: doiList.id,
                    nextStepId: "add_deleted",
                  },
                  {
                    id: "add_deleted",
                    kind: "add_to_list",
                    listId: deletedList.id,
                    nextStepId: "split_ab",
                  },
                  {
                    id: "split_ab",
                    kind: "ab_split",
                    pathAStepId: "tag_a",
                    pathBStepId: "tag_b",
                    percentageA: 50,
                  },
                  {
                    id: "tag_a",
                    kind: "add_tag",
                    nextStepId: null,
                    tagId: tagA.id,
                  },
                  {
                    id: "tag_b",
                    kind: "add_tag",
                    nextStepId: null,
                    tagId: tagB.id,
                  },
                ],
                trigger: {
                  eventName: "grant_vip",
                  kind: "event_recorded",
                  reEntry: "once",
                },
              },
              name: "List + Split Flow",
            },
          });

          const removeAuto = yield* client.automations.create({
            params,
            payload: {
              definition: {
                entryStepId: "rem_vip",
                steps: [
                  {
                    id: "rem_vip",
                    kind: "remove_from_list",
                    listId: targetList.id,
                    nextStepId: null,
                  },
                ],
                trigger: {
                  eventName: "revoke_vip",
                  kind: "event_recorded",
                  reEntry: "once",
                },
              },
              name: "Remove VIP Flow",
            },
          });

          yield* client.automations.publish({
            params: { ...params, automationId: addAuto.id },
          });
          yield* client.automations.publish({
            params: { ...params, automationId: removeAuto.id },
          });

          yield* client.lists.remove({
            params: { ...params, listId: deletedList.id },
          });

          const freshContact = yield* client.contacts.create({
            params,
            payload: { email: ContactEmail.make(uniqueEmail()) },
          });

          const unsubContact = yield* client.contacts.create({
            params,
            payload: {
              email: ContactEmail.make(uniqueEmail()),
              listIds: [targetList.id],
            },
          });

          yield* client.contacts.unsubscribe({
            params: {
              ...params,
              contactId: unsubContact.id,
              listId: targetList.id,
            },
          });

          const optedOutContact = yield* client.contacts.create({
            params,
            payload: { email: ContactEmail.make(uniqueEmail()) },
          });

          yield* sql`update contacts set opted_out_at = now() where id = ${optedOutContact.id}`;

          const suppressedContact = yield* client.contacts.create({
            params,
            payload: { email: ContactEmail.make(uniqueEmail()) },
          });

          yield* client.suppressions.add({
            params,
            payload: { emails: [suppressedContact.email] },
          });

          for (const c of [
            freshContact,
            unsubContact,
            optedOutContact,
            suppressedContact,
          ]) {
            yield* client.events.create({
              params,
              payload: { email: c.email, name: "grant_vip" },
            });
          }

          yield* worker.deliverAll;

          const freshAfter = yield* client.contacts.get({
            params: { ...params, contactId: freshContact.id },
          });

          assert.strictEqual(
            freshAfter.subscriptions.find((s) => s.listId === targetList.id)
              ?.status,
            "subscribed"
          );
          assert.strictEqual(
            freshAfter.subscriptions.find((s) => s.listId === doiList.id)
              ?.status,
            "pending"
          );
          assert.strictEqual(freshAfter.tags.length, 1);
          assert.isTrue(
            freshAfter.tags[0]?.id === tagA.id ||
              freshAfter.tags[0]?.id === tagB.id
          );

          assert.isTrue(
            (yield* outbox.sent).some((e) => e.email.to === freshContact.email)
          );

          const unsubAfter = yield* client.contacts.get({
            params: { ...params, contactId: unsubContact.id },
          });

          assert.strictEqual(
            unsubAfter.subscriptions.find((s) => s.listId === targetList.id)
              ?.status,
            "unsubscribed"
          );

          const optedOutAfter = yield* client.contacts.get({
            params: { ...params, contactId: optedOutContact.id },
          });

          assert.deepStrictEqual(optedOutAfter.subscriptions, []);

          const suppressedAfter = yield* client.contacts.get({
            params: { ...params, contactId: suppressedContact.id },
          });

          assert.deepStrictEqual(suppressedAfter.subscriptions, []);

          yield* client.events.create({
            params,
            payload: { email: freshContact.email, name: "revoke_vip" },
          });
          yield* worker.deliverAll;

          const freshAfterRemove = yield* client.contacts.get({
            params: { ...params, contactId: freshContact.id },
          });

          assert.strictEqual(
            freshAfterRemove.subscriptions.find(
              (s) => s.listId === targetList.id
            )?.status,
            "unsubscribed"
          );

          const consentRows = decodeConsentSourceRows(
            yield* sql`select action, source from contact_consent_events where contact_id = ${freshContact.id} and list_id = ${targetList.id} order by occurred_at asc`
          );

          assert.deepStrictEqual(consentRows, [
            { action: "subscribed", source: "automation" },
            { action: "unsubscribed", source: "automation" },
          ]);

          yield* sql`update automation_versions set goal = null where automation_id = ${removeAuto.id}`;

          const reloaded = yield* client.automations.get({
            params: { ...params, automationId: removeAuto.id },
          });

          assert.isNull(reloaded.publishedVersion?.goal);
        }).pipe(Effect.provide(TestClock.layer()))
    );
  }
);
