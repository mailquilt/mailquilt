import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";

const REPO_ROOT = path.resolve(import.meta.dirname, "..");
const SCAN_ROOTS = ["packages", "apps", "scripts"] as const;
const SOURCE_EXTENSIONS = new Set([".ts", ".tsx", ".mts"]);
const SKIP_DIRS = new Set(["node_modules", "dist", ".astro", ".turbo"]);
const SKIP_FILES = new Set(["routeTree.gen.ts"]);
const REGEX_FLAGS = new Set(["d", "g", "i", "m", "s", "u", "v", "y"]);

const EXPRESSION_PREFIX_KEYWORDS = new Set([
  "await",
  "case",
  "default",
  "delete",
  "do",
  "else",
  "in",
  "instanceof",
  "new",
  "of",
  "return",
  "throw",
  "typeof",
  "void",
  "yield",
]);

const EXPRESSION_PREFIX_CHARS = new Set([
  "(",
  "[",
  "{",
  ",",
  ";",
  ":",
  "?",
  "=",
  "!",
  "&",
  "|",
  "^",
  "~",
  "+",
  "-",
  "*",
  "%",
  ">",
]);

interface AllowlistedRegex {
  readonly file: string;
  readonly pattern: string;
  readonly reason: string;
}

const REGEX_SAFETY_ALLOWLIST: readonly AllowlistedRegex[] = [
  {
    file: "apps/docs/src/facts.ts",
    pattern: String.raw`\/+$`,
    reason:
      "Runs only on build-time validated https URL in apps/docs/src (outside PR 1 scope).",
  },
  {
    file: "apps/docs/src/facts.ts",
    pattern: String.raw`\.?0+$`,
    reason:
      "Runs only on fixed-precision numeric literal (countK / 1000).toFixed(2) in apps/docs/src.",
  },
  {
    file: "packages/core/src/sending-domains/sending-domain-check.ts",
    pattern: String.raw`\.awsdns-\d+\.[a-z]+$`,
    reason:
      "Disjoint literal anchors (.awsdns- and .) separate \\d+ and [a-z]+, so matching is O(n).",
  },
  {
    file: "packages/domain/src/account/account.ts",
    pattern: String.raw`^(?:[A-Za-z0-9_'+-]+\.)*[A-Za-z0-9_'+-]*[A-Za-z0-9_+-]@(?:[A-Za-z0-9][A-Za-z0-9-]*\.)+[A-Za-z]{2,}$`,
    reason:
      "Upstream Better Auth z.email() parity pattern; literal '.' delimiters are disjoint from label character classes and input is capped at 254 chars.",
  },
  {
    file: "packages/domain/src/lists/confirmation-email.ts",
    pattern: String.raw`\r?\n(?:\s*\r?\n)+`,
    reason:
      "Pending linear rewrite in packages/domain/src (outside PR 1 scope).",
  },
  {
    file: "packages/domain/src/providers/provider-connection.ts",
    pattern: String.raw`^[a-z]{2}(?:-[a-z]+)+-\d{1,2}$`,
    reason:
      "Leading '-' delimiter in (?:-[a-z]+)+ is disjoint from [a-z], so matching is O(n) and input is capped at 30 chars.",
  },
  {
    file: "packages/runtime-node/test/env-manifests.test.ts",
    pattern: String.raw`(?<param>\w+)\s*:\s*(?<union>(?:"[A-Z0-9_]+"(?:\s*\|\s*"[A-Z0-9_]+")+))`,
    reason:
      "Test-only static source parser; '|' and '\"' delimiters are disjoint from [A-Z0-9_] and \\s, so repetitions cannot overlap.",
  },
];

interface ExtractedRegex {
  readonly flags: string;
  readonly line: number;
  readonly pattern: string;
}

interface RegexViolation {
  readonly file: string;
  readonly flags: string;
  readonly line: number;
  readonly pattern: string;
  readonly reason: string;
}

