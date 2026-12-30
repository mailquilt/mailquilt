import type { webcrypto } from "node:crypto";

import {
  InvalidSnsMessage,
  OutboundGuard,
  SesNotifications,
  SnsUnreachable,
} from "@repo/core";
import type {
  SesFeedback,
  SesFeedbackKind,
  SesTenantStatusEvent,
  SnsMessage,
} from "@repo/core";
import { SesRegion, SesTenantName } from "@repo/domain";
import type { SesTenantStatus, SesTenantStatusOrigin } from "@repo/domain";
import {
  DateTime,
  Duration,
  Effect,
  Layer,
  Option,
  Result,
  Schema,
  Stream,
} from "effect";
import type { Deferred, Exit } from "effect";
import { Base64 } from "effect/encoding";
import { FetchHttpClient, HttpClient, HttpClientResponse } from "effect/http";

import { singleFlight } from "./provider-http.ts";

const HTTPS_PORT = 443;

const REQUEST_TIMEOUT = Duration.seconds(10);

const MAX_CERTIFICATE_BYTES = 16 * 1024;

const MAX_CACHED_CERTIFICATES = 32;

const UTF8_ENCODER = new TextEncoder();

const UTF8_DECODER = new TextDecoder("utf-8");

// WARNING: only SNS's own host in a Region, such as `sns.us-gov-west-1`; any looser rule lets an S3 bucket's host through, such as `sns.s3.amazonaws.com` (the bucket `sns`), and its owner sign their own messages.
const SNS_HOST = /^sns\.[a-z]{2}(?:-gov)?-[a-z]+-\d+\.amazonaws\.com$/u;

const SNS_CERT_PATH = /^\/SimpleNotificationService-[0-9a-f]+\.pem$/iu;

const EnvelopeSchema = Schema.Struct({
  Type: Schema.Literals([
    "Notification",
    "SubscriptionConfirmation",
    "UnsubscribeConfirmation",
  ]),
  MessageId: Schema.String,
  TopicArn: Schema.String,
  Subject: Schema.optionalKey(Schema.String),
  Message: Schema.String,
  Timestamp: Schema.String,
  SignatureVersion: Schema.Literals(["1", "2"]),
  Signature: Schema.String,
  SigningCertURL: Schema.String,
  SubscribeURL: Schema.optionalKey(Schema.String),
  Token: Schema.optionalKey(Schema.String),
});

type Envelope = typeof EnvelopeSchema.Type;

const decodeEnvelope = Schema.decodeUnknownOption(
  Schema.fromJsonString(EnvelopeSchema)
);

// WARNING: SNS signs these fields in this order, each as its name and value on lines of their own, leaving out any the message hasn't; any other order fails every signature.
const SIGNED_FIELDS = {
  Notification: [
    "Message",
    "MessageId",
    "Subject",
    "Timestamp",
    "TopicArn",
    "Type",
  ],
  SubscriptionConfirmation: [
    "Message",
    "MessageId",
    "SubscribeURL",
    "Timestamp",
    "Token",
    "TopicArn",
    "Type",
  ],
  UnsubscribeConfirmation: [
    "Message",
    "MessageId",
    "SubscribeURL",
    "Timestamp",
    "Token",
    "TopicArn",
    "Type",
  ],
} as const satisfies Record<Envelope["Type"], readonly (keyof Envelope)[]>;

const stringToSign = (envelope: Envelope) =>
  SIGNED_FIELDS[envelope.Type]
    .flatMap((key) => {
      const value = envelope[key];

      return value === undefined ? [] : [`${key}\n${value}\n`];
    })
    .join("");

const SesRecipient = Schema.Struct({
  emailAddress: Schema.optionalKey(Schema.String),
});

