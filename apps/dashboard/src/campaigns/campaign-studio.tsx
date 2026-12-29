import { Button, DropdownMenu, Input } from "@cloudflare/kumo";
import { createEmail, isBlocksDocument } from "@mailquilt/core";
import type { MailquiltEditor, MailquiltStrings } from "@mailquilt/editor";
import {
  CampaignNotDraft,
  CampaignNotFound,
  InvalidTemplateContent,
  isFeedbackCapableConnection,
  ListNotFound,
  ProviderConnectionNotFound,
  renderMarkdownEmailHtml,
  SegmentNotFound,
  SendFailed,
  TrackingDomainRequired,
} from "@repo/domain";
import type {
  Campaign,
  CampaignFormat,
  List,
  Organization,
  ProviderConnection,
  Segment,
  SegmentId,
  SyncContentBlockResult,
  Template,
} from "@repo/domain";
import { useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { matchApiError } from "../api-errors.ts";
import { callApi, loadingFirstTime, updateQueryData } from "../api.ts";
import { useContactFields } from "../audience/audience-api.ts";
import { LabeledSelect } from "../audience/labeled-select.tsx";
import { useOrganizationBilling } from "../billing/billing-api.ts";
import { SquareChip } from "../brand/quilt-block.tsx";
import { useSendingDomains } from "../domains/domains-api.ts";
import {
  CopyIcon,
  DotsThreeIcon,
  GearSixIcon,
  LayoutIcon,
  PaperPlaneTiltIcon,
  PlusIcon,
  TrashIcon,
  WarningCircleIcon,
  XIcon,
} from "../icons/icons.tsx";
import { useInstanceStatus } from "../instance/instance-api.ts";
import { ActionDialog, useDialog } from "../layout/action-dialog.tsx";
import { BusyButton } from "../layout/busy-button.tsx";
import { EmptyState } from "../layout/empty-state.tsx";
import { PageFrame } from "../layout/page-frame.tsx";
import { TableRegion } from "../layout/table-region.tsx";
import { Tabs } from "../layout/tabs.tsx";
import { useConfirmationToast } from "../layout/toast.tsx";
import {
  UnsavedChangesDialog,
  useUnsavedChangesGuard,
} from "../layout/unsaved-changes-guard.tsx";
import { MailquiltEditorHost } from "../templates/mailquilt-editor-host.tsx";
import {
  buildMergeTagOptions,
  MergeTagInsertPopover,
} from "../templates/merge-tag-insert.tsx";
import type { MergeTagOption } from "../templates/merge-tag-insert.tsx";
import { TEMPLATE_CHECK_RULES } from "../templates/template-editor-page.tsx";
import { CampaignBlock } from "./campaign-status.tsx";
import { CampaignStudioCodePane } from "./campaign-studio-code-pane.tsx";
import { CampaignReviewDrawer } from "./campaign-studio-review-drawer.tsx";
import { CampaignSettingsDrawer } from "./campaign-studio-settings-drawer.tsx";
import {
  buildStudioCampaignPayload,
  DEFAULT_CAMPAIGN_HTML,
  DEFAULT_CAMPAIGN_MARKDOWN,
  hasVisualDocumentContent,
  initialCampaignStudioDraft,
  loadVisualDocumentOrEmpty,
  readCampaignRevisionConflict,
  sameStudioDraft,
  validateStudioFields,
} from "./campaign-studio-state.ts";
import type {
  CampaignStudioDraft,
  StarterCampaignDraft,
} from "./campaign-studio-state.ts";
import { CampaignTemplatePickerDialog } from "./campaign-template-picker-dialog.tsx";
import {
  campaignKey,
  useCreateCampaign,
  useRecipientCount,
  useUpdateCampaign,
} from "./campaigns-api.ts";
import { DeleteDraftDialog } from "./delete-draft-dialog.tsx";
import { StudioEmailClipMeter } from "./email-clip-meter.tsx";
import { ScheduleCampaignDialog } from "./schedule-campaign-dialog.tsx";
import { SendCampaignDialog } from "./send-campaign-dialog.tsx";
import type { SendRefusal } from "./send-campaign-dialog.tsx";
import { SendTestCampaignDialog } from "./send-test-campaign-dialog.tsx";
import { useDuplicateCampaignAction } from "./use-duplicate-campaign.ts";

const AUTOSAVE_DEBOUNCE_MS = 1200;

const FORMAT_TABS = [
  { label: "Visual", value: "visual" },
  { label: "Markdown", value: "markdown" },
  { label: "HTML", value: "html" },
];

const FORMAT_LABELS: Record<CampaignFormat, string> = {
  html: "HTML",
  markdown: "Markdown",
  visual: "Visual",
};

const STUDIO_EDITOR_STRINGS: MailquiltStrings = {
  "check.ready": "Ready to send",
  "check.title": "Before you send",
};

type SaveState =
  | { readonly kind: "idle" }
  | { readonly kind: "saving" }
  | { readonly kind: "saved" }
  | { readonly kind: "error"; readonly message: string }
  | { readonly kind: "conflict"; readonly currentRevision: number | null };

const studioSaveFailureMessage = (failure: Error) =>
  matchApiError(failure, {
    fallback:
      "Mailquilt couldn’t save this draft. Check your connection, then try again.",
    overrides: {
      CampaignNotDraft:
        "This campaign was scheduled or has started sending, so it can’t be changed now.",
      CampaignNotFound: "This campaign was deleted, so it can’t be saved.",
      InvalidTemplateContent: (error) =>
        error instanceof InvalidTemplateContent
          ? error.detail
          : "The email content isn’t valid.",
      ListNotFound: "A list you chose was deleted. Choose another in Settings.",
      ProviderConnectionNotFound:
        "The provider connection you chose was deleted. Choose another in Settings.",
      SegmentNotFound:
        "A segment you chose was deleted. Choose another in Settings.",
      TrackingDomainRequired:
        "Hosted installs require a verified tracking domain before open or click tracking can be turned on.",
    },
  });

const syncDraftUrlWithoutRemount = (campaignId: string) => {
  if (typeof window === "undefined") {
    return;
  }

  const targetPath = `/campaigns/${campaignId}/edit`;

  if (window.location.pathname === targetPath) {
    return;
  }

  try {
    // WARNING: call History.prototype.replaceState directly so TanStack Router's instance wrapper on window.history.replaceState doesn't unmount CampaignStudio/mailquilt-editor or close open drawers on first autosave.
    History.prototype.replaceState.call(
      window.history,
      window.history.state,
      "",
      targetPath
    );
  } catch {
    // WARNING: non-standard test origins may reject replaceState; ignore safely.
  }
};

const StudioStatusText = ({
  hasSavedCampaign,
  isDirty,
  onRetry,
  saveState,
}: {
  readonly hasSavedCampaign: boolean;
  readonly isDirty: boolean;
  readonly onRetry: () => void;
  readonly saveState: SaveState;
}) => {
  if (saveState.kind === "saving") {
    return (
      <span aria-live="polite" className="text-xs text-kumo-subtle">
        Saving…
      </span>
    );
  }

  if (saveState.kind === "error") {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs text-kumo-danger">
        <span>Save failed</span>
        <button
          className="cursor-pointer font-medium underline underline-offset-2 hover:text-kumo-strong focus-visible:rounded-xs focus-visible:outline-2 focus-visible:outline-kumo-focus"
          onClick={onRetry}
          type="button"
        >
          Retry
        </button>
      </span>
    );
  }

  if (saveState.kind === "conflict") {
    return (
      <span className="text-xs font-medium text-(--mq-warning-text)">
        Out of date
      </span>
    );
  }

  if (!hasSavedCampaign) {
    return <span className="text-xs text-kumo-subtle">Not saved yet</span>;
  }

  if (isDirty) {
    return <span className="text-xs text-kumo-subtle">Unsaved changes</span>;
  }

  return (
    <span aria-live="polite" className="text-xs text-kumo-subtle">
      Saved
    </span>
  );
};

const StudioMoreMenu = ({
  duplicating,
  hasSavedCampaign,
  onDelete,
  onDuplicate,
  onSendTest,
  onStartFromTemplate,
  triggerClassName,
  triggerRef,
}: {
  readonly duplicating: boolean;
  readonly hasSavedCampaign: boolean;
  readonly onDelete: () => void;
  readonly onDuplicate: () => void;
  readonly onSendTest: () => void;
  readonly onStartFromTemplate: () => void;
  readonly triggerClassName: string;
  readonly triggerRef: React.RefObject<HTMLButtonElement | null>;
}) => (
  <DropdownMenu>
    <DropdownMenu.Trigger
      className={triggerClassName}
      ref={triggerRef}
      render={<button aria-label="More campaign actions" type="button" />}
    >
      <DotsThreeIcon aria-hidden="true" className="size-5" weight="bold" />
    </DropdownMenu.Trigger>
    <DropdownMenu.Content align="end" className="min-w-48 rounded-xl">
      <DropdownMenu.Item icon={LayoutIcon} onClick={onStartFromTemplate}>
        Start from template
      </DropdownMenu.Item>
      {hasSavedCampaign ? (
        <DropdownMenu.Item icon={PaperPlaneTiltIcon} onClick={onSendTest}>
          Send test
        </DropdownMenu.Item>
      ) : null}
      {hasSavedCampaign ? (
        <DropdownMenu.Item
          disabled={duplicating}
          icon={CopyIcon}
          onClick={onDuplicate}
        >
          {duplicating ? "Duplicating…" : "Duplicate"}
        </DropdownMenu.Item>
      ) : null}
      {hasSavedCampaign ? (
        <>
          <DropdownMenu.Separator />
          <DropdownMenu.Item
            icon={TrashIcon}
            onClick={onDelete}
            variant="danger"
          >
            Delete draft
          </DropdownMenu.Item>
        </>
      ) : null}
    </DropdownMenu.Content>
  </DropdownMenu>
);

