import { createPublicKey, verify } from "node:crypto";

import {
  InvalidSendGridWebhook,
  OutboundGuard,
  SendDeferred,
  SendGridProvider,
} from "@repo/core";
import type {
  OutgoingEmail,
  ProviderFeedback,
  SendGridConfiguredWebhooks,
  SendGridConfigureWebhooksInput,
  SendGridInspectInput,
  SendGridSettings,
  SendGridVerifyWebhookInput,
  VerifiedSendGridWebhook,
  VerifiedSendGridWebhookItem,
} from "@repo/core";
import type {
  SendGridAccountInspection,
  SendGridDiscoveredDomain,
} from "@repo/domain";
import {
  DkimSelector,
  DomainName,
  normalizeSendGridWebhookPublicKey,
  SendFailed,
} from "@repo/domain";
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
import {
  FetchHttpClient,
  HttpBody,
  HttpClient,
  HttpClientRequest,
} from "effect/http";
import type { HttpClientError, HttpClientResponse } from "effect/http";

const SENDGRID_HOST = "api.sendgrid.com";

const SENDGRID_BASE_URL = `https://${SENDGRID_HOST}`;

const HTTPS_PORT = 443;

/** Strict per-request timeout for SendGrid Email API v3 sends. */
export const SENDGRID_SEND_TIMEOUT = Duration.seconds(15);

/** Strict per-request timeout for SendGrid scope, domain, and webhook setup calls. */
export const SENDGRID_INSPECT_TIMEOUT = Duration.seconds(10);

const MAX_RESPONSE_BYTES = 64 * 1024;

const MAX_WEBHOOK_SKEW_SECONDS = 900;

const MS_PER_SECOND = 1000;

const LINE_BREAKS = /[\r\n]+/gu;

const DKIM_RECORD_HOST =
  /^(?<selector>[a-z0-9](?:[a-z0-9._-]{0,61}[a-z0-9])?)\._domainkey(?:\.|$)/iu;

const TIMESTAMP_PATTERN = /^\d+$/u;

const BASE64_PATTERN = /^[A-Za-z0-9+/]+={0,2}$/u;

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

const bearerAuthHeader = (apiKey: Redacted.Redacted<string>) =>
  `Bearer ${Redacted.value(apiKey)}`;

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
                detail: "SendGrid response exceeded maximum allowed size.",
                reason: "failed",
              })
            )
          : Effect.succeed(Uint8Array.from([...read, ...chunk]))
    ),
    Effect.mapError((streamFailure) =>
      streamFailure._tag === "SendFailed"
        ? streamFailure
        : new SendFailed({
            detail: "SendGrid response stream ended unexpectedly.",
            reason: "failed",
          })
    ),
    Effect.map((bytes) => new TextDecoder("utf-8").decode(bytes))
  );

const ScopesResponseSchema = Schema.fromJsonString(
  Schema.Struct({
    scopes: Schema.optionalKey(Schema.Array(Schema.String)),
  })
);

const decodeScopesResponse = Schema.decodeUnknownOption(ScopesResponseSchema);

const DkimRecordSchema = Schema.Struct({
  host: Schema.optionalKey(Schema.String),
});

const WhitelabelDomainSchema = Schema.Struct({
  dns: Schema.optionalKey(
    Schema.Struct({
      dkim: Schema.optionalKey(DkimRecordSchema),
      dkim1: Schema.optionalKey(DkimRecordSchema),
      dkim2: Schema.optionalKey(DkimRecordSchema),
    })
  ),
  domain: Schema.optionalKey(Schema.String),
  valid: Schema.optionalKey(Schema.Boolean),
});

const WhitelabelDomainsResponseSchema = Schema.fromJsonString(
  Schema.Array(WhitelabelDomainSchema)
);

const decodeWhitelabelDomainsResponse = Schema.decodeUnknownOption(
  WhitelabelDomainsResponseSchema
);

const EventWebhookEntrySchema = Schema.Struct({
  enabled: Schema.optionalKey(Schema.Boolean),
  id: Schema.optionalKey(Schema.String),
  url: Schema.optionalKey(Schema.String),
});

