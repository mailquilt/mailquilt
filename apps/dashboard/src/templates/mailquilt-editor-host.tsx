import { isBlocksDocument } from "@mailquilt/core";
import type {
  BlocksDocument,
  CheckRule,
  MailquiltChangeEvent,
  MailquiltChrome,
  MailquiltEditor,
  MailquiltErrorEvent,
  MailquiltPreset,
  MailquiltStrings,
  MediaLibraryProvider,
  StarterEmail,
} from "@mailquilt/editor";
import "@mailquilt/editor/react";
import type { BrandTokens } from "@mailquilt/templates";
import { resolveBrandKitStyles } from "@repo/domain";
import type { Organization } from "@repo/domain";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

import { LoadFailed, PatchLoader } from "../layout/empty-state.tsx";
import {
  isEditorElementDefined,
  loadMailquiltEditor,
} from "./mailquilt-editor.ts";
import type { MergeTagOption } from "./merge-tag-insert.tsx";
import { listEditorImages, uploadEditorImage } from "./templates-api.ts";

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

let cachedBrandedStarterModule:
  | Promise<typeof import("@mailquilt/templates")>
  | undefined;

const loadTemplatesPackage = () => {
  cachedBrandedStarterModule ??= import("@mailquilt/templates");

  return cachedBrandedStarterModule;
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

/**
 * Shared React host seam around `<mailquilt-editor>`: lazily loads the custom
 * element, attaches `mq-change`/`mq-error` listeners before assigning `value`,
 * wires Organization media library & image uploads, Liquid merge tags, theme,
 * `preset`, and optional Brand Kit–styled `starterEmails`.
 */
export const MailquiltEditorHost = ({
  checkRules,
  chrome = "docked",
  className = "mq-editor-host block min-h-[600px] w-full flex-1",
  documentValue,
  editorRef,
  imageUploadsEnabled = false,
  includeStarterEmails = false,
  instanceLoading = false,
  loadingMinHeightClass = "min-h-[600px]",
  media: mediaProp,
  mergeTags,
  mode: modeProp,
  onChangeDocument,
  onClearError,
  onError,
  onMountMeasure,
  organization,
  preset,
  presets,
  strings,
  subject,
  uploadImage: uploadImageProp,
}: {
  readonly checkRules?: readonly CheckRule[] | undefined;
  readonly chrome?: MailquiltChrome | undefined;
  readonly className?: string | undefined;
  readonly documentValue: BlocksDocument;
  readonly editorRef: React.RefObject<MailquiltEditor | null>;
  readonly imageUploadsEnabled?: boolean | undefined;
  readonly includeStarterEmails?: boolean | undefined;
  readonly instanceLoading?: boolean | undefined;
  readonly loadingMinHeightClass?: string | undefined;
  readonly media?: MediaLibraryProvider | undefined;
  readonly mergeTags: readonly MergeTagOption[];
  readonly mode?: "light" | "dark" | undefined;
  readonly onChangeDocument: (doc: BlocksDocument) => void;
  readonly onClearError: () => void;
  readonly onError: (reason: string) => void;
  readonly onMountMeasure?: (() => void) | undefined;
  readonly organization: Pick<Organization, "brandKit" | "id" | "name">;
  readonly preset?: MailquiltPreset | undefined;
  readonly presets?: readonly MailquiltPreset[] | undefined;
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
  const onMountMeasureRef = useRef(onMountMeasure);

  const starterEmails = useBrandedStarterEmails(
    organization,
    includeStarterEmails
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
  }, [onError]);

  useEffect(() => {
    onMountMeasureRef.current = onMountMeasure;
  }, [onMountMeasure]);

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

    node.addEventListener("mq-change", handleChange);
    node.addEventListener("mq-error", handleError);

    return () => {
      node.removeEventListener("mq-change", handleChange);
      node.removeEventListener("mq-error", handleError);
    };
  }, [mounted]);

  useLayoutEffect(() => {
    const node = localRef.current;

    if (mounted && node !== null) {
      node.value = documentValue;
    }
  }, [documentValue, mounted]);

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

  return (
    <mailquilt-editor
      checkRules={checkRules}
      chrome={chrome}
      className={className}
      media={media}
      mergeTagSyntax="liquid"
      mergeTags={mergeTags}
      preset={preset}
      presets={presets}
      ref={setEditorNode}
      sender={organization.name}
      starterEmails={starterEmails}
      strings={strings}
      subject={subject === "" ? undefined : subject}
      theme={mode}
      uploadImage={uploadImage}
    />
  );
};
