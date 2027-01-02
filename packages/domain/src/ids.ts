import { Effect, Schema } from "effect";
import { SecureRandom } from "effect/crypto";

import { noNulCharacters } from "./shared/no-nul-characters.ts";

const BASE32 = "0123456789abcdefghjkmnpqrstvwxyz";

const ENCODED_LENGTH = 26;

const UUID_BYTE_LENGTH = 16;

const BASE = 32n;

/**
 * An ID in the TypeID format (ADR 0006): a type prefix, an underscore, and
 * the 16 bytes of a UUID as 26 lowercase Crockford base32 characters. The
 * UUID's 128 bits fill 26 characters' 130 from the right, so the first
 * character is at most 7.
 */
export const encodeTypeId = <const Prefix extends string>(
  prefix: Prefix,
  uuid: Uint8Array
) => {
  if (uuid.byteLength !== UUID_BYTE_LENGTH) {
    throw new RangeError(
      `Expected a ${UUID_BYTE_LENGTH}-byte UUID, got ${uuid.byteLength} bytes.`
    );
  }

  let value = 0n;

  for (const byte of uuid) {
    value = value * 256n + BigInt(byte);
  }

  let encoded = "";

  for (let index = ENCODED_LENGTH - 1; index >= 0; index -= 1) {
    encoded += BASE32[Number((value / BASE ** BigInt(index)) % BASE)];
  }

  return `${prefix}_${encoded}` as const;
};

const hasPrefix = (prefix: string) =>
  Schema.isPattern(new RegExp(`^${prefix}_[0-7][0-9a-hjkmnp-tv-z]{25}$`, "u"));

const newId = <const Prefix extends string>(prefix: Prefix) =>
  Effect.gen(function* newTypeId() {
    const random = yield* SecureRandom.SecureRandom;
    const uuid = yield* random.uuidV7({ format: "bytes" });

    return encodeTypeId(prefix, uuid);
  });

/** An Organization's ID, `org_…`. Accepts no other prefix. */
export const OrganizationIdSchema = Schema.String.check(hasPrefix("org")).pipe(
  Schema.brand("OrganizationId")
);

export type OrganizationId = typeof OrganizationIdSchema.Type;

/** A new Organization ID. IDs made later sort after earlier ones. */
export const newOrganizationId = newId("org").pipe(
  Effect.map((id) => OrganizationIdSchema.make(id))
);

/** The ID of one user's place in one Organization, `mem_…`. */
export const MemberIdSchema = Schema.String.check(hasPrefix("mem")).pipe(
  Schema.brand("MemberId")
);

export type MemberId = typeof MemberIdSchema.Type;

/** A new Member ID. IDs made later sort after earlier ones. */
export const newMemberId = newId("mem").pipe(
  Effect.map((id) => MemberIdSchema.make(id))
);

/** A Contact's ID, `cnt_…`. */
export const ContactIdSchema = Schema.String.check(hasPrefix("cnt")).pipe(
  Schema.brand("ContactId")
);

export type ContactId = typeof ContactIdSchema.Type;

/** A new Contact ID. IDs made later sort after earlier ones. */
export const newContactId = newId("cnt").pipe(
  Effect.map((id) => ContactIdSchema.make(id))
);

/** A List's ID, `lst_…`. */
export const ListIdSchema = Schema.String.check(hasPrefix("lst")).pipe(
  Schema.brand("ListId")
);

export type ListId = typeof ListIdSchema.Type;

/** A new List ID. IDs made later sort after earlier ones. */
export const newListId = newId("lst").pipe(
  Effect.map((id) => ListIdSchema.make(id))
);

const SubscriptionIdSchema = Schema.String.check(hasPrefix("sub")).pipe(
  Schema.brand("SubscriptionId")
);

/** A new Subscription ID. IDs made later sort after earlier ones. */
export const newSubscriptionId = newId("sub").pipe(
  Effect.map((id) => SubscriptionIdSchema.make(id))
);

/** A Provider Connection's ID, `pcn_…`. */
export const ProviderConnectionIdSchema = Schema.String.check(
  hasPrefix("pcn")
).pipe(Schema.brand("ProviderConnectionId"));

