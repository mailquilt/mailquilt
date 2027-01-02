import { Banner, Button, Input, Switch } from "@cloudflare/kumo";
import {
  BRAND_KIT_FONT_FAMILIES,
  BRAND_KIT_FONT_LABELS,
  BRAND_KIT_MAX_HTML_KB_PRESETS,
  BrandKitSchema,
  DEFAULT_BRAND_KIT,
  DEFAULT_BRAND_KIT_MAX_HTML_KB,
  hasRole,
  MAX_BRAND_KIT_SOCIAL_LINKS,
  renderMarkdownEmailHtml,
  resolveBrandKitStyles,
} from "@repo/domain";
import type { BrandKit, Organization } from "@repo/domain";
import { Predicate, Result, Schema } from "effect";
import { useId, useMemo, useRef, useState } from "react";

import { matchApiError } from "../api-errors.ts";
import { LabeledSelect } from "../audience/labeled-select.tsx";
import { SquareChip } from "../brand/quilt-block.tsx";
import { useSyncedDraft } from "../forms/use-synced-draft.ts";
import { useT } from "../i18n/i18n-context.tsx";
import { PlusIcon, TrashIcon } from "../icons/icons.tsx";
import { BusyButton } from "../layout/busy-button.tsx";
import { SettingsSection } from "../layout/settings-section.tsx";
import { useConfirmationToast } from "../layout/toast.tsx";
import { useUpdateBrandKit } from "./organizations.tsx";

const decodeBrandKit = Schema.decodeUnknownResult(BrandKitSchema);
const standardBrandKit = Schema.toStandardSchemaV1(BrandKitSchema);

const MAX_HTML_NONE_VALUE = "none";

const formatMaxHtmlOptionLabel = (kb: number) =>
  kb === DEFAULT_BRAND_KIT_MAX_HTML_KB
    ? `${kb} KB (Gmail clip limit)`
    : `${kb} KB`;

const buildMaxHtmlSelectItems = (current: number | null) => {
  const values: number[] = [...BRAND_KIT_MAX_HTML_KB_PRESETS];

  if (current !== null && !values.includes(current)) {
    values.push(current);
    values.sort((a, b) => a - b);
  }

  const entries: (readonly [string, string])[] = [
    [MAX_HTML_NONE_VALUE, "Gmail default (102 KB)"],
    ...values.map((kb) => [String(kb), formatMaxHtmlOptionLabel(kb)] as const),
  ];

  const items = Object.fromEntries(entries);

  return { items, values };
};

const BRAND_KIT_FIELD_LABEL_MAP = new Map<string, string>([
  ["accentColor", "Accent color"],
  ["backgroundColor", "Background color"],
  ["enforceBrandInCheck", "Brand Check"],
  ["fontFamily", "Email font stack"],
  ["footerAddress", "Brand footer line"],
  ["lockEmailStyleForMembers", "Lock email style panel"],
  ["logoUrl", "Logo URL"],
  ["maxHtmlKilobytes", "Maximum email HTML size"],
  ["primaryColor", "Primary color"],
  ["socialLinks", "Social links"],
  ["textColor", "Body text color"],
]);

type BrandKitFieldKey =
  | "accentColor"
  | "backgroundColor"
  | "footerAddress"
  | "logoUrl"
  | "primaryColor"
  | "textColor"
  | `socialLinks.${number}.label`
  | `socialLinks.${number}.url`;

interface BrandKitValidationError {
  readonly field: BrandKitFieldKey | null;
  readonly message: string;
}

interface BrandKitCandidate {
  readonly accentColor: string;
  readonly backgroundColor: string;
  readonly enforceBrandInCheck: boolean;
  readonly fontFamily: BrandKit["fontFamily"];
  readonly footerAddress: string | null;
  readonly lockEmailStyleForMembers: boolean;
  readonly logoUrl: string | null;
  readonly maxHtmlKilobytes: number | null;
  readonly primaryColor: string;
  readonly socialLinks: readonly {
    readonly label: string;
    readonly url: string;
  }[];
  readonly textColor: string;
}

const readIssueSegment = (
  segment: PropertyKey | { readonly key: PropertyKey } | undefined
) => {
  if (Predicate.isObject(segment) && "key" in segment) {
    return segment.key;
  }

  return segment;
};

const formatIssueFieldAndLabel = (
  path: readonly (PropertyKey | { readonly key: PropertyKey })[] | undefined,
  socialLinkDraftIndices: readonly number[]
) => {
  if (path === undefined || path.length === 0) {
    return { field: null, label: null } satisfies {
      readonly field: BrandKitFieldKey | null;
      readonly label: string | null;
    };
  }

  const first = readIssueSegment(path[0]);

  if (
    first === "logoUrl" ||
    first === "primaryColor" ||
    first === "accentColor" ||
    first === "backgroundColor" ||
    first === "textColor" ||
    first === "footerAddress"
  ) {
    return {
      field: first,
      label: BRAND_KIT_FIELD_LABEL_MAP.get(first) ?? null,
    } satisfies {
      readonly field: BrandKitFieldKey | null;
      readonly label: string | null;
    };
  }

  if (first === "socialLinks" && path.length >= 3) {
    const index = readIssueSegment(path[1]);
    const leaf = readIssueSegment(path[2]);

    if (Predicate.isNumber(index) && (leaf === "label" || leaf === "url")) {
      const draftIndex = socialLinkDraftIndices[index] ?? index;

      return {
        field: `socialLinks.${draftIndex}.${leaf}`,
        label: `Social link ${draftIndex + 1} ${leaf === "url" ? "URL" : "label"}`,
      } satisfies {
        readonly field: BrandKitFieldKey | null;
        readonly label: string | null;
      };
    }
  }

  if (Predicate.isString(first)) {
    const knownLabel = BRAND_KIT_FIELD_LABEL_MAP.get(first) ?? null;

    if (knownLabel !== null) {
      return {
        field: null,
        label: knownLabel,
      } satisfies {
        readonly field: BrandKitFieldKey | null;
        readonly label: string | null;
      };
    }
  }

  return { field: null, label: null } satisfies {
    readonly field: BrandKitFieldKey | null;
    readonly label: string | null;
  };
};

