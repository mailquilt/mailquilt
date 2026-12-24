import { Schema } from "effect";

import { Count } from "../shared/count.ts";

/** Result of a bulk detach operation across Contacts and Tags. */
export class ContactsUntagged extends Schema.Class<ContactsUntagged>(
  "ContactsUntagged"
)({
  detached: Count,
  notAttached: Count,
}) {}