type RegexAtom =
  | { readonly kind: "anchor"; readonly raw: string }
  | { readonly kind: "char"; readonly raw: string }
  | { readonly kind: "charClass"; readonly raw: string }
  | {
      readonly body: RegexAlternation;
      readonly groupKind:
        | "capturing"
        | "lookahead"
        | "lookbehind"
        | "neg-lookahead"
        | "neg-lookbehind"
        | "non-capturing";
      readonly kind: "group";
    };

interface QuantifiedAtom {
  readonly atom: RegexAtom;
  readonly max: number | "Infinity";
  readonly min: number;
}

interface RegexAlternation {
  readonly branches: readonly (readonly QuantifiedAtom[])[];
}

interface LexerState {
  canStartRegex: boolean;
  index: number;
  line: number;
  prevChar: string;
  readonly results: ExtractedRegex[];
  readonly templateBraceDepths: number[];
}

const isIdentifierStart = (ch: string) => {
  const code = ch.codePointAt(0) ?? 0;

  return (
    (code >= 65 && code <= 90) ||
    (code >= 97 && code <= 122) ||
    code === 95 ||
    code === 36
  );
};

const isIdentifierPart = (ch: string) => {
  const code = ch.codePointAt(0) ?? 0;

  return isIdentifierStart(ch) || (code >= 48 && code <= 57);
};

const isDigit = (ch: string) => {
  const code = ch.codePointAt(0) ?? 0;

  return code >= 48 && code <= 57;
};

const isWhitespace = (ch: string) =>
  ch === " " || ch === "\t" || ch === "\n" || ch === "\r";

const tryReadRegexLiteral = (source: string, startIndex: number) => {
  let index = startIndex + 1;
  let inCharClass = false;

  while (index < source.length) {
    const ch = source[index];

    if (ch === undefined || ch === "\n" || ch === "\r") {
      return null;
    }

    if (ch === "\\") {
      index += 2;
      continue;
    }

    if (ch === "[") {
      inCharClass = true;
      index += 1;
      continue;
    }

    if (ch === "]" && inCharClass) {
      inCharClass = false;
      index += 1;
      continue;
    }

    if (ch === "/" && !inCharClass) {
      const pattern = source.slice(startIndex + 1, index);

      if (pattern.length === 0) {
        return null;
      }

      let flagEnd = index + 1;

      while (
        flagEnd < source.length &&
        REGEX_FLAGS.has(source[flagEnd] ?? "")
      ) {
        flagEnd += 1;
      }

      const trailing = source[flagEnd];

      if (trailing !== undefined && isIdentifierPart(trailing)) {
        return null;
      }

      const flags = source.slice(index + 1, flagEnd);

      try {
        const compiled = new RegExp(pattern, flags);

        if (compiled.source.length === 0) {
          return null;
        }
      } catch {
        return null;
      }

      return { endIndex: flagEnd, flags, pattern };
    }

    index += 1;
  }

  return null;
};

const skipQuotedString = (
  source: string,
  startIndex: number,
  quote: string
) => {
  let index = startIndex + 1;
  let newlines = 0;

  while (index < source.length) {
    const ch = source[index];

    if (ch === "\\") {
      if (source[index + 1] === "\n") {
        newlines += 1;
      }

      index += 2;
      continue;
    }

    if (ch === "\n") {
      newlines += 1;
    }

    if (ch === quote) {
      return { endIndex: index + 1, newlines };
    }

    index += 1;
  }

  return { endIndex: source.length, newlines };
};

const skipTemplateChunk = (source: string, startIndex: number) => {
  let index = startIndex;
  let newlines = 0;

  while (index < source.length) {
    const ch = source[index];

    if (ch === "\\") {
      if (source[index + 1] === "\n") {
        newlines += 1;
      }

      index += 2;
      continue;
    }

    if (ch === "\n") {
      newlines += 1;
    }

    if (ch === "`") {
      return { endIndex: index + 1, enteredExpr: false, newlines };
    }

    if (ch === "$" && source[index + 1] === "{") {
      return { endIndex: index + 2, enteredExpr: true, newlines };
    }

    index += 1;
  }

  return { endIndex: source.length, enteredExpr: false, newlines };
};

