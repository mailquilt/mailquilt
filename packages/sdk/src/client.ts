import { MailquiltApiError, RETRYABLE_STATUS_CODES } from "./errors.ts";
import {
  OPERATION_DESCRIPTORS,
  TAG_OPERATIONS,
} from "./generated/operations.ts";
import type {
  MailquiltResources,
  OperationDescriptor,
} from "./generated/operations.ts";
import type {
  BinaryBody,
  MailquiltOperationId,
  MailquiltOperationParams,
  MailquiltOperationResponse,
  MailquiltOperations,
} from "./generated/types.ts";
import {
  isJsonObject,
  isNumberValue,
  isStringValue,
  parseJsonText,
} from "./json.ts";
import type { JsonObject, JsonValue, QueryParams } from "./json.ts";

const DEFAULT_TIMEOUT_MS = 30_000;
const DEFAULT_MAX_RETRIES = 2;
const MAX_RETRY_DELAY_MS = 60_000;
const MAX_RETRY_AFTER_SECONDS = 86_400;
const BASE_BACKOFF_MS = 250;
const MAX_BACKOFF_MS = 10_000;
const DEFAULT_USER_AGENT = "@mailquilt/sdk/0.14.0";
const IDEMPOTENT_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);
const HEADER_NAME_PATTERN = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/u;
const HEADER_CONTROL_CHARS = /[\r\n\0]/u;
const ENCODED_TRAVERSAL_PATTERN = /%(?:2f|5c|2e|00|0d|0a)/iu;
const BARE_SIGNED_NUMBER_PATTERN = /^[+-]?\d+$/u;
const POSITIVE_INTEGER_PATTERN = /^\d+$/u;
const SCHEME_PREFIX_PATTERN = /^[a-z][a-z0-9+.-]*:/iu;

/** Standard Fetch-compatible function signature accepted by `MailquiltClient`. @public */
export type FetchLike = (
  input: RequestInfo | URL,
  init?: RequestInit
) => Promise<Response>;

/** Accepted request body payloads for low-level `rawRequest` calls. @public */
export type RawRequestBody = BinaryBody | FormData | JsonValue | undefined;

/** Construction options for `MailquiltClient` / `createMailquiltClient`. @public */
export interface MailquiltClientOptions {
  /** Scoped Mailquilt Organization API key (`mq_...`). Optional for public `rawRequest` endpoints like `/health`. */
  readonly apiKey?: string | undefined;
  /** Mailquilt instance base URL (`https://...` or `http://...`, no embedded credentials or query string). */
  readonly baseUrl: string;
  /** Additional default headers sent on every request (cannot override `Authorization` when `apiKey` is set). */
  readonly defaultHeaders?: Readonly<Record<string, string>> | undefined;
  /** Custom Fetch API implementation (defaults to `globalThis.fetch`). */
  readonly fetch?: FetchLike | undefined;
  /** Maximum retry attempts for safe retryable requests (defaults to `2`). */
  readonly maxRetries?: number | undefined;
  /** Default Organization ID (`org_...`) automatically injected into org-scoped operations unless overridden per call. */
  readonly organizationId?: string | undefined;
  /** Optional deterministic RNG `[0, 1)` used for retry backoff jitter (defaults to `Math.random`). */
  readonly random?: (() => number) | undefined;
  /** Optional abort-aware delay function used between retry attempts (defaults to abort-aware sleep). */
  readonly sleep?:
    | ((ms: number, signal?: AbortSignal) => Promise<void>)
    | undefined;
  /** Default per-attempt request timeout in milliseconds (defaults to `30000`). */
  readonly timeoutMs?: number | undefined;
  /** Custom `User-Agent` header value (defaults to `@mailquilt/sdk/0.14.0`). */
  readonly userAgent?: string | undefined;
}

/** Per-request transport overrides accepted by every generated SDK method. @public */
export interface RequestOptions {
  /** Extra headers merged onto this request. */
  readonly headers?: Readonly<Record<string, string | undefined>> | undefined;
  /**
   * Explicit `Idempotency-Key` header value. Enables safe transient retries
   * only on operations whose OpenAPI contract reads the `Idempotency-Key`
   * header (`transactional.send`). Endpoints that deduplicate via request-body
   * fields (`transactional.sendBatch` via per-item `messages[].idempotencyKey`,
   * `events.track` via `messageId`, and `events.create` via `idempotencyKey`)
   * retry only when those body keys are populated.
   */
  readonly idempotencyKey?: string | undefined;
  /** Override `maxRetries` for this single call. */
  readonly retries?: number | undefined;
  /** Caller `AbortSignal` to cancel this request and any pending retry wait. */
  readonly signal?: AbortSignal | undefined;
  /** Override per-attempt timeout in milliseconds for this single call. */
  readonly timeoutMs?: number | undefined;
}

