import { createHmac, timingSafeEqual } from "node:crypto";

import {
  InvalidMailtrapWebhook,
  MailtrapProvider,
  OutboundGuard,
  SendDeferred,
} from "@repo/core";
import type {
  MailtrapConfiguredWebhooks,
  MailtrapConfigureWebhooksInput,
  MailtrapInspectInput,
  MailtrapSettings,
  MailtrapVerifyWebhookInput,
  OutgoingEmail,
  ProviderFeedback,
  VerifiedMailtrapWebhook,
  VerifiedMailtrapWebhookEvent,
} from "@repo/core";
import type {
  MailtrapAccountInspection,
  MailtrapDiscoveredDomain,
  MailtrapStream,
} from "@repo/domain";
import { DkimSelector, DomainName, SendFailed } from "@repo/domain";
import {
  Duration,
  Effect,
  Layer,
  Option,
  Redacted,
  Schema,
  Stream,
} from "effect";
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";
import type { HttpClientError, HttpClientResponse } from "effect/http";

const MAILTRAP_SEND_HOSTS: Record<MailtrapStream, string> = {
  bulk: "bulk.api.mailtrap.io",
  transactional: "send.api.mailtrap.io",
};

const MAILTRAP_MANAGEMENT_HOST = "mailtrap.io";

const HTTPS_PORT = 443;

/** Strict per-request timeout for Mailtrap message sends. */
export const MAILTRAP_SEND_TIMEOUT = Duration.seconds(15);

/** Strict per-request timeout for Mailtrap domain discovery and webhook setup calls. */
export const MAILTRAP_INSPECT_TIMEOUT = Duration.seconds(10);

const MAX_RESPONSE_BYTES = 64 * 1024;

const MAILTRAP_WEBHOOK_EVENTS = [
  "bounce",
  "soft_bounce",
  "spam_complaint",
] as const;

const LINE_BREAKS = /[\r\n]+/gu;

const DKIM_RECORD_NAME =
  /^(?<selector>[a-z0-9](?:[a-z0-9._-]{0,61}[a-z0-9])?)\._domainkey(?:\.|$)/iu;

const SHA256_PREFIX = /^sha256=/iu;

const HEX_64_PATTERN = /^[0-9a-f]{64}$/iu;

const CONNECT_FAILURE_CODES = new Set([
  "EAI_AGAIN",
  "ECONNREFUSED",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "ENOTFOUND",
  "UND_ERR_CONNECT_TIMEOUT",
]);

const MAX_CAUSE_DEPTH = 5;

const MAX_CAUSES = 32;

const ErrorCauseSchema = Schema.Struct({
  cause: Schema.optionalKey(Schema.Unknown),
  code: Schema.optionalKey(Schema.String),
  errors: Schema.optionalKey(Schema.Array(Schema.Unknown)),
  syscall: Schema.optionalKey(Schema.String),
});

const decodeErrorCause = Schema.decodeUnknownOption(ErrorCauseSchema);

const isConnectFailure = (error: HttpClientError.HttpClientError) => {
  const seen = new Set<unknown>();

  const stack: { readonly depth: number; readonly value: unknown }[] = [
    { depth: 0, value: error.reason },
  ];

  let visited = 0;

  while (stack.length > 0 && visited < MAX_CAUSES) {
    const current = stack.pop();

    if (
      current === undefined ||
      current.depth >= MAX_CAUSE_DEPTH ||
      seen.has(current.value)
    ) {
      continue;
    }

    seen.add(current.value);
    visited += 1;

    const decoded = decodeErrorCause(current.value);

    if (Option.isNone(decoded)) {
      continue;
    }

    const { cause, code = "", errors, syscall } = decoded.value;

    if (
      CONNECT_FAILURE_CODES.has(code) ||
      (code === "ETIMEDOUT" && syscall === "connect")
    ) {
      return true;
    }

    if (errors !== undefined) {
      for (const nested of errors) {
        stack.push({ depth: current.depth + 1, value: nested });
      }
    }

    if (cause !== undefined) {
      stack.push({ depth: current.depth + 1, value: cause });
    }
  }

  return false;
};

const bearerAuthHeader = (apiToken: Redacted.Redacted<string>) =>
  `Bearer ${Redacted.value(apiToken)}`;

const drainResponse = (response: HttpClientResponse.HttpClientResponse) =>
  response.stream.pipe(Stream.take(1), Stream.runDrain, Effect.ignore);

