import { Banner, Button } from "@cloudflare/kumo";
import { Dialog } from "@cloudflare/kumo/primitives/dialog";
import { Drawer } from "@cloudflare/kumo/primitives/drawer";
import type {
  CampaignId,
  OrganizationId,
  ProofingStatus,
  ProofingVersionSummary,
  PublicShareLinkSummary,
} from "@repo/domain";
import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

import { matchApiError } from "../api-errors.ts";
import { failedWithoutRealData, loadingFirstTime } from "../api.ts";
import { QuiltStatusBlock } from "../brand/quilt-block.tsx";
import type { QuiltStatusTone } from "../brand/quilt-block.tsx";
import { formatMoment } from "../campaigns/campaign-dates.ts";
import { useT } from "../i18n/i18n-context.tsx";
import { ArrowSquareOutIcon, CopyIcon } from "../icons/icons.tsx";
import { ActionDialog, useDialog } from "../layout/action-dialog.tsx";
import { BusyButton } from "../layout/busy-button.tsx";
import {
  DESKTOP,
  isDesktopNow,
  isReachableFocusTarget,
} from "../layout/dialog-helpers.ts";
import { PatchLoader } from "../layout/empty-state.tsx";
import { useConfirmationToast, useProblemToast } from "../layout/toast.tsx";
import {
  useCreateLiveReportLink,
  useCreateProofingLink,
  useProofingStatus,
  useRevokeLiveReportLink,
  useRevokeProofingLink,
} from "./proofing-api.ts";
import type { ProofingTarget } from "./proofing-api.ts";

const SHEET_MOTION = "mq-sheet-motion";

const subscribeToDesktop = (onChange: () => void) => {
  const query = window.matchMedia(DESKTOP);
  query.addEventListener("change", onChange);

  return () => query.removeEventListener("change", onChange);
};

const isDesktopWhilePrerendering = () => false;

const resolveFinalFocus = (target: HTMLElement | null) =>
  isReachableFocusTarget(target)
    ? target
    : document.querySelector<HTMLElement>("#main");

const shareErrorMessage = (error: Error, fallback: string) =>
  matchApiError(error, {
    fallback,
    overrides: {
      BillingAccountReadOnly:
        "This billing account is in read-only mode. Reactivate your plan to manage share links.",
      ProofingNotAvailable:
        "A share link isn’t available for this item right now.",
      SignInRequired: "You’ve been signed out. Sign in again and try again.",
    },
  });

interface VersionStatusPresentation {
  readonly label: string;
  readonly subtext: string;
  readonly tone: QuiltStatusTone;
}

const versionStatusPresentation = (
  version: ProofingVersionSummary,
  latestVersionNumber: number | undefined,
  labels: {
    readonly approved: string;
    readonly awaiting: string;
    readonly invalidated: string;
    readonly superseded: string;
  }
) => {
  const { approval } = version;

  if (approval !== null && approval.invalidatedAt === null) {
    const emailPart =
      approval.approverEmail === null ? "" : ` (${approval.approverEmail})`;

    return {
      label: labels.approved,
      subtext: `Signed off by ${approval.approverName}${emailPart} ${formatMoment(approval.approvedAt)} · Fingerprint ${approval.verificationId}`,
      tone: "ink",
    } satisfies VersionStatusPresentation;
  }

  if (approval !== null && approval.invalidatedAt !== null) {
    return {
      label: labels.invalidated,
      subtext: `Cleared ${formatMoment(approval.invalidatedAt)} · Previously approved by ${approval.approverName}`,
      tone: "slot-warn",
    } satisfies VersionStatusPresentation;
  }

  if (version.versionNumber === latestVersionNumber) {
    return {
      label: labels.awaiting,
      subtext: `Current version · Fingerprint ${version.verificationId}`,
      tone: "slot",
    } satisfies VersionStatusPresentation;
  }

  return {
    label: labels.superseded,
    subtext: `Snapshot ${formatMoment(version.createdAt)} · Fingerprint ${version.verificationId}`,
    tone: "grey",
  } satisfies VersionStatusPresentation;
};