/** Options for the low-level `client.rawRequest(...)` escape hatch. @public */
export interface RawRequestOptions extends RequestOptions {
  /** Request body (JSON value, `FormData`, `Blob`, `Uint8Array`, `ArrayBuffer`, or `string`). */
  readonly body?: RawRequestBody;
  /** Explicit `Content-Type` header for binary or text request bodies. */
  readonly contentType?: string | undefined;
  /** HTTP method. */
  readonly method:
    | "DELETE"
    | "GET"
    | "HEAD"
    | "OPTIONS"
    | "PATCH"
    | "POST"
    | "PUT";
  /** API path starting with `/` (for example `/health` or `/api/organizations/org_.../contacts`). */
  readonly path: string;
  /** Query string parameters (`undefined` entries are omitted; arrays repeat the key). */
  readonly query?: QueryParams | undefined;
  /** Expected response decoding mode (defaults to `"json"`). */
  readonly responseType?:
    | "arrayBuffer"
    | "json"
    | "raw"
    | "text"
    | "void"
    | undefined;
}

type DecodedResponse = ArrayBuffer | JsonValue | Response | string | undefined;

interface OperationCallInput {
  readonly [key: string]:
    | BinaryBody
    | FormData
    | JsonValue
    | QueryParams
    | Readonly<Record<string, string | undefined>>
    | undefined;
}

interface HttpExecutionInput {
  readonly body: RawRequestBody;
  readonly contentType: string | undefined;
  readonly descriptor: OperationDescriptor | undefined;
  readonly headers: Readonly<Record<string, string | undefined>> | undefined;
  readonly idempotencyKey: string | undefined;
  readonly method:
    | "DELETE"
    | "GET"
    | "HEAD"
    | "OPTIONS"
    | "PATCH"
    | "POST"
    | "PUT";
  readonly path: string;
  readonly query: QueryParams | undefined;
  readonly requestKind: "binary" | "json" | "none";
  readonly responseType: "arrayBuffer" | "json" | "raw" | "text" | "void";
  readonly retries: number | undefined;
  readonly signal: AbortSignal | undefined;
  readonly timeoutMs: number | undefined;
}

const compareAscii = (a: string, b: string) => {
  if (a < b) {
    return -1;
  }

  if (a > b) {
    return 1;
  }

  return 0;
};

const assertSafeHeaderName = (name: string) => {
  if (!HEADER_NAME_PATTERN.test(name)) {
    throw new Error("HTTP header name contains invalid characters.");
  }
};

const assertSafeHeaderValue = (label: string, value: string) => {
  if (HEADER_CONTROL_CHARS.test(value)) {
    throw new Error(`${label} contains invalid header control characters.`);
  }
};

const validateHeadersRecord = (
  headers: Readonly<Record<string, string | undefined>> | undefined
) => {
  if (headers === undefined) {
    return;
  }

  for (const [key, value] of Object.entries(headers)) {
    if (value === undefined) {
      continue;
    }

    assertSafeHeaderName(key);
    assertSafeHeaderValue(`Header "${key}"`, value);
  }
};

const hasAsciiControlChars = (value: string) => {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.codePointAt(index);

    if (code !== undefined && (code <= 0x1f || code === 0x7f)) {
      return true;
    }
  }

  return false;
};

const validatePathSegment = (label: string, rawValue: string) => {
  const stringValue = rawValue.trim();

  if (stringValue === "") {
    throw new Error(`${label} must not be empty.`);
  }

  if (stringValue === "." || stringValue === "..") {
    throw new Error(`${label} must not be a dot segment.`);
  }

  if (
    stringValue.includes("/") ||
    stringValue.includes("\\") ||
    stringValue.includes("?") ||
    stringValue.includes("#") ||
    hasAsciiControlChars(stringValue) ||
    ENCODED_TRAVERSAL_PATTERN.test(stringValue)
  ) {
    throw new Error(
      `${label} contains forbidden path traversal or delimiter characters.`
    );
  }

  return stringValue;
};

const normalizeRawPath = (rawPath: string) => {
  if (rawPath === "" || rawPath.trim() === "") {
    throw new Error("rawRequest path must not be empty.");
  }

  if (
    hasAsciiControlChars(rawPath) ||
    rawPath.includes("\\") ||
    rawPath.includes("?") ||
    rawPath.includes("#") ||
    ENCODED_TRAVERSAL_PATTERN.test(rawPath)
  ) {
    throw new Error(
      "rawRequest path contains forbidden control, query, fragment, or traversal characters."
    );
  }

  if (rawPath.startsWith("//") || SCHEME_PREFIX_PATTERN.test(rawPath)) {
    throw new Error(
      "rawRequest path must be a relative path and cannot override the client origin."
    );
  }

  const normalized = rawPath.startsWith("/") ? rawPath : `/${rawPath}`;

  if (normalized.startsWith("//")) {
    throw new Error(
      "rawRequest path must not start with protocol-relative slashes."
    );
  }

  for (const segment of normalized.split("/")) {
    if (segment === "." || segment === "..") {
      throw new Error("rawRequest path must not contain dot segments.");
    }
  }

  return normalized;
};

