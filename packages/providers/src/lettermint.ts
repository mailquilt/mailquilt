import { createHmac, timingSafeEqual } from "node:crypto";

import {
  InvalidLettermintWebhook,
  LETTERMINT_WEBHOOK_TOLERANCE_SECONDS,
  LettermintProvider,
  parseLettermintSignatureHeader,
  parseLettermintWebhookPayload,
  resolveLettermintRoute,
  SendDeferred,
} from "@repo/core";
import type {
  BatchSendItemResult,
  LettermintInspectInput,
  LettermintSettings,
  LettermintVerifyWebhookInput,
  OutgoingEmail,
  VerifiedLettermintWebhook,
} from "@repo/core";
import type {
  LettermintAccountInspection,
  LettermintDiscoveredDomain,
  LettermintDiscoveredRoute,
  LettermintRouteType,
  Sender,
} from "@repo/domain";
import {
  DkimSelector,
  DomainName,
  LettermintRouteId,
  SendFailed,
} from "@repo/domain";
import {
  Clock,
  Duration,
  Effect,
  Layer,
  Option,
  Redacted,
  Schema,
} from "effect";
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";
import type { HttpClientResponse } from "effect/http";
import {
  encodeWord,
  isPlainText,
  quoteString,
} from "nodemailer/lib/mime-funcs";

import {
  boundedBodyText,
  classifyProviderInspectStatus,
  classifyProviderSendStatus,
  drainResponse,
  makeCachedHostCheck,
} from "./provider-http.ts";
import { isConnectFailure } from "./unanswered.ts";

const LETTERMINT_HOST = "api.lettermint.co";

const HTTPS_PORT = 443;

/** Strict per-request timeout for Lettermint message sends. */
export const LETTERMINT_SEND_TIMEOUT = Duration.seconds(15);

/** Strict per-request timeout for Lettermint route and domain inspection calls. */
export const LETTERMINT_INSPECT_TIMEOUT = Duration.seconds(10);

const LETTERMINT_MAX_BATCH_SIZE = 50;

const BATCH_FAILURE_STATUSES = new Set(["error", "failed", "rejected"]);

const ENCODED_WORD_LENGTH = 52;

const MS_PER_SECOND = 1000;

const SHA256_BYTES = 32;

const HEADER_SAFE_TOKEN = /^[\u0020-\u007E]+$/u;

const NEEDS_QUOTES = /[()<>@,;:\\".[\]]/u;

const LINE_BREAK = /[\r\n]/u;

const LINE_BREAKS = /[\r\n]+/gu;

const DKIM_HOSTNAME_PATTERN =
  /^(?<selector>[a-z0-9][a-z0-9._-]{0,62})\._domainkey(?:\.|$)/iu;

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
          "Lettermint API token must contain only printable ASCII characters.",
        reason: "auth",
      })
    );
  }

  return Effect.succeed(raw);
};

const boundedErrorBodyText = (
  response: HttpClientResponse.HttpClientResponse
) =>
  boundedBodyText(response, "Lettermint").pipe(
    Effect.catchTag("SendFailed", () => Effect.succeed(""))
  );

const SendResponseItemSchema = Schema.Struct({
  error: Schema.optionalKey(Schema.NullOr(Schema.String)),
  id: Schema.optionalKey(Schema.NullOr(Schema.String)),
  message: Schema.optionalKey(Schema.NullOr(Schema.String)),
  message_id: Schema.optionalKey(Schema.NullOr(Schema.String)),
  status: Schema.optionalKey(Schema.NullOr(Schema.String)),
});

const SendResponseSchema = Schema.fromJsonString(SendResponseItemSchema);

const decodeSendResponse = Schema.decodeUnknownOption(SendResponseSchema);

const BatchSendResponseSchema = Schema.fromJsonString(
  Schema.Union([
    Schema.Array(SendResponseItemSchema),
    Schema.Struct({
      data: Schema.Array(SendResponseItemSchema),
    }),
    Schema.Struct({
      messages: Schema.Array(SendResponseItemSchema),
    }),
  ])
);

const decodeBatchSendResponse = Schema.decodeUnknownOption(
  BatchSendResponseSchema
);

