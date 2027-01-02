import { createFileRoute, deepEqual, redirect } from "@tanstack/react-router";
import { Schema } from "effect";
import { useEffect, useRef, useState } from "react";

import { failedWithoutRealData, loadingFirstTime } from "../../api.ts";
import { formatCount } from "../../audience/format.ts";
import { NeedsOrganization } from "../../audience/needs-organization.tsx";
import { useOrganizationBilling } from "../../billing/billing-api.ts";
import { planDefinition } from "../../billing/billing-plans.ts";
import { OrganizationBillingTab } from "../../billing/organization-billing-tab.tsx";
import { OrganizationsHealthTab } from "../../billing/organizations-health-tab.tsx";
import { useT } from "../../i18n/i18n-context.tsx";
import type { NamespaceTranslator } from "../../i18n/namespaces.ts";
import { useInstanceStatus } from "../../instance/instance-api.ts";
import { LoadFailed } from "../../layout/empty-state.tsx";
import { PageFrame } from "../../layout/page-frame.tsx";
import { PageHeader } from "../../layout/page-header.tsx";
import { PageAreaLoading } from "../../layout/page-states.tsx";
import { TableRegion } from "../../layout/table-region.tsx";
import { UnderlineTabs } from "../../layout/tabs.tsx";
import { useOrganizations } from "../../organizations/organizations.tsx";
import { droppedIfInvalid } from "../../search-in-url.ts";

const CheckoutStatusSchema = Schema.Literals(["success"]);
const BillingTabSchema = Schema.Literals(["health", "plan"]);

