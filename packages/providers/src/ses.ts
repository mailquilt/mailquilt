import { createHash, createHmac } from "node:crypto";

import {
  ProviderSuppressionSyncError,
  SendDeferred,
  SesProvider,
  SesSetupConfig,
} from "@repo/core";
import type {
  HostedAwsCredentials,
  OutgoingEmail,
  SesAccountHealthSnapshot,
  SesSettings,
  SesSuppressedDestination,
  SesSuppressedDestinationsPage,
  SesSuppressionReason,
  SesTenantHealthSnapshot,
} from "@repo/core";
import type {
  Sender,
  SesAccountInspection,
  SesCreatedIdentity,
  SesDiscoveredIdentity,
  SesTenantStatus,
  SesTenantStatusOrigin,
} from "@repo/domain";
import {
  awsRoleArnAccountId,
  DkimSelector,
  DomainName,
  SendFailed,
  SesTenantName,
} from "@repo/domain";
import {
  Clock,
  DateTime,
  Duration,
  Effect,
  Layer,
  Option,
  Redacted,
  Schema,
} from "effect";
import type { Deferred, Exit } from "effect";
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";
import type { HttpClientResponse } from "effect/http";
import MailComposer from "nodemailer/lib/mail-composer";
import {
  encodeWord,
  isPlainText,
  quoteString,
} from "nodemailer/lib/mime-funcs";

import { formatFailureDetail } from "./failure-detail.ts";
import {
  boundedBodyText,
  classifySuppressionSyncStatus,
  drainResponse,
  makeCachedHostCheck,
  singleFlight,
  toSuppressionSyncHostError,
} from "./provider-http.ts";
import { unanswered } from "./unanswered.ts";

const REQUEST_TIMEOUT = Duration.seconds(30);

const SEND_PATH = "/v2/email/outbound-emails";

const ACCOUNT_PATH = "/v2/email/account";

const IDENTITIES_PATH = "/v2/email/email-identities";

const SUPPRESSION_ADDRESSES_PATH = "/v2/email/suppression/addresses";

const TENANTS_GET_PATH = "/v2/email/tenants/get";

const REPUTATION_ENTITIES_PATH = "/v2/email/reputation/entities/RESOURCE";

const MAX_TENANT_CAUSE_LENGTH = 500;

const EPOCH_MS_THRESHOLD = 1_000_000_000_000;

const isSesTenantName = Schema.is(SesTenantName);

const validTenantNameOf = (raw: string | null | undefined) => {
  if (raw === undefined || raw === null) {
    return null;
  }

  const trimmed = raw.trim();

  return isSesTenantName(trimmed) ? trimmed : null;
};

const MAX_INSPECTED_IDENTITIES = 10;

const SES_HTTPS_PORT = 443;

const SES_LIST_MAX_RESPONSE_BYTES = 128 * 1024;

// oxlint-disable-next-line unicorn/text-encoding-identifier-case -- SES's API documents its charset as `UTF-8`.
const CHARSET = "UTF-8";

const ENCODED_WORD_LENGTH = 52;

const NEEDS_QUOTES = /[()<>@,;:\\".[\]]/u;

const LINE_BREAK = /[\r\n]/u;

const LINE_BREAKS = /[\r\n]+/gu;

const endpoint = (settings: SesSettings) =>
  `https://email.${settings.account.region}.amazonaws.com`;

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

interface Content {
  readonly Charset: string;
  readonly Data: string;
}

const content = (data: string) =>
  ({ Charset: CHARSET, Data: data }) satisfies Content;

interface SendEmailDestination {
  BccAddresses?: readonly string[];
  CcAddresses?: readonly string[];
  readonly ToAddresses: readonly string[];
}

interface SendSimpleEmailRequest {
  ConfigurationSetName?: string;
  readonly Content: {
    readonly Simple: {
      readonly Body: { Html?: Content; Text?: Content };
      readonly Headers: readonly {
        readonly Name: string;
        readonly Value: string;
      }[];
      readonly Subject: Content;
    };
  };
  readonly Destination: SendEmailDestination;
  readonly FromEmailAddress: string;
  ReplyToAddresses?: readonly string[];
  TenantName?: string;
}

interface SendRawEmailRequest {
  ConfigurationSetName?: string;
  readonly Content: {
    readonly Raw: {
      readonly Data: string;
    };
  };
  readonly Destination: SendEmailDestination;
  readonly FromEmailAddress: string;
  TenantName?: string;
}

const buildDestination = (email: OutgoingEmail) => {
  const destination: SendEmailDestination = { ToAddresses: [email.to] };

  if (email.cc !== undefined && email.cc.length > 0) {
    destination.CcAddresses = [...email.cc];
  }

  if (email.bcc !== undefined && email.bcc.length > 0) {
    destination.BccAddresses = [...email.bcc];
  }

  return destination;
};

const sendSimpleEmailRequest = (
  email: OutgoingEmail,
  configurationSetName?: string | null,
  tenantName?: string | null
) => {
  const request: SendSimpleEmailRequest = {
    Content: {
      Simple: {
        Body: {},
        Headers: Object.entries(email.headers ?? {}).map(([Name, Value]) => ({
          Name,
          Value,
        })),
        Subject: content(email.subject.replaceAll(LINE_BREAKS, "")),
      },
    },
    Destination: buildDestination(email),
    FromEmailAddress: mailbox(email.from),
  };

  if (
    configurationSetName !== undefined &&
    configurationSetName !== null &&
    configurationSetName !== ""
  ) {
    request.ConfigurationSetName = configurationSetName;
  }

  const validTenant = validTenantNameOf(tenantName);

  if (validTenant !== null) {
    request.TenantName = validTenant;
  }

  if (email.html !== undefined) {
    request.Content.Simple.Body.Html = content(email.html);
  }

  if (email.text !== undefined) {
    request.Content.Simple.Body.Text = content(email.text);
  }

  if (email.replyTo !== undefined) {
    request.ReplyToAddresses = [email.replyTo];
  }

  return JSON.stringify(request);
};

const buildRawMimeBase64 = (email: OutgoingEmail) =>
  Effect.tryPromise({
    catch: () =>
      new SendFailed({
        detail: "Mailquilt could not encode the email MIME payload for SES.",
        reason: "failed",
      }),
    try: () => {
      // WARNING: intentionally omit `bcc` from raw MIME so Bcc addresses are never written into headers; SESv2 routes them via `Destination.BccAddresses`.
      const attachments = (email.attachments ?? []).map((attachment) => {
        if (attachment.disposition === "inline") {
          return {
            cid: attachment.contentId ?? attachment.filename,
            content: attachment.contentBase64,
            contentDisposition: attachment.disposition,
            contentType: attachment.contentType,
            encoding: "base64",
            filename: attachment.filename,
          };
        }

        return {
          content: attachment.contentBase64,
          contentDisposition: attachment.disposition,
          contentType: attachment.contentType,
          encoding: "base64",
          filename: attachment.filename,
        };
      });

      const options: NonNullable<
        ConstructorParameters<typeof MailComposer>[0]
      > = {
        attachments,
        disableFileAccess: true,
        disableUrlAccess: true,
        from:
          email.from.name === null || email.from.name === ""
            ? email.from.email
            : { address: email.from.email, name: email.from.name },
        subject: email.subject.replaceAll(LINE_BREAKS, ""),
        to: email.to,
      };

      if (email.cc !== undefined && email.cc.length > 0) {
        options.cc = [...email.cc];
      }

      if (
        email.headers !== undefined &&
        Object.keys(email.headers).length > 0
      ) {
        options.headers = { ...email.headers };
      }

      if (email.html !== undefined) {
        options.html = email.html;
      }

      if (email.replyTo !== undefined) {
        options.replyTo = email.replyTo;
      }

      if (email.text !== undefined) {
        options.text = email.text;
      }

      const composer = new MailComposer(options);

      return composer.compile().build();
    },
  }).pipe(Effect.map((buffer) => buffer.toString("base64")));

const sendEmailRequest = (
  email: OutgoingEmail,
  configurationSetName?: string | null,
  tenantName?: string | null
) => {
  if (email.attachments === undefined || email.attachments.length === 0) {
    return Effect.succeed(
      sendSimpleEmailRequest(email, configurationSetName, tenantName)
    );
  }

  return buildRawMimeBase64(email).pipe(
    Effect.map((rawData) => {
      const request: SendRawEmailRequest = {
        Content: {
          Raw: {
            Data: rawData,
          },
        },
        Destination: buildDestination(email),
        FromEmailAddress: email.from.email,
      };

      if (
        configurationSetName !== undefined &&
        configurationSetName !== null &&
        configurationSetName !== ""
      ) {
        request.ConfigurationSetName = configurationSetName;
      }

      const validTenant = validTenantNameOf(tenantName);

      if (validTenant !== null) {
        request.TenantName = validTenant;
      }

      return JSON.stringify(request);
    })
  );
};

const Sent = Schema.Struct({ MessageId: Schema.String });

const Account = Schema.Struct({
  EnforcementStatus: Schema.optionalKey(Schema.String),
  ProductionAccessEnabled: Schema.optionalKey(Schema.Boolean),
  SendQuota: Schema.optionalKey(
    Schema.Struct({
      Max24HourSend: Schema.optionalKey(Schema.Number),
      MaxSendRate: Schema.optionalKey(Schema.Number),
      SentLast24Hours: Schema.optionalKey(Schema.Number),
    })
  ),
  SendingEnabled: Schema.optionalKey(Schema.Boolean),
});

const parseEnforcementStatus = (raw: string | undefined) => {
  if (raw === "HEALTHY" || raw === "PROBATION" || raw === "SHUTDOWN") {
    return raw;
  }

  return null;
};

const IdentityListResponse = Schema.Struct({
  EmailIdentities: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        IdentityName: Schema.String,
        IdentityType: Schema.optionalKey(Schema.String),
        SendingEnabled: Schema.optionalKey(Schema.Boolean),
      })
    )
  ),
});

