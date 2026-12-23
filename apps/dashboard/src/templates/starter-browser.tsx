import { Banner, Button } from "@cloudflare/kumo";
import { Dialog } from "@cloudflare/kumo/primitives/dialog";
import { Drawer } from "@cloudflare/kumo/primitives/drawer";
import type {
  CategoryInfo,
  StarterEmailCategory,
  StarterEmailMeta,
  TemplateStarterEmail,
} from "@mailquilt/templates";
import {
  STARTER_EMAIL_CATALOG,
  STARTER_EMAIL_CATEGORIES,
} from "@mailquilt/templates/catalog";
import { postalAddressLine, TemplateDocument } from "@repo/domain";
import type { Organization, Template, TemplateDraft } from "@repo/domain";
import { Schema } from "effect";
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

import { matchApiError } from "../api-errors.ts";
import { EmailPreview } from "../campaigns/email-preview.tsx";
import { XIcon } from "../icons/icons.tsx";
import { BusyButton } from "../layout/busy-button.tsx";
import { PatchLoader } from "../layout/empty-state.tsx";
import type { StartersSearchParam } from "./template-search.ts";
import { useCreateTemplate } from "./templates-api.ts";

const DESKTOP = "(min-width: 640px)";
const WIDE_DESKTOP = "(min-width: 1024px)";

const subscribeToMedia = (queryString: string, onChange: () => void) => {
  const query = window.matchMedia(queryString);
  query.addEventListener("change", onChange);

  return () => query.removeEventListener("change", onChange);
};

const subscribeToDesktop = (onChange: () => void) =>
  subscribeToMedia(DESKTOP, onChange);

const subscribeToWideDesktop = (onChange: () => void) =>
  subscribeToMedia(WIDE_DESKTOP, onChange);

const isDesktopNow = () => window.matchMedia(DESKTOP).matches;
const isWideDesktopNow = () => window.matchMedia(WIDE_DESKTOP).matches;

const isFalseWhilePrerendering = () => false;

const DISMISSALS_HELD_WHILE_BUSY = new Set([
  "close-press",
  "close-watcher",
  "escape-key",
  "outside-press",
  "swipe",
  "trigger-press",
]);

const SHEET_MOTION = "mq-sheet-motion";

const SEGMENT_GROUP =
  "hidden shrink-0 items-center rounded-lg border border-kumo-line bg-kumo-recessed p-0.5 sm:inline-flex";

const segmentClass = (active: boolean) =>
  `mq-press inline-flex h-7 cursor-pointer items-center justify-center rounded-md px-2.5 text-xs font-medium whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-kumo-focus ${
    active
      ? "bg-kumo-base text-kumo-strong shadow-xs"
      : "text-kumo-subtle hover:text-kumo-strong"
  }`;

const isReachableFocusTarget = (
  target: HTMLElement | null
): target is HTMLElement =>
  target !== null &&
  target.isConnected &&
  target.closest("[inert]") === null &&
  !target.matches(":disabled");

const resolveFinalFocus = (target: HTMLElement | null) =>
  isReachableFocusTarget(target)
    ? target
    : document.querySelector<HTMLElement>("#main");

interface StarterGroup {
  readonly category: CategoryInfo<StarterEmailCategory>;
  readonly items: readonly StarterEmailMeta[];
}

const STARTER_GROUPS: readonly StarterGroup[] = STARTER_EMAIL_CATEGORIES.map(
  (category) => ({
    category,
    items: STARTER_EMAIL_CATALOG.filter(
      (item) => item.category === category.id
    ),
  })
).filter((group) => group.items.length > 0);

const FLAT_STARTERS: readonly StarterEmailMeta[] = STARTER_GROUPS.flatMap(
  (group) => group.items
);

const decodeTemplateDocument = Schema.decodeUnknownSync(TemplateDocument);

