import { Schema } from "effect";

import { CampaignHtml, CampaignSubject } from "./campaign-content.ts";
import { ContactFieldsSchema } from "./contact-field.ts";
import { ContactIdSchema } from "./ids.ts";
import { MailAddress } from "./provider-connection.ts";

/**
 * Optional inputs for previewing a Campaign: preview as an existing Contact in
 * the Organization, supply sample custom field values or a sample email, and
 * optionally override the saved draft's `subject` or `html` before saving.
 */
export const CampaignPreviewRequest = Schema.Struct({
  contactId: Schema.optionalKey(ContactIdSchema),
  email: Schema.optionalKey(MailAddress),
  fields: Schema.optionalKey(ContactFieldsSchema),
  html: Schema.optionalKey(CampaignHtml),
  subject: Schema.optionalKey(CampaignSubject),
});

/**
 * Rendered preview of a Campaign with merge tags substituted (HTML-escaped in
 * `html`, raw in `text`, CR/LF-stripped in `subject`) and the Campaign footer
 * appended. Render `html` inside a sandboxed `<iframe>` without scripts.
 */
export class CampaignPreview extends Schema.Class<CampaignPreview>(
  "CampaignPreview"
)({
  html: Schema.String,
  subject: Schema.String,
  text: Schema.String,
}) {}

/**
 * Optional inputs for sending a test copy of a Campaign to the signed-in
 * member's own email address. Never accepts a recipient address: test sends go
 * only to the authenticated member's own email to prevent open-relay abuse.
 */
export const CampaignTestSendRequest = Schema.Struct({
  contactId: Schema.optionalKey(ContactIdSchema),
  fields: Schema.optionalKey(ContactFieldsSchema),
  html: Schema.optionalKey(CampaignHtml),
  subject: Schema.optionalKey(CampaignSubject),
});