const consumeTemplateChunk = (
  source: string,
  state: LexerState,
  startIndex: number
) => {
  const skipped = skipTemplateChunk(source, startIndex);

  state.line += skipped.newlines;
  state.index = skipped.endIndex;

  if (skipped.enteredExpr) {
    state.templateBraceDepths.push(0);
    state.canStartRegex = true;
    state.prevChar = "{";
  } else {
    state.canStartRegex = false;
    state.prevChar = "`";
  }
};

const consumeComment = (source: string, state: LexerState) => {
  const next = source[state.index + 1];

  if (next === "/") {
    state.index += 2;

    while (state.index < source.length && source[state.index] !== "\n") {
      state.index += 1;
    }

    return true;
  }

  if (next === "*") {
    state.index += 2;

    while (state.index < source.length) {
      if (source[state.index] === "\n") {
        state.line += 1;
      }

      if (source[state.index] === "*" && source[state.index + 1] === "/") {
        state.index += 2;
        break;
      }

      state.index += 1;
    }

    return true;
  }

  return false;
};

const consumeTemplateBrace = (
  source: string,
  state: LexerState,
  ch: string
) => {
  if (state.templateBraceDepths.length === 0) {
    return false;
  }

  if (ch === "}") {
    const depth = state.templateBraceDepths.at(-1) ?? 0;

    if (depth === 0) {
      state.templateBraceDepths.pop();
      consumeTemplateChunk(source, state, state.index + 1);

      return true;
    }

    state.templateBraceDepths[state.templateBraceDepths.length - 1] = depth - 1;
    state.index += 1;
    state.canStartRegex = true;
    state.prevChar = "}";

    return true;
  }

  if (ch === "{") {
    const depth = state.templateBraceDepths.at(-1) ?? 0;

    state.templateBraceDepths[state.templateBraceDepths.length - 1] = depth + 1;
    state.index += 1;
    state.canStartRegex = true;
    state.prevChar = "{";

    return true;
  }

  return false;
};

const consumeWordOrNumber = (source: string, state: LexerState, ch: string) => {
  if (isIdentifierStart(ch)) {
    let end = state.index + 1;

    while (end < source.length && isIdentifierPart(source[end] ?? "")) {
      end += 1;
    }

    const word = source.slice(state.index, end);

    state.canStartRegex = EXPRESSION_PREFIX_KEYWORDS.has(word);
    state.prevChar = word.at(-1) ?? "";
    state.index = end;

    return true;
  }

  if (isDigit(ch)) {
    let end = state.index + 1;

    while (
      end < source.length &&
      (isIdentifierPart(source[end] ?? "") || source[end] === ".")
    ) {
      end += 1;
    }

    state.canStartRegex = false;
    state.prevChar = "0";
    state.index = end;

    return true;
  }

  return false;
};

const consumePunctuation = (
  source: string,
  state: LexerState,
  ch: string,
  isTsx: boolean
) => {
  const next = source[state.index + 1] ?? "";

  if (ch === "=" && next === ">") {
    state.canStartRegex = true;
    state.prevChar = ">";
    state.index += 2;

    return;
  }

  if ((ch === "+" && next === "+") || (ch === "-" && next === "-")) {
    state.canStartRegex = false;
    state.prevChar = ch;
    state.index += 2;

    return;
  }

  if (ch === "<") {
    state.canStartRegex = !isTsx;
    state.prevChar = "<";
    state.index += 1;

    return;
  }

  state.canStartRegex = ch === "}" || EXPRESSION_PREFIX_CHARS.has(ch);
  state.prevChar = ch;
  state.index += 1;
};

