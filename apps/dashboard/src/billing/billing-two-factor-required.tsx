import { LinkButton } from "@cloudflare/kumo";
import { Predicate } from "effect";

import { detailFromError } from "../api-errors.ts";
import { EmptyState } from "../layout/empty-state.tsx";

const BILLING_TWO_FACTOR_HREF = `/account?tab=two-factor&next=${encodeURIComponent("/billing")}`;

const DEFAULT_BILLING_TWO_FACTOR_DETAIL =
  "This billing account includes an organization that requires two-factor authentication. Set up 2FA on your account to continue.";

const readEnforcingOrganizationName = (error: Error) =>
  Predicate.hasProperty(error, "organizationName") &&
  Predicate.isString(error.organizationName) &&
  error.organizationName.trim() !== ""
    ? error.organizationName.trim()
    : null;

const billingTwoFactorDescription = (error: Error) => {
  const detail = detailFromError(error, DEFAULT_BILLING_TWO_FACTOR_DETAIL);
  const organizationName = readEnforcingOrganizationName(error);

  if (organizationName !== null && !detail.includes(organizationName)) {
    return `Required by ${organizationName}. ${detail}`;
  }

  return detail;
};

/**
 * Intentional 2FA-required notice rendered on `/billing` and Organizations
 * Health when a sibling Organization on the hosted Billing Account enforces
 * two-factor authentication, replacing the generic `LoadFailed` retry UI.
 */
export const BillingTwoFactorRequiredState = ({
  error,
}: {
  readonly error: Error;
}) => (
  <EmptyState
    actions={
      <LinkButton href={BILLING_TWO_FACTOR_HREF} variant="primary">
        Set up two-factor authentication
      </LinkButton>
    }
    description={billingTwoFactorDescription(error)}
    icon="slot"
    title="Two-factor authentication required"
  />
);