const EventWebhooksListResponseSchema = Schema.fromJsonString(
  Schema.Struct({
    webhooks: Schema.optionalKey(Schema.Array(EventWebhookEntrySchema)),
  })
);

const decodeEventWebhooksListResponse = Schema.decodeUnknownOption(
  EventWebhooksListResponseSchema
);

const EventWebhookCreateResponseSchema = Schema.fromJsonString(
  Schema.Struct({
    id: Schema.optionalKey(Schema.String),
  })
);

const decodeEventWebhookCreateResponse = Schema.decodeUnknownOption(
  EventWebhookCreateResponseSchema
);

const SignedWebhookResponseSchema = Schema.fromJsonString(
  Schema.Struct({
    public_key: Schema.optionalKey(Schema.String),
  })
);

const decodeSignedWebhookResponse = Schema.decodeUnknownOption(
  SignedWebhookResponseSchema
);

const SendGridWebhookItemSchema = Schema.Struct({
  event: Schema.optionalKey(Schema.String),
  sg_event_id: Schema.optionalKey(Schema.String),
  sg_message_id: Schema.optionalKey(Schema.String),
  status: Schema.optionalKey(Schema.String),
  type: Schema.optionalKey(Schema.String),
});

const SendGridWebhookPayloadSchema = Schema.fromJsonString(
  Schema.Array(SendGridWebhookItemSchema)
);

const decodeSendGridWebhookPayload = Schema.decodeUnknownOption(
  SendGridWebhookPayloadSchema
);

const decodeDomainName = Schema.decodeUnknownOption(DomainName);

const decodeDkimSelector = Schema.decodeUnknownOption(DkimSelector);

/** Normalizes a SendGrid `sg_message_id` to its base message ID matching the `x-message-id` response header. */
export const normalizeSendGridMessageId = (value: string) =>
  value.trim().split(".")[0]?.trim() ?? "";