const extractRegexLiterals = (source: string, isTsx: boolean) => {
  const state: LexerState = {
    canStartRegex: true,
    index: 0,
    line: 1,
    prevChar: "",
    results: [],
    templateBraceDepths: [],
  };

  while (state.index < source.length) {
    const ch = source[state.index] ?? "";

    if (isWhitespace(ch)) {
      if (ch === "\n") {
        state.line += 1;
      }

      state.index += 1;
      continue;
    }

    if (ch === "/" && consumeComment(source, state)) {
      continue;
    }

    if (ch === "'" || ch === '"') {
      const skipped = skipQuotedString(source, state.index, ch);

      state.line += skipped.newlines;
      state.index = skipped.endIndex;
      state.canStartRegex = false;
      state.prevChar = ch;
      continue;
    }

    if (ch === "`") {
      consumeTemplateChunk(source, state, state.index + 1);
      continue;
    }

    if (consumeTemplateBrace(source, state, ch)) {
      continue;
    }

    if (
      ch === "/" &&
      state.canStartRegex &&
      !(isTsx && state.prevChar === "<")
    ) {
      const candidate = tryReadRegexLiteral(source, state.index);

      if (
        candidate !== null &&
        !(isTsx && state.prevChar === "}" && candidate.pattern.startsWith(" "))
      ) {
        state.results.push({
          flags: candidate.flags,
          line: state.line,
          pattern: candidate.pattern,
        });
        state.index = candidate.endIndex;
        state.canStartRegex = false;
        state.prevChar = "/";
        continue;
      }
    }

    if (consumeWordOrNumber(source, state, ch)) {
      continue;
    }

    consumePunctuation(source, state, ch, isTsx);
  }

  return state.results;
};

const parseBraceQuantifier = (pattern: string, startIndex: number) => {
  let cursor = startIndex + 1;
  let minDigits = "";

  while (cursor < pattern.length && isDigit(pattern[cursor] ?? "")) {
    minDigits += pattern[cursor];
    cursor += 1;
  }

  if (minDigits.length === 0) {
    return null;
  }

  const min = Number(minDigits);

  if (pattern[cursor] === "}") {
    const end = pattern[cursor + 1] === "?" ? cursor + 2 : cursor + 1;

    return { endIndex: end, max: min, min };
  }

  if (pattern[cursor] !== ",") {
    return null;
  }

  cursor += 1;
  let maxDigits = "";

  while (cursor < pattern.length && isDigit(pattern[cursor] ?? "")) {
    maxDigits += pattern[cursor];
    cursor += 1;
  }

  if (pattern[cursor] !== "}") {
    return null;
  }

  const end = pattern[cursor + 1] === "?" ? cursor + 2 : cursor + 1;

  const max =
    maxDigits.length === 0 ? ("Infinity" as const) : Number(maxDigits);

  return { endIndex: end, max, min };
};

const parseQuantifier = (pattern: string, startIndex: number) => {
  const ch = pattern[startIndex];
  const lazyOffset = pattern[startIndex + 1] === "?" ? 2 : 1;

  if (ch === "*") {
    return {
      endIndex: startIndex + lazyOffset,
      max: "Infinity" as const,
      min: 0,
    };
  }

  if (ch === "+") {
    return {
      endIndex: startIndex + lazyOffset,
      max: "Infinity" as const,
      min: 1,
    };
  }

  if (ch === "?") {
    return { endIndex: startIndex + lazyOffset, max: 1, min: 0 };
  }

  if (ch === "{") {
    return parseBraceQuantifier(pattern, startIndex);
  }

  return null;
};