export type ProviderConnectionId = typeof ProviderConnectionIdSchema.Type;

/** A new Provider Connection ID. IDs made later sort after earlier ones. */
export const newProviderConnectionId = newId("pcn").pipe(
  Effect.map((id) => ProviderConnectionIdSchema.make(id))
);

/** A guided Provider setup session's ID, `pss_…`. */
export const ProviderSetupSessionIdSchema = Schema.String.check(
  hasPrefix("pss")
).pipe(Schema.brand("ProviderSetupSessionId"));

export type ProviderSetupSessionId = typeof ProviderSetupSessionIdSchema.Type;

/** A new Provider setup session ID. */
export const newProviderSetupSessionId = newId("pss").pipe(
  Effect.map((id) => ProviderSetupSessionIdSchema.make(id))
);

/** A Campaign's ID, `cmp_…`. */
export const CampaignIdSchema = Schema.String.check(hasPrefix("cmp")).pipe(
  Schema.brand("CampaignId")
);

export type CampaignId = typeof CampaignIdSchema.Type;

/** A new Campaign ID. IDs made later sort after earlier ones. */
export const newCampaignId = newId("cmp").pipe(
  Effect.map((id) => CampaignIdSchema.make(id))
);

/** A Suppression's ID, `sup_…`. */
export const SuppressionIdSchema = Schema.String.check(hasPrefix("sup")).pipe(
  Schema.brand("SuppressionId")
);

export type SuppressionId = typeof SuppressionIdSchema.Type;

/** A new Suppression ID. IDs made later sort after earlier ones. */
export const newSuppressionId = newId("sup").pipe(
  Effect.map((id) => SuppressionIdSchema.make(id))
);

/** A signed-in person. Better Auth makes these IDs, so they have no prefix. */
export const UserIdSchema = Schema.String.check(
  Schema.makeFilter((value) => value.length > 0, {
    message: "User ID cannot be empty.",
  }),
  noNulCharacters
).pipe(Schema.brand("UserId"));

export type UserId = typeof UserIdSchema.Type;

/** A Sending Domain's ID, `sdm_…`. */
export const SendingDomainIdSchema = Schema.String.check(hasPrefix("sdm")).pipe(
  Schema.brand("SendingDomainId")
);

export type SendingDomainId = typeof SendingDomainIdSchema.Type;

/** A new Sending Domain ID. IDs made later sort after earlier ones. */
export const newSendingDomainId = newId("sdm").pipe(
  Effect.map((id) => SendingDomainIdSchema.make(id))
);

/** An Organization invitation's ID, `inv_…`. */
export const InvitationIdSchema = Schema.String.check(hasPrefix("inv")).pipe(
  Schema.brand("InvitationId")
);

export type InvitationId = typeof InvitationIdSchema.Type;

/** A new Invitation ID. IDs made later sort after earlier ones. */
export const newInvitationId = newId("inv").pipe(
  Effect.map((id) => InvitationIdSchema.make(id))
);

/** An Organization ownership transfer request's ID, `otr_…`. */
export const OrganizationTransferIdSchema = Schema.String.check(
  hasPrefix("otr")
).pipe(Schema.brand("OrganizationTransferId"));

export type OrganizationTransferId = typeof OrganizationTransferIdSchema.Type;

/** A new Organization ownership transfer ID. IDs made later sort after earlier ones. */
export const newOrganizationTransferId = newId("otr").pipe(
  Effect.map((id) => OrganizationTransferIdSchema.make(id))
);

/** A Contact custom field's ID, `fld_…`. */
export const ContactFieldIdSchema = Schema.String.check(hasPrefix("fld")).pipe(
  Schema.brand("ContactFieldId")
);

export type ContactFieldId = typeof ContactFieldIdSchema.Type;

/** A new Contact custom field ID. IDs made later sort after earlier ones. */
export const newContactFieldId = newId("fld").pipe(
  Effect.map((id) => ContactFieldIdSchema.make(id))
);

/** A Contact CSV import job's ID, `imp_…`. */
export const ContactImportIdSchema = Schema.String.check(hasPrefix("imp")).pipe(
  Schema.brand("ContactImportId")
);

export type ContactImportId = typeof ContactImportIdSchema.Type;

