import { Banner, Button, Input } from "@cloudflare/kumo";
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
} from "react";

import { matchApiError } from "../api-errors.ts";
import { EmailPreview } from "../campaigns/email-preview.tsx";
import { XIcon } from "../icons/icons.tsx";
import { BusyButton } from "../layout/busy-button.tsx";
import { PatchLoader } from "../layout/empty-state.tsx";
import {
  SplitBrowserDialog,
  useScrollDownCue,
} from "../layout/split-browser-dialog.tsx";
import type { StartersSearchParam } from "./template-search.ts";
import { useCreateTemplate } from "./templates-api.ts";

const SEGMENT_GROUP =
  "hidden h-[34px] shrink-0 items-center rounded-lg border border-kumo-line bg-kumo-recessed p-px sm:inline-flex";

const segmentClass = (active: boolean) =>
  `mq-press inline-flex h-7.5 cursor-pointer items-center justify-center rounded-md px-2.5 text-xs font-medium whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-kumo-focus disabled:cursor-not-allowed disabled:opacity-50 ${
    active
      ? "bg-kumo-base text-kumo-strong shadow-xs"
      : "text-kumo-subtle hover:text-kumo-strong"
  }`;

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

const filterStarterGroups = (query: string) => {
  const needle = query.trim().toLowerCase();

  if (needle === "") {
    return STARTER_GROUPS;
  }

  const matched: StarterGroup[] = [];

  for (const group of STARTER_GROUPS) {
    if (group.category.label.toLowerCase().includes(needle)) {
      matched.push(group);
      continue;
    }

    const items = group.items.filter(
      (item) =>
        item.name.toLowerCase().includes(needle) ||
        item.description.toLowerCase().includes(needle)
    );

    if (items.length > 0) {
      matched.push({ category: group.category, items });
    }
  }

  return matched;
};