const parseCharClass = (pattern: string, startIndex: number) => {
  let cursor = startIndex + 1;

  if (pattern[cursor] === "^") {
    cursor += 1;
  }

  if (pattern[cursor] === "]") {
    cursor += 1;
  }

  while (cursor < pattern.length) {
    const ch = pattern[cursor];

    if (ch === "\\") {
      cursor += 2;
      continue;
    }

    if (ch === "]") {
      return {
        atom: {
          kind: "charClass" as const,
          raw: pattern.slice(startIndex, cursor + 1),
        },
        endIndex: cursor + 1,
      };
    }

    cursor += 1;
  }

  return {
    atom: { kind: "charClass" as const, raw: pattern.slice(startIndex) },
    endIndex: pattern.length,
  };
};

const parseEscapeAtom = (pattern: string, startIndex: number) => {
  const next = pattern[startIndex + 1];

  if (next === undefined) {
    return {
      atom: { kind: "char" as const, raw: "\\" },
      endIndex: startIndex + 1,
    };
  }

  if (next === "b" || next === "B") {
    return {
      atom: { kind: "anchor" as const, raw: `\\${next}` },
      endIndex: startIndex + 2,
    };
  }

  if (
    (next === "p" || next === "P" || next === "u" || next === "k") &&
    pattern[startIndex + 2] === "{"
  ) {
    const close = pattern.indexOf("}", startIndex + 3);

    if (close !== -1) {
      return {
        atom: {
          kind: "char" as const,
          raw: pattern.slice(startIndex, close + 1),
        },
        endIndex: close + 1,
      };
    }
  }

  return {
    atom: {
      kind: "char" as const,
      raw: pattern.slice(startIndex, startIndex + 2),
    },
    endIndex: startIndex + 2,
  };
};

const parseGroupHeader = (pattern: string, startIndex: number) => {
  if (pattern[startIndex] !== "?") {
    return { endIndex: startIndex, groupKind: "capturing" as const };
  }

  const next = pattern[startIndex + 1];

  if (next === ":") {
    return { endIndex: startIndex + 2, groupKind: "non-capturing" as const };
  }

  if (next === "=") {
    return { endIndex: startIndex + 2, groupKind: "lookahead" as const };
  }

  if (next === "!") {
    return { endIndex: startIndex + 2, groupKind: "neg-lookahead" as const };
  }

  if (next === "<") {
    const after = pattern[startIndex + 2];

    if (after === "=") {
      return { endIndex: startIndex + 3, groupKind: "lookbehind" as const };
    }

    if (after === "!") {
      return { endIndex: startIndex + 3, groupKind: "neg-lookbehind" as const };
    }

    const nameEnd = pattern.indexOf(">", startIndex + 2);

    if (nameEnd !== -1) {
      return { endIndex: nameEnd + 1, groupKind: "capturing" as const };
    }
  }

  return { endIndex: startIndex, groupKind: "non-capturing" as const };
};

const parseRegexPattern = (pattern: string) => {
  let cursor = 0;

  const parseAlternation = () => {
    const branches: (readonly QuantifiedAtom[])[] = [];
    let current: QuantifiedAtom[] = [];

    while (cursor < pattern.length) {
      const ch = pattern[cursor];

      if (ch === ")") {
        break;
      }

      if (ch === "|") {
        branches.push(current);
        current = [];
        cursor += 1;
        continue;
      }

      let atom: RegexAtom;

      if (ch === "(") {
        cursor += 1;
        const header = parseGroupHeader(pattern, cursor);

        cursor = header.endIndex;
        const body: RegexAlternation = parseAlternation();

        if (pattern[cursor] === ")") {
          cursor += 1;
        }

        atom = { body, groupKind: header.groupKind, kind: "group" };
      } else if (ch === "[") {
        const { atom: parsedAtom, endIndex } = parseCharClass(pattern, cursor);

        atom = parsedAtom;
        cursor = endIndex;
      } else if (ch === "\\") {
        const { atom: parsedAtom, endIndex } = parseEscapeAtom(pattern, cursor);

        atom = parsedAtom;
        cursor = endIndex;
      } else if (ch === "^" || ch === "$") {
        atom = { kind: "anchor", raw: ch };
        cursor += 1;
      } else {
        atom = { kind: "char", raw: ch ?? "" };
        cursor += 1;
      }

      const quantifier =
        atom.kind === "anchor" ? null : parseQuantifier(pattern, cursor);

      if (quantifier === null) {
        current.push({ atom, max: 1, min: 1 });
      } else {
        cursor = quantifier.endIndex;
        current.push({ atom, max: quantifier.max, min: quantifier.min });
      }
    }

    branches.push(current);

    return { branches } satisfies RegexAlternation;
  };

  return parseAlternation();
};

