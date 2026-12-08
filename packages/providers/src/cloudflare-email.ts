import { CloudflareEmailProvider, SendDeferred } from "@repo/core";
import type { CloudflareEmailSettings, OutgoingEmail } from "@repo/core";
import type {
  CloudflareAccountSummary,
  CloudflareInspection,
  Sender,
} from "@repo/domain";
import { CloudflareAccountId, SendFailed } from "@repo/domain";
import { Duration, Effect, Layer, Option, Redacted, Schema } from "effect";
import { HttpClient, HttpClientRequest } from "effect/http";
import type { HttpClientResponse } from "effect/http";

import { formatFailureDetail } from "./failure-detail.ts";
import { unanswered } from "./unanswered.ts";

const REQUEST_TIMEOUT = Duration.seconds(30);

const PROVIDER = "Cloudflare";

const sendUrl = (settings: CloudflareEmailSettings) =>
  `https://api.cloudflare.com/client/v4/accounts/${settings.account.accountId}/email/sending/send`;

const ACCOUNTS_URL =
  "https://api.cloudflare.com/client/v4/accounts?per_page=50";

const TOKEN_VERIFY_URL =
  "https://api.cloudflare.com/client/v4/user/tokens/verify";

const limitsUrl = (accountId: string) =>
  `https://api.cloudflare.com/client/v4/accounts/${accountId}/email/sending/limits`;

const LINE_BREAKS = /[\r\n]+/gu;

// WARNING: Cloudflare writes the From header from this name; a line break in it could start a header of its own, so it's sent on one line.
const mailbox = ({ email, name }: typeof Sender.Type) =>
  name === null || name === ""
    ? email
    : { address: email, name: name.replaceAll(LINE_BREAKS, " ") };

interface SendRequest {
  readonly from: string | { readonly address: string; readonly name: string };
  readonly to: string;
  readonly subject: string;
  html?: string;
  text?: string;
  reply_to?: string;
  headers?: Readonly<Record<string, string>>;
}

const sendRequest = (email: OutgoingEmail) => {
  const request: SendRequest = {
    from: mailbox(email.from),
    subject: email.subject.replaceAll(LINE_BREAKS, ""),
    to: email.to,
  };

  if (email.html !== undefined) {
    request.html = email.html;
  }

  if (email.text !== undefined) {
    request.text = email.text;
  }

  if (email.replyTo !== undefined) {
    request.reply_to = email.replyTo;
  }

  if (email.headers !== undefined) {
    request.headers = email.headers;
  }

  return JSON.stringify(request);
};

const Addresses = Schema.optionalKey(Schema.Array(Schema.String));

const Sent = Schema.Struct({
  result: Schema.Struct({
    message_id: Schema.optionalKey(Schema.String),
    permanent_bounces: Addresses,
    suppressed_recipients: Addresses,
  }),
});

const Refusal = Schema.Struct({
  errors: Schema.Array(
    Schema.Struct({ code: Schema.Number, message: Schema.String })
  ),
});

const decodeSent = Schema.decodeUnknownOption(Sent);

const AccountsResponse = Schema.Struct({
  result: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      name: Schema.String,
    })
  ),
});

const TokenVerifyResponse = Schema.Struct({
  result: Schema.Struct({
    status: Schema.String,
  }),
});

const decodeAccounts = Schema.decodeUnknownOption(AccountsResponse);

const decodeTokenVerify = Schema.decodeUnknownOption(TokenVerifyResponse);

const decodeAccountId = Schema.decodeUnknownOption(CloudflareAccountId);

const decodeRefusal = Schema.decodeUnknownOption(
  Schema.fromJsonString(Refusal)
);

const toSendFailedOnly = (error: SendFailed | SendDeferred) =>
  error._tag === "SendDeferred" ? error.failed : error;

// WARNING: Free plans send only to addresses verified in the account; that refuses one recipient, not the connection, so the rest of the batch still goes to the verified ones.
const RECIPIENT_PLAN_RESTRICTED = 10_208;

// WARNING: only a reply that shows Cloudflare never took the email may be tried again; a 500, 502 or 504 may come after it was accepted, so it's failed, never retried.
const NOT_TAKEN_STATUSES = new Set([429, 503]);

