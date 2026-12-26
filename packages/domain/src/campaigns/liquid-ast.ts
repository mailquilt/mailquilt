import type { ContactFieldValue } from "../contacts/contact-field.ts";

/** Scalar, array, or nested record value carried by an Event or Transactional variables payload. */
export type MergeTagEventValue =
  | string
  | number
  | boolean
  | null
  | undefined
  | readonly MergeTagEventValue[]
  | { readonly [key: string]: MergeTagEventValue };

/** Event or structured variables object available to Liquid merge tags. */
export interface MergeTagEventData {
  readonly [key: string]: MergeTagEventValue;
}

/**
 * Contact, Event, and Transactional values available when personalizing an
 * email's subject, preheader, HTML, or plain-text body with Liquid merge tags.
 */
export interface MergeTagContext {
  readonly email?: string | null | undefined;
  readonly event?: MergeTagEventData | null | undefined;
  readonly fields?:
    | Readonly<Record<string, ContactFieldValue | null | undefined>>
    | undefined;
  readonly variables?: MergeTagEventData | null | undefined;
}

/** Maximum number of merge tags substituted in a single flat render pass. */
export const MAX_MERGE_TAG_SUBSTITUTIONS = 500;

/**
 * Maximum rendered length (in UTF-16 code units) permitted when expanding
 * merge tags in an HTML or plain-text body.
 */
export const MAX_MERGE_TAG_HTML_LENGTH = 512 * 1024;

/**
 * Maximum rendered length (in UTF-16 code units) permitted when expanding
 * merge tags in an email subject line.
 */
export const MAX_MERGE_TAG_SUBJECT_LENGTH = 1000;

/** Maximum items iterated by a single `{% for %}` loop execution. */
export const MAX_LIQUID_LOOP_ITEMS = 100;

/** Maximum total loop iterations across all `{% for %}` loops in one render. */
export const MAX_LIQUID_TOTAL_ITERATIONS = 500;

/** Maximum nesting depth for nested `{% for %}` loops. */
export const MAX_LIQUID_LOOP_DEPTH = 3;

/** Maximum combined nesting depth for `{% if %}` and `{% for %}` blocks. */
export const MAX_LIQUID_NESTING_DEPTH = 8;

/** Maximum total AST nodes parsed in a single Liquid template. */
export const MAX_LIQUID_AST_NODES = 1000;

/** Maximum total evaluator operations permitted in a single Liquid render. */
export const MAX_LIQUID_OPERATIONS = 5000;

/** Maximum chained filters permitted inside a single `{{ ... }}` output tag. */
export const MAX_LIQUID_FILTERS_PER_TAG = 8;

/** Maximum path segments permitted in a variable lookup (e.g. `event.a.b.c`). */
export const MAX_LIQUID_PATH_SEGMENTS = 8;

/** Maximum nesting depth for parenthesized or boolean expressions in `{% if %}`. */
export const MAX_LIQUID_EXPR_DEPTH = 16;

/** Maximum tokens permitted inside a single `{% if %}` or `{% elsif %}` condition expression. */
export const MAX_LIQUID_CONDITION_TOKENS = 64;

/** Maximum diagnostics collected by `parseLiquidTemplate` and `validateLiquidSyntax`. */
export const MAX_LIQUID_DIAGNOSTICS = 100;

const FORBIDDEN_LIQUID_KEYS = new Set([
  "__proto__",
  "constructor",
  "prototype",
]);

/** Returns whether `key` is a forbidden prototype-chain traversal identifier. */
export const isForbiddenLiquidKey = (key: string) =>
  FORBIDDEN_LIQUID_KEYS.has(key) ||
  FORBIDDEN_LIQUID_KEYS.has(key.toLowerCase());

/** Runtime value flowing through Liquid expressions, loops, and filters. */
export type LiquidValue = MergeTagEventValue;

/** Path lookup expression (e.g. `first_name`, `contact.email`, `event.order.id`, `items[0].name`). */
export interface LiquidPathExpr {
  readonly kind: "path";
  readonly segments: readonly string[];
}

export interface LiquidLiteralExpr {
  readonly kind: "literal";
  readonly value: string | number | boolean | null;
}

interface LiquidEmptyExpr {
  readonly kind: "empty";
}

export type LiquidComparisonOp =
  | "=="
  | "!="
  | ">"
  | ">="
  | "<"
  | "<="
  | "contains";

interface LiquidNotExpr {
  readonly expr: LiquidExpr;
  readonly kind: "not";
}

interface LiquidBinaryExpr {
  readonly kind: "binary";
  readonly left: LiquidExpr;
  readonly op: LiquidComparisonOp | "and" | "or";
  readonly right: LiquidExpr;
}