const VersionHistoryList = ({
  versions,
}: {
  readonly versions: readonly ProofingVersionSummary[];
}) => {
  const tSending = useT("sending");

  if (versions.length === 0) {
    return null;
  }

  const latestVersionNumber = versions[0]?.versionNumber;

  const statusLabels = {
    approved: tSending("proofingShareVersionStatusApproved"),
    awaiting: tSending("proofingShareVersionStatusAwaiting"),
    invalidated: tSending("proofingShareVersionStatusInvalidated"),
    superseded: tSending("proofingShareVersionStatusSuperseded"),
  };

  return (
    <section className="flex flex-col gap-2">
      <h3 className="text-xs font-medium text-kumo-subtle">
        {tSending("proofingShareVersionHistoryHeading")}
      </h3>
      <ul className="divide-y divide-kumo-hairline rounded-lg border border-kumo-hairline bg-kumo-base">
        {versions.map((version) => {
          const presentation = versionStatusPresentation(
            version,
            latestVersionNumber,
            statusLabels
          );

          return (
            <li className="px-3.5 py-3" key={version.id}>
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <QuiltStatusBlock tone={presentation.tone} />
                <span className="font-mono text-xs font-semibold text-kumo-strong tabular-nums">
                  {`v${version.versionNumber}`}
                </span>
                <span className="font-medium text-kumo-strong">
                  {presentation.label}
                </span>
              </div>
              <p className="mt-1.5 pl-5 text-xs leading-snug text-kumo-subtle">
                {presentation.subtext}
              </p>
            </li>
          );
        })}
      </ul>
    </section>
  );
};

const ShareLinkBox = ({
  helperText,
  label,
  link,
  onCopy,
  openLabel,
}: {
  readonly helperText: string;
  readonly label: string;
  readonly link: PublicShareLinkSummary;
  readonly onCopy: () => void;
  readonly openLabel: string;
}) => {
  const tCommon = useT("common");
  const tSending = useT("sending");
  const labelId = useId();

  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-xs font-medium text-kumo-subtle" id={labelId}>
        {label}
      </span>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <code
          className="mq-inline-mono flex h-9 min-w-0 items-center rounded-lg bg-kumo-recessed px-3 text-kumo-strong ring ring-kumo-hairline sm:flex-1 pointer-coarse:h-11"
          title={link.url}
        >
          <span className="block min-w-0 flex-1 truncate">{link.url}</span>
        </code>
        <Button
          className="shrink-0 whitespace-nowrap max-sm:h-11 max-sm:w-full max-sm:justify-center pointer-coarse:h-11"
          icon={<CopyIcon aria-hidden="true" size={16} />}
          onClick={onCopy}
          type="button"
          variant="secondary"
        >
          {tCommon("copy")}
        </Button>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 pt-0.5 text-xs text-kumo-subtle">
        <span>{helperText}</span>
        <a
          className="inline-flex min-h-6 shrink-0 items-center gap-1 font-medium text-kumo-strong underline decoration-kumo-line underline-offset-3 hover:decoration-current focus-visible:rounded-xs focus-visible:outline-2 focus-visible:outline-kumo-focus"
          href={link.url}
          rel="noopener noreferrer"
          target="_blank"
        >
          <span>{openLabel}</span>
          <ArrowSquareOutIcon aria-hidden="true" className="size-3.5" />
          <span className="sr-only">
            {tSending("proofingShareOpensNewTabSr")}
          </span>
        </a>
      </div>
    </div>
  );
};

