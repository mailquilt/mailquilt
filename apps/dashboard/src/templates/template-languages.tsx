import { Button } from "@cloudflare/kumo";
import { Drawer } from "@cloudflare/kumo/primitives/drawer";
import { isRtlLanguage, resolveDocumentLocale } from "@mailquilt/core";
import type {
  Block,
  BlockTranslationOverride,
  TranslationVariant,
} from "@mailquilt/core";
import type { AvailableLocale, BlocksDocument } from "@mailquilt/editor";
import {
  CampaignSubject,
  MAX_LOCALE_VARIANTS,
  RECIPIENT_LOCALE_INFO,
} from "@repo/domain";
import type { RecipientLocale, TemplateFormat } from "@repo/domain";
import { Result, Schema } from "effect";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

import { QuiltStatusBlock, SquareChip } from "../brand/quilt-block.tsx";
import { shouldBlockDrawerDismiss } from "../campaigns/campaign-studio-settings-drawer.tsx";
import {
  BdiLocaleName,
  buildLocalePickerOptions,
  LocaleCodeChips,
  parseRecipientLocaleOption,
} from "../i18n/locale-ui.tsx";
import type { LocaleTabEntry } from "../i18n/locale-ui.tsx";
import { CheckIcon, PlusIcon, TrashIcon, XIcon } from "../icons/icons.tsx";
import {
  DESKTOP,
  isDesktopNow,
  isReachableFocusTarget,
} from "../layout/dialog-helpers.ts";
import { SearchablePicker } from "../layout/searchable-picker.tsx";

const SHEET_MOTION = "mq-sheet-motion";
const decodeCampaignSubject = Schema.decodeUnknownResult(CampaignSubject);

const subscribeToDesktop = (onChange: () => void) => {
  const query = window.matchMedia(DESKTOP);
  query.addEventListener("change", onChange);

  return () => query.removeEventListener("change", onChange);
};

const isFalseWhilePrerendering = () => false;

const resolveFinalFocus = (target: HTMLElement | null) =>
  isReachableFocusTarget(target)
    ? target
    : document.querySelector<HTMLElement>("#main");

/** Editable draft state for one non-default Template locale variant. */
export interface DraftTemplateLocaleVariant {
  readonly html: string;
  readonly locale: RecipientLocale;
  readonly markdown: string;
  readonly mjml: string;
  readonly preheader: string;
  readonly subject: string;
  readonly text: string;
}

/** Minimal Template draft shape required for locale state transitions. */
export interface TemplateLocaleDraftFields {
  readonly defaultLocale: RecipientLocale;
  readonly documentValue: BlocksDocument;
  readonly format: TemplateFormat;
  readonly htmlSource: string;
  readonly localeVariants: readonly DraftTemplateLocaleVariant[];
  readonly markdownSource: string;
  readonly mjmlSource: string;
  readonly subject: string;
}

const extractBlockTranslationOverride = (block: Block) => {
  switch (block.type) {
    case "text":
    case "heading": {
      return {
        content: structuredClone(block.props.content),
      } satisfies BlockTranslationOverride;
    }

    case "button": {
      const override: BlockTranslationOverride = {
        label: block.props.label,
      };

      if (block.props.href !== undefined) {
        override.href = block.props.href;
      }

      return override;
    }

    case "image": {
      if (block.props.decorative === true) {
        return;
      }

      const override: BlockTranslationOverride = {};

      if (block.props.alt !== undefined) {
        override.alt = block.props.alt;
      }

      if (block.props.href !== undefined) {
        override.href = block.props.href;
      }

      return Object.keys(override).length > 0 ? override : undefined;
    }

    case "video": {
      const override: BlockTranslationOverride = {};

      if (block.props.alt !== undefined) {
        override.alt = block.props.alt;
      }

      if (block.props.label !== undefined) {
        override.label = block.props.label;
      }

      return Object.keys(override).length > 0 ? override : undefined;
    }

    case "table": {
      return {
        rows: structuredClone(block.props.rows),
      } satisfies BlockTranslationOverride;
    }

    default: {
      break;
    }
  }
};

