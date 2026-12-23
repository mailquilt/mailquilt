import { Banner, Button, Input } from "@cloudflare/kumo";
import { DomainName } from "@repo/domain";
import type { Organization, SendingDomain } from "@repo/domain";
import { Option, Schema } from "effect";
import { useId, useState } from "react";

import { matchApiError, rateLimitedMessage } from "../api-errors.ts";
import { StepBlock } from "../brand/quilt-block.tsx";
import type { StepState } from "../brand/quilt-block.tsx";
import { Breakable } from "../layout/breakable.tsx";
import { useUpdateTrackingDomain } from "../organizations/organizations.tsx";
import { CopyValue, MarkBlock } from "./domain-status.tsx";
import {
  formatRecordNameForHost,
  isTrackingDomainInZone,
} from "./registrar-format.ts";

const BODY = "text-base text-pretty text-(--mq-body)";

const FIELD =
  "w-full font-mono max-sm:h-11 max-sm:text-lg pointer-coarse:h-11 pointer-coarse:text-lg";

const INLINE_LINK =
  "inline-flex min-h-6 items-center font-medium text-kumo-strong underline decoration-kumo-line underline-offset-4 hover:decoration-current focus-visible:rounded-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-kumo-focus";

const STEP_NOTE: Record<StepState, string> = {
  done: ", done: ",
  later: ": ",
  next: ", next: ",
  waiting: ", missing: ",
};

const decodeDomain = Schema.decodeUnknownOption(DomainName);

const updateErrorMessage = (error: Error, action: "remove" | "save") =>
  matchApiError(error, {
    fallback:
      action === "remove"
        ? "Mailquilt couldn’t remove the tracking domain. Check your connection, then try again."
        : "Mailquilt couldn’t save the tracking domain. Check your connection, then try again.",
    overrides: {
      InsufficientRole:
        "Only an organization owner or admin can change the tracking domain.",
      RateLimited: (failure) => rateLimitedMessage(failure),
      TrackingDomainUnavailable:
        "That tracking domain isn’t available. Choose a different domain.",
    },
  });

const TrackingDomainLink = ({ children }: { readonly children: string }) => (
  <a className={INLINE_LINK} href="/settings/tracking-domain">
    {children}
  </a>
);

const PendingTrackingCard = ({
  busy,
  canManage,
  displayName,
  onChange,
  onRemove,
  trackingCnameTarget,
}: {
  readonly busy: boolean;
  readonly canManage: boolean;
  readonly displayName: string;
  readonly onChange: () => void;
  readonly onRemove: () => void;
  readonly trackingCnameTarget: string;
}) => (
  <div className="flex min-w-0 flex-col gap-3.5 rounded-xl bg-kumo-base px-4 py-3.5 ring ring-kumo-hairline max-sm:px-3.5 max-sm:py-3">
    <p className="flex items-start gap-2 text-sm text-pretty text-kumo-default">
      <span className="flex h-lh items-center">
        <MarkBlock mark="pending" />
      </span>
      <span className="font-medium">Pending CNAME verification</span>
    </p>
    <dl className="grid grid-cols-[4rem_minmax(0,1fr)] items-start gap-x-4 gap-y-3 text-sm max-sm:grid-cols-[minmax(0,1fr)] max-sm:gap-y-1 max-sm:[&_dd]:mb-2.5 max-sm:[&_dd:last-child]:mb-0">
      <dt className="text-kumo-subtle">Type</dt>
      <dd className="font-medium text-kumo-strong">CNAME</dd>
      <dt className="pt-2 text-kumo-subtle max-sm:pt-0">Name</dt>
      <dd className="min-w-0">
        <CopyValue label="tracking domain CNAME name" text={displayName} />
      </dd>
      <dt className="pt-2 text-kumo-subtle max-sm:pt-0">Value</dt>
      <dd className="min-w-0">
        <CopyValue
          label="tracking domain CNAME value"
          text={trackingCnameTarget}
        />
      </dd>
    </dl>
    {canManage ? (
      <div className="flex flex-wrap items-center gap-3 border-t border-kumo-hairline pt-3">
        <Button
          disabled={busy}
          onClick={onChange}
          size="sm"
          type="button"
          variant="secondary"
        >
          Change
        </Button>
        <Button
          disabled={busy}
          onClick={onRemove}
          size="sm"
          type="button"
          variant="ghost"
        >
          Remove
        </Button>
        <TrackingDomainLink>Verify in Tracking domain</TrackingDomainLink>
      </div>
    ) : null}
  </div>
);

