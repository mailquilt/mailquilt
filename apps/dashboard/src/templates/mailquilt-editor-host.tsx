import {
  applySyncedRowUpdate,
  DOCUMENT_VERSION,
  isBlocksDocument,
} from "@mailquilt/core";
import type { Row } from "@mailquilt/core";
import type {
  AvailableLocale,
  BlocksDocument,
  CheckRule,
  CommentAuthor,
  CommentThread,
  CreateCommentInput,
  DeleteCommentInput,
  EditorAiClient,
  MailquiltChangeEvent,
  MailquiltChrome,
  MailquiltEditor,
  MailquiltErrorEvent,
  MailquiltPreset,
  MailquiltStrings,
  MailquiltViewChangeEvent,
  MediaLibraryProvider,
  ReplyCommentInput,
  ResolveCommentInput,
  SavedRow,
  StarterEmail,
  SyncedRowChangeDetail,
} from "@mailquilt/editor";
import "@mailquilt/editor/react";
import type { LinkChecker } from "@mailquilt/renderer";
import type { BrandTokens } from "@mailquilt/templates";
import {
  ContentBlockIdSchema,
  ContentBlockInput,
  ContentBlockRow,
  hasRole,
  resolveBrandKitStyles,
} from "@repo/domain";
import type {
  ContentBlock,
  ContentBlockId,
  Organization,
  SyncContentBlockResult,
} from "@repo/domain";
import { useQuery } from "@tanstack/react-query";
import { deepEqual } from "@tanstack/react-router";
import { Option, Predicate, Result, Schema } from "effect";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

import { matchApiError } from "../api-errors.ts";
import { callApi } from "../api.ts";
import { useDialog } from "../layout/action-dialog.tsx";
import { LoadFailed, PatchLoader } from "../layout/empty-state.tsx";
import { useConfirmationToast } from "../layout/toast.tsx";
import { useAiWritingIntegration } from "../organizations/ai-writing-api.ts";
import { buildEditorPersonas, deriveBrandCheckOptions } from "./brand-email.ts";
import {
  checkOrganizationLinks,
  useContentBlocks,
  useCreateContentBlock,
} from "./content-blocks-api.ts";
import {
  isEditorElementDefined,
  loadMailquiltEditor,
} from "./mailquilt-editor.ts";
import type { MergeTagOption } from "./merge-tag-insert.tsx";
import { SyncedBlockConfirmDialog } from "./synced-block-confirm-dialog.tsx";
import type { PendingSyncedBlockUpdate } from "./synced-block-confirm-dialog.tsx";
import { listEditorImages, uploadEditorImage } from "./templates-api.ts";

const decodeContentBlockId = Schema.decodeUnknownOption(ContentBlockIdSchema);
const decodeContentBlockInput = Schema.decodeUnknownResult(ContentBlockInput);
const decodeContentBlockRow = Schema.decodeUnknownOption(ContentBlockRow);

const readMode = () => {
  if (typeof document === "undefined") {
    return "light" as const;
  }

  return document.documentElement.dataset.mode === "dark"
    ? ("dark" as const)
    : ("light" as const);
};

const subscribeToMode = (onChange: () => void) => {
  const observer =
    typeof document === "undefined" ? null : new MutationObserver(onChange);

  if (observer !== null) {
    observer.observe(document.documentElement, {
      attributeFilter: ["data-mode"],
      attributes: true,
    });
  }

  return () => observer?.disconnect();
};

/** Observes the dashboard's active light/dark color mode (`data-mode`). */
export const useResolvedEditorMode = () =>
  useSyncExternalStore(subscribeToMode, readMode, () => "light" as const);

const brandKitToTokens = (
  organization: Pick<Organization, "brandKit" | "name">
) => {
  const styles = resolveBrandKitStyles(organization.brandKit);

  return {
    accentColor: styles.accentColor,
    canvasBackgroundColor: styles.backgroundColor,
    darkSurfaceColor: styles.primaryColor,
    fontFamily: styles.fontStack,
    textColor: styles.textColor,
    values: { company_name: organization.name },
  } satisfies BrandTokens;
};

