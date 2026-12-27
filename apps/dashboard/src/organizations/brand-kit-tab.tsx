import { Banner, Button, Input } from "@cloudflare/kumo";
import {
  BRAND_KIT_FONT_FAMILIES,
  BRAND_KIT_FONT_LABELS,
  BrandKitSchema,
  DEFAULT_BRAND_KIT,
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
import { useSyncedDraft } from "../forms/use-synced-draft.ts";
import { PlusIcon, TrashIcon } from "../icons/icons.tsx";
import { BusyButton } from "../layout/busy-button.tsx";
import { SettingsSection } from "../layout/settings-section.tsx";
import { useConfirmationToast } from "../layout/toast.tsx";
import { useUpdateBrandKit } from "./organizations.tsx";

const decodeBrandKit = Schema.decodeUnknownResult(BrandKitSchema);
const standardBrandKit = Schema.toStandardSchemaV1(BrandKitSchema);

const BRAND_KIT_FIELD_LABEL_MAP = new Map<string, string>([
  ["accentColor", "Accent color"],
  ["backgroundColor", "Background color"],
  ["fontFamily", "Email font stack"],
  ["footerAddress", "Brand footer line"],
  ["logoUrl", "Logo URL"],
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
  readonly fontFamily: BrandKit["fontFamily"];
  readonly footerAddress: string | null;
  readonly logoUrl: string | null;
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
    fontFamily: effective.fontFamily,
    footerAddress: effective.footerAddress ?? "",
    logoUrl: effective.logoUrl ?? "",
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
  left.fontFamily === right.fontFamily &&
  left.footerAddress === right.footerAddress &&
  left.logoUrl === right.logoUrl &&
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
      fontFamily: draft.fontFamily,
      footerAddress:
        draft.footerAddress.trim() === "" ? null : draft.footerAddress.trim(),
      logoUrl: draft.logoUrl.trim() === "" ? null : draft.logoUrl.trim(),
      primaryColor: draft.primaryColor.trim(),
      socialLinks,
      textColor: draft.textColor.trim(),
    } satisfies BrandKitCandidate,
    socialLinkDraftIndices,
  };
};

const BrandKitFormFooter = ({
  busy,
  canManage,
  formId,
  hasBrandKit,
  onReset,
}: {
  readonly busy: boolean;
  readonly canManage: boolean;
  readonly formId: string;
  readonly hasBrandKit: boolean;
  readonly onReset: () => void;
}) => {
  if (!canManage) {
    return null;
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      {hasBrandKit ? (
        <Button
          disabled={busy}
          onClick={onReset}
          type="button"
          variant="secondary"
        >
          Reset defaults
        </Button>
      ) : null}
      <BusyButton
        busy={busy}
        busyLabel="Saving…"
        form={formId}
        type="submit"
        variant="primary"
      >
        Save brand kit
      </BusyButton>
    </div>
  );
};

/**
 * Organization Settings Brand Kit tab: configures logo, hex color tokens,
 * email-safe font stack, optional brand footer address, and social links
 * applied as defaults in Mailquilt's Markdown and visual email renderers.
 */
