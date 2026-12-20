import { createHmac, timingSafeEqual } from "node:crypto";

import {
  InvalidMailgunWebhook,
  MailgunProvider,
  OutboundGuard,
  SendDeferred,
} from "@repo/core";
import type {
  MailgunConfiguredWebhooks,
  MailgunConfigureWebhooksInput,
  MailgunInspectInput,
  MailgunSettings,
  MailgunVerifyWebhookInput,
  OutgoingEmail,
  ProviderFeedback,
  VerifiedMailgunWebhook,
} from "@repo/core";
import type {
  MailgunAccountInspection,
  MailgunDiscoveredDomain,
  MailgunRegion,
  Sender,
} from "@repo/domain";
import { DkimSelector, DomainName, SendFailed } from "@repo/domain";
import {
  DateTime,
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
import {
  encodeWord,
  isPlainText,
  quoteString,
} from "nodemailer/lib/mime-funcs";

const MAILGUN_HOSTS: Record<MailgunRegion, string> = {
  eu: "api.eu.mailgun.net",
  us: "api.mailgun.net",
};

const HTTPS_PORT = 443;

/** Strict per-request timeout for Mailgun message sends. */
export const MAILGUN_SEND_TIMEOUT = Duration.seconds(15);

/** Strict per-request timeout for Mailgun domain discovery and webhook setup calls. */
export const MAILGUN_INSPECT_TIMEOUT = Duration.seconds(10);

const MAX_RESPONSE_BYTES = 64 * 1024;

const MAX_INSPECTED_DOMAINS = 10;

const MAILGUN_WEBHOOK_EVENTS = [
  "permanent_fail",
  "temporary_fail",
  "complained",
] as const;

const MAILGUN_MAX_WEBHOOK_URLS = 3;

const MAX_WEBHOOK_SKEW_SECONDS = 900;

const MS_PER_SECOND = 1000;

const ENCODED_WORD_LENGTH = 52;

const NEEDS_QUOTES = /[()<>@,;:\\".[\]]/u;

const LINE_BREAK = /[\r\n]/u;

const LINE_BREAKS = /[\r\n]+/gu;

const ANGLE_BRACKETS = /^<|>$/gu;

const DKIM_RECORD_NAME =
  /^(?<selector>[a-z0-9](?:[a-z0-9._-]{0,61}[a-z0-9])?)\._domainkey\./iu;

const TIMESTAMP_PATTERN = /^\d+$/u;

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

// WARNING: a name with a line break would start a header of its own, so it's encoded like any name that isn't plain ASCII, never quoted.
const mailbox = ({ email, name }: typeof Sender.Type) => {
  if (name === null || name === "") {
    return email;
  }

  if (!isPlainText(name) || LINE_BREAK.test(name)) {
    return `${encodeWord(name, "Q", ENCODED_WORD_LENGTH)} <${email}>`;
  }

  return `${NEEDS_QUOTES.test(name) ? quoteString(name) : name} <${email}>`;
};

const basicAuthHeader = (apiKey: Redacted.Redacted<string>) =>
  `Basic ${Buffer.from(`api:${Redacted.value(apiKey)}`, "utf-8").toString("base64")}`;

/** Normalizes a Mailgun message ID by trimming whitespace and stripping outer angle brackets. */
export const normalizeMailgunMessageId = (value: string) =>
  value.trim().replaceAll(ANGLE_BRACKETS, "");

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
                detail: "Mailgun response exceeded maximum allowed size.",
                reason: "failed",
              })
            )
          : Effect.succeed(Uint8Array.from([...read, ...chunk]))
    ),
    Effect.mapError((streamFailure) =>
      streamFailure._tag === "SendFailed"
        ? streamFailure
        : new SendFailed({
            detail: "Mailgun response stream ended unexpectedly.",
            reason: "failed",
          })
    ),
    Effect.map((bytes) => new TextDecoder("utf-8").decode(bytes))
  );

const SendResponseSchema = Schema.fromJsonString(
  Schema.Struct({
    id: Schema.String,
  })
);

const decodeSendResponse = Schema.decodeUnknownOption(SendResponseSchema);

const SigningKeyResponseSchema = Schema.fromJsonString(
  Schema.Struct({
    http_signing_key: Schema.optionalKey(Schema.String),
  })
);