const RouteSummarySchema = Schema.Struct({
  default: Schema.optionalKey(Schema.Boolean),
  id: Schema.optionalKey(Schema.String),
  is_default: Schema.optionalKey(Schema.Boolean),
  is_sandbox: Schema.optionalKey(Schema.Boolean),
  name: Schema.optionalKey(Schema.NullOr(Schema.String)),
  route_type: Schema.optionalKey(Schema.NullOr(Schema.String)),
  sandbox: Schema.optionalKey(Schema.Boolean),
  slug: Schema.optionalKey(Schema.NullOr(Schema.String)),
  type: Schema.optionalKey(Schema.NullOr(Schema.String)),
});

const RoutesListResponseSchema = Schema.fromJsonString(
  Schema.Union([
    Schema.Array(RouteSummarySchema),
    Schema.Struct({
      data: Schema.optionalKey(Schema.Array(RouteSummarySchema)),
      routes: Schema.optionalKey(Schema.Array(RouteSummarySchema)),
    }),
  ])
);

const decodeRoutesListResponse = Schema.decodeUnknownOption(
  RoutesListResponseSchema
);

const DnsRecordSummarySchema = Schema.Struct({
  content: Schema.optionalKey(Schema.NullOr(Schema.String)),
  fqdn: Schema.optionalKey(Schema.NullOr(Schema.String)),
  hostname: Schema.optionalKey(Schema.NullOr(Schema.String)),
  status: Schema.optionalKey(Schema.NullOr(Schema.String)),
  type: Schema.optionalKey(Schema.NullOr(Schema.String)),
  verified: Schema.optionalKey(Schema.NullOr(Schema.Boolean)),
});

const DomainSummarySchema = Schema.Struct({
  dkim_selectors: Schema.optionalKey(Schema.Array(Schema.String)),
  dkim_verified: Schema.optionalKey(Schema.NullOr(Schema.Boolean)),
  dmarc_verified: Schema.optionalKey(Schema.NullOr(Schema.Boolean)),
  dns_records: Schema.optionalKey(Schema.Array(DnsRecordSummarySchema)),
  domain: Schema.optionalKey(Schema.NullOr(Schema.String)),
  name: Schema.optionalKey(Schema.NullOr(Schema.String)),
  return_path: Schema.optionalKey(Schema.NullOr(Schema.String)),
  spf_verified: Schema.optionalKey(Schema.NullOr(Schema.Boolean)),
  status: Schema.optionalKey(Schema.NullOr(Schema.String)),
  verified: Schema.optionalKey(Schema.NullOr(Schema.Boolean)),
  verified_at: Schema.optionalKey(Schema.NullOr(Schema.String)),
});

const DomainsListResponseSchema = Schema.fromJsonString(
  Schema.Union([
    Schema.Array(DomainSummarySchema),
    Schema.Struct({
      data: Schema.optionalKey(Schema.Array(DomainSummarySchema)),
      domains: Schema.optionalKey(Schema.Array(DomainSummarySchema)),
    }),
  ])
);

const decodeDomainsListResponse = Schema.decodeUnknownOption(
  DomainsListResponseSchema
);

const decodeRouteId = Schema.decodeUnknownOption(LettermintRouteId);

const decodeDomainName = Schema.decodeUnknownOption(DomainName);

const decodeDkimSelector = Schema.decodeUnknownOption(DkimSelector);

/**
 * Verifies an inbound Lettermint webhook request against a connection's sealed
 * HMAC-SHA256 signing secret (`X-Lettermint-Signature: t=<unix>,v1=<hex>`)
 * over `${timestamp}.${rawBody}` using `crypto.timingSafeEqual` within a ±5
 * minute replay window, and decodes hard bounces, soft bounces, and spam
 * complaints into `ProviderFeedback` with `expectedRecipient` populated.
 */