/** Picks the starter opened first for the `/templates?starters=...` search parameter. */
export const initialStarterForParam = (startersParam?: StartersSearchParam) => {
  if (startersParam === "transactional") {
    const transactional = FLAT_STARTERS.find(
      (item) => item.stream === "transactional"
    );

    if (transactional !== undefined) {
      return transactional;
    }
  }

  const [first] = FLAT_STARTERS;

  if (first === undefined) {
    throw new Error("No starter templates are available.");
  }

  return first;
};

type MergeTagSampleMap = Readonly<Record<string, string>>;

interface LoadedStarterRuntime {
  readonly applyBrand: (
    starter: TemplateStarterEmail,
    brand: { readonly values: MergeTagSampleMap }
  ) => TemplateStarterEmail;
  readonly mergeTagSamples: MergeTagSampleMap;
  readonly renderEmail: (
    document: TemplateStarterEmail["email"],
    options?: {
      readonly sampleValues?: MergeTagSampleMap | undefined;
    }
  ) => Promise<string>;
  readonly renderText: (document: TemplateStarterEmail["email"]) => string;
  readonly startersById: ReadonlyMap<string, TemplateStarterEmail>;
}

let cachedRuntimePromise: Promise<LoadedStarterRuntime> | undefined;

const fetchStarterRuntime = async () => {
  const [templates, renderer] = await Promise.all([
    import("@mailquilt/templates"),
    import("@mailquilt/renderer"),
  ]);

  const mergeTagSamples = Object.fromEntries(
    templates.TEMPLATE_MERGE_TAGS.map((tag) => [tag.name, tag.sample])
  );

  const startersById = new Map<string, TemplateStarterEmail>();

  for (const starter of templates.STARTER_EMAILS) {
    startersById.set(starter.id, starter);
  }

  return {
    applyBrand: templates.applyBrand,
    mergeTagSamples,
    renderEmail: renderer.renderEmail,
    renderText: renderer.renderText,
    startersById,
  } satisfies LoadedStarterRuntime;
};

const loadStarterRuntime = async () => {
  cachedRuntimePromise ??= fetchStarterRuntime();

  try {
    return await cachedRuntimePromise;
  } catch (error) {
    cachedRuntimePromise = undefined;
    throw error;
  }
};

/**
 * Builds sample preview values so starter previews never display raw `{{...}}`
 * placeholders, substituting the active Organization's name and postal address
 * when available.
 */
export const buildStarterPreviewSamples = (
  baseSamples: MergeTagSampleMap,
  organization: Pick<Organization, "name" | "postalAddress">
) => {
  if (organization.postalAddress === null) {
    return {
      ...baseSamples,
      company_name: organization.name,
    };
  }

  return {
    ...baseSamples,
    company_address: postalAddressLine(
      organization.name,
      organization.postalAddress
    ),
    company_name: organization.name,
  };
};

const applyStarterOrganization = (
  starter: TemplateStarterEmail,
  organization: Pick<Organization, "name">,
  applyBrandFn: LoadedStarterRuntime["applyBrand"]
) => applyBrandFn(starter, { values: { company_name: organization.name } });

/**
 * Builds a Format `v7` visual `TemplateDraft` from a starter email, applying
 * only the Organization's name while preserving all other `{{...}}` merge tags
 * in `document`, `subject`, `html`, and `text`.
 */
export const buildStarterTemplateDraft = async ({
  applyBrandFn,
  organization,
  renderEmailFn,
  renderTextFn,
  starter,
}: {
  readonly applyBrandFn: LoadedStarterRuntime["applyBrand"];
  readonly organization: Pick<Organization, "name">;
  readonly renderEmailFn: LoadedStarterRuntime["renderEmail"];
  readonly renderTextFn: LoadedStarterRuntime["renderText"];
  readonly starter: TemplateStarterEmail;
}) => {
  const branded = applyStarterOrganization(starter, organization, applyBrandFn);
  const html = await renderEmailFn(branded.email);
  const text = renderTextFn(branded.email);
  const document = decodeTemplateDocument(branded.email);

  return {
    document,
    format: "visual",
    html,
    name: starter.name,
    subject: branded.subject,
    text,
  } satisfies typeof TemplateDraft.Type;
};

