import { ContactImportIdSchema } from "@repo/domain";
import { Schema } from "effect";

import { droppedIfInvalid } from "../../search-in-url.ts";

const ContactImportSearchInUrl = Schema.Struct({
  importId: Schema.optionalKey(droppedIfInvalid(ContactImportIdSchema)),
});

/** Reads the Contact import page's search from the URL. */
export const decodeContactImportSearch = Schema.decodeUnknownSync(
  ContactImportSearchInUrl
);