const boundedBodyText = (response: HttpClientResponse.HttpClientResponse) =>
  response.stream.pipe(
    Stream.runFoldEffect(
      () => new Uint8Array(0),
      (read, chunk) =>
        read.length + chunk.length > MAX_RESPONSE_BYTES
          ? Effect.fail(
              new SendFailed({
                detail: "Mailtrap response exceeded maximum allowed size.",
                reason: "failed",
              })
            )
          : Effect.succeed(Uint8Array.from([...read, ...chunk]))
    ),
    Effect.mapError((streamFailure) =>
      streamFailure._tag === "SendFailed"
        ? streamFailure
        : new SendFailed({
            detail: "Mailtrap response stream ended unexpectedly.",
            reason: "failed",
          })
    ),
    Effect.map((bytes) => new TextDecoder("utf-8").decode(bytes))
  );

const SendResponseSchema = Schema.fromJsonString(
  Schema.Struct({
    message_ids: Schema.optionalKey(Schema.Array(Schema.String)),
    success: Schema.Boolean,
  })
);

const decodeSendResponse = Schema.decodeUnknownOption(SendResponseSchema);

const AccountSummarySchema = Schema.Struct({
  id: Schema.Int,
});

const AccountsListResponseSchema = Schema.fromJsonString(
  Schema.Array(AccountSummarySchema)
);

const decodeAccountsListResponse = Schema.decodeUnknownOption(
  AccountsListResponseSchema
);

const DnsRecordSchema = Schema.Struct({
  domain: Schema.optionalKey(Schema.String),
  name: Schema.optionalKey(Schema.String),
  type: Schema.optionalKey(Schema.String),
});

const SendingDomainItemSchema = Schema.Struct({
  compliance_status: Schema.optionalKey(Schema.NullOr(Schema.String)),
  dns_records: Schema.optionalKey(Schema.Array(DnsRecordSchema)),
  dns_verified: Schema.optionalKey(Schema.Boolean),
  domain_name: Schema.String,
  id: Schema.Int,
  verified: Schema.optionalKey(Schema.Boolean),
});

const SendingDomainsEnvelopeSchema = Schema.fromJsonString(
  Schema.Union([
    Schema.Array(SendingDomainItemSchema),
    Schema.Struct({
      data: Schema.Array(SendingDomainItemSchema),
    }),
  ])
);

const decodeSendingDomainsResponse = Schema.decodeUnknownOption(
  SendingDomainsEnvelopeSchema
);

const WebhookCreateResponseSchema = Schema.fromJsonString(
  Schema.Struct({
    data: Schema.optionalKey(
      Schema.Struct({
        signing_secret: Schema.optionalKey(Schema.String),
      })
    ),
    signing_secret: Schema.optionalKey(Schema.String),
  })
);

const decodeWebhookCreateResponse = Schema.decodeUnknownOption(
  WebhookCreateResponseSchema
);

const MailtrapWebhookEventSchema = Schema.Struct({
  event: Schema.optionalKey(Schema.String),
  event_id: Schema.optionalKey(Schema.String),
  message_id: Schema.optionalKey(Schema.String),
});

const MailtrapWebhookPayloadSchema = Schema.fromJsonString(
  Schema.Struct({
    events: Schema.Array(MailtrapWebhookEventSchema),
  })
);

const decodeMailtrapWebhookPayload = Schema.decodeUnknownOption(
  MailtrapWebhookPayloadSchema
);

const decodeDomainName = Schema.decodeUnknownOption(DomainName);

const decodeDkimSelector = Schema.decodeUnknownOption(DkimSelector);

const extractDkimSelectors = (
  records: readonly (typeof DnsRecordSchema.Type)[] | undefined
) => {
  const selectors: (typeof DkimSelector.Type)[] = [];

  if (records === undefined) {
    return selectors;
  }

  const seen = new Set<string>();

  for (const record of records) {
    const candidates = [record.name, record.domain].filter(
      (value): value is string => value !== undefined && value.trim() !== ""
    );

    let rawSelector: string | undefined;

    for (const candidate of candidates) {
      const match = DKIM_RECORD_NAME.exec(candidate.trim());

      if (match?.groups?.selector !== undefined) {
        rawSelector = match.groups.selector;
        break;
      }
    }

    if (rawSelector === undefined) {
      continue;
    }

    const decoded = decodeDkimSelector(rawSelector);

    if (Option.isSome(decoded) && !seen.has(decoded.value)) {
      seen.add(decoded.value);
      selectors.push(decoded.value);
    }
  }

  return selectors;
};