const validateBrandKitDraft = (
  input: BrandKitCandidate,
  socialLinkDraftIndices: readonly number[]
) => {
  const result = standardBrandKit["~standard"].validate(input);

  if (result instanceof Promise || !("issues" in result) || !result.issues) {
    return null;
  }

  const [firstIssue] = result.issues;

  if (firstIssue === undefined) {
    return {
      field: null,
      message: "Check your Brand Kit colors, logo URL, and social links.",
    } satisfies BrandKitValidationError;
  }

  const { field, label } = formatIssueFieldAndLabel(
    firstIssue.path,
    socialLinkDraftIndices
  );

  return {
    field,
    message:
      label === null ? firstIssue.message : `${label}: ${firstIssue.message}`,
  } satisfies BrandKitValidationError;
};

const focusBrandKitField = (
  field: BrandKitFieldKey | null,
  refs: {
    readonly accent: React.RefObject<HTMLInputElement | null>;
    readonly address: React.RefObject<HTMLInputElement | null>;
    readonly bg: React.RefObject<HTMLInputElement | null>;
    readonly logo: React.RefObject<HTMLInputElement | null>;
    readonly primary: React.RefObject<HTMLInputElement | null>;
    readonly social: React.RefObject<Map<string, HTMLInputElement>>;
    readonly text: React.RefObject<HTMLInputElement | null>;
  }
) => {
  if (field === null) {
    return;
  }

  if (field === "logoUrl") {
    refs.logo.current?.focus();

    return;
  }

  if (field === "primaryColor") {
    refs.primary.current?.focus();

    return;
  }

  if (field === "accentColor") {
    refs.accent.current?.focus();

    return;
  }

  if (field === "backgroundColor") {
    refs.bg.current?.focus();

    return;
  }

  if (field === "textColor") {
    refs.text.current?.focus();

    return;
  }

  if (field === "footerAddress") {
    refs.address.current?.focus();

    return;
  }

  refs.social.current.get(field)?.focus();
};

const FIELD_CLASS =
  "w-full max-sm:h-11 max-sm:text-lg pointer-coarse:h-11 pointer-coarse:text-lg";

const brandKitErrorMessage = (error: Error) =>
  matchApiError(error, {
    fallback:
      "Mailquilt couldn’t save the brand kit. Check your connection and try again.",
    overrides: {
      BillingAccountReadOnly:
        "This billing account is in read-only mode. Reactivate your plan to update settings.",
      InsufficientRole:
        "Only an organization owner or admin can update the brand kit.",
    },
  });

interface EditableSocialLink {
  readonly key: string;
  readonly label: string;
  readonly url: string;
}

const initialDraftFrom = (brandKit: BrandKit | null) => {
  const effective = brandKit ?? DEFAULT_BRAND_KIT;

  return {
    accentColor: effective.accentColor ?? DEFAULT_BRAND_KIT.accentColor,
    backgroundColor:
      effective.backgroundColor ?? DEFAULT_BRAND_KIT.backgroundColor,
    // WARNING: deriveBrandCheckOptions(null) returns undefined, so Check Mode does not enforce brand rules until a Brand Kit is saved.
    enforceBrandInCheck:
      brandKit === null ? false : effective.enforceBrandInCheck,
    fontFamily: effective.fontFamily,
    footerAddress: effective.footerAddress ?? "",
    lockEmailStyleForMembers: effective.lockEmailStyleForMembers,
    logoUrl: effective.logoUrl ?? "",
    maxHtmlKilobytes: effective.maxHtmlKilobytes,
    primaryColor: effective.primaryColor ?? DEFAULT_BRAND_KIT.primaryColor,
    socialLinks: effective.socialLinks.map((link, index) => ({
      key: `saved-${index}-${link.url}`,
      label: link.label,
      url: link.url,
    })),
    textColor: effective.textColor ?? DEFAULT_BRAND_KIT.textColor,
  };
};

type BrandKitDraft = ReturnType<typeof initialDraftFrom>;

const brandKitDraftEquals = (left: BrandKitDraft, right: BrandKitDraft) =>
  left.accentColor === right.accentColor &&
  left.backgroundColor === right.backgroundColor &&
  left.enforceBrandInCheck === right.enforceBrandInCheck &&
  left.fontFamily === right.fontFamily &&
  left.footerAddress === right.footerAddress &&
  left.lockEmailStyleForMembers === right.lockEmailStyleForMembers &&
  left.logoUrl === right.logoUrl &&
  left.maxHtmlKilobytes === right.maxHtmlKilobytes &&
  left.primaryColor === right.primaryColor &&
  left.textColor === right.textColor &&
  left.socialLinks.length === right.socialLinks.length &&
  left.socialLinks.every(
    (link, idx) =>
      link.label === right.socialLinks[idx]?.label &&
      link.url === right.socialLinks[idx]?.url
  );

