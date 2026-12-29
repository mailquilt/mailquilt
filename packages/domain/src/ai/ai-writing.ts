import { Option, Schema } from "effect";
import { HttpClientRequest } from "effect/http";

import { IntegrationApiKey } from "../address-checks/integration.ts";
import { noNulCharacters } from "../shared/no-nul-characters.ts";

/** Supported AI writing provider presets (routed over 2 wire protocols). */
export const AI_WRITING_PROVIDERS = [
  "openrouter",
  "openai-compatible",
  "openai",
  "gemini",
  "anthropic",
] as const;

/** Schema for supported AI writing provider presets. */
export const AiWritingProviderSchema = Schema.Literals(AI_WRITING_PROVIDERS);

export type AiWritingProvider = typeof AiWritingProviderSchema.Type;

const AiWritingWireSchema = Schema.Literals(["openai-compatible", "anthropic"]);

type AiWritingWire = typeof AiWritingWireSchema.Type;

/** Static metadata for each supported AI writing provider preset. */
export interface AiWritingProviderInfo {
  readonly defaultBaseUrl: string | null;
  readonly displayHost: string | null;
  readonly keyPlaceholder: string;
  readonly label: string;
  readonly modelPlaceholder: string;
  readonly recommended?: true;
  readonly requiresBaseUrl: boolean;
  readonly wire: AiWritingWire;
}

/** Provider preset metadata shared by API validation, outbound proxy, and dashboard UI. */
export const AI_WRITING_PROVIDER_INFO: Readonly<
  Record<AiWritingProvider, AiWritingProviderInfo>
> = {
  anthropic: {
    defaultBaseUrl: "https://api.anthropic.com/v1/messages",
    displayHost: "api.anthropic.com",
    keyPlaceholder: "sk-ant-...",
    label: "Anthropic",
    modelPlaceholder: "claude-sonnet-4-20250514",
    requiresBaseUrl: false,
    wire: "anthropic",
  },
  gemini: {
    defaultBaseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    displayHost: "generativelanguage.googleapis.com",
    keyPlaceholder: "AIza...",
    label: "Google Gemini",
    modelPlaceholder: "gemini-2.5-flash",
    requiresBaseUrl: false,
    wire: "openai-compatible",
  },
  openai: {
    defaultBaseUrl: "https://api.openai.com/v1",
    displayHost: "api.openai.com",
    keyPlaceholder: "sk-proj-...",
    label: "OpenAI",
    modelPlaceholder: "gpt-4.1-mini",
    requiresBaseUrl: false,
    wire: "openai-compatible",
  },
  "openai-compatible": {
    defaultBaseUrl: null,
    displayHost: null,
    keyPlaceholder: "Paste API key or gateway token",
    label: "OpenAI-compatible / AI Gateway",
    modelPlaceholder: "your-model-id",
    requiresBaseUrl: true,
    wire: "openai-compatible",
  },
  openrouter: {
    defaultBaseUrl: "https://openrouter.ai/api/v1",
    displayHost: "openrouter.ai",
    keyPlaceholder: "sk-or-v1-...",
    label: "OpenRouter",
    modelPlaceholder: "anthropic/claude-sonnet-4",
    recommended: true,
    requiresBaseUrl: false,
    wire: "openai-compatible",
  },
};

/** Per-user rate limit for testing or saving AI writing credentials. */
export const AI_WRITING_TEST_LIMIT = { max: 20, minutes: 10 } as const;

/** Per-organization-user rate limit for AI writing completions. */
export const AI_WRITING_COMPLETE_LIMIT = { max: 60, minutes: 10 } as const;

const MAX_AI_WRITING_MODEL_LENGTH = 128;
const MAX_AI_WRITING_BASE_URL_LENGTH = 512;
const MAX_AI_SYSTEM_PROMPT_LENGTH = 65_536;
const MAX_AI_USER_PROMPT_LENGTH = 262_144;
const MAX_AI_SCHEMA_NAME_LENGTH = 128;