const StarterRail = ({
  busy,
  groups,
  initialFocusRef,
  onClearFilter,
  onFilterChange,
  onSelect,
  query,
  selectedId,
}: {
  readonly busy: boolean;
  readonly groups: readonly StarterGroup[];
  readonly initialFocusRef: React.RefObject<HTMLButtonElement | null>;
  readonly onClearFilter: () => void;
  readonly onFilterChange: (value: string) => void;
  readonly onSelect: (id: string) => void;
  readonly query: string;
  readonly selectedId: string;
}) => {
  const navRef = useRef<HTMLElement>(null);
  const filterInputRef = useRef<HTMLInputElement>(null);
  const buttonRefs = useRef(new Map<string, HTMLButtonElement>());
  const { canScrollDown, handleScroll } = useScrollDownCue(navRef);

  const visibleItems = useMemo(
    () => groups.flatMap((group) => group.items),
    [groups]
  );

  const handleClearAndFocus = () => {
    onClearFilter();
    filterInputRef.current?.focus();
  };

  const handleFilterKeyDown = (
    event: React.KeyboardEvent<HTMLInputElement>
  ) => {
    if (event.key === "Escape" && query !== "") {
      event.preventDefault();
      event.stopPropagation();
      onClearFilter();
    }
  };

  const handleKeyDown = (
    event: React.KeyboardEvent<HTMLButtonElement>,
    currentId: string
  ) => {
    const index = visibleItems.findIndex((item) => item.id === currentId);

    if (index === -1) {
      return;
    }

    let nextIndex = -1;

    if (event.key === "ArrowDown") {
      nextIndex = (index + 1) % visibleItems.length;
    } else if (event.key === "ArrowUp") {
      nextIndex = (index - 1 + visibleItems.length) % visibleItems.length;
    } else if (event.key === "Home") {
      nextIndex = 0;
    } else if (event.key === "End") {
      nextIndex = visibleItems.length - 1;
    } else {
      return;
    }

    event.preventDefault();
    const nextItem = visibleItems[nextIndex];

    if (nextItem === undefined) {
      return;
    }

    onSelect(nextItem.id);
    const nextButton = buttonRefs.current.get(nextItem.id);
    nextButton?.focus();
    nextButton?.scrollIntoView({ block: "nearest" });
  };

  return (
    <div className="relative flex min-h-0 flex-1 flex-col bg-kumo-base">
      <div className="shrink-0 px-3 pt-3 pb-1">
        <div className="relative">
          <Input
            aria-label="Filter starter templates"
            className="h-8 w-full pr-7 text-sm pointer-coarse:h-11 pointer-coarse:text-lg"
            disabled={busy}
            onChange={(event) => onFilterChange(event.target.value)}
            onKeyDown={handleFilterKeyDown}
            placeholder="Filter templates…"
            ref={filterInputRef}
            type="text"
            value={query}
          />
          {query === "" ? null : (
            <button
              aria-label="Clear filter"
              className="absolute top-1/2 right-1 flex size-6 -translate-y-1/2 cursor-pointer items-center justify-center rounded-md text-kumo-subtle hover:bg-kumo-tint hover:text-kumo-strong focus-visible:outline-2 focus-visible:outline-kumo-focus disabled:opacity-50"
              disabled={busy}
              onClick={handleClearAndFocus}
              type="button"
            >
              <XIcon aria-hidden="true" className="size-3.5" />
            </button>
          )}
        </div>
      </div>
      <nav
        aria-label="Starter templates"
        className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-3 pt-2.5 pb-4"
        onScroll={handleScroll}
        ref={navRef}
      >
        {groups.length === 0 ? (
          <div className="flex flex-col items-start gap-2 px-2 py-4">
            <p className="text-xs leading-relaxed text-kumo-subtle">
              No templates match “{query.trim()}”.
            </p>
            <Button
              disabled={busy}
              onClick={handleClearAndFocus}
              size="sm"
              type="button"
              variant="secondary"
            >
              Clear filter
            </Button>
          </div>
        ) : (
          groups.map((group) => (
            <div className="flex flex-col gap-1" key={group.category.id}>
              <p className="px-2 pb-0.5 text-xs font-medium text-kumo-subtle">
                {group.category.label}
              </p>
              <ul className="flex flex-col gap-0.5">
                {group.items.map((item) => {
                  const active = item.id === selectedId;

                  return (
                    <li key={item.id}>
                      <button
                        aria-current={active ? "true" : undefined}
                        className={`flex w-full cursor-pointer items-center rounded-md px-2 py-1.5 text-left text-sm focus-visible:outline-2 focus-visible:outline-kumo-focus disabled:cursor-not-allowed disabled:opacity-60 ${
                          active
                            ? "bg-kumo-tint font-medium text-kumo-strong ring-1 ring-kumo-line ring-inset"
                            : "text-kumo-default hover:bg-kumo-tint/60 hover:text-kumo-strong"
                        }`}
                        disabled={busy}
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
          ))
        )}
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
  disabled,
  onSelect,
  selectRef,
  selectedId,
}: {
  readonly disabled: boolean;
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
        className="h-9 w-full rounded-lg border border-kumo-line bg-kumo-control px-3 text-sm text-kumo-strong focus-visible:outline-2 focus-visible:outline-kumo-focus disabled:cursor-not-allowed disabled:opacity-60 max-sm:h-11 max-sm:text-lg pointer-coarse:h-11 pointer-coarse:text-lg"
        disabled={disabled}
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
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const { canScrollDown, handleScroll } = useScrollDownCue(scrollRef);

  const frameWidth =
    previewWidth === "phone" ? "max-w-[375px]" : "max-w-[600px]";

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div
        className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto bg-kumo-recessed p-4 sm:p-5"
        onScroll={handleScroll}
        ref={scrollRef}
      >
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
          <div className="mx-auto my-auto w-full max-w-md py-8">
            <Banner
              description={preview.message}
              role="alert"
              title="Preview couldn’t load"
              variant="error"
            >
              <Button
                className="mt-3 max-sm:h-11 pointer-coarse:h-11"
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
            className={`mx-auto w-full shrink-0 overflow-hidden rounded-lg border border-kumo-line bg-white ${frameWidth}`}
          >
            <EmailPreview bare fit html={preview.html} />
          </div>
        ) : null}
      </div>
      {canScrollDown ? (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute right-0 bottom-0 left-0 h-10 bg-gradient-to-t from-kumo-recessed to-transparent"
        />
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
 * a `256px` full-height category rail with instant filter beside one
 * full-scale sandboxed live preview; tablet and phone collapse the rail into
 * a grouped `<select>` picker. Previews hydrate sample merge-tag values while
 * saving preserves original `{{...}}` merge tags (only substituting
 * `company_name` with the org name).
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

  const [filterQuery, setFilterQuery] = useState("");
  const [wasOpen, setWasOpen] = useState(open);

  if (open !== wasOpen) {
    setWasOpen(open);

    if (open) {
      setSelectedId(initialStarterForParam(initialParam).id);
      setFilterQuery("");
    }
  }

  const [previewWidth, setPreviewWidth] = useState<PreviewWidth>("desktop");
  const [preparing, setPreparing] = useState(false);
  const [prepareError, setPrepareError] = useState<string | null>(null);
  const railFocusRef = useRef<HTMLButtonElement | null>(null);
  const selectFocusRef = useRef<HTMLSelectElement | null>(null);

  const selected = useMemo(
    () =>
      FLAT_STARTERS.find((item) => item.id === selectedId) ??
      initialStarterForParam(initialParam),
    [initialParam, selectedId]
  );

  const filteredGroups = useMemo(
    () => filterStarterGroups(filterQuery),
    [filterQuery]
  );

  const filteredCount = useMemo(
    () => filteredGroups.reduce((sum, group) => sum + group.items.length, 0),
    [filteredGroups]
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
  const canUse = preview.state.kind === "ready" && !busy;
  const previewFailed = preview.state.kind === "error";

  const widthToggle = (
    <fieldset className={SEGMENT_GROUP}>
      <legend className="sr-only">Preview width</legend>
      <button
        aria-pressed={previewWidth === "desktop"}
        className={segmentClass(previewWidth === "desktop")}
        disabled={previewFailed}
        onClick={() => setPreviewWidth("desktop")}
        type="button"
      >
        Desktop
      </button>
      <button
        aria-pressed={previewWidth === "phone"}
        className={segmentClass(previewWidth === "phone")}
        disabled={previewFailed}
        onClick={() => setPreviewWidth("phone")}
        type="button"
      >
        Phone
      </button>
    </fieldset>
  );

  const previewBody = (
    <StarterPreviewBody
      createError={actionError}
      key={selected.id}
      onRetry={handleRetryPreview}
      preview={preview.state}
      previewWidth={previewWidth}
      selected={selected}
    />
  );

  const titleDetail =
    filterQuery.trim() === ""
      ? FLAT_STARTERS.length
      : `${filteredCount}/${FLAT_STARTERS.length}`;

  const desktopFooterLeft = previewFailed ? null : (
    <p className="truncate text-xs text-kumo-subtle">
      Copies into {organization.name}. Editable in the visual editor.
    </p>
  );

  return (
    <SplitBrowserDialog
      busy={busy}
      closeLabel="Close starter templates"
      compactPicker={
        <StarterPickerSelect
          disabled={busy}
          onSelect={handleSelect}
          selectRef={selectFocusRef}
          selectedId={selected.id}
        />
      }
      compactTitleDetail={FLAT_STARTERS.length}
      description="Pick a layout to copy into your organization and customize in the visual editor."
      desktopBody={previewBody}
      desktopFooterAction={
        <BusyButton
          aria-disabled={!canUse || undefined}
          busy={busy}
          busyLabel="Creating template…"
          className="aria-disabled:cursor-not-allowed aria-disabled:opacity-50 pointer-coarse:h-11"
          onClick={() => {
            void handleUseTemplate();
          }}
          variant="primary"
        >
          Use this template
        </BusyButton>
      }
      desktopFooterLeft={desktopFooterLeft}
      finalFocus={finalFocus}
      initialFocusCompact={selectFocusRef}
      initialFocusDesktop={railFocusRef}
      onExited={onExited}
      onOpenChange={onOpenChange}
      open={open}
      paneDescription={selected.description}
      paneHeaderActions={widthToggle}
      paneTitle={selected.name}
      phoneBody={
        <>
          <div className="shrink-0 border-b border-kumo-hairline bg-kumo-base px-4 py-2.5">
            <h3 className="truncate font-display text-sm font-semibold text-kumo-strong">
              {selected.name}
            </h3>
            <p className="truncate text-xs text-kumo-subtle">
              {selected.description}
            </p>
          </div>
          {previewBody}
        </>
      }
      phoneDescription={`Copies into ${organization.name} to customize.`}
      phoneFooterAction={
        <BusyButton
          aria-disabled={!canUse || undefined}
          busy={busy}
          busyLabel="Creating template…"
          className="aria-disabled:cursor-not-allowed aria-disabled:opacity-50 max-sm:h-11 max-sm:w-full max-sm:justify-center max-sm:text-base pointer-coarse:h-11"
          onClick={() => {
            void handleUseTemplate();
          }}
          variant="primary"
        >
          Use this template
        </BusyButton>
      }
      railContent={
        <StarterRail
          busy={busy}
          groups={filteredGroups}
          initialFocusRef={railFocusRef}
          onClearFilter={() => setFilterQuery("")}
          onFilterChange={setFilterQuery}
          onSelect={handleSelect}
          query={filterQuery}
          selectedId={selected.id}
        />
      }
      title="Starter templates"
      titleDetail={titleDetail}
    />
  );
};
