import {
  SecurityEventIdSchema,
  SecurityEventKindSchema,
  SecurityEventPage,
} from "@repo/domain";
import { Schema } from "effect";
import { HttpApiEndpoint, HttpApiGroup } from "effect/http-api";

import {
  InsufficientRoleError,
  OrganizationNotFoundError,
  RateLimitedError,
  SignInRequiredError,
} from "./errors.ts";
import { organizationParams, singleCursorFilter } from "./params.ts";

/**
 * Which page of security events to list: `after` and `before` are another
 * page's `next` and `previous` cursors (ADR 0008), and `kind` optionally
 * narrows to one event kind.
 */
export const SecurityEventQuery = Schema.Struct({
  after: Schema.optionalKey(SecurityEventIdSchema),
  before: Schema.optionalKey(SecurityEventIdSchema),
  kind: Schema.optionalKey(SecurityEventKindSchema),
}).check(singleCursorFilter);

/**
 * An Organization's security event log, kept for 90 days and visible only to
 * its owners.
 */
export class SecurityEventsApi extends HttpApiGroup.make("securityEvents").add(
  HttpApiEndpoint.get(
    "list",
    "/organizations/:organizationId/security-events",
    {
      error: [
        SignInRequiredError,
        OrganizationNotFoundError,
        InsufficientRoleError,
        RateLimitedError,
      ],
      params: organizationParams,
      query: SecurityEventQuery,
      success: SecurityEventPage,
    }
  )
) {}
