import { Schema } from "effect";

import {
  advanceHtmlState,
  decodeHtmlCharRefs,
  escapeHtml,
  escapeHtmlUnquotedAttr,
  INITIAL_HTML_SCAN_STATE,
  isHtmlWhitespace,
} from "../shared/html-scan.ts";
import type { HtmlScanState } from "../shared/html-scan.ts";
import {
  isForbiddenLiquidKey,
  isSafeUrlAttributeValue,
  isUrlAttribute,
  MAX_LIQUID_LOOP_DEPTH,
  MAX_LIQUID_LOOP_ITEMS,
  MAX_LIQUID_NESTING_DEPTH,
  MAX_LIQUID_OPERATIONS,
  MAX_LIQUID_TOTAL_ITERATIONS,
} from "./liquid-ast.ts";
import type {
  LiquidExpr,
  LiquidForNode,
  LiquidIfNode,
  LiquidNode,
  LiquidOutputExpr,
  LiquidOutputNode,
  LiquidProgram,
  LiquidValue,
  MergeTagContext,
  MergeTagEventData,
} from "./liquid-ast.ts";
import { applyLiquidFilter, stringifyLiquidValue } from "./liquid-filters.ts";

const isString = Schema.is(Schema.String);
const isNumber = Schema.is(Schema.Number);
const isBoolean = Schema.is(Schema.Boolean);

const isRecord = (value: LiquidValue): value is MergeTagEventData =>
  value !== null &&
  value !== undefined &&
  !isString(value) &&
  !isNumber(value) &&
  !isBoolean(value) &&
  !Array.isArray(value);

const NON_NEGATIVE_INT_PATTERN = /^\d+$/u;

const lookupOwnProperty = (
  record: Readonly<Record<string, LiquidValue>>,
  segment: string
) => {
  if (isForbiddenLiquidKey(segment)) {
    return { found: false as const, value: undefined };
  }

  if (Object.hasOwn(record, segment)) {
    return { found: true as const, value: record[segment] };
  }

  const lower = segment.toLowerCase();

  for (const key of Object.keys(record)) {
    if (!isForbiddenLiquidKey(key) && key.toLowerCase() === lower) {
      return { found: true as const, value: record[key] };
    }
  }

  return { found: false as const, value: undefined };
};

const stepArrayValue = (array: readonly LiquidValue[], segment: string) => {
  const lower = segment.toLowerCase();

  if (lower === "size" || lower === "length") {
    return array.length;
  }

  if (lower === "first") {
    return array[0];
  }

  if (lower === "last") {
    return array.at(-1);
  }

  if (NON_NEGATIVE_INT_PATTERN.test(segment)) {
    const idx = Number(segment);

    return idx >= 0 && idx < array.length ? array[idx] : undefined;
  }
};

const stepValue = (current: LiquidValue, segment: string) => {
  if (
    current === null ||
    current === undefined ||
    isForbiddenLiquidKey(segment)
  ) {
    return;
  }

  if (Array.isArray(current)) {
    return stepArrayValue(current, segment);
  }

  const lower = segment.toLowerCase();

  if (isString(current)) {
    return lower === "size" || lower === "length" ? current.length : undefined;
  }

  if (isRecord(current)) {
    const found = lookupOwnProperty(current, segment);

    if (found.found) {
      return found.value;
    }

    if (lower === "size") {
      return Object.keys(current).length;
    }
  }
};

const walkPathFromRecord = (
  record: MergeTagEventData | null | undefined,
  segments: readonly string[]
) => {
  if (record === null || record === undefined || segments.length === 0) {
    return { found: false as const, value: undefined };
  }

  if (segments.length > 1) {
    const joined = segments.join(".");
    const direct = lookupOwnProperty(record, joined);

    if (direct.found) {
      return direct;
    }
  }

  const [firstSeg] = segments;

  if (firstSeg === undefined) {
    return { found: false as const, value: undefined };
  }

  const first = lookupOwnProperty(record, firstSeg);

  if (!first.found) {
    return { found: false as const, value: undefined };
  }

  let current: LiquidValue = first.value;

  for (let i = 1; i < segments.length; i += 1) {
    const seg = segments[i];

    if (seg === undefined) {
      return { found: false as const, value: undefined };
    }

    current = stepValue(current, seg);

    if (current === undefined) {
      return { found: false as const, value: undefined };
    }
  }

  return { found: true as const, value: current };
};

