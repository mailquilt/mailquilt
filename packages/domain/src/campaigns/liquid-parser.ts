import {
  isForbiddenLiquidKey,
  MAX_LIQUID_AST_NODES,
  MAX_LIQUID_CONDITION_TOKENS,
  MAX_LIQUID_DIAGNOSTICS,
  MAX_LIQUID_EXPR_DEPTH,
  MAX_LIQUID_FILTERS_PER_TAG,
  MAX_LIQUID_LOOP_DEPTH,
  MAX_LIQUID_NESTING_DEPTH,
  MAX_LIQUID_PATH_SEGMENTS,
} from "./liquid-ast.ts";
import type {
  LiquidComparisonOp,
  LiquidDiagnostic,
  LiquidDiagnosticCode,
  LiquidExpr,
  LiquidFilterArg,
  LiquidFilterCall,
  LiquidForNode,
  LiquidIfBranch,
  LiquidLiteralExpr,
  LiquidNode,
  LiquidOutputExpr,
  LiquidPathExpr,
  LiquidProgram,
  LiquidValidationResult,
} from "./liquid-ast.ts";
import { KNOWN_LIQUID_FILTERS } from "./liquid-filters.ts";

const EMPTY_FILTER_ARGS: readonly LiquidFilterArg[] = [];

const MAX_LIQUID_TAG_LENGTH = 2048;

const isSpace = (code: number) => code === 0x20 || code === 0x09;

const isWhitespace = (code: number) =>
  code === 0x20 || code === 0x09 || code === 0x0a || code === 0x0d;

const isDigit = (code: number) => code >= 0x30 && code <= 0x39;

const isAsciiLetter = (code: number) =>
  (code >= 0x41 && code <= 0x5a) || (code >= 0x61 && code <= 0x7a);

const isIdentifierChar = (code: number) =>
  isAsciiLetter(code) || isDigit(code) || code === 0x5f;

const isSegmentChar = (code: number) => isIdentifierChar(code) || code === 0x2d;

const skipSpaces = (input: string, start: number) => {
  let pos = start;

  while (pos < input.length && isSpace(input.codePointAt(pos) ?? 0)) {
    pos += 1;
  }

  return pos;
};

const skipWhitespace = (input: string, start: number) => {
  let pos = start;

  while (pos < input.length && isWhitespace(input.codePointAt(pos) ?? 0)) {
    pos += 1;
  }

  return pos;
};

const trimLeadingAsciiWhitespace = (text: string) => {
  let start = 0;

  while (start < text.length && isWhitespace(text.codePointAt(start) ?? 0)) {
    start += 1;
  }

  return start === 0 ? text : text.slice(start);
};

const trimTrailingAsciiWhitespace = (text: string) => {
  let end = text.length;

  while (end > 0 && isWhitespace(text.codePointAt(end - 1) ?? 0)) {
    end -= 1;
  }

  return end === text.length ? text : text.slice(0, end);
};

const buildLineStarts = (source: string) => {
  const starts: number[] = [0];
  let index = source.indexOf("\n");

  while (index !== -1) {
    starts.push(index + 1);
    index = source.indexOf("\n", index + 1);
  }

  return starts;
};

const computeLineColumnFromStarts = (
  lineStarts: readonly number[],
  sourceLength: number,
  offset: number
) => {
  const clamped = Math.max(0, Math.min(offset, sourceLength));
  let low = 0;
  let high = lineStarts.length - 1;

  while (low < high) {
    const mid = Math.floor((low + high + 1) / 2);

    if ((lineStarts[mid] ?? 0) <= clamped) {
      low = mid;
    } else {
      high = mid - 1;
    }
  }

  return {
    column: clamped - (lineStarts[low] ?? 0) + 1,
    line: low + 1,
  };
};

const scanQuotedString = (
  input: string,
  start: number,
  quote: string,
  maxEnd = input.length
) => {
  let pos = start + 1;
  const parts: string[] = [];
  const limit = Math.min(input.length, maxEnd);

  while (pos < limit) {
    const ch = input[pos];

    if (ch === "\\" && pos + 1 < limit) {
      const next = input[pos + 1];

      if (next === quote || next === "\\") {
        parts.push(next);
        pos += 2;
        continue;
      }
    }

    if (ch === quote) {
      return { end: pos + 1, value: parts.join("") };
    }

    if (ch === "\r" || ch === "\n") {
      return null;
    }

    parts.push(ch ?? "");
    pos += 1;
  }

  return null;
};

const scanDigitsEnd = (input: string, start: number) => {
  let pos = start;

  while (pos < input.length && isDigit(input.codePointAt(pos) ?? 0)) {
    pos += 1;
  }

  return pos;
};

const scanNumberLiteral = (input: string, start: number) => {
  let pos = start;

  if (input[pos] === "-") {
    if (!isDigit(input.codePointAt(pos + 1) ?? 0)) {
      return null;
    }

    pos += 1;
  }

  const intEnd = scanDigitsEnd(input, pos);

  if (intEnd === pos) {
    return null;
  }

  pos = intEnd;

  if (input[pos] === "." && isDigit(input.codePointAt(pos + 1) ?? 0)) {
    pos = scanDigitsEnd(input, pos + 1);
  }

  const nextCode = input.codePointAt(pos) ?? 0;

  if (pos < input.length && (isAsciiLetter(nextCode) || nextCode === 0x5f)) {
    return null;
  }

  const value = Number(input.slice(start, pos));

  return Number.isFinite(value) ? { end: pos, value } : null;
};

const scanIdentifier = (input: string, start: number) => {
  if (start >= input.length) {
    return null;
  }

  const firstCode = input.codePointAt(start) ?? 0;

  if (!isAsciiLetter(firstCode) && firstCode !== 0x5f) {
    return null;
  }

  let pos = start + 1;

  while (pos < input.length && isIdentifierChar(input.codePointAt(pos) ?? 0)) {
    pos += 1;
  }

  return { end: pos, value: input.slice(start, pos) };
};

const scanPathSegment = (input: string, start: number) => {
  if (start >= input.length) {
    return null;
  }

  const firstCode = input.codePointAt(start) ?? 0;

  if (!isAsciiLetter(firstCode) && firstCode !== 0x5f && !isDigit(firstCode)) {
    return null;
  }

  let pos = start + 1;

  while (pos < input.length && isSegmentChar(input.codePointAt(pos) ?? 0)) {
    pos += 1;
  }

  return { end: pos, value: input.slice(start, pos) };
};