const isVariableUnbounded = (item: QuantifiedAtom) => item.max === "Infinity";

const alternationHasUnboundedQuantifier = (alternation: RegexAlternation) => {
  const stack: RegexAlternation[] = [alternation];

  while (stack.length > 0) {
    const current = stack.pop();

    if (current === undefined) {
      continue;
    }

    for (const branch of current.branches) {
      for (const item of branch) {
        if (isVariableUnbounded(item)) {
          return true;
        }

        if (item.atom.kind === "group") {
          stack.push(item.atom.body);
        }
      }
    }
  }

  return false;
};

const findNestedQuantifier = (alternation: RegexAlternation) => {
  const stack: RegexAlternation[] = [alternation];

  while (stack.length > 0) {
    const current = stack.pop();

    if (current === undefined) {
      continue;
    }

    for (const branch of current.branches) {
      for (const item of branch) {
        if (item.atom.kind !== "group") {
          continue;
        }

        const isLookaround =
          item.atom.groupKind === "lookahead" ||
          item.atom.groupKind === "neg-lookahead" ||
          item.atom.groupKind === "lookbehind" ||
          item.atom.groupKind === "neg-lookbehind";

        if (!isLookaround) {
          const outerRepeats =
            item.max === "Infinity" || (item.max > 1 && item.min !== item.max);

          if (
            outerRepeats &&
            alternationHasUnboundedQuantifier(item.atom.body)
          ) {
            return true;
          }
        }

        stack.push(item.atom.body);
      }
    }
  }

  return false;
};

const branchStartsAnchored = (branch: readonly QuantifiedAtom[]) => {
  const [first] = branch;

  if (first === undefined) {
    return false;
  }

  if (first.atom.kind === "anchor" && first.atom.raw === "^") {
    return true;
  }

  if (
    first.atom.kind === "group" &&
    (first.atom.groupKind === "lookbehind" ||
      first.atom.groupKind === "neg-lookbehind")
  ) {
    return true;
  }

  return false;
};

const isLookaroundGroup = (
  groupKind:
    | "capturing"
    | "lookahead"
    | "lookbehind"
    | "neg-lookahead"
    | "neg-lookbehind"
    | "non-capturing"
) =>
  groupKind === "lookahead" ||
  groupKind === "neg-lookahead" ||
  groupKind === "lookbehind" ||
  groupKind === "neg-lookbehind";

const isUnanchoredTrailingQuantifierBranch = (
  branch: readonly QuantifiedAtom[],
  anchoredBefore: boolean,
  dollarAfter: boolean
) => {
  if (anchoredBefore || branchStartsAnchored(branch)) {
    return false;
  }

  let effectiveEnd = branch.length;

  if (!dollarAfter) {
    const last = branch.at(-1);

    if (last?.atom.kind !== "anchor" || last.atom.raw !== "$") {
      return false;
    }

    effectiveEnd -= 1;
  }

  if (effectiveEnd < 1) {
    return false;
  }

  const beforeDollar = branch[effectiveEnd - 1];

  if (beforeDollar === undefined || !isVariableUnbounded(beforeDollar)) {
    return false;
  }

  const prefix = branch.slice(0, effectiveEnd - 1);
  const hasRequiredPrefix = prefix.some((item) => item.min > 0);

  if (!hasRequiredPrefix) {
    return true;
  }

  return prefix.some((item) => isVariableUnbounded(item));
};