interface ForLoopInfo {
  readonly first: boolean;
  readonly index: number;
  readonly index0: number;
  readonly last: boolean;
  readonly length: number;
  readonly parentloop: ForLoopInfo | null;
  readonly rindex: number;
  readonly rindex0: number;
}

const forLoopToRecord = (rootInfo: ForLoopInfo) => {
  const chain: ForLoopInfo[] = [];
  let cursor: ForLoopInfo | null = rootInfo;

  while (cursor !== null) {
    chain.push(cursor);
    cursor = cursor.parentloop;
  }

  let built: MergeTagEventData | null = null;

  for (let i = chain.length - 1; i >= 0; i -= 1) {
    const info = chain[i];

    if (info === undefined) {
      continue;
    }

    built = {
      first: info.first,
      index: info.index,
      index0: info.index0,
      last: info.last,
      length: info.length,
      parentloop: built,
      rindex: info.rindex,
      rindex0: info.rindex0,
    };
  }

  return built;
};

interface LoopScopeFrame {
  readonly forloop: ForLoopInfo;
  readonly value: LiquidValue;
  readonly variable: string;
  readonly variableLower: string;
}

const resolveFromScope = (
  scopes: readonly LoopScopeFrame[],
  segments: readonly string[]
) => {
  const [root] = segments;

  if (root === undefined) {
    return { found: false as const, value: undefined };
  }

  const rootLower = root.toLowerCase();

  for (let i = scopes.length - 1; i >= 0; i -= 1) {
    const frame = scopes[i];

    if (frame === undefined) {
      continue;
    }

    let current: LiquidValue;

    if (rootLower === "forloop") {
      current = forLoopToRecord(frame.forloop);
    } else if (rootLower === frame.variableLower) {
      current = frame.value;
    } else {
      continue;
    }

    for (let s = 1; s < segments.length; s += 1) {
      const seg = segments[s];

      if (seg === undefined) {
        return { found: true as const, value: undefined };
      }

      current = stepValue(current, seg);
    }

    return { found: true as const, value: current };
  }

  return { found: false as const, value: undefined };
};

const lookupFieldOrVariable = (
  context: MergeTagContext,
  segments: readonly string[]
) => {
  const fromVars = walkPathFromRecord(context.variables, segments);

  if (fromVars.found) {
    return fromVars.value;
  }

  if (context.fields !== undefined) {
    const fromFields = walkPathFromRecord(context.fields, segments);

    if (fromFields.found) {
      return fromFields.value;
    }
  }
};

const resolveScopedNamespace = (
  context: MergeTagContext,
  segments: readonly string[],
  fieldSegments: readonly string[]
) => {
  if (context.fields !== undefined) {
    const fromFields = walkPathFromRecord(context.fields, fieldSegments);

    if (fromFields.found) {
      return fromFields.value;
    }
  }

  const fromScopedVars = walkPathFromRecord(context.variables, segments);

  if (fromScopedVars.found) {
    return fromScopedVars.value;
  }

  return walkPathFromRecord(context.variables, fieldSegments).value;
};

const resolveContactNamespace = (
  context: MergeTagContext,
  segments: readonly string[]
) => {
  const rest = segments.slice(1);
  const [second = ""] = rest;
  const secondLower = second.toLowerCase();

  if (secondLower === "email" && rest.length === 1) {
    if (context.email !== null && context.email !== undefined) {
      return context.email;
    }

    return walkPathFromRecord(context.variables, segments).value;
  }

  if (secondLower === "fields" && rest.length > 1) {
    return resolveScopedNamespace(context, segments, rest.slice(1));
  }

  return resolveScopedNamespace(context, segments, rest);
};