const MODEL_ID_PATTERN = /^[\u0021-\u007E]+$/u;
const SCHEMA_NAME_PATTERN = /^[\u0021-\u007E]+$/u;
const HTTP_PORT = 80;
const HTTPS_PORT = 443;

const hasControlOrWhitespace = (value: string) => {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.codePointAt(index) ?? 0;

    if (code <= 0x20 || code === 0x7f) {
      return true;
    }
  }

  return false;
};

interface ParsedAiWritingBaseUrl {
  readonly hostname: string;
  readonly normalizedUrl: string;
  readonly ok: true;
  readonly path: string;
  readonly port: number;
  readonly protocol: "http:" | "https:";
}

const validateParsedAiUrl = (
  parsed: NonNullable<
    Option.Option.Value<ReturnType<typeof HttpClientRequest.toUrl>>
  >,
  allowHttp: boolean
) => {
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    return {
      ok: false as const,
      reason: "Provider base URL must start with https://.",
    };
  }

  if (parsed.protocol === "http:" && !allowHttp) {
    return {
      ok: false as const,
      reason:
        "Provider base URL must use https:// when private networks are blocked.",
    };
  }

  if (parsed.username !== "" || parsed.password !== "") {
    return {
      ok: false as const,
      reason: "Provider base URL must not contain embedded credentials.",
    };
  }

  if (parsed.search !== "" || parsed.hash !== "") {
    return {
      ok: false as const,
      reason: "Provider base URL must not include a query string or fragment.",
    };
  }

  if (parsed.hostname.length === 0) {
    return { ok: false as const, reason: "Enter a valid provider base URL." };
  }

  return { ok: true as const };
};

const stripTrailingSlashes = (value: string) => {
  let end = value.length;

  while (end > 0 && value[end - 1] === "/") {
    end -= 1;
  }

  return value.slice(0, end);
};

const hasPathTraversal = (rawUrl: string) => {
  const lowered = rawUrl.toLowerCase();

  if (
    lowered.includes("%2e") ||
    lowered.includes("%2f") ||
    lowered.includes("%5c")
  ) {
    return true;
  }

  const schemeEnd = rawUrl.indexOf("://");

  if (schemeEnd === -1) {
    return false;
  }

  const pathStart = rawUrl.indexOf("/", schemeEnd + 3);

  if (pathStart === -1) {
    return false;
  }

  const rawPath = rawUrl.slice(pathStart);

  return rawPath.split("/").some((segment) => segment === "..");
};

const validateRawBaseUrl = (trimmed: string) => {
  if (
    trimmed.length === 0 ||
    trimmed.length > MAX_AI_WRITING_BASE_URL_LENGTH ||
    hasControlOrWhitespace(trimmed) ||
    trimmed.includes("\\")
  ) {
    return "Enter a valid provider base URL without spaces.";
  }

  if (trimmed.includes("?") || trimmed.includes("#")) {
    return "Provider base URL must not include a query string or fragment.";
  }

  if (hasPathTraversal(trimmed)) {
    return "Provider base URL must not contain path traversal segments.";
  }

  return null;
};

/**
 * Validates and normalizes an AI provider base URL. Rejects embedded
 * credentials, query strings, fragments, backslashes, path traversal segments,
 * control characters, and non-HTTPS schemes unless `allowHttp` is explicitly
 * enabled (self-hosted private-network runners such as Ollama/vLLM).
 */