// WARNING: SES writes `notificationType` for an identity's notifications and `eventType` for a configuration set's; the rest of the two is the same.
const SesEvent = Schema.Struct({
  bounce: Schema.optionalKey(
    Schema.Struct({
      bouncedRecipients: Schema.optionalKey(Schema.Array(SesRecipient)),
      bounceType: Schema.String,
    })
  ),
  complaint: Schema.optionalKey(
    Schema.Struct({
      complainedRecipients: Schema.optionalKey(Schema.Array(SesRecipient)),
    })
  ),
  eventType: Schema.optionalKey(Schema.String),
  mail: Schema.Struct({ messageId: Schema.String }),
  notificationType: Schema.optionalKey(Schema.String),
});

const decodeSesEvent = Schema.decodeUnknownOption(
  Schema.fromJsonString(SesEvent)
);

const feedbackKind = (event: typeof SesEvent.Type) => {
  const type = event.notificationType ?? event.eventType;

  if (type === "Complaint") {
    return Option.some<SesFeedbackKind>("complaint");
  }

  if (type === "Bounce" && event.bounce !== undefined) {
    return Option.some<SesFeedbackKind>(
      event.bounce.bounceType === "Permanent" ? "hard-bounce" : "soft-bounce"
    );
  }

  return Option.none<SesFeedbackKind>();
};

const extractSesRecipients = (
  event: typeof SesEvent.Type,
  kind: SesFeedbackKind
) => {
  const rawList =
    kind === "complaint"
      ? (event.complaint?.complainedRecipients ?? [])
      : (event.bounce?.bouncedRecipients ?? []);

  const seen = new Set<string>();
  const recipients: string[] = [];

  for (const entry of rawList) {
    const trimmed = entry.emailAddress?.trim() ?? "";

    if (trimmed === "") {
      continue;
    }

    const lowered = trimmed.toLowerCase();

    if (!seen.has(lowered)) {
      seen.add(lowered);
      recipients.push(trimmed);
    }
  }

  return recipients;
};

const EMPTY_FEEDBACK_ITEMS: readonly SesFeedback[] = [];

const MAX_TENANT_CAUSE_LENGTH = 500;

const EPOCH_MS_THRESHOLD = 1_000_000_000_000;

const AWS_ACCOUNT_ID_PATTERN = /^\d{12}$/u;

const isSesTenantName = Schema.is(SesTenantName);

const isSesRegion = Schema.is(SesRegion);

const normalizeAwsRegion = (raw: string | undefined) => {
  if (raw === undefined) {
    return null;
  }

  const trimmed = raw.trim();

  return isSesRegion(trimmed) ? trimmed : null;
};

const EventBridgeTimestamp = Schema.Union([Schema.Number, Schema.String]);

const EventBridgeSesDetail = Schema.Struct({
  data: Schema.optionalKey(
    Schema.Struct({
      origin: Schema.optionalKey(Schema.String),
      record: Schema.optionalKey(
        Schema.Struct({
          cause: Schema.optionalKey(Schema.String),
          lastUpdatedTimestamp: Schema.optionalKey(EventBridgeTimestamp),
          status: Schema.optionalKey(Schema.String),
        })
      ),
      SendingStatusAggregate: Schema.optionalKey(Schema.String),
    })
  ),
  SendingStatusAggregate: Schema.optionalKey(Schema.String),
  tenantName: Schema.optionalKey(Schema.String),
  TenantName: Schema.optionalKey(Schema.String),
  version: Schema.optionalKey(Schema.String),
});

const EventBridgeSesMessage = Schema.Struct({
  detail: Schema.optionalKey(EventBridgeSesDetail),
  "detail-type": Schema.optionalKey(Schema.String),
  region: Schema.optionalKey(Schema.String),
  resources: Schema.optionalKey(Schema.Array(Schema.String)),
  source: Schema.String,
  time: Schema.optionalKey(Schema.String),
});

const decodeEventBridgeSesMessage = Schema.decodeUnknownOption(
  Schema.fromJsonString(EventBridgeSesMessage)
);

