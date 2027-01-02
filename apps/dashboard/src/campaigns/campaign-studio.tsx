import { Button, DropdownMenu, Input } from "@cloudflare/kumo";
import {
  applySyncedRowUpdate,
  createEmail,
  DOCUMENT_VERSION,
  isBlocksDocument,
  loadBlocksDocument,
} from "@mailquilt/core";
import type {
  AvailableLocale,
  CommentAuthor,
  CommentThread,
  CreateCommentInput,
  DeleteCommentInput,
  MailquiltEditor,
  MailquiltStrings,
  ReplyCommentInput,
  ResolveCommentInput,
} from "@mailquilt/editor";
import {
  CampaignAbTest,
  CampaignHtml,
  CampaignNotDraft,
  CampaignNotFound,
  countLockedRegions,
  hasRole,
  InvalidTemplateContent,
  isFeedbackCapableConnection,
  isRtlLocale,
  RECIPIENT_LOCALE_INFO,
  ListNotFound,
  ProviderConnectionNotFound,
  renderMarkdownEmailHtml,
  restoreLockedRegions,
  SegmentNotFound,
  SendFailed,
  TemplateDocument,
  TrackingDomainRequired,
} from "@repo/domain";
import type {
  AbTestWinningMetric,
  Campaign,
  CampaignFormat,
  CampaignId,
  List,
  Organization,
  ProviderConnection,
  RecipientLocale,
  Segment,
  SegmentId,
  SendingDomain,
  SyncContentBlockResult,
  Template,
} from "@repo/domain";
import { useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useRouter } from "@tanstack/react-router";
import { Option, Predicate, Schema } from "effect";
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { matchApiError, readLockedRegionError } from "../api-errors.ts";
import { callApi, loadingFirstTime, updateQueryData } from "../api.ts";
import { useContactFields } from "../audience/audience-api.ts";
import { LabeledSelect } from "../audience/labeled-select.tsx";
import { useOrganizationBilling } from "../billing/billing-api.ts";
import { SquareChip } from "../brand/quilt-block.tsx";
import { useSendingDomains } from "../domains/domains-api.ts";
import { useT } from "../i18n/i18n-context.tsx";
import {
  LocaleSwitcher,
  parseRecipientLocaleOption,
} from "../i18n/locale-ui.tsx";
import type { LocaleTabEntry } from "../i18n/locale-ui.tsx";
import {
  ChatCircleIcon,
  CopyIcon,
  DotsThreeIcon,
  GearSixIcon,
  LayoutIcon,
  LinkIcon,
  LockSimpleIcon,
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
import {
  BANNER_SINGLE_ACTION_CLASS,
  NoticeBanner,
} from "../layout/notice-banner.tsx";
import { PageFrame } from "../layout/page-frame.tsx";
import { TableRegion } from "../layout/table-region.tsx";
import { Tabs } from "../layout/tabs.tsx";
import { useConfirmationToast } from "../layout/toast.tsx";
import {
  UnsavedChangesDialog,
  useUnsavedChangesGuard,
} from "../layout/unsaved-changes-guard.tsx";
import { InvalidatedApprovalBanner } from "../proofing/invalidated-approval-banner.tsx";
import {
  countOpenProofingThreads,
  useEditorCommentsAdapter,
  useProofingStatus,
} from "../proofing/proofing-api.ts";
import { ProofingCommentsDrawer } from "../proofing/proofing-comments-drawer.tsx";
import { ShareProofingDialog } from "../proofing/share-proofing-dialog.tsx";
import { MailquiltEditorHost } from "../templates/mailquilt-editor-host.tsx";
import {
  buildMergeTagOptions,
  MergeTagInsertPopover,
} from "../templates/merge-tag-insert.tsx";
import type { MergeTagOption } from "../templates/merge-tag-insert.tsx";
import { TEMPLATE_CHECK_RULES } from "../templates/template-editor-page.tsx";
import { TemplateLanguagesSheet } from "../templates/template-languages.tsx";
import { CampaignBlock } from "./campaign-status.tsx";
import { CampaignStudioCodePane } from "./campaign-studio-code-pane.tsx";
import { CampaignReviewDrawer } from "./campaign-studio-review-drawer.tsx";
import { CampaignSettingsDrawer } from "./campaign-studio-settings-drawer.tsx";
import {
  addCampaignLocaleVariant,
  buildStudioCampaignPayload,
  removeCampaignLocaleVariant,
  setCampaignDefaultLocale,
  updateCampaignLocaleVariant,
  DEFAULT_CAMPAIGN_HTML,
  DEFAULT_CAMPAIGN_MARKDOWN,
  firstStudioValidationError,
  formatAbHoldoutSummary,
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

const EMPTY_DOMAINS: readonly SendingDomain[] = [];
const AUTOSAVE_DEBOUNCE_MS = 1200;

const STUDIO_EDITOR_STRINGS: MailquiltStrings = {
  "check.ready": "Ready to send",
  "check.title": "Before you send",
};

type SaveState =
  | { readonly kind: "idle" }
  | { readonly kind: "saving" }
  | { readonly kind: "saved" }
  | { readonly kind: "error"; readonly message: string }
  | {
      readonly detail: string;
      readonly kind: "locked";
      readonly lockedRows: readonly string[];
    }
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

interface StudioRefused {
  readonly campaign: Campaign | null;
  readonly connections: readonly ProviderConnection[];
  readonly countedAt: number;
  readonly domains: readonly SendingDomain[];
  readonly organization: Organization;
  readonly reason: SendRefusal;
}

const renderInactiveVisualHtml = async (
  doc: CampaignStudioDraft["document"],
  locale?: RecipientLocale
) => {
  const { renderEmail } = await import("@mailquilt/renderer");

  return await renderEmail(
    doc,
    locale === undefined
      ? { mergeTagSyntax: "liquid" }
      : { locale, mergeTagSyntax: "liquid" }
  );
};

type CampaignAbVariant = NonNullable<Campaign["abTest"]>["variants"][number];

const decodeSyncedTemplateDoc = Schema.decodeUnknownOption(TemplateDocument);
const decodeSyncedCampaignHtml = Schema.decodeUnknownOption(CampaignHtml);

const resolveMissingInactiveVisualHtml = async ({
  draftRef,
  isEditingB,
  renderedVisualHtml,
  renderedVisualHtmlB,
  setVisualHtml,
  setVisualHtmlB,
  snapshotDraft,
  visualHtmlBRef,
  visualHtmlRef,
}: {
  readonly draftRef: React.RefObject<CampaignStudioDraft>;
  readonly isEditingB: boolean;
  readonly renderedVisualHtml: string;
  readonly renderedVisualHtmlB: string;
  readonly setVisualHtml: (html: string) => void;
  readonly setVisualHtmlB: (html: string) => void;
  readonly snapshotDraft: CampaignStudioDraft;
  readonly visualHtmlBRef: React.RefObject<string>;
  readonly visualHtmlRef: React.RefObject<string>;
}) => {
  const needsCompileA =
    isEditingB &&
    snapshotDraft.format === "visual" &&
    renderedVisualHtml.trim() === "" &&
    snapshotDraft.html.trim() === "";

  const needsCompileB =
    !isEditingB &&
    snapshotDraft.abEnabled &&
    snapshotDraft.abAxis === "content" &&
    snapshotDraft.abVariantBFormat === "visual" &&
    renderedVisualHtmlB.trim() === "" &&
    snapshotDraft.abVariantBHtml.trim() === "";

  let nextHtmlA = renderedVisualHtml;
  let nextHtmlB = renderedVisualHtmlB;

  if (needsCompileA) {
    try {
      const compiledA = await renderInactiveVisualHtml(snapshotDraft.document);

      if (draftRef.current.document === snapshotDraft.document) {
        visualHtmlRef.current = compiledA;
        setVisualHtml(compiledA);
      }

      nextHtmlA = compiledA;
    } catch {
      // WARNING: leave nextHtmlA empty so payload validation surfaces the error.
    }
  }

  if (needsCompileB) {
    try {
      const compiledB = await renderInactiveVisualHtml(
        snapshotDraft.abVariantBDocument
      );

      if (
        draftRef.current.abVariantBDocument === snapshotDraft.abVariantBDocument
      ) {
        visualHtmlBRef.current = compiledB;
        setVisualHtmlB(compiledB);
      }

      nextHtmlB = compiledB;
    } catch {
      // WARNING: leave nextHtmlB empty so payload validation surfaces the error.
    }
  }

  return { renderedVisualHtml: nextHtmlA, renderedVisualHtmlB: nextHtmlB };
};

const stillOrgOrCountRefusedHolds = (
  refused: StudioRefused,
  current: Omit<StudioRefused, "reason">
) => {
  switch (refused.reason) {
    case "address":
    case "suspended": {
      return refused.organization === current.organization;
    }

    case "nobody":
    case "ab-too-small": {
      return refused.countedAt === current.countedAt;
    }

    case "domain":
    case "domain-held": {
      return refused.domains === current.domains;
    }

    case "connection": {
      return refused.connections === current.connections;
    }

    default: {
      return null;
    }
  }
};

const stillRefusedHolds = (
  refused: StudioRefused,
  current: Omit<StudioRefused, "reason">
) => {
  if (refused.reason === "gone") {
    return true;
  }

  if (refused.reason === "already") {
    return current.campaign?.status === "draft"
      ? current.campaign === refused.campaign
      : true;
  }

  if (refused.reason === "tracking-domain") {
    const hasVerifiedTracking =
      current.organization.trackingDomain !== null &&
      current.organization.trackingDomainVerifiedAt !== null;

    const stillTracks =
      current.campaign?.trackOpens === true ||
      current.campaign?.trackClicks === true;

    return (
      (refused.organization === current.organization || !hasVerifiedTracking) &&
      (refused.campaign === current.campaign || stillTracks)
    );
  }

  if (refused.reason === "ab-clicks-required") {
    return (
      refused.campaign === current.campaign ||
      current.campaign?.trackClicks !== true
    );
  }

  if (refused.reason === "sender" || refused.reason === "audience") {
    return refused.campaign === current.campaign;
  }

  return stillOrgOrCountRefusedHolds(refused, current) ?? false;
};

const stillStudioRefused = (
  refused: StudioRefused | null,
  current: Omit<StudioRefused, "reason">
) =>
  refused !== null && stillRefusedHolds(refused, current)
    ? refused.reason
    : undefined;

const resolveEffectiveAbVariant = (
  draft: CampaignStudioDraft,
  activeAbVariant: "A" | "B"
) =>
  draft.abEnabled && draft.abAxis === "content" && activeAbVariant === "B"
    ? ("B" as const)
    : ("A" as const);

const applyCorruptRecovery = (
  current: CampaignStudioDraft,
  okVariantA: boolean,
  okVariantB: boolean
) => {
  let next = current;

  if (!okVariantB) {
    next = {
      ...next,
      abVariantBDocument: createEmail(),
      abVariantBFormat: "html" as const,
    };
  }

  if (!okVariantA) {
    next = {
      ...next,
      document: createEmail(),
      format: "html" as const,
    };
  }

  return next;
};

const hasSyncedRow = (doc: CampaignStudioDraft["document"], blockId: string) =>
  doc.rows.some((row) => row.props.syncedRowId === blockId);

const syncVisualDocumentIfMatched = (
  doc: CampaignStudioDraft["document"],
  blockId: string,
  stampedRow: CampaignStudioDraft["document"]["rows"][number]
) =>
  hasSyncedRow(doc, blockId)
    ? {
        changed: true,
        doc: applySyncedRowUpdate(doc, blockId, stampedRow),
      }
    : {
        changed: false,
        doc,
      };

interface SyncedExtraVariantUpdate {
  readonly decodedDoc: typeof TemplateDocument.Type;
  readonly doc: CampaignStudioDraft["document"];
  readonly variantId: CampaignAbVariant["id"];
}

const syncExtraVariantRow = ({
  blockId,
  stampedRow,
  variant,
}: {
  readonly blockId: string;
  readonly stampedRow: CampaignStudioDraft["document"]["rows"][number];
  readonly variant: CampaignAbVariant;
}) => {
  if (variant.format !== "visual" || variant.document === null) {
    return { update: null, variant };
  }

  const loaded = loadBlocksDocument(variant.document);

  if (!loaded.ok || !hasSyncedRow(loaded.document, blockId)) {
    return { update: null, variant };
  }

  const updatedDoc = applySyncedRowUpdate(loaded.document, blockId, stampedRow);
  const decodedDoc = decodeSyncedTemplateDoc(updatedDoc);

  if (Option.isNone(decodedDoc)) {
    return { update: null, variant };
  }

  return {
    update: {
      decodedDoc: decodedDoc.value,
      doc: updatedDoc,
      variantId: variant.id,
    } satisfies SyncedExtraVariantUpdate,
    variant: {
      ...variant,
      document: decodedDoc.value,
    } satisfies CampaignAbVariant,
  };
};

const syncSyncedRowIntoDraft = ({
  blockId,
  draft,
  stampedRow,
}: {
  readonly blockId: string;
  readonly draft: CampaignStudioDraft;
  readonly stampedRow: CampaignStudioDraft["document"]["rows"][number];
}) => {
  const resultA =
    draft.format === "visual"
      ? syncVisualDocumentIfMatched(draft.document, blockId, stampedRow)
      : { changed: false, doc: draft.document };

  const resultB =
    draft.abVariantBFormat === "visual"
      ? syncVisualDocumentIfMatched(
          draft.abVariantBDocument,
          blockId,
          stampedRow
        )
      : { changed: false, doc: draft.abVariantBDocument };

  const extraUpdates: SyncedExtraVariantUpdate[] = [];
  let extraChanged = false;

  const nextExtraVariants = draft.abExtraVariants.map((variant) => {
    const syncedExtra = syncExtraVariantRow({ blockId, stampedRow, variant });

    if (syncedExtra.update !== null) {
      extraUpdates.push(syncedExtra.update);
      extraChanged = true;
    }

    return syncedExtra.variant;
  });

  const resolvedExtras = extraChanged
    ? nextExtraVariants
    : draft.abExtraVariants;

  return {
    docAChanged: resultA.changed,
    docBChanged: resultB.changed,
    draft: {
      ...draft,
      abExtraVariants: resolvedExtras,
      abVariantBDocument: resultB.doc,
      document: resultA.doc,
    } satisfies CampaignStudioDraft,
    extraUpdates,
    nextDocA: resultA.doc,
    nextDocB: resultB.doc,
    nextExtraVariants: resolvedExtras,
  };
};

const shouldSkipQueuedSave = ({
  draftRef,
  lastSavedDraftRef,
  options,
  savedCampaignRef,
}: {
  readonly draftRef: React.RefObject<CampaignStudioDraft>;
  readonly lastSavedDraftRef: React.RefObject<CampaignStudioDraft>;
  readonly options:
    | {
        readonly expectedRevisionOverride?: number;
        readonly silentValidation?: boolean;
      }
    | undefined;
  readonly savedCampaignRef: React.RefObject<Campaign | null>;
}) =>
  options?.expectedRevisionOverride === undefined &&
  savedCampaignRef.current !== null &&
  sameStudioDraft(draftRef.current, lastSavedDraftRef.current);

const readCampaignRevision = (campaign: Campaign | null) =>
  campaign === null ? 0 : campaign.revision;

const buildSyncedRenderJobs = ({
  decodedDocA,
  decodedDocB,
  editingB,
  isExpectedNextRevision,
  synced,
}: {
  readonly decodedDocA: typeof TemplateDocument.Type | null;
  readonly decodedDocB: typeof TemplateDocument.Type | null;
  readonly editingB: boolean;
  readonly isExpectedNextRevision: boolean;
  readonly synced: ReturnType<typeof syncSyncedRowIntoDraft>;
}) => [
  ...(synced.docAChanged && (editingB || isExpectedNextRevision)
    ? [
        {
          decodedDoc: decodedDocA,
          doc: synced.nextDocA,
          variantId: "A" as const,
        },
      ]
    : []),
  ...(synced.docBChanged && (!editingB || isExpectedNextRevision)
    ? [
        {
          decodedDoc: decodedDocB,
          doc: synced.nextDocB,
          variantId: "B" as const,
        },
      ]
    : []),
  ...synced.extraUpdates.map((extra) => ({
    decodedDoc: extra.decodedDoc,
    doc: extra.doc,
    variantId: extra.variantId,
  })),
];

const parseStampedSyncedRow = (result: SyncContentBlockResult) => {
  if (result.block.row === null) {
    return null;
  }

  const rawProps = Predicate.isObject(result.block.row.props)
    ? result.block.row.props
    : {};

  const loadedRowDoc = loadBlocksDocument({
    ...createEmail(),
    rows: [
      {
        ...result.block.row,
        props: {
          ...rawProps,
          syncedRowId: result.block.id,
          syncedRowName: result.block.name,
        },
      },
    ],
    version: result.block.rowDocumentVersion ?? DOCUMENT_VERSION,
  });

  const [stampedRow] = loadedRowDoc.ok ? loadedRowDoc.document.rows : [];

  return stampedRow ?? null;
};

const initialVisualHtmlForFormat = (format: CampaignFormat, html: string) =>
  format === "visual" ? html : "";

const resolveSyncedSavedDoc = ({
  blockId,
  prevDoc,
  prevFormat,
  savedDoc,
  savedFormat,
  stampedRow,
  syncedDoc,
}: {
  readonly blockId: string;
  readonly prevDoc: CampaignStudioDraft["document"];
  readonly prevFormat: CampaignFormat;
  readonly savedDoc: CampaignStudioDraft["document"];
  readonly savedFormat: CampaignFormat;
  readonly stampedRow: CampaignStudioDraft["document"]["rows"][number];
  readonly syncedDoc: CampaignStudioDraft["document"];
}) => {
  if (savedFormat !== "visual") {
    return savedDoc;
  }

  if (
    prevFormat === "visual" &&
    JSON.stringify(savedDoc) === JSON.stringify(prevDoc)
  ) {
    return syncedDoc;
  }

  return syncVisualDocumentIfMatched(savedDoc, blockId, stampedRow).doc;
};

const buildSyncedLastSavedDraft = ({
  blockId,
  lastSaved,
  prevDraft,
  stampedRow,
  synced,
}: {
  readonly blockId: string;
  readonly lastSaved: CampaignStudioDraft;
  readonly prevDraft: CampaignStudioDraft;
  readonly stampedRow: CampaignStudioDraft["document"]["rows"][number];
  readonly synced: ReturnType<typeof syncSyncedRowIntoDraft>;
}) => {
  const nextSavedDocA = resolveSyncedSavedDoc({
    blockId,
    prevDoc: prevDraft.document,
    prevFormat: prevDraft.format,
    savedDoc: lastSaved.document,
    savedFormat: lastSaved.format,
    stampedRow,
    syncedDoc: synced.nextDocA,
  });

  const nextSavedDocB = resolveSyncedSavedDoc({
    blockId,
    prevDoc: prevDraft.abVariantBDocument,
    prevFormat: prevDraft.abVariantBFormat,
    savedDoc: lastSaved.abVariantBDocument,
    savedFormat: lastSaved.abVariantBFormat,
    stampedRow,
    syncedDoc: synced.nextDocB,
  });

  let savedExtraChanged = false;

  const nextSavedExtras = lastSaved.abExtraVariants.map((savedVariant) => {
    const prevVariant = prevDraft.abExtraVariants.find(
      (item) => item.id === savedVariant.id
    );

    const syncedVariant = synced.nextExtraVariants.find(
      (item) => item.id === savedVariant.id
    );

    if (
      prevVariant !== undefined &&
      syncedVariant !== undefined &&
      prevVariant.format === "visual" &&
      savedVariant.format === "visual" &&
      JSON.stringify(savedVariant.document) ===
        JSON.stringify(prevVariant.document)
    ) {
      if (syncedVariant !== savedVariant) {
        savedExtraChanged = true;
      }

      return syncedVariant;
    }

    const updatedExtra = syncExtraVariantRow({
      blockId,
      stampedRow,
      variant: savedVariant,
    });

    if (updatedExtra.update !== null) {
      savedExtraChanged = true;
    }

    return updatedExtra.variant;
  });

  return {
    ...lastSaved,
    abExtraVariants: savedExtraChanged
      ? nextSavedExtras
      : lastSaved.abExtraVariants,
    abVariantBDocument: nextSavedDocB,
    document: nextSavedDocA,
  } satisfies CampaignStudioDraft;
};

const patchExtraVariantHtml = (
  variants: readonly CampaignAbVariant[],
  variantId: CampaignAbVariant["id"],
  decodedDoc: typeof TemplateDocument.Type,
  decodedHtml: typeof CampaignHtml.Type
) => {
  let changed = false;

  const next = variants.map((variant) => {
    if (variant.id !== variantId || variant.document !== decodedDoc) {
      return variant;
    }

    changed = true;

    return { ...variant, html: decodedHtml } satisfies CampaignAbVariant;
  });

  return changed ? next : variants;
};

const patchSavedCampaignSyncedDocs = ({
  campaign,
  decodedDocA,
  decodedDocB,
  extraUpdates,
  revision,
}: {
  readonly campaign: Campaign;
  readonly decodedDocA: typeof TemplateDocument.Type | null;
  readonly decodedDocB: typeof TemplateDocument.Type | null;
  readonly extraUpdates: readonly SyncedExtraVariantUpdate[];
  readonly revision: number;
}) => {
  const nextDocument =
    campaign.format === "visual" && decodedDocA !== null
      ? decodedDocA
      : campaign.document;

  if (campaign.abTest === null || campaign.abTest.axis !== "content") {
    return { ...campaign, document: nextDocument, revision };
  }

  const nextVariants = campaign.abTest.variants.map((variant) => {
    if (variant.id === "A" && variant.format === "visual" && decodedDocA) {
      return { ...variant, document: decodedDocA } satisfies CampaignAbVariant;
    }

    if (variant.id === "B" && variant.format === "visual" && decodedDocB) {
      return { ...variant, document: decodedDocB } satisfies CampaignAbVariant;
    }

    const extra = extraUpdates.find((item) => item.variantId === variant.id);

    if (extra !== undefined && variant.format === "visual") {
      return {
        ...variant,
        document: extra.decodedDoc,
      } satisfies CampaignAbVariant;
    }

    return variant;
  });

  return {
    ...campaign,
    abTest: new CampaignAbTest({ ...campaign.abTest, variants: nextVariants }),
    document: nextDocument,
    revision,
  };
};

const patchSavedCampaignSyncedHtml = ({
  campaign,
  decodedDoc,
  decodedHtml,
  variantId,
}: {
  readonly campaign: Campaign;
  readonly decodedDoc: typeof TemplateDocument.Type;
  readonly decodedHtml: typeof CampaignHtml.Type;
  readonly variantId: CampaignAbVariant["id"];
}) => {
  const patchRoot = variantId === "A" && campaign.document === decodedDoc;
  const nextHtml = patchRoot ? decodedHtml : campaign.html;

  if (campaign.abTest === null || campaign.abTest.axis !== "content") {
    return patchRoot ? { ...campaign, html: nextHtml } : campaign;
  }

  const nextVariants = patchExtraVariantHtml(
    campaign.abTest.variants,
    variantId,
    decodedDoc,
    decodedHtml
  );

  if (!patchRoot && nextVariants === campaign.abTest.variants) {
    return campaign;
  }

  return {
    ...campaign,
    abTest: new CampaignAbTest({ ...campaign.abTest, variants: nextVariants }),
    html: nextHtml,
  };
};

const syncDraftUrlWithRouter = (
  router: ReturnType<typeof useRouter>,
  campaignId: string
) => {
  if (typeof window === "undefined") {
    return;
  }

  const targetPath = `/campaigns/${campaignId}/edit`;

  if (
    router.state.location.pathname === targetPath &&
    window.location.pathname === targetPath
  ) {
    return;
  }

  if (
    router.state.location.pathname !== "/campaigns/new" &&
    window.location.pathname !== "/campaigns/new"
  ) {
    return;
  }

  try {
    router.history.replace(targetPath, router.state.location.state, {
      ignoreBlocker: true,
    });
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
  const tCommon = useT("common");
  const tSending = useT("sending");

  if (saveState.kind === "saving") {
    return (
      <span aria-live="polite" className="text-xs text-kumo-subtle">
        {tSending("templatesActionSaving")}
      </span>
    );
  }

  if (saveState.kind === "error") {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs text-kumo-danger">
        <span>{tSending("campaignsStudioSaveFailed")}</span>
        <button
          className="cursor-pointer font-medium underline underline-offset-2 hover:text-kumo-strong focus-visible:rounded-xs focus-visible:outline-2 focus-visible:outline-kumo-focus"
          onClick={onRetry}
          type="button"
        >
          {tCommon("retry")}
        </button>
      </span>
    );
  }

  if (saveState.kind === "conflict") {
    return (
      <span className="text-xs font-medium text-(--mq-warning-text)">
        {tSending("campaignsStudioSaveConflict")}
      </span>
    );
  }

  if (saveState.kind === "locked") {
    return (
      <span className="text-xs font-medium text-kumo-danger">
        {tSending("campaignsStudioSaveLocked")}
      </span>
    );
  }

  if (!hasSavedCampaign) {
    return (
      <span className="text-xs text-kumo-subtle">
        {tSending("campaignsStudioSaveNotSavedYet")}
      </span>
    );
  }

  if (isDirty) {
    return (
      <span className="text-xs text-kumo-subtle">
        {tSending("campaignsStudioSaveUnsaved")}
      </span>
    );
  }

  return (
    <span aria-live="polite" className="text-xs text-kumo-subtle">
      {tSending("campaignsStudioSaveSaved")}
    </span>
  );
};

const StudioMoreMenu = ({
  duplicating,
  hasSavedCampaign,
  onDelete,
  onDuplicate,
  onOpenComments,
  onOpenShare,
  onSendTest,
  onStartFromTemplate,
  openCommentsCount,
  triggerClassName,
  triggerRef,
}: {
  readonly duplicating: boolean;
  readonly hasSavedCampaign: boolean;
  readonly onDelete: () => void;
  readonly onDuplicate: () => void;
  readonly onOpenComments: () => void;
  readonly onOpenShare: () => void;
  readonly onSendTest: () => void;
  readonly onStartFromTemplate: () => void;
  readonly openCommentsCount: number;
  readonly triggerClassName: string;
  readonly triggerRef: React.RefObject<HTMLButtonElement | null>;
}) => {
  const tSending = useT("sending");

  return (
    <DropdownMenu>
      <DropdownMenu.Trigger
        className={triggerClassName}
        ref={triggerRef}
        render={
          <button
            aria-label={tSending("campaignsStudioMoreActionsAria")}
            type="button"
          />
        }
      >
        <DotsThreeIcon aria-hidden="true" className="size-5" weight="bold" />
      </DropdownMenu.Trigger>
      <DropdownMenu.Content align="end" className="min-w-48 rounded-xl">
        {hasSavedCampaign ? (
          <DropdownMenu.Item
            className="sm:hidden"
            icon={ChatCircleIcon}
            onClick={onOpenComments}
          >
            {openCommentsCount > 0
              ? tSending("campaignsStudioCommentsCount", {
                  count: openCommentsCount,
                })
              : tSending("campaignsStudioComments")}
          </DropdownMenu.Item>
        ) : null}
        {hasSavedCampaign ? (
          <DropdownMenu.Item
            className="sm:hidden"
            icon={LinkIcon}
            onClick={onOpenShare}
          >
            {tSending("campaignsStudioShareProofingLink")}
          </DropdownMenu.Item>
        ) : null}
        <DropdownMenu.Item icon={LayoutIcon} onClick={onStartFromTemplate}>
          {tSending("campaignsStudioStartFromTemplate")}
        </DropdownMenu.Item>
        {hasSavedCampaign ? (
          <DropdownMenu.Item icon={PaperPlaneTiltIcon} onClick={onSendTest}>
            {tSending("campaignsActionSendTest")}
          </DropdownMenu.Item>
        ) : null}
        {hasSavedCampaign ? (
          <DropdownMenu.Item
            disabled={duplicating}
            icon={CopyIcon}
            onClick={onDuplicate}
          >
            {duplicating
              ? tSending("campaignsActionDuplicating")
              : tSending("campaignsActionDuplicate")}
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
              {tSending("campaignsActionDeleteDraft")}
            </DropdownMenu.Item>
          </>
        ) : null}
      </DropdownMenu.Content>
    </DropdownMenu>
  );
};

const StudioTopBar = ({
  activeLocale,
  commentsButtonRef,
  commentsOpen,
  duplicating,
  effectiveHtml,
  format,
  hasSavedCampaign,
  isDirty,
  lockedRegionCount,
  moreButtonRef,
  onChangeFormat,
  onDelete,
  onDuplicate,
  onOpenComments,
  onOpenReview,
  onOpenSettings,
  onOpenShare,
  onRetrySave,
  onSendTest,
  onStartFromTemplate,
  openCommentsCount,
  organization,
  preheader,
  publicPagesOrigin,
  reviewButtonRef,
  saveState,
  savingReview,
  settingsButtonRef,
  shareButtonRef,
  trackClicks,
  trackOpens,
}: {
  readonly activeLocale: RecipientLocale;
  readonly commentsButtonRef: React.RefObject<HTMLButtonElement | null>;
  readonly commentsOpen: boolean;
  readonly duplicating: boolean;
  readonly effectiveHtml: string;
  readonly format: CampaignFormat;
  readonly hasSavedCampaign: boolean;
  readonly isDirty: boolean;
  readonly lockedRegionCount: number;
  readonly moreButtonRef: React.RefObject<HTMLButtonElement | null>;
  readonly onChangeFormat: (next: CampaignFormat) => void;
  readonly onDelete: () => void;
  readonly onDuplicate: () => void;
  readonly onOpenComments: () => void;
  readonly onOpenReview: () => void;
  readonly onOpenSettings: () => void;
  readonly onOpenShare: () => void;
  readonly onRetrySave: () => void;
  readonly onSendTest: () => void;
  readonly onStartFromTemplate: () => void;
  readonly openCommentsCount: number;
  readonly organization: Organization;
  readonly preheader: string;
  readonly publicPagesOrigin: string | null | undefined;
  readonly reviewButtonRef: React.RefObject<HTMLButtonElement | null>;
  readonly saveState: SaveState;
  readonly savingReview: boolean;
  readonly settingsButtonRef: React.RefObject<HTMLButtonElement | null>;
  readonly shareButtonRef: React.RefObject<HTMLButtonElement | null>;
  readonly trackClicks: boolean;
  readonly trackOpens: boolean;
}) => {
  const tCommon = useT("common");
  const tSending = useT("sending");

  const formatLabels: Record<CampaignFormat, string> = {
    html: tSending("campaignsStudioFormatHtml"),
    markdown: tSending("campaignsStudioFormatMarkdown"),
    visual: tSending("campaignsStudioFormatVisual"),
  };

  const formatTabs = [
    { label: formatLabels.visual, value: "visual" },
    { label: formatLabels.markdown, value: "markdown" },
    { label: formatLabels.html, value: "html" },
  ];

  return (
    <header className="sticky top-0 z-20 shrink-0 border-b border-kumo-hairline bg-kumo-base">
      <div className="flex flex-wrap items-center justify-between gap-2.5 px-5 py-2.5 max-sm:px-4 max-sm:py-3 sm:flex-nowrap">
        <div className="order-1 flex min-w-0 items-center gap-2.5 max-sm:gap-2">
          <Link
            className="inline-flex min-h-6 items-center text-sm text-kumo-subtle hover:text-kumo-strong focus-visible:rounded-xs focus-visible:outline-2 focus-visible:outline-kumo-focus"
            to="/campaigns"
          >
            {tSending("campaignsPageTitle")}
          </Link>
          <span aria-hidden="true" className="text-sm text-kumo-subtle/60">
            /
          </span>
          <span className="inline-flex shrink-0 items-center gap-1.5 text-sm font-medium text-kumo-strong">
            <CampaignBlock status="draft" />
            <span>{tSending("campaignsStatusDraft")}</span>
          </span>
          {lockedRegionCount > 0 ? (
            <>
              <span
                aria-hidden="true"
                className="h-3.5 w-px bg-kumo-hairline"
              />
              <span className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-kumo-subtle tabular-nums">
                <LockSimpleIcon
                  aria-hidden="true"
                  className="size-3.5 shrink-0"
                />
                <span>
                  {tSending("campaignsStudioLockedCount", {
                    count: lockedRegionCount,
                  })}
                </span>
              </span>
            </>
          ) : null}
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
            locale={activeLocale}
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
              tabs={formatTabs}
              value={format}
            />
          </div>

          <div className="shrink-0 sm:hidden">
            <LabeledSelect
              aria-label={tSending("campaignsStudioEditorFormatAria")}
              items={formatLabels}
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
              <LabeledSelect.Option value="visual">
                {formatLabels.visual}
              </LabeledSelect.Option>
              <LabeledSelect.Option value="markdown">
                {formatLabels.markdown}
              </LabeledSelect.Option>
              <LabeledSelect.Option value="html">
                {formatLabels.html}
              </LabeledSelect.Option>
            </LabeledSelect>
          </div>

          {hasSavedCampaign ? (
            <>
              <Button
                aria-expanded={commentsOpen}
                aria-haspopup="dialog"
                aria-label={
                  openCommentsCount > 0
                    ? tSending("campaignsStudioCommentsOpenAria", {
                        count: openCommentsCount,
                      })
                    : tSending("campaignsStudioComments")
                }
                className="hidden h-9 shrink-0 whitespace-nowrap sm:inline-flex pointer-coarse:h-11"
                icon={ChatCircleIcon}
                onClick={onOpenComments}
                ref={commentsButtonRef}
                type="button"
                variant="secondary"
              >
                <span className="hidden md:inline">
                  {openCommentsCount > 0
                    ? tSending("campaignsStudioCommentsCount", {
                        count: openCommentsCount,
                      })
                    : tSending("campaignsStudioComments")}
                </span>
              </Button>

              <Button
                aria-label={tSending("campaignsActionShare")}
                className="hidden h-9 shrink-0 whitespace-nowrap sm:inline-flex pointer-coarse:h-11"
                icon={LinkIcon}
                onClick={onOpenShare}
                ref={shareButtonRef}
                type="button"
                variant="secondary"
              >
                <span className="hidden md:inline">
                  {tSending("campaignsActionShare")}
                </span>
              </Button>
            </>
          ) : null}

          <Button
            aria-label={tCommon("settings")}
            className="h-9 shrink-0 whitespace-nowrap max-sm:size-11 max-sm:justify-center max-sm:px-0 pointer-coarse:h-11"
            icon={GearSixIcon}
            onClick={onOpenSettings}
            ref={settingsButtonRef}
            type="button"
            variant="secondary"
          >
            <span className="hidden sm:inline">{tCommon("settings")}</span>
          </Button>

          <BusyButton
            busy={savingReview}
            busyLabel={tSending("campaignsStudioSavingDraft")}
            className="h-9 shrink-0 whitespace-nowrap max-sm:h-11 max-sm:min-w-0 max-sm:flex-1 max-sm:justify-center max-sm:px-2.5 max-sm:text-base pointer-coarse:h-11"
            onClick={onOpenReview}
            ref={reviewButtonRef}
            type="button"
            variant="primary"
          >
            {tSending("campaignsStudioReviewAndSend")}
          </BusyButton>

          <StudioMoreMenu
            duplicating={duplicating}
            hasSavedCampaign={hasSavedCampaign}
            onDelete={onDelete}
            onDuplicate={onDuplicate}
            onOpenComments={onOpenComments}
            onOpenShare={onOpenShare}
            onSendTest={onSendTest}
            onStartFromTemplate={onStartFromTemplate}
            openCommentsCount={openCommentsCount}
            triggerClassName="mq-press inline-flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-lg bg-kumo-base text-kumo-strong shadow-xs ring ring-kumo-line hover:bg-kumo-tint focus-visible:outline-2 focus-visible:outline-kumo-focus data-popup-open:bg-kumo-tint max-sm:size-11 pointer-coarse:size-11"
            triggerRef={moreButtonRef}
          />
        </div>
      </div>
    </header>
  );
};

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
  variantCount,
  winningMetric,
}: {
  readonly activeVariant: "A" | "B";
  readonly evaluationWindowHours: number;
  readonly onSelectVariant: (next: "A" | "B") => void;
  readonly samplePercent: number;
  readonly variantCount: number;
  readonly winningMetric: AbTestWinningMetric;
}) => {
  const tSending = useT("sending");
  const perVariantPct = Math.round(samplePercent / variantCount);
  const holdoutPct = 100 - samplePercent;

  const holdoutClause = formatAbHoldoutSummary({
    evaluationWindowHours,
    short: true,
    winningMetric,
  });

  const phoneCopy =
    winningMetric === "manual"
      ? `${perVariantPct}% split, ${holdoutPct}% holdout (manual)`
      : `${perVariantPct}% split, ${holdoutPct}% holdout (${evaluationWindowHours}h)`;

  return (
    <div className="flex shrink-0 flex-wrap items-center justify-between gap-x-3 gap-y-1.5 border-b border-kumo-hairline bg-kumo-elevated/60 px-5 py-2 max-sm:px-4">
      <Tabs
        onValueChange={(value) => {
          if (value === "A" || value === "B") {
            onSelectVariant(value);
          }
        }}
        tabs={[
          { label: tSending("campaignsStudioVariantA"), value: "A" },
          { label: tSending("campaignsStudioVariantB"), value: "B" },
        ]}
        value={activeVariant}
      />
      <span className="text-xs text-kumo-subtle tabular-nums">
        <span className="sm:hidden">{phoneCopy}</span>
        <span className="hidden sm:inline">
          {`${perVariantPct}% each, ${holdoutPct}% ${holdoutClause}`}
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

const EnvelopeSubjectLabel = () => (
  <label
    className="text-sm text-kumo-subtle max-sm:font-medium"
    htmlFor="campaign-studio-subject"
  >
    Subject
  </label>
);

const EnvelopePreheaderRow = ({
  editingPhonePreheader,
  handleClearPreheader,
  hasPreheader,
  isRtl,
  onChangePreheader,
  preheader,
  preheaderError,
  preheaderInputRef,
  setEditingPhonePreheader,
  setPreheaderOpen,
}: {
  readonly editingPhonePreheader: boolean;
  readonly handleClearPreheader: () => void;
  readonly hasPreheader: boolean;
  readonly isRtl: boolean;
  readonly onChangePreheader: (next: string) => void;
  readonly preheader: string;
  readonly preheaderError?: string | undefined;
  readonly preheaderInputRef: React.RefObject<HTMLInputElement | null>;
  readonly setEditingPhonePreheader: (editing: boolean) => void;
  readonly setPreheaderOpen: (open: boolean) => void;
}) => (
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
            aria-invalid={preheaderError === undefined ? undefined : true}
            aria-label="Preview text"
            className="h-9 min-w-0 flex-1 max-sm:h-11 max-sm:text-lg pointer-coarse:h-11 pointer-coarse:text-lg"
            dir={isRtl ? "rtl" : undefined}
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
);

const EnvelopeHeader = ({
  activeLocale,
  localeSwitcher,
  lockedBrandNote,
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
  readonly activeLocale?: RecipientLocale | undefined;
  readonly localeSwitcher?: React.ReactNode;
  readonly lockedBrandNote?: string | null;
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

  const isRtl = activeLocale !== undefined && isRtlLocale(activeLocale);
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
      <div className="flex flex-col gap-2.5 px-5 py-3 max-sm:px-4 max-sm:py-3">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 sm:flex-nowrap sm:items-start">
          <div className="flex h-9 w-20 shrink-0 items-center max-sm:order-1 max-sm:h-auto max-sm:w-auto">
            <EnvelopeSubjectLabel />
          </div>
          <div className="flex min-w-0 flex-1 flex-col gap-1 max-sm:order-3 max-sm:basis-full">
            <div className="flex items-center gap-2">
              <Input
                aria-invalid={subjectError === undefined ? undefined : true}
                aria-label="Subject"
                className="h-9 min-w-0 flex-1 max-sm:h-11 max-sm:text-lg pointer-coarse:h-11 pointer-coarse:text-lg"
                dir={isRtl ? "rtl" : undefined}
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
            </div>
            {subjectError === undefined ? null : (
              <p className="text-sm text-kumo-danger" role="alert">
                {subjectError}
              </p>
            )}
          </div>
          {localeSwitcher !== undefined || !showPreheaderRow ? (
            <div className="flex min-w-0 shrink-0 items-center gap-2 max-sm:order-2 max-sm:ml-auto max-sm:flex-1 max-sm:justify-end">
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
              {localeSwitcher === undefined ? null : (
                <div className="min-w-0">{localeSwitcher}</div>
              )}
              {showPreheaderRow ? null : (
                <button
                  className="inline-flex min-h-6 shrink-0 cursor-pointer items-center text-sm font-medium text-kumo-strong underline underline-offset-4 focus-visible:rounded-xs focus-visible:outline-2 focus-visible:outline-kumo-focus sm:hidden"
                  onClick={handleRevealPreheader}
                  type="button"
                >
                  + Preview text
                </button>
              )}
            </div>
          ) : null}
        </div>

        {showPreheaderRow ? (
          <EnvelopePreheaderRow
            editingPhonePreheader={editingPhonePreheader}
            handleClearPreheader={handleClearPreheader}
            hasPreheader={hasPreheader}
            isRtl={isRtl}
            onChangePreheader={onChangePreheader}
            preheader={preheader}
            preheaderError={preheaderError}
            preheaderInputRef={preheaderInputRef}
            setEditingPhonePreheader={setEditingPhonePreheader}
            setPreheaderOpen={setPreheaderOpen}
          />
        ) : null}
        {lockedBrandNote === null || lockedBrandNote === undefined ? null : (
          <p className="inline-flex items-center gap-1.5 text-xs text-kumo-subtle">
            <LockSimpleIcon aria-hidden="true" className="size-3.5 shrink-0" />
            <span>{lockedBrandNote}</span>
          </p>
        )}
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

const hasDraftBodyContent = (
  draft: CampaignStudioDraft,
  editingVariantB = false
) => {
  const format = editingVariantB ? draft.abVariantBFormat : draft.format;

  if (format === "visual") {
    return hasVisualDocumentContent(
      editingVariantB ? draft.abVariantBDocument : draft.document
    );
  }

  if (format === "markdown") {
    const markdown = editingVariantB
      ? draft.abVariantBMarkdown
      : draft.markdown;

    return markdown.trim() !== "";
  }

  const html = editingVariantB ? draft.abVariantBHtml : draft.html;

  return html.trim() !== "";
};

interface PickedTemplateInput {
  readonly defaultLocale?: Template["defaultLocale"];
  readonly document: Template["document"];
  readonly format: Template["format"];
  readonly html: string;
  readonly localeVariants?: Template["localeVariants"];
  readonly markdown: Template["markdown"];
  readonly subject: string | null;
}

const resolvePickedVariantHtml = ({
  activeLocale,
  currentFormat,
  fallbackHtml,
  pickedVariant,
  variant,
}: {
  readonly activeLocale: RecipientLocale | undefined;
  readonly currentFormat: CampaignFormat;
  readonly fallbackHtml: string;
  readonly pickedVariant:
    | NonNullable<Template["localeVariants"]>[number]
    | undefined;
  readonly variant: CampaignStudioDraft["localeVariants"][number];
}) => {
  if (pickedVariant !== undefined && pickedVariant.html.trim() !== "") {
    return pickedVariant.html;
  }

  if (
    activeLocale === variant.locale ||
    variant.html.trim() === "" ||
    currentFormat !== "html"
  ) {
    return fallbackHtml;
  }

  return variant.html;
};

const resolvePickedVariantMarkdown = ({
  activeLocale,
  currentFormat,
  fallbackMarkdown,
  pickedVariant,
  variant,
}: {
  readonly activeLocale: RecipientLocale | undefined;
  readonly currentFormat: CampaignFormat;
  readonly fallbackMarkdown: string;
  readonly pickedVariant:
    | NonNullable<Template["localeVariants"]>[number]
    | undefined;
  readonly variant: CampaignStudioDraft["localeVariants"][number];
}) => {
  if (
    pickedVariant?.markdown !== undefined &&
    pickedVariant.markdown !== null &&
    pickedVariant.markdown.trim() !== ""
  ) {
    return pickedVariant.markdown;
  }

  if (
    activeLocale === variant.locale ||
    variant.markdown.trim() === "" ||
    currentFormat !== "markdown"
  ) {
    return fallbackMarkdown;
  }

  return variant.markdown;
};

const reconcileLocaleVariantsForPickedTemplate = ({
  activeLocale,
  current,
  nextFormat,
  picked,
}: {
  readonly activeLocale: RecipientLocale | undefined;
  readonly current: CampaignStudioDraft;
  readonly nextFormat: CampaignFormat;
  readonly picked: PickedTemplateInput;
}) => {
  if (current.localeVariants.length === 0) {
    if (
      !current.abEnabled &&
      picked.localeVariants !== undefined &&
      picked.localeVariants.length > 0
    ) {
      return {
        defaultLocale: picked.defaultLocale ?? current.defaultLocale,
        localeVariants: picked.localeVariants.map((variant) => ({
          html: variant.html,
          locale: variant.locale,
          markdown:
            nextFormat === "markdown" && (variant.markdown ?? "").trim() === ""
              ? DEFAULT_CAMPAIGN_MARKDOWN
              : (variant.markdown ?? ""),
          preheader: variant.preheader ?? "",
          subject: variant.subject ?? "",
        })),
      };
    }

    return {
      defaultLocale: current.defaultLocale,
      localeVariants: current.localeVariants,
    };
  }

  const pickedByLocale = new Map(
    (picked.localeVariants ?? []).map((variant) => [variant.locale, variant])
  );

  const fallbackHtml =
    picked.html.trim() === "" ? DEFAULT_CAMPAIGN_HTML : picked.html;

  const fallbackMarkdown =
    picked.markdown !== null && picked.markdown.trim() !== ""
      ? picked.markdown
      : DEFAULT_CAMPAIGN_MARKDOWN;

  return {
    defaultLocale: current.defaultLocale,
    localeVariants: current.localeVariants.map((variant) => {
      const pickedVariant = pickedByLocale.get(variant.locale);

      const subject =
        variant.subject.trim() === ""
          ? (pickedVariant?.subject ?? "")
          : variant.subject;

      const preheader =
        variant.preheader.trim() === ""
          ? (pickedVariant?.preheader ?? "")
          : variant.preheader;

      if (nextFormat === "html") {
        return {
          ...variant,
          html: resolvePickedVariantHtml({
            activeLocale,
            currentFormat: current.format,
            fallbackHtml,
            pickedVariant,
            variant,
          }),
          preheader,
          subject,
        };
      }

      if (nextFormat === "markdown") {
        return {
          ...variant,
          markdown: resolvePickedVariantMarkdown({
            activeLocale,
            currentFormat: current.format,
            fallbackMarkdown,
            pickedVariant,
            variant,
          }),
          preheader,
          subject,
        };
      }

      return {
        ...variant,
        html: pickedVariant?.html ?? "",
        preheader,
        subject,
      };
    }),
  };
};

const resolveLocaleHtmlForSwitch = ({
  currentFormat,
  defaultHtml,
  organization,
  renderedVisualHtml,
  variant,
}: {
  readonly currentFormat: CampaignFormat;
  readonly defaultHtml: string;
  readonly organization: Organization;
  readonly renderedVisualHtml: string | undefined;
  readonly variant: CampaignStudioDraft["localeVariants"][number];
}) => {
  if (currentFormat === "visual") {
    const candidate = renderedVisualHtml ?? variant.html;

    return candidate.trim() === "" ? defaultHtml : candidate;
  }

  if (currentFormat === "markdown" && variant.markdown.trim() !== "") {
    const rendered = renderMarkdownEmailHtml(variant.markdown, {
      brandKit: organization.brandKit,
      organizationName: organization.name,
    });

    if (rendered.trim() !== "") {
      return rendered;
    }
  }

  return variant.html.trim() === "" ? defaultHtml : variant.html;
};

const draftWithPickedTemplate = (
  current: CampaignStudioDraft,
  picked: PickedTemplateInput,
  editingVariantB = false,
  activeLocale?: RecipientLocale
) => {
  const existingSubject = editingVariantB
    ? current.abVariantBSubject
    : current.subject;

  const subject =
    existingSubject.trim() === "" ? (picked.subject ?? "") : existingSubject;

  if (picked.format === "visual" && picked.document !== null) {
    const loaded = loadVisualDocumentOrEmpty(picked.document, true);

    if (loaded.ok) {
      if (editingVariantB) {
        return {
          draft: {
            ...current,
            abVariantBDocument: loaded.document,
            abVariantBFormat: "visual" as const,
            abVariantBHtml: picked.html,
            abVariantBSubject: subject,
          },
          visualHtml: picked.html,
        };
      }

      const locales = reconcileLocaleVariantsForPickedTemplate({
        activeLocale,
        current,
        nextFormat: "visual",
        picked,
      });

      return {
        draft: {
          ...current,
          defaultLocale: locales.defaultLocale,
          document: loaded.document,
          format: "visual" as const,
          html: picked.html,
          localeVariants: locales.localeVariants,
          subject,
        },
        visualHtml: picked.html,
      };
    }
  }

  if (picked.format === "markdown" && picked.markdown !== null) {
    if (editingVariantB) {
      return {
        draft: {
          ...current,
          abVariantBFormat: "markdown" as const,
          abVariantBHtml: picked.html,
          abVariantBMarkdown: picked.markdown,
          abVariantBSubject: subject,
        },
        visualHtml: null,
      };
    }

    const locales = reconcileLocaleVariantsForPickedTemplate({
      activeLocale,
      current,
      nextFormat: "markdown",
      picked,
    });

    return {
      draft: {
        ...current,
        defaultLocale: locales.defaultLocale,
        format: "markdown" as const,
        html: picked.html,
        localeVariants: locales.localeVariants,
        markdown: picked.markdown,
        subject,
      },
      visualHtml: null,
    };
  }

  if (editingVariantB) {
    return {
      draft: {
        ...current,
        abVariantBFormat: "html" as const,
        abVariantBHtml: picked.html,
        abVariantBSubject: subject,
      },
      visualHtml: null,
    };
  }

  const locales = reconcileLocaleVariantsForPickedTemplate({
    activeLocale,
    current,
    nextFormat: "html",
    picked,
  });

  return {
    draft: {
      ...current,
      defaultLocale: locales.defaultLocale,
      format: "html" as const,
      html: picked.html,
      localeVariants: locales.localeVariants,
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
  reviewOpen,
  reviewScheduleButtonRef,
  reviewSendButtonRef,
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
  readonly reviewOpen: boolean;
  readonly reviewScheduleButtonRef: React.RefObject<HTMLButtonElement | null>;
  readonly reviewSendButtonRef: React.RefObject<HTMLButtonElement | null>;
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
        finalFocus={reviewOpen ? reviewSendButtonRef : reviewButtonRef}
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
        finalFocus={reviewOpen ? reviewScheduleButtonRef : reviewButtonRef}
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

const LockedRegionsBanner = ({
  canRestore,
  onRestore,
  saveState,
}: {
  readonly canRestore: boolean;
  readonly onRestore: () => void;
  readonly saveState: SaveState;
}) => {
  if (saveState.kind !== "locked") {
    return null;
  }

  return (
    <div className="shrink-0 border-b border-kumo-line px-5 py-3 max-sm:px-4">
      <NoticeBanner
        actions={
          canRestore ? (
            <Button
              className={BANNER_SINGLE_ACTION_CLASS}
              onClick={onRestore}
              size="sm"
              type="button"
              variant="secondary"
            >
              Restore locked regions
            </Button>
          ) : undefined
        }
        description="Your edits to unlocked rows are still here. Restore locked regions to keep saving."
        role="alert"
        title={saveState.detail}
        variant="error"
      />
    </div>
  );
};

const StudioBodyPane = ({
  activeDocument,
  activeLocale,
  availableLocales,
  activeFormat,
  activeHtml,
  activeMarkdown,
  activePreheader,
  activeSubject,
  comments,
  contentError,
  createComment,
  currentUser,
  deleteComment,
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
  onLocaleChange,
  onMountMeasure,
  onReloadLatest,
  onRetrySave,
  onSyncedBlockApplied,
  organization,
  reloadingConflict,
  replyToComment,
  resolveComment,
  saveState,
  sendTest,
}: {
  readonly activeDocument: CampaignStudioDraft["document"];
  readonly activeLocale: RecipientLocale;
  readonly availableLocales: readonly AvailableLocale[] | undefined;
  readonly activeFormat: CampaignFormat;
  readonly activeHtml: string;
  readonly activeMarkdown: string;
  readonly activePreheader: string;
  readonly activeSubject: string;
  readonly comments?: readonly CommentThread[] | undefined;
  readonly contentError?: string | undefined;
  readonly createComment?:
    | ((input: CreateCommentInput) => Promise<void> | void)
    | undefined;
  readonly currentUser?: CommentAuthor | undefined;
  readonly deleteComment?:
    | ((input: DeleteCommentInput) => Promise<void> | void)
    | undefined;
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
  readonly onLocaleChange: (locale: string | undefined) => void;
  readonly onMountMeasure: () => void;
  readonly onReloadLatest: () => void;
  readonly onRetrySave: () => void;
  readonly onSyncedBlockApplied: (result: SyncContentBlockResult) => void;
  readonly organization: Organization;
  readonly reloadingConflict: boolean;
  readonly replyToComment?:
    | ((input: ReplyCommentInput) => Promise<void> | void)
    | undefined;
  readonly resolveComment?:
    | ((input: ResolveCommentInput) => Promise<void> | void)
    | undefined;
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
          availableLocales={availableLocales}
          checkRules={TEMPLATE_CHECK_RULES}
          chrome="docked"
          className="mq-editor-host block min-h-[600px] w-full flex-1"
          comments={comments}
          createComment={createComment}
          currentUser={currentUser}
          deleteComment={deleteComment}
          documentValue={activeDocument}
          editorRef={editorRef}
          imageUploadsEnabled={imageUploadsEnabled}
          instanceLoading={instanceLoading}
          key={editorKey}
          locale={
            activeLocale === draft.defaultLocale ? undefined : activeLocale
          }
          mergeTags={mergeTags}
          onChangeDocument={onChangeDocument}
          onClearError={onClearError}
          onError={onError}
          onLocaleChange={onLocaleChange}
          onMountMeasure={onMountMeasure}
          onSyncedBlockApplied={onSyncedBlockApplied}
          organization={organization}
          preset="simple"
          replyToComment={replyToComment}
          resolveComment={resolveComment}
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
          locale={activeLocale}
          markdown={activeMarkdown}
          mergeTags={mergeTags}
          onChangeHtml={onChangeHtml}
          onChangeMarkdown={onChangeMarkdown}
          organization={organization}
          preheader={activePreheader}
          subject={activeSubject}
          trackClicks={draft.trackClicks}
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

const shouldAdvanceSyncedInitialCampaign = (
  initialCampaign: Campaign | null,
  {
    currentRevision,
    isDirty,
    saveKind,
    syncedInitialCampaign,
  }: {
    readonly currentRevision: number;
    readonly isDirty: boolean;
    readonly saveKind: SaveState["kind"];
    readonly syncedInitialCampaign: Campaign | null;
  }
) => {
  if (
    initialCampaign === null ||
    initialCampaign === syncedInitialCampaign ||
    isDirty ||
    saveKind === "saving"
  ) {
    return "none" as const;
  }

  if (initialCampaign.revision > currentRevision) {
    return "reconcile" as const;
  }

  if (initialCampaign.revision === currentRevision) {
    return "sync" as const;
  }

  return "none" as const;
};

interface MutableCheckModeTestSendPayload {
  html: string;
  locale?: RecipientLocale;
  subject?: string;
  variantId?: "A" | "B";
}

const buildCheckModeTestSendPayload = ({
  activeAbVariant,
  activeLocale,
  draft,
  html,
  subject,
}: {
  readonly activeAbVariant: "A" | "B";
  readonly activeLocale: RecipientLocale;
  readonly draft: CampaignStudioDraft;
  readonly html: string;
  readonly subject: string | undefined;
}) => {
  const payload: MutableCheckModeTestSendPayload = { html };
  const trimmedSubject = subject?.trim();

  if (trimmedSubject !== undefined && trimmedSubject !== "") {
    payload.subject = trimmedSubject;
  }

  const effectiveVariant = resolveEffectiveAbVariant(draft, activeAbVariant);

  if (draft.abEnabled && effectiveVariant === "B") {
    payload.variantId = "B";
  } else if (draft.localeVariants.length > 0) {
    payload.locale = activeLocale;
  }

  return payload;
};

const syncInitialCampaignIfNeeded = ({
  connections,
  draft,
  initialCampaign,
  isDirty,
  saveKind,
  savedCampaign,
  setDraft,
  setInitialBuild,
  setLastSavedDraft,
  setSavedCampaign,
  setSyncedInitialCampaign,
  setVisualHtml,
  setVisualHtmlB,
  syncedInitialCampaign,
}: {
  readonly connections: readonly ProviderConnection[];
  readonly draft: CampaignStudioDraft;
  readonly initialCampaign: Campaign | null;
  readonly isDirty: boolean;
  readonly saveKind: SaveState["kind"];
  readonly savedCampaign: Campaign | null;
  readonly setDraft: (next: CampaignStudioDraft) => void;
  readonly setInitialBuild: (
    next: ReturnType<typeof initialCampaignStudioDraft>
  ) => void;
  readonly setLastSavedDraft: (next: CampaignStudioDraft) => void;
  readonly setSavedCampaign: (next: Campaign) => void;
  readonly setSyncedInitialCampaign: (next: Campaign) => void;
  readonly setVisualHtml: (next: string) => void;
  readonly setVisualHtmlB: (next: string) => void;
  readonly syncedInitialCampaign: Campaign | null;
}) => {
  const action = shouldAdvanceSyncedInitialCampaign(initialCampaign, {
    currentRevision: readCampaignRevision(savedCampaign),
    isDirty,
    saveKind,
    syncedInitialCampaign,
  });

  if (initialCampaign === null || action === "none") {
    return;
  }

  const rebuilt = initialCampaignStudioDraft({
    campaign: initialCampaign,
    connections,
  });

  if (action === "sync") {
    const matchesCurrent = sameStudioDraft(rebuilt.draft, draft);

    const matchesSaved =
      !matchesCurrent &&
      savedCampaign !== null &&
      sameStudioDraft(
        rebuilt.draft,
        initialCampaignStudioDraft({ campaign: savedCampaign, connections })
          .draft
      );

    if (matchesCurrent || matchesSaved) {
      setSyncedInitialCampaign(initialCampaign);

      return;
    }
  }

  setInitialBuild(rebuilt);
  setSyncedInitialCampaign(initialCampaign);
  setSavedCampaign(initialCampaign);
  setDraft(rebuilt.draft);
  setLastSavedDraft(rebuilt.draft);
  setVisualHtml(
    initialVisualHtmlForFormat(initialCampaign.format, initialCampaign.html)
  );
  setVisualHtmlB(
    initialVisualHtmlForFormat(
      rebuilt.draft.abVariantBFormat,
      rebuilt.draft.abVariantBHtml
    )
  );
};

const shouldSelectDefaultLocaleAfterTemplate = ({
  activeLocale,
  isEditingB,
  nextDraft,
  previousDraft,
}: {
  readonly activeLocale: RecipientLocale;
  readonly isEditingB: boolean;
  readonly nextDraft: CampaignStudioDraft;
  readonly previousDraft: CampaignStudioDraft;
}) =>
  !isEditingB &&
  nextDraft.defaultLocale !== previousDraft.defaultLocale &&
  activeLocale !== nextDraft.defaultLocale &&
  !nextDraft.localeVariants.some((variant) => variant.locale === activeLocale);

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

const applyStudioBodyPatch = (
  current: CampaignStudioDraft,
  editingVariantB: boolean,
  activeLocale: RecipientLocale,
  patch:
    | { readonly kind: "html"; readonly value: string }
    | { readonly kind: "markdown"; readonly value: string }
) => {
  if (!editingVariantB && activeLocale !== current.defaultLocale) {
    return updateCampaignLocaleVariant(
      current,
      activeLocale,
      patch.kind === "html" ? { html: patch.value } : { markdown: patch.value }
    );
  }

  return applyActiveVariantPatch(current, editingVariantB, patch);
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

const resolveEnvelopePreheaderError = (
  editingVariantB: boolean,
  activeLocale: RecipientLocale,
  defaultLocale: RecipientLocale,
  validationErrors: ReturnType<typeof validateStudioFields>
) => {
  if (editingVariantB) {
    return validationErrors.abVariantBPreheader;
  }

  if (activeLocale !== defaultLocale) {
    return validationErrors.localeVariants?.[activeLocale]?.preheader;
  }

  return validationErrors.preheader;
};

const resolveEnvelopeSubjectError = ({
  activeLocale,
  defaultLocale,
  editingVariantB,
  showSubjectError,
  validationErrors,
  visibleSubjectError,
  visibleVariantBSubjectError,
}: {
  readonly activeLocale: RecipientLocale;
  readonly defaultLocale: RecipientLocale;
  readonly editingVariantB: boolean;
  readonly showSubjectError: boolean;
  readonly validationErrors: ReturnType<typeof validateStudioFields>;
  readonly visibleSubjectError: string | undefined;
  readonly visibleVariantBSubjectError: string | undefined;
}) => {
  if (editingVariantB) {
    return visibleVariantBSubjectError;
  }

  if (activeLocale !== defaultLocale) {
    return showSubjectError
      ? validationErrors.localeVariants?.[activeLocale]?.subject
      : undefined;
  }

  return visibleSubjectError;
};

const StudioEnvelopeSection = ({
  activeAbVariant,
  activeLocale,
  activePreheader,
  activeSubject,
  draft,
  editingVariantB,
  localeSwitcher,
  lockedBrandNote,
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
  readonly activeLocale: RecipientLocale;
  readonly activePreheader: string;
  readonly activeSubject: string;
  readonly draft: CampaignStudioDraft;
  readonly editingVariantB: boolean;
  readonly localeSwitcher?: React.ReactNode;
  readonly lockedBrandNote?: string | null;
  readonly mergeTags: readonly MergeTagOption[];
  readonly onSelectAbContentVariant: (next: "A" | "B") => void;
  readonly preheaderOpen: boolean;
  readonly setDraft: (
    updater: (current: CampaignStudioDraft) => CampaignStudioDraft
  ) => void;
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
        variantCount={2 + draft.abExtraVariants.length}
        winningMetric={draft.abWinningMetric}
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
        activeLocale={activeLocale}
        localeSwitcher={localeSwitcher}
        lockedBrandNote={lockedBrandNote}
        mergeTags={mergeTags}
        onChangePreheader={(next) =>
          setDraft((current) => {
            if (editingVariantB) {
              return { ...current, abVariantBPreheader: next };
            }

            if (activeLocale !== current.defaultLocale) {
              return updateCampaignLocaleVariant(current, activeLocale, {
                preheader: next,
              });
            }

            return { ...current, preheader: next };
          })
        }
        onChangeSubject={(next) => {
          setDraft((current) => {
            if (editingVariantB) {
              return { ...current, abVariantBSubject: next };
            }

            if (activeLocale !== current.defaultLocale) {
              return updateCampaignLocaleVariant(current, activeLocale, {
                subject: next,
              });
            }

            return { ...current, subject: next };
          });

          if (showSubjectError && next.trim() !== "") {
            setShowSubjectError(false);
          }
        }}
        preheader={activePreheader}
        preheaderError={resolveEnvelopePreheaderError(
          editingVariantB,
          activeLocale,
          draft.defaultLocale,
          validationErrors
        )}
        preheaderOpen={preheaderOpen}
        setPreheaderOpen={setPreheaderOpen}
        subject={activeSubject}
        subjectError={resolveEnvelopeSubjectError({
          activeLocale,
          defaultLocale: draft.defaultLocale,
          editingVariantB,
          showSubjectError,
          validationErrors,
          visibleSubjectError,
          visibleVariantBSubjectError,
        })}
        subjectInputRef={subjectInputRef}
      />
    )}
  </>
);

const shouldResetActiveAbVariant = (
  draft: CampaignStudioDraft,
  activeAbVariant: "A" | "B"
) =>
  (!draft.abEnabled || draft.abAxis !== "content") && activeAbVariant !== "A";

const resolveSyncedEditorKey = (
  connectionsLength: number,
  saveKind: SaveState["kind"]
) => connectionsLength > 0 && saveKind !== "conflict";

const computeVisualHtmlByVariant = (
  editingVariantB: boolean,
  visualHtml: string,
  visualHtmlB: string
) => (editingVariantB ? visualHtmlB : visualHtml);

const CampaignStudioOverlays = ({
  billing,
  connectionName,
  connections,
  deleteDialog,
  domains,
  draft,
  feedbackCapable,
  formatSwitchDialog,
  guard,
  hasExistingContent,
  lists,
  moreButtonRef,
  onApplyFormatSwitch,
  onApplyPickedTemplate,
  onChangeDraft,
  onOpenReviewChange,
  onOpenSettingsChange,
  onRefused,
  onResetPendingFormat,
  onSeedVisualHtmlB,
  onSelectLocale,
  organization,
  pendingFormatSwitch,
  publicPagesOrigin,
  recipientCount,
  refusal,
  reviewButtonRef,
  reviewOpen,
  reviewScheduleButtonRef,
  reviewSendButtonRef,
  savedCampaign,
  savingReview,
  scheduleDialog,
  segments,
  sendDialog,
  settingsButtonRef,
  settingsOpen,
  templatePickerDialog,
  testDialog,
  trackingDomainRequired,
  validationErrors,
  visualHtml,
}: {
  readonly billing: ReturnType<typeof useOrganizationBilling>["data"];
  readonly connectionName: string;
  readonly connections: readonly ProviderConnection[];
  readonly deleteDialog: ReturnType<typeof useDialog>;
  readonly domains: readonly SendingDomain[];
  readonly draft: CampaignStudioDraft;
  readonly feedbackCapable: boolean;
  readonly formatSwitchDialog: ReturnType<typeof useDialog>;
  readonly guard: ReturnType<typeof useUnsavedChangesGuard>;
  readonly hasExistingContent: boolean;
  readonly lists: readonly List[];
  readonly moreButtonRef: React.RefObject<HTMLButtonElement | null>;
  readonly onApplyFormatSwitch: (target: "html" | "markdown") => void;
  readonly onApplyPickedTemplate: (
    picked: PickedTemplateInput & { readonly name: string }
  ) => void;
  readonly onChangeDraft: (
    updater: (current: CampaignStudioDraft) => CampaignStudioDraft
  ) => void;
  readonly onOpenReviewChange: (open: boolean) => void;
  readonly onOpenSettingsChange: (open: boolean) => void;
  readonly onRefused: (nextRefusal: SendRefusal) => void;
  readonly onResetPendingFormat: () => void;
  readonly onSeedVisualHtmlB: (html: string) => void;
  readonly onSelectLocale: (locale: RecipientLocale) => void;
  readonly organization: Organization;
  readonly pendingFormatSwitch: "html" | "markdown" | null;
  readonly publicPagesOrigin: string | null | undefined;
  readonly recipientCount: ReturnType<typeof useRecipientCount>;
  readonly refusal: SendRefusal | undefined;
  readonly reviewButtonRef: React.RefObject<HTMLButtonElement | null>;
  readonly reviewOpen: boolean;
  readonly reviewScheduleButtonRef: React.RefObject<HTMLButtonElement | null>;
  readonly reviewSendButtonRef: React.RefObject<HTMLButtonElement | null>;
  readonly savedCampaign: Campaign | null;
  readonly savingReview: boolean;
  readonly scheduleDialog: ReturnType<typeof useDialog>;
  readonly segments: readonly Segment[];
  readonly sendDialog: ReturnType<typeof useDialog>;
  readonly settingsButtonRef: React.RefObject<HTMLButtonElement | null>;
  readonly settingsOpen: boolean;
  readonly templatePickerDialog: ReturnType<typeof useDialog>;
  readonly testDialog: ReturnType<typeof useDialog>;
  readonly trackingDomainRequired: boolean;
  readonly validationErrors: ReturnType<typeof validateStudioFields>;
  readonly visualHtml: string;
}) => (
  <>
    <CampaignSettingsDrawer
      blockedByDialog={guard.isBlocked}
      connections={connections}
      draft={draft}
      errors={validationErrors}
      lists={lists}
      onChangeDraft={onChangeDraft}
      onOpenChange={onOpenSettingsChange}
      onSeedVisualHtmlB={onSeedVisualHtmlB}
      onSelectLocale={onSelectLocale}
      open={settingsOpen}
      organization={organization}
      recipientCount={recipientCount}
      segments={segments}
      trackingDomainRequired={trackingDomainRequired}
      triggerRef={settingsButtonRef}
      visualHtmlA={visualHtml}
    />

    <CampaignReviewDrawer
      billing={billing}
      blockedByDialog={
        sendDialog.open || scheduleDialog.open || guard.isBlocked
      }
      campaign={savedCampaign}
      connections={connections}
      domains={domains}
      lists={lists}
      onOpenChange={onOpenReviewChange}
      onOpenSchedule={() => scheduleDialog.setOpen(true)}
      onOpenSend={() => sendDialog.setOpen(true)}
      onOpenSettings={() => onOpenSettingsChange(true)}
      open={reviewOpen}
      organization={organization}
      publicPagesOrigin={publicPagesOrigin}
      recipientCount={recipientCount}
      refusal={refusal}
      savingBeforeReview={savingReview}
      scheduleButtonRef={reviewScheduleButtonRef}
      segments={segments}
      sendButtonRef={reviewSendButtonRef}
      trackingDomainRequired={trackingDomainRequired}
      triggerRef={reviewButtonRef}
    />

    <CampaignTemplatePickerDialog
      finalFocus={moreButtonRef}
      hasExistingHtml={hasExistingContent}
      key={templatePickerDialog.key}
      onExited={templatePickerDialog.handleExited}
      onOpenChange={templatePickerDialog.handleOpenChange}
      onPicked={onApplyPickedTemplate}
      open={templatePickerDialog.open}
      organization={organization}
    />

    <StudioFormatSwitchDialog
      dialog={formatSwitchDialog}
      onConfirm={onApplyFormatSwitch}
      onReset={onResetPendingFormat}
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
      onRefused={onRefused}
      onSentOrScheduled={() => onOpenReviewChange(false)}
      organization={organization}
      recipientCount={recipientCount}
      reviewButtonRef={reviewButtonRef}
      reviewOpen={reviewOpen}
      reviewScheduleButtonRef={reviewScheduleButtonRef}
      reviewSendButtonRef={reviewSendButtonRef}
      savedCampaign={savedCampaign}
      scheduleDialog={scheduleDialog}
      segments={segments}
      sendDialog={sendDialog}
      testDialog={testDialog}
    />

    <UnsavedChangesDialog guard={guard} />
  </>
);

const restoreCampaignLockedDraft = (
  serverCampaign: Campaign,
  current: CampaignStudioDraft
) => {
  let next = current;

  if (
    serverCampaign.format === "visual" &&
    serverCampaign.document !== null &&
    countLockedRegions(serverCampaign.document) > 0
  ) {
    const restoredA = loadBlocksDocument(
      restoreLockedRegions(serverCampaign.document, current.document)
    );

    if (restoredA.ok) {
      next = {
        ...next,
        document: restoredA.document,
        format: "visual",
      };
    }
  } else if (
    current.format === "visual" &&
    countLockedRegions(current.document) > 0
  ) {
    const strippedA = loadBlocksDocument(
      restoreLockedRegions(null, current.document)
    );

    if (strippedA.ok) {
      next = { ...next, document: strippedA.document };
    }
  }

  const serverVariantB =
    serverCampaign.abTest?.axis === "content"
      ? serverCampaign.abTest.variants.find((variant) => variant.id === "B")
      : undefined;

  if (
    serverVariantB?.format === "visual" &&
    serverVariantB.document !== null &&
    countLockedRegions(serverVariantB.document) > 0
  ) {
    const restoredB = loadBlocksDocument(
      restoreLockedRegions(serverVariantB.document, current.abVariantBDocument)
    );

    if (restoredB.ok) {
      next = {
        ...next,
        abAxis: "content",
        abEnabled: true,
        abVariantBDocument: restoredB.document,
        abVariantBFormat: "visual",
      };
    }
  } else if (
    current.abEnabled &&
    current.abAxis === "content" &&
    current.abVariantBFormat === "visual" &&
    countLockedRegions(current.abVariantBDocument) > 0
  ) {
    const strippedB = loadBlocksDocument(
      restoreLockedRegions(null, current.abVariantBDocument)
    );

    if (strippedB.ok) {
      next = { ...next, abVariantBDocument: strippedB.document };
    }
  }

  return next;
};

const resolveActiveLocaleStudioView = ({
  activeFormat,
  activeHtml,
  activeLocale,
  activeMarkdown,
  activePreheader,
  activeSubject,
  contentError,
  draft,
  editingVariantB,
  showSubjectError,
  validationErrors,
  visualHtml,
  visualHtmlB,
  visualLocaleHtmls,
}: {
  readonly activeFormat: CampaignFormat;
  readonly activeHtml: string;
  readonly activeLocale: RecipientLocale;
  readonly activeMarkdown: string;
  readonly activePreheader: string;
  readonly activeSubject: string;
  readonly contentError: string | undefined;
  readonly draft: CampaignStudioDraft;
  readonly editingVariantB: boolean;
  readonly showSubjectError: boolean;
  readonly validationErrors: ReturnType<typeof validateStudioFields>;
  readonly visualHtml: string;
  readonly visualHtmlB: string;
  readonly visualLocaleHtmls: Readonly<
    Partial<Record<RecipientLocale, string>>
  >;
}) => {
  const validLocaleSet = new Set<RecipientLocale>([
    draft.defaultLocale,
    ...draft.localeVariants.map((variant) => variant.locale),
  ]);

  const effectiveActiveLocale: RecipientLocale = validLocaleSet.has(
    activeLocale
  )
    ? activeLocale
    : draft.defaultLocale;

  const activeLocaleVariant =
    effectiveActiveLocale === draft.defaultLocale
      ? undefined
      : draft.localeVariants.find(
          (variant) => variant.locale === effectiveActiveLocale
        );

  const useLocaleVariant =
    !editingVariantB && activeLocaleVariant !== undefined;

  const effectiveSubject = useLocaleVariant
    ? activeLocaleVariant.subject
    : activeSubject;

  const effectivePreheader = useLocaleVariant
    ? activeLocaleVariant.preheader
    : activePreheader;

  const effectiveVariantHtml = useLocaleVariant
    ? activeLocaleVariant.html
    : activeHtml;

  const effectiveVariantMarkdown = useLocaleVariant
    ? activeLocaleVariant.markdown
    : activeMarkdown;

  const effectiveContentError = useLocaleVariant
    ? validationErrors.localeVariants?.[effectiveActiveLocale]?.content
    : contentError;

  const editorAvailableLocales: readonly AvailableLocale[] | undefined =
    draft.localeVariants.length > 0
      ? [
          draft.defaultLocale,
          ...draft.localeVariants.map((variant) => variant.locale),
        ].map((code) => ({
          code,
          direction: RECIPIENT_LOCALE_INFO[code].dir,
          label: RECIPIENT_LOCALE_INFO[code].englishName,
        }))
      : undefined;

  const activeVisualHtmlForClip =
    useLocaleVariant && activeFormat === "visual"
      ? (visualLocaleHtmls[effectiveActiveLocale] ??
        (activeLocaleVariant.html || visualHtml))
      : computeVisualHtmlByVariant(editingVariantB, visualHtml, visualHtmlB);

  const localeTabEntries: readonly LocaleTabEntry[] = [
    {
      hasError: showSubjectError && validationErrors.subject !== undefined,
      isDefault: true,
      locale: draft.defaultLocale,
      ready: draft.subject.trim() !== "",
    },
    ...draft.localeVariants.map((variant) => ({
      hasError:
        showSubjectError &&
        validationErrors.localeVariants?.[variant.locale] !== undefined,
      isDefault: false,
      locale: variant.locale,
      ready: variant.subject.trim() !== "",
    })),
  ];

  return {
    activeVisualHtmlForClip,
    editorAvailableLocales,
    effectiveActiveLocale,
    effectiveContentError,
    effectivePreheader,
    effectiveSubject,
    effectiveVariantHtml,
    effectiveVariantMarkdown,
    localeTabEntries,
  };
};

const useVisualLocaleClipHtml = (
  editorReady: boolean,
  draft: CampaignStudioDraft,
  activeLocale: RecipientLocale
) => {
  const [visualLocaleHtmls, setVisualLocaleHtmls] = useState<
    Readonly<Partial<Record<RecipientLocale, string>>>
  >({});

  useEffect(() => {
    if (
      !editorReady ||
      draft.abEnabled ||
      draft.format !== "visual" ||
      activeLocale === draft.defaultLocale ||
      !draft.localeVariants.some((variant) => variant.locale === activeLocale)
    ) {
      return;
    }

    let cancelled = false;

    const runRender = async () => {
      try {
        const rendered = await renderInactiveVisualHtml(
          draft.document,
          activeLocale
        );

        if (!cancelled) {
          setVisualLocaleHtmls((current) =>
            current[activeLocale] === rendered
              ? current
              : { ...current, [activeLocale]: rendered }
          );
        }
      } catch {
        // WARNING: keep prior cached variant HTML when async clip render fails.
      }
    };

    void runRender();

    return () => {
      cancelled = true;
    };
  }, [
    activeLocale,
    draft.abEnabled,
    draft.defaultLocale,
    draft.document,
    draft.format,
    draft.localeVariants,
    editorReady,
  ]);

  return visualLocaleHtmls;
};

const localeAddDisabledReason = (abEnabled: boolean) =>
  abEnabled ? "Turn off A/B test to add languages." : undefined;

const resolveStudioNextLocale = (
  next: string | undefined,
  fallback: RecipientLocale
) =>
  next === undefined
    ? fallback
    : (parseRecipientLocaleOption(next) ?? fallback);

const renderVisualLocaleHtmlMap = async (
  snapshotDraft: CampaignStudioDraft
) => {
  if (
    snapshotDraft.format !== "visual" ||
    snapshotDraft.localeVariants.length === 0
  ) {
    return;
  }

  const entries = await Promise.all(
    snapshotDraft.localeVariants.map(async (variant) => {
      try {
        const rendered = await renderInactiveVisualHtml(
          snapshotDraft.document,
          variant.locale
        );

        return [variant.locale, rendered] as const;
      } catch {
        // WARNING: fall back to stored variant HTML if renderer fails.
        return [variant.locale, variant.html] as const;
      }
    })
  );

  return Object.fromEntries(entries) satisfies Partial<
    Record<RecipientLocale, string>
  >;
};

const computeCampaignLockedBrandNote = ({
  activeFormat,
  lockedRegionCount,
  role,
}: {
  readonly activeFormat: CampaignFormat;
  readonly lockedRegionCount: number;
  readonly role: Organization["role"];
}) => {
  if (
    activeFormat !== "visual" ||
    lockedRegionCount === 0 ||
    hasRole(role, "admin")
  ) {
    return null;
  }

  return `${lockedRegionCount} Brand Kit ${lockedRegionCount === 1 ? "region is" : "regions are"} locked by an admin. You can edit unlocked sections.`;
};

const shouldShowStudioLocaleSwitcher = (
  abEnabled: boolean,
  variantCount: number
) => variantCount > 0 || !abEnabled;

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
  onDraftCreated,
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
  readonly onDraftCreated?: (campaignId: CampaignId) => void;
  readonly onRefetchDeleted?: (error: Error) => void;
  readonly organization: Organization;
  readonly segments: readonly Segment[];
  readonly starterDraft?: StarterCampaignDraft | null;
  readonly template?: Template | null;
}) => {
  const queryClient = useQueryClient();
  const router = useRouter();
  const toast = useConfirmationToast();
  const instanceStatus = useInstanceStatus();
  const fieldsQuery = useContactFields(organization.id);
  const domainsQuery = useSendingDomains(organization.id);

  const billingQuery = useOrganizationBilling(organization.id, {
    enabled: instanceStatus.data?.hosted === true,
  });

  const [initialBuild, setInitialBuild] = useState(() =>
    initialCampaignStudioDraft({
      campaign: initialCampaign,
      connections,
      initialSegmentId,
      lists,
      organization,
      starterDraft,
      template,
    })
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

  const [visualHtml, setVisualHtml] = useState<string>(
    initialVisualHtmlForFormat(
      initialBuild.draft.format,
      initialBuild.draft.html
    )
  );

  const [visualHtmlB, setVisualHtmlB] = useState<string>(
    initialVisualHtmlForFormat(
      initialBuild.draft.abVariantBFormat,
      initialBuild.draft.abVariantBHtml
    )
  );

  const [activeAbVariant, setActiveAbVariant] = useState<"A" | "B">("A");

  const [activeLocale, setActiveLocale] = useState<RecipientLocale>(
    initialBuild.draft.defaultLocale
  );

  const [languagesOpen, setLanguagesOpen] = useState(false);
  const languagesButtonRef = useRef<HTMLButtonElement | null>(null);

  const [saveState, setSaveState] = useState<SaveState>({ kind: "idle" });
  const [showSubjectError, setShowSubjectError] = useState(false);

  const [preheaderOpen, setPreheaderOpen] = useState(
    hasInitialPreheader(initialBuild.draft)
  );

  const [drawerState, setDrawerState] = useState({
    reviewOpen: false,
    settingsOpen: false,
  });

  const { reviewOpen, settingsOpen } = drawerState;

  const setSettingsOpen = useCallback((open: boolean) => {
    setDrawerState((prev) => ({ ...prev, settingsOpen: open }));
  }, []);

  const setReviewOpen = useCallback((open: boolean) => {
    setDrawerState((prev) => ({ ...prev, reviewOpen: open }));
  }, []);

  const [savingReview, setSavingReview] = useState(false);
  const [reloadingConflict, setReloadingConflict] = useState(false);
  const [keepingConflict, setKeepingConflict] = useState(false);
  const [recoveredAsHtml, setRecoveredAsHtml] = useState(false);
  const [refused, setRefused] = useState<StudioRefused | null>(null);

  const [pendingFormatSwitch, setPendingFormatSwitch] = useState<
    "html" | "markdown" | null
  >(null);

  const editorRef = useRef<MailquiltEditor | null>(null);
  const subjectInputRef = useRef<HTMLInputElement | null>(null);
  const settingsButtonRef = useRef<HTMLButtonElement | null>(null);
  const reviewButtonRef = useRef<HTMLButtonElement | null>(null);
  const reviewSendButtonRef = useRef<HTMLButtonElement | null>(null);
  const reviewScheduleButtonRef = useRef<HTMLButtonElement | null>(null);
  const moreButtonRef = useRef<HTMLButtonElement | null>(null);
  const revisionRef = useRef<number>(initialCampaign?.revision ?? 1);
  const savedCampaignRef = useRef<Campaign | null>(initialCampaign);
  const draftRef = useRef<CampaignStudioDraft>(draft);
  const lastSavedDraftRef = useRef<CampaignStudioDraft>(lastSavedDraft);
  const visualHtmlRef = useRef<string>(visualHtml);
  const visualHtmlBRef = useRef<string>(visualHtmlB);
  const activeAbVariantRef = useRef<"A" | "B">(activeAbVariant);
  const activeLocaleRef = useRef<RecipientLocale>(activeLocale);
  const createdNeedsUrlSyncRef = useRef<boolean>(false);
  const mountedRef = useRef<boolean>(true);
  const exportSeqRef = useRef(0);
  const inactiveRenderRef = useRef<Promise<void> | null>(null);
  const inFlightSaveRef = useRef<Promise<Campaign | null> | null>(null);

  useEffect(() => {
    mountedRef.current = true;

    return () => {
      mountedRef.current = false;
    };
  }, []);

  const effectiveActiveAbVariant = resolveEffectiveAbVariant(
    draft,
    activeAbVariant
  );

  if (shouldResetActiveAbVariant(draft, activeAbVariant)) {
    setActiveAbVariant("A");
  }

  const selectActiveLocale = useCallback((next: RecipientLocale) => {
    activeLocaleRef.current = next;
    setActiveLocale(next);
  }, []);

  const updateDraft = useCallback(
    (updater: (current: CampaignStudioDraft) => CampaignStudioDraft) => {
      setDraft(updater);
      setSaveState((prev) => (prev.kind === "error" ? { kind: "idle" } : prev));
    },
    []
  );

  const replaceDraft = useCallback((next: CampaignStudioDraft) => {
    if (
      (!next.abEnabled || next.abAxis !== "content") &&
      activeAbVariantRef.current !== "A"
    ) {
      activeAbVariantRef.current = "A";
      setActiveAbVariant("A");
    }

    setDraft(next);
    setSaveState((prev) => (prev.kind === "error" ? { kind: "idle" } : prev));
  }, []);

  const templatePickerDialog = useDialog();
  const formatSwitchDialog = useDialog();
  const sendDialog = useDialog();
  const scheduleDialog = useDialog();
  const testDialog = useDialog();
  const deleteDialog = useDialog();
  const shareDialog = useDialog();
  const [commentsOpen, setCommentsOpen] = useState(false);
  const commentsButtonRef = useRef<HTMLButtonElement>(null);
  const shareButtonRef = useRef<HTMLButtonElement>(null);

  const proofingTarget = useMemo(
    () =>
      savedCampaign === null
        ? null
        : ({ campaignId: savedCampaign.id, kind: "campaign" } as const),
    [savedCampaign]
  );

  const proofingStatusQuery = useProofingStatus(
    organization.id,
    proofingTarget
  );

  const editorComments = useEditorCommentsAdapter({
    organizationId: organization.id,
    status: proofingStatusQuery.data,
    target: proofingTarget,
  });

  const openCommentsCount = countOpenProofingThreads(proofingStatusQuery.data);
  const canManageProofing = hasRole(organization.role, "member");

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
    activeAbVariantRef.current = effectiveActiveAbVariant;
  }, [effectiveActiveAbVariant]);

  useLayoutEffect(() => {
    const validLocale =
      activeLocale === draft.defaultLocale ||
      draft.localeVariants.some((variant) => variant.locale === activeLocale);

    activeLocaleRef.current = validLocale ? activeLocale : draft.defaultLocale;
  }, [activeLocale, draft.defaultLocale, draft.localeVariants]);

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

  syncInitialCampaignIfNeeded({
    connections,
    draft,
    initialCampaign,
    isDirty,
    saveKind: saveState.kind,
    savedCampaign,
    setDraft,
    setInitialBuild,
    setLastSavedDraft,
    setSavedCampaign,
    setSyncedInitialCampaign,
    setVisualHtml,
    setVisualHtmlB,
    syncedInitialCampaign,
  });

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

  const domains = domainsQuery.data ?? EMPTY_DOMAINS;

  const refusal = stillStudioRefused(refused, {
    campaign: savedCampaign,
    connections,
    countedAt: recipientCount.dataUpdatedAt,
    domains,
    organization,
  });

  const handleRefused = useCallback(
    (nextRefusal: SendRefusal) => {
      setRefused({
        campaign: savedCampaignRef.current,
        connections,
        countedAt: recipientCount.dataUpdatedAt,
        domains,
        organization,
        reason: nextRefusal,
      });

      if (nextRefusal === "gone" || nextRefusal === "already") {
        void queryClient.invalidateQueries({
          queryKey: ["organizations", organization.id, "campaigns"],
        });
      }
    },
    [
      connections,
      domains,
      organization,
      queryClient,
      recipientCount.dataUpdatedAt,
    ]
  );

  const renderBaseVisualFallback = useCallback(
    async (
      targetDoc: CampaignStudioDraft["document"],
      seq: number,
      targetVariant: "A" | "B"
    ) => {
      try {
        const renderedBase = await renderInactiveVisualHtml(targetDoc);

        if (renderedBase.trim() !== "") {
          if (
            seq === exportSeqRef.current &&
            resolveEffectiveAbVariant(
              draftRef.current,
              activeAbVariantRef.current
            ) === targetVariant &&
            draftRef.current.document === targetDoc
          ) {
            setVisualHtml(renderedBase);
            visualHtmlRef.current = renderedBase;
          }

          return renderedBase;
        }
      } catch {
        // WARNING: fallback to cached base visualHtml if renderer is unavailable.
      }

      return visualHtmlRef.current.trim() === ""
        ? "<p></p>"
        : visualHtmlRef.current;
    },
    []
  );

  const exportCurrentVisualHtml = useCallback(async () => {
    const targetVariant = resolveEffectiveAbVariant(
      draftRef.current,
      activeAbVariantRef.current
    );

    const isEditingB = targetVariant === "B";

    const currentFormat = isEditingB
      ? draftRef.current.abVariantBFormat
      : draftRef.current.format;

    const currentRef = isEditingB ? visualHtmlBRef : visualHtmlRef;

    if (currentFormat !== "visual") {
      return currentRef.current;
    }

    const seq = exportSeqRef.current + 1;
    exportSeqRef.current = seq;

    const isNonDefaultLocale =
      !isEditingB &&
      (activeLocaleRef.current !== draftRef.current.defaultLocale ||
        Boolean(editorRef.current?.getLocale?.()));

    if (isNonDefaultLocale) {
      return await renderBaseVisualFallback(
        draftRef.current.document,
        seq,
        targetVariant
      );
    }

    if (editorRef.current !== null) {
      try {
        const exported = await editorRef.current.exportHtml();

        if (exported.trim() !== "") {
          const stillDefaultLocale =
            isEditingB ||
            (activeLocaleRef.current === draftRef.current.defaultLocale &&
              !editorRef.current.getLocale?.());

          if (
            seq === exportSeqRef.current &&
            resolveEffectiveAbVariant(
              draftRef.current,
              activeAbVariantRef.current
            ) === targetVariant &&
            stillDefaultLocale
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

    return currentRef.current.trim() === "" ? "<p></p>" : currentRef.current;
  }, [renderBaseVisualFallback]);

  const handlePersistError = useCallback(
    (failure: Error) => {
      const locked = readLockedRegionError(failure);

      if (locked !== null) {
        setSaveState({
          detail: locked.detail,
          kind: "locked",
          lockedRows: locked.lockedRows,
        });

        return;
      }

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

  const resolveSnapshotPayload = useCallback(async () => {
    await inactiveRenderRef.current;

    const snapshotDraft = draftRef.current;

    const exportedVariant = resolveEffectiveAbVariant(
      snapshotDraft,
      activeAbVariantRef.current
    );

    const isEditingB = exportedVariant === "B";

    const isNonDefaultLocale =
      !isEditingB &&
      snapshotDraft.format === "visual" &&
      (activeLocaleRef.current !== snapshotDraft.defaultLocale ||
        Boolean(editorRef.current?.getLocale?.()));

    let exportedActiveHtml: string;

    if (isNonDefaultLocale) {
      try {
        exportedActiveHtml = await renderInactiveVisualHtml(
          snapshotDraft.document
        );

        if (
          mountedRef.current &&
          exportedActiveHtml.trim() !== "" &&
          draftRef.current.document === snapshotDraft.document
        ) {
          setVisualHtml(exportedActiveHtml);
          visualHtmlRef.current = exportedActiveHtml;
        }
      } catch {
        exportedActiveHtml =
          visualHtmlRef.current.trim() === ""
            ? "<p></p>"
            : visualHtmlRef.current;
      }
    } else {
      exportedActiveHtml = await exportCurrentVisualHtml();
    }

    await inactiveRenderRef.current;

    if (!mountedRef.current) {
      return null;
    }

    const initialRenderedHtmlA = isEditingB
      ? visualHtmlRef.current
      : exportedActiveHtml;

    const initialRenderedHtmlB = isEditingB
      ? exportedActiveHtml
      : visualHtmlBRef.current;

    const { renderedVisualHtml, renderedVisualHtmlB } =
      await resolveMissingInactiveVisualHtml({
        draftRef,
        isEditingB,
        renderedVisualHtml: initialRenderedHtmlA,
        renderedVisualHtmlB: initialRenderedHtmlB,
        setVisualHtml,
        setVisualHtmlB,
        snapshotDraft,
        visualHtmlBRef,
        visualHtmlRef,
      });

    if (!mountedRef.current) {
      return null;
    }

    const renderedVisualLocaleHtmls =
      await renderVisualLocaleHtmlMap(snapshotDraft);

    const built = buildStudioCampaignPayload({
      connections,
      draft: snapshotDraft,
      organization,
      renderedVisualHtml,
      renderedVisualHtmlB,
      renderedVisualLocaleHtmls,
    });

    return { built, snapshotDraft };
  }, [connections, exportCurrentVisualHtml, organization]);

  const commitSavedDraft = useCallback(
    (saved: Campaign, snapshotDraft: CampaignStudioDraft) => {
      savedCampaignRef.current = saved;
      revisionRef.current = saved.revision;
      lastSavedDraftRef.current = snapshotDraft;
      setSavedCampaign(saved);
      setSyncedInitialCampaign(saved);
      setLastSavedDraft(snapshotDraft);
      setSaveState({ kind: "saved" });
      setRefused(null);

      if (
        createdNeedsUrlSyncRef.current &&
        sameStudioDraft(draftRef.current, snapshotDraft)
      ) {
        createdNeedsUrlSyncRef.current = false;
        onDraftCreated?.(saved.id);
        syncDraftUrlWithRouter(router, saved.id);
      }
    },
    [onDraftCreated, router]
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
            shouldSkipQueuedSave({
              draftRef,
              lastSavedDraftRef,
              options,
              savedCampaignRef,
            })
          ) {
            return prior;
          }
        }

        const prepared = await resolveSnapshotPayload();

        if (prepared === null) {
          return null;
        }

        const { built, snapshotDraft } = prepared;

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

          const saved =
            currentSaved === null
              ? await createCampaign.mutateAsync(built.payload)
              : await updateCampaign.mutateAsync({
                  campaignId: currentSaved.id,
                  draft: {
                    ...built.payload,
                    expectedRevision:
                      options?.expectedRevisionOverride ?? revisionRef.current,
                  },
                });

          if (currentSaved === null) {
            createdNeedsUrlSyncRef.current = true;
          }

          if (!mountedRef.current) {
            return saved;
          }

          commitSavedDraft(saved, snapshotDraft);

          return saved;
        } catch (error) {
          if (!mountedRef.current) {
            return null;
          }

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
      commitSavedDraft,
      createCampaign,
      handlePersistError,
      resolveSnapshotPayload,
      updateCampaign,
    ]
  );

  useEffect(() => {
    if (!editorReady) {
      return;
    }

    if (
      !isDirty ||
      saveState.kind === "saving" ||
      saveState.kind === "error" ||
      saveState.kind === "locked" ||
      saveState.kind === "conflict"
    ) {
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
      updateDraft((current) => ({ ...current, document: nextDoc }));
      void exportCurrentVisualHtml();
    },
    [exportCurrentVisualHtml, updateDraft]
  );

  const handleVariantBDocumentChange = useCallback(
    (nextDoc: CampaignStudioDraft["document"]) => {
      updateDraft((current) => ({ ...current, abVariantBDocument: nextDoc }));
      void exportCurrentVisualHtml();
    },
    [exportCurrentVisualHtml, updateDraft]
  );

  const focusVariantSubject = (
    variant: "A" | "B",
    currentlyEditingB: boolean
  ) => {
    const needsSwitch =
      (variant === "A" && currentlyEditingB) ||
      (variant === "B" && draft.abAxis === "content" && !currentlyEditingB);

    if (needsSwitch) {
      activeAbVariantRef.current = variant;
      setActiveAbVariant(variant);
      requestAnimationFrame(() => {
        subjectInputRef.current?.focus();
      });

      return;
    }

    if (variant === "B" && draft.abAxis === "subject_preheader") {
      document
        .querySelector<HTMLInputElement>("#campaign-studio-subject-b")
        ?.focus();

      return;
    }

    subjectInputRef.current?.focus();
  };

  const focusDefaultSubject = (isEditingB: boolean) => {
    if (!isEditingB && activeLocaleRef.current !== draft.defaultLocale) {
      selectActiveLocale(draft.defaultLocale);
      requestAnimationFrame(() => {
        subjectInputRef.current?.focus();
      });

      return;
    }

    focusVariantSubject("A", isEditingB);
  };

  const handleOpenReview = async () => {
    const isEditingB =
      resolveEffectiveAbVariant(draft, effectiveActiveAbVariant) === "B";

    if (draft.subject.trim() === "") {
      setShowSubjectError(true);
      focusDefaultSubject(isEditingB);

      return;
    }

    if (draft.abEnabled && draft.abVariantBSubject.trim() === "") {
      setShowSubjectError(true);
      focusVariantSubject("B", isEditingB);

      return;
    }

    if (saveState.kind === "conflict") {
      return;
    }

    if (savedCampaign === null || isDirty) {
      setSavingReview(true);

      const saved = await persistDraft({
        silentValidation: false,
      });

      setSavingReview(false);

      if (saved === null) {
        if (validationErrors.subject !== undefined) {
          focusDefaultSubject(isEditingB);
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

      setInitialBuild(rebuilt);
      savedCampaignRef.current = latest;
      revisionRef.current = latest.revision;
      activeAbVariantRef.current = "A";
      setActiveAbVariant("A");
      setSavedCampaign(latest);
      setDraft(rebuilt.draft);
      setLastSavedDraft(rebuilt.draft);
      setVisualHtml(latest.format === "visual" ? latest.html : "");
      setVisualHtmlB(
        rebuilt.draft.abVariantBFormat === "visual"
          ? rebuilt.draft.abVariantBHtml
          : ""
      );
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

      const renderedVisualLocaleHtmls =
        !isEditingB &&
        draft.format === "visual" &&
        draft.localeVariants.length > 0
          ? await renderVisualLocaleHtmlMap(draft)
          : undefined;

      const defaultHtml =
        exported.trim() === "" ? DEFAULT_CAMPAIGN_HTML : exported;

      updateDraft((current) =>
        isEditingB
          ? {
              ...current,
              abVariantBFormat: "html",
              abVariantBHtml: defaultHtml,
            }
          : {
              ...current,
              format: "html",
              html: defaultHtml,
              localeVariants: current.localeVariants.map((variant) => ({
                ...variant,
                html: resolveLocaleHtmlForSwitch({
                  currentFormat: current.format,
                  defaultHtml,
                  organization,
                  renderedVisualHtml:
                    renderedVisualLocaleHtmls?.[variant.locale],
                  variant,
                }),
              })),
            }
      );

      return;
    }

    if (next === "markdown") {
      updateDraft((current) =>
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
              localeVariants: current.localeVariants.map((variant) => ({
                ...variant,
                markdown:
                  variant.markdown.trim() === ""
                    ? DEFAULT_CAMPAIGN_MARKDOWN
                    : variant.markdown,
              })),
              markdown:
                current.markdown.trim() === ""
                  ? DEFAULT_CAMPAIGN_MARKDOWN
                  : current.markdown,
            }
      );

      return;
    }

    if (isEditingB) {
      visualHtmlBRef.current = "";
      setVisualHtmlB("");
      updateDraft((current) => ({
        ...current,
        abVariantBFormat: "visual",
        abVariantBHtml: "",
      }));

      return;
    }

    visualHtmlRef.current = "";
    setVisualHtml("");
    updateDraft((current) => ({ ...current, format: "visual", html: "" }));
  };

  const handleRequestFormatChange = (next: CampaignFormat) => {
    const isEditingB =
      resolveEffectiveAbVariant(draft, effectiveActiveAbVariant) === "B";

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

  const handleApplyPickedTemplate = (
    picked: PickedTemplateInput & { readonly name: string }
  ) => {
    const isEditingB =
      resolveEffectiveAbVariant(
        draftRef.current,
        activeAbVariantRef.current
      ) === "B";

    const next = draftWithPickedTemplate(
      draftRef.current,
      picked,
      isEditingB,
      activeLocaleRef.current
    );

    if (next.visualHtml !== null) {
      if (isEditingB) {
        visualHtmlBRef.current = next.visualHtml;
        setVisualHtmlB(next.visualHtml);
      } else {
        visualHtmlRef.current = next.visualHtml;
        setVisualHtml(next.visualHtml);
      }
    }

    if (
      shouldSelectDefaultLocaleAfterTemplate({
        activeLocale: activeLocaleRef.current,
        isEditingB,
        nextDraft: next.draft,
        previousDraft: draftRef.current,
      })
    ) {
      selectActiveLocale(next.draft.defaultLocale);
    }

    replaceDraft(next.draft);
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

        const firstError = firstStudioValidationError(
          validateStudioFields(draftRef.current)
        );

        throw new Error(
          firstError ??
            "Save this draft before sending a test. Check any highlighted fields or your connection."
        );
      }

      try {
        const payload = buildCheckModeTestSendPayload({
          activeAbVariant: activeAbVariantRef.current,
          activeLocale: activeLocaleRef.current,
          draft: draftRef.current,
          html: email.html,
          subject: email.subject,
        });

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

  const applySyncedRenderResult = useCallback(
    ({
      isExpectedNextRevision,
      job,
      renderedHtml,
    }: {
      readonly isExpectedNextRevision: boolean;
      readonly job: {
        readonly decodedDoc: typeof TemplateDocument.Type | null;
        readonly doc: CampaignStudioDraft["document"];
        readonly variantId: CampaignAbVariant["id"];
      };
      readonly renderedHtml: string;
    }) => {
      if (!mountedRef.current) {
        return;
      }

      const decodedHtml = Option.getOrNull(
        decodeSyncedCampaignHtml(renderedHtml)
      );

      if (job.variantId === "A") {
        if (draftRef.current.document === job.doc) {
          visualHtmlRef.current = renderedHtml;
          setVisualHtml(renderedHtml);
        }
      } else if (job.variantId === "B") {
        if (draftRef.current.abVariantBDocument === job.doc) {
          visualHtmlBRef.current = renderedHtml;
          setVisualHtmlB(renderedHtml);
        }
      } else if (decodedHtml !== null && job.decodedDoc !== null) {
        const nextDraftExtras = patchExtraVariantHtml(
          draftRef.current.abExtraVariants,
          job.variantId,
          job.decodedDoc,
          decodedHtml
        );

        if (nextDraftExtras !== draftRef.current.abExtraVariants) {
          const nextDraft = {
            ...draftRef.current,
            abExtraVariants: nextDraftExtras,
          };

          draftRef.current = nextDraft;
          setDraft(nextDraft);
        }

        const nextSavedExtras = patchExtraVariantHtml(
          lastSavedDraftRef.current.abExtraVariants,
          job.variantId,
          job.decodedDoc,
          decodedHtml
        );

        if (nextSavedExtras !== lastSavedDraftRef.current.abExtraVariants) {
          const nextSaved = {
            ...lastSavedDraftRef.current,
            abExtraVariants: nextSavedExtras,
          };

          lastSavedDraftRef.current = nextSaved;
          setLastSavedDraft(nextSaved);
        }
      }

      if (
        !isExpectedNextRevision ||
        decodedHtml === null ||
        job.decodedDoc === null
      ) {
        return;
      }

      const { decodedDoc } = job;

      setSavedCampaign((prev) => {
        if (prev === null) {
          return null;
        }

        const patched = patchSavedCampaignSyncedHtml({
          campaign: prev,
          decodedDoc,
          decodedHtml,
          variantId: job.variantId,
        });

        savedCampaignRef.current = patched;

        return patched;
      });
    },
    []
  );

  const handleSyncedBlockApplied = useCallback(
    (result: SyncContentBlockResult) => {
      const { current } = savedCampaignRef;

      const matched =
        current === null
          ? undefined
          : result.updatedCampaigns.find((item) => item.id === current.id);

      const nextRevision =
        matched !== undefined && matched.revision === revisionRef.current + 1
          ? matched.revision
          : null;

      if (nextRevision !== null) {
        revisionRef.current = nextRevision;
        setSavedCampaign((prev) =>
          prev === null ? null : { ...prev, revision: nextRevision }
        );
        setSaveState((prev) =>
          prev.kind === "conflict" && prev.currentRevision === nextRevision
            ? { kind: "idle" }
            : prev
        );
      }

      const prevDraft = draftRef.current;

      if (!prevDraft.abEnabled || prevDraft.abAxis !== "content") {
        return;
      }

      const stampedRow = parseStampedSyncedRow(result);

      if (stampedRow === null) {
        return;
      }

      const synced = syncSyncedRowIntoDraft({
        blockId: result.block.id,
        draft: prevDraft,
        stampedRow,
      });

      draftRef.current = synced.draft;
      setDraft(synced.draft);

      const isExpectedNextRevision = nextRevision !== null;

      if (isExpectedNextRevision) {
        const nextLastSaved = buildSyncedLastSavedDraft({
          blockId: result.block.id,
          lastSaved: lastSavedDraftRef.current,
          prevDraft,
          stampedRow,
          synced,
        });

        lastSavedDraftRef.current = nextLastSaved;
        setLastSavedDraft(nextLastSaved);
      }

      const decodedDocA = synced.docAChanged
        ? Option.getOrNull(decodeSyncedTemplateDoc(synced.nextDocA))
        : null;

      const decodedDocB = synced.docBChanged
        ? Option.getOrNull(decodeSyncedTemplateDoc(synced.nextDocB))
        : null;

      if (nextRevision !== null) {
        setSavedCampaign((prev) => {
          if (prev === null) {
            return null;
          }

          const patched = patchSavedCampaignSyncedDocs({
            campaign: prev,
            decodedDocA,
            decodedDocB,
            extraUpdates: synced.extraUpdates,
            revision: nextRevision,
          });

          savedCampaignRef.current = patched;

          return patched;
        });
      }

      const renderJobs = buildSyncedRenderJobs({
        decodedDocA,
        decodedDocB,
        editingB:
          resolveEffectiveAbVariant(prevDraft, activeAbVariantRef.current) ===
          "B",
        isExpectedNextRevision,
        synced,
      });

      if (renderJobs.length === 0) {
        return;
      }

      const syncRenderedHtml = async () => {
        const rendered = await Promise.all(
          renderJobs.map(async (job) => {
            try {
              return {
                html: await renderInactiveVisualHtml(job.doc),
                job,
              };
            } catch {
              // WARNING: keep prior cached HTML if lazy renderer fails offline or in tests.
              return null;
            }
          })
        );

        for (const entry of rendered) {
          if (entry !== null) {
            applySyncedRenderResult({
              isExpectedNextRevision,
              job: entry.job,
              renderedHtml: entry.html,
            });
          }
        }
      };

      const priorRender = inactiveRenderRef.current;

      const renderPromise =
        priorRender === null
          ? syncRenderedHtml()
          : priorRender.then(syncRenderedHtml);

      inactiveRenderRef.current = renderPromise;
      void renderPromise.finally(() => {
        if (inactiveRenderRef.current === renderPromise) {
          inactiveRenderRef.current = null;
        }
      });
    },
    [applySyncedRenderResult]
  );

  const visualLocaleHtmls = useVisualLocaleClipHtml(
    editorReady,
    draft,
    activeLocale
  );

  if (!editorReady) {
    return (
      <CorruptVisualFallback
        onOpenAsHtml={() => {
          setRecoveredAsHtml(true);
          updateDraft((current) =>
            applyCorruptRecovery(
              current,
              initialBuild.documentOkVariantA,
              initialBuild.documentOkVariantB
            )
          );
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
    effectiveActiveAbVariant,
    validationErrors,
    showSubjectError
  );

  const {
    activeVisualHtmlForClip,
    editorAvailableLocales,
    effectiveActiveLocale,
    effectiveContentError,
    effectivePreheader,
    effectiveSubject,
    effectiveVariantHtml,
    effectiveVariantMarkdown,
    localeTabEntries,
  } = resolveActiveLocaleStudioView({
    activeFormat,
    activeHtml,
    activeLocale,
    activeMarkdown,
    activePreheader,
    activeSubject,
    contentError,
    draft,
    editingVariantB,
    showSubjectError,
    validationErrors,
    visualHtml,
    visualHtmlB,
    visualLocaleHtmls,
  });

  const hasExistingContent = hasDraftBodyContent(draft, editingVariantB);

  const effectiveHtml = computeEffectiveHtml({
    activeFormat,
    activeHtml: effectiveVariantHtml,
    activeMarkdown: effectiveVariantMarkdown,
    activeVisualHtml: activeVisualHtmlForClip,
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

  const lockedRegionCount =
    activeFormat === "visual" ? countLockedRegions(activeDocument) : 0;

  const handleRestoreLockedRegions = () => {
    const serverCampaign = savedCampaignRef.current;

    if (serverCampaign === null) {
      return;
    }

    const restoredDraft = restoreCampaignLockedDraft(
      serverCampaign,
      draftRef.current
    );

    draftRef.current = restoredDraft;
    setDraft(restoredDraft);
    setSaveState({ kind: "idle" });

    if (restoredDraft.format === "visual") {
      visualHtmlRef.current = "";
      setVisualHtml("");
    }

    const renderVariantB =
      restoredDraft.abEnabled &&
      restoredDraft.abAxis === "content" &&
      restoredDraft.abVariantBFormat === "visual";

    if (renderVariantB) {
      visualHtmlBRef.current = "";
      setVisualHtmlB("");
    }

    const renderRestored = async () => {
      if (restoredDraft.format === "visual") {
        try {
          const compiledA = await renderInactiveVisualHtml(
            restoredDraft.document
          );

          if (
            mountedRef.current &&
            draftRef.current.document === restoredDraft.document
          ) {
            visualHtmlRef.current = compiledA;
            setVisualHtml(compiledA);
          }
        } catch {
          // WARNING: fallback to live editor export on next save if renderer is unavailable.
        }
      }

      if (renderVariantB) {
        try {
          const compiledB = await renderInactiveVisualHtml(
            restoredDraft.abVariantBDocument
          );

          if (
            mountedRef.current &&
            draftRef.current.abVariantBDocument ===
              restoredDraft.abVariantBDocument
          ) {
            visualHtmlBRef.current = compiledB;
            setVisualHtmlB(compiledB);
          }
        } catch {
          // WARNING: fallback to live editor export on next save if renderer is unavailable.
        }
      }
    };

    const renderPromise = renderRestored();
    inactiveRenderRef.current = renderPromise;
    void renderPromise;

    toast.add({
      title: "Restored locked regions. Your edits to unlocked rows were kept.",
    });
  };

  const lockedBrandNote = computeCampaignLockedBrandNote({
    activeFormat,
    lockedRegionCount,
    role: organization.role,
  });

  const handleAddStudioLocale = (locale: RecipientLocale) => {
    updateDraft((current) => addCampaignLocaleVariant(current, locale));
    selectActiveLocale(locale);
  };

  const handleRemoveStudioLocale = (locale: RecipientLocale) => {
    updateDraft((current) => removeCampaignLocaleVariant(current, locale));

    if (effectiveActiveLocale === locale) {
      selectActiveLocale(draft.defaultLocale);
    }
  };

  const handleSetDefaultStudioLocale = (nextDefault: RecipientLocale) => {
    updateDraft((current) => setCampaignDefaultLocale(current, nextDefault));
    selectActiveLocale(nextDefault);
  };

  const localeSwitcher = shouldShowStudioLocaleSwitcher(
    draft.abEnabled,
    draft.localeVariants.length
  ) ? (
    <LocaleSwitcher
      activeLocale={effectiveActiveLocale}
      addDisabled={draft.abEnabled}
      addDisabledReason={localeAddDisabledReason(draft.abEnabled)}
      defaultLocale={draft.defaultLocale}
      entries={localeTabEntries}
      onAddLocale={handleAddStudioLocale}
      onOpenSheet={() => setLanguagesOpen(true)}
      onRemoveLocale={handleRemoveStudioLocale}
      onSelectLocale={selectActiveLocale}
      onSetDefaultLocale={handleSetDefaultStudioLocale}
      triggerRef={languagesButtonRef}
    />
  ) : undefined;

  return (
    <div className="flex min-h-[calc(100dvh-2rem)] flex-1 flex-col bg-kumo-base max-lg:min-h-[calc(100dvh-4rem)]">
      <h1 className="sr-only">
        {studioPageHeading(savedCampaign, draft.subject)}
      </h1>

      <StudioTopBar
        activeLocale={effectiveActiveLocale}
        commentsButtonRef={commentsButtonRef}
        commentsOpen={commentsOpen}
        duplicating={duplicateAction.isPending}
        effectiveHtml={effectiveHtml}
        format={activeFormat}
        hasSavedCampaign={savedCampaign !== null}
        isDirty={isDirty}
        lockedRegionCount={lockedRegionCount}
        moreButtonRef={moreButtonRef}
        onChangeFormat={handleRequestFormatChange}
        onDelete={() => deleteDialog.setOpen(true)}
        onDuplicate={() => {
          if (savedCampaign !== null) {
            duplicateAction.duplicate(savedCampaign.id);
          }
        }}
        onOpenComments={() => setCommentsOpen((current) => !current)}
        onOpenReview={() => {
          void handleOpenReview();
        }}
        onOpenSettings={() => setSettingsOpen(true)}
        onOpenShare={() => shareDialog.setOpen(true)}
        onRetrySave={() => {
          void persistDraft({ silentValidation: false });
        }}
        onSendTest={() => {
          void handleOpenSendTest();
        }}
        onStartFromTemplate={() => templatePickerDialog.setOpen(true)}
        openCommentsCount={openCommentsCount}
        organization={organization}
        preheader={effectivePreheader}
        publicPagesOrigin={instanceStatus.data?.publicPagesOrigin}
        reviewButtonRef={reviewButtonRef}
        saveState={saveState}
        savingReview={savingReview}
        settingsButtonRef={settingsButtonRef}
        shareButtonRef={shareButtonRef}
        trackClicks={draft.trackClicks}
        trackOpens={draft.trackOpens}
      />

      <InvalidatedApprovalBanner
        className="border-b border-kumo-hairline bg-kumo-base px-5 py-2.5 max-sm:px-4 max-sm:py-3"
        onOpenShare={() => shareDialog.setOpen(true)}
        status={proofingStatusQuery.data}
        targetNoun="draft"
      />

      <LockedRegionsBanner
        canRestore={savedCampaign !== null}
        onRestore={handleRestoreLockedRegions}
        saveState={saveState}
      />

      <StudioEnvelopeSection
        activeAbVariant={effectiveActiveAbVariant}
        activeLocale={effectiveActiveLocale}
        activePreheader={effectivePreheader}
        activeSubject={effectiveSubject}
        draft={draft}
        editingVariantB={editingVariantB}
        localeSwitcher={localeSwitcher}
        lockedBrandNote={lockedBrandNote}
        mergeTags={mergeTags}
        onSelectAbContentVariant={(next) => {
          void handleSwitchAbContentVariant(next);
        }}
        preheaderOpen={preheaderOpen}
        setDraft={updateDraft}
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
        activeHtml={effectiveVariantHtml}
        activeLocale={effectiveActiveLocale}
        activeMarkdown={effectiveVariantMarkdown}
        activePreheader={effectivePreheader}
        activeSubject={effectiveSubject}
        availableLocales={editorAvailableLocales}
        comments={editorComments.comments}
        contentError={effectiveContentError}
        createComment={editorComments.createComment}
        currentUser={editorComments.currentUser}
        deleteComment={editorComments.deleteComment}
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
          updateDraft((current) =>
            applyStudioBodyPatch(
              current,
              editingVariantB,
              effectiveActiveLocale,
              { kind: "html", value: next }
            )
          )
        }
        onChangeMarkdown={(next) =>
          updateDraft((current) =>
            applyStudioBodyPatch(
              current,
              editingVariantB,
              effectiveActiveLocale,
              { kind: "markdown", value: next }
            )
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
        onLocaleChange={(next) =>
          selectActiveLocale(
            resolveStudioNextLocale(next, draftRef.current.defaultLocale)
          )
        }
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
        replyToComment={editorComments.replyToComment}
        resolveComment={editorComments.resolveComment}
        saveState={saveState}
        sendTest={
          resolveSyncedEditorKey(connections.length, saveState.kind)
            ? handleCheckModeSendTest
            : undefined
        }
      />

      <CampaignStudioOverlays
        billing={billingQuery.data}
        connectionName={connectionName}
        connections={connections}
        deleteDialog={deleteDialog}
        domains={domains}
        draft={draft}
        feedbackCapable={feedbackCapable}
        formatSwitchDialog={formatSwitchDialog}
        guard={guard}
        hasExistingContent={hasExistingContent}
        lists={lists}
        moreButtonRef={moreButtonRef}
        onApplyFormatSwitch={(target) => {
          void applyFormatSwitch(target);
        }}
        onApplyPickedTemplate={handleApplyPickedTemplate}
        onChangeDraft={updateDraft}
        onOpenReviewChange={setReviewOpen}
        onOpenSettingsChange={setSettingsOpen}
        onRefused={handleRefused}
        onResetPendingFormat={() => setPendingFormatSwitch(null)}
        onSeedVisualHtmlB={(html) => {
          visualHtmlBRef.current = html;
          setVisualHtmlB(html);
        }}
        onSelectLocale={selectActiveLocale}
        organization={organization}
        pendingFormatSwitch={pendingFormatSwitch}
        publicPagesOrigin={instanceStatus.data?.publicPagesOrigin}
        recipientCount={recipientCount}
        refusal={refusal}
        reviewButtonRef={reviewButtonRef}
        reviewOpen={reviewOpen}
        reviewScheduleButtonRef={reviewScheduleButtonRef}
        reviewSendButtonRef={reviewSendButtonRef}
        savedCampaign={savedCampaign}
        savingReview={savingReview}
        scheduleDialog={scheduleDialog}
        segments={segments}
        sendDialog={sendDialog}
        settingsButtonRef={settingsButtonRef}
        settingsOpen={settingsOpen}
        templatePickerDialog={templatePickerDialog}
        testDialog={testDialog}
        trackingDomainRequired={trackingDomainRequired}
        validationErrors={validationErrors}
        visualHtml={visualHtml}
      />
      <ProofingCommentsDrawer
        canManage={canManageProofing}
        onOpenChange={setCommentsOpen}
        open={commentsOpen}
        organizationId={organization.id}
        status={proofingStatusQuery.data}
        target={proofingTarget}
        triggerRef={commentsButtonRef}
      />

      <ShareProofingDialog
        canManage={canManageProofing}
        finalFocus={shareButtonRef}
        key={shareDialog.key}
        mode="proofing"
        onExited={shareDialog.handleExited}
        onOpenChange={shareDialog.handleOpenChange}
        open={shareDialog.open}
        organizationId={organization.id}
        target={proofingTarget}
      />

      <TemplateLanguagesSheet
        activeLocale={effectiveActiveLocale}
        addDisabled={draft.abEnabled}
        addDisabledReason={localeAddDisabledReason(draft.abEnabled)}
        defaultLocale={draft.defaultLocale}
        entries={localeTabEntries}
        localeVariants={draft.localeVariants}
        onAddLocale={handleAddStudioLocale}
        onOpenChange={setLanguagesOpen}
        onRemoveLocale={handleRemoveStudioLocale}
        onSelectLocale={selectActiveLocale}
        onSetDefaultLocale={handleSetDefaultStudioLocale}
        open={languagesOpen}
        triggerRef={languagesButtonRef}
      />
    </div>
  );
};
