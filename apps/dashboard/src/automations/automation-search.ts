import {
  AutomationRunIdSchema,
  AutomationRunStatusSchema,
  AutomationVersionIdSchema,
  ContactSearch,
  EventName,
  StepIdSchema,
} from "@repo/domain";
import { flow, Schema } from "effect";
import type { Types } from "effect";

import {
  coercedString,
  droppedIfInvalid,
  oneCursor,
} from "../search-in-url.ts";

const AutomationsIndexSearchInUrl = Schema.Struct({
  event: Schema.optionalKey(droppedIfInvalid(coercedString(EventName))),
  new: Schema.optionalKey(droppedIfInvalid(Schema.Literals(["1", 1]))),
});

/** URL search state for `/automations`, allowing deep-links to create an event-triggered automation (ADR 0012). */
type AutomationsIndexSearch = typeof AutomationsIndexSearchInUrl.Type;

const decodeIndexSearch = Schema.decodeUnknownSync(AutomationsIndexSearchInUrl);

/** Decodes URL search params for `/automations`, dropping invalid values (ADR 0012). */
export const readAutomationsIndexSearch = flow(
  decodeIndexSearch,
  (parsed: AutomationsIndexSearch) => parsed
);

const TabSchema = Schema.Literals(["flow", "runs"]);

const AutomationDetailSearchInUrl = Schema.Struct({
  after: Schema.optionalKey(droppedIfInvalid(AutomationRunIdSchema)),
  before: Schema.optionalKey(droppedIfInvalid(AutomationRunIdSchema)),
  email: Schema.optionalKey(droppedIfInvalid(coercedString(ContactSearch))),
  runId: Schema.optionalKey(droppedIfInvalid(AutomationRunIdSchema)),
  status: Schema.optionalKey(droppedIfInvalid(AutomationRunStatusSchema)),
  stepId: Schema.optionalKey(droppedIfInvalid(coercedString(StepIdSchema))),
  tab: Schema.optionalKey(droppedIfInvalid(TabSchema)),
  versionId: Schema.optionalKey(droppedIfInvalid(AutomationVersionIdSchema)),
});

/**
 * URL search state for `/automations/$automationId`, keeping the active tab
 * (`flow` or `runs`) and any Runs filters/cursor across reloads and shared links
 * (ADR 0012).
 */
export type AutomationDetailSearch = typeof AutomationDetailSearchInUrl.Type;

const decodeDetailSearch = Schema.decodeUnknownSync(
  AutomationDetailSearchInUrl
);

const cleanDetailSearch = ({
  after,
  before,
  email,
  runId,
  status,
  stepId,
  tab,
  versionId,
}: AutomationDetailSearch) => {
  const result: Types.Mutable<AutomationDetailSearch> = {};

  if (tab === "runs") {
    result.tab = "runs";
  }

  if (status !== undefined) {
    result.status = status;
  }

  if (versionId !== undefined) {
    result.versionId = versionId;
  }

  if (stepId !== undefined) {
    result.stepId = stepId;
  }

  if (runId !== undefined) {
    result.runId = runId;
  }

  if (email !== undefined) {
    result.email = email;
  }

  Object.assign(result, oneCursor({ after, before }));

  return result satisfies AutomationDetailSearch;
};

/**
 * Decodes URL search params for `/automations/$automationId`, dropping any
 * invalid values so reload, back, and shared links stay consistent (ADR 0012).
 */
export const readAutomationDetailSearch = flow(
  decodeDetailSearch,
  cleanDetailSearch
);

export const AUTOMATIONS_NEED_AN_ORGANIZATION =
  "Create an organization first, then build multi-step automations for your contacts.";