const scanBracketIndex = (input: string, start: number) => {
  if (input[start] !== "[") {
    return null;
  }

  const digitStart = skipSpaces(input, start + 1);
  const digitEnd = scanDigitsEnd(input, digitStart);

  if (digitEnd === digitStart) {
    return null;
  }

  const indexStr = input.slice(digitStart, digitEnd);
  const pos = skipSpaces(input, digitEnd);

  if (input[pos] !== "]") {
    return null;
  }

  return { end: pos + 1, value: indexStr };
};

const scanPath = (input: string, start: number) => {
  const first = scanIdentifier(input, start);

  if (first === null) {
    return null;
  }

  const segments: string[] = [first.value];
  let pos = first.end;

  while (pos < input.length) {
    if (input[pos] === ".") {
      if (segments.length >= MAX_LIQUID_PATH_SEGMENTS) {
        return null;
      }

      const seg = scanPathSegment(input, pos + 1);

      if (seg === null) {
        return null;
      }

      segments.push(seg.value);
      pos = seg.end;
      continue;
    }

    if (input[pos] === "[") {
      if (segments.length >= MAX_LIQUID_PATH_SEGMENTS) {
        return null;
      }

      const bracket = scanBracketIndex(input, pos);

      if (bracket === null) {
        return null;
      }

      segments.push(bracket.value);
      pos = bracket.end;
      continue;
    }

    break;
  }

  return { end: pos, segments };
};

const scanPrimaryValue = (
  input: string,
  start: number,
  maxEnd = input.length
) => {
  const ch = input[start];

  if (ch === '"' || ch === "'") {
    const quoted = scanQuotedString(input, start, ch, maxEnd);

    if (quoted === null) {
      return null;
    }

    return {
      end: quoted.end,
      expr: { kind: "literal" as const, value: quoted.value },
    };
  }

  const num = scanNumberLiteral(input, start);

  if (num !== null) {
    return {
      end: num.end,
      expr: { kind: "literal" as const, value: num.value },
    };
  }

  const path = scanPath(input, start);

  if (path === null) {
    return null;
  }

  if (path.segments.length === 1) {
    const word = (path.segments[0] ?? "").toLowerCase();

    if (word === "true") {
      return {
        end: path.end,
        expr: { kind: "literal" as const, value: true },
      };
    }

    if (word === "false") {
      return {
        end: path.end,
        expr: { kind: "literal" as const, value: false },
      };
    }

    if (word === "null" || word === "nil") {
      return {
        end: path.end,
        expr: { kind: "literal" as const, value: null },
      };
    }
  }

  return {
    end: path.end,
    expr: { kind: "path" as const, segments: path.segments },
  };
};

const isOutputCloseAt = (input: string, pos: number) => {
  if (input.startsWith("-}}", pos)) {
    return { closeLength: 3, trimRight: true };
  }

  if (input.startsWith("}}", pos)) {
    return { closeLength: 2, trimRight: false };
  }

  return null;
};

const scanLegacyUnquotedFallback = (
  input: string,
  start: number,
  maxEnd = input.length
) => {
  let pos = start;
  const limit = Math.min(input.length, maxEnd);

  while (pos < limit) {
    const close = isOutputCloseAt(input, pos);

    if (close !== null) {
      return pos + close.closeLength <= limit
        ? {
            closeLength: close.closeLength,
            end: pos,
            trimRight: close.trimRight,
            value: input.slice(start, pos).trimEnd(),
          }
        : null;
    }

    if (input.startsWith("{{", pos)) {
      return null;
    }

    const ch = input[pos];

    if (ch === "\r" || ch === "\n") {
      return null;
    }

    pos += 1;
  }

  return null;
};

const scanDefaultFilterUnquotedArg = (
  input: string,
  start: number,
  maxEnd = input.length
) => {
  let pos = start;
  const limit = Math.min(input.length, maxEnd);

  while (pos < limit) {
    if (isOutputCloseAt(input, pos) !== null || input[pos] === "|") {
      return {
        end: pos,
        value: input.slice(start, pos).trimEnd(),
      };
    }

    if (input.startsWith("{{", pos)) {
      return null;
    }

    const ch = input[pos];

    if (ch === "\r" || ch === "\n") {
      return null;
    }

    pos += 1;
  }

  return null;
};

const scanFilterArgs = (
  input: string,
  start: number,
  filterName: string,
  maxEnd = input.length
) => {
  const args: LiquidFilterArg[] = [];
  let pos = skipSpaces(input, start);

  if (filterName === "default") {
    const ch = input[pos];

    if (ch === '"' || ch === "'") {
      const quoted = scanQuotedString(input, pos, ch, maxEnd);

      if (quoted === null) {
        return null;
      }

      args.push({ kind: "literal", value: quoted.value });
      pos = skipSpaces(input, quoted.end);

      return { args, end: pos };
    }

    const unquoted = scanDefaultFilterUnquotedArg(input, pos, maxEnd);

    if (unquoted === null) {
      return null;
    }

    args.push({ kind: "literal", value: unquoted.value });

    return { args, end: unquoted.end };
  }

  const MAX_FILTER_ARGS = 4;

  while (args.length < MAX_FILTER_ARGS) {
    const arg = scanPrimaryValue(input, pos, maxEnd);

    if (arg === null) {
      return null;
    }

    args.push(arg.expr);
    pos = skipSpaces(input, arg.end);

    if (input[pos] !== ",") {
      return { args, end: pos };
    }

    pos = skipSpaces(input, pos + 1);
  }

  return null;
};

interface ScannedOutputTag {
  readonly end: number;
  readonly expr: LiquidOutputExpr;
  readonly start: number;
  readonly trimLeft: boolean;
  readonly trimRight: boolean;
}