// WARNING: these refuse the token or the account, so every email through the connection, not one; they're `auth`, and the rest of the batch is recorded with them untried.
const ACCOUNT_STATUSES = new Set([401, 403, 404]);

const SERVER_ERROR = 500;

const refusal = (response: HttpClientResponse.HttpClientResponse) =>
  Effect.gen(function* refusalOf() {
    const text = yield* response.text.pipe(Effect.orElseSucceed(() => ""));

    const errors = Option.match(decodeRefusal(text), {
      onNone: () => [],
      onSome: (body) => body.errors,
    });

    const fallback = `${PROVIDER} answered ${response.status}.`;

    const rawDetail =
      errors.length === 0
        ? fallback
        : errors
            .map(({ code, message }) => {
              const trimmed = message.trim();

              return trimmed === "" ? String(code) : `${code}: ${trimmed}`;
            })
            .join("; ");

    const detail = formatFailureDetail(rawDetail, fallback);

    if (NOT_TAKEN_STATUSES.has(response.status)) {
      return new SendDeferred({
        everyEmail: true,
        failed: new SendFailed({ detail, reason: "failed" }),
      });
    }

    const recipientOnly = errors.some(
      ({ code }) => code === RECIPIENT_PLAN_RESTRICTED
    );

    if (ACCOUNT_STATUSES.has(response.status) && !recipientOnly) {
      return new SendFailed({ detail, reason: "auth" });
    }

    return new SendFailed({
      detail,
      reason: response.status >= SERVER_ERROR ? "failed" : "rejected",
    });
  });

const lists = (addresses: readonly string[] | undefined, to: string) =>
  (addresses ?? []).some(
    (address) => address.toLowerCase() === to.toLowerCase()
  );

const TIMED_OUT = new SendFailed({
  detail: `${PROVIDER} didn't answer within ${Duration.format(REQUEST_TIMEOUT)}.`,
  reason: "failed",
});

const NO_MESSAGE_ID = new SendFailed({
  detail: `${PROVIDER} accepted the email but didn't say its ID.`,
  reason: "failed",
});

const HEADER_SAFE_TOKEN = /^[\u0020-\u007E]+$/u;

const INVALID_TOKEN = new SendFailed({
  detail: `${PROVIDER} API token contains invalid characters.`,
  reason: "auth",
});

/**
 * Sends through Cloudflare Email's REST API, one recipient to each request,
 * with the connection's API token, through Effect's `HttpClient`. Requests go
 * only to Cloudflare's own API. An email Cloudflare answers that it bounced for
 * good, or didn't send because the address is on its suppression list, is
 * refused; Cloudflare sends Mailquilt no bounces or complaints after that.
 */