/** Caches a dynamic loader promise and clears the cache if it rejects so retries recover. */
export const createRetryableModuleLoader = <T,>(
  loadModule: () => Promise<T>
) => {
  let cached: Promise<T> | undefined;

  const load = async () => {
    try {
      return await loadModule();
    } catch (error) {
      cached = undefined;

      throw error;
    }
  };

  return () => {
    cached ??= load();

    return cached;
  };
};

const loadTemplatesPackage = createRetryableModuleLoader(
  () => import("@mailquilt/templates")
);

const loadAiPackage = createRetryableModuleLoader(
  () => import("@mailquilt/ai")
);

const AI_COMPLETION_TIMEOUT_MS = 35_000;

const EffectAiErrorBody = Schema.fromJsonString(
  Schema.Struct({
    _tag: Schema.optionalKey(Schema.String),
    detail: Schema.optionalKey(Schema.String),
  })
);

const decodeEffectAiErrorBody = Schema.decodeUnknownOption(EffectAiErrorBody);

const formatAiEndpointErrorMessage = (
  tag: string | undefined,
  detail: string | undefined
) => {
  if (tag === "RateLimited") {
    return "Too many AI requests. Wait a moment and try again.";
  }

  if (tag === "BillingAccountReadOnly") {
    return "This organization is currently read-only due to billing status.";
  }

  if (tag === "SignInRequired") {
    return "Sign in again to use the AI writing assistant.";
  }

  if (detail !== undefined && detail.trim() !== "") {
    return detail.trim();
  }

  if (tag === "AiWritingNotConfigured") {
    return "AI writing assistant is not enabled for this organization.";
  }

  return null;
};

const fetchAiCompletionImpl = async (
  input: Parameters<typeof globalThis.fetch>[0],
  init?: Parameters<typeof globalThis.fetch>[1]
) => {
  const response = await globalThis.fetch(input, init);

  if (response.ok) {
    return response;
  }

  const rawText = await response.text();
  const decoded = decodeEffectAiErrorBody(rawText);

  if (Option.isSome(decoded)) {
    const message = formatAiEndpointErrorMessage(
      decoded.value._tag,
      decoded.value.detail
    );

    if (message !== null) {
      return Response.json(
        { message },
        {
          status: response.status,
          statusText: response.statusText,
        }
      );
    }
  }

  return new Response(rawText, {
    headers: response.headers,
    status: response.status,
    statusText: response.statusText,
  });
};

const fetchAiCompletion: typeof globalThis.fetch = Object.assign(
  fetchAiCompletionImpl,
  { preconnect: globalThis.fetch.preconnect }
);

const useEditorAiClient = (
  organizationId: Organization["id"],
  enabled: boolean
) => {
  const [client, setClient] = useState<EditorAiClient | undefined>(undefined);

  useEffect(() => {
    if (!enabled) {
      return;
    }

    let cancelled = false;

    const load = async () => {
      try {
        const { createAiClient, createFetchAiAdapter } = await loadAiPackage();

        if (cancelled) {
          return;
        }

        const adapter = createFetchAiAdapter(
          `/api/organizations/${encodeURIComponent(organizationId)}/ai/complete`,
          {
            credentials: "same-origin",
            fetch: fetchAiCompletion,
            timeoutMs: AI_COMPLETION_TIMEOUT_MS,
          }
        );

        setClient(createAiClient(adapter));
      } catch {
        if (!cancelled) {
          setClient(undefined);
        }
      }
    };

    void load();

    return () => {
      cancelled = true;
    };
  }, [enabled, organizationId]);

  return enabled ? client : undefined;
};

/**
 * Dynamically loads `@mailquilt/templates` and builds a Brand Kit–styled
 * welcome starter draft for `/campaigns/new?starter=1` without inflating the
 * main dashboard bundle.
 */
