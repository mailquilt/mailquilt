import {
  ContactIdSchema,
  findLastClosingBodyIndex,
  isRtlLocale,
  normalizeLegalFooter,
  normalizePreheaderText,
  postalAddressLine,
  renderMergeTagsHtml,
  renderMergeTagsSubject,
  withFooterHtml,
  withPreheaderHtml,
} from "@repo/domain";
import type {
  AbVariantId,
  CampaignId,
  Contact,
  Organization,
  RecipientLocale,
  Sender,
} from "@repo/domain";
import { useMemo, useState } from "react";

import { estimatePlainText } from "../templates/plain-text.ts";
import { useContactPicker } from "./campaign-contact-picker.ts";
import { useCampaignPreview } from "./campaigns-api.ts";
import { ContactPickerSelect, ContactPickerStatus } from "./contact-picker.tsx";
import { EmailPreview } from "./email-preview.tsx";

const SAMPLE_EMAIL = "preview@example.com";
const ADDRESS_SLOT = "Your postal address goes here";

const DASHED_SLOT =
  "display:inline-block;padding:2px 10px;border:1.5px dashed #a1a1aa;border-radius:6px";

const FOOTER_STYLE =
  "font-family:Arial,sans-serif;font-size:13px;line-height:1.5;color:#52525b;text-align:center";

const addressSlotParagraph = (bottomMargin: "0" | "32px") =>
  `<p dir="ltr" lang="en" style="margin:6px 0 ${bottomMargin};${FOOTER_STYLE}"><span style="${DASHED_SLOT};direction:ltr;unicode-bidi:isolate">${ADDRESS_SLOT}</span></p>`;

export type PreviewViewport = "desktop" | "mobile";

export type PreviewTheme = "dark" | "light";

export type PreviewFormat = "html" | "text";

const replaceLast = (text: string, search: string, replacement: string) => {
  const at = text.lastIndexOf(search);

  if (at === -1) {
    return text;
  }

  return `${text.slice(0, at)}${replacement}${text.slice(at + search.length)}`;
};

/**
 * Appends the Campaign footer for previewing: the Organization's postal
 * address when set, or the preview-only dashed placeholder slot when absent.
 */
export const appendPreviewFooter = (
  html: string,
  organization: Organization,
  locale?: RecipientLocale
) => {
  const effectiveLocale = locale ?? organization.recipientLocale;

  if (organization.postalAddress === null) {
    return replaceLast(
      withFooterHtml(html, {
        addressLine: ADDRESS_SLOT,
        legalFooter: organization.legalFooter,
        locale: effectiveLocale,
        preferencesUrl: "#",
        unsubscribeUrl: "#",
      }),
      `>${ADDRESS_SLOT}</p>`,
      `><span dir="ltr" lang="en" style="${DASHED_SLOT};direction:ltr;unicode-bidi:isolate">${ADDRESS_SLOT}</span></p>`
    );
  }

  return withFooterHtml(html, {
    addressLine: postalAddressLine(
      organization.name,
      organization.postalAddress
    ),
    legalFooter: organization.legalFooter,
    locale: effectiveLocale,
    preferencesUrl: "#",
    unsubscribeUrl: "#",
  });
};

const hasRenderedAddressFooter = (html: string) => {
  const withAddressUnsubscribeMarker = `style="margin:32px 0 0;${FOOTER_STYLE}`;
  const addressParagraphMarker = `style="margin:6px 0 `;
  const footerStart = html.lastIndexOf(withAddressUnsubscribeMarker);

  if (footerStart === -1) {
    return false;
  }

  const footerEnd = html.indexOf("</p>", footerStart);

  if (footerEnd === -1) {
    return false;
  }

  const afterParagraph = footerEnd + "</p>".length;

  return html
    .slice(afterParagraph)
    .trimStart()
    .includes(addressParagraphMarker);
};