export const cloudflareEmailProviderLayer = Layer.effect(
  CloudflareEmailProvider,
  Effect.gen(function* cloudflareEmailProvider() {
    const http = yield* HttpClient.HttpClient;

    const get = (apiToken: string, url: string) =>
      http
        .execute(
          HttpClientRequest.get(url).pipe(
            HttpClientRequest.bearerToken(apiToken)
          )
        )
        .pipe(
          Effect.catchTag("HttpClientError", (failure) =>
            Effect.fail(toSendFailedOnly(unanswered(PROVIDER, failure)))
          )
        );

    return {
      inspect: (credentials, providedAccountId) =>
        Effect.gen(function* inspectCloudflare() {
          const apiToken = Redacted.value(credentials.apiToken);

          if (!HEADER_SAFE_TOKEN.test(apiToken)) {
            return yield* INVALID_TOKEN;
          }

          let accounts: (typeof CloudflareAccountSummary.Type)[] = [];
          let accountLookupAllowed = true;
          let selectedAccountId: string | null = providedAccountId ?? null;

          if (selectedAccountId === null) {
            const accountsResponse = yield* get(apiToken, ACCOUNTS_URL);

            if (
              accountsResponse.status >= 200 &&
              accountsResponse.status < 300
            ) {
              const parsed = yield* accountsResponse.json.pipe(
                Effect.map(decodeAccounts),
                Effect.orElseSucceed(() => Option.none())
              );

              if (Option.isSome(parsed)) {
                accounts = parsed.value.result.flatMap((entry) => {
                  const id = decodeAccountId(entry.id);

                  return Option.isSome(id)
                    ? [{ id: id.value, name: entry.name }]
                    : [];
                });
              }

              if (accounts.length === 1 && accounts[0] !== undefined) {
                selectedAccountId = accounts[0].id;
              } else if (accounts.length > 1) {
                return {
                  accountLookupAllowed: true,
                  accounts,
                  provider: "cloudflare" as const,
                  selectedAccountId: null,
                  sendingReady: false,
                } satisfies typeof CloudflareInspection.Type;
              } else {
                accountLookupAllowed = false;
              }
            } else {
              const verifyResponse = yield* get(
                apiToken,
                TOKEN_VERIFY_URL
              ).pipe(Effect.orElseSucceed(() => null));

              const active =
                verifyResponse !== null &&
                verifyResponse.status >= 200 &&
                verifyResponse.status < 300 &&
                Option.match(
                  yield* verifyResponse.json.pipe(
                    Effect.map(decodeTokenVerify),
                    Effect.orElseSucceed(() => Option.none())
                  ),
                  {
                    onNone: () => false,
                    onSome: (body) => body.result.status === "active",
                  }
                );

              if (!active) {
                return yield* refusal(accountsResponse).pipe(
                  Effect.map(toSendFailedOnly),
                  Effect.flatMap(Effect.fail)
                );
              }

              accountLookupAllowed = false;
            }
          }

          if (selectedAccountId === null) {
            return {
              accountLookupAllowed,
              accounts,
              provider: "cloudflare" as const,
              selectedAccountId: null,
              sendingReady: false,
            } satisfies typeof CloudflareInspection.Type;
          }

          const limitsResponse = yield* get(
            apiToken,
            limitsUrl(selectedAccountId)
          );

          if (limitsResponse.status < 200 || limitsResponse.status > 299) {
            return yield* refusal(limitsResponse).pipe(
              Effect.map(toSendFailedOnly),
              Effect.flatMap(Effect.fail)
            );
          }

          return {
            accountLookupAllowed,
            accounts,
            provider: "cloudflare" as const,
            selectedAccountId,
            sendingReady: true,
          } satisfies typeof CloudflareInspection.Type;
        }).pipe(
          Effect.timeout(REQUEST_TIMEOUT),
          Effect.catchTag("TimeoutError", () => Effect.fail(TIMED_OUT))
        ),

      send: (settings, email) =>
        Effect.gen(function* send() {
          const apiToken = Redacted.value(settings.credentials.apiToken);

          if (!HEADER_SAFE_TOKEN.test(apiToken)) {
            return yield* INVALID_TOKEN;
          }

          const request = HttpClientRequest.post(sendUrl(settings)).pipe(
            HttpClientRequest.bearerToken(apiToken),
            HttpClientRequest.bodyText(sendRequest(email), "application/json")
          );

          const response = yield* http
            .execute(request)
            .pipe(
              Effect.catchTag("HttpClientError", (error) =>
                Effect.fail(unanswered(PROVIDER, error))
              )
            );

          if (response.status < 200 || response.status > 299) {
            return yield* refusal(response).pipe(Effect.flatMap(Effect.fail));
          }

          const { result } = yield* response.json.pipe(
            Effect.map(decodeSent),
            Effect.flatMap(Effect.fromOption),
            Effect.mapError(() => NO_MESSAGE_ID)
          );

          if (lists(result.permanent_bounces, email.to)) {
            return yield* new SendFailed({
              detail: `${PROVIDER} says the address bounced for good.`,
              reason: "rejected",
            });
          }

          if (lists(result.suppressed_recipients, email.to)) {
            return yield* new SendFailed({
              detail: `${PROVIDER} didn't send it, because the address is on its suppression list.`,
              reason: "rejected",
            });
          }

          if (result.message_id === undefined) {
            return yield* NO_MESSAGE_ID;
          }

          return { messageId: result.message_id };
        }).pipe(
          Effect.timeout(REQUEST_TIMEOUT),
          Effect.catchTag("TimeoutError", () => Effect.fail(TIMED_OUT))
        ),
    };
  })
);