const mapMailtrapFeedback = (
  event: string | undefined,
  rawMessageId: string | undefined
) => {
  const providerMessageId = rawMessageId?.trim() ?? "";

  if (providerMessageId === "" || event === undefined) {
    return Option.none<ProviderFeedback>();
  }

  const normalized = event.trim().toLowerCase();

  if (normalized === "bounce") {
    return Option.some<ProviderFeedback>({
      kind: "hard-bounce",
      providerMessageId,
    });
  }

  if (normalized === "soft_bounce") {
    return Option.some<ProviderFeedback>({
      kind: "soft-bounce",
      providerMessageId,
    });
  }

  if (normalized === "spam" || normalized === "spam_complaint") {
    return Option.some<ProviderFeedback>({
      kind: "complaint",
      providerMessageId,
    });
  }

  return Option.none<ProviderFeedback>();
};

/**
 * Verifies an inbound Mailtrap webhook JSON payload against a connection's
 * webhook signing secret by comparing `Mailtrap-Signature` to
 * `HMAC-SHA256(signingSecret, rawBody)` via `timingSafeEqual`, and maps
 * `bounce`, `soft_bounce`, and `spam`/`spam_complaint` events to
 * `ProviderFeedback`.
 */
export const verifyMailtrapWebhook = (input: MailtrapVerifyWebhookInput) =>
  Effect.suspend(() => {
    const providedHex = input.signatureHeader
      .trim()
      .replace(SHA256_PREFIX, "")
      .trim();

    if (!HEX_64_PATTERN.test(providedHex)) {
      return Effect.fail(
        new InvalidMailtrapWebhook({
          detail: "Mailtrap webhook signature header is missing or malformed.",
        })
      );
    }

    const expectedHex = createHmac(
      "sha256",
      Redacted.value(input.signingSecret)
    )
      .update(input.rawBody, "utf-8")
      .digest("hex");

    const expectedBuf = Buffer.from(expectedHex, "hex");
    const providedBuf = Buffer.from(providedHex.toLowerCase(), "hex");

    if (
      expectedBuf.length !== providedBuf.length ||
      !timingSafeEqual(expectedBuf, providedBuf)
    ) {
      return Effect.fail(
        new InvalidMailtrapWebhook({
          detail: "Mailtrap webhook signature did not match.",
        })
      );
    }

    const decoded = decodeMailtrapWebhookPayload(input.rawBody);

    if (Option.isNone(decoded)) {
      return Effect.fail(
        new InvalidMailtrapWebhook({
          detail: "Mailtrap webhook payload could not be decoded.",
        })
      );
    }

    const events: VerifiedMailtrapWebhookEvent[] = [];

    for (const item of decoded.value.events) {
      const eventId = item.event_id?.trim() ?? "";

      if (eventId.length === 0) {
        continue;
      }

      events.push({
        eventId,
        feedback: mapMailtrapFeedback(item.event, item.message_id),
      });
    }

    return Effect.succeed({ events } satisfies VerifiedMailtrapWebhook);
  });

interface MailtrapSendBody {
  readonly from: { readonly email: string; readonly name?: string };
  headers?: Record<string, string>;
  html?: string;
  readonly subject: string;
  text?: string;
  readonly to: readonly { readonly email: string }[];
}

interface MailtrapWebhookCreateBody {
  domain_id?: number;
  readonly event_types: readonly string[];
  readonly payload_format: "json";
  readonly sending_stream: MailtrapStream;
  readonly url: string;
  readonly webhook_type: "email_sending";
}

const buildSendBody = (email: OutgoingEmail) => {
  const from =
    email.from.name !== null && email.from.name.length > 0
      ? { email: email.from.email, name: email.from.name }
      : { email: email.from.email };

  const headers: Record<string, string> = {};

  if (email.replyTo !== undefined) {
    headers["Reply-To"] = email.replyTo;
  }

  for (const [name, value] of Object.entries(email.headers ?? {})) {
    headers[name] = value;
  }

  const hasHeaders = Object.keys(headers).length > 0;

  const payload: MailtrapSendBody = {
    from,
    subject: email.subject.replaceAll(LINE_BREAKS, ""),
    to: [{ email: email.to }],
  };

  if (hasHeaders) {
    payload.headers = headers;
  }

  if (email.html !== undefined) {
    payload.html = email.html;
  }

  if (email.text !== undefined) {
    payload.text = email.text;
  }

  return JSON.stringify(payload);
};