const normalizeBaseUrl = (rawBaseUrl: string) => {
  const trimmed = rawBaseUrl.trim();

  if (trimmed === "") {
    throw new Error("Mailquilt baseUrl must not be empty.");
  }

  let parsed: URL;

  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(
      "Invalid Mailquilt baseUrl. Provide an http:// or https:// URL."
    );
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(
      `Unsupported Mailquilt baseUrl protocol "${parsed.protocol}". Use http:// or https://.`
    );
  }

  if (parsed.username !== "" || parsed.password !== "") {
    throw new Error("Mailquilt baseUrl must not contain embedded credentials.");
  }

  if (parsed.search !== "" || parsed.hash !== "") {
    throw new Error(
      "Mailquilt baseUrl must not include query parameters or a URL fragment."
    );
  }

  let pathEnd = parsed.pathname.length;

  while (pathEnd > 0 && parsed.pathname[pathEnd - 1] === "/") {
    pathEnd -= 1;
  }

  const normalizedPath = parsed.pathname.slice(0, pathEnd);

  return {
    baseUrl: `${parsed.origin}${normalizedPath}`,
    origin: parsed.origin,
  };
};

const normalizeApiKey = (apiKey: string | undefined) => {
  if (apiKey === undefined) {
    return;
  }

  assertSafeHeaderValue("Mailquilt apiKey", apiKey);

  const trimmed = apiKey.trim();

  if (trimmed === "") {
    throw new Error("Mailquilt apiKey must not be empty when provided.");
  }

  return trimmed;
};

const normalizeUserAgent = (userAgent: string | undefined) => {
  if (userAgent === undefined) {
    return DEFAULT_USER_AGENT;
  }

  assertSafeHeaderValue("Mailquilt userAgent", userAgent);

  const trimmed = userAgent.trim();

  if (trimmed === "") {
    throw new Error("Mailquilt userAgent must not be empty when provided.");
  }

  return trimmed;
};

const normalizeTimeoutMs = (
  timeoutMs: number | undefined,
  fallback: number
) => {
  if (timeoutMs === undefined) {
    return fallback;
  }

  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    throw new Error("timeoutMs must be a positive finite number.");
  }

  return timeoutMs;
};

const normalizeRetries = (retries: number | undefined, fallback: number) => {
  if (retries === undefined) {
    return fallback;
  }

  if (!Number.isInteger(retries) || retries < 0) {
    throw new Error("maxRetries / retries must be a non-negative integer.");
  }

  return retries;
};

const isSignalAborted = (signal: AbortSignal | undefined) =>
  signal?.aborted === true;

const createAbortError = (signal: AbortSignal | undefined) => {
  if (signal?.reason instanceof Error) {
    return signal.reason;
  }

  return new DOMException("The operation was aborted.", "AbortError");
};

const isAbortError = (error: Error | DOMException) =>
  error.name === "AbortError";

const defaultSleep = async (ms: number, signal?: AbortSignal) => {
  if (signal?.aborted === true) {
    throw createAbortError(signal);
  }

  if (ms <= 0) {
    return;
  }

  const stream = new ReadableStream<never>({
    start(controller) {
      const onAbort = () => {
        globalThis.clearTimeout(timerId);
        controller.error(createAbortError(signal));
      };

      const timerId = globalThis.setTimeout(() => {
        signal?.removeEventListener("abort", onAbort);
        controller.close();
      }, ms);

      signal?.addEventListener("abort", onAbort, { once: true });
    },
  });

  await stream.getReader().read();
};

const clampRetryAfterSeconds = (seconds: number) => {
  if (!Number.isFinite(seconds) || seconds < 0) {
    return null;
  }

  return Math.min(MAX_RETRY_AFTER_SECONDS, Math.ceil(seconds));
};

const parseRetryAfterSeconds = (headerValue: string | null) => {
  if (headerValue === null) {
    return null;
  }

  const trimmed = headerValue.trim();

  if (trimmed === "") {
    return null;
  }

  if (POSITIVE_INTEGER_PATTERN.test(trimmed)) {
    return clampRetryAfterSeconds(Number(trimmed));
  }

  if (BARE_SIGNED_NUMBER_PATTERN.test(trimmed)) {
    return null;
  }

  const targetMs = Date.parse(trimmed);

  if (!Number.isFinite(targetMs)) {
    return null;
  }

  return clampRetryAfterSeconds(Math.max(0, (targetMs - Date.now()) / 1000));
};

const computeRetryDelayMs = (
  attempt: number,
  retryAfterSeconds: number | null,
  random: () => number
) => {
  if (
    retryAfterSeconds !== null &&
    Number.isFinite(retryAfterSeconds) &&
    retryAfterSeconds >= 0
  ) {
    return Math.min(MAX_RETRY_DELAY_MS, Math.round(retryAfterSeconds * 1000));
  }

  const exponential = Math.min(MAX_BACKOFF_MS, BASE_BACKOFF_MS * 2 ** attempt);
  const jitterFactor = 0.5 + 0.5 * Math.min(1, Math.max(0, random()));

  return Math.min(MAX_RETRY_DELAY_MS, Math.round(exponential * jitterFactor));
};