const scanLegacyPipeFallback = (
  input: string,
  pos: number,
  openIndex: number,
  base: LiquidLiteralExpr | LiquidPathExpr,
  trimLeft: boolean,
  maxEnd: number
) => {
  const quote = input[pos];

  if (quote === '"' || quote === "'") {
    const quoted = scanQuotedString(input, pos, quote, maxEnd);

    if (quoted === null) {
      return null;
    }

    const afterQuote = skipSpaces(input, quoted.end);
    const close = isOutputCloseAt(input, afterQuote);

    if (close === null || afterQuote + close.closeLength > maxEnd) {
      return null;
    }

    return {
      end: afterQuote + close.closeLength,
      expr: {
        base,
        filters: [
          {
            args: [{ kind: "literal" as const, value: quoted.value }],
            legacyFallback: true,
            name: "default",
          },
        ],
      },
      start: openIndex,
      trimLeft,
      trimRight: close.trimRight,
    } satisfies ScannedOutputTag;
  }

  const unquoted = scanLegacyUnquotedFallback(input, pos, maxEnd);

  if (unquoted === null) {
    return null;
  }

  return {
    end: unquoted.end + unquoted.closeLength,
    expr: {
      base,
      filters: [
        {
          args: [{ kind: "literal" as const, value: unquoted.value }],
          legacyFallback: true,
          name: "default",
        },
      ],
    },
    start: openIndex,
    trimLeft,
    trimRight: unquoted.trimRight,
  } satisfies ScannedOutputTag;
};

const scanChainedFilter = (input: string, start: number, maxEnd: number) => {
  const ident = scanIdentifier(input, start);

  if (ident === null || ident.end > maxEnd) {
    return null;
  }

  const name = ident.value.toLowerCase();
  let pos = skipSpaces(input, ident.end);

  if (input[pos] !== ":") {
    return {
      end: pos,
      filter: { args: EMPTY_FILTER_ARGS, name },
    };
  }

  const scannedArgs = scanFilterArgs(input, pos + 1, name, maxEnd);

  if (scannedArgs === null) {
    return null;
  }

  pos = skipSpaces(input, scannedArgs.end);

  return {
    end: pos,
    filter: { args: scannedArgs.args, name },
  };
};

const scanOutputFilterChain = (
  input: string,
  startPos: number,
  maxEnd: number
) => {
  const filters: LiquidFilterCall[] = [];
  let pos = startPos;

  while (input[pos] === "|") {
    if (filters.length >= MAX_LIQUID_FILTERS_PER_TAG || pos >= maxEnd) {
      return null;
    }

    pos = skipSpaces(input, pos + 1);

    const parsedFilter = scanChainedFilter(input, pos, maxEnd);

    if (parsedFilter === null || parsedFilter.end > maxEnd) {
      return null;
    }

    filters.push(parsedFilter.filter);
    pos = skipSpaces(input, parsedFilter.end);
  }

  const finalClose = isOutputCloseAt(input, pos);

  if (finalClose === null || pos + finalClose.closeLength > maxEnd) {
    return null;
  }

  return {
    end: pos + finalClose.closeLength,
    filters,
    trimRight: finalClose.trimRight,
  };
};

/**
 * Scans one `{{ ... }}` (or `{{- ... -}}`) output tag starting at `openIndex`.
 * Returns `null` when malformed so non-tag braces remain untouched literal text.
 */
export const scanOutputTag = (input: string, openIndex: number) => {
  if (!input.startsWith("{{", openIndex)) {
    return null;
  }

  const maxEnd = Math.min(input.length, openIndex + MAX_LIQUID_TAG_LENGTH);
  let pos = openIndex + 2;
  let trimLeft = false;

  if (input[pos] === "-") {
    trimLeft = true;
    pos += 1;
  }

  pos = skipSpaces(input, pos);

  if (pos >= maxEnd) {
    return null;
  }

  const base = scanPrimaryValue(input, pos, maxEnd);

  if (base === null || base.end > maxEnd) {
    return null;
  }

  pos = skipSpaces(input, base.end);

  const immediateClose = isOutputCloseAt(input, pos);

  if (immediateClose !== null) {
    return pos + immediateClose.closeLength <= maxEnd
      ? ({
          end: pos + immediateClose.closeLength,
          expr: { base: base.expr, filters: [] },
          start: openIndex,
          trimLeft,
          trimRight: immediateClose.trimRight,
        } satisfies ScannedOutputTag)
      : null;
  }

  if (input[pos] !== "|") {
    return null;
  }

  const afterFirstPipe = skipSpaces(input, pos + 1);
  const firstQuote = input[afterFirstPipe];

  if (firstQuote === '"' || firstQuote === "'") {
    return scanLegacyPipeFallback(
      input,
      afterFirstPipe,
      openIndex,
      base.expr,
      trimLeft,
      maxEnd
    );
  }

  const firstIdent = scanIdentifier(input, afterFirstPipe);

  if (firstIdent === null) {
    return scanLegacyPipeFallback(
      input,
      afterFirstPipe,
      openIndex,
      base.expr,
      trimLeft,
      maxEnd
    );
  }

  const afterIdent = skipSpaces(input, firstIdent.end);
  const lowerName = firstIdent.value.toLowerCase();
  const nextChar = input[afterIdent];

  const isLiquidFilterChain =
    KNOWN_LIQUID_FILTERS.has(lowerName) &&
    (nextChar === ":" ||
      nextChar === "|" ||
      isOutputCloseAt(input, afterIdent) !== null);

  if (!isLiquidFilterChain) {
    return scanLegacyPipeFallback(
      input,
      afterFirstPipe,
      openIndex,
      base.expr,
      trimLeft,
      maxEnd
    );
  }

  const chain = scanOutputFilterChain(input, pos, maxEnd);

  if (chain === null) {
    return null;
  }

  return {
    end: chain.end,
    expr: { base: base.expr, filters: chain.filters },
    start: openIndex,
    trimLeft,
    trimRight: chain.trimRight,
  } satisfies ScannedOutputTag;
};

type ExprToken =
  | {
      readonly kind: "op";
      readonly value: LiquidComparisonOp | "and" | "or" | "not";
    }
  | { readonly kind: "lparen" }
  | { readonly kind: "rparen" }
  | { readonly kind: "empty" }
  | {
      readonly kind: "literal";
      readonly value: string | number | boolean | null;
    }
  | { readonly kind: "path"; readonly segments: readonly string[] };

const TWO_CHAR_OPS = new Map<string, LiquidComparisonOp>([
  ["==", "=="],
  ["!=", "!="],
  [">=", ">="],
  ["<=", "<="],
]);

const KEYWORD_TOKENS = new Map<string, ExprToken>([
  ["and", { kind: "op", value: "and" }],
  ["contains", { kind: "op", value: "contains" }],
  ["empty", { kind: "empty" }],
  ["false", { kind: "literal", value: false }],
  ["nil", { kind: "literal", value: null }],
  ["not", { kind: "op", value: "not" }],
  ["null", { kind: "literal", value: null }],
  ["or", { kind: "op", value: "or" }],
  ["true", { kind: "literal", value: true }],
]);