export const loadBrandedWelcomeStarter = async (
  organization: Pick<Organization, "brandKit" | "name">
) => {
  const mod = await loadTemplatesPackage();

  const starter =
    mod.STARTER_EMAILS.find((item) => item.id === "welcome-email") ??
    mod.STARTER_EMAILS[0];

  if (starter === undefined) {
    return null;
  }

  return {
    document: mod.applyBrandToDocument(
      starter.email,
      brandKitToTokens(organization)
    ),
    subject: `Welcome to ${organization.name}`,
  };
};

const useBrandedStarterEmails = (
  organization: Pick<Organization, "brandKit" | "name">,
  enabled: boolean
) => {
  const [starters, setStarters] = useState<readonly StarterEmail[] | undefined>(
    undefined
  );

  const tokens = useMemo(() => brandKitToTokens(organization), [organization]);

  useEffect(() => {
    if (!enabled) {
      return;
    }

    let cancelled = false;

    const load = async () => {
      try {
        const mod = await loadTemplatesPackage();

        if (cancelled) {
          return;
        }

        const branded = mod.STARTER_EMAILS.map((starter) => ({
          description: starter.description,
          email: mod.applyBrandToDocument(starter.email, tokens),
          name: starter.name,
        })) satisfies readonly StarterEmail[];

        setStarters(branded);
      } catch {
        if (!cancelled) {
          setStarters(undefined);
        }
      }
    };

    void load();

    return () => {
      cancelled = true;
    };
  }, [enabled, tokens]);

  return enabled ? starters : undefined;
};

const stripSyncedIdentityForNewRow = (row: typeof ContentBlockRow.Type) => {
  const rawProps = row.props;

  if (!Predicate.isObject(rawProps)) {
    return row;
  }

  const entries = Object.entries(rawProps).filter(
    ([key]) => key !== "syncedRowId" && key !== "syncedRowName"
  );

  return {
    ...row,
    props: Object.fromEntries(entries),
  };
};

const projectSavedRows = (
  blocks: readonly ContentBlock[] | undefined,
  synced: boolean
) => {
  if (blocks === undefined) {
    return;
  }

  const rows: SavedRow[] = [];

  for (const block of blocks) {
    if (block.kind !== "visual_row" || block.row === null) {
      continue;
    }

    if (!synced) {
      rows.push({
        name: block.name,
        row: stripSyncedIdentityForNewRow(block.row),
        version: block.rowDocumentVersion ?? DOCUMENT_VERSION,
      });
      continue;
    }

    const existingProps =
      "props" in block.row && Predicate.isObject(block.row.props)
        ? block.row.props
        : {};

    rows.push({
      name: block.name,
      row: {
        ...block.row,
        props: {
          ...existingProps,
          syncedRowId: block.id,
          syncedRowName: block.name,
        },
      },
      version: block.rowDocumentVersion ?? DOCUMENT_VERSION,
    });
  }

  return rows satisfies readonly SavedRow[];
};

const saveRowErrorMessage = (error: Error) =>
  matchApiError(error, {
    fallback: "Couldn’t save this row. Check your connection and try again.",
    overrides: {
      BillingAccountReadOnly:
        "This billing account is in read-only mode. Reactivate your plan to save reusable rows.",
      ContentBlockLimitReached:
        "This organization already has 100 saved blocks. Delete an unused block first.",
      InvalidTemplateContent:
        "This row couldn’t be saved. Keep it under 64 KB with valid email blocks.",
    },
  });

const applyLocalSyncedRowUpdate = (
  currentDoc: BlocksDocument,
  blockId: ContentBlockId,
  sourceRow: Row,
  nextSyncedRowId: ContentBlockId,
  nextSyncedRowName: string
) => {
  const stampedRow: Row = {
    ...sourceRow,
    props: {
      ...sourceRow.props,
      syncedRowId: nextSyncedRowId,
      syncedRowName: nextSyncedRowName,
    },
  };

  let changed = false;

  const nextRows = currentDoc.rows.map((row) => {
    if (row.id === sourceRow.id && row.props.syncedRowId === blockId) {
      if (deepEqual(row, stampedRow)) {
        return row;
      }

      changed = true;

      return structuredClone(stampedRow);
    }

    if (row.props.syncedRowId === blockId) {
      changed = true;

      const updatedOther = applySyncedRowUpdate(
        { ...currentDoc, rows: [row] },
        blockId,
        stampedRow
      );

      return updatedOther.rows[0] ?? row;
    }

    return row;
  });

  if (!changed) {
    return { changed: false, document: currentDoc };
  }

  return {
    changed: true,
    document: { ...currentDoc, rows: nextRows },
  };
};