const substitutePathParams = (
  operationId: string,
  templatePath: string,
  pathParamNames: readonly string[],
  rawParams: OperationCallInput,
  defaultOrganizationId: string | undefined
) => {
  let resolved = templatePath;

  for (const name of pathParamNames) {
    const rawValue =
      rawParams[name] ??
      (name === "organizationId" ? defaultOrganizationId : undefined);

    if (rawValue === undefined || rawValue === null) {
      if (name === "organizationId") {
        throw new Error(
          `Operation "${operationId}" requires "organizationId". Pass it in the call parameters or set default organizationId on MailquiltClient.`
        );
      }

      throw new Error(
        `Operation "${operationId}" requires path parameter "${name}".`
      );
    }

    const safeSegment = validatePathSegment(
      `Path parameter "${name}" for operation "${operationId}"`,
      String(rawValue)
    );

    resolved = resolved.replace(`{${name}}`, encodeURIComponent(safeSegment));
  }

  return resolved;
};

const buildQueryString = (query: QueryParams | undefined) => {
  if (query === undefined) {
    return "";
  }

  const searchParams = new URLSearchParams();

  const entries = Object.entries(query).toSorted(([a], [b]) =>
    compareAscii(a, b)
  );

  for (const [key, value] of entries) {
    if (value === undefined) {
      continue;
    }

    if (Array.isArray(value)) {
      for (const item of value) {
        if (item !== undefined) {
          searchParams.append(key, String(item));
        }
      }

      continue;
    }

    searchParams.append(key, String(value));
  }

  const serialized = searchParams.toString();

  return serialized === "" ? "" : `?${serialized}`;
};

const isFormDataBody = (value: RawRequestBody): value is FormData =>
  typeof FormData !== "undefined" && value instanceof FormData;

const isBinaryBodyObject = (
  value: RawRequestBody
): value is ArrayBuffer | Blob | Uint8Array =>
  value instanceof Blob ||
  value instanceof Uint8Array ||
  value instanceof ArrayBuffer;

const serializeBody = (
  body: RawRequestBody,
  explicitContentType: string | undefined,
  requestKind: "binary" | "json" | "none",
  headers: Headers
) => {
  if (explicitContentType !== undefined) {
    assertSafeHeaderValue("Content-Type", explicitContentType);
  }

  if (body === undefined) {
    return;
  }

  if (isFormDataBody(body)) {
    return body satisfies BodyInit;
  }

  if (isBinaryBodyObject(body)) {
    if (explicitContentType !== undefined) {
      headers.set("content-type", explicitContentType);
    } else if (!headers.has("content-type")) {
      const inferredType =
        body instanceof Blob && body.type !== ""
          ? body.type
          : "application/octet-stream";

      assertSafeHeaderValue("Content-Type", inferredType);
      headers.set("content-type", inferredType);
    }

    if (body instanceof Uint8Array) {
      return new Uint8Array(body) satisfies BodyInit;
    }

    return body satisfies BodyInit;
  }

  if (requestKind === "binary" && isStringValue(body)) {
    if (explicitContentType !== undefined) {
      headers.set("content-type", explicitContentType);
    } else if (!headers.has("content-type")) {
      headers.set("content-type", "text/plain");
    }

    return body satisfies BodyInit;
  }

  if (explicitContentType !== undefined) {
    headers.set("content-type", explicitContentType);
  } else if (!headers.has("content-type")) {
    headers.set("content-type", "application/json");
  }

  if (
    explicitContentType !== undefined &&
    !explicitContentType.includes("json") &&
    isStringValue(body)
  ) {
    return body satisfies BodyInit;
  }

  return JSON.stringify(body) satisfies BodyInit;
};

const extractErrorCode = (body: JsonObject, status: number) => {
  const { _tag: tag, code, error } = body;

  if (isStringValue(tag) && tag !== "") {
    return tag;
  }

  if (isStringValue(error) && error !== "") {
    return error;
  }

  if (isStringValue(code) && code !== "") {
    return code;
  }

  return `HTTP_${String(status)}`;
};

const extractErrorMessage = (
  body: JsonObject,
  code: string,
  status: number
) => {
  const { detail, message } = body;

  if (isStringValue(detail) && detail !== "") {
    return detail;
  }

  if (isStringValue(message) && message !== "") {
    return message;
  }

  return `${code} (HTTP ${String(status)})`;
};

const scrubSecretFromText = (text: string, apiKey: string | undefined) => {
  if (apiKey === undefined || apiKey === "" || !text.includes(apiKey)) {
    return text;
  }

  return text.replaceAll(apiKey, "[redacted]");
};

const scrubSecretFromJson: (
  value: JsonValue | undefined,
  apiKey: string | undefined
) => JsonValue | undefined = (value, apiKey) => {
  if (value === undefined || apiKey === undefined || apiKey === "") {
    return value;
  }

  if (isStringValue(value)) {
    return scrubSecretFromText(value, apiKey);
  }

  if (Array.isArray(value)) {
    return value.map((item) => scrubSecretFromJson(item, apiKey) ?? null);
  }

  if (isJsonObject(value)) {
    const out: Record<string, JsonValue | undefined> = {};

    for (const [key, entry] of Object.entries(value)) {
      out[key] = scrubSecretFromJson(entry, apiKey);
    }

    return out;
  }

  return value;
};

const readResponseBodyAsJsonValue = async (response: Response) => {
  const text = await response.text();

  if (text === "") {
    return;
  }

  const contentType = response.headers.get("content-type") ?? "";

  if (contentType.includes("json")) {
    const parsed = parseJsonText(text);

    return parsed.ok ? parsed.value : text;
  }

  return text;
};

