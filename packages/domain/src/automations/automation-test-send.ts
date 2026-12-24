import { Schema } from "effect";

import {
  CampaignHtml,
  CampaignSubject,
  MAX_CAMPAIGN_HTML_BYTES,
} from "../campaigns/campaign-content.ts";
import { ProviderConnectionIdSchema } from "../ids.ts";
import {
  MailAddress,
  SenderNameInput,
} from "../providers/provider-connection.ts";
import { noNulCharacters } from "../shared/no-nul-characters.ts";
import { StepIdSchema } from "./automation-definition.ts";

const OptionalTestPlainText = Schema.NullOr(
  Schema.String.check(
    Schema.isMaxLength(MAX_CAMPAIGN_HTML_BYTES),
    noNulCharacters
  )
);

/**
 * Inputs for sending a test copy of an Automation `send` step. Defaults `to`
 * to the signed-in user's email when called over a session, and accepts
 * optional overrides so unsaved edits in the builder can be tested directly.
 */
export const AutomationTestSendRequest = Schema.Struct({
  fromEmail: Schema.optionalKey(MailAddress),
  fromName: Schema.optionalKey(Schema.NullOr(SenderNameInput)),
  html: Schema.optionalKey(CampaignHtml),
  providerConnectionId: Schema.optionalKey(
    Schema.NullOr(ProviderConnectionIdSchema)
  ),
  replyTo: Schema.optionalKey(Schema.NullOr(MailAddress)),
  stepId: StepIdSchema,
  subject: Schema.optionalKey(CampaignSubject),
  text: Schema.optionalKey(OptionalTestPlainText),
  to: Schema.optionalKey(MailAddress),
});
