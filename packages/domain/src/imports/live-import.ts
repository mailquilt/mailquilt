import { Option, Schema } from "effect";
import { HttpClientRequest } from "effect/http";

import { Count } from "../shared/count.ts";
import { noNulCharacters } from "../shared/no-nul-characters.ts";
import type { ContactImportSourcePlatform } from "./contact-import.ts";

const LiveImportPlatformSchema = Schema.Literals([
  "mailchimp",
  "kit",
  "listmonk",
]);

export type LiveImportPlatform = typeof LiveImportPlatformSchema.Type;

/** Returns whether a Contact import source platform supports live-API pulls. */
export const isLiveImportPlatform = (
  platform: ContactImportSourcePlatform
): platform is LiveImportPlatform =>
  platform === "mailchimp" || platform === "kit" || platform === "listmonk";

/** Per-user rate limit for live-API remote list discovery requests. */
export const LIVE_IMPORT_LISTS_LIMIT = {
  max: 20,
  minutes: 10,
} as const;

const MAX_LIVE_IMPORT_CREDENTIAL_LENGTH = 512;

const MAX_LIVE_IMPORT_USERNAME_LENGTH = 256;

const MAX_LIVE_IMPORT_URL_LENGTH = 2048;

const MAX_LIVE_IMPORT_SOURCE_NAME_LENGTH = 200;

/**
 * Strips NUL bytes, trims surrounding whitespace, and clamps a remote source
 * name to `MAX_LIVE_IMPORT_SOURCE_NAME_LENGTH` characters so overlong or
 * NUL-bearing remote list names never trigger a 400 validation failure.
 */
export const normalizeLiveImportSourceName = (raw: string) =>
  raw
    .replaceAll("\0", "")
    .trim()
    .slice(0, MAX_LIVE_IMPORT_SOURCE_NAME_LENGTH)
    .trim();

const MAILCHIMP_DATACENTER_PATTERN = /^[a-z0-9]{2,8}$/iu;
const MAILCHIMP_KEY_SAFE_PATTERN = /^[\u0021-\u0039\u003B-\u007E]+$/u;
const KIT_KEY_SAFE_PATTERN = /^[\u0021-\u007E]+$/u;
const LISTMONK_USERNAME_SAFE_PATTERN = /^[\u0020-\u0039\u003B-\u007E]+$/u;
const LISTMONK_TOKEN_SAFE_PATTERN = /^[\u0020-\u007E]+$/u;
const URL_FORBIDDEN_CHARS = /[\s\\]/u;
const MAILCHIMP_SOURCE_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/u;

const hasAsciiControlChar = (value: string) => {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.codePointAt(index);

    if (code !== undefined && (code <= 0x1f || code === 0x7f)) {
      return true;
    }
  }

  return false;
};

const KIT_SOURCE_ID_PATTERN = /^(?:all|(?:form|tag):\d{1,20})$/u;
const LISTMONK_SOURCE_ID_PATTERN = /^(?:all|\d{1,20})$/u;

const DEFAULT_HTTPS_PORT = 443;
const MIN_PORT = 1;
const MAX_PORT = 65_535;

interface ParsedMailchimpApiKey {
  readonly apiKey: string;
  readonly datacenter: string;
  readonly host: string;
}

/**
 * Validates a Mailchimp API key (`<key>-<dc>`) and derives its official
 * `<dc>.api.mailchimp.com` host. Rejects keys without a valid datacenter suffix
 * so the outbound hostname can never be spoofed.
 */
export const parseMailchimpApiKey = (raw: string) => {
  const trimmed = raw.trim();

  if (
    trimmed.length === 0 ||
    trimmed.length > MAX_LIVE_IMPORT_CREDENTIAL_LENGTH ||
    !MAILCHIMP_KEY_SAFE_PATTERN.test(trimmed)
  ) {
    return null;
  }

  const dashIndex = trimmed.lastIndexOf("-");

  if (dashIndex <= 0 || dashIndex === trimmed.length - 1) {
    return null;
  }

  const keyPart = trimmed.slice(0, dashIndex);
  const rawDatacenter = trimmed.slice(dashIndex + 1);

  if (
    keyPart.length === 0 ||
    !MAILCHIMP_DATACENTER_PATTERN.test(rawDatacenter)
  ) {
    return null;
  }

  const datacenter = rawDatacenter.toLowerCase();

  return {
    apiKey: trimmed,
    datacenter,
    host: `${datacenter}.api.mailchimp.com`,
  } satisfies ParsedMailchimpApiKey;
};

