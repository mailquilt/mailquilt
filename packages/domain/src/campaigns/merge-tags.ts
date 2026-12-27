import { Schema } from "effect";

import {
  advanceHtmlState,
  escapeHtml,
  escapeHtmlUnquotedAttr,
  INITIAL_HTML_SCAN_STATE,
  isHtmlWhitespace,
} from "../shared/html-scan.ts";
import type { HtmlScanState } from "../shared/html-scan.ts";
import {
  isUrlAttribute,
  MAX_MERGE_TAG_HTML_LENGTH,
  MAX_MERGE_TAG_SUBJECT_LENGTH,
  MAX_MERGE_TAG_SUBSTITUTIONS,
} from "./liquid-ast.ts";
import type {
  LiquidOutputExpr,
  LiquidProgram,
  MergeTagContext,
} from "./liquid-ast.ts";
import {
  evaluateLiquidOutput,
  formatHtmlOutputValue,
  renderLiquidProgram,
} from "./liquid-engine.ts";
import { parseLiquidTemplate, scanOutputTag } from "./liquid-parser.ts";

export {
  MAX_LIQUID_AST_NODES,
  MAX_LIQUID_CONDITION_TOKENS,
  MAX_LIQUID_DIAGNOSTICS,
  MAX_LIQUID_EXPR_DEPTH,
  MAX_LIQUID_FILTERS_PER_TAG,
  MAX_LIQUID_LOOP_DEPTH,
  MAX_LIQUID_LOOP_ITEMS,
  MAX_LIQUID_NESTING_DEPTH,
  MAX_LIQUID_OPERATIONS,
  MAX_LIQUID_PATH_SEGMENTS,
  MAX_LIQUID_TOTAL_ITERATIONS,
  MAX_MERGE_TAG_HTML_LENGTH,
  MAX_MERGE_TAG_SUBJECT_LENGTH,
  MAX_MERGE_TAG_SUBSTITUTIONS,
} from "./liquid-ast.ts";

export type {
  LiquidDiagnostic,
  LiquidDiagnosticCode,
  LiquidValidationResult,
  MergeTagContext,
  MergeTagEventData,
  MergeTagEventValue,
} from "./liquid-ast.ts";

export { validateLiquidSyntax } from "./liquid-parser.ts";

const LINE_BREAKS = /[\r\n]+/gu;

interface MergeTagLimits {
  readonly maxOutputLength: number;
  readonly maxSubstitutions: number;
}

const HTML_LIMITS: MergeTagLimits = {
  maxOutputLength: MAX_MERGE_TAG_HTML_LENGTH,
  maxSubstitutions: MAX_MERGE_TAG_SUBSTITUTIONS,
};

const SUBJECT_LIMITS: MergeTagLimits = {
  maxOutputLength: MAX_MERGE_TAG_SUBJECT_LENGTH,
  maxSubstitutions: MAX_MERGE_TAG_SUBSTITUTIONS,
};

const TEXT_LIMITS: MergeTagLimits = {
  maxOutputLength: MAX_MERGE_TAG_HTML_LENGTH,
  maxSubstitutions: MAX_MERGE_TAG_SUBSTITUTIONS,
};

/**
 * Returns `true` when `template` contains Liquid output (`{{`) or control-tag
 * (`{%`) delimiters.
 */
export const hasLiquidSyntax = (template: string) =>
  template.includes("{{") || template.includes("{%");

const usesLiquidProgramPath = (template: string) =>
  template.includes("{%") ||
  template.includes("{{-") ||
  template.includes("-}}");

const isString = Schema.is(Schema.String);

const extractLiteralFallback = (expr: LiquidOutputExpr) => {
  for (const filter of expr.filters) {
    if (filter.name === "default") {
      const [firstArg] = filter.args;

      if (firstArg?.kind === "literal" && isString(firstArg.value)) {
        return firstArg.value;
      }
    }
  }

  return null;
};

interface OutputCloseCache {
  nextOutputClose: number;
}

const hasClosingOutput = (
  template: string,
  from: number,
  cache: OutputCloseCache
) => {
  if (cache.nextOutputClose !== -1 && cache.nextOutputClose < from) {
    cache.nextOutputClose = template.indexOf("}}", from);
  }

  return cache.nextOutputClose !== -1;
};

