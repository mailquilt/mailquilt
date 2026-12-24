import { Schema } from "effect";

import {
  AutomationIdSchema,
  AutomationVersionIdSchema,
  ProviderConnectionIdSchema,
} from "../ids.ts";
import {
  AutomationDefinitionSchema,
  AutomationName,
  AutomationStatusSchema,
} from "./automation-definition.ts";
import { AutomationVersion } from "./automation-version.ts";

/** Full view of an Automation (`aut_…`) with its editable draft and latest published version. */
export class Automation extends Schema.Class<Automation>("Automation")({
  createdAt: Schema.DateTimeUtc,
  draftDefinition: AutomationDefinitionSchema,
  id: AutomationIdSchema,
  name: AutomationName,
  providerConnectionId: Schema.NullOr(ProviderConnectionIdSchema),
  publishedVersion: Schema.NullOr(AutomationVersion),
  publishedVersionId: Schema.NullOr(AutomationVersionIdSchema),
  status: AutomationStatusSchema,
  updatedAt: Schema.DateTimeUtc,
}) {}