const ColorSwatchField = ({
  disabled,
  errorId,
  id,
  inputRef,
  invalid,
  label,
  onChange,
  value,
}: {
  readonly disabled: boolean;
  readonly errorId: string;
  readonly id: string;
  readonly inputRef: React.RefObject<HTMLInputElement | null>;
  readonly invalid: boolean;
  readonly label: string;
  readonly onChange: (next: string) => void;
  readonly value: string;
}) => {
  const safeSwatch = /^#[0-9a-fA-F]{6}$/u.test(value) ? value : "#111113";

  return (
    <div className="flex flex-col gap-1.5">
      <label className="text-sm font-medium text-kumo-strong" htmlFor={id}>
        {label}
      </label>
      <div className="flex items-stretch gap-2">
        <input
          aria-label={`${label} color swatch`}
          className="h-[38px] w-10 shrink-0 cursor-pointer rounded-md border border-kumo-line bg-kumo-base p-0.5 disabled:cursor-not-allowed disabled:opacity-50 max-sm:h-[46px] max-sm:w-11 pointer-coarse:h-[46px] pointer-coarse:w-11"
          disabled={disabled}
          onChange={(event) => onChange(event.target.value)}
          type="color"
          value={safeSwatch}
        />
        <Input
          aria-describedby={invalid ? errorId : undefined}
          aria-invalid={invalid ? true : undefined}
          aria-label={label}
          className="h-9 w-full font-mono max-sm:h-11 max-sm:text-lg pointer-coarse:h-11 pointer-coarse:text-lg"
          disabled={disabled}
          id={id}
          onValueChange={onChange}
          placeholder="#111113"
          ref={inputRef}
          value={value}
        />
      </div>
    </div>
  );
};

const buildBrandKitCandidate = (draft: BrandKitDraft) => {
  const socialLinks: { readonly label: string; readonly url: string }[] = [];
  const socialLinkDraftIndices: number[] = [];

  for (const [index, link] of draft.socialLinks.entries()) {
    if (link.label.trim() !== "" || link.url.trim() !== "") {
      socialLinks.push({
        label: link.label.trim(),
        url: link.url.trim(),
      });
      socialLinkDraftIndices.push(index);
    }
  }

  return {
    candidate: {
      accentColor: draft.accentColor.trim(),
      backgroundColor: draft.backgroundColor.trim(),
      enforceBrandInCheck: draft.enforceBrandInCheck,
      fontFamily: draft.fontFamily,
      footerAddress:
        draft.footerAddress.trim() === "" ? null : draft.footerAddress.trim(),
      lockEmailStyleForMembers: draft.lockEmailStyleForMembers,
      logoUrl: draft.logoUrl.trim() === "" ? null : draft.logoUrl.trim(),
      maxHtmlKilobytes: draft.maxHtmlKilobytes,
      primaryColor: draft.primaryColor.trim(),
      socialLinks,
      textColor: draft.textColor.trim(),
    } satisfies BrandKitCandidate,
    socialLinkDraftIndices,
  };
};

const BrandKitFormFooter = ({
  busy,
  formId,
  hasBrandKit,
  onReset,
}: {
  readonly busy: boolean;
  readonly formId: string;
  readonly hasBrandKit: boolean;
  readonly onReset: () => void;
}) => {
  const t = useT("settings");
  const tCommon = useT("common");

  return (
    <>
      {hasBrandKit ? (
        <Button
          disabled={busy}
          onClick={onReset}
          type="button"
          variant="secondary"
        >
          {t("brandKitResetDefaults")}
        </Button>
      ) : null}
      <BusyButton
        busy={busy}
        busyLabel={t("orgSaving")}
        form={formId}
        type="submit"
        variant="primary"
      >
        {tCommon("saveChanges")}
      </BusyButton>
    </>
  );
};

const ReadOnlySwatchToken = ({
  color,
  label,
}: {
  readonly color: string;
  readonly label: string;
}) => (
  <div className="flex flex-col gap-1">
    <span className="text-xs font-medium text-kumo-subtle">{label}</span>
    <div className="flex items-center gap-2">
      <span
        aria-hidden="true"
        className="size-3.5 shrink-0 rounded-xs border border-kumo-line bg-(--mq-swatch)"
        // SAFETY: `--mq-swatch` is a CSS custom property accepted at runtime by React inline styles.
        style={{ "--mq-swatch": color } as React.CSSProperties}
      />
      <span className="font-mono text-sm text-kumo-strong uppercase">
        {color}
      </span>
    </div>
  </div>
);

const ReadOnlyBrandIdentity = ({
  styles,
}: {
  readonly styles: ReturnType<typeof resolveBrandKitStyles>;
}) => (
  <div className="flex flex-col gap-5">
    <div className="grid grid-cols-2 gap-4">
      <ReadOnlySwatchToken color={styles.primaryColor} label="Primary color" />
      <ReadOnlySwatchToken color={styles.accentColor} label="Accent color" />
      <ReadOnlySwatchToken
        color={styles.backgroundColor}
        label="Background color"
      />
      <ReadOnlySwatchToken color={styles.textColor} label="Body text color" />
    </div>

    <div className="flex flex-col gap-1">
      <span className="text-xs font-medium text-kumo-subtle">
        Email font stack
      </span>
      <span className="text-sm text-kumo-strong">
        {BRAND_KIT_FONT_LABELS[styles.fontFamily]}
      </span>
    </div>

    {styles.logoUrl === null ? null : (
      <div className="flex flex-col gap-1">
        <span className="text-xs font-medium text-kumo-subtle">Logo URL</span>
        <span className="truncate font-mono text-sm text-kumo-strong">
          {styles.logoUrl}
        </span>
      </div>
    )}

    {styles.footerAddress === null ? null : (
      <div className="flex flex-col gap-1">
        <span className="text-xs font-medium text-kumo-subtle">
          Brand footer line
        </span>
        <span className="text-sm text-kumo-strong">{styles.footerAddress}</span>
      </div>
    )}
  </div>
);