const extractDkimSelectors = (dns: typeof WhitelabelDomainSchema.Type.dns) => {
  const selectors: (typeof DkimSelector.Type)[] = [];

  if (dns === undefined) {
    return selectors;
  }

  const seen = new Set<string>();
  const hosts = [dns.dkim1?.host, dns.dkim2?.host, dns.dkim?.host];

  for (const host of hosts) {
    if (host === undefined) {
      continue;
    }

    const match = DKIM_RECORD_HOST.exec(host.trim());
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

const mapSendGridEventItem = (item: typeof SendGridWebhookItemSchema.Type) => {
  const eventId = item.sg_event_id?.trim() ?? "";
  const rawMessageId = item.sg_message_id ?? "";
  const providerMessageId = normalizeSendGridMessageId(rawMessageId);

  if (eventId.length === 0 || providerMessageId.length === 0) {
    return Option.none<VerifiedSendGridWebhookItem>();
  }

  const event = item.event?.trim().toLowerCase();

  let kind: ProviderFeedback["kind"] | undefined;

  if (event === "spamreport") {
    kind = "complaint";
  } else if (event === "dropped") {
    kind = "hard-bounce";
  } else if (event === "bounce") {
    const bounceType = item.type?.trim().toLowerCase();
    const status = item.status?.trim() ?? "";

    kind =
      bounceType === "blocked" || status.startsWith("4")
        ? "soft-bounce"
        : "hard-bounce";
  } else if (event === "deferred") {
    kind = "soft-bounce";
  }

  if (kind === undefined) {
    return Option.none<VerifiedSendGridWebhookItem>();
  }

  return Option.some<VerifiedSendGridWebhookItem>({
    eventId,
    feedback: { kind, providerMessageId },
  });
};

const parseSendGridPublicKey = (publicKeyBase64: string) => {
  if (
    publicKeyBase64.length === 0 ||
    publicKeyBase64.length % 4 !== 0 ||
    !BASE64_PATTERN.test(publicKeyBase64)
  ) {
    return null;
  }

  try {
    const publicKey = createPublicKey({
      format: "der",
      key: Buffer.from(publicKeyBase64, "base64"),
      type: "spki",
    });

    if (
      publicKey.asymmetricKeyType !== "ec" ||
      publicKey.asymmetricKeyDetails?.namedCurve !== "prime256v1"
    ) {
      return null;
    }

    return publicKey;
  } catch {
    return null;
  }
};

const verifyEcdsaSignature = (
  publicKeyBase64: string,
  timestampText: string,
  rawBodyBytes: Uint8Array,
  signatureBase64: string
) => {
  if (
    signatureBase64.length === 0 ||
    signatureBase64.length % 4 !== 0 ||
    !BASE64_PATTERN.test(signatureBase64)
  ) {
    return false;
  }

  const publicKey = parseSendGridPublicKey(publicKeyBase64);

  if (publicKey === null) {
    return false;
  }

  try {
    const signedData = Buffer.concat([
      Buffer.from(timestampText, "utf-8"),
      rawBodyBytes,
    ]);

    return verify(
      "sha256",
      signedData,
      publicKey,
      Buffer.from(signatureBase64, "base64")
    );
  } catch {
    return false;
  }
};

/**
 * Verifies an inbound SendGrid Event Webhook request against a connection's
 * sealed ECDSA P-256 SPKI public key using native `node:crypto`, enforcing a
 * ±15 minute timestamp window over `timestampHeader + rawBodyBytes`, then maps
 * bounce, dropped, deferred, and spamreport items to `ProviderFeedback`.
 */
export const verifySendGridWebhook = (input: SendGridVerifyWebhookInput) =>
  Effect.suspend(() => {
    const timestampText = input.timestampHeader.trim();

    if (!TIMESTAMP_PATTERN.test(timestampText)) {
      return Effect.fail(
        new InvalidSendGridWebhook({
          detail: "SendGrid webhook timestamp header is missing or invalid.",
        })
      );
    }

    const timestampSeconds = Number(timestampText);

    if (!Number.isSafeInteger(timestampSeconds)) {
      return Effect.fail(
        new InvalidSendGridWebhook({
          detail: "SendGrid webhook timestamp is out of range.",
        })
      );
    }

    const nowSeconds = Math.floor(
      DateTime.toEpochMillis(input.now) / MS_PER_SECOND
    );

    if (Math.abs(nowSeconds - timestampSeconds) > MAX_WEBHOOK_SKEW_SECONDS) {
      return Effect.fail(
        new InvalidSendGridWebhook({
          detail:
            "SendGrid webhook timestamp is outside the allowed 15-minute window.",
        })
      );
    }

    const signatureBase64 = input.signatureHeader.trim();

    const normalizedKey = normalizeSendGridWebhookPublicKey(
      Redacted.value(input.publicKeyBase64)
    );

    const valid = verifyEcdsaSignature(
      normalizedKey,
      timestampText,
      input.rawBodyBytes,
      signatureBase64
    );

    if (!valid) {
      return Effect.fail(
        new InvalidSendGridWebhook({
          detail: "SendGrid webhook ECDSA signature did not match.",
        })
      );
    }

    const bodyText = new TextDecoder("utf-8").decode(input.rawBodyBytes);
    const decoded = decodeSendGridWebhookPayload(bodyText);

    if (Option.isNone(decoded)) {
      return Effect.fail(
        new InvalidSendGridWebhook({
          detail: "SendGrid webhook payload is not a valid JSON event array.",
        })
      );
    }

    const items: VerifiedSendGridWebhookItem[] = [];

    for (const entry of decoded.value) {
      const mapped = mapSendGridEventItem(entry);

      if (Option.isSome(mapped)) {
        items.push(mapped.value);
      }
    }

    return Effect.succeed({
      items,
      timestamp: DateTime.makeUnsafe(timestampSeconds * MS_PER_SECOND),
    } satisfies VerifiedSendGridWebhook);
  });

interface SendGridMailSendPayload {
  readonly content: readonly {
    readonly type: string;
    readonly value: string;
  }[];
  readonly from: { readonly email: string; readonly name?: string };
  headers?: Readonly<Record<string, string>>;
  readonly personalizations: readonly {
    readonly to: readonly { readonly email: string }[];
  }[];
  reply_to?: { readonly email: string };
  readonly subject: string;
}

const buildSendPayload = (email: OutgoingEmail) => {
  const from =
    email.from.name !== null && email.from.name.length > 0
      ? { email: email.from.email, name: email.from.name }
      : { email: email.from.email };

  const content: { readonly type: string; readonly value: string }[] = [];

  if (email.text !== undefined && email.text.length > 0) {
    content.push({ type: "text/plain", value: email.text });
  }

  if (email.html !== undefined && email.html.length > 0) {
    content.push({ type: "text/html", value: email.html });
  }

  const payload: SendGridMailSendPayload = {
    content,
    from,
    personalizations: [{ to: [{ email: email.to }] }],
    subject: email.subject.replaceAll(LINE_BREAKS, ""),
  };

  if (email.replyTo !== undefined) {
    payload.reply_to = { email: email.replyTo };
  }

  if (email.headers !== undefined && Object.keys(email.headers).length > 0) {
    payload.headers = email.headers;
  }

  return payload;
};

const classifySendStatus = (status: number) => {
  if (status === 401 || status === 403) {
    return new SendFailed({
      detail: "SendGrid rejected the API key or sending permissions.",
      reason: "auth",
    });
  }

  if (status === 429) {
    return new SendDeferred({
      everyEmail: true,
      failed: new SendFailed({
        detail: "SendGrid rate limited the send request.",
        reason: "unavailable",
      }),
    });
  }

  if (status === 503) {
    return new SendDeferred({
      everyEmail: true,
      failed: new SendFailed({
        detail: "SendGrid is temporarily unavailable.",
        reason: "unavailable",
      }),
    });
  }

  if (status === 500 || status === 502 || status === 504) {
    return new SendFailed({
      detail: `SendGrid answered with HTTP ${status}.`,
      reason: "failed",
    });
  }

  if (status >= 400 && status < 500) {
    return new SendFailed({
      detail: `SendGrid rejected the message (HTTP ${status}).`,
      reason: "rejected",
    });
  }

  return new SendFailed({
    detail: `SendGrid answered with HTTP ${status}.`,
    reason: "failed",
  });
};

const classifyInspectStatus = (status: number) => {
  if (status === 401 || status === 403) {
    return new SendFailed({
      detail: "SendGrid rejected that API key.",
      reason: "auth",
    });
  }

  if (status === 429 || status === 503) {
    return new SendFailed({
      detail: "SendGrid is temporarily unavailable.",
      reason: "unavailable",
    });
  }

  return new SendFailed({
    detail: `SendGrid answered with HTTP ${status}.`,
    reason: "failed",
  });
};

const webhookPayloadFor = (webhookUrl: string) => ({
  bounce: true,
  dropped: true,
  enabled: true,
  friendly_name: "Mailquilt",
  spam_report: true,
  url: webhookUrl,
});

const degradedWebhookResult = (
  reason: string,
  webhookId: string | null = null
) =>
  ({
    reason,
    webhookConfigured: false,
    webhookId,
    webhookPublicKey: null,
  }) satisfies SendGridConfiguredWebhooks;

/**
 * SendGrid implementation of `SendGridProvider`. Connects strictly to
 * SendGrid's fixed REST endpoint (`api.sendgrid.com`) after checking
 * `OutboundGuard` (ADR 0010), refuses redirects, bounds response reads to
 * 64 KiB, enforces strict timeouts, and never leaks raw `HttpClientError`
 * messages or API keys in errors.
 */
export const sendGridProviderLayer = Layer.effect(
  SendGridProvider,
  Effect.gen(function* makeSendGridProvider() {
    const http = yield* HttpClient.HttpClient;
    const guard = yield* OutboundGuard;

    const checkHost = guard.check(SENDGRID_HOST, HTTPS_PORT).pipe(
      Effect.mapError(
        () =>
          new SendFailed({
            detail: "SendGrid host was refused by the outbound guard.",
            reason: "blocked",
          })
      )
    );

    // WARNING: never include raw `HttpClientError` messages or API keys in returned errors.
    const executeInspectRequest = (
      apiKey: Redacted.Redacted<string>,
      buildRequest: (baseUrl: string) => HttpClientRequest.HttpClientRequest
    ) =>
      Effect.gen(function* callSendGridInspect() {
        yield* checkHost;

        const request = buildRequest(SENDGRID_BASE_URL).pipe(
          HttpClientRequest.setHeader("accept", "application/json"),
          HttpClientRequest.setHeader("authorization", bearerAuthHeader(apiKey))
        );

        const response = yield* http.execute(request).pipe(
          Effect.provideService(FetchHttpClient.RequestInit, {
            redirect: "manual",
          }),
          Effect.mapError((error) =>
            isConnectFailure(error)
              ? new SendFailed({
                  detail: "SendGrid could not be reached.",
                  reason: "unreachable",
                })
              : new SendFailed({
                  detail: "SendGrid did not answer.",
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
        Effect.timeout(SENDGRID_INSPECT_TIMEOUT),
        Effect.catchTag("TimeoutError", () =>
          Effect.fail(
            new SendFailed({
              detail: `SendGrid did not answer within ${Duration.format(SENDGRID_INSPECT_TIMEOUT)}.`,
              reason: "failed",
            })
          )
        )
      );

    const discoverAuthenticatedDomains = (apiKey: Redacted.Redacted<string>) =>
      Effect.gen(function* listDomains() {
        const empty: readonly (typeof SendGridDiscoveredDomain.Type)[] = [];

        const response = yield* executeInspectRequest(apiKey, (baseUrl) =>
          HttpClientRequest.get(`${baseUrl}/v3/whitelabel/domains?limit=50`)
        );

        if (response.status < 200 || response.status >= 300) {
          return empty;
        }

        const decoded = decodeWhitelabelDomainsResponse(response.text);

        if (Option.isNone(decoded)) {
          return empty;
        }

        const discovered: (typeof SendGridDiscoveredDomain.Type)[] = [];
        const seen = new Set<string>();

        for (const item of decoded.value) {
          const rawDomain = item.domain?.trim();

          if (rawDomain === undefined || rawDomain.length === 0) {
            continue;
          }

          const domain = decodeDomainName(rawDomain);

          if (Option.isNone(domain) || seen.has(domain.value)) {
            continue;
          }

          seen.add(domain.value);
          discovered.push({
            dkimSelectors: extractDkimSelectors(item.dns),
            domain: domain.value,
            verified: item.valid === true,
          });
        }

        return discovered;
      });

    const findExistingWebhook = (
      apiKey: Redacted.Redacted<string>,
      existingWebhookId: string | null,
      webhookUrl: string
    ) =>
      Effect.gen(function* listExistingWebhooks() {
        const response = yield* executeInspectRequest(apiKey, (baseUrl) =>
          HttpClientRequest.get(
            `${baseUrl}/v3/user/webhooks/event/settings/all`
          )
        );

        if (response.status === 401) {
          return yield* classifyInspectStatus(401);
        }

        if (response.status === 403) {
          return { _tag: "forbidden" as const };
        }

        if (response.status === 400 || response.status === 404) {
          return { _tag: "none" as const };
        }

        if (response.status < 200 || response.status >= 300) {
          return yield* classifyInspectStatus(response.status);
        }

        const decoded = decodeEventWebhooksListResponse(response.text);

        if (Option.isNone(decoded) || decoded.value.webhooks === undefined) {
          return { _tag: "none" as const };
        }

        const byId =
          existingWebhookId === null
            ? undefined
            : decoded.value.webhooks.find(
                (entry) => entry.id === existingWebhookId
              );

        if (byId?.id !== undefined && byId.id.trim().length > 0) {
          return { _tag: "found" as const, id: byId.id.trim() };
        }

        const byUrl = decoded.value.webhooks.find(
          (entry) => entry.url?.trim() === webhookUrl
        );

        if (byUrl?.id !== undefined && byUrl.id.trim().length > 0) {
          return { _tag: "found" as const, id: byUrl.id.trim() };
        }

        return { _tag: "none" as const };
      });

    const enableSignedWebhook = (
      apiKey: Redacted.Redacted<string>,
      webhookId: string
    ) =>
      Effect.gen(function* enableSigning() {
        const response = yield* executeInspectRequest(apiKey, (baseUrl) =>
          HttpClientRequest.patch(
            `${baseUrl}/v3/user/webhooks/event/settings/signed/${encodeURIComponent(webhookId)}`
          ).pipe(
            HttpClientRequest.setBody(HttpBody.jsonUnsafe({ enabled: true }))
          )
        );

        if (response.status === 401) {
          return yield* classifyInspectStatus(401);
        }

        if (
          response.status === 400 ||
          response.status === 403 ||
          response.status === 409
        ) {
          return degradedWebhookResult(
            "SendGrid created the Event Webhook, but this API key could not enable ECDSA signature verification automatically. Enable Signed Event Webhook in SendGrid and paste its verification key.",
            webhookId
          );
        }

        if (response.status < 200 || response.status >= 300) {
          return yield* classifyInspectStatus(response.status);
        }

        const decoded = decodeSignedWebhookResponse(response.text);

        const rawKey = Option.isSome(decoded)
          ? decoded.value.public_key
          : undefined;

        const normalizedKey =
          rawKey === undefined ? "" : normalizeSendGridWebhookPublicKey(rawKey);

        if (parseSendGridPublicKey(normalizedKey) === null) {
          return degradedWebhookResult(
            "SendGrid did not return a valid ECDSA P-256 verification key for the Event Webhook. Copy the verification key from SendGrid and paste it here.",
            webhookId
          );
        }

        return {
          reason: null,
          webhookConfigured: true,
          webhookId,
          webhookPublicKey: Redacted.make(normalizedKey),
        } satisfies SendGridConfiguredWebhooks;
      });

    const configureWebhooks = (input: SendGridConfigureWebhooksInput) =>
      Effect.gen(function* configureSendGridWebhooks() {
        const lookup = yield* findExistingWebhook(
          input.apiKey,
          input.existingWebhookId,
          input.webhookUrl
        );

        if (lookup._tag === "forbidden") {
          return degradedWebhookResult(
            "This SendGrid API key does not have Event Webhook management permissions. Set up the Event Webhook manually in SendGrid and paste its ECDSA verification key.",
            input.existingWebhookId
          );
        }

        let webhookId: string;

        if (lookup._tag === "found") {
          webhookId = lookup.id;

          const updated = yield* executeInspectRequest(
            input.apiKey,
            (baseUrl) =>
              HttpClientRequest.patch(
                `${baseUrl}/v3/user/webhooks/event/settings/${encodeURIComponent(webhookId)}`
              ).pipe(
                HttpClientRequest.setBody(
                  HttpBody.jsonUnsafe(webhookPayloadFor(input.webhookUrl))
                )
              )
          );

          if (updated.status === 401) {
            return yield* classifyInspectStatus(401);
          }

          if (
            updated.status === 400 ||
            updated.status === 403 ||
            updated.status === 409
          ) {
            return degradedWebhookResult(
              "This SendGrid API key could not update the Event Webhook automatically. Verify the webhook in SendGrid and save its ECDSA verification key manually.",
              webhookId
            );
          }

          if (updated.status < 200 || updated.status >= 300) {
            return yield* classifyInspectStatus(updated.status);
          }
        } else {
          const created = yield* executeInspectRequest(
            input.apiKey,
            (baseUrl) =>
              HttpClientRequest.post(
                `${baseUrl}/v3/user/webhooks/event/settings`
              ).pipe(
                HttpClientRequest.setBody(
                  HttpBody.jsonUnsafe(webhookPayloadFor(input.webhookUrl))
                )
              )
          );

          if (created.status === 401) {
            return yield* classifyInspectStatus(401);
          }

          if (created.status === 403) {
            return degradedWebhookResult(
              "This SendGrid API key does not have permission to create Event Webhooks. Set up the Event Webhook manually in SendGrid and paste its ECDSA verification key."
            );
          }

          if (created.status === 400 || created.status === 409) {
            return degradedWebhookResult(
              "Your SendGrid plan has reached its Event Webhook limit or does not support multiple webhooks. Set up the Event Webhook manually in SendGrid and paste its ECDSA verification key."
            );
          }

          if (created.status < 200 || created.status >= 300) {
            return yield* classifyInspectStatus(created.status);
          }

          const decoded = decodeEventWebhookCreateResponse(created.text);

          const createdId = Option.isSome(decoded)
            ? decoded.value.id?.trim()
            : undefined;

          if (createdId === undefined || createdId.length === 0) {
            return degradedWebhookResult(
              "SendGrid did not return an ID for the new Event Webhook. Copy the ECDSA verification key from SendGrid and save it manually."
            );
          }

          webhookId = createdId;
        }

        return yield* enableSignedWebhook(input.apiKey, webhookId);
      });

    const inspect = (input: SendGridInspectInput) =>
      Effect.gen(function* inspectSendGridAccount() {
        const scopesResponse = yield* executeInspectRequest(
          input.apiKey,
          (baseUrl) => HttpClientRequest.get(`${baseUrl}/v3/scopes`)
        );

        if (scopesResponse.status < 200 || scopesResponse.status >= 300) {
          return yield* classifyInspectStatus(scopesResponse.status);
        }

        const decodedScopes = decodeScopesResponse(scopesResponse.text);

        if (Option.isNone(decodedScopes)) {
          return yield* new SendFailed({
            detail: "SendGrid returned an unexpected scopes response.",
            reason: "failed",
          });
        }

        const scopeSet = new Set(decodedScopes.value.scopes);
        const canSend = scopeSet.has("mail.send");
        const canListDomains = scopeSet.has("whitelabel.read");

        const canConfigureWebhooks =
          scopeSet.has("user.webhooks.event.settings.read") &&
          scopeSet.has("user.webhooks.event.settings.create") &&
          scopeSet.has("user.webhooks.event.settings.update");

        const domains = canListDomains
          ? yield* discoverAuthenticatedDomains(input.apiKey)
          : [];

        return {
          canConfigureWebhooks,
          canListDomains,
          canSend,
          domains,
          provider: "sendgrid",
        } satisfies typeof SendGridAccountInspection.Type;
      });

    const send = (settings: SendGridSettings, email: OutgoingEmail) =>
      Effect.gen(function* sendViaSendGrid() {
        yield* checkHost;

        const request = HttpClientRequest.post(
          `${SENDGRID_BASE_URL}/v3/mail/send`
        ).pipe(
          HttpClientRequest.setHeader("accept", "application/json"),
          HttpClientRequest.setHeader(
            "authorization",
            bearerAuthHeader(settings.credentials.apiKey)
          ),
          HttpClientRequest.setBody(
            HttpBody.jsonUnsafe(buildSendPayload(email))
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
                    detail: "SendGrid could not be reached.",
                    reason: "unreachable",
                  }),
                })
              : new SendFailed({
                  detail: "SendGrid did not confirm delivery.",
                  reason: "failed",
                })
          )
        );

        if (response.status >= 200 && response.status < 300) {
          yield* drainResponse(response);

          const messageId = response.headers["x-message-id"]?.trim() ?? "";

          if (messageId.length === 0) {
            return yield* new SendFailed({
              detail:
                "SendGrid accepted the email without returning an X-Message-Id header.",
              reason: "failed",
            });
          }

          return { messageId };
        }

        yield* drainResponse(response);

        return yield* classifySendStatus(response.status);
      }).pipe(
        Effect.timeout(SENDGRID_SEND_TIMEOUT),
        Effect.catchTag("TimeoutError", () =>
          Effect.fail(
            new SendFailed({
              detail: `SendGrid did not answer within ${Duration.format(SENDGRID_SEND_TIMEOUT)}.`,
              reason: "failed",
            })
          )
        )
      );

    return {
      configureWebhooks,
      inspect,
      send,
      verifyWebhook: verifySendGridWebhook,
    };
  })
);