const hasUnanchoredTrailingQuantifier = (ast: RegexAlternation) => {
  const stack: {
    readonly alternation: RegexAlternation;
    readonly anchoredBefore: boolean;
    readonly dollarAfter: boolean;
  }[] = [{ alternation: ast, anchoredBefore: false, dollarAfter: false }];

  while (stack.length > 0) {
    const frame = stack.pop();

    if (frame === undefined) {
      continue;
    }

    for (const branch of frame.alternation.branches) {
      const branchAnchored =
        frame.anchoredBefore || branchStartsAnchored(branch);

      if (
        isUnanchoredTrailingQuantifierBranch(
          branch,
          frame.anchoredBefore,
          frame.dollarAfter
        )
      ) {
        return true;
      }

      let hasRequiredBefore = false;

      for (let index = 0; index < branch.length; index += 1) {
        const item = branch[index];

        if (item === undefined) {
          continue;
        }

        if (
          item.atom.kind === "group" &&
          !isLookaroundGroup(item.atom.groupKind)
        ) {
          const next = branch[index + 1];

          const followedByEndDollar =
            (index === branch.length - 1 && frame.dollarAfter) ||
            (index === branch.length - 2 &&
              next?.atom.kind === "anchor" &&
              next.atom.raw === "$");

          stack.push({
            alternation: item.atom.body,
            anchoredBefore: branchAnchored || hasRequiredBefore,
            dollarAfter: followedByEndDollar,
          });
        }

        if (item.min > 0 && item.atom.kind !== "anchor") {
          hasRequiredBefore = true;
        }
      }
    }
  }

  return false;
};

const analyzeRegexSafety = (pattern: string) => {
  const ast = parseRegexPattern(pattern);

  if (findNestedQuantifier(ast)) {
    return "Nested quantifier risks exponential ReDoS backtracking; rewrite linearly or simplify repetition.";
  }

  if (hasUnanchoredTrailingQuantifier(ast)) {
    return "Unanchored trailing quantifier before '$' risks quadratic ReDoS (CodeQL js/polynomial-redos); trim linearly or anchor with '^'.";
  }

  return null;
};

const allowlistKey = (file: string, pattern: string) => `${file}\0${pattern}`;

const ALLOWLIST_BY_KEY = new Map(
  REGEX_SAFETY_ALLOWLIST.map((entry) => [
    allowlistKey(entry.file, entry.pattern),
    entry,
  ])
);

const collectSourceFiles = () => {
  const files: string[] = [];

  const walk = (current: string) => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name)) {
          walk(path.join(current, entry.name));
        }

        continue;
      }

      if (!entry.isFile() || SKIP_FILES.has(entry.name)) {
        continue;
      }

      if (SOURCE_EXTENSIONS.has(path.extname(entry.name))) {
        files.push(path.join(current, entry.name));
      }
    }
  };

  for (const root of SCAN_ROOTS) {
    const dir = path.join(REPO_ROOT, root);

    if (existsSync(dir)) {
      walk(dir);
    }
  }

  return files;
};