const createErrorMessage = (error: Error | null) => {
  if (error === null) {
    return null;
  }

  return matchApiError(error, {
    fallback:
      "Mailquilt couldn’t create this template. Check your connection, then try again.",
    overrides: {
      BillingAccountReadOnly:
        "This organization is read-only. Ask an owner or admin to check billing.",
      InvalidTemplateContent:
        "This starter template couldn’t be validated. Try another starter or start blank.",
      RateLimited: "Too many requests right now. Wait a moment and try again.",
    },
  });
};

type PreviewWidth = "desktop" | "phone";

type PreviewResult =
  | {
      readonly key: string;
      readonly kind: "error";
      readonly message: string;
    }
  | {
      readonly html: string;
      readonly key: string;
      readonly kind: "ready";
      readonly runtime: LoadedStarterRuntime;
      readonly starter: TemplateStarterEmail;
    };

type PreviewState =
  | { readonly kind: "error"; readonly message: string }
  | { readonly kind: "loading" }
  | {
      readonly html: string;
      readonly kind: "ready";
      readonly runtime: LoadedStarterRuntime;
      readonly starter: TemplateStarterEmail;
    };

const useStarterPreview = (
  open: boolean,
  selectedId: string,
  organization: Organization
) => {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<PreviewResult | null>(null);
  const requestKey = `${selectedId}:${organization.id}:${organization.name}:${organization.postalAddress ?? ""}:${attempt}`;

  useEffect(() => {
    if (!open) {
      return;
    }

    let cancelled = false;

    const run = async () => {
      try {
        const runtime = await loadStarterRuntime();
        const starter = runtime.startersById.get(selectedId);

        if (starter === undefined) {
          if (!cancelled) {
            setResult({
              key: requestKey,
              kind: "error",
              message: "That starter template couldn’t be found.",
            });
          }

          return;
        }

        const branded = applyStarterOrganization(
          starter,
          organization,
          runtime.applyBrand
        );

        const sampleValues = buildStarterPreviewSamples(
          runtime.mergeTagSamples,
          organization
        );

        const html = await runtime.renderEmail(branded.email, { sampleValues });

        if (!cancelled) {
          setResult({ html, key: requestKey, kind: "ready", runtime, starter });
        }
      } catch {
        if (!cancelled) {
          setResult({
            key: requestKey,
            kind: "error",
            message:
              "Mailquilt couldn’t load the starter preview. Check your connection, then try again.",
          });
        }
      }
    };

    void run();

    return () => {
      cancelled = true;
    };
  }, [open, organization, requestKey, selectedId]);

  const state: PreviewState =
    result !== null && result.key === requestKey ? result : { kind: "loading" };

  const retry = useCallback(() => {
    setAttempt((current) => current + 1);
  }, []);

  return { retry, state };
};