const CompactLoadFailed = ({
  description,
  onRetry,
  restoreFocusTo,
  retrying,
  title,
}: {
  readonly description: string;
  readonly onRetry: () => void;
  readonly restoreFocusTo: React.RefObject<HTMLDivElement | null>;
  readonly retrying: boolean;
  readonly title: string;
}) => {
  const tCommon = useT("common");
  const tSending = useT("sending");
  const containerRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const node = containerRef.current;
    const restoreTarget = restoreFocusTo.current;

    return () => {
      if (node?.contains(document.activeElement)) {
        resolveFinalFocus(restoreTarget)?.focus({
          preventScroll: true,
        });
      }
    };
  }, [restoreFocusTo]);

  return (
    <div
      className="flex flex-col items-start gap-3 rounded-lg border border-kumo-hairline bg-kumo-recessed px-4 py-3.5"
      ref={containerRef}
      role="alert"
    >
      <div className="flex flex-col gap-1">
        <p className="text-sm font-semibold text-kumo-strong">{title}</p>
        <p className="text-xs leading-relaxed text-kumo-subtle">
          {description}
        </p>
      </div>
      <BusyButton
        busy={retrying}
        busyLabel={tSending("proofingShareTryingAgain")}
        onClick={onRetry}
        size="sm"
        type="button"
        variant="secondary"
      >
        {tCommon("tryAgain")}
      </BusyButton>
    </div>
  );
};

const activeRevokeDescription = ({
  mode,
  status,
}: {
  readonly mode: "live_report" | "proofing";
  readonly status: ProofingStatus | null | undefined;
}) => {
  if (mode === "live_report") {
    return "Anyone opening the existing report URL (active, aggregate metrics only) will immediately see an unavailable page. You can create a new link later.";
  }

  const currentVersion = status?.currentVersion?.versionNumber;

  let statusClause = "currently awaiting sign-off";

  if (status?.latestApproval !== null && status?.latestApproval !== undefined) {
    statusClause = `approved by ${status.latestApproval.approverName}`;
  }

  const detail =
    currentVersion === undefined
      ? statusClause
      : `v${currentVersion}, ${statusClause}`;

  return `Anyone opening the existing URL (${detail}) will immediately see an unavailable page. Existing comments and version history stay saved in Mailquilt.`;
};

const ShareLinkBody = ({
  activeLink,
  error,
  helperText,
  linkLabel,
  loadError,
  loadFailed,
  loading,
  mode,
  onCopy,
  onRetry,
  openLabel,
  popupRef,
  retrying,
  status,
}: {
  readonly activeLink: PublicShareLinkSummary | null;
  readonly error: string | null;
  readonly helperText: string;
  readonly linkLabel: string;
  readonly loadError: string | null;
  readonly loadFailed: boolean;
  readonly loading: boolean;
  readonly mode: "live_report" | "proofing";
  readonly onCopy: () => void;
  readonly onRetry: () => void;
  readonly openLabel: string;
  readonly popupRef: React.RefObject<HTMLDivElement | null>;
  readonly retrying: boolean;
  readonly status: ProofingStatus | null | undefined;
}) => {
  const tSending = useT("sending");
  let linkContent: React.ReactNode = null;

  if (loadFailed) {
    linkContent = (
      <CompactLoadFailed
        description={
          loadError ??
          "Mailquilt couldn’t reach its server. Check your connection, then try again."
        }
        onRetry={onRetry}
        restoreFocusTo={popupRef}
        retrying={retrying}
        title={
          mode === "live_report"
            ? tSending("proofingShareLiveReportLoadFailedTitle")
            : tSending("proofingShareProofingLoadFailedTitle")
        }
      />
    );
  } else if (loading && status === undefined) {
    linkContent = (
      <div className="flex items-center gap-2 py-2 text-sm text-kumo-subtle">
        <output aria-label={tSending("proofingShareLoadingLabel")}>
          <PatchLoader immediate size="sm" />
        </output>
        <span>{tSending("proofingShareLoadingText")}</span>
      </div>
    );
  } else if (activeLink !== null) {
    linkContent = (
      <ShareLinkBox
        helperText={helperText}
        label={linkLabel}
        link={activeLink}
        onCopy={onCopy}
        openLabel={openLabel}
      />
    );
  }

  const showHistory =
    mode === "proofing" &&
    !loadFailed &&
    status !== null &&
    status !== undefined &&
    status.versions.length > 0;

  if (error === null && linkContent === null && !showHistory) {
    return null;
  }

  return (
    <div className="mt-5 flex flex-col gap-5">
      {error === null ? null : (
        <Banner
          description={error}
          title={tSending("proofingShareUpdateFailedTitle")}
          variant="error"
        />
      )}
      {linkContent}
      {showHistory ? <VersionHistoryList versions={status.versions} /> : null}
    </div>
  );
};