const extractPreviousDocumentVariant = (
  document: BlocksDocument,
  previousDefault: RecipientLocale
) => {
  const previousBlocks: Record<string, BlockTranslationOverride> = {};

  for (const row of document.rows) {
    for (const column of row.columns) {
      for (const block of column.blocks) {
        const override = extractBlockTranslationOverride(block);

        if (override !== undefined) {
          previousBlocks[block.id] = override;
        }
      }
    }
  }

  const previousVariant: TranslationVariant = {
    direction:
      document.settings.direction ??
      (isRtlLanguage(previousDefault) ? "rtl" : "ltr"),
  };

  if (Object.keys(previousBlocks).length > 0) {
    previousVariant.blocks = previousBlocks;
  }

  if (document.settings.plainText !== undefined) {
    previousVariant.plainText = document.settings.plainText;
  }

  if (document.settings.preheader !== undefined) {
    previousVariant.preheader = document.settings.preheader;
  }

  return previousVariant;
};

const resolveRebasedDirection = (
  document: BlocksDocument,
  nextDefault: RecipientLocale,
  targetDirection: TranslationVariant["direction"]
) => {
  if (targetDirection !== undefined) {
    return targetDirection;
  }

  if (isRtlLanguage(nextDefault)) {
    return "rtl";
  }

  if (document.settings.direction === "rtl") {
    return "ltr";
  }

  return document.settings.direction;
};

const rebaseVisualDocumentDefaultLocale = (
  document: BlocksDocument,
  previousDefault: RecipientLocale,
  nextDefault: RecipientLocale
) => {
  const previousVariant = extractPreviousDocumentVariant(
    document,
    previousDefault
  );

  const nextTargetTranslation = document.translations?.[nextDefault];
  const rebased = structuredClone(resolveDocumentLocale(document, nextDefault));
  rebased.settings.language = nextDefault;

  const nextDirection = resolveRebasedDirection(
    document,
    nextDefault,
    nextTargetTranslation?.direction
  );

  if (nextDirection === undefined) {
    delete rebased.settings.direction;
  } else {
    rebased.settings.direction = nextDirection;
  }

  if (nextTargetTranslation?.preheader === undefined) {
    delete rebased.settings.preheader;
  }

  if (nextTargetTranslation?.plainText === undefined) {
    delete rebased.settings.plainText;
  }

  const nextTranslations: Record<string, TranslationVariant> = {};

  if (document.translations !== undefined) {
    for (const [localeKey, variant] of Object.entries(document.translations)) {
      if (localeKey !== nextDefault) {
        nextTranslations[localeKey] = structuredClone(variant);
      }
    }
  }

  nextTranslations[previousDefault] = previousVariant;
  rebased.translations = nextTranslations;

  return rebased;
};

const updateVisualDocumentSoleDefaultLocale = (
  document: BlocksDocument,
  nextDefault: RecipientLocale
) => {
  const cloned = structuredClone(document);
  cloned.settings.language = nextDefault;

  const nextDirection = resolveRebasedDirection(
    document,
    nextDefault,
    undefined
  );

  if (nextDirection === undefined) {
    delete cloned.settings.direction;
  } else {
    cloned.settings.direction = nextDirection;
  }

  return cloned;
};

const pruneVisualDocumentLocale = (
  document: BlocksDocument,
  locale: RecipientLocale
) => {
  if (
    document.translations === undefined ||
    !(locale in document.translations)
  ) {
    return document;
  }

  const cloned = structuredClone(document);
  const nextTranslations: Record<string, TranslationVariant> = {};

  for (const [localeKey, variant] of Object.entries(document.translations)) {
    if (localeKey !== locale) {
      nextTranslations[localeKey] = structuredClone(variant);
    }
  }

  if (Object.keys(nextTranslations).length === 0) {
    delete cloned.translations;
  } else {
    cloned.translations = nextTranslations;
  }

  return cloned;
};

/** Adds a non-default locale variant to a Template draft when under the variant cap. */
export const addTemplateLocaleVariantDraft = <
  T extends TemplateLocaleDraftFields,
>(
  current: T,
  locale: RecipientLocale
) => {
  if (
    locale === current.defaultLocale ||
    current.localeVariants.some((variant) => variant.locale === locale) ||
    current.localeVariants.length >= MAX_LOCALE_VARIANTS
  ) {
    return current;
  }

  return {
    ...current,
    localeVariants: [
      ...current.localeVariants,
      {
        html: current.format === "html" ? current.htmlSource : "",
        locale,
        markdown: current.format === "markdown" ? current.markdownSource : "",
        mjml: current.format === "mjml" ? current.mjmlSource : "",
        preheader: "",
        subject: "",
        text: "",
      },
    ],
  };
};

