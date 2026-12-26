import { assert, layer } from "@effect/vitest";
import { SmtpOutbox } from "@repo/core/testing";
import { ContactEmail } from "@repo/domain";
import type { TagId } from "@repo/domain";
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

const HUMAN_UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36";

type AutomationOrg = Effect.Success<ReturnType<typeof setUpAutomationOrg>>;

const createPublishedAutomation = (
  owner: AutomationOrg,
  name: string,
  definition: Parameters<
    typeof owner.client.automations.create
  >[0]["payload"]["definition"]
) =>
  Effect.gen(function* createAndPublish() {
    const automation = yield* owner.client.automations.create({
      params: owner.params,
      payload: { definition, name },
    });

    yield* owner.client.automations.publish({
      params: { ...owner.params, automationId: automation.id },
    });

    return automation;
  });

const recordEvent = (
  owner: AutomationOrg,
  email: typeof ContactEmail.Type,
  name: string,
  properties?: Record<string, string | number | boolean | null>
) =>
  owner.client.events.create({
    params: owner.params,
    payload:
      properties === undefined ? { email, name } : { email, name, properties },
  });

const makeTagStep = (id: string, tagId: TagId) => ({
  id,
  kind: "add_tag" as const,
  nextStepId: null,
  tagId,
});

const createTestContact = (
  owner: AutomationOrg,
  listIds?: readonly (typeof owner.list.id)[]
) => {
  const email = ContactEmail.make(uniqueEmail());

  return owner.client.contacts.create({
    params: owner.params,
    payload:
      listIds === undefined ? { email } : { email, listIds: [...listIds] },
  });
};

const createTag = (owner: AutomationOrg, name: string) =>
  owner.client.tags.create({ params: owner.params, payload: { name } });

const getContact = (
  owner: AutomationOrg,
  contactId: Parameters<
    typeof owner.client.contacts.get
  >[0]["params"]["contactId"]
) =>
  owner.client.contacts.get({
    params: { ...owner.params, contactId },
  });

const listRuns = (
  owner: AutomationOrg,
  automationId: Parameters<
    typeof owner.client.automations.listRuns
  >[0]["params"]["automationId"]
) =>
  owner.client.automations.listRuns({
    params: { ...owner.params, automationId },
    query: {},
  });

