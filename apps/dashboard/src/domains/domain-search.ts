import {
  CampaignIdSchema,
  DomainConnectStateToken,
  DomainName,
} from "@repo/domain";
import { Schema } from "effect";

import { droppedIfInvalid } from "../search-in-url.ts";

const DomainConnectErrorParam = Schema.Trim.check(
  Schema.isNonEmpty(),
  Schema.isMaxLength(200)
);

const AddDomainSearchInUrl = Schema.Struct({
  domain: Schema.optionalKey(droppedIfInvalid(DomainName)),
  returnToCampaign: Schema.optionalKey(droppedIfInvalid(CampaignIdSchema)),
});

const CampaignReturnSearchInUrl = Schema.Struct({
  returnToCampaign: Schema.optionalKey(droppedIfInvalid(CampaignIdSchema)),
});

const DomainConnectReturnSearchInUrl = Schema.Struct({
  error: Schema.optionalKey(droppedIfInvalid(DomainConnectErrorParam)),
  returnToCampaign: Schema.optionalKey(droppedIfInvalid(CampaignIdSchema)),
  state: Schema.optionalKey(droppedIfInvalid(DomainConnectStateToken)),
});

const DOMAIN_CONNECT_CALLBACK_ERRORS = new Map<string, string>([
  [
    "access_denied",
    "You cancelled or declined the DNS changes at your provider. You can try again or add the records manually below.",
  ],
  [
    "user_cancel",
    "You cancelled the DNS setup at your provider. You can try again or add the records manually below.",
  ],
  [
    "invalid_request",
    "Your DNS provider rejected the automatic setup request. Add the records manually below or try again.",
  ],
  [
    "server_error",
    "Your DNS provider reported a temporary server error. Try again in a few minutes or add the records manually below.",
  ],
  [
    "temporarily_unavailable",
    "Your DNS provider is temporarily unavailable. Try again in a few minutes or add the records manually below.",
  ],
]);

const DOMAIN_CONNECT_CALLBACK_FALLBACK_ERROR =
  "Your DNS provider couldn’t finish applying the records. Check the records below or add them manually.";

/**
 * Maps a Domain Connect callback `error` code to fixed static Mailquilt copy.
 * Never echoes arbitrary query-parameter text into the UI.
 */
export const domainConnectCallbackErrorMessage = (errorCode: string) =>
  DOMAIN_CONNECT_CALLBACK_ERRORS.get(errorCode.trim().toLowerCase()) ??
  DOMAIN_CONNECT_CALLBACK_FALLBACK_ERROR;

/**
 * The domain Add a domain starts with, such as a draft's from address's,
 * and an optional Campaign ID to return to once DNS is ready. A part that
 * doesn't parse is dropped.
 */
export const decodeAddDomainSearch =
  Schema.decodeUnknownSync(AddDomainSearchInUrl);

/**
 * Optional validated Campaign ID to return to from Deliverability or Settings
 * pages. Any invalid or non-`cmp_…` value is dropped.
 */
export const decodeCampaignReturnSearch = Schema.decodeUnknownSync(
  CampaignReturnSearchInUrl
);

/**
 * Search parameters for pages that accept both an optional `returnToCampaign`
 * and Domain Connect return callback parameters (`state`, `error`). Invalid or
 * unrecognized parts (including free-text `error_description`) are dropped
 * before render (ADR 0012).
 */
export const decodeDomainConnectReturnSearch = Schema.decodeUnknownSync(
  DomainConnectReturnSearchInUrl
);

/** In place of a Domains page before the person has an Organization. */
export const DOMAINS_NEED_AN_ORGANIZATION =
  "Sending domains belong to an organization. Name yours on Home first.";