export const verifyLettermintWebhook = (input: LettermintVerifyWebhookInput) =>
  Effect.gen(function* verifySignedWebhook() {
    const secret = Redacted.value(input.expectedSecret);

    if (secret.length === 0) {
      return yield* new InvalidLettermintWebhook({
        detail: "Lettermint webhook signing secret is missing.",
      });
    }

    const parsed = parseLettermintSignatureHeader(input.signatureHeader);

    if (Option.isNone(parsed)) {
      return yield* new InvalidLettermintWebhook({
        detail: "Lettermint webhook signature header is missing or malformed.",
      });
    }

    const nowSeconds = Math.floor(
      (yield* Clock.currentTimeMillis) / MS_PER_SECOND
    );

    if (
      Math.abs(nowSeconds - parsed.value.timestamp) >
      LETTERMINT_WEBHOOK_TOLERANCE_SECONDS
    ) {
      return yield* new InvalidLettermintWebhook({
        detail: "Lettermint webhook timestamp is outside the 5-minute window.",
      });
    }

    const expectedBuffer = createHmac("sha256", secret)
      .update(`${parsed.value.timestampRaw}.${input.rawBody}`, "utf-8")
      .digest();

    let matched = false;

    for (const candidateHex of parsed.value.signatures) {
      const candidateBuffer = Buffer.from(candidateHex, "hex");

      if (
        candidateBuffer.byteLength === SHA256_BYTES &&
        timingSafeEqual(expectedBuffer, candidateBuffer)
      ) {
        matched = true;
        break;
      }
    }

    if (!matched) {
      return yield* new InvalidLettermintWebhook({
        detail: "Lettermint webhook signature did not match.",
      });
    }

    return (yield* parseLettermintWebhookPayload(
      input.rawBody
    )) satisfies VerifiedLettermintWebhook;
  });

interface LettermintAttachment {
  readonly content: string;
  readonly content_id?: string;
  readonly content_type: string;
  readonly filename: string;
}

interface LettermintSendBody {
  attachments?: readonly LettermintAttachment[];
  bcc?: readonly string[];
  cc?: readonly string[];
  readonly from: string;
  headers?: Readonly<Record<string, string>>;
  html?: string;
  metadata?: Readonly<Record<string, string>>;
  reply_to?: readonly string[];
  readonly route: string;
  readonly subject: string;
  tags?: readonly { readonly name: string; readonly value: string }[];
  text?: string;
  readonly to: readonly string[];
}

const buildSendBody = (route: string, email: OutgoingEmail) => {
  const body: LettermintSendBody = {
    from: mailbox(email.from),
    route,
    subject: email.subject.replaceAll(LINE_BREAKS, ""),
    to: [email.to],
  };

  if (email.cc !== undefined && email.cc.length > 0) {
    body.cc = [...email.cc];
  }

  if (email.bcc !== undefined && email.bcc.length > 0) {
    body.bcc = [...email.bcc];
  }

  if (email.replyTo !== undefined) {
    body.reply_to = [email.replyTo];
  }

  if (email.html !== undefined) {
    body.html = email.html;
  }

  if (email.text !== undefined) {
    body.text = email.text;
  }

  if (email.headers !== undefined && Object.keys(email.headers).length > 0) {
    body.headers = email.headers;
  }

  if (email.attachments !== undefined && email.attachments.length > 0) {
    body.attachments = email.attachments.map((attachment) => {
      if (attachment.disposition === "inline") {
        return {
          content: attachment.contentBase64,
          content_id: attachment.contentId ?? attachment.filename,
          content_type: attachment.contentType,
          filename: attachment.filename,
        };
      }

      return {
        content: attachment.contentBase64,
        content_type: attachment.contentType,
        filename: attachment.filename,
      };
    });
  }

  if (email.tags !== undefined && email.tags.length > 0) {
    body.tags = email.tags.map((tag) => ({ name: tag.name, value: tag.value }));
  }

  if (email.metadata !== undefined && Object.keys(email.metadata).length > 0) {
    body.metadata = email.metadata;
  }

  return body;
};

const MISSING_BROADCAST_ROUTE_ERROR = new SendFailed({
  detail:
    "This Lettermint connection has no Broadcast route configured for marketing Campaigns and Automations. Add a Broadcast route in Provider Connection settings.",
  reason: "rejected",
});

const classifySendError = (status: number, detailSuffix?: string) =>
  classifyProviderSendStatus(status, {
    authDetail: "Lettermint rejected the API token.",
    rejectedSuffix:
      detailSuffix !== undefined && detailSuffix.length > 0
        ? `: ${detailSuffix}`
        : "",
    vendorLabel: "Lettermint",
  });