const tokenFromPath = (segments: readonly string[]) => {
  if (segments.length === 1) {
    const keyword = KEYWORD_TOKENS.get((segments[0] ?? "").toLowerCase());

    if (keyword !== undefined) {
      return keyword;
    }
  }

  return { kind: "path" as const, segments } satisfies ExprToken;
};

const scanNextConditionToken = (input: string, pos: number) => {
  const ch = input[pos] ?? "";

  if (ch === "(") {
    return { end: pos + 1, token: { kind: "lparen" as const } };
  }

  if (ch === ")") {
    return { end: pos + 1, token: { kind: "rparen" as const } };
  }

  const twoOp = TWO_CHAR_OPS.get(input.slice(pos, pos + 2));

  if (twoOp !== undefined) {
    return {
      end: pos + 2,
      token: { kind: "op" as const, value: twoOp },
    };
  }

  if (ch === ">") {
    return {
      end: pos + 1,
      token: { kind: "op" as const, value: ">" as const },
    };
  }

  if (ch === "<") {
    return {
      end: pos + 1,
      token: { kind: "op" as const, value: "<" as const },
    };
  }

  if (ch === '"' || ch === "'") {
    const quoted = scanQuotedString(input, pos, ch);

    return quoted === null
      ? null
      : {
          end: quoted.end,
          token: { kind: "literal" as const, value: quoted.value },
        };
  }

  const num = scanNumberLiteral(input, pos);

  if (num !== null) {
    return {
      end: num.end,
      token: { kind: "literal" as const, value: num.value },
    };
  }

  const path = scanPath(input, pos);

  return path === null
    ? null
    : { end: path.end, token: tokenFromPath(path.segments) };
};

const tokenizeCondition = (input: string) => {
  const tokens: ExprToken[] = [];
  let pos = 0;

  while (pos < input.length) {
    pos = skipWhitespace(input, pos);

    if (pos >= input.length) {
      break;
    }

    if (tokens.length >= MAX_LIQUID_CONDITION_TOKENS) {
      return null;
    }

    const scanned = scanNextConditionToken(input, pos);

    if (scanned === null) {
      return null;
    }

    tokens.push(scanned.token);
    pos = scanned.end;
  }

  return tokens;
};

const COMPARISON_OPS = new Set<string>([
  "==",
  "!=",
  ">",
  ">=",
  "<",
  "<=",
  "contains",
]);

const isComparisonOp = (value: string): value is LiquidComparisonOp =>
  COMPARISON_OPS.has(value);

const isOpToken = (token: ExprToken | undefined, op: "and" | "or" | "not") =>
  token?.kind === "op" && token.value === op;

type ParseExprAtDepth = (depth: number) => LiquidExpr | null;

const parseConditionExpr = (raw: string) => {
  const tokens = tokenizeCondition(raw);

  if (tokens === null || tokens.length === 0) {
    return null;
  }

  let index = 0;

  const parsePrimary: ParseExprAtDepth = (depth) => {
    if (depth > MAX_LIQUID_EXPR_DEPTH) {
      return null;
    }

    const token = tokens[index];

    if (token === undefined) {
      return null;
    }

    if (token.kind === "lparen") {
      index += 1;
      const inner = parseOr(depth + 1);

      if (inner === null || tokens[index]?.kind !== "rparen") {
        return null;
      }

      index += 1;

      return inner;
    }

    if (token.kind === "literal") {
      index += 1;

      return { kind: "literal", value: token.value };
    }

    if (token.kind === "empty") {
      index += 1;

      return { kind: "empty" };
    }

    if (token.kind === "path") {
      index += 1;

      return { kind: "path", segments: token.segments };
    }

    return null;
  };

  const parseComparison: ParseExprAtDepth = (depth) => {
    const left = parsePrimary(depth);

    if (left === null) {
      return null;
    }

    const next = tokens[index];

    if (next?.kind === "op" && isComparisonOp(next.value)) {
      index += 1;
      const right = parsePrimary(depth + 1);

      if (right === null) {
        return null;
      }

      return { kind: "binary", left, op: next.value, right };
    }

    return left;
  };

  const parseNot: ParseExprAtDepth = (depth) => {
    if (depth > MAX_LIQUID_EXPR_DEPTH) {
      return null;
    }

    if (isOpToken(tokens[index], "not")) {
      index += 1;
      const operand = parseNot(depth + 1);

      if (operand === null) {
        return null;
      }

      return { expr: operand, kind: "not" };
    }

    return parseComparison(depth);
  };

  const parseAnd: ParseExprAtDepth = (depth) => {
    let left = parseNot(depth);

    if (left === null) {
      return null;
    }

    while (isOpToken(tokens[index], "and")) {
      index += 1;
      const right = parseNot(depth + 1);

      if (right === null) {
        return null;
      }

      left = { kind: "binary", left, op: "and", right };
    }

    return left;
  };

  const parseOr: ParseExprAtDepth = (depth) => {
    let left = parseAnd(depth);

    if (left === null) {
      return null;
    }

    while (isOpToken(tokens[index], "or")) {
      index += 1;
      const right = parseAnd(depth + 1);

      if (right === null) {
        return null;
      }

      left = { kind: "binary", left, op: "or", right };
    }

    return left;
  };

  const expr = parseOr(0);

  if (expr === null || index !== tokens.length) {
    return null;
  }

  return expr;
};

interface ParsedForHeader {
  readonly collection: LiquidPathExpr;
  readonly limit: LiquidLiteralExpr | LiquidPathExpr | null;
  readonly offset: LiquidLiteralExpr | LiquidPathExpr | null;
  readonly reversed: boolean;
  readonly variable: string;
}

