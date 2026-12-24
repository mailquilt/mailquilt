import { assert } from "@effect/vitest";
import { SmtpOutbox } from "@repo/core/testing";
import type { ListId } from "@repo/domain";
import { Effect, pipe } from "effect";

import type { ownOrganization } from "./accounts.ts";
import { APP_URL, AppFetch, QueueWorker } from "./harness.ts";
import { addReadySendingDomain } from "./ready-sending-domain.ts";

/** A signed-in person's typed client and their Organization's path params. */
export type Owner = Effect.Success<typeof ownOrganization>;

const ANGLE_BRACKET_URL = /^<(?<url>[^>\s]+)>$/u;

let campaigns = 0;

export const newList = ({ client, params }: Owner, name: string) =>
  client.lists.create({ params, payload: { name } });

/** Subscribes `emails` to `listId` and sends a Campaign to it and to `alsoListIds`. */
export const startCampaign = (
  owner: Owner,
  listId: ListId,
  emails: readonly string[],
  alsoListIds: readonly ListId[] = []
) =>
  Effect.gen(function* startSendingToList() {
    campaigns += 1;

    const { client, params } = owner;

    yield* pipe(
      emails,
      Effect.forEach((email) =>
        client.contacts
          .create({ params, payload: { email, listIds: [listId] } })
          .pipe(Effect.ignore)
      )
    );

    const connection = yield* client.providerConnections.create({
      params,
      payload: {
        from: { email: "hello@acme.example" },
        name: "Postmark",
        smtp: { host: "smtp.example.com", port: 587, security: "starttls" },
      },
    });

    const subject = `News #${campaigns}`;

    const campaign = yield* client.campaigns.create({
      params,
      payload: {
        excludedListIds: [],
        from: { email: "news@acme.example", name: "Acme News" },
        html: "<html><body><p>Hello!</p></body></html>",
        listIds: [listId, ...alsoListIds],
        providerConnectionId: connection.id,
        replyTo: "replies@acme.example",
        subject,
      },
    });

    yield* client.organizations.updatePostalAddress({
      params,
      payload: { postalAddress: "14 Mill Lane\nBristol BS1 4XE" },
    });
    yield* addReadySendingDomain(owner).pipe(
      Effect.catchTag("SendingDomainAlreadyExists", () => Effect.void)
    );
    yield* client.campaigns.send({
      params: { ...params, campaignId: campaign.id },
    });

    return { campaignId: campaign.id, subject };
  });

export const sentWith = (subject: string) =>
  Effect.gen(function* sentEmails() {
    const outbox = yield* SmtpOutbox;

    return (yield* outbox.sent)
      .filter((sent) => sent.email.subject === subject)
      .map((sent) => sent.email);
  });

export const sendCampaign = (
  owner: Owner,
  listId: ListId,
  emails: readonly string[],
  alsoListIds: readonly ListId[] = []
) =>
  Effect.gen(function* sendToList() {
    const { subject } = yield* startCampaign(
      owner,
      listId,
      emails,
      alsoListIds
    );

    yield* (yield* QueueWorker).deliverAll;

    return yield* sentWith(subject);
  });

export const unsubscribePath = (email: {
  readonly headers?: Record<string, string>;
}) => {
  const header = email.headers?.["List-Unsubscribe"];

  assert.isDefined(header, "Expected List-Unsubscribe header");

  const matchedUrl = ANGLE_BRACKET_URL.exec(header)?.groups?.url;

  assert.isDefined(
    matchedUrl,
    `Expected RFC 8058 <url> delimiters in List-Unsubscribe header, got: ${header}`
  );

  const parsed = new URL(matchedUrl);

  assert.strictEqual(parsed.origin, APP_URL);
  assert.strictEqual(parsed.pathname, "/unsubscribe");

  return `${parsed.pathname}${parsed.search}`;
};

/** Asserts every required public-page security header (`docs/security.md`, `docs/agents/testing.md`). */
export const assertPublicPageHeaders = (
  headers: Headers,
  options?: { readonly cacheControl?: string }
) => {
  assert.strictEqual(
    headers.get("cache-control"),
    options?.cacheControl ?? "no-store"
  );
  assert.strictEqual(headers.get("referrer-policy"), "no-referrer");
  assert.strictEqual(headers.get("x-robots-tag"), "noindex");
  assert.strictEqual(headers.get("x-content-type-options"), "nosniff");
  assert.strictEqual(headers.get("x-frame-options"), "DENY");

  const csp = headers.get("content-security-policy") ?? "";

  assert.include(csp, "default-src 'none'");
  assert.include(csp, "frame-ancestors 'none'");

  if ((headers.get("content-type") ?? "").includes("text/html")) {
    assert.include(csp, "form-action 'self'");
    assert.include(csp, "base-uri 'none'");
  }

  assert.deepStrictEqual(headers.getSetCookie(), []);
};

const responseOf = (response: Response) =>
  Effect.gen(function* readResponse() {
    assertPublicPageHeaders(response.headers);

    return {
      headers: Object.fromEntries(response.headers.entries()),
      html: (yield* Effect.promise(() => response.text())).replaceAll(
        "<wbr/>",
        ""
      ),
      location: response.headers.get("location"),
      status: response.status,
    };
  });

export const open = (path: string) =>
  Effect.gen(function* openPage() {
    const fetch = yield* AppFetch;

    return yield* responseOf(
      yield* Effect.promise(() => fetch(`${APP_URL}${path}`))
    );
  });

export const post = (path: string, body: string) =>
  Effect.gen(function* postForm() {
    const fetch = yield* AppFetch;

    return yield* responseOf(
      yield* Effect.promise(() =>
        fetch(`${APP_URL}${path}`, {
          body,
          headers: { "content-type": "application/x-www-form-urlencoded" },
          method: "POST",
          redirect: "manual",
        })
      )
    );
  });

export const postMultipart = (path: string) =>
  Effect.gen(function* postMultipartForm() {
    const fetch = yield* AppFetch;
    const body = new FormData();

    body.set("List-Unsubscribe", "One-Click");

    return yield* responseOf(
      yield* Effect.promise(() =>
        fetch(`${APP_URL}${path}`, {
          body,
          method: "POST",
          redirect: "manual",
        })
      )
    );
  });

export const statusOn = (
  { client, params }: Owner,
  listId: ListId,
  email: string
) =>
  Effect.gen(function* subscriptionStatus() {
    const page = yield* client.contacts.list({
      params,
      query: { listId },
    });

    return page?.contacts
      .find((contact) => contact.email === email)
      ?.subscriptions.find((subscription) => subscription.listId === listId)
      ?.status;
  });
