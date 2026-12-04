import type {
  OrganizationId,
  SecurityEventId,
  SecurityEventKind,
} from "@repo/domain";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Predicate } from "effect";

import { callApi, retryUnlessSignedOut } from "../api.ts";

export interface SecurityEventsFilter {
  readonly after?: SecurityEventId;
  readonly before?: SecurityEventId;
  readonly kind?: SecurityEventKind;
}

export const securityEventsKey = (
  organizationId: OrganizationId,
  filter: SecurityEventsFilter
) => ["organizations", organizationId, "security-events", filter] as const;

export const useSecurityEvents = (
  organizationId: OrganizationId,
  filter: SecurityEventsFilter
) =>
  useQuery({
    placeholderData: keepPreviousData,
    queryFn: ({ signal }) =>
      callApi(
        (client) =>
          client.securityEvents.list({
            params: { organizationId },
            query: filter,
          }),
        signal
      ),
    queryKey: securityEventsKey(organizationId, filter),
    retry: (failures, error) =>
      !Predicate.isTagged(error, "InsufficientRole") &&
      retryUnlessSignedOut(failures, error),
  });
