import { Banner, Button, Input } from "@cloudflare/kumo";
import {
  excessOrganizationsAfterCheckout,
  ExtraBurstBlocks,
  ExtraOrganizations,
  ExtraVolumeBlocks,
  HIGH_VOLUME_VERIFICATION_THRESHOLD,
  includedOrganizationsForPlan,
  monthlySendLimitFor,
  organizationLimitFor,
  perOrganizationMonthlySendLimitFor,
  planSupportsExtraBurstBlocks,
  planSupportsExtraOrganizations,
  planSupportsExtraVolumeBlocks,
  requiresHighVolumeVerification,
  softBufferLimitFor,
} from "@repo/domain";
import type {
  BillingAccount,
  BillingInterval,
  OrganizationBillingUsage,
  OrganizationId,
  Plan,
} from "@repo/domain";
import { useForm, useStore } from "@tanstack/react-form";
import { Option, Schema } from "effect";
import { useEffect, useId, useRef, useState } from "react";

import { formatCount } from "../audience/format.ts";
import { submitForm } from "../forms/submit-form.ts";
import { useT } from "../i18n/i18n-context.tsx";
import type { NamespaceTranslator } from "../i18n/namespaces.ts";
import {
  MinusIcon,
  PlusIcon,
  WarningCircleIcon,
  WarningIcon,
} from "../icons/icons.tsx";
import { ActionDialog } from "../layout/action-dialog.tsx";
import { useConfirmationToast } from "../layout/toast.tsx";
import {
  useCreateBillingCheckout,
  useUpdateBillingPlan,
} from "./billing-api.ts";
import { billingActionErrorMessage } from "./billing-errors.ts";
import {
  billingTotalBreakdown,
  initialEligiblePlan,
  intervalLabel,
  isPlanSelectableForCheckout,
  navigateToBillingUrl,
  planDefinition,
} from "./billing-plans.ts";
import { PlanChooser } from "./plan-chooser.tsx";

const MAX_EXTRA_ORGANIZATIONS = 1000;
const MAX_EXTRA_BURST_BLOCKS = 100;
const MAX_EXTRA_VOLUME_BLOCKS = 100;
const EXTRA_BURST_SENDS = 1_000_000;
const NON_NEGATIVE_DIGITS = /^\d+$/u;

const decodeFieldIssue = Schema.decodeUnknownOption(
  Schema.Union([Schema.String, Schema.Struct({ message: Schema.String })])
);

const firstFieldErrorMessage = (errors: readonly unknown[]) =>
  Option.getOrUndefined(
    Option.map(decodeFieldIssue(errors.at(0)), (issue) =>
      Schema.is(Schema.String)(issue) ? issue : issue.message
    )
  );