const canManageEditorLocks = (
  lockingEnabled: boolean | undefined,
  role: Organization["role"]
) => lockingEnabled !== false && hasRole(role, "admin");

const isAiWritingActive = (
  status:
    | { readonly configured: boolean; readonly enabled: boolean }
    | undefined
) => status?.configured === true && status.enabled;

const syncedBlockToastTitle = (result: SyncContentBlockResult) => {
  const totalUpdated =
    result.updatedCampaigns.length + result.updatedTemplates.length;

  if (totalUpdated > 0) {
    const noun = totalUpdated === 1 ? "draft" : "drafts";

    return `Updated “${result.block.name}” across ${totalUpdated} ${noun}`;
  }

  return `Updated “${result.block.name}”`;
};

/**
 * Shared React host seam around `<mailquilt-editor>`: lazily loads the custom
 * element, attaches `mq-change`/`mq-error` listeners before assigning `value`,
 * wires Organization media library & image uploads, Liquid merge tags, theme,
 * `preset`, optional Brand Kit–styled `starterEmails`, Living Brand Kit
 * guardrails (`brand`, `hideEmailStyle`), Synced Visual Blocks (`savedRows`,
 * `saveRow`, `updateSyncedRow` + confirmation dialog), and Check Mode
 * (`personas`, `compatibility`, SSRF-safe server `checkLinks`, and optional
 * `sendTest`).
 */
