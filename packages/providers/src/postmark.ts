import { createHash, timingSafeEqual } from "node:crypto";

import {
  InvalidPostmarkWebhook,
  PostmarkProvider,
  SendDeferred,
} from "@repo/core";
import type {
  BatchSendItemResult,
  OutgoingEmail,
  PostmarkConfiguredWebhooks,
  PostmarkConfigureWebhooksInput,
  PostmarkCreateBroadcastStreamInput,
  PostmarkInspectInput,
  PostmarkSettings,
  PostmarkVerifyWebhookInput,
  ProviderFeedback,
  ProviderUnsubscribe,
  VerifiedPostmarkWebhook,
} from "@repo/core";
import type {
  PostmarkAccountInspection,
  PostmarkCreatedStream,
  PostmarkDiscoveredStream,
  PostmarkUnsubscribeHandling,
  Sender,
} from "@repo/domain";
import { PostmarkMessageStreamId, SendFailed } from "@repo/domain";
import { Duration, Effect, Layer, Option, Redacted, Schema } from "effect";
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";
import type { HttpClientError, HttpClientResponse } from "effect/http";
import {
  encodeWord,
  isPlainText,
  quoteString,
} from "nodemailer/lib/mime-funcs";

import {
  boundedBodyText,
  drainResponse,
  makeCachedHostCheck,
} from "./provider-http.ts";

const POSTMARK_HOST = "api.postmarkapp.com";

const HTTPS_PORT = 443;

/** HTTP header Postmark sends on configured webhooks so Mailquilt can verify the sender. */
export const POSTMARK_WEBHOOK_SECRET_HEADER = "X-Mailquilt-Webhook-Secret";

/** Strict per-request timeout for Postmark message sends. */
export const POSTMARK_SEND_TIMEOUT = Duration.seconds(15);

/** Strict per-request timeout for Postmark server/stream inspection and webhook setup calls. */
export const POSTMARK_INSPECT_TIMEOUT = Duration.seconds(10);

/** Maximum number of independent emails sent in one Postmark `/email/batch` request. */
export const POSTMARK_MAX_BATCH_SIZE = 50;

const HARD_BOUNCE_TYPE_CODE = 1;

const POSTMARK_AUTH_ERROR_CODE = 10;

const POSTMARK_INACTIVE_RECIPIENT_ERROR_CODE = 406;

const ENCODED_WORD_LENGTH = 52;

const HEADER_SAFE_TOKEN = /^[\u0020-\u007E]+$/u;