const BillingSearch = Schema.Struct({
  checkout: Schema.optionalKey(droppedIfInvalid(CheckoutStatusSchema)),
  tab: Schema.optionalKey(droppedIfInvalid(BillingTabSchema)),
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

  const shouldClear = state !== null && activeOrgId !== state.orgId;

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

  const checkoutSettled =
    activeOrgId !== null &&
    state?.orgId === activeOrgId &&
    state.phase === "settled";

  const markConfirmed = () => {
    if (activeOrgId !== null) {
      setState({ orgId: activeOrgId, phase: "settled" });
    }
  };

  const clearSettled = () => {
    if (state?.phase === "settled") {
      setState(null);
    }
  };

  return { checkoutConfirming, checkoutSettled, clearSettled, markConfirmed };
};

const BillingOwnerTabsView = ({
  active,
  activeTab,
  checkoutConfirming,
  headerDescription,
  onCheckoutConfirmed,
  onSelectTab,
  titleDetail,
}: {
  readonly active: NonNullable<ReturnType<typeof useOrganizations>["active"]>;
  readonly activeTab: "health" | "plan";
  readonly checkoutConfirming: boolean;
  readonly headerDescription: string;
  readonly onCheckoutConfirmed: () => void;
  readonly onSelectTab: (tab: "health" | "plan") => void;
  readonly titleDetail: string | undefined;
}) => {
  const t = useT("settings");

  return (
    <PageFrame>
      <PageHeader
        description={headerDescription}
        title={t("billingRegionLabel")}
        titleDetail={titleDetail}
      />
      <UnderlineTabs
        onValueChange={(next) => {
          if (next === "health" || next === "plan") {
            onSelectTab(next);
          }
        }}
        tabs={[
          { label: t("billingHealthRegionLabel"), value: "health" },
          { label: t("billingTabPlanAndBilling"), value: "plan" },
        ]}
        value={activeTab}
      />
      {activeTab === "health" ? (
        <OrganizationsHealthTab
          key={`health-${active.id}`}
          organizationId={active.id}
        />
      ) : (
        <div className="mt-6 max-w-(--mq-form-width)">
          <OrganizationBillingTab
            checkoutConfirming={checkoutConfirming}
            key={active.id}
            onCheckoutConfirmed={onCheckoutConfirmed}
            organization={active}
          />
        </div>
      )}
    </PageFrame>
  );
};

const BillingInstanceLoadFailed = ({
  onRetry,
  retrying,
}: {
  readonly onRetry: () => void;
  readonly retrying: boolean;
}) => {
  const t = useT("settings");

  return (
    <PageFrame>
      <div className="mq-capped">
        <PageHeader
          description={t("billingHeaderDescSingle")}
          title={t("billingRegionLabel")}
        />
        <div className="mt-6">
          <TableRegion label={t("billingRegionLabel")}>
            <LoadFailed
              onRetry={onRetry}
              retrying={retrying}
              title={t("billingLoadFailed")}
            />
          </TableRegion>
        </div>
      </div>
    </PageFrame>
  );
};

const billingHeaderProps = (
  account:
    | {
        readonly isBillingAccountOwner: boolean;
        readonly organizationCount: number;
        readonly plan: Parameters<typeof planDefinition>[0];
      }
    | null
    | undefined,
  role: NonNullable<ReturnType<typeof useOrganizations>["active"]>["role"],
  t: NamespaceTranslator<"settings">
) => {
  const isOwner = role === "owner" && account?.isBillingAccountOwner === true;

  return {
    description: isOwner
      ? t("billingHeaderDescOwner", { plan: planDefinition(account.plan).name })
      : t("billingHeaderDescSingle"),
    isOwner,
    titleDetail:
      isOwner && account.organizationCount > 0
        ? formatCount(account.organizationCount)
        : undefined,
  };
};

const BillingReadyView = ({
  account,
  active,
  checkoutConfirming,
  checkoutSettled,
  checkoutSucceeded,
  onCheckoutConfirmed,
  onSelectTab,
  requestedTab,
}: {
  readonly account:
    | {
        readonly isBillingAccountOwner: boolean;
        readonly organizationCount: number;
        readonly plan: Parameters<typeof planDefinition>[0];
      }
    | null
    | undefined;
  readonly active: NonNullable<ReturnType<typeof useOrganizations>["active"]>;
  readonly checkoutConfirming: boolean;
  readonly checkoutSettled: boolean;
  readonly checkoutSucceeded: boolean;
  readonly onCheckoutConfirmed: () => void;
  readonly onSelectTab: (tab: "health" | "plan") => void;
  readonly requestedTab: "health" | "plan" | undefined;
}) => {
  const t = useT("settings");
  const header = billingHeaderProps(account, active.role, t);

  if (header.isOwner && !checkoutConfirming) {
    const activeTab =
      checkoutSucceeded || checkoutSettled
        ? "plan"
        : (requestedTab ?? "health");

    return (
      <BillingOwnerTabsView
        active={active}
        activeTab={activeTab}
        checkoutConfirming={checkoutConfirming}
        headerDescription={header.description}
        onCheckoutConfirmed={onCheckoutConfirmed}
        onSelectTab={onSelectTab}
        titleDetail={header.titleDetail}
      />
    );
  }

  return (
    <PageFrame>
      <div className="mq-capped">
        <PageHeader
          description={header.description}
          title={t("billingRegionLabel")}
          titleDetail={header.titleDetail}
        />
        <div className="mt-6">
          <OrganizationBillingTab
            checkoutConfirming={checkoutConfirming}
            key={active.id}
            onCheckoutConfirmed={onCheckoutConfirmed}
            organization={active}
          />
        </div>
      </div>
    </PageFrame>
  );
};

const Billing = () => {
  const t = useT("settings");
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

  const { checkoutConfirming, checkoutSettled, clearSettled, markConfirmed } =
    useCheckoutConfirmState({
      activeOrgId: active?.id ?? null,
      checkoutSucceeded,
      navigate,
    });

  const deferRouteBillingQuery = checkoutConfirming || checkoutSucceeded;

  const billing = useOrganizationBilling(active?.id, {
    enabled: hosted && active !== null && !deferRouteBillingQuery,
  });

  const waitingForBilling =
    hosted &&
    active !== null &&
    !deferRouteBillingQuery &&
    loadingFirstTime(billing);

  if (
    loadingFirstTime(instanceStatus) ||
    selfHostedConfirmed ||
    waitingForBilling
  ) {
    return <PageAreaLoading label={t("billingLoading")} />;
  }

  if (!active) {
    return (
      <NeedsOrganization
        description={t("billingNeedsOrgDesc")}
        title={t("billingRegionLabel")}
      />
    );
  }

  if (failedWithoutRealData(instanceStatus)) {
    return (
      <BillingInstanceLoadFailed
        onRetry={() => {
          void instanceStatus.refetch();
        }}
        retrying={instanceStatus.isFetching}
      />
    );
  }

  return (
    <BillingReadyView
      account={billing.data?.hosted ? billing.data.billingAccount : null}
      active={active}
      checkoutConfirming={checkoutConfirming}
      checkoutSettled={checkoutSettled}
      checkoutSucceeded={checkoutSucceeded}
      onCheckoutConfirmed={markConfirmed}
      onSelectTab={(next) => {
        clearSettled();
        void navigate({
          replace: true,
          search: next === "health" ? {} : { tab: "plan" },
          to: "/billing",
        });
      }}
      requestedTab={search.tab}
    />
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
