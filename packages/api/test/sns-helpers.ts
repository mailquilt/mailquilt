import { assert } from "@effect/vitest";
import type { UnsignedSnsMessage } from "@repo/providers/testing";
import { Effect, Redacted } from "effect";

import { API_CSP, DEFAULT_REFERRER_POLICY } from "../src/security-headers.ts";
import { ownOrganization } from "./accounts.ts";
import { newList } from "./campaign-emails.ts";
import { AppFetch, SnsSigner } from "./harness.ts";
import { addReadySendingDomain } from "./ready-sending-domain.ts";

export const SES_ACCOUNT = {
  credentials: {
    accessKeyId: Redacted.make("AKIAIOSFODNN7EXAMPLE"),
    secretAccessKey: Redacted.make("wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY"),
  },
  // WARNING: each email through SES waits for its send slot (ADR 0018), on the live clock here, so the fastest rate keeps the tests quick.
  emailsPerMinute: 60_000,
  from: { email: "hello@acme.example" },
  name: "Amazon SES",
  provider: "ses",
  ses: { region: "eu-west-1" },
} as const;

let snsMessages = 0;

export const nextSnsMessageId = () => {
  snsMessages += 1;

  return `00000000-0000-4000-8000-${String(snsMessages).padStart(12, "0")}`;
};

export const notification = (message: string, timestamp = new Date()) =>
  ({
    Message: message,
    MessageId: nextSnsMessageId(),
    Timestamp: timestamp.toISOString(),
    Type: "Notification",
  }) satisfies UnsignedSnsMessage;

/** Asserts every required security header on the SES webhook endpoint (`docs/agents/testing.md`). */
export const assertWebhookSecurityHeaders = (headers: Headers) => {
  assert.strictEqual(headers.get("content-security-policy"), API_CSP);
  assert.strictEqual(headers.get("x-content-type-options"), "nosniff");
  assert.strictEqual(headers.get("x-frame-options"), "DENY");
  assert.strictEqual(headers.get("referrer-policy"), DEFAULT_REFERRER_POLICY);
  assert.deepStrictEqual(headers.getSetCookie(), []);
};

export const postSesWebhookBody = (url: string, body: string) =>
  Effect.gen(function* postBody() {
    const fetch = yield* AppFetch;

    const response = yield* Effect.promise(() =>
      fetch(url, {
        body,
        headers: {
          "content-type": "text/plain; charset=UTF-8",
          "x-amz-sns-message-type": "Notification",
        },
        method: "POST",
      })
    );

    assertWebhookSecurityHeaders(response.headers);

    return response.status;
  });

export const postSignedSns = (url: string, message: UnsignedSnsMessage) =>
  Effect.gen(function* postSigned() {
    const signer = yield* SnsSigner;

    return yield* postSesWebhookBody(url, JSON.stringify(signer.sign(message)));
  });

export const sesSetup = Effect.gen(function* setUpSesOrganization() {
  const owner = yield* ownOrganization;
  const { client, params } = owner;

  const connection = yield* client.providerConnections.create({
    params,
    payload: SES_ACCOUNT,
  });

  const list = yield* newList(owner, "Newsletter");

  yield* client.organizations.updatePostalAddress({
    params,
    payload: { postalAddress: "14 Mill Lane\nBristol BS1 4XE" },
  });

  yield* addReadySendingDomain(owner);

  const { url } = yield* client.providerConnections.sesNotificationsUrl({
    params: { ...params, providerConnectionId: connection.id },
  });

  return { ...owner, connectionId: connection.id, listId: list.id, url };
});

export type SesOrganization = Effect.Success<typeof sesSetup>;