const decodeSigningKeyResponse = Schema.decodeUnknownOption(
  SigningKeyResponseSchema
);

const DomainSummarySchema = Schema.Struct({
  name: Schema.String,
  state: Schema.optionalKey(Schema.String),
});

const DomainsListResponseSchema = Schema.fromJsonString(
  Schema.Struct({
    items: Schema.optionalKey(Schema.Array(DomainSummarySchema)),
  })
);

const decodeDomainsListResponse = Schema.decodeUnknownOption(
  DomainsListResponseSchema
);

const DnsRecordSchema = Schema.Struct({
  name: Schema.optionalKey(Schema.String),
  record_type: Schema.optionalKey(Schema.String),
});

const DomainDetailResponseSchema = Schema.fromJsonString(
  Schema.Struct({
    domain: Schema.optionalKey(DomainSummarySchema),
    sending_dns_records: Schema.optionalKey(Schema.Array(DnsRecordSchema)),
  })
);

const decodeDomainDetailResponse = Schema.decodeUnknownOption(
  DomainDetailResponseSchema
);

const WebhookEntrySchema = Schema.Struct({
  url: Schema.optionalKey(Schema.String),
  urls: Schema.optionalKey(Schema.Array(Schema.String)),
});

const DomainWebhooksResponseSchema = Schema.fromJsonString(
  Schema.Struct({
    webhooks: Schema.optionalKey(
      Schema.Record(Schema.String, WebhookEntrySchema)
    ),
  })
);

const decodeDomainWebhooksResponse = Schema.decodeUnknownOption(
  DomainWebhooksResponseSchema
);

const MailgunWebhookPayloadSchema = Schema.fromJsonString(
  Schema.Struct({
    "event-data": Schema.Struct({
      event: Schema.String,
      id: Schema.String,
      message: Schema.optionalKey(
        Schema.Struct({
          headers: Schema.optionalKey(
            Schema.Struct({
              "message-id": Schema.optionalKey(Schema.String),
            })
          ),
        })
      ),
      severity: Schema.optionalKey(Schema.String),
    }),
    signature: Schema.Struct({
      signature: Schema.String,
      timestamp: Schema.Union([Schema.String, Schema.Number]),
      token: Schema.String,
    }),
  })
);