const resolveLiquidPath = (
  segments: readonly string[],
  context: MergeTagContext,
  scopes: readonly LoopScopeFrame[] = []
) => {
  if (segments.length === 0) {
    return;
  }

  for (const segment of segments) {
    if (isForbiddenLiquidKey(segment)) {
      return;
    }
  }

  const fromScope = resolveFromScope(scopes, segments);

  if (fromScope.found) {
    return fromScope.value;
  }

  const [first = ""] = segments;
  const root = first.toLowerCase();

  if (root === "event" && segments.length > 1) {
    const fromEvent = walkPathFromRecord(context.event, segments.slice(1));

    if (fromEvent.found) {
      return fromEvent.value;
    }

    return walkPathFromRecord(context.variables, segments).value;
  }

  if (root === "field" && segments.length > 1) {
    return resolveScopedNamespace(context, segments, segments.slice(1));
  }

  if (root === "contact" && segments.length > 1) {
    return resolveContactNamespace(context, segments);
  }

  if (root === "email" && segments.length === 1) {
    if (context.email !== null && context.email !== undefined) {
      return context.email;
    }

    return lookupFieldOrVariable(context, segments);
  }

  return lookupFieldOrVariable(context, segments);
};

const isLiquidTruthy = (value: LiquidValue) => {
  if (value === null || value === undefined || value === false) {
    return false;
  }

  if (isString(value) || Array.isArray(value)) {
    return value.length > 0;
  }

  return true;
};

const isLiquidEmpty = (value: LiquidValue) => {
  if (value === null || value === undefined) {
    return true;
  }

  if (isString(value) || Array.isArray(value)) {
    return value.length === 0;
  }

  if (isRecord(value)) {
    return Object.keys(value).length === 0;
  }

  return false;
};

const liquidValuesEqual = (left: LiquidValue, right: LiquidValue) => {
  if (
    (left === null || left === undefined) &&
    (right === null || right === undefined)
  ) {
    return true;
  }

  return left === right;
};

const ORDERED_COMPARATORS = new Map<
  ">" | ">=" | "<" | "<=",
  (left: number | string, right: number | string) => boolean
>([
  [">", (left, right) => left > right],
  [">=", (left, right) => left >= right],
  ["<", (left, right) => left < right],
  ["<=", (left, right) => left <= right],
]);

const compareOrdered = (
  left: LiquidValue,
  right: LiquidValue,
  op: ">" | ">=" | "<" | "<="
) => {
  const comparator = ORDERED_COMPARATORS.get(op);

  if (comparator === undefined) {
    return false;
  }

  if (isNumber(left) && isNumber(right)) {
    if (!Number.isFinite(left) || !Number.isFinite(right)) {
      return false;
    }

    return comparator(left, right);
  }

  if (isString(left) && isString(right)) {
    return comparator(left, right);
  }

  return false;
};

const evaluateContains = (left: LiquidValue, right: LiquidValue) => {
  if (isString(left)) {
    if (isString(right) || isNumber(right) || isBoolean(right)) {
      return left.includes(String(right));
    }

    return false;
  }

  if (Array.isArray(left)) {
    return left.some((item) => liquidValuesEqual(item, right));
  }

  return false;
};

export interface LiquidRenderOptions {
  readonly formatOutput: (value: string, state: HtmlScanState) => string;
  readonly maxOutputLength: number;
  readonly trackHtmlState: boolean;
}

interface LiquidEvalState {
  emptyBeforeAttrValue: boolean;
  htmlState: HtmlScanState;
  limitReached: boolean;
  loopDepth: number;
  nestingDepth: number;
  operations: number;
  outputLength: number;
  readonly parts: string[];
  totalIterations: number;
}

const chargeOperation = (evalState: LiquidEvalState) => {
  if (evalState.limitReached) {
    return false;
  }

  evalState.operations += 1;

  if (evalState.operations > MAX_LIQUID_OPERATIONS) {
    evalState.limitReached = true;

    return false;
  }

  return true;
};

type ExprEvaluator = (
  expr: LiquidExpr,
  context: MergeTagContext,
  scopes: readonly LoopScopeFrame[],
  evalState: LiquidEvalState
) => LiquidValue;

const evaluateEqualityExpr = (
  left: LiquidExpr,
  right: LiquidExpr,
  op: "==" | "!=",
  context: MergeTagContext,
  scopes: readonly LoopScopeFrame[],
  evalState: LiquidEvalState,
  evaluate: ExprEvaluator
) => {
  let equal: boolean;

  if (right.kind === "empty") {
    equal = isLiquidEmpty(evaluate(left, context, scopes, evalState));
  } else if (left.kind === "empty") {
    equal = isLiquidEmpty(evaluate(right, context, scopes, evalState));
  } else {
    const leftVal = evaluate(left, context, scopes, evalState);

    if (evalState.limitReached) {
      return false;
    }

    const rightVal = evaluate(right, context, scopes, evalState);

    equal = liquidValuesEqual(leftVal, rightVal);
  }

  if (evalState.limitReached) {
    return false;
  }

  return op === "==" ? equal : !equal;
};

