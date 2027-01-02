import { Banner, Button, Input, LinkButton } from "@cloudflare/kumo";
import {
  hasRole,
  DnsLookupFailed,
  DomainConnectStateInvalid,
  DomainConnectUnavailable,
  DomainName,
} from "@repo/domain";
import type { CampaignId, Organization } from "@repo/domain";
import { useForm, useStore } from "@tanstack/react-form";
import type { AnyFieldApi } from "@tanstack/react-form";
import { DateTime, Schema } from "effect";
import {
  Fragment,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";

import { matchApiError, rateLimitedMessage } from "../api-errors.ts";
import {
  failedWithoutRealData,
  isTerminalClientError,
  loadingFirstTime,
} from "../api.ts";
import {
  QuiltStatusBlock,
  SquareChip,
  StepBlock,
  StepSeam,
} from "../brand/quilt-block.tsx";
import type { StepState } from "../brand/quilt-block.tsx";
import { checkedWhen } from "../domains/dns-records.ts";
import { domainConnectCallbackErrorMessage } from "../domains/domain-search.ts";
import { CopyValue, MarkBlock } from "../domains/domain-status.tsx";
import {
  allowsCloudflareTokenAction,
  dnsHostMeta,
  formatRecordNameForHost,
} from "../domains/registrar-format.ts";
import { useFieldError } from "../forms/field-error.tsx";
import { FormField } from "../forms/form-field.tsx";
import { submitForm } from "../forms/submit-form.ts";
import { useT } from "../i18n/i18n-context.tsx";
import { ArrowSquareOutIcon, CheckIcon } from "../icons/icons.tsx";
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
  useCompleteTrackingDomainConnect,
  useStartTrackingDomainConnect,
  useTrackingDomainConnect,
  useUpdateTrackingDomain,
  useVerifyTrackingDomain,
} from "./organizations.tsx";
import { TrackedLinkPreview } from "./tracked-link-preview.tsx";
import { TrackingDomainCloudflareDialog } from "./tracking-domain-cloudflare-dialog.tsx";
import { verifiedHttpsCopy } from "./tracking-domain-copy.ts";

const CHECK_AGAIN_MS = 60_000;
const NOW_EVERY_MS = 30_000;

const TrackingDomainFormSchema = Schema.Struct({ trackingDomain: DomainName });

const STEP_NOTE: Record<StepState, string> = {
  done: ", done: ",
  later: ": ",
  next: ", next: ",
  waiting: ", missing: ",
};

const useNow = () => {
  const [now, setNow] = useState(() => DateTime.nowUnsafe());

  useEffect(() => {
    const timer = setInterval(() => setNow(DateTime.nowUnsafe()), NOW_EVERY_MS);

    return () => clearInterval(timer);
  }, []);

  return now;
};

const saveErrorMessage = (error: Error, action: "clear" | "save") =>
  matchApiError(error, {
    fallback:
      action === "clear"
        ? "Mailquilt couldn’t clear the tracking domain. Check your connection, then try again."
        : "Mailquilt couldn’t save the tracking domain. Check your connection, then try again.",
    overrides: {
      InsufficientRole:
        "Only an organization owner or admin can change the tracking domain.",
      RateLimited: (failure) => rateLimitedMessage(failure),
      TrackingDomainUnavailable:
        "That tracking domain isn’t available. Choose a different domain.",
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
        "Only an organization owner or admin can verify the tracking domain.",
      RateLimited: (failure) => rateLimitedMessage(failure),
      TrackingDomainRequired: "Save a tracking domain first, then check DNS.",
    },
  });
};

const domainConnectErrorMessage = (error: Error) => {
  if (
    error instanceof DnsLookupFailed ||
    error instanceof DomainConnectStateInvalid ||
    error instanceof DomainConnectUnavailable
  ) {
    return error.detail;
  }

  return matchApiError(error, {
    fallback:
      "Mailquilt couldn’t complete Domain Connect right now. Check your DNS record below or click Check now.",
    overrides: {
      InsufficientRole:
        "Only an organization owner or admin can use Domain Connect.",
      RateLimited: (failure) => rateLimitedMessage(failure),
      TrackingDomainRequired: "Save a tracking domain first, then try again.",
    },
  });
};

const openHttpsRedirect = (url: string) => {
  if (url.startsWith("https://")) {
    window.location.assign(url);
  }
};

type DomainConnectBannerState =
  | { readonly kind: "confirmed"; readonly providerName: string }
  | { readonly kind: "error"; readonly detail: string; readonly title: string }
  | { readonly kind: "verifying" };

const recordNameForDisplay = (
  trackingDomain: string,
  check: Organization["trackingDomainLastCheck"],
  showFull: boolean
) =>
  formatRecordNameForHost(
    trackingDomain,
    check?.dnsZoneApex,
    check?.dnsHost,
    showFull
  );

const checkedLineFor = ({
  canManage,
  checking,
  firstCheckRunning,
  lastCheck,
  now,
  verified,
}: {
  readonly canManage: boolean;
  readonly checking: boolean;
  readonly firstCheckRunning: boolean;
  readonly lastCheck: Organization["trackingDomainLastCheck"];
  readonly now: DateTime.Utc;
  readonly verified: boolean;
}) => {
  if (lastCheck !== null) {
    const when = `Checked ${checkedWhen(lastCheck.checkedAt, now)}.`;

    if (checking) {
      return `${when} Checking again now…`;
    }

    if (verified || !canManage) {
      return when;
    }

    return `${when} Checks again every minute while this page is open.`;
  }

  if (!canManage) {
    return "Not checked yet. Ask an organization admin or owner to verify DNS.";
  }

  return firstCheckRunning
    ? "Mailquilt is looking up your CNAME record now."
    : "Check now to look up your CNAME record.";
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

const CnameRecordBlock = ({
  cnameTarget,
  firstCheckRunning,
  lastCheck,
  showFullName = false,
  trackingDomain,
}: {
  readonly cnameTarget: string | null;
  readonly firstCheckRunning: boolean;
  readonly lastCheck: Organization["trackingDomainLastCheck"];
  readonly showFullName?: boolean;
  readonly trackingDomain: string;
}) => {
  const showWrongTargetBanner = lastCheck?.problem === "wrong-target";

  const showCloudflareProxyHint =
    !firstCheckRunning &&
    lastCheck?.problem === "missing" &&
    lastCheck.dnsHost === "cloudflare";

  const recordName = recordNameForDisplay(
    trackingDomain,
    lastCheck,
    showFullName
  );

  const t = useT("settings");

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
              Using Cloudflare? Make sure the proxy toggle is set to{" "}
              <strong className="font-medium text-kumo-default">
                DNS only (grey cloud)
              </strong>
              . Cloudflare’s orange cloud hides CNAME records and blocks HTTPS
              certificates.
            </p>
          ) : null}
        </div>
      )}
      <dl className="grid grid-cols-[5.5rem_minmax(0,1fr)] items-center gap-x-4 gap-y-3 text-sm max-sm:grid-cols-[minmax(0,1fr)] max-sm:gap-y-1 max-sm:[&_dd]:mb-2.5 max-sm:[&_dd:last-child]:mb-0">
        <dt className="text-kumo-subtle">{t("trackingDomainDnsType")}</dt>
        <dd className="font-medium text-kumo-strong">CNAME</dd>
        <dt className="text-kumo-subtle">{t("trackingDomainDnsName")}</dt>
        <dd className="min-w-0">
          <CopyValue label="CNAME name" text={recordName} />
        </dd>
        <dt className="text-kumo-subtle">{t("trackingDomainDnsTarget")}</dt>
        <dd className="min-w-0">
          {cnameTarget === null ? (
            <span className="text-sm text-kumo-subtle">
              Unavailable right now. Run Check now or contact your instance
              administrator.
            </span>
          ) : (
            <CopyValue label="CNAME target" text={cnameTarget} />
          )}
        </dd>
        <dt className="text-kumo-subtle">{t("trackingDomainDnsProxy")}</dt>
        <dd className="text-kumo-strong">{t("trackingDomainDnsOnly")}</dd>
      </dl>
    </div>
  );
};