const DesktopShareFooter = ({
  activeLink,
  busy,
  canCreate,
  canManage,
  createLabel,
  creating,
  onCreateLink,
  onRequestRevoke,
}: {
  readonly activeLink: PublicShareLinkSummary | null;
  readonly busy: boolean;
  readonly canCreate: boolean;
  readonly canManage: boolean;
  readonly createLabel: string;
  readonly creating: boolean;
  readonly onCreateLink: () => void;
  readonly onRequestRevoke: () => void;
}) => {
  const tCommon = useT("common");
  const tSending = useT("sending");
  let trailingAction: React.ReactNode = null;

  if (activeLink !== null) {
    trailingAction = (
      <Dialog.Close
        disabled={busy}
        render={<Button type="button" variant="secondary" />}
      >
        {tCommon("close")}
      </Dialog.Close>
    );
  } else if (canCreate) {
    trailingAction = (
      <BusyButton
        busy={creating}
        busyLabel={tSending("proofingShareCreatingLink")}
        onClick={onCreateLink}
        type="button"
        variant="primary"
      >
        {createLabel}
      </BusyButton>
    );
  }

  return (
    <div className="flex items-center justify-between gap-2 px-2 pt-2.5 pb-1">
      {activeLink !== null && canManage ? (
        <Button
          className="h-9 text-kumo-danger hover:bg-kumo-danger-tint"
          disabled={busy}
          onClick={onRequestRevoke}
          type="button"
          variant="ghost"
        >
          {tSending("proofingShareRevokeLink")}
        </Button>
      ) : (
        <Dialog.Close
          disabled={busy}
          render={<Button type="button" variant="secondary" />}
        >
          {tCommon("close")}
        </Dialog.Close>
      )}
      {trailingAction}
    </div>
  );
};

