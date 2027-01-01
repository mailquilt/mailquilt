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
  OrganizationTwoFactorRequiredError,
  RateLimitedError,
  SignInRequiredError,
} from "./errors.ts";
import { organizationParams, singleCursorFilter } from "./params.ts";

const SecurityEventQuery = Schema.Struct({
  after: Schema.optionalKey(SecurityEventIdSchema),
  before: Schema.optionalKey(SecurityEventIdSchema),
  kind: Schema.optionalKey(SecurityEventKindSchema),
}).check(singleCursorFilter);

/**
 * An Organization's security event log, retained for 365 days by default
 * (configurable `90`–`3650` days via `SECURITY_LOG_RETENTION_DAYS`) and
 * visible only to its owners.
 */
export class SecurityEventsApi extends HttpApiGroup.make("securityEvents").add(
  HttpApiEndpoint.get(
    "list",
    "/organizations/:organizationId/security-events",
    {
      error: [
        SignInRequiredError,
        OrganizationNotFoundError,
        OrganizationTwoFactorRequiredError,
        InsufficientRoleError,
        RateLimitedError,
      ],
      params: organizationParams,
      query: SecurityEventQuery,
      success: SecurityEventPage,
    }
  )
) {}