/**
 * Removes a non-default locale variant from a Template draft, also pruning
 * `documentValue.translations[locale]` on visual templates.
 */
export const removeTemplateLocaleVariantDraft = <
  T extends TemplateLocaleDraftFields,
>(
  current: T,
  locale: RecipientLocale
) => {
  if (locale === current.defaultLocale) {
    return current;
  }

  const hasVariant = current.localeVariants.some(
    (variant) => variant.locale === locale
  );

  if (!hasVariant) {
    return current;
  }

  const nextDocument =
    current.format === "visual"
      ? pruneVisualDocumentLocale(current.documentValue, locale)
      : current.documentValue;

  return {
    ...current,
    documentValue: nextDocument,
    localeVariants: current.localeVariants.filter(
      (variant) => variant.locale !== locale
    ),
  };
};

/**
 * Changes the Template draft's `defaultLocale`, promoting an existing variant
 * (and rebasing visual `documentValue.translations`) or updating the sole
 * default locale when no matching variant exists.
 */
export const setTemplateDefaultLocaleDraft = <
  T extends TemplateLocaleDraftFields,
>(
  current: T,
  nextDefault: RecipientLocale
) => {
  if (nextDefault === current.defaultLocale) {
    return current;
  }

  const target = current.localeVariants.find(
    (variant) => variant.locale === nextDefault
  );

  if (target === undefined) {
    return {
      ...current,
      defaultLocale: nextDefault,
      documentValue:
        current.format === "visual"
          ? updateVisualDocumentSoleDefaultLocale(
              current.documentValue,
              nextDefault
            )
          : current.documentValue,
    };
  }

  const previousAsVariant: DraftTemplateLocaleVariant = {
    html: current.format === "html" ? current.htmlSource : "",
    locale: current.defaultLocale,
    markdown: current.format === "markdown" ? current.markdownSource : "",
    mjml: current.format === "mjml" ? current.mjmlSource : "",
    preheader: "",
    subject: current.subject,
    text: "",
  };

  const nextDocument =
    current.format === "visual"
      ? rebaseVisualDocumentDefaultLocale(
          current.documentValue,
          current.defaultLocale,
          nextDefault
        )
      : current.documentValue;

  return {
    ...current,
    defaultLocale: nextDefault,
    documentValue: nextDocument,
    htmlSource:
      current.format === "html" && target.html !== ""
        ? target.html
        : current.htmlSource,
    localeVariants: [
      previousAsVariant,
      ...current.localeVariants.filter(
        (variant) => variant.locale !== nextDefault
      ),
    ],
    markdownSource:
      current.format === "markdown" && target.markdown !== ""
        ? target.markdown
        : current.markdownSource,
    mjmlSource:
      current.format === "mjml" && target.mjml !== ""
        ? target.mjml
        : current.mjmlSource,
    subject: target.subject,
  };
};

const hasInvalidSubject = (subject: string) => {
  const trimmed = subject.trim();

  return trimmed !== "" && Result.isFailure(decodeCampaignSubject(trimmed));
};

const hasVisualBlocks = (documentValue: BlocksDocument) =>
  documentValue.rows.some((row) =>
    row.columns.some((column) => column.blocks.length > 0)
  );

const hasVisualTranslationOverrides = (
  translation: TranslationVariant | undefined
) => {
  if (translation === undefined) {
    return false;
  }

  if (
    translation.blocks !== undefined &&
    Object.keys(translation.blocks).length > 0
  ) {
    return true;
  }

  return (
    (translation.preheader?.trim() ?? "") !== "" ||
    (translation.plainText?.trim() ?? "") !== ""
  );
};

const computeDefaultLocaleStatus = ({
  defaultLocale,
  documentValue,
  format,
  htmlSource,
  markdownSource,
  mjmlErrorLocales,
  mjmlSource,
  subject,
}: {
  readonly defaultLocale: RecipientLocale;
  readonly documentValue: BlocksDocument;
  readonly format: TemplateFormat;
  readonly htmlSource: string;
  readonly markdownSource: string;
  readonly mjmlErrorLocales: ReadonlySet<RecipientLocale>;
  readonly mjmlSource: string;
  readonly subject: string;
}) => {
  const subjectError = hasInvalidSubject(subject);
  const mjmlError = format === "mjml" && mjmlErrorLocales.has(defaultLocale);
  const hasError = subjectError || mjmlError;

  let hasContent = false;

  if (format === "html") {
    hasContent = htmlSource.trim() !== "";
  } else if (format === "markdown") {
    hasContent = markdownSource.trim() !== "";
  } else if (format === "mjml") {
    hasContent = mjmlSource.trim() !== "";
  } else {
    hasContent = hasVisualBlocks(documentValue);
  }

  return {
    hasError,
    ready: !hasError && hasContent,
  };
};

