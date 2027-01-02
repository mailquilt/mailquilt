import { Banner, Button, LinkButton } from "@cloudflare/kumo";
import {
  buildAcquisitionAttribution,
  OnboardingGoalSchema,
  OrganizationName,
  planSupportsExtraOrganizations,
  SelfReportedSource,
} from "@repo/domain";
import type {
  BillingAccount,
  OnboardingGoal,
  Organization,
  Plan,
} from "@repo/domain";
import { useForm } from "@tanstack/react-form";
import { Option, Schema, SchemaTransformation } from "effect";
import { useRef } from "react";

import {
  isApiErrorTag,
  matchApiError,
  organizationLimitReachedMessage,
} from "../api-errors.ts";
import { formatCount } from "../audience/format.ts";
import {
  clearFirstTouchAttribution,
  readFirstTouchAttribution,
} from "../auth/attribution.ts";
import { planDefinition } from "../billing/billing-plans.ts";
import { FormField } from "../forms/form-field.tsx";
import { submitForm } from "../forms/submit-form.ts";
import { useT } from "../i18n/i18n-context.tsx";
import type { NamespaceTranslator } from "../i18n/namespaces.ts";
import { WarningCircleIcon, WarningIcon } from "../icons/icons.tsx";
import { BusyButton } from "../layout/busy-button.tsx";
import { Radio } from "../layout/radio.tsx";
import type { useCreateOrganization } from "./organizations.tsx";

export type BillingAction = "open" | "switch-org" | "none";

const OptionalSelfReportedSource = Schema.String.pipe(
  Schema.decodeTo(
    Schema.Union([Schema.Literal(""), SelfReportedSource]),
    SchemaTransformation.transform({
      decode: (value) => value.trim(),
      encode: (value) => value,
    })
  )
);

const NewOrganization = Schema.Struct({
  name: OrganizationName,
  selfReportedSource: OptionalSelfReportedSource,
});

const ONBOARDING_GOAL_CHOICES = [
  {
    descriptionKey: "orgCreateGoalMigrateDesc",
    labelKey: "orgCreateGoalMigrateLabel",
    value: "migrate_list",
  },
  {
    descriptionKey: "orgCreateGoalNewsletterDesc",
    labelKey: "orgCreateGoalNewsletterLabel",
    value: "start_newsletter",
  },
  {
    descriptionKey: "orgCreateGoalClientBrandsDesc",
    labelKey: "orgCreateGoalClientBrandsLabel",
    value: "client_brands",
  },
  {
    descriptionKey: "orgCreateGoalTransactionalDesc",
    labelKey: "orgCreateGoalTransactionalLabel",
    value: "transactional_api",
  },
] as const;

const decodeOnboardingGoal = Schema.decodeUnknownOption(OnboardingGoalSchema);

const isBillingActionError = (error: Error) =>
  isApiErrorTag(error, "OrganizationLimitReached") ||
  isApiErrorTag(error, "BillingAccountReadOnly");

const switchOrgPhrase = (
  t: NamespaceTranslator<"settings">,
  ownBillingOrgName?: string
) =>
  ownBillingOrgName === undefined
    ? t("orgCreateSwitchPhraseGeneric")
    : t("orgCreateSwitchPhraseNamed", { organization: ownBillingOrgName });

const readOnlyErrorMessage = (
  billingAction: BillingAction,
  t: NamespaceTranslator<"settings">,
  ownBillingOrgName?: string
) => {
  if (billingAction === "open") {
    return t("orgCreateReadOnlyOpenError");
  }

  if (billingAction === "switch-org") {
    return t("orgCreateReadOnlySwitch", {
      switchPhrase: switchOrgPhrase(t, ownBillingOrgName),
    });
  }

  return t("orgCreateReadOnlySupport");
};