const evaluateExprValue: ExprEvaluator = (expr, context, scopes, evalState) => {
  if (!chargeOperation(evalState)) {
    return false;
  }

  if (expr.kind === "literal") {
    return expr.value;
  }

  if (expr.kind === "path") {
    return resolveLiquidPath(expr.segments, context, scopes);
  }

  if (expr.kind === "empty") {
    return "";
  }

  if (expr.kind === "not") {
    const inner = evaluateExprValue(expr.expr, context, scopes, evalState);

    return evalState.limitReached ? false : !isLiquidTruthy(inner);
  }

  if (expr.op === "and" || expr.op === "or") {
    const leftVal = evaluateExprValue(expr.left, context, scopes, evalState);

    if (evalState.limitReached) {
      return false;
    }

    const leftTruthy = isLiquidTruthy(leftVal);

    if (expr.op === "and" && !leftTruthy) {
      return false;
    }

    if (expr.op === "or" && leftTruthy) {
      return true;
    }

    const rightVal = evaluateExprValue(expr.right, context, scopes, evalState);

    return evalState.limitReached ? false : isLiquidTruthy(rightVal);
  }

  if (expr.op === "==" || expr.op === "!=") {
    return evaluateEqualityExpr(
      expr.left,
      expr.right,
      expr.op,
      context,
      scopes,
      evalState,
      evaluateExprValue
    );
  }

  const leftVal = evaluateExprValue(expr.left, context, scopes, evalState);

  if (evalState.limitReached) {
    return false;
  }

  const rightVal = evaluateExprValue(expr.right, context, scopes, evalState);

  if (evalState.limitReached) {
    return false;
  }

  return expr.op === "contains"
    ? evaluateContains(leftVal, rightVal)
    : compareOrdered(leftVal, rightVal, expr.op);
};

/** Evaluates a Liquid output expression (`base | filter1: ... | filter2`) to a string. */
export const evaluateLiquidOutput = (
  expr: LiquidOutputExpr,
  context: MergeTagContext,
  scopes: readonly LoopScopeFrame[] = []
) => {
  let current: LiquidValue =
    expr.base.kind === "literal"
      ? expr.base.value
      : resolveLiquidPath(expr.base.segments, context, scopes);

  for (const filter of expr.filters) {
    const resolvedArgs: LiquidValue[] = [];

    for (const arg of filter.args) {
      resolvedArgs.push(
        arg.kind === "literal"
          ? arg.value
          : resolveLiquidPath(arg.segments, context, scopes)
      );
    }

    current = applyLiquidFilter(filter.name, current, resolvedArgs);
  }

  return stringifyLiquidValue(current);
};

/** Formats one HTML-mode output value with attribute and URL-protocol escaping. */
export const formatHtmlOutputValue = (value: string, state: HtmlScanState) => {
  let candidate = value;

  const isUnquoted =
    state.mode === "before-attr-value" || state.mode === "unquoted-attr";

  if (
    (state.mode === "dq-attr" || state.mode === "sq-attr" || isUnquoted) &&
    isUrlAttribute(state.attrName)
  ) {
    let combined: string;

    if (state.attrEntityBuffer.length > 0) {
      const escapedCandidate = isUnquoted
        ? escapeHtmlUnquotedAttr(candidate)
        : escapeHtml(candidate);

      combined = `${state.attrValuePrefix}${decodeHtmlCharRefs(`${state.attrEntityBuffer}${escapedCandidate}`)}`;
    } else {
      combined = `${state.attrValuePrefix}${candidate}`;
    }

    if (!isSafeUrlAttributeValue(combined)) {
      candidate = "";
    }
  }

  return isUnquoted ? escapeHtmlUnquotedAttr(candidate) : escapeHtml(candidate);
};