const computeVariantLocaleStatus = ({
  documentValue,
  format,
  mjmlErrorLocales,
  variant,
}: {
  readonly documentValue: BlocksDocument;
  readonly format: TemplateFormat;
  readonly mjmlErrorLocales: ReadonlySet<RecipientLocale>;
  readonly variant: DraftTemplateLocaleVariant;
}) => {
  const subjectError = hasInvalidSubject(variant.subject);
  const mjmlError = format === "mjml" && mjmlErrorLocales.has(variant.locale);
  const hasError = subjectError || mjmlError;

  let hasContent = false;

  if (format === "html") {
    hasContent = variant.html.trim() !== "";
  } else if (format === "markdown") {
    hasContent = variant.markdown.trim() !== "";
  } else if (format === "mjml") {
    hasContent = variant.mjml.trim() !== "";
  } else {
    const hasTranslation = hasVisualTranslationOverrides(
      documentValue.translations?.[variant.locale]
    );

    hasContent =
      hasVisualBlocks(documentValue) &&
      (hasTranslation ||
        variant.subject.trim() !== "" ||
        variant.html.trim() !== "");
  }

  return {
    hasError,
    ready: !hasError && hasContent,
  };
};

/** Updates a specific locale's HTML, Markdown, or MJML source in a Template draft. */
export const applyTemplateLocaleSourceTransform = <
  T extends TemplateLocaleDraftFields,
>(
  current: T,
  targetLocale: RecipientLocale,
  targetFormat: "html" | "markdown" | "mjml",
  transform: (latestSource: string) => string
) => {
  if (targetLocale === current.defaultLocale) {
    if (targetFormat === "mjml") {
      return { ...current, mjmlSource: transform(current.mjmlSource) };
    }

    if (targetFormat === "markdown") {
      return {
        ...current,
        markdownSource: transform(current.markdownSource),
      };
    }

    return { ...current, htmlSource: transform(current.htmlSource) };
  }

  if (
    !current.localeVariants.some((variant) => variant.locale === targetLocale)
  ) {
    return current;
  }

  return {
    ...current,
    localeVariants: current.localeVariants.map((variant) => {
      if (variant.locale !== targetLocale) {
        return variant;
      }

      if (targetFormat === "mjml") {
        return { ...variant, mjml: transform(variant.mjml) };
      }

      if (targetFormat === "markdown") {
        return { ...variant, markdown: transform(variant.markdown) };
      }

      return { ...variant, html: transform(variant.html) };
    }),
  };
};