const classifyFailedSendResponse = (
  response: HttpClientResponse.HttpClientResponse
) =>
  Effect.gen(function* readFailedSendResponse() {
    if (response.status === 400 || response.status === 422) {
      const errorText = yield* boundedErrorBodyText(response);
      const decodedError = decodeSendResponse(errorText);

      const reasonText = Option.isSome(decodedError)
        ? (decodedError.value.message ?? decodedError.value.error ?? undefined)
        : undefined;

      return yield* classifySendError(
        response.status,
        reasonText?.trim().slice(0, 200)
      );
    }

    yield* drainResponse(response);

    return yield* classifySendError(response.status);
  });

const mapBatchResponseItem = (entry: typeof SendResponseItemSchema.Type) => {
  const explicitError = entry.error?.trim() ?? "";
  const normalizedStatus = entry.status?.trim().toLowerCase() ?? "";
  const isFailedStatus = BATCH_FAILURE_STATUSES.has(normalizedStatus);
  const fallbackDetail = entry.message?.trim() ?? "";
  const messageId = entry.message_id?.trim() || entry.id?.trim() || "";

  if (explicitError.length > 0 || isFailedStatus) {
    const detailText = explicitError || fallbackDetail;

    return {
      _tag: "failed",
      error: new SendFailed({
        detail:
          detailText.length > 0
            ? `Lettermint rejected the message: ${detailText.slice(0, 200)}`
            : "Lettermint rejected the message.",
        reason: "rejected",
      }),
    } satisfies BatchSendItemResult;
  }

  if (messageId.length === 0) {
    return {
      _tag: "failed",
      error: new SendFailed({
        detail:
          fallbackDetail.length > 0
            ? `Lettermint rejected the message: ${fallbackDetail.slice(0, 200)}`
            : "Lettermint returned an empty message ID.",
        reason: fallbackDetail.length > 0 ? "rejected" : "failed",
      }),
    } satisfies BatchSendItemResult;
  }

  return {
    _tag: "sent",
    sent: { messageId },
  } satisfies BatchSendItemResult;
};

const classifyInspectStatus = (status: number) =>
  classifyProviderInspectStatus(status, {
    authDetail: "Lettermint rejected that API token.",
    vendorLabel: "Lettermint",
  });

const classifyRouteType = (
  item: typeof RouteSummarySchema.Type,
  slug: string
) => {
  if (item.is_sandbox === true || item.sandbox === true) {
    return "sandbox" satisfies LettermintRouteType;
  }

  const rawType = (item.route_type ?? item.type ?? "").trim().toLowerCase();

  if (rawType === "inbound") {
    return;
  }

  if (
    rawType === "broadcast" ||
    rawType === "broadcasts" ||
    rawType === "marketing"
  ) {
    return "broadcast" satisfies LettermintRouteType;
  }

  if (rawType === "sandbox" || rawType === "test") {
    return "sandbox" satisfies LettermintRouteType;
  }

  if (rawType === "transactional" || rawType === "outbound") {
    return "transactional" satisfies LettermintRouteType;
  }

  const lowerSlug = slug.toLowerCase();

  if (lowerSlug.includes("sandbox")) {
    return "sandbox" satisfies LettermintRouteType;
  }

  if (lowerSlug.includes("broadcast") || lowerSlug.includes("marketing")) {
    return "broadcast" satisfies LettermintRouteType;
  }

  return "transactional" satisfies LettermintRouteType;
};

const isRoutesArray = Schema.is(Schema.Array(RouteSummarySchema));

const mapDiscoveredRoutes = (raw: typeof RoutesListResponseSchema.Type) => {
  const items = isRoutesArray(raw) ? raw : (raw.data ?? raw.routes ?? []);
  const routes: (typeof LettermintDiscoveredRoute.Type)[] = [];
  const seen = new Set<string>();

  for (const item of items) {
    const rawSlug = item.slug?.trim() || item.id?.trim() || "";
    const decodedSlug = decodeRouteId(rawSlug);

    if (Option.isNone(decodedSlug) || seen.has(decodedSlug.value)) {
      continue;
    }

    const routeType = classifyRouteType(item, decodedSlug.value);

    if (routeType === undefined) {
      continue;
    }

    seen.add(decodedSlug.value);
    routes.push({
      id: decodedSlug.value,
      isDefault: item.is_default === true || item.default === true,
      name: item.name?.trim() || decodedSlug.value,
      routeType,
    });
  }

  return routes;
};