const extractTenantFromArn = (arn: string) => {
  const parts = arn.split(":");

  if (parts.length !== 6) {
    return null;
  }

  const [prefix, partition, service, rawRegion, account, resource] = parts;

  if (
    prefix !== "arn" ||
    (partition !== "aws" && partition !== "aws-us-gov") ||
    service !== "ses" ||
    !AWS_ACCOUNT_ID_PATTERN.test(account ?? "") ||
    resource === undefined ||
    !resource.startsWith("tenant/")
  ) {
    return null;
  }

  const candidate = resource.split("/")[1] ?? "";

  if (!isSesTenantName(candidate)) {
    return null;
  }

  return {
    region: normalizeAwsRegion(rawRegion),
    tenantName: candidate,
  };
};

const parseEventBridgeStatus = (
  detailType: string | undefined,
  detail: typeof EventBridgeSesDetail.Type | undefined
) => {
  const aggregate =
    detail?.SendingStatusAggregate ?? detail?.data?.SendingStatusAggregate;

  if (
    aggregate === "ENABLED" ||
    aggregate === "REINSTATED" ||
    aggregate === "DISABLED"
  ) {
    return aggregate satisfies SesTenantStatus;
  }

  if (detailType === "Sending Status Disabled") {
    return "DISABLED" as const satisfies SesTenantStatus;
  }

  if (detailType === "Sending Status Enabled") {
    const recordStatus = detail?.data?.record?.status;

    if (recordStatus === "REINSTATED" || recordStatus === "ENABLED") {
      return recordStatus satisfies SesTenantStatus;
    }

    return "ENABLED" as const satisfies SesTenantStatus;
  }

  return null;
};

const parseEventBridgeOrigin = (raw: string | undefined) => {
  if (raw === "CUSTOMER_MANAGED" || raw === "AWS_SES") {
    return raw satisfies SesTenantStatusOrigin;
  }

  return null;
};

const parseEventBridgeCause = (raw: string | undefined) => {
  if (raw === undefined) {
    return null;
  }

  const cleaned = raw.replaceAll("\0", "").trim();

  if (cleaned === "") {
    return null;
  }

  return cleaned.slice(0, MAX_TENANT_CAUSE_LENGTH);
};

const isNumber = Schema.is(Schema.Number);

const isString = Schema.is(Schema.String);

const parseEventBridgeTimestamp = (
  raw: number | string | undefined,
  fallbackIso: string | undefined,
  envelopeTimestamp: DateTime.Utc
) => {
  if (isNumber(raw) && Number.isFinite(raw) && raw > 0) {
    const ms = raw < EPOCH_MS_THRESHOLD ? Math.round(raw * 1000) : raw;
    const parsed = DateTime.make(ms);

    if (Option.isSome(parsed)) {
      return DateTime.toUtc(parsed.value);
    }
  } else if (isString(raw)) {
    const parsed = DateTime.make(raw);

    if (Option.isSome(parsed)) {
      return DateTime.toUtc(parsed.value);
    }
  }

  if (fallbackIso !== undefined) {
    const parsed = DateTime.make(fallbackIso);

    if (Option.isSome(parsed)) {
      return DateTime.toUtc(parsed.value);
    }
  }

  return envelopeTimestamp;
};

const extractEventBridgeTenant = (event: typeof EventBridgeSesMessage.Type) => {
  const eventRegion = normalizeAwsRegion(event.region);

  for (const arn of event.resources ?? []) {
    const extracted = extractTenantFromArn(arn);

    if (extracted !== null) {
      return {
        region: extracted.region ?? eventRegion,
        tenantName: extracted.tenantName,
      };
    }
  }

  const fallbackTenant = event.detail?.tenantName ?? event.detail?.TenantName;

  if (fallbackTenant !== undefined) {
    const trimmed = fallbackTenant.trim();

    if (isSesTenantName(trimmed)) {
      return {
        region: eventRegion,
        tenantName: trimmed,
      };
    }
  }

  return null;
};

