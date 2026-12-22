import { createFileRoute, deepEqual, redirect } from "@tanstack/react-router";
import { Schema } from "effect";
import { useEffect, useRef, useState } from "react";

import { failedWithoutRealData, loadingFirstTime } from "../../api.ts";
import { NeedsOrganization } from "../../audience/needs-organization.tsx";
import { OrganizationBillingTab } from "../../billing/organization-billing-tab.tsx";
import { useInstanceStatus } from "../../instance/instance-api.ts";
import { LoadFailed } from "../../layout/empty-state.tsx";
import { PageFrame } from "../../layout/page-frame.tsx";
import { PageHeader } from "../../layout/page-header.tsx";
import { PageAreaLoading } from "../../layout/page-states.tsx";
import { TableRegion } from "../../layout/table-region.tsx";
import { useOrganizations } from "../../organizations/organizations.tsx";
import { droppedIfInvalid } from "../../search-in-url.ts";

const CheckoutStatusSchema = Schema.Literals(["success"]);

const BillingSearch = Schema.Struct({
  checkout: Schema.optionalKey(droppedIfInvalid(CheckoutStatusSchema)),
});

const decodeBillingSearch = Schema.decodeUnknownSync(BillingSearch);

type CheckoutConfirmState = {
  readonly orgId: string;
  readonly phase: "confirming" | "settled";
} | null;

const useCheckoutConfirmState = ({
  activeOrgId,
  checkoutSucceeded,
  navigate,
}: {
  readonly activeOrgId: string | null;
  readonly checkoutSucceeded: boolean;
  readonly navigate: ReturnType<typeof Route.useNavigate>;
}) => {
  const checkoutStrippedRef = useRef(false);
  const [state, setState] = useState<CheckoutConfirmState>(null);

  const shouldStart =
    checkoutSucceeded && activeOrgId !== null && state?.orgId !== activeOrgId;

  const shouldClear =
    state !== null &&
    (activeOrgId !== state.orgId ||
      (state.phase === "settled" && !checkoutSucceeded));

  if (shouldStart) {
    setState({ orgId: activeOrgId, phase: "confirming" });
  } else if (shouldClear) {
    setState(null);
  }

  useEffect(() => {
    if (!checkoutSucceeded) {
      checkoutStrippedRef.current = false;

      return;
    }

    if (activeOrgId === null || checkoutStrippedRef.current) {
      return;
    }

    checkoutStrippedRef.current = true;
    void navigate({
      replace: true,
      search: {},
      to: "/billing",
    });
  }, [activeOrgId, checkoutSucceeded, navigate]);

  const checkoutConfirming =
    activeOrgId !== null &&
    state?.orgId === activeOrgId &&
    state.phase === "confirming";

  const markConfirmed = () => {
    if (activeOrgId !== null) {
      setState({ orgId: activeOrgId, phase: "settled" });
    }
  };

  return { checkoutConfirming, markConfirmed };
};

const Billing = () => {
  const { active } = useOrganizations();
  const instanceStatus = useInstanceStatus();
  const navigate = Route.useNavigate();
  const search = Route.useSearch();

  const hosted = instanceStatus.data?.hosted === true;
  const selfHostedConfirmed = instanceStatus.data?.hosted === false;

  useEffect(() => {
    if (selfHostedConfirmed) {
      void navigate({ replace: true, search: {}, to: "/settings" });
    }
  }, [navigate, selfHostedConfirmed]);

  const checkoutSucceeded = hosted && search.checkout === "success";

  const { checkoutConfirming, markConfirmed } = useCheckoutConfirmState({
    activeOrgId: active?.id ?? null,
    checkoutSucceeded,
    navigate,
  });

  if (loadingFirstTime(instanceStatus) || selfHostedConfirmed) {
    return <PageAreaLoading label="Loading billing" />;
  }

  if (!active) {
    return (
      <NeedsOrganization
        description="Billing belongs to your organization’s billing account. Name an organization on Home first."
        title="Billing"
      />
    );
  }

  if (failedWithoutRealData(instanceStatus)) {
    return (
      <PageFrame>
        <div className="mq-capped">
          <PageHeader
            description="Plan, monthly send allowance, and invoices for the billing account linked to this organization."
            title="Billing"
            titleDetail="Billing account"
          />
          <div className="mt-6">
            <TableRegion label="Billing">
              <LoadFailed
                onRetry={() => {
                  void instanceStatus.refetch();
                }}
                retrying={instanceStatus.isFetching}
                title="Billing details didn’t load"
              />
            </TableRegion>
          </div>
        </div>
      </PageFrame>
    );
  }

  return (
    <PageFrame>
      <div className="mq-capped">
        <PageHeader
          description="Plan, monthly send allowance, and invoices for the billing account linked to this organization."
          title="Billing"
          titleDetail="Billing account"
        />
        <div className="mt-6">
          <OrganizationBillingTab
            checkoutConfirming={checkoutConfirming}
            key={active.id}
            onCheckoutConfirmed={markConfirmed}
            organization={active}
          />
        </div>
      </div>
    </PageFrame>
  );
};

export const Route = createFileRoute("/_app/billing")({
  // WARNING: the router keeps every key validateSearch leaves out, so an address with a part it drops is replaced with the cleaned one (ADR 0012).
  beforeLoad: ({ search }) => {
    const cleaned = decodeBillingSearch(search);

    if (!deepEqual(cleaned, search)) {
      throw redirect({ replace: true, search: cleaned, to: "/billing" });
    }
  },
  component: Billing,
  head: () => ({ meta: [{ title: "Billing – Mailquilt" }] }),
  validateSearch: decodeBillingSearch,
});