const OtherZoneNotice = ({
  existing,
  verified,
}: {
  readonly existing: string;
  readonly verified: boolean;
}) => (
  <Banner variant={verified ? "alert" : "secondary"}>
    <div className="flex min-w-0 flex-1 flex-col gap-1.5 text-sm text-pretty">
      <p className="font-medium text-kumo-strong">
        {verified ? (
          <>
            Your organization already uses{" "}
            <span className="mq-inline-mono">
              <Breakable value={existing} />
            </span>{" "}
            (Verified) across all sending domains.
          </>
        ) : (
          <>
            Your organization already has{" "}
            <span className="mq-inline-mono">
              <Breakable value={existing} />
            </span>{" "}
            pending verification across all sending domains.
          </>
        )}
      </p>
      <p className="text-kumo-subtle">
        Each organization shares one tracking domain. Manage or replace it in{" "}
        <TrackingDomainLink>Settings › Tracking domain</TrackingDomainLink>.
      </p>
    </div>
  </Banner>
);

const VerifiedTrackingSummary = ({
  existing,
}: {
  readonly existing: string;
}) => (
  <div className="flex flex-col gap-2 text-sm">
    <p className="flex items-start gap-2.5 text-kumo-default">
      <span className="flex h-lh shrink-0 items-center">
        <MarkBlock mark="pass" />
      </span>
      <span className="min-w-0">
        <span className="font-medium text-kumo-strong">Verified:</span>{" "}
        <span className="mq-inline-mono">
          <Breakable value={existing} />
        </span>
      </span>
    </p>
    <TrackingDomainLink>Manage tracking domain</TrackingDomainLink>
  </div>
);

const TrackingHostnameForm = ({
  busy,
  defaultSuggestion,
  draft,
  editing,
  errorId,
  inputId,
  onCancel,
  onDraftChange,
  onSubmit,
  validationError,
}: {
  readonly busy: boolean;
  readonly defaultSuggestion: string;
  readonly draft: string;
  readonly editing: boolean;
  readonly errorId: string;
  readonly inputId: string;
  readonly onCancel: () => void;
  readonly onDraftChange: (value: string) => void;
  readonly onSubmit: () => void;
  readonly validationError: string | undefined;
}) => {
  let submitLabel = editing ? "Save hostname" : "Include CNAME";

  if (busy) {
    submitLabel = "Saving…";
  }

  return (
    <form
      className="flex max-w-[35rem] flex-col gap-3"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();

        if (!busy) {
          onSubmit();
        }
      }}
    >
      <div className="flex flex-wrap items-end gap-2.5 max-sm:flex-col max-sm:items-stretch">
        <div className="min-w-[14rem] flex-1">
          <Input
            aria-describedby={
              validationError === undefined ? undefined : errorId
            }
            aria-invalid={validationError !== undefined || undefined}
            autoCapitalize="none"
            autoComplete="off"
            className={FIELD}
            id={inputId}
            label="Tracking domain hostname"
            onChange={(event) => onDraftChange(event.target.value)}
            placeholder={defaultSuggestion}
            size="base"
            spellCheck={false}
            type="text"
            value={draft}
          />
        </div>
        <div className="flex shrink-0 items-center gap-2 max-sm:flex-wrap">
          <Button
            aria-disabled={busy || undefined}
            className="max-sm:h-11 pointer-coarse:h-11"
            size="base"
            type="submit"
            variant="secondary"
          >
            {submitLabel}
          </Button>
          {editing ? (
            <Button
              className="max-sm:h-11 pointer-coarse:h-11"
              disabled={busy}
              onClick={onCancel}
              size="base"
              type="button"
              variant="ghost"
            >
              Cancel
            </Button>
          ) : null}
        </div>
      </div>
      {validationError === undefined ? null : (
        <p className="text-sm text-kumo-danger" id={errorId} role="alert">
          {validationError}
        </p>
      )}
    </form>
  );
};