const tenantStatusEventOf = (
  message: string,
  envelopeTimestamp: DateTime.Utc
) =>
  decodeEventBridgeSesMessage(message).pipe(
    Option.flatMap((event) => {
      if (event.source !== "aws.ses") {
        return Option.none<SesTenantStatusEvent>();
      }

      const status = parseEventBridgeStatus(event["detail-type"], event.detail);

      if (status === null) {
        return Option.none<SesTenantStatusEvent>();
      }

      const tenant = extractEventBridgeTenant(event);

      if (tenant === null) {
        return Option.none<SesTenantStatusEvent>();
      }

      return Option.some({
        cause: parseEventBridgeCause(event.detail?.data?.record?.cause),
        origin: parseEventBridgeOrigin(event.detail?.data?.origin),
        region: tenant.region,
        status,
        tenantName: tenant.tenantName,
        updatedAt: parseEventBridgeTimestamp(
          event.detail?.data?.record?.lastUpdatedTimestamp,
          event.time,
          envelopeTimestamp
        ),
      } satisfies SesTenantStatusEvent);
    })
  );

const feedbackItemsOf = (message: string) =>
  decodeSesEvent(message).pipe(
    Option.flatMap((event) =>
      feedbackKind(event).pipe(
        Option.map((kind) => {
          const recipients = extractSesRecipients(event, kind);

          if (recipients.length === 0) {
            return [
              { kind, providerMessageId: event.mail.messageId },
            ] satisfies readonly SesFeedback[];
          }

          return recipients.map(
            (expectedRecipient) =>
              ({
                expectedRecipient,
                kind,
                providerMessageId: event.mail.messageId,
              }) satisfies SesFeedback
          );
        })
      )
    ),
    Option.getOrElse(() => EMPTY_FEEDBACK_ITEMS)
  );

const snsUrl = (text: string) => {
  const url = URL.parse(text);

  if (
    url === null ||
    url.protocol !== "https:" ||
    url.port !== "" ||
    url.username !== "" ||
    url.password !== "" ||
    !SNS_HOST.test(url.hostname)
  ) {
    return Option.none<URL>();
  }

  return Option.some(url);
};

const snsCertUrl = (text: string) =>
  snsUrl(text).pipe(
    Option.filter(
      (url) =>
        SNS_CERT_PATH.test(url.pathname) && url.search === "" && url.hash === ""
    )
  );

const invalid = (detail: string) => new InvalidSnsMessage({ detail });

interface Tlv {
  readonly tag: number;
  readonly start: number;
  readonly contentStart: number;
  readonly end: number;
}

const MAX_LENGTH_BYTES = 4;

const LONG_FORM = 0x80;

const BYTE_VALUES = 0x1_00;

// WARNING: reads only as much DER as finding the public key needs; any malformed length or overrun is `None`, never a throw.
const readTlv = (bytes: Uint8Array, start: number, limit: number) => {
  const tag = bytes[start];
  const first = bytes[start + 1];

  if (tag === undefined || first === undefined) {
    return Option.none<Tlv>();
  }

  let length = first;
  let contentStart = start + 2;

  if (first >= LONG_FORM) {
    const count = first - LONG_FORM;
    const lengthBytes = bytes.subarray(contentStart, contentStart + count);

    if (count === 0 || count > MAX_LENGTH_BYTES || lengthBytes.length < count) {
      return Option.none<Tlv>();
    }

    length = 0;

    for (const byte of lengthBytes) {
      length = length * BYTE_VALUES + byte;
    }

    contentStart += count;
  }

  const end = contentStart + length;

  return end > limit
    ? Option.none<Tlv>()
    : Option.some<Tlv>({ contentStart, end, start, tag });
};

const SEQUENCE = 0x30;

const EXPLICIT_VERSION = 0xa0;

const KEY_FIELD = 5;