const StarterRail = ({
  initialFocusRef,
  onSelect,
  selectedId,
}: {
  readonly initialFocusRef: React.RefObject<HTMLButtonElement | null>;
  readonly onSelect: (id: string) => void;
  readonly selectedId: string;
}) => {
  const navRef = useRef<HTMLElement>(null);
  const buttonRefs = useRef(new Map<string, HTMLButtonElement>());
  const [canScrollDown, setCanScrollDown] = useState(false);

  const updateScrollCue = useCallback(() => {
    const node = navRef.current;

    if (node === null) {
      return;
    }

    setCanScrollDown(
      node.scrollHeight - node.scrollTop - node.clientHeight > 4
    );
  }, []);

  useEffect(() => {
    const node = navRef.current;

    if (node === null) {
      return;
    }

    updateScrollCue();

    const observer = new ResizeObserver(updateScrollCue);
    observer.observe(node);

    return () => observer.disconnect();
  }, [updateScrollCue]);

  const handleKeyDown = (
    event: React.KeyboardEvent<HTMLButtonElement>,
    currentId: string
  ) => {
    const index = FLAT_STARTERS.findIndex((item) => item.id === currentId);

    if (index === -1) {
      return;
    }

    let nextIndex = -1;

    if (event.key === "ArrowDown") {
      nextIndex = (index + 1) % FLAT_STARTERS.length;
    } else if (event.key === "ArrowUp") {
      nextIndex = (index - 1 + FLAT_STARTERS.length) % FLAT_STARTERS.length;
    } else if (event.key === "Home") {
      nextIndex = 0;
    } else if (event.key === "End") {
      nextIndex = FLAT_STARTERS.length - 1;
    } else {
      return;
    }

    event.preventDefault();
    const nextItem = FLAT_STARTERS[nextIndex];

    if (nextItem === undefined) {
      return;
    }

    onSelect(nextItem.id);
    const nextButton = buttonRefs.current.get(nextItem.id);
    nextButton?.focus();
    nextButton?.scrollIntoView({ block: "nearest" });
  };

  return (
    <div className="relative flex min-h-0 w-[236px] shrink-0 flex-col border-r border-kumo-hairline bg-kumo-base">
      <nav
        aria-label="Starter templates"
        className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-3 py-4"
        onScroll={updateScrollCue}
        ref={navRef}
      >
        {STARTER_GROUPS.map((group) => (
          <div className="flex flex-col gap-1" key={group.category.id}>
            <p className="px-2 pb-1 text-xs font-medium text-kumo-subtle">
              {group.category.label}
            </p>
            <ul className="flex flex-col gap-0.5">
              {group.items.map((item) => {
                const active = item.id === selectedId;

                return (
                  <li key={item.id}>
                    <button
                      aria-current={active ? "true" : undefined}
                      className={`flex w-full cursor-pointer items-center rounded-md px-2 py-1.5 text-left text-sm focus-visible:outline-2 focus-visible:outline-kumo-focus ${
                        active
                          ? "bg-kumo-tint font-medium text-kumo-strong ring-1 ring-kumo-line ring-inset"
                          : "text-kumo-default hover:bg-kumo-tint/60 hover:text-kumo-strong"
                      }`}
                      onClick={() => onSelect(item.id)}
                      onKeyDown={(event) => handleKeyDown(event, item.id)}
                      ref={(element) => {
                        if (element === null) {
                          buttonRefs.current.delete(item.id);
                        } else {
                          buttonRefs.current.set(item.id, element);
                        }

                        if (active) {
                          initialFocusRef.current = element;
                        }
                      }}
                      type="button"
                    >
                      <span className="truncate">{item.name}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>
      {canScrollDown ? (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute right-0 bottom-0 left-0 h-10 bg-gradient-to-t from-kumo-base to-transparent"
        />
      ) : null}
    </div>
  );
};

const StarterPickerSelect = ({
  onSelect,
  selectRef,
  selectedId,
}: {
  readonly onSelect: (id: string) => void;
  readonly selectRef: React.RefObject<HTMLSelectElement | null>;
  readonly selectedId: string;
}) => {
  const selectId = useId();

  return (
    <div className="border-b border-kumo-hairline bg-kumo-base px-4 py-3">
      <label className="sr-only" htmlFor={selectId}>
        Choose a starter template
      </label>
      <select
        className="h-9 w-full rounded-lg border border-kumo-line bg-kumo-control px-3 text-sm text-kumo-strong focus-visible:outline-2 focus-visible:outline-kumo-focus max-sm:h-11 max-sm:text-lg pointer-coarse:h-11 pointer-coarse:text-lg"
        id={selectId}
        onChange={(event) => onSelect(event.currentTarget.value)}
        ref={selectRef}
        value={selectedId}
      >
        {STARTER_GROUPS.map((group) => (
          <optgroup key={group.category.id} label={group.category.label}>
            {group.items.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
              </option>
            ))}
          </optgroup>
        ))}
      </select>
    </div>
  );
};

const StarterPreviewBody = ({
  createError,
  onRetry,
  preview,
  previewWidth,
  selected,
}: {
  readonly createError: string | null;
  readonly onRetry: () => void;
  readonly preview: PreviewState;
  readonly previewWidth: PreviewWidth;
  readonly selected: StarterEmailMeta;
}) => {
  const frameWidth =
    previewWidth === "phone" ? "max-w-[375px]" : "max-w-[600px]";

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto bg-kumo-recessed p-4 sm:p-6">
      {createError === null ? null : (
        <Banner role="alert" title={createError} variant="error" />
      )}
      {preview.kind === "loading" ? (
        <div
          aria-live="polite"
          className="flex min-h-72 flex-1 flex-col items-center justify-center gap-3 text-sm text-kumo-subtle"
        >
          <PatchLoader />
          <span>Rendering {selected.name}…</span>
        </div>
      ) : null}
      {preview.kind === "error" ? (
        <div className="mx-auto w-full max-w-md py-12">
          <Banner
            description={preview.message}
            role="alert"
            title="Preview couldn’t load"
            variant="error"
          >
            <Button
              className="mt-3 max-sm:h-11"
              onClick={onRetry}
              variant="secondary"
            >
              Try again
            </Button>
          </Banner>
        </div>
      ) : null}
      {preview.kind === "ready" ? (
        <div
          className={`mx-auto w-full overflow-hidden rounded-lg border border-kumo-line bg-white ${frameWidth}`}
        >
          <EmailPreview bare fit html={preview.html} />
        </div>
      ) : null}
    </div>
  );
};

interface StarterBrowserDialogProps {
  readonly finalFocus: React.RefObject<HTMLElement | null>;
  readonly initialParam?: StartersSearchParam;
  readonly onCreated: (template: Template) => void;
  readonly onExited?: () => void;
  readonly onOpenChange: (open: boolean) => void;
  readonly open: boolean;
  readonly organization: Organization;
}

/**
 * Split-pane starter template browser (`@mailquilt/templates`). Desktop shows
 * a `236px` fixed-width category rail beside one full-scale sandboxed live
 * preview; tablet and phone collapse the rail into a grouped `<select>` picker.
 * Previews hydrate sample merge-tag values while saving preserves original
 * `{{...}}` merge tags (only substituting `company_name` with the org name).
 */
export const StarterBrowserDialog = ({
  finalFocus,
  initialParam,
  onCreated,
  onExited,
  onOpenChange,
  open,
  organization,
}: StarterBrowserDialogProps) => {
  const createTemplate = useCreateTemplate(organization.id);

  const [selectedId, setSelectedId] = useState(
    () => initialStarterForParam(initialParam).id
  );

  const [wasOpen, setWasOpen] = useState(open);

  if (open !== wasOpen) {
    setWasOpen(open);

    if (open) {
      setSelectedId(initialStarterForParam(initialParam).id);
    }
  }

  const [previewWidth, setPreviewWidth] = useState<PreviewWidth>("desktop");
  const [preparing, setPreparing] = useState(false);
  const [prepareError, setPrepareError] = useState<string | null>(null);
  const railFocusRef = useRef<HTMLButtonElement | null>(null);
  const selectFocusRef = useRef<HTMLSelectElement | null>(null);

  const isDesktopWidth = useSyncExternalStore(
    subscribeToDesktop,
    isDesktopNow,
    isFalseWhilePrerendering
  );

  const isWideDesktop = useSyncExternalStore(
    subscribeToWideDesktop,
    isWideDesktopNow,
    isFalseWhilePrerendering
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

  const selected = useMemo(
    () =>
      FLAT_STARTERS.find((item) => item.id === selectedId) ??
      initialStarterForParam(initialParam),
    [initialParam, selectedId]
  );

  const preview = useStarterPreview(open, selected.id, organization);
  const busy = preparing || createTemplate.isPending;

  const handleSelect = (id: string) => {
    if (busy) {
      return;
    }

    setPrepareError(null);

    if (createTemplate.isError) {
      createTemplate.reset();
    }

    setSelectedId(id);
  };

  const handleRetryPreview = () => {
    preview.retry();
  };

  const handleUseTemplate = async () => {
    if (busy || preview.state.kind !== "ready") {
      return;
    }

    setPrepareError(null);
    setPreparing(true);

    let draft: typeof TemplateDraft.Type;

    try {
      draft = await buildStarterTemplateDraft({
        applyBrandFn: preview.state.runtime.applyBrand,
        organization,
        renderEmailFn: preview.state.runtime.renderEmail,
        renderTextFn: preview.state.runtime.renderText,
        starter: preview.state.starter,
      });
    } catch (error) {
      setPreparing(false);
      setPrepareError(
        createErrorMessage(error instanceof Error ? error : null)
      );

      return;
    }

    try {
      const created = await createTemplate.mutateAsync(draft);
      setPreparing(false);
      onCreated(created);
    } catch {
      setPreparing(false);
    }
  };

  const actionError = createErrorMessage(createTemplate.error) ?? prepareError;

  const previewHeader = (
    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-kumo-hairline bg-kumo-base px-4 py-3 sm:px-5">
      <div className="min-w-0 flex-1">
        <h3 className="truncate font-display text-base font-semibold text-kumo-strong">
          {selected.name}
        </h3>
        <p className="truncate text-xs text-kumo-subtle">
          {selected.description}
        </p>
      </div>
      <fieldset className={SEGMENT_GROUP}>
        <legend className="sr-only">Preview width</legend>
        <button
          aria-pressed={previewWidth === "desktop"}
          className={segmentClass(previewWidth === "desktop")}
          onClick={() => setPreviewWidth("desktop")}
          type="button"
        >
          Desktop
        </button>
        <button
          aria-pressed={previewWidth === "phone"}
          className={segmentClass(previewWidth === "phone")}
          onClick={() => setPreviewWidth("phone")}
          type="button"
        >
          Phone
        </button>
      </fieldset>
    </div>
  );

  const handleOpenChange = (
    nextOpen: boolean,
    details: { readonly cancel: () => void; readonly reason: string }
  ) => {
    if (!nextOpen && busy && DISMISSALS_HELD_WHILE_BUSY.has(details.reason)) {
      details.cancel();

      return;
    }

    onOpenChange(nextOpen);
  };

  const canUse = preview.state.kind === "ready" && !busy;

  if (isDesktop) {
    return (
      <Dialog.Root
        onOpenChange={handleOpenChange}
        onOpenChangeComplete={(isOpen) => {
          if (isOpen) {
            if (isWideDesktop) {
              railFocusRef.current?.focus();
            } else {
              selectFocusRef.current?.focus();
            }

            return;
          }

          const target = resolveFinalFocus(finalFocus.current);
          target?.focus({ preventScroll: true });
          finishClosing();
        }}
        open={open}
      >
        <Dialog.Portal>
          <Dialog.Backdrop className="fixed inset-0 z-60 bg-(--mq-scrim) transition-opacity duration-150 data-[ending-style]:opacity-0 data-[starting-style]:opacity-0" />
          <div className="fixed inset-0 z-61 flex items-center justify-center p-4 lg:p-6">
            <Dialog.Popup className="flex h-[min(86vh,780px)] w-full max-w-[1040px] flex-col overflow-hidden rounded-2xl border border-kumo-line bg-kumo-base shadow-sheet transition duration-150 outline-none data-[ending-style]:scale-[0.98] data-[ending-style]:opacity-0 data-[starting-style]:scale-[0.98] data-[starting-style]:opacity-0">
              <div className="flex items-start justify-between gap-4 border-b border-kumo-hairline px-5 py-4">
                <div className="min-w-0">
                  <Dialog.Title className="font-display text-display-sm font-semibold text-kumo-strong">
                    Starter templates
                  </Dialog.Title>
                  <Dialog.Description className="mt-0.5 text-sm text-kumo-subtle">
                    Pick a layout to copy into your organization and customize
                    in the visual editor.
                  </Dialog.Description>
                </div>
                <Dialog.Close
                  aria-label="Close starter templates"
                  className="mq-press flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-lg text-kumo-subtle hover:bg-kumo-tint hover:text-kumo-strong focus-visible:outline-2 focus-visible:outline-kumo-focus disabled:opacity-50"
                  disabled={busy}
                >
                  <XIcon aria-hidden="true" className="size-4" />
                </Dialog.Close>
              </div>
              <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
                {isWideDesktop ? (
                  <StarterRail
                    initialFocusRef={railFocusRef}
                    onSelect={handleSelect}
                    selectedId={selected.id}
                  />
                ) : null}
                <div className="flex min-h-0 min-w-0 flex-1 flex-col">
                  {isWideDesktop ? null : (
                    <StarterPickerSelect
                      onSelect={handleSelect}
                      selectRef={selectFocusRef}
                      selectedId={selected.id}
                    />
                  )}
                  {previewHeader}
                  <StarterPreviewBody
                    createError={actionError}
                    onRetry={handleRetryPreview}
                    preview={preview.state}
                    previewWidth={previewWidth}
                    selected={selected}
                  />
                </div>
              </div>
              <div className="flex items-center justify-between gap-3 border-t border-kumo-hairline bg-kumo-base px-5 py-3.5">
                <Dialog.Close
                  disabled={busy}
                  render={<Button variant="secondary" />}
                >
                  Cancel
                </Dialog.Close>
                <BusyButton
                  aria-disabled={!canUse || undefined}
                  busy={busy}
                  busyLabel="Creating template…"
                  className="aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
                  onClick={() => {
                    void handleUseTemplate();
                  }}
                  variant="primary"
                >
                  Use this template
                </BusyButton>
              </div>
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
        <Drawer.Viewport
          className="fixed inset-0 z-61 flex items-end"
          data-base-ui-swipe-ignore={busy ? "" : undefined}
        >
          <Drawer.Popup
            className={`mq-sheet-popup flex h-[calc(100svh-1.5rem)] w-full [transform:translate3d(0,var(--drawer-swipe-movement-y,0px),0)] flex-col overflow-hidden rounded-t-2xl bg-kumo-base shadow-sheet outline-none data-[ending-style]:[transform:translate3d(0,100%,0)] data-[starting-style]:[transform:translate3d(0,100%,0)] ${SHEET_MOTION}`}
            finalFocus={() => resolveFinalFocus(finalFocus.current)}
          >
            {busy ? null : (
              <span
                aria-hidden="true"
                className="mx-auto mt-2 block h-1 w-9 shrink-0 rounded-full bg-kumo-line"
              />
            )}
            <div className="border-b border-kumo-hairline px-4 pt-3 pb-3">
              <Drawer.Title className="font-display text-display-sm font-semibold text-kumo-strong">
                Starter templates
              </Drawer.Title>
              <Drawer.Description className="mt-0.5 text-sm text-kumo-subtle">
                Pick a layout to copy into your organization and customize.
              </Drawer.Description>
            </div>
            <StarterPickerSelect
              onSelect={handleSelect}
              selectRef={selectFocusRef}
              selectedId={selected.id}
            />
            {previewHeader}
            <StarterPreviewBody
              createError={actionError}
              onRetry={handleRetryPreview}
              preview={preview.state}
              previewWidth={previewWidth}
              selected={selected}
            />
            <div className="flex flex-col gap-2 border-t border-kumo-hairline bg-kumo-base px-4 pt-3 pb-sheet-bottom">
              <BusyButton
                aria-disabled={!canUse || undefined}
                busy={busy}
                busyLabel="Creating template…"
                className="aria-disabled:cursor-not-allowed aria-disabled:opacity-50 max-sm:h-11 max-sm:w-full max-sm:justify-center max-sm:text-base"
                onClick={() => {
                  void handleUseTemplate();
                }}
                variant="primary"
              >
                Use this template
              </BusyButton>
              <Drawer.Close
                disabled={busy}
                render={
                  <Button
                    className="max-sm:h-11 max-sm:w-full max-sm:justify-center max-sm:text-base"
                    variant="secondary"
                  />
                }
              >
                Cancel
              </Drawer.Close>
            </div>
          </Drawer.Popup>
        </Drawer.Viewport>
      </Drawer.Portal>
    </Drawer.Root>
  );
};