const runSelfTests = (quiet = false) => {
  const nestedQuantifierSample = ["(a+", ")+$"].join("");

  const unsafePatterns = [
    String.raw`\.+$`,
    String.raw`[ \t]+$`,
    String.raw`^_+|_+$`,
    String.raw`(?:^_+|_+$)`,
    String.raw`(\s+$)`,
    String.raw`(?:a+|b+)$`,
    nestedQuantifierSample,
    ["([^>]+", ")+"].join(""),
    [String.raw`(\s+`, ")*"].join(""),
    String.raw`\/+$`,
    String.raw`\s+$`,
    String.raw`.*\s+$`,
  ];

  const safePatterns = [
    String.raw`^_+$`,
    String.raw`^(?:a+|b+)$`,
    String.raw`^v\d+\.\d+\.\d+$`,
    String.raw`^https?:\/\/[^/]+$`,
    String.raw`<script\b[^>]*\bsrc="(?<src>[^"]+)"`,
    String.raw`(?<=^|[^.])\.+$`,
    String.raw`^\s+|\s{2,}`,
  ];

  const failures: string[] = [];

  for (const pattern of unsafePatterns) {
    if (analyzeRegexSafety(pattern) === null) {
      failures.push(`Expected unsafe regex /${pattern}/ to be rejected`);
    }
  }

  for (const pattern of safePatterns) {
    const reason = analyzeRegexSafety(pattern);

    if (reason !== null) {
      failures.push(
        `Expected safe regex /${pattern}/ to pass, but failed: ${reason}`
      );
    }
  }

  const snippet = [
    "const bad1 = /\\.+$/u;",
    "const bad2 = /[ \\t]+$/u;",
    "const bad3 = /^_+|_+$/gu;",
    `const bad4 = /${nestedQuantifierSample}/u;`,
    "const div = a / b / c;",
    "export default /^v\\d+\\.\\d+\\.\\d+$/u;",
  ].join("\n");

  const extracted = extractRegexLiterals(snippet, false);

  if (extracted.length !== 5) {
    failures.push(
      `Expected extractor to find 5 regexes (skipping division), found ${extracted.length}`
    );
  }

  if (failures.length > 0) {
    for (const failure of failures) {
      process.stderr.write(`[SELF-TEST FAIL] ${failure}\n`);
    }

    process.exit(1);
  }

  if (!quiet) {
    process.stdout.write(
      `[PASS] regex safety self-test (${unsafePatterns.length} unsafe rejected, ${safePatterns.length} safe accepted, lexer division check passed)\n`
    );
  }
};

const run = () => {
  if (process.argv.includes("--self-test")) {
    runSelfTests(false);

    return;
  }

  runSelfTests(true);

  const files = collectSourceFiles();
  const violations: RegexViolation[] = [];
  const matchedAllowlistKeys = new Set<string>();
  let regexCount = 0;

  for (const fullPath of files) {
    const rel = path.relative(REPO_ROOT, fullPath).replaceAll("\\", "/");
    const content = readFileSync(fullPath, "utf-8");
    const extracted = extractRegexLiterals(content, fullPath.endsWith(".tsx"));

    for (const item of extracted) {
      regexCount += 1;
      const key = allowlistKey(rel, item.pattern);
      const reason = analyzeRegexSafety(item.pattern);

      if (reason === null) {
        continue;
      }

      if (ALLOWLIST_BY_KEY.has(key)) {
        matchedAllowlistKeys.add(key);
        continue;
      }

      violations.push({
        file: rel,
        flags: item.flags,
        line: item.line,
        pattern: item.pattern,
        reason,
      });
    }
  }

  const staleAllowlist = REGEX_SAFETY_ALLOWLIST.filter(
    (entry) =>
      !matchedAllowlistKeys.has(allowlistKey(entry.file, entry.pattern))
  );

  if (violations.length > 0 || staleAllowlist.length > 0) {
    for (const violation of violations) {
      process.stderr.write(
        `${violation.file}:${violation.line} /${violation.pattern}/${violation.flags}\n  ${violation.reason}\n`
      );
    }

    for (const entry of staleAllowlist) {
      process.stderr.write(
        `[STALE ALLOWLIST] ${entry.file} /${entry.pattern}/ no longer matches any flagged regex; remove it from REGEX_SAFETY_ALLOWLIST.\n`
      );
    }

    process.stderr.write(
      `\nRegex safety check failed: ${violations.length} unsafe regex literal(s), ${staleAllowlist.length} stale allowlist entry(s) across ${files.length} files (${regexCount} regexes scanned).\n`
    );
    process.exit(1);
  }

  process.stdout.write(
    `[PASS] regex safety: ${regexCount} regex literals verified across ${files.length} files (${REGEX_SAFETY_ALLOWLIST.length} allowlisted)\n`
  );
};

run();