/** Resolves the active locale view and real per-locale tab readiness for `TemplateStudio`. */
export const resolveTemplateActiveLocaleView = (
  defaultLocale: RecipientLocale,
  activeLocale: RecipientLocale,
  localeVariants: readonly DraftTemplateLocaleVariant[],
  defaults: {
    readonly documentValue: BlocksDocument;
    readonly format: TemplateFormat;
    readonly htmlSource: string;
    readonly markdownSource: string;
    readonly mjmlErrorLocales: ReadonlySet<RecipientLocale>;
    readonly mjmlSource: string;
    readonly subject: string;
  }
) => {
  const validLocaleSet = new Set<RecipientLocale>([
    defaultLocale,
    ...localeVariants.map((variant) => variant.locale),
  ]);

  const effectiveActiveLocale: RecipientLocale = validLocaleSet.has(
    activeLocale
  )
    ? activeLocale
    : defaultLocale;

  const activeVariant =
    effectiveActiveLocale === defaultLocale
      ? undefined
      : localeVariants.find(
          (variant) => variant.locale === effectiveActiveLocale
        );

  const availableLocales: readonly AvailableLocale[] | undefined =
    localeVariants.length > 0
      ? [defaultLocale, ...localeVariants.map((variant) => variant.locale)].map(
          (code) => ({
            code,
            direction: RECIPIENT_LOCALE_INFO[code].dir,
            label: RECIPIENT_LOCALE_INFO[code].englishName,
          })
        )
      : undefined;

  const defaultStatus = computeDefaultLocaleStatus({
    defaultLocale,
    documentValue: defaults.documentValue,
    format: defaults.format,
    htmlSource: defaults.htmlSource,
    markdownSource: defaults.markdownSource,
    mjmlErrorLocales: defaults.mjmlErrorLocales,
    mjmlSource: defaults.mjmlSource,
    subject: defaults.subject,
  });

  const tabEntries: readonly LocaleTabEntry[] = [
    {
      hasError: defaultStatus.hasError,
      isDefault: true,
      locale: defaultLocale,
      ready: defaultStatus.ready,
    },
    ...localeVariants.map((variant) => {
      const status = computeVariantLocaleStatus({
        documentValue: defaults.documentValue,
        format: defaults.format,
        mjmlErrorLocales: defaults.mjmlErrorLocales,
        variant,
      });

      return {
        hasError: status.hasError,
        isDefault: false,
        locale: variant.locale,
        ready: status.ready,
      };
    }),
  ];

  return {
    activeVariant,
    availableLocales,
    effectiveActiveLocale,
    effectiveHtml: activeVariant?.html ?? defaults.htmlSource,
    effectiveMarkdown: activeVariant?.markdown ?? defaults.markdownSource,
    effectiveMjml: activeVariant?.mjml ?? defaults.mjmlSource,
    effectiveSubject: activeVariant?.subject ?? defaults.subject,
    isDefaultLocale: effectiveActiveLocale === defaultLocale,
    isMultilingual: localeVariants.length > 0,
    tabEntries,
  };
};

const LanguageSheetRowLabel = ({
  isActive,
  isDefault,
  locale,
  onSelect,
  tone,
}: {
  readonly isActive: boolean;
  readonly isDefault: boolean;
  readonly locale: RecipientLocale;
  readonly onSelect?: (() => void) | undefined;
  readonly tone?: "danger" | "ok" | "warn" | undefined;
}) => {
  const inner = (
    <>
      {tone === undefined ? null : (
        <QuiltStatusBlock className="size-2!" tone={tone} />
      )}
      <LocaleCodeChips isDefault={isDefault} locale={locale} />
      <span className="truncate text-sm font-medium text-kumo-strong">
        <BdiLocaleName locale={locale} />
      </span>
      {onSelect !== undefined && isActive ? (
        <CheckIcon
          aria-hidden="true"
          className="ml-auto size-3.5 shrink-0 text-kumo-strong"
        />
      ) : null}
    </>
  );

  if (onSelect === undefined) {
    return <div className="flex min-w-0 items-center gap-2">{inner}</div>;
  }

  return (
    <button
      aria-current={isActive ? "true" : undefined}
      className="flex min-h-8 min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-md text-left focus-visible:outline-2 focus-visible:outline-kumo-focus max-sm:min-h-9 pointer-coarse:min-h-11"
      onClick={onSelect}
      type="button"
    >
      {inner}
    </button>
  );
};

/**
 * Overlay sheet (`Drawer.Root`) for managing a Template's default language and
 * translated variants, matching Mailquilt's Campaign Settings `Languages` list.
 */