const decodeMailgunWebhookPayload = Schema.decodeUnknownOption(
  MailgunWebhookPayloadSchema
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
    if (record.record_type?.toUpperCase() !== "TXT") {
      continue;
    }

    const match =
      record.name === undefined
        ? null
        : DKIM_RECORD_NAME.exec(record.name.trim());

    const rawSelector = match?.groups?.selector;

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

const urlsFromWebhookEntry = (
  entry: typeof WebhookEntrySchema.Type | undefined
) => {
  const collected: string[] = [];

  if (entry === undefined) {
    return collected;
  }

  const seen = new Set<string>();

  if (entry.urls !== undefined) {
    for (const url of entry.urls) {
      const trimmed = url.trim();

      if (trimmed.length > 0 && !seen.has(trimmed)) {
        seen.add(trimmed);
        collected.push(trimmed);
      }
    }
  }

  if (entry.url !== undefined) {
    const trimmed = entry.url.trim();

    if (trimmed.length > 0 && !seen.has(trimmed)) {
      seen.add(trimmed);
      collected.push(trimmed);
    }
  }

  return collected;
};

const mapMailgunFeedback = (
  event: string,
  severity: string | undefined,
  rawMessageId: string | undefined
) => {
  const providerMessageId =
    rawMessageId === undefined ? "" : normalizeMailgunMessageId(rawMessageId);

  if (providerMessageId === "") {
    return Option.none<ProviderFeedback>();
  }

  if (event === "failed" && severity === "permanent") {
    return Option.some<ProviderFeedback>({
      kind: "hard-bounce",
      providerMessageId,
    });
  }

  if (event === "failed" && severity === "temporary") {
    return Option.some<ProviderFeedback>({
      kind: "soft-bounce",
      providerMessageId,
    });
  }

  if (event === "complained") {
    return Option.some<ProviderFeedback>({
      kind: "complaint",
      providerMessageId,
    });
  }

  return Option.none<ProviderFeedback>();
};

/**
 * Verifies an inbound Mailgun webhook JSON payload against a connection's HTTP
 * webhook signing key using HMAC-SHA256 with `timingSafeEqual` and a ±15 minute
 * timestamp window, and maps permanent failures, temporary failures, and spam
 * complaints to `ProviderFeedback`.
 */
export const verifyMailgunWebhook = (input: MailgunVerifyWebhookInput) =>
  Effect.suspend(() => {
    const decoded = decodeMailgunWebhookPayload(input.body);

    if (Option.isNone(decoded)) {
      return Effect.fail(
        new InvalidMailgunWebhook({
          detail: "Mailgun webhook payload could not be decoded.",
        })
      );
    }

    const { "event-data": eventData, signature } = decoded.value;
    const timestampText = String(signature.timestamp).trim();

    if (!TIMESTAMP_PATTERN.test(timestampText)) {
      return Effect.fail(
        new InvalidMailgunWebhook({
          detail: "Mailgun webhook timestamp is not an integer.",
        })
      );
    }

    const timestampSeconds = Number(timestampText);

    if (!Number.isSafeInteger(timestampSeconds)) {
      return Effect.fail(
        new InvalidMailgunWebhook({
          detail: "Mailgun webhook timestamp is out of range.",
        })
      );
    }

    const nowSeconds = Math.floor(
      DateTime.toEpochMillis(input.now) / MS_PER_SECOND
    );

    if (Math.abs(nowSeconds - timestampSeconds) > MAX_WEBHOOK_SKEW_SECONDS) {
      return Effect.fail(
        new InvalidMailgunWebhook({
          detail:
            "Mailgun webhook timestamp is outside the allowed 15-minute window.",
        })
      );
    }

    const providedHex = signature.signature.trim();

    if (signature.token.length === 0 || !HEX_64_PATTERN.test(providedHex)) {
      return Effect.fail(
        new InvalidMailgunWebhook({
          detail: "Mailgun webhook signature format is invalid.",
        })
      );
    }

    const expectedHex = createHmac(
      "sha256",
      Redacted.value(input.httpSigningKey)
    )
      .update(`${timestampText}${signature.token}`)
      .digest("hex");

    const expectedBuf = Buffer.from(expectedHex, "hex");
    const providedBuf = Buffer.from(providedHex.toLowerCase(), "hex");

    if (
      expectedBuf.length !== providedBuf.length ||
      !timingSafeEqual(expectedBuf, providedBuf)
    ) {
      return Effect.fail(
        new InvalidMailgunWebhook({
          detail: "Mailgun webhook signature did not match.",
        })
      );
    }

    const eventId = eventData.id.trim();

    if (eventId.length === 0) {
      return Effect.fail(
        new InvalidMailgunWebhook({
          detail: "Mailgun webhook event-data.id is missing.",
        })
      );
    }

    return Effect.succeed({
      eventId,
      feedback: mapMailgunFeedback(
        eventData.event,
        eventData.severity,
        eventData.message?.headers?.["message-id"]
      ),
      timestamp: DateTime.makeUnsafe(timestampSeconds * MS_PER_SECOND),
    } satisfies VerifiedMailgunWebhook);
  });

const buildSendFormData = (email: OutgoingEmail) => {
  const form = new FormData();

  form.append("from", mailbox(email.from));
  form.append("to", email.to);
  form.append("subject", email.subject.replaceAll(LINE_BREAKS, ""));

  if (email.html !== undefined) {
    form.append("html", email.html);
  }

  if (email.text !== undefined) {
    form.append("text", email.text);
  }

  if (email.replyTo !== undefined) {
    form.append("h:Reply-To", email.replyTo);
  }

  for (const [name, value] of Object.entries(email.headers ?? {})) {
    form.append(`h:${name}`, value);
  }

  return form;
};

const classifySendStatus = (status: number) => {
  if (status === 401 || status === 403) {
    return new SendFailed({
      detail: "Mailgun rejected the API key or domain permissions.",
      reason: "auth",
    });
  }

  if (status === 429) {
    return new SendDeferred({
      everyEmail: true,
      failed: new SendFailed({
        detail: "Mailgun rate limited the send request.",
        reason: "unavailable",
      }),
    });
  }

  if (status === 503) {
    return new SendDeferred({
      everyEmail: true,
      failed: new SendFailed({
        detail: "Mailgun is temporarily unavailable.",
        reason: "unavailable",
      }),
    });
  }

  if (status === 500 || status === 502 || status === 504) {
    return new SendFailed({
      detail: `Mailgun answered with HTTP ${status}.`,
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
      detail: `Mailgun rejected the message (HTTP ${status}).`,
      reason: "rejected",
    });
  }

  return new SendFailed({
    detail: `Mailgun answered with HTTP ${status}.`,
    reason: "failed",
  });
};

const classifyInspectStatus = (status: number) => {
  if (status === 401) {
    return new SendFailed({
      detail: "Mailgun rejected that API key.",
      reason: "auth",
    });
  }

  if (status === 429 || status === 503) {
    return new SendFailed({
      detail: "Mailgun is temporarily unavailable.",
      reason: "unavailable",
    });
  }

  return new SendFailed({
    detail: `Mailgun answered with HTTP ${status}.`,
    reason: "failed",
  });
};

/**
 * Mailgun implementation of `MailgunProvider`. Connects strictly to Mailgun's
 * fixed regional REST endpoints (`api.mailgun.net` for US, `api.eu.mailgun.net`
 * for EU) after checking `OutboundGuard` (ADR 0010), refuses redirects, bounds
 * response reads to 64 KiB, enforces strict timeouts, and never leaks raw
 * `HttpClientError` messages or API keys in errors.
 */
export const mailgunProviderLayer = Layer.effect(
  MailgunProvider,
  Effect.gen(function* makeMailgunProvider() {
    const http = yield* HttpClient.HttpClient;
    const guard = yield* OutboundGuard;

    const checkHost = (region: MailgunRegion) => {
      const host = MAILGUN_HOSTS[region];

      return guard.check(host, HTTPS_PORT).pipe(
        Effect.mapError(
          () =>
            new SendFailed({
              detail: "Mailgun host was refused by the outbound guard.",
              reason: "blocked",
            })
        ),
        Effect.as(host)
      );
    };

    // WARNING: never include raw `HttpClientError` messages or API keys in returned errors.
    const executeInspectRequest = (
      region: MailgunRegion,
      apiKey: Redacted.Redacted<string>,
      buildRequest: (baseUrl: string) => HttpClientRequest.HttpClientRequest
    ) =>
      Effect.gen(function* callMailgunInspect() {
        const host = yield* checkHost(region);

        const request = buildRequest(`https://${host}`).pipe(
          HttpClientRequest.setHeader("accept", "application/json"),
          HttpClientRequest.setHeader("authorization", basicAuthHeader(apiKey))
        );

        const response = yield* http.execute(request).pipe(
          Effect.provideService(FetchHttpClient.RequestInit, {
            redirect: "manual",
          }),
          Effect.mapError((error) =>
            isConnectFailure(error)
              ? new SendFailed({
                  detail: "Mailgun could not be reached.",
                  reason: "unreachable",
                })
              : new SendFailed({
                  detail: "Mailgun did not answer.",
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
        Effect.timeout(MAILGUN_INSPECT_TIMEOUT),
        Effect.catchTag("TimeoutError", () =>
          Effect.fail(
            new SendFailed({
              detail: `Mailgun did not answer within ${Duration.format(MAILGUN_INSPECT_TIMEOUT)}.`,
              reason: "failed",
            })
          )
        )
      );

    const readSigningKey = (
      region: MailgunRegion,
      apiKey: Redacted.Redacted<string>
    ) =>
      Effect.gen(function* fetchSigningKey() {
        const response = yield* executeInspectRequest(
          region,
          apiKey,
          (baseUrl) =>
            HttpClientRequest.get(`${baseUrl}/v5/accounts/http_signing_key`)
        );

        if (response.status === 401 || response.status === 403) {
          return {
            _tag: "forbidden" as const,
          };
        }

        if (response.status < 200 || response.status >= 300) {
          return yield* classifyInspectStatus(response.status);
        }

        const decoded = decodeSigningKeyResponse(response.text);

        const key = Option.isSome(decoded)
          ? decoded.value.http_signing_key?.trim()
          : undefined;

        if (key === undefined || key.length === 0) {
          return {
            _tag: "missing" as const,
          };
        }

        return {
          _tag: "ok" as const,
          key: Redacted.make(key),
        };
      });

    const readDomainDetail = (
      region: MailgunRegion,
      apiKey: Redacted.Redacted<string>,
      domain: typeof DomainName.Type
    ) =>
      Effect.gen(function* fetchDomainDetail() {
        const response = yield* executeInspectRequest(
          region,
          apiKey,
          (baseUrl) =>
            HttpClientRequest.get(
              `${baseUrl}/v4/domains/${encodeURIComponent(domain)}`
            )
        );

        if (response.status === 401) {
          return { _tag: "auth" as const };
        }

        if (response.status === 403 || response.status === 404) {
          return { _tag: "unavailable" as const };
        }

        if (response.status < 200 || response.status >= 300) {
          return { _tag: "unavailable" as const };
        }

        const decoded = decodeDomainDetailResponse(response.text);

        if (Option.isNone(decoded)) {
          return { _tag: "unavailable" as const };
        }

        const state = decoded.value.domain?.state ?? "unknown";
        const verified = state.toLowerCase() === "active";

        const discovered: typeof MailgunDiscoveredDomain.Type = {
          dkimSelectors: extractDkimSelectors(
            decoded.value.sending_dns_records
          ),
          domain,
          state,
          verified,
        };

        return { _tag: "ok" as const, discovered };
      });

    const configureSingleWebhookEvent = (params: {
      readonly apiKey: Redacted.Redacted<string>;
      readonly encodedDomain: string;
      readonly event: (typeof MAILGUN_WEBHOOK_EVENTS)[number];
      readonly existingUrls: readonly string[];
      readonly region: MailgunRegion;
      readonly webhookUrl: string;
    }) =>
      Effect.gen(function* configureEvent() {
        const {
          apiKey,
          encodedDomain,
          event,
          existingUrls,
          region,
          webhookUrl,
        } = params;

        if (existingUrls.includes(webhookUrl)) {
          return { _tag: "ok" as const };
        }

        if (existingUrls.length >= MAILGUN_MAX_WEBHOOK_URLS) {
          return {
            _tag: "failed" as const,
            reason: `Mailgun allows at most ${MAILGUN_MAX_WEBHOOK_URLS} webhook URLs per event, and ${event} already has ${existingUrls.length}. Remove an unused URL in Mailgun and retry, or set up the webhook manually.`,
          };
        }

        if (existingUrls.length === 0) {
          const body = new URLSearchParams([
            ["id", event],
            ["url", webhookUrl],
          ]).toString();

          const created = yield* executeInspectRequest(
            region,
            apiKey,
            (baseUrl) =>
              HttpClientRequest.post(
                `${baseUrl}/v3/domains/${encodedDomain}/webhooks`
              ).pipe(
                HttpClientRequest.bodyText(
                  body,
                  "application/x-www-form-urlencoded"
                )
              )
          );

          if (created.status === 401 || created.status === 403) {
            return {
              _tag: "failed" as const,
              reason:
                "This Mailgun API key cannot create webhooks for this domain. Configure the webhook and paste the signing key manually.",
            };
          }

          if (created.status < 200 || created.status >= 300) {
            return {
              _tag: "failed" as const,
              reason: `Mailgun rejected webhook setup for ${event} (HTTP ${created.status}).`,
            };
          }

          return { _tag: "ok" as const };
        }

        const updatedParams = new URLSearchParams();

        for (const url of existingUrls) {
          updatedParams.append("url", url);
        }

        updatedParams.append("url", webhookUrl);

        const updated = yield* executeInspectRequest(
          region,
          apiKey,
          (baseUrl) =>
            HttpClientRequest.put(
              `${baseUrl}/v3/domains/${encodedDomain}/webhooks/${encodeURIComponent(event)}`
            ).pipe(
              HttpClientRequest.bodyText(
                updatedParams.toString(),
                "application/x-www-form-urlencoded"
              )
            )
        );

        if (updated.status === 401 || updated.status === 403) {
          return {
            _tag: "failed" as const,
            reason:
              "This Mailgun API key cannot update webhooks for this domain. Configure the webhook and paste the signing key manually.",
          };
        }

        if (updated.status < 200 || updated.status >= 300) {
          return {
            _tag: "failed" as const,
            reason: `Mailgun rejected webhook setup for ${event} (HTTP ${updated.status}).`,
          };
        }

        return { _tag: "ok" as const };
      });

    return {
      send: (settings: MailgunSettings, email: OutgoingEmail) =>
        Effect.gen(function* sendMailgunEmail() {
          const host = yield* checkHost(settings.account.region);

          const url = `https://${host}/v3/${encodeURIComponent(settings.account.domain)}/messages`;

          const request = HttpClientRequest.post(url).pipe(
            HttpClientRequest.setHeader("accept", "application/json"),
            HttpClientRequest.setHeader(
              "authorization",
              basicAuthHeader(settings.credentials.apiKey)
            ),
            HttpClientRequest.bodyFormData(buildSendFormData(email))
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
                      detail: "Mailgun could not be reached.",
                      reason: "unreachable",
                    }),
                  })
                : new SendFailed({
                    detail: "Mailgun did not answer.",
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

          if (Option.isNone(decoded)) {
            return yield* new SendFailed({
              detail: "Mailgun returned an unreadable send response.",
              reason: "failed",
            });
          }

          const messageId = normalizeMailgunMessageId(decoded.value.id);

          if (messageId.length === 0) {
            return yield* new SendFailed({
              detail: "Mailgun returned an empty message ID.",
              reason: "failed",
            });
          }

          return { messageId };
        }).pipe(
          Effect.timeout(MAILGUN_SEND_TIMEOUT),
          Effect.catchTag("TimeoutError", () =>
            Effect.fail(
              new SendFailed({
                detail: `Mailgun did not answer within ${Duration.format(MAILGUN_SEND_TIMEOUT)}.`,
                reason: "failed",
              })
            )
          )
        ),

      inspect: (input: MailgunInspectInput) =>
        Effect.gen(function* inspectMailgunAccount() {
          const listResponse = yield* executeInspectRequest(
            input.region,
            input.apiKey,
            (baseUrl) => HttpClientRequest.get(`${baseUrl}/v4/domains?limit=50`)
          );

          if (listResponse.status === 401) {
            return yield* new SendFailed({
              detail: "Mailgun rejected that API key.",
              reason: "auth",
            });
          }

          if (listResponse.status === 403) {
            if (input.domain !== undefined) {
              const single = yield* readDomainDetail(
                input.region,
                input.apiKey,
                input.domain
              );

              if (single._tag === "auth") {
                return yield* new SendFailed({
                  detail: "Mailgun rejected that API key.",
                  reason: "auth",
                });
              }

              if (single._tag === "ok") {
                const signingKey = yield* readSigningKey(
                  input.region,
                  input.apiKey
                ).pipe(
                  Effect.catchTag("SendFailed", () =>
                    Effect.succeed({ _tag: "forbidden" as const })
                  )
                );

                return {
                  canConfigureWebhooks: signingKey._tag === "ok",
                  canListDomains: false,
                  domains: [single.discovered],
                  provider: "mailgun",
                  region: input.region,
                } satisfies typeof MailgunAccountInspection.Type;
              }
            }

            return {
              canConfigureWebhooks: false,
              canListDomains: false,
              domains: [],
              provider: "mailgun",
              region: input.region,
            } satisfies typeof MailgunAccountInspection.Type;
          }

          if (listResponse.status < 200 || listResponse.status >= 300) {
            return yield* classifyInspectStatus(listResponse.status);
          }

          const decodedList = decodeDomainsListResponse(listResponse.text);

          if (Option.isNone(decodedList)) {
            return yield* new SendFailed({
              detail: "Mailgun returned an unreadable domain list.",
              reason: "failed",
            });
          }

          const items = decodedList.value.items ?? [];

          const validSummaries: {
            readonly domain: typeof DomainName.Type;
            readonly state: string;
            readonly verified: boolean;
          }[] = [];

          for (const item of items) {
            const parsedDomain = decodeDomainName(item.name);

            if (Option.isNone(parsedDomain)) {
              continue;
            }

            const state = item.state ?? "unknown";

            validSummaries.push({
              domain: parsedDomain.value,
              state,
              verified: state.toLowerCase() === "active",
            });
          }

          const activeFirst = [
            ...validSummaries.filter((entry) => entry.verified),
            ...validSummaries.filter((entry) => !entry.verified),
          ];

          const domains: (typeof MailgunDiscoveredDomain.Type)[] = [];
          let inspectedCount = 0;

          for (const entry of activeFirst) {
            if (entry.verified && inspectedCount < MAX_INSPECTED_DOMAINS) {
              inspectedCount += 1;

              const detail = yield* readDomainDetail(
                input.region,
                input.apiKey,
                entry.domain
              ).pipe(
                Effect.catchTag("SendFailed", () =>
                  Effect.succeed({ _tag: "unavailable" as const })
                )
              );

              if (detail._tag === "ok") {
                domains.push(detail.discovered);
                continue;
              }
            }

            domains.push({
              dkimSelectors: [],
              domain: entry.domain,
              state: entry.state,
              verified: entry.verified,
            });
          }

          const signingKey = yield* readSigningKey(
            input.region,
            input.apiKey
          ).pipe(
            Effect.catchTag("SendFailed", () =>
              Effect.succeed({ _tag: "forbidden" as const })
            )
          );

          return {
            canConfigureWebhooks: signingKey._tag === "ok",
            canListDomains: true,
            domains,
            provider: "mailgun",
            region: input.region,
          } satisfies typeof MailgunAccountInspection.Type;
        }),

      configureWebhooks: (input: MailgunConfigureWebhooksInput) =>
        Effect.gen(function* configureMailgunDomainWebhooks() {
          const signingKey = yield* readSigningKey(input.region, input.apiKey);

          if (signingKey._tag === "forbidden") {
            return {
              eventsConfigured: [],
              httpSigningKey: null,
              reason:
                "This Mailgun API key cannot read the account HTTP webhook signing key. Use an Account API key for automatic setup, or configure the webhook and paste the signing key manually.",
              webhookConfigured: false,
            } satisfies MailgunConfiguredWebhooks;
          }

          if (signingKey._tag === "missing") {
            return {
              eventsConfigured: [],
              httpSigningKey: null,
              reason: "Mailgun returned an empty HTTP webhook signing key.",
              webhookConfigured: false,
            } satisfies MailgunConfiguredWebhooks;
          }

          const encodedDomain = encodeURIComponent(input.domain);

          const existingResponse = yield* executeInspectRequest(
            input.region,
            input.apiKey,
            (baseUrl) =>
              HttpClientRequest.get(
                `${baseUrl}/v3/domains/${encodedDomain}/webhooks`
              )
          );

          if (
            existingResponse.status === 401 ||
            existingResponse.status === 403
          ) {
            return {
              eventsConfigured: [],
              httpSigningKey: null,
              reason:
                "This Mailgun API key does not have permission to manage webhooks for this domain. Configure the webhook and paste the signing key manually.",
              webhookConfigured: false,
            } satisfies MailgunConfiguredWebhooks;
          }

          if (existingResponse.status === 404) {
            return {
              eventsConfigured: [],
              httpSigningKey: null,
              reason: `Mailgun could not find ${input.domain} in the ${input.region.toUpperCase()} region.`,
              webhookConfigured: false,
            } satisfies MailgunConfiguredWebhooks;
          }

          if (existingResponse.status < 200 || existingResponse.status >= 300) {
            return yield* classifyInspectStatus(existingResponse.status);
          }

          const decodedExisting = decodeDomainWebhooksResponse(
            existingResponse.text
          );

          const existingWebhooks = Option.isSome(decodedExisting)
            ? (decodedExisting.value.webhooks ?? {})
            : {};

          const eventsConfigured: string[] = [];

          for (const event of MAILGUN_WEBHOOK_EVENTS) {
            const existingUrls = urlsFromWebhookEntry(existingWebhooks[event]);

            const outcome = yield* configureSingleWebhookEvent({
              apiKey: input.apiKey,
              encodedDomain,
              event,
              existingUrls,
              region: input.region,
              webhookUrl: input.webhookUrl,
            });

            if (outcome._tag === "failed") {
              return {
                eventsConfigured,
                httpSigningKey: null,
                reason: outcome.reason,
                webhookConfigured: false,
              } satisfies MailgunConfiguredWebhooks;
            }

            eventsConfigured.push(event);
          }

          return {
            eventsConfigured,
            httpSigningKey: signingKey.key,
            reason: null,
            webhookConfigured: true,
          } satisfies MailgunConfiguredWebhooks;
        }),

      verifyWebhook: verifyMailgunWebhook,
    };
  })
);