const organizationLimitNextStep = (
  billingAction: BillingAction,
  plan: Plan | null,
  t: NamespaceTranslator<"settings">,
  ownBillingOrgName?: string,
  status?: string
) => {
  const canAddExtraOrgs =
    plan !== null &&
    planSupportsExtraOrganizations(plan) &&
    status !== "trialing" &&
    status !== "beta";

  if (billingAction === "open") {
    if (canAddExtraOrgs) {
      return t("orgCreateNextStepOpenExtra");
    }

    if (status === "trialing" || status === "beta") {
      return t("orgCreateNextStepOpenPaid");
    }

    if (plan === null) {
      return t("orgCreateNextStepOpenUpgradeOrExtra");
    }

    return t("orgCreateNextStepOpenUpgrade");
  }

  if (billingAction === "switch-org") {
    const switchPhrase = switchOrgPhrase(t, ownBillingOrgName);

    if (canAddExtraOrgs) {
      return t("orgCreateNextStepSwitchExtra", { switchPhrase });
    }

    if (status === "trialing" || status === "beta") {
      return t("orgCreateNextStepSwitchPaid", { switchPhrase });
    }

    if (plan === null) {
      return t("orgCreateNextStepSwitchUpgradeOrExtra", { switchPhrase });
    }

    return t("orgCreateNextStepSwitchUpgrade", { switchPhrase });
  }

  if (canAddExtraOrgs) {
    return t("orgCreateNextStepSupportExtra");
  }

  return t("orgCreateNextStepSupportUpgrade");
};

const createOrganizationErrorMessage = (
  error: Error,
  billingAction: BillingAction,
  t: NamespaceTranslator<"settings">,
  ownBillingOrgName?: string
) =>
  matchApiError(error, {
    fallback: t("orgCreateErrorFallback"),
    overrides: {
      BillingAccountReadOnly: () =>
        readOnlyErrorMessage(billingAction, t, ownBillingOrgName),
      OrganizationLimitReached: (limitError) =>
        organizationLimitReachedMessage(limitError, (plan, status) =>
          organizationLimitNextStep(
            billingAction,
            plan,
            t,
            ownBillingOrgName,
            status
          )
        ),
    },
  });

const readOnlyNoticeMessage = (
  billingAction: BillingAction,
  t: NamespaceTranslator<"settings">,
  ownBillingOrgName?: string
) => {
  if (billingAction === "open") {
    return t("orgCreateReadOnlyOpenNotice");
  }

  if (billingAction === "switch-org") {
    return t("orgCreateReadOnlySwitch", {
      switchPhrase: switchOrgPhrase(t, ownBillingOrgName),
    });
  }

  return t("orgCreateReadOnlySupport");
};

const billingScopePhrase = (
  billingAccount: Pick<BillingAccount, "plan" | "status">,
  mode: "limit" | "available",
  t: NamespaceTranslator<"settings">
) => {
  if (billingAccount.status === "trialing") {
    return mode === "limit"
      ? t("orgCreateScopeTrialLimit")
      : t("orgCreateScopeTrialAvail");
  }

  if (billingAccount.status === "beta") {
    return mode === "limit"
      ? t("orgCreateScopeBetaLimit")
      : t("orgCreateScopeBetaAvail");
  }

  return t("orgCreateScopePlan", {
    plan: planDefinition(billingAccount.plan).name,
  });
};

const betaLimitNextStep = (
  billingAction: BillingAction,
  t: NamespaceTranslator<"settings">,
  ownBillingOrgName?: string
) => {
  if (billingAction === "open") {
    return t("orgCreateNoticeNextStepBetaOpen");
  }

  if (billingAction === "switch-org") {
    return t("orgCreateNoticeNextStepBetaSwitch", {
      switchPhrase: switchOrgPhrase(t, ownBillingOrgName),
    });
  }

  return t("orgCreateNoticeNextStepBetaSupport");
};

const agencyLimitNextStep = (
  billingAction: BillingAction,
  t: NamespaceTranslator<"settings">,
  ownBillingOrgName?: string
) => {
  if (billingAction === "open") {
    return t("orgCreateNoticeNextStepAgencyOpen");
  }

  if (billingAction === "switch-org") {
    return t("orgCreateNextStepSwitchExtra", {
      switchPhrase: switchOrgPhrase(t, ownBillingOrgName),
    });
  }

  return t("orgCreateNextStepSupportExtra");
};