/** Validates a Kit v4 API key (`X-Kit-Api-Key`). */
export const parseKitApiKey = (raw: string) => {
  const trimmed = raw.trim();

  if (
    trimmed.length === 0 ||
    trimmed.length > MAX_LIVE_IMPORT_CREDENTIAL_LENGTH ||
    !KIT_KEY_SAFE_PATTERN.test(trimmed)
  ) {
    return null;
  }

  return trimmed;
};

interface ParsedListmonkBaseUrl {
  readonly baseUrl: string;
  readonly hostname: string;
  readonly pathPrefix: string;
  readonly port: number;
}

const stripTrailingSlashes = (pathname: string) => {
  let end = pathname.length;

  while (end > 0 && pathname[end - 1] === "/") {
    end -= 1;
  }

  return pathname.slice(0, end);
};

/**
 * Validates a self-hosted listmonk base URL. Strictly requires `https://` with
 * no embedded credentials, query string, fragment, whitespace, backslashes, or
 * control characters.
 */
export const parseListmonkBaseUrl = (raw: string) => {
  const trimmed = raw.trim();

  if (
    trimmed.length === 0 ||
    trimmed.length > MAX_LIVE_IMPORT_URL_LENGTH ||
    URL_FORBIDDEN_CHARS.test(trimmed) ||
    hasAsciiControlChar(trimmed)
  ) {
    return null;
  }

  const parsedOption = HttpClientRequest.toUrl(HttpClientRequest.get(trimmed));

  if (Option.isNone(parsedOption)) {
    return null;
  }

  const parsed = parsedOption.value;

  if (
    parsed.protocol !== "https:" ||
    parsed.username !== "" ||
    parsed.password !== "" ||
    parsed.search !== "" ||
    parsed.hash !== "" ||
    parsed.hostname === ""
  ) {
    return null;
  }

  let port = DEFAULT_HTTPS_PORT;

  if (parsed.port !== "") {
    const parsedPort = Number(parsed.port);

    if (
      !Number.isInteger(parsedPort) ||
      parsedPort < MIN_PORT ||
      parsedPort > MAX_PORT
    ) {
      return null;
    }

    port = parsedPort;
  }

  const pathPrefix = stripTrailingSlashes(parsed.pathname);
  const baseUrl = `${parsed.origin}${pathPrefix}`;

  const hostname =
    parsed.hostname.startsWith("[") && parsed.hostname.endsWith("]")
      ? parsed.hostname.slice(1, -1)
      : parsed.hostname;

  return {
    baseUrl,
    hostname,
    pathPrefix,
    port,
  } satisfies ParsedListmonkBaseUrl;
};

/** Plain string schema for a Mailchimp API key (`<key>-<dc>`), reusable in dashboard forms. */
export const MailchimpApiKeyInput = Schema.Trim.check(
  Schema.isNonEmpty({ message: "Enter a Mailchimp API key." }),
  Schema.isMaxLength(MAX_LIVE_IMPORT_CREDENTIAL_LENGTH, {
    message: `Use at most ${MAX_LIVE_IMPORT_CREDENTIAL_LENGTH} characters.`,
  }),
  Schema.makeFilter((value) => parseMailchimpApiKey(value) !== null, {
    message:
      "Enter a valid Mailchimp API key ending in its datacenter suffix (for example -us14).",
  })
);

const MailchimpApiKey = Schema.RedactedFromValue(MailchimpApiKeyInput);

/** Plain string schema for a Kit v4 API key, reusable in dashboard forms. */
export const KitApiKeyInput = Schema.Trim.check(
  Schema.isNonEmpty({ message: "Enter a Kit v4 API key." }),
  Schema.isMaxLength(MAX_LIVE_IMPORT_CREDENTIAL_LENGTH, {
    message: `Use at most ${MAX_LIVE_IMPORT_CREDENTIAL_LENGTH} characters.`,
  }),
  Schema.makeFilter((value) => parseKitApiKey(value) !== null, {
    message: "Use only printable ASCII characters with no spaces.",
  })
);

const KitApiKey = Schema.RedactedFromValue(KitApiKeyInput);

/** Strict `https://` base URL for a self-hosted listmonk instance. */
export const ListmonkBaseUrl = Schema.Trim.check(
  Schema.isNonEmpty({ message: "Enter your listmonk HTTPS URL." }),
  Schema.isMaxLength(MAX_LIVE_IMPORT_URL_LENGTH, {
    message: `Use at most ${MAX_LIVE_IMPORT_URL_LENGTH} characters.`,
  }),
  Schema.makeFilter((value) => parseListmonkBaseUrl(value) !== null, {
    message:
      "Enter a valid https:// URL without credentials, query parameters, or fragments.",
  })
);