const decodeApiError = async (
  response: Response,
  method: string,
  path: string,
  apiKey: string | undefined
) => {
  const retryAfterFromHeader = parseRetryAfterSeconds(
    response.headers.get("retry-after")
  );

  const requestId =
    response.headers.get("x-request-id") ??
    response.headers.get("request-id") ??
    null;

  const parsedBody = scrubSecretFromJson(
    await readResponseBodyAsJsonValue(response),
    apiKey
  );

  let code = `HTTP_${String(response.status)}`;

  let message =
    response.statusText ||
    `Mailquilt API returned HTTP ${String(response.status)}.`;

  let retryAfterSeconds = retryAfterFromHeader;

  if (isJsonObject(parsedBody)) {
    code = extractErrorCode(parsedBody, response.status);
    message = extractErrorMessage(parsedBody, code, response.status);

    if (
      retryAfterSeconds === null &&
      isNumberValue(parsedBody.retryAfterSeconds)
    ) {
      retryAfterSeconds = clampRetryAfterSeconds(parsedBody.retryAfterSeconds);
    }
  } else if (isStringValue(parsedBody) && parsedBody.trim() !== "") {
    message = parsedBody.trim().slice(0, 500);
  }

  return new MailquiltApiError({
    code: scrubSecretFromText(code, apiKey),
    details: parsedBody,
    isRetryable: RETRYABLE_STATUS_CODES.has(response.status),
    message: scrubSecretFromText(message, apiKey),
    method,
    path,
    requestId,
    retryAfterSeconds,
    status: response.status,
  });
};

const decodeSuccessResponse = async (
  response: Response,
  responseType: "arrayBuffer" | "json" | "raw" | "text" | "void",
  method: string,
  path: string
) => {
  if (responseType === "raw") {
    return response satisfies DecodedResponse;
  }

  const isEmptyStatus = response.status === 204 || response.status === 205;
  const isZeroLength = response.headers.get("content-length") === "0";

  if (responseType === "void" || isEmptyStatus) {
    if (response.body !== null) {
      await response.body.cancel().catch(() => null);
    }

    return;
  }

  if (responseType === "arrayBuffer") {
    if (isZeroLength) {
      if (response.body !== null) {
        await response.body.cancel().catch(() => null);
      }

      return new ArrayBuffer(0) satisfies DecodedResponse;
    }

    return (await response.arrayBuffer()) satisfies DecodedResponse;
  }

  if (responseType === "text") {
    if (isZeroLength) {
      if (response.body !== null) {
        await response.body.cancel().catch(() => null);
      }

      return "" satisfies DecodedResponse;
    }

    return (await response.text()) satisfies DecodedResponse;
  }

  if (isZeroLength) {
    if (response.body !== null) {
      await response.body.cancel().catch(() => null);
    }

    return;
  }

  const text = await response.text();

  if (text === "") {
    return;
  }

  const parsed = parseJsonText(text);

  if (!parsed.ok) {
    throw new MailquiltApiError({
      code: "InvalidResponse",
      isRetryable: false,
      message: `Expected JSON response from ${method} ${path}, received invalid JSON.`,
      method,
      path,
      requestId:
        response.headers.get("x-request-id") ??
        response.headers.get("request-id") ??
        null,
      retryAfterSeconds: null,
      status: response.status,
    });
  }

  return parsed.value satisfies DecodedResponse;
};

const createAttemptSignal = (
  callerSignal: AbortSignal | undefined,
  timeoutMs: number
) => {
  const controller = new AbortController();
  let timedOut = false;

  const onCallerAbort = () => {
    controller.abort(createAbortError(callerSignal));
  };

  if (callerSignal?.aborted === true) {
    onCallerAbort();
  } else {
    callerSignal?.addEventListener("abort", onCallerAbort, { once: true });
  }

  const timerId = globalThis.setTimeout(() => {
    timedOut = true;
    controller.abort(
      new DOMException(
        `Request timed out after ${String(timeoutMs)}ms.`,
        "TimeoutError"
      )
    );
  }, timeoutMs);

  const cleanup = () => {
    globalThis.clearTimeout(timerId);
    callerSignal?.removeEventListener("abort", onCallerAbort);
  };

  return {
    cleanup,
    didTimeout: () => timedOut,
    signal: controller.signal,
  };
};

const buildRequestHeaders = (input: {
  readonly apiKey: string | undefined;
  readonly defaultHeaders: Readonly<Record<string, string>>;
  readonly extraHeaders:
    | Readonly<Record<string, string | undefined>>
    | undefined;
  readonly idempotencyKey: string | undefined;
  readonly userAgent: string;
}) => {
  validateHeadersRecord(input.extraHeaders);

  if (input.idempotencyKey !== undefined) {
    assertSafeHeaderValue("idempotencyKey", input.idempotencyKey);
  }

  const headers = new Headers();

  headers.set("accept", "application/json, text/csv;q=0.9, text/plain;q=0.8");
  headers.set("user-agent", input.userAgent);

  for (const [key, value] of Object.entries(input.defaultHeaders)) {
    headers.set(key, value);
  }

  if (input.extraHeaders !== undefined) {
    for (const [key, value] of Object.entries(input.extraHeaders)) {
      if (value !== undefined) {
        headers.set(key, value);
      }
    }
  }

  if (
    input.idempotencyKey !== undefined &&
    input.idempotencyKey.trim() !== ""
  ) {
    headers.set("idempotency-key", input.idempotencyKey.trim());
  }

  if (input.apiKey !== undefined) {
    headers.set("authorization", `Bearer ${input.apiKey}`);
  }

  return headers;
};

