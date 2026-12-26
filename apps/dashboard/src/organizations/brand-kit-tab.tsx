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
import { Result, Schema } from "effect";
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
  id,
  label,
  onChange,
  value,
}: {
  readonly disabled: boolean;
  readonly id: string;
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
          aria-label={label}
          className="h-9 w-full font-mono max-sm:h-11 max-sm:text-lg pointer-coarse:h-11 pointer-coarse:text-lg"
          disabled={disabled}
          id={id}
          onValueChange={onChange}
          placeholder="#111113"
          value={value}
        />
      </div>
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

  const sourceDraft = useMemo(
    () => initialDraftFrom(organization.brandKit),
    [organization.brandKit]
  );

  const { draft, markSaved, setDraft } = useSyncedDraft(sourceDraft, {
    isEqual: brandKitDraftEquals,
    resetKey: organization.id,
  });

  const nextLinkKeyRef = useRef(0);
  const [validationError, setValidationError] = useState<string | null>(null);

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

    const parsed = decodeBrandKit({
      accentColor: draft.accentColor.trim(),
      backgroundColor: draft.backgroundColor.trim(),
      fontFamily: draft.fontFamily,
      footerAddress:
        draft.footerAddress.trim() === "" ? null : draft.footerAddress.trim(),
      logoUrl: draft.logoUrl.trim() === "" ? null : draft.logoUrl.trim(),
      primaryColor: draft.primaryColor.trim(),
      socialLinks: draft.socialLinks
        .filter((link) => link.label.trim() !== "" || link.url.trim() !== "")
        .map((link) => ({
          label: link.label.trim(),
          url: link.url.trim(),
        })),
      textColor: draft.textColor.trim(),
    });

    if (Result.isFailure(parsed)) {
      setValidationError(
        parsed.failure.message.split("\n")[0] ??
          "Check your Brand Kit colors, logo URL, and social links."
      );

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
    setDraft((prev) => ({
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
          canManage ? (
            <div className="flex flex-wrap items-center gap-2">
              {organization.brandKit === null ? null : (
                <Button
                  disabled={update.isPending}
                  onClick={handleReset}
                  type="button"
                  variant="secondary"
                >
                  Reset defaults
                </Button>
              )}
              <BusyButton
                busy={update.isPending}
                busyLabel="Saving…"
                form={formId}
                type="submit"
                variant="primary"
              >
                Save brand kit
              </BusyButton>
            </div>
          ) : undefined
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
              aria-label="Logo URL (optional)"
              className={FIELD_CLASS}
              disabled={!canManage}
              id={logoId}
              onValueChange={(logoUrl) =>
                setDraft((prev) => ({ ...prev, logoUrl }))
              }
              placeholder="https://cdn.example.com/logo.png"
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
              id={primaryId}
              label="Primary color"
              onChange={(primaryColor) =>
                setDraft((prev) => ({ ...prev, primaryColor }))
              }
              value={draft.primaryColor}
            />
            <ColorSwatchField
              disabled={!canManage}
              id={accentId}
              label="Accent color"
              onChange={(accentColor) =>
                setDraft((prev) => ({ ...prev, accentColor }))
              }
              value={draft.accentColor}
            />
            <ColorSwatchField
              disabled={!canManage}
              id={bgId}
              label="Background color"
              onChange={(backgroundColor) =>
                setDraft((prev) => ({ ...prev, backgroundColor }))
              }
              value={draft.backgroundColor}
            />
            <ColorSwatchField
              disabled={!canManage}
              id={textId}
              label="Body text color"
              onChange={(textColor) =>
                setDraft((prev) => ({ ...prev, textColor }))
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
                setDraft((prev) => ({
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
              aria-label="Brand footer line (optional)"
              className={FIELD_CLASS}
              disabled={!canManage}
              id={addressId}
              onValueChange={(footerAddress) =>
                setDraft((prev) => ({ ...prev, footerAddress }))
              }
              placeholder="Acme Inc., 123 Main St, Austin, TX"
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

                    setDraft((prev) => ({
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
                {draft.socialLinks.map((link, index) => (
                  <div
                    className="grid grid-cols-1 gap-2 sm:grid-cols-[10rem_1fr_auto]"
                    key={link.key}
                  >
                    <Input
                      aria-label={`Social link ${index + 1} label`}
                      className={FIELD_CLASS}
                      disabled={!canManage}
                      onValueChange={(label) =>
                        updateSocialLink(index, { label })
                      }
                      placeholder="Website"
                      value={link.label}
                    />
                    <Input
                      aria-label={`Social link ${index + 1} URL`}
                      className={FIELD_CLASS}
                      disabled={!canManage}
                      onValueChange={(url) => updateSocialLink(index, { url })}
                      placeholder="https://example.com"
                      value={link.url}
                    />
                    {canManage ? (
                      <Button
                        aria-label={`Remove social link ${index + 1}`}
                        className="h-[38px] w-[38px] justify-center px-0 max-sm:h-11 max-sm:w-full max-sm:px-3 max-sm:text-base pointer-coarse:h-11 pointer-coarse:min-w-11"
                        onClick={() =>
                          setDraft((prev) => ({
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
                ))}
              </div>
            )}
          </div>

          {validationError === null ? null : (
            <Banner role="alert" title={validationError} variant="error" />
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