const StudioTopBar = ({
  duplicating,
  effectiveHtml,
  format,
  hasSavedCampaign,
  isDirty,
  moreButtonRef,
  onChangeFormat,
  onDelete,
  onDuplicate,
  onOpenReview,
  onOpenSettings,
  onRetrySave,
  onSendTest,
  onStartFromTemplate,
  organization,
  preheader,
  publicPagesOrigin,
  reviewButtonRef,
  saveState,
  savingReview,
  settingsButtonRef,
  trackClicks,
  trackOpens,
}: {
  readonly duplicating: boolean;
  readonly effectiveHtml: string;
  readonly format: CampaignFormat;
  readonly hasSavedCampaign: boolean;
  readonly isDirty: boolean;
  readonly moreButtonRef: React.RefObject<HTMLButtonElement | null>;
  readonly onChangeFormat: (next: CampaignFormat) => void;
  readonly onDelete: () => void;
  readonly onDuplicate: () => void;
  readonly onOpenReview: () => void;
  readonly onOpenSettings: () => void;
  readonly onRetrySave: () => void;
  readonly onSendTest: () => void;
  readonly onStartFromTemplate: () => void;
  readonly organization: Organization;
  readonly preheader: string;
  readonly publicPagesOrigin: string | null | undefined;
  readonly reviewButtonRef: React.RefObject<HTMLButtonElement | null>;
  readonly saveState: SaveState;
  readonly savingReview: boolean;
  readonly settingsButtonRef: React.RefObject<HTMLButtonElement | null>;
  readonly trackClicks: boolean;
  readonly trackOpens: boolean;
}) => (
  <header className="sticky top-0 z-20 shrink-0 border-b border-kumo-hairline bg-kumo-base">
    <div className="flex flex-wrap items-center justify-between gap-2.5 px-5 py-2.5 max-sm:px-4 max-sm:py-3 sm:flex-nowrap">
      <div className="order-1 flex min-w-0 items-center gap-2.5 max-sm:gap-2">
        <Link
          className="inline-flex min-h-6 items-center text-sm text-kumo-subtle hover:text-kumo-strong focus-visible:rounded-xs focus-visible:outline-2 focus-visible:outline-kumo-focus"
          to="/campaigns"
        >
          Campaigns
        </Link>
        <span aria-hidden="true" className="text-sm text-kumo-subtle/60">
          /
        </span>
        <span className="inline-flex shrink-0 items-center gap-1.5 text-sm font-medium text-kumo-strong">
          <CampaignBlock status="draft" />
          <span>Draft</span>
        </span>
        <StudioStatusText
          hasSavedCampaign={hasSavedCampaign}
          isDirty={isDirty}
          onRetry={onRetrySave}
          saveState={saveState}
        />
      </div>

      <div className="order-2 ml-auto flex shrink-0 items-center">
        <StudioEmailClipMeter
          html={effectiveHtml}
          organization={organization}
          preheader={preheader.trim() === "" ? null : preheader.trim()}
          publicPagesOrigin={publicPagesOrigin}
          trackClicks={trackClicks}
          trackOpens={trackOpens}
        />
      </div>

      <div className="order-3 flex shrink-0 items-center gap-2 max-sm:w-full max-sm:gap-1.5">
        <div className="-m-px hidden p-px sm:block">
          <Tabs
            onValueChange={(value) => {
              if (
                value === "visual" ||
                value === "markdown" ||
                value === "html"
              ) {
                onChangeFormat(value);
              }
            }}
            tabs={FORMAT_TABS}
            value={format}
          />
        </div>

        <div className="shrink-0 sm:hidden">
          <LabeledSelect
            aria-label="Editor format"
            items={FORMAT_LABELS}
            onValueChange={(value) => {
              if (
                value === "visual" ||
                value === "markdown" ||
                value === "html"
              ) {
                onChangeFormat(value);
              }
            }}
            touchTall
            value={format}
          >
            <LabeledSelect.Option value="visual">Visual</LabeledSelect.Option>
            <LabeledSelect.Option value="markdown">
              Markdown
            </LabeledSelect.Option>
            <LabeledSelect.Option value="html">HTML</LabeledSelect.Option>
          </LabeledSelect>
        </div>

        <Button
          aria-label="Settings"
          className="h-9 shrink-0 whitespace-nowrap max-sm:size-11 max-sm:justify-center max-sm:px-0 pointer-coarse:h-11"
          icon={GearSixIcon}
          onClick={onOpenSettings}
          ref={settingsButtonRef}
          type="button"
          variant="secondary"
        >
          <span className="hidden sm:inline">Settings</span>
        </Button>

        <BusyButton
          busy={savingReview}
          busyLabel="Saving draft…"
          className="h-9 shrink-0 whitespace-nowrap max-sm:h-11 max-sm:min-w-0 max-sm:flex-1 max-sm:justify-center max-sm:px-2.5 max-sm:text-base pointer-coarse:h-11"
          onClick={onOpenReview}
          ref={reviewButtonRef}
          type="button"
          variant="primary"
        >
          Review &amp; send
        </BusyButton>

        <StudioMoreMenu
          duplicating={duplicating}
          hasSavedCampaign={hasSavedCampaign}
          onDelete={onDelete}
          onDuplicate={onDuplicate}
          onSendTest={onSendTest}
          onStartFromTemplate={onStartFromTemplate}
          triggerClassName="mq-press inline-flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-lg bg-kumo-base text-kumo-strong shadow-xs ring ring-kumo-line hover:bg-kumo-tint focus-visible:outline-2 focus-visible:outline-kumo-focus data-popup-open:bg-kumo-tint max-sm:size-11 pointer-coarse:size-11"
          triggerRef={moreButtonRef}
        />
      </div>
    </div>
  </header>
);

const VariantKeycap = ({
  label,
  primary = false,
}: {
  readonly label: "A" | "B";
  readonly primary?: boolean;
}) => (
  <SquareChip
    className="size-5 justify-center px-0 font-mono text-xs"
    tone={primary ? "strong" : "default"}
  >
    {label}
  </SquareChip>
);

const AbContentVariantBar = ({
  activeVariant,
  evaluationWindowHours,
  onSelectVariant,
  samplePercent,
}: {
  readonly activeVariant: "A" | "B";
  readonly evaluationWindowHours: number;
  readonly onSelectVariant: (next: "A" | "B") => void;
  readonly samplePercent: number;
}) => {
  const perVariantPct = Math.round(samplePercent / 2);
  const holdoutPct = 100 - samplePercent;
  const windowText = `${evaluationWindowHours} ${evaluationWindowHours === 1 ? "hour" : "hours"}`;

  return (
    <div className="flex shrink-0 flex-wrap items-center justify-between gap-x-3 gap-y-1.5 border-b border-kumo-hairline bg-kumo-elevated/60 px-5 py-2 max-sm:px-4">
      <Tabs
        onValueChange={(value) => {
          if (value === "A" || value === "B") {
            onSelectVariant(value);
          }
        }}
        tabs={[
          { label: "Variant A", value: "A" },
          { label: "Variant B", value: "B" },
        ]}
        value={activeVariant}
      />
      <span className="text-xs text-kumo-subtle tabular-nums">
        <span className="sm:hidden">
          {`${perVariantPct}% split, ${holdoutPct}% holdout (${evaluationWindowHours}h)`}
        </span>
        <span className="hidden sm:inline">
          {`${perVariantPct}% each, ${holdoutPct}% holdout after ${windowText}`}
        </span>
      </span>
    </div>
  );
};

