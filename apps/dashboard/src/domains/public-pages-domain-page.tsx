import { Banner, Button, Input } from "@cloudflare/kumo";
import { DnsLookupFailed, hasRole, PublicPagesDomainName } from "@repo/domain";
import type { Organization } from "@repo/domain";
import { useForm, useStore } from "@tanstack/react-form";
import type { AnyFieldApi } from "@tanstack/react-form";
import { DateTime, Schema } from "effect";
import { useCallback, useEffect, useId, useRef, useState } from "react";

import { matchApiError, rateLimitedMessage } from "../api-errors.ts";
import {
  failedWithoutRealData,
  isTerminalClientError,
  loadingFirstTime,
} from "../api.ts";
import {
  QuiltStatusBlock,
  StepBlock,
  StepSeam,
} from "../brand/quilt-block.tsx";
import type { StepState } from "../brand/quilt-block.tsx";
import { useFieldError } from "../forms/field-error.tsx";
import { submitForm } from "../forms/submit-form.ts";
import { useT } from "../i18n/i18n-context.tsx";
import { CheckIcon } from "../icons/icons.tsx";
import { useInstanceStatus } from "../instance/instance-api.ts";
import { ActionDialog, useDialog } from "../layout/action-dialog.tsx";
import { Breakable } from "../layout/breakable.tsx";
import { BusyButton } from "../layout/busy-button.tsx";
import { LoadFailed } from "../layout/empty-state.tsx";
import { PageFrame } from "../layout/page-frame.tsx";
import { PageHeader } from "../layout/page-header.tsx";
import { PageAreaLoading } from "../layout/page-states.tsx";
import { TableRegion } from "../layout/table-region.tsx";
import { useConfirmationToast } from "../layout/toast.tsx";
import {
  useRemovePublicPagesDomain,
  useUpdatePublicPagesDomain,
  useVerifyPublicPagesDomain,
} from "../organizations/organizations.tsx";
import { verifiedHttpsCopy } from "../organizations/tracking-domain-copy.ts";
import { checkedWhen } from "./dns-records.ts";
import { CopyValue, MarkBlock } from "./domain-status.tsx";
import { PublicPagesDomainCloudflareDialog } from "./public-pages-domain-cloudflare-dialog.tsx";
import {
  allowsCloudflareTokenAction,
  dnsHostMeta,
  formatRecordNameForHost,
} from "./registrar-format.ts";

const CHECK_AGAIN_MS = 60_000;
const NOW_EVERY_MS = 30_000;

const PublicPagesDomainFormSchema = Schema.Struct({
  publicPagesDomain: PublicPagesDomainName,
});

const STEP_NOTE: Record<StepState, string> = {
  done: ", done: ",
  later: ": ",
  next: ", next: ",
  waiting: ", missing: ",
};

const PUBLIC_PAGE_PATH_EXAMPLES = [
  "/subscribe/weekly",
  "/preferences",
  "/unsubscribe",
  "/confirm",
  "/reconfirm",
  "/archive/dispatch",
] as const;

const useNow = () => {
  const [now, setNow] = useState(() => DateTime.nowUnsafe());

  useEffect(() => {
    const timer = setInterval(() => setNow(DateTime.nowUnsafe()), NOW_EVERY_MS);

    return () => clearInterval(timer);
  }, []);

  return now;
};

const saveErrorMessage = (error: Error, action: "remove" | "save") =>
  matchApiError(error, {
    fallback:
      action === "remove"
        ? "Mailquilt couldn’t remove the public pages domain. Check your connection, then try again."
        : "Mailquilt couldn’t save the public pages domain. Check your connection, then try again.",
    overrides: {
      InsufficientRole:
        "Only an organization owner or admin can change the public pages domain.",
      PublicPagesDomainMatchesTrackingDomain:
        "Public pages domain must be different from your tracking domain. Choose a separate subdomain.",
      PublicPagesDomainUnavailable:
        "That domain isn’t available. It may be reserved or already used by another organization.",
      RateLimited: (failure) => rateLimitedMessage(failure),
    },
  });

const verifyErrorMessage = (error: Error) => {
  if (error instanceof DnsLookupFailed) {
    return error.detail;
  }

  return matchApiError(error, {
    fallback:
      "Mailquilt couldn’t check DNS right now. Check your connection, then try again.",
    overrides: {
      InsufficientRole:
        "Only an organization owner or admin can verify the public pages domain.",
      PublicPagesDomainRequired:
        "Save a public pages domain first, then verify DNS.",
      RateLimited: (failure) => rateLimitedMessage(failure),
    },
  });
};

const statusMetaFor = ({
  domain,
  verified,
}: {
  readonly domain: string | null;
  readonly verified: boolean;
}) => {
  if (domain === null) {
    return {
      labelKey: "publicPagesDomainStatusNotConfigured" as const,
      tone: "slot" as const,
    };
  }

  if (verified) {
    return {
      labelKey: "publicPagesDomainStatusVerified" as const,
      tone: "ink" as const,
    };
  }

  return {
    labelKey: "publicPagesDomainStatusPending" as const,
    tone: "accent" as const,
  };
};

