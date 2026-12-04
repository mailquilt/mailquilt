import { ContactImportIdSchema } from "@repo/domain";
import { Schema } from "effect";

import { droppedIfInvalid } from "../search-in-url.ts";

const ContactImportSearchInUrl = Schema.Struct({
  importId: Schema.optionalKey(droppedIfInvalid(ContactImportIdSchema)),
});

/**
 * The active CSV import job kept in `/contacts/import`'s URL so a reload
 * or leaving and returning reopens that import (ADR 0012). An unparseable
 * ID is dropped rather than failing the page.
 */
export type ContactImportSearch = typeof ContactImportSearchInUrl.Type;

/** Reads the Contact import page's search from the URL. */
export const decodeContactImportSearch = Schema.decodeUnknownSync(
  ContactImportSearchInUrl
);