/** A new Contact CSV import ID. IDs made later sort after earlier ones. */
export const newContactImportId = newId("imp").pipe(
  Effect.map((id) => ContactImportIdSchema.make(id))
);

/** A Security Event's ID, `sec_…`. */
export const SecurityEventIdSchema = Schema.String.check(hasPrefix("sec")).pipe(
  Schema.brand("SecurityEventId")
);

export type SecurityEventId = typeof SecurityEventIdSchema.Type;

/** A new Security Event ID. IDs made later sort after earlier ones. */
export const newSecurityEventId = newId("sec").pipe(
  Effect.map((id) => SecurityEventIdSchema.make(id))
);

/** An API Key's ID, `key_…`. */
export const ApiKeyIdSchema = Schema.String.check(hasPrefix("key")).pipe(
  Schema.brand("ApiKeyId")
);

export type ApiKeyId = typeof ApiKeyIdSchema.Type;

/** A new API Key ID. IDs made later sort after earlier ones. */
export const newApiKeyId = newId("key").pipe(
  Effect.map((id) => ApiKeyIdSchema.make(id))
);

/** An uploaded image's ID, `img_…`. */
export const ImageIdSchema = Schema.String.check(hasPrefix("img")).pipe(
  Schema.brand("ImageId")
);

export type ImageId = typeof ImageIdSchema.Type;

/** A new Image ID. IDs made later sort after earlier ones. */
export const newImageId = newId("img").pipe(
  Effect.map((id) => ImageIdSchema.make(id))
);

/** A Template's ID, `tpl_…`. */
export const TemplateIdSchema = Schema.String.check(hasPrefix("tpl")).pipe(
  Schema.brand("TemplateId")
);

export type TemplateId = typeof TemplateIdSchema.Type;

/** A new Template ID. IDs made later sort after earlier ones. */
export const newTemplateId = newId("tpl").pipe(
  Effect.map((id) => TemplateIdSchema.make(id))
);

/** An immutable published Template version's ID, `tpv_…` (ADR 0006, ADR 0036). */
export const TemplateVersionIdSchema = Schema.String.check(
  hasPrefix("tpv")
).pipe(Schema.brand("TemplateVersionId"));

export type TemplateVersionId = typeof TemplateVersionIdSchema.Type;

/** A new Template Version ID. IDs made later sort after earlier ones. */
export const newTemplateVersionId = newId("tpv").pipe(
  Effect.map((id) => TemplateVersionIdSchema.make(id))
);

/** A Saved Reusable Content Block's ID, `blk_…` (ADR 0006, ADR 0042). */
export const ContentBlockIdSchema = Schema.String.check(hasPrefix("blk")).pipe(
  Schema.brand("ContentBlockId")
);

export type ContentBlockId = typeof ContentBlockIdSchema.Type;

/** A new Saved Content Block ID. IDs made later sort after earlier ones. */
export const newContentBlockId = newId("blk").pipe(
  Effect.map((id) => ContentBlockIdSchema.make(id))
);

/** A Tag's ID, `tag_…`. */
export const TagIdSchema = Schema.String.check(hasPrefix("tag")).pipe(
  Schema.brand("TagId")
);

export type TagId = typeof TagIdSchema.Type;

/** A new Tag ID. IDs made later sort after earlier ones. */
export const newTagId = newId("tag").pipe(
  Effect.map((id) => TagIdSchema.make(id))
);

/** A Segment's ID, `seg_…`. */
export const SegmentIdSchema = Schema.String.check(hasPrefix("seg")).pipe(
  Schema.brand("SegmentId")
);

export type SegmentId = typeof SegmentIdSchema.Type;

/** A new Segment ID. IDs made later sort after earlier ones. */
export const newSegmentId = newId("seg").pipe(
  Effect.map((id) => SegmentIdSchema.make(id))
);

/** A third-party Integration's ID, `int_…`. */
export const IntegrationIdSchema = Schema.String.check(hasPrefix("int")).pipe(
  Schema.brand("IntegrationId")
);

export type IntegrationId = typeof IntegrationIdSchema.Type;