const IdentityDetailResponse = Schema.Struct({
  DkimAttributes: Schema.optionalKey(
    Schema.Struct({
      Status: Schema.optionalKey(Schema.String),
      Tokens: Schema.optionalKey(Schema.Array(Schema.String)),
    })
  ),
  IdentityType: Schema.optionalKey(Schema.String),
  MailFromAttributes: Schema.optionalKey(
    Schema.Struct({
      MailFromDomain: Schema.optionalKey(Schema.String),
      MailFromDomainStatus: Schema.optionalKey(Schema.String),
    })
  ),
  VerifiedForSendingStatus: Schema.optionalKey(Schema.Boolean),
});

const CreatedIdentityResponse = Schema.Struct({
  DkimAttributes: Schema.optionalKey(
    Schema.Struct({
      Tokens: Schema.optionalKey(Schema.Array(Schema.String)),
    })
  ),
});

const AwsTimestamp = Schema.Union([Schema.Number, Schema.String]);

const isNumber = Schema.is(Schema.Number);

const parseAwsTimestamp = (raw: number | string | undefined) => {
  if (raw === undefined) {
    return null;
  }

  if (isNumber(raw)) {
    if (!Number.isFinite(raw) || raw <= 0) {
      return null;
    }

    const ms = raw < EPOCH_MS_THRESHOLD ? Math.round(raw * 1000) : raw;

    return Option.getOrNull(DateTime.make(ms));
  }

  return Option.getOrNull(DateTime.make(raw));
};

const parseTenantStatus = (raw: string | undefined) => {
  if (raw === "ENABLED" || raw === "REINSTATED" || raw === "DISABLED") {
    return raw satisfies SesTenantStatus;
  }

  return null;
};

const sanitizeTenantCause = (raw: string | undefined) => {
  if (raw === undefined) {
    return null;
  }

  const cleaned = raw.replaceAll("\0", "").trim();

  if (cleaned === "") {
    return null;
  }

  return cleaned.slice(0, MAX_TENANT_CAUSE_LENGTH);
};

const SuppressedDestinationSummarySchema = Schema.Struct({
  EmailAddress: Schema.String,
  LastUpdateTime: Schema.optionalKey(AwsTimestamp),
  Reason: Schema.String,
});

const ListSuppressedDestinationsResponse = Schema.Struct({
  NextToken: Schema.optionalKey(Schema.String),
  SuppressedDestinationSummaries: Schema.optionalKey(
    Schema.Array(SuppressedDestinationSummarySchema)
  ),
});

const ManagedStatusRecordSchema = Schema.Struct({
  Cause: Schema.optionalKey(Schema.String),
  LastUpdatedTimestamp: Schema.optionalKey(AwsTimestamp),
  Status: Schema.optionalKey(Schema.String),
});

const GetTenantResponse = Schema.Struct({
  Tenant: Schema.optionalKey(
    Schema.Struct({
      SendingStatus: Schema.optionalKey(Schema.String),
      TenantArn: Schema.optionalKey(Schema.String),
      TenantName: Schema.optionalKey(Schema.String),
    })
  ),
});

const GetReputationEntityResponse = Schema.Struct({
  ReputationEntity: Schema.optionalKey(
    Schema.Struct({
      AwsSesManagedStatus: Schema.optionalKey(ManagedStatusRecordSchema),
      CustomerManagedStatus: Schema.optionalKey(ManagedStatusRecordSchema),
      SendingStatusAggregate: Schema.optionalKey(Schema.String),
    })
  ),
});

// WARNING: SES words some errors as `message` and some as `Message`; neither ever quotes the access key, so either can be shown to the member.
const ErrorBody = Schema.Struct({
  __type: Schema.optionalKey(Schema.String),
  message: Schema.optionalKey(Schema.String),
  Message: Schema.optionalKey(Schema.String),
});

const decodeBoundedJson = <A>(
  response: HttpClientResponse.HttpClientResponse,
  decoder: (input: string) => Effect.Effect<A, unknown>,
  maxBytes?: number
) => boundedBodyText(response, "SES", maxBytes).pipe(Effect.flatMap(decoder));

const decodeBoundedJsonOption = <A>(
  response: HttpClientResponse.HttpClientResponse,
  decoder: (input: string) => Option.Option<A>,
  maxBytes?: number
) =>
  boundedBodyText(response, "SES", maxBytes).pipe(
    Effect.map(decoder),
    Effect.orElseSucceed(() => Option.none<A>())
  );

const decodeSentJson = Schema.decodeUnknownEffect(Schema.fromJsonString(Sent));

const decodeAccountJson = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Account)
);

const decodeIdentityListJson = Schema.decodeUnknownOption(
  Schema.fromJsonString(IdentityListResponse)
);

const decodeIdentityDetailJson = Schema.decodeUnknownOption(
  Schema.fromJsonString(IdentityDetailResponse)
);

const decodeCreatedIdentityJson = Schema.decodeUnknownOption(
  Schema.fromJsonString(CreatedIdentityResponse)
);

const decodeListSuppressedDestinationsJson = Schema.decodeUnknownEffect(
  Schema.fromJsonString(ListSuppressedDestinationsResponse)
);

const decodeGetTenantJson = Schema.decodeUnknownOption(
  Schema.fromJsonString(GetTenantResponse)
);

const decodeGetReputationEntityJson = Schema.decodeUnknownOption(
  Schema.fromJsonString(GetReputationEntityResponse)
);