const extractParamHeaders = (
  paramsRecord: OperationCallInput,
  optionHeaders: Readonly<Record<string, string | undefined>> | undefined
) => {
  const paramHeaders: Record<string, string | undefined> = {};
  const rawHeaders = paramsRecord.headers;

  if (isJsonObject(rawHeaders)) {
    for (const [key, value] of Object.entries(rawHeaders)) {
      if (value !== undefined) {
        paramHeaders[key] = String(value);
      }
    }
  }

  return {
    ...paramHeaders,
    ...optionHeaders,
  };
};

const resolveContentType = (
  paramsRecord: OperationCallInput,
  descriptor: OperationDescriptor
) => {
  if (isStringValue(paramsRecord.contentType)) {
    return paramsRecord.contentType;
  }

  if (descriptor.requestKind === "binary") {
    if (paramsRecord.body instanceof Blob && paramsRecord.body.type !== "") {
      return paramsRecord.body.type;
    }

    return descriptor.requestContentTypes[0];
  }
};

type DynamicMethod = (
  params?: OperationCallInput,
  options?: RequestOptions
) => Promise<DecodedResponse>;

const hasNonEmptyString = (value: JsonValue | undefined) =>
  isStringValue(value) && value.trim() !== "";

const hasAllBatchItemIdempotencyKeys = (body: RawRequestBody) => {
  if (!isJsonObject(body) || !Array.isArray(body.messages)) {
    return false;
  }

  return (
    body.messages.length > 0 &&
    body.messages.every(
      (item) => isJsonObject(item) && hasNonEmptyString(item.idempotencyKey)
    )
  );
};

const isDescriptorRetrySafe = (
  descriptor: OperationDescriptor,
  body: RawRequestBody,
  hasIdempotencyKeyHeader: boolean
) => {
  if (IDEMPOTENT_METHODS.has(descriptor.method)) {
    return true;
  }

  if (
    hasIdempotencyKeyHeader &&
    descriptor.headerParamNames.includes("idempotency-key")
  ) {
    return true;
  }

  switch (descriptor.operationId) {
    case "transactional.sendBatch": {
      return hasAllBatchItemIdempotencyKeys(body);
    }

    case "events.track": {
      return isJsonObject(body) && hasNonEmptyString(body.messageId);
    }

    case "events.create": {
      return isJsonObject(body) && hasNonEmptyString(body.idempotencyKey);
    }

    default: {
      return false;
    }
  }
};

const resolveFetchImpl = (customFetch: FetchLike | undefined) => {
  if (customFetch === undefined) {
    return (input: RequestInfo | URL, init?: RequestInit) =>
      globalThis.fetch(input, init);
  }

  if (customFetch === globalThis.fetch) {
    return (input: RequestInfo | URL, init?: RequestInit) =>
      customFetch.call(globalThis, input, init);
  }

  return customFetch;
};

const bindNamespaces = (
  target: MailquiltClient,
  execute: (
    operationId: MailquiltOperationId,
    params: OperationCallInput | undefined,
    options: RequestOptions | undefined
  ) => Promise<DecodedResponse>
) => {
  for (const [tag, methods] of Object.entries(TAG_OPERATIONS)) {
    const group: Record<string, DynamicMethod> = {};

    for (const [methodName, operationId] of Object.entries(methods)) {
      group[methodName] = (params, options) =>
        execute(operationId, params, options);
    }

    Reflect.set(target, tag, group);
  }
};

/**
 * Zero-dependency typed client for Mailquilt's bearer-authenticated HTTP API
 * covering all 17 resource namespaces and 149 OpenAPI operations.
 * @public
 */
export class MailquiltClient implements MailquiltResources<RequestOptions> {
  readonly analytics!: MailquiltResources<RequestOptions>["analytics"];
  readonly automations!: MailquiltResources<RequestOptions>["automations"];
  readonly campaigns!: MailquiltResources<RequestOptions>["campaigns"];
  readonly contactFields!: MailquiltResources<RequestOptions>["contactFields"];
  readonly contactImports!: MailquiltResources<RequestOptions>["contactImports"];
  readonly contacts!: MailquiltResources<RequestOptions>["contacts"];
  readonly contentBlocks!: MailquiltResources<RequestOptions>["contentBlocks"];
  readonly events!: MailquiltResources<RequestOptions>["events"];
  readonly images!: MailquiltResources<RequestOptions>["images"];
  readonly lists!: MailquiltResources<RequestOptions>["lists"];
  readonly outboundWebhooks!: MailquiltResources<RequestOptions>["outboundWebhooks"];
  readonly segments!: MailquiltResources<RequestOptions>["segments"];
  readonly sunsetPolicies!: MailquiltResources<RequestOptions>["sunsetPolicies"];
  readonly suppressions!: MailquiltResources<RequestOptions>["suppressions"];
  readonly tags!: MailquiltResources<RequestOptions>["tags"];
  readonly templates!: MailquiltResources<RequestOptions>["templates"];
  readonly transactional!: MailquiltResources<RequestOptions>["transactional"];