/**
 * The DER `SubjectPublicKeyInfo` of an X.509 certificate: the seventh field
 * of its `TBSCertificate` (the sixth when it has no version), or `None`
 * when the bytes aren't one. The
 * certificate's own signature isn't checked: it's trusted because it came
 * over HTTPS from SNS's host.
 */
export const publicKeyOfCertificate = (certificate: Uint8Array) =>
  Option.gen(function* publicKey() {
    const outer = yield* readTlv(certificate, 0, certificate.length);
    const tbs = yield* readTlv(certificate, outer.contentStart, outer.end);

    if (outer.tag !== SEQUENCE || tbs.tag !== SEQUENCE) {
      return yield* Option.none();
    }

    const fields: Tlv[] = [];
    let at = tbs.contentStart;

    while (at < tbs.end) {
      const field = yield* readTlv(certificate, at, tbs.end);

      fields.push(field);
      at = field.end;
    }

    const versioned = fields[0]?.tag === EXPLICIT_VERSION ? 1 : 0;
    const key = yield* Option.fromUndefinedOr(fields[KEY_FIELD + versioned]);

    if (key.tag !== SEQUENCE) {
      return yield* Option.none();
    }

    return certificate.slice(key.start, key.end);
  });

const PEM_BODY =
  /-----BEGIN CERTIFICATE-----(?<body>[\s\S]+?)-----END CERTIFICATE-----/u;

const WHITESPACE = /\s+/gu;

const derOfPem = (pem: string) => {
  const body = PEM_BODY.exec(pem)?.groups?.body;

  if (body === undefined) {
    return Option.none<Uint8Array>();
  }

  return Result.getSuccess(Base64.decode(body.replaceAll(WHITESPACE, "")));
};

const emptyBodyAccumulator = () => {
  const chunks: Uint8Array[] = [];

  return { chunks, totalBytes: 0 };
};

const concatChunks = (chunks: readonly Uint8Array[], totalBytes: number) => {
  const combined = new Uint8Array(totalBytes);
  let offset = 0;

  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.length;
  }

  return combined;
};

const boundedText = (
  response: HttpClientResponse.HttpClientResponse,
  limit: number
) =>
  response.stream.pipe(
    Stream.runFoldEffect(emptyBodyAccumulator, (state, chunk) => {
      const nextTotal = state.totalBytes + chunk.length;

      if (nextTotal > limit) {
        return Effect.fail(
          new SnsUnreachable({
            detail: `SNS's answer was over ${limit} bytes.`,
          })
        );
      }

      state.chunks.push(chunk);

      return Effect.succeed({
        chunks: state.chunks,
        totalBytes: nextTotal,
      });
    }),
    Effect.mapError((failure) =>
      failure._tag === "HttpClientError"
        ? new SnsUnreachable({
            detail: `SNS's answer was cut off: ${failure.message}`,
          })
        : failure
    ),
    Effect.map(({ chunks, totalBytes }) =>
      UTF8_DECODER.decode(concatChunks(chunks, totalBytes))
    )
  );

const lruGet = <V>(cache: Map<string, V>, key: string) => {
  const value = cache.get(key);

  if (value !== undefined) {
    cache.delete(key);
    cache.set(key, value);
  }

  return value;
};

const lruSet = <V>(
  cache: Map<string, V>,
  key: string,
  value: V,
  maxEntries: number
) => {
  if (cache.has(key)) {
    cache.delete(key);
  } else if (cache.size >= maxEntries) {
    const oldest = cache.keys().next().value;

    if (oldest !== undefined) {
      cache.delete(oldest);
    }
  }

  cache.set(key, value);
};