const InlineTrackingDomainField = ({
  actionLabel,
  busy,
  description,
  field,
  formId,
  inputRef,
}: {
  readonly actionLabel: string;
  readonly busy: boolean;
  readonly description: React.ReactNode;
  readonly field: AnyFieldApi;
  readonly formId: string;
  readonly inputRef: React.RefObject<HTMLInputElement | null>;
}) => {
  const inputId = useId();
  const labelId = `${inputId}-label`;
  const helperId = `${inputId}-helper`;
  const errorId = `${inputId}-error`;
  const { message, submissions } = useFieldError(field);
  const invalid = message !== undefined;
  const t = useT("settings");

  return (
    <div className="flex flex-col gap-1.5">
      <label
        className="text-base font-medium text-kumo-default"
        htmlFor={inputId}
        id={labelId}
      >
        {t("trackingDomainFieldLabel")}
      </label>
      <div className="grid grid-cols-1 gap-x-2 gap-y-1.5 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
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
          placeholder="track.yourdomain.com"
          ref={inputRef}
          size="base"
          spellCheck={false}
          value={String(field.state.value)}
          variant={invalid ? "error" : "default"}
        />
        <BusyButton
          busy={busy}
          busyLabel={t("orgSaving")}
          className="shrink-0 max-sm:order-3 max-sm:mt-1.5 max-sm:h-11 max-sm:w-full max-sm:justify-center pointer-coarse:h-11"
          form={formId}
          type="submit"
          variant="primary"
        >
          {actionLabel}
        </BusyButton>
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
  hosted,
  inputRef,
  onCancel,
  onClearError,
  onSubmit,
  wasVerified,
}: {
  readonly actionLabel: string;
  readonly busy: boolean;
  readonly cancelLabel?: string;
  readonly cnameTarget: string | null;
  readonly defaultValue: string;
  readonly error: Error | null;
  readonly hosted: boolean;
  readonly inputRef: React.RefObject<HTMLInputElement | null>;
  readonly onCancel?: () => void;
  readonly onClearError: () => void;
  readonly onSubmit: (trackingDomain: string) => void;
  readonly wasVerified: boolean;
}) => {
  const formId = useId();

  const form = useForm({
    defaultValues: { trackingDomain: defaultValue },
    onSubmit: ({ value }) => {
      if (busy) {
        return;
      }

      const { trackingDomain } = Schema.decodeSync(TrackingDomainFormSchema)(
        value
      );

      onSubmit(trackingDomain);
    },
    validators: {
      onSubmit: Schema.toStandardSchemaV1(TrackingDomainFormSchema),
    },
  });

  const typed = useStore(form.store, (state) => state.values.trackingDomain);

  let fieldDescription: React.ReactNode =
    "Do not use your root domain or a subdomain that already serves a website.";

  if (wasVerified) {
    fieldDescription =
      cnameTarget === null ? (
        "You will add a CNAME record for this hostname after saving."
      ) : (
        <span>
          You will add a CNAME record pointing this hostname to{" "}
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
              Previously sent open and click links on{" "}
              <span className="mq-inline-mono">
                <Breakable value={defaultValue} />
              </span>{" "}
              stop working immediately after saving, even if the old DNS record
              stays in place.{" "}
              {hosted
                ? "Open and click tracking stay paused until the new hostname passes CNAME verification."
                : "Open and click tracking will only accept the new hostname after saving."}
            </span>
          }
          title="Changing this hostname resets verification"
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
          name="trackingDomain"
        >
          {(field) =>
            onCancel === undefined || cancelLabel === undefined ? (
              <InlineTrackingDomainField
                actionLabel={actionLabel}
                busy={busy}
                description={fieldDescription}
                field={field}
                formId={formId}
                inputRef={inputRef}
              />
            ) : (
              <FormField
                autoCapitalize="none"
                autoComplete="off"
                className="w-full font-mono max-sm:h-11 max-sm:text-lg pointer-coarse:h-11 pointer-coarse:text-lg"
                description={fieldDescription}
                disabled={busy}
                field={field}
                label="Tracking domain"
                placeholder="track.yourdomain.com"
                ref={inputRef}
                size="base"
                spellCheck={false}
              />
            )
          }
        </form.Field>

        {error === null ? null : (
          <Banner
            role="alert"
            title={saveErrorMessage(error, "save")}
            variant="error"
          />
        )}

        {onCancel === undefined || cancelLabel === undefined ? null : (
          <div className="mq-form-end">
            <Button
              disabled={busy}
              onClick={onCancel}
              type="button"
              variant="secondary"
            >
              {cancelLabel}
            </Button>
            <BusyButton
              busy={busy}
              busyLabel="Saving…"
              form={formId}
              type="submit"
              variant="primary"
            >
              {actionLabel}
            </BusyButton>
          </div>
        )}
      </form>

      <TrackedLinkPreview trackingDomain={typed} />
    </div>
  );
};

const useTrackingDomainPolling = ({
  canManage,
  checking,
  checkNow,
  editing,
  error,
  paused,
  trackingDomain,
  unchecked,
  verified,
}: {
  readonly canManage: boolean;
  readonly checking: boolean;
  readonly checkNow: () => void;
  readonly editing: boolean;
  readonly error: Error | null;
  readonly paused: boolean;
  readonly trackingDomain: string | null;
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
    if (
      paused ||
      !canManage ||
      trackingDomain === null ||
      !unchecked ||
      editing
    ) {
      return;
    }

    if (initialCheckedFor.current === trackingDomain || checkingRef.current) {
      return;
    }

    initialCheckedFor.current = trackingDomain;
    checkNow();
  }, [canManage, checkNow, editing, paused, trackingDomain, unchecked]);

  useEffect(() => {
    if (trackingDomain === null || !unchecked || editing) {
      initialCheckedFor.current = null;
    }
  }, [editing, trackingDomain, unchecked]);

  useEffect(() => {
    if (
      paused ||
      !canManage ||
      trackingDomain === null ||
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
  }, [
    canManage,
    checkNow,
    editing,
    paused,
    stopPolling,
    trackingDomain,
    verified,
  ]);
};