const classifySendStatus = (status: number) => {
  if (status === 401 || status === 403) {
    return new SendFailed({
      detail: "Mailtrap rejected the API token or stream permissions.",
      reason: "auth",
    });
  }

  if (status === 429) {
    return new SendDeferred({
      everyEmail: true,
      failed: new SendFailed({
        detail: "Mailtrap rate limited the send request.",
        reason: "unavailable",
      }),
    });
  }

  if (status === 503) {
    return new SendDeferred({
      everyEmail: true,
      failed: new SendFailed({
        detail: "Mailtrap is temporarily unavailable.",
        reason: "unavailable",
      }),
    });
  }

  if (status === 500 || status === 502 || status === 504) {
    return new SendFailed({
      detail: `Mailtrap answered with HTTP ${status}.`,
      reason: "failed",
    });
  }

  if (
    status === 400 ||
    status === 402 ||
    status === 404 ||
    status === 422 ||
    (status >= 400 && status < 500)
  ) {
    return new SendFailed({
      detail: `Mailtrap rejected the message (HTTP ${status}).`,
      reason: "rejected",
    });
  }

  return new SendFailed({
    detail: `Mailtrap answered with HTTP ${status}.`,
    reason: "failed",
  });
};

const classifyInspectStatus = (status: number) => {
  if (status === 401) {
    return new SendFailed({
      detail: "Mailtrap rejected that API token.",
      reason: "auth",
    });
  }

  if (status === 429 || status === 503) {
    return new SendFailed({
      detail: "Mailtrap is temporarily unavailable.",
      reason: "unavailable",
    });
  }

  return new SendFailed({
    detail: `Mailtrap answered with HTTP ${status}.`,
    reason: "failed",
  });
};

/**
 * Mailtrap implementation of `MailtrapProvider`. Connects strictly to
 * Mailtrap's fixed REST endpoints (`bulk.api.mailtrap.io`,
 * `send.api.mailtrap.io`, and `mailtrap.io`) after checking `OutboundGuard`
 * (ADR 0010), refuses redirects, bounds response reads to 64 KiB, enforces
 * strict timeouts, and never leaks raw `HttpClientError` messages or API
 * tokens in errors.
 */