const GuardrailToggleRow = ({
  checked,
  description,
  id,
  label,
  labelId,
  onCheckedChange,
}: {
  readonly checked: boolean;
  readonly description: string;
  readonly id: string;
  readonly label: string;
  readonly labelId: string;
  readonly onCheckedChange: (next: boolean) => void;
}) => (
  <div className="flex items-start justify-between gap-4 py-4 first:pt-0">
    <div className="flex min-w-0 flex-1 flex-col gap-1">
      <label
        className="text-sm font-medium text-kumo-strong"
        htmlFor={id}
        id={labelId}
      >
        {label}
      </label>
      <p className="text-xs text-kumo-subtle">{description}</p>
    </div>
    <div className="shrink-0 pt-0.5">
      <Switch
        aria-labelledby={labelId}
        checked={checked}
        id={id}
        onCheckedChange={(next) => onCheckedChange(Boolean(next))}
      />
    </div>
  </div>
);

const DerivedTokensStrip = ({
  styles,
}: {
  readonly styles: ReturnType<typeof resolveBrandKitStyles>;
}) => {
  const tokens = [
    { color: styles.primaryColor, label: "Primary" },
    { color: styles.accentColor, label: "Accent" },
    { color: styles.backgroundColor, label: "Background" },
    { color: styles.textColor, label: "Body text" },
  ] as const;

  return (
    <div className="flex flex-col gap-2.5 pt-4">
      <span className="text-xs font-medium text-kumo-subtle">
        Approved tokens derived from Brand identity
      </span>
      <div className="grid grid-cols-2 gap-x-4 gap-y-2.5 sm:grid-cols-4">
        {tokens.map((token) => (
          <div className="flex min-w-0 flex-col gap-0.5" key={token.label}>
            <div className="flex items-center gap-1.5">
              <span
                aria-hidden="true"
                className="size-3 shrink-0 rounded-xs border border-kumo-line bg-(--mq-swatch)"
                // SAFETY: `--mq-swatch` is a CSS custom property accepted at runtime by React inline styles.
                style={{ "--mq-swatch": token.color } as React.CSSProperties}
              />
              <span className="font-mono text-xs text-kumo-strong uppercase">
                {token.color}
              </span>
            </div>
            <span className="text-xs text-kumo-subtle">{token.label}</span>
          </div>
        ))}
      </div>
      <p className="text-xs text-kumo-subtle">
        Approved font stack:{" "}
        <span className="font-medium text-kumo-strong">
          {BRAND_KIT_FONT_LABELS[styles.fontFamily]}
        </span>
      </p>
    </div>
  );
};

const ReadOnlyBrandGuardrails = ({
  draft,
  hasBrandKit,
  styles,
}: {
  readonly draft: BrandKitDraft;
  readonly hasBrandKit: boolean;
  readonly styles: ReturnType<typeof resolveBrandKitStyles>;
}) => (
  <div className="flex flex-col divide-y divide-kumo-hairline">
    <div className="flex items-start justify-between gap-4 pb-4">
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="text-sm font-medium text-kumo-strong">
          Require brand colors and fonts in Check Mode
        </span>
        <p className="text-xs text-kumo-subtle">
          Flags off-brand hex values and font stacks in Campaign Studio and
          Templates, suggesting the nearest approved Brand Kit token.
        </p>
      </div>
      <SquareChip>
        {hasBrandKit && draft.enforceBrandInCheck ? "On" : "Off"}
      </SquareChip>
    </div>

    <div className="flex items-start justify-between gap-4 py-4">
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="text-sm font-medium text-kumo-strong">
          Lock email style panel for non-admins
        </span>
        <p className="text-xs text-kumo-subtle">
          Hides global colors, typography, and button corners in the visual
          editor for members. Owners and admins keep full access.
        </p>
      </div>
      <SquareChip>
        {hasBrandKit && draft.lockEmailStyleForMembers ? "On" : "Off"}
      </SquareChip>
    </div>

    <div className="flex items-start justify-between gap-4 py-4">
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="text-sm font-medium text-kumo-strong">
          Maximum email HTML size
        </span>
        <p className="text-xs text-kumo-subtle">
          Warn in Check Mode before Gmail clips the rendered message.
        </p>
      </div>
      <span className="shrink-0 text-sm font-medium text-kumo-strong tabular-nums">
        {draft.maxHtmlKilobytes === null
          ? "102 KB (Gmail default)"
          : `${draft.maxHtmlKilobytes} KB`}
      </span>
    </div>

    <div className="flex flex-col gap-2 pt-4 text-xs text-kumo-subtle">
      <p>
        {hasBrandKit ? (
          <>
            Checks against the 4 brand colors and{" "}
            <span className="font-medium text-kumo-strong">
              {BRAND_KIT_FONT_LABELS[styles.fontFamily]}
            </span>{" "}
            stack shown in Brand identity above.
          </>
        ) : (
          "No brand kit has been saved yet, so Check Mode brand guardrails stay off until an owner or admin saves one."
        )}
      </p>
      <p>
        Only an organization owner or admin can change the brand kit and
        guardrails.
      </p>
    </div>
  </div>
);