const PublicPagesHeaderDescription = ({
  domain,
  verified,
}: {
  readonly domain: string | null;
  readonly verified: boolean;
}) => {
  const t = useT("settings");
  const status = statusMetaFor({ domain, verified });

  return (
    <span className="flex flex-col gap-2">
      <span>{t("publicPagesDomainDescription")}</span>
      <span className="inline-flex items-center gap-2 text-sm text-kumo-default">
        <QuiltStatusBlock tone={status.tone} />
        <span className="font-medium text-kumo-strong">
          {t(status.labelKey)}
        </span>
      </span>
    </span>
  );
};

const StepItem = ({
  children,
  headingRef,
  last = false,
  mutedTitle = false,
  number,
  state,
  title,
}: {
  readonly children: React.ReactNode;
  readonly headingRef?: React.RefObject<HTMLHeadingElement | null>;
  readonly last?: boolean;
  readonly mutedTitle?: boolean;
  readonly number: number;
  readonly state: StepState;
  readonly title: string;
}) => (
  <li
    aria-current={state === "next" ? "step" : undefined}
    className={`relative grid grid-cols-[2.5rem_minmax(0,1fr)] gap-x-5 max-sm:grid-cols-1 max-sm:gap-y-3 ${last ? "" : "pb-10 max-sm:pb-8"}`}
  >
    {last ? null : (
      <span className="contents max-sm:hidden">
        <StepSeam done={state === "done"} />
      </span>
    )}
    <span className="contents max-sm:hidden">
      <StepBlock number={number} state={state} />
    </span>
    <div className="flex min-w-0 flex-col gap-3.5 pt-1 max-sm:pt-0">
      <div className="flex items-start gap-3">
        <span className="hidden max-sm:flex max-sm:h-lh max-sm:shrink-0 max-sm:items-center">
          <StepBlock number={number} state={state} />
        </span>
        <h2
          className={`font-display text-display-sm font-semibold ${mutedTitle ? "text-kumo-subtle" : "text-kumo-strong"}`}
          ref={headingRef}
          tabIndex={-1}
        >
          <span className="sr-only">
            Step {number}
            {STEP_NOTE[state]}
          </span>
          {title}
        </h2>
      </div>
      {children}
    </div>
  </li>
);

const DomainInputField = ({
  actionLabel,
  busy,
  cancelLabel,
  description,
  field,
  formId,
  inputRef,
  onCancel,
}: {
  readonly actionLabel: string;
  readonly busy: boolean;
  readonly cancelLabel?: string;
  readonly description: React.ReactNode;
  readonly field: AnyFieldApi;
  readonly formId: string;
  readonly inputRef: React.RefObject<HTMLInputElement | null>;
  readonly onCancel?: () => void;
}) => {
  const inputId = useId();
  const labelId = `${inputId}-label`;
  const helperId = `${inputId}-helper`;
  const errorId = `${inputId}-error`;
  const { message, submissions } = useFieldError(field);
  const invalid = message !== undefined;
  const t = useT("settings");

  return (
    <div className="flex w-full max-w-lg flex-col gap-1.5">
      <label
        className="text-base font-medium text-kumo-default"
        htmlFor={inputId}
        id={labelId}
      >
        {t("publicPagesDomainFieldLabel")}
      </label>
      <div className="grid grid-cols-1 gap-x-2 gap-y-2 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
        <Input
          aria-describedby={invalid ? errorId : helperId}
          aria-invalid={invalid}
          aria-labelledby={labelId}
          autoCapitalize="none"
          autoComplete="off"
          className="w-full min-w-0 font-mono max-sm:h-11 max-sm:text-lg pointer-coarse:h-11 pointer-coarse:text-lg"
          disabled={busy}
          id={inputId}
          name={field.name}
          onChange={(event) => field.handleChange(event.target.value)}
          placeholder="pages.yourdomain.com"
          ref={inputRef}
          size="base"
          spellCheck={false}
          value={String(field.state.value)}
          variant={invalid ? "error" : "default"}
        />
        {onCancel === undefined || cancelLabel === undefined ? (
          <BusyButton
            busy={busy}
            busyLabel={t("orgSaving")}
            className="shrink-0 max-sm:order-3 max-sm:mt-1 max-sm:h-11 max-sm:w-full max-sm:justify-center pointer-coarse:h-11"
            form={formId}
            type="submit"
            variant="primary"
          >
            {actionLabel}
          </BusyButton>
        ) : null}
        {invalid ? (
          <p
            className="text-sm text-kumo-danger sm:col-span-2"
            id={errorId}
            key={submissions}
            role="alert"
          >
            {message}
          </p>
        ) : (
          <p className="text-sm text-kumo-subtle sm:col-span-2" id={helperId}>
            {description}
          </p>
        )}
      </div>
      {onCancel === undefined || cancelLabel === undefined ? null : (
        <div className="mt-2 flex flex-wrap items-center gap-2 max-sm:flex-col-reverse max-sm:items-stretch">
          <Button
            className="max-sm:h-11 max-sm:w-full max-sm:justify-center"
            disabled={busy}
            onClick={onCancel}
            type="button"
            variant="secondary"
          >
            {cancelLabel}
          </Button>
          <BusyButton
            busy={busy}
            busyLabel={t("orgSaving")}
            className="max-sm:h-11 max-sm:w-full max-sm:justify-center"
            form={formId}
            type="submit"
            variant="primary"
          >
            {actionLabel}
          </BusyButton>
        </div>
      )}
    </div>
  );
};