const isDnsRecordVerified = (record: typeof DnsRecordSummarySchema.Type) => {
  if (record.verified === true) {
    return true;
  }

  const status = record.status?.trim().toLowerCase() ?? "";

  return status === "verified" || status === "valid" || status === "active";
};

const resolveReturnPathCandidate = (
  fqdn: string,
  host: string,
  domain: string
) => {
  if (fqdn.length > 0) {
    return fqdn;
  }

  return host.includes(".") ? host : `${host}.${domain}`;
};

const isReturnPathCname = (
  type: string,
  host: string,
  content: string,
  domain: string
) =>
  type === "CNAME" &&
  (content.includes("bounce") ||
    content.includes("return") ||
    host === "lm" ||
    host === `lm.${domain}`);

interface MutableDomainDnsAcc {
  dkimRecordSeen: boolean;
  dkimRecordVerified: boolean;
  dmarcRecordSeen: boolean;
  dmarcRecordVerified: boolean;
  returnPath: string | null;
  readonly selectors: string[];
  readonly seenSelectors: Set<string>;
  spfRecordSeen: boolean;
  spfRecordVerified: boolean;
}

const pushDkimSelector = (acc: MutableDomainDnsAcc, candidate: string) => {
  const decoded = decodeDkimSelector(candidate);

  if (Option.isSome(decoded) && !acc.seenSelectors.has(decoded.value)) {
    acc.seenSelectors.add(decoded.value);
    acc.selectors.push(decoded.value);
  }
};

const applyDomainDnsRecord = (
  acc: MutableDomainDnsAcc,
  record: typeof DnsRecordSummarySchema.Type,
  domain: string
) => {
  const host = (record.hostname ?? record.fqdn ?? "").trim().toLowerCase();
  const fqdn = (record.fqdn ?? "").trim().toLowerCase();
  const content = (record.content ?? "").trim().toLowerCase();
  const type = (record.type ?? "").trim().toUpperCase();
  const verified = isDnsRecordVerified(record);

  const dkimSelector = DKIM_HOSTNAME_PATTERN.exec(host)?.groups?.selector;

  if (dkimSelector !== undefined) {
    pushDkimSelector(acc, dkimSelector);
    acc.dkimRecordSeen = true;
    acc.dkimRecordVerified ||= verified;

    return;
  }

  if (host === "_dmarc" || host.startsWith("_dmarc.")) {
    acc.dmarcRecordSeen = true;
    acc.dmarcRecordVerified ||= verified;

    return;
  }

  const isReturnPath = isReturnPathCname(type, host, content, domain);
  const isSpfTxt = type === "TXT" && content.startsWith("v=spf1");

  if (!isReturnPath && !isSpfTxt) {
    return;
  }

  acc.spfRecordSeen = true;
  acc.spfRecordVerified ||= verified;

  if (isReturnPath && acc.returnPath === null) {
    const decodedReturnPath = decodeDomainName(
      resolveReturnPathCandidate(fqdn, host, domain)
    );

    if (Option.isSome(decodedReturnPath)) {
      acc.returnPath = decodedReturnPath.value.toLowerCase();
    }
  }
};

const extractDomainDnsState = (
  item: typeof DomainSummarySchema.Type,
  domain: string,
  domainVerified: boolean
) => {
  const acc: MutableDomainDnsAcc = {
    dkimRecordSeen: false,
    dkimRecordVerified: false,
    dmarcRecordSeen: false,
    dmarcRecordVerified: false,
    returnPath: null,
    seenSelectors: new Set<string>(),
    selectors: [],
    spfRecordSeen: false,
    spfRecordVerified: false,
  };

  for (const selector of item.dkim_selectors ?? []) {
    pushDkimSelector(acc, selector);
  }

  if (item.return_path !== undefined && item.return_path !== null) {
    const decodedReturnPath = decodeDomainName(item.return_path);

    if (Option.isSome(decodedReturnPath)) {
      acc.returnPath = decodedReturnPath.value.toLowerCase();
    }
  }

  for (const record of item.dns_records ?? []) {
    applyDomainDnsRecord(acc, record, domain);
  }

  return {
    dkimSelectors: acc.selectors,
    dns: {
      dkim:
        item.dkim_verified ??
        (acc.dkimRecordSeen ? acc.dkimRecordVerified : domainVerified),
      dmarc:
        item.dmarc_verified ??
        (acc.dmarcRecordSeen ? acc.dmarcRecordVerified : domainVerified),
      spf:
        item.spf_verified ??
        (acc.spfRecordSeen ? acc.spfRecordVerified : domainVerified),
    },
    returnPath: acc.returnPath,
  };
};