export const parseAiWritingBaseUrl = (
  rawUrl: string,
  options?: { readonly allowHttp?: boolean | undefined }
) => {
  const trimmed = rawUrl.trim();
  const rawError = validateRawBaseUrl(trimmed);

  if (rawError !== null) {
    return {
      ok: false as const,
      reason: rawError,
    };
  }

  const parsedOption = HttpClientRequest.toUrl(HttpClientRequest.get(trimmed));

  if (Option.isNone(parsedOption)) {
    return { ok: false as const, reason: "Enter a valid provider base URL." };
  }

  const parsed = parsedOption.value;

  const checked = validateParsedAiUrl(parsed, options?.allowHttp === true);

  if (!checked.ok) {
    return checked;
  }

  const defaultPort = parsed.protocol === "https:" ? HTTPS_PORT : HTTP_PORT;
  const port = parsed.port === "" ? defaultPort : Number(parsed.port);

  if (!Number.isInteger(port) || port <= 0 || port > 65_535) {
    return {
      ok: false as const,
      reason: "Provider base URL has an invalid port.",
    };
  }

  const rawHostname = parsed.hostname;

  const hostname =
    rawHostname.startsWith("[") && rawHostname.endsWith("]")
      ? rawHostname.slice(1, -1)
      : rawHostname;

  const strippedPath = stripTrailingSlashes(parsed.pathname);
  const path = strippedPath === "" ? "/" : strippedPath;
  const portSuffix = parsed.port === "" ? "" : `:${parsed.port}`;
  const normalizedUrl = `${parsed.protocol}//${rawHostname}${portSuffix}${strippedPath}`;

  if (normalizedUrl.length > MAX_AI_WRITING_BASE_URL_LENGTH) {
    return {
      ok: false as const,
      reason: `Provider base URL must be at most ${MAX_AI_WRITING_BASE_URL_LENGTH} characters after normalization.`,
    };
  }

  const protocol: "http:" | "https:" =
    parsed.protocol === "https:" ? "https:" : "http:";

  return {
    hostname,
    normalizedUrl,
    ok: true as const,
    path,
    port,
    protocol,
  } satisfies ParsedAiWritingBaseUrl;
};

/**
 * Formats a non-secret display mask for a write-only AI API key (never reveals
 * more than the leading prefix and trailing 4 characters on long keys).
 */
export const formatAiWritingKeyHint = (rawKey: string) => {
  const trimmed = rawKey.trim();

  if (trimmed.length >= 20) {
    return `${trimmed.slice(0, 6)}••••${trimmed.slice(-4)}`;
  }

  if (trimmed.length >= 12) {
    return `••••${trimmed.slice(-4)}`;
  }

  return "••••••••";
};

/** Free-text model ID (e.g. `anthropic/claude-sonnet-4`, `gpt-4.1-mini`). */
export const AiWritingModelId = Schema.Trim.check(
  Schema.isNonEmpty({ message: "Enter a model ID." }),
  Schema.isMaxLength(MAX_AI_WRITING_MODEL_LENGTH, {
    message: `Use at most ${MAX_AI_WRITING_MODEL_LENGTH} characters.`,
  }),
  Schema.isPattern(MODEL_ID_PATTERN, {
    message: "Use only printable ASCII characters without spaces.",
  }),
  noNulCharacters
);

/** Optional custom base URL input validated syntactically; scheme/IP policy is checked by OutboundGuard. */
export const AiWritingBaseUrl = Schema.Trim.check(
  Schema.isNonEmpty({ message: "Enter a base URL." }),
  Schema.isMaxLength(MAX_AI_WRITING_BASE_URL_LENGTH, {
    message: `Use at most ${MAX_AI_WRITING_BASE_URL_LENGTH} characters.`,
  }),
  noNulCharacters,
  Schema.makeFilter(
    (value) => parseAiWritingBaseUrl(value, { allowHttp: true }).ok,
    {
      message:
        "Enter a valid https:// (or local http://) base URL without credentials, query string, or fragment.",
    }
  )
);

/**
 * Non-secret AI writing integration status returned to Organization members.
 * Never returns the stored API key.
 */
export class AiWritingIntegrationStatus extends Schema.Class<AiWritingIntegrationStatus>(
  "AiWritingIntegrationStatus"
)({
  baseUrl: Schema.NullOr(Schema.String),
  configured: Schema.Boolean,
  enabled: Schema.Boolean,
  keyHint: Schema.NullOr(Schema.String),
  lastVerifiedAt: Schema.NullOr(Schema.DateTimeUtc),
  model: Schema.NullOr(AiWritingModelId),
  provider: Schema.NullOr(AiWritingProviderSchema),
}) {}