const ShareDialogSurface = ({
  activeLink,
  busy,
  canManage,
  creating,
  description,
  error,
  finalFocus,
  helperText,
  linkLabel,
  loadError,
  loadFailed,
  loading,
  mode,
  onCopy,
  onCreateLink,
  onExited,
  onOpenChange,
  onRequestRevoke,
  onRetry,
  open,
  openLabel,
  popupRef,
  retrying,
  shouldRestoreFocus,
  status,
  title,
}: {
  readonly activeLink: PublicShareLinkSummary | null;
  readonly busy: boolean;
  readonly canManage: boolean;
  readonly creating: boolean;
  readonly description: string;
  readonly error: string | null;
  readonly finalFocus: React.RefObject<HTMLElement | null>;
  readonly helperText: string;
  readonly linkLabel: string;
  readonly loadError: string | null;
  readonly loadFailed: boolean;
  readonly loading: boolean;
  readonly mode: "live_report" | "proofing";
  readonly onCopy: () => void;
  readonly onCreateLink: () => void;
  readonly onExited?: () => void;
  readonly onOpenChange: (open: boolean) => void;
  readonly onRequestRevoke: () => void;
  readonly onRetry: () => void;
  readonly open: boolean;
  readonly openLabel: string;
  readonly popupRef: React.RefObject<HTMLDivElement | null>;
  readonly retrying: boolean;
  readonly shouldRestoreFocus: () => boolean;
  readonly status: ProofingStatus | null | undefined;
  readonly title: string;
}) => {
  const tCommon = useT("common");
  const tSending = useT("sending");

  const isDesktopWidth = useSyncExternalStore(
    subscribeToDesktop,
    isDesktopNow,
    isDesktopWhilePrerendering
  );

  const [openedOnDesktop, setOpenedOnDesktop] = useState<boolean | null>(null);

  if (open && openedOnDesktop === null) {
    setOpenedOnDesktop(isDesktopWidth);
  }

  const isDesktop = openedOnDesktop ?? isDesktopWidth;

  const finishClosing = () => {
    setOpenedOnDesktop(null);
    onExited?.();
  };

  const createLabel =
    mode === "live_report"
      ? tSending("proofingShareLiveReportCreateLabel")
      : tSending("proofingShareProofingCreateLabel");

  const canCreate =
    canManage &&
    !loading &&
    !loadFailed &&
    status !== null &&
    status !== undefined &&
    activeLink === null;

  const bodyContent = (
    <ShareLinkBody
      activeLink={activeLink}
      error={error}
      helperText={helperText}
      linkLabel={linkLabel}
      loadError={loadError}
      loadFailed={loadFailed}
      loading={loading}
      mode={mode}
      onCopy={onCopy}
      onRetry={onRetry}
      openLabel={openLabel}
      popupRef={popupRef}
      retrying={retrying}
      status={status}
    />
  );

  const handleOpenChange = (nextOpen: boolean) => {
    if (!nextOpen && busy) {
      return;
    }

    onOpenChange(nextOpen);
  };

  if (isDesktop) {
    return (
      <Dialog.Root
        disablePointerDismissal={busy}
        onOpenChange={handleOpenChange}
        onOpenChangeComplete={(isOpen) => {
          if (!isOpen) {
            if (shouldRestoreFocus()) {
              const target = resolveFinalFocus(finalFocus.current);
              target?.focus({ preventScroll: true });
            }

            finishClosing();
          }
        }}
        open={open}
      >
        <Dialog.Portal>
          <Dialog.Backdrop className="fixed inset-0 z-60 bg-(--mq-scrim) transition-opacity duration-150 data-[ending-style]:opacity-0 data-[starting-style]:opacity-0" />
          <div className="fixed inset-0 z-61 flex items-center justify-center p-4">
            <Dialog.Popup
              className="w-full max-w-[540px] rounded-xl border border-kumo-hairline bg-kumo-elevated p-1.5 shadow-sheet transition duration-150 outline-none data-[ending-style]:scale-[0.98] data-[ending-style]:opacity-0 data-[starting-style]:scale-[0.98] data-[starting-style]:opacity-0"
              finalFocus={false}
              ref={popupRef}
            >
              <div className="max-h-[min(78dvh,640px)] overflow-y-auto rounded-lg border border-kumo-fill bg-kumo-base px-5 py-5">
                <Dialog.Title className="font-display text-display-sm font-semibold text-balance break-words text-kumo-strong">
                  {title}
                </Dialog.Title>
                <Dialog.Description className="mt-1.5 text-sm leading-relaxed text-pretty break-words text-kumo-subtle">
                  {description}
                </Dialog.Description>
                {bodyContent}
              </div>
              <DesktopShareFooter
                activeLink={activeLink}
                busy={busy}
                canCreate={canCreate}
                canManage={canManage}
                createLabel={createLabel}
                creating={creating}
                onCreateLink={onCreateLink}
                onRequestRevoke={onRequestRevoke}
              />
            </Dialog.Popup>
          </div>
        </Dialog.Portal>
      </Dialog.Root>
    );
  }

  return (
    <Drawer.Root
      disablePointerDismissal={busy}
      onOpenChange={handleOpenChange}
      onOpenChangeComplete={(isOpen) => {
        if (!isOpen) {
          finishClosing();
        }
      }}
      open={open}
    >
      <Drawer.Portal>
        <Drawer.Backdrop
          className={`fixed inset-0 z-60 bg-(--mq-scrim) transition-opacity data-[ending-style]:opacity-0 data-[starting-style]:opacity-0 ${SHEET_MOTION}`}
        />
        <Drawer.Viewport className="fixed inset-0 z-61 flex items-end">
          <Drawer.Popup
            className={`mq-sheet-popup flex max-h-[calc(100svh-3rem)] w-full [transform:translate3d(0,var(--drawer-swipe-movement-y,0px),0)] flex-col rounded-t-2xl bg-kumo-base shadow-sheet outline-none data-[ending-style]:[transform:translate3d(0,100%,0)] data-[starting-style]:[transform:translate3d(0,100%,0)] ${SHEET_MOTION}`}
            finalFocus={() =>
              shouldRestoreFocus()
                ? resolveFinalFocus(finalFocus.current)
                : false
            }
            ref={popupRef}
          >
            {busy ? null : (
              <span
                aria-hidden="true"
                className="mx-auto mt-2 block h-1 w-9 shrink-0 rounded-full bg-kumo-line"
              />
            )}
            <Drawer.Content className="flex min-h-0 max-w-full min-w-0 flex-col overflow-y-auto px-4 pt-3.5 pb-4">
              <Drawer.Title className="font-display text-display-sm font-semibold text-balance break-words text-kumo-strong">
                {title}
              </Drawer.Title>
              <Drawer.Description className="mt-1.5 text-sm leading-relaxed text-pretty break-words text-kumo-subtle">
                {description}
              </Drawer.Description>
              {bodyContent}
            </Drawer.Content>
            <div className="flex flex-col gap-2 border-t border-kumo-hairline px-4 pt-3 pb-sheet-bottom">
              {canCreate ? (
                <BusyButton
                  busy={creating}
                  busyLabel={tSending("proofingShareCreatingLink")}
                  className="max-sm:h-11 max-sm:w-full max-sm:justify-center max-sm:text-base pointer-coarse:h-11"
                  onClick={onCreateLink}
                  type="button"
                  variant="primary"
                >
                  {createLabel}
                </BusyButton>
              ) : null}
              {activeLink !== null && canManage ? (
                <Button
                  className="text-kumo-danger hover:bg-kumo-danger-tint max-sm:h-11 max-sm:w-full max-sm:justify-center max-sm:text-base pointer-coarse:h-11"
                  disabled={busy}
                  onClick={onRequestRevoke}
                  type="button"
                  variant="ghost"
                >
                  {tSending("proofingShareRevokeLink")}
                </Button>
              ) : null}
              <Drawer.Close
                disabled={busy}
                render={
                  <Button
                    className="max-sm:h-11 max-sm:w-full max-sm:justify-center max-sm:text-base pointer-coarse:h-11"
                    type="button"
                    variant="secondary"
                  />
                }
              >
                {tCommon("close")}
              </Drawer.Close>
            </div>
          </Drawer.Popup>
        </Drawer.Viewport>
      </Drawer.Portal>
    </Drawer.Root>
  );
};