const isDomainsArray = Schema.is(Schema.Array(DomainSummarySchema));

const mapDiscoveredDomains = (raw: typeof DomainsListResponseSchema.Type) => {
  const items = isDomainsArray(raw) ? raw : (raw.data ?? raw.domains ?? []);
  const domains: (typeof LettermintDiscoveredDomain.Type)[] = [];
  const seen = new Set<string>();

  for (const item of items) {
    const rawDomain = item.domain?.trim() || item.name?.trim() || "";
    const decodedDomain = decodeDomainName(rawDomain);

    if (Option.isNone(decodedDomain)) {
      continue;
    }

    const normalizedDomain = decodedDomain.value.toLowerCase();

    if (seen.has(normalizedDomain)) {
      continue;
    }

    seen.add(normalizedDomain);

    const state = item.status?.trim().toLowerCase() || "pending";

    const verified =
      item.verified === true ||
      (item.verified_at !== undefined &&
        item.verified_at !== null &&
        item.verified_at.trim().length > 0) ||
      state === "verified" ||
      state === "active";

    const extracted = extractDomainDnsState(item, normalizedDomain, verified);

    domains.push({
      dkimSelectors: extracted.dkimSelectors,
      dns: extracted.dns,
      domain: normalizedDomain,
      returnPath: extracted.returnPath,
      state,
      verified,
    });
  }

  return domains;
};

const isBatchArray = Schema.is(Schema.Array(SendResponseItemSchema));

const extractBatchItems = (raw: typeof BatchSendResponseSchema.Type) => {
  if (isBatchArray(raw)) {
    return raw;
  }

  return "data" in raw ? raw.data : raw.messages;
};

/**
 * Lettermint implementation of `LettermintProvider`. Connects strictly to
 * Lettermint's EU-sovereign REST API (`api.lettermint.co`) after checking
 * `OutboundGuard` (ADR 0010), refuses redirects, bounds response reads to
 * 64 KiB, enforces strict timeouts, routes marketing sends to `broadcastRoute`
 * and transactional sends to `transactionalRoute`, and never leaks raw
 * `HttpClientError` messages, API tokens, or webhook secrets.
 */