/** Default non-secret status when an Organization has not configured AI writing. */
export const UNCONFIGURED_AI_WRITING_STATUS = new AiWritingIntegrationStatus({
  baseUrl: null,
  configured: false,
  enabled: false,
  keyHint: null,
  lastVerifiedAt: null,
  model: null,
  provider: null,
});

/** Payload to configure, update, or rotate an Organization's AI writing integration. */
export const SaveAiWritingIntegrationInput = Schema.Struct({
  apiKey: Schema.optionalKey(IntegrationApiKey),
  baseUrl: Schema.optionalKey(Schema.NullOr(AiWritingBaseUrl)),
  enabled: Schema.optionalKey(Schema.Boolean),
  model: AiWritingModelId,
  provider: AiWritingProviderSchema,
  verify: Schema.optionalKey(Schema.Boolean),
});

/** Payload to live-test either the stored AI writing integration or candidate credentials. */
export const TestAiWritingIntegrationInput = Schema.Struct({
  apiKey: Schema.optionalKey(IntegrationApiKey),
  baseUrl: Schema.optionalKey(Schema.NullOr(AiWritingBaseUrl)),
  model: Schema.optionalKey(AiWritingModelId),
  provider: Schema.optionalKey(AiWritingProviderSchema),
});

/** Result returned after a successful live AI provider verification call. */
export class TestAiWritingIntegrationResult extends Schema.Class<TestAiWritingIntegrationResult>(
  "TestAiWritingIntegrationResult"
)({
  model: Schema.String,
  ok: Schema.Literal(true),
  verifiedAt: Schema.DateTimeUtc,
}) {}

const AiTaskKindSchema = Schema.Literals([
  "generate-email",
  "propose-edits",
  "rewrite-text",
  "extract-email-style",
  "fix-problem",
  "translate-email",
]);

export type AiTaskKind = typeof AiTaskKindSchema.Type;

const AiUsageSchema = Schema.Struct({
  inputTokens: Schema.optionalKey(Schema.Number),
  outputTokens: Schema.optionalKey(Schema.Number),
}).annotate({ identifier: "AiUsage" });

export type AiUsage = typeof AiUsageSchema.Type;

/** Bounded request payload accepted by `POST /api/organizations/:organizationId/ai/complete`. */
export const AiCompleteInput = Schema.Struct({
  context: Schema.optionalKey(Schema.Json),
  jsonSchema: Schema.optionalKey(Schema.Json),
  schemaName: Schema.Trim.check(
    Schema.isNonEmpty({ message: "Schema name is required." }),
    Schema.isMaxLength(MAX_AI_SCHEMA_NAME_LENGTH, {
      message: `Schema name must be at most ${MAX_AI_SCHEMA_NAME_LENGTH} characters.`,
    }),
    Schema.isPattern(SCHEMA_NAME_PATTERN, {
      message: "Schema name must contain printable ASCII characters only.",
    }),
    noNulCharacters
  ),
  stream: Schema.optionalKey(Schema.Boolean),
  systemPrompt: Schema.String.check(
    Schema.isNonEmpty({ message: "System prompt is required." }),
    Schema.isMaxLength(MAX_AI_SYSTEM_PROMPT_LENGTH, {
      message: `System prompt must be at most ${MAX_AI_SYSTEM_PROMPT_LENGTH} characters.`,
    }),
    noNulCharacters
  ),
  task: AiTaskKindSchema,
  userPrompt: Schema.String.check(
    Schema.isNonEmpty({ message: "User prompt is required." }),
    Schema.isMaxLength(MAX_AI_USER_PROMPT_LENGTH, {
      message: `User prompt must be at most ${MAX_AI_USER_PROMPT_LENGTH} characters.`,
    }),
    noNulCharacters
  ),
});

/** Response payload matching `@mailquilt/ai`'s `AiCompletionResponse`. */
export class AiCompleteResponse extends Schema.Class<AiCompleteResponse>(
  "AiCompleteResponse"
)({
  model: Schema.optionalKey(Schema.String),
  text: Schema.String,
  usage: Schema.optionalKey(AiUsageSchema),
}) {}