  readonly #apiKey: string | undefined;
  readonly #baseOrigin: string;
  readonly #baseUrl: string;
  readonly #defaultHeaders: Readonly<Record<string, string>>;
  readonly #defaultOrganizationId: string | undefined;
  readonly #fetchImpl: FetchLike;
  readonly #maxRetries: number;
  readonly #random: () => number;
  readonly #sleep: (ms: number, signal?: AbortSignal) => Promise<void>;
  readonly #timeoutMs: number;
  readonly #userAgent: string;

  constructor(options: MailquiltClientOptions) {
    const normalized = normalizeBaseUrl(options.baseUrl);

    this.#baseUrl = normalized.baseUrl;
    this.#baseOrigin = normalized.origin;
    this.#apiKey = normalizeApiKey(options.apiKey);

    if (options.organizationId === undefined) {
      this.#defaultOrganizationId = undefined;
    } else {
      const trimmedOrg = options.organizationId.trim();

      this.#defaultOrganizationId =
        trimmedOrg === ""
          ? undefined
          : validatePathSegment("Mailquilt organizationId", trimmedOrg);
    }

    validateHeadersRecord(options.defaultHeaders);

    this.#fetchImpl = resolveFetchImpl(options.fetch);
    this.#timeoutMs = normalizeTimeoutMs(options.timeoutMs, DEFAULT_TIMEOUT_MS);
    this.#maxRetries = normalizeRetries(
      options.maxRetries,
      DEFAULT_MAX_RETRIES
    );
    this.#defaultHeaders = { ...options.defaultHeaders };
    this.#userAgent = normalizeUserAgent(options.userAgent);
    this.#sleep = options.sleep ?? defaultSleep;
    this.#random = options.random ?? Math.random;

