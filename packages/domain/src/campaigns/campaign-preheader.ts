import {
  escapeHtml,
  findFirstOpeningBodyEndIndex,
} from "../shared/html-scan.ts";

const PREHEADER_STYLE =
  "display:none;max-height:0;max-width:0;opacity:0;overflow:hidden;font-size:1px;line-height:1px;color:transparent;mso-hide:all";

const PREHEADER_PADDING = "&#847;&zwnj;&nbsp;".repeat(45);

const LINE_BREAKS = /[\r\n]+/gu;

/**
 * Normalizes a rendered preheader string into a single trimmed line, returning
 * `null` when empty.
 */
export const normalizePreheaderText = (
  preheader: string | null | undefined
) => {
  if (preheader === null || preheader === undefined) {
    return null;
  }

  const trimmed = preheader.replaceAll(LINE_BREAKS, " ").trim();

  return trimmed === "" ? null : trimmed;
};

/**
 * Builds the hidden HTML preview-text block injected at the top of an email
 * body. Uses `display:none`, `mso-hide:all`, and `data-mailquilt-preheader`
 * so email clients render it only in the inbox preview snippet and
 * `html-to-text` completely excludes it from the generated plain-text part.
 */
export const renderPreheaderHtmlBlock = (
  preheader: string | null | undefined
) => {
  const normalized = normalizePreheaderText(preheader);

  if (normalized === null) {
    return "";
  }

  return `<div data-mailquilt-preheader="true" style="${PREHEADER_STYLE}">${escapeHtml(normalized)}${PREHEADER_PADDING}</div>`;
};

/**
 * Injects the hidden preheader preview-text block into `html` immediately
 * after the first `<body ...>` opening tag outside comments, or at the start
 * of `html` when no `<body>` tag is present. Returns `html` unchanged when
 * `preheader` is `null` or empty after trimming.
 */
export const withPreheaderHtml = (
  html: string,
  preheader: string | null | undefined
) => {
  const block = renderPreheaderHtmlBlock(preheader);

  if (block === "") {
    return html;
  }

  const at = findFirstOpeningBodyEndIndex(html);

  return at === undefined
    ? `${block}${html}`
    : `${html.slice(0, at)}${block}${html.slice(at)}`;
};
