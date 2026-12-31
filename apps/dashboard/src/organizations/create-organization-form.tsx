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

const NAME_HINT = "Usually the brand or newsletter’s name.";
const HEARD_ABOUT_HINT = "Optional. Helps us know what to keep building.";

const ONBOARDING_GOAL_CHOICES: readonly {
  readonly description: string;
  readonly label: string;
  readonly value: OnboardingGoal;
}[] = [
  {
    description: "Bring contacts over from another tool.",
    label: "Migrate a list",
    value: "migrate_list",
  },
  {
    description: "Publish recurring issues to readers.",
    label: "Start a newsletter",
    value: "start_newsletter",
  },
  {
    description: "Separate organizations per brand.",
    label: "Client brands",
    value: "client_brands",
  },
  {
    description: "Send receipts, resets, and alerts by API.",
    label: "Transactional API",
    value: "transactional_api",
  },
];

const decodeOnboardingGoal = Schema.decodeUnknownOption(OnboardingGoalSchema);

const isBillingActionError = (error: Error) =>
  isApiErrorTag(error, "OrganizationLimitReached") ||
  isApiErrorTag(error, "BillingAccountReadOnly");

const switchOrgPhrase = (ownBillingOrgName?: string) =>
  ownBillingOrgName === undefined
    ? "Switch to an organization on your own billing account and open Billing"
    : `Switch to ${ownBillingOrgName} and open Billing`;

const readOnlyErrorMessage = (
  billingAction: BillingAction,
  ownBillingOrgName?: string
) => {
  if (billingAction === "open") {
    return "Your billing account is read-only, so you can’t create a new organization right now. Go to Billing to pick or reactivate a plan.";
  }

  if (billingAction === "switch-org") {
    return `Your billing account is read-only, so you can’t create a new organization right now. ${switchOrgPhrase(ownBillingOrgName)} to pick or reactivate a plan.`;
  }

  return "Your billing account is read-only, so you can’t create a new organization right now. Contact support to pick or reactivate a plan.";
};

const organizationLimitNextStep = (
  billingAction: BillingAction,
  plan: Plan | null,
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
      return "Go to Billing to add extra organizations.";
    }

    if (status === "trialing" || status === "beta") {
      return "Go to Billing to choose a paid plan for more organizations.";
    }

    if (plan === null) {
      return "Go to Billing to upgrade or add extra organizations.";
    }

    return "Go to Billing to upgrade for more organizations.";
  }

  if (billingAction === "switch-org") {
    if (canAddExtraOrgs) {
      return `${switchOrgPhrase(ownBillingOrgName)} to add extra organizations.`;
    }

    if (status === "trialing" || status === "beta") {
      return `${switchOrgPhrase(ownBillingOrgName)} to choose a paid plan for more organizations.`;
    }

    if (plan === null) {
      return `${switchOrgPhrase(ownBillingOrgName)} to upgrade or add extra organizations.`;
    }

    return `${switchOrgPhrase(ownBillingOrgName)} to upgrade for more organizations.`;
  }

  if (canAddExtraOrgs) {
    return "Contact support to add extra organizations.";
  }

  return "Contact support to upgrade or adjust your plan limit.";
};

const createOrganizationErrorMessage = (
  error: Error,
  billingAction: BillingAction,
  ownBillingOrgName?: string
) =>
  matchApiError(error, {
    fallback:
      "Mailquilt couldn’t create the organization. Check your connection, then try again.",
    overrides: {
      BillingAccountReadOnly: () =>
        readOnlyErrorMessage(billingAction, ownBillingOrgName),
      OrganizationLimitReached: (limitError) =>
        organizationLimitReachedMessage(limitError, (plan, status) =>
          organizationLimitNextStep(
            billingAction,
            plan,
            ownBillingOrgName,
            status
          )
        ),
    },
  });

const readOnlyNoticeMessage = (
  billingAction: BillingAction,
  ownBillingOrgName?: string
) => {
  if (billingAction === "open") {
    return "Your billing account is read-only, so you can’t create a new organization until you pick or reactivate a plan.";
  }

  if (billingAction === "switch-org") {
    return `Your billing account is read-only, so you can’t create a new organization right now. ${switchOrgPhrase(ownBillingOrgName)} to pick or reactivate a plan.`;
  }

  return "Your billing account is read-only, so you can’t create a new organization right now. Contact support to pick or reactivate a plan.";
};

const billingScopePhrase = (
  billingAccount: Pick<BillingAccount, "plan" | "status">,
  mode: "limit" | "available"
) => {
  if (billingAccount.status === "trialing") {
    return mode === "limit" ? "included in your trial" : "in your trial";
  }

  if (billingAccount.status === "beta") {
    return mode === "limit"
      ? "included in your beta access"
      : "in your beta access";
  }

  return `on your ${planDefinition(billingAccount.plan).name} plan`;
};