const pushEvaluatedChunk = (
  evalState: LiquidEvalState,
  chunk: string,
  maxOutputLength: number
) => {
  if (chunk.length === 0 || evalState.limitReached) {
    return false;
  }

  if (evalState.outputLength + chunk.length > maxOutputLength) {
    evalState.limitReached = true;

    return false;
  }

  evalState.parts.push(chunk);
  evalState.outputLength += chunk.length;

  return true;
};

const emitEvaluatedLiteral = (
  evalState: LiquidEvalState,
  chunk: string,
  options: LiquidRenderOptions
) => {
  if (chunk.length === 0 || evalState.limitReached) {
    return;
  }

  if (options.trackHtmlState && evalState.emptyBeforeAttrValue) {
    const nextChar = chunk[0] ?? "";

    if (
      (isHtmlWhitespace(nextChar) || nextChar === ">" || nextChar === "/") &&
      pushEvaluatedChunk(evalState, '""', options.maxOutputLength)
    ) {
      evalState.htmlState = advanceHtmlState(evalState.htmlState, '""', 0, 2);
    }

    evalState.emptyBeforeAttrValue = false;
  }

  if (
    pushEvaluatedChunk(evalState, chunk, options.maxOutputLength) &&
    options.trackHtmlState
  ) {
    evalState.htmlState = advanceHtmlState(
      evalState.htmlState,
      chunk,
      0,
      chunk.length
    );
  }
};

const resolveLoopBound = (
  bound: LiquidOutputExpr["base"] | null,
  context: MergeTagContext,
  scopes: readonly LoopScopeFrame[],
  fallback: number
) => {
  if (bound === null) {
    return fallback;
  }

  const raw =
    bound.kind === "literal"
      ? bound.value
      : resolveLiquidPath(bound.segments, context, scopes);

  if (isNumber(raw) && Number.isFinite(raw)) {
    return Math.max(0, Math.floor(raw));
  }

  if (isString(raw)) {
    const parsed = Number(raw.trim());

    if (Number.isFinite(parsed)) {
      return Math.max(0, Math.floor(parsed));
    }
  }

  return fallback;
};

const evaluateOutputNode = (
  node: LiquidOutputNode,
  context: MergeTagContext,
  scopes: readonly LoopScopeFrame[],
  evalState: LiquidEvalState,
  options: LiquidRenderOptions
) => {
  const rawValue = evaluateLiquidOutput(node.expr, context, scopes);
  const formatted = options.formatOutput(rawValue, evalState.htmlState);

  if (formatted.length > 0) {
    if (
      pushEvaluatedChunk(evalState, formatted, options.maxOutputLength) &&
      options.trackHtmlState
    ) {
      evalState.htmlState = advanceHtmlState(
        evalState.htmlState,
        formatted,
        0,
        formatted.length
      );
      evalState.emptyBeforeAttrValue = false;
    }

    return;
  }

  if (
    options.trackHtmlState &&
    evalState.htmlState.mode === "before-attr-value"
  ) {
    evalState.emptyBeforeAttrValue = true;
  }
};

type NodeListEvaluator = (
  nodes: readonly LiquidNode[],
  context: MergeTagContext,
  scopes: LoopScopeFrame[],
  evalState: LiquidEvalState,
  options: LiquidRenderOptions
) => void;

const evaluateIfNode = (
  node: LiquidIfNode,
  context: MergeTagContext,
  scopes: LoopScopeFrame[],
  evalState: LiquidEvalState,
  options: LiquidRenderOptions,
  visit: NodeListEvaluator
) => {
  if (evalState.nestingDepth >= MAX_LIQUID_NESTING_DEPTH) {
    return;
  }

  evalState.nestingDepth += 1;

  let matched = false;

  for (const branch of node.branches) {
    if (!chargeOperation(evalState)) {
      break;
    }

    const branchResult = evaluateExprValue(
      branch.condition,
      context,
      scopes,
      evalState
    );

    if (evalState.limitReached) {
      break;
    }

    if (isLiquidTruthy(branchResult)) {
      visit(branch.body, context, scopes, evalState, options);
      matched = true;
      break;
    }
  }

  if (!matched && !evalState.limitReached && node.elseBody.length > 0) {
    visit(node.elseBody, context, scopes, evalState, options);
  }

  evalState.nestingDepth -= 1;
};

const reverseReadonlyArray = (items: readonly LiquidValue[]) => {
  const reversed: LiquidValue[] = [];

  for (let i = items.length - 1; i >= 0; i -= 1) {
    reversed.push(items[i]);
  }

  return reversed;
};

