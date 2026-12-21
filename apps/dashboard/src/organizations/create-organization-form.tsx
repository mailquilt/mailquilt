import { Banner, LinkButton } from "@cloudflare/kumo";
import { OrganizationName } from "@repo/domain";
import type { BillingAccount, Organization } from "@repo/domain";
import { useForm } from "@tanstack/react-form";
import { Schema } from "effect";

import { isApiErrorTag, matchApiError } from "../api-errors.ts";
import { formatCount } from "../audience/format.ts";
import { planDefinition } from "../billing/billing-plans.ts";
import { FormField } from "../forms/form-field.tsx";
import { submitForm } from "../forms/submit-form.ts";
import { WarningCircleIcon, WarningIcon } from "../icons/icons.tsx";
import { BusyButton } from "../layout/busy-button.tsx";
import type { useCreateOrganization } from "./organizations.tsx";

const NewOrganization = Schema.Struct({ name: OrganizationName });

const NAME_HINT = "Usually the brand or newsletter’s name.";

const isBillingActionError = (error: Error) =>
  isApiErrorTag(error, "OrganizationLimitReached") ||
  isApiErrorTag(error, "BillingAccountReadOnly");

const createOrganizationErrorMessage = (error: Error) =>
  matchApiError(error, {
    fallback:
      "Mailquilt couldn’t create the organization. Check your connection, then try again.",
    overrides: {
      BillingAccountReadOnly:
        "Your billing account is read-only, so you can’t create a new organization right now. Go to Settings → Billing to pick or reactivate a plan.",
    },
  });

const resolveBillingNotice = (
  billingAccount: BillingAccount | null | undefined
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
      message:
        "Your billing account is read-only, so you can’t create a new organization until you pick or reactivate a plan.",
    } as const;
  }

  if (billingAccount.organizationCount >= billingAccount.organizationLimit) {
    if (billingAccount.plan === "agency") {
      return {
        kind: "limit",
        message: `You’re using ${count} of ${limit} ${orgNoun} on your Agency plan. Add extra organizations in Settings → Billing to create another.`,
      } as const;
    }

    const planPhrase =
      billingAccount.status === "trialing"
        ? "included in your trial"
        : `on your ${planDefinition(billingAccount.plan).name} plan`;

    return {
      kind: "limit",
      message: `You’re using ${count} of ${limit} ${orgNoun} ${planPhrase}. Upgrade to Agency in Settings → Billing to create more.`,
    } as const;
  }

  const remaining = formatCount(
    billingAccount.organizationLimit - billingAccount.organizationCount
  );

  const planPhrase =
    billingAccount.status === "trialing"
      ? "in your trial"
      : `on your ${planDefinition(billingAccount.plan).name} plan`;

  return {
    kind: "available",
    message: `${count} of ${limit} ${orgNoun} used (${remaining} remaining ${planPhrase}).`,
  } as const;
};

const BillingActionBanner = ({
  message,
  onOpenBilling,
  role,
  variant,
}: {
  readonly message: string;
  readonly onOpenBilling?: () => void;
  readonly role?: "alert";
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
      <LinkButton
        href="/settings?tab=billing"
        onClick={onOpenBilling}
        size="sm"
        variant="secondary"
      >
        Open billing
      </LinkButton>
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
  create,
  fieldRef,
  id,
  layout,
  onCreated,
  onOpenBilling,
  submitVariant = "primary",
}: {
  billingAccount?: BillingAccount | null;
  create: ReturnType<typeof useCreateOrganization>;
  fieldRef?: React.Ref<HTMLInputElement>;
  id?: string;
  layout: "step" | "dialog";
  onCreated?: (created: Organization) => void;
  onOpenBilling?: () => void;
  submitVariant?: "primary" | "secondary";
}) => {
  const form = useForm({
    defaultValues: { name: "" },
    onSubmit: ({ value }) => {
      if (create.isPending) {
        return;
      }

      const { name } = Schema.decodeSync(NewOrganization)(value);

      create.mutate(name, { onSuccess: (created) => onCreated?.(created) });
    },
    validators: { onSubmit: Schema.toStandardSchemaV1(NewOrganization) },
  });

  const billingNotice = create.isError
    ? null
    : resolveBillingNotice(billingAccount);

  const renderFeedback = () => {
    if (create.isError) {
      const errorMessage = createOrganizationErrorMessage(create.error);

      if (isBillingActionError(create.error)) {
        return (
          <BillingActionBanner
            message={errorMessage}
            onOpenBilling={onOpenBilling}
            role="alert"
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
        message={billingNotice.message}
        onOpenBilling={onOpenBilling}
        variant={billingNotice.kind === "read_only" ? "error" : "alert"}
      />
    );
  };

  return (
    <form
      className="flex flex-col gap-4"
      id={id}
      noValidate
      onSubmit={(event) => submitForm(event, form)}
    >
      {renderFeedback()}
      <div
        className={`grid gap-x-2 gap-y-1.5 ${layout === "step" ? "sm:grid-cols-[minmax(0,1fr)_auto]" : ""}`}
      >
        <form.Field name="name">
          {(field) => (
            <FormField
              autoComplete="organization"
              className="w-full max-sm:h-11 pointer-coarse:h-11"
              description={layout === "step" ? NAME_HINT : undefined}
              field={field}
              label="Organization name"
              placeholder="Acme Weekly"
              ref={fieldRef}
            />
          )}
        </form.Field>
        {layout === "step" ? (
          <div className="mt-2 text-base sm:mt-[calc(1lh+var(--spacing)*2)] sm:self-start">
            <BusyButton
              busy={create.isPending}
              busyLabel="Creating…"
              className="w-full justify-center max-sm:h-11 sm:w-auto"
              type="submit"
              variant={submitVariant}
            >
              Create organization
            </BusyButton>
          </div>
        ) : null}
      </div>
    </form>
  );
};