interface RenderHtmlState {
  emptyBeforeAttrValue: boolean;
  htmlState: HtmlScanState;
}

const renderFlatMergeTags = (
  template: string,
  context: MergeTagContext,
  formatOutput: (value: string, state: HtmlScanState) => string,
  limits: MergeTagLimits,
  trackHtmlState = false
) => {
  if (!template.includes("{{")) {
    return template;
  }

  const parts: string[] = [];
  let cursor = 0;
  let outputLength = 0;
  let substitutions = 0;
  let expansionLimitReached = false;

  const tracker: RenderHtmlState = {
    emptyBeforeAttrValue: false,
    htmlState: INITIAL_HTML_SCAN_STATE,
  };

  const pushPart = (chunk: string) => {
    if (chunk.length === 0) {
      return;
    }

    parts.push(chunk);
    outputLength += chunk.length;
  };

  const emitLiteral = (from: number, to: number) => {
    if (to <= from) {
      return;
    }

    if (trackHtmlState && tracker.emptyBeforeAttrValue) {
      const nextChar = template[from] ?? "";

      if (isHtmlWhitespace(nextChar) || nextChar === ">" || nextChar === "/") {
        pushPart('""');
        tracker.htmlState = advanceHtmlState(tracker.htmlState, '""', 0, 2);
      }

      tracker.emptyBeforeAttrValue = false;
    }

    if (trackHtmlState) {
      tracker.htmlState = advanceHtmlState(
        tracker.htmlState,
        template,
        from,
        to
      );
    }

    pushPart(template.slice(from, to));
  };

  const renderParsedTag = (parsed: {
    readonly end: number;
    readonly expr: LiquidOutputExpr;
  }) => {
    if (expansionLimitReached || substitutions >= limits.maxSubstitutions) {
      expansionLimitReached = true;

      return "";
    }

    const candidate = formatOutput(
      evaluateLiquidOutput(parsed.expr, context),
      tracker.htmlState
    );

    const remainingTemplateLength = template.length - parsed.end;

    if (
      outputLength + candidate.length + remainingTemplateLength >
      limits.maxOutputLength
    ) {
      expansionLimitReached = true;

      return "";
    }

    substitutions += 1;

    return candidate;
  };

  const closeCache: OutputCloseCache = { nextOutputClose: -2 };

  while (cursor < template.length) {
    const open = template.indexOf("{{", cursor);

    if (open === -1) {
      emitLiteral(cursor, template.length);
      break;
    }

    const parsed = scanOutputTag(template, open);

    if (parsed === null) {
      if (!hasClosingOutput(template, open + 2, closeCache)) {
        emitLiteral(cursor, template.length);
        break;
      }

      emitLiteral(cursor, open + 1);
      cursor = open + 1;
      continue;
    }

    emitLiteral(cursor, open);

    const formatted = renderParsedTag(parsed);

    pushPart(formatted);

    if (trackHtmlState) {
      if (formatted.length > 0) {
        tracker.htmlState = advanceHtmlState(
          tracker.htmlState,
          formatted,
          0,
          formatted.length
        );
        tracker.emptyBeforeAttrValue = false;
      } else if (tracker.htmlState.mode === "before-attr-value") {
        tracker.emptyBeforeAttrValue = true;
      }
    }

    cursor = parsed.end;
  }

  if (trackHtmlState && tracker.emptyBeforeAttrValue) {
    pushPart('""');
  }

  return parts.join("");
};

const renderMergeTags = (
  template: string,
  context: MergeTagContext,
  formatOutput: (value: string, state: HtmlScanState) => string,
  limits: MergeTagLimits,
  trackHtmlState = false
) => {
  if (!hasLiquidSyntax(template)) {
    return template;
  }

  if (usesLiquidProgramPath(template)) {
    const program = parseLiquidTemplate(template);

    return renderLiquidProgram(program, context, {
      formatOutput,
      maxOutputLength: limits.maxOutputLength,
      trackHtmlState,
    });
  }

  return renderFlatMergeTags(
    template,
    context,
    formatOutput,
    limits,
    trackHtmlState
  );
};