const messageOf = (envelope: Envelope) =>
  Effect.gen(function* message() {
    const timestamp = yield* DateTime.make(envelope.Timestamp).pipe(
      Effect.fromOption,
      Effect.mapError(() =>
        invalid(`The timestamp isn't a time: ${envelope.Timestamp}`)
      )
    );

    const base = {
      id: envelope.MessageId,
      timestamp: DateTime.toUtc(timestamp),
    };

    if (envelope.Type === "Notification") {
      const tenantStatusEvent = tenantStatusEventOf(
        envelope.Message,
        base.timestamp
      );

      if (Option.isSome(tenantStatusEvent)) {
        return {
          ...base,
          feedback: Option.none(),
          tenantStatusEvent,
          type: envelope.Type,
        } satisfies SnsMessage;
      }

      const feedbackItems = feedbackItemsOf(envelope.Message);
      const [firstFeedback] = feedbackItems;

      if (feedbackItems.length > 0) {
        return {
          ...base,
          feedback: Option.fromUndefinedOr(firstFeedback),
          feedbackItems,
          type: envelope.Type,
        } satisfies SnsMessage;
      }

      return {
        ...base,
        feedback: Option.none(),
        type: envelope.Type,
      } satisfies SnsMessage;
    }

    if (envelope.Type === "UnsubscribeConfirmation") {
      return { ...base, type: envelope.Type } satisfies SnsMessage;
    }

    if (envelope.SubscribeURL === undefined) {
      return yield* invalid(
        "The subscription confirmation has no SubscribeURL."
      );
    }

    return {
      ...base,
      subscribeUrl: envelope.SubscribeURL,
      type: envelope.Type,
    } satisfies SnsMessage;
  });

/**
 * Reads SNS messages from an SES connection's topic. The signing
 * certificate and subscription URLs must be HTTPS on `sns.<region>.amazonaws.com`.
 * Each is fetched only after the outbound guard has checked the host, with
 * `FetchHttpClient.RequestInit` set to `{ redirect: "manual" }` so fetch
 * doesn't follow redirects; concurrent cold fetches are deduplicated via
 * single-flight and imported `CryptoKey`s are LRU-cached per `(certUrl, version)`.
 */