export const BrandKitTab = ({
  organization,
}: {
  readonly organization: Organization;
}) => {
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

  const previewBrandKit = useMemo<BrandKit>(() => {
    const validColor = (value: string, fallback: string) =>
      /^#[0-9a-fA-F]{6}$/u.test(value.trim()) ? value.trim() : fallback;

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
      accentColor: validColor(draft.accentColor, DEFAULT_BRAND_KIT.accentColor),
      backgroundColor: validColor(
        draft.backgroundColor,
        DEFAULT_BRAND_KIT.backgroundColor
      ),
      fontFamily: draft.fontFamily,
      footerAddress:
        draft.footerAddress.trim() === "" ? null : draft.footerAddress.trim(),
      logoUrl: safeLogoUrl,
      primaryColor: validColor(
        draft.primaryColor,
        DEFAULT_BRAND_KIT.primaryColor
      ),
      socialLinks: safeLinks,
      textColor: validColor(draft.textColor, DEFAULT_BRAND_KIT.textColor),
    };
  }, [draft]);

  const previewStyles = useMemo(
    () => resolveBrandKitStyles(previewBrandKit),
    [previewBrandKit]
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
    <div className="flex flex-col">
      <SettingsSection
        about="Applied automatically as defaults in Markdown emails and visual starters. Every color must be a 6-digit hex value and links must use https://."
        footer={
          <BrandKitFormFooter
            busy={update.isPending}
            canManage={canManage}
            formId={formId}
            hasBrandKit={organization.brandKit !== null}
            onReset={handleReset}
          />
        }
        title="Brand identity"
      >
        <form
          className="flex flex-col gap-5"
          id={formId}
          noValidate
          onSubmit={handleSave}
        >
          <div className="flex flex-col gap-1.5">
            <label
              className="text-sm font-medium text-kumo-strong"
              htmlFor={logoId}
            >
              Logo URL (optional)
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
              aria-label="Logo URL (optional)"
              className={FIELD_CLASS}
              disabled={!canManage}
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
              disabled={!canManage}
              errorId={validationErrorId}
              id={primaryId}
              inputRef={primaryInputRef}
              invalid={validationError?.field === "primaryColor"}
              label="Primary color"
              onChange={(primaryColor) =>
                updateDraft((prev) => ({ ...prev, primaryColor }))
              }
              value={draft.primaryColor}
            />
            <ColorSwatchField
              disabled={!canManage}
              errorId={validationErrorId}
              id={accentId}
              inputRef={accentInputRef}
              invalid={validationError?.field === "accentColor"}
              label="Accent color"
              onChange={(accentColor) =>
                updateDraft((prev) => ({ ...prev, accentColor }))
              }
              value={draft.accentColor}
            />
            <ColorSwatchField
              disabled={!canManage}
              errorId={validationErrorId}
              id={bgId}
              inputRef={bgInputRef}
              invalid={validationError?.field === "backgroundColor"}
              label="Background color"
              onChange={(backgroundColor) =>
                updateDraft((prev) => ({ ...prev, backgroundColor }))
              }
              value={draft.backgroundColor}
            />
            <ColorSwatchField
              disabled={!canManage}
              errorId={validationErrorId}
              id={textId}
              inputRef={textInputRef}
              invalid={validationError?.field === "textColor"}
              label="Body text color"
              onChange={(textColor) =>
                updateDraft((prev) => ({ ...prev, textColor }))
              }
              value={draft.textColor}
            />
          </div>

          <LabeledSelect
            disabled={!canManage}
            items={BRAND_KIT_FONT_LABELS}
            label="Email font stack"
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
              Brand footer line (optional)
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
              aria-label="Brand footer line (optional)"
              className={FIELD_CLASS}
              disabled={!canManage}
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
                Social links ({draft.socialLinks.length}/
                {MAX_BRAND_KIT_SOCIAL_LINKS})
              </span>
              {canManage &&
              draft.socialLinks.length < MAX_BRAND_KIT_SOCIAL_LINKS ? (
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
                  <PlusIcon aria-hidden="true" className="size-3.5 shrink-0" />
                  Add link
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
                        disabled={!canManage}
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
                        disabled={!canManage}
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
                      {canManage ? (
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
                            Remove link
                          </span>
                        </Button>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {validationError === null ? null : (
            <div id={validationErrorId}>
              <Banner
                role="alert"
                title={validationError.message}
                variant="error"
              />
            </div>
          )}

          {update.isError ? (
            <Banner
              role="alert"
              title={brandKitErrorMessage(update.error)}
              variant="error"
            />
          ) : null}

          {canManage ? null : (
            <p className="text-sm text-kumo-subtle">
              Only an organization owner or admin can change the brand kit.
            </p>
          )}
        </form>
      </SettingsSection>

      <SettingsSection
        about={`Live email header, button, and link preview rendered with ${BRAND_KIT_FONT_LABELS[previewStyles.fontFamily]}.`}
        title="Live preview"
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
    </div>
  );
};