const validHexColorOrFallback = (value: string, fallback: string) =>
  /^#[0-9a-fA-F]{6}$/u.test(value.trim()) ? value.trim() : fallback;

const buildPreviewBrandKit = (draft: BrandKitDraft) => {
  const candidateLogo = draft.logoUrl.trim();

  const parsedLogo =
    candidateLogo === ""
      ? null
      : decodeBrandKit({
          ...DEFAULT_BRAND_KIT,
          logoUrl: candidateLogo,
        });

  const safeLogoUrl =
    parsedLogo !== null && Result.isSuccess(parsedLogo)
      ? parsedLogo.success.logoUrl
      : null;

  const safeLinks: { readonly label: string; readonly url: string }[] = [];

  for (const link of draft.socialLinks) {
    const checked = decodeBrandKit({
      ...DEFAULT_BRAND_KIT,
      socialLinks: [{ label: link.label.trim(), url: link.url.trim() }],
    });

    if (Result.isSuccess(checked) && checked.success.socialLinks[0]) {
      safeLinks.push(checked.success.socialLinks[0]);
    }
  }

  return {
    accentColor: validHexColorOrFallback(
      draft.accentColor,
      DEFAULT_BRAND_KIT.accentColor
    ),
    backgroundColor: validHexColorOrFallback(
      draft.backgroundColor,
      DEFAULT_BRAND_KIT.backgroundColor
    ),
    enforceBrandInCheck: draft.enforceBrandInCheck,
    fontFamily: draft.fontFamily,
    footerAddress:
      draft.footerAddress.trim() === "" ? null : draft.footerAddress.trim(),
    lockEmailStyleForMembers: draft.lockEmailStyleForMembers,
    logoUrl: safeLogoUrl,
    maxHtmlKilobytes: draft.maxHtmlKilobytes,
    primaryColor: validHexColorOrFallback(
      draft.primaryColor,
      DEFAULT_BRAND_KIT.primaryColor
    ),
    socialLinks: safeLinks,
    textColor: validHexColorOrFallback(
      draft.textColor,
      DEFAULT_BRAND_KIT.textColor
    ),
  } satisfies BrandKit;
};

const BrandGuardrailsEditable = ({
  draft,
  enforceSwitchId,
  enforceSwitchLabelId,
  hasBrandKit,
  lockStyleSwitchId,
  lockStyleSwitchLabelId,
  maxHtmlLabelId,
  maxHtmlOptions,
  previewStyles,
  updateDraft,
  updateError,
  validationError,
  validationErrorId,
}: {
  readonly draft: BrandKitDraft;
  readonly enforceSwitchId: string;
  readonly enforceSwitchLabelId: string;
  readonly hasBrandKit: boolean;
  readonly lockStyleSwitchId: string;
  readonly lockStyleSwitchLabelId: string;
  readonly maxHtmlLabelId: string;
  readonly maxHtmlOptions: ReturnType<typeof buildMaxHtmlSelectItems>;
  readonly previewStyles: ReturnType<typeof resolveBrandKitStyles>;
  readonly updateDraft: (
    updater: (prev: BrandKitDraft) => BrandKitDraft
  ) => void;
  readonly updateError: Error | null;
  readonly validationError: BrandKitValidationError | null;
  readonly validationErrorId: string;
}) => (
  <div className="flex flex-col">
    {hasBrandKit ? null : (
      <p className="pb-4 text-xs text-kumo-subtle">
        Guardrails stay off until you save a Brand Kit.
      </p>
    )}
    <div className="flex flex-col divide-y divide-kumo-hairline">
      <GuardrailToggleRow
        checked={draft.enforceBrandInCheck}
        description="Flags off-brand hex values and font stacks in Campaign Studio and Templates, suggesting the nearest approved Brand Kit token."
        id={enforceSwitchId}
        label="Require brand colors and fonts in Check Mode"
        labelId={enforceSwitchLabelId}
        onCheckedChange={(enforceBrandInCheck) =>
          updateDraft((prev) => ({ ...prev, enforceBrandInCheck }))
        }
      />

      <GuardrailToggleRow
        checked={draft.lockEmailStyleForMembers}
        description="Hides global colors, typography, and button corners in the visual editor for members. Owners and admins keep full access."
        id={lockStyleSwitchId}
        label="Lock email style panel for non-admins"
        labelId={lockStyleSwitchLabelId}
        onCheckedChange={(lockEmailStyleForMembers) =>
          updateDraft((prev) => ({
            ...prev,
            lockEmailStyleForMembers,
          }))
        }
      />

      <div className="flex flex-col gap-2 py-4">
        <div className="flex flex-col gap-1">
          <span
            className="text-sm font-medium text-kumo-strong"
            id={maxHtmlLabelId}
          >
            Maximum email HTML size
          </span>
          <p className="text-xs text-kumo-subtle">
            Warn in Check Mode before Gmail clips the rendered message.
          </p>
        </div>
        <LabeledSelect
          aria-labelledby={maxHtmlLabelId}
          className="w-full"
          items={maxHtmlOptions.items}
          onValueChange={(value) => {
            if (value === MAX_HTML_NONE_VALUE) {
              updateDraft((prev) => ({
                ...prev,
                maxHtmlKilobytes: null,
              }));

              return;
            }

            const parsedKb = Number(value);

            if (Number.isInteger(parsedKb)) {
              updateDraft((prev) => ({
                ...prev,
                maxHtmlKilobytes: parsedKb,
              }));
            }
          }}
          touchTall
          value={
            draft.maxHtmlKilobytes === null
              ? MAX_HTML_NONE_VALUE
              : String(draft.maxHtmlKilobytes)
          }
        >
          <LabeledSelect.Option value={MAX_HTML_NONE_VALUE}>
            Gmail default (102 KB)
          </LabeledSelect.Option>
          {maxHtmlOptions.values.map((kb) => (
            <LabeledSelect.Option key={kb} value={String(kb)}>
              {formatMaxHtmlOptionLabel(kb)}
            </LabeledSelect.Option>
          ))}
        </LabeledSelect>
      </div>

      <DerivedTokensStrip styles={previewStyles} />
    </div>

    {validationError === null ? null : (
      <div className="pt-4" id={validationErrorId}>
        <Banner role="alert" title={validationError.message} variant="error" />
      </div>
    )}

    {updateError === null ? null : (
      <div className="pt-4">
        <Banner
          role="alert"
          title={brandKitErrorMessage(updateError)}
          variant="error"
        />
      </div>
    )}
  </div>
);