const PublicPagesPreviewStrip = ({ domain }: { readonly domain: string }) => {
  const t = useT("settings");

  const previewHost =
    domain.trim() === "" ? "pages.yourdomain.com" : domain.trim().toLowerCase();

  return (
    <div className="flex min-w-0 flex-col gap-2 rounded-xl bg-kumo-elevated px-4 py-3 ring ring-kumo-hairline">
      <p className="text-xs font-medium text-kumo-subtle">
        {t("publicPagesDomainPreviewHeading")}
      </p>
      <ul className="flex flex-col gap-1 text-sm text-kumo-default">
        {PUBLIC_PAGE_PATH_EXAMPLES.map((examplePath) => (
          <li className="min-w-0" key={examplePath}>
            <span className="mq-inline-mono text-kumo-strong">
              <Breakable value={`https://${previewHost}${examplePath}`} />
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
};

const DomainEntryForm = ({
  actionLabel,
  busy,
  cancelLabel,
  cnameTarget,
  defaultValue,
  error,
  inputRef,
  onCancel,
  onClearError,
  onSubmit,
  trackingDomain,
  wasVerified,
}: {
  readonly actionLabel: string;
  readonly busy: boolean;
  readonly cancelLabel?: string;
  readonly cnameTarget: string | null;
  readonly defaultValue: string;
  readonly error: Error | null;
  readonly inputRef: React.RefObject<HTMLInputElement | null>;
  readonly onCancel?: () => void;
  readonly onClearError: () => void;
  readonly onSubmit: (domain: string) => void;
  readonly trackingDomain: string | null;
  readonly wasVerified: boolean;
}) => {
  const formId = useId();

  const form = useForm({
    defaultValues: { publicPagesDomain: defaultValue },
    onSubmit: ({ value }) => {
      if (busy) {
        return;
      }

      const { publicPagesDomain } = Schema.decodeSync(
        PublicPagesDomainFormSchema
      )(value);

      onSubmit(publicPagesDomain);
    },
    validators: {
      onSubmit: Schema.toStandardSchemaV1(PublicPagesDomainFormSchema),
    },
  });

  const typed = useStore(form.store, (state) => state.values.publicPagesDomain);

  let fieldDescription: React.ReactNode =
    trackingDomain === null
      ? "Use a dedicated subdomain like pages.yourdomain.com. Do not reuse your root domain or a hostname already serving a website."
      : `Use a dedicated subdomain distinct from your tracking domain (${trackingDomain}).`;

  if (wasVerified && cnameTarget !== null) {
    fieldDescription = (
      <span>
        Point the new subdomain to{" "}
        <span className="mq-inline-mono">
          <Breakable value={cnameTarget} />
        </span>{" "}
        after saving.
      </span>
    );
  }

  return (
    <div className="flex flex-col gap-5">
      {wasVerified ? (
        <Banner
          description={
            <span>
              Switching away from{" "}
              <span className="mq-inline-mono">
                <Breakable value={defaultValue} />
              </span>{" "}
              resets verification. New links fall back to Mailquilt’s default
              public pages URL until the new subdomain verifies.
            </span>
          }
          title="Changing this domain resets verification"
          variant="alert"
        />
      ) : null}

      <form
        className="flex flex-col gap-4"
        id={formId}
        noValidate
        onSubmit={(event) => submitForm(event, form)}
      >
        <form.Field
          listeners={{
            onChange: () => {
              onClearError();
            },
          }}
          name="publicPagesDomain"
        >
          {(field) => (
            <DomainInputField
              actionLabel={actionLabel}
              busy={busy}
              cancelLabel={cancelLabel}
              description={fieldDescription}
              field={field}
              formId={formId}
              inputRef={inputRef}
              onCancel={onCancel}
            />
          )}
        </form.Field>

        {error === null ? null : (
          <Banner
            role="alert"
            title={saveErrorMessage(error, "save")}
            variant="error"
          />
        )}
      </form>

      <PublicPagesPreviewStrip domain={typed} />
    </div>
  );
};

const CnameRecordTable = ({
  cnameTarget,
  firstCheckRunning,
  lastCheck,
  publicPagesDomain,
  showFullName,
}: {
  readonly cnameTarget: string | null;
  readonly firstCheckRunning: boolean;
  readonly lastCheck: Organization["publicPagesDomainLastCheck"];
  readonly publicPagesDomain: string;
  readonly showFullName: boolean;
}) => {
  const showWrongTargetBanner = lastCheck?.problem === "wrong-target";

  const showCloudflareProxyHint =
    !firstCheckRunning &&
    lastCheck?.problem === "missing" &&
    lastCheck.dnsHost === "cloudflare";

  const recordName = formatRecordNameForHost(
    publicPagesDomain,
    lastCheck?.dnsZoneApex,
    lastCheck?.dnsHost,
    showFullName
  );

  return (
    <div className="flex min-w-0 flex-col gap-3.5 rounded-xl bg-kumo-base px-4 py-3.5 ring ring-kumo-hairline max-sm:px-3.5 max-sm:py-3">
      {showWrongTargetBanner ? null : (
        <div className="flex flex-col gap-1.5">
          <p className="flex items-start gap-2 text-sm text-pretty text-kumo-default">
            <span className="flex h-lh items-center">
              <MarkBlock mark="pending" />
            </span>
            <span>
              {firstCheckRunning
                ? "Checking DNS records…"
                : "Waiting for CNAME record. Not found yet."}
            </span>
          </p>
          {showCloudflareProxyHint ? (
            <p className="pl-5 text-xs text-pretty text-kumo-subtle">
              Using Cloudflare? Set proxy status to{" "}
              <strong className="font-medium text-kumo-default">
                DNS only (grey cloud)
              </strong>{" "}
              so Mailquilt can verify the CNAME and provision HTTPS.
            </p>
          ) : null}
        </div>
      )}
      <dl className="grid grid-cols-[5.5rem_minmax(0,1fr)] items-center gap-x-4 gap-y-3 text-sm max-sm:grid-cols-[minmax(0,1fr)] max-sm:gap-y-1 max-sm:[&_dd]:mb-2.5 max-sm:[&_dd:last-child]:mb-0">
        <dt className="text-kumo-subtle">Type</dt>
        <dd className="font-medium text-kumo-strong">CNAME</dd>
        <dt className="text-kumo-subtle">Name</dt>
        <dd className="min-w-0">
          <CopyValue label="CNAME name" text={recordName} />
        </dd>
        <dt className="text-kumo-subtle">Target</dt>
        <dd className="min-w-0">
          {cnameTarget === null ? (
            <span className="text-sm text-kumo-subtle">
              Unavailable right now. Run Verify DNS or contact your instance
              administrator.
            </span>
          ) : (
            <CopyValue label="CNAME target" text={cnameTarget} />
          )}
        </dd>
        <dt className="text-kumo-subtle">Proxy status</dt>
        <dd className="text-kumo-strong">DNS only</dd>
      </dl>
    </div>
  );
};

const usePublicPagesDomainPolling = ({
  canManage,
  checking,
  checkNow,
  editing,
  error,
  publicPagesDomain,
  unchecked,
  verified,
}: {
  readonly canManage: boolean;
  readonly checking: boolean;
  readonly checkNow: () => void;
  readonly editing: boolean;
  readonly error: Error | null;
  readonly publicPagesDomain: string | null;
  readonly unchecked: boolean;
  readonly verified: boolean;
}) => {
  const checkingRef = useRef(checking);
  const initialCheckedFor = useRef<string | null>(null);

  useEffect(() => {
    checkingRef.current = checking;
  }, [checking]);

  const stopPolling = error !== null && isTerminalClientError(error);

  useEffect(() => {
    if (!canManage || publicPagesDomain === null || !unchecked || editing) {
      return;
    }

    if (
      initialCheckedFor.current === publicPagesDomain ||
      checkingRef.current
    ) {
      return;
    }

    initialCheckedFor.current = publicPagesDomain;
    checkNow();
  }, [canManage, checkNow, editing, publicPagesDomain, unchecked]);

  useEffect(() => {
    if (publicPagesDomain === null || !unchecked || editing) {
      initialCheckedFor.current = null;
    }
  }, [editing, publicPagesDomain, unchecked]);

  useEffect(() => {
    if (
      !canManage ||
      publicPagesDomain === null ||
      verified ||
      editing ||
      stopPolling
    ) {
      return;
    }

    const timer = setInterval(() => {
      if (document.visibilityState === "visible" && !checkingRef.current) {
        checkNow();
      }
    }, CHECK_AGAIN_MS);

    return () => clearInterval(timer);
  }, [canManage, checkNow, editing, publicPagesDomain, stopPolling, verified]);
};

const MemberPublicPagesDomainView = ({
  cnameTarget,
  hosted,
  lastCheck,
  now,
  publicPagesDomain,
  verified,
}: {
  readonly cnameTarget: string | null;
  readonly hosted: boolean;
  readonly lastCheck: Organization["publicPagesDomainLastCheck"];
  readonly now: DateTime.Utc;
  readonly publicPagesDomain: string | null;
  readonly verified: boolean;
}) => {
  const t = useT("settings");

  if (publicPagesDomain === null) {
    return (
      <div className="mt-6 rounded-xl bg-kumo-base px-5 py-4 ring ring-kumo-hairline">
        <p className="text-sm font-medium text-kumo-strong">
          {t("publicPagesDomainMemberEmpty")}
        </p>
        <p className="mt-1 text-sm text-pretty text-kumo-subtle">
          {t("publicPagesDomainMemberReadOnly")}
        </p>
      </div>
    );
  }

  return (
    <div className="mt-6 flex flex-col gap-5">
      <div className="flex flex-col gap-3 rounded-xl bg-kumo-base px-5 py-4 ring ring-kumo-hairline">
        <div className="flex flex-wrap items-center gap-2.5">
          <h2 className="min-w-0 text-base font-medium text-kumo-strong">
            <span className="mq-inline-mono">
              <Breakable value={publicPagesDomain} />
            </span>
          </h2>
          <span className="inline-flex items-center gap-1.5 text-sm font-medium text-kumo-strong">
            <QuiltStatusBlock tone={verified ? "ink" : "accent"} />
            <span>
              {verified
                ? t("publicPagesDomainStatusVerified")
                : t("publicPagesDomainStatusPending")}
            </span>
          </span>
        </div>

        <p className="text-sm text-kumo-default">
          {verified
            ? verifiedHttpsCopy(hosted)
            : "Public pages continue serving on Mailquilt’s default URL until DNS verification succeeds."}
        </p>

        {cnameTarget === null ? null : (
          <p className="text-sm text-kumo-subtle">
            Expected CNAME target:{" "}
            <span className="mq-inline-mono">
              <Breakable value={cnameTarget} />
            </span>
            {lastCheck === null
              ? ""
              : `. Checked ${checkedWhen(lastCheck.checkedAt, now)}.`}
          </p>
        )}

        <p className="border-t border-kumo-hairline pt-3 text-sm text-kumo-subtle">
          {t("publicPagesDomainMemberReadOnly")}
        </p>
      </div>

      {verified ? <PublicPagesPreviewStrip domain={publicPagesDomain} /> : null}
    </div>
  );
};

const VerifiedPublicPagesDomainSection = ({
  cnameTarget,
  hosted,
  lastCheck,
  now,
  onChangeDomain,
  onOpenRemove,
  onVerify,
  publicPagesDomain,
  removeButtonRef,
  verifyError,
  verifying,
}: {
  readonly cnameTarget: string | null;
  readonly hosted: boolean;
  readonly lastCheck: Organization["publicPagesDomainLastCheck"];
  readonly now: DateTime.Utc;
  readonly onChangeDomain: () => void;
  readonly onOpenRemove: () => void;
  readonly onVerify: () => void;
  readonly publicPagesDomain: string;
  readonly removeButtonRef: React.RefObject<HTMLButtonElement | null>;
  readonly verifyError: Error | null;
  readonly verifying: boolean;
}) => {
  const t = useT("settings");

  return (
    <div className="mt-6 flex flex-col gap-5">
      <div className="flex flex-col gap-4 rounded-xl bg-kumo-base px-5 py-4 ring ring-kumo-hairline">
        <div className="flex flex-wrap items-center gap-2.5">
          <h2 className="min-w-0 text-base font-medium text-kumo-strong">
            <span className="mq-inline-mono">
              <Breakable value={publicPagesDomain} />
            </span>
          </h2>
          <span className="inline-flex items-center gap-1.5 text-sm font-medium text-kumo-strong">
            <span
              aria-hidden="true"
              className="flex size-4 items-center justify-center rounded-quilt bg-(--mq-block-ink) text-kumo-inverse"
            >
              <CheckIcon className="size-3" weight="bold" />
            </span>
            <span>{t("publicPagesDomainStatusVerified")}</span>
          </span>
        </div>

        <div className="flex flex-col gap-1.5">
          <p className="flex items-start gap-2 text-sm text-kumo-default">
            <span className="flex h-lh shrink-0 items-center">
              <QuiltStatusBlock tone="ink" />
            </span>
            <span className="min-w-0">{verifiedHttpsCopy(hosted)}</span>
          </p>
          {cnameTarget === null && lastCheck === null ? null : (
            <p className="text-sm text-kumo-subtle">
              {cnameTarget === null ? null : (
                <>
                  CNAME points to{" "}
                  <span className="mq-inline-mono">
                    <Breakable value={cnameTarget} />
                  </span>
                  .
                </>
              )}
              {lastCheck === null
                ? null
                : ` Checked ${checkedWhen(lastCheck.checkedAt, now)}.`}
            </p>
          )}
        </div>

        {verifyError === null ? null : (
          <Banner
            description={verifyErrorMessage(verifyError)}
            role="alert"
            title="DNS check failed"
            variant="error"
          />
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-kumo-hairline pt-4 max-sm:flex-col max-sm:items-stretch">
          <div className="flex flex-wrap items-center gap-2 max-sm:flex-col max-sm:items-stretch">
            <BusyButton
              busy={verifying}
              busyLabel={t("publicPagesDomainVerifying")}
              className="max-sm:h-11 max-sm:w-full max-sm:justify-center"
              onClick={onVerify}
              type="button"
              variant="secondary"
            >
              {t("publicPagesDomainVerifyAction")}
            </BusyButton>
            <Button
              className="max-sm:h-11 max-sm:w-full max-sm:justify-center"
              onClick={onChangeDomain}
              type="button"
              variant="secondary"
            >
              {t("publicPagesDomainChangeDomainAction")}
            </Button>
          </div>
          <Button
            className="max-sm:h-11 max-sm:w-full max-sm:justify-center"
            onClick={onOpenRemove}
            ref={removeButtonRef}
            type="button"
            variant="ghost"
          >
            {t("publicPagesDomainRemoveAction")}
          </Button>
        </div>
      </div>

      <PublicPagesPreviewStrip domain={publicPagesDomain} />
    </div>
  );
};

const PublicPagesDnsStepContent = ({
  cloudflareButtonRef,
  cnameTarget,
  firstCheckRunning,
  lastCheck,
  now,
  onOpenCloudflare,
  onToggleFullName,
  onVerify,
  publicPagesDomain,
  showCloudflareButton,
  showFullName,
  verifyError,
  verifying,
}: {
  readonly cloudflareButtonRef: React.RefObject<HTMLButtonElement | null>;
  readonly cnameTarget: string | null;
  readonly firstCheckRunning: boolean;
  readonly lastCheck: Organization["publicPagesDomainLastCheck"];
  readonly now: DateTime.Utc;
  readonly onOpenCloudflare: () => void;
  readonly onToggleFullName: () => void;
  readonly onVerify: () => void;
  readonly publicPagesDomain: string;
  readonly showCloudflareButton: boolean;
  readonly showFullName: boolean;
  readonly verifyError: Error | null;
  readonly verifying: boolean;
}) => {
  const t = useT("settings");

  const hostInfo =
    lastCheck?.dnsHost === undefined ? null : dnsHostMeta(lastCheck.dnsHost);

  const providerLabel =
    hostInfo !== null && lastCheck?.dnsHost !== "unknown"
      ? hostInfo.label
      : "your DNS provider";

  const hasZoneApex =
    lastCheck?.dnsZoneApex !== null && lastCheck?.dnsZoneApex !== undefined;

  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-pretty text-kumo-default">
        Add this CNAME record at {providerLabel}. Until verified, recipient
        links continue using Mailquilt’s default public pages URL.
      </p>

      {lastCheck?.problem === "wrong-target" ? (
        <Banner
          description={
            <span>
              Found CNAME pointing to{" "}
              <span className="mq-inline-mono">
                <Breakable value={lastCheck.foundTargets.join(", ")} />
              </span>
              . Update it to{" "}
              <span className="mq-inline-mono">
                <Breakable value={lastCheck.cnameTarget} />
              </span>
              .
            </span>
          }
          role="alert"
          title="CNAME points to the wrong target"
          variant="alert"
        />
      ) : null}

      <CnameRecordTable
        cnameTarget={cnameTarget}
        firstCheckRunning={firstCheckRunning}
        lastCheck={lastCheck}
        publicPagesDomain={publicPagesDomain}
        showFullName={showFullName}
      />

      {hasZoneApex ? (
        <div>
          <Button
            onClick={onToggleFullName}
            size="sm"
            type="button"
            variant="ghost"
          >
            {showFullName
              ? t("publicPagesDomainShowHostOnly")
              : t("publicPagesDomainShowFullHostname")}
          </Button>
        </div>
      ) : null}

      {verifyError === null ? null : (
        <Banner
          description={verifyErrorMessage(verifyError)}
          role="alert"
          title="DNS check failed"
          variant="error"
        />
      )}

      <div className="flex flex-wrap items-center gap-2 max-sm:flex-col max-sm:items-stretch">
        <BusyButton
          busy={verifying}
          busyLabel={t("publicPagesDomainVerifying")}
          className="max-sm:h-11 max-sm:w-full max-sm:justify-center"
          onClick={onVerify}
          type="button"
          variant="primary"
        >
          {t("publicPagesDomainVerifyAction")}
        </BusyButton>
        {showCloudflareButton ? (
          <Button
            className="max-sm:h-11 max-sm:w-full max-sm:justify-center"
            onClick={onOpenCloudflare}
            ref={cloudflareButtonRef}
            type="button"
            variant="secondary"
          >
            {t("publicPagesDomainAddCloudflare")}
          </Button>
        ) : null}
      </div>

      {lastCheck === null ? null : (
        <p className="text-xs text-kumo-subtle">
          Checked {checkedWhen(lastCheck.checkedAt, now)}. Checks again every
          minute while this page is open.
        </p>
      )}
    </div>
  );
};

const PublicPagesSetupSteps = ({
  cloudflareButtonRef,
  cnameTarget,
  editing,
  inputRef,
  lastCheck,
  now,
  onCancelEdit,
  onClearSaveError,
  onEdit,
  onOpenCloudflare,
  onOpenRemove,
  onSave,
  onToggleFullName,
  onVerify,
  publicPagesDomain,
  removeButtonRef,
  saveError,
  saving,
  showFullName,
  trackingDomain,
  unchecked,
  verified,
  verifyError,
  verifying,
}: {
  readonly cloudflareButtonRef: React.RefObject<HTMLButtonElement | null>;
  readonly cnameTarget: string | null;
  readonly editing: boolean;
  readonly inputRef: React.RefObject<HTMLInputElement | null>;
  readonly lastCheck: Organization["publicPagesDomainLastCheck"];
  readonly now: DateTime.Utc;
  readonly onCancelEdit: () => void;
  readonly onClearSaveError: () => void;
  readonly onEdit: () => void;
  readonly onOpenCloudflare: () => void;
  readonly onOpenRemove: () => void;
  readonly onSave: (domain: string) => void;
  readonly onToggleFullName: () => void;
  readonly onVerify: () => void;
  readonly publicPagesDomain: string | null;
  readonly removeButtonRef: React.RefObject<HTMLButtonElement | null>;
  readonly saveError: Error | null;
  readonly saving: boolean;
  readonly showFullName: boolean;
  readonly trackingDomain: string | null;
  readonly unchecked: boolean;
  readonly verified: boolean;
  readonly verifyError: Error | null;
  readonly verifying: boolean;
}) => {
  const t = useT("settings");
  const tCommon = useT("common");
  const showForm = publicPagesDomain === null || editing;
  const showCloudflareButton = allowsCloudflareTokenAction(lastCheck?.dnsHost);

  return (
    <ol className="mt-6 flex list-none flex-col p-0">
      <StepItem
        number={1}
        state={showForm ? "next" : "done"}
        title={t("publicPagesDomainStep1Title")}
      >
        {showForm ? (
          <DomainEntryForm
            actionLabel={t("publicPagesDomainSaveAction")}
            busy={saving}
            cancelLabel={editing ? tCommon("cancel") : undefined}
            cnameTarget={cnameTarget}
            defaultValue={publicPagesDomain ?? ""}
            error={saveError}
            inputRef={inputRef}
            onCancel={editing ? onCancelEdit : undefined}
            onClearError={onClearSaveError}
            onSubmit={onSave}
            trackingDomain={trackingDomain}
            wasVerified={verified}
          />
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-kumo-base px-4 py-3 ring ring-kumo-hairline max-sm:flex-col max-sm:items-stretch">
            <span className="mq-inline-mono min-w-0 text-sm font-medium text-kumo-strong">
              <Breakable value={publicPagesDomain} />
            </span>
            <div className="flex flex-wrap items-center gap-2 max-sm:flex-col max-sm:items-stretch">
              <Button
                className="max-sm:h-11 max-sm:w-full max-sm:justify-center"
                onClick={onEdit}
                size="sm"
                type="button"
                variant="secondary"
              >
                {t("publicPagesDomainChangeAction")}
              </Button>
              <Button
                className="max-sm:h-11 max-sm:w-full max-sm:justify-center"
                onClick={onOpenRemove}
                ref={removeButtonRef}
                size="sm"
                type="button"
                variant="ghost"
              >
                {t("publicPagesDomainRemoveAction")}
              </Button>
            </div>
          </div>
        )}
      </StepItem>

      <StepItem
        last
        mutedTitle={showForm}
        number={2}
        state={showForm ? "later" : "next"}
        title={t("publicPagesDomainStep2Title")}
      >
        {showForm ? (
          <p className="text-sm text-kumo-subtle">
            {t("publicPagesDomainStep2WaitHelp")}
          </p>
        ) : (
          <PublicPagesDnsStepContent
            cloudflareButtonRef={cloudflareButtonRef}
            cnameTarget={cnameTarget}
            firstCheckRunning={unchecked && verifying}
            lastCheck={lastCheck}
            now={now}
            onOpenCloudflare={onOpenCloudflare}
            onToggleFullName={onToggleFullName}
            onVerify={onVerify}
            publicPagesDomain={publicPagesDomain}
            showCloudflareButton={showCloudflareButton}
            showFullName={showFullName}
            verifyError={verifyError}
            verifying={verifying}
          />
        )}
      </StepItem>
    </ol>
  );
};

/**
 * Dedicated `/settings/public-pages-domain` guided setup page: `PageHeader`
 * with left-aligned `QuiltStatusBlock`, two-step `StepBlock` DNS setup flow,
 * CNAME copy table, optional ephemeral Cloudflare 1-click DNS push, live
 * verification, removal guardrail, and read-only view for `member` role.
 */
export const PublicPagesDomainPage = ({
  organization,
}: {
  readonly organization: Organization;
}) => {
  const canManage = hasRole(organization.role, "admin");
  const t = useT("settings");
  const tCommon = useT("common");
  const statusQuery = useInstanceStatus();
  const updateDomain = useUpdatePublicPagesDomain(organization.id);
  const removeDomain = useRemovePublicPagesDomain(organization.id);
  const verifyDomain = useVerifyPublicPagesDomain(organization.id);
  const toasts = useConfirmationToast();
  const now = useNow();

  const [editing, setEditing] = useState(false);
  const [showFullName, setShowFullName] = useState(false);
  const cloudflareDialog = useDialog();
  const removeDialog = useDialog();
  const removeFormId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const cloudflareButtonRef = useRef<HTMLButtonElement>(null);
  const removeButtonRef = useRef<HTMLButtonElement>(null);

  const { publicPagesDomain } = organization;
  const lastCheck = organization.publicPagesDomainLastCheck;

  const verified =
    publicPagesDomain !== null &&
    organization.publicPagesDomainVerifiedAt !== null;

  const unchecked = publicPagesDomain !== null && lastCheck === null;

  const hosted = statusQuery.data?.hosted ?? false;

  const cnameTarget =
    lastCheck?.cnameTarget ?? statusQuery.data?.trackingCnameTarget ?? null;

  const runVerify = useCallback(
    (manual: boolean) => {
      verifyDomain.mutate(undefined, {
        onSuccess: (updated) => {
          if (updated.publicPagesDomainVerifiedAt !== null) {
            toasts.add({
              description: verifiedHttpsCopy(hosted),
              title: t("publicPagesDomainVerifiedToast"),
            });
          } else if (manual) {
            toasts.add({
              description:
                "CNAME record not matched yet. DNS updates can take a few minutes.",
              title: t("publicPagesDomainNotVerifiedToast"),
            });
          }
        },
      });
    },
    [hosted, t, toasts, verifyDomain]
  );

  const pollCheck = useCallback(() => {
    runVerify(false);
  }, [runVerify]);

  usePublicPagesDomainPolling({
    canManage,
    checking: verifyDomain.isPending,
    checkNow: pollCheck,
    editing,
    error: verifyDomain.error,
    publicPagesDomain,
    unchecked,
    verified,
  });

  if (loadingFirstTime(statusQuery)) {
    return <PageAreaLoading label={t("publicPagesDomainLoading")} />;
  }

  if (failedWithoutRealData(statusQuery)) {
    return (
      <PageFrame>
        <PageHeader
          description={
            <PublicPagesHeaderDescription
              domain={publicPagesDomain}
              verified={verified}
            />
          }
          title={t("publicPagesDomainPageTitle")}
        />
        <TableRegion label={t("publicPagesDomainPageTitle")}>
          <LoadFailed
            onRetry={() => {
              void statusQuery.refetch();
            }}
            retrying={statusQuery.isFetching}
            title={t("publicPagesDomainLoadFailed")}
          />
        </TableRegion>
      </PageFrame>
    );
  }

  const handleSave = (nextDomain: string) => {
    updateDomain.mutate(nextDomain, {
      onSuccess: () => {
        setEditing(false);
        toasts.add({
          description: `Saved ${nextDomain}. Add the CNAME record below, then verify DNS.`,
          title: t("publicPagesDomainSavedToast"),
        });
      },
    });
  };

  const handleRemove = (event: React.FormEvent) => {
    event.preventDefault();

    if (removeDomain.isPending) {
      return;
    }

    removeDomain.mutate(undefined, {
      onSuccess: () => {
        removeDialog.setOpen(false);
        setEditing(false);
        toasts.add({
          description:
            "Public pages now use Mailquilt’s default public pages URL.",
          title: t("publicPagesDomainRemovedToast"),
        });
      },
    });
  };

  const openEdit = () => {
    updateDomain.reset();
    setEditing(true);
  };

  const openRemove = () => {
    removeDomain.reset();
    removeDialog.setOpen(true);
  };

  let body: React.ReactNode;

  if (!canManage) {
    body = (
      <MemberPublicPagesDomainView
        cnameTarget={cnameTarget}
        hosted={hosted}
        lastCheck={lastCheck}
        now={now}
        publicPagesDomain={publicPagesDomain}
        verified={verified}
      />
    );
  } else if (verified && !editing) {
    body = (
      <VerifiedPublicPagesDomainSection
        cnameTarget={cnameTarget}
        hosted={hosted}
        lastCheck={lastCheck}
        now={now}
        onChangeDomain={openEdit}
        onOpenRemove={openRemove}
        onVerify={() => runVerify(true)}
        publicPagesDomain={publicPagesDomain}
        removeButtonRef={removeButtonRef}
        verifyError={verifyDomain.error}
        verifying={verifyDomain.isPending}
      />
    );
  } else {
    body = (
      <PublicPagesSetupSteps
        cloudflareButtonRef={cloudflareButtonRef}
        cnameTarget={cnameTarget}
        editing={editing}
        inputRef={inputRef}
        lastCheck={lastCheck}
        now={now}
        onCancelEdit={() => {
          updateDomain.reset();
          setEditing(false);
        }}
        onClearSaveError={() => {
          if (updateDomain.error !== null) {
            updateDomain.reset();
          }
        }}
        onEdit={openEdit}
        onOpenCloudflare={() => cloudflareDialog.setOpen(true)}
        onOpenRemove={openRemove}
        onSave={handleSave}
        onToggleFullName={() => setShowFullName((shown) => !shown)}
        onVerify={() => runVerify(true)}
        publicPagesDomain={publicPagesDomain}
        removeButtonRef={removeButtonRef}
        saveError={updateDomain.error}
        saving={updateDomain.isPending}
        showFullName={showFullName}
        trackingDomain={organization.trackingDomain}
        unchecked={unchecked}
        verified={verified}
        verifyError={verifyDomain.error}
        verifying={verifyDomain.isPending}
      />
    );
  }

  return (
    <PageFrame>
      <PageHeader
        description={
          <PublicPagesHeaderDescription
            domain={publicPagesDomain}
            verified={verified}
          />
        }
        title={t("publicPagesDomainPageTitle")}
      />

      <div className="max-w-3xl">{body}</div>

      {publicPagesDomain === null ? null : (
        <PublicPagesDomainCloudflareDialog
          finalFocus={cloudflareButtonRef}
          hosted={hosted}
          key={cloudflareDialog.key}
          onExited={cloudflareDialog.handleExited}
          onOpenChange={cloudflareDialog.handleOpenChange}
          open={cloudflareDialog.open}
          organization={organization}
          publicPagesDomain={publicPagesDomain}
        />
      )}

      <ActionDialog
        actionLabel={t("publicPagesDomainRemoveAction")}
        busy={removeDomain.isPending}
        busyLabel={t("publicPagesDomainRemoving")}
        description={
          publicPagesDomain === null
            ? "Remove this custom public pages domain?"
            : `Public pages on ${publicPagesDomain} will stop serving immediately and new emails will use Mailquilt’s default public pages URL.`
        }
        destructive
        dismissLabel={tCommon("cancel")}
        finalFocus={removeButtonRef}
        formId={removeFormId}
        key={removeDialog.key}
        onExited={removeDialog.handleExited}
        onOpenChange={removeDialog.handleOpenChange}
        open={removeDialog.open}
        title={t("publicPagesDomainRemoveDialogTitle")}
      >
        <form id={removeFormId} noValidate onSubmit={handleRemove}>
          {removeDomain.error === null ? null : (
            <Banner
              role="alert"
              title={saveErrorMessage(removeDomain.error, "remove")}
              variant="error"
            />
          )}
        </form>
      </ActionDialog>
    </PageFrame>
  );
};
