import {
  Badge,
  Banner,
  Button,
  LayerCard,
  Link,
  LinkButton,
  Radio,
  Switch,
} from "@cloudflare/kumo";
import { SignUpPolicySchema, SuspensionReason } from "@repo/domain";
import type {
  InstanceOrganization,
  InstanceSettings,
  SignUpPolicy,
  SystemMailerSettings,
} from "@repo/domain";
import { useForm } from "@tanstack/react-form";
import { useLocation } from "@tanstack/react-router";
import { Schema } from "effect";
import { useId, useLayoutEffect, useRef, useState } from "react";

import { isApiErrorTag, matchApiError } from "../api-errors.ts";
import { failedWithoutRealData, loadingFirstTime } from "../api.ts";
import { FormField } from "../forms/form-field.tsx";
import { submitForm } from "../forms/submit-form.ts";
import { WarningCircleIcon, WarningIcon } from "../icons/icons.tsx";
import { ActionDialog, useDialog } from "../layout/action-dialog.tsx";
import { Breakable } from "../layout/breakable.tsx";
import { BusyButton } from "../layout/busy-button.tsx";
import { EmptyState, LoadFailed } from "../layout/empty-state.tsx";
import { PageFrame } from "../layout/page-frame.tsx";
import { PageHeader } from "../layout/page-header.tsx";
import { PageAreaLoading } from "../layout/page-states.tsx";
import { SettingsSection } from "../layout/settings-section.tsx";
import { TableRegion } from "../layout/table-region.tsx";
import { useConfirmationToast } from "../layout/toast.tsx";
import {
  ConnectionForm,
  serverFailureMessage,
} from "../providers/connection-form.tsx";
import type { ConnectionFormResult } from "../providers/connection-form.tsx";
import { sesRegionLabel } from "../providers/ses-regions.ts";
import {
  useInstanceOrganizations,
  useInstanceSettings,
  useInstanceStatus,
  useSuspendOrganization,
  useUnsuspendOrganization,
  useUpdateSignUp,
  useUpdateSystemMailer,
  useUpdateTelemetry,
} from "./instance-api.ts";
import type { SystemMailerToSave } from "./instance-api.ts";
import { InstanceBillingAccountsSection } from "./instance-billing-accounts-section.tsx";
import { TelemetryDocsLink } from "./telemetry-docs-link.tsx";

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
  const [edited, setEdited] = useState<SignUpPolicy | null>(null);
  const chosen = edited ?? current;
  const formId = useId();

  return (
    <SettingsSection
      about="Anyone can sign in once they have an account. This decides who can make one."
      footer={
        <BusyButton
          busy={update.isPending}
          busyLabel="Saving…"
          form={formId}
          type="submit"
          variant="primary"
        >
          Save changes
        </BusyButton>
      }
      title="Who can sign up"
    >
      <form
        className="flex flex-col gap-5"
        id={formId}
        onSubmit={(event) => {
          event.preventDefault();

          if (!update.isPending) {
            update.mutate(chosen, {
              onSuccess: (_, saved) => {
                setEdited((now) => (now === saved ? null : now));
                toasts.add({ title: "Saved who can sign up" });
              },
            });
          }
        }}
      >
        <Radio.Group
          appearance="card"
          onValueChange={(value) => {
            if (update.isError) {
              update.reset();
            }

            setEdited(Schema.decodeUnknownSync(SignUpPolicySchema)(value));
          }}
          value={chosen}
        >
          <Radio.Legend className="sr-only">Who can sign up</Radio.Legend>
          <Radio.Item
            description="Only people invited by an organization owner can make an account."
            label="Invite only"
            value="invite-only"
          />
          <Radio.Item
            description={`Anyone who can open ${window.location.host} can make an account and their own organizations.`}
            label="Anyone with the address"
            value="open"
          />
        </Radio.Group>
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
  ses: "Amazon SES",
  smtp: "SMTP server",
} as const;