const SubjectAbEnvelopeHeader = ({
  mergeTags,
  onChangePreheaderA,
  onChangePreheaderB,
  onChangeSubjectA,
  onChangeSubjectB,
  preheaderA,
  preheaderAError,
  preheaderB,
  preheaderBError,
  preheaderOpen,
  setPreheaderOpen,
  subjectA,
  subjectAError,
  subjectAInputRef,
  subjectB,
  subjectBError,
}: {
  readonly mergeTags: readonly MergeTagOption[];
  readonly onChangePreheaderA: (next: string) => void;
  readonly onChangePreheaderB: (next: string) => void;
  readonly onChangeSubjectA: (next: string) => void;
  readonly onChangeSubjectB: (next: string) => void;
  readonly preheaderA: string;
  readonly preheaderAError?: string | undefined;
  readonly preheaderB: string;
  readonly preheaderBError?: string | undefined;
  readonly preheaderOpen: boolean;
  readonly setPreheaderOpen: (open: boolean) => void;
  readonly subjectA: string;
  readonly subjectAError?: string | undefined;
  readonly subjectAInputRef: React.RefObject<HTMLInputElement | null>;
  readonly subjectB: string;
  readonly subjectBError?: string | undefined;
}) => {
  const subjectBInputRef = useRef<HTMLInputElement | null>(null);
  const preheaderAInputRef = useRef<HTMLInputElement | null>(null);

  const hasAnyPreheader = preheaderA.trim() !== "" || preheaderB.trim() !== "";

  const showPreheaderRows = preheaderOpen || hasAnyPreheader;

  const handleRevealPreheaders = () => {
    setPreheaderOpen(true);
    requestAnimationFrame(() => {
      preheaderAInputRef.current?.focus();
    });
  };

  const handleHidePreheaders = () => {
    onChangePreheaderA("");
    onChangePreheaderB("");
    setPreheaderOpen(false);
    subjectAInputRef.current?.focus();
  };

  return (
    <div className="shrink-0 border-b border-kumo-hairline bg-kumo-base">
      <div className="flex flex-col gap-2.5 px-5 py-3 max-sm:px-4">
        <div className="flex items-start gap-3 max-sm:flex-col max-sm:gap-1.5">
          <div className="flex h-9 w-24 shrink-0 items-center justify-between gap-2 max-sm:h-auto max-sm:w-full">
            <label
              className="inline-flex items-center gap-2 text-sm text-kumo-subtle max-sm:font-medium"
              htmlFor="campaign-studio-subject"
            >
              <VariantKeycap label="A" primary />
              <span>Subject</span>
            </label>
            {showPreheaderRows ? null : (
              <button
                className="inline-flex min-h-6 cursor-pointer items-center text-sm font-medium text-kumo-strong underline underline-offset-4 focus-visible:rounded-xs focus-visible:outline-2 focus-visible:outline-kumo-focus sm:hidden"
                onClick={handleRevealPreheaders}
                type="button"
              >
                + Preview text
              </button>
            )}
          </div>
          <div className="flex min-w-0 flex-1 flex-col gap-1 max-sm:w-full">
            <div className="flex items-center gap-2">
              <Input
                aria-invalid={subjectAError === undefined ? undefined : true}
                aria-label="Variant A subject"
                className="h-9 min-w-0 flex-1 max-sm:h-11 max-sm:text-lg pointer-coarse:h-11 pointer-coarse:text-lg"
                id="campaign-studio-subject"
                onChange={(event) => onChangeSubjectA(event.target.value)}
                placeholder="Write Variant A subject line"
                ref={subjectAInputRef}
                value={subjectA}
              />
              <MergeTagInsertPopover
                currentValue={subjectA}
                onInsert={onChangeSubjectA}
                tags={mergeTags}
                targetLabel="Variant A subject"
                targetRef={subjectAInputRef}
                triggerClassName="h-9 max-sm:h-11 max-sm:text-base pointer-coarse:h-11 pointer-coarse:text-base"
              />
              {showPreheaderRows ? null : (
                <Button
                  className="hidden h-9 shrink-0 sm:inline-flex"
                  icon={PlusIcon}
                  onClick={handleRevealPreheaders}
                  type="button"
                  variant="secondary"
                >
                  Preview text
                </Button>
              )}
            </div>
            {subjectAError === undefined ? null : (
              <p className="text-sm text-kumo-danger" role="alert">
                {subjectAError}
              </p>
            )}
          </div>
        </div>

        {showPreheaderRows ? (
          <div className="flex items-start gap-3 max-sm:flex-col max-sm:gap-1.5">
            <div className="flex h-9 w-24 shrink-0 items-center justify-between gap-2 max-sm:h-auto max-sm:w-full">
              <label
                className="inline-flex items-center gap-2 text-sm text-kumo-subtle max-sm:font-medium"
                htmlFor="campaign-studio-preheader"
              >
                <span
                  aria-hidden="true"
                  className="hidden w-5 shrink-0 sm:inline-block"
                />
                <span>Preview</span>
              </label>
              <button
                className="inline-flex min-h-6 cursor-pointer items-center text-sm font-medium text-kumo-subtle underline underline-offset-4 hover:text-kumo-strong focus-visible:rounded-xs focus-visible:outline-2 focus-visible:outline-kumo-focus sm:hidden"
                onClick={handleHidePreheaders}
                type="button"
              >
                Remove
              </button>
            </div>
            <div className="flex min-w-0 flex-1 flex-col gap-1 max-sm:w-full">
              <div className="flex items-center gap-2">
                <Input
                  aria-invalid={
                    preheaderAError === undefined ? undefined : true
                  }
                  aria-label="Variant A preview text"
                  className="h-9 min-w-0 flex-1 max-sm:h-11 max-sm:text-lg pointer-coarse:h-11 pointer-coarse:text-lg"
                  id="campaign-studio-preheader"
                  onChange={(event) => onChangePreheaderA(event.target.value)}
                  placeholder="Optional Variant A preview text"
                  ref={preheaderAInputRef}
                  value={preheaderA}
                />
                <button
                  aria-label="Hide preview text"
                  className="mq-press hidden size-9.5 shrink-0 cursor-pointer items-center justify-center rounded-lg text-kumo-subtle hover:bg-kumo-tint hover:text-kumo-strong focus-visible:outline-2 focus-visible:outline-kumo-focus sm:flex pointer-coarse:size-11.5"
                  onClick={handleHidePreheaders}
                  type="button"
                >
                  <XIcon aria-hidden="true" className="size-4" />
                </button>
              </div>
              {preheaderAError === undefined ? null : (
                <p className="text-sm text-kumo-danger" role="alert">
                  {preheaderAError}
                </p>
              )}
            </div>
          </div>
        ) : null}

        <div className="flex items-start gap-3 border-t border-kumo-hairline pt-2.5 max-sm:flex-col max-sm:gap-1.5">
          <div className="flex h-9 w-24 shrink-0 items-center gap-2 max-sm:h-auto max-sm:w-full">
            <label
              className="inline-flex items-center gap-2 text-sm text-kumo-subtle max-sm:font-medium"
              htmlFor="campaign-studio-subject-b"
            >
              <VariantKeycap label="B" />
              <span>Subject</span>
            </label>
          </div>
          <div className="flex min-w-0 flex-1 flex-col gap-1 max-sm:w-full">
            <div className="flex items-center gap-2">
              <Input
                aria-invalid={subjectBError === undefined ? undefined : true}
                aria-label="Variant B subject"
                className="h-9 min-w-0 flex-1 max-sm:h-11 max-sm:text-lg pointer-coarse:h-11 pointer-coarse:text-lg"
                id="campaign-studio-subject-b"
                onChange={(event) => onChangeSubjectB(event.target.value)}
                placeholder="Write Variant B subject line"
                ref={subjectBInputRef}
                value={subjectB}
              />
              <MergeTagInsertPopover
                currentValue={subjectB}
                onInsert={onChangeSubjectB}
                tags={mergeTags}
                targetLabel="Variant B subject"
                targetRef={subjectBInputRef}
                triggerClassName="h-9 max-sm:h-11 max-sm:text-base pointer-coarse:h-11 pointer-coarse:text-base"
              />
            </div>
            {subjectBError === undefined ? null : (
              <p className="text-sm text-kumo-danger" role="alert">
                {subjectBError}
              </p>
            )}
          </div>
        </div>

        {showPreheaderRows ? (
          <div className="flex items-start gap-3 max-sm:flex-col max-sm:gap-1.5">
            <div className="flex h-9 w-24 shrink-0 items-center gap-2 max-sm:h-auto max-sm:w-full">
              <label
                className="inline-flex items-center gap-2 text-sm text-kumo-subtle max-sm:font-medium"
                htmlFor="campaign-studio-preheader-b"
              >
                <span
                  aria-hidden="true"
                  className="hidden w-5 shrink-0 sm:inline-block"
                />
                <span>Preview</span>
              </label>
            </div>
            <div className="flex min-w-0 flex-1 flex-col gap-1 max-sm:w-full">
              <div className="flex items-center gap-2">
                <Input
                  aria-invalid={
                    preheaderBError === undefined ? undefined : true
                  }
                  aria-label="Variant B preview text"
                  className="h-9 min-w-0 flex-1 max-sm:h-11 max-sm:text-lg pointer-coarse:h-11 pointer-coarse:text-lg"
                  id="campaign-studio-preheader-b"
                  onChange={(event) => onChangePreheaderB(event.target.value)}
                  placeholder="Optional Variant B preview text"
                  value={preheaderB}
                />
                <span
                  aria-hidden="true"
                  className="hidden size-9.5 shrink-0 sm:block"
                />
              </div>
              {preheaderBError === undefined ? null : (
                <p className="text-sm text-kumo-danger" role="alert">
                  {preheaderBError}
                </p>
              )}
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
};

const EnvelopeHeader = ({
  mergeTags,
  onChangePreheader,
  onChangeSubject,
  preheader,
  preheaderError,
  preheaderOpen,
  setPreheaderOpen,
  subject,
  subjectError,
  subjectInputRef,
}: {
  readonly mergeTags: readonly MergeTagOption[];
  readonly onChangePreheader: (next: string) => void;
  readonly onChangeSubject: (next: string) => void;
  readonly preheader: string;
  readonly preheaderError?: string | undefined;
  readonly preheaderOpen: boolean;
  readonly setPreheaderOpen: (open: boolean) => void;
  readonly subject: string;
  readonly subjectError?: string | undefined;
  readonly subjectInputRef: React.RefObject<HTMLInputElement | null>;
}) => {
  const preheaderInputRef = useRef<HTMLInputElement | null>(null);
  const [editingPhonePreheader, setEditingPhonePreheader] = useState(false);

  const hasPreheader = preheader.trim() !== "";
  const showPreheaderRow = preheaderOpen || hasPreheader;

  const handleClearPreheader = () => {
    onChangePreheader("");
    setPreheaderOpen(false);
    setEditingPhonePreheader(false);
    subjectInputRef.current?.focus();
  };

  const handleRevealPreheader = () => {
    setPreheaderOpen(true);
    setEditingPhonePreheader(true);
    requestAnimationFrame(() => {
      preheaderInputRef.current?.focus();
    });
  };

  return (
    <div className="shrink-0 border-b border-kumo-hairline bg-kumo-base">
      <div className="flex flex-col gap-2.5 px-5 py-3 max-sm:px-4">
        <div className="flex items-start gap-3 max-sm:flex-col max-sm:gap-1.5">
          <div className="flex h-9 w-20 shrink-0 items-center justify-between max-sm:h-auto max-sm:w-full">
            <label
              className="text-sm text-kumo-subtle max-sm:font-medium"
              htmlFor="campaign-studio-subject"
            >
              Subject
            </label>
            {showPreheaderRow ? null : (
              <button
                className="inline-flex min-h-6 cursor-pointer items-center text-sm font-medium text-kumo-strong underline underline-offset-4 focus-visible:rounded-xs focus-visible:outline-2 focus-visible:outline-kumo-focus sm:hidden"
                onClick={handleRevealPreheader}
                type="button"
              >
                + Preview text
              </button>
            )}
          </div>
          <div className="flex min-w-0 flex-1 flex-col gap-1 max-sm:w-full">
            <div className="flex items-center gap-2">
              <Input
                aria-invalid={subjectError === undefined ? undefined : true}
                aria-label="Subject"
                className="h-9 min-w-0 flex-1 max-sm:h-11 max-sm:text-lg pointer-coarse:h-11 pointer-coarse:text-lg"
                id="campaign-studio-subject"
                onChange={(event) => onChangeSubject(event.target.value)}
                placeholder="Write a clear subject line"
                ref={subjectInputRef}
                value={subject}
              />
              <MergeTagInsertPopover
                currentValue={subject}
                onInsert={onChangeSubject}
                tags={mergeTags}
                targetLabel="subject"
                targetRef={subjectInputRef}
                triggerClassName="h-9 max-sm:h-11 max-sm:text-base pointer-coarse:h-11 pointer-coarse:text-base"
              />
              {showPreheaderRow ? null : (
                <Button
                  className="hidden h-9 shrink-0 sm:inline-flex"
                  icon={PlusIcon}
                  onClick={handleRevealPreheader}
                  type="button"
                  variant="secondary"
                >
                  Preview text
                </Button>
              )}
            </div>
            {subjectError === undefined ? null : (
              <p className="text-sm text-kumo-danger" role="alert">
                {subjectError}
              </p>
            )}
          </div>
        </div>

        {showPreheaderRow ? (
          <>
            {hasPreheader && !editingPhonePreheader ? (
              <div className="flex items-center justify-between gap-2 border-t border-kumo-hairline pt-2 text-sm sm:hidden">
                <p className="min-w-0 flex-1 truncate text-kumo-subtle">
                  <span className="font-medium text-kumo-strong">Preview:</span>{" "}
                  {preheader}
                </p>
                <button
                  className="inline-flex min-h-6 shrink-0 cursor-pointer items-center font-medium text-kumo-strong underline underline-offset-4 focus-visible:rounded-xs focus-visible:outline-2 focus-visible:outline-kumo-focus"
                  onClick={() => setEditingPhonePreheader(true)}
                  type="button"
                >
                  Edit
                </button>
              </div>
            ) : null}

            <div
              className={`items-start gap-3 max-sm:flex-col max-sm:gap-1.5 max-sm:border-t max-sm:border-kumo-hairline max-sm:pt-2.5 ${editingPhonePreheader || !hasPreheader ? "flex" : "hidden sm:flex"}`}
            >
              <div className="flex h-9 w-20 shrink-0 items-center justify-between max-sm:h-auto max-sm:w-full">
                <label
                  className="text-sm text-kumo-subtle max-sm:font-medium"
                  htmlFor="campaign-studio-preheader"
                >
                  Preview text
                </label>
                {editingPhonePreheader ? (
                  <button
                    className="inline-flex min-h-6 cursor-pointer items-center text-sm font-medium text-kumo-strong underline underline-offset-4 focus-visible:rounded-xs focus-visible:outline-2 focus-visible:outline-kumo-focus sm:hidden"
                    onClick={() => {
                      setEditingPhonePreheader(false);

                      if (preheader.trim() === "") {
                        setPreheaderOpen(false);
                      }
                    }}
                    type="button"
                  >
                    Done
                  </button>
                ) : null}
              </div>
              <div className="flex min-w-0 flex-1 flex-col gap-1 max-sm:w-full">
                <div className="flex items-center gap-2">
                  <Input
                    aria-invalid={
                      preheaderError === undefined ? undefined : true
                    }
                    aria-label="Preview text"
                    className="h-9 min-w-0 flex-1 max-sm:h-11 max-sm:text-lg pointer-coarse:h-11 pointer-coarse:text-lg"
                    id="campaign-studio-preheader"
                    onChange={(event) => onChangePreheader(event.target.value)}
                    placeholder="Optional inbox preview snippet shown beside the subject"
                    ref={preheaderInputRef}
                    value={preheader}
                  />
                  <button
                    aria-label="Hide preview text"
                    className="mq-press hidden size-9.5 shrink-0 cursor-pointer items-center justify-center rounded-lg text-kumo-subtle hover:bg-kumo-tint hover:text-kumo-strong focus-visible:outline-2 focus-visible:outline-kumo-focus sm:flex pointer-coarse:size-11.5"
                    onClick={handleClearPreheader}
                    type="button"
                  >
                    <XIcon aria-hidden="true" className="size-4" />
                  </button>
                </div>
                {preheaderError === undefined ? null : (
                  <p className="text-sm text-kumo-danger" role="alert">
                    {preheaderError}
                  </p>
                )}
              </div>
            </div>
          </>
        ) : null}
      </div>
    </div>
  );
};

const ConflictBar = ({
  keeping,
  onKeepMine,
  onReloadLatest,
  reloading,
}: {
  readonly keeping: boolean;
  readonly onKeepMine: () => void;
  readonly onReloadLatest: () => void;
  readonly reloading: boolean;
}) => (
  <div
    className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-(--mq-warning-border) bg-(--mq-warning-tint) px-5 py-2.5 max-sm:flex-col max-sm:items-stretch max-sm:px-4"
    role="alert"
  >
    <div className="flex min-w-0 items-center gap-2 text-sm font-medium text-kumo-strong">
      <WarningCircleIcon
        aria-hidden="true"
        className="size-4 shrink-0 text-(--mq-warning-text)"
      />
      <span>This draft was updated in another tab</span>
    </div>
    <div className="flex items-center gap-2 max-sm:w-full">
      <BusyButton
        busy={keeping}
        busyLabel="Saving your draft…"
        className="h-8 max-sm:h-11 max-sm:flex-1 max-sm:justify-center max-sm:text-base"
        onClick={onKeepMine}
        size="sm"
        type="button"
        variant="secondary"
      >
        Keep my draft
      </BusyButton>
      <BusyButton
        busy={reloading}
        busyLabel="Reloading…"
        className="h-8 max-sm:h-11 max-sm:flex-1 max-sm:justify-center max-sm:text-base"
        onClick={onReloadLatest}
        size="sm"
        type="button"
        variant="primary"
      >
        Reload latest
      </BusyButton>
    </div>
  </div>
);

const hasDraftBodyContent = (draft: CampaignStudioDraft) => {
  if (draft.format === "visual") {
    return hasVisualDocumentContent(draft.document);
  }

  if (draft.format === "markdown") {
    return draft.markdown.trim() !== "";
  }

  return draft.html.trim() !== "";
};

const draftWithPickedTemplate = (
  current: CampaignStudioDraft,
  picked: {
    readonly document: Template["document"];
    readonly format: Template["format"];
    readonly html: string;
    readonly markdown: Template["markdown"];
    readonly subject: string | null;
  }
) => {
  const subject =
    current.subject.trim() === "" ? (picked.subject ?? "") : current.subject;

  if (picked.format === "visual" && picked.document !== null) {
    const loaded = loadVisualDocumentOrEmpty(picked.document, true);

    if (loaded.ok) {
      return {
        draft: {
          ...current,
          document: loaded.document,
          format: "visual" as const,
          html: picked.html,
          subject,
        },
        visualHtml: picked.html,
      };
    }
  }

  if (picked.format === "markdown" && picked.markdown !== null) {
    return {
      draft: {
        ...current,
        format: "markdown" as const,
        html: picked.html,
        markdown: picked.markdown,
        subject,
      },
      visualHtml: null,
    };
  }

  return {
    draft: {
      ...current,
      format: "html" as const,
      html: picked.html,
      subject,
    },
    visualHtml: null,
  };
};

const exportHtmlForSwitch = ({
  draft,
  exportCurrentVisualHtml,
  organization,
}: {
  readonly draft: CampaignStudioDraft;
  readonly exportCurrentVisualHtml: () => Promise<string>;
  readonly organization: Organization;
}) => {
  if (draft.format === "visual") {
    return exportCurrentVisualHtml();
  }

  if (draft.format === "markdown" && draft.markdown.trim() !== "") {
    return Promise.resolve(
      renderMarkdownEmailHtml(draft.markdown, {
        brandKit: organization.brandKit,
        organizationName: organization.name,
      })
    );
  }

  return Promise.resolve(draft.html);
};

const CampaignSavedDialogs = ({
  connectionName,
  deleteDialog,
  feedbackCapable,
  guard,
  lists,
  moreButtonRef,
  onRefused,
  onSentOrScheduled,
  organization,
  recipientCount,
  reviewButtonRef,
  savedCampaign,
  scheduleDialog,
  segments,
  sendDialog,
  testDialog,
}: {
  readonly connectionName: string;
  readonly deleteDialog: ReturnType<typeof useDialog>;
  readonly feedbackCapable: boolean;
  readonly guard: ReturnType<typeof useUnsavedChangesGuard>;
  readonly lists: readonly List[];
  readonly moreButtonRef: React.RefObject<HTMLButtonElement | null>;
  readonly onRefused: (refusal: SendRefusal) => void;
  readonly onSentOrScheduled: () => void;
  readonly organization: Organization;
  readonly recipientCount: ReturnType<typeof useRecipientCount>;
  readonly reviewButtonRef: React.RefObject<HTMLButtonElement | null>;
  readonly savedCampaign: Campaign | null;
  readonly scheduleDialog: ReturnType<typeof useDialog>;
  readonly segments: readonly Segment[];
  readonly sendDialog: ReturnType<typeof useDialog>;
  readonly testDialog: ReturnType<typeof useDialog>;
}) => {
  const navigate = useNavigate();
  const toast = useConfirmationToast();

  if (savedCampaign === null) {
    return null;
  }

  const count =
    recipientCount.isPlaceholderData || recipientCount.isError
      ? undefined
      : recipientCount.data;

  return (
    <>
      <SendCampaignDialog
        campaign={savedCampaign}
        connectionName={connectionName}
        count={count}
        feedbackCapable={feedbackCapable}
        finalFocus={reviewButtonRef}
        key={sendDialog.key}
        lists={lists}
        onExited={sendDialog.handleExited}
        onOpenChange={sendDialog.handleOpenChange}
        onRefused={(nextRefusal) => {
          onRefused(nextRefusal);
          sendDialog.setOpen(false);
        }}
        onSent={() => {
          guard.allowNextNavigation();
          sendDialog.setOpen(false);
          onSentOrScheduled();
          toast.add({ title: "Campaign is sending" });
          void navigate({
            params: { campaignId: savedCampaign.id },
            to: "/campaigns/$campaignId",
          });
        }}
        open={sendDialog.open}
        organization={organization}
        segments={segments}
      />

      <ScheduleCampaignDialog
        campaign={savedCampaign}
        connectionName={connectionName}
        count={count}
        finalFocus={reviewButtonRef}
        key={scheduleDialog.key}
        onExited={scheduleDialog.handleExited}
        onOpenChange={scheduleDialog.handleOpenChange}
        onRefused={(nextRefusal) => {
          onRefused(nextRefusal);
          scheduleDialog.setOpen(false);
        }}
        onScheduled={(scheduled) => {
          guard.allowNextNavigation();
          scheduleDialog.setOpen(false);
          onSentOrScheduled();
          toast.add({ title: "Campaign scheduled" });
          void navigate({
            params: { campaignId: scheduled.id },
            to: "/campaigns/$campaignId",
          });
        }}
        open={scheduleDialog.open}
        organization={organization}
      />

      <SendTestCampaignDialog
        campaign={savedCampaign}
        connectionName={connectionName}
        finalFocus={moreButtonRef}
        key={testDialog.key}
        onExited={testDialog.handleExited}
        onOpenChange={testDialog.handleOpenChange}
        open={testDialog.open}
        organization={organization}
      />

      <DeleteDraftDialog
        campaign={savedCampaign}
        finalFocus={moreButtonRef}
        key={deleteDialog.key}
        onDeleted={() => {
          guard.allowNextNavigation();
          deleteDialog.setOpen(false);
          toast.add({ title: "Draft deleted" });
          void navigate({ to: "/campaigns" });
        }}
        onExited={deleteDialog.handleExited}
        onOpenChange={deleteDialog.handleOpenChange}
        open={deleteDialog.open}
        organizationId={organization.id}
      />
    </>
  );
};

const StudioFormatSwitchDialog = ({
  dialog,
  onConfirm,
  onReset,
  pendingFormat,
  settingsButtonRef,
}: {
  readonly dialog: ReturnType<typeof useDialog>;
  readonly onConfirm: (target: "html" | "markdown") => void;
  readonly onReset: () => void;
  readonly pendingFormat: "html" | "markdown" | null;
  readonly settingsButtonRef: React.RefObject<HTMLButtonElement | null>;
}) => {
  const formId = useId();
  const isMarkdown = pendingFormat === "markdown";

  return (
    <ActionDialog
      actionLabel={isMarkdown ? "Switch to Markdown" : "Switch to HTML"}
      busy={false}
      description={
        isMarkdown
          ? "Switching from Visual to Markdown leaves visual block layout behind. You can switch back to Visual anytime while this tab is open."
          : "Switching from Visual to HTML exports your current layout into raw HTML so you can edit markup directly."
      }
      dismissLabel="Stay in Visual"
      finalFocus={settingsButtonRef}
      formId={formId}
      key={dialog.key}
      onExited={dialog.handleExited}
      onOpenChange={(nextOpen) => {
        dialog.handleOpenChange(nextOpen);

        if (!nextOpen) {
          onReset();
        }
      }}
      open={dialog.open}
      title={isMarkdown ? "Switch to Markdown?" : "Switch to HTML?"}
    >
      <form
        id={formId}
        onSubmit={(event) => {
          event.preventDefault();
          dialog.setOpen(false);
          onReset();

          if (pendingFormat !== null) {
            onConfirm(pendingFormat);
          }
        }}
      />
    </ActionDialog>
  );
};

const StudioBodyPane = ({
  activeDocument,
  activeFormat,
  activeHtml,
  activeMarkdown,
  activePreheader,
  activeSubject,
  contentError,
  draft,
  editorKey,
  editorRef,
  imageUploadsEnabled,
  instanceLoading,
  keepingConflict,
  mergeTags,
  onChangeDocument,
  onChangeHtml,
  onChangeMarkdown,
  onClearError,
  onError,
  onKeepMine,
  onMountMeasure,
  onReloadLatest,
  onRetrySave,
  onSyncedBlockApplied,
  organization,
  reloadingConflict,
  saveState,
  sendTest,
}: {
  readonly activeDocument: CampaignStudioDraft["document"];
  readonly activeFormat: CampaignFormat;
  readonly activeHtml: string;
  readonly activeMarkdown: string;
  readonly activePreheader: string;
  readonly activeSubject: string;
  readonly contentError?: string | undefined;
  readonly draft: CampaignStudioDraft;
  readonly editorKey: string;
  readonly editorRef: React.RefObject<MailquiltEditor | null>;
  readonly imageUploadsEnabled: boolean;
  readonly instanceLoading: boolean;
  readonly keepingConflict: boolean;
  readonly mergeTags: readonly MergeTagOption[];
  readonly onChangeDocument: (next: CampaignStudioDraft["document"]) => void;
  readonly onChangeHtml: (next: string) => void;
  readonly onChangeMarkdown: (next: string) => void;
  readonly onClearError: () => void;
  readonly onError: (reason: string) => void;
  readonly onKeepMine: () => void;
  readonly onMountMeasure: () => void;
  readonly onReloadLatest: () => void;
  readonly onRetrySave: () => void;
  readonly onSyncedBlockApplied: (result: SyncContentBlockResult) => void;
  readonly organization: Organization;
  readonly reloadingConflict: boolean;
  readonly saveState: SaveState;
  readonly sendTest?:
    | ((email: {
        html: string;
        subject: string | undefined;
        text: string;
      }) => Promise<void>)
    | undefined;
}) => (
  <>
    {saveState.kind === "conflict" ? (
      <ConflictBar
        keeping={keepingConflict}
        onKeepMine={onKeepMine}
        onReloadLatest={onReloadLatest}
        reloading={reloadingConflict}
      />
    ) : null}

    {saveState.kind === "error" ? (
      <div
        className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-kumo-danger/30 bg-kumo-danger-tint px-5 py-2.5 text-sm text-kumo-danger max-sm:px-4"
        role="alert"
      >
        <span>{saveState.message}</span>
        <Button
          className="h-8"
          onClick={onRetrySave}
          size="sm"
          type="button"
          variant="secondary"
        >
          Try again
        </Button>
      </div>
    ) : null}

    <div className="flex min-h-0 flex-1 flex-col">
      {activeFormat === "visual" ? (
        <MailquiltEditorHost
          checkRules={TEMPLATE_CHECK_RULES}
          chrome="docked"
          className="mq-editor-host block min-h-[600px] w-full flex-1"
          documentValue={activeDocument}
          editorRef={editorRef}
          imageUploadsEnabled={imageUploadsEnabled}
          instanceLoading={instanceLoading}
          key={editorKey}
          mergeTags={mergeTags}
          onChangeDocument={onChangeDocument}
          onClearError={onClearError}
          onError={onError}
          onMountMeasure={onMountMeasure}
          onSyncedBlockApplied={onSyncedBlockApplied}
          organization={organization}
          preset="simple"
          sendTest={sendTest}
          strings={STUDIO_EDITOR_STRINGS}
          subject={activeSubject}
        />
      ) : (
        <CampaignStudioCodePane
          contentError={contentError}
          format={activeFormat}
          fromEmail={draft.fromEmail}
          fromName={draft.fromName}
          html={activeHtml}
          markdown={activeMarkdown}
          mergeTags={mergeTags}
          onChangeHtml={onChangeHtml}
          onChangeMarkdown={onChangeMarkdown}
          organization={organization}
          preheader={activePreheader}
          subject={activeSubject}
        />
      )}
    </div>
  </>
);

const computeEffectiveHtml = ({
  activeFormat,
  activeHtml,
  activeMarkdown,
  activeVisualHtml,
  organization,
}: {
  readonly activeFormat: CampaignFormat;
  readonly activeHtml: string;
  readonly activeMarkdown: string;
  readonly activeVisualHtml: string;
  readonly organization: Organization;
}) => {
  if (activeFormat === "visual") {
    return activeVisualHtml;
  }

  if (activeFormat === "markdown") {
    return activeMarkdown.trim() === ""
      ? ""
      : renderMarkdownEmailHtml(activeMarkdown, {
          brandKit: organization.brandKit,
          organizationName: organization.name,
        });
  }

  return activeHtml;
};

const computeIsDraftDirty = ({
  draft,
  initialDraft,
  lastSavedDraft,
  savedCampaign,
}: {
  readonly draft: CampaignStudioDraft;
  readonly initialDraft: CampaignStudioDraft;
  readonly lastSavedDraft: CampaignStudioDraft;
  readonly savedCampaign: Campaign | null;
}) => {
  if (savedCampaign === null) {
    return !sameStudioDraft(draft, initialDraft);
  }

  return !sameStudioDraft(draft, lastSavedDraft);
};

const isTrackingDomainRequiredNow = ({
  createError,
  hosted,
  updateError,
}: {
  readonly createError: Error | null;
  readonly hosted: boolean | undefined;
  readonly updateError: Error | null;
}) =>
  hosted === true ||
  createError instanceof TrackingDomainRequired ||
  updateError instanceof TrackingDomainRequired;

const shouldReconcileCleanServerDraft = (
  initialCampaign: Campaign | null,
  {
    isDirty,
    saveKind,
    syncedInitialCampaign,
  }: {
    readonly isDirty: boolean;
    readonly saveKind: SaveState["kind"];
    readonly syncedInitialCampaign: Campaign | null;
  }
): initialCampaign is Campaign =>
  initialCampaign !== null &&
  initialCampaign !== syncedInitialCampaign &&
  !isDirty &&
  saveKind !== "saving";

const CorruptVisualFallback = ({
  onOpenAsHtml,
}: {
  readonly onOpenAsHtml: () => void;
}) => (
  <PageFrame>
    <h1 className="sr-only">Campaign</h1>
    <TableRegion bordered label="Campaign">
      <EmptyState
        actions={
          <Button onClick={onOpenAsHtml} type="button" variant="primary">
            Open as HTML
          </Button>
        }
        description="This campaign’s visual document couldn’t be loaded, so it wasn’t opened in the visual editor to protect your saved content."
        title="Visual document couldn’t be opened"
      />
    </TableRegion>
  </PageFrame>
);

const resolveActiveConnectionInfo = (
  connections: readonly ProviderConnection[],
  savedCampaign: Campaign | null,
  draft: CampaignStudioDraft
) => {
  const activeConnection = connections.find(
    (item) =>
      item.id ===
      (savedCampaign?.providerConnectionId ?? draft.providerConnectionId)
  );

  return {
    connectionName: activeConnection?.name ?? "your provider",
    feedbackCapable:
      activeConnection !== undefined &&
      isFeedbackCapableConnection(activeConnection),
  };
};

const applyActiveVariantPatch = (
  current: CampaignStudioDraft,
  editingVariantB: boolean,
  patch:
    | { readonly kind: "html"; readonly value: string }
    | { readonly kind: "markdown"; readonly value: string }
) => {
  if (patch.kind === "html") {
    return editingVariantB
      ? { ...current, abVariantBHtml: patch.value }
      : { ...current, html: patch.value };
  }

  return editingVariantB
    ? { ...current, abVariantBMarkdown: patch.value }
    : { ...current, markdown: patch.value };
};

const resolveActiveAbEditorFields = (
  draft: CampaignStudioDraft,
  activeAbVariant: "A" | "B",
  validationErrors: ReturnType<typeof validateStudioFields>,
  showSubjectError: boolean
) => {
  const editingVariantB =
    draft.abEnabled && draft.abAxis === "content" && activeAbVariant === "B";

  const visibleSubjectError = showSubjectError
    ? validationErrors.subject
    : undefined;

  const visibleVariantBSubjectError = showSubjectError
    ? validationErrors.abVariantBSubject
    : undefined;

  if (editingVariantB) {
    return {
      activeDocument: draft.abVariantBDocument,
      activeFormat: draft.abVariantBFormat,
      activeHtml: draft.abVariantBHtml,
      activeMarkdown: draft.abVariantBMarkdown,
      activePreheader: draft.abVariantBPreheader,
      activeSubject: draft.abVariantBSubject,
      contentError: validationErrors.abVariantBContent,
      editingVariantB: true,
      editorKey: "ab-variant-b",
      visibleSubjectError,
      visibleVariantBSubjectError,
    };
  }

  return {
    activeDocument: draft.document,
    activeFormat: draft.format,
    activeHtml: draft.html,
    activeMarkdown: draft.markdown,
    activePreheader: draft.preheader,
    activeSubject: draft.subject,
    contentError: validationErrors.content,
    editingVariantB: false,
    editorKey: "ab-variant-a",
    visibleSubjectError,
    visibleVariantBSubjectError,
  };
};

const hasInitialPreheader = (draft: CampaignStudioDraft) =>
  draft.preheader.trim() !== "" || draft.abVariantBPreheader.trim() !== "";

const studioPageHeading = (savedCampaign: Campaign | null, subject: string) =>
  savedCampaign === null ? "New campaign" : `Edit draft: ${subject}`;

const exportVariantBHtmlForSwitch = async ({
  draft,
  exportCurrentVisualHtml,
  organization,
}: {
  readonly draft: CampaignStudioDraft;
  readonly exportCurrentVisualHtml: () => Promise<string>;
  readonly organization: Organization;
}) => {
  if (draft.abVariantBFormat === "visual") {
    return await exportCurrentVisualHtml();
  }

  if (draft.abVariantBFormat === "markdown") {
    return renderMarkdownEmailHtml(draft.abVariantBMarkdown, {
      brandKit: organization.brandKit,
      organizationName: organization.name,
    });
  }

  return draft.abVariantBHtml;
};

const StudioEnvelopeSection = ({
  activeAbVariant,
  activePreheader,
  activeSubject,
  draft,
  editingVariantB,
  mergeTags,
  onSelectAbContentVariant,
  preheaderOpen,
  setDraft,
  setPreheaderOpen,
  setShowSubjectError,
  showSubjectError,
  subjectInputRef,
  validationErrors,
  visibleSubjectError,
  visibleVariantBSubjectError,
}: {
  readonly activeAbVariant: "A" | "B";
  readonly activePreheader: string;
  readonly activeSubject: string;
  readonly draft: CampaignStudioDraft;
  readonly editingVariantB: boolean;
  readonly mergeTags: readonly MergeTagOption[];
  readonly onSelectAbContentVariant: (next: "A" | "B") => void;
  readonly preheaderOpen: boolean;
  readonly setDraft: React.Dispatch<React.SetStateAction<CampaignStudioDraft>>;
  readonly setPreheaderOpen: (open: boolean) => void;
  readonly setShowSubjectError: (show: boolean) => void;
  readonly showSubjectError: boolean;
  readonly subjectInputRef: React.RefObject<HTMLInputElement | null>;
  readonly validationErrors: ReturnType<typeof validateStudioFields>;
  readonly visibleSubjectError: string | undefined;
  readonly visibleVariantBSubjectError: string | undefined;
}) => (
  <>
    {draft.abEnabled && draft.abAxis === "content" ? (
      <AbContentVariantBar
        activeVariant={activeAbVariant}
        evaluationWindowHours={draft.abEvaluationWindowHours}
        onSelectVariant={onSelectAbContentVariant}
        samplePercent={draft.abSamplePercent}
      />
    ) : null}

    {draft.abEnabled && draft.abAxis === "subject_preheader" ? (
      <SubjectAbEnvelopeHeader
        mergeTags={mergeTags}
        onChangePreheaderA={(next) =>
          setDraft((current) => ({ ...current, preheader: next }))
        }
        onChangePreheaderB={(next) =>
          setDraft((current) => ({
            ...current,
            abVariantBPreheader: next,
          }))
        }
        onChangeSubjectA={(next) => {
          setDraft((current) => ({ ...current, subject: next }));

          if (showSubjectError && next.trim() !== "") {
            setShowSubjectError(false);
          }
        }}
        onChangeSubjectB={(next) =>
          setDraft((current) => ({ ...current, abVariantBSubject: next }))
        }
        preheaderA={draft.preheader}
        preheaderAError={validationErrors.preheader}
        preheaderB={draft.abVariantBPreheader}
        preheaderBError={validationErrors.abVariantBPreheader}
        preheaderOpen={preheaderOpen}
        setPreheaderOpen={setPreheaderOpen}
        subjectA={draft.subject}
        subjectAError={visibleSubjectError}
        subjectAInputRef={subjectInputRef}
        subjectB={draft.abVariantBSubject}
        subjectBError={visibleVariantBSubjectError}
      />
    ) : (
      <EnvelopeHeader
        mergeTags={mergeTags}
        onChangePreheader={(next) =>
          setDraft((current) =>
            editingVariantB
              ? { ...current, abVariantBPreheader: next }
              : { ...current, preheader: next }
          )
        }
        onChangeSubject={(next) => {
          setDraft((current) =>
            editingVariantB
              ? { ...current, abVariantBSubject: next }
              : { ...current, subject: next }
          );

          if (showSubjectError && next.trim() !== "") {
            setShowSubjectError(false);
          }
        }}
        preheader={activePreheader}
        preheaderError={
          editingVariantB
            ? validationErrors.abVariantBPreheader
            : validationErrors.preheader
        }
        preheaderOpen={preheaderOpen}
        setPreheaderOpen={setPreheaderOpen}
        subject={activeSubject}
        subjectError={
          editingVariantB ? visibleVariantBSubjectError : visibleSubjectError
        }
        subjectInputRef={subjectInputRef}
      />
    )}
  </>
);

/**
 * Writing-first Campaign Studio: native visual email editor (`preset="simple"`),
 * Markdown & HTML split modes, debounced optimistic-concurrency autosave,
 * inline conflict recovery, Settings drawer, and Review & send drawer.
 */
export const CampaignStudio = ({
  connections,
  initialCampaign = null,
  initialSegmentId,
  lists,
  onDirtyChange,
  onRefetchDeleted,
  organization,
  segments,
  starterDraft = null,
  template = null,
}: {
  readonly connections: readonly ProviderConnection[];
  readonly initialCampaign?: Campaign | null;
  readonly initialSegmentId?: SegmentId | undefined;
  readonly lists: readonly List[];
  readonly onDirtyChange?: (dirty: boolean) => void;
  readonly onRefetchDeleted?: (error: Error) => void;
  readonly organization: Organization;
  readonly segments: readonly Segment[];
  readonly starterDraft?: StarterCampaignDraft | null;
  readonly template?: Template | null;
}) => {
  const queryClient = useQueryClient();
  const toast = useConfirmationToast();
  const instanceStatus = useInstanceStatus();
  const fieldsQuery = useContactFields(organization.id);
  const domainsQuery = useSendingDomains(organization.id);

  const billingQuery = useOrganizationBilling(organization.id, {
    enabled: instanceStatus.data?.hosted === true,
  });

  const initialBuild = useMemo(
    () =>
      initialCampaignStudioDraft({
        campaign: initialCampaign,
        connections,
        initialSegmentId,
        lists,
        organization,
        starterDraft,
        template,
      }),
    [
      connections,
      initialCampaign,
      initialSegmentId,
      lists,
      organization,
      starterDraft,
      template,
    ]
  );

  const [savedCampaign, setSavedCampaign] = useState<Campaign | null>(
    initialCampaign
  );

  const [syncedInitialCampaign, setSyncedInitialCampaign] =
    useState<Campaign | null>(initialCampaign);

  const [draft, setDraft] = useState<CampaignStudioDraft>(initialBuild.draft);

  const [lastSavedDraft, setLastSavedDraft] = useState<CampaignStudioDraft>(
    initialBuild.draft
  );

  const [visualHtml, setVisualHtml] = useState<string>(initialBuild.draft.html);

  const [visualHtmlB, setVisualHtmlB] = useState<string>(
    initialBuild.draft.abVariantBHtml
  );

  const [activeAbVariant, setActiveAbVariant] = useState<"A" | "B">("A");
  const [saveState, setSaveState] = useState<SaveState>({ kind: "idle" });
  const [showSubjectError, setShowSubjectError] = useState(false);

  const [preheaderOpen, setPreheaderOpen] = useState(
    hasInitialPreheader(initialBuild.draft)
  );

  const [settingsOpen, setSettingsOpen] = useState(false);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [savingReview, setSavingReview] = useState(false);
  const [reloadingConflict, setReloadingConflict] = useState(false);
  const [keepingConflict, setKeepingConflict] = useState(false);
  const [recoveredAsHtml, setRecoveredAsHtml] = useState(false);
  const [refusal, setRefusal] = useState<SendRefusal | undefined>(undefined);

  const [pendingFormatSwitch, setPendingFormatSwitch] = useState<
    "html" | "markdown" | null
  >(null);

  const editorRef = useRef<MailquiltEditor | null>(null);
  const subjectInputRef = useRef<HTMLInputElement | null>(null);
  const settingsButtonRef = useRef<HTMLButtonElement | null>(null);
  const reviewButtonRef = useRef<HTMLButtonElement | null>(null);
  const moreButtonRef = useRef<HTMLButtonElement | null>(null);
  const revisionRef = useRef<number>(initialCampaign?.revision ?? 1);
  const savedCampaignRef = useRef<Campaign | null>(initialCampaign);
  const draftRef = useRef<CampaignStudioDraft>(draft);
  const lastSavedDraftRef = useRef<CampaignStudioDraft>(lastSavedDraft);
  const visualHtmlRef = useRef<string>(visualHtml);
  const visualHtmlBRef = useRef<string>(visualHtmlB);
  const activeAbVariantRef = useRef<"A" | "B">(activeAbVariant);
  const exportSeqRef = useRef(0);
  const inFlightSaveRef = useRef<Promise<Campaign | null> | null>(null);

  const templatePickerDialog = useDialog();
  const formatSwitchDialog = useDialog();
  const sendDialog = useDialog();
  const scheduleDialog = useDialog();
  const testDialog = useDialog();
  const deleteDialog = useDialog();

  const createCampaign = useCreateCampaign(organization.id);
  const updateCampaign = useUpdateCampaign(organization.id);

  const duplicateAction = useDuplicateCampaignAction(organization.id);

  useLayoutEffect(() => {
    draftRef.current = draft;
  }, [draft]);

  useLayoutEffect(() => {
    lastSavedDraftRef.current = lastSavedDraft;
  }, [lastSavedDraft]);

  useLayoutEffect(() => {
    visualHtmlRef.current = visualHtml;
  }, [visualHtml]);

  useLayoutEffect(() => {
    visualHtmlBRef.current = visualHtmlB;
  }, [visualHtmlB]);

  useLayoutEffect(() => {
    activeAbVariantRef.current = activeAbVariant;
  }, [activeAbVariant]);

  useLayoutEffect(() => {
    savedCampaignRef.current = savedCampaign;

    if (savedCampaign !== null) {
      revisionRef.current = savedCampaign.revision;
    }
  }, [savedCampaign]);

  const editorReady = initialBuild.documentOk || recoveredAsHtml;

  const isDirty = computeIsDraftDirty({
    draft,
    initialDraft: initialBuild.draft,
    lastSavedDraft,
    savedCampaign,
  });

  if (
    shouldReconcileCleanServerDraft(initialCampaign, {
      isDirty,
      saveKind: saveState.kind,
      syncedInitialCampaign,
    })
  ) {
    const rebuilt = initialCampaignStudioDraft({
      campaign: initialCampaign,
      connections,
    });

    setSyncedInitialCampaign(initialCampaign);
    setSavedCampaign(initialCampaign);
    setDraft(rebuilt.draft);
    setLastSavedDraft(rebuilt.draft);
    setVisualHtml(initialCampaign.html);
    setVisualHtmlB(rebuilt.draft.abVariantBHtml);
  }

  const guard = useUnsavedChangesGuard(editorReady && isDirty);

  useEffect(() => {
    onDirtyChange?.(editorReady && isDirty);
  }, [editorReady, isDirty, onDirtyChange]);

  const recipientCount = useRecipientCount(organization.id, {
    excludedListIds: draft.excludedListIds,
    excludedSegmentIds: draft.excludedSegmentIds,
    listIds: draft.listIds,
    segmentIds: draft.segmentIds,
  });

  const mergeTags = useMemo(
    () => buildMergeTagOptions(fieldsQuery.data),
    [fieldsQuery.data]
  );

  const validationErrors = useMemo(() => validateStudioFields(draft), [draft]);

  const visibleSubjectError = showSubjectError
    ? validationErrors.subject
    : undefined;

  const exportCurrentVisualHtml = useCallback(async () => {
    const isEditingB =
      draftRef.current.abEnabled &&
      draftRef.current.abAxis === "content" &&
      activeAbVariantRef.current === "B";

    const currentFormat = isEditingB
      ? draftRef.current.abVariantBFormat
      : draftRef.current.format;

    const currentRef = isEditingB ? visualHtmlBRef : visualHtmlRef;

    if (currentFormat !== "visual") {
      return currentRef.current;
    }

    if (editorRef.current !== null) {
      const seq = exportSeqRef.current + 1;
      exportSeqRef.current = seq;
      const targetVariant = isEditingB ? "B" : "A";

      try {
        const exported = await editorRef.current.exportHtml();

        if (exported.trim() !== "") {
          if (
            seq === exportSeqRef.current &&
            activeAbVariantRef.current === targetVariant
          ) {
            if (isEditingB) {
              setVisualHtmlB(exported);
              visualHtmlBRef.current = exported;
            } else {
              setVisualHtml(exported);
              visualHtmlRef.current = exported;
            }
          }

          return exported;
        }
      } catch {
        // WARNING: fallback to cached visualHtml if custom element export is unavailable (e.g. happy-dom).
      }
    }

    if (currentRef.current.trim() !== "") {
      return currentRef.current;
    }

    return "<p></p>";
  }, []);

  const handlePersistError = useCallback(
    (failure: Error) => {
      const conflict = readCampaignRevisionConflict(failure);

      if (conflict !== null) {
        if (
          conflict.currentRevision !== null &&
          conflict.currentRevision === revisionRef.current
        ) {
          setSaveState({ kind: "idle" });

          return;
        }

        setSaveState({
          currentRevision: conflict.currentRevision,
          kind: "conflict",
        });

        return;
      }

      if (
        failure instanceof ListNotFound ||
        failure instanceof SegmentNotFound ||
        failure instanceof ProviderConnectionNotFound
      ) {
        onRefetchDeleted?.(failure);
      }

      if (
        failure instanceof CampaignNotDraft ||
        failure instanceof CampaignNotFound
      ) {
        void queryClient.invalidateQueries({
          queryKey: ["organizations", organization.id, "campaigns"],
        });
      }

      setSaveState({
        kind: "error",
        message: studioSaveFailureMessage(failure),
      });
    },
    [onRefetchDeleted, organization.id, queryClient]
  );

  const persistDraft = useCallback(
    (options?: {
      readonly expectedRevisionOverride?: number;
      readonly silentValidation?: boolean;
    }) => {
      const previous = inFlightSaveRef.current;

      const run = async () => {
        if (previous !== null) {
          const prior = await previous;

          if (
            options?.expectedRevisionOverride === undefined &&
            savedCampaignRef.current !== null &&
            sameStudioDraft(draftRef.current, lastSavedDraftRef.current)
          ) {
            return prior;
          }
        }

        const snapshotDraft = draftRef.current;
        const exportedActiveHtml = await exportCurrentVisualHtml();

        const isEditingB =
          snapshotDraft.abEnabled &&
          snapshotDraft.abAxis === "content" &&
          activeAbVariantRef.current === "B";

        const renderedVisualHtml = isEditingB
          ? visualHtmlRef.current
          : exportedActiveHtml;

        const renderedVisualHtmlB = isEditingB
          ? exportedActiveHtml
          : visualHtmlBRef.current;

        const built = buildStudioCampaignPayload({
          connections,
          draft: snapshotDraft,
          organization,
          renderedVisualHtml,
          renderedVisualHtmlB,
        });

        if (!built.ok) {
          if (!options?.silentValidation) {
            setShowSubjectError(true);
            setSaveState({ kind: "error", message: built.error });
          }

          return null;
        }

        setSaveState({ kind: "saving" });

        try {
          const currentSaved = savedCampaignRef.current;
          let saved: Campaign;

          if (currentSaved === null) {
            saved = await createCampaign.mutateAsync(built.payload);
            syncDraftUrlWithoutRemount(saved.id);
          } else {
            const expectedRevision =
              options?.expectedRevisionOverride ?? revisionRef.current;

            saved = await updateCampaign.mutateAsync({
              campaignId: currentSaved.id,
              draft: {
                ...built.payload,
                expectedRevision,
              },
            });
          }

          savedCampaignRef.current = saved;
          revisionRef.current = saved.revision;
          lastSavedDraftRef.current = snapshotDraft;
          setSavedCampaign(saved);
          setLastSavedDraft(snapshotDraft);
          setSaveState({ kind: "saved" });
          setRefusal(undefined);

          return saved;
        } catch (error) {
          handlePersistError(
            error instanceof Error ? error : new Error(String(error))
          );

          return null;
        }
      };

      const promise = run().finally(() => {
        if (inFlightSaveRef.current === promise) {
          inFlightSaveRef.current = null;
        }
      });

      inFlightSaveRef.current = promise;

      return promise;
    },
    [
      connections,
      createCampaign,
      exportCurrentVisualHtml,
      handlePersistError,
      organization,
      updateCampaign,
    ]
  );

  useEffect(() => {
    if (!editorReady) {
      return;
    }

    if (!isDirty || saveState.kind === "conflict") {
      return;
    }

    if (draft.subject.trim() === "") {
      return;
    }

    const errors = validateStudioFields(draft);

    if (Object.keys(errors).length > 0) {
      return;
    }

    const timer = window.setTimeout(() => {
      void persistDraft({ silentValidation: true });
    }, AUTOSAVE_DEBOUNCE_MS);

    return () => window.clearTimeout(timer);
  }, [draft, editorReady, isDirty, persistDraft, saveState.kind]);

  const handleDocumentChange = useCallback(
    (nextDoc: CampaignStudioDraft["document"]) => {
      setDraft((current) => ({ ...current, document: nextDoc }));
      void exportCurrentVisualHtml();
    },
    [exportCurrentVisualHtml]
  );

  const handleVariantBDocumentChange = useCallback(
    (nextDoc: CampaignStudioDraft["document"]) => {
      setDraft((current) => ({ ...current, abVariantBDocument: nextDoc }));
      void exportCurrentVisualHtml();
    },
    [exportCurrentVisualHtml]
  );

  const handleOpenReview = async () => {
    if (draft.subject.trim() === "") {
      setShowSubjectError(true);
      subjectInputRef.current?.focus();

      return;
    }

    if (saveState.kind === "conflict") {
      return;
    }

    if (savedCampaign === null || isDirty) {
      setSavingReview(true);
      const saved = await persistDraft({ silentValidation: false });
      setSavingReview(false);

      if (saved === null) {
        if (validationErrors.subject !== undefined) {
          subjectInputRef.current?.focus();
        }

        return;
      }
    }

    setReviewOpen(true);
  };

  const handleKeepMyDraft = async () => {
    if (saveState.kind !== "conflict" || keepingConflict) {
      return;
    }

    setKeepingConflict(true);
    let overrideRevision = saveState.currentRevision;

    if (overrideRevision === null && savedCampaign !== null) {
      try {
        const latest = await callApi((client) =>
          client.campaigns.get({
            params: {
              campaignId: savedCampaign.id,
              organizationId: organization.id,
            },
          })
        );

        overrideRevision = latest.revision;
      } catch {
        setKeepingConflict(false);

        return;
      }
    }

    const saved = await persistDraft({
      expectedRevisionOverride: overrideRevision ?? undefined,
      silentValidation: false,
    });

    setKeepingConflict(false);

    if (saved !== null) {
      toast.add({ title: "Kept your draft" });
    }
  };

  const handleReloadLatest = async () => {
    if (savedCampaign === null || reloadingConflict) {
      return;
    }

    setReloadingConflict(true);

    try {
      const latest = await callApi((client) =>
        client.campaigns.get({
          params: {
            campaignId: savedCampaign.id,
            organizationId: organization.id,
          },
        })
      );

      await updateQueryData(
        queryClient,
        campaignKey(organization.id, latest.id),
        latest
      );

      const rebuilt = initialCampaignStudioDraft({
        campaign: latest,
        connections,
      });

      savedCampaignRef.current = latest;
      revisionRef.current = latest.revision;
      setSavedCampaign(latest);
      setDraft(rebuilt.draft);
      setLastSavedDraft(rebuilt.draft);
      setVisualHtml(latest.html);
      setVisualHtmlB(rebuilt.draft.abVariantBHtml);
      setPreheaderOpen(hasInitialPreheader(rebuilt.draft));
      setSaveState({ kind: "saved" });
      toast.add({ title: "Reloaded latest draft" });
    } catch {
      setSaveState({
        kind: "error",
        message:
          "Mailquilt couldn’t reload the latest draft. Check your connection, then try again.",
      });
    }

    setReloadingConflict(false);
  };

  const applyFormatSwitch = async (next: CampaignFormat) => {
    const isEditingB =
      draft.abEnabled && draft.abAxis === "content" && activeAbVariant === "B";

    const currentFormat = isEditingB ? draft.abVariantBFormat : draft.format;

    if (next === currentFormat) {
      return;
    }

    if (next === "html") {
      const exported = isEditingB
        ? await exportVariantBHtmlForSwitch({
            draft,
            exportCurrentVisualHtml,
            organization,
          })
        : await exportHtmlForSwitch({
            draft,
            exportCurrentVisualHtml,
            organization,
          });

      setDraft((current) =>
        isEditingB
          ? {
              ...current,
              abVariantBFormat: "html",
              abVariantBHtml:
                exported.trim() === "" ? DEFAULT_CAMPAIGN_HTML : exported,
            }
          : {
              ...current,
              format: "html",
              html: exported.trim() === "" ? DEFAULT_CAMPAIGN_HTML : exported,
            }
      );

      return;
    }

    if (next === "markdown") {
      setDraft((current) =>
        isEditingB
          ? {
              ...current,
              abVariantBFormat: "markdown",
              abVariantBMarkdown:
                current.abVariantBMarkdown.trim() === ""
                  ? DEFAULT_CAMPAIGN_MARKDOWN
                  : current.abVariantBMarkdown,
            }
          : {
              ...current,
              format: "markdown",
              markdown:
                current.markdown.trim() === ""
                  ? DEFAULT_CAMPAIGN_MARKDOWN
                  : current.markdown,
            }
      );

      return;
    }

    setDraft((current) =>
      isEditingB
        ? { ...current, abVariantBFormat: "visual" }
        : { ...current, format: "visual" }
    );
  };

  const handleRequestFormatChange = (next: CampaignFormat) => {
    const isEditingB =
      draft.abEnabled && draft.abAxis === "content" && activeAbVariant === "B";

    const currentFormat = isEditingB ? draft.abVariantBFormat : draft.format;
    const currentDoc = isEditingB ? draft.abVariantBDocument : draft.document;

    if (next === currentFormat) {
      return;
    }

    if (
      currentFormat === "visual" &&
      next !== "visual" &&
      hasVisualDocumentContent(currentDoc)
    ) {
      setPendingFormatSwitch(next);
      formatSwitchDialog.setOpen(true);

      return;
    }

    void applyFormatSwitch(next);
  };

  const handleApplyPickedTemplate = (picked: {
    readonly document: Template["document"];
    readonly format: Template["format"];
    readonly html: string;
    readonly markdown: Template["markdown"];
    readonly name: string;
    readonly subject: string | null;
  }) => {
    const next = draftWithPickedTemplate(draftRef.current, picked);

    if (next.visualHtml !== null) {
      setVisualHtml(next.visualHtml);
    }

    setDraft(next.draft);
    toast.add({ title: `Loaded “${picked.name}”` });
  };

  const handleOpenSendTest = async () => {
    if (savedCampaign === null || saveState.kind === "conflict") {
      return;
    }

    if (isDirty) {
      const saved = await persistDraft({ silentValidation: false });

      if (saved === null) {
        return;
      }
    }

    testDialog.setOpen(true);
  };

  const handleCheckModeSendTest = useCallback(
    async (email: {
      readonly html: string;
      readonly subject: string | undefined;
      readonly text: string;
    }) => {
      const active =
        savedCampaignRef.current === null || isDirty
          ? await persistDraft({ silentValidation: false })
          : savedCampaignRef.current;

      if (active === null) {
        if (draftRef.current.subject.trim() === "") {
          throw new Error("Add a subject line before sending a test.");
        }

        const fieldErrors = Object.values(
          validateStudioFields(draftRef.current)
        );

        throw new Error(
          fieldErrors[0] ??
            "Save this draft before sending a test. Check any highlighted fields or your connection."
        );
      }

      try {
        const trimmedSubject = email.subject?.trim();

        const payload =
          trimmedSubject !== undefined && trimmedSubject !== ""
            ? { html: email.html, subject: trimmedSubject }
            : { html: email.html };

        await callApi((client) =>
          client.campaigns.testSend({
            params: { campaignId: active.id, organizationId: organization.id },
            payload,
          })
        );
      } catch (error) {
        throw new Error(
          matchApiError(
            error instanceof Error ? error : new Error(String(error)),
            {
              fallback: (failure) =>
                failure instanceof SendFailed && failure.detail.trim() !== ""
                  ? `The provider couldn’t send the test email: ${failure.detail}`
                  : "Couldn’t send the test email. Check your connection and try again.",
              overrides: {
                BillingAccountReadOnly:
                  "This billing account is in read-only mode. Reactivate your plan to send test emails.",
                CampaignSenderRequired:
                  "Choose a From address in Settings before sending a test.",
                DnsLookupFailed:
                  "Couldn’t verify your sending domain DNS right now. Try again shortly.",
                InvalidTemplateContent: (failure) =>
                  failure instanceof InvalidTemplateContent &&
                  failure.detail !== ""
                    ? failure.detail
                    : "The email content isn’t valid for test sending.",
                OrganizationSuspended:
                  "This organization is suspended and cannot send email.",
                ProviderConnectionNotFound:
                  "Choose a provider connection in Settings before sending a test.",
                RateLimited:
                  "You’ve sent too many test emails recently. Wait a few minutes and try again.",
                SendingDomainNotReady:
                  "Your sending domain isn’t ready yet. Check DKIM and DMARC in Domains.",
                SendingDomainRequired:
                  "Add your From domain in Domains before sending a test.",
              },
            }
          ),
          { cause: error }
        );
      }
    },
    [isDirty, organization.id, persistDraft]
  );

  const handleSyncedBlockApplied = useCallback(
    (result: SyncContentBlockResult) => {
      const { current } = savedCampaignRef;

      if (current === null) {
        return;
      }

      const matched = result.updatedCampaigns.find(
        (item) => item.id === current.id
      );

      if (matched !== undefined) {
        revisionRef.current = matched.revision;
        setSavedCampaign((prev) =>
          prev === null ? null : { ...prev, revision: matched.revision }
        );
        setSaveState((prev) =>
          prev.kind === "conflict" && prev.currentRevision === matched.revision
            ? { kind: "idle" }
            : prev
        );
      }
    },
    []
  );

  if (!editorReady) {
    return (
      <CorruptVisualFallback
        onOpenAsHtml={() => {
          setRecoveredAsHtml(true);
          setDraft((current) => ({
            ...current,
            document: createEmail(),
            format: "html",
          }));
        }}
      />
    );
  }

  const { connectionName, feedbackCapable } = resolveActiveConnectionInfo(
    connections,
    savedCampaign,
    draft
  );

  const trackingDomainRequired = isTrackingDomainRequiredNow({
    createError: createCampaign.error,
    hosted: instanceStatus.data?.hosted,
    updateError: updateCampaign.error,
  });

  const hasExistingContent = hasDraftBodyContent(draft);

  const {
    activeDocument,
    activeFormat,
    activeHtml,
    activeMarkdown,
    activePreheader,
    activeSubject,
    contentError,
    editingVariantB,
    editorKey,
    visibleVariantBSubjectError,
  } = resolveActiveAbEditorFields(
    draft,
    activeAbVariant,
    validationErrors,
    showSubjectError
  );

  const effectiveHtml = computeEffectiveHtml({
    activeFormat,
    activeHtml,
    activeMarkdown,
    activeVisualHtml: editingVariantB ? visualHtmlB : visualHtml,
    organization,
  });

  const handleSwitchAbContentVariant = async (nextVariant: "A" | "B") => {
    if (nextVariant === activeAbVariant) {
      return;
    }

    const outgoingIsB =
      draftRef.current.abEnabled &&
      draftRef.current.abAxis === "content" &&
      activeAbVariantRef.current === "B";

    const outgoingFormat = outgoingIsB
      ? draftRef.current.abVariantBFormat
      : draftRef.current.format;

    if (outgoingFormat === "visual") {
      const liveDoc = editorRef.current?.value;

      if (liveDoc !== undefined && isBlocksDocument(liveDoc)) {
        setDraft((current) =>
          outgoingIsB
            ? { ...current, abVariantBDocument: liveDoc }
            : { ...current, document: liveDoc }
        );
      }

      await exportCurrentVisualHtml();
    }

    activeAbVariantRef.current = nextVariant;
    setActiveAbVariant(nextVariant);
  };

  return (
    <div className="flex min-h-[calc(100dvh-2rem)] flex-1 flex-col bg-kumo-base max-lg:min-h-[calc(100dvh-4rem)]">
      <h1 className="sr-only">
        {studioPageHeading(savedCampaign, draft.subject)}
      </h1>

      <StudioTopBar
        duplicating={duplicateAction.isPending}
        effectiveHtml={effectiveHtml}
        format={activeFormat}
        hasSavedCampaign={savedCampaign !== null}
        isDirty={isDirty}
        moreButtonRef={moreButtonRef}
        onChangeFormat={handleRequestFormatChange}
        onDelete={() => deleteDialog.setOpen(true)}
        onDuplicate={() => {
          if (savedCampaign !== null) {
            duplicateAction.duplicate(savedCampaign.id);
          }
        }}
        onOpenReview={() => {
          void handleOpenReview();
        }}
        onOpenSettings={() => setSettingsOpen(true)}
        onRetrySave={() => {
          void persistDraft({ silentValidation: false });
        }}
        onSendTest={() => {
          void handleOpenSendTest();
        }}
        onStartFromTemplate={() => templatePickerDialog.setOpen(true)}
        organization={organization}
        preheader={activePreheader}
        publicPagesOrigin={instanceStatus.data?.publicPagesOrigin}
        reviewButtonRef={reviewButtonRef}
        saveState={saveState}
        savingReview={savingReview}
        settingsButtonRef={settingsButtonRef}
        trackClicks={draft.trackClicks}
        trackOpens={draft.trackOpens}
      />

      <StudioEnvelopeSection
        activeAbVariant={activeAbVariant}
        activePreheader={activePreheader}
        activeSubject={activeSubject}
        draft={draft}
        editingVariantB={editingVariantB}
        mergeTags={mergeTags}
        onSelectAbContentVariant={(next) => {
          void handleSwitchAbContentVariant(next);
        }}
        preheaderOpen={preheaderOpen}
        setDraft={setDraft}
        setPreheaderOpen={setPreheaderOpen}
        setShowSubjectError={setShowSubjectError}
        showSubjectError={showSubjectError}
        subjectInputRef={subjectInputRef}
        validationErrors={validationErrors}
        visibleSubjectError={visibleSubjectError}
        visibleVariantBSubjectError={visibleVariantBSubjectError}
      />

      <StudioBodyPane
        activeDocument={activeDocument}
        activeFormat={activeFormat}
        activeHtml={activeHtml}
        activeMarkdown={activeMarkdown}
        activePreheader={activePreheader}
        activeSubject={activeSubject}
        contentError={contentError}
        draft={draft}
        editorKey={editorKey}
        editorRef={editorRef}
        imageUploadsEnabled={instanceStatus.data?.imageUploadsEnabled === true}
        instanceLoading={loadingFirstTime(instanceStatus)}
        keepingConflict={keepingConflict}
        mergeTags={mergeTags}
        onChangeDocument={(next) => {
          if (editingVariantB) {
            handleVariantBDocumentChange(next);

            return;
          }

          handleDocumentChange(next);
        }}
        onChangeHtml={(next) =>
          setDraft((current) =>
            applyActiveVariantPatch(current, editingVariantB, {
              kind: "html",
              value: next,
            })
          )
        }
        onChangeMarkdown={(next) =>
          setDraft((current) =>
            applyActiveVariantPatch(current, editingVariantB, {
              kind: "markdown",
              value: next,
            })
          )
        }
        onClearError={() => {
          if (saveState.kind === "error") {
            setSaveState({ kind: "idle" });
          }
        }}
        onError={(reason) => {
          setSaveState({ kind: "error", message: reason });
        }}
        onKeepMine={() => {
          void handleKeepMyDraft();
        }}
        onMountMeasure={() => {
          void exportCurrentVisualHtml();
        }}
        onReloadLatest={() => {
          void handleReloadLatest();
        }}
        onRetrySave={() => {
          void persistDraft({ silentValidation: false });
        }}
        onSyncedBlockApplied={handleSyncedBlockApplied}
        organization={organization}
        reloadingConflict={reloadingConflict}
        saveState={saveState}
        sendTest={
          connections.length > 0 && saveState.kind !== "conflict"
            ? handleCheckModeSendTest
            : undefined
        }
      />

      <CampaignSettingsDrawer
        connections={connections}
        draft={draft}
        errors={validationErrors}
        lists={lists}
        onChangeDraft={setDraft}
        onOpenChange={setSettingsOpen}
        open={settingsOpen}
        organization={organization}
        recipientCount={recipientCount}
        segments={segments}
        trackingDomainRequired={trackingDomainRequired}
        triggerRef={settingsButtonRef}
      />

      <CampaignReviewDrawer
        billing={billingQuery.data}
        campaign={savedCampaign}
        connections={connections}
        domains={domainsQuery.data ?? []}
        lists={lists}
        onOpenChange={setReviewOpen}
        onOpenSchedule={() => scheduleDialog.setOpen(true)}
        onOpenSend={() => sendDialog.setOpen(true)}
        onOpenSettings={() => setSettingsOpen(true)}
        open={reviewOpen}
        organization={organization}
        publicPagesOrigin={instanceStatus.data?.publicPagesOrigin}
        recipientCount={recipientCount}
        refusal={refusal}
        savingBeforeReview={savingReview}
        segments={segments}
        trackingDomainRequired={trackingDomainRequired}
        triggerRef={reviewButtonRef}
      />

      <CampaignTemplatePickerDialog
        finalFocus={moreButtonRef}
        hasExistingHtml={hasExistingContent}
        key={templatePickerDialog.key}
        onExited={templatePickerDialog.handleExited}
        onOpenChange={templatePickerDialog.handleOpenChange}
        onPicked={handleApplyPickedTemplate}
        open={templatePickerDialog.open}
        organization={organization}
      />

      <StudioFormatSwitchDialog
        dialog={formatSwitchDialog}
        onConfirm={(target) => {
          void applyFormatSwitch(target);
        }}
        onReset={() => setPendingFormatSwitch(null)}
        pendingFormat={pendingFormatSwitch}
        settingsButtonRef={settingsButtonRef}
      />

      <CampaignSavedDialogs
        connectionName={connectionName}
        deleteDialog={deleteDialog}
        feedbackCapable={feedbackCapable}
        guard={guard}
        lists={lists}
        moreButtonRef={moreButtonRef}
        onRefused={setRefusal}
        onSentOrScheduled={() => setReviewOpen(false)}
        organization={organization}
        recipientCount={recipientCount}
        reviewButtonRef={reviewButtonRef}
        savedCampaign={savedCampaign}
        scheduleDialog={scheduleDialog}
        segments={segments}
        sendDialog={sendDialog}
        testDialog={testDialog}
      />

      <UnsavedChangesDialog guard={guard} />
    </div>
  );
};