const evaluateForNode = (
  node: LiquidForNode,
  context: MergeTagContext,
  scopes: LoopScopeFrame[],
  evalState: LiquidEvalState,
  options: LiquidRenderOptions,
  visit: NodeListEvaluator
) => {
  if (
    evalState.loopDepth >= MAX_LIQUID_LOOP_DEPTH ||
    evalState.nestingDepth >= MAX_LIQUID_NESTING_DEPTH
  ) {
    return;
  }

  const rawCollection = resolveLiquidPath(
    node.collection.segments,
    context,
    scopes
  );

  const items = Array.isArray(rawCollection) ? rawCollection : [];
  const offset = resolveLoopBound(node.offset, context, scopes, 0);

  const requestedLimit = resolveLoopBound(
    node.limit,
    context,
    scopes,
    MAX_LIQUID_LOOP_ITEMS
  );

  const cappedLimit = Math.min(requestedLimit, MAX_LIQUID_LOOP_ITEMS);
  const ordered = node.reversed ? reverseReadonlyArray(items) : items;
  const sliced = ordered.slice(offset, offset + cappedLimit);

  evalState.nestingDepth += 1;

  if (sliced.length === 0) {
    if (node.elseBody.length > 0) {
      visit(node.elseBody, context, scopes, evalState, options);
    }

    evalState.nestingDepth -= 1;

    return;
  }

  evalState.loopDepth += 1;
  const parentLoop = scopes.at(-1)?.forloop ?? null;
  const totalLength = sliced.length;

  for (let idx = 0; idx < totalLength; idx += 1) {
    if (
      evalState.limitReached ||
      evalState.totalIterations >= MAX_LIQUID_TOTAL_ITERATIONS
    ) {
      break;
    }

    evalState.totalIterations += 1;

    const forloop: ForLoopInfo = {
      first: idx === 0,
      index: idx + 1,
      index0: idx,
      last: idx === totalLength - 1,
      length: totalLength,
      parentloop: parentLoop,
      rindex: totalLength - idx,
      rindex0: totalLength - idx - 1,
    };

    scopes.push({
      forloop,
      value: sliced[idx],
      variable: node.variable,
      variableLower: node.variable.toLowerCase(),
    });

    visit(node.body, context, scopes, evalState, options);
    scopes.pop();
  }

  evalState.loopDepth -= 1;
  evalState.nestingDepth -= 1;
};

const evaluateNodeList: NodeListEvaluator = (
  nodes,
  context,
  scopes,
  evalState,
  options
) => {
  for (const node of nodes) {
    if (evalState.limitReached) {
      return;
    }

    evalState.operations += 1;

    if (evalState.operations > MAX_LIQUID_OPERATIONS) {
      evalState.limitReached = true;

      return;
    }

    if (node.kind === "text") {
      emitEvaluatedLiteral(evalState, node.value, options);
    } else if (node.kind === "output") {
      evaluateOutputNode(node, context, scopes, evalState, options);
    } else if (node.kind === "if") {
      evaluateIfNode(
        node,
        context,
        scopes,
        evalState,
        options,
        evaluateNodeList
      );
    } else {
      evaluateForNode(
        node,
        context,
        scopes,
        evalState,
        options,
        evaluateNodeList
      );
    }
  }
};

/** Evaluates a pre-parsed `LiquidProgram` within strict CPU, iteration, depth, and output budgets. */
export const renderLiquidProgram = (
  program: LiquidProgram,
  context: MergeTagContext,
  options: LiquidRenderOptions
) => {
  const evalState: LiquidEvalState = {
    emptyBeforeAttrValue: false,
    htmlState: INITIAL_HTML_SCAN_STATE,
    limitReached: false,
    loopDepth: 0,
    nestingDepth: 0,
    operations: 0,
    outputLength: 0,
    parts: [],
    totalIterations: 0,
  };

  evaluateNodeList(program.nodes, context, [], evalState, options);

  if (
    options.trackHtmlState &&
    evalState.emptyBeforeAttrValue &&
    !evalState.limitReached
  ) {
    pushEvaluatedChunk(evalState, '""', options.maxOutputLength);
  }

  return evalState.parts.join("");
};