export type LiquidExpr =
  | LiquidLiteralExpr
  | LiquidEmptyExpr
  | LiquidPathExpr
  | LiquidNotExpr
  | LiquidBinaryExpr;

export type LiquidFilterArg = LiquidLiteralExpr | LiquidPathExpr;

export interface LiquidFilterCall {
  readonly args: readonly LiquidFilterArg[];
  readonly legacyFallback?: boolean | undefined;
  readonly name: string;
}

export interface LiquidOutputExpr {
  readonly base: LiquidLiteralExpr | LiquidPathExpr;
  readonly filters: readonly LiquidFilterCall[];
}

interface LiquidTextNode {
  readonly kind: "text";
  readonly value: string;
}

export interface LiquidOutputNode {
  readonly end: number;
  readonly expr: LiquidOutputExpr;
  readonly kind: "output";
  readonly start: number;
}

export interface LiquidIfBranch {
  readonly body: readonly LiquidNode[];
  readonly condition: LiquidExpr;
}

export interface LiquidIfNode {
  readonly branches: readonly LiquidIfBranch[];
  readonly elseBody: readonly LiquidNode[];
  readonly kind: "if";
}

export interface LiquidForNode {
  readonly body: readonly LiquidNode[];
  readonly collection: LiquidPathExpr;
  readonly elseBody: readonly LiquidNode[];
  readonly kind: "for";
  readonly limit: LiquidLiteralExpr | LiquidPathExpr | null;
  readonly offset: LiquidLiteralExpr | LiquidPathExpr | null;
  readonly reversed: boolean;
  readonly variable: string;
}

export type LiquidNode =
  | LiquidTextNode
  | LiquidOutputNode
  | LiquidIfNode
  | LiquidForNode;

/** Machine-readable diagnostic code emitted by `validateLiquidSyntax`. */
export type LiquidDiagnosticCode =
  | "forbidden_property"
  | "invalid_tag"
  | "max_loop_depth_exceeded"
  | "max_nesting_depth_exceeded"
  | "mismatched_tag"
  | "node_limit_exceeded"
  | "unclosed_delimiter"
  | "unclosed_tag"
  | "unexpected_tag"
  | "unknown_filter"
  | "unknown_tag";

/** One syntax or safety diagnostic produced by `validateLiquidSyntax`. */
export interface LiquidDiagnostic {
  readonly code: LiquidDiagnosticCode;
  readonly column: number;
  readonly line: number;
  readonly message: string;
  readonly offset: number;
  readonly severity: "error" | "warning";
}

/** Result of validating a template's Liquid syntax and safety limits. */
export interface LiquidValidationResult {
  readonly diagnostics: readonly LiquidDiagnostic[];
  readonly valid: boolean;
}

/** Parsed Liquid template AST and syntax diagnostics. */
export interface LiquidProgram {
  readonly diagnostics: readonly LiquidDiagnostic[];
  readonly hasControlFlow: boolean;
  readonly nodes: readonly LiquidNode[];
  readonly truncated: boolean;
}

const URL_ATTRIBUTES = new Set([
  "action",
  "background",
  "cite",
  "data",
  "formaction",
  "href",
  "poster",
  "src",
  "xlink:href",
]);

const SAFE_URL_SCHEMES = new Set(["http", "https", "mailto", "tel"]);

/** Returns whether `attrName` (lowercased) carries an executable or navigable URL in HTML. */
export const isUrlAttribute = (attrName: string) =>
  URL_ATTRIBUTES.has(attrName);

/**
 * Checks whether `combined` (attribute value prefix + candidate substitution)
 * uses only safe URL schemes (`http`, `https`, `mailto`, `tel`) or a relative
 * URL with no scheme. Strips ASCII C0 controls, spaces, and embedded CR/LF/TAB
 * the same way WHATWG URL parsers do so obfuscated `javascript:` / `vbscript:`
 * / `data:` URIs cannot bypass the check.
 */
export const isSafeUrlAttributeValue = (combined: string) => {
  let start = 0;

  while (
    start < combined.length &&
    (combined.codePointAt(start) ?? 0) <= 0x20
  ) {
    start += 1;
  }

  let scheme = "";

  for (let i = start; i < combined.length; i += 1) {
    const code = combined.codePointAt(i) ?? 0;

    if (code === 0x09 || code === 0x0a || code === 0x0d) {
      continue;
    }

    const ch = combined[i] ?? "";

    if (ch === "/" || ch === "?" || ch === "#") {
      return true;
    }

    if (ch === ":") {
      return SAFE_URL_SCHEMES.has(scheme.toLowerCase());
    }

    if (code <= 0x20 || code === 0x7f) {
      return false;
    }

    if (scheme.length < 32) {
      scheme += ch;
    }
  }

  return true;
};