const VerifiedTrackingDomainCard = ({
  actions,
  cnameTarget,
  domainConnectBanner,
  headingRef,
  hosted,
  lastCheck,
  memberNotice,
  now,
  trackingDomain,
  verifyError,
}: {
  readonly actions?: React.ReactNode;
  readonly cnameTarget: string | null;
  readonly domainConnectBanner?: DomainConnectBannerState | null;
  readonly headingRef?: React.RefObject<HTMLHeadingElement | null>;
  readonly hosted: boolean;
  readonly lastCheck: Organization["trackingDomainLastCheck"];
  readonly memberNotice?: boolean;
  readonly now: DateTime.Utc;
  readonly trackingDomain: string;
  readonly verifyError?: Error | null;
}) => {
  const checkedSummary =
    lastCheck === null
      ? null
      : `Checked ${checkedWhen(lastCheck.checkedAt, now)}.`;

  const t = useT("settings");

  return (
    <div className="mt-8 flex flex-col gap-5">
      <DomainConnectNotice banner={domainConnectBanner ?? null} />
      <div className="flex flex-col gap-4 rounded-xl bg-kumo-base px-5 py-4 ring ring-kumo-hairline">
        <div className="flex flex-wrap items-center gap-2.5">
          <h2
            aria-label={trackingDomain}
            className="min-w-0 text-base font-medium text-kumo-strong"
            ref={headingRef}
            tabIndex={-1}
          >
            <span className="mq-inline-mono">
              <Breakable value={trackingDomain} />
            </span>
          </h2>
          <span className="inline-flex items-center gap-1.5 text-sm font-medium text-kumo-strong">
            <span
              aria-hidden="true"
              className="flex size-4 items-center justify-center rounded-quilt bg-(--mq-block-ink) text-kumo-inverse"
            >
              <CheckIcon className="size-3" weight="bold" />
            </span>
            <span>{t("orgTrackingVerified")}</span>
          </span>
        </div>

        <div className="flex flex-col gap-1.5">
          <p className="flex items-start gap-2 text-sm text-kumo-default">
            <span className="flex h-lh shrink-0 items-center">
              <QuiltStatusBlock tone="ink" />
            </span>
            <span className="min-w-0">{verifiedHttpsCopy(hosted)}</span>
          </p>
          {cnameTarget === null && checkedSummary === null ? null : (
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
              {checkedSummary === null ? null : (
                <>
                  {cnameTarget === null ? null : " "}
                  {checkedSummary}
                </>
              )}
            </p>
          )}
        </div>

        {verifyError === undefined || verifyError === null ? null : (
          <Banner
            description={verifyErrorMessage(verifyError)}
            role="alert"
            title="DNS check failed"
            variant="error"
          />
        )}

        {actions === undefined ? null : (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-kumo-hairline pt-4">
            {actions}
          </div>
        )}

        {memberNotice ? (
          <p className="border-t border-kumo-hairline pt-3 text-sm text-kumo-subtle">
            Only an organization owner or admin can change the tracking domain.
          </p>
        ) : null}
      </div>

      <TrackedLinkPreview trackingDomain={trackingDomain} />
    </div>
  );
};

const MemberTrackingDomainView = ({
  cnameTarget,
  hosted,
  lastCheck,
  now,
  trackingDomain,
  verified,
}: {
  readonly cnameTarget: string | null;
  readonly hosted: boolean;
  readonly lastCheck: Organization["trackingDomainLastCheck"];
  readonly now: DateTime.Utc;
  readonly trackingDomain: string | null;
  readonly verified: boolean;
}) => {
  const t = useT("settings");

  if (trackingDomain === null) {
    return (
      <div className="mt-8">
        <div className="rounded-xl bg-kumo-base px-5 py-4 ring ring-kumo-hairline">
          <p className="text-sm font-medium text-kumo-strong">
            {t("trackingDomainNotConfiguredMember")}
          </p>
          <p className="mt-1 text-sm text-pretty text-kumo-subtle">
            Only an organization owner or admin can set up a tracking domain.
          </p>
        </div>
      </div>
    );
  }

  if (verified) {
    return (
      <VerifiedTrackingDomainCard
        cnameTarget={cnameTarget}
        hosted={hosted}
        lastCheck={lastCheck}
        memberNotice
        now={now}
        trackingDomain={trackingDomain}
      />
    );
  }

  return (
    <div className="mt-8 flex flex-col gap-5">
      <VerifyStatusBanner
        lastCheck={lastCheck}
        trackingDomain={trackingDomain}
        verifyError={null}
      />
      <CnameRecordBlock
        cnameTarget={cnameTarget}
        firstCheckRunning={false}
        lastCheck={lastCheck}
        trackingDomain={trackingDomain}
      />
      <p className="text-sm text-kumo-subtle">
        Only an organization owner or admin can verify or change the tracking
        domain.
      </p>
      <TrackedLinkPreview trackingDomain={trackingDomain} />
    </div>
  );
};

const VerifyStatusBanner = ({
  lastCheck,
  trackingDomain,
  verifyError,
}: {
  readonly lastCheck: Organization["trackingDomainLastCheck"];
  readonly trackingDomain: string;
  readonly verifyError: Error | null;
}) => {
  if (verifyError !== null) {
    return (
      <Banner
        description={verifyErrorMessage(verifyError)}
        role="alert"
        title="DNS check failed"
        variant="error"
      />
    );
  }

  if (lastCheck?.problem === "wrong-target") {
    return (
      <Banner
        description={
          <span>
            Found{" "}
            <span className="mq-inline-mono">
              {lastCheck.foundTargets.map((target, index) => (
                <Fragment key={`${index}-${target}`}>
                  {index === 0 ? null : ", "}
                  <Breakable value={target} />
                </Fragment>
              ))}
            </span>{" "}
            for{" "}
            <span className="mq-inline-mono">
              <Breakable value={trackingDomain} />
            </span>
            . Update the CNAME target to{" "}
            <span className="mq-inline-mono">
              <Breakable value={lastCheck.cnameTarget} />
            </span>
            , then check again.
          </span>
        }
        role="alert"
        title="CNAME record points to the wrong target"
        variant="error"
      />
    );
  }

  return null;
};

const DomainConnectNotice = ({
  banner,
}: {
  readonly banner: DomainConnectBannerState | null;
}) => {
  if (banner === null) {
    return null;
  }

  if (banner.kind === "verifying") {
    return (
      <Banner
        description="Mailquilt is running a live DNS lookup to check your CNAME record."
        title="Checking DNS after Domain Connect…"
        variant="default"
      />
    );
  }

  if (banner.kind === "confirmed") {
    return (
      <Banner
        description="Mailquilt ran a live DNS check. New CNAME records can take a few minutes to propagate; this page checks again every minute."
        title={`Returned from ${banner.providerName}`}
        variant="default"
      />
    );
  }

  return (
    <Banner
      description={banner.detail}
      role="alert"
      title={banner.title}
      variant="error"
    />
  );
};

