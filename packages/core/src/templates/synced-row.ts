import {
  applySyncedRowUpdate,
  createEmail,
  DOCUMENT_VERSION,
  loadBlocksDocument,
} from "@mailquilt/core";
import type { Row } from "@mailquilt/core";
import { renderEmail, renderText } from "@mailquilt/renderer";
import {
  campaignHtmlBytes,
  ContentBlockRow,
  InvalidTemplateContent,
  MAX_CAMPAIGN_HTML_BYTES,
  MAX_CONTENT_BLOCK_BYTES,
  MAX_TEMPLATE_CONTENT_BYTES,
  MAX_TEMPLATE_TEXT_BYTES,
  TemplateDocument,
  templateContentBytes,
} from "@repo/domain";
import type {
  ContentBlockId,
  ContentBlockRowValue,
  TemplateDocumentValue,
} from "@repo/domain";
import { Effect, Option, Schema } from "effect";

import { plainTextOf } from "../shared/plain-text.ts";

const decodeContentBlockRow = Schema.decodeUnknownOption(ContentBlockRow);
const decodeTemplateDocument = Schema.decodeUnknownOption(TemplateDocument);

/**
 * Validates and migrates a raw visual `Row` payload through `@mailquilt/core`'s
 * `loadBlocksDocument` against the current Format `v7` schema, ensuring no
 * disallowed URLs, malformed rich text, or unknown properties can be stored.
 */
export const validateVisualRow = (
  rawRow: ContentBlockRowValue | null | undefined,
  rowDocumentVersion: number
) =>
  Effect.gen(function* validateRow() {
    const base = createEmail();

    const loaded = loadBlocksDocument({
      ...base,
      rows: [rawRow],
      version: rowDocumentVersion,
    });

    if (!loaded.ok) {
      return yield* new InvalidTemplateContent({
        detail: `Invalid visual row block: ${loaded.reason}`,
      });
    }

    const [row] = loaded.document.rows;

    if (row === undefined) {
      return yield* new InvalidTemplateContent({
        detail: "Visual row block must contain a valid row.",
      });
    }

    return {
      row,
      rowDocumentVersion: DOCUMENT_VERSION,
    };
  });

/**
 * Attaches the canonical `syncedRowId` and `syncedRowName` to a validated
 * `@mailquilt/core` `Row`, returning the schema-validated JSONB value and its
 * serialized JSON string while enforcing the 64 KiB block ceiling.
 */
export const stampSyncedVisualRow = (
  row: Row,
  blockId: ContentBlockId,
  blockName: string
) =>
  Effect.gen(function* stampRow() {
    const stamped: Row = {
      ...structuredClone(row),
      props: {
        ...structuredClone(row.props),
        syncedRowId: blockId,
        syncedRowName: blockName,
      },
    };

    const decoded = decodeContentBlockRow(stamped);

    if (Option.isNone(decoded)) {
      return yield* new InvalidTemplateContent({
        detail: "Visual row block must stay under 64 KB.",
      });
    }

    const content = JSON.stringify(decoded.value);

    if (campaignHtmlBytes(content) > MAX_CONTENT_BLOCK_BYTES) {
      return yield* new InvalidTemplateContent({
        detail: "Visual row block must stay under 64 KB.",
      });
    }

    return {
      content,
      row: decoded.value,
      rowDocumentVersion: DOCUMENT_VERSION,
      typedRow: stamped,
    };
  });

/**
 * Replaces every Row matching `syncedRowId` in a stored visual `BlocksDocument`
 * with a fresh-ID clone of `sourceRow` via `@mailquilt/core`'s
 * `applySyncedRowUpdate`, then re-renders compiled HTML and plain text via
 * `@mailquilt/renderer` while enforcing Mailquilt's document and HTML caps.
 */