export const mailtrapProviderLayer = Layer.effect(
  MailtrapProvider,
  Effect.gen(function* makeMailtrapProvider() {
    const http = yield* HttpClient.HttpClient;
    const guard = yield* OutboundGuard;

    const checkHost = (host: string) =>
      guard.check(host, HTTPS_PORT).pipe(
        Effect.mapError(
          () =>
            new SendFailed({
              detail: "Mailtrap host was refused by the outbound guard.",
              reason: "blocked",
            })
        ),
        Effect.as(host)
      );

    // WARNING: never include raw `HttpClientError` messages or API tokens in returned errors.
    const executeManagementRequest = (
      apiToken: Redacted.Redacted<string>,
      buildRequest: (baseUrl: string) => HttpClientRequest.HttpClientRequest
    ) =>
      Effect.gen(function* callMailtrapManagement() {
        const host = yield* checkHost(MAILTRAP_MANAGEMENT_HOST);

        const request = buildRequest(`https://${host}`).pipe(
          HttpClientRequest.setHeader("accept", "application/json"),
          HttpClientRequest.setHeader(
            "authorization",
            bearerAuthHeader(apiToken)
          )
        );

        const response = yield* http.execute(request).pipe(
          Effect.provideService(FetchHttpClient.RequestInit, {
            redirect: "manual",
          }),
          Effect.mapError((error) =>
            isConnectFailure(error)
              ? new SendFailed({
                  detail: "Mailtrap could not be reached.",
                  reason: "unreachable",
                })
              : new SendFailed({
                  detail: "Mailtrap did not answer.",
                  reason: "failed",
                })
          )
        );

        if (response.status >= 200 && response.status < 300) {
          const text = yield* boundedBodyText(response);

          return { status: response.status, text };
        }

        yield* drainResponse(response);

        return { status: response.status, text: "" };
      }).pipe(
        Effect.timeout(MAILTRAP_INSPECT_TIMEOUT),
        Effect.catchTag("TimeoutError", () =>
          Effect.fail(
            new SendFailed({
              detail: `Mailtrap did not answer within ${Duration.format(MAILTRAP_INSPECT_TIMEOUT)}.`,
              reason: "failed",
            })
          )
        )
      );

    const resolveAccountId = (apiToken: Redacted.Redacted<string>) =>
      Effect.gen(function* fetchFirstAccount() {
        const response = yield* executeManagementRequest(apiToken, (baseUrl) =>
          HttpClientRequest.get(`${baseUrl}/api/accounts`)
        );

        if (response.status === 401) {
          return { _tag: "auth" as const };
        }

        if (response.status === 403) {
          return { _tag: "forbidden" as const };
        }

        if (response.status < 200 || response.status >= 300) {
          return yield* classifyInspectStatus(response.status);
        }

        const decoded = decodeAccountsListResponse(response.text);

        if (Option.isNone(decoded)) {
          return yield* new SendFailed({
            detail: "Mailtrap returned an unreadable account list.",
            reason: "failed",
          });
        }

        const [first] = decoded.value;

        if (first === undefined) {
          return { _tag: "empty" as const };
        }

        return { _tag: "ok" as const, accountId: first.id };
      });

    return {
      send: (settings: MailtrapSettings, email: OutgoingEmail) =>
        Effect.gen(function* sendMailtrapEmail() {
          const host = yield* checkHost(
            MAILTRAP_SEND_HOSTS[settings.account.stream]
          );

          const request = HttpClientRequest.post(
            `https://${host}/api/send`
          ).pipe(
            HttpClientRequest.setHeader("accept", "application/json"),
            HttpClientRequest.setHeader(
              "authorization",
              bearerAuthHeader(settings.credentials.apiToken)
            ),
            HttpClientRequest.bodyText(buildSendBody(email), "application/json")
          );

          const response = yield* http.execute(request).pipe(
            Effect.provideService(FetchHttpClient.RequestInit, {
              redirect: "manual",
            }),
            Effect.mapError((error) =>
              isConnectFailure(error)
                ? new SendDeferred({
                    everyEmail: true,
                    failed: new SendFailed({
                      detail: "Mailtrap could not be reached.",
                      reason: "unreachable",
                    }),
                  })
                : new SendFailed({
                    detail: "Mailtrap did not answer.",
                    reason: "failed",
                  })
            )
          );

          if (response.status < 200 || response.status >= 300) {
            yield* drainResponse(response);

            return yield* classifySendStatus(response.status);
          }

          const text = yield* boundedBodyText(response);
          const decoded = decodeSendResponse(text);

          if (Option.isNone(decoded) || !decoded.value.success) {
            return yield* new SendFailed({
              detail: "Mailtrap returned an unreadable send response.",
              reason: "failed",
            });
          }

          const messageId = decoded.value.message_ids?.[0]?.trim() ?? "";

          if (messageId.length === 0) {
            return yield* new SendFailed({
              detail: "Mailtrap returned an empty message ID.",
              reason: "failed",
            });
          }

          return { messageId };
        }).pipe(
          Effect.timeout(MAILTRAP_SEND_TIMEOUT),
          Effect.catchTag("TimeoutError", () =>
            Effect.fail(
              new SendFailed({
                detail: `Mailtrap did not answer within ${Duration.format(MAILTRAP_SEND_TIMEOUT)}.`,
                reason: "failed",
              })
            )
          )
        ),

      inspect: (input: MailtrapInspectInput) =>
        Effect.gen(function* inspectMailtrapAccount() {
          const account = yield* resolveAccountId(input.apiToken);

          if (account._tag === "auth") {
            return yield* new SendFailed({
              detail: "Mailtrap rejected that API token.",
              reason: "auth",
            });
          }

          if (account._tag === "forbidden" || account._tag === "empty") {
            return {
              accountId: null,
              canConfigureWebhooks: false,
              canListDomains: false,
              domains: [],
              provider: "mailtrap",
              stream: input.stream,
            } satisfies typeof MailtrapAccountInspection.Type;
          }

          const domainsResponse = yield* executeManagementRequest(
            input.apiToken,
            (baseUrl) =>
              HttpClientRequest.get(
                `${baseUrl}/api/accounts/${account.accountId}/sending_domains`
              )
          );

          if (domainsResponse.status === 401) {
            return yield* new SendFailed({
              detail: "Mailtrap rejected that API token.",
              reason: "auth",
            });
          }

          if (domainsResponse.status === 403) {
            return {
              accountId: account.accountId,
              canConfigureWebhooks: false,
              canListDomains: false,
              domains: [],
              provider: "mailtrap",
              stream: input.stream,
            } satisfies typeof MailtrapAccountInspection.Type;
          }

          if (domainsResponse.status < 200 || domainsResponse.status >= 300) {
            return yield* classifyInspectStatus(domainsResponse.status);
          }

          const decodedDomains = decodeSendingDomainsResponse(
            domainsResponse.text
          );

          if (Option.isNone(decodedDomains)) {
            return yield* new SendFailed({
              detail: "Mailtrap returned an unreadable sending domain list.",
              reason: "failed",
            });
          }

          const items =
            "data" in decodedDomains.value
              ? decodedDomains.value.data
              : decodedDomains.value;

          const parsed: (typeof MailtrapDiscoveredDomain.Type)[] = [];

          for (const item of items) {
            const domain = decodeDomainName(item.domain_name);

            if (Option.isNone(domain)) {
              continue;
            }

            const verified =
              item.dns_verified === true ||
              item.verified === true ||
              item.compliance_status?.toLowerCase() === "compliant";

            parsed.push({
              dkimSelectors: extractDkimSelectors(item.dns_records),
              domain: domain.value,
              id: item.id,
              verified,
            });
          }

          const domains = [
            ...parsed.filter((entry) => entry.verified),
            ...parsed.filter((entry) => !entry.verified),
          ];

          return {
            accountId: account.accountId,
            canConfigureWebhooks: true,
            canListDomains: true,
            domains,
            provider: "mailtrap",
            stream: input.stream,
          } satisfies typeof MailtrapAccountInspection.Type;
        }),

      configureWebhooks: (input: MailtrapConfigureWebhooksInput) =>
        Effect.gen(function* configureMailtrapAccountWebhooks() {
          const webhookBody: MailtrapWebhookCreateBody = {
            event_types: [...MAILTRAP_WEBHOOK_EVENTS],
            payload_format: "json",
            sending_stream: input.stream,
            url: input.webhookUrl,
            webhook_type: "email_sending",
          };

          if (input.domainId !== null) {
            webhookBody.domain_id = input.domainId;
          }

          const payload = JSON.stringify({ webhook: webhookBody });

          const response = yield* executeManagementRequest(
            input.apiToken,
            (baseUrl) =>
              HttpClientRequest.post(`${baseUrl}/api/webhooks`).pipe(
                HttpClientRequest.bodyText(payload, "application/json")
              )
          );

          if (response.status === 401 || response.status === 403) {
            return {
              eventsConfigured: [],
              reason:
                "This Mailtrap API token does not have permission to create webhooks. Configure the webhook and paste the signing secret manually.",
              webhookConfigured: false,
              webhookSigningSecret: null,
            } satisfies MailtrapConfiguredWebhooks;
          }

          if (response.status === 422) {
            return {
              eventsConfigured: [],
              reason:
                "Mailtrap rejected automatic webhook creation (for example, webhook limit reached or stream mismatch). Configure the webhook and paste the signing secret manually.",
              webhookConfigured: false,
              webhookSigningSecret: null,
            } satisfies MailtrapConfiguredWebhooks;
          }

          if (response.status < 200 || response.status >= 300) {
            return yield* classifyInspectStatus(response.status);
          }

          const decoded = decodeWebhookCreateResponse(response.text);

          const rawSecret = Option.isSome(decoded)
            ? (
                decoded.value.data?.signing_secret ??
                decoded.value.signing_secret
              )?.trim()
            : undefined;

          if (rawSecret === undefined || rawSecret.length === 0) {
            return {
              eventsConfigured: [],
              reason:
                "Mailtrap created the webhook without returning a signing secret. Paste the signing secret manually.",
              webhookConfigured: false,
              webhookSigningSecret: null,
            } satisfies MailtrapConfiguredWebhooks;
          }

          return {
            eventsConfigured: [...MAILTRAP_WEBHOOK_EVENTS],
            reason: null,
            webhookConfigured: true,
            webhookSigningSecret: Redacted.make(rawSecret),
          } satisfies MailtrapConfiguredWebhooks;
        }),

      verifyWebhook: verifyMailtrapWebhook,
    };
  })
);
