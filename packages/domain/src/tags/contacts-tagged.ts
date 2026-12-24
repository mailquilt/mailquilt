import { Schema } from "effect";

import { Count } from "../shared/count.ts";

/** Result of a bulk attach operation across Contacts and Tags. */
export class ContactsTagged extends Schema.Class<ContactsTagged>(
  "ContactsTagged"
)({
  alreadyAttached: Count,
  attached: Count,
}) {}