const resolveShareStatusState = ({
  mode,
  statusQuery,
  target,
}: {
  readonly mode: "live_report" | "proofing";
  readonly statusQuery: ReturnType<typeof useProofingStatus>;
  readonly target: ProofingTarget | null;
}) => {
  const status = statusQuery.data;

  return {
    activeLink:
      mode === "live_report"
        ? (status?.liveReportLink ?? null)
        : (status?.proofingLink ?? null),
    hasLoadError: target !== null && failedWithoutRealData(statusQuery),
    isInitialLoading: target !== null && loadingFirstTime(statusQuery),
    loadErrorDescription:
      statusQuery.error === null
        ? null
        : shareErrorMessage(
            statusQuery.error,
            "Mailquilt couldn’t reach its server. Check your connection, then try again."
          ),
    status,
  };
};

/**
 * Two-layer desktop / phone-sheet Share dialog for zero-seat Client Proofing
 * links (Draft Campaigns & Templates) and signed Live Campaign Report links,
 * paired with a destructive `ActionDialog` (`role="alertdialog"`) for revoking.
 */
export const ShareProofingDialog = ({
  canManage,
  finalFocus,
  mode,
  onExited,
  onOpenChange,
  open,
  organizationId,
  target,
}: {
  readonly canManage: boolean;
  readonly finalFocus: React.RefObject<HTMLElement | null>;
  readonly mode: "live_report" | "proofing";
  readonly onExited?: () => void;
  readonly onOpenChange: (open: boolean) => void;
  readonly open: boolean;
  readonly organizationId: OrganizationId;
  readonly target: ProofingTarget | null;
}) => {
  const tSending = useT("sending");

  const statusQuery = useProofingStatus(organizationId, target, {
    enabled: open && target !== null,
  });

  const campaignId: CampaignId | null =
    target?.kind === "campaign" ? target.campaignId : null;

  const createProofing = useCreateProofingLink(organizationId, target);
  const revokeProofing = useRevokeProofingLink(organizationId, target);
  const createReport = useCreateLiveReportLink(organizationId, campaignId);
  const revokeReport = useRevokeLiveReportLink(organizationId, campaignId);
  const revokeDialog = useDialog();
  const revokeOpenRef = useRef(false);
  const sharePopupRef = useRef<HTMLDivElement>(null);
  const revokeFormId = useId();
  const [actionError, setActionError] = useState<string | null>(null);
  const [revokeError, setRevokeError] = useState<string | null>(null);
  const toasts = useConfirmationToast();

  const copyProblem = useProblemToast(
    `copy-share-link-${target?.kind ?? "none"}-${mode}`,
    `${open}:${mode}`
  );

  const {
    activeLink,
    hasLoadError,
    isInitialLoading,
    loadErrorDescription,
    status,
  } = resolveShareStatusState({ mode, statusQuery, target });

  const creating =
    mode === "live_report" ? createReport.isPending : createProofing.isPending;

  const revoking =
    mode === "live_report" ? revokeReport.isPending : revokeProofing.isPending;

  const copy =
    mode === "live_report"
      ? {
          description: tSending("proofingShareLiveReportDescription"),
          helperText: tSending("proofingShareLiveReportHelper"),
          linkLabel: tSending("proofingShareLiveReportLinkLabel"),
          openLabel: tSending("proofingShareLiveReportOpenLabel"),
          revokeTitle: tSending("proofingShareLiveReportRevokeTitle"),
          title: tSending("proofingShareLiveReportTitle"),
        }
      : {
          description: tSending("proofingShareProofingDescription"),
          helperText: tSending("proofingShareProofingHelper"),
          linkLabel: tSending("proofingShareProofingLinkLabel"),
          openLabel: tSending("proofingShareProofingOpenLabel"),
          revokeTitle: tSending("proofingShareProofingRevokeTitle"),
          title: tSending("proofingShareProofingTitle"),
        };

  const { description, helperText, linkLabel, openLabel, title } = copy;

  const handleCopy = () => {
    if (activeLink === null) {
      return;
    }

    void (async () => {
      if (navigator.clipboard === undefined) {
        copyProblem.show({
          description: tSending("proofingShareCopyFailedDescription"),
          title: tSending("proofingShareCopyFailedTitle"),
        });

        return;
      }

      try {
        await navigator.clipboard.writeText(activeLink.url);
        copyProblem.clear();
        toasts.add({
          title:
            mode === "live_report"
              ? tSending("proofingShareLiveReportCopiedToast")
              : tSending("proofingShareProofingCopiedToast"),
        });
      } catch {
        copyProblem.show({
          description: tSending("proofingShareCopyFailedDescription"),
          title: tSending("proofingShareCopyFailedTitle"),
        });
      }
    })();
  };

  const handleCreate = () => {
    setActionError(null);

    if (mode === "live_report") {
      createReport.mutate(
        {},
        {
          onError: (error) => {
            setActionError(
              shareErrorMessage(
                error,
                "Couldn’t create the live report link. Try again."
              )
            );
          },
          onSuccess: () => {
            toasts.add({
              title: tSending("proofingShareLiveReportCreatedToast"),
            });
          },
        }
      );

      return;
    }

    createProofing.mutate(
      {},
      {
        onError: (error) => {
          setActionError(
            shareErrorMessage(
              error,
              "Couldn’t create the proofing link. Try again."
            )
          );
        },
        onSuccess: () => {
          toasts.add({ title: tSending("proofingShareProofingCreatedToast") });
        },
      }
    );
  };

  const handleConfirmRevoke = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setRevokeError(null);

    const onError = (error: Error) => {
      setRevokeError(
        shareErrorMessage(error, "Couldn’t revoke this link. Try again.")
      );
    };

    const onSuccess = () => {
      revokeOpenRef.current = false;
      revokeDialog.setOpen(false);
      toasts.add({
        title:
          mode === "live_report"
            ? tSending("proofingShareLiveReportRevokedToast")
            : tSending("proofingShareProofingRevokedToast"),
      });
    };

    if (mode === "live_report") {
      revokeReport.mutate(undefined, { onError, onSuccess });

      return;
    }

    revokeProofing.mutate(undefined, { onError, onSuccess });
  };

  return (
    <>
      <ShareDialogSurface
        activeLink={activeLink}
        busy={creating || revoking}
        canManage={canManage}
        creating={creating}
        description={description}
        error={actionError}
        finalFocus={finalFocus}
        helperText={helperText}
        linkLabel={linkLabel}
        loadError={loadErrorDescription}
        loadFailed={hasLoadError}
        loading={isInitialLoading}
        mode={mode}
        onCopy={handleCopy}
        onCreateLink={handleCreate}
        onExited={() => {
          if (!revokeOpenRef.current) {
            onExited?.();
          }
        }}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) {
            setActionError(null);
          }

          onOpenChange(nextOpen);
        }}
        onRequestRevoke={() => {
          setRevokeError(null);
          revokeOpenRef.current = true;
          revokeDialog.setOpen(true);
        }}
        onRetry={() => {
          void statusQuery.refetch();
        }}
        open={open && !revokeDialog.open}
        openLabel={openLabel}
        popupRef={sharePopupRef}
        retrying={statusQuery.isFetching}
        shouldRestoreFocus={() => !revokeOpenRef.current}
        status={status}
        title={title}
      />

      <ActionDialog
        actionLabel={tSending("proofingShareRevokeLink")}
        busy={revoking}
        busyLabel={tSending("proofingShareRevoking")}
        description={activeRevokeDescription({ mode, status })}
        destructive
        dismissLabel={tSending("proofingShareKeepActive")}
        finalFocus={open ? sharePopupRef : finalFocus}
        formId={revokeFormId}
        key={revokeDialog.key}
        onExited={revokeDialog.handleExited}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) {
            setRevokeError(null);
            revokeOpenRef.current = false;
          }

          revokeDialog.handleOpenChange(nextOpen);
        }}
        open={revokeDialog.open}
        title={copy.revokeTitle}
      >
        <form
          className="flex flex-col gap-3"
          id={revokeFormId}
          onSubmit={handleConfirmRevoke}
        >
          {revokeError === null ? null : (
            <Banner
              description={revokeError}
              title={tSending("proofingShareRevokeFailedTitle")}
              variant="error"
            />
          )}
        </form>
      </ActionDialog>
    </>
  );
};