const betaLimitNextStep = (
  billingAction: BillingAction,
  ownBillingOrgName?: string
) => {
  if (billingAction === "open") {
    return "Choose a paid plan in Billing to create more.";
  }

  if (billingAction === "switch-org") {
    return `${switchOrgPhrase(ownBillingOrgName)} to choose a paid plan.`;
  }

  return "Contact support to adjust your plan limit.";
};

const agencyLimitNextStep = (
  billingAction: BillingAction,
  ownBillingOrgName?: string
) => {
  if (billingAction === "open") {
    return "Add extra organizations in Billing to create another.";
  }

  if (billingAction === "switch-org") {
    return `${switchOrgPhrase(ownBillingOrgName)} to add extra organizations.`;
  }

  return "Contact support to add extra organizations.";
};

const upgradeLimitNextStep = (
  billingAction: BillingAction,
  ownBillingOrgName?: string
) => {
  if (billingAction === "open") {
    return "Upgrade your plan in Billing to create more.";
  }

  if (billingAction === "switch-org") {
    return `${switchOrgPhrase(ownBillingOrgName)} to upgrade for more organizations.`;
  }

  return "Contact support to upgrade or adjust your plan limit.";
};

const resolveBillingNotice = (
  billingAccount: BillingAccount | null | undefined,
  billingAction: BillingAction,
  ownBillingOrgName?: string
) => {
  if (billingAccount === null || billingAccount === undefined) {
    return null;
  }

  const count = formatCount(billingAccount.organizationCount);
  const limit = formatCount(billingAccount.organizationLimit);

  const orgNoun =
    billingAccount.organizationLimit === 1 ? "organization" : "organizations";

  if (billingAccount.status === "read_only") {
    return {
      kind: "read_only",
      message: readOnlyNoticeMessage(billingAction, ownBillingOrgName),
    } as const;
  }

  if (billingAccount.organizationCount >= billingAccount.organizationLimit) {
    const scopePhrase = billingScopePhrase(billingAccount, "limit");

    let nextStep = upgradeLimitNextStep(billingAction, ownBillingOrgName);

    if (
      billingAccount.status === "beta" ||
      billingAccount.status === "trialing"
    ) {
      nextStep = betaLimitNextStep(billingAction, ownBillingOrgName);
    } else if (planSupportsExtraOrganizations(billingAccount.plan)) {
      nextStep = agencyLimitNextStep(billingAction, ownBillingOrgName);
    }

    return {
      kind: "limit",
      message: `You’re using ${count} of ${limit} ${orgNoun} ${scopePhrase}. ${nextStep}`,
    } as const;
  }

  const remaining = formatCount(
    billingAccount.organizationLimit - billingAccount.organizationCount
  );

  const scopePhrase = billingScopePhrase(billingAccount, "available");

  return {
    kind: "available",
    message: `${count} of ${limit} ${orgNoun} used (${remaining} remaining ${scopePhrase}).`,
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
}) => (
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
          Open billing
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
            ? "Switch organization & open billing"
            : `Switch to ${ownBillingOrgName} & open billing`}
        </Button>
      ) : null}
    </div>
  </Banner>
);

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
    : resolveBillingNotice(billingAccount, billingAction, ownBillingOrgName);

  const renderFeedback = () => {
    const showLink = billingAction === "open";

    const showSwitchButton =
      billingAction === "switch-org" && onSwitchToOwnBillingOrg !== undefined;

    if (create.isError) {
      const errorMessage = createOrganizationErrorMessage(
        create.error,
        billingAction,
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
            description={layout === "step" ? NAME_HINT : undefined}
            disabled={create.isPending}
            field={field}
            label="Organization name"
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
              What are you starting with?{" "}
              <span className="font-normal text-kumo-subtle">(optional)</span>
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
                Clear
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
              What are you starting with? (optional)
            </Radio.Legend>
            <div
              className="grid grid-cols-1 gap-2 max-sm:gap-1.5 sm:grid-cols-2 sm:gap-2.5"
              ref={goalGroupRef}
            >
              {ONBOARDING_GOAL_CHOICES.map((choice) => (
                <Radio.Item
                  appearance="card"
                  className="rounded-lg border border-kumo-line bg-kumo-base p-3 has-data-checked:border-kumo-brand has-data-checked:bg-kumo-tint max-sm:px-3 max-sm:py-2"
                  description={choice.description}
                  key={choice.value}
                  label={choice.label}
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
              description={HEARD_ABOUT_HINT}
              disabled={create.isPending}
              field={field}
              label="How did you hear about Mailquilt?"
              placeholder="ChatGPT, Google, GitHub, or a friend"
            />
          )}
        </form.Field>
      ) : null}
      {layout === "step" ? (
        <div className="pt-1">
          <BusyButton
            busy={create.isPending}
            busyLabel="Creating…"
            className="w-fit min-w-[10.5rem] justify-center max-sm:h-11 max-sm:w-full pointer-coarse:h-11"
            type="submit"
            variant={submitVariant}
          >
            Create organization
          </BusyButton>
        </div>
      ) : null}
    </form>
  );
};
