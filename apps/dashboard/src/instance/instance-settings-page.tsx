import {
  Banner,
  Button,
  ClipboardText,
  Collapsible,
  Input,
  LayerCard,
  Link,
  LinkButton,
  Switch,
} from "@cloudflare/kumo";
import {
  InstanceAdminRequired,
  MailAddress,
  RateLimited,
  SendFailed,
  SignInRequired,
  SignUpPolicySchema,
  SuspensionReason,
  TEST_EMAIL_LIMIT,
  TEST_EMAIL_SUBJECT,
} from "@repo/domain";
import type {
  ImageStorageBackend,
  InstanceOrganization,
  InstanceSettings,
  SignUpPolicy,
  SystemMailerSettings,
  TestEmailSent,
} from "@repo/domain";
import { useForm } from "@tanstack/react-form";
import { useLocation } from "@tanstack/react-router";
import { Schema } from "effect";
import {
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import { isApiErrorTag, matchApiError } from "../api-errors.ts";
import { failedWithoutRealData, loadingFirstTime } from "../api.ts";
import { formatCount } from "../audience/format.ts";
import { LabeledSelect } from "../audience/labeled-select.tsx";
import {
  QuiltSlot,
  QuiltStatusBlock,
  SquareChip,
} from "../brand/quilt-block.tsx";
import { FormField } from "../forms/form-field.tsx";
import { submitForm } from "../forms/submit-form.ts";
import { useT } from "../i18n/i18n-context.tsx";
import {
  CaretLeftIcon,
  CaretRightIcon,
  CheckIcon,
  InfoIcon,
  MagnifyingGlassIcon,
  WarningCircleIcon,
  WarningIcon,
  XIcon,
} from "../icons/icons.tsx";
import { ActionDialog, useDialog } from "../layout/action-dialog.tsx";
import { Breakable } from "../layout/breakable.tsx";
import { BusyButton } from "../layout/busy-button.tsx";
import { EmptyState, LoadFailed, PatchLoader } from "../layout/empty-state.tsx";
import { PageFrame } from "../layout/page-frame.tsx";
import { PageHeader } from "../layout/page-header.tsx";
import { PageAreaLoading } from "../layout/page-states.tsx";
import { CardRadioGroup, Radio } from "../layout/radio.tsx";
import { AccountContext } from "../layout/session-gates.tsx";
import { SettingsSection } from "../layout/settings-section.tsx";
import { TableRegion } from "../layout/table-region.tsx";
import { useConfirmationToast, useProblemToast } from "../layout/toast.tsx";
import { useOptionalOrganizations } from "../organizations/organizations.tsx";
import {
  ConnectionForm,
  serverFailureMessage,
} from "../providers/connection-form.tsx";
import { sesRegionLabel } from "../providers/ses-regions.ts";
import {
  systemMailerPayloadFrom,
  useInstanceOrganizations,
  useInstanceSettings,
  useInstanceStatus,
  useSendSystemMailerTestEmail,
  useSuspendOrganization,
  useUnsuspendOrganization,
  useUpdateSignUp,
  useUpdateSystemMailer,
  useUpdateTelemetry,
} from "./instance-api.ts";
import { InstanceBillingAccountsSection } from "./instance-billing-accounts-section.tsx";
import { OpenSourceSection } from "./support-mailquilt.tsx";
import { TelemetryDocsLink } from "./telemetry-docs-link.tsx";
import { UpdateAvailableBanner } from "./update-available-banner.tsx";

const signUpErrorMessage = (error: Error) =>
  matchApiError(error, {
    fallback:
      "Mailquilt couldn’t save who can sign up. Check your connection, then try again.",
    overrides: {
      InstanceAdminRequired:
        "Only the instance administrator can change who can sign up.",
    },
  });

const SignUpSection = ({
  current,
  systemMailerConfigured,
}: {
  current: SignUpPolicy;
  systemMailerConfigured: boolean;
}) => {
  const update = useUpdateSignUp();
  const toasts = useConfirmationToast();
  const t = useT("settings");
  const tCommon = useT("common");
  const [edited, setEdited] = useState<SignUpPolicy | null>(null);
  const chosen = edited ?? current;
  const unchanged = edited === null || edited === current;
  const formId = useId();

  return (
    <SettingsSection
      about={t("instanceSignUpAbout")}
      footer={
        <BusyButton
          busy={update.isPending}
          busyLabel={t("orgSaving")}
          disabled={unchanged && !update.isPending}
          form={formId}
          type="submit"
          variant={unchanged && !update.isPending ? "secondary" : "primary"}
        >
          {tCommon("saveChanges")}
        </BusyButton>
      }
      title={t("instanceSignUpTitle")}
    >
      <form
        className="flex flex-col gap-5"
        id={formId}
        onSubmit={(event) => {
          event.preventDefault();

          if (!update.isPending && !unchanged) {
            update.mutate(chosen, {
              onSuccess: (_, saved) => {
                setEdited((now) => (now === saved ? null : now));
                toasts.add({ title: "Saved who can sign up" });
              },
            });
          }
        }}
      >
        <CardRadioGroup
          onValueChange={(value) => {
            if (update.isError) {
              update.reset();
            }

            setEdited(Schema.decodeUnknownSync(SignUpPolicySchema)(value));
          }}
          value={chosen}
        >
          <Radio.Legend className="sr-only">
            {t("instanceSignUpTitle")}
          </Radio.Legend>
          <Radio.Item
            description={t("instanceSignUpInviteOnlyDesc")}
            label={t("instanceSignUpInviteOnly")}
            value="invite-only"
          />
          <Radio.Item
            description={t("instanceSignUpOpenDesc", {
              host: window.location.host,
            })}
            label={t("instanceSignUpOpen")}
            value="open"
          />
        </CardRadioGroup>
        <output className="block empty:hidden">
          {chosen === "open" && !systemMailerConfigured ? (
            <Banner
              description="People who sign up can’t verify their email address until Account emails is configured below."
              icon={<WarningIcon />}
              title="Account emails aren’t configured yet."
              variant="alert"
            />
          ) : null}
        </output>
        {update.isError ? (
          <Banner
            role="alert"
            title={signUpErrorMessage(update.error)}
            variant="error"
          />
        ) : null}
      </form>
    </SettingsSection>
  );
};

const SECURITY_NAME = {
  none: "None",
  starttls: "STARTTLS",
  tls: "TLS",
};

const PROVIDER_NAME = {
  lettermint: "Lettermint EU",
  mailgun: "Mailgun",
  postmark: "Postmark",
  sendgrid: "SendGrid",
  ses: "Amazon SES",
  smtp: "SMTP server",
} as const;

const SENDER_DESCRIPTION = {
  lettermint: "Use an address on a sending domain verified in Lettermint.",
  mailgun: "Use an address on your verified Mailgun sending domain.",
  postmark:
    "Use an address on a sender signature or domain verified in Postmark.",
  sendgrid:
    "Use an address on a verified sender or authenticated domain in SendGrid.",
  ses: "Use an address or domain verified in this SES Region.",
  smtp: "Use an address on a domain your server may send for.",
} as const;

const Setting = ({
  children,
  label,
}: {
  children: React.ReactNode;
  label: string;
}) => (
  <>
    <dt className="text-sm leading-5.25 text-kumo-subtle">{label}</dt>
    <dd className="min-w-0 break-words text-kumo-strong">{children}</dd>
  </>
);

const EnvironmentProviderRows = ({
  mailer,
}: {
  mailer: SystemMailerSettings;
}) => {
  if (mailer.provider === "ses") {
    return (
      <>
        <Setting label="Region">{sesRegionLabel(mailer.ses.region)}</Setting>
        <Setting label="Access key">Configured</Setting>
      </>
    );
  }

  if (mailer.provider === "mailgun") {
    return (
      <>
        <Setting label="Region">{mailer.mailgun.region.toUpperCase()}</Setting>
        <Setting label="Domain">
          <Breakable value={mailer.mailgun.domain} />
        </Setting>
        <Setting label="API key">Configured</Setting>
      </>
    );
  }

  if (mailer.provider === "postmark") {
    return (
      <>
        <Setting label="Message stream">
          <Breakable value={mailer.postmark.messageStream} />
        </Setting>
        <Setting label="Stream type">
          {mailer.postmark.streamType === "broadcast"
            ? "Broadcast"
            : "Transactional"}
        </Setting>
        <Setting label="Server token">Configured</Setting>
      </>
    );
  }

  if (mailer.provider === "sendgrid") {
    return <Setting label="API key">Configured</Setting>;
  }

  if (mailer.provider === "lettermint") {
    return (
      <>
        <Setting label="Transactional route">
          <Breakable value={mailer.lettermint.transactionalRoute} />
        </Setting>
        <Setting label="API token">Configured</Setting>
      </>
    );
  }

  return (
    <>
      <Setting label="Server">
        <Breakable value={`${mailer.smtp.host}:${mailer.smtp.port}`} />
      </Setting>
      <Setting label="Encryption">
        {SECURITY_NAME[mailer.smtp.security]}
      </Setting>
      <Setting label="Sign-in">
        {mailer.signsIn ? "Username and password" : "None"}
      </Setting>
    </>
  );
};

const SystemMailerSummaryCard = ({
  mailer,
}: {
  mailer: SystemMailerSettings;
}) => (
  <div className="rounded-lg bg-kumo-elevated px-4 py-3.5 ring ring-kumo-hairline">
    <dl className="grid grid-cols-[7.25rem_minmax(0,1fr)] gap-x-4 gap-y-2.5 text-base sm:grid-cols-[8rem_minmax(0,1fr)]">
      <Setting label="Provider">{PROVIDER_NAME[mailer.provider]}</Setting>
      <EnvironmentProviderRows mailer={mailer} />
      <Setting label="From">
        {mailer.from.name === null ? (
          <Breakable value={mailer.from.email} />
        ) : (
          <>
            {mailer.from.name}
            <span className="block text-sm text-kumo-subtle">
              <Breakable value={mailer.from.email} />
            </span>
          </>
        )}
      </Setting>
    </dl>
  </div>
);

const SetByEnvironment = ({ mailer }: { mailer: SystemMailerSettings }) => (
  <>
    <SystemMailerSummaryCard mailer={mailer} />
    <p className="-mt-2 text-sm leading-5 text-pretty text-kumo-subtle">
      Set by <code className="mq-inline-mono">SYSTEM_MAILER_*</code> environment
      variables on the server. Change them there and restart Mailquilt.
    </p>
  </>
);

const mailerFailureMessage = (
  failure: Error | null,
  provider: "smtp" | "ses" | "mailgun" | "postmark" | "sendgrid" | "lettermint"
) =>
  serverFailureMessage(
    failure,
    (other) =>
      matchApiError(other, {
        fallback:
          "Mailquilt couldn’t save the account-email provider. Check your connection, then try again.",
        overrides: {
          InstanceAdminRequired:
            "Only the instance administrator can change the account-email provider.",
          SystemMailerFromEnvironment:
            "Environment variables on the server now set this. Reload the page to see them.",
        },
      }),
    provider
  );

const SystemMailerTestSchema = Schema.Struct({ to: MailAddress });

const SECONDS_PER_MINUTE = 60;

const TEST_RESULT_BOX =
  "mq-fade-in flex gap-3 rounded-lg bg-kumo-elevated px-3.5 py-3 ring ring-kumo-hairline outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-kumo-focus";

const focusOnMount = (element: HTMLElement | null) => {
  element?.focus({ preventScroll: true });
  element?.scrollIntoView({
    behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches
      ? "auto"
      : "smooth",
    block: "nearest",
  });
};

const UNCONFIGURED_SYSTEM_MAILER_DETAIL =
  /aren['’]t configured|not configured/iu;

const systemMailerTestFailureOf = (
  error: Error,
  provider?: SystemMailerSettings["provider"]
) => {
  if (error instanceof SendFailed) {
    if (error.reason === "unavailable") {
      if (UNCONFIGURED_SYSTEM_MAILER_DETAIL.test(error.detail)) {
        return {
          detail: error.detail,
          title: "Account emails aren’t configured yet",
        };
      }

      const providerLabel =
        provider === undefined
          ? "The account-email provider"
          : PROVIDER_NAME[provider];

      return {
        detail: error.detail,
        title: `${providerLabel} is temporarily unavailable`,
      };
    }

    return {
      detail: error.detail,
      title: "Mailquilt couldn’t send the test email",
    };
  }

  if (error instanceof RateLimited) {
    const minutes = Math.max(
      1,
      Math.ceil(error.retryAfterSeconds / SECONDS_PER_MINUTE)
    );

    return {
      detail: `Try again in ${minutes} ${minutes === 1 ? "minute" : "minutes"}.`,
      title: `You’ve sent ${TEST_EMAIL_LIMIT.max} test emails in the last ${TEST_EMAIL_LIMIT.minutes} minutes`,
    };
  }

  if (error instanceof InstanceAdminRequired) {
    return {
      detail: "Only the instance administrator can send this test email.",
      title: "Admin access required",
    };
  }

  if (error instanceof SignInRequired) {
    return {
      detail: "Sign in again, then try again.",
      title: "You’ve been signed out",
    };
  }

  return {
    detail: "Check your connection, then try again.",
    title: "Mailquilt couldn’t reach the server",
  };
};

type SystemMailerTestOutcome =
  | {
      readonly attempt: number;
      readonly kind: "sent";
      readonly sent: TestEmailSent;
      readonly to: string;
    }
  | {
      readonly attempt: number;
      readonly kind: "failed";
      readonly error: Error;
    };

const SystemMailerTestEmailDialog = ({
  defaultTo,
  finalFocus,
  mailer,
  onExited,
  onOpenChange,
  open,
}: {
  readonly defaultTo: string;
  readonly finalFocus: React.RefObject<HTMLElement | null>;
  readonly mailer: SystemMailerSettings;
  readonly onExited: () => void;
  readonly onOpenChange: (open: boolean) => void;
  readonly open: boolean;
}) => {
  const send = useSendSystemMailerTestEmail();
  const formId = useId();
  const toRef = useRef<HTMLInputElement>(null);
  const [outcome, setOutcome] = useState<SystemMailerTestOutcome>();
  const done = outcome !== undefined;

  const form = useForm({
    defaultValues: { to: defaultTo },
    onSubmit: ({ value }) => {
      if (send.isPending) {
        return;
      }

      const { to } = Schema.decodeSync(SystemMailerTestSchema)(value);
      const attempt = (outcome?.attempt ?? 0) + 1;

      send.mutate(to, {
        onError: (error) => setOutcome({ attempt, error, kind: "failed" }),
        onSuccess: (sent) => setOutcome({ attempt, kind: "sent", sent, to }),
      });
    },
    validators: { onSubmit: Schema.toStandardSchemaV1(SystemMailerTestSchema) },
  });

  const failure =
    outcome?.kind === "failed"
      ? systemMailerTestFailureOf(outcome.error, mailer.provider)
      : null;

  return (
    <ActionDialog
      actionLabel={done ? "Send again" : "Send"}
      busy={send.isPending}
      description={`One email through ${PROVIDER_NAME[mailer.provider]}, from ${mailer.from.email}, so you can confirm account emails arrive.`}
      dismissLabel={done ? "Close" : "Cancel"}
      finalFocus={finalFocus}
      formId={formId}
      initialFocus={toRef}
      onExited={onExited}
      onOpenChange={onOpenChange}
      open={open}
      title="Send a test email"
    >
      <div className="flex flex-col gap-4">
        <form
          id={formId}
          noValidate
          onSubmit={(event) => submitForm(event, form)}
        >
          <form.Field name="to">
            {(field) => (
              <FormField
                autoComplete="email"
                className="w-full max-sm:h-11 pointer-coarse:h-11"
                field={field}
                inputMode="email"
                label="Send to"
                ref={toRef}
                size="base"
                type="email"
              />
            )}
          </form.Field>
        </form>
        <div
          className={`min-w-0 transition-opacity duration-150 ease-out-strong empty:hidden ${send.isPending ? "opacity-50" : ""}`}
        >
          {outcome?.kind === "sent" ? (
            <div
              className={TEST_RESULT_BOX}
              key={outcome.attempt}
              ref={focusOnMount}
              tabIndex={-1}
            >
              <span aria-hidden="true" className="mq-done-block" />
              <div className="min-w-0 flex-1">
                <output className="flex flex-col gap-0.5 text-base">
                  <strong className="font-medium text-kumo-strong">
                    Account-email provider accepted the email
                  </strong>
                  <span className="text-pretty text-kumo-subtle">
                    It should reach <Breakable value={outcome.to} /> within a
                    minute, titled “{TEST_EMAIL_SUBJECT}”. If it doesn’t, check
                    the spam folder.
                  </span>
                </output>
                <Collapsible className="mt-1">
                  <Collapsible.DefaultTrigger>
                    Message ID
                  </Collapsible.DefaultTrigger>
                  <Collapsible.DefaultPanel>
                    <div className="w-0 min-w-full">
                      <ClipboardText
                        className="w-full"
                        labels={{ copyAction: "Copy message ID" }}
                        text={outcome.sent.messageId}
                      />
                    </div>
                  </Collapsible.DefaultPanel>
                </Collapsible>
              </div>
            </div>
          ) : null}
          {outcome?.kind === "failed" && failure !== null ? (
            <div
              className={TEST_RESULT_BOX}
              key={outcome.attempt}
              ref={focusOnMount}
              role="alert"
              tabIndex={-1}
            >
              <span
                aria-hidden="true"
                className="flex h-lh shrink-0 items-center"
              >
                <QuiltSlot className="size-4.5" />
              </span>
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <h3 className="text-base font-semibold text-kumo-strong">
                  {failure.title}
                </h3>
                <p className="rounded-lg bg-kumo-recessed px-3 py-2 font-mono text-sm wrap-anywhere text-kumo-strong">
                  {failure.detail}
                </p>
              </div>
            </div>
          ) : null}
        </div>
      </div>
    </ActionDialog>
  );
};

const SystemMailerSection = ({
  mailer,
}: {
  mailer: SystemMailerSettings | null;
}) => {
  const update = useUpdateSystemMailer();
  const toasts = useConfirmationToast();
  const t = useT("settings");
  const tCommon = useT("common");
  const account = useContext(AccountContext);
  const testDialog = useDialog();
  const testButtonRef = useRef<HTMLButtonElement>(null);
  const [saveCount, setSaveCount] = useState(0);
  const formContainerRef = useRef<HTMLDivElement>(null);
  const restoreFocusRef = useRef(false);

  useLayoutEffect(() => {
    if (saveCount === 0 || !restoreFocusRef.current) {
      return;
    }

    restoreFocusRef.current = false;

    const target =
      formContainerRef.current?.querySelector<HTMLButtonElement>(
        'button[type="submit"]'
      ) ?? document.querySelector<HTMLElement>("#main");

    target?.focus({ preventScroll: true });
  }, [saveCount]);

  const about =
    "Mailquilt sends its own emails through this provider, such as team invitations, password resets, and sign-up confirmations. Campaigns never use it.";

  const testDialogNode =
    mailer === null ? null : (
      <SystemMailerTestEmailDialog
        defaultTo={account?.email ?? ""}
        finalFocus={testButtonRef}
        key={testDialog.key}
        mailer={mailer}
        onExited={testDialog.handleExited}
        onOpenChange={testDialog.handleOpenChange}
        open={testDialog.open}
      />
    );

  if (mailer !== null && mailer.source === "environment") {
    return (
      <SettingsSection about={about} title={t("instanceAccountEmailsTitle")}>
        <SetByEnvironment mailer={mailer} />
        <div className="flex justify-start">
          <Button
            onClick={() => testDialog.setOpen(true)}
            ref={testButtonRef}
            type="button"
            variant="secondary"
          >
            {t("instanceSendTestEmail")}
          </Button>
        </div>
        {testDialogNode}
      </SettingsSection>
    );
  }

  return (
    <SettingsSection about={about} title={t("instanceAccountEmailsTitle")}>
      {mailer === null ? (
        <Banner
          description="Team invitations, password resets, and sign-up confirmations can’t be sent until you configure a provider."
          icon={<WarningIcon />}
          title="Account emails aren’t being sent."
          variant="alert"
        />
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-kumo-elevated px-4 py-3 ring ring-kumo-hairline">
          <p className="text-sm text-pretty text-kumo-subtle">
            Send a test email to confirm {PROVIDER_NAME[mailer.provider]} can
            deliver account emails.
          </p>
          <Button
            className="shrink-0"
            onClick={() => testDialog.setOpen(true)}
            ref={testButtonRef}
            size="sm"
            type="button"
            variant="secondary"
          >
            {t("instanceSendTestEmail")}
          </Button>
        </div>
      )}
      <div ref={formContainerRef}>
        <ConnectionForm
          busy={update.isPending}
          busyLabel={t("orgSaving")}
          chooseProvider
          connection={mailer ?? undefined}
          failureMessage={(provider) =>
            mailerFailureMessage(update.error, provider)
          }
          key={`${mailer === null ? "new" : mailer.provider}-${saveCount}`}
          named={false}
          nested
          onProviderChange={() => {
            if (!update.isPending) {
              update.reset();
            }
          }}
          onSubmit={(result) => {
            if (update.isPending) {
              return;
            }

            update.mutate(systemMailerPayloadFrom(result), {
              onSuccess: () => {
                if (
                  formContainerRef.current?.contains(document.activeElement)
                ) {
                  restoreFocusRef.current = true;
                }

                setSaveCount((count) => count + 1);
                toasts.add({ title: "Saved account-email settings" });
              },
            });
          }}
          senderDescription={(provider) => SENDER_DESCRIPTION[provider]}
          senderExample={{ email: "accounts@example.com", name: "Acme" }}
          submitLabel={
            mailer === null ? t("instanceSaveProvider") : tCommon("saveChanges")
          }
        />
      </div>
      {testDialogNode}
    </SettingsSection>
  );
};

const suspendOrganizationErrorMessage = (error: Error) =>
  matchApiError(error, {
    fallback:
      "Mailquilt couldn’t suspend this organization. Check your connection, then try again.",
    overrides: {
      InstanceAdminRequired:
        "Only the instance administrator can suspend organizations.",
      OrganizationNotFound:
        "That organization no longer exists. Refresh to see the current list.",
    },
  });

const unsuspendOrganizationErrorMessage = (error: Error) =>
  matchApiError(error, {
    fallback:
      "Mailquilt couldn’t unsuspend that organization. Check your connection, then try again.",
    overrides: {
      InstanceAdminRequired:
        "Only the instance administrator can unsuspend organizations.",
      OrganizationNotFound:
        "That organization no longer exists. Refresh to see the current list.",
    },
  });

const SuspendFormSchema = Schema.Struct({ reason: SuspensionReason });

const SuspendOrganizationDialog = ({
  finalFocus,
  onExited,
  onOpenChange,
  onSuspended,
  open,
  organization,
}: {
  readonly finalFocus: React.RefObject<HTMLElement | null>;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onExited: () => void;
  readonly onSuspended?: () => void;
  readonly organization: InstanceOrganization | null;
}) => {
  const suspend = useSuspendOrganization();
  const toasts = useConfirmationToast();
  const formId = useId();
  const reasonRef = useRef<HTMLTextAreaElement>(null);

  const form = useForm({
    defaultValues: { reason: "" },
    onSubmit: ({ value }) => {
      if (!organization || suspend.isPending) {
        return;
      }

      const { reason } = Schema.decodeSync(SuspendFormSchema)(value);

      suspend.mutate(
        { organizationId: organization.id, reason },
        {
          onSuccess: () => {
            onSuspended?.();
            toasts.add({ title: `Suspended ${organization.name}` });
            onOpenChange(false);
          },
        }
      );
    },
    validators: { onSubmit: Schema.toStandardSchemaV1(SuspendFormSchema) },
  });

  return (
    <ActionDialog
      actionLabel="Suspend organization"
      busy={suspend.isPending}
      description={
        organization
          ? `Suspending ${organization.name} immediately blocks all outbound email (campaigns, transactional messages, automations, invitations, and test sends) and disables its public signup forms, incoming webhooks, and web archive until unsuspended.`
          : ""
      }
      destructive
      finalFocus={finalFocus}
      formId={formId}
      initialFocus={reasonRef}
      onExited={onExited}
      onOpenChange={onOpenChange}
      open={open}
      title="Suspend organization"
    >
      <form
        className="flex flex-col gap-4"
        id={formId}
        noValidate
        onSubmit={(event) => submitForm(event, form)}
      >
        <form.Field name="reason">
          {(field) => (
            <FormField
              areaRef={reasonRef}
              description="Shown in the instance organizations list and recorded in the security log."
              field={field}
              label="Suspension reason"
              placeholder="High spam complaint rate"
              required
              rows={3}
            />
          )}
        </form.Field>
        {suspend.isError ? (
          <Banner
            icon={<WarningCircleIcon />}
            role="alert"
            title={suspendOrganizationErrorMessage(suspend.error)}
            variant="error"
          />
        ) : null}
      </form>
    </ActionDialog>
  );
};

const stripTrailingPeriods = (value: string) => {
  let end = value.length;

  while (end > 0 && value.charAt(end - 1) === ".") {
    end -= 1;
  }

  return value.slice(0, end);
};

const organizationSuspendedDetail = (org: InstanceOrganization) => {
  const reason = stripTrailingPeriods(
    org.suspendedReason ?? "Suspended by admin"
  );

  return `Reason: ${reason}, sending blocked`;
};

const OrganizationMetaDetail = ({
  org,
}: {
  readonly org: InstanceOrganization;
}) => {
  if (org.suspendedAt !== null) {
    return <>, {organizationSuspendedDetail(org)}</>;
  }

  if (org.trackingDomain === null) {
    return null;
  }

  return (
    <>
      , <Breakable value={org.trackingDomain} />
    </>
  );
};

const organizationActionLabel = ({
  name,
  suspended,
  unsuspending,
}: {
  readonly name: string;
  readonly suspended: boolean;
  readonly unsuspending: boolean;
}) => {
  if (!suspended) {
    return `Suspend ${name}`;
  }

  return unsuspending ? `Unsuspending ${name}` : `Unsuspend ${name}`;
};

const ORGANIZATIONS_PAGE_SIZE = 5;

type OrganizationStatusFilter = "active" | "all" | "suspended";

const ORGANIZATION_STATUS_FILTER_OPTIONS: readonly OrganizationStatusFilter[] =
  ["all", "active", "suspended"];

const ORGANIZATION_STATUS_FILTER_ITEMS: Record<
  OrganizationStatusFilter,
  string
> = {
  active: "Active",
  all: "All statuses",
  suspended: "Suspended",
};

const isOrganizationStatusFilter = (
  value: unknown
): value is OrganizationStatusFilter =>
  typeof value === "string" &&
  ORGANIZATION_STATUS_FILTER_OPTIONS.some((option) => option === value);

const InstanceOrganizationsSection = () => {
  const orgsQuery = useInstanceOrganizations();
  const unsuspend = useUnsuspendOrganization();
  const toasts = useConfirmationToast();
  const t = useT("settings");
  const unsuspendProblem = useProblemToast("instance-unsuspend-organization");
  const [search, setSearch] = useState("");

  const [statusFilter, setStatusFilter] =
    useState<OrganizationStatusFilter>("all");

  const [page, setPage] = useState(0);
  const [target, setTarget] = useState<InstanceOrganization | null>(null);
  const suspendDialog = useDialog();
  const suspendTriggerRef = useRef<HTMLElement | null>(null);
  const focusSearchWhenBelowRef = useRef<number | null>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const pagerRef = useRef<HTMLDivElement>(null);
  const pagerPressedRef = useRef(false);

  const organizations = orgsQuery.data ?? [];
  const normalizedQuery = search.trim().toLowerCase();

  const filtered = organizations.filter((org) => {
    const suspended = org.suspendedAt !== null;

    if (statusFilter === "active" && suspended) {
      return false;
    }

    if (statusFilter === "suspended" && !suspended) {
      return false;
    }

    if (normalizedQuery === "") {
      return true;
    }

    const nameMatch = org.name.toLowerCase().includes(normalizedQuery);
    const idMatch = org.id.toLowerCase().includes(normalizedQuery);

    const domainMatch =
      org.trackingDomain?.toLowerCase().includes(normalizedQuery) ?? false;

    const reasonMatch =
      org.suspendedReason?.toLowerCase().includes(normalizedQuery) ?? false;

    return nameMatch || idMatch || domainMatch || reasonMatch;
  });

  const totalPages = Math.max(
    1,
    Math.ceil(filtered.length / ORGANIZATIONS_PAGE_SIZE)
  );

  const safePage = Math.min(page, totalPages - 1);

  if (page !== safePage) {
    setPage(safePage);
  }

  const atFirstPage = safePage === 0;
  const atLastPage = safePage >= totalPages - 1;
  const pageStart = safePage * ORGANIZATIONS_PAGE_SIZE;

  const pageRows = filtered.slice(
    pageStart,
    pageStart + ORGANIZATIONS_PAGE_SIZE
  );

  const rangeStart = filtered.length === 0 ? 0 : pageStart + 1;
  const rangeEnd = pageStart + pageRows.length;

  // WARNING: reaching the first or last page disables the arrow just pressed, so move focus to the opposite enabled arrow before the browser drops it to document.body.
  useEffect(() => {
    const focused = document.activeElement;

    const lostFocus =
      focused === document.body ||
      (focused instanceof HTMLButtonElement &&
        focused.disabled &&
        pagerRef.current?.contains(focused) === true);

    if (pagerPressedRef.current && (atFirstPage || atLastPage) && lostFocus) {
      pagerRef.current
        ?.querySelector<HTMLButtonElement>("button:not(:disabled)")
        ?.focus();
    }

    pagerPressedRef.current = false;
  }, [atFirstPage, atLastPage]);

  useEffect(() => {
    if (
      focusSearchWhenBelowRef.current === null ||
      filtered.length >= focusSearchWhenBelowRef.current
    ) {
      return;
    }

    focusSearchWhenBelowRef.current = null;

    if (
      document.activeElement === null ||
      document.activeElement === document.body
    ) {
      searchInputRef.current?.focus();
    }
  }, [filtered.length]);

  const body = (() => {
    if (loadingFirstTime(orgsQuery)) {
      return (
        <div className="flex min-h-24 items-center justify-center py-6">
          <output className="sr-only">Loading organizations…</output>
          <PatchLoader />
        </div>
      );
    }

    if (failedWithoutRealData(orgsQuery) || orgsQuery.data === undefined) {
      return (
        <TableRegion label="Organizations">
          <LoadFailed
            onRetry={() => {
              void orgsQuery.refetch();
            }}
            retrying={orgsQuery.isFetching}
            title="Organizations didn’t load"
          />
        </TableRegion>
      );
    }

    if (organizations.length === 0) {
      return (
        <TableRegion label="Organizations">
          <EmptyState
            description="No organizations have been created on this install yet."
            title="No organizations"
          />
        </TableRegion>
      );
    }

    return (
      <div className="flex flex-col gap-3">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <search className="relative min-w-0 flex-1">
            <MagnifyingGlassIcon
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-kumo-subtle"
            />
            <Input
              aria-label={t("instanceOrgsSearchLabel")}
              className="w-full pr-8 pl-9 max-sm:text-lg pointer-coarse:text-lg"
              onChange={(event) => {
                setSearch(event.target.value);
                setPage(0);
              }}
              placeholder={t("instanceOrgsSearchPlaceholder")}
              ref={searchInputRef}
              type="search"
              value={search}
            />
            {search === "" ? null : (
              <button
                aria-label="Clear organization search"
                className="mq-press absolute top-1/2 right-2 flex size-6 -translate-y-1/2 cursor-pointer items-center justify-center rounded text-kumo-subtle hover:text-kumo-strong focus-visible:outline-2 focus-visible:outline-kumo-focus"
                onClick={() => {
                  setSearch("");
                  setPage(0);
                  searchInputRef.current?.focus();
                }}
                type="button"
              >
                <XIcon aria-hidden="true" className="size-3.5" />
              </button>
            )}
          </search>
          <div className="w-full shrink-0 sm:w-44">
            <LabeledSelect
              aria-label={t("instanceOrgsFilterStatusLabel")}
              className="w-full"
              items={ORGANIZATION_STATUS_FILTER_ITEMS}
              onValueChange={(next) => {
                if (isOrganizationStatusFilter(next)) {
                  setStatusFilter(next);
                  setPage(0);
                }
              }}
              value={statusFilter}
            >
              {ORGANIZATION_STATUS_FILTER_OPTIONS.map((option) => (
                <LabeledSelect.Option key={option} value={option}>
                  {ORGANIZATION_STATUS_FILTER_ITEMS[option]}
                </LabeledSelect.Option>
              ))}
            </LabeledSelect>
          </div>
        </div>
        {filtered.length === 0 ? (
          <TableRegion bordered label={t("instanceOrgsTitle")}>
            <EmptyState
              actions={
                <Button
                  onClick={() => {
                    setSearch("");
                    setStatusFilter("all");
                    setPage(0);
                    searchInputRef.current?.focus();
                  }}
                  type="button"
                  variant="secondary"
                >
                  {t("instanceOrgsClearFilters")}
                </Button>
              }
              description={t("instanceOrgsNoMatchesDescription")}
              title={t("instanceOrgsNoMatchesTitle")}
            />
          </TableRegion>
        ) : (
          <LayerCard className="overflow-hidden">
            <div className="divide-y divide-kumo-hairline">
              {pageRows.map((org) => {
                const suspended = org.suspendedAt !== null;

                const unsuspending =
                  unsuspend.isPending && unsuspend.variables === org.id;

                const actionLabel = organizationActionLabel({
                  name: org.name,
                  suspended,
                  unsuspending,
                });

                return (
                  <div
                    className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5"
                    key={org.id}
                  >
                    <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-base font-medium break-words text-kumo-strong">
                          {org.name}
                        </span>
                        {suspended ? (
                          <SquareChip tone="danger">
                            {t("instanceOrgsSuspendedChip")}
                          </SquareChip>
                        ) : null}
                      </div>
                      <span className="text-xs break-words text-kumo-subtle">
                        <span className="mq-inline-mono">{org.id}</span>
                        <OrganizationMetaDetail org={org} />
                      </span>
                    </div>
                    <BusyButton
                      aria-disabled={
                        (suspended && unsuspend.isPending && !unsuspending) ||
                        undefined
                      }
                      aria-label={actionLabel}
                      busy={suspended && unsuspending}
                      busyLabel={t("instanceOrgsUnsuspending")}
                      className="max-sm:h-9 max-sm:px-3"
                      onClick={(event) => {
                        if (suspended) {
                          if (!unsuspend.isPending) {
                            unsuspendProblem.clear();
                            focusSearchWhenBelowRef.current =
                              statusFilter === "suspended" ||
                              normalizedQuery !== ""
                                ? filtered.length
                                : null;
                            unsuspend.mutate(org.id, {
                              onError: (error) => {
                                focusSearchWhenBelowRef.current = null;
                                unsuspendProblem.show({
                                  title:
                                    unsuspendOrganizationErrorMessage(error),
                                });
                              },
                              onSuccess: () => {
                                unsuspendProblem.clear();
                                toasts.add({
                                  title: `Unsuspended ${org.name}`,
                                });
                              },
                            });
                          }

                          return;
                        }

                        suspendTriggerRef.current = event.currentTarget;
                        setTarget(org);
                        suspendDialog.setOpen(true);
                      }}
                      size="sm"
                      type="button"
                      variant={suspended ? "primary" : "secondary"}
                    >
                      {suspended
                        ? t("instanceOrgsUnsuspendAction")
                        : t("instanceOrgsSuspendAction")}
                    </BusyButton>
                  </div>
                );
              })}
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-kumo-hairline px-4 py-2.5 text-xs text-kumo-subtle">
              <span className="tabular-nums">
                {formatCount(rangeStart)}–{formatCount(rangeEnd)} of{" "}
                {formatCount(filtered.length)}{" "}
                {filtered.length === 1 ? "organization" : "organizations"}
              </span>
              {totalPages > 1 ? (
                <div className="flex items-center gap-1" ref={pagerRef}>
                  <Button
                    aria-label="Previous organizations page"
                    className="size-7 justify-center px-0"
                    disabled={atFirstPage}
                    onClick={() => {
                      pagerPressedRef.current = true;
                      setPage((current) => Math.max(0, current - 1));
                    }}
                    size="xs"
                    type="button"
                    variant="secondary"
                  >
                    <CaretLeftIcon aria-hidden="true" className="size-3.5" />
                  </Button>
                  <Button
                    aria-label="Next organizations page"
                    className="size-7 justify-center px-0"
                    disabled={atLastPage}
                    onClick={() => {
                      pagerPressedRef.current = true;
                      setPage((current) =>
                        Math.min(totalPages - 1, current + 1)
                      );
                    }}
                    size="xs"
                    type="button"
                    variant="secondary"
                  >
                    <CaretRightIcon aria-hidden="true" className="size-3.5" />
                  </Button>
                </div>
              ) : null}
            </div>
          </LayerCard>
        )}
      </div>
    );
  })();

  return (
    <SettingsSection
      about="Every organization on this install. Suspending an organization immediately blocks all outbound email (campaigns, transactional messages, automations, invitations, and test sends) and disables its public signup forms, incoming webhooks, and web archive."
      title={
        orgsQuery.data ? (
          <>
            {t("instanceOrgsTitle")}{" "}
            <span className="mq-tone">{formatCount(organizations.length)}</span>
          </>
        ) : (
          t("instanceOrgsTitle")
        )
      }
    >
      {body}
      <SuspendOrganizationDialog
        finalFocus={suspendTriggerRef}
        key={suspendDialog.key}
        onExited={() => {
          setTarget(null);
          suspendDialog.handleExited();
        }}
        onOpenChange={suspendDialog.handleOpenChange}
        onSuspended={() => {
          if (statusFilter === "active") {
            suspendTriggerRef.current = searchInputRef.current;
          }
        }}
        open={suspendDialog.open}
        organization={target}
      />
    </SettingsSection>
  );
};

const ReadinessDoneBlock = () => (
  <span
    aria-hidden="true"
    className="flex size-3.5 shrink-0 items-center justify-center rounded-quilt bg-(--mq-block-ink) text-kumo-inverse"
  >
    <CheckIcon className="size-2.5" weight="bold" />
  </span>
);

const ReadinessRow = ({
  chip,
  description,
  extra,
  icon,
  title,
}: {
  readonly chip: React.ReactNode;
  readonly description: React.ReactNode;
  readonly extra?: React.ReactNode;
  readonly icon: React.ReactNode;
  readonly title: React.ReactNode;
}) => (
  <li className="py-3.5 first:pt-0 last:border-b-0 last:pb-0">
    <div className="flex items-start justify-between gap-4">
      <div className="flex min-w-0 flex-1 items-start gap-3">
        <span className="flex h-lh w-3.5 shrink-0 items-center justify-center">
          {icon}
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium text-kumo-strong">{title}</p>
          <p className="mt-0.5 text-sm leading-5 text-pretty text-kumo-subtle">
            {description}
          </p>
        </div>
      </div>
      <div className="shrink-0 pt-0.5">{chip}</div>
    </div>
    {extra ? <div className="pl-6.5">{extra}</div> : null}
  </li>
);

const readinessMailerDetail = (mailer: SystemMailerSettings | null) => {
  if (mailer === null) {
    return null;
  }

  if (mailer.provider === "ses") {
    return `Amazon SES (${mailer.ses.region})`;
  }

  if (mailer.provider === "mailgun") {
    return (
      <>
        Mailgun ({mailer.mailgun.region.toUpperCase()},{" "}
        <Breakable value={mailer.mailgun.domain} />)
      </>
    );
  }

  if (mailer.provider === "postmark") {
    return (
      <>
        Postmark (<Breakable value={mailer.postmark.messageStream} />)
      </>
    );
  }

  if (mailer.provider === "sendgrid") {
    return "SendGrid";
  }

  if (mailer.provider === "lettermint") {
    return (
      <>
        Lettermint EU (
        <Breakable value={mailer.lettermint.transactionalRoute} />)
      </>
    );
  }

  return (
    <>
      SMTP (<Breakable value={mailer.smtp.host} />)
    </>
  );
};

const SYNC_LOCAL_TO_S3_COMMAND =
  "docker compose exec app bun apps/server/dist/main.mjs sync-local-to-s3";

const readinessImageStorageDetail = (
  imageStorage: ImageStorageBackend,
  pendingLocalStorageSync: boolean
) => {
  if (imageStorage === "s3" && pendingLocalStorageSync) {
    return (
      <>
        Enabled via S3-compatible object storage, but local files remain in{" "}
        <code className="mq-inline-mono">/var/lib/mailquilt/storage</code>. Run
        this command in your container so previously uploaded images keep
        loading (use{" "}
        <code className="mq-inline-mono">
          ./mailquilt-server sync-local-to-s3
        </code>{" "}
        on AOT images):
      </>
    );
  }

  if (imageStorage === "s3") {
    return "Enabled via S3-compatible object storage.";
  }

  if (imageStorage === "local") {
    return (
      <>
        Enabled via local disk storage. Back up the{" "}
        <code className="mq-inline-mono">storage</code> volume alongside
        Postgres, or configure <code className="mq-inline-mono">S3_*</code> to
        move to object storage.
      </>
    );
  }

  return (
    <>
      Off. Mount a volume at{" "}
      <code className="mq-inline-mono">/var/lib/mailquilt/storage</code>, set{" "}
      <code className="mq-inline-mono">STORAGE_LOCAL_DIR</code>, or configure{" "}
      <code className="mq-inline-mono">S3_*</code> to upload images directly in
      the visual editor; external image URLs still work.
    </>
  );
};

const readinessImageStorageIcon = (
  imageStorage: ImageStorageBackend,
  pendingLocalStorageSync: boolean
) => {
  if (imageStorage === "s3" && pendingLocalStorageSync) {
    return <QuiltStatusBlock tone="slot-warn" />;
  }

  if (imageStorage === "none") {
    return <QuiltStatusBlock tone="slot" />;
  }

  return <ReadinessDoneBlock />;
};

const InstanceReadinessSection = ({
  imageStorage,
  mailer,
  pendingLocalStorageSync,
}: {
  readonly imageStorage: ImageStorageBackend;
  readonly mailer: SystemMailerSettings | null;
  readonly pendingLocalStorageSync: boolean;
}) => {
  const t = useT("settings");
  const mailerDetail = readinessMailerDetail(mailer);
  const showSyncCommand = imageStorage === "s3" && pendingLocalStorageSync;

  let storageChip: React.ReactNode = (
    <SquareChip tone="strong">{t("instanceReadinessEnabled")}</SquareChip>
  );

  if (imageStorage === "s3" && pendingLocalStorageSync) {
    storageChip = (
      <SquareChip tone="warn">{t("instanceReadinessSyncNeeded")}</SquareChip>
    );
  } else if (imageStorage === "none") {
    storageChip = <SquareChip>{t("instanceReadinessOptional")}</SquareChip>;
  }

  return (
    <SettingsSection
      about={t("instanceReadinessAbout")}
      title={t("instanceReadinessTitle")}
    >
      <ul className="divide-y divide-kumo-hairline">
        <ReadinessRow
          chip={
            mailer === null ? (
              <SquareChip tone="warn">
                {t("instanceReadinessNotSet")}
              </SquareChip>
            ) : (
              <SquareChip tone="strong">
                {t("instanceReadinessReady")}
              </SquareChip>
            )
          }
          description={
            mailer === null ? (
              "Not configured. Configure a provider above for password resets, campaign pause alerts, and team invitations."
            ) : (
              <>
                Configured via {mailerDetail}. Password resets, campaign pause
                alerts, and team invitations are active.
              </>
            )
          }
          icon={
            mailer === null ? (
              <QuiltStatusBlock tone="slot-warn" />
            ) : (
              <ReadinessDoneBlock />
            )
          }
          title={t("instanceAccountEmailsTitle")}
        />
        <ReadinessRow
          chip={storageChip}
          description={readinessImageStorageDetail(
            imageStorage,
            pendingLocalStorageSync
          )}
          extra={
            showSyncCommand ? (
              <div className="mt-2 w-0 min-w-full">
                <ClipboardText
                  className="w-full"
                  labels={{ copyAction: "Copy sync command" }}
                  text={SYNC_LOCAL_TO_S3_COMMAND}
                />
              </div>
            ) : null
          }
          icon={readinessImageStorageIcon(
            imageStorage,
            pendingLocalStorageSync
          )}
          title={t("instanceReadinessTemplateUploads")}
        />
        <ReadinessRow
          chip={<SquareChip>{t("instanceReadinessReminder")}</SquareChip>}
          description={
            <>
              Store your <code className="mq-inline-mono">.env</code> alongside
              Postgres backups. Losing{" "}
              <code className="mq-inline-mono">ENCRYPTION_KEYS</code> makes
              saved provider credentials unreadable and invalidates live
              unsubscribe links.
            </>
          }
          icon={
            <InfoIcon
              aria-hidden="true"
              className="size-3.5 shrink-0 text-kumo-subtle"
            />
          }
          title={
            <>
              Back up <code className="mq-inline-mono">ENCRYPTION_KEYS</code>
            </>
          }
        />
      </ul>
    </SettingsSection>
  );
};

const telemetryErrorMessage = (error: Error) =>
  matchApiError(error, {
    fallback:
      "Mailquilt couldn’t save usage telemetry. Check your connection, then try again.",
    overrides: {
      InstanceAdminRequired:
        "Only the instance administrator can change usage telemetry.",
      TelemetryDisabledByEnvironment:
        "Environment variables on the server now disable telemetry. Reload the page to see them.",
    },
  });

const TelemetrySection = ({
  telemetry,
}: {
  telemetry: InstanceSettings["telemetry"];
}) => {
  const update = useUpdateTelemetry();
  const toasts = useConfirmationToast();
  const t = useT("settings");
  const tCommon = useT("common");
  const [pendingValue, setPendingValue] = useState<boolean | null>(null);
  const checked = pendingValue ?? telemetry.enabled;
  const switchId = useId();
  const labelId = useId();
  const descId = useId();

  const about = t("instanceTelemetryAbout");

  if (telemetry.source === "environment") {
    return (
      <SettingsSection about={about} title={t("instanceTelemetryTitle")}>
        <div className="flex flex-col gap-1.5">
          <p className="inline-flex items-center gap-2 text-base font-medium text-kumo-strong">
            <QuiltStatusBlock tone="grey" />
            <span>{tCommon("disabled")}</span>
          </p>
          <p className="text-sm leading-5 text-pretty text-kumo-subtle">
            Disabled by{" "}
            <code className="mq-inline-mono">DISABLE_TELEMETRY</code> or{" "}
            <code className="mq-inline-mono">DO_NOT_TRACK</code> environment
            variables on the server. Change them there and restart Mailquilt.
          </p>
        </div>
      </SettingsSection>
    );
  }

  return (
    <SettingsSection about={about} title={t("instanceTelemetryTitle")}>
      <div className="flex flex-col gap-4">
        <div className="flex items-start justify-between gap-6">
          <div className="flex min-w-0 flex-col gap-1">
            <label
              className="cursor-pointer text-base font-medium text-kumo-strong"
              htmlFor={switchId}
              id={labelId}
            >
              {t("instanceTelemetrySwitchLabel")}
            </label>
            <p className="text-sm leading-5 text-pretty text-kumo-subtle">
              <span id={descId}>
                No browser scripts, cookies, email addresses, domains, or
                message content.
              </span>{" "}
              <TelemetryDocsLink />
            </p>
          </div>
          <div className="shrink-0 pt-0.5">
            <Switch
              aria-describedby={descId}
              aria-labelledby={labelId}
              checked={checked}
              className="relative h-6 w-11 after:absolute after:-inset-x-2 after:-inset-y-2.5 [&>div]:w-5.5 data-[checked]:[&>div]:left-5.5"
              id={switchId}
              transitioning={update.isPending}
              onCheckedChange={(next) => {
                if (update.isPending) {
                  return;
                }

                if (update.isError) {
                  update.reset();
                }

                setPendingValue(next);
                update.mutate(next, {
                  onSettled: () => setPendingValue(null),
                  onSuccess: (_, saved) => {
                    toasts.add({
                      title: saved
                        ? "Usage telemetry turned on"
                        : "Usage telemetry turned off",
                    });
                  },
                });
              }}
            />
          </div>
        </div>
        {update.isError ? (
          <Banner
            icon={<WarningCircleIcon />}
            role="alert"
            title={telemetryErrorMessage(update.error)}
            variant="error"
          />
        ) : null}
      </div>
    </SettingsSection>
  );
};

const Settings = ({
  hosted,
  settings,
}: {
  hosted: boolean;
  settings: InstanceSettings;
}) => {
  const { state } = useLocation();
  const organizationsState = useOptionalOrganizations();
  const t = useT("settings");

  const showSelfHostedExitCard =
    !hosted &&
    organizationsState !== null &&
    organizationsState.status === "ready" &&
    organizationsState.organizations.length === 0;

  return (
    <>
      {showSelfHostedExitCard ? (
        <section
          aria-labelledby="self-hosted-ready-heading"
          className="mb-8 flex flex-col items-start gap-4 rounded-xl bg-kumo-tint px-5 py-4 sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="flex min-w-0 items-start gap-3">
            <span className="flex h-lh shrink-0 items-center">
              <span aria-hidden="true" className="mq-done-block" />
            </span>
            <div className="min-w-0">
              <h2
                className="font-display text-base font-semibold text-kumo-strong"
                id="self-hosted-ready-heading"
              >
                {t("instanceAdminReadyTitle")}
              </h2>
              <p className="mt-1 text-sm text-pretty text-(--mq-body)">
                Running solo? Head straight to Home to name your organization.
                Configure Account emails below whenever you want password
                resets, campaign pause alerts, or team invitations.
              </p>
            </div>
          </div>
          <LinkButton
            className="shrink-0 max-sm:h-11 max-sm:w-full max-sm:justify-center"
            href="/"
            variant="primary"
          >
            {t("instanceContinueToHome")}
          </LinkButton>
        </section>
      ) : null}
      {!showSelfHostedExitCard && state.justSetUp ? (
        <div className="mb-8 flex gap-3 rounded-xl bg-kumo-tint px-4 py-3.5 text-base text-(--mq-body)">
          <span aria-hidden="true" className="mq-done-block" />
          <p>
            <span className="font-semibold text-kumo-strong">
              Your admin account is ready.
            </span>{" "}
            Next, choose where account emails go out, so others can confirm
            their address. Then name your organization from{" "}
            <Link
              className="inline-flex min-h-6 items-center font-medium"
              href="/"
            >
              Home
            </Link>
            .
          </p>
        </div>
      ) : null}
      <div>
        <SignUpSection
          current={settings.signUp}
          systemMailerConfigured={settings.systemMailer !== null}
        />
        <SystemMailerSection mailer={settings.systemMailer} />
        {hosted ? null : (
          <InstanceReadinessSection
            imageStorage={settings.imageStorage}
            mailer={settings.systemMailer}
            pendingLocalStorageSync={settings.pendingLocalStorageSync}
          />
        )}
        <TelemetrySection telemetry={settings.telemetry} />
        <InstanceOrganizationsSection />
        {hosted ? <InstanceBillingAccountsSection /> : <OpenSourceSection />}
      </div>
    </>
  );
};

/**
 * Instance settings, for the instance admin: who can sign up, and the
 * server Mailquilt's own account emails go out through. Anyone else who
 * finds the page is told it isn't theirs.
 */
export const InstanceSettingsPage = () => {
  const t = useT("settings");
  const settings = useInstanceSettings();
  const instanceStatus = useInstanceStatus();

  if (
    loadingFirstTime(settings) ||
    (settings.data !== undefined && loadingFirstTime(instanceStatus))
  ) {
    return <PageAreaLoading label={t("instanceLoading")} />;
  }

  const notAdmin = isApiErrorTag(settings.error, "InstanceAdminRequired");

  if (notAdmin) {
    return (
      <PageFrame>
        <div className="mq-capped flex min-h-[55vh] flex-col items-center justify-center">
          <EmptyState
            actions={
              <LinkButton href="/" variant="secondary">
                {t("instanceGoToHome")}
              </LinkButton>
            }
            description={t("instanceNotAdminDescription")}
            headingLevel="h1"
            icon="slot"
            title={t("instancePageTitle")}
          />
        </div>
      </PageFrame>
    );
  }

  const showUpdateBanner =
    settings.data !== undefined &&
    !failedWithoutRealData(instanceStatus) &&
    instanceStatus.data?.hosted === false;

  return (
    <PageFrame>
      <div className="mq-capped">
        {showUpdateBanner ? <UpdateAvailableBanner /> : null}
        <PageHeader
          description={t("instancePageDescription")}
          title={t("instancePageTitle")}
          titleDetail={
            settings.data ? (
              <Breakable value={window.location.host} />
            ) : undefined
          }
        />
        {failedWithoutRealData(settings) ||
        settings.data === undefined ||
        failedWithoutRealData(instanceStatus) ? (
          <TableRegion label={t("instancePageTitle")}>
            <LoadFailed
              onRetry={() => {
                if (
                  failedWithoutRealData(settings) ||
                  settings.data === undefined
                ) {
                  void settings.refetch();
                }

                if (failedWithoutRealData(instanceStatus)) {
                  void instanceStatus.refetch();
                }
              }}
              retrying={settings.isFetching || instanceStatus.isFetching}
              title={t("instanceLoadFailed")}
            />
          </TableRegion>
        ) : (
          <Settings
            hosted={instanceStatus.data?.hosted === true}
            settings={settings.data}
          />
        )}
      </div>
    </PageFrame>
  );
};