/** A new Integration ID. IDs made later sort after earlier ones. */
export const newIntegrationId = newId("int").pipe(
  Effect.map((id) => IntegrationIdSchema.make(id))
);

/** A Transactional Message's ID, `trx_…`. */
export const TransactionalMessageIdSchema = Schema.String.check(
  hasPrefix("trx")
).pipe(Schema.brand("TransactionalMessageId"));

export type TransactionalMessageId = typeof TransactionalMessageIdSchema.Type;

/** A new Transactional Message ID. IDs made later sort after earlier ones. */
export const newTransactionalMessageId = newId("trx").pipe(
  Effect.map((id) => TransactionalMessageIdSchema.make(id))
);

/** A Contact Event's ID, `evt_…`. */
export const EventIdSchema = Schema.String.check(hasPrefix("evt")).pipe(
  Schema.brand("EventId")
);

export type EventId = typeof EventIdSchema.Type;

/** A new Event ID. IDs made later sort after earlier ones. */
export const newEventId = newId("evt").pipe(
  Effect.map((id) => EventIdSchema.make(id))
);

/** An Incoming Webhook's ID, `whk_…`. */
export const IncomingWebhookIdSchema = Schema.String.check(
  hasPrefix("whk")
).pipe(Schema.brand("IncomingWebhookId"));

export type IncomingWebhookId = typeof IncomingWebhookIdSchema.Type;

/** A new Incoming Webhook ID. IDs made later sort after earlier ones. */
export const newIncomingWebhookId = newId("whk").pipe(
  Effect.map((id) => IncomingWebhookIdSchema.make(id))
);

/** A captured Incoming Webhook sample payload's ID, `whs_…`. */
export const IncomingWebhookSampleIdSchema = Schema.String.check(
  hasPrefix("whs")
).pipe(Schema.brand("IncomingWebhookSampleId"));

/** A new Incoming Webhook Sample ID. IDs made later sort after earlier ones. */
export const newIncomingWebhookSampleId = newId("whs").pipe(
  Effect.map((id) => IncomingWebhookSampleIdSchema.make(id))
);

/** An Incoming Webhook delivery diagnostic log entry's ID, `whd_…`. */
export const IncomingWebhookDeliveryIdSchema = Schema.String.check(
  hasPrefix("whd")
).pipe(Schema.brand("IncomingWebhookDeliveryId"));

/** A new Incoming Webhook Delivery ID. IDs made later sort after earlier ones. */
export const newIncomingWebhookDeliveryId = newId("whd").pipe(
  Effect.map((id) => IncomingWebhookDeliveryIdSchema.make(id))
);

/** An Automation's ID, `aut_…`. */
export const AutomationIdSchema = Schema.String.check(hasPrefix("aut")).pipe(
  Schema.brand("AutomationId")
);

export type AutomationId = typeof AutomationIdSchema.Type;

/** A new Automation ID. IDs made later sort after earlier ones. */
export const newAutomationId = newId("aut").pipe(
  Effect.map((id) => AutomationIdSchema.make(id))
);

/** An immutable published Automation version's ID, `auv_…`. */
export const AutomationVersionIdSchema = Schema.String.check(
  hasPrefix("auv")
).pipe(Schema.brand("AutomationVersionId"));

export type AutomationVersionId = typeof AutomationVersionIdSchema.Type;

/** A new Automation version ID. IDs made later sort after earlier ones. */
export const newAutomationVersionId = newId("auv").pipe(
  Effect.map((id) => AutomationVersionIdSchema.make(id))
);

/** An Automation Run's ID, `aur_…`. */
export const AutomationRunIdSchema = Schema.String.check(hasPrefix("aur")).pipe(
  Schema.brand("AutomationRunId")
);

export type AutomationRunId = typeof AutomationRunIdSchema.Type;

/** A new Automation Run ID. IDs made later sort after earlier ones. */
export const newAutomationRunId = newId("aur").pipe(
  Effect.map((id) => AutomationRunIdSchema.make(id))
);

const AutomationDeliveryIdSchema = Schema.String.check(hasPrefix("aud")).pipe(
  Schema.brand("AutomationDeliveryId")
);