const resolveTenantManagedDetails = (
  aggregateStatus: SesTenantStatus,
  awsManaged: typeof ManagedStatusRecordSchema.Type | undefined,
  customerManaged: typeof ManagedStatusRecordSchema.Type | undefined
) => {
  const awsStatus = parseTenantStatus(awsManaged?.Status);
  const customerStatus = parseTenantStatus(customerManaged?.Status);

  if (aggregateStatus === "DISABLED") {
    if (awsStatus === "DISABLED") {
      return {
        cause: sanitizeTenantCause(awsManaged?.Cause),
        origin: "AWS_SES" as const satisfies SesTenantStatusOrigin,
        updatedAt: parseAwsTimestamp(awsManaged?.LastUpdatedTimestamp),
      };
    }

    if (customerStatus === "DISABLED") {
      return {
        cause: sanitizeTenantCause(customerManaged?.Cause),
        origin: "CUSTOMER_MANAGED" as const satisfies SesTenantStatusOrigin,
        updatedAt: parseAwsTimestamp(customerManaged?.LastUpdatedTimestamp),
      };
    }
  }

  const awsTime = parseAwsTimestamp(awsManaged?.LastUpdatedTimestamp);
  const customerTime = parseAwsTimestamp(customerManaged?.LastUpdatedTimestamp);

  if (
    awsTime !== null &&
    (customerTime === null ||
      DateTime.toEpochMillis(awsTime) >= DateTime.toEpochMillis(customerTime))
  ) {
    return {
      cause: sanitizeTenantCause(awsManaged?.Cause),
      origin: "AWS_SES" as const satisfies SesTenantStatusOrigin,
      updatedAt: awsTime,
    };
  }

  if (customerTime !== null) {
    return {
      cause: sanitizeTenantCause(customerManaged?.Cause),
      origin: "CUSTOMER_MANAGED" as const satisfies SesTenantStatusOrigin,
      updatedAt: customerTime,
    };
  }

  return {
    cause: null,
    origin: null,
    updatedAt: null,
  };
};

const decodeDkimSelector = Schema.decodeUnknownOption(DkimSelector);

const decodeDomainName = Schema.decodeUnknownOption(DomainName);

const decodeErrorBody = Schema.decodeUnknownOption(
  Schema.fromJsonString(ErrorBody)
);

const toSendFailedOnly = (error: SendFailed | SendDeferred) =>
  error._tag === "SendDeferred" ? error.failed : error;

const validSelectorsOf = (tokens: readonly string[] | undefined) =>
  (tokens ?? []).flatMap((token) => {
    const parsed = decodeDkimSelector(token);

    return Option.isSome(parsed) ? [parsed.value] : [];
  });

const AUTH_ERRORS = new Set([
  "AccessDeniedException",
  "ExpiredTokenException",
  "IncompleteSignature",
  "InvalidClientTokenId",
  "InvalidSignatureException",
  "MissingAuthenticationTokenException",
  "SignatureDoesNotMatch",
  "UnrecognizedClientException",
]);

// WARNING: only a reply that shows SES never took the email may be tried again; a 500, 502 or 504 may come after it was accepted, so it's failed, never retried.
const NOT_TAKEN_ERRORS = new Set([
  "LimitExceededException",
  "ThrottlingException",
  "TooManyRequestsException",
]);

const NOT_TAKEN_STATUSES = new Set([429, 503]);

// WARNING: these refuse every email the account sends, not one, so they're `auth`, a failure of the whole connection, and the rest of the batch is recorded with them untried.
const ACCOUNT_ERRORS = new Set([
  "AccountSuspendedException",
  "MailFromDomainNotVerifiedException",
  "SendingPausedException",
]);

const FORBIDDEN = 403;

const SERVER_ERROR = 500;

const normalizeErrorType = (raw: string) =>
  raw.split(":")[0]?.split("#").at(-1) ?? "";

const errorTypeOf = (
  header: string | undefined,
  body: Option.Option<typeof ErrorBody.Type>
) => {
  const fromHeader = header === undefined ? "" : normalizeErrorType(header);

  if (fromHeader !== "") {
    return fromHeader;
  }

  return Option.match(body, {
    onNone: () => "",
    onSome: ({ __type = "" }) => normalizeErrorType(__type),
  });
};

const refusal = (
  response: HttpClientResponse.HttpClientResponse,
  onAuthError?: () => void
) =>
  Effect.gen(function* refusalOf() {
    const text = yield* boundedBodyText(response, "SES").pipe(
      Effect.orElseSucceed(() => "")
    );

    const body = decodeErrorBody(text);
    const type = errorTypeOf(response.headers["x-amzn-errortype"], body);

    const fallback = `SES answered ${response.status}.`;

    const words = body.pipe(
      Option.flatMap(({ message, Message }) =>
        Option.fromUndefinedOr(message ?? Message)
      ),
      Option.map((value) => value.trim()),
      Option.filter((value) => value !== ""),
      Option.getOrElse(() => fallback)
    );

    const detail = formatFailureDetail(
      type === "" ? words : `${type}: ${words}`,
      fallback
    );

    if (
      AUTH_ERRORS.has(type) ||
      ACCOUNT_ERRORS.has(type) ||
      response.status === FORBIDDEN
    ) {
      if (AUTH_ERRORS.has(type) || response.status === FORBIDDEN) {
        onAuthError?.();
      }

      return new SendFailed({ detail, reason: "auth" });
    }

    if (NOT_TAKEN_ERRORS.has(type) || NOT_TAKEN_STATUSES.has(response.status)) {
      return new SendDeferred({
        everyEmail: true,
        failed: new SendFailed({ detail, reason: "failed" }),
      });
    }

    return new SendFailed({
      detail,
      reason: response.status >= SERVER_ERROR ? "failed" : "rejected",
    });
  });

const TIMED_OUT = new SendFailed({
  detail: `SES didn't answer within ${Duration.format(REQUEST_TIMEOUT)}.`,
  reason: "failed",
});

const SIGNING_FAILED = new SendFailed({
  detail: "SES credentials couldn't be used to sign the request.",
  reason: "auth",
});

const ASSUME_ROLE_UNAVAILABLE = new SendFailed({
  detail:
    "IAM role authentication is not configured on this Mailquilt deployment.",
  reason: "auth",
});

const INVALID_ROLE_ARN = new SendFailed({
  detail:
    "The IAM role ARN must belong to your own AWS account, not Mailquilt's hosted AWS account.",
  reason: "auth",
});

const ROLE_SESSION_REFRESH_BUFFER_MS = 5 * 60 * 1000;

const MAX_SEND_RATE_TTL_MS = 10 * 60 * 1000;

const MAX_SEND_RATE_ERROR_TTL_MS = 15 * 1000;

const MAX_RATE_CACHE_ENTRIES = 256;

const MAX_ROLE_CACHE_ENTRIES = 256;

const MAX_SIGNING_KEY_CACHE_ENTRIES = 256;

const EMPTY_SHA256_HEX =
  "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";

const UNSIGNABLE_SIGV4_HEADERS = new Set([
  "authorization",
  "content-type",
  "content-length",
  "user-agent",
  "presigned-expires",
  "expect",
  "x-amzn-trace-id",
  "range",
  "connection",
]);

const RFC3986_EXTRA = /[!'()*]/gu;

const DATETIME_SEPARATORS = /[:-]|\.\d{3}/gu;

const MULTIPLE_SLASHES = /\/+/gu;

const COLLAPSE_WHITESPACE = /\s+/gu;

const encodeRfc3986 = (value: string) =>
  value.replaceAll(
    RFC3986_EXTRA,
    (ch) => `%${(ch.codePointAt(0) ?? 0).toString(16).toUpperCase()}`
  );

const encodeRfc3986Component = (value: string) =>
  encodeRfc3986(encodeURIComponent(value));

const sha256Hex = (data: string) =>
  data.length === 0
    ? EMPTY_SHA256_HEX
    : createHash("sha256").update(data, "utf-8").digest("hex");

const hmacSha256Raw = (key: string | Uint8Array, data: string) =>
  createHmac("sha256", key).update(data, "utf-8").digest();

const assertValidHeaderValue = (value: string, label: string) => {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.codePointAt(index) ?? 0;

    if (code > 0xff || code === 0x7f || (code < 0x20 && code !== 0x09)) {
      throw new TypeError(`Invalid HTTP header value for ${label}`);
    }
  }
};

interface CachedSigningKey {
  readonly dateStamp: string;
  readonly key: Buffer;
}

