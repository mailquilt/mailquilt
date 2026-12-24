import { Schema } from "effect";

import { TagIdSchema } from "../ids.ts";
import { TagName } from "./tag.ts";

/** Compact Tag reference attached to a Contact response. */
export class ContactTag extends Schema.Class<ContactTag>("ContactTag")({
  id: TagIdSchema,
  name: TagName,
}) {}