/** A new Automation Delivery ID. IDs made later sort after earlier ones. */
export const newAutomationDeliveryId = newId("aud").pipe(
  Effect.map((id) => AutomationDeliveryIdSchema.make(id))
);

/** A hosted Billing Account's ID, `bac_…` (ADR 0028). */
export const BillingAccountIdSchema = Schema.String.check(
  hasPrefix("bac")
).pipe(Schema.brand("BillingAccountId"));

export type BillingAccountId = typeof BillingAccountIdSchema.Type;

/** A new Billing Account ID. IDs made later sort after earlier ones. */
export const newBillingAccountId = newId("bac").pipe(
  Effect.map((id) => BillingAccountIdSchema.make(id))
);

/** An immutable consent proof artifact's ID, `art_…` (ADR 0033). */
export const ConsentArtifactIdSchema = Schema.String.check(
  hasPrefix("art")
).pipe(Schema.brand("ConsentArtifactId"));

/** A new Consent Artifact ID. IDs made later sort after earlier ones. */
export const newConsentArtifactId = newId("art").pipe(
  Effect.map((id) => ConsentArtifactIdSchema.make(id))
);

/** An Outbound Webhook endpoint's ID, `owh_…`. */
export const OutboundWebhookIdSchema = Schema.String.check(
  hasPrefix("owh")
).pipe(Schema.brand("OutboundWebhookId"));

export type OutboundWebhookId = typeof OutboundWebhookIdSchema.Type;

/** A new Outbound Webhook ID. IDs made later sort after earlier ones. */
export const newOutboundWebhookId = newId("owh").pipe(
  Effect.map((id) => OutboundWebhookIdSchema.make(id))
);

/** An Outbound Webhook delivery attempt's ID, `owd_…`. */
export const OutboundWebhookDeliveryIdSchema = Schema.String.check(
  hasPrefix("owd")
).pipe(Schema.brand("OutboundWebhookDeliveryId"));

export type OutboundWebhookDeliveryId =
  typeof OutboundWebhookDeliveryIdSchema.Type;

/** A new Outbound Webhook Delivery ID. IDs made later sort after earlier ones. */
export const newOutboundWebhookDeliveryId = newId("owd").pipe(
  Effect.map((id) => OutboundWebhookDeliveryIdSchema.make(id))
);

/** An Incoming Provider Webhook delivery log entry's ID, `pwd_…`. */
export const ProviderWebhookDeliveryIdSchema = Schema.String.check(
  hasPrefix("pwd")
).pipe(Schema.brand("ProviderWebhookDeliveryId"));

export type ProviderWebhookDeliveryId =
  typeof ProviderWebhookDeliveryIdSchema.Type;

/** A new Provider Webhook Delivery ID. IDs made later sort after earlier ones. */
export const newProviderWebhookDeliveryId = newId("pwd").pipe(
  Effect.map((id) => ProviderWebhookDeliveryIdSchema.make(id))
);

/** An MCP OAuth authorization code record's ID, `mpc_…` (ADR 0044). */
export const McpOAuthCodeIdSchema = Schema.String.check(hasPrefix("mpc")).pipe(
  Schema.brand("McpOAuthCodeId")
);

export type McpOAuthCodeId = typeof McpOAuthCodeIdSchema.Type;

/** A new MCP OAuth code ID. IDs made later sort after earlier ones. */
export const newMcpOAuthCodeId = newId("mpc").pipe(
  Effect.map((id) => McpOAuthCodeIdSchema.make(id))
);

/** An MCP OAuth token grant's ID, `mpg_…` (ADR 0044). */
export const McpOAuthGrantIdSchema = Schema.String.check(hasPrefix("mpg")).pipe(
  Schema.brand("McpOAuthGrantId")
);

export type McpOAuthGrantId = typeof McpOAuthGrantIdSchema.Type;

/** A new MCP OAuth grant ID. IDs made later sort after earlier ones. */
export const newMcpOAuthGrantId = newId("mpg").pipe(
  Effect.map((id) => McpOAuthGrantIdSchema.make(id))
);

/** A human-gated MCP approval request's ID, `mpa_…` (ADR 0044). */
export const McpApprovalRequestIdSchema = Schema.String.check(
  hasPrefix("mpa")
).pipe(Schema.brand("McpApprovalRequestId"));