export const applyAndRenderSyncedVisualRow = (
  rawDocument: TemplateDocumentValue | Schema.Json | null,
  syncedRowId: ContentBlockId,
  sourceRow: Row,
  options: { readonly includeText: boolean }
) =>
  Effect.gen(function* applyAndRenderRow() {
    const loaded = loadBlocksDocument(rawDocument);

    if (!loaded.ok) {
      return yield* new InvalidTemplateContent({
        detail: `Could not update draft document: ${loaded.reason}`,
      });
    }

    const nextDoc = applySyncedRowUpdate(
      loaded.document,
      syncedRowId,
      sourceRow
    );

    const decodedDoc = decodeTemplateDocument(nextDoc);

    if (Option.isNone(decodedDoc)) {
      return yield* new InvalidTemplateContent({
        detail:
          "Updating this synced block would push a draft past the 512 KB visual document limit.",
      });
    }

    const html = yield* Effect.tryPromise({
      catch: () =>
        new InvalidTemplateContent({
          detail: "Could not compile updated visual email HTML.",
        }),
      try: () => renderEmail(nextDoc, { mergeTagSyntax: "liquid" }),
    });

    if (campaignHtmlBytes(html) > MAX_CAMPAIGN_HTML_BYTES) {
      return yield* new InvalidTemplateContent({
        detail:
          "Updating this synced block would push a draft past the 256 KB rendered HTML limit.",
      });
    }

    let text = "";

    if (options.includeText) {
      const renderedText = renderText(nextDoc, { mergeTagSyntax: "liquid" });

      text = renderedText.trim() === "" ? plainTextOf(html) : renderedText;

      if (campaignHtmlBytes(text) > MAX_TEMPLATE_TEXT_BYTES) {
        return yield* new InvalidTemplateContent({
          detail:
            "Updating this synced block would push a template draft past the 256 KB plain-text limit.",
        });
      }

      if (
        templateContentBytes({ document: decodedDoc.value, html, text }) >
        MAX_TEMPLATE_CONTENT_BYTES
      ) {
        return yield* new InvalidTemplateContent({
          detail:
            "Updating this synced block would push a template draft past the 900 KB combined size limit.",
        });
      }
    } else if (
      templateContentBytes({ document: decodedDoc.value, html }) >
      MAX_TEMPLATE_CONTENT_BYTES
    ) {
      return yield* new InvalidTemplateContent({
        detail:
          "Updating this synced block would push a campaign draft past the 900 KB combined size limit.",
      });
    }

    return {
      document: decodedDoc.value satisfies TemplateDocumentValue,
      html,
      text,
    };
  });

/**
 * Compiles a validated visual `BlocksDocument` server-side via
 * `@mailquilt/renderer` (Liquid merge-tag syntax) and checks Mailquilt's HTML,
 * plain-text, and combined size caps so non-admin callers cannot sneak tampered
 * client-supplied `html`/`text` past an unchanged locked `document`.
 */
export const renderVisualDocument = (
  rawDocument: TemplateDocumentValue,
  options: {
    readonly includeText: boolean;
    readonly locale?: string | undefined;
  }
) =>
  Effect.gen(function* compileVisualDocument() {
    const loaded = loadBlocksDocument(rawDocument);

    if (!loaded.ok) {
      return yield* new InvalidTemplateContent({
        detail: `Invalid Mailquilt editor document: ${loaded.reason}`,
      });
    }

    const html = yield* Effect.tryPromise({
      catch: () =>
        new InvalidTemplateContent({
          detail: "Could not compile visual email HTML.",
        }),
      try: () =>
        renderEmail(loaded.document, {
          locale: options.locale,
          mergeTagSyntax: "liquid",
        }),
    });

    if (html === "") {
      return yield* new InvalidTemplateContent({
        detail: "Rendered email HTML cannot be empty.",
      });
    }

    if (campaignHtmlBytes(html) > MAX_CAMPAIGN_HTML_BYTES) {
      return yield* new InvalidTemplateContent({
        detail: "The HTML is too large to save. Keep it under 256 KB.",
      });
    }

    let text = "";

    if (options.includeText) {
      const renderedText = renderText(loaded.document, {
        locale: options.locale,
        mergeTagSyntax: "liquid",
      });

      text = renderedText.trim() === "" ? plainTextOf(html) : renderedText;

      if (campaignHtmlBytes(text) > MAX_TEMPLATE_TEXT_BYTES) {
        return yield* new InvalidTemplateContent({
          detail: "The plain text is too large to save. Keep it under 256 KB.",
        });
      }

      if (
        options.locale === undefined &&
        templateContentBytes({ document: rawDocument, html, text }) >
          MAX_TEMPLATE_CONTENT_BYTES
      ) {
        return yield* new InvalidTemplateContent({
          detail:
            "The template content is too large to save. Keep the combined content under 900 KB.",
        });
      }
    } else if (
      options.locale === undefined &&
      templateContentBytes({ document: rawDocument, html }) >
        MAX_TEMPLATE_CONTENT_BYTES
    ) {
      return yield* new InvalidTemplateContent({
        detail:
          "The visual campaign content is too large to save. Keep the combined document and HTML under 900 KB.",
      });
    }

    return { html, text };
  });