const getOrDeriveSigningKey = (
  cache: Map<string, CachedSigningKey>,
  input: {
    readonly accessKeyId: string;
    readonly dateStamp: string;
    readonly region: string;
    readonly secretAccessKey: string;
    readonly service: string;
  }
) => {
  const keyHash = hashCacheKey(
    "sigv4",
    input.accessKeyId,
    input.secretAccessKey,
    input.region,
    input.service,
    input.dateStamp
  );

  const cached = cache.get(keyHash);

  if (cached !== undefined) {
    cache.delete(keyHash);
    cache.set(keyHash, cached);

    return cached.key;
  }

  const kDate = hmacSha256Raw(`AWS4${input.secretAccessKey}`, input.dateStamp);
  const kRegion = hmacSha256Raw(kDate, input.region);
  const kService = hmacSha256Raw(kRegion, input.service);
  const kSigning = hmacSha256Raw(kService, "aws4_request");

  setBounded(
    cache,
    keyHash,
    { dateStamp: input.dateStamp, key: kSigning },
    MAX_SIGNING_KEY_CACHE_ENTRIES,
    (entry) => entry.dateStamp !== input.dateStamp
  );

  return kSigning;
};

const signAwsV4Request = (
  signingKeyCache: Map<string, CachedSigningKey>,
  input: {
    readonly accessKeyId: string;
    readonly body?: string | undefined;
    readonly datetime?: string | undefined;
    readonly headers?: Readonly<Record<string, string>> | undefined;
    readonly method: "DELETE" | "GET" | "POST" | "PUT";
    readonly region: string;
    readonly secretAccessKey: string;
    readonly service: "ses" | "sts";
    readonly sessionToken?: string | undefined;
    readonly url: string;
  }
) => {
  assertValidHeaderValue(input.accessKeyId, "accessKeyId");

  if (input.sessionToken !== undefined) {
    assertValidHeaderValue(input.sessionToken, "sessionToken");
  }

  const parsedUrl = new URL(input.url);

  const datetime =
    input.datetime ??
    new Date().toISOString().replaceAll(DATETIME_SEPARATORS, "");

  const dateStamp = datetime.slice(0, 8);
  const normalizedHeaders = new Map<string, string>();

  if (input.headers !== undefined) {
    for (const [rawKey, rawValue] of Object.entries(input.headers)) {
      const lowerKey = rawKey.toLowerCase();

      if (lowerKey === "host") {
        continue;
      }

      assertValidHeaderValue(rawValue, lowerKey);
      normalizedHeaders.set(lowerKey, rawValue.trim());
    }
  }

  normalizedHeaders.set("x-amz-date", datetime);

  if (input.sessionToken !== undefined && input.sessionToken !== "") {
    normalizedHeaders.set("x-amz-security-token", input.sessionToken);
  }

  const signableHeaders = ["host", ...normalizedHeaders.keys()]
    .filter((header) => !UNSIGNABLE_SIGV4_HEADERS.has(header))
    .toSorted();

  const signedHeaders = signableHeaders.join(";");

  const canonicalHeaders = signableHeaders
    .map(
      (header) =>
        `${header}:${
          header === "host"
            ? parsedUrl.host
            : (normalizedHeaders.get(header) ?? "").replaceAll(
                COLLAPSE_WHITESPACE,
                " "
              )
        }`
    )
    .join("\n");

  const encodedPath = encodeRfc3986(
    encodeURIComponent(
      parsedUrl.pathname.replaceAll(MULTIPLE_SLASHES, "/")
    ).replaceAll("%2F", "/")
  );

  const encodedSearch = [...parsedUrl.searchParams]
    .flatMap(([key, value]) =>
      key === ""
        ? []
        : [
            [
              encodeRfc3986(encodeURIComponent(key)),
              encodeRfc3986(encodeURIComponent(value)),
            ] as const,
          ]
    )
    .toSorted(([k1, v1], [k2, v2]) => {
      if (k1 !== k2) {
        return k1 < k2 ? -1 : 1;
      }

      if (v1 !== v2) {
        return v1 < v2 ? -1 : 1;
      }

      return 0;
    })
    .map(([key, value]) => `${key}=${value}`)
    .join("&");

  const bodyHash =
    normalizedHeaders.get("x-amz-content-sha256") ??
    sha256Hex(input.body ?? "");

  const canonicalRequest = [
    input.method,
    encodedPath,
    encodedSearch,
    `${canonicalHeaders}\n`,
    signedHeaders,
    bodyHash,
  ].join("\n");

  const credentialString = `${dateStamp}/${input.region}/${input.service}/aws4_request`;

  const stringToSign = [
    "AWS4-HMAC-SHA256",
    datetime,
    credentialString,
    sha256Hex(canonicalRequest),
  ].join("\n");

  const kSigning = getOrDeriveSigningKey(signingKeyCache, {
    accessKeyId: input.accessKeyId,
    dateStamp,
    region: input.region,
    secretAccessKey: input.secretAccessKey,
    service: input.service,
  });

  const signature = createHmac("sha256", kSigning)
    .update(stringToSign, "utf-8")
    .digest("hex");

  const authorization = `AWS4-HMAC-SHA256 Credential=${input.accessKeyId}/${credentialString}, SignedHeaders=${signedHeaders}, Signature=${signature}`;

  assertValidHeaderValue(authorization, "authorization");
  normalizedHeaders.set("authorization", authorization);

  return Object.fromEntries(normalizedHeaders.entries());
};

interface CachedRoleCredentials {
  readonly accessKeyId: string;
  readonly expiresAtMs: number;
  readonly secretAccessKey: string;
  readonly sessionToken: string;
}

interface CachedSendRate {
  readonly expiresAtMs: number;
  readonly rate: Option.Option<number>;
}

const hashCacheKey = (...parts: readonly string[]) => {
  const hash = createHash("sha256");

  for (const part of parts) {
    hash.update(part);
    hash.update("\0");
  }

  return hash.digest("hex");
};

const maxSendRateCacheKey = (settings: SesSettings) => {
  if ("accessKeyId" in settings.credentials) {
    return hashCacheKey(
      "access-key",
      settings.account.region,
      Redacted.value(settings.credentials.accessKeyId),
      Redacted.value(settings.credentials.secretAccessKey)
    );
  }

  return hashCacheKey(
    "iam-role",
    settings.account.region,
    (settings.account.roleArn ?? "").trim(),
    Redacted.value(settings.credentials.externalId)
  );
};

const roleCacheKey = (region: string, roleArn: string, externalId: string) =>
  hashCacheKey("sts-role", region, roleArn, externalId);

const setBounded = <V>(
  cache: Map<string, V>,
  key: string,
  value: V,
  maxEntries: number,
  isExpired: (entry: V) => boolean
) => {
  for (const [existingKey, entry] of cache) {
    if (isExpired(entry)) {
      cache.delete(existingKey);
    }
  }

  cache.delete(key);

  while (cache.size >= maxEntries) {
    const oldest = cache.keys().next().value;

    if (oldest === undefined) {
      break;
    }

    cache.delete(oldest);
  }

  cache.set(key, value);
};

const STS_THROTTLING_CODES = new Set([
  "RequestLimitExceeded",
  "ServiceUnavailable",
  "Throttling",
  "ThrottlingException",
]);

const xmlTag = (xml: string, tag: string) => {
  const match = new RegExp(`<${tag}>([^<]+)</${tag}>`, "u").exec(xml);

  return match?.[1]?.trim();
};

const parseAssumeRoleXml = (xml: string) => {
  const accessKeyId = xmlTag(xml, "AccessKeyId");
  const secretAccessKey = xmlTag(xml, "SecretAccessKey");
  const sessionToken = xmlTag(xml, "SessionToken");
  const expiration = xmlTag(xml, "Expiration");

  if (
    accessKeyId === undefined ||
    secretAccessKey === undefined ||
    sessionToken === undefined ||
    expiration === undefined
  ) {
    return Option.none<CachedRoleCredentials>();
  }

  const expiresAtMs = Date.parse(expiration);

  if (Number.isNaN(expiresAtMs)) {
    return Option.none<CachedRoleCredentials>();
  }

  return Option.some({
    accessKeyId,
    expiresAtMs,
    secretAccessKey,
    sessionToken,
  } satisfies CachedRoleCredentials);
};