const upgradeLimitNextStep = (
  billingAction: BillingAction,
  t: NamespaceTranslator<"settings">,
  ownBillingOrgName?: string
) => {
  if (billingAction === "open") {
    return t("orgCreateNoticeNextStepUpgradeOpen");
  }

  if (billingAction === "switch-org") {
    return t("orgCreateNextStepSwitchUpgrade", {
      switchPhrase: switchOrgPhrase(t, ownBillingOrgName),
    });
  }

  return t("orgCreateNextStepSupportUpgrade");
};

const resolveBillingNotice = (
  billingAccount: BillingAccount | null | undefined,
  billingAction: BillingAction,
  t: NamespaceTranslator<"settings">,
  ownBillingOrgName?: string
) => {
  if (billingAccount === null || billingAccount === undefined) {
    return null;
  }

  const count = formatCount(billingAccount.organizationCount);
  const limit = formatCount(billingAccount.organizationLimit);

  const orgNoun =
    billingAccount.organizationLimit === 1 ? t("orgNounOne") : t("orgNounMany");

  if (billingAccount.status === "read_only") {
    return {
      kind: "read_only",
      message: readOnlyNoticeMessage(billingAction, t, ownBillingOrgName),
    } as const;
  }

  if (billingAccount.organizationCount >= billingAccount.organizationLimit) {
    const scopePhrase = billingScopePhrase(billingAccount, "limit", t);

    let nextStep = upgradeLimitNextStep(billingAction, t, ownBillingOrgName);

    if (
      billingAccount.status === "beta" ||
      billingAccount.status === "trialing"
    ) {
      nextStep = betaLimitNextStep(billingAction, t, ownBillingOrgName);
    } else if (planSupportsExtraOrganizations(billingAccount.plan)) {
      nextStep = agencyLimitNextStep(billingAction, t, ownBillingOrgName);
    }

    return {
      kind: "limit",
      message: t("orgCreateBillingLimitReached", {
        count,
        limit,
        nextStep,
        orgNoun,
        scope: scopePhrase,
      }),
    } as const;
  }

  const remaining = formatCount(
    billingAccount.organizationLimit - billingAccount.organizationCount
  );

  const scopePhrase = billingScopePhrase(billingAccount, "available", t);

  return {
    kind: "available",
    message: t("orgCreateBillingAvailable", {
      count,
      limit,
      orgNoun,
      remaining,
      scope: scopePhrase,
    }),
  } as const;
};

const BillingActionBanner = ({
  busy = false,
  message,
  onOpenBilling,
  onSwitchToOwnBillingOrg,
  ownBillingOrgName,
  role,
  showLink,
  showSwitchButton,
  variant,
}: {
  readonly busy?: boolean;
  readonly message: string;
  readonly onOpenBilling?: () => void;
  readonly onSwitchToOwnBillingOrg?: () => void;
  readonly ownBillingOrgName?: string;
  readonly role?: "alert";
  readonly showLink: boolean;
  readonly showSwitchButton: boolean;
  readonly variant: "alert" | "error";
}) => {
  const t = useT("settings");

  return (
    <Banner
      icon={
        variant === "error" ? (
          <WarningCircleIcon weight="regular" />
        ) : (
          <WarningIcon weight="regular" />
        )
      }
      role={role}
      variant={variant}
    >
      <div className="flex min-w-0 flex-1 flex-col items-start gap-2.5">
        <p className="text-sm leading-snug text-pretty">{message}</p>
        {showLink ? (
          <LinkButton
            className="max-sm:h-10 max-sm:text-base"
            disabled={busy}
            href="/billing"
            onClick={(event) => {
              if (busy) {
                event.preventDefault();

                return;
              }

              if (
                event.metaKey ||
                event.ctrlKey ||
                event.shiftKey ||
                event.altKey ||
                event.button !== 0
              ) {
                return;
              }

              onOpenBilling?.();
            }}
            size="sm"
            variant="secondary"
          >
            {t("orgCreateOpenBillingAction")}
          </LinkButton>
        ) : null}
        {showSwitchButton ? (
          <Button
            className="max-sm:h-10 max-sm:text-base"
            disabled={busy}
            onClick={onSwitchToOwnBillingOrg}
            size="sm"
            type="button"
            variant="secondary"
          >
            {ownBillingOrgName === undefined
              ? t("orgCreateSwitchBillingGeneric")
              : t("orgCreateSwitchBillingNamed", {
                  organization: ownBillingOrgName,
                })}
          </Button>
        ) : null}
      </div>
    </Banner>
  );
};