    bindNamespaces(this, (operationId, params, reqOptions) =>
      this.#dispatchOperation(operationId, params, reqOptions)
    );
  }

  /** Normalized Mailquilt base URL without trailing slash. */
  get baseUrl() {
    return this.#baseUrl;
  }

  /** Configured default Organization ID, if any. */
  get organizationId() {
    return this.#defaultOrganizationId;
  }

  /**
   * Executes any generated bearer-authenticated OpenAPI operation by exact
   * `operationId` with full request and response type safety.
   */
  request<TId extends MailquiltOperationId>(
    operationId: TId,
    ...args: MailquiltOperations[TId]["hasRequiredParams"] extends true
      ? [params: MailquiltOperationParams<TId>, options?: RequestOptions]
      : [params?: MailquiltOperationParams<TId>, options?: RequestOptions]
  ) {
    const [rawParams, options] = args;

    // SAFETY: Operation parameters generated from OpenAPI conform to `OperationCallInput` at runtime.
    const normalizedParams = isJsonObject(rawParams)
      ? (rawParams as OperationCallInput)
      : undefined;

    // SAFETY: `#dispatchOperation` decodes the response according to `OPERATION_DESCRIPTORS[operationId].responseKind`.
    return this.#dispatchOperation(
      operationId,
      normalizedParams,
      options
    ) as Promise<MailquiltOperationResponse<TId>>;
  }

  /**
   * Low-level escape hatch for calling arbitrary Mailquilt endpoints (such as
   * `/health` or future routes) with the client's authentication, timeout,
   * and error decoding. Only idempotent methods (`GET`, `HEAD`, `OPTIONS`)
   * are retried automatically because arbitrary paths are not guaranteed to
   * enforce the `Idempotency-Key` header.
   */
  async rawRequest<TResponse = JsonValue>(options: RawRequestOptions) {
    const path = normalizeRawPath(options.path);
    let requestKind: "binary" | "json" | "none" = "none";

    if (options.body !== undefined) {
      const isNonJsonContentType =
        options.contentType !== undefined &&
        !options.contentType.includes("json");

      requestKind =
        isFormDataBody(options.body) ||
        isBinaryBodyObject(options.body) ||
        isNonJsonContentType
          ? "binary"
          : "json";
    }

    // SAFETY: Caller specifies `TResponse` matching the requested raw endpoint contract.
    return (await this.#executeHttp({
      body: options.body,
      contentType: options.contentType,
      descriptor: undefined,
      headers: options.headers,
      idempotencyKey: options.idempotencyKey,
      method: options.method,
      path,
      query: options.query,
      requestKind,
      responseType: options.responseType ?? "json",
      retries: options.retries,
      signal: options.signal,
      timeoutMs: options.timeoutMs,
    })) as TResponse;
  }

  async #dispatchOperation(
    operationId: MailquiltOperationId,
    rawParams: OperationCallInput | undefined,
    options: RequestOptions | undefined
  ) {
    const descriptor: OperationDescriptor | undefined =
      OPERATION_DESCRIPTORS[operationId];

    if (descriptor === undefined) {
      throw new Error(
        `Unknown Mailquilt OpenAPI operationId: "${String(operationId)}".`
      );
    }

    const paramsRecord = rawParams ?? {};

    const resolvedPath = substitutePathParams(
      descriptor.operationId,
      descriptor.path,
      descriptor.pathParamNames,
      paramsRecord,
      this.#defaultOrganizationId
    );

    let query: QueryParams | undefined;

    if (isJsonObject(paramsRecord.query)) {
      // SAFETY: OpenAPI query parameter objects contain only scalar or scalar-array `QueryParams` values.
      query = paramsRecord.query as QueryParams;
    }

    const mergedHeaders = extractParamHeaders(paramsRecord, options?.headers);
    const explicitContentType = resolveContentType(paramsRecord, descriptor);

    // SAFETY: Generated operation `body` fields conform to `RawRequestBody`.
    const body = paramsRecord.body as RawRequestBody;

    return await this.#executeHttp({
      body,
      contentType: explicitContentType,
      descriptor,
      headers: mergedHeaders,
      idempotencyKey: options?.idempotencyKey,
      method: descriptor.method,
      path: resolvedPath,
      query,
      requestKind: descriptor.requestKind,
      responseType: descriptor.responseKind,
      retries: options?.retries,
      signal: options?.signal,
      timeoutMs: options?.timeoutMs,
    });
  }

  async #executeHttp(input: HttpExecutionInput) {
    const maxRetries = normalizeRetries(input.retries, this.#maxRetries);
    const timeoutMs = normalizeTimeoutMs(input.timeoutMs, this.#timeoutMs);
    const queryString = buildQueryString(input.query);
    const url = `${this.#baseUrl}${input.path}${queryString}`;

    if (new URL(url).origin !== this.#baseOrigin) {
      throw new Error(
        "Resolved request URL origin does not match configured Mailquilt baseUrl."
      );
    }

    const headers = buildRequestHeaders({
      apiKey: this.#apiKey,
      defaultHeaders: this.#defaultHeaders,
      extraHeaders: input.headers,
      idempotencyKey: input.idempotencyKey,
      userAgent: this.#userAgent,
    });

    const serializedBody = serializeBody(
      input.body,
      input.contentType,
      input.requestKind,
      headers
    );

    const hasIdempotencyKey =
      (headers.get("idempotency-key")?.trim() ?? "") !== "";

    const canRetry =
      input.descriptor === undefined
        ? IDEMPOTENT_METHODS.has(input.method)
        : isDescriptorRetrySafe(
            input.descriptor,
            input.body,
            hasIdempotencyKey
          );

    const attemptRequest: (
      attempt: number
    ) => Promise<DecodedResponse> = async (attempt) => {
      if (isSignalAborted(input.signal)) {
        throw createAbortError(input.signal);
      }

      const { cleanup, didTimeout, signal } = createAttemptSignal(
        input.signal,
        timeoutMs
      );

      const requestInit: RequestInit =
        serializedBody === undefined
          ? {
              headers,
              method: input.method,
              signal,
            }
          : {
              body: serializedBody,
              headers,
              method: input.method,
              signal,
            };

      let apiErrorToRetry: MailquiltApiError | null = null;
      let retryTransportDelayMs: number | null = null;

      try {
        const fetchImpl = this.#fetchImpl;
        const response = await fetchImpl(url, requestInit);

        if (response.ok) {
          return await decodeSuccessResponse(
            response,
            input.responseType,
            input.method,
            input.path
          );
        }

        const apiError = await decodeApiError(
          response,
          input.method,
          input.path,
          this.#apiKey
        );

        if (canRetry && apiError.isRetryable && attempt < maxRetries) {
          apiErrorToRetry = apiError;
        } else {
          throw apiError;
        }
      } catch (error) {
        if (error instanceof MailquiltApiError) {
          throw error;
        }

        if (isSignalAborted(input.signal)) {
          throw createAbortError(input.signal);
        }

        const normalizedError =
          error instanceof Error || error instanceof DOMException
            ? error
            : new Error(String(error));

        const isTransient = didTimeout() || !isAbortError(normalizedError);

        if (canRetry && isTransient && attempt < maxRetries) {
          retryTransportDelayMs = computeRetryDelayMs(
            attempt,
            null,
            this.#random
          );
        } else {
          throw normalizedError;
        }
      } finally {
        cleanup();
      }

      if (apiErrorToRetry !== null) {
        const delayMs = computeRetryDelayMs(
          attempt,
          apiErrorToRetry.retryAfterSeconds,
          this.#random
        );

        await this.#sleep(delayMs, input.signal);

        return await attemptRequest(attempt + 1);
      }

      if (retryTransportDelayMs !== null) {
        await this.#sleep(retryTransportDelayMs, input.signal);

        return await attemptRequest(attempt + 1);
      }
    };

    return await attemptRequest(0);
  }
}

/**
 * Creates a configured, zero-dependency `MailquiltClient` instance.
 * @public
 */
export const createMailquiltClient = (options: MailquiltClientOptions) =>
  new MailquiltClient(options);