const parseForHeader = (raw: string) => {
  let pos = skipWhitespace(raw, 0);
  const varIdent = scanIdentifier(raw, pos);

  if (varIdent === null) {
    return null;
  }

  const variable = varIdent.value;

  if (isForbiddenLiquidKey(variable) || variable.toLowerCase() === "forloop") {
    return null;
  }

  pos = skipWhitespace(raw, varIdent.end);
  const inKeyword = scanIdentifier(raw, pos);

  if (inKeyword === null || inKeyword.value.toLowerCase() !== "in") {
    return null;
  }

  pos = skipWhitespace(raw, inKeyword.end);
  const collectionPath = scanPath(raw, pos);

  if (collectionPath === null) {
    return null;
  }

  const collection: LiquidPathExpr = {
    kind: "path",
    segments: collectionPath.segments,
  };

  pos = skipWhitespace(raw, collectionPath.end);

  let limit: LiquidLiteralExpr | LiquidPathExpr | null = null;
  let offset: LiquidLiteralExpr | LiquidPathExpr | null = null;
  let reversed = false;

  while (pos < raw.length) {
    if (raw[pos] === ",") {
      pos = skipWhitespace(raw, pos + 1);
      continue;
    }

    const opt = scanIdentifier(raw, pos);

    if (opt === null) {
      return null;
    }

    const optName = opt.value.toLowerCase();

    pos = skipWhitespace(raw, opt.end);

    if (optName === "reversed") {
      reversed = true;
      continue;
    }

    if ((optName !== "limit" && optName !== "offset") || raw[pos] !== ":") {
      return null;
    }

    pos = skipWhitespace(raw, pos + 1);
    const val = scanPrimaryValue(raw, pos);

    if (val === null) {
      return null;
    }

    if (optName === "limit") {
      limit = val.expr;
    } else {
      offset = val.expr;
    }

    pos = skipWhitespace(raw, val.end);
  }

  return {
    collection,
    limit,
    offset,
    reversed,
    variable,
  } satisfies ParsedForHeader;
};

const skipQuotedStringEnd = (
  input: string,
  start: number,
  quote: string,
  limit: number
) => {
  let pos = start + 1;

  while (pos < limit) {
    const ch = input[pos];

    if (ch === "\\" && pos + 1 < limit) {
      const next = input[pos + 1];

      if (next === quote || next === "\\") {
        pos += 2;
        continue;
      }
    }

    if (ch === quote) {
      return pos + 1;
    }

    if (ch === "\r" || ch === "\n") {
      return -1;
    }

    pos += 1;
  }

  return limit < input.length ? -2 : -1;
};

const scanBlockTagSpan = (input: string, openIndex: number) => {
  if (!input.startsWith("{%", openIndex)) {
    return { kind: "unclosed" as const };
  }

  let pos = openIndex + 2;
  let trimLeft = false;

  if (input[pos] === "-") {
    trimLeft = true;
    pos += 1;
  }

  const bodyStart = pos;
  const limit = Math.min(input.length, openIndex + MAX_LIQUID_TAG_LENGTH);

  while (pos < limit) {
    const ch = input[pos];

    if (ch === '"' || ch === "'") {
      const quotedEnd = skipQuotedStringEnd(input, pos, ch, limit);

      if (quotedEnd === -1) {
        return { kind: "unclosed" as const };
      }

      if (quotedEnd === -2) {
        return { kind: "too_long" as const };
      }

      pos = quotedEnd;
      continue;
    }

    if (input.startsWith("{%", pos)) {
      return { kind: "unclosed" as const };
    }

    if (input.startsWith("-%}", pos)) {
      return pos + 3 <= limit
        ? {
            body: input.slice(bodyStart, pos).trim(),
            end: pos + 3,
            kind: "tag" as const,
            trimLeft,
            trimRight: true,
          }
        : { kind: "too_long" as const };
    }

    if (input.startsWith("%}", pos)) {
      return pos + 2 <= limit
        ? {
            body: input.slice(bodyStart, pos).trim(),
            end: pos + 2,
            kind: "tag" as const,
            trimLeft,
            trimRight: false,
          }
        : { kind: "too_long" as const };
    }

    pos += 1;
  }

  return limit < input.length
    ? { kind: "too_long" as const }
    : { kind: "unclosed" as const };
};

const addDiagnostic = (
  state: ParserState,
  source: string,
  offset: number,
  code: LiquidDiagnosticCode,
  severity: "error" | "warning",
  message: string
) => {
  const isError = severity === "error";

  if (state.diagnostics.length >= MAX_LIQUID_DIAGNOSTICS) {
    if (!isError || state.hasError) {
      return;
    }

    state.hasError = true;
    state.lineStarts ??= buildLineStarts(source);

    const { column, line } = computeLineColumnFromStarts(
      state.lineStarts,
      source.length,
      offset
    );

    state.diagnostics[state.diagnostics.length - 1] = {
      code,
      column,
      line,
      message,
      offset,
      severity,
    };

    return;
  }

  if (isError) {
    state.hasError = true;
  }

  state.lineStarts ??= buildLineStarts(source);

  const { column, line } = computeLineColumnFromStarts(
    state.lineStarts,
    source.length,
    offset
  );

  state.diagnostics.push({
    code,
    column,
    line,
    message,
    offset,
    severity,
  });
};

const checkPathForForbiddenKeys = (
  state: ParserState,
  segments: readonly string[],
  source: string,
  offset: number
) => {
  for (const segment of segments) {
    if (isForbiddenLiquidKey(segment)) {
      addDiagnostic(
        state,
        source,
        offset,
        "forbidden_property",
        "error",
        `Property '${segment}' is blocked to prevent prototype traversal.`
      );

      return;
    }
  }
};

const checkExprForForbiddenKeys = (
  state: ParserState,
  expr: LiquidExpr,
  source: string,
  offset: number
) => {
  const stack: LiquidExpr[] = [expr];

  while (stack.length > 0) {
    const current = stack.pop();

    if (current === undefined) {
      continue;
    }

    if (current.kind === "path") {
      checkPathForForbiddenKeys(state, current.segments, source, offset);
    } else if (current.kind === "not") {
      stack.push(current.expr);
    } else if (current.kind === "binary") {
      stack.push(current.left, current.right);
    }
  }
};

const checkOutputDiagnostics = (
  state: ParserState,
  expr: LiquidOutputExpr,
  source: string,
  offset: number
) => {
  if (expr.base.kind === "path") {
    checkPathForForbiddenKeys(state, expr.base.segments, source, offset);
  }

  for (const filter of expr.filters) {
    if (!filter.legacyFallback && !KNOWN_LIQUID_FILTERS.has(filter.name)) {
      addDiagnostic(
        state,
        source,
        offset,
        "unknown_filter",
        "warning",
        `Unknown Liquid filter '${filter.name}'.`
      );
    }

    for (const arg of filter.args) {
      if (arg.kind === "path") {
        checkPathForForbiddenKeys(state, arg.segments, source, offset);
      }
    }
  }
};