export type McpApprovalRequestId = typeof McpApprovalRequestIdSchema.Type;

/** A new MCP Approval Request ID. IDs made later sort after earlier ones. */
export const newMcpApprovalRequestId = newId("mpa").pipe(
  Effect.map((id) => McpApprovalRequestIdSchema.make(id))
);

/** A revocable public share link's ID, `shl_…` (ADR 0048). */
export const PublicShareLinkIdSchema = Schema.String.check(
  hasPrefix("shl")
).pipe(Schema.brand("PublicShareLinkId"));

export type PublicShareLinkId = typeof PublicShareLinkIdSchema.Type;

/** A new Public Share Link ID. IDs made later sort after earlier ones. */
export const newPublicShareLinkId = newId("shl").pipe(
  Effect.map((id) => PublicShareLinkIdSchema.make(id))
);

/** A numbered client proofing snapshot's ID, `pfv_…` (ADR 0048). */
export const ProofingVersionIdSchema = Schema.String.check(
  hasPrefix("pfv")
).pipe(Schema.brand("ProofingVersionId"));

export type ProofingVersionId = typeof ProofingVersionIdSchema.Type;

/** A new Proofing Version ID. IDs made later sort after earlier ones. */
export const newProofingVersionId = newId("pfv").pipe(
  Effect.map((id) => ProofingVersionIdSchema.make(id))
);

/** A canvas/proofing review comment's ID, `pfc_…` (ADR 0048). */
export const ProofingCommentIdSchema = Schema.String.check(
  hasPrefix("pfc")
).pipe(Schema.brand("ProofingCommentId"));

export type ProofingCommentId = typeof ProofingCommentIdSchema.Type;

/** A new Proofing Comment ID. IDs made later sort after earlier ones. */
export const newProofingCommentId = newId("pfc").pipe(
  Effect.map((id) => ProofingCommentIdSchema.make(id))
);

/** An immutable client proofing approval receipt's ID, `pfa_…` (ADR 0048). */
export const ProofingApprovalIdSchema = Schema.String.check(
  hasPrefix("pfa")
).pipe(Schema.brand("ProofingApprovalId"));

/** A new Proofing Approval ID. IDs made later sort after earlier ones. */
export const newProofingApprovalId = newId("pfa").pipe(
  Effect.map((id) => ProofingApprovalIdSchema.make(id))
);

/**
 * A Link Trigger's ID, `ltr_…`.
 *
 * @public
 */
export const LinkTriggerIdSchema = Schema.String.check(hasPrefix("ltr")).pipe(
  Schema.brand("LinkTriggerId")
);

/** @public */
export type LinkTriggerId = typeof LinkTriggerIdSchema.Type;

/**
 * A new Link Trigger ID. IDs made later sort after earlier ones.
 *
 * @public
 */
export const newLinkTriggerId = newId("ltr").pipe(
  Effect.map((id) => LinkTriggerIdSchema.make(id))
);

/**
 * A Sunset Policy's ID, `sun_…`.
 *
 * @public
 */
export const SunsetPolicyIdSchema = Schema.String.check(hasPrefix("sun")).pipe(
  Schema.brand("SunsetPolicyId")
);

/** @public */
export type SunsetPolicyId = typeof SunsetPolicyIdSchema.Type;

/**
 * A new Sunset Policy ID. IDs made later sort after earlier ones.
 *
 * @public
 */
export const newSunsetPolicyId = newId("sun").pipe(
  Effect.map((id) => SunsetPolicyIdSchema.make(id))
);

/**
 * A Sunset Policy Run's ID, `snr_…`.
 *
 * @public
 */
export const SunsetPolicyRunIdSchema = Schema.String.check(
  hasPrefix("snr")
).pipe(Schema.brand("SunsetPolicyRunId"));

/** @public */
export type SunsetPolicyRunId = typeof SunsetPolicyRunIdSchema.Type;

/**
 * A new Sunset Policy Run ID. IDs made later sort after earlier ones.
 *
 * @public
 */
export const newSunsetPolicyRunId = newId("snr").pipe(
  Effect.map((id) => SunsetPolicyRunIdSchema.make(id))
);