/**
 * Renders safe, bounded Liquid-subset merge tags in an HTML email body. Every
 * substituted value and fallback string is HTML-escaped to prevent XSS and HTML
 * injection, unquoted HTML attributes additionally escape whitespace, `=`, and
 * backticks, and URL attributes (`href`, `src`, `action`, `formaction`, etc.)
 * reject dangerous schemes such as `javascript:`, `vbscript:`, and `data:`.
 */
export const renderMergeTagsHtml = (
  template: string,
  context: MergeTagContext
) =>
  renderMergeTags(template, context, formatHtmlOutputValue, HTML_LIMITS, true);

/**
 * Renders safe, bounded Liquid-subset merge tags in an email subject line
 * without HTML escaping, stripping all CR/LF characters to prevent SMTP header
 * injection.
 */
export const renderMergeTagsSubject = (
  template: string,
  context: MergeTagContext
) =>
  renderMergeTags(
    template,
    context,
    (value) => value.replaceAll(LINE_BREAKS, ""),
    SUBJECT_LIMITS
  ).replaceAll(LINE_BREAKS, "");

/**
 * Renders safe, bounded Liquid-subset merge tags in a plain-text email body
 * using raw unescaped values (preserving line breaks).
 */
export const renderMergeTagsText = (
  template: string,
  context: MergeTagContext
) => renderMergeTags(template, context, (value) => value, TEXT_LIMITS);

const STATE_INVARIANT_HTML_MODES = new Set<HtmlScanState["mode"]>([
  "dq-attr",
  "outside",
  "sq-attr",
  "unquoted-attr",
]);

/** One pre-parsed merge tag span inside an HTML template, with its HTML5 attribute context. */
export interface CompiledHtmlMergeTag {
  readonly end: number;
  readonly expr: LiquidOutputExpr;
  readonly fallback: string | null;
  readonly start: number;
  readonly unquotedAttr: boolean;
}

/** Pre-parsed merge-tag spans or Liquid AST for an HTML template, reused across recipients. */
export interface CompiledHtmlMergeTemplate {
  readonly hasLiquid: boolean;
  readonly program?: LiquidProgram | undefined;
  readonly stateInvariant: boolean;
  readonly tags: readonly CompiledHtmlMergeTag[];
}

/**
 * Pre-parses merge-tag spans, Liquid control-flow ASTs, and HTML5 tokenizer
 * states once for an HTML template. When every tag sits in an HTML5
 * state-invariant non-URL position and no Liquid control flow is present,
 * per-recipient rendering avoids re-scanning HTML5 states and tag syntax.
 */
export const compileHtmlMergeTags = (template: string) => {
  if (!hasLiquidSyntax(template)) {
    return {
      hasLiquid: false,
      stateInvariant: true,
      tags: [],
    } satisfies CompiledHtmlMergeTemplate;
  }

  if (usesLiquidProgramPath(template)) {
    return {
      hasLiquid: true,
      program: parseLiquidTemplate(template),
      stateInvariant: false,
      tags: [],
    } satisfies CompiledHtmlMergeTemplate;
  }

  const tags: CompiledHtmlMergeTag[] = [];
  const closeCache: OutputCloseCache = { nextOutputClose: -2 };
  let cursor = 0;
  let htmlState = INITIAL_HTML_SCAN_STATE;

  while (cursor < template.length) {
    const open = template.indexOf("{{", cursor);

    if (open === -1) {
      break;
    }

    const parsed = scanOutputTag(template, open);

    if (parsed === null) {
      if (!hasClosingOutput(template, open + 2, closeCache)) {
        break;
      }

      htmlState = advanceHtmlState(htmlState, template, cursor, open + 1);
      cursor = open + 1;
      continue;
    }

    htmlState = advanceHtmlState(htmlState, template, cursor, open);

    const insideUrlAttr =
      htmlState.mode !== "outside" && isUrlAttribute(htmlState.attrName);

    if (!STATE_INVARIANT_HTML_MODES.has(htmlState.mode) || insideUrlAttr) {
      return {
        hasLiquid: false,
        stateInvariant: false,
        tags: [],
      } satisfies CompiledHtmlMergeTemplate;
    }

    tags.push({
      end: parsed.end,
      expr: parsed.expr,
      fallback: extractLiteralFallback(parsed.expr),
      start: open,
      unquotedAttr: htmlState.mode === "unquoted-attr",
    });

    cursor = parsed.end;
  }

  return {
    hasLiquid: false,
    stateInvariant: true,
    tags,
  } satisfies CompiledHtmlMergeTemplate;
};