/**
 * Organization Settings Brand Kit tab: configures logo, hex color tokens,
 * email-safe font stack, optional brand footer address, social links, and
 * Check Mode guardrails applied across Markdown and visual email authoring.
 */
export const BrandKitTab = ({
  organization,
}: {
  readonly organization: Organization;
}) => {
  const t = useT("settings");
  const canManage = hasRole(organization.role, "admin");
  const update = useUpdateBrandKit(organization.id);
  const toasts = useConfirmationToast();
  const formId = useId();
  const primaryId = useId();
  const accentId = useId();
  const bgId = useId();
  const textId = useId();
  const logoId = useId();
  const addressId = useId();
  const enforceSwitchId = useId();
  const enforceSwitchLabelId = useId();
  const lockStyleSwitchId = useId();
  const lockStyleSwitchLabelId = useId();
  const maxHtmlLabelId = useId();
  const validationErrorId = useId();
  const logoInputRef = useRef<HTMLInputElement>(null);
  const primaryInputRef = useRef<HTMLInputElement>(null);
  const accentInputRef = useRef<HTMLInputElement>(null);
  const bgInputRef = useRef<HTMLInputElement>(null);
  const textInputRef = useRef<HTMLInputElement>(null);
  const addressInputRef = useRef<HTMLInputElement>(null);
  const socialInputRefs = useRef(new Map<string, HTMLInputElement>());

  const sourceDraft = useMemo(
    () => initialDraftFrom(organization.brandKit),
    [organization.brandKit]
  );

  const { draft, markSaved, setDraft } = useSyncedDraft(sourceDraft, {
    isEqual: brandKitDraftEquals,
    resetKey: organization.id,
  });

  const nextLinkKeyRef = useRef(0);

  const [validationError, setValidationError] =
    useState<BrandKitValidationError | null>(null);

  const updateDraft = (updater: (prev: BrandKitDraft) => BrandKitDraft) => {
    setDraft(updater);
    setValidationError(null);

    if (update.isError && !update.isPending) {
      update.reset();
    }
  };

  const focusInvalidField = (field: BrandKitFieldKey | null) => {
    focusBrandKitField(field, {
      accent: accentInputRef,
      address: addressInputRef,
      bg: bgInputRef,
      logo: logoInputRef,
      primary: primaryInputRef,
      social: socialInputRefs,
      text: textInputRef,
    });
  };

  const previewBrandKit = useMemo(() => buildPreviewBrandKit(draft), [draft]);

  const previewStyles = useMemo(
    () => resolveBrandKitStyles(previewBrandKit),
    [previewBrandKit]
  );

  const maxHtmlOptions = useMemo(
    () => buildMaxHtmlSelectItems(draft.maxHtmlKilobytes),
    [draft.maxHtmlKilobytes]
  );

  const previewHtml = useMemo(
    () =>
      renderMarkdownEmailHtml(
        `## Product update\n\nHere is how your **Brand Kit** styles Markdown emails with your primary button and [accent links](https://example.com).\n\n[[Explore the release]](https://example.com)`,
        {
          brandKit: previewBrandKit,
          organizationName: organization.name,
        }
      ),
    [organization.name, previewBrandKit]
  );

  const handleSave = (event: React.FormEvent) => {
    event.preventDefault();

    if (!canManage || update.isPending) {
      return;
    }

    setValidationError(null);

    const { candidate, socialLinkDraftIndices } = buildBrandKitCandidate(draft);

    const parsed = decodeBrandKit(candidate);

    if (Result.isFailure(parsed)) {
      const nextError = validateBrandKitDraft(
        candidate,
        socialLinkDraftIndices
      ) ?? {
        field: null,
        message: "Check your Brand Kit colors, logo URL, and social links.",
      };

      setValidationError(nextError);
      focusInvalidField(nextError.field);

      return;
    }

    update.mutate(parsed.success, {
      onSuccess: (savedOrg) => {
        markSaved(initialDraftFrom(savedOrg.brandKit));
        toasts.add({ title: "Saved brand kit" });
      },
    });
  };

  const handleReset = () => {
    if (!canManage || update.isPending) {
      return;
    }

    setValidationError(null);
    update.mutate(null, {
      onSuccess: () => {
        markSaved(initialDraftFrom(null));
        toasts.add({ title: "Reset brand kit to defaults" });
      },
    });
  };

  const updateSocialLink = (
    index: number,
    patch: Partial<EditableSocialLink>
  ) => {
    updateDraft((prev) => ({
      ...prev,
      socialLinks: prev.socialLinks.map((item, idx) =>
        idx === index ? { ...item, ...patch } : item
      ),
    }));
  };

  return (
    <form
      className="flex flex-col"
      id={formId}
      noValidate
      onSubmit={handleSave}
    >
      <SettingsSection
        about={t("brandKitIdentityAbout")}
        title={t("brandKitIdentityTitle")}
      >
        {canManage ? (
          <div className="flex flex-col gap-5">
            <div className="flex flex-col gap-1.5">
              <label
                className="text-sm font-medium text-kumo-strong"
                htmlFor={logoId}
              >
                {t("brandKitLogoUrlLabel")}
              </label>
              <Input
                aria-describedby={
                  validationError?.field === "logoUrl"
                    ? validationErrorId
                    : undefined
                }
                aria-invalid={
                  validationError?.field === "logoUrl" ? true : undefined
                }
                aria-label={t("brandKitLogoUrlLabel")}
                className={FIELD_CLASS}
                id={logoId}
                onValueChange={(logoUrl) =>
                  updateDraft((prev) => ({ ...prev, logoUrl }))
                }
                placeholder="https://cdn.example.com/logo.png"
                ref={logoInputRef}
                value={draft.logoUrl}
              />
              <p className="text-xs text-kumo-subtle">
                Use an https:// URL or a Mailquilt uploaded image path
                (/images/...).
              </p>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <ColorSwatchField
                disabled={false}
                errorId={validationErrorId}
                id={primaryId}
                inputRef={primaryInputRef}
                invalid={validationError?.field === "primaryColor"}
                label={t("brandKitPrimaryColorLabel")}
                onChange={(primaryColor) =>
                  updateDraft((prev) => ({ ...prev, primaryColor }))
                }
                value={draft.primaryColor}
              />
              <ColorSwatchField
                disabled={false}
                errorId={validationErrorId}
                id={accentId}
                inputRef={accentInputRef}
                invalid={validationError?.field === "accentColor"}
                label={t("brandKitAccentColorLabel")}
                onChange={(accentColor) =>
                  updateDraft((prev) => ({ ...prev, accentColor }))
                }
                value={draft.accentColor}
              />
              <ColorSwatchField
                disabled={false}
                errorId={validationErrorId}
                id={bgId}
                inputRef={bgInputRef}
                invalid={validationError?.field === "backgroundColor"}
                label={t("brandKitBackgroundColorLabel")}
                onChange={(backgroundColor) =>
                  updateDraft((prev) => ({ ...prev, backgroundColor }))
                }
                value={draft.backgroundColor}
              />
              <ColorSwatchField
                disabled={false}
                errorId={validationErrorId}
                id={textId}
                inputRef={textInputRef}
                invalid={validationError?.field === "textColor"}
                label={t("brandKitTextColorLabel")}
                onChange={(textColor) =>
                  updateDraft((prev) => ({ ...prev, textColor }))
                }
                value={draft.textColor}
              />
            </div>

            <LabeledSelect
              className="w-full"
              items={BRAND_KIT_FONT_LABELS}
              label={t("brandKitFontStackLabel")}
              onValueChange={(value) => {
                const matched = BRAND_KIT_FONT_FAMILIES.find(
                  (family) => family === value
                );

                if (matched !== undefined) {
                  updateDraft((prev) => ({
                    ...prev,
                    fontFamily: matched,
                  }));
                }
              }}
              touchTall
              value={draft.fontFamily}
            >
              {BRAND_KIT_FONT_FAMILIES.map((family) => (
                <LabeledSelect.Option key={family} value={family}>
                  {BRAND_KIT_FONT_LABELS[family]}
                </LabeledSelect.Option>
              ))}
            </LabeledSelect>

            <div className="flex flex-col gap-1.5">
              <label
                className="text-sm font-medium text-kumo-strong"
                htmlFor={addressId}
              >
                {t("brandKitFooterLineLabel")}
              </label>
              <Input
                aria-describedby={
                  validationError?.field === "footerAddress"
                    ? validationErrorId
                    : undefined
                }
                aria-invalid={
                  validationError?.field === "footerAddress" ? true : undefined
                }
                aria-label={t("brandKitFooterLineLabel")}
                className={FIELD_CLASS}
                id={addressId}
                onValueChange={(footerAddress) =>
                  updateDraft((prev) => ({ ...prev, footerAddress }))
                }
                placeholder="Acme Inc., 123 Main St, Austin, TX"
                ref={addressInputRef}
                value={draft.footerAddress}
              />
            </div>

            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-medium text-kumo-strong">
                  {t("brandKitSocialLinksLabel", {
                    count: draft.socialLinks.length,
                    max: MAX_BRAND_KIT_SOCIAL_LINKS,
                  })}
                </span>
                {draft.socialLinks.length < MAX_BRAND_KIT_SOCIAL_LINKS ? (
                  <Button
                    className="h-8 max-sm:h-10 max-sm:text-base"
                    onClick={() => {
                      nextLinkKeyRef.current += 1;
                      const newKey = `new-${nextLinkKeyRef.current}`;

                      updateDraft((prev) => ({
                        ...prev,
                        socialLinks: [
                          ...prev.socialLinks,
                          { key: newKey, label: "", url: "" },
                        ],
                      }));
                    }}
                    size="sm"
                    type="button"
                    variant="secondary"
                  >
                    <PlusIcon
                      aria-hidden="true"
                      className="size-3.5 shrink-0"
                    />
                    {t("brandKitAddLink")}
                  </Button>
                ) : null}
              </div>

              {draft.socialLinks.length === 0 ? (
                <p className="text-xs text-kumo-subtle">
                  Add up to {MAX_BRAND_KIT_SOCIAL_LINKS} https:// links shown in
                  Markdown email footers.
                </p>
              ) : (
                <div className="flex flex-col gap-2">
                  {draft.socialLinks.map((link, index) => {
                    const labelKey: BrandKitFieldKey = `socialLinks.${index}.label`;
                    const urlKey: BrandKitFieldKey = `socialLinks.${index}.url`;
                    const labelInvalid = validationError?.field === labelKey;
                    const urlInvalid = validationError?.field === urlKey;

                    return (
                      <div
                        className="grid grid-cols-1 gap-2 sm:grid-cols-[10rem_1fr_auto]"
                        key={link.key}
                      >
                        <Input
                          aria-describedby={
                            labelInvalid ? validationErrorId : undefined
                          }
                          aria-invalid={labelInvalid ? true : undefined}
                          aria-label={`Social link ${index + 1} label`}
                          className={FIELD_CLASS}
                          onValueChange={(label) =>
                            updateSocialLink(index, { label })
                          }
                          placeholder="Website"
                          ref={(node) => {
                            if (node === null) {
                              socialInputRefs.current.delete(labelKey);
                            } else {
                              socialInputRefs.current.set(labelKey, node);
                            }
                          }}
                          value={link.label}
                        />
                        <Input
                          aria-describedby={
                            urlInvalid ? validationErrorId : undefined
                          }
                          aria-invalid={urlInvalid ? true : undefined}
                          aria-label={`Social link ${index + 1} URL`}
                          className={FIELD_CLASS}
                          onValueChange={(url) =>
                            updateSocialLink(index, { url })
                          }
                          placeholder="https://example.com"
                          ref={(node) => {
                            if (node === null) {
                              socialInputRefs.current.delete(urlKey);
                            } else {
                              socialInputRefs.current.set(urlKey, node);
                            }
                          }}
                          value={link.url}
                        />
                        <Button
                          aria-label={`Remove social link ${index + 1}`}
                          className="h-[38px] w-[38px] justify-center px-0 max-sm:h-11 max-sm:w-full max-sm:px-3 max-sm:text-base pointer-coarse:h-11 pointer-coarse:min-w-11"
                          onClick={() =>
                            updateDraft((prev) => ({
                              ...prev,
                              socialLinks: prev.socialLinks.filter(
                                (_, idx) => idx !== index
                              ),
                            }))
                          }
                          size="sm"
                          type="button"
                          variant="ghost"
                        >
                          <TrashIcon
                            aria-hidden="true"
                            className="size-4 shrink-0 text-kumo-danger"
                          />
                          <span className="text-kumo-danger sm:hidden">
                            {t("brandKitRemoveLink")}
                          </span>
                        </Button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        ) : (
          <ReadOnlyBrandIdentity styles={previewStyles} />
        )}
      </SettingsSection>

      <SettingsSection
        about={t("brandKitGuardrailsAbout")}
        footer={
          canManage ? (
            <BrandKitFormFooter
              busy={update.isPending}
              formId={formId}
              hasBrandKit={organization.brandKit !== null}
              onReset={handleReset}
            />
          ) : undefined
        }
        title={t("brandKitGuardrailsTitle")}
      >
        {canManage ? (
          <BrandGuardrailsEditable
            draft={draft}
            enforceSwitchId={enforceSwitchId}
            enforceSwitchLabelId={enforceSwitchLabelId}
            hasBrandKit={organization.brandKit !== null}
            lockStyleSwitchId={lockStyleSwitchId}
            lockStyleSwitchLabelId={lockStyleSwitchLabelId}
            maxHtmlLabelId={maxHtmlLabelId}
            maxHtmlOptions={maxHtmlOptions}
            previewStyles={previewStyles}
            updateDraft={updateDraft}
            updateError={update.isError ? update.error : null}
            validationError={validationError}
            validationErrorId={validationErrorId}
          />
        ) : (
          <ReadOnlyBrandGuardrails
            draft={draft}
            hasBrandKit={organization.brandKit !== null}
            styles={previewStyles}
          />
        )}
      </SettingsSection>

      <SettingsSection
        about={`Live email header, button, and link preview rendered with ${BRAND_KIT_FONT_LABELS[previewStyles.fontFamily]}.`}
        title={t("brandKitPreviewTitle")}
      >
        <div className="overflow-hidden rounded-lg border border-kumo-hairline bg-kumo-recessed">
          <iframe
            className="block h-72 w-full border-0"
            sandbox=""
            srcDoc={previewHtml}
            title="Brand kit email preview"
          />
        </div>
      </SettingsSection>
    </form>
  );
};