/** API username for listmonk Basic authentication. */
export const ListmonkUsername = Schema.Trim.check(
  Schema.isNonEmpty({ message: "Enter your listmonk API username." }),
  Schema.isMaxLength(MAX_LIVE_IMPORT_USERNAME_LENGTH, {
    message: `Use at most ${MAX_LIVE_IMPORT_USERNAME_LENGTH} characters.`,
  }),
  Schema.isPattern(LISTMONK_USERNAME_SAFE_PATTERN, {
    message: "Use printable ASCII characters without colons or line breaks.",
  })
);

/** Plain string schema for a listmonk API token, reusable in dashboard forms. */
export const ListmonkApiTokenInput = Schema.Trim.check(
  Schema.isNonEmpty({ message: "Enter your listmonk API token." }),
  Schema.isMaxLength(MAX_LIVE_IMPORT_CREDENTIAL_LENGTH, {
    message: `Use at most ${MAX_LIVE_IMPORT_CREDENTIAL_LENGTH} characters.`,
  }),
  Schema.isPattern(LISTMONK_TOKEN_SAFE_PATTERN, {
    message: "Use only printable ASCII characters without line breaks.",
  })
);

const ListmonkApiToken = Schema.RedactedFromValue(ListmonkApiTokenInput);

const MailchimpSourceId = Schema.Trim.check(
  Schema.isPattern(MAILCHIMP_SOURCE_ID_PATTERN, {
    message: "Choose a valid Mailchimp audience.",
  })
);

const KitSourceId = Schema.Trim.check(
  Schema.isPattern(KIT_SOURCE_ID_PATTERN, {
    message: "Choose All subscribers, a form, or a tag.",
  })
);

const ListmonkSourceId = Schema.Trim.check(
  Schema.isPattern(LISTMONK_SOURCE_ID_PATTERN, {
    message: "Choose All subscribers or a listmonk list.",
  })
);

const LiveImportSourceName = Schema.Trim.check(
  Schema.isMaxLength(MAX_LIVE_IMPORT_SOURCE_NAME_LENGTH, {
    message: `Use at most ${MAX_LIVE_IMPORT_SOURCE_NAME_LENGTH} characters.`,
  }),
  noNulCharacters
);

const LiveImportSourceKindSchema = Schema.Literals([
  "all",
  "audience",
  "form",
  "list",
  "tag",
]);

/** One selectable audience, list, form, tag, or all-subscribers scope from a live platform API. */
export class LiveImportSource extends Schema.Class<LiveImportSource>(
  "LiveImportSource"
)({
  id: Schema.String,
  kind: LiveImportSourceKindSchema,
  memberCount: Schema.NullOr(Count),
  name: Schema.String,
}) {}

/** Discovered remote sources returned by `POST .../contact-imports/live/lists`. */
export class LiveImportListsResponse extends Schema.Class<LiveImportListsResponse>(
  "LiveImportListsResponse"
)({
  lists: Schema.Array(LiveImportSource),
}) {}

const MailchimpLiveListsInput = Schema.Struct({
  apiKey: MailchimpApiKey,
  platform: Schema.Literal("mailchimp"),
});

const KitLiveListsInput = Schema.Struct({
  apiKey: KitApiKey,
  platform: Schema.Literal("kit"),
});

const ListmonkLiveListsInput = Schema.Struct({
  apiToken: ListmonkApiToken,
  baseUrl: ListmonkBaseUrl,
  platform: Schema.Literal("listmonk"),
  username: ListmonkUsername,
});

/** Ephemeral credentials payload for discovering remote lists/audiences. */
export const LiveImportListsInput = Schema.Union([
  MailchimpLiveListsInput,
  KitLiveListsInput,
  ListmonkLiveListsInput,
]);

export type LiveImportListsRequest = typeof LiveImportListsInput.Type;

const MailchimpLivePullInput = Schema.Struct({
  apiKey: MailchimpApiKey,
  platform: Schema.Literal("mailchimp"),
  sourceId: MailchimpSourceId,
  sourceName: Schema.optionalKey(LiveImportSourceName),
});

const KitLivePullInput = Schema.Struct({
  apiKey: KitApiKey,
  platform: Schema.Literal("kit"),
  sourceId: KitSourceId,
  sourceName: Schema.optionalKey(LiveImportSourceName),
});

const ListmonkLivePullInput = Schema.Struct({
  apiToken: ListmonkApiToken,
  baseUrl: ListmonkBaseUrl,
  platform: Schema.Literal("listmonk"),
  sourceId: ListmonkSourceId,
  sourceName: Schema.optionalKey(LiveImportSourceName),
  username: ListmonkUsername,
});

/** Ephemeral credentials + remote source selection for pulling contacts into a staged import. */
export const LiveImportPullInput = Schema.Union([
  MailchimpLivePullInput,
  KitLivePullInput,
  ListmonkLivePullInput,
]);

export type LiveImportPullRequest = typeof LiveImportPullInput.Type;