/** Resolves one pre-parsed HTML merge tag to its unescaped plain-text value. */
export const resolveCompiledHtmlMergeTagValue = (
  tag: CompiledHtmlMergeTag,
  context: MergeTagContext
) => evaluateLiquidOutput(tag.expr, context);

/** Resolves and HTML-escapes one pre-parsed HTML merge tag for a Contact context. */
export const resolveCompiledHtmlMergeTag = (
  tag: CompiledHtmlMergeTag,
  context: MergeTagContext
) => {
  const value = evaluateLiquidOutput(tag.expr, context);

  return tag.unquotedAttr ? escapeHtmlUnquotedAttr(value) : escapeHtml(value);
};

/**
 * Renders a pre-compiled HTML merge-tag template for one Contact context with
 * exact parity against `renderMergeTagsHtml`, including substitution, Liquid
 * loop/operation, and output-length limits.
 */
export const renderCompiledHtmlMergeTags = (
  template: string,
  compiled: CompiledHtmlMergeTemplate,
  context: MergeTagContext
) => {
  if (compiled.program !== undefined) {
    return renderLiquidProgram(compiled.program, context, {
      formatOutput: formatHtmlOutputValue,
      maxOutputLength: HTML_LIMITS.maxOutputLength,
      trackHtmlState: true,
    });
  }

  if (!compiled.stateInvariant) {
    return renderMergeTagsHtml(template, context);
  }

  if (compiled.tags.length === 0) {
    return template;
  }

  const parts: string[] = [];
  let cursor = 0;
  let outputLength = 0;
  let substitutions = 0;
  let expansionLimitReached = false;

  for (const tag of compiled.tags) {
    if (tag.start > cursor) {
      const literal = template.slice(cursor, tag.start);

      parts.push(literal);
      outputLength += literal.length;
    }

    if (
      !expansionLimitReached &&
      substitutions < HTML_LIMITS.maxSubstitutions
    ) {
      const candidate = resolveCompiledHtmlMergeTag(tag, context);
      const remainingTemplateLength = template.length - tag.end;

      if (
        outputLength + candidate.length + remainingTemplateLength <=
        HTML_LIMITS.maxOutputLength
      ) {
        substitutions += 1;

        if (candidate.length > 0) {
          parts.push(candidate);
          outputLength += candidate.length;
        }
      } else {
        expansionLimitReached = true;
      }
    } else {
      expansionLimitReached = true;
    }

    cursor = tag.end;
  }

  if (cursor < template.length) {
    parts.push(template.slice(cursor));
  }

  return parts.join("");
};

/** One pre-parsed merge tag span inside a subject or plain-text template. */
interface CompiledPlainMergeTag {
  readonly end: number;
  readonly expr: LiquidOutputExpr;
  readonly start: number;
}

/** Pre-parsed subject merge-tag template, computed once and reused across recipients. */
export interface CompiledSubjectMergeTemplate {
  readonly hasLiquid: boolean;
  readonly program?: LiquidProgram | undefined;
  readonly tags: readonly CompiledPlainMergeTag[];
}

/** Pre-parsed plain-text merge-tag template, computed once and reused across recipients. */
export interface CompiledTextMergeTemplate {
  readonly hasLiquid: boolean;
  readonly program?: LiquidProgram | undefined;
  readonly tags: readonly CompiledPlainMergeTag[];
}

