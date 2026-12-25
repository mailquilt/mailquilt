import { assert } from "@effect/vitest";
import { SMTP_FEEDBACK_HEADER } from "@repo/core";
import { newContactId, newSubscriptionId } from "@repo/domain";
import type { ListId, OrganizationId } from "@repo/domain";
import { Effect } from "effect";
import { SecureRandom } from "effect/crypto";
import { SqlClient } from "effect/sql";

import { API_CSP, DEFAULT_REFERRER_POLICY } from "../src/security-headers.ts";

const textEncoder = new TextEncoder();

export const encodeRawEmail = (lines: readonly string[]) =>
  textEncoder.encode(lines.join("\r\n"));

/** Asserts every required webhook response security header (`docs/security.md`). */
export const assertWebhookSecurityHeaders = (headers: Headers) => {
  assert.strictEqual(headers.get("content-security-policy"), API_CSP);
  assert.strictEqual(headers.get("x-content-type-options"), "nosniff");
  assert.strictEqual(headers.get("x-frame-options"), "DENY");
  assert.strictEqual(headers.get("referrer-policy"), DEFAULT_REFERRER_POLICY);
  assert.deepStrictEqual(headers.getSetCookie(), []);
};

/** Bulk-inserts `count` subscribed Contacts directly into Postgres for Campaign guardrail and delivery tests. */
export const seedSubscribedContacts = (
  organizationId: OrganizationId,
  listId: ListId,
  prefix: string,
  count: number
) =>
  Effect.gen(function* seedContacts() {
    const sql = yield* SqlClient.SqlClient;
    const emails: string[] = [];

    const contactIds = yield* Effect.all(
      Array.from({ length: count }, () => newContactId)
    ).pipe(Effect.provide(SecureRandom.layerWebCrypto));

    const subscriptionIds = yield* Effect.all(
      Array.from({ length: count }, () => newSubscriptionId)
    ).pipe(Effect.provide(SecureRandom.layerWebCrypto));

    for (let index = 0; index < count; index += 1) {
      emails.push(`${prefix}-${index}@example.com`);
    }

    yield* sql`
      insert into contacts (id, organization_id, email)
      select id, ${organizationId}, email
      from unnest(${contactIds}::text[], ${emails}::text[]) as t(id, email)
    `;

    yield* sql`
      insert into subscriptions (id, organization_id, list_id, contact_id, status, consent_source, consented_at)
      select sub_id, ${organizationId}, ${listId}, contact_id, 'subscribed', 'member', now()
      from unnest(${subscriptionIds}::text[], ${contactIds}::text[]) as t(sub_id, contact_id)
    `;

    return emails;
  });

/** Looks up the suppression reason for `email` in `organizationId`, or `null` if not suppressed. */
export const suppressionReasonFor = (
  organizationId: OrganizationId,
  email: string
) =>
  Effect.gen(function* lookupSuppression() {
    const sql = yield* SqlClient.SqlClient;

    const rows = yield* sql<{ readonly reason: string }>`
      select reason
      from suppressions
      where organization_id = ${organizationId}
        and lower(email) = lower(${email})
    `;

    return rows[0]?.reason ?? null;
  });

/** Builds an RFC 3464 Delivery Status Notification (DSN) raw MIME message for SMTP bounce mailbox tests. */
export const buildDsnEmail = (options: {
  readonly action?: string | undefined;
  readonly deliveredTo?: string | undefined;
  readonly feedbackToken?: string | undefined;
  readonly finalRecipient: string;
  readonly originalMessageId?: string | undefined;
  readonly status: string;
}) => {
  const topHeaders = [
    "From: Mail Delivery Subsystem <mailer-daemon@mx.example.com>",
    `To: ${options.deliveredTo ?? "bounces@acme.example"}`,
    "Subject: Delivery Status Notification (Failure)",
    'Content-Type: multipart/report; report-type=delivery-status; boundary="dsn-boundary"',
  ];

  if (options.deliveredTo !== undefined) {
    topHeaders.push(`Delivered-To: ${options.deliveredTo}`);
  }

  const perMessageLines = ["Reporting-MTA: dns; mx.example.com"];

  if (options.originalMessageId !== undefined) {
    perMessageLines.push(`Original-Message-ID: ${options.originalMessageId}`);
  }

  const originalHeaders = ["From: news@acme.example", "Subject: Original"];

  if (options.feedbackToken !== undefined) {
    originalHeaders.push(`${SMTP_FEEDBACK_HEADER}: ${options.feedbackToken}`);
  }

  return encodeRawEmail([
    ...topHeaders,
    "",
    "--dsn-boundary",
    "Content-Type: text/plain; charset=utf-8",
    "",
    "The message could not be delivered.",
    "",
    "--dsn-boundary",
    "Content-Type: message/delivery-status",
    "",
    ...perMessageLines,
    "",
    `Final-Recipient: rfc822; ${options.finalRecipient}`,
    `Action: ${options.action ?? "failed"}`,
    `Status: ${options.status}`,
    "",
    "--dsn-boundary",
    "Content-Type: text/rfc822-headers",
    "",
    ...originalHeaders,
    "",
    "--dsn-boundary--",
    "",
  ]);
};

/** Builds an RFC 5965 Abuse Reporting Format (ARF) raw MIME message for SMTP bounce mailbox tests. */
export const buildArfEmail = (options: {
  readonly deliveredTo?: string | undefined;
  readonly feedbackToken?: string | undefined;
  readonly feedbackType?: "abuse" | "fraud" | undefined;
  readonly originalMailFrom?: string | undefined;
  readonly originalMessageId?: string | undefined;
  readonly originalRcptTo: string;
}) => {
  const topHeaders = [
    "From: feedback@isp.example.com",
    `To: ${options.deliveredTo ?? "bounces@acme.example"}`,
    "Subject: FW: Spam complaint",
    'Content-Type: multipart/report; report-type=feedback-report; boundary="arf-boundary"',
  ];

  if (options.deliveredTo !== undefined) {
    topHeaders.push(`Delivered-To: ${options.deliveredTo}`);
  }

  const reportLines = [
    `Feedback-Type: ${options.feedbackType ?? "abuse"}`,
    "User-Agent: ISP-FBL/1.0",
    "Version: 1",
    `Original-Rcpt-To: ${options.originalRcptTo}`,
  ];

  if (options.originalMailFrom !== undefined) {
    reportLines.push(`Original-Mail-From: ${options.originalMailFrom}`);
  }

  const originalHeaders = [
    "From: news@acme.example",
    `To: ${options.originalRcptTo}`,
    "Subject: Original",
  ];

  if (options.feedbackToken !== undefined) {
    originalHeaders.push(`${SMTP_FEEDBACK_HEADER}: ${options.feedbackToken}`);
  }

  if (options.originalMessageId !== undefined) {
    originalHeaders.push(`Message-ID: ${options.originalMessageId}`);
  }

  return encodeRawEmail([
    ...topHeaders,
    "",
    "--arf-boundary",
    "Content-Type: text/plain; charset=utf-8",
    "",
    "This is an email abuse report.",
    "",
    "--arf-boundary",
    "Content-Type: message/feedback-report",
    "",
    ...reportLines,
    "",
    "--arf-boundary",
    "Content-Type: text/rfc822-headers",
    "",
    ...originalHeaders,
    "",
    "--arf-boundary--",
    "",
  ]);
};