const renderStepBody = ({
  busy,
  canManage,
  defaultSuggestion,
  dnsHost,
  draft,
  editing,
  errorId,
  existing,
  inSameZone,
  inputId,
  onCancel,
  onChange,
  onDraftChange,
  onRemove,
  onSubmit,
  showFullNames,
  trackingCnameTarget,
  validationError,
  verified,
  zoneApex,
}: {
  readonly busy: boolean;
  readonly canManage: boolean;
  readonly defaultSuggestion: string;
  readonly dnsHost: SendingDomain["check"] extends infer T
    ? T extends { readonly dnsHost: infer H }
      ? H | undefined
      : undefined
    : undefined;
  readonly draft: string;
  readonly editing: boolean;
  readonly errorId: string;
  readonly existing: string | null;
  readonly inSameZone: boolean;
  readonly inputId: string;
  readonly onCancel: () => void;
  readonly onChange: () => void;
  readonly onDraftChange: (value: string) => void;
  readonly onRemove: () => void;
  readonly onSubmit: () => void;
  readonly showFullNames: boolean;
  readonly trackingCnameTarget: string;
  readonly validationError: string | undefined;
  readonly verified: boolean;
  readonly zoneApex: string | null;
}) => {
  if (existing !== null && !inSameZone) {
    return <OtherZoneNotice existing={existing} verified={verified} />;
  }

  if (verified && existing !== null) {
    return <VerifiedTrackingSummary existing={existing} />;
  }

  if (existing !== null && !editing) {
    const displayName = formatRecordNameForHost(
      existing,
      zoneApex,
      dnsHost,
      showFullNames
    );

    return (
      <>
        <p className="max-w-[42rem] text-sm text-pretty text-kumo-subtle">
          Included in{" "}
          <strong className="font-medium text-kumo-strong">
            Add records to Cloudflare
          </strong>{" "}
          and{" "}
          <strong className="font-medium text-kumo-strong">
            Download BIND file
          </strong>{" "}
          above.
        </p>
        <PendingTrackingCard
          busy={busy}
          canManage={canManage}
          displayName={displayName}
          onChange={onChange}
          onRemove={onRemove}
          trackingCnameTarget={trackingCnameTarget}
        />
      </>
    );
  }

  if (canManage) {
    return (
      <TrackingHostnameForm
        busy={busy}
        defaultSuggestion={defaultSuggestion}
        draft={draft}
        editing={editing}
        errorId={errorId}
        inputId={inputId}
        onCancel={onCancel}
        onDraftChange={onDraftChange}
        onSubmit={onSubmit}
        validationError={validationError}
      />
    );
  }

  return (
    <p className="max-w-[42rem] text-sm text-pretty text-kumo-subtle">
      No tracking domain is configured yet. Ask an organization owner or admin
      to add one here or in{" "}
      <TrackingDomainLink>Settings › Tracking domain</TrackingDomainLink>.
    </p>
  );
};

/**
 * Optional Step 4 inside a Sending Domain's DNS checklist on hosted installs
 * when a tracking CNAME target is configured. Reuses the organization's single
 * tracking domain and warns before overwriting a verified domain elsewhere.
 */