export const sesNotificationsLayer = Layer.effect(
  SesNotifications,
  Effect.gen(function* sesNotifications() {
    const http = yield* HttpClient.HttpClient;
    const guard = yield* OutboundGuard;
    const certificates = new Map<string, Uint8Array>();

    const inFlightCertificates = new Map<
      string,
      Deferred.Deferred<
        Exit.Exit<Uint8Array, InvalidSnsMessage | SnsUnreachable>
      >
    >();

    const verificationKeys = new Map<string, webcrypto.CryptoKey>();

    const inFlightKeys = new Map<
      string,
      Deferred.Deferred<
        Exit.Exit<webcrypto.CryptoKey, InvalidSnsMessage | SnsUnreachable>
      >
    >();

    const get = (url: URL) =>
      Effect.gen(function* getFromSns() {
        yield* guard.check(url.hostname, HTTPS_PORT).pipe(
          Effect.mapError(
            (error) =>
              new SnsUnreachable({
                detail: `${url.hostname} can't be reached: ${error._tag}.`,
              })
          )
        );

        const response = yield* http.get(url.href).pipe(
          Effect.provideService(FetchHttpClient.RequestInit, {
            redirect: "manual",
          }),
          Effect.flatMap((res) => {
            if (res.status >= 200 && res.status < 300) {
              return Effect.succeed(res);
            }

            return res.stream.pipe(
              Stream.take(1),
              Stream.runDrain,
              Effect.ignore,
              Effect.andThen(HttpClientResponse.filterStatusOk(res))
            );
          }),
          Effect.mapError(
            (error) =>
              new SnsUnreachable({
                detail: `SNS didn't answer: ${error.message}`,
              })
          )
        );

        return yield* boundedText(response, MAX_CERTIFICATE_BYTES);
      }).pipe(
        Effect.timeout(REQUEST_TIMEOUT),
        Effect.catchTag("TimeoutError", () =>
          Effect.fail(
            new SnsUnreachable({
              detail: `SNS didn't answer within ${Duration.format(REQUEST_TIMEOUT)}.`,
            })
          )
        )
      );

    const publicKeyAt = (url: URL) =>
      Effect.gen(function* publicKey() {
        const cached = lruGet(certificates, url.href);

        if (cached !== undefined) {
          return cached;
        }

        return yield* singleFlight(
          inFlightCertificates,
          url.href,
          Effect.gen(function* fetchAndParseCertificate() {
            const rechecked = lruGet(certificates, url.href);

            if (rechecked !== undefined) {
              return rechecked;
            }

            const pem = yield* get(url);

            const spki = yield* derOfPem(pem).pipe(
              Option.flatMap(publicKeyOfCertificate),
              Effect.fromOption,
              Effect.mapError(() =>
                invalid("SNS's signing certificate couldn't be read.")
              )
            );

            lruSet(certificates, url.href, spki, MAX_CACHED_CERTIFICATES);

            return spki;
          })
        );
      });

    const verificationKeyAt = (
      certUrl: URL,
      version: Envelope["SignatureVersion"]
    ) =>
      Effect.gen(function* verificationKey() {
        const cacheKey = `${certUrl.href}:${version}`;
        const cached = lruGet(verificationKeys, cacheKey);

        if (cached !== undefined) {
          return cached;
        }

        return yield* singleFlight(
          inFlightKeys,
          cacheKey,
          Effect.gen(function* loadAndImportKey() {
            const rechecked = lruGet(verificationKeys, cacheKey);

            if (rechecked !== undefined) {
              return rechecked;
            }

            const spki = yield* publicKeyAt(certUrl);

            const key = yield* Effect.tryPromise({
              catch: () =>
                invalid("SNS's signing certificate doesn't hold an RSA key."),
              try: () =>
                crypto.subtle.importKey(
                  "spki",
                  new Uint8Array(spki),
                  {
                    hash: version === "1" ? "SHA-1" : "SHA-256",
                    name: "RSASSA-PKCS1-v1_5",
                  },
                  false,
                  ["verify"]
                ),
            });

            lruSet(verificationKeys, cacheKey, key, MAX_CACHED_CERTIFICATES);

            return key;
          })
        );
      });

    const verify = (envelope: Envelope) =>
      Effect.gen(function* verifySignature() {
        const certUrl = yield* snsCertUrl(envelope.SigningCertURL).pipe(
          Effect.fromOption,
          Effect.mapError(() =>
            invalid(
              "The signing certificate URL isn't a valid SNS certificate."
            )
          )
        );

        const signature = yield* Result.getSuccess(
          Base64.decode(envelope.Signature)
        ).pipe(
          Effect.fromOption,
          Effect.mapError(() => invalid("The signature isn't base64."))
        );

        const key = yield* verificationKeyAt(
          certUrl,
          envelope.SignatureVersion
        );

        const verified = yield* Effect.tryPromise({
          catch: (error) =>
            invalid(
              `The signature couldn't be checked: ${error instanceof Error ? error.message : String(error)}`
            ),
          try: () =>
            crypto.subtle.verify(
              "RSASSA-PKCS1-v1_5",
              key,
              new Uint8Array(signature),
              UTF8_ENCODER.encode(stringToSign(envelope))
            ),
        });

        if (!verified) {
          return yield* invalid("The signature doesn't match the message.");
        }
      });

    return {
      confirmSubscription: (subscribeUrl) =>
        Effect.gen(function* confirmSubscription() {
          const url = yield* snsUrl(subscribeUrl).pipe(
            Effect.fromOption,
            Effect.mapError(() =>
              invalid("The subscription URL isn't an SNS endpoint.")
            )
          );

          yield* get(url);
        }),

      read: (body) =>
        Effect.gen(function* read() {
          const envelope = yield* decodeEnvelope(body).pipe(
            Effect.fromOption,
            Effect.mapError(() => invalid("The body isn't an SNS message."))
          );

          yield* verify(envelope);

          return yield* messageOf(envelope);
        }),
    };
  })
);