const NEEDS_QUOTES = /[()<>@,;:\\".[\]]/u;

const LINE_BREAK = /[\r\n]/u;

const LINE_BREAKS = /[\r\n]+/gu;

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

const readHeaderSafeToken = (token: Redacted.Redacted<string>) => {
  const raw = Redacted.value(token).trim();

  if (raw.length === 0 || !HEADER_SAFE_TOKEN.test(raw)) {
    return Effect.fail(
      new SendFailed({
        detail:
          "Postmark Server API token must contain only printable ASCII characters.",
        reason: "auth",
      })
    );
  }

  return Effect.succeed(raw);
};

const boundedErrorBodyText = (
  response: HttpClientResponse.HttpClientResponse
) =>
  boundedBodyText(response, "Postmark").pipe(
    Effect.catchTag("SendFailed", () => Effect.succeed(""))
  );

const SendResponseItemSchema = Schema.Struct({
  ErrorCode: Schema.optionalKey(Schema.Number),
  Message: Schema.optionalKey(Schema.String),
  MessageID: Schema.optionalKey(Schema.String),
});

const SendResponseSchema = Schema.fromJsonString(SendResponseItemSchema);

const decodeSendResponse = Schema.decodeUnknownOption(SendResponseSchema);

const BatchSendResponseSchema = Schema.fromJsonString(
  Schema.Array(SendResponseItemSchema)
);

const decodeBatchSendResponse = Schema.decodeUnknownOption(
  BatchSendResponseSchema
);

const ServerResponseSchema = Schema.fromJsonString(
  Schema.Struct({
    Name: Schema.optionalKey(Schema.String),
  })
);

const decodeServerResponse = Schema.decodeUnknownOption(ServerResponseSchema);

const SubscriptionManagementConfigurationSchema = Schema.optionalKey(
  Schema.NullOr(
    Schema.Struct({
      UnsubscribeHandlingType: Schema.optionalKey(Schema.NullOr(Schema.String)),
    })
  )
);

const StreamSummarySchema = Schema.Struct({
  ID: Schema.String,
  MessageStreamType: Schema.optionalKey(Schema.String),
  Name: Schema.optionalKey(Schema.String),
  SubscriptionManagementConfiguration:
    SubscriptionManagementConfigurationSchema,
});

const MessageStreamsListSchema = Schema.fromJsonString(
  Schema.Struct({
    MessageStreams: Schema.optionalKey(Schema.Array(StreamSummarySchema)),
  })
);

const decodeMessageStreamsList = Schema.decodeUnknownOption(
  MessageStreamsListSchema
);

const CreatedStreamResponseSchema = Schema.fromJsonString(
  Schema.Struct({
    ID: Schema.String,
    Name: Schema.optionalKey(Schema.String),
    SubscriptionManagementConfiguration:
      SubscriptionManagementConfigurationSchema,
  })
);

const decodeCreatedStreamResponse = Schema.decodeUnknownOption(
  CreatedStreamResponseSchema
);

const WebhookSummarySchema = Schema.Struct({
  ID: Schema.Number,
  Url: Schema.String,
});

const WebhooksListResponseSchema = Schema.fromJsonString(
  Schema.Struct({
    Webhooks: Schema.optionalKey(Schema.Array(WebhookSummarySchema)),
  })
);

const decodeWebhooksListResponse = Schema.decodeUnknownOption(
  WebhooksListResponseSchema
);

const PostmarkWebhookPayloadSchema = Schema.fromJsonString(
  Schema.Struct({
    ChangedAt: Schema.optionalKey(Schema.NullOr(Schema.String)),
    ID: Schema.optionalKey(
      Schema.NullOr(Schema.Union([Schema.String, Schema.Number]))
    ),
    MessageID: Schema.optionalKey(Schema.NullOr(Schema.String)),
    Origin: Schema.optionalKey(Schema.NullOr(Schema.String)),
    Recipient: Schema.optionalKey(Schema.NullOr(Schema.String)),
    RecordType: Schema.String,
    SuppressSending: Schema.optionalKey(Schema.NullOr(Schema.Boolean)),
    SuppressionReason: Schema.optionalKey(Schema.NullOr(Schema.String)),
    Type: Schema.optionalKey(Schema.String),
    TypeCode: Schema.optionalKey(Schema.Number),
  })
);

const decodePostmarkWebhookPayload = Schema.decodeUnknownOption(
  PostmarkWebhookPayloadSchema
);

const decodeStreamId = Schema.decodeUnknownOption(PostmarkMessageStreamId);

const mapUnsubscribeHandling = (
  config:
    | {
        readonly UnsubscribeHandlingType?: string | null;
      }
    | null
    | undefined
) => {
  const handling = config?.UnsubscribeHandlingType;

  if (handling === "Postmark") {
    return "postmark" satisfies PostmarkUnsubscribeHandling;
  }

  if (handling === "Custom") {
    return "custom" satisfies PostmarkUnsubscribeHandling;
  }

  if (handling === "None") {
    return "none" satisfies PostmarkUnsubscribeHandling;
  }

  return null;
};

const mapPostmarkUnsubscribe = (
  payload: typeof PostmarkWebhookPayloadSchema.Type
) => {
  if (
    payload.RecordType !== "SubscriptionChange" ||
    payload.SuppressSending !== true ||
    payload.SuppressionReason !== "ManualSuppression"
  ) {
    return Option.none<ProviderUnsubscribe>();
  }

  const recipient = payload.Recipient?.trim() ?? "";

  if (recipient === "") {
    return Option.none<ProviderUnsubscribe>();
  }

  const rawMessageId = payload.MessageID?.trim() ?? "";

  return Option.some<ProviderUnsubscribe>({
    providerMessageId: rawMessageId === "" ? null : rawMessageId,
    recipient,
  });
};

const mapPostmarkFeedback = (
  payload: typeof PostmarkWebhookPayloadSchema.Type
) => {
  const providerMessageId = payload.MessageID?.trim() ?? "";

  if (providerMessageId === "") {
    return Option.none<ProviderFeedback>();
  }

  if (payload.RecordType === "SpamComplaint") {
    return Option.some<ProviderFeedback>({
      kind: "complaint",
      providerMessageId,
    });
  }

  if (payload.RecordType === "Bounce") {
    const isHard =
      payload.Type === "HardBounce" ||
      payload.TypeCode === HARD_BOUNCE_TYPE_CODE;

    return Option.some<ProviderFeedback>({
      kind: isHard ? "hard-bounce" : "soft-bounce",
      providerMessageId,
    });
  }

  return Option.none<ProviderFeedback>();
};

/**
 * Verifies an inbound Postmark webhook request against a connection's sealed
 * `X-Mailquilt-Webhook-Secret` header value in constant time using SHA-256
 * digests and `timingSafeEqual`, and maps Bounce, SpamComplaint, and
 * SubscriptionChange records to `ProviderFeedback` or `ProviderUnsubscribe`.
 */
export const verifyPostmarkWebhook = (input: PostmarkVerifyWebhookInput) =>
  Effect.suspend(() => {
    const provided = input.secretHeader?.trim() ?? "";
    const expected = Redacted.value(input.expectedSecret);

    if (provided.length === 0 || expected.length === 0) {
      return Effect.fail(
        new InvalidPostmarkWebhook({
          detail: "Postmark webhook secret header is missing.",
        })
      );
    }

    const expectedDigest = createHash("sha256")
      .update(expected, "utf-8")
      .digest();

    const providedDigest = createHash("sha256")
      .update(provided, "utf-8")
      .digest();

    if (!timingSafeEqual(expectedDigest, providedDigest)) {
      return Effect.fail(
        new InvalidPostmarkWebhook({
          detail: "Postmark webhook secret header did not match.",
        })
      );
    }

    const decoded = decodePostmarkWebhookPayload(input.rawBody);

    if (Option.isNone(decoded)) {
      return Effect.fail(
        new InvalidPostmarkWebhook({
          detail: "Postmark webhook payload could not be decoded.",
        })
      );
    }

    const payload = decoded.value;
    const messageId = payload.MessageID?.trim() ?? "";

    const rawId =
      payload.ID !== undefined && payload.ID !== null
        ? String(payload.ID).trim()
        : "";

    let eventId: string;

    if (rawId.length > 0) {
      eventId = `postmark:${rawId}`;
    } else if (payload.RecordType === "SubscriptionChange") {
      const recipient = payload.Recipient?.trim() ?? "";
      const changedAt = payload.ChangedAt?.trim() ?? "";
      eventId = `postmark:SubscriptionChange:${messageId || recipient}:${changedAt}`;
    } else {
      eventId = `postmark:${payload.RecordType}:${messageId}`;
    }

    return Effect.succeed({
      eventId,
      feedback: mapPostmarkFeedback(payload),
      unsubscribe: mapPostmarkUnsubscribe(payload),
    } satisfies VerifiedPostmarkWebhook);
  });

interface PostmarkSendBody {
  readonly From: string;
  Headers?: readonly { readonly Name: string; readonly Value: string }[];
  HtmlBody?: string;
  readonly MessageStream: string;
  ReplyTo?: string;
  readonly Subject: string;
  TextBody?: string;
  readonly To: string;
}

const buildSendBody = (messageStream: string, email: OutgoingEmail) => {
  const headers = Object.entries(email.headers ?? {}).map(([Name, Value]) => ({
    Name,
    Value,
  }));

  const body: PostmarkSendBody = {
    From: mailbox(email.from),
    MessageStream: messageStream,
    Subject: email.subject.replaceAll(LINE_BREAKS, ""),
    To: email.to,
  };

  if (headers.length > 0) {
    body.Headers = headers;
  }

  if (email.html !== undefined) {
    body.HtmlBody = email.html;
  }

  if (email.replyTo !== undefined) {
    body.ReplyTo = email.replyTo;
  }

  if (email.text !== undefined) {
    body.TextBody = email.text;
  }

  return body;
};

const classifySendError = (status: number, errorCode?: number) => {
  if (status === 401 || errorCode === POSTMARK_AUTH_ERROR_CODE) {
    return new SendFailed({
      detail: "Postmark rejected the Server API token.",
      reason: "auth",
    });
  }

  if (errorCode === POSTMARK_INACTIVE_RECIPIENT_ERROR_CODE) {
    return new SendFailed({
      detail:
        "Postmark blocked sending because this recipient is inactive/suppressed on that Message Stream (ErrorCode 406, not billed).",
      reason: "rejected",
    });
  }

  if (status === 429) {
    return new SendDeferred({
      everyEmail: true,
      failed: new SendFailed({
        detail: "Postmark rate limited the send request.",
        reason: "unavailable",
      }),
    });
  }

  if (status === 503) {
    return new SendDeferred({
      everyEmail: true,
      failed: new SendFailed({
        detail: "Postmark is temporarily unavailable.",
        reason: "unavailable",
      }),
    });
  }

  if (status === 500 || status === 502 || status === 504) {
    return new SendFailed({
      detail: `Postmark answered with HTTP ${status}.`,
      reason: "failed",
    });
  }

  if (
    status === 400 ||
    status === 404 ||
    status === 422 ||
    (status >= 400 && status < 500)
  ) {
    const codeText = errorCode === undefined ? "" : ` (ErrorCode ${errorCode})`;

    return new SendFailed({
      detail: `Postmark rejected the message (HTTP ${status})${codeText}.`,
      reason: "rejected",
    });
  }

  return new SendFailed({
    detail: `Postmark answered with HTTP ${status}.`,
    reason: "failed",
  });
};

const classifyBatchItemError = (errorCode: number) => {
  if (errorCode === POSTMARK_AUTH_ERROR_CODE) {
    return new SendFailed({
      detail: "Postmark rejected the Server API token.",
      reason: "auth",
    });
  }

  if (errorCode === POSTMARK_INACTIVE_RECIPIENT_ERROR_CODE) {
    return new SendFailed({
      detail:
        "Postmark blocked sending because this recipient is inactive/suppressed on that Message Stream (ErrorCode 406, not billed).",
      reason: "rejected",
    });
  }

  return new SendFailed({
    detail: `Postmark rejected the message (ErrorCode ${errorCode}).`,
    reason: "rejected",
  });
};

const classifyInspectStatus = (status: number) => {
  if (status === 401) {
    return new SendFailed({
      detail: "Postmark rejected that Server API token.",
      reason: "auth",
    });
  }

  if (status === 429 || status === 503) {
    return new SendFailed({
      detail: "Postmark is temporarily unavailable.",
      reason: "unavailable",
    });
  }

  return new SendFailed({
    detail: `Postmark answered with HTTP ${status}.`,
    reason: "failed",
  });
};

const mapDiscoveredStreams = (
  rawStreams: readonly (typeof StreamSummarySchema.Type)[] | undefined
) => {
  const streams: (typeof PostmarkDiscoveredStream.Type)[] = [];

  if (rawStreams === undefined) {
    return streams;
  }

  const seen = new Set<string>();

  for (const item of rawStreams) {
    let streamType: "broadcast" | "transactional" | undefined;

    if (item.MessageStreamType === "Transactional") {
      streamType = "transactional";
    } else if (item.MessageStreamType === "Broadcasts") {
      streamType = "broadcast";
    }

    if (streamType === undefined) {
      continue;
    }

    const decodedId = decodeStreamId(item.ID);

    if (Option.isNone(decodedId) || seen.has(decodedId.value)) {
      continue;
    }

    seen.add(decodedId.value);
    streams.push({
      id: decodedId.value,
      name: item.Name?.trim() || decodedId.value,
      streamType,
      unsubscribeHandling: mapUnsubscribeHandling(
        item.SubscriptionManagementConfiguration
      ),
    });
  }

  return streams;
};

interface PostmarkWebhookPayload {
  readonly HttpHeaders: readonly {
    readonly Name: string;
    readonly Value: string;
  }[];
  MessageStream?: string;
  readonly Triggers: {
    readonly Bounce: { readonly Enabled: true; readonly IncludeContent: false };
    readonly SpamComplaint: {
      readonly Enabled: true;
      readonly IncludeContent: false;
    };
    readonly SubscriptionChange: { readonly Enabled: true };
  };
  readonly Url: string;
}

const webhookPayloadFor = (
  webhookUrl: string,
  webhookSecret: Redacted.Redacted<string>,
  messageStream?: string
) => {
  const payload: PostmarkWebhookPayload = {
    HttpHeaders: [
      {
        Name: POSTMARK_WEBHOOK_SECRET_HEADER,
        Value: Redacted.value(webhookSecret),
      },
    ],
    Triggers: {
      Bounce: { Enabled: true, IncludeContent: false },
      SpamComplaint: { Enabled: true, IncludeContent: false },
      SubscriptionChange: { Enabled: true },
    },
    Url: webhookUrl,
  };

  if (messageStream !== undefined) {
    payload.MessageStream = messageStream;
  }

  return payload;
};

/**
 * Postmark implementation of `PostmarkProvider`. Connects strictly to
 * Postmark's fixed REST endpoint (`api.postmarkapp.com`) after checking
 * `OutboundGuard` (ADR 0010), refuses redirects, bounds response reads to
 * 64 KiB, enforces strict timeouts, and never leaks raw `HttpClientError`
 * messages, Server API tokens, or webhook secrets in errors.
 */
export const postmarkProviderLayer = Layer.effect(
  PostmarkProvider,
  Effect.gen(function* makePostmarkProvider() {
    const http = yield* HttpClient.HttpClient;
    const checkCachedHost = yield* makeCachedHostCheck("Postmark");

    const checkHost = checkCachedHost(POSTMARK_HOST, HTTPS_PORT);

    // WARNING: never include raw `HttpClientError` messages, Server API tokens, or webhook secrets in returned errors.
    const executeInspectRequest = (
      serverToken: Redacted.Redacted<string>,
      buildRequest: (baseUrl: string) => HttpClientRequest.HttpClientRequest
    ) =>
      Effect.gen(function* callPostmarkInspect() {
        const safeToken = yield* readHeaderSafeToken(serverToken);
        yield* checkHost;

        const request = buildRequest(`https://${POSTMARK_HOST}`).pipe(
          HttpClientRequest.setHeader("accept", "application/json"),
          HttpClientRequest.setHeader("x-postmark-server-token", safeToken)
        );

        const response = yield* http.execute(request).pipe(
          Effect.provideService(FetchHttpClient.RequestInit, {
            redirect: "manual",
          }),
          Effect.mapError((error) =>
            isConnectFailure(error)
              ? new SendFailed({
                  detail: "Postmark could not be reached.",
                  reason: "unreachable",
                })
              : new SendFailed({
                  detail: "Postmark did not answer.",
                  reason: "failed",
                })
          )
        );

        if (response.status >= 200 && response.status < 300) {
          const text = yield* boundedBodyText(response, "Postmark");

          return { status: response.status, text };
        }

        yield* drainResponse(response);

        return { status: response.status, text: "" };
      }).pipe(
        Effect.timeout(POSTMARK_INSPECT_TIMEOUT),
        Effect.catchTag("TimeoutError", () =>
          Effect.fail(
            new SendFailed({
              detail: `Postmark did not answer within ${Duration.format(POSTMARK_INSPECT_TIMEOUT)}.`,
              reason: "failed",
            })
          )
        )
      );

    return {
      send: (settings: PostmarkSettings, email: OutgoingEmail) =>
        Effect.gen(function* sendPostmarkEmail() {
          const safeToken = yield* readHeaderSafeToken(
            settings.credentials.serverToken
          );

          yield* checkHost;

          const request = HttpClientRequest.post(
            `https://${POSTMARK_HOST}/email`
          ).pipe(
            HttpClientRequest.setHeader("accept", "application/json"),
            HttpClientRequest.setHeader("x-postmark-server-token", safeToken),
            HttpClientRequest.bodyJsonUnsafe(
              buildSendBody(settings.account.messageStream, email)
            )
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
                      detail: "Postmark could not be reached.",
                      reason: "unreachable",
                    }),
                  })
                : new SendFailed({
                    detail: "Postmark did not answer.",
                    reason: "failed",
                  })
            )
          );

          if (response.status < 200 || response.status >= 300) {
            if (response.status === 401 || response.status === 422) {
              const errorText = yield* boundedErrorBodyText(response);
              const decodedError = decodeSendResponse(errorText);

              const errorCode = Option.isSome(decodedError)
                ? decodedError.value.ErrorCode
                : undefined;

              return yield* classifySendError(response.status, errorCode);
            }

            yield* drainResponse(response);

            return yield* classifySendError(response.status);
          }

          const text = yield* boundedBodyText(response, "Postmark");
          const decoded = decodeSendResponse(text);

          if (Option.isNone(decoded)) {
            return yield* new SendFailed({
              detail: "Postmark returned an unreadable send response.",
              reason: "failed",
            });
          }

          const { ErrorCode: errorCode, MessageID: rawMessageId } =
            decoded.value;

          if (errorCode !== undefined && errorCode !== 0) {
            return yield* classifySendError(response.status, errorCode);
          }

          const messageId = rawMessageId?.trim() ?? "";

          if (messageId.length === 0) {
            return yield* new SendFailed({
              detail: "Postmark returned an empty message ID.",
              reason: "failed",
            });
          }

          return { messageId };
        }).pipe(
          Effect.timeout(POSTMARK_SEND_TIMEOUT),
          Effect.catchTag("TimeoutError", () =>
            Effect.fail(
              new SendFailed({
                detail: `Postmark did not answer within ${Duration.format(POSTMARK_SEND_TIMEOUT)}.`,
                reason: "failed",
              })
            )
          )
        ),

      sendBatch: (
        settings: PostmarkSettings,
        emails: readonly OutgoingEmail[]
      ) =>
        Effect.gen(function* sendPostmarkBatch() {
          if (emails.length === 0) {
            return [] satisfies readonly BatchSendItemResult[];
          }

          const safeToken = yield* readHeaderSafeToken(
            settings.credentials.serverToken
          );

          const results: BatchSendItemResult[] = [];

          for (
            let offset = 0;
            offset < emails.length;
            offset += POSTMARK_MAX_BATCH_SIZE
          ) {
            const chunk = emails.slice(
              offset,
              offset + POSTMARK_MAX_BATCH_SIZE
            );

            const chunkOutcome = yield* Effect.gen(
              function* sendPostmarkBatchChunk() {
                yield* checkHost;

                const request = HttpClientRequest.post(
                  `https://${POSTMARK_HOST}/email/batch`
                ).pipe(
                  HttpClientRequest.setHeader("accept", "application/json"),
                  HttpClientRequest.setHeader(
                    "x-postmark-server-token",
                    safeToken
                  ),
                  HttpClientRequest.bodyJsonUnsafe(
                    chunk.map((email) =>
                      buildSendBody(settings.account.messageStream, email)
                    )
                  )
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
                            detail: "Postmark could not be reached.",
                            reason: "unreachable",
                          }),
                        })
                      : new SendFailed({
                          detail: "Postmark did not answer.",
                          reason: "failed",
                        })
                  )
                );

                if (response.status < 200 || response.status >= 300) {
                  if (response.status === 401 || response.status === 422) {
                    const errorText = yield* boundedErrorBodyText(response);
                    const decodedError = decodeSendResponse(errorText);

                    const errorCode = Option.isSome(decodedError)
                      ? decodedError.value.ErrorCode
                      : undefined;

                    return yield* classifySendError(response.status, errorCode);
                  }

                  yield* drainResponse(response);

                  return yield* classifySendError(response.status);
                }

                const text = yield* boundedBodyText(response, "Postmark");
                const decoded = decodeBatchSendResponse(text);

                if (
                  Option.isNone(decoded) ||
                  decoded.value.length !== chunk.length
                ) {
                  return yield* new SendFailed({
                    detail:
                      "Postmark returned an unreadable batch send response.",
                    reason: "failed",
                  });
                }

                const mapped: BatchSendItemResult[] = [];

                for (const entry of decoded.value) {
                  if (entry.ErrorCode !== undefined && entry.ErrorCode !== 0) {
                    mapped.push({
                      _tag: "failed",
                      error: classifyBatchItemError(entry.ErrorCode),
                    });
                    continue;
                  }

                  const messageId = entry.MessageID?.trim() ?? "";

                  if (messageId.length === 0) {
                    mapped.push({
                      _tag: "failed",
                      error: new SendFailed({
                        detail: "Postmark returned an empty message ID.",
                        reason: "failed",
                      }),
                    });
                    continue;
                  }

                  mapped.push({
                    _tag: "sent",
                    sent: { messageId },
                  });
                }

                return mapped;
              }
            ).pipe(
              Effect.timeout(POSTMARK_SEND_TIMEOUT),
              Effect.catchTag("TimeoutError", () =>
                Effect.fail(
                  new SendFailed({
                    detail: `Postmark did not answer within ${Duration.format(POSTMARK_SEND_TIMEOUT)}.`,
                    reason: "failed",
                  })
                )
              ),
              Effect.catch((error) => {
                if (results.length === 0) {
                  return Effect.fail(error);
                }

                const remainingCount = emails.length - offset;
                const failedRest: BatchSendItemResult[] = [];

                for (let idx = 0; idx < remainingCount; idx += 1) {
                  failedRest.push({
                    _tag: "failed",
                    error,
                  });
                }

                return Effect.succeed({
                  items: failedRest,
                  stop: true,
                } as const);
              }),
              Effect.map((value) =>
                Array.isArray(value)
                  ? ({ items: value, stop: false } as const)
                  : value
              )
            );

            results.push(...chunkOutcome.items);

            if (chunkOutcome.stop) {
              break;
            }
          }

          return results satisfies readonly BatchSendItemResult[];
        }),

      inspect: (input: PostmarkInspectInput) =>
        Effect.gen(function* inspectPostmarkAccount() {
          const serverResponse = yield* executeInspectRequest(
            input.serverToken,
            (baseUrl) => HttpClientRequest.get(`${baseUrl}/server`)
          );

          if (serverResponse.status < 200 || serverResponse.status >= 300) {
            return yield* classifyInspectStatus(serverResponse.status);
          }

          const decodedServer = decodeServerResponse(serverResponse.text);

          if (Option.isNone(decodedServer)) {
            return yield* new SendFailed({
              detail: "Postmark returned an unreadable server response.",
              reason: "failed",
            });
          }

          const serverName =
            decodedServer.value.Name?.trim() || "Postmark server";

          const streamsResponse = yield* executeInspectRequest(
            input.serverToken,
            (baseUrl) =>
              HttpClientRequest.get(
                `${baseUrl}/message-streams?MessageStreamType=All&IncludeArchivedStreams=false`
              )
          );

          if (streamsResponse.status < 200 || streamsResponse.status >= 300) {
            return yield* classifyInspectStatus(streamsResponse.status);
          }

          const decodedStreams = decodeMessageStreamsList(streamsResponse.text);

          if (Option.isNone(decodedStreams)) {
            return yield* new SendFailed({
              detail: "Postmark returned an unreadable Message Streams list.",
              reason: "failed",
            });
          }

          const streams = mapDiscoveredStreams(
            decodedStreams.value.MessageStreams
          );

          const hasBroadcastStream = streams.some(
            (stream) => stream.streamType === "broadcast"
          );

          return {
            canConfigureWebhooks: true,
            hasBroadcastStream,
            provider: "postmark",
            serverName,
            streams,
          } satisfies typeof PostmarkAccountInspection.Type;
        }),

      createBroadcastStream: (input: PostmarkCreateBroadcastStreamInput) =>
        Effect.gen(function* createPostmarkBroadcastStream() {
          const response = yield* executeInspectRequest(
            input.serverToken,
            (baseUrl) =>
              HttpClientRequest.post(`${baseUrl}/message-streams`).pipe(
                HttpClientRequest.bodyJsonUnsafe({
                  ID: input.id,
                  MessageStreamType: "Broadcasts",
                  Name: input.name,
                })
              )
          );

          if (response.status === 401) {
            return yield* new SendFailed({
              detail: "Postmark rejected that Server API token.",
              reason: "auth",
            });
          }

          if (response.status === 422 || response.status === 400) {
            return yield* new SendFailed({
              detail:
                "Postmark could not create that Broadcast stream. A stream with that ID may already exist.",
              reason: "rejected",
            });
          }

          if (response.status < 200 || response.status >= 300) {
            return yield* classifyInspectStatus(response.status);
          }

          const decoded = decodeCreatedStreamResponse(response.text);

          if (Option.isNone(decoded)) {
            return yield* new SendFailed({
              detail: "Postmark returned an unreadable stream response.",
              reason: "failed",
            });
          }

          const id = decodeStreamId(decoded.value.ID);

          if (Option.isNone(id)) {
            return yield* new SendFailed({
              detail: "Postmark returned an invalid Message Stream ID.",
              reason: "failed",
            });
          }

          return {
            id: id.value,
            name: decoded.value.Name?.trim() || input.name,
            streamType: "broadcast",
            unsubscribeHandling:
              mapUnsubscribeHandling(
                decoded.value.SubscriptionManagementConfiguration
              ) ?? "postmark",
          } satisfies typeof PostmarkCreatedStream.Type;
        }),

      configureWebhooks: (input: PostmarkConfigureWebhooksInput) =>
        Effect.gen(function* configurePostmarkStreamWebhooks() {
          const listResponse = yield* executeInspectRequest(
            input.serverToken,
            (baseUrl) =>
              HttpClientRequest.get(
                `${baseUrl}/webhooks?MessageStream=${encodeURIComponent(input.messageStream)}`
              )
          );

          if (
            listResponse.status === 401 ||
            listResponse.status === 403 ||
            listResponse.status === 422
          ) {
            return {
              eventsConfigured: [],
              reason:
                "Postmark refused webhook inspection for this stream. Configure the webhook manually from Bounces and complaints.",
              webhookConfigured: false,
            } satisfies PostmarkConfiguredWebhooks;
          }

          if (listResponse.status < 200 || listResponse.status >= 300) {
            return yield* classifyInspectStatus(listResponse.status);
          }

          const decodedList = decodeWebhooksListResponse(listResponse.text);

          const existingWebhooks = Option.isSome(decodedList)
            ? (decodedList.value.Webhooks ?? [])
            : [];

          const existing = existingWebhooks.find(
            (hook) => hook.Url.trim() === input.webhookUrl
          );

          const writeResponse = yield* executeInspectRequest(
            input.serverToken,
            (baseUrl) =>
              existing === undefined
                ? HttpClientRequest.post(`${baseUrl}/webhooks`).pipe(
                    HttpClientRequest.bodyJsonUnsafe(
                      webhookPayloadFor(
                        input.webhookUrl,
                        input.webhookSecret,
                        input.messageStream
                      )
                    )
                  )
                : HttpClientRequest.put(
                    `${baseUrl}/webhooks/${existing.ID}`
                  ).pipe(
                    HttpClientRequest.bodyJsonUnsafe(
                      webhookPayloadFor(input.webhookUrl, input.webhookSecret)
                    )
                  )
          );

          if (
            writeResponse.status === 401 ||
            writeResponse.status === 403 ||
            writeResponse.status === 422
          ) {
            return {
              eventsConfigured: [],
              reason:
                "Postmark refused automatic webhook setup for this stream. Configure the webhook and secret manually from Bounces and complaints.",
              webhookConfigured: false,
            } satisfies PostmarkConfiguredWebhooks;
          }

          if (writeResponse.status < 200 || writeResponse.status >= 300) {
            return yield* classifyInspectStatus(writeResponse.status);
          }

          return {
            eventsConfigured: ["Bounce", "SpamComplaint", "SubscriptionChange"],
            reason: null,
            webhookConfigured: true,
          } satisfies PostmarkConfiguredWebhooks;
        }),

      verifyWebhook: verifyPostmarkWebhook,
    };
  })
);
