import { LinkButton } from "@cloudflare/kumo";
import { Predicate } from "effect";

import { detailFromError } from "../api-errors.ts";
import { useT } from "../i18n/i18n-context.tsx";
import type { NamespaceTranslator } from "../i18n/namespaces.ts";
import { EmptyState } from "../layout/empty-state.tsx";

const BILLING_TWO_FACTOR_HREF = `/account?tab=two-factor&next=${encodeURIComponent("/billing")}`;

const readEnforcingOrganizationName = (error: Error) =>
  Predicate.hasProperty(error, "organizationName") &&
  Predicate.isString(error.organizationName) &&
  error.organizationName.trim() !== ""
    ? error.organizationName.trim()
    : null;

const billingTwoFactorDescription = (
  error: Error,
  t: NamespaceTranslator<"settings">
) => {
  const detail = detailFromError(error, t("billingTwoFactorDefaultDetail"));
  const organizationName = readEnforcingOrganizationName(error);

  if (organizationName !== null && !detail.includes(organizationName)) {
    return t("billingTwoFactorRequiredBy", {
      detail,
      organization: organizationName,
    });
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
}) => {
  const t = useT("settings");

  return (
    <EmptyState
      actions={
        <LinkButton href={BILLING_TWO_FACTOR_HREF} variant="primary">
          {t("twoFactorSetUpAction")}
        </LinkButton>
      }
      description={billingTwoFactorDescription(error, t)}
      icon="slot"
      title={t("twoFactorRequiredTitle")}
    />
  );
};