interface IfStackFrame {
  readonly branches: {
    readonly body: LiquidNode[];
    readonly condition: LiquidExpr;
    readonly rawTag: string;
  }[];
  elseBody: LiquidNode[];
  elseRawTag: string | null;
  inElse: boolean;
  readonly kind: "if";
  readonly offset: number;
}

interface ForStackFrame {
  readonly body: LiquidNode[];
  readonly elseBody: LiquidNode[];
  elseRawTag: string | null;
  readonly header: ParsedForHeader;
  inElse: boolean;
  readonly kind: "for";
  readonly offset: number;
  readonly rawTag: string;
}

type BlockStackFrame = IfStackFrame | ForStackFrame;

const activeNodeList = (
  root: LiquidNode[],
  stack: readonly BlockStackFrame[]
) => {
  const top = stack.at(-1);

  if (top === undefined) {
    return root;
  }

  if (top.kind === "if") {
    if (top.inElse) {
      return top.elseBody;
    }

    return top.branches.at(-1)?.body ?? root;
  }

  return top.inElse ? top.elseBody : top.body;
};

const pushTextNode = (target: LiquidNode[], value: string) => {
  if (value.length === 0) {
    return;
  }

  const prev = target.at(-1);

  if (prev?.kind === "text") {
    target[target.length - 1] = {
      kind: "text",
      value: `${prev.value}${value}`,
    };

    return;
  }

  target.push({ kind: "text", value });
};

const trimTrailingFromTarget = (target: LiquidNode[]) => {
  const prev = target.at(-1);

  if (prev?.kind !== "text") {
    return;
  }

  const trimmed = trimTrailingAsciiWhitespace(prev.value);

  if (trimmed.length === 0) {
    target.pop();
  } else {
    target[target.length - 1] = { kind: "text", value: trimmed };
  }
};

const flattenUnclosedFrame = (frame: BlockStackFrame, target: LiquidNode[]) => {
  if (frame.kind === "if") {
    for (const branch of frame.branches) {
      pushTextNode(target, branch.rawTag);

      for (const child of branch.body) {
        target.push(child);
      }
    }

    if (frame.elseRawTag !== null) {
      pushTextNode(target, frame.elseRawTag);

      for (const child of frame.elseBody) {
        target.push(child);
      }
    }

    return;
  }

  pushTextNode(target, frame.rawTag);

  for (const child of frame.body) {
    target.push(child);
  }

  if (frame.elseRawTag !== null) {
    pushTextNode(target, frame.elseRawTag);

    for (const child of frame.elseBody) {
      target.push(child);
    }
  }
};

interface ParserState {
  astNodes: number;
  readonly diagnostics: LiquidDiagnostic[];
  hasControlFlow: boolean;
  hasError: boolean;
  lineStarts: number[] | null;
  loopDepth: number;
  nodeLimitReported: boolean;
  readonly pendingText: string[];
  readonly root: LiquidNode[];
  readonly stack: BlockStackFrame[];
  trimNextLeading: boolean;
}

const flushPendingText = (state: ParserState) => {
  if (state.pendingText.length === 0) {
    return;
  }

  const combined =
    state.pendingText.length === 1
      ? (state.pendingText[0] ?? "")
      : state.pendingText.join("");

  state.pendingText.length = 0;
  pushTextNode(activeNodeList(state.root, state.stack), combined);
};

const appendText = (state: ParserState, raw: string) => {
  if (raw.length > 0) {
    state.pendingText.push(raw);
  }
};

const emitLiteralChunk = (state: ParserState, raw: string) => {
  let chunk = raw;

  if (state.trimNextLeading) {
    chunk = trimLeadingAsciiWhitespace(chunk);
    state.trimNextLeading = false;
  }

  if (chunk.length > 0) {
    state.pendingText.push(chunk);
  }
};

const recordAstNode = (state: ParserState, source: string, offset: number) => {
  state.astNodes += 1;

  if (state.astNodes > MAX_LIQUID_AST_NODES && !state.nodeLimitReported) {
    state.nodeLimitReported = true;
    addDiagnostic(
      state,
      source,
      offset,
      "node_limit_exceeded",
      "error",
      `Template exceeds the maximum of ${MAX_LIQUID_AST_NODES} Liquid nodes.`
    );
  }

  return state.astNodes <= MAX_LIQUID_AST_NODES;
};

interface BlockTagInput {
  readonly offset: number;
  readonly rawTag: string;
  readonly rest: string;
  readonly source: string;
}

const handleIfKeyword = (state: ParserState, input: BlockTagInput) => {
  const condition = parseConditionExpr(input.rest);

  if (condition === null) {
    addDiagnostic(
      state,
      input.source,
      input.offset,
      "invalid_tag",
      "error",
      "Malformed 'if' condition."
    );
    appendText(state, input.rawTag);

    return;
  }

  state.hasControlFlow = true;
  checkExprForForbiddenKeys(state, condition, input.source, input.offset);

  if (state.stack.length >= MAX_LIQUID_NESTING_DEPTH) {
    addDiagnostic(
      state,
      input.source,
      input.offset,
      "max_nesting_depth_exceeded",
      "error",
      `Block nesting exceeds the maximum depth of ${MAX_LIQUID_NESTING_DEPTH}.`
    );
    appendText(state, input.rawTag);

    return;
  }

  flushPendingText(state);
  state.stack.push({
    branches: [{ body: [], condition, rawTag: input.rawTag }],
    elseBody: [],
    elseRawTag: null,
    inElse: false,
    kind: "if",
    offset: input.offset,
  });
};

const handleElsifKeyword = (state: ParserState, input: BlockTagInput) => {
  const top = state.stack.at(-1);

  if (top?.kind !== "if" || top.inElse) {
    addDiagnostic(
      state,
      input.source,
      input.offset,
      "unexpected_tag",
      "error",
      "Unexpected 'elsif' tag outside an open 'if' block."
    );
    appendText(state, input.rawTag);

    return;
  }

  const condition = parseConditionExpr(input.rest);

  if (condition === null) {
    addDiagnostic(
      state,
      input.source,
      input.offset,
      "invalid_tag",
      "error",
      "Malformed 'elsif' condition."
    );
    appendText(state, input.rawTag);

    return;
  }

  checkExprForForbiddenKeys(state, condition, input.source, input.offset);
  flushPendingText(state);
  top.branches.push({ body: [], condition, rawTag: input.rawTag });
};

