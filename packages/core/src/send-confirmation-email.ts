import {
  ContactIdSchema,
  ListIdSchema,
  OrganizationIdSchema,
} from "@repo/domain";
import { Schema } from "effect";

/** Send a double opt-in confirmation email for a Contact's pending Subscription to a List. */
export class SendConfirmationEmail extends Schema.TaggedClass<SendConfirmationEmail>()(
  "SendConfirmationEmail",
  {
    organizationId: OrganizationIdSchema,
    listId: ListIdSchema,
    contactId: ContactIdSchema,
  }
) {}