/**
 * Names a new Organization. The person becomes its owner, and this tab
 * switches to it. On the home page the button sits beside the field. In a
 * dialog the form is only its field, and the dialog's own action submits it
 * through the form's `id`, so whoever renders it owns `create`.
 */
export const CreateOrganizationForm = ({
  billingAccount,
  billingAction = "none",
  create,
  fieldRef,
  hosted = false,
  id,
  layout,
  onCreated,
  onGoalChange,
  onOpenBilling,
  onSwitchToOwnBillingOrg,
  ownBillingOrgName,
  selectedGoal = null,
  submitVariant = "primary",
}: {
  billingAccount?: BillingAccount | null;
  billingAction?: BillingAction;
  create: ReturnType<typeof useCreateOrganization>;
  fieldRef?: React.Ref<HTMLInputElement>;
  hosted?: boolean;
  id?: string;
  layout: "step" | "dialog";
  onCreated?: (created: Organization) => void;
  onGoalChange?: (goal: OnboardingGoal | null) => void;
  onOpenBilling?: () => void;
  onSwitchToOwnBillingOrg?: () => void;
  ownBillingOrgName?: string;
  selectedGoal?: OnboardingGoal | null;
  submitVariant?: "primary" | "secondary";
}) => {
  const t = useT("settings");
  const tCommon = useT("common");
  const goalGroupRef = useRef<HTMLDivElement | null>(null);
  const captureAttribution = hosted && layout === "step";

  const form = useForm({
    defaultValues: { name: "", selfReportedSource: "" },
    onSubmit: ({ value }) => {
      if (create.isPending) {
        return;
      }

      const { name, selfReportedSource } = Schema.decodeSync(NewOrganization)({
        name: value.name,
        selfReportedSource: value.selfReportedSource.trim(),
      });

      const stored = captureAttribution ? readFirstTouchAttribution() : null;

      const acquisitionAttribution = captureAttribution
        ? buildAcquisitionAttribution({
            landingPath: stored?.landingPath,
            referrerHost: stored?.referrerHost,
            selfReportedSource,
            utmCampaign: stored?.utmCampaign,
            utmMedium: stored?.utmMedium,
            utmSource: stored?.utmSource,
          })
        : null;

      create.mutate(
        {
          acquisitionAttribution,
          name,
          onboardingGoal: layout === "step" ? selectedGoal : null,
        },
        {
          onSuccess: (created) => {
            if (captureAttribution) {
              clearFirstTouchAttribution();
            }

            onCreated?.(created);
          },
        }
      );
    },
    validators: { onSubmit: Schema.toStandardSchemaV1(NewOrganization) },
  });

  const billingNotice = create.isError
    ? null
    : resolveBillingNotice(billingAccount, billingAction, t, ownBillingOrgName);

  const renderFeedback = () => {
    const showLink = billingAction === "open";

    const showSwitchButton =
      billingAction === "switch-org" && onSwitchToOwnBillingOrg !== undefined;

    if (create.isError) {
      const errorMessage = createOrganizationErrorMessage(
        create.error,
        billingAction,
        t,
        ownBillingOrgName
      );

      if (isBillingActionError(create.error)) {
        return (
          <BillingActionBanner
            busy={create.isPending}
            key="error"
            message={errorMessage}
            onOpenBilling={onOpenBilling}
            onSwitchToOwnBillingOrg={onSwitchToOwnBillingOrg}
            ownBillingOrgName={ownBillingOrgName}
            role="alert"
            showLink={showLink}
            showSwitchButton={showSwitchButton}
            variant="error"
          />
        );
      }

      return (
        <Banner
          icon={<WarningCircleIcon weight="regular" />}
          role="alert"
          title={errorMessage}
          variant="error"
        />
      );
    }

    if (billingNotice === null) {
      return null;
    }

    if (billingNotice.kind === "available") {
      return (
        <p className="text-sm text-pretty text-kumo-subtle">
          {billingNotice.message}
        </p>
      );
    }

    return (
      <BillingActionBanner
        busy={create.isPending}
        key="notice"
        message={billingNotice.message}
        onOpenBilling={onOpenBilling}
        onSwitchToOwnBillingOrg={onSwitchToOwnBillingOrg}
        ownBillingOrgName={ownBillingOrgName}
        showLink={showLink}
        showSwitchButton={showSwitchButton}
        variant={billingNotice.kind === "read_only" ? "error" : "alert"}
      />
    );
  };

  return (
    <form
      className="flex flex-col gap-4 max-sm:gap-3"
      id={id}
      noValidate
      onSubmit={(event) => submitForm(event, form)}
    >
      {renderFeedback()}
      <form.Field
        listeners={{
          onChange: () => {
            if (create.isError) {
              create.reset();
            }
          },
        }}
        name="name"
      >
        {(field) => (
          <FormField
            autoComplete="organization"
            className="w-full max-sm:h-11 pointer-coarse:h-11"
            description={layout === "step" ? t("orgCreateNameHint") : undefined}
            disabled={create.isPending}
            field={field}
            label={t("orgNameFieldLabel")}
            placeholder="Acme Weekly"
            ref={fieldRef}
          />
        )}
      </form.Field>
      {layout === "step" && onGoalChange !== undefined ? (
        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span
              aria-hidden="true"
              className="text-sm font-medium text-kumo-strong"
            >
              {t("orgCreateGoalPrompt")}{" "}
              <span className="font-normal text-kumo-subtle">
                {t("orgCreateGoalOptional")}
              </span>
            </span>
            {selectedGoal === null ? null : (
              <button
                className="inline-flex min-h-6 cursor-pointer items-center rounded-sm text-xs font-medium text-kumo-subtle underline underline-offset-3 hover:text-kumo-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-kumo-focus disabled:cursor-not-allowed disabled:opacity-50"
                disabled={create.isPending}
                onClick={() => {
                  onGoalChange(null);
                  goalGroupRef.current
                    ?.querySelector<HTMLElement>('[role="radio"]')
                    ?.focus();
                }}
                type="button"
              >
                {tCommon("clear")}
              </button>
            )}
          </div>
          <Radio.Group
            appearance="default"
            className="gap-0"
            disabled={create.isPending}
            onValueChange={(value) => {
              const decoded = decodeOnboardingGoal(value);

              onGoalChange(Option.isSome(decoded) ? decoded.value : null);
            }}
            value={selectedGoal ?? ""}
          >
            <Radio.Legend className="sr-only">
              {t("orgCreateGoalLegend")}
            </Radio.Legend>
            <div
              className="grid grid-cols-1 gap-2 max-sm:gap-1.5 sm:grid-cols-2 sm:gap-2.5"
              ref={goalGroupRef}
            >
              {ONBOARDING_GOAL_CHOICES.map((choice) => (
                <Radio.Item
                  appearance="card"
                  className="rounded-lg border border-kumo-line bg-kumo-base p-3 has-data-checked:border-kumo-brand has-data-checked:bg-kumo-tint max-sm:px-3 max-sm:py-2"
                  description={t(choice.descriptionKey)}
                  key={choice.value}
                  label={t(choice.labelKey)}
                  value={choice.value}
                />
              ))}
            </div>
          </Radio.Group>
        </div>
      ) : null}
      {captureAttribution ? (
        <form.Field
          listeners={{
            onChange: () => {
              if (create.isError) {
                create.reset();
              }
            },
          }}
          name="selfReportedSource"
        >
          {(field) => (
            <FormField
              className="w-full max-sm:h-11 pointer-coarse:h-11"
              description={t("orgCreateHeardAboutHint")}
              disabled={create.isPending}
              field={field}
              label={t("orgCreateHeardAboutLabel")}
              placeholder={t("orgCreateHeardAboutPlaceholder")}
            />
          )}
        </form.Field>
      ) : null}
      {layout === "step" ? (
        <div className="pt-1">
          <BusyButton
            busy={create.isPending}
            busyLabel={t("orgCreateBusy")}
            className="w-fit min-w-[10.5rem] justify-center max-sm:h-11 max-sm:w-full pointer-coarse:h-11"
            type="submit"
            variant={submitVariant}
          >
            {t("orgCreateAction")}
          </BusyButton>
        </div>
      ) : null}
    </form>
  );
};
