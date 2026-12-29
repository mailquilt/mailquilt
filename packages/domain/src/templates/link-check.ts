import { Schema } from "effect";

import { noNulCharacters } from "../shared/no-nul-characters.ts";

/** Maximum number of URLs accepted in a single Check Mode link verification request. */
export const MAX_LINK_CHECK_URLS = 25;

/** Maximum UTF-16 length of any single URL checked by Check Mode. */
export const MAX_LINK_CHECK_URL_LENGTH = 2048;

/** Per-user rate limit for server-side Check Mode link verification requests. */
export const LINK_CHECK_RATE_LIMIT = {
  max: 20,
  minutes: 10,
} as const;

const LinkCheckUrl = Schema.Trim.check(
  Schema.isNonEmpty({ message: "Enter a URL to check." }),
  Schema.isMaxLength(MAX_LINK_CHECK_URL_LENGTH, {
    message: `URL must stay under ${MAX_LINK_CHECK_URL_LENGTH} characters.`,
  }),
  noNulCharacters
);

/** Request body for server-side SSRF-safe Check Mode link verification. */
export const LinkCheckRequest = Schema.Struct({
  urls: Schema.Array(LinkCheckUrl).check(
    Schema.isMinLength(1, { message: "Provide at least one URL to check." }),
    Schema.isMaxLength(MAX_LINK_CHECK_URLS, {
      message: `Check at most ${MAX_LINK_CHECK_URLS} URLs per request.`,
    })
  ),
});

export type LinkCheckRequestValue = typeof LinkCheckRequest.Type;

const LinkCheckItemResult = Schema.Struct({
  ok: Schema.Boolean,
  reason: Schema.optionalKey(Schema.String),
  status: Schema.optionalKey(Schema.Int),
  url: Schema.String,
});

export type LinkCheckItemResultValue = typeof LinkCheckItemResult.Type;

/** Response body returned by `POST /api/organizations/:organizationId/templates/check-links`. */
export class LinkCheckResponse extends Schema.Class<LinkCheckResponse>(
  "LinkCheckResponse"
)({
  results: Schema.Array(LinkCheckItemResult),
}) {}