const withMissingAddressSlot = (html: string, organization: Organization) => {
  if (
    organization.postalAddress !== null ||
    html.includes(`>${ADDRESS_SLOT}</span></p>`) ||
    hasRenderedAddressFooter(html)
  ) {
    return html;
  }

  const noAddressFooterMarker = `style="margin:32px 0 32px;${FOOTER_STYLE}`;
  const noAddressStart = html.lastIndexOf(noAddressFooterMarker);

  if (noAddressStart !== -1) {
    const footerEnd = html.indexOf("</p>", noAddressStart);

    if (footerEnd !== -1) {
      const afterParagraph = footerEnd + "</p>".length;
      const adjustedMarker = `style="margin:32px 0 0;${FOOTER_STYLE}`;

      return `${html.slice(0, noAddressStart)}${adjustedMarker}${html.slice(noAddressStart + noAddressFooterMarker.length, afterParagraph)}${addressSlotParagraph("32px")}${html.slice(afterParagraph)}`;
    }
  }

  const compactUnsubscribeMarker = `style="margin:32px 0 0;${FOOTER_STYLE}`;
  const compactStart = html.lastIndexOf(compactUnsubscribeMarker);

  if (compactStart !== -1) {
    const footerEnd = html.indexOf("</p>", compactStart);

    if (footerEnd !== -1) {
      const afterParagraph = footerEnd + "</p>".length;

      return `${html.slice(0, afterParagraph)}${addressSlotParagraph("0")}${html.slice(afterParagraph)}`;
    }
  }

  const bodyClose = findLastClosingBodyIndex(html);

  return bodyClose === undefined
    ? `${html}${addressSlotParagraph("32px")}`
    : `${html.slice(0, bodyClose)}${addressSlotParagraph("32px")}${html.slice(bodyClose)}`;
};

const withMissingAddressSlotText = (
  text: string,
  organization: Organization,
  serverHasAddressFooter: boolean
) => {
  if (
    organization.postalAddress !== null ||
    serverHasAddressFooter ||
    text.includes(ADDRESS_SLOT)
  ) {
    return text;
  }

  const legalLines = normalizeLegalFooter(organization.legalFooter);

  if (legalLines !== null) {
    const trailingLegal = `\n\n${legalLines.join("\n")}`;

    if (text.endsWith(trailingLegal)) {
      return `${text.slice(0, text.length - trailingLegal.length)}\n\n${ADDRESS_SLOT}${trailingLegal}`;
    }
  }

  return `${text}\n\n${ADDRESS_SLOT}`;
};

const firstFieldHint = (contact: Contact | undefined) => {
  if (contact === undefined) {
    return;
  }

  for (const [key, value] of Object.entries(contact.fields)) {
    if (value !== null && value !== undefined && String(value).trim() !== "") {
      return `${key}: ${String(value)}`;
    }
  }
};

const SEGMENT_GROUP =
  "inline-flex h-8 items-center rounded-lg border border-kumo-hairline bg-kumo-recessed p-0.5";

const COMPACT_SEGMENT_GROUP =
  "inline-flex h-8 items-center rounded-lg bg-kumo-recessed p-0.5 ring-1 ring-kumo-line max-sm:h-9";

const SEGMENT_BASE =
  "mq-press h-full cursor-pointer rounded-md px-2.5 text-xs font-medium whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-kumo-focus max-sm:px-1.5";

const COMPACT_SEGMENT_BASE =
  "mq-press h-full cursor-pointer rounded-md px-2 text-xs font-medium whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-kumo-focus max-sm:px-2";

const segmentClass = (active: boolean, compact = false) => {
  const base = compact ? COMPACT_SEGMENT_BASE : SEGMENT_BASE;

  return active
    ? `${base} bg-kumo-base text-kumo-strong shadow-xs ring-1 ring-inset ring-kumo-line`
    : `${base} text-kumo-subtle hover:text-kumo-strong`;
};