const trackingDnsHelperCopy = ({
  detectedHost,
  hostLabel,
  hosted,
}: {
  readonly detectedHost: Parameters<typeof dnsHostMeta>[0];
  readonly hostLabel: string;
  readonly hosted: boolean;
}) => {
  if (detectedHost === "cloudflare") {
    return {
      description: hosted
        ? "Add this record automatically with a one-time token, or copy it below."
        : "Copy the CNAME below (DNS only), or add it with a one-time Cloudflare token.",
      heading: "DNS hosted on Cloudflare",
    };
  }

  if (detectedHost !== undefined && detectedHost !== "unknown") {
    return {
      description: hosted
        ? `Copy the CNAME record below into your ${hostLabel} DNS settings.`
        : `Copy the CNAME below into your ${hostLabel} DNS settings (DNS only).`,
      heading: `DNS hosted on ${hostLabel}`,
    };
  }

  return {
    description: hosted
      ? "Copy the CNAME record below into your DNS settings. If you manage DNS on Cloudflare, you can add it with a one-time token."
      : "Copy the CNAME below (DNS only), or add it with a one-time Cloudflare token.",
    heading: "Using Cloudflare DNS?",
  };
};

const TrackingDnsHelperCard = ({
  canShorten,
  cloudflareButtonRef,
  detectedHost,
  domainConnectProvider,
  hosted,
  isWrongTarget,
  onOpenCloudflare,
  onStartDomainConnect,
  onToggleFullName,
  showFullName,
  startingDomainConnect,
}: {
  readonly canShorten: boolean;
  readonly cloudflareButtonRef: React.RefObject<HTMLButtonElement | null>;
  readonly detectedHost: Parameters<typeof dnsHostMeta>[0];
  readonly domainConnectProvider: string | null;
  readonly hosted: boolean;
  readonly isWrongTarget: boolean;
  readonly onOpenCloudflare: () => void;
  readonly onStartDomainConnect: () => void;
  readonly onToggleFullName: () => void;
  readonly showFullName: boolean;
  readonly startingDomainConnect: boolean;
}) => {
  const t = useT("settings");
  const hostMeta = dnsHostMeta(detectedHost);
  const isCloudflare = detectedHost === "cloudflare";
  const showCloudflareAction = allowsCloudflareTokenAction(detectedHost);

  if (domainConnectProvider !== null) {
    return (
      <div className="flex flex-col gap-3 rounded-xl bg-kumo-elevated px-4 py-3 ring ring-kumo-hairline md:flex-row md:items-center md:justify-between">
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-sm font-medium text-kumo-strong">
              DNS hosted on {domainConnectProvider}
            </p>
            <SquareChip>Domain Connect</SquareChip>
          </div>
          <p className="text-sm text-pretty text-kumo-subtle">
            Review and confirm 1 CNAME record on {domainConnectProvider}. No
            credentials shared.
          </p>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {canShorten ? (
            <Button
              onClick={onToggleFullName}
              size="sm"
              type="button"
              variant="secondary"
            >
              {showFullName
                ? `Shorten for ${hostMeta.label}`
                : "Show full host name"}
            </Button>
          ) : null}
          <BusyButton
            busy={startingDomainConnect}
            busyLabel="Opening…"
            onClick={onStartDomainConnect}
            size="sm"
            type="button"
            variant={isWrongTarget ? "secondary" : "primary"}
          >
            <span>Connect with {domainConnectProvider}</span>
            <ArrowSquareOutIcon
              aria-hidden="true"
              className="size-3.5 shrink-0"
            />
          </BusyButton>
        </div>
      </div>
    );
  }

  const copy = trackingDnsHelperCopy({
    detectedHost,
    hostLabel: hostMeta.label,
    hosted,
  });

  const cloudflareLabel = hosted
    ? t("trackingDomainAddCloudflare")
    : "Use one-time token";

  const cloudflareVariant =
    hosted && isCloudflare && !isWrongTarget ? "primary" : "secondary";

  const hasActions = showCloudflareAction || canShorten;

  return (
    <div className="flex flex-col gap-3 rounded-xl bg-kumo-elevated px-4 py-3 ring ring-kumo-hairline md:flex-row md:items-center md:justify-between">
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <p className="text-sm font-medium text-kumo-strong">{copy.heading}</p>
        <p className="text-sm text-pretty text-kumo-subtle">
          {copy.description}
        </p>
      </div>
      {hasActions ? (
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {canShorten ? (
            <Button
              onClick={onToggleFullName}
              size="sm"
              type="button"
              variant="secondary"
            >
              {showFullName
                ? `Shorten for ${hostMeta.label}`
                : "Show full host name"}
            </Button>
          ) : null}
          {showCloudflareAction ? (
            <Button
              onClick={onOpenCloudflare}
              ref={cloudflareButtonRef}
              size="sm"
              type="button"
              variant={cloudflareVariant}
            >
              {cloudflareLabel}
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
};

const UnverifiedTrackingDomainSteps = ({
  canManage,
  changeDomainButtonRef,
  checking,
  clearButtonRef,
  clearing,
  cloudflareButtonRef,
  cnameTarget,
  domainConnectBanner,
  domainConnectProvider,
  firstCheckRunning,
  hosted,
  lastCheck,
  now,
  onChangeDomain,
  onCheckNow,
  onClearDomain,
  onOpenCloudflare,
  onStartDomainConnect,
  startingDomainConnect,
  step2HeadingRef,
  trackingDomain,
  updating,
  verifyError,
}: {
  readonly canManage: boolean;
  readonly changeDomainButtonRef: React.RefObject<HTMLButtonElement | null>;
  readonly checking: boolean;
  readonly clearButtonRef: React.RefObject<HTMLButtonElement | null>;
  readonly clearing: boolean;
  readonly cloudflareButtonRef: React.RefObject<HTMLButtonElement | null>;
  readonly cnameTarget: string | null;
  readonly domainConnectBanner: DomainConnectBannerState | null;
  readonly domainConnectProvider: string | null;
  readonly firstCheckRunning: boolean;
  readonly hosted: boolean;
  readonly lastCheck: Organization["trackingDomainLastCheck"];
  readonly now: DateTime.Utc;
  readonly onChangeDomain: () => void;
  readonly onCheckNow: () => void;
  readonly onClearDomain: () => void;
  readonly onOpenCloudflare: () => void;
  readonly onStartDomainConnect: () => void;
  readonly startingDomainConnect: boolean;
  readonly step2HeadingRef: React.RefObject<HTMLHeadingElement | null>;
  readonly trackingDomain: string;
  readonly updating: boolean;
  readonly verifyError: Error | null;
}) => {
  const [showFullName, setShowFullName] = useState(false);
  const t = useT("settings");
  const detectedHost = lastCheck?.dnsHost;
  const hostMeta = dnsHostMeta(detectedHost);
  const isWrongTarget = lastCheck?.problem === "wrong-target";

  const canShorten =
    hostMeta.appendsOrigin &&
    lastCheck?.dnsZoneApex !== null &&
    lastCheck?.dnsZoneApex !== undefined &&
    recordNameForDisplay(trackingDomain, lastCheck, false) !== trackingDomain;

  const checkNowPrimary = !hosted && domainConnectProvider === null;

  return (
    <div className="mt-8 flex flex-col gap-6">
      <ol className="flex flex-col">
        <StepItem
          number={1}
          state="done"
          title={t("trackingDomainStep1SavedTitle")}
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span className="mq-inline-mono min-w-0 font-medium text-kumo-strong">
              <Breakable value={trackingDomain} />
            </span>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                disabled={updating}
                onClick={onChangeDomain}
                ref={changeDomainButtonRef}
                size="sm"
                type="button"
                variant="secondary"
              >
                {t("trackingDomainChangeAction")}
              </Button>
              <Button
                disabled={clearing}
                onClick={onClearDomain}
                ref={clearButtonRef}
                size="sm"
                type="button"
                variant="secondary"
              >
                {t("trackingDomainClearAction")}
              </Button>
            </div>
          </div>
        </StepItem>

        <StepItem
          headingRef={step2HeadingRef}
          last
          number={2}
          state="next"
          title={t("trackingDomainStep2Title")}
        >
          <p className="text-sm text-pretty text-kumo-subtle">
            Add this CNAME record at your DNS host so Mailquilt can route
            tracked links for{" "}
            <span className="mq-inline-mono">
              <Breakable value={trackingDomain} />
            </span>
            .{" "}
            {hosted
              ? "HTTPS certificates issue on first request after the CNAME record verifies."
              : "Configure TLS in your reverse proxy for HTTPS after the CNAME record verifies."}
          </p>

          <DomainConnectNotice banner={domainConnectBanner} />

          <VerifyStatusBanner
            lastCheck={lastCheck}
            trackingDomain={trackingDomain}
            verifyError={verifyError}
          />

          <TrackingDnsHelperCard
            canShorten={canShorten}
            cloudflareButtonRef={cloudflareButtonRef}
            detectedHost={detectedHost}
            domainConnectProvider={domainConnectProvider}
            hosted={hosted}
            isWrongTarget={isWrongTarget}
            onOpenCloudflare={onOpenCloudflare}
            onStartDomainConnect={onStartDomainConnect}
            onToggleFullName={() => setShowFullName((current) => !current)}
            showFullName={showFullName}
            startingDomainConnect={startingDomainConnect}
          />

          <CnameRecordBlock
            cnameTarget={cnameTarget}
            firstCheckRunning={firstCheckRunning}
            lastCheck={lastCheck}
            showFullName={showFullName}
            trackingDomain={trackingDomain}
          />

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <p className="text-sm text-kumo-subtle">
              {checkedLineFor({
                canManage,
                checking,
                firstCheckRunning,
                lastCheck,
                now,
                verified: false,
              })}
            </p>
            <BusyButton
              busy={checking}
              busyLabel={t("domainsChecking")}
              onClick={onCheckNow}
              size="sm"
              type="button"
              variant={checkNowPrimary ? "primary" : "secondary"}
            >
              {t("domainsCheckNow")}
            </BusyButton>
          </div>
        </StepItem>
      </ol>

      <TrackedLinkPreview trackingDomain={trackingDomain} />
    </div>
  );
};

const headerDescriptionFor = ({
  canManage,
  checking,
  editing,
  firstCheckRunning,
  hosted,
  lastCheck,
  now,
  trackingDomain,
  verified,
}: {
  readonly canManage: boolean;
  readonly checking: boolean;
  readonly editing: boolean;
  readonly firstCheckRunning: boolean;
  readonly hosted: boolean;
  readonly lastCheck: Organization["trackingDomainLastCheck"];
  readonly now: DateTime.Utc;
  readonly trackingDomain: string | null;
  readonly verified: boolean;
}) => {
  if (trackingDomain === null || editing) {
    return "Tracked links and open pixels use this domain instead of the app’s own address. Required on hosted installs to enable tracking.";
  }

  if (verified) {
    return verifiedHttpsCopy(hosted);
  }

  return checkedLineFor({
    canManage,
    checking,
    firstCheckRunning,
    lastCheck,
    now,
    verified: false,
  });
};

const verifyToastFor = (updated: Organization, hosted: boolean) => {
  if (updated.trackingDomainVerifiedAt !== null) {
    return {
      description: verifiedHttpsCopy(hosted),
      title: "Tracking domain verified",
    };
  }

  if (updated.trackingDomainLastCheck?.problem === "wrong-target") {
    return {
      description: "The CNAME record points to a different target.",
      title: "CNAME target mismatch",
    };
  }

  return {
    description: "DNS records can take a few minutes to propagate.",
    title: "CNAME not found yet",
  };
};

type FocusTarget = "change-domain" | "input" | "step-2" | "verified";

const resolveFocusElement = ({
  cloudflareOpen,
  editing,
  refs,
  target,
  trackingDomain,
  verified,
}: {
  readonly cloudflareOpen: boolean;
  readonly editing: boolean;
  readonly refs: {
    readonly changeDomainButton: React.RefObject<HTMLButtonElement | null>;
    readonly domainInput: React.RefObject<HTMLInputElement | null>;
    readonly step2Heading: React.RefObject<HTMLHeadingElement | null>;
    readonly verifiedHeading: React.RefObject<HTMLHeadingElement | null>;
  };
  readonly target: FocusTarget;
  readonly trackingDomain: string | null;
  readonly verified: boolean;
}) => {
  if (target === "input") {
    return editing || trackingDomain === null ? refs.domainInput.current : null;
  }

  if (target === "change-domain") {
    return !editing && trackingDomain !== null
      ? refs.changeDomainButton.current
      : null;
  }

  if (target === "step-2") {
    return !editing && !verified && trackingDomain !== null
      ? refs.step2Heading.current
      : null;
  }

  return verified && !editing && !cloudflareOpen
    ? refs.verifiedHeading.current
    : null;
};

const useTrackingDomainFocus = ({
  cloudflareOpen,
  editing,
  trackingDomain,
  verified,
  waitingForInstance,
}: {
  readonly cloudflareOpen: boolean;
  readonly editing: boolean;
  readonly trackingDomain: string | null;
  readonly verified: boolean;
  readonly waitingForInstance: boolean;
}) => {
  const changeDomainButtonRef = useRef<HTMLButtonElement>(null);
  const domainInputRef = useRef<HTMLInputElement>(null);
  const step2HeadingRef = useRef<HTMLHeadingElement>(null);
  const verifiedHeadingRef = useRef<HTMLHeadingElement>(null);
  const pendingFocus = useRef<FocusTarget | null>(null);
  const wasUnverifiedRef = useRef(trackingDomain !== null && !verified);

  useEffect(() => {
    const becameVerified = wasUnverifiedRef.current && verified;
    wasUnverifiedRef.current = trackingDomain !== null && !verified;

    if (becameVerified && !editing) {
      pendingFocus.current = "verified";
    }

    if (waitingForInstance || pendingFocus.current === null) {
      return;
    }

    const element = resolveFocusElement({
      cloudflareOpen,
      editing,
      refs: {
        changeDomainButton: changeDomainButtonRef,
        domainInput: domainInputRef,
        step2Heading: step2HeadingRef,
        verifiedHeading: verifiedHeadingRef,
      },
      target: pendingFocus.current,
      trackingDomain,
      verified,
    });

    if (element !== null) {
      element.focus();
      pendingFocus.current = null;
    }
  }, [cloudflareOpen, editing, trackingDomain, verified, waitingForInstance]);

  return {
    changeDomainButtonRef,
    domainInputRef,
    requestFocus: (target: FocusTarget) => {
      pendingFocus.current = target;
    },
    step2HeadingRef,
    verifiedHeadingRef,
  };
};

const isFirstCheckRunning = ({
  canManage,
  checking,
  lastCheck,
  trackingDomain,
  verifyError,
}: {
  readonly canManage: boolean;
  readonly checking: boolean;
  readonly lastCheck: Organization["trackingDomainLastCheck"];
  readonly trackingDomain: string | null;
  readonly verifyError: Error | null;
}) =>
  canManage &&
  trackingDomain !== null &&
  lastCheck === null &&
  (checking || verifyError === null);

const saveActionState = (
  action: "clear" | "save",
  update: { readonly error: Error | null; readonly isPending: boolean }
) => ({
  clearError: action === "clear" ? update.error : null,
  clearing: update.isPending && action === "clear",
  saveError: action === "save" ? update.error : null,
  saving: update.isPending && action === "save",
});

const ClearTrackingDomainDialog = ({
  busy,
  domain,
  error,
  finalFocus,
  formId,
  hosted,
  onConfirm,
  onExited,
  onOpenChange,
  open,
}: {
  readonly busy: boolean;
  readonly domain: string | null;
  readonly error: Error | null;
  readonly finalFocus: React.RefObject<HTMLElement | null>;
  readonly formId: string;
  readonly hosted: boolean;
  readonly onConfirm: () => void;
  readonly onExited: () => void;
  readonly onOpenChange: (open: boolean) => void;
  readonly open: boolean;
}) => {
  const hostLabel = domain ?? "this tracking domain";

  const description = hosted
    ? `Clearing removes ${hostLabel} and immediately stops previously sent open and click links on it from working, even if its DNS record stays in place. On hosted installs, clearing disables open and click tracking with no fallback host.`
    : `Clearing removes ${hostLabel} and immediately stops previously sent open and click links on it from working, even if its DNS record stays in place. New emails fall back to the default tracking host.`;

  return (
    <ActionDialog
      actionLabel="Clear domain"
      busy={busy}
      description={description}
      destructive
      finalFocus={finalFocus}
      formId={formId}
      onExited={onExited}
      onOpenChange={onOpenChange}
      open={open}
      title="Clear tracking domain?"
    >
      <form
        id={formId}
        onSubmit={(event) => {
          event.preventDefault();
          onConfirm();
        }}
      >
        {error === null ? null : (
          <Banner
            role="alert"
            title={saveErrorMessage(error, "clear")}
            variant="error"
          />
        )}
      </form>
    </ActionDialog>
  );
};

const useTrackingDomainConnectFlow = ({
  canManage,
  domainConnectEnabled,
  domainConnectError,
  domainConnectState,
  editing,
  hosted,
  instanceFailed,
  onClearDomainConnectSearch,
  onDomainConnectRedirect,
  organizationId,
  toasts,
  trackingDomain,
  verified,
  waitingForInstance,
}: {
  readonly canManage: boolean;
  readonly domainConnectEnabled: boolean;
  readonly domainConnectError: string | undefined;
  readonly domainConnectState: string | undefined;
  readonly editing: boolean;
  readonly hosted: boolean;
  readonly instanceFailed: boolean;
  readonly onClearDomainConnectSearch: (() => void) | undefined;
  readonly onDomainConnectRedirect: (url: string) => void;
  readonly organizationId: Organization["id"];
  readonly toasts: ReturnType<typeof useConfirmationToast>;
  readonly trackingDomain: string | null;
  readonly verified: boolean;
  readonly waitingForInstance: boolean;
}) => {
  const startDomainConnect = useStartTrackingDomainConnect(organizationId);

  const completeDomainConnect =
    useCompleteTrackingDomainConnect(organizationId);

  const handledCallbackRef = useRef<string | null>(null);
  const [banner, setBanner] = useState<DomainConnectBannerState | null>(null);

  const query = useTrackingDomainConnect(
    organizationId,
    trackingDomain,
    canManage &&
      !editing &&
      trackingDomain !== null &&
      !verified &&
      domainConnectEnabled
  );

  const { mutate: runComplete } = completeDomainConnect;

  useEffect(() => {
    if (domainConnectError !== undefined) {
      const marker = `error:${domainConnectError}`;

      if (handledCallbackRef.current !== marker) {
        handledCallbackRef.current = marker;
        setBanner({
          detail: domainConnectCallbackErrorMessage(domainConnectError),
          kind: "error",
          title: "Domain Connect was not completed",
        });
        onClearDomainConnectSearch?.();
      }

      return;
    }

    if (
      domainConnectState === undefined ||
      !canManage ||
      trackingDomain === null ||
      waitingForInstance ||
      instanceFailed
    ) {
      return;
    }

    const marker = `state:${domainConnectState}`;

    if (handledCallbackRef.current === marker) {
      return;
    }

    handledCallbackRef.current = marker;
    setBanner({ kind: "verifying" });
    onClearDomainConnectSearch?.();

    runComplete(domainConnectState, {
      onError: (error) => {
        setBanner({
          detail: domainConnectErrorMessage(error),
          kind: "error",
          title: "Couldn’t finish Domain Connect check",
        });
      },
      onSuccess: (result) => {
        if (result.organization.trackingDomainVerifiedAt === null) {
          setBanner({
            kind: "confirmed",
            providerName: result.providerName,
          });
        } else {
          setBanner(null);
          toasts.add({
            description: verifiedHttpsCopy(hosted),
            title: "Tracking domain verified",
          });
        }
      },
    });
  }, [
    canManage,
    domainConnectError,
    domainConnectState,
    hosted,
    instanceFailed,
    onClearDomainConnectSearch,
    runComplete,
    toasts,
    trackingDomain,
    waitingForInstance,
  ]);

  const handleStart = () => {
    if (startDomainConnect.isPending) {
      return;
    }

    setBanner(null);
    startDomainConnect.mutate(undefined, {
      onError: (error) => {
        setBanner({
          detail: domainConnectErrorMessage(error),
          kind: "error",
          title: "Couldn’t start Domain Connect",
        });
      },
      onSuccess: (result) => {
        onDomainConnectRedirect(result.url);
      },
    });
  };

  return {
    banner,
    clearBanner: () => setBanner(null),
    handleStart,
    provider: query.data?.available === true ? query.data.providerName : null,
    starting: startDomainConnect.isPending,
  };
};

const TrackingDomainLoadFailed = ({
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
          description="Tracked links and open pixels use this domain instead of the app’s own address."
          title={t("trackingDomainPageTitle")}
        />
        <div className="mt-6">
          <TableRegion label={t("trackingDomainPageTitle")}>
            <LoadFailed
              onRetry={onRetry}
              retrying={retrying}
              title={t("trackingDomainLoadFailed")}
            />
          </TableRegion>
        </div>
      </div>
    </PageFrame>
  );
};

const headerTitleFor = (
  trackingDomain: string | null,
  editing: boolean,
  defaultTitle: string
) => (trackingDomain !== null && !editing ? trackingDomain : defaultTitle);

const TrackingDomainHeaderActions = ({
  returnToCampaign,
  verified,
}: {
  readonly returnToCampaign: CampaignId | undefined;
  readonly verified: boolean;
}) => {
  const t = useT("settings");

  return returnToCampaign === undefined ? null : (
    <LinkButton
      href={`/campaigns/${returnToCampaign}`}
      variant={verified ? "primary" : "secondary"}
    >
      {t("orgBackToCampaign")}
    </LinkButton>
  );
};

const resolveCloudflareFinalFocusTarget = ({
  detectedHost,
  domainConnectProvider,
  verified,
}: {
  readonly detectedHost: Parameters<typeof dnsHostMeta>[0];
  readonly domainConnectProvider: string | null;
  readonly verified: boolean;
}) => {
  if (verified) {
    return "verified" as const;
  }

  if (
    domainConnectProvider === null &&
    allowsCloudflareTokenAction(detectedHost)
  ) {
    return "cloudflare" as const;
  }

  return "step-2" as const;
};

/**
 * Dedicated `/settings/tracking-domain` guided setup page: two-step `StepBlock`
 * flow for choosing a tracking hostname and pointing its CNAME record, Domain
 * Connect 1-click DNS setup with ephemeral Cloudflare token fallback, live
 * verification with 60-second foreground polling, calm verified card, and
 * explicit verification-reset warning when editing a verified hostname.
 */
export const TrackingDomainPage = ({
  domainConnectError,
  domainConnectState,
  onClearDomainConnectSearch,
  onDomainConnectRedirect = openHttpsRedirect,
  organization,
  returnToCampaign,
}: {
  readonly domainConnectError?: string;
  readonly domainConnectState?: string;
  readonly onClearDomainConnectSearch?: () => void;
  readonly onDomainConnectRedirect?: (url: string) => void;
  readonly organization: Organization;
  readonly returnToCampaign?: CampaignId;
}) => {
  const canManage = hasRole(organization.role, "admin");
  const t = useT("settings");
  const tCommon = useT("common");
  const instanceStatus = useInstanceStatus();
  const hosted = instanceStatus.data?.hosted === true;

  const domainConnectEnabled =
    instanceStatus.data?.domainConnectEnabled === true;

  const update = useUpdateTrackingDomain(organization.id);
  const verify = useVerifyTrackingDomain(organization.id);
  const toasts = useConfirmationToast();
  const cloudflareDialog = useDialog();
  const clearDialog = useDialog();
  const clearFormId = useId();
  const clearButtonRef = useRef<HTMLButtonElement>(null);
  const cloudflareButtonRef = useRef<HTMLButtonElement>(null);
  const now = useNow();
  const [editing, setEditing] = useState(false);
  const [saveAction, setSaveAction] = useState<"clear" | "save">("save");

  const [clearDialogDomain, setClearDialogDomain] = useState<string | null>(
    null
  );

  const { trackingDomain } = organization;

  const verified =
    trackingDomain !== null && organization.trackingDomainVerifiedAt !== null;

  const lastCheck = organization.trackingDomainLastCheck;

  const waitingForInstance = loadingFirstTime(instanceStatus);
  const instanceFailed = failedWithoutRealData(instanceStatus);

  const domainConnect = useTrackingDomainConnectFlow({
    canManage,
    domainConnectEnabled,
    domainConnectError,
    domainConnectState,
    editing,
    hosted,
    instanceFailed,
    onClearDomainConnectSearch,
    onDomainConnectRedirect,
    organizationId: organization.id,
    toasts,
    trackingDomain,
    verified,
    waitingForInstance,
  });

  const focus = useTrackingDomainFocus({
    cloudflareOpen: cloudflareDialog.open,
    editing,
    trackingDomain,
    verified,
    waitingForInstance,
  });

  const cnameTarget =
    lastCheck?.cnameTarget ?? instanceStatus.data?.trackingCnameTarget ?? null;

  const { isPending: checking, mutate: runVerify } = verify;

  const checkNow = useCallback(() => {
    runVerify();
  }, [runVerify]);

  const checkNowWithToast = () => {
    if (checking) {
      return;
    }

    runVerify(undefined, {
      onSuccess: (updated) => {
        toasts.add(verifyToastFor(updated, hosted));
      },
    });
  };

  useTrackingDomainPolling({
    canManage,
    checking,
    checkNow,
    editing,
    error: verify.error,
    paused: waitingForInstance || instanceFailed,
    trackingDomain,
    unchecked: lastCheck === null,
    verified,
  });

  if (waitingForInstance) {
    return <PageAreaLoading label={t("trackingDomainLoading")} />;
  }

  if (instanceFailed) {
    return (
      <TrackingDomainLoadFailed
        onRetry={() => {
          void instanceStatus.refetch();
        }}
        retrying={instanceStatus.isFetching}
      />
    );
  }

  const handleSaveDomain = (nextDomain: string) => {
    if (update.isPending) {
      return;
    }

    const wasVerified = verified && nextDomain !== trackingDomain;

    setSaveAction("save");
    update.mutate(nextDomain, {
      onSuccess: (updated) => {
        focus.requestFocus(
          updated.trackingDomainVerifiedAt === null ? "step-2" : "verified"
        );
        setEditing(false);
        verify.reset();
        toasts.add({
          title: wasVerified
            ? "Saved new tracking domain"
            : "Saved the tracking domain",
        });
      },
    });
  };

  const handleClearDomain = () => {
    if (update.isPending) {
      return;
    }

    setSaveAction("clear");
    update.mutate(null, {
      onSuccess: () => {
        clearDialog.handleOpenChange(false);
        focus.requestFocus("input");
        setEditing(false);
        verify.reset();
        toasts.add({ title: "Cleared the tracking domain" });
      },
    });
  };

  const handleClearDialogOpenChange = (nextOpen: boolean) => {
    if (!nextOpen) {
      update.reset();
    }

    clearDialog.handleOpenChange(nextOpen);
  };

  const openClearDialog = () => {
    setClearDialogDomain(trackingDomain);
    setSaveAction("clear");
    update.reset();
    clearDialog.setOpen(true);
  };

  const handleStartEditing = () => {
    update.reset();
    verify.reset();
    domainConnect.clearBanner();
    focus.requestFocus("input");
    setEditing(true);
  };

  const handleCancelEditing = () => {
    update.reset();
    focus.requestFocus("change-domain");
    setEditing(false);
  };

  const firstCheckRunning = isFirstCheckRunning({
    canManage,
    checking,
    lastCheck,
    trackingDomain,
    verifyError: verify.error,
  });

  const headerTitle = headerTitleFor(
    trackingDomain,
    editing,
    t("trackingDomainPageTitle")
  );

  const headerDescription = headerDescriptionFor({
    canManage,
    checking,
    editing,
    firstCheckRunning,
    hosted,
    lastCheck,
    now,
    trackingDomain,
    verified,
  });

  const { clearError, clearing, saveError, saving } = saveActionState(
    saveAction,
    update
  );

  const renderAdminBody = () => {
    if (editing && trackingDomain !== null) {
      return (
        <div className="mt-8">
          <DomainEntryForm
            actionLabel={
              verified
                ? t("trackingDomainSaveResetAction")
                : t("trackingDomainSaveAction")
            }
            busy={saving}
            cancelLabel={
              verified
                ? t("trackingDomainKeepCurrentAction")
                : tCommon("cancel")
            }
            cnameTarget={cnameTarget}
            defaultValue={trackingDomain}
            error={saveError}
            hosted={hosted}
            inputRef={focus.domainInputRef}
            onCancel={handleCancelEditing}
            onClearError={() => {
              if (update.isError && !update.isPending) {
                update.reset();
              }
            }}
            onSubmit={handleSaveDomain}
            wasVerified={verified}
          />
        </div>
      );
    }

    if (trackingDomain === null) {
      return (
        <div className="mt-8 flex flex-col gap-8">
          <ol className="flex flex-col">
            <StepItem
              number={1}
              state="next"
              title={t("trackingDomainStep1Title")}
            >
              <p className="text-sm text-pretty text-kumo-subtle">
                Use a dedicated subdomain of your brand domain so links match
                who sent the email.
              </p>
              <DomainEntryForm
                actionLabel={t("trackingDomainSaveAction")}
                busy={saving}
                cnameTarget={cnameTarget}
                defaultValue=""
                error={saveError}
                hosted={hosted}
                inputRef={focus.domainInputRef}
                onClearError={() => {
                  if (update.isError && !update.isPending) {
                    update.reset();
                  }
                }}
                onSubmit={handleSaveDomain}
                wasVerified={false}
              />
            </StepItem>
            <StepItem
              last
              mutedTitle
              number={2}
              state="later"
              title={t("trackingDomainStep2Title")}
            >
              <p className="text-sm text-pretty text-kumo-subtle">
                After you save a hostname, Mailquilt gives you the CNAME record
                to add at your DNS host and checks the CNAME record.
              </p>
            </StepItem>
          </ol>
        </div>
      );
    }

    if (verified) {
      return (
        <VerifiedTrackingDomainCard
          actions={
            <>
              <BusyButton
                busy={checking}
                busyLabel={t("domainsChecking")}
                onClick={checkNowWithToast}
                size="sm"
                type="button"
                variant="secondary"
              >
                {t("domainsCheckNow")}
              </BusyButton>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  disabled={update.isPending}
                  onClick={handleStartEditing}
                  ref={focus.changeDomainButtonRef}
                  size="sm"
                  type="button"
                  variant="secondary"
                >
                  {t("trackingDomainChangeAction")}
                </Button>
                <Button
                  disabled={clearing}
                  onClick={openClearDialog}
                  ref={clearButtonRef}
                  size="sm"
                  type="button"
                  variant="secondary"
                >
                  {t("trackingDomainClearAction")}
                </Button>
              </div>
            </>
          }
          cnameTarget={cnameTarget}
          domainConnectBanner={domainConnect.banner}
          headingRef={focus.verifiedHeadingRef}
          hosted={hosted}
          lastCheck={lastCheck}
          now={now}
          trackingDomain={trackingDomain}
          verifyError={verify.error}
        />
      );
    }

    return (
      <UnverifiedTrackingDomainSteps
        canManage={canManage}
        changeDomainButtonRef={focus.changeDomainButtonRef}
        checking={checking}
        clearButtonRef={clearButtonRef}
        clearing={clearing}
        cloudflareButtonRef={cloudflareButtonRef}
        cnameTarget={cnameTarget}
        domainConnectBanner={domainConnect.banner}
        domainConnectProvider={domainConnect.provider}
        firstCheckRunning={firstCheckRunning}
        hosted={hosted}
        lastCheck={lastCheck}
        now={now}
        onChangeDomain={handleStartEditing}
        onCheckNow={checkNowWithToast}
        onClearDomain={openClearDialog}
        onOpenCloudflare={() => cloudflareDialog.setOpen(true)}
        onStartDomainConnect={domainConnect.handleStart}
        startingDomainConnect={domainConnect.starting}
        step2HeadingRef={focus.step2HeadingRef}
        trackingDomain={trackingDomain}
        updating={update.isPending}
        verifyError={verify.error}
      />
    );
  };

  const cloudflareFocusTarget = resolveCloudflareFinalFocusTarget({
    detectedHost: lastCheck?.dnsHost,
    domainConnectProvider: domainConnect.provider,
    verified,
  });

  return (
    <PageFrame>
      <div className="mq-capped">
        <PageHeader
          actions={
            <TrackingDomainHeaderActions
              returnToCampaign={returnToCampaign}
              verified={verified}
            />
          }
          description={
            <>
              {headerDescription}{" "}
              <a
                className="inline-flex min-h-6 items-center gap-1 font-medium text-kumo-strong underline underline-offset-2 hover:text-kumo-default focus-visible:rounded focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-kumo-focus"
                href="https://mailquilt.com/docs/deliverability/tracking-domains"
                rel="noopener noreferrer"
                target="_blank"
              >
                {t("domainsReadGuide")}
                <ArrowSquareOutIcon
                  aria-hidden="true"
                  className="size-3.5 shrink-0"
                />
                <span className="sr-only"> (opens in a new tab)</span>
              </a>
            </>
          }
          title={headerTitle}
        />
        {canManage ? (
          renderAdminBody()
        ) : (
          <MemberTrackingDomainView
            cnameTarget={cnameTarget}
            hosted={hosted}
            lastCheck={lastCheck}
            now={now}
            trackingDomain={trackingDomain}
            verified={verified}
          />
        )}
      </div>

      <ClearTrackingDomainDialog
        busy={clearing}
        domain={clearDialogDomain ?? trackingDomain}
        error={clearError}
        finalFocus={
          trackingDomain === null ? focus.domainInputRef : clearButtonRef
        }
        formId={clearFormId}
        hosted={hosted}
        key={clearDialog.key}
        onConfirm={handleClearDomain}
        onExited={clearDialog.handleExited}
        onOpenChange={handleClearDialogOpenChange}
        open={clearDialog.open}
      />

      <TrackingDomainCloudflareDialog
        finalFocus={
          {
            cloudflare: cloudflareButtonRef,
            "step-2": focus.step2HeadingRef,
            verified: focus.verifiedHeadingRef,
          }[cloudflareFocusTarget]
        }
        hosted={hosted}
        key={cloudflareDialog.key}
        onApplied={() => verify.reset()}
        onExited={cloudflareDialog.handleExited}
        onOpenChange={cloudflareDialog.handleOpenChange}
        open={cloudflareDialog.open}
        organization={organization}
        trackingDomain={trackingDomain ?? ""}
      />
    </PageFrame>
  );
};