const handleElseKeyword = (state: ParserState, input: BlockTagInput) => {
  const top = state.stack.at(-1);

  if (top === undefined || top.inElse || input.rest.length > 0) {
    const isUnexpected = top === undefined || top.inElse;

    addDiagnostic(
      state,
      input.source,
      input.offset,
      isUnexpected ? "unexpected_tag" : "invalid_tag",
      "error",
      input.rest.length > 0
        ? "'else' tag does not accept arguments."
        : "Unexpected 'else' tag."
    );
    appendText(state, input.rawTag);

    return;
  }

  flushPendingText(state);
  top.inElse = true;
  top.elseRawTag = input.rawTag;
};

const handleEndIfKeyword = (state: ParserState, input: BlockTagInput) => {
  const top = state.stack.at(-1);

  if (input.rest.length > 0) {
    addDiagnostic(
      state,
      input.source,
      input.offset,
      "invalid_tag",
      "error",
      "'endif' tag does not accept arguments."
    );
    appendText(state, input.rawTag);

    return;
  }

  if (top === undefined) {
    addDiagnostic(
      state,
      input.source,
      input.offset,
      "unexpected_tag",
      "error",
      "Unexpected 'endif' with no matching 'if'."
    );
    appendText(state, input.rawTag);

    return;
  }

  if (top.kind !== "if") {
    addDiagnostic(
      state,
      input.source,
      input.offset,
      "mismatched_tag",
      "error",
      "Expected 'endfor' before 'endif'."
    );
    appendText(state, input.rawTag);

    return;
  }

  flushPendingText(state);
  state.stack.pop();

  if (recordAstNode(state, input.source, top.offset)) {
    const branches: LiquidIfBranch[] = top.branches.map((branch) => ({
      body: branch.body,
      condition: branch.condition,
    }));

    activeNodeList(state.root, state.stack).push({
      branches,
      elseBody: top.elseBody,
      kind: "if",
    });
  }
};

const handleForKeyword = (state: ParserState, input: BlockTagInput) => {
  const header = parseForHeader(input.rest);

  if (header === null) {
    addDiagnostic(
      state,
      input.source,
      input.offset,
      "invalid_tag",
      "error",
      "Malformed 'for' tag. Expected: for <item> in <collection> [limit: N] [offset: N]."
    );
    appendText(state, input.rawTag);

    return;
  }

  state.hasControlFlow = true;
  checkPathForForbiddenKeys(
    state,
    header.collection.segments,
    input.source,
    input.offset
  );

  if (header.limit?.kind === "path") {
    checkPathForForbiddenKeys(
      state,
      header.limit.segments,
      input.source,
      input.offset
    );
  }

  if (header.offset?.kind === "path") {
    checkPathForForbiddenKeys(
      state,
      header.offset.segments,
      input.source,
      input.offset
    );
  }

  if (state.stack.length >= MAX_LIQUID_NESTING_DEPTH) {
    addDiagnostic(
      state,
      input.source,
      input.offset,
      "max_nesting_depth_exceeded",
      "error",
      `Block nesting exceeds the maximum depth of ${MAX_LIQUID_NESTING_DEPTH}.`
    );
    appendText(state, input.rawTag);

    return;
  }

  state.loopDepth += 1;

  if (state.loopDepth > MAX_LIQUID_LOOP_DEPTH) {
    addDiagnostic(
      state,
      input.source,
      input.offset,
      "max_loop_depth_exceeded",
      "error",
      `Nested loops exceed the maximum depth of ${MAX_LIQUID_LOOP_DEPTH}.`
    );
  }

  flushPendingText(state);
  state.stack.push({
    body: [],
    elseBody: [],
    elseRawTag: null,
    header,
    inElse: false,
    kind: "for",
    offset: input.offset,
    rawTag: input.rawTag,
  });
};

const handleEndForKeyword = (state: ParserState, input: BlockTagInput) => {
  const top = state.stack.at(-1);

  if (input.rest.length > 0) {
    addDiagnostic(
      state,
      input.source,
      input.offset,
      "invalid_tag",
      "error",
      "'endfor' tag does not accept arguments."
    );
    appendText(state, input.rawTag);

    return;
  }

  if (top === undefined) {
    addDiagnostic(
      state,
      input.source,
      input.offset,
      "unexpected_tag",
      "error",
      "Unexpected 'endfor' with no matching 'for'."
    );
    appendText(state, input.rawTag);

    return;
  }

  if (top.kind !== "for") {
    addDiagnostic(
      state,
      input.source,
      input.offset,
      "mismatched_tag",
      "error",
      "Expected 'endif' before 'endfor'."
    );
    appendText(state, input.rawTag);

    return;
  }

  flushPendingText(state);
  state.stack.pop();
  state.loopDepth = Math.max(0, state.loopDepth - 1);

  if (recordAstNode(state, input.source, top.offset)) {
    const node: LiquidForNode = {
      body: top.body,
      collection: top.header.collection,
      elseBody: top.elseBody,
      kind: "for",
      limit: top.header.limit,
      offset: top.header.offset,
      reversed: top.header.reversed,
      variable: top.header.variable,
    };

    activeNodeList(state.root, state.stack).push(node);
  }
};

const BLOCK_KEYWORD_HANDLERS = new Map<
  string,
  (state: ParserState, input: BlockTagInput) => void
>([
  ["if", handleIfKeyword],
  ["elsif", handleElsifKeyword],
  ["else", handleElseKeyword],
  ["endif", handleEndIfKeyword],
  ["for", handleForKeyword],
  ["endfor", handleEndForKeyword],
]);

const handleBlockKeyword = (
  state: ParserState,
  source: string,
  offset: number,
  rawTag: string,
  body: string
) => {
  const kwIdent = scanIdentifier(body, 0);

  if (kwIdent === null) {
    addDiagnostic(
      state,
      source,
      offset,
      "invalid_tag",
      "error",
      "Empty or malformed Liquid tag."
    );
    appendText(state, rawTag);

    return;
  }

  const keyword = kwIdent.value.toLowerCase();
  const rest = body.slice(kwIdent.end).trim();
  const handler = BLOCK_KEYWORD_HANDLERS.get(keyword);

  if (handler !== undefined) {
    handler(state, { offset, rawTag, rest, source });

    return;
  }

  addDiagnostic(
    state,
    source,
    offset,
    "unknown_tag",
    "error",
    `Unsupported Liquid tag '${keyword}'.`
  );
  appendText(state, rawTag);
};