export const PreviewToolbar = ({
  compact = false,
  format,
  onFormat,
  onTheme,
  onViewport,
  picker,
  theme,
  trailingAction,
  viewport,
}: {
  compact?: boolean;
  format?: PreviewFormat;
  onFormat?: (format: PreviewFormat) => void;
  onTheme: (theme: PreviewTheme) => void;
  onViewport: (viewport: PreviewViewport) => void;
  picker: ReturnType<typeof useContactPicker>;
  theme: PreviewTheme;
  trailingAction?: React.ReactNode;
  viewport: PreviewViewport;
}) => {
  const fieldHint = firstFieldHint(picker.selectedContact);
  const dark = theme === "dark";
  const mobile = viewport === "mobile";
  const showFormatToggle = format !== undefined && onFormat !== undefined;
  const isText = format === "text";

  if (compact) {
    return (
      <div className="flex flex-col gap-1.5 outline-none" tabIndex={-1}>
        <div className="flex flex-wrap items-center justify-between gap-1.5">
          <div className="flex flex-wrap items-center gap-1.5">
            {showFormatToggle ? (
              <fieldset className={COMPACT_SEGMENT_GROUP}>
                <legend className="sr-only">Preview format</legend>
                <button
                  aria-pressed={!isText}
                  className={segmentClass(!isText, true)}
                  onClick={() => onFormat("html")}
                  type="button"
                >
                  HTML
                </button>
                <button
                  aria-label="Plain text"
                  aria-pressed={isText}
                  className={segmentClass(isText, true)}
                  onClick={() => onFormat("text")}
                  type="button"
                >
                  Text
                </button>
              </fieldset>
            ) : null}

            {isText ? null : (
              <fieldset className={COMPACT_SEGMENT_GROUP}>
                <legend className="sr-only">Preview width</legend>
                <button
                  aria-pressed={!mobile}
                  className={segmentClass(!mobile, true)}
                  onClick={() => onViewport("desktop")}
                  type="button"
                >
                  Desktop
                </button>
                <button
                  aria-pressed={mobile}
                  className={segmentClass(mobile, true)}
                  onClick={() => onViewport("mobile")}
                  type="button"
                >
                  Mobile
                </button>
              </fieldset>
            )}

            <fieldset className={COMPACT_SEGMENT_GROUP}>
              <legend className="sr-only">Preview theme</legend>
              <button
                aria-pressed={!dark}
                className={segmentClass(!dark, true)}
                onClick={() => onTheme("light")}
                type="button"
              >
                Light
              </button>
              <button
                aria-pressed={dark}
                className={segmentClass(dark, true)}
                onClick={() => onTheme("dark")}
                type="button"
              >
                Dark
              </button>
            </fieldset>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 max-sm:w-full">
            <ContactPickerSelect
              ariaLabel="Preview as"
              className="h-8 max-w-44 min-w-32 text-xs max-sm:h-9 max-sm:max-w-none max-sm:min-w-0 max-sm:flex-1"
              picker={picker}
              sampleLabel="Sample values"
              searchLabel="Filter preview contacts by email"
            />
            {trailingAction}
          </div>
        </div>
        <ContactPickerStatus inline picker={picker} />
      </div>
    );
  }

  return (
    <div
      className="flex flex-wrap items-center justify-between gap-2.5 border-b border-kumo-hairline bg-kumo-elevated px-5 py-3 outline-none max-sm:px-3.5 max-sm:py-2.5"
      tabIndex={-1}
    >
      <div className="flex min-w-0 flex-wrap items-center gap-2 max-sm:w-full sm:gap-2.5">
        <span className="shrink-0 text-sm font-medium text-kumo-subtle">
          Preview as
        </span>
        <ContactPickerSelect
          ariaLabel="Preview as"
          className="h-8 max-w-60 min-w-44 text-sm max-sm:h-9 max-sm:max-w-none max-sm:min-w-0 max-sm:flex-1"
          picker={picker}
          sampleLabel="Sample values"
          searchLabel="Filter preview contacts by email"
        />
        <ContactPickerStatus inline picker={picker} />
        {fieldHint === undefined ? null : (
          <span className="hidden text-xs text-kumo-subtle sm:inline">
            {fieldHint}
          </span>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2 max-sm:w-full max-sm:justify-between max-sm:gap-1.5">
        {showFormatToggle ? (
          <fieldset className={SEGMENT_GROUP}>
            <legend className="sr-only">Preview format</legend>
            <button
              aria-pressed={!isText}
              className={segmentClass(!isText)}
              onClick={() => onFormat("html")}
              type="button"
            >
              HTML
            </button>
            <button
              aria-pressed={isText}
              className={segmentClass(isText)}
              onClick={() => onFormat("text")}
              type="button"
            >
              Plain text
            </button>
          </fieldset>
        ) : null}

        {isText ? null : (
          <fieldset className={SEGMENT_GROUP}>
            <legend className="sr-only">Preview width</legend>
            <button
              aria-pressed={!mobile}
              className={segmentClass(!mobile)}
              onClick={() => onViewport("desktop")}
              type="button"
            >
              Desktop
            </button>
            <button
              aria-pressed={mobile}
              className={segmentClass(mobile)}
              onClick={() => onViewport("mobile")}
              type="button"
            >
              Mobile
            </button>
          </fieldset>
        )}

        <fieldset className={SEGMENT_GROUP}>
          <legend className="sr-only">Preview theme</legend>
          <button
            aria-pressed={!dark}
            className={segmentClass(!dark)}
            onClick={() => onTheme("light")}
            type="button"
          >
            Light
          </button>
          <button
            aria-pressed={dark}
            className={segmentClass(dark)}
            onClick={() => onTheme("dark")}
            type="button"
          >
            Dark
          </button>
        </fieldset>
      </div>
    </div>
  );
};

export const InboxHeader = ({
  from,
  locale,
  preheader,
  subject,
}: {
  from: Pick<typeof Sender.Type, "email" | "name"> | null;
  locale?: RecipientLocale | undefined;
  preheader?: string | null;
  subject: string;
}) => {
  const email = from?.email || "news@example.com";
  const senderName = from?.name ?? null;
  const hasName = senderName !== null && senderName.trim() !== "";
  const trimmedPreheader = preheader?.trim() ?? "";

  const rtlDir =
    locale !== undefined && isRtlLocale(locale) ? "rtl" : undefined;

  return (
    <div className="mq-preview-head">
      <div className="flex items-baseline justify-between gap-2">
        <span className="truncate">
          From:{" "}
          {hasName ? (
            <>
              <strong className="mq-preview-head-strong">{senderName}</strong>{" "}
              &lt;<bdi dir="ltr">{email}</bdi>&gt;
            </>
          ) : (
            <strong className="mq-preview-head-strong">
              <bdi dir="ltr">{email}</bdi>
            </strong>
          )}
        </span>
      </div>
      <p className="mq-preview-subject" dir={rtlDir}>
        {subject.trim() === "" ? "No subject" : subject}
      </p>
      {trimmedPreheader === "" ? null : (
        <p className="mq-preview-preheader" dir={rtlDir}>
          {trimmedPreheader}
        </p>
      )}
    </div>
  );
};

interface MutablePreviewRequest {
  contactId?: ReturnType<typeof ContactIdSchema.make>;
  locale?: RecipientLocale;
  variantId?: AbVariantId;
}

/**
 * Sandboxed email preview with a fused top toolbar for personalizing merge
 * tags as sample values or a Contact, toggling Desktop / Mobile (375px), and
 * toggling Light / Dark preview theme. Saved drafts on the Campaign page use
 * the server preview endpoint (`POST .../campaigns/:campaignId/preview`);
 * unsaved edits in the form render merge tags client-side for instant feedback.
 */

export const CampaignPreviewFrame = ({
  campaignId,
  className = "",
  fit = false,
  from,
  html,
  locale,
  organization,
  preheader,
  subject,
  useServerPreview = false,
  variantId,
}: {
  campaignId?: CampaignId;
  className?: string;
  fit?: boolean;
  from: Pick<typeof Sender.Type, "email" | "name"> | null;
  html: string;
  locale?: RecipientLocale;
  organization: Organization;
  preheader?: string | null;
  subject: string;
  useServerPreview?: boolean;
  variantId?: AbVariantId;
}) => {
  const [format, setFormat] = useState<PreviewFormat>("html");
  const [viewport, setViewport] = useState<PreviewViewport>("desktop");
  const [theme, setTheme] = useState<PreviewTheme>("light");

  const picker = useContactPicker(organization.id);
  const chosenContact = picker.selectedContact;

  const serverEnabled = useServerPreview && campaignId !== undefined;

  const previewRequest = useMemo(() => {
    const base: MutablePreviewRequest = {};

    if (chosenContact !== undefined) {
      base.contactId = ContactIdSchema.make(chosenContact.id);
    }

    if (variantId !== undefined) {
      base.variantId = variantId;
    }

    if (locale !== undefined) {
      base.locale = locale;
    }

    return base;
  }, [chosenContact, locale, variantId]);

  const serverPreview = useCampaignPreview(
    organization.id,
    campaignId,
    previewRequest,
    serverEnabled
  );

  const clientContext = useMemo(
    () =>
      chosenContact === undefined
        ? { email: SAMPLE_EMAIL }
        : { email: chosenContact.email, fields: chosenContact.fields },
    [chosenContact]
  );

  const clientSubject = useMemo(
    () => renderMergeTagsSubject(subject, clientContext),
    [clientContext, subject]
  );

  const clientPreheader = useMemo(() => {
    const normalized = normalizePreheaderText(preheader);

    return normalized === null
      ? null
      : renderMergeTagsSubject(normalized, clientContext);
  }, [clientContext, preheader]);

  const clientHtml = useMemo(
    () =>
      withPreheaderHtml(
        appendPreviewFooter(
          renderMergeTagsHtml(html, clientContext),
          organization,
          locale
        ),
        clientPreheader
      ),
    [clientContext, clientPreheader, html, locale, organization]
  );

  const hasCurrentServerPreview =
    serverEnabled &&
    serverPreview.data !== undefined &&
    !serverPreview.isPlaceholderData;

  const renderedSubject = hasCurrentServerPreview
    ? serverPreview.data.subject
    : clientSubject;

  const renderedPreheader = hasCurrentServerPreview
    ? serverPreview.data.preheader
    : clientPreheader;

  const renderedHtml = hasCurrentServerPreview
    ? withMissingAddressSlot(serverPreview.data.html, organization)
    : clientHtml;

  const renderedText = hasCurrentServerPreview ? serverPreview.data.text : null;

  const serverHasAddressFooter =
    hasCurrentServerPreview &&
    hasRenderedAddressFooter(serverPreview.data.html);

  const plainText = useMemo(() => {
    if (format !== "text") {
      return "";
    }

    if (renderedText !== null) {
      return withMissingAddressSlotText(
        renderedText,
        organization,
        serverHasAddressFooter
      );
    }

    return estimatePlainText(renderedHtml);
  }, [
    format,
    organization,
    renderedHtml,
    renderedText,
    serverHasAddressFooter,
  ]);

  const mobile = format === "html" && viewport === "mobile";

  return (
    <div className="overflow-hidden rounded-xl border border-kumo-line bg-kumo-base">
      <PreviewToolbar
        format={format}
        onFormat={setFormat}
        onTheme={setTheme}
        onViewport={setViewport}
        picker={picker}
        theme={theme}
        viewport={viewport}
      />

      <div className={mobile ? "bg-kumo-recessed px-5 py-4" : ""}>
        <div
          className="mq-preview-card"
          data-preview-flush={mobile ? undefined : "true"}
          data-preview-theme={theme}
          data-preview-viewport={format === "text" ? "desktop" : viewport}
        >
          <InboxHeader
            from={from}
            locale={locale}
            preheader={renderedPreheader}
            subject={renderedSubject}
          />
          {format === "html" ? (
            <EmailPreview
              bare
              className={className}
              dark={theme === "dark"}
              fit={fit}
              html={renderedHtml}
              locale={locale}
            />
          ) : (
            <pre
              className={`max-w-full min-w-0 overflow-auto px-5 py-4 font-sans text-sm leading-6 whitespace-pre-wrap text-inherit ${className}`}
            >
              {plainText === "" ? "No plain-text content." : plainText}
            </pre>
          )}
        </div>
      </div>
    </div>
  );
};