const QuantityStepperField = ({
  busy,
  description,
  error,
  inputRef,
  label,
  max,
  min,
  name,
  onBlur,
  onChange,
  value,
}: {
  readonly busy: boolean;
  readonly description: string;
  readonly error: string | undefined;
  readonly inputRef: React.RefObject<HTMLInputElement | null>;
  readonly label: string;
  readonly max: number;
  readonly min: number;
  readonly name: string;
  readonly onBlur: () => void;
  readonly onChange: (next: string) => void;
  readonly value: string;
}) => {
  const t = useT("settings");
  const inputId = useId();
  const labelId = useId();
  const descriptionId = useId();
  const errorId = useId();
  const parsed = parseNonNegativeInt(value);
  const current = parsed ?? min;

  const decreaseDisabled = busy || (parsed !== null && parsed <= min);
  const increaseDisabled = busy || (parsed !== null && parsed >= max);

  const describedBy = error ? `${descriptionId} ${errorId}` : descriptionId;

  const lowerLabel = `${label.slice(0, 1).toLowerCase()}${label.slice(1)}`;

  return (
    <div className="flex flex-col gap-1.5">
      <label
        className="text-base font-medium text-kumo-strong"
        htmlFor={inputId}
        id={labelId}
      >
        {label}
      </label>
      <div className="flex items-center gap-2">
        <Button
          aria-label={t("billingStepperDecreaseAria", { label: lowerLabel })}
          className="size-10 shrink-0 justify-center px-0 text-base max-sm:size-11 pointer-coarse:size-11"
          disabled={decreaseDisabled}
          onClick={() => {
            const next = Math.max(min, current - 1);

            onChange(String(next));

            if (next <= min) {
              inputRef.current?.focus();
            }
          }}
          size="lg"
          type="button"
          variant="secondary"
        >
          <MinusIcon aria-hidden="true" className="size-4" />
        </Button>
        <Input
          aria-describedby={describedBy}
          aria-invalid={error ? true : undefined}
          aria-labelledby={labelId}
          className="min-w-0 flex-1 text-center tabular-nums max-sm:h-11 max-sm:text-lg pointer-coarse:h-11 pointer-coarse:text-lg"
          id={inputId}
          inputMode="numeric"
          name={name}
          onBlur={onBlur}
          onChange={(event) => onChange(event.target.value)}
          ref={inputRef}
          required
          size="lg"
          value={value}
        />
        <Button
          aria-label={t("billingStepperIncreaseAria", { label: lowerLabel })}
          className="size-10 shrink-0 justify-center px-0 text-base max-sm:size-11 pointer-coarse:size-11"
          disabled={increaseDisabled}
          onClick={() => {
            const next = Math.min(max, current + 1);

            onChange(String(next));

            if (next >= max) {
              inputRef.current?.focus();
            }
          }}
          size="lg"
          type="button"
          variant="secondary"
        >
          <PlusIcon aria-hidden="true" className="size-4" />
        </Button>
      </div>
      <p className="text-xs leading-snug text-kumo-subtle" id={descriptionId}>
        {description}
      </p>
      {error ? (
        <p className="text-sm text-kumo-danger" id={errorId} role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
};

const parseNonNegativeInt = (raw: string) => {
  const trimmed = raw.trim();

  if (!NON_NEGATIVE_DIGITS.test(trimmed)) {
    return null;
  }

  const parsed = Math.trunc(Number(trimmed));

  return Number.isSafeInteger(parsed) ? parsed : null;
};

const formatRemovedAddOnList = (parts: readonly string[]) => {
  if (parts.length <= 1) {
    return parts[0] ?? "";
  }

  if (parts.length === 2) {
    return `${parts[0]} and ${parts[1]}`;
  }

  return `${parts.slice(0, -1).join(", ")}, and ${parts.at(-1)}`;
};

const resolveRemovedAddOnsWarning = (input: {
  readonly account: BillingAccount;
  readonly isCheckoutFlow: boolean;
  readonly nextExtraBurstBlocks: number;
  readonly nextExtraOrganizations: number;
  readonly nextExtraVolumeBlocks: number;
  readonly nextMonthlySendLimit: number;
  readonly nextOrgLimit: number;
  readonly planName: string;
}) => {
  if (input.isCheckoutFlow) {
    return null;
  }

  const removedExtraOrganizations = Math.max(
    0,
    input.account.extraOrganizations - input.nextExtraOrganizations
  );

  const removedExtraBurstBlocks = Math.max(
    0,
    input.account.extraBurstBlocks - input.nextExtraBurstBlocks
  );

  const removedExtraVolumeBlocks = Math.max(
    0,
    input.account.extraVolumeBlocks - input.nextExtraVolumeBlocks
  );

  const parts: string[] = [];

  if (removedExtraOrganizations > 0) {
    parts.push(
      `${formatCount(removedExtraOrganizations)} extra ${removedExtraOrganizations === 1 ? "organization" : "organizations"}`
    );
  }

  if (removedExtraBurstBlocks > 0) {
    parts.push(
      `${formatCount(removedExtraBurstBlocks)} extra +1M burst ${removedExtraBurstBlocks === 1 ? "pack" : "packs"}`
    );
  }

  if (removedExtraVolumeBlocks > 0) {
    parts.push(
      `${formatCount(removedExtraVolumeBlocks)} extra +10M volume ${removedExtraVolumeBlocks === 1 ? "block" : "blocks"}`
    );
  }

  if (parts.length === 0) {
    return null;
  }

  const removedSendAddOns =
    removedExtraBurstBlocks > 0 || removedExtraVolumeBlocks > 0;

  let description = `Extra send add-ons are adjusted immediately (prorated through Creem). New allowance: ${formatCount(input.nextMonthlySendLimit)} emails/month.`;

  if (removedExtraOrganizations > 0 && removedSendAddOns) {
    description = `These add-ons are adjusted immediately (prorated through Creem). New limits: ${formatCount(input.nextOrgLimit)} ${input.nextOrgLimit === 1 ? "organization" : "organizations"} and ${formatCount(input.nextMonthlySendLimit)} emails/month.`;
  } else if (removedExtraOrganizations > 0) {
    description = `Extra organizations are reset to 0 immediately (prorated through Creem). New limit: ${formatCount(input.nextOrgLimit)} ${input.nextOrgLimit === 1 ? "organization" : "organizations"}.`;
  } else if (removedExtraBurstBlocks > 0 && removedExtraVolumeBlocks === 0) {
    description = `Extra +1M burst packs are adjusted immediately (prorated through Creem). New allowance: ${formatCount(input.nextMonthlySendLimit)} emails/month.`;
  } else if (removedExtraVolumeBlocks > 0 && removedExtraBurstBlocks === 0) {
    description = `Extra volume blocks are reset to 0 immediately (prorated through Creem). New allowance: ${formatCount(input.nextMonthlySendLimit)} emails/month.`;
  }

  return {
    description,
    title: `Switching to ${input.planName} removes ${formatRemovedAddOnList(parts)}`,
  };
};

const resolveUsageCapWarning = (input: {
  readonly account: BillingAccount;
  readonly nextMonthlySendLimit: number;
  readonly nextPerOrgLimit: number | null;
  readonly planName: string;
  readonly selectedPlan: Plan;
  readonly usage: OrganizationBillingUsage | null;
}) => {
  const {
    account,
    nextMonthlySendLimit,
    nextPerOrgLimit,
    planName,
    selectedPlan,
    usage,
  } = input;

  const introducesLowerPerOrgCap =
    nextPerOrgLimit !== null &&
    (account.perOrganizationMonthlySendLimit === null ||
      nextPerOrgLimit < account.perOrganizationMonthlySendLimit);

  const shouldWarn =
    selectedPlan !== account.plan ||
    nextMonthlySendLimit < account.monthlySendLimit ||
    introducesLowerPerOrgCap;

  if (!shouldWarn || usage === null) {
    return null;
  }

  const currentPeriodSentCount = usage.combinedSentCount ?? usage.sentCount;
  const combinedSoftBufferLimit = softBufferLimitFor(nextMonthlySendLimit);

  const canComparePerOrgUsage =
    usage.combinedSentCount !== null || account.organizationCount <= 1;

  const perOrgSoftBufferLimit =
    nextPerOrgLimit === null ? null : softBufferLimitFor(nextPerOrgLimit);

  if (currentPeriodSentCount >= combinedSoftBufferLimit) {
    return {
      description: `You’ve already sent ${formatCount(currentPeriodSentCount)} emails this billing period, which is at or above ${planName}’s ${formatCount(combinedSoftBufferLimit)} soft buffer (${formatCount(nextMonthlySendLimit)} allowance + 10% buffer). New or scheduled campaigns, transactional emails, active automations, and double opt-in confirmations will be blocked until the next billing period.`,
      title: "Current usage has reached the target plan’s soft buffer",
    };
  }

  if (
    canComparePerOrgUsage &&
    nextPerOrgLimit !== null &&
    perOrgSoftBufferLimit !== null &&
    usage.sentCount >= perOrgSoftBufferLimit
  ) {
    return {
      description: `This organization has already sent ${formatCount(usage.sentCount)} emails this billing period, which is at or above ${planName}’s ${formatCount(perOrgSoftBufferLimit)} per-organization soft buffer (${formatCount(nextPerOrgLimit)} allowance + 10% buffer). New or scheduled campaigns, transactional emails, active automations, and double opt-in confirmations for this organization will be blocked until the next billing period.`,
      title: `Current usage has reached ${planName}’s per-organization soft buffer`,
    };
  }

  if (currentPeriodSentCount >= nextMonthlySendLimit) {
    return {
      description: `You’ve already sent ${formatCount(currentPeriodSentCount)} emails this billing period, which has reached ${planName}’s ${formatCount(nextMonthlySendLimit)} emails/month allowance. Starting or scheduling new campaigns will be paused while transactional emails and active automations continue through the 10% soft buffer up to ${formatCount(combinedSoftBufferLimit)} emails until the next billing period.`,
      title: "Current usage has reached the target plan’s monthly cap",
    };
  }

  if (
    canComparePerOrgUsage &&
    nextPerOrgLimit !== null &&
    perOrgSoftBufferLimit !== null &&
    usage.sentCount >= nextPerOrgLimit
  ) {
    return {
      description: `This organization has already sent ${formatCount(usage.sentCount)} emails this billing period, which has reached ${planName}’s ${formatCount(nextPerOrgLimit)} emails/month per-organization cap. Starting or scheduling new campaigns for this organization will be paused while transactional emails and active automations continue through the 10% soft buffer up to ${formatCount(perOrgSoftBufferLimit)} emails until the next billing period.`,
      title: `Current usage has reached ${planName}’s per-organization cap`,
    };
  }

  return null;
};

const resolveReactivationExcessWarning = (input: {
  readonly isCheckoutFlow: boolean;
  readonly organizationCount: number;
  readonly selectedPlan: Plan;
}) => {
  if (
    !input.isCheckoutFlow ||
    !planSupportsExtraOrganizations(input.selectedPlan)
  ) {
    return { excessOrgsAfterCheckout: 0, warning: null };
  }

  const excessOrgsAfterCheckout = excessOrganizationsAfterCheckout(
    input.selectedPlan,
    input.organizationCount
  );

  if (excessOrgsAfterCheckout <= 0) {
    return { excessOrgsAfterCheckout: 0, warning: null };
  }

  const includedOrgs = includedOrganizationsForPlan(input.selectedPlan);
  const planName = planDefinition(input.selectedPlan).name;

  const orgWord =
    excessOrgsAfterCheckout === 1 ? "organization" : "organizations";

  return {
    excessOrgsAfterCheckout,
    warning: {
      description: `${formatCount(excessOrgsAfterCheckout)} ${orgWord} above the ${formatCount(includedOrgs)}-organization ${planName} base limit will stay read-only after checkout (with sending paused) until you add extra organizations under Add-ons.`,
      title:
        excessOrgsAfterCheckout === 1
          ? "1 organization stays read-only after checkout"
          : `${formatCount(excessOrgsAfterCheckout)} organizations stay read-only after checkout`,
    },
  };
};

const resolveChangePlanActionLabel = (
  isCheckoutFlow: boolean,
  unchanged: boolean,
  t?: NamespaceTranslator<"settings">
) => {
  if (isCheckoutFlow) {
    return t ? t("billingContinueCheckoutAction") : "Continue to checkout";
  }

  if (unchanged) {
    return t ? t("billingDialogDoneAction") : "Done";
  }

  return t ? t("billingDialogUpdatePlanAction") : "Update plan";
};

const resolveNextPlanAddOns = (
  account: BillingAccount,
  selectedPlan: Plan,
  isCheckoutFlow: boolean
) => {
  if (isCheckoutFlow) {
    return {
      nextExtraBurstBlocks: 0,
      nextExtraOrganizations: 0,
      nextExtraVolumeBlocks: 0,
    };
  }

  const nextExtraOrganizations = planSupportsExtraOrganizations(selectedPlan)
    ? account.extraOrganizations
    : 0;

  const nextExtraVolumeBlocks =
    planSupportsExtraVolumeBlocks(selectedPlan) &&
    account.highVolumeVerifiedAt !== null
      ? account.extraVolumeBlocks
      : 0;

  let nextExtraBurstBlocks = planSupportsExtraBurstBlocks(selectedPlan)
    ? account.extraBurstBlocks
    : 0;

  if (
    nextExtraBurstBlocks > 0 &&
    account.highVolumeVerifiedAt === null &&
    requiresHighVolumeVerification({
      extraBurstBlocks: nextExtraBurstBlocks,
      extraVolumeBlocks: nextExtraVolumeBlocks,
      plan: selectedPlan,
    })
  ) {
    const baseWithoutBursts = monthlySendLimitFor({
      betaMonthlyLimit: null,
      extraBurstBlocks: 0,
      extraVolumeBlocks: nextExtraVolumeBlocks,
      plan: selectedPlan,
      status: "active",
    });

    const maxSelfServeBursts = Math.max(
      0,
      Math.floor(
        (HIGH_VOLUME_VERIFICATION_THRESHOLD - baseWithoutBursts) /
          EXTRA_BURST_SENDS
      )
    );

    nextExtraBurstBlocks = Math.min(nextExtraBurstBlocks, maxSelfServeBursts);
  }

  return {
    nextExtraBurstBlocks,
    nextExtraOrganizations,
    nextExtraVolumeBlocks,
  };
};

const resolveChangePlanCopy = (
  isCheckoutFlow: boolean,
  t?: NamespaceTranslator<"settings">
) => {
  if (t !== undefined) {
    return {
      description: isCheckoutFlow
        ? t("billingDialogCheckoutDesc")
        : t("billingDialogChangeDesc"),
      errorFallback: isCheckoutFlow
        ? t("billingDialogCheckoutErrorFallback")
        : t("billingDialogUpdatePlanErrorFallback"),
      title: isCheckoutFlow
        ? t("billingBannerChoosePaidPlan")
        : t("billingChangePlanAction"),
      totalLabel: isCheckoutFlow
        ? t("billingDialogCheckoutTotalLabel")
        : t("billingDialogNewTotalLabel"),
    };
  }

  return {
    description: isCheckoutFlow
      ? "Pick a hosted plan and billing cadence. You’ll finish checkout in Creem."
      : "Changes apply immediately and prorate through Creem.",
    errorFallback: isCheckoutFlow
      ? "Mailquilt couldn’t start checkout. Check your connection, then try again."
      : "Mailquilt couldn’t update your plan. Check your connection, then try again.",
    title: isCheckoutFlow ? "Choose a paid plan" : "Change plan",
    totalLabel: isCheckoutFlow ? "Checkout total" : "New total",
  };
};

const resolveOrgLimitError = ({
  isCheckoutFlow,
  nextOrgLimit,
  organizationCount,
  planName,
  selectedPlan,
  t,
}: {
  readonly isCheckoutFlow: boolean;
  readonly nextOrgLimit: number;
  readonly organizationCount: number;
  readonly planName: string;
  readonly selectedPlan: Plan;
  readonly t?: NamespaceTranslator<"settings">;
}) => {
  if (
    (isCheckoutFlow && planSupportsExtraOrganizations(selectedPlan)) ||
    organizationCount <= nextOrgLimit
  ) {
    return null;
  }

  if (t !== undefined) {
    return t("billingDialogOrgLimitError", {
      count: formatCount(organizationCount),
      limit: formatCount(nextOrgLimit),
      plan: planName,
    });
  }

  return `This billing account has ${formatCount(organizationCount)} organizations, which exceeds the ${formatCount(nextOrgLimit)}-organization limit for ${planName}.`;
};

/** Computes derived totals, validation errors, and downgrade warnings for the Change plan dialog. */
export const resolveChangePlanState = (
  account: BillingAccount,
  selectedPlan: Plan,
  selectedInterval: BillingInterval,
  usage: OrganizationBillingUsage | null,
  t?: NamespaceTranslator<"settings">
) => {
  const isCheckoutFlow =
    !account.hasProviderSubscription ||
    (account.status !== "active" && account.status !== "past_due");

  const {
    nextExtraBurstBlocks,
    nextExtraOrganizations,
    nextExtraVolumeBlocks,
  } = resolveNextPlanAddOns(account, selectedPlan, isCheckoutFlow);

  const nextTotal = billingTotalBreakdown({
    billingInterval: selectedInterval,
    extraBurstBlocks: nextExtraBurstBlocks,
    extraOrganizations: nextExtraOrganizations,
    extraVolumeBlocks: nextExtraVolumeBlocks,
    plan: selectedPlan,
  });

  const unchanged =
    !isCheckoutFlow &&
    selectedPlan === account.plan &&
    selectedInterval === account.billingInterval;

  const nextOrgLimit = organizationLimitFor(
    selectedPlan,
    nextExtraOrganizations
  );

  const planName = planDefinition(selectedPlan).name;

  const orgLimitError = resolveOrgLimitError({
    isCheckoutFlow,
    nextOrgLimit,
    organizationCount: account.organizationCount,
    planName,
    selectedPlan,
    t,
  });

  const nextMonthlySendLimit = monthlySendLimitFor({
    betaMonthlyLimit: null,
    extraBurstBlocks: nextExtraBurstBlocks,
    extraVolumeBlocks: nextExtraVolumeBlocks,
    plan: selectedPlan,
    status: "active",
  });

  const nextPerOrgLimit = perOrganizationMonthlySendLimitFor({
    betaMonthlyLimit: null,
    extraBurstBlocks: nextExtraBurstBlocks,
    extraVolumeBlocks: nextExtraVolumeBlocks,
    plan: selectedPlan,
    status: "active",
  });

  const removedAddOnsWarning = resolveRemovedAddOnsWarning({
    account,
    isCheckoutFlow,
    nextExtraBurstBlocks,
    nextExtraOrganizations,
    nextExtraVolumeBlocks,
    nextMonthlySendLimit,
    nextOrgLimit,
    planName,
  });

  const usageCapWarning = resolveUsageCapWarning({
    account,
    nextMonthlySendLimit,
    nextPerOrgLimit,
    planName,
    selectedPlan,
    usage,
  });

  const { excessOrgsAfterCheckout, warning: reactivationExcessWarning } =
    resolveReactivationExcessWarning({
      isCheckoutFlow,
      organizationCount: account.organizationCount,
      selectedPlan,
    });

  const actionLabel = resolveChangePlanActionLabel(
    isCheckoutFlow,
    unchanged,
    t
  );

  const showAddOnNote =
    isCheckoutFlow &&
    excessOrgsAfterCheckout === 0 &&
    (account.extraOrganizations > 0 ||
      account.extraBurstBlocks > 0 ||
      account.extraVolumeBlocks > 0);

  const copy = resolveChangePlanCopy(isCheckoutFlow, t);

  return {
    actionLabel,
    description: copy.description,
    errorFallback: copy.errorFallback,
    isCheckoutFlow,
    nextExtraBurstBlocks,
    nextExtraOrganizations,
    nextExtraVolumeBlocks,
    nextTotal,
    orgLimitError,
    reactivationExcessWarning,
    removedAddOnsWarning,
    showAddOnNote,
    title: copy.title,
    totalLabel: copy.totalLabel,
    unchanged,
    usageCapWarning,
  };
};

const planFitsExistingAccount = (plan: Plan, account: BillingAccount) =>
  account.organizationCount <=
  organizationLimitFor(
    plan,
    planSupportsExtraOrganizations(plan) ? account.extraOrganizations : 0
  );

/** Picks the initial plan shown in `ChangePlanDialog`, keeping the current plan when extra organizations cover its org count. */
export const resolveDefaultChangePlan = (
  account: BillingAccount,
  defaultPlan: Plan | undefined,
  isCheckoutAccount: boolean
) => {
  if (defaultPlan !== undefined) {
    const fits = isCheckoutAccount
      ? isPlanSelectableForCheckout(defaultPlan, account.organizationCount)
      : planFitsExistingAccount(defaultPlan, account);

    if (fits) {
      return defaultPlan;
    }
  } else if (
    !isCheckoutAccount &&
    planFitsExistingAccount(account.plan, account)
  ) {
    return account.plan;
  }

  return initialEligiblePlan(account);
};

/**
 * Dialog for changing an active/past-due subscription's Plan or interval, or
 * starting checkout from a comped Beta account.
 */
export const ChangePlanDialog = ({
  account,
  defaultInterval,
  defaultPlan,
  finalFocus,
  onExited,
  onOpenChange,
  open,
  organizationId,
  usage = null,
}: {
  readonly account: BillingAccount;
  readonly defaultInterval: BillingInterval;
  readonly defaultPlan?: Plan;
  readonly finalFocus: React.RefObject<HTMLElement | null>;
  readonly onExited: () => void;
  readonly onOpenChange: (open: boolean) => void;
  readonly open: boolean;
  readonly organizationId: OrganizationId;
  readonly usage?: OrganizationBillingUsage | null;
}) => {
  const t = useT("settings");
  const tCommon = useT("common");
  const update = useUpdateBillingPlan(organizationId);
  const checkout = useCreateBillingCheckout(organizationId);
  const toasts = useConfirmationToast();
  const formId = useId();
  const [pickedPlan, setPickedPlan] = useState<Plan | null>(null);

  const [pickedInterval, setPickedInterval] = useState<BillingInterval | null>(
    null
  );

  const isCheckoutAccount =
    !account.hasProviderSubscription ||
    (account.status !== "active" && account.status !== "past_due");

  const defaultEligiblePlan = resolveDefaultChangePlan(
    account,
    defaultPlan,
    isCheckoutAccount
  );

  const selectedPlan = pickedPlan ?? defaultEligiblePlan;
  const selectedInterval = pickedInterval ?? defaultInterval;

  const [validationError, setValidationError] = useState<string | null>(null);

  const state = resolveChangePlanState(
    account,
    selectedPlan,
    selectedInterval,
    usage,
    t
  );

  const displayedError = validationError ?? state.orgLimitError;
  const busy = update.isPending || checkout.isPending;
  const activeError = state.isCheckoutFlow ? checkout.error : update.error;

  const handleSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    if (busy) {
      return;
    }

    if (state.orgLimitError !== null) {
      setValidationError(state.orgLimitError);

      return;
    }

    if (state.unchanged) {
      onOpenChange(false);

      return;
    }

    setValidationError(null);

    if (state.isCheckoutFlow) {
      checkout.mutate(
        {
          billingInterval: selectedInterval,
          extraBurstBlocks: 0,
          extraOrganizations: 0,
          extraVolumeBlocks: 0,
          plan: selectedPlan,
        },
        {
          onSuccess: ({ checkoutUrl }) => {
            if (!navigateToBillingUrl(checkoutUrl)) {
              setValidationError(t("billingDialogInvalidCheckoutLink"));
            }
          },
        }
      );

      return;
    }

    update.mutate(
      {
        billingInterval: selectedInterval,
        expectedUpdatedAt: account.updatedAt,
        extraBurstBlocks: state.nextExtraBurstBlocks,
        extraOrganizations: state.nextExtraOrganizations,
        extraVolumeBlocks: state.nextExtraVolumeBlocks,
        plan: selectedPlan,
      },
      {
        onSuccess: () => {
          toasts.add({
            description: `${planDefinition(selectedPlan).name}, ${intervalLabel(selectedInterval)} (${state.nextTotal.formattedTotal})`,
            title: t("billingDialogUpdatedPlanToast"),
          });
          onOpenChange(false);
        },
      }
    );
  };

  return (
    <ActionDialog
      actionLabel={state.actionLabel}
      busy={busy}
      description={state.description}
      dismissLabel={tCommon("cancel")}
      finalFocus={finalFocus}
      formId={formId}
      onExited={onExited}
      onOpenChange={onOpenChange}
      open={open}
      title={state.title}
    >
      <form
        className="flex flex-col gap-4"
        id={formId}
        noValidate
        onSubmit={handleSubmit}
      >
        <PlanChooser
          disabled={busy}
          interval={selectedInterval}
          legend={t("billingPlanTitle")}
          onIntervalChange={(next) => {
            setPickedInterval(next);
            setValidationError(null);
            update.reset();
            checkout.reset();
          }}
          onPlanChange={(next) => {
            setPickedPlan(next);
            setValidationError(null);
            update.reset();
            checkout.reset();
          }}
          organizationCount={account.organizationCount}
          plan={selectedPlan}
        />
        <div className="flex flex-col gap-1 border-t border-kumo-hairline pt-3">
          <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
            <span className="text-kumo-subtle">{state.totalLabel}</span>
            <span className="font-medium text-kumo-strong tabular-nums">
              {state.nextTotal.formattedTotal}
              {state.nextTotal.breakdown === null ? null : (
                <span className="font-normal text-kumo-subtle">
                  {" "}
                  ({state.nextTotal.breakdown})
                </span>
              )}
            </span>
          </div>
          {state.showAddOnNote ? (
            <p className="text-xs text-pretty text-kumo-subtle">
              {t("billingDialogAddOnNote")}
            </p>
          ) : null}
        </div>
        <div aria-live="polite" className="flex flex-col gap-4 empty:hidden">
          {state.reactivationExcessWarning === null ? null : (
            <Banner icon={<WarningIcon />} variant="alert">
              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <p className="text-sm leading-snug font-medium">
                  {state.reactivationExcessWarning.title}
                </p>
                <p className="text-sm leading-snug text-pretty">
                  {state.reactivationExcessWarning.description}
                </p>
              </div>
            </Banner>
          )}
          {state.removedAddOnsWarning === null ? null : (
            <Banner icon={<WarningIcon />} variant="alert">
              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <p className="text-sm leading-snug font-medium">
                  {state.removedAddOnsWarning.title}
                </p>
                <p className="text-sm leading-snug text-pretty">
                  {state.removedAddOnsWarning.description}
                </p>
              </div>
            </Banner>
          )}
          {state.usageCapWarning === null ? null : (
            <Banner icon={<WarningIcon />} variant="alert">
              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <p className="text-sm leading-snug font-medium">
                  {state.usageCapWarning.title}
                </p>
                <p className="text-sm leading-snug text-pretty">
                  {state.usageCapWarning.description}
                </p>
              </div>
            </Banner>
          )}
        </div>
        {displayedError === null ? null : (
          <Banner
            icon={<WarningCircleIcon />}
            role="alert"
            title={displayedError}
            variant="error"
          />
        )}
        {activeError === null ? null : (
          <Banner
            icon={<WarningCircleIcon />}
            role="alert"
            title={billingActionErrorMessage(activeError, state.errorFallback)}
            variant="error"
          />
        )}
      </form>
    </ActionDialog>
  );
};

/** Validation schema for extra Agency organization counts. */
export const extraOrganizationsSchema = (minExtra: number) =>
  Schema.Struct({
    count: Schema.String.check(
      Schema.makeFilter(
        (raw) => {
          const parsed = parseNonNegativeInt(raw);

          if (parsed === null || parsed < minExtra) {
            return false;
          }

          return Schema.is(ExtraOrganizations)(parsed);
        },
        {
          message:
            minExtra > 0
              ? `Enter a whole number of at least ${formatCount(minExtra)} to cover your existing organizations.`
              : "Enter a whole number between 0 and 1,000.",
        }
      )
    ),
  });

/** Dialog for adjusting the extra-organization count on Pro, Agency, or Scale. */
export const AdjustExtraOrganizationsDialog = ({
  account,
  finalFocus,
  onExited,
  onOpenChange,
  open,
  organizationId,
}: {
  readonly account: BillingAccount;
  readonly finalFocus: React.RefObject<HTMLElement | null>;
  readonly onExited: () => void;
  readonly onOpenChange: (open: boolean) => void;
  readonly open: boolean;
  readonly organizationId: OrganizationId;
}) => {
  const t = useT("settings");
  const tCommon = useT("common");
  const update = useUpdateBillingPlan(organizationId);
  const toasts = useConfirmationToast();
  const formId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const baseOrganizations = includedOrganizationsForPlan(account.plan);
  const planName = planDefinition(account.plan).name;

  const minExtra = Math.max(0, account.organizationCount - baseOrganizations);

  const form = useForm({
    defaultValues: { count: String(account.extraOrganizations) },
    onSubmit: ({ value }) => {
      if (update.isPending) {
        return;
      }

      const parsed = parseNonNegativeInt(value.count);

      if (parsed === null) {
        return;
      }

      update.mutate(
        {
          billingInterval: account.billingInterval,
          expectedUpdatedAt: account.updatedAt,
          extraBurstBlocks: account.extraBurstBlocks,
          extraOrganizations: parsed,
          extraVolumeBlocks: account.extraVolumeBlocks,
          plan: account.plan,
        },
        {
          onSuccess: () => {
            const totalOrgs = baseOrganizations + parsed;

            toasts.add({
              description: t("billingExtraOrgsUpdatedToastDesc", {
                total: formatCount(totalOrgs),
              }),
              title: t("billingExtraOrgsUpdatedToastTitle"),
            });
            onOpenChange(false);
          },
        }
      );
    },
    validators: {
      onSubmit: Schema.toStandardSchemaV1(extraOrganizationsSchema(minExtra)),
    },
  });

  const { reset: resetUpdate } = update;
  const wasOpenRef = useRef(open);
  const syncedCountRef = useRef(account.extraOrganizations);

  useEffect(() => {
    const closing = wasOpenRef.current && !open;

    const accountChangedWhileClosed =
      !wasOpenRef.current &&
      syncedCountRef.current !== account.extraOrganizations;

    if (closing || accountChangedWhileClosed) {
      form.reset({ count: String(account.extraOrganizations) });
      syncedCountRef.current = account.extraOrganizations;
    }

    if (closing) {
      resetUpdate();
    }

    wasOpenRef.current = open;
  }, [account.extraOrganizations, form, open, resetUpdate]);

  const rawCount = useStore(form.store, (state) => state.values.count);
  const parsedCount = parseNonNegativeInt(rawCount);
  const previewExtra = parsedCount ?? account.extraOrganizations;

  const previewTotal = billingTotalBreakdown({
    billingInterval: account.billingInterval,
    extraBurstBlocks: account.extraBurstBlocks,
    extraOrganizations: previewExtra,
    extraVolumeBlocks: account.extraVolumeBlocks,
    plan: account.plan,
  });

  let extraOrgsStepperDescription = t("billingExtraOrgsStepperDescUsage", {
    count: formatCount(account.organizationCount),
    limit: formatCount(account.organizationLimit),
  });

  if (minExtra === 1) {
    extraOrgsStepperDescription = t("billingExtraOrgsStepperDescMinOne", {
      count: formatCount(account.organizationCount),
      min: formatCount(minExtra),
    });
  } else if (minExtra > 1) {
    extraOrgsStepperDescription = t("billingExtraOrgsStepperDescMinMany", {
      count: formatCount(account.organizationCount),
      min: formatCount(minExtra),
    });
  }

  return (
    <ActionDialog
      actionLabel={t("billingExtraOrgsSaveAction")}
      busy={update.isPending}
      description={
        baseOrganizations === 1
          ? t("billingExtraOrgsDescOne", {
              base: formatCount(baseOrganizations),
              plan: planName,
            })
          : t("billingExtraOrgsDescMany", {
              base: formatCount(baseOrganizations),
              plan: planName,
            })
      }
      dismissLabel={tCommon("cancel")}
      finalFocus={finalFocus}
      formId={formId}
      initialFocus={inputRef}
      onExited={onExited}
      onOpenChange={onOpenChange}
      open={open}
      title={t("billingExtraOrgsTitle")}
    >
      <form
        className="flex flex-col gap-4"
        id={formId}
        noValidate
        onSubmit={(event) => submitForm(event, form)}
      >
        <form.Field
          listeners={{
            onChange: () => {
              if (update.isError) {
                update.reset();
              }
            },
          }}
          name="count"
        >
          {(field) => (
            <QuantityStepperField
              busy={update.isPending}
              description={extraOrgsStepperDescription}
              error={firstFieldErrorMessage(field.state.meta.errors)}
              inputRef={inputRef}
              label={t("billingExtraOrgsTitle")}
              max={MAX_EXTRA_ORGANIZATIONS}
              min={minExtra}
              name={field.name}
              onBlur={field.handleBlur}
              onChange={field.handleChange}
              value={field.state.value}
            />
          )}
        </form.Field>
        <div aria-live="polite" className="empty:hidden">
          {parsedCount !== null && parsedCount < minExtra ? (
            <Banner icon={<WarningIcon />} variant="alert">
              <p className="text-sm leading-snug text-pretty">
                {minExtra === 1
                  ? t("billingExtraOrgsWarnBelowMinOne", {
                      count: formatCount(account.organizationCount),
                      limit: formatCount(baseOrganizations + parsedCount),
                      min: formatCount(minExtra),
                    })
                  : t("billingExtraOrgsWarnBelowMinMany", {
                      count: formatCount(account.organizationCount),
                      limit: formatCount(baseOrganizations + parsedCount),
                      min: formatCount(minExtra),
                    })}
              </p>
            </Banner>
          ) : null}
        </div>
        <dl className="grid grid-cols-[9rem_minmax(0,1fr)] gap-x-4 gap-y-2 border-t border-kumo-hairline pt-3 text-sm max-sm:grid-cols-1 max-sm:gap-y-0.5">
          <dt className="text-kumo-subtle">
            {t("billingExtraOrgsTotalLabel")}
          </dt>
          <dd className="text-base font-medium text-kumo-strong tabular-nums">
            {t("billingExtraOrgsTotalValue", {
              base: formatCount(baseOrganizations),
              extra: formatCount(previewExtra),
              total: formatCount(baseOrganizations + previewExtra),
            })}
          </dd>
          <dt className="text-kumo-subtle">{t("billingUpdatedTotalLabel")}</dt>
          <dd className="text-base font-medium text-kumo-strong tabular-nums">
            {previewTotal.formattedTotal}
          </dd>
        </dl>
        {update.isError ? (
          <Banner
            icon={<WarningCircleIcon />}
            role="alert"
            title={billingActionErrorMessage(
              update.error,
              t("billingExtraOrgsErrorFallback")
            )}
            variant="error"
          />
        ) : null}
      </form>
    </ActionDialog>
  );
};

/** Validation schema for extra +1M burst packs. */
export const extraBurstBlocksSchema = (maxBlocks = MAX_EXTRA_BURST_BLOCKS) =>
  Schema.Struct({
    blocks: Schema.String.check(
      Schema.makeFilter(
        (raw) => {
          const parsed = parseNonNegativeInt(raw);

          if (parsed === null || parsed > maxBlocks) {
            return false;
          }

          return Schema.is(ExtraBurstBlocks)(parsed);
        },
        {
          message:
            maxBlocks < MAX_EXTRA_BURST_BLOCKS
              ? `Enter a whole number between 0 and ${formatCount(maxBlocks)} (capacity past 10M/month requires one-time verification).`
              : "Enter a whole number between 0 and 100.",
        }
      )
    ),
  });

/** Dialog for adjusting extra 1M/month burst packs on Pro and Agency accounts. */
export const AdjustBurstBlocksDialog = ({
  account,
  finalFocus,
  onExited,
  onOpenChange,
  open,
  organizationId,
  usage = null,
}: {
  readonly account: BillingAccount;
  readonly finalFocus: React.RefObject<HTMLElement | null>;
  readonly onExited: () => void;
  readonly onOpenChange: (open: boolean) => void;
  readonly open: boolean;
  readonly organizationId: OrganizationId;
  readonly usage?: OrganizationBillingUsage | null;
}) => {
  const t = useT("settings");
  const tCommon = useT("common");
  const update = useUpdateBillingPlan(organizationId);
  const toasts = useConfirmationToast();
  const formId = useId();
  const inputRef = useRef<HTMLInputElement>(null);

  const baseSendsWithoutBursts = monthlySendLimitFor({
    betaMonthlyLimit: null,
    extraBurstBlocks: 0,
    extraVolumeBlocks: account.extraVolumeBlocks,
    plan: account.plan,
    status: "active",
  });

  const maxSelfServeBlocks = Math.max(
    account.extraBurstBlocks,
    Math.floor(
      Math.max(0, HIGH_VOLUME_VERIFICATION_THRESHOLD - baseSendsWithoutBursts) /
        EXTRA_BURST_SENDS
    )
  );

  const maxBlocks =
    account.highVolumeVerifiedAt === null
      ? Math.min(MAX_EXTRA_BURST_BLOCKS, maxSelfServeBlocks)
      : MAX_EXTRA_BURST_BLOCKS;

  const form = useForm({
    defaultValues: { blocks: String(account.extraBurstBlocks) },
    onSubmit: ({ value }) => {
      if (update.isPending) {
        return;
      }

      const parsed = parseNonNegativeInt(value.blocks);

      if (parsed === null) {
        return;
      }

      update.mutate(
        {
          billingInterval: account.billingInterval,
          expectedUpdatedAt: account.updatedAt,
          extraBurstBlocks: parsed,
          extraOrganizations: account.extraOrganizations,
          extraVolumeBlocks: account.extraVolumeBlocks,
          plan: account.plan,
        },
        {
          onSuccess: () => {
            const totalSends = monthlySendLimitFor({
              betaMonthlyLimit: null,
              extraBurstBlocks: parsed,
              extraVolumeBlocks: account.extraVolumeBlocks,
              plan: account.plan,
              status: "active",
            });

            toasts.add({
              description: t("billingSendCapUpdatedDesc", {
                count: formatCount(totalSends),
              }),
              title: t("billingBurstUpdatedToastTitle"),
            });
            onOpenChange(false);
          },
        }
      );
    },
    validators: {
      onSubmit: Schema.toStandardSchemaV1(extraBurstBlocksSchema(maxBlocks)),
    },
  });

  const { reset: resetUpdate } = update;
  const wasOpenRef = useRef(open);
  const syncedBlocksRef = useRef(account.extraBurstBlocks);

  useEffect(() => {
    const closing = wasOpenRef.current && !open;

    const accountChangedWhileClosed =
      !wasOpenRef.current &&
      syncedBlocksRef.current !== account.extraBurstBlocks;

    if (closing || accountChangedWhileClosed) {
      form.reset({ blocks: String(account.extraBurstBlocks) });
      syncedBlocksRef.current = account.extraBurstBlocks;
    }

    if (closing) {
      resetUpdate();
    }

    wasOpenRef.current = open;
  }, [account.extraBurstBlocks, form, open, resetUpdate]);

  const rawBlocks = useStore(form.store, (state) => state.values.blocks);
  const parsedBlocks = parseNonNegativeInt(rawBlocks);
  const previewBlocks = parsedBlocks ?? account.extraBurstBlocks;

  const previewTotal = billingTotalBreakdown({
    billingInterval: account.billingInterval,
    extraBurstBlocks: previewBlocks,
    extraOrganizations: account.extraOrganizations,
    extraVolumeBlocks: account.extraVolumeBlocks,
    plan: account.plan,
  });

  const previewSends = monthlySendLimitFor({
    betaMonthlyLimit: null,
    extraBurstBlocks: previewBlocks,
    extraVolumeBlocks: account.extraVolumeBlocks,
    plan: account.plan,
    status: "active",
  });

  const previewSoftBufferLimit = softBufferLimitFor(previewSends);

  const currentSentCount =
    usage === null ? null : (usage.combinedSentCount ?? usage.sentCount);

  const reducingVolume =
    previewBlocks < account.extraBurstBlocks && currentSentCount !== null;

  let usageWarningMessage: string | null = null;

  if (reducingVolume && currentSentCount >= previewSoftBufferLimit) {
    usageWarningMessage = t("billingSoftBufferReachedDesc", {
      allowance: formatCount(previewSends),
      buffer: formatCount(previewSoftBufferLimit),
      sent: formatCount(currentSentCount),
    });
  } else if (reducingVolume && currentSentCount >= previewSends) {
    usageWarningMessage = t("billingAllowanceReachedDesc", {
      allowance: formatCount(previewSends),
      buffer: formatCount(previewSoftBufferLimit),
      sent: formatCount(currentSentCount),
    });
  }

  const stepperDescription =
    account.highVolumeVerifiedAt === null
      ? t("billingBurstStepperDescUnverified")
      : t("billingBurstStepperDescVerified", {
          base: formatCount(baseSendsWithoutBursts),
        });

  return (
    <ActionDialog
      actionLabel={t("billingBurstSaveAction")}
      busy={update.isPending}
      description={t("billingBurstDesc")}
      dismissLabel={tCommon("cancel")}
      finalFocus={finalFocus}
      formId={formId}
      initialFocus={inputRef}
      onExited={onExited}
      onOpenChange={onOpenChange}
      open={open}
      title={t("billingBurstTitle")}
    >
      <form
        className="flex flex-col gap-4"
        id={formId}
        noValidate
        onSubmit={(event) => submitForm(event, form)}
      >
        <form.Field
          listeners={{
            onChange: () => {
              if (update.isError) {
                update.reset();
              }
            },
          }}
          name="blocks"
        >
          {(field) => (
            <QuantityStepperField
              busy={update.isPending}
              description={stepperDescription}
              error={firstFieldErrorMessage(field.state.meta.errors)}
              inputRef={inputRef}
              label={t("billingBurstLabel")}
              max={maxBlocks}
              min={0}
              name={field.name}
              onBlur={field.handleBlur}
              onChange={field.handleChange}
              value={field.state.value}
            />
          )}
        </form.Field>
        <div aria-live="polite" className="empty:hidden">
          {usageWarningMessage === null ? null : (
            <Banner icon={<WarningIcon />} variant="alert">
              <p className="text-sm leading-snug text-pretty">
                {usageWarningMessage}
              </p>
            </Banner>
          )}
        </div>
        <dl className="grid grid-cols-[9rem_minmax(0,1fr)] gap-x-4 gap-y-2 border-t border-kumo-hairline pt-3 text-sm max-sm:grid-cols-1 max-sm:gap-y-0.5">
          <dt className="text-kumo-subtle">
            {t("billingMonthlyAllowanceLabel")}
          </dt>
          <dd className="text-base font-medium text-kumo-strong tabular-nums">
            {t("billingEmailsPerMonth", { count: formatCount(previewSends) })}
          </dd>
          <dt className="text-kumo-subtle">{t("billingUpdatedTotalLabel")}</dt>
          <dd className="text-base font-medium text-kumo-strong tabular-nums">
            {previewTotal.formattedTotal}
          </dd>
        </dl>
        {update.isError ? (
          <Banner
            icon={<WarningCircleIcon />}
            role="alert"
            title={billingActionErrorMessage(
              update.error,
              t("billingBurstErrorFallback")
            )}
            variant="error"
          />
        ) : null}
      </form>
    </ActionDialog>
  );
};

/** Validation schema for extra +10M send-volume blocks. */
export const extraVolumeBlocksSchema = Schema.Struct({
  blocks: Schema.String.check(
    Schema.makeFilter(
      (raw) => {
        const parsed = parseNonNegativeInt(raw);

        if (parsed === null) {
          return false;
        }

        return Schema.is(ExtraVolumeBlocks)(parsed);
      },
      {
        message: "Enter a whole number between 0 and 100.",
      }
    )
  ),
});

const extraVolumeBlocksSchemaFor = (maxBlocks: number) =>
  Schema.Struct({
    blocks: Schema.String.check(
      Schema.makeFilter(
        (raw) => {
          const parsed = parseNonNegativeInt(raw);

          if (parsed === null || parsed > maxBlocks) {
            return false;
          }

          return Schema.is(ExtraVolumeBlocks)(parsed);
        },
        {
          message:
            maxBlocks === 0
              ? "High-volume verification is required for +10M blocks. Enter 0 to remove existing blocks."
              : "Enter a whole number between 0 and 100.",
        }
      )
    ),
  });

/** Dialog for adjusting extra 10M/month send-volume blocks on verified Scale/Agency accounts. */
export const AdjustVolumeBlocksDialog = ({
  account,
  finalFocus,
  onExited,
  onOpenChange,
  open,
  organizationId,
  usage = null,
}: {
  readonly account: BillingAccount;
  readonly finalFocus: React.RefObject<HTMLElement | null>;
  readonly onExited: () => void;
  readonly onOpenChange: (open: boolean) => void;
  readonly open: boolean;
  readonly organizationId: OrganizationId;
  readonly usage?: OrganizationBillingUsage | null;
}) => {
  const t = useT("settings");
  const tCommon = useT("common");
  const update = useUpdateBillingPlan(organizationId);
  const toasts = useConfirmationToast();
  const formId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const isVerified = account.highVolumeVerifiedAt !== null;
  const maxVolumeBlocks = isVerified ? MAX_EXTRA_VOLUME_BLOCKS : 0;

  const baseSendsWithoutVolumeBlocks = monthlySendLimitFor({
    betaMonthlyLimit: null,
    extraBurstBlocks: account.extraBurstBlocks,
    extraVolumeBlocks: 0,
    plan: account.plan,
    status: "active",
  });

  const form = useForm({
    defaultValues: { blocks: String(account.extraVolumeBlocks) },
    onSubmit: ({ value }) => {
      if (update.isPending) {
        return;
      }

      const parsed = parseNonNegativeInt(value.blocks);

      if (parsed === null || parsed > maxVolumeBlocks) {
        return;
      }

      update.mutate(
        {
          billingInterval: account.billingInterval,
          expectedUpdatedAt: account.updatedAt,
          extraBurstBlocks: account.extraBurstBlocks,
          extraOrganizations: account.extraOrganizations,
          extraVolumeBlocks: parsed,
          plan: account.plan,
        },
        {
          onSuccess: () => {
            const totalSends = monthlySendLimitFor({
              betaMonthlyLimit: null,
              extraBurstBlocks: account.extraBurstBlocks,
              extraVolumeBlocks: parsed,
              plan: account.plan,
              status: "active",
            });

            toasts.add({
              description: t("billingSendCapUpdatedDesc", {
                count: formatCount(totalSends),
              }),
              title: t("billingVolumeUpdatedToastTitle"),
            });
            onOpenChange(false);
          },
        }
      );
    },
    validators: {
      onSubmit: Schema.toStandardSchemaV1(
        extraVolumeBlocksSchemaFor(maxVolumeBlocks)
      ),
    },
  });

  const { reset: resetUpdate } = update;
  const wasOpenRef = useRef(open);
  const syncedBlocksRef = useRef(account.extraVolumeBlocks);

  useEffect(() => {
    const closing = wasOpenRef.current && !open;

    const accountChangedWhileClosed =
      !wasOpenRef.current &&
      syncedBlocksRef.current !== account.extraVolumeBlocks;

    if (closing || accountChangedWhileClosed) {
      form.reset({ blocks: String(account.extraVolumeBlocks) });
      syncedBlocksRef.current = account.extraVolumeBlocks;
    }

    if (closing) {
      resetUpdate();
    }

    wasOpenRef.current = open;
  }, [account.extraVolumeBlocks, form, open, resetUpdate]);

  const rawBlocks = useStore(form.store, (state) => state.values.blocks);
  const parsedBlocks = parseNonNegativeInt(rawBlocks);
  const previewBlocks = parsedBlocks ?? account.extraVolumeBlocks;

  const previewTotal = billingTotalBreakdown({
    billingInterval: account.billingInterval,
    extraBurstBlocks: account.extraBurstBlocks,
    extraOrganizations: account.extraOrganizations,
    extraVolumeBlocks: previewBlocks,
    plan: account.plan,
  });

  const previewSends = monthlySendLimitFor({
    betaMonthlyLimit: null,
    extraBurstBlocks: account.extraBurstBlocks,
    extraVolumeBlocks: previewBlocks,
    plan: account.plan,
    status: "active",
  });

  const previewSoftBufferLimit = softBufferLimitFor(previewSends);

  const currentSentCount =
    usage === null ? null : (usage.combinedSentCount ?? usage.sentCount);

  const reducingVolume =
    previewBlocks < account.extraVolumeBlocks && currentSentCount !== null;

  let usageWarningMessage: string | null = null;

  if (reducingVolume && currentSentCount >= previewSoftBufferLimit) {
    usageWarningMessage = t("billingSoftBufferReachedDesc", {
      allowance: formatCount(previewSends),
      buffer: formatCount(previewSoftBufferLimit),
      sent: formatCount(currentSentCount),
    });
  } else if (reducingVolume && currentSentCount >= previewSends) {
    usageWarningMessage = t("billingAllowanceReachedDesc", {
      allowance: formatCount(previewSends),
      buffer: formatCount(previewSoftBufferLimit),
      sent: formatCount(currentSentCount),
    });
  }

  return (
    <ActionDialog
      actionLabel={t("billingVolumeSaveAction")}
      busy={update.isPending}
      description={t("billingVolumeDesc")}
      dismissLabel={tCommon("cancel")}
      finalFocus={finalFocus}
      formId={formId}
      initialFocus={inputRef}
      onExited={onExited}
      onOpenChange={onOpenChange}
      open={open}
      title={t("billingVolumeTitle")}
    >
      <form
        className="flex flex-col gap-4"
        id={formId}
        noValidate
        onSubmit={(event) => submitForm(event, form)}
      >
        <form.Field
          listeners={{
            onChange: () => {
              if (update.isError) {
                update.reset();
              }
            },
          }}
          name="blocks"
        >
          {(field) => (
            <QuantityStepperField
              busy={update.isPending}
              description={
                isVerified
                  ? t("billingVolumeStepperDescVerified", {
                      base: formatCount(baseSendsWithoutVolumeBlocks),
                    })
                  : t("billingVolumeStepperDescUnverified")
              }
              error={firstFieldErrorMessage(field.state.meta.errors)}
              inputRef={inputRef}
              label={t("billingVolumeLabel")}
              max={maxVolumeBlocks}
              min={0}
              name={field.name}
              onBlur={field.handleBlur}
              onChange={field.handleChange}
              value={field.state.value}
            />
          )}
        </form.Field>
        <div aria-live="polite" className="empty:hidden">
          {usageWarningMessage === null ? null : (
            <Banner icon={<WarningIcon />} variant="alert">
              <p className="text-sm leading-snug text-pretty">
                {usageWarningMessage}
              </p>
            </Banner>
          )}
        </div>
        <dl className="grid grid-cols-[9rem_minmax(0,1fr)] gap-x-4 gap-y-2 border-t border-kumo-hairline pt-3 text-sm max-sm:grid-cols-1 max-sm:gap-y-0.5">
          <dt className="text-kumo-subtle">
            {t("billingMonthlyAllowanceLabel")}
          </dt>
          <dd className="text-base font-medium text-kumo-strong tabular-nums">
            {t("billingEmailsPerMonth", { count: formatCount(previewSends) })}
          </dd>
          <dt className="text-kumo-subtle">{t("billingUpdatedTotalLabel")}</dt>
          <dd className="text-base font-medium text-kumo-strong tabular-nums">
            {previewTotal.formattedTotal}
          </dd>
        </dl>
        {update.isError ? (
          <Banner
            icon={<WarningCircleIcon />}
            role="alert"
            title={billingActionErrorMessage(
              update.error,
              t("billingVolumeErrorFallback")
            )}
            variant="error"
          />
        ) : null}
      </form>
    </ActionDialog>
  );
};