export const MailquiltEditorHost = ({
  availableLocales,
  checkRules,
  chrome = "docked",
  className = "mq-editor-host block min-h-[600px] w-full flex-1",
  comments,
  createComment,
  currentUser,
  deleteComment,
  documentValue,
  editorRef,
  hideTopBar,
  imageUploadsEnabled = false,
  includeStarterEmails = false,
  instanceLoading = false,
  loadingMinHeightClass = "min-h-[600px]",
  locale,
  lockingEnabled,
  media: mediaProp,
  mergeTags,
  mode: modeProp,
  onChangeDocument,
  onClearError,
  onError,
  onLocaleChange,
  onMountMeasure,
  onSyncedBlockApplied,
  organization,
  preset,
  presets,
  replyToComment,
  resolveComment,
  sendTest,
  strings,
  subject,
  uploadImage: uploadImageProp,
}: {
  readonly availableLocales?: readonly AvailableLocale[] | undefined;
  readonly checkRules?: readonly CheckRule[] | undefined;
  readonly chrome?: MailquiltChrome | undefined;
  readonly className?: string | undefined;
  readonly comments?: readonly CommentThread[] | undefined;
  readonly createComment?:
    | ((input: CreateCommentInput) => Promise<void> | void)
    | undefined;
  readonly currentUser?: CommentAuthor | undefined;
  readonly deleteComment?:
    | ((input: DeleteCommentInput) => Promise<void> | void)
    | undefined;
  readonly documentValue: BlocksDocument;
  readonly editorRef: React.RefObject<MailquiltEditor | null>;
  readonly hideTopBar?: boolean | undefined;
  readonly imageUploadsEnabled?: boolean | undefined;
  readonly includeStarterEmails?: boolean | undefined;
  readonly instanceLoading?: boolean | undefined;
  readonly loadingMinHeightClass?: string | undefined;
  readonly locale?: string | undefined;
  readonly lockingEnabled?: boolean | undefined;
  readonly media?: MediaLibraryProvider | undefined;
  readonly mergeTags: readonly MergeTagOption[];
  readonly mode?: "light" | "dark" | undefined;
  readonly onChangeDocument: (doc: BlocksDocument) => void;
  readonly onClearError: () => void;
  readonly onError: (reason: string) => void;
  readonly onLocaleChange?: ((locale: string | undefined) => void) | undefined;
  readonly onMountMeasure?: (() => void) | undefined;
  readonly onSyncedBlockApplied?:
    | ((result: SyncContentBlockResult) => void)
    | undefined;
  readonly organization: Pick<
    Organization,
    "brandKit" | "id" | "name" | "role"
  >;
  readonly preset?: MailquiltPreset | undefined;
  readonly presets?: readonly MailquiltPreset[] | undefined;
  readonly replyToComment?:
    | ((input: ReplyCommentInput) => Promise<void> | void)
    | undefined;
  readonly resolveComment?:
    | ((input: ResolveCommentInput) => Promise<void> | void)
    | undefined;
  readonly sendTest?:
    | ((email: {
        html: string;
        subject: string | undefined;
        text: string;
      }) => Promise<void>)
    | undefined;
  readonly strings?: MailquiltStrings | undefined;
  readonly subject: string;
  readonly uploadImage?:
    | ((
        file: File,
        options: { readonly signal: AbortSignal }
      ) => Promise<{ readonly url: string }>)
    | undefined;
}) => {
  const detectedMode = useResolvedEditorMode();
  const mode = modeProp ?? detectedMode;
  const [loaded, setLoaded] = useState(isEditorElementDefined);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [mounted, setMounted] = useState(false);
  const localRef = useRef<MailquiltEditor | null>(null);
  const onChangeRef = useRef(onChangeDocument);
  const onErrorRef = useRef(onError);
  const onLocaleChangeRef = useRef(onLocaleChange);
  const onMountMeasureRef = useRef(onMountMeasure);
  const documentValueRef = useRef(documentValue);
  const syncDialog = useDialog();

  const [pendingSync, setPendingSync] =
    useState<PendingSyncedBlockUpdate | null>(null);

  const toasts = useConfirmationToast();

  const starterEmails = useBrandedStarterEmails(
    organization,
    includeStarterEmails
  );

  const blocksQuery = useContentBlocks(organization.id);
  const createBlock = useCreateContentBlock(organization.id);
  const aiStatusQuery = useAiWritingIntegration(organization.id);

  const aiEnabled = isAiWritingActive(aiStatusQuery.data);

  const editorAi = useEditorAiClient(organization.id, aiEnabled);

  const contactsQuery = useQuery({
    queryFn: ({ signal }) =>
      callApi(
        (client) =>
          client.contacts.list({
            params: { organizationId: organization.id },
            query: {},
          }),
        signal
      ),
    queryKey: [
      "organizations",
      organization.id,
      "audience",
      "contacts",
      "editor-personas",
    ],
    retry: false,
    staleTime: 60_000,
  });

  const syncedRowsEnabled = onSyncedBlockApplied !== undefined;

  const savedRows = useMemo(
    () => projectSavedRows(blocksQuery.data, syncedRowsEnabled),
    [blocksQuery.data, syncedRowsEnabled]
  );

  const brandCheckOptions = useMemo(
    () => deriveBrandCheckOptions(organization.brandKit),
    [organization.brandKit]
  );

  const hideEmailStyle =
    organization.brandKit?.lockEmailStyleForMembers === true &&
    !hasRole(organization.role, "admin");

  const personas = useMemo(
    () => buildEditorPersonas(contactsQuery.data?.contacts, mergeTags),
    [contactsQuery.data?.contacts, mergeTags]
  );

  const checkLinks = useMemo<LinkChecker>(
    () => (urls, context) =>
      checkOrganizationLinks(
        organization.id,
        urls,
        context.signal instanceof AbortSignal ? context.signal : undefined
      ),
    [organization.id]
  );

  const saveRow = useCallback(
    async (savedRow: SavedRow) => {
      const initialDecoded = decodeContentBlockRow(savedRow.row);

      if (Option.isNone(initialDecoded)) {
        throw new Error(
          "This row couldn’t be saved. Keep it under 64 KB with valid email blocks."
        );
      }

      const cleaned = stripSyncedIdentityForNewRow(initialDecoded.value);
      const decodedRow = decodeContentBlockRow(cleaned);

      if (Option.isNone(decodedRow)) {
        throw new Error(
          "This row couldn’t be saved. Keep it under 64 KB with valid email blocks."
        );
      }

      const parsedInput = decodeContentBlockInput({
        category: "custom",
        content: JSON.stringify(decodedRow.value),
        format: "visual",
        kind: "visual_row",
        name: savedRow.name,
        row: decodedRow.value,
        rowDocumentVersion:
          Number.isInteger(savedRow.version) && savedRow.version >= 1
            ? savedRow.version
            : DOCUMENT_VERSION,
      });

      if (Result.isFailure(parsedInput)) {
        throw new Error(
          parsedInput.failure.message.split("\n")[0] ??
            "This row couldn’t be saved. Keep it under 64 KB with valid email blocks."
        );
      }

      try {
        const created = await createBlock.mutateAsync(parsedInput.success);

        toasts.add({ title: `Saved “${created.name}” to Saved Rows` });
      } catch (error) {
        const normalized =
          error instanceof Error ? error : new Error(String(error));

        throw new Error(saveRowErrorMessage(normalized), { cause: error });
      }
    },
    [createBlock, toasts]
  );

  const updateSyncedRow = useCallback(
    (detail: SyncedRowChangeDetail) => {
      if (!syncedRowsEnabled) {
        return;
      }

      const parsedId = decodeContentBlockId(detail.syncedRowId);

      if (Option.isNone(parsedId)) {
        return;
      }

      const matched = blocksQuery.data?.find(
        (block) => block.id === parsedId.value
      );

      const blockName =
        matched?.name ?? detail.row.props.syncedRowName ?? "Saved block";

      setPendingSync({
        blockId: parsedId.value,
        blockName,
        row: detail.row,
      });
      syncDialog.setOpen(true);
    },
    [blocksQuery.data, syncDialog, syncedRowsEnabled]
  );

  const media = useMemo<MediaLibraryProvider>(
    () =>
      mediaProp ?? {
        list: (query) => listEditorImages(organization.id, query),
      },
    [mediaProp, organization.id]
  );

  const uploadImage = useMemo(() => {
    if (uploadImageProp !== undefined) {
      return uploadImageProp;
    }

    if (!imageUploadsEnabled) {
      return;
    }

    return (file: File, options: { readonly signal: AbortSignal }) =>
      uploadEditorImage(organization.id, file, options);
  }, [imageUploadsEnabled, organization.id, uploadImageProp]);

  useEffect(() => {
    onChangeRef.current = onChangeDocument;
  }, [onChangeDocument]);

  useEffect(() => {
    onErrorRef.current = onError;
    onLocaleChangeRef.current = onLocaleChange;
  }, [onError, onLocaleChange]);

  useEffect(() => {
    onMountMeasureRef.current = onMountMeasure;
  }, [onMountMeasure]);

  useEffect(() => {
    documentValueRef.current = documentValue;
  }, [documentValue]);

  useEffect(() => {
    if (loaded || loadError !== null) {
      return;
    }

    let cancelled = false;

    const load = async () => {
      try {
        await loadMailquiltEditor();

        if (!cancelled) {
          setLoaded(true);
        }
      } catch (error) {
        if (cancelled) {
          return;
        }

        const reason = error instanceof Error ? error.message : String(error);
        const message = `The visual editor couldn’t load: ${reason}`;
        setLoadError(message);
        onErrorRef.current(message);
      }
    };

    void load();

    return () => {
      cancelled = true;
    };
  }, [loadError, loaded]);

  const setEditorNode = useCallback(
    (node: MailquiltEditor | null) => {
      localRef.current = node;
      editorRef.current = node;
      setMounted(node !== null);
    },
    [editorRef]
  );

  // WARNING: attach mq-error before assigning value so initial load refusals are never missed.
  useLayoutEffect(() => {
    const node = localRef.current;

    if (!mounted || node === null) {
      return;
    }

    const handleChange = (event: MailquiltChangeEvent) => {
      if (isBlocksDocument(event.detail.document)) {
        onChangeRef.current(event.detail.document);
      }
    };

    const handleError = (event: MailquiltErrorEvent) => {
      onErrorRef.current(event.detail.reason);
    };

    const handleViewChange = (event: MailquiltViewChangeEvent) => {
      onLocaleChangeRef.current?.(event.detail.locale);
    };

    node.addEventListener("mq-change", handleChange);
    node.addEventListener("mq-error", handleError);
    node.addEventListener("mq-view-change", handleViewChange);

    return () => {
      node.removeEventListener("mq-change", handleChange);
      node.removeEventListener("mq-error", handleError);
      node.removeEventListener("mq-view-change", handleViewChange);
    };
  }, [mounted]);

  useLayoutEffect(() => {
    const node = localRef.current;

    if (mounted && node !== null) {
      node.value = documentValue;
    }
  }, [documentValue, mounted]);

  useLayoutEffect(() => {
    const node = localRef.current;

    if (mounted && node !== null && Predicate.isFunction(node.setLocale)) {
      node.setLocale(locale);
    }
  }, [locale, mounted]);

  useEffect(() => {
    if (mounted) {
      onMountMeasureRef.current?.();
    }
  }, [mounted]);

  if (loadError !== null) {
    return (
      <div
        className={`flex ${loadingMinHeightClass} flex-1 items-center justify-center px-5 py-4`}
      >
        <LoadFailed
          description={loadError}
          onRetry={() => {
            onClearError();
            setLoadError(null);
          }}
          retrying={false}
          title="The visual editor didn’t load"
        />
      </div>
    );
  }

  if (!loaded || instanceLoading) {
    return (
      <output
        aria-label="Loading visual editor"
        className={`flex ${loadingMinHeightClass} flex-1 flex-col items-center justify-center gap-2 px-5 py-4`}
      >
        <PatchLoader />
        <span className="text-sm text-kumo-subtle">Loading visual editor…</span>
      </output>
    );
  }

  const canManageLocks = canManageEditorLocks(
    lockingEnabled,
    organization.role
  );

  return (
    <>
      <mailquilt-editor
        ai={editorAi}
        availableLocales={availableLocales}
        brand={brandCheckOptions}
        canLock={canManageLocks}
        canUnlock={canManageLocks}
        checkLinks={checkLinks}
        checkRules={checkRules}
        chrome={chrome}
        className={`${className} outline-none`}
        comments={comments}
        compatibility
        createComment={createComment}
        currentUser={currentUser}
        deleteComment={deleteComment}
        hideEmailStyle={hideEmailStyle}
        hideTopBar={hideTopBar}
        media={media}
        mergeTagSyntax="liquid"
        mergeTags={mergeTags}
        personas={personas}
        preset={preset}
        presets={presets}
        ref={setEditorNode}
        replyToComment={replyToComment}
        resolveComment={resolveComment}
        saveRow={saveRow}
        savedRows={savedRows}
        sendTest={sendTest}
        sender={organization.name}
        starterEmails={starterEmails}
        strings={strings}
        subject={subject === "" ? undefined : subject}
        tabIndex={-1}
        theme={mode}
        updateSyncedRow={syncedRowsEnabled ? updateSyncedRow : undefined}
        uploadImage={uploadImage}
      />

      {syncedRowsEnabled ? (
        <SyncedBlockConfirmDialog
          dialogKey={syncDialog.key}
          finalFocus={localRef}
          onCompleted={(result) => {
            if (pendingSync !== null) {
              const currentDoc = documentValueRef.current;

              const updatedLocal = applyLocalSyncedRowUpdate(
                currentDoc,
                pendingSync.blockId,
                pendingSync.row,
                result.block.id,
                result.block.name
              );

              if (updatedLocal.changed) {
                onChangeRef.current(updatedLocal.document);
              }
            }

            onSyncedBlockApplied(result);
            toasts.add({ title: syncedBlockToastTitle(result) });
          }}
          onExited={() => {
            setPendingSync(null);
            syncDialog.handleExited();
          }}
          onOpenChange={syncDialog.handleOpenChange}
          open={syncDialog.open}
          organizationId={organization.id}
          pending={pendingSync}
        />
      ) : null}
    </>
  );
};