const compilePlainMergeTags = (template: string) => {
  if (!hasLiquidSyntax(template)) {
    return { hasLiquid: false, tags: [] };
  }

  if (usesLiquidProgramPath(template)) {
    return {
      hasLiquid: true,
      program: parseLiquidTemplate(template),
      tags: [],
    };
  }

  const tags: CompiledPlainMergeTag[] = [];
  const closeCache: OutputCloseCache = { nextOutputClose: -2 };
  let cursor = 0;

  while (cursor < template.length) {
    const open = template.indexOf("{{", cursor);

    if (open === -1) {
      break;
    }

    const parsed = scanOutputTag(template, open);

    if (parsed === null) {
      if (!hasClosingOutput(template, open + 2, closeCache)) {
        break;
      }

      cursor = open + 1;
      continue;
    }

    tags.push({
      end: parsed.end,
      expr: parsed.expr,
      start: open,
    });

    cursor = parsed.end;
  }

  return { hasLiquid: false, tags };
};

const renderCompiledPlainMergeTags = (
  template: string,
  tags: readonly CompiledPlainMergeTag[],
  context: MergeTagContext,
  limits: MergeTagLimits,
  formatValueText: (value: string) => string
) => {
  const parts: string[] = [];
  let cursor = 0;
  let outputLength = 0;
  let substitutions = 0;
  let expansionLimitReached = false;

  for (const tag of tags) {
    if (tag.start > cursor) {
      const literal = template.slice(cursor, tag.start);

      parts.push(literal);
      outputLength += literal.length;
    }

    if (!expansionLimitReached && substitutions < limits.maxSubstitutions) {
      const candidate = formatValueText(
        evaluateLiquidOutput(tag.expr, context)
      );

      const remainingTemplateLength = template.length - tag.end;

      if (
        outputLength + candidate.length + remainingTemplateLength <=
        limits.maxOutputLength
      ) {
        substitutions += 1;

        if (candidate.length > 0) {
          parts.push(candidate);
          outputLength += candidate.length;
        }
      } else {
        expansionLimitReached = true;
      }
    } else {
      expansionLimitReached = true;
    }

    cursor = tag.end;
  }

  if (cursor < template.length) {
    parts.push(template.slice(cursor));
  }

  return parts.join("");
};

/** Pre-parses merge-tag spans or Liquid AST once for an email subject line template. */
export const compileSubjectMergeTags = (template: string) =>
  compilePlainMergeTags(template) satisfies CompiledSubjectMergeTemplate;

/**
 * Renders a pre-compiled subject merge-tag template for one Contact context
 * with exact parity against `renderMergeTagsSubject`.
 */
export const renderCompiledSubjectMergeTags = (
  template: string,
  compiled: CompiledSubjectMergeTemplate,
  context: MergeTagContext
) => {
  if (compiled.program !== undefined) {
    return renderLiquidProgram(compiled.program, context, {
      formatOutput: (value) => value.replaceAll(LINE_BREAKS, ""),
      maxOutputLength: SUBJECT_LIMITS.maxOutputLength,
      trackHtmlState: false,
    }).replaceAll(LINE_BREAKS, "");
  }

  if (compiled.tags.length === 0) {
    return template.replaceAll(LINE_BREAKS, "");
  }

  return renderCompiledPlainMergeTags(
    template,
    compiled.tags,
    context,
    SUBJECT_LIMITS,
    (value) => value.replaceAll(LINE_BREAKS, "")
  ).replaceAll(LINE_BREAKS, "");
};

/** Pre-parses merge-tag spans or Liquid AST once for an explicit plain-text email template. */
export const compileTextMergeTags = (template: string) =>
  compilePlainMergeTags(template) satisfies CompiledTextMergeTemplate;

/**
 * Renders a pre-compiled plain-text merge-tag template for one Contact
 * context with exact parity against `renderMergeTagsText`.
 */
export const renderCompiledTextMergeTags = (
  template: string,
  compiled: CompiledTextMergeTemplate,
  context: MergeTagContext
) => {
  if (compiled.program !== undefined) {
    return renderLiquidProgram(compiled.program, context, {
      formatOutput: (value) => value,
      maxOutputLength: TEXT_LIMITS.maxOutputLength,
      trackHtmlState: false,
    });
  }

  if (compiled.tags.length === 0) {
    return template;
  }

  return renderCompiledPlainMergeTags(
    template,
    compiled.tags,
    context,
    TEXT_LIMITS,
    (value) => value
  );
};