interface DelimiterCache {
  nextBlockClose: number;
  nextBlockOpen: number;
  nextOutputClose: number;
  nextOutputOpen: number;
}

const findNextDelimiter = (
  input: string,
  cursor: number,
  cache: DelimiterCache
) => {
  if (cache.nextOutputOpen !== -1 && cache.nextOutputOpen < cursor) {
    cache.nextOutputOpen = input.indexOf("{{", cursor);
  }

  if (cache.nextBlockOpen !== -1 && cache.nextBlockOpen < cursor) {
    cache.nextBlockOpen = input.indexOf("{%", cursor);
  }

  const { nextBlockOpen, nextOutputOpen } = cache;

  if (nextOutputOpen === -1 && nextBlockOpen === -1) {
    return null;
  }

  if (nextOutputOpen === -1) {
    return { index: nextBlockOpen, kind: "block" as const };
  }

  if (nextBlockOpen === -1 || nextOutputOpen < nextBlockOpen) {
    return { index: nextOutputOpen, kind: "output" as const };
  }

  return { index: nextBlockOpen, kind: "block" as const };
};

const hasClosingOutputTag = (
  template: string,
  from: number,
  cache: DelimiterCache
) => {
  if (cache.nextOutputClose === -1) {
    return false;
  }

  if (cache.nextOutputClose < from) {
    cache.nextOutputClose = template.indexOf("}}", from);
  }

  return cache.nextOutputClose !== -1;
};

const hasClosingBlockTag = (
  template: string,
  from: number,
  cache: DelimiterCache
) => {
  if (cache.nextBlockClose === -1) {
    return false;
  }

  if (cache.nextBlockClose < from) {
    cache.nextBlockClose = template.indexOf("%}", from);
  }

  return cache.nextBlockClose !== -1;
};

/** Parses a Liquid template into a bounded AST and diagnostics without throwing. */
export const parseLiquidTemplate = (template: string) => {
  const state: ParserState = {
    astNodes: 0,
    diagnostics: [],
    hasControlFlow: false,
    hasError: false,
    lineStarts: null,
    loopDepth: 0,
    nodeLimitReported: false,
    pendingText: [],
    root: [],
    stack: [],
    trimNextLeading: false,
  };

  const delimiterCache: DelimiterCache = {
    nextBlockClose: -2,
    nextBlockOpen: -2,
    nextOutputClose: -2,
    nextOutputOpen: -2,
  };

  let cursor = 0;

  while (cursor < template.length) {
    const next = findNextDelimiter(template, cursor, delimiterCache);

    if (next === null) {
      emitLiteralChunk(state, template.slice(cursor));
      break;
    }

    if (next.kind === "output") {
      const hasClose = hasClosingOutputTag(
        template,
        next.index + 2,
        delimiterCache
      );

      const parsed = hasClose ? scanOutputTag(template, next.index) : null;

      if (parsed === null) {
        if (!template.startsWith("{{{", next.index)) {
          if (hasClose) {
            addDiagnostic(
              state,
              template,
              next.index,
              "invalid_tag",
              "error",
              "Malformed merge tag expression."
            );
          } else {
            addDiagnostic(
              state,
              template,
              next.index,
              "unclosed_delimiter",
              "error",
              "Unclosed '{{' merge tag."
            );
          }
        }

        const step = template.startsWith("{{{", next.index) ? 1 : 2;

        emitLiteralChunk(state, template.slice(cursor, next.index + step));
        cursor = next.index + step;
        continue;
      }

      emitLiteralChunk(state, template.slice(cursor, next.index));
      flushPendingText(state);

      if (parsed.trimLeft) {
        trimTrailingFromTarget(activeNodeList(state.root, state.stack));
      }

      checkOutputDiagnostics(state, parsed.expr, template, next.index);

      if (recordAstNode(state, template, next.index)) {
        activeNodeList(state.root, state.stack).push({
          end: parsed.end,
          expr: parsed.expr,
          kind: "output",
          start: parsed.start,
        });
      }

      state.trimNextLeading = parsed.trimRight;
      cursor = parsed.end;
      continue;
    }

    const hasBlockClose = hasClosingBlockTag(
      template,
      next.index + 2,
      delimiterCache
    );

    const block = hasBlockClose
      ? scanBlockTagSpan(template, next.index)
      : { kind: "unclosed" as const };

    if (block.kind !== "tag") {
      if (block.kind === "too_long") {
        addDiagnostic(
          state,
          template,
          next.index,
          "invalid_tag",
          "error",
          `Liquid tag exceeds the maximum length of ${MAX_LIQUID_TAG_LENGTH} characters.`
        );
      } else {
        addDiagnostic(
          state,
          template,
          next.index,
          "unclosed_delimiter",
          "error",
          "Unclosed '{%' Liquid tag."
        );
      }

      emitLiteralChunk(state, template.slice(cursor, next.index + 2));
      cursor = next.index + 2;
      continue;
    }

    emitLiteralChunk(state, template.slice(cursor, next.index));

    if (block.trimLeft) {
      flushPendingText(state);
      trimTrailingFromTarget(activeNodeList(state.root, state.stack));
    }

    handleBlockKeyword(
      state,
      template,
      next.index,
      template.slice(next.index, block.end),
      block.body
    );

    state.trimNextLeading = block.trimRight;
    cursor = block.end;
  }

  flushPendingText(state);

  while (state.stack.length > 0) {
    const unclosed = state.stack.pop();

    if (unclosed === undefined) {
      break;
    }

    addDiagnostic(
      state,
      template,
      unclosed.offset,
      "unclosed_tag",
      "error",
      `Unclosed '${unclosed.kind}' tag.`
    );

    flattenUnclosedFrame(unclosed, activeNodeList(state.root, state.stack));
  }

  return {
    diagnostics: state.diagnostics,
    hasControlFlow: state.hasControlFlow,
    nodes: state.root,
    truncated: state.nodeLimitReported,
  } satisfies LiquidProgram;
};

/**
 * Validates a template's Liquid-subset syntax, block balance, nesting/node
 * budgets, filter names, and prototype-safety rules without executing it.
 */
export const validateLiquidSyntax = (template: string) => {
  const program = parseLiquidTemplate(template);

  const valid = program.diagnostics.every(
    (diagnostic) => diagnostic.severity !== "error"
  );

  return {
    diagnostics: program.diagnostics,
    valid,
  } satisfies LiquidValidationResult;
};
