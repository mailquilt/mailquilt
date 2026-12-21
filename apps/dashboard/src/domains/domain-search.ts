import { CampaignIdSchema, DomainName } from "@repo/domain";
import { Schema } from "effect";

import { droppedIfInvalid } from "../search-in-url.ts";

const AddDomainSearchInUrl = Schema.Struct({
  domain: Schema.optionalKey(droppedIfInvalid(DomainName)),
  returnToCampaign: Schema.optionalKey(droppedIfInvalid(CampaignIdSchema)),
});

const CampaignReturnSearchInUrl = Schema.Struct({
  returnToCampaign: Schema.optionalKey(droppedIfInvalid(CampaignIdSchema)),
});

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

/** In place of a Domains page before the person has an Organization. */
export const DOMAINS_NEED_AN_ORGANIZATION =
  "Sending domains belong to an organization. Name yours on Home first.";