interface SigningCredentials {
  readonly accessKeyId: string;
  readonly secretAccessKey: string;
  readonly sessionToken?: string;
}

/**
 * Sends through Amazon SES's v2 API, each request signed synchronously with
 * `node:crypto` SigV4 (using a bounded per-day `kSigning` cache) and sent
 * through Effect's `HttpClient`. Requests go only to AWS's own SES/STS
 * endpoints for the connection's Region.
 */
export const sesProviderLayer = Layer.effect(
  SesProvider,
  Effect.gen(function* sesProvider() {
    const http = yield* HttpClient.HttpClient;
    const checkCachedHost = yield* makeCachedHostCheck("SES");
    const setupConfig = yield* Effect.serviceOption(SesSetupConfig);
    const roleCache = new Map<string, CachedRoleCredentials>();

    const evictRoleCache = (settings: SesSettings) => {
      if (
        "externalId" in settings.credentials &&
        settings.account.roleArn !== null
      ) {
        roleCache.delete(
          roleCacheKey(
            settings.account.region,
            settings.account.roleArn.trim(),
            Redacted.value(settings.credentials.externalId)
          )
        );
      }
    };

    const signingKeyCache = new Map<string, CachedSigningKey>();

    const roleInFlight = new Map<
      string,
      Deferred.Deferred<
        Exit.Exit<CachedRoleCredentials, SendFailed | SendDeferred>
      >
    >();

    const rateCache = new Map<string, CachedSendRate>();

    const rateInFlight = new Map<
      string,
      Deferred.Deferred<Exit.Exit<Option.Option<number>>>
    >();

    const hostedAccountId = setupConfig.pipe(
      Option.flatMap((config) => config.hostedAwsAccountId)
    );

    const hostedCredentials = setupConfig.pipe(
      Option.flatMap((config) => config.hostedAwsCredentials)
    );

    const assumeRole = (
      region: string,
      roleArn: string,
      externalId: string,
      baseCredentials: HostedAwsCredentials
    ) =>
      Effect.gen(function* assumeSesRole() {
        const cacheKey = roleCacheKey(region, roleArn, externalId);
        const nowMs = yield* Clock.currentTimeMillis;
        const cached = roleCache.get(cacheKey);

        if (
          cached !== undefined &&
          cached.expiresAtMs - ROLE_SESSION_REFRESH_BUFFER_MS > nowMs
        ) {
          return cached;
        }

        return yield* singleFlight(
          roleInFlight,
          cacheKey,
          Effect.gen(function* fetchAssumedRole() {
            const lockedNowMs = yield* Clock.currentTimeMillis;
            const rechecked = roleCache.get(cacheKey);

            if (
              rechecked !== undefined &&
              rechecked.expiresAtMs - ROLE_SESSION_REFRESH_BUFFER_MS >
                lockedNowMs
            ) {
              return rechecked;
            }

            const stsHost = `sts.${region}.amazonaws.com`;
            const stsUrl = `https://${stsHost}/`;

            yield* checkCachedHost(stsHost, SES_HTTPS_PORT);

            const body = new URLSearchParams({
              Action: "AssumeRole",
              DurationSeconds: "3600",
              ExternalId: externalId,
              RoleArn: roleArn,
              RoleSessionName: "mailquilt-ses",
              Version: "2011-06-15",
            }).toString();

            const headers = yield* Effect.try({
              catch: () => SIGNING_FAILED,
              try: () =>
                signAwsV4Request(signingKeyCache, {
                  accessKeyId: Redacted.value(baseCredentials.accessKeyId),
                  body,
                  headers: {
                    "content-type":
                      "application/x-www-form-urlencoded; charset=utf-8",
                  },
                  method: "POST",
                  region,
                  secretAccessKey: Redacted.value(
                    baseCredentials.secretAccessKey
                  ),
                  service: "sts",
                  url: stsUrl,
                }),
            });

            const response = yield* http
              .execute(
                HttpClientRequest.post(stsUrl).pipe(
                  HttpClientRequest.setHeaders(headers),
                  HttpClientRequest.bodyText(
                    body,
                    "application/x-www-form-urlencoded; charset=utf-8"
                  )
                )
              )
              .pipe(
                Effect.provideService(FetchHttpClient.RequestInit, {
                  redirect: "manual",
                }),
                Effect.catchTag("HttpClientError", (failure) =>
                  Effect.fail(unanswered("AWS STS", failure))
                )
              );

            const xml = yield* boundedBodyText(response, "AWS STS").pipe(
              Effect.orElseSucceed(() => "")
            );

            if (response.status < 200 || response.status > 299) {
              const code = xmlTag(xml, "Code");

              const message =
                xmlTag(xml, "Message") ??
                `AWS STS answered ${response.status} when assuming the IAM role.`;

              const detail = formatFailureDetail(
                message,
                "Could not assume IAM role."
              );

              if (
                response.status === 429 ||
                response.status >= SERVER_ERROR ||
                (code !== undefined && STS_THROTTLING_CODES.has(code))
              ) {
                return yield* new SendDeferred({
                  everyEmail: true,
                  failed: new SendFailed({ detail, reason: "failed" }),
                });
              }

              return yield* new SendFailed({ detail, reason: "auth" });
            }

            const parsed = parseAssumeRoleXml(xml);

            if (Option.isNone(parsed)) {
              return yield* new SendFailed({
                detail:
                  "AWS STS returned temporary credentials we couldn't read.",
                reason: "auth",
              });
            }

            const completedAtMs = yield* Clock.currentTimeMillis;

            setBounded(
              roleCache,
              cacheKey,
              parsed.value,
              MAX_ROLE_CACHE_ENTRIES,
              (entry) =>
                entry.expiresAtMs - ROLE_SESSION_REFRESH_BUFFER_MS <=
                completedAtMs
            );

            return parsed.value;
          })
        );
      });

    const resolveSigningCredentials = (settings: SesSettings) =>
      Effect.gen(function* resolveCredentials() {
        if ("accessKeyId" in settings.credentials) {
          const direct: SigningCredentials = {
            accessKeyId: Redacted.value(settings.credentials.accessKeyId),
            secretAccessKey: Redacted.value(
              settings.credentials.secretAccessKey
            ),
          };

          return direct;
        }

        const { roleArn } = settings.account;

        if (
          Option.isNone(hostedCredentials) ||
          Option.isNone(hostedAccountId) ||
          roleArn === null
        ) {
          return yield* ASSUME_ROLE_UNAVAILABLE;
        }

        const trimmedRoleArn = roleArn.trim();
        const roleAccountId = awsRoleArnAccountId(trimmedRoleArn);

        if (roleAccountId === null || roleAccountId === hostedAccountId.value) {
          return yield* INVALID_ROLE_ARN;
        }

        const assumed = yield* assumeRole(
          settings.account.region,
          trimmedRoleArn,
          Redacted.value(settings.credentials.externalId),
          hostedCredentials.value
        );

        return {
          accessKeyId: assumed.accessKeyId,
          secretAccessKey: assumed.secretAccessKey,
          sessionToken: assumed.sessionToken,
        };
      });

    const request = (
      settings: SesSettings,
      method: "DELETE" | "GET" | "POST" | "PUT",
      path: string,
      json?: string
    ) =>
      Effect.gen(function* signedRequest() {
        const host = `email.${settings.account.region}.amazonaws.com`;
        const url = `${endpoint(settings)}${path}`;

        yield* checkCachedHost(host, SES_HTTPS_PORT);

        const creds = yield* resolveSigningCredentials(settings);

        const headers = yield* Effect.try({
          catch: () => SIGNING_FAILED,
          try: () =>
            signAwsV4Request(signingKeyCache, {
              accessKeyId: creds.accessKeyId,
              body: json,
              headers:
                json === undefined
                  ? undefined
                  : { "content-type": "application/json" },
              method,
              region: settings.account.region,
              secretAccessKey: creds.secretAccessKey,
              service: "ses",
              sessionToken: creds.sessionToken,
              url,
            }),
        });

        const unsent = HttpClientRequest.make(method)(url).pipe(
          HttpClientRequest.setHeaders(headers)
        );

        const response = yield* http
          .execute(
            json === undefined
              ? unsent
              : HttpClientRequest.bodyText(unsent, json, "application/json")
          )
          .pipe(
            Effect.provideService(FetchHttpClient.RequestInit, {
              redirect: "manual",
            })
          );

        const headerType =
          response.headers["x-amzn-errortype"] === undefined
            ? ""
            : normalizeErrorType(response.headers["x-amzn-errortype"]);

        if (response.status === FORBIDDEN || AUTH_ERRORS.has(headerType)) {
          evictRoleCache(settings);
        }

        return response;
      });

    const inspectIdentity = (
      settings: SesSettings,
      name: string,
      fallbackType: string | undefined
    ) =>
      Effect.gen(function* readIdentity() {
        const response = yield* request(
          settings,
          "GET",
          `${IDENTITIES_PATH}/${encodeRfc3986Component(name)}`
        ).pipe(
          Effect.timeout(REQUEST_TIMEOUT),
          Effect.orElseSucceed(() => null)
        );

        if (response === null) {
          return Option.none<typeof SesDiscoveredIdentity.Type>();
        }

        if (response.status < 200 || response.status > 299) {
          yield* drainResponse(response);

          return Option.none<typeof SesDiscoveredIdentity.Type>();
        }

        const parsed = yield* decodeBoundedJsonOption(
          response,
          decodeIdentityDetailJson
        );

        if (Option.isNone(parsed)) {
          return Option.none<typeof SesDiscoveredIdentity.Type>();
        }

        const detail = parsed.value;
        const rawType = detail.IdentityType ?? fallbackType;

        if (rawType !== "DOMAIN" && rawType !== "EMAIL_ADDRESS") {
          return Option.none<typeof SesDiscoveredIdentity.Type>();
        }

        const mailFrom = detail.MailFromAttributes?.MailFromDomain;

        const mailFromDomain =
          mailFrom === undefined
            ? null
            : Option.getOrNull(decodeDomainName(mailFrom));

        return Option.some({
          dkimSelectors: validSelectorsOf(detail.DkimAttributes?.Tokens),
          dkimStatus: detail.DkimAttributes?.Status ?? null,
          identity: name,
          mailFromDomain,
          mailFromStatus:
            detail.MailFromAttributes?.MailFromDomainStatus ?? null,
          type: rawType,
          verified: detail.VerifiedForSendingStatus ?? false,
        } satisfies typeof SesDiscoveredIdentity.Type);
      });

    return {
      accountHealth: (settings) =>
        request(settings, "GET", ACCOUNT_PATH).pipe(
          Effect.flatMap((response) => {
            if (response.status >= 200 && response.status < 300) {
              return decodeBoundedJson(response, decodeAccountJson);
            }

            return drainResponse(response).pipe(
              Effect.andThen(Effect.fail("non-ok" as const))
            );
          }),
          Effect.map((account) =>
            Option.some({
              enforcementStatus: parseEnforcementStatus(
                account.EnforcementStatus
              ),
              productionAccessEnabled: account.ProductionAccessEnabled ?? null,
              sendingEnabled: account.SendingEnabled ?? null,
            } satisfies SesAccountHealthSnapshot)
          ),
          Effect.timeout(REQUEST_TIMEOUT),
          Effect.orElseSucceed(() => Option.none<SesAccountHealthSnapshot>())
        ),

      createDomainIdentity: (settings, domain, mailFromSubdomain) =>
        Effect.gen(function* createDomainIdentity() {
          const response = yield* request(
            settings,
            "POST",
            IDENTITIES_PATH,
            JSON.stringify({ EmailIdentity: domain })
          ).pipe(
            Effect.catchTag("HttpClientError", (error) =>
              Effect.fail(toSendFailedOnly(unanswered("SES", error)))
            )
          );

          if (response.status < 200 || response.status > 299) {
            return yield* refusal(response, () =>
              evictRoleCache(settings)
            ).pipe(Effect.map(toSendFailedOnly), Effect.flatMap(Effect.fail));
          }

          const created = yield* decodeBoundedJsonOption(
            response,
            decodeCreatedIdentityJson
          ).pipe(
            Effect.flatMap(Effect.fromOption),
            Effect.mapError(
              () =>
                new SendFailed({
                  detail:
                    "SES created the domain identity, but didn't return its DKIM selectors.",
                  reason: "failed",
                })
            )
          );

          const [firstSelector, ...otherSelectors] = validSelectorsOf(
            created.DkimAttributes?.Tokens
          );

          if (firstSelector === undefined) {
            return yield* new SendFailed({
              detail:
                "SES created the domain identity, but didn't return any valid DKIM selectors.",
              reason: "failed",
            });
          }

          let returnPath: string | null = null;

          if (mailFromSubdomain !== undefined && mailFromSubdomain !== "") {
            const candidate = `${mailFromSubdomain}.${domain}`;

            const mailFromResponse = yield* request(
              settings,
              "PUT",
              `${IDENTITIES_PATH}/${encodeRfc3986Component(domain)}/mail-from`,
              JSON.stringify({
                BehaviorOnMxFailure: "USE_DEFAULT_VALUE",
                MailFromDomain: candidate,
              })
            ).pipe(Effect.orElseSucceed(() => null));

            if (mailFromResponse !== null) {
              yield* drainResponse(mailFromResponse);

              if (
                mailFromResponse.status >= 200 &&
                mailFromResponse.status < 300
              ) {
                returnPath = Option.getOrNull(decodeDomainName(candidate));
              }
            }
          }

          return {
            dkimSelectors: [firstSelector, ...otherSelectors],
            domain,
            returnPath,
          } satisfies typeof SesCreatedIdentity.Type;
        }).pipe(
          Effect.catchTag("SendDeferred", (deferred) =>
            Effect.fail(deferred.failed)
          ),
          Effect.timeout(REQUEST_TIMEOUT),
          Effect.catchTag("TimeoutError", () => Effect.fail(TIMED_OUT))
        ),

      deleteSuppressedDestination: (settings, emailAddress) =>
        Effect.gen(function* deleteSuppression() {
          const validTenant = validTenantNameOf(settings.account.tenantName);

          const query =
            validTenant === null
              ? ""
              : `?TenantName=${encodeRfc3986Component(validTenant)}`;

          const response = yield* request(
            settings,
            "DELETE",
            `${SUPPRESSION_ADDRESSES_PATH}/${encodeRfc3986Component(emailAddress)}${query}`
          ).pipe(
            Effect.catchTag("HttpClientError", (error) =>
              Effect.fail(toSendFailedOnly(unanswered("SES", error)))
            )
          );

          if (response.status >= 200 && response.status < 300) {
            yield* drainResponse(response);

            return;
          }

          if (response.status === 404) {
            yield* drainResponse(response);

            return;
          }

          return yield* refusal(response, () => evictRoleCache(settings)).pipe(
            Effect.map(toSendFailedOnly),
            Effect.flatMap(Effect.fail)
          );
        }).pipe(
          Effect.catchTag("SendDeferred", (deferred) =>
            Effect.fail(deferred.failed)
          ),
          Effect.timeout(REQUEST_TIMEOUT),
          Effect.catchTag("TimeoutError", () => Effect.fail(TIMED_OUT))
        ),

      inspect: (settings) =>
        Effect.gen(function* inspectAccount() {
          const accountResponse = yield* request(
            settings,
            "GET",
            ACCOUNT_PATH
          ).pipe(
            Effect.catchTag("HttpClientError", (error) =>
              Effect.fail(toSendFailedOnly(unanswered("SES", error)))
            )
          );

          if (accountResponse.status < 200 || accountResponse.status > 299) {
            return yield* refusal(accountResponse, () =>
              evictRoleCache(settings)
            ).pipe(Effect.map(toSendFailedOnly), Effect.flatMap(Effect.fail));
          }

          const account = yield* decodeBoundedJson(
            accountResponse,
            decodeAccountJson
          ).pipe(
            Effect.mapError(
              () =>
                new SendFailed({
                  detail:
                    "SES answered with an account response we couldn't read.",
                  reason: "failed",
                })
            )
          );

          const listResponse = yield* request(
            settings,
            "GET",
            `${IDENTITIES_PATH}?PageSize=100`
          ).pipe(Effect.orElseSucceed(() => null));

          let canListIdentities = false;
          const identities: (typeof SesDiscoveredIdentity.Type)[] = [];

          if (listResponse !== null) {
            if (listResponse.status >= 200 && listResponse.status < 300) {
              canListIdentities = true;

              const listed = yield* decodeBoundedJsonOption(
                listResponse,
                decodeIdentityListJson,
                SES_LIST_MAX_RESPONSE_BYTES
              );

              const candidates = (
                Option.isSome(listed)
                  ? (listed.value.EmailIdentities ?? [])
                  : []
              )
                .toSorted((left, right) => {
                  const leftDomain = left.IdentityType === "DOMAIN" ? 0 : 1;
                  const rightDomain = right.IdentityType === "DOMAIN" ? 0 : 1;

                  if (leftDomain !== rightDomain) {
                    return leftDomain - rightDomain;
                  }

                  const leftEnabled = left.SendingEnabled === true ? 0 : 1;
                  const rightEnabled = right.SendingEnabled === true ? 0 : 1;

                  return leftEnabled - rightEnabled;
                })
                .slice(0, MAX_INSPECTED_IDENTITIES);

              for (const candidate of candidates) {
                const detail = yield* inspectIdentity(
                  settings,
                  candidate.IdentityName,
                  candidate.IdentityType
                );

                if (Option.isSome(detail)) {
                  identities.push(detail.value);
                }
              }
            } else {
              yield* drainResponse(listResponse);
            }
          }

          return {
            canListIdentities,
            enforcementStatus: parseEnforcementStatus(
              account.EnforcementStatus
            ),
            identities,
            max24HourSend: account.SendQuota?.Max24HourSend ?? 0,
            maxSendRate: account.SendQuota?.MaxSendRate ?? 0,
            productionAccessEnabled: account.ProductionAccessEnabled ?? true,
            provider: "ses" as const,
            sendingEnabled: account.SendingEnabled ?? true,
            sentLast24Hours: account.SendQuota?.SentLast24Hours ?? 0,
          } satisfies typeof SesAccountInspection.Type;
        }).pipe(
          Effect.catchTag("SendDeferred", (deferred) =>
            Effect.fail(deferred.failed)
          ),
          Effect.timeout(REQUEST_TIMEOUT),
          Effect.catchTag("TimeoutError", () => Effect.fail(TIMED_OUT))
        ),

      listSuppressedDestinations: (settings, input) =>
        Effect.gen(function* listSuppressions() {
          const params = new URLSearchParams();
          const validTenant = validTenantNameOf(settings.account.tenantName);

          if (validTenant !== null) {
            params.set("TenantName", validTenant);
          }

          if (input?.nextToken !== undefined && input.nextToken !== "") {
            params.set("NextToken", input.nextToken);
          }

          if (input?.pageSize !== undefined && input.pageSize > 0) {
            params.set("PageSize", String(input.pageSize));
          }

          const queryString = params.toString();

          const path =
            queryString === ""
              ? SUPPRESSION_ADDRESSES_PATH
              : `${SUPPRESSION_ADDRESSES_PATH}?${queryString}`;

          const response = yield* request(settings, "GET", path).pipe(
            Effect.catchTag("HttpClientError", (error) =>
              Effect.fail(toSendFailedOnly(unanswered("SES", error)))
            )
          );

          if (response.status < 200 || response.status > 299) {
            return yield* refusal(response, () =>
              evictRoleCache(settings)
            ).pipe(Effect.map(toSendFailedOnly), Effect.flatMap(Effect.fail));
          }

          const decoded = yield* decodeBoundedJson(
            response,
            decodeListSuppressedDestinationsJson,
            SES_LIST_MAX_RESPONSE_BYTES
          ).pipe(
            Effect.mapError(
              () =>
                new SendFailed({
                  detail:
                    "SES answered with a suppression list response we couldn't read.",
                  reason: "failed",
                })
            )
          );

          const destinations: SesSuppressedDestination[] = [];

          for (const entry of decoded.SuppressedDestinationSummaries ?? []) {
            const reason: SesSuppressionReason =
              entry.Reason === "COMPLAINT" ? "COMPLAINT" : "BOUNCE";

            destinations.push({
              emailAddress: entry.EmailAddress,
              lastUpdateTime: parseAwsTimestamp(entry.LastUpdateTime),
              reason,
            });
          }

          return {
            destinations,
            nextToken: decoded.NextToken ?? null,
          } satisfies SesSuppressedDestinationsPage;
        }).pipe(
          Effect.catchTag("SendDeferred", (deferred) =>
            Effect.fail(deferred.failed)
          ),
          Effect.timeout(REQUEST_TIMEOUT),
          Effect.catchTag("TimeoutError", () => Effect.fail(TIMED_OUT))
        ),

      maxSendRate: (settings) =>
        Effect.gen(function* readMaxSendRate() {
          const cacheKey = maxSendRateCacheKey(settings);
          const nowMs = yield* Clock.currentTimeMillis;
          const cached = rateCache.get(cacheKey);

          if (cached !== undefined && nowMs < cached.expiresAtMs) {
            return cached.rate;
          }

          return yield* singleFlight(
            rateInFlight,
            cacheKey,
            Effect.gen(function* fetchMaxSendRate() {
              const lockedNowMs = yield* Clock.currentTimeMillis;
              const rechecked = rateCache.get(cacheKey);

              if (
                rechecked !== undefined &&
                lockedNowMs < rechecked.expiresAtMs
              ) {
                return rechecked.rate;
              }

              const rate = yield* request(settings, "GET", ACCOUNT_PATH).pipe(
                Effect.flatMap((response) => {
                  if (response.status >= 200 && response.status < 300) {
                    return decodeBoundedJson(response, decodeAccountJson);
                  }

                  return drainResponse(response).pipe(
                    Effect.andThen(Effect.fail("non-ok" as const))
                  );
                }),
                Effect.map((account) =>
                  Option.fromUndefinedOr(account.SendQuota?.MaxSendRate).pipe(
                    Option.filter((value) => value > 0)
                  )
                ),
                Effect.timeout(REQUEST_TIMEOUT),
                Effect.orElseSucceed(() => Option.none<number>())
              );

              const completedAtMs = yield* Clock.currentTimeMillis;

              const ttlMs = Option.isSome(rate)
                ? MAX_SEND_RATE_TTL_MS
                : MAX_SEND_RATE_ERROR_TTL_MS;

              setBounded(
                rateCache,
                cacheKey,
                { expiresAtMs: completedAtMs + ttlMs, rate },
                MAX_RATE_CACHE_ENTRIES,
                (entry) => entry.expiresAtMs <= completedAtMs
              );

              return rate;
            })
          );
        }),

      productionAccessEnabled: (settings) =>
        request(settings, "GET", ACCOUNT_PATH).pipe(
          Effect.flatMap((response) => {
            if (response.status >= 200 && response.status < 300) {
              return decodeBoundedJson(response, decodeAccountJson);
            }

            return drainResponse(response).pipe(
              Effect.andThen(Effect.fail("non-ok" as const))
            );
          }),
          Effect.map((account) =>
            Option.fromUndefinedOr(account.ProductionAccessEnabled)
          ),
          Effect.timeout(REQUEST_TIMEOUT),
          Effect.orElseSucceed(() => Option.none<boolean>())
        ),

      pushSuppression: (settings, input) =>
        Effect.gen(function* pushSesSuppression() {
          const validTenant = validTenantNameOf(settings.account.tenantName);

          const sesReason: SesSuppressionReason =
            input.reason === "complaint" ? "COMPLAINT" : "BOUNCE";

          const body =
            validTenant === null
              ? {
                  EmailAddress: input.emailAddress,
                  Reason: sesReason,
                }
              : {
                  EmailAddress: input.emailAddress,
                  Reason: sesReason,
                  TenantName: validTenant,
                };

          const response = yield* request(
            settings,
            "PUT",
            SUPPRESSION_ADDRESSES_PATH,
            JSON.stringify(body)
          ).pipe(
            Effect.mapError((error) => {
              if (
                error._tag === "SendDeferred" ||
                error._tag === "SendFailed"
              ) {
                const failed =
                  error._tag === "SendDeferred" ? error.failed : error;

                if (failed.reason === "auth") {
                  return new ProviderSuppressionSyncError({
                    detail:
                      "SES rejected suppression sync credentials (IAM role/signing error).",
                    retryAfterSeconds: null,
                    retryable: false,
                    statusCode: null,
                  });
                }

                if (
                  error._tag === "SendDeferred" ||
                  (failed.reason !== "unreachable" &&
                    failed.reason !== "host-not-found" &&
                    failed.reason !== "blocked")
                ) {
                  return new ProviderSuppressionSyncError({
                    detail:
                      "SES could not be reached while syncing a suppression.",
                    retryAfterSeconds: null,
                    retryable: true,
                    statusCode: null,
                  });
                }

                return toSuppressionSyncHostError(error, "SES");
              }

              return new ProviderSuppressionSyncError({
                detail: "SES could not be reached while syncing a suppression.",
                retryAfterSeconds: null,
                retryable: true,
                statusCode: null,
              });
            })
          );

          if (response.status >= 200 && response.status < 300) {
            yield* drainResponse(response);

            return;
          }

          if (response.status === 401 || response.status === 403) {
            evictRoleCache(settings);
          }

          yield* drainResponse(response);
          const nowMs = yield* Clock.currentTimeMillis;

          return yield* classifySuppressionSyncStatus(
            response.status,
            "SES",
            response.headers["retry-after"],
            nowMs
          );
        }).pipe(
          Effect.timeout(REQUEST_TIMEOUT),
          Effect.catchTag("TimeoutError", () =>
            Effect.fail(
              new ProviderSuppressionSyncError({
                detail: `SES did not answer within ${Duration.format(REQUEST_TIMEOUT)} while syncing a suppression.`,
                retryAfterSeconds: null,
                retryable: true,
                statusCode: null,
              })
            )
          )
        ),

      putSuppressedDestination: (settings, input) =>
        Effect.gen(function* putSuppression() {
          const validTenant = validTenantNameOf(settings.account.tenantName);

          const body =
            validTenant === null
              ? {
                  EmailAddress: input.emailAddress,
                  Reason: input.reason,
                }
              : {
                  EmailAddress: input.emailAddress,
                  Reason: input.reason,
                  TenantName: validTenant,
                };

          const response = yield* request(
            settings,
            "PUT",
            SUPPRESSION_ADDRESSES_PATH,
            JSON.stringify(body)
          ).pipe(
            Effect.catchTag("HttpClientError", (error) =>
              Effect.fail(toSendFailedOnly(unanswered("SES", error)))
            )
          );

          if (response.status >= 200 && response.status < 300) {
            yield* drainResponse(response);

            return;
          }

          return yield* refusal(response, () => evictRoleCache(settings)).pipe(
            Effect.map(toSendFailedOnly),
            Effect.flatMap(Effect.fail)
          );
        }).pipe(
          Effect.catchTag("SendDeferred", (deferred) =>
            Effect.fail(deferred.failed)
          ),
          Effect.timeout(REQUEST_TIMEOUT),
          Effect.catchTag("TimeoutError", () => Effect.fail(TIMED_OUT))
        ),

      send: (settings, email) =>
        Effect.gen(function* send() {
          const requestBody = yield* sendEmailRequest(
            email,
            settings.account.configurationSetName,
            settings.account.tenantName
          );

          const response = yield* request(
            settings,
            "POST",
            SEND_PATH,
            requestBody
          ).pipe(
            Effect.catchTag("HttpClientError", (error) =>
              Effect.fail(unanswered("SES", error))
            )
          );

          if (response.status < 200 || response.status > 299) {
            return yield* refusal(response, () =>
              evictRoleCache(settings)
            ).pipe(Effect.flatMap(Effect.fail));
          }

          const sent = yield* decodeBoundedJson(response, decodeSentJson).pipe(
            Effect.mapError(
              () =>
                new SendFailed({
                  detail: "SES accepted the email but didn't say its ID.",
                  reason: "failed",
                })
            )
          );

          return { messageId: sent.MessageId };
        }).pipe(
          Effect.timeout(REQUEST_TIMEOUT),
          Effect.catchTag("TimeoutError", () => Effect.fail(TIMED_OUT))
        ),

      tenantHealth: (settings) =>
        Effect.gen(function* readTenantHealth() {
          const validTenant = validTenantNameOf(settings.account.tenantName);

          if (validTenant === null) {
            return Option.none<SesTenantHealthSnapshot>();
          }

          const tenantResponse = yield* request(
            settings,
            "POST",
            TENANTS_GET_PATH,
            JSON.stringify({ TenantName: validTenant })
          ).pipe(Effect.orElseSucceed(() => null));

          if (tenantResponse === null) {
            return Option.none<SesTenantHealthSnapshot>();
          }

          if (tenantResponse.status < 200 || tenantResponse.status > 299) {
            yield* drainResponse(tenantResponse);

            return Option.none<SesTenantHealthSnapshot>();
          }

          const tenantParsed = yield* decodeBoundedJsonOption(
            tenantResponse,
            decodeGetTenantJson
          );

          if (Option.isNone(tenantParsed)) {
            return Option.none<SesTenantHealthSnapshot>();
          }

          const tenant = tenantParsed.value.Tenant;
          const tenantArn = tenant?.TenantArn?.trim() ?? "";
          const fallbackStatus = parseTenantStatus(tenant?.SendingStatus);

          if (tenantArn !== "") {
            const repResponse = yield* request(
              settings,
              "GET",
              `${REPUTATION_ENTITIES_PATH}/${encodeRfc3986Component(tenantArn)}`
            ).pipe(Effect.orElseSucceed(() => null));

            if (repResponse !== null) {
              if (repResponse.status >= 200 && repResponse.status < 300) {
                const repParsed = yield* decodeBoundedJsonOption(
                  repResponse,
                  decodeGetReputationEntityJson
                );

                if (Option.isSome(repParsed)) {
                  const entity = repParsed.value.ReputationEntity;

                  const aggregateStatus = parseTenantStatus(
                    entity?.SendingStatusAggregate
                  );

                  if (aggregateStatus !== null) {
                    const details = resolveTenantManagedDetails(
                      aggregateStatus,
                      entity?.AwsSesManagedStatus,
                      entity?.CustomerManagedStatus
                    );

                    return Option.some({
                      cause: details.cause,
                      origin: details.origin,
                      status: aggregateStatus,
                      tenantName: validTenant,
                      updatedAt: details.updatedAt,
                    } satisfies SesTenantHealthSnapshot);
                  }
                }
              } else {
                yield* drainResponse(repResponse);
              }
            }
          }

          if (fallbackStatus !== null) {
            return Option.some({
              cause: null,
              origin: null,
              status: fallbackStatus,
              tenantName: validTenant,
              updatedAt: null,
            } satisfies SesTenantHealthSnapshot);
          }

          return Option.none<SesTenantHealthSnapshot>();
        }).pipe(
          Effect.timeout(REQUEST_TIMEOUT),
          Effect.orElseSucceed(() => Option.none<SesTenantHealthSnapshot>())
        ),
    };
  })
);