export const TemplateLanguagesSheet = ({
  activeLocale,
  addDisabled = false,
  addDisabledReason,
  defaultLocale,
  entries,
  localeVariants,
  onAddLocale,
  onOpenChange,
  onRemoveLocale,
  onSelectLocale,
  onSetDefaultLocale,
  open,
  triggerRef,
}: {
  readonly activeLocale?: RecipientLocale;
  readonly addDisabled?: boolean;
  readonly addDisabledReason?: string;
  readonly defaultLocale: RecipientLocale;
  readonly entries?: readonly LocaleTabEntry[];
  readonly localeVariants: readonly { readonly locale: RecipientLocale }[];
  readonly onAddLocale: (locale: RecipientLocale) => void;
  readonly onOpenChange: (open: boolean) => void;
  readonly onRemoveLocale: (locale: RecipientLocale) => void;
  readonly onSelectLocale?: (locale: RecipientLocale) => void;
  readonly onSetDefaultLocale: (locale: RecipientLocale) => void;
  readonly open: boolean;
  readonly triggerRef: React.RefObject<HTMLElement | null>;
}) => {
  const isDesktopWidth = useSyncExternalStore(
    subscribeToDesktop,
    isDesktopNow,
    isFalseWhilePrerendering
  );

  const [openedOnDesktop, setOpenedOnDesktop] = useState<boolean | null>(null);

  if (open && openedOnDesktop === null) {
    setOpenedOnDesktop(isDesktopWidth);
  }

  const isDesktop = openedOnDesktop ?? isDesktopWidth;
  const popupRef = useRef<HTMLDivElement | null>(null);
  const addLocaleTriggerRef = useRef<HTMLButtonElement | null>(null);

  const setDefaultButtonRefs = useRef(
    new Map<RecipientLocale, HTMLButtonElement>()
  );

  const removeButtonRefs = useRef(
    new Map<RecipientLocale, HTMLButtonElement>()
  );

  const pendingRowFocusRef = useRef<{
    readonly action: "remove" | "set-default";
    readonly locale: RecipientLocale | null;
  } | null>(null);

  useEffect(() => {
    if (!open) {
      pendingRowFocusRef.current = null;

      return;
    }

    const pending = pendingRowFocusRef.current;

    if (pending === null) {
      return;
    }

    pendingRowFocusRef.current = null;

    const primaryMap =
      pending.action === "remove"
        ? removeButtonRefs.current
        : setDefaultButtonRefs.current;

    const secondaryMap =
      pending.action === "remove"
        ? setDefaultButtonRefs.current
        : removeButtonRefs.current;

    const targetPresent =
      pending.locale !== null &&
      localeVariants.some((variant) => variant.locale === pending.locale);

    const rowTarget =
      targetPresent && pending.locale !== null
        ? (primaryMap.get(pending.locale) ??
          secondaryMap.get(pending.locale) ??
          null)
        : null;

    if (isReachableFocusTarget(rowTarget)) {
      rowTarget.focus();

      return;
    }

    if (isReachableFocusTarget(addLocaleTriggerRef.current)) {
      addLocaleTriggerRef.current.focus();

      return;
    }

    popupRef.current?.focus();
  }, [localeVariants, open]);

  const existing = useMemo(
    () =>
      new Set<RecipientLocale>([
        defaultLocale,
        ...localeVariants.map((variant) => variant.locale),
      ]),
    [defaultLocale, localeVariants]
  );

  const addOptions = useMemo(
    () => buildLocalePickerOptions(existing),
    [existing]
  );

  const totalCount = 1 + localeVariants.length;
  const atLimit = localeVariants.length >= MAX_LOCALE_VARIANTS;
  const canAdd = !addDisabled && !atLimit;
  const defaultInfo = RECIPIENT_LOCALE_INFO[defaultLocale];

  const entryByLocale = useMemo(
    () => new Map((entries ?? []).map((entry) => [entry.locale, entry])),
    [entries]
  );

  const toneForLocale = (locale: RecipientLocale) => {
    const entry = entryByLocale.get(locale);

    if (entry === undefined) {
      return "ok" as const;
    }

    if (entry.hasError) {
      return "danger" as const;
    }

    return entry.ready ? ("ok" as const) : ("warn" as const);
  };

  const handleAddSelect = (id: string) => {
    const parsed = parseRecipientLocaleOption(id);

    if (parsed !== undefined && !existing.has(parsed)) {
      onAddLocale(parsed);
    }
  };

  const handleChangeSoleDefault = (id: string) => {
    const parsed = parseRecipientLocaleOption(id);

    if (parsed !== undefined && parsed !== defaultLocale) {
      onSetDefaultLocale(parsed);
    }
  };

  const handleSetDefaultVariant = (locale: RecipientLocale, index: number) => {
    const nextLocale =
      localeVariants[index + 1]?.locale ??
      localeVariants[index - 1]?.locale ??
      defaultLocale;

    pendingRowFocusRef.current = {
      action: "set-default",
      locale: nextLocale,
    };
    onSetDefaultLocale(locale);
  };

  const handleRemoveVariant = (locale: RecipientLocale, index: number) => {
    const nextLocale =
      localeVariants[index + 1]?.locale ??
      localeVariants[index - 1]?.locale ??
      null;

    pendingRowFocusRef.current = {
      action: "remove",
      locale: nextLocale,
    };
    onRemoveLocale(locale);
  };

  return (
    <Drawer.Root
      onOpenChange={(nextOpen, details) => {
        if (
          !nextOpen &&
          shouldBlockDrawerDismiss({
            blockedByDialog: false,
            details,
            popup: popupRef.current,
          })
        ) {
          details.cancel();

          return;
        }

        onOpenChange(nextOpen);
      }}
      onOpenChangeComplete={(isOpen) => {
        if (!isOpen) {
          setOpenedOnDesktop(null);
        }
      }}
      open={open}
      swipeDirection={isDesktop ? "right" : "down"}
    >
      <Drawer.Portal>
        <Drawer.Backdrop
          className={`fixed inset-0 z-55 bg-(--mq-scrim) transition-opacity duration-200 ease-out data-[ending-style]:opacity-0 data-[starting-style]:opacity-0 ${SHEET_MOTION}`}
        />
        <Drawer.Viewport
          className={
            isDesktop
              ? "fixed inset-0 z-56 flex justify-end"
              : "fixed inset-0 z-56 flex items-end"
          }
        >
          <Drawer.Popup
            className={
              isDesktop
                ? `mq-sheet-popup fixed inset-y-0 right-0 flex w-[min(440px,100vw)] [transform:translate3d(var(--drawer-swipe-movement-x,0px),0,0)] flex-col border-l border-kumo-line bg-kumo-base shadow-sheet outline-none data-[ending-style]:[transform:translate3d(100%,0,0)] data-[starting-style]:[transform:translate3d(100%,0,0)] ${SHEET_MOTION}`
                : `mq-sheet-popup flex max-h-[86dvh] w-full [transform:translate3d(0,var(--drawer-swipe-movement-y,0px),0)] flex-col overflow-hidden rounded-t-2xl bg-kumo-base shadow-sheet outline-none data-[ending-style]:[transform:translate3d(0,100%,0)] data-[starting-style]:[transform:translate3d(0,100%,0)] ${SHEET_MOTION}`
            }
            finalFocus={() => resolveFinalFocus(triggerRef.current)}
            initialFocus={() => (isDesktop ? true : popupRef.current)}
            ref={popupRef}
          >
            {isDesktop ? null : (
              <span
                aria-hidden="true"
                className="mx-auto mt-2 block h-1 w-9 shrink-0 rounded-full bg-kumo-line"
              />
            )}

            <div className="flex shrink-0 items-start justify-between gap-3 border-b border-kumo-hairline bg-kumo-base px-5 py-4 max-sm:px-4 max-sm:pt-3 max-sm:pb-3.5">
              <div className="min-w-0 flex-1">
                <Drawer.Title className="font-display text-display-xs font-semibold text-kumo-strong">
                  Languages
                </Drawer.Title>
                <Drawer.Description className="mt-0.5 text-xs leading-snug text-kumo-subtle">
                  Manage the default language and translated variants for this
                  email.
                </Drawer.Description>
              </div>
              <Drawer.Close
                aria-label="Close"
                className="mq-press -mt-0.5 -mr-1 flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-lg text-kumo-subtle hover:bg-kumo-tint hover:text-kumo-strong focus-visible:outline-2 focus-visible:outline-kumo-focus max-sm:size-10 pointer-coarse:size-10"
              >
                <XIcon aria-hidden="true" className="size-4" />
              </Drawer.Close>
            </div>

            <Drawer.Content className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto overscroll-contain px-5 py-4 max-sm:px-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <SquareChip>{`${totalCount} active`}</SquareChip>
                {addOptions.length > 0 ? (
                  <SearchablePicker
                    align="end"
                    disabled={!canAdd}
                    emptyMessage="No matching language"
                    label="Add language"
                    mode="single"
                    onSelect={handleAddSelect}
                    options={addOptions}
                    searchPlaceholder="Search 50 languages…"
                    trigger={
                      <Button
                        className="max-sm:h-11 max-sm:text-base pointer-coarse:h-11"
                        disabled={!canAdd}
                        ref={addLocaleTriggerRef}
                        size="sm"
                        title={addDisabledReason}
                        type="button"
                        variant="secondary"
                      >
                        <PlusIcon aria-hidden="true" className="size-3.5" />
                        <span>Add language</span>
                      </Button>
                    }
                  />
                ) : null}
              </div>

              {addDisabled && addDisabledReason !== undefined ? (
                <p className="text-xs text-kumo-subtle">{addDisabledReason}</p>
              ) : null}

              <ul className="divide-y divide-kumo-hairline rounded-lg border border-kumo-hairline">
                <li
                  className={`flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 ${
                    activeLocale === defaultLocale ? "bg-kumo-elevated" : ""
                  }`}
                >
                  <LanguageSheetRowLabel
                    isActive={activeLocale === defaultLocale}
                    isDefault
                    locale={defaultLocale}
                    onSelect={
                      onSelectLocale === undefined
                        ? undefined
                        : () => {
                            onSelectLocale(defaultLocale);
                            onOpenChange(false);
                          }
                    }
                    tone={
                      entries === undefined
                        ? undefined
                        : toneForLocale(defaultLocale)
                    }
                  />
                  {localeVariants.length === 0 && addOptions.length > 0 ? (
                    <SearchablePicker
                      align="end"
                      disabled={addDisabled}
                      emptyMessage="No matching language"
                      label="Change default language"
                      mode="single"
                      onSelect={handleChangeSoleDefault}
                      options={addOptions}
                      searchPlaceholder="Search 50 languages…"
                      trigger={
                        <Button
                          className="h-8 max-sm:h-9 max-sm:text-base pointer-coarse:h-11 pointer-coarse:text-base"
                          disabled={addDisabled}
                          size="xs"
                          type="button"
                          variant="ghost"
                        >
                          Change default
                        </Button>
                      }
                    />
                  ) : (
                    <span className="shrink-0 text-xs text-kumo-subtle">
                      Fallback
                    </span>
                  )}
                </li>

                {localeVariants.map((variant, index) => (
                  <li
                    className={`flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 ${
                      activeLocale === variant.locale ? "bg-kumo-elevated" : ""
                    }`}
                    key={variant.locale}
                  >
                    <LanguageSheetRowLabel
                      isActive={activeLocale === variant.locale}
                      isDefault={false}
                      locale={variant.locale}
                      onSelect={
                        onSelectLocale === undefined
                          ? undefined
                          : () => {
                              onSelectLocale(variant.locale);
                              onOpenChange(false);
                            }
                      }
                      tone={
                        entries === undefined
                          ? undefined
                          : toneForLocale(variant.locale)
                      }
                    />
                    <div className="flex shrink-0 items-center gap-1 border-l border-kumo-hairline pl-1.5">
                      <Button
                        aria-label={`Set ${RECIPIENT_LOCALE_INFO[variant.locale].englishName} as default`}
                        className="h-8 max-sm:h-9 max-sm:text-base pointer-coarse:h-11 pointer-coarse:text-base"
                        onClick={() =>
                          handleSetDefaultVariant(variant.locale, index)
                        }
                        ref={(node) => {
                          if (node === null) {
                            setDefaultButtonRefs.current.delete(variant.locale);
                          } else {
                            setDefaultButtonRefs.current.set(
                              variant.locale,
                              node
                            );
                          }
                        }}
                        size="xs"
                        type="button"
                        variant="ghost"
                      >
                        Set default
                      </Button>
                      <button
                        aria-label={`Remove ${RECIPIENT_LOCALE_INFO[variant.locale].englishName}`}
                        className="mq-press inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-md text-kumo-subtle hover:bg-kumo-danger-tint hover:text-kumo-danger focus-visible:outline-2 focus-visible:outline-kumo-focus max-sm:size-9 pointer-coarse:size-11"
                        onClick={() =>
                          handleRemoveVariant(variant.locale, index)
                        }
                        ref={(node) => {
                          if (node === null) {
                            removeButtonRefs.current.delete(variant.locale);
                          } else {
                            removeButtonRefs.current.set(variant.locale, node);
                          }
                        }}
                        type="button"
                      >
                        <TrashIcon aria-hidden="true" className="size-3.5" />
                      </button>
                    </div>
                  </li>
                ))}
              </ul>

              <p className="text-xs leading-snug text-pretty text-kumo-subtle">
                Contacts with no matching locale receive{" "}
                {defaultInfo.englishName} ({defaultLocale}) with the{" "}
                {defaultInfo.englishName} footer.
              </p>
            </Drawer.Content>
          </Drawer.Popup>
        </Drawer.Viewport>
      </Drawer.Portal>
    </Drawer.Root>
  );
};