export const DomainTrackingStep = ({
  canManage,
  domain,
  organization,
  showFullNames,
  trackingCnameTarget,
}: {
  readonly canManage: boolean;
  readonly domain: SendingDomain;
  readonly organization: Organization;
  readonly showFullNames: boolean;
  readonly trackingCnameTarget: string;
}) => {
  const inputId = useId();
  const errorId = useId();
  const update = useUpdateTrackingDomain(organization.id);
  const dnsHost = domain.check?.dnsHost;
  const zoneApex = domain.check?.dnsZoneApex ?? null;
  const defaultSuggestion = `track.${domain.domain}`;

  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(defaultSuggestion);
  const [validationError, setValidationError] = useState<string>();
  const [lastAction, setLastAction] = useState<"remove" | "save">("save");

  const existing = organization.trackingDomain;

  const verified =
    existing !== null && organization.trackingDomainVerifiedAt !== null;

  const inSameZone =
    existing !== null &&
    isTrackingDomainInZone(existing, domain.domain, zoneApex);

  const stepState: StepState = verified && inSameZone ? "done" : "later";

  const saveDomain = (nextValue: string) => {
    const parsed = decodeDomain(nextValue.trim().toLowerCase());

    if (Option.isNone(parsed)) {
      setValidationError("Enter a valid hostname like track.example.com.");

      return;
    }

    setValidationError(undefined);
    setLastAction("save");
    update.mutate(parsed.value, {
      onSuccess: () => {
        setEditing(false);
      },
    });
  };

  const removeDomain = () => {
    setValidationError(undefined);
    setLastAction("remove");
    update.mutate(null, {
      onSuccess: () => {
        setDraft(defaultSuggestion);
        setEditing(false);
      },
    });
  };

  const openChangeForm = () => {
    setDraft(existing ?? defaultSuggestion);
    setValidationError(undefined);
    update.reset();
    setEditing(true);
  };

  const body = renderStepBody({
    busy: update.isPending,
    canManage,
    defaultSuggestion,
    dnsHost,
    draft,
    editing,
    errorId,
    existing,
    inSameZone,
    inputId,
    onCancel: () => {
      setEditing(false);
      setValidationError(undefined);
    },
    onChange: openChangeForm,
    onDraftChange: (value) => {
      setDraft(value);
      setValidationError(undefined);

      if (update.error !== null && !update.isPending) {
        update.reset();
      }
    },
    onRemove: removeDomain,
    onSubmit: () => saveDomain(draft),
    showFullNames,
    trackingCnameTarget,
    validationError,
    verified,
    zoneApex,
  });

  return (
    <li className="relative grid grid-cols-[2.5rem_minmax(0,1fr)] gap-x-5 max-sm:grid-cols-1 max-sm:gap-y-3">
      <span className="contents max-sm:hidden">
        <StepBlock number={4} state={stepState} />
      </span>
      <div className="flex min-w-0 flex-col gap-3 pt-1.5 max-sm:pt-0">
        <div className="flex items-start gap-3">
          <span className="hidden shrink-0 max-sm:inline-flex">
            <StepBlock number={4} state={stepState} />
          </span>
          <h2
            className="rounded-sm font-display text-display-xs font-semibold text-kumo-strong outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-kumo-focus"
            tabIndex={-1}
          >
            <span className="sr-only">Step 4{STEP_NOTE[stepState]}</span>
            Add a tracking domain{" "}
            <span className="font-normal text-kumo-subtle">(optional)</span>
          </h2>
        </div>
        <p className={`max-w-[42rem] ${BODY}`}>
          Tracks opens and clicks from your own subdomain by pointing a CNAME
          record to{" "}
          <span className="mq-inline-mono">
            <Breakable value={trackingCnameTarget} />
          </span>
          .
        </p>
        {update.error === null ? null : (
          <Banner
            role="alert"
            title={updateErrorMessage(update.error, lastAction)}
            variant="error"
          />
        )}
        {body}
      </div>
    </li>
  );
};