export const lettermintProviderLayer = Layer.effect(
  LettermintProvider,
  Effect.gen(function* makeLettermintProvider() {
    const http = yield* HttpClient.HttpClient;
    const checkCachedHost = yield* makeCachedHostCheck("Lettermint");
    const checkHost = checkCachedHost(LETTERMINT_HOST, HTTPS_PORT);

    // WARNING: never include raw `HttpClientError` messages, API tokens, or webhook secrets in returned errors.
    const executeInspectRequest = (
      apiToken: Redacted.Redacted<string>,
      path: string
    ) =>
      Effect.gen(function* callLettermintInspect() {
        const safeToken = yield* readHeaderSafeToken(apiToken);

        yield* checkHost.pipe(
          Effect.catchTag("SendDeferred", (deferred) =>
            Effect.fail(deferred.failed)
          )
        );

        const request = HttpClientRequest.get(
          `https://${LETTERMINT_HOST}${path}`
        ).pipe(
          HttpClientRequest.setHeader("accept", "application/json"),
          HttpClientRequest.setHeader("x-lettermint-token", safeToken)
        );

        const response = yield* http.execute(request).pipe(
          Effect.provideService(FetchHttpClient.RequestInit, {
            redirect: "manual",
          }),
          Effect.mapError((error) =>
            isConnectFailure(error)
              ? new SendFailed({
                  detail: "Lettermint could not be reached.",
                  reason: "unreachable",
                })
              : new SendFailed({
                  detail: "Lettermint did not answer.",
                  reason: "failed",
                })
          )
        );

        if (response.status >= 200 && response.status < 300) {
          const text = yield* boundedBodyText(response, "Lettermint");

          return { status: response.status, text };
        }

        yield* drainResponse(response);

        return { status: response.status, text: "" };
      }).pipe(
        Effect.timeout(LETTERMINT_INSPECT_TIMEOUT),
        Effect.catchTag("TimeoutError", () =>
          Effect.fail(
            new SendFailed({
              detail: `Lettermint did not answer within ${Duration.format(LETTERMINT_INSPECT_TIMEOUT)}.`,
              reason: "failed",
            })
          )
        )
      );

    return {
      send: (settings: LettermintSettings, email: OutgoingEmail) =>
        Effect.gen(function* sendLettermintEmail() {
          const route = resolveLettermintRoute(settings.account, email.stream);

          if (route === null) {
            return yield* MISSING_BROADCAST_ROUTE_ERROR;
          }

          const safeToken = yield* readHeaderSafeToken(
            settings.credentials.apiToken
          );

          yield* checkHost;

          const request = HttpClientRequest.post(
            `https://${LETTERMINT_HOST}/v1/send`
          ).pipe(
            HttpClientRequest.setHeader("accept", "application/json"),
            HttpClientRequest.setHeader("x-lettermint-token", safeToken),
            HttpClientRequest.bodyJsonUnsafe(buildSendBody(route, email))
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
                      detail: "Lettermint could not be reached.",
                      reason: "unreachable",
                    }),
                  })
                : new SendFailed({
                    detail: "Lettermint did not answer.",
                    reason: "failed",
                  })
            )
          );

          if (response.status < 200 || response.status >= 300) {
            return yield* classifyFailedSendResponse(response);
          }

          const text = yield* boundedBodyText(response, "Lettermint");
          const decoded = decodeSendResponse(text);

          if (Option.isNone(decoded)) {
            return yield* new SendFailed({
              detail: "Lettermint returned an unreadable send response.",
              reason: "failed",
            });
          }

          const messageId =
            decoded.value.message_id?.trim() || decoded.value.id?.trim() || "";

          if (messageId.length === 0) {
            return yield* new SendFailed({
              detail: "Lettermint returned an empty message ID.",
              reason: "failed",
            });
          }

          return { messageId };
        }).pipe(
          Effect.timeout(LETTERMINT_SEND_TIMEOUT),
          Effect.catchTag("TimeoutError", () =>
            Effect.fail(
              new SendFailed({
                detail: `Lettermint did not answer within ${Duration.format(LETTERMINT_SEND_TIMEOUT)}.`,
                reason: "failed",
              })
            )
          )
        ),

      sendBatch: (
        settings: LettermintSettings,
        emails: readonly OutgoingEmail[]
      ) =>
        Effect.gen(function* sendLettermintBatch() {
          if (emails.length === 0) {
            return [] satisfies readonly BatchSendItemResult[];
          }

          const safeToken = yield* readHeaderSafeToken(
            settings.credentials.apiToken
          );

          const resolvedBodies: LettermintSendBody[] = [];

          for (const email of emails) {
            const route = resolveLettermintRoute(
              settings.account,
              email.stream
            );

            if (route === null) {
              return yield* MISSING_BROADCAST_ROUTE_ERROR;
            }

            resolvedBodies.push(buildSendBody(route, email));
          }

          const results: BatchSendItemResult[] = [];

          for (
            let offset = 0;
            offset < resolvedBodies.length;
            offset += LETTERMINT_MAX_BATCH_SIZE
          ) {
            const chunk = resolvedBodies.slice(
              offset,
              offset + LETTERMINT_MAX_BATCH_SIZE
            );

            const chunkOutcome = yield* Effect.gen(
              function* sendLettermintBatchChunk() {
                yield* checkHost;

                const request = HttpClientRequest.post(
                  `https://${LETTERMINT_HOST}/v1/send/batch`
                ).pipe(
                  HttpClientRequest.setHeader("accept", "application/json"),
                  HttpClientRequest.setHeader("x-lettermint-token", safeToken),
                  HttpClientRequest.bodyJsonUnsafe({ messages: chunk })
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
                            detail: "Lettermint could not be reached.",
                            reason: "unreachable",
                          }),
                        })
                      : new SendFailed({
                          detail: "Lettermint did not answer.",
                          reason: "failed",
                        })
                  )
                );

                if (response.status < 200 || response.status >= 300) {
                  return yield* classifyFailedSendResponse(response);
                }

                const text = yield* boundedBodyText(response, "Lettermint");
                const decoded = decodeBatchSendResponse(text);

                if (Option.isNone(decoded)) {
                  return yield* new SendFailed({
                    detail:
                      "Lettermint returned an unreadable batch send response.",
                    reason: "failed",
                  });
                }

                const items = extractBatchItems(decoded.value);

                if (items.length !== chunk.length) {
                  return yield* new SendFailed({
                    detail:
                      "Lettermint returned an unreadable batch send response.",
                    reason: "failed",
                  });
                }

                return items.map(mapBatchResponseItem);
              }
            ).pipe(
              Effect.timeout(LETTERMINT_SEND_TIMEOUT),
              Effect.catchTag("TimeoutError", () =>
                Effect.fail(
                  new SendFailed({
                    detail: `Lettermint did not answer within ${Duration.format(LETTERMINT_SEND_TIMEOUT)}.`,
                    reason: "failed",
                  })
                )
              ),
              Effect.catch((error) => {
                if (results.length === 0) {
                  return Effect.fail(error);
                }

                const remainingCount = resolvedBodies.length - offset;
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

      inspect: (input: LettermintInspectInput) =>
        Effect.gen(function* inspectLettermintAccount() {
          const routesResponse = yield* executeInspectRequest(
            input.apiToken,
            "/v1/routes"
          );

          if (routesResponse.status === 401) {
            return yield* classifyInspectStatus(routesResponse.status);
          }

          let canListRoutes = false;
          let routes: readonly (typeof LettermintDiscoveredRoute.Type)[] = [];

          if (routesResponse.status >= 200 && routesResponse.status < 300) {
            const decodedRoutes = decodeRoutesListResponse(routesResponse.text);

            if (Option.isNone(decodedRoutes)) {
              return yield* new SendFailed({
                detail: "Lettermint returned an unreadable routes list.",
                reason: "failed",
              });
            }

            canListRoutes = true;
            routes = mapDiscoveredRoutes(decodedRoutes.value);
          } else if (
            routesResponse.status !== 403 &&
            routesResponse.status !== 404
          ) {
            return yield* classifyInspectStatus(routesResponse.status);
          }

          const domainsResponse = yield* executeInspectRequest(
            input.apiToken,
            "/v1/domains"
          );

          if (domainsResponse.status === 401) {
            return yield* classifyInspectStatus(domainsResponse.status);
          }

          if (
            !canListRoutes &&
            (domainsResponse.status < 200 || domainsResponse.status >= 300)
          ) {
            const domainDenied =
              domainsResponse.status === 403 || domainsResponse.status === 404;

            return yield* classifyInspectStatus(
              routesResponse.status === 403 && domainDenied
                ? 403
                : domainsResponse.status
            );
          }

          let canListDomains = false;
          let domains: readonly (typeof LettermintDiscoveredDomain.Type)[] = [];

          if (domainsResponse.status >= 200 && domainsResponse.status < 300) {
            const decodedDomains = decodeDomainsListResponse(
              domainsResponse.text
            );

            if (Option.isSome(decodedDomains)) {
              canListDomains = true;
              domains = mapDiscoveredDomains(decodedDomains.value);
            }
          }

          return {
            canListDomains,
            canListRoutes,
            domains,
            hasBroadcastRoute: routes.some(
              (route) => route.routeType === "broadcast"
            ),
            hasSandboxRoute: routes.some(
              (route) => route.routeType === "sandbox"
            ),
            provider: "lettermint",
            routes,
          } satisfies typeof LettermintAccountInspection.Type;
        }),

      verifyWebhook: verifyLettermintWebhook,
    };
  })
);
