import { assert, layer } from "@effect/vitest";
import { SmtpOutbox } from "@repo/core/testing";
import { Effect } from "effect";

import { ownOrganization, uniqueEmail } from "./accounts.ts";
import { QueueWorker, TestApp } from "./harness.ts";
import { addReadySendingDomain } from "./ready-sending-domain.ts";

const JS_SCHEME = `${"java"}script:`;
const JS_XSS_URL = `${JS_SCHEME}alert(1)`;

const SMTP_CONNECTION = {
  from: { email: "receipts@liquid-trx.example", name: "Acme Billing" },
  name: "Liquid Transactional SMTP",
  smtp: { host: "smtp.liquid-trx.example", port: 587, security: "starttls" },
} as const;

layer(TestApp, { timeout: "2 minutes" })(
  "Transactional Messages Liquid & nested variables",
  (test) => {
    test.effect(
      "renders SaaS receipts with nested variable arrays, Liquid loops, conditionals, date/currency formatters, and URL XSS safety",
      () =>
        Effect.gen(function* receiptLoopAndFilters() {
          const owner = yield* ownOrganization;
          const { client, params } = owner;

          yield* client.providerConnections.create({
            params,
            payload: SMTP_CONNECTION,
          });
          yield* addReadySendingDomain(owner, "liquid-trx.example");

          const outbox = yield* SmtpOutbox;
          const worker = yield* QueueWorker;
          const recipient = uniqueEmail();
          const sentBefore = (yield* outbox.sent).length;

          const accepted = yield* client.transactional.send({
            headers: {},
            params,
            payload: {
              html: [
                "<p>Hi {{ customer.name | strip | default: 'there' }},</p>",
                "<p>Date: {{ order.placed_at | date: '%B %d, %Y' }}</p>",
                "{% if order.paid %}<p>Status: PAID</p>{% else %}<p>Status: UNPAID</p>{% endif %}",
                "<ul>{% for item in items %}<li>{{ forloop.index }}. <a href=\"{{ item.url }}\">{{ item.name | upcase }}</a> x{{ item.qty }} — {{ item.price | currency: 'USD', 'en-US' }}</li>{% else %}<li>No items</li>{% endfor %}</ul>",
              ].join(""),
              subject:
                "Receipt #{{ order.id }} ({{ items | size }} items) — {{ order.total | money: 'USD', 'en-US' }}",
              to: recipient,
              variables: {
                customer: { name: "  Ada  " },
                items: [
                  {
                    name: "Pro Plan",
                    price: 49.5,
                    qty: 1,
                    url: "https://acme.example/plans/pro",
                  },
                  {
                    name: "<b>Addon</b>",
                    price: 15,
                    qty: 2,
                    url: JS_XSS_URL,
                  },
                ],
                order: {
                  id: "ORD-2026",
                  paid: true,
                  placed_at: "2026-05-04T14:30:00Z",
                  total: 79.5,
                },
              },
            },
          });

          assert.strictEqual(accepted.status, "queued");
          yield* worker.deliverAll;

          const sentEmails = (yield* outbox.sent).slice(sentBefore);

          assert.lengthOf(sentEmails, 1);

          const [delivered] = sentEmails;

          assert.isDefined(delivered);
          assert.strictEqual(
            delivered.email.subject,
            "Receipt #ORD-2026 (2 items) — $79.50"
          );
          assert.include(delivered.email.html ?? "", "Hi Ada,");
          assert.include(delivered.email.html ?? "", "Date: May 04, 2026");
          assert.include(delivered.email.html ?? "", "Status: PAID");
          assert.include(delivered.email.html ?? "", "1. ");
          assert.include(delivered.email.html ?? "", "PRO PLAN");
          assert.include(delivered.email.html ?? "", "$49.50");
          assert.include(
            delivered.email.html ?? "",
            'href="https://acme.example/plans/pro"'
          );
          assert.include(
            delivered.email.html ?? "",
            "&lt;B&gt;ADDON&lt;/B&gt;"
          );
          assert.include(delivered.email.html ?? "", 'href=""');
          assert.isFalse(
            (delivered.email.html ?? "").toLowerCase().includes(JS_SCHEME)
          );
          assert.include(delivered.email.text ?? "", "PRO PLAN");
          assert.include(delivered.email.text ?? "", "$49.50");
        })
    );
  }
);