const SENDER_DESCRIPTION = {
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

const SetByEnvironment = ({ mailer }: { mailer: SystemMailerSettings }) => (
  <>
    <div className="rounded-lg bg-kumo-elevated px-4 py-3.5 ring ring-kumo-hairline">
      <dl className="grid grid-cols-[5.5rem_minmax(0,1fr)] gap-x-4 gap-y-2.5 text-base sm:grid-cols-[6.5rem_minmax(0,1fr)]">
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
    <p className="-mt-2 text-sm leading-5 text-pretty text-kumo-subtle">
      Set by <code className="font-mono">SYSTEM_MAILER_*</code> environment
      variables on the server. Change them there and restart Mailquilt.
    </p>
  </>
);

const mailerFailureMessage = (
  failure: Error | null,
  provider: "smtp" | "ses" | "mailgun" | "postmark" | "sendgrid"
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

const systemMailerPayloadFrom = (result: ConnectionFormResult) => {
  if (
    result.provider === "mailgun" ||
    result.provider === "postmark" ||
    result.provider === "sendgrid"
  ) {
    throw new Error(
      `${result.provider} is not supported as an account-email provider.`
    );
  }

  if (result.provider === "ses") {
    const ses = { region: result.ses.region };

    return (
      "credentials" in result && result.credentials !== undefined
        ? {
            credentials: result.credentials,
            from: result.from,
            provider: "ses",
            ses,
          }
        : { from: result.from, provider: "ses", ses }
    ) satisfies SystemMailerToSave;
  }

  return (
    result.credentials === undefined
      ? { from: result.from, provider: "smtp", smtp: result.smtp }
      : {
          credentials: result.credentials,
          from: result.from,
          provider: "smtp",
          smtp: result.smtp,
        }
  ) satisfies SystemMailerToSave;
};

const SystemMailerSection = ({
  mailer,
}: {
  mailer: SystemMailerSettings | null;
}) => {
  const update = useUpdateSystemMailer();
  const toasts = useConfirmationToast();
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
    "Mailquilt sends its own emails through this provider, such as the link that confirms a new account’s address. Campaigns never use it.";

  if (mailer?.source === "environment") {
    return (
      <SettingsSection about={about} title="Account emails">
        <SetByEnvironment mailer={mailer} />
      </SettingsSection>
    );
  }

  return (
    <SettingsSection about={about} title="Account emails">
      {mailer === null ? (
        <Banner
          description="People who sign up can’t confirm their address until you configure a provider."
          icon={<WarningIcon />}
          title="Account emails aren’t being sent."
          variant="alert"
        />
      ) : null}
      <div ref={formContainerRef}>
        <ConnectionForm
          busy={update.isPending}
          busyLabel="Saving…"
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
          senderDescription={(provider) =>
            provider === "ses"
              ? SENDER_DESCRIPTION.ses
              : SENDER_DESCRIPTION.smtp
          }
          senderExample={{ email: "accounts@example.com", name: "Acme" }}
          submitLabel={mailer === null ? "Save provider" : "Save changes"}
        />
      </div>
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
  open,
  organization,
}: {
  readonly finalFocus: React.RefObject<HTMLElement | null>;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onExited: () => void;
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
          ? `Suspending ${organization.name} immediately blocks all campaign sends until unsuspended.`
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

const organizationStatusDetail = (org: InstanceOrganization) => {
  if (org.suspendedAt !== null) {
    const reason = (org.suspendedReason ?? "Suspended by admin").replace(
      /\.+$/u,
      ""
    );

    return `Reason: ${reason} · Sending blocked`;
  }

  return org.trackingDomain;
};

const InstanceOrganizationsSection = () => {
  const orgsQuery = useInstanceOrganizations();
  const unsuspend = useUnsuspendOrganization();
  const toasts = useConfirmationToast();
  const [target, setTarget] = useState<InstanceOrganization | null>(null);
  const suspendDialog = useDialog();
  const suspendTriggerRef = useRef<HTMLElement | null>(null);

  const organizations = orgsQuery.data ?? [];

  const body = (() => {
    if (loadingFirstTime(orgsQuery)) {
      return <p className="text-sm text-kumo-subtle">Loading organizations…</p>;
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
        {unsuspend.isError ? (
          <Banner
            icon={<WarningCircleIcon />}
            role="alert"
            title={unsuspendOrganizationErrorMessage(unsuspend.error)}
            variant="error"
          />
        ) : null}
        <LayerCard className="overflow-hidden">
          <div className="divide-y divide-kumo-hairline">
            {organizations.map((org) => {
              const suspended = org.suspendedAt !== null;

              const unsuspending =
                unsuspend.isPending && unsuspend.variables === org.id;

              return (
                <div
                  className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5"
                  key={org.id}
                >
                  <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-medium break-words text-kumo-strong">
                        {org.name}
                      </span>
                      {suspended ? (
                        <Badge variant="error">Suspended</Badge>
                      ) : null}
                    </div>
                    {organizationStatusDetail(org) === null ? null : (
                      <span className="text-xs break-words text-kumo-subtle">
                        {organizationStatusDetail(org)}
                      </span>
                    )}
                  </div>
                  {suspended ? (
                    <BusyButton
                      aria-label={
                        unsuspending
                          ? `Unsuspending ${org.name}`
                          : `Unsuspend ${org.name}`
                      }
                      busy={unsuspending}
                      busyLabel="Unsuspending…"
                      className="max-sm:h-9 max-sm:px-3"
                      onClick={() => {
                        if (!unsuspend.isPending) {
                          unsuspend.mutate(org.id, {
                            onSuccess: () =>
                              toasts.add({
                                title: `Unsuspended ${org.name}`,
                              }),
                          });
                        }
                      }}
                      size="sm"
                      type="button"
                      variant="primary"
                    >
                      Unsuspend
                    </BusyButton>
                  ) : (
                    <Button
                      aria-label={`Suspend ${org.name}`}
                      className="max-sm:h-9 max-sm:px-3"
                      onClick={(event) => {
                        suspendTriggerRef.current = event.currentTarget;
                        setTarget(org);
                        suspendDialog.setOpen(true);
                      }}
                      size="sm"
                      type="button"
                      variant="secondary"
                    >
                      Suspend
                    </Button>
                  )}
                </div>
              );
            })}
          </div>
        </LayerCard>
      </div>
    );
  })();

  return (
    <SettingsSection
      about="Every organization on this install. Suspending an organization immediately blocks its campaign sends."
      title={`Organizations${orgsQuery.data ? ` (${organizations.length})` : ""}`}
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
        open={suspendDialog.open}
        organization={target}
      />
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
  const [pendingValue, setPendingValue] = useState<boolean | null>(null);
  const checked = pendingValue ?? telemetry.enabled;
  const switchId = useId();
  const labelId = useId();
  const descId = useId();

  const about =
    "Anonymous server-side counts, feature usage, and provider types help prioritize what Mailquilt builds next.";

  if (telemetry.source === "environment") {
    return (
      <SettingsSection about={about} title="Usage telemetry">
        <div className="rounded-lg bg-kumo-elevated px-4 py-3.5 ring ring-kumo-hairline">
          <dl className="grid grid-cols-[5.5rem_minmax(0,1fr)] gap-x-4 gap-y-2.5 text-base sm:grid-cols-[6.5rem_minmax(0,1fr)]">
            <Setting label="Status">Disabled</Setting>
          </dl>
        </div>
        <p className="-mt-2 text-sm leading-5 text-pretty text-kumo-subtle">
          Disabled by <code className="mq-inline-mono">DISABLE_TELEMETRY</code>{" "}
          or <code className="mq-inline-mono">DO_NOT_TRACK</code> environment
          variables on the server. Change them there and restart Mailquilt.
        </p>
      </SettingsSection>
    );
  }

  return (
    <SettingsSection about={about} title="Usage telemetry">
      <div className="flex flex-col gap-4">
        <div className="flex items-start justify-between gap-6">
          <div className="flex min-w-0 flex-col gap-1">
            <label
              className="cursor-pointer text-base font-medium text-kumo-strong"
              htmlFor={switchId}
              id={labelId}
            >
              Send anonymous usage telemetry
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
              aria-busy={update.isPending}
              aria-describedby={descId}
              aria-labelledby={labelId}
              checked={checked}
              className="relative after:absolute after:-inset-x-2 after:-inset-y-2.5"
              id={switchId}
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

  return (
    <>
      {state.justSetUp ? (
        <div className="mb-8 flex gap-3 rounded-xl bg-kumo-tint px-4 py-3.5 text-base text-(--mq-body)">
          <span aria-hidden="true" className="mq-done-block" />
          <p>
            <span className="font-semibold text-kumo-strong">
              Your admin account is ready.
            </span>{" "}
            Next, choose where account emails go out, so others can confirm
            their address. Then name your organization from{" "}
            <Link className="font-medium" href="/">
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
        <TelemetrySection telemetry={settings.telemetry} />
        <InstanceOrganizationsSection />
        {hosted ? <InstanceBillingAccountsSection /> : null}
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
  const settings = useInstanceSettings();
  const instanceStatus = useInstanceStatus();

  if (
    loadingFirstTime(settings) ||
    (settings.data !== undefined && loadingFirstTime(instanceStatus))
  ) {
    return <PageAreaLoading label="Loading instance settings" />;
  }

  const notAdmin = isApiErrorTag(settings.error, "InstanceAdminRequired");

  if (notAdmin) {
    return (
      <PageFrame>
        <div className="mq-capped flex min-h-[55vh] flex-col items-center justify-center">
          <EmptyState
            actions={
              <LinkButton href="/" variant="secondary">
                Go to Home
              </LinkButton>
            }
            description="Only the person who runs this Mailquilt can see or change its settings."
            headingLevel="h1"
            icon="slot"
            title="Instance settings"
          />
        </div>
      </PageFrame>
    );
  }

  return (
    <PageFrame>
      <div className="mq-capped">
        <PageHeader
          description="These apply to everyone on this Mailquilt. Only you can see them, as its admin."
          title="Instance settings"
          titleDetail={
            settings.data ? (
              <Breakable value={window.location.host} />
            ) : undefined
          }
        />
        {failedWithoutRealData(settings) ||
        settings.data === undefined ||
        failedWithoutRealData(instanceStatus) ? (
          <TableRegion label="Instance settings">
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
              title="Instance settings didn’t load"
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