layer(TestApp, { timeout: "3 minutes" })(
  "Automations v2 (event.*, wait_for_event, Exit-on-Event Goal, list & A/B steps)",
  (test) => {
    test.effect(
      "renders event.* merge tags across subject, preheader, HTML, and plain text with escaping, fallbacks, prototype guards, and dry-run simulation",
      () =>
        Effect.gen(function* testEventMergeTags() {
          yield* startOwnClock;

          const owner = yield* setUpAutomationOrg("event-tags.example");
          const { client, domain, list, params } = owner;

          const outbox = yield* SmtpOutbox;
          const worker = yield* QueueWorker;

          const automation = yield* createPublishedAutomation(
            owner,
            "Event Tags Email",
            {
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
            }
          );

          const contact = yield* createTestContact(owner, [list.id]);
          const { email } = contact;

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

          yield* recordEvent(owner, email, "checkout_started", {
            order_id: "ORD-77",
            plan: "Agency",
            xss: '<script>alert("x")</script>',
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

          const owner = yield* setUpAutomationOrg("wait-custom.example");
          const { list } = owner;

          const worker = yield* QueueWorker;
          const sql = yield* SqlClient.SqlClient;

          const matchedTag = yield* createTag(owner, "Converted");
          const timedOutTag = yield* createTag(owner, "Timed Out");

          const automation = yield* createPublishedAutomation(
            owner,
            "Invoice Wait",
            {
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
                makeTagStep("tag_matched", matchedTag.id),
                makeTagStep("tag_timeout", timedOutTag.id),
              ],
              trigger: {
                kind: "list_joined",
                listId: list.id,
                reEntry: "once",
              },
            }
          );

          const matchedContact = yield* createTestContact(owner, [list.id]);
          const timedOutContact = yield* createTestContact(owner, [list.id]);
          const raceContact = yield* createTestContact(owner, [list.id]);

          yield* worker.deliverAll;

          yield* recordEvent(owner, matchedContact.email, "invoice_paid", {
            amount: 10,
          });
          yield* worker.deliverAll;

          const stillWaiting = yield* getContact(owner, matchedContact.id);

          assert.deepStrictEqual(stillWaiting.tags, []);

          yield* recordEvent(owner, matchedContact.email, "invoice_paid", {
            amount: 99,
          });
          yield* recordEvent(owner, matchedContact.email, "invoice_paid", {
            amount: 120,
          });
          yield* worker.deliverAll;

          const afterMatch = yield* getContact(owner, matchedContact.id);

          assert.deepStrictEqual(
            afterMatch.tags.map((t) => t.id),
            [matchedTag.id]
          );

          yield* TestClock.adjust("61 minutes");

          yield* Effect.all(
            [
              recordEvent(owner, raceContact.email, "invoice_paid", {
                amount: 75,
              }),
              worker.deliverAll,
            ],
            { concurrency: "unbounded" }
          );
          yield* worker.deliverAll;

          yield* recordEvent(owner, timedOutContact.email, "invoice_paid", {
            amount: 200,
          });
          yield* worker.deliverAll;

          const afterTimeout = yield* getContact(owner, timedOutContact.id);

          assert.deepStrictEqual(
            afterTimeout.tags.map((t) => t.id),
            [timedOutTag.id]
          );

          const afterRace = yield* getContact(owner, raceContact.id);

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

          const owner = yield* setUpAutomationOrg("wait-delivery.example");
          const { domain } = owner;

          const outbox = yield* SmtpOutbox;
          const worker = yield* QueueWorker;
          const fetchWithClock = yield* AppFetchWithClock;

          const clickedTag = yield* createTag(owner, "Human Clicked This Run");
          const clickTimeoutTag = yield* createTag(owner, "Click Timed Out");
          const openedTag = yield* createTag(owner, "Human Opened This Run");

          const clickWaitAuto = yield* createPublishedAutomation(
            owner,
            "Click Wait Scoped",
            {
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
                makeTagStep("tag_clicked", clickedTag.id),
                makeTagStep("tag_timeout", clickTimeoutTag.id),
              ],
              trigger: {
                eventName: "offer_requested",
                kind: "event_recorded",
                reEntry: "always",
              },
            }
          );

          const openWaitAuto = yield* createPublishedAutomation(
            owner,
            "Open Wait Scoped",
            {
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
                makeTagStep("tag_opened", openedTag.id),
              ],
              trigger: {
                eventName: "open_wait_start",
                kind: "event_recorded",
                reEntry: "once",
              },
            }
          );

          const contactEmail = ContactEmail.make(uniqueEmail());

          yield* recordEvent(owner, contactEmail, "offer_requested", {
            run_label: "Run-1",
          });
          yield* worker.deliverAll;

          yield* recordEvent(owner, contactEmail, "offer_requested", {
            run_label: "Run-2",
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

          const runsAfterBot = yield* listRuns(owner, clickWaitAuto.id);

          assert.strictEqual(
            runsAfterBot.runs.filter((r) => r.status === "waiting").length,
            2
          );

          yield* TestClock.adjust("10 seconds");
          yield* fetchWithClock(run1ClickUrl ?? "", {
            headers: { "user-agent": HUMAN_UA },
          });
          yield* TestClock.adjust("4 seconds");
          yield* worker.deliverAll;

          const runsAfterRun1HumanClick = yield* listRuns(
            owner,
            clickWaitAuto.id
          );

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
            headers: { "user-agent": HUMAN_UA },
          });
          yield* TestClock.adjust("4 seconds");
          yield* worker.deliverAll;

          const runsAfterRun2HumanClick = yield* listRuns(
            owner,
            clickWaitAuto.id
          );

          assert.strictEqual(
            runsAfterRun2HumanClick.runs.filter((r) => r.status === "completed")
              .length,
            2
          );

          yield* recordEvent(owner, contactEmail, "open_wait_start");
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

          const openRunsAfterMachine = yield* listRuns(owner, openWaitAuto.id);

          assert.strictEqual(openRunsAfterMachine.runs[0]?.status, "waiting");

          yield* fetchWithClock(openUrl, {
            headers: { "user-agent": HUMAN_UA },
          });
          yield* worker.deliverAll;

          const openRunsAfterHuman = yield* listRuns(owner, openWaitAuto.id);

          assert.strictEqual(openRunsAfterHuman.runs[0]?.status, "completed");
        }).pipe(Effect.provide(TestClock.layer()))
    );

    test.effect(
      "exits both delay (wait) and wait_for_event runs early with exitReason=goal_met when Exit-on-Event Goal fires",
      () =>
        Effect.gen(function* testExitOnEventGoal() {
          yield* startOwnClock;

          const owner = yield* setUpAutomationOrg("goal.example");
          const { client, domain, params } = owner;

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

          const delayGoalAuto = yield* createPublishedAutomation(
            owner,
            "Delay With Goal",
            {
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
            }
          );

          const waitEventGoalAuto = yield* createPublishedAutomation(
            owner,
            "WaitForEvent With Goal",
            {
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
            }
          );

          const email = ContactEmail.make(uniqueEmail());

          yield* recordEvent(owner, email, "cart_abandoned");
          yield* worker.deliverAll;

          yield* recordEvent(owner, email, "order_placed");
          yield* worker.deliverAll;

          yield* TestClock.adjust("3 days");
          yield* worker.deliverAll;

          const sentSubjects = (yield* outbox.sent)
            .filter((e) => e.email.to === email)
            .map((e) => e.email.subject);

          assert.deepStrictEqual(sentSubjects, ["Reminder 1"]);

          const delayRuns = yield* listRuns(owner, delayGoalAuto.id);

          assert.strictEqual(delayRuns.runs[0]?.status, "exited");
          assert.strictEqual(delayRuns.runs[0]?.exitReason, "goal_met");
          assert.include(delayRuns.runs[0]?.exitDetail ?? "", "order_placed");

          const waitRuns = yield* listRuns(owner, waitEventGoalAuto.id);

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

          const tagA = yield* createTag(orgA, "Path A");
          const tagB = yield* createTag(orgA, "Path B");

          const addAuto = yield* createPublishedAutomation(
            orgA,
            "List + Split Flow",
            {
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
                makeTagStep("tag_a", tagA.id),
                makeTagStep("tag_b", tagB.id),
              ],
              trigger: {
                eventName: "grant_vip",
                kind: "event_recorded",
                reEntry: "once",
              },
            }
          );

          const removeAuto = yield* createPublishedAutomation(
            orgA,
            "Remove VIP Flow",
            {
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
            }
          );

          yield* client.lists.remove({
            params: { ...params, listId: deletedList.id },
          });

          const freshContact = yield* createTestContact(orgA);
          const unsubContact = yield* createTestContact(orgA, [targetList.id]);

          yield* client.contacts.unsubscribe({
            params: {
              ...params,
              contactId: unsubContact.id,
              listId: targetList.id,
            },
          });

          const optedOutContact = yield* createTestContact(orgA);
          yield* sql`update contacts set opted_out_at = now() where id = ${optedOutContact.id}`;

          const suppressedContact = yield* createTestContact(orgA);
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
            yield* recordEvent(orgA, c.email, "grant_vip");
          }

          yield* worker.deliverAll;

          const freshAfter = yield* getContact(orgA, freshContact.id);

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

          const pendingSim = yield* client.automations.simulate({
            params: { ...params, automationId: addAuto.id },
            payload: { contactId: freshContact.id, version: "live" },
          });

          const pendingDoiStep = pendingSim.steps.find(
            (step) => step.stepId === "add_doi"
          );

          assert.strictEqual(pendingDoiStep?.outcome, "would-apply");
          assert.strictEqual(
            pendingDoiStep?.detail,
            "Subscription is already pending confirmation."
          );
          assert.strictEqual(freshAfter.tags.length, 1);
          assert.isTrue(
            freshAfter.tags[0]?.id === tagA.id ||
              freshAfter.tags[0]?.id === tagB.id
          );

          assert.isTrue(
            (yield* outbox.sent).some((e) => e.email.to === freshContact.email)
          );

          const unsubAfter = yield* getContact(orgA, unsubContact.id);

          assert.strictEqual(
            unsubAfter.subscriptions.find((s) => s.listId === targetList.id)
              ?.status,
            "unsubscribed"
          );

          const optedOutAfter = yield* getContact(orgA, optedOutContact.id);

          assert.deepStrictEqual(optedOutAfter.subscriptions, []);

          const suppressedAfter = yield* getContact(orgA, suppressedContact.id);

          assert.deepStrictEqual(suppressedAfter.subscriptions, []);

          yield* recordEvent(orgA, freshContact.email, "revoke_vip");
          yield* worker.deliverAll;

          const freshAfterRemove = yield* getContact(orgA, freshContact.id);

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

    test.effect(
      "handles deleted Contact noop, pre-matched clicked_step/opened_step deliveries, and corrupt wait property_filter fail-closed",
      () =>
        Effect.gen(function* testWaitLockingAndEdgeCases() {
          yield* startOwnClock;

          const owner = yield* setUpAutomationOrg("wait-edge.example");
          const { client, domain, params } = owner;
          const outbox = yield* SmtpOutbox;
          const worker = yield* QueueWorker;
          const fetchWithClock = yield* AppFetchWithClock;
          const sql = yield* SqlClient.SqlClient;

          const preMatchedTag = yield* createTag(owner, "Pre-Matched");

          const waitEventAuto = yield* createPublishedAutomation(
            owner,
            "Wait Deleted & Corrupt",
            {
              entryStepId: "wait_ev",
              steps: [
                {
                  condition: {
                    eventName: "payment_confirmed",
                    kind: "event_recorded",
                    propertyFilter: {
                      operator: "eq",
                      propertyKey: "plan",
                      value: "pro",
                    },
                  },
                  id: "wait_ev",
                  kind: "wait_for_event",
                  matchedStepId: "tag_done",
                  timeout: { amount: 2, kind: "duration", unit: "hours" },
                  timeoutStepId: null,
                },
                makeTagStep("tag_done", preMatchedTag.id),
              ],
              trigger: {
                eventName: "start_edge_wait",
                kind: "event_recorded",
                reEntry: "once",
              },
            }
          );

          const deletedBeforeRun = yield* createTestContact(owner);
          yield* recordEvent(owner, deletedBeforeRun.email, "start_edge_wait");
          yield* client.contacts.remove({
            params: { ...params, contactId: deletedBeforeRun.id },
          });
          yield* worker.deliverAll;

          const concurrentDelete = yield* createTestContact(owner);
          yield* recordEvent(owner, concurrentDelete.email, "start_edge_wait");
          yield* Effect.all(
            [
              client.contacts.remove({
                params: { ...params, contactId: concurrentDelete.id },
              }),
              worker.deliverAll,
            ],
            { concurrency: "unbounded" }
          );
          yield* worker.deliverAll;

          const corruptContact = yield* createTestContact(owner);
          yield* recordEvent(owner, corruptContact.email, "start_edge_wait");
          yield* worker.deliverAll;

          yield* sql`update automation_run_waits set property_filter = '{"corrupt":true}'::jsonb where contact_id = ${corruptContact.id}`;

          yield* recordEvent(owner, corruptContact.email, "payment_confirmed", {
            plan: "pro",
          });
          yield* worker.deliverAll;

          const corruptRuns = yield* listRuns(owner, waitEventAuto.id);

          const corruptRun = corruptRuns.runs.find(
            (r) => r.contactId === corruptContact.id
          );

          assert.strictEqual(corruptRun?.status, "waiting");

          const preMatchAuto = yield* createPublishedAutomation(
            owner,
            "Pre-Matched Delivery Waits",
            {
              entryStepId: "send_1",
              steps: [
                makeSendStep({
                  fromEmail: `hello@${domain}`,
                  html: '<p><a href="https://acme.example/go">Go</a></p>',
                  id: "send_1",
                  nextStepId: "delay_1",
                  subject: "Pre-Match Offer",
                  trackClicks: true,
                  trackOpens: true,
                }),
                {
                  id: "delay_1",
                  kind: "wait",
                  nextStepId: "wait_click",
                  schedule: { amount: 5, kind: "duration", unit: "minutes" },
                },
                {
                  condition: {
                    kind: "clicked_step",
                    stepId: "send_1",
                    url: null,
                  },
                  id: "wait_click",
                  kind: "wait_for_event",
                  matchedStepId: "wait_open",
                  timeout: { amount: 1, kind: "duration", unit: "hours" },
                  timeoutStepId: null,
                },
                {
                  condition: {
                    excludeMachineOpens: true,
                    kind: "opened_step",
                    stepId: "send_1",
                  },
                  id: "wait_open",
                  kind: "wait_for_event",
                  matchedStepId: "tag_matched",
                  timeout: { amount: 1, kind: "duration", unit: "hours" },
                  timeoutStepId: null,
                },
                makeTagStep("tag_matched", preMatchedTag.id),
              ],
              trigger: {
                eventName: "start_prematch",
                kind: "event_recorded",
                reEntry: "once",
              },
            }
          );

          const preMatchContact = yield* createTestContact(owner);
          yield* recordEvent(owner, preMatchContact.email, "start_prematch");
          yield* worker.deliverAll;

          const sent = (yield* outbox.sent).find(
            (e) =>
              e.email.to === preMatchContact.email &&
              e.email.subject === "Pre-Match Offer"
          );

          assert.isDefined(sent);
          const [clickUrl] = extractClickUrls(sent?.email.html ?? "");
          const openUrl = extractOpenPixelUrl(sent?.email.html ?? "");

          yield* TestClock.adjust("5 seconds");
          yield* fetchWithClock(clickUrl ?? "", {
            headers: { "user-agent": HUMAN_UA },
          });
          yield* fetchWithClock(openUrl, {
            headers: { "user-agent": HUMAN_UA },
          });
          yield* TestClock.adjust("4 seconds");
          yield* worker.deliverAll;

          yield* TestClock.adjust("6 minutes");
          yield* worker.deliverAll;

          const updatedContact = yield* getContact(owner, preMatchContact.id);

          assert.deepStrictEqual(
            updatedContact.tags.map((t) => t.id),
            [preMatchedTag.id]
          );

          const preMatchRuns = yield* listRuns(owner, preMatchAuto.id);

          assert.strictEqual(preMatchRuns.runs[0]?.status, "completed");

          const preMatchWaits = decodeWaitCountRows(
            yield* sql`select count(*)::text as count from automation_run_waits where automation_id = ${preMatchAuto.id}`
          );

          assert.strictEqual(preMatchWaits[0]?.count, 0);
        }).pipe(Effect.provide(TestClock.layer()))
    );
  }
);
