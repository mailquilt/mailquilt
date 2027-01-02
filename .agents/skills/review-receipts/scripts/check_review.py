#!/usr/bin/env python3
"""Check a review's working notes against the code before the report is written.

Reads notes from stdin, one item per line:

    PASSES 2 agents 2
    FILE src/orders.py: C1 C2
    FILE src/old_name/*: no candidates, only renames an import
    C1 src/orders.py:42: total can be null here
    C1 Confirmed T4 [11111]: ran it and got a TypeError
    CITE C1 src/orders.py:42: total = order.total + fee
    C2 src/orders.py:80: retry may double charge
    C2 Refuted: the gateway call passes an idempotency key at line 77
    REFUTE C2 src/orders.py:77: gateway.charge(order, idempotency_key=order.id)

Supports both the 2D evidence rubric (`T0-T4` impact tier + 5-bit checklist `[PATH,REACHABLE,GUARDS_READ,TRIGGER,IMPACT]`)
and legacy `[0-100]` confidence scores. Enforces Anti-ALIBI (no comment/docstring/type-only REFUTE),
Read-Before-Refute (no bare sanitizer/guard call REFUTE without callee body), passive output-exfil checks,
hardened git flags, and optional `--pre-verify` mid-pass validation for solo mode.
Uses only the standard library.

    python3 -I -S -B check_review.py --base main < notes
"""

import argparse
import fnmatch
import json
import os
import posixpath
import re
import sys
from collections import defaultdict
from dataclasses import dataclass, field
from pathlib import Path

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))

from prescan import (
    audit_output_artifact,
    is_bare_callee_refute,
    is_comment_or_type_only_refute,
    is_safe_ref,
    safe_git,
)

# A quote can sit a little away from the cited line after edits, which is still a valid
# citation. Further away is reported as a wrong line.
LINE_TOLERANCE = 2

# Longest quote worth matching across lines. Findings quote a few lines, not whole functions.
MAX_QUOTE_LINES = 30

# Normal reviews use 2 orthogonal overlapping passes (3 for Deep); Small uses 1–2 passes + independent verifier.
REQUIRED_PASSES = 2

# Legacy [0-100] floor (kept for backward compatibility; primary rubric uses T0-T4 + 5-bit checklist).
MIN_CONFIDENCE = 80

# A reason for skipping a file has to say something, so "none" alone isn't accepted.
MIN_REASON_CHARS = 12

# Merging passes removes duplicates, but shouldn't silently discard most suspicions before verification.
MIN_LIST_KEPT = 0.4

OUTCOMES = {"Confirmed", "Likely", "LowImpact", "Question", "Preexisting", "Refuted", "Dropped", "Unverifiable", "Dependent"}
NEEDS_CITATION = {"Confirmed", "Likely", "LowImpact"}
SURFACED_OUTCOMES = {"Confirmed", "Likely"}
NEEDS_DISPROOF = {"Refuted"}

# Files nobody reviews line by line. Their change is still expected to be noticed in the diff.
SKIPPED_FILES = re.compile(
    r"(^|/)(vendor|vendored|third_party|node_modules|\.venv|venv|dist|build|out|coverage|__snapshots__)/"
    r"|\.(lock|min\.js|min\.css|map|snap|svg|png|jpe?g|gif|webp|ico|pdf|woff2?|ttf|otf|eot|mp4|mp3|zip|gz|jar|wasm)$"
    r"|(^|/)(package-lock\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb?|go\.sum|Cargo\.lock|poetry\.lock|uv\.lock|Gemfile\.lock|composer\.lock|skills-lock\.json)$"
    r"|\.(pb|generated|gen)\.\w+$"
    r"|(^|/)migrations/(?:.+/)?(?:[^/]*_)?snapshot\.json$"
)
SKILL_LOCK = "skills-lock.json"
SKILL_FOLDERS = (".agents/skills", ".claude/skills")

# Installed library code is quoted as `<package>@<version> <path inside the package>:<line>`.
LIB = r"(?:(?P<pkg>(?:@[\w.-]+/)?[\w.-]+)@(?P<ver>\d[\w.+-]*)\s+)?"

# One pattern per kind of line in the notes.
PASSES_LINE = re.compile(r"^PASSES\s+(?P<count>\d+)\s*(?P<how>agents|solo|small|trivial)?\b:?\s*(?P<reason>.*)$")
FILE_LINE = re.compile(r"^FILE\s+(?P<path>.+?):\s*(?P<rest>.*)$")
CANDIDATE_LINE = re.compile(r"^(?P<id>C\d+)\s+(?P<path>[^:\n]+?):(?P<line>\d+)(?:-\d+)?:\s*(?P<text>.*)$")
OUTCOME_LINE = re.compile(
    r"^(?P<id>C\d+)\s+(?P<outcome>[A-Z][A-Za-z]+)(?:\s+T(?P<tier>[0-4]))?(?:\s*\[(?P<meta>[^\]]*)\])?:?\s*(?P<text>.*)$"
)
CITE_LINE = re.compile(rf"^CITE\s+(?:(?P<id>C\d+)\s+)?{LIB}(?P<path>[^:\n]+?):(?P<line>\d+)(?:-(?P<end>\d+))?:\s?(?P<quote>.*)$")
REFUTE_LINE = re.compile(rf"^REFUTE\s+(?:(?P<id>C\d+)\s+)?{LIB}(?P<path>[^:\n]+?):(?P<line>\d+)(?:-(?P<end>\d+))?:\s?(?P<quote>.*)$")
DROP_PREFIX = re.compile(r"^(?:taste|uncheckable)\b:?\s*", re.IGNORECASE)
WRAPPED_NOTE_START = re.compile(r"^(?:PASSES|FILE|CITE|REFUTE|C\d+)\s")
SAFE_SKILL_NAME = re.compile(r"^[A-Za-z0-9._-]+$")
CHECKLIST_BITS_RE = re.compile(r"^[01]{5}$")
DEP_PARENT_RE = re.compile(r"^(?:of\s+)?(C\d+)\b")

SUSPECT_COUNT = re.compile(r"^\d+$")
CANDIDATE_ID = re.compile(r"\bC\d+\b")
HUNK = re.compile(r"^@@ -\S+ \+(\d+)(?:,(\d+))? @@")


def normalize(text):
    return " ".join(text.split())


def clean_row(raw):
    """Strip markdown bullet prefixes and wrapping outer backticks without damaging trailing backticks inside quotes."""
    row = raw.strip()
    if row.startswith(("- ", "* ")):
        row = row[2:].strip()
    if len(row) >= 2 and row.startswith("`") and row.endswith("`"):
        inner = row[1:-1].strip()
        if row.count("`") == 2 or WRAPPED_NOTE_START.match(inner):
            row = inner
    return row


def git(*args, cwd=None):
    return safe_git(*args, cwd=cwd)


def repo_root():
    top = git("rev-parse", "--show-toplevel")
    return Path(top.strip()) if top else Path.cwd()


def locked_skill_prefixes():
    """Installed skill folders declared in skills-lock.json (strictly confined inside .agents/skills or .claude/skills)."""
    root = repo_root()
    listed = (git("ls-files", cwd=root) or "").splitlines()
    listed += (git("ls-files", "--others", "--exclude-standard", cwd=root) or "").splitlines()
    prefixes = set()
    for lock in sorted({p for p in listed if posixpath.basename(p) == SKILL_LOCK}):
        try:
            full = root / lock
            if not full.is_file() or not full.resolve().is_relative_to(root.resolve()):
                continue
            data = json.loads(full.read_text(encoding="utf-8", errors="replace"))
        except (OSError, ValueError):
            continue
        if not isinstance(data, dict):
            continue
        skills = data.get("skills")
        if isinstance(skills, dict):
            names = [k for k in skills.keys() if isinstance(k, str)]
        elif isinstance(skills, list):
            names = [s.get("name") for s in skills if isinstance(s, dict) and isinstance(s.get("name"), str)]
        else:
            continue
        lock_dir = posixpath.dirname(lock)
        for name in names:
            if not SAFE_SKILL_NAME.match(name) or name in (".", ".."):
                continue
            for folder in SKILL_FOLDERS:
                prefixes.add(posixpath.normpath(posixpath.join(lock_dir, folder, name)))
    return tuple(sorted(prefixes))


def changed_files(base):
    """Files changed since the base, whether committed, staged, unstaged, or untracked. Returns None if base is invalid."""
    if not is_safe_ref(base):
        return None
    root = repo_root()
    if git("rev-parse", "--verify", f"{base}^{{commit}}", cwd=root) is None:
        return None
    listings = (
        ("diff", "--no-ext-diff", "--no-textconv", "--name-only", f"{base}..."),
        ("diff", "--no-ext-diff", "--no-textconv", "--name-only"),
        ("diff", "--no-ext-diff", "--no-textconv", "--name-only", "--cached"),
        ("ls-files", "--others", "--exclude-standard"),
    )
    names = set()
    for args in listings:
        output = git(*args, cwd=root)
        if output:
            names.update(output.splitlines())
    skill_prefixes = locked_skill_prefixes()
    return {
        name
        for name in names
        if name
        and not SKIPPED_FILES.search(name)
        and not any(name == pre or name.startswith(pre + "/") for pre in skill_prefixes)
    }


def read_lines(path, base):
    """The file's lines and which version they came from: the working tree (confined to repo), or the base for a deleted file."""
    root = repo_root()
    p = Path(path)
    if not p.is_absolute() and ".." not in p.parts:
        try:
            full = root / p
            if full.is_file() and full.resolve().is_relative_to(root.resolve()):
                return full.read_text(encoding="utf-8", errors="replace").splitlines(), "current"
        except OSError:
            pass
    if base and is_safe_ref(base):
        content = git("show", f"{base}:{path}", cwd=root)
        if content is not None:
            return content.splitlines(), "base"
    return None, None


def changed_lines(path, base):
    """Line numbers this change added or modified in the current version of the file (committed or working tree)."""
    if not is_safe_ref(base):
        return None
    root = repo_root()
    diffs = [
        git("diff", "--no-ext-diff", "--no-textconv", "-U0", f"{base}...", "--", path, cwd=root),
        git("diff", "--no-ext-diff", "--no-textconv", "-U0", base, "--", path, cwd=root),
    ]
    valid = [d for d in diffs if d is not None]
    if not valid:
        return None
    changed = set()
    for diff in valid:
        for row in diff.splitlines():
            match = HUNK.match(row)
            if match:
                start = int(match.group(1))
                changed.update(range(start, start + int(match.group(2) or 1)))
    return changed


def find_quote(lines, quote):
    """All (first, last) 1-indexed line spans holding the quote, which may cover several lines."""
    target = normalize(quote)
    single = [(i + 1, i + 1) for i, text in enumerate(lines) if target in normalize(text)]
    if single:
        return single

    spans = []
    for start in range(len(lines)):
        text = normalize(lines[start])
        for end in range(start + 1, min(start + MAX_QUOTE_LINES, len(lines))):
            text = normalize(f"{text} {lines[end]}")
            if target in text:
                if target not in normalize(" ".join(lines[start + 1 : end + 1])):
                    spans.append((start + 1, end + 1))
                break
    return spans


def distance(span, line, end_line=None):
    """How many lines the span is from the cited line (or range), or 0 if it overlaps it."""
    first, last = span
    end = end_line if end_line is not None and end_line >= line else line
    if first <= end and last >= line:
        return 0
    return first - end if first > end else line - last


def _strip_installed_prefix(pkg, inner):
    """If a reviewer pasted a full workspace/store path (e.g. packages/api/node_modules/pkg/dist/a.js), trim to pkg-relative."""
    norm = inner.replace("\\", "/")
    for marker in (f"node_modules/{pkg}/", f"site-packages/{pkg}/"):
        idx = norm.rfind(marker)
        if idx >= 0 and (idx == 0 or norm[idx - 1] == "/"):
            trimmed = norm[idx + len(marker):]
            if trimmed:
                return trimmed
    return inner


def installed_library_file(pkg, ver, inner):
    """Locate an installed library file in node_modules (npm, pnpm, bun, workspace) or a Python venv, or return None."""
    if not pkg or not inner or ".." in Path(pkg).parts or Path(pkg).is_absolute():
        return None
    if ".." in Path(inner).parts or Path(inner).is_absolute():
        return None
    inner = _strip_installed_prefix(pkg, inner)
    if not inner or ".." in Path(inner).parts or Path(inner).is_absolute():
        return None
    root = repo_root()
    store_key = pkg.replace("/", "+")
    candidates = [root / "node_modules" / pkg]
    candidates += sorted((root / "node_modules" / ".pnpm").glob(f"{store_key}@{ver}*/node_modules/{pkg}"))
    candidates += sorted((root / "node_modules" / ".bun").glob(f"{store_key}@{ver}*/node_modules/{pkg}"))
    for container in ("packages", "apps", "services", "libs"):
        candidates += sorted(root.glob(f"{container}/*/node_modules/{pkg}"))
    candidates += sorted(root.glob(f".venv/lib/python*/site-packages/{pkg}"))
    candidates += sorted(root.glob(f"venv/lib/python*/site-packages/{pkg}"))
    venv = os.environ.get("VIRTUAL_ENV")
    if venv:
        candidates += sorted(Path(venv).glob(f"lib/python*/site-packages/{pkg}"))
    for folder in candidates:
        manifest = folder / "package.json"
        if manifest.is_file():
            try:
                data = json.loads(manifest.read_text(encoding="utf-8"))
                if not isinstance(data, dict) or data.get("version") != ver:
                    continue
            except (OSError, ValueError):
                continue
        target = folder / inner
        try:
            if target.is_file() and target.resolve().is_relative_to(folder.resolve()):
                return target
        except OSError:
            continue
    return None


def check_citation(path, line, quote, base, pkg=None, ver=None, end_line=None):
    """Returns (status, detail). NOT FOUND and WRONG LINE fail the check. OUTSIDE DIFF and UNCHECKED are warnings."""
    if not quote.strip():
        return "NOT FOUND", "no quote given, so this citation can't be checked"
    if pkg and ver:
        found = installed_library_file(pkg, ver, path)
        if found is None:
            return "UNCHECKED", f"library {pkg}@{ver} isn't installed here, so this quote wasn't checked"
        lines, version = found.read_text(encoding="utf-8", errors="replace").splitlines(), "library"
    else:
        lines, version = read_lines(path, base)
    if lines is None:
        return "NOT FOUND", "no such file"

    spans = find_quote(lines, quote)
    if not spans and version == "current" and base and is_safe_ref(base):
        removed = git("show", f"{base}:{path}")
        if removed is not None and find_quote(removed.splitlines(), quote):
            return "OK", "a removed line, found in the base version"
    if not spans:
        return "NOT FOUND", "that text isn't in the file"

    if end_line is not None:
        if end_line < line:
            return "WRONG LINE", f"invalid line range {line}-{end_line}"
        if end_line - line > MAX_QUOTE_LINES:
            return "WRONG LINE", f"line range {line}-{end_line} is wider than {MAX_QUOTE_LINES} lines; cite the exact line"
    end = end_line if end_line is not None else line
    first, last = min(spans, key=lambda span: distance(span, line, end))
    if distance((first, last), line, end) > LINE_TOLERANCE:
        cited = f"{line}-{end}" if end != line else f"{line}"
        return "WRONG LINE", f"the quote is at line {first}, not {cited}"

    if base and version == "current":
        changed = changed_lines(path, base)
        if changed is not None and not changed.intersection(range(first, last + 1)):
            return "OUTSIDE DIFF", f"line {first} isn't changed here, so the finding must explain how this change makes it matter, or it's pre-existing"
    return "OK", f"line {first}"


@dataclass
class Notes:
    """What the notes say, and the problems found while reading them line by line."""

    passes: object = None
    covered: list = field(default_factory=list)
    candidates: dict = field(default_factory=dict)
    outcomes: dict = field(default_factory=dict)
    dependents: dict = field(default_factory=dict)
    cited: set = field(default_factory=set)
    refuted: set = field(default_factory=set)
    refute_quotes: dict = field(default_factory=lambda: defaultdict(list))
    problems: list = field(default_factory=list)
    warnings: list = field(default_factory=list)


def read_notes(rows, base):
    notes = Notes()
    current = None
    raw_rows = list(rows)

    # Audit prose/non-verbatim lines for passive exfil (skip CITE/REFUTE verbatim source quotes)
    prose_rows = [
        r for r in raw_rows
        if not CITE_LINE.match(clean_row(r)) and not REFUTE_LINE.match(clean_row(r))
    ]
    for issue in audit_output_artifact("\n".join(prose_rows)):
        notes.problems.append(f"BAD OUTPUT   {issue}")

    for number, raw in enumerate(raw_rows, 1):
        row = clean_row(raw)
        if not row:
            continue

        if match := PASSES_LINE.match(row):
            notes.passes = match
        elif match := FILE_LINE.match(row):
            rest = match["rest"].strip()
            if not CANDIDATE_ID.search(rest) and len(rest) < MIN_REASON_CHARS:
                notes.problems.append(f"NO REASON    {match['path']}: list its candidates, or say why it has none")
            notes.covered.append(match["path"])
        elif match := CITE_LINE.match(row):
            place = f"{match['pkg']}@{match['ver']} {match['path']}" if match["pkg"] else match["path"]
            end = int(match["end"]) if match["end"] else None
            status, detail = check_citation(match["path"], int(match["line"]), match["quote"], base, match["pkg"], match["ver"], end_line=end)
            target = match["id"] or current
            if target:
                notes.cited.add(target)
            if status in ("NOT FOUND", "WRONG LINE"):
                notes.problems.append(f"{status:<12} {place}:{match['line']}: {detail}")
            elif status in ("OUTSIDE DIFF", "UNCHECKED"):
                notes.warnings.append(f"{status:<12} {place}:{match['line']}: {detail}")
        elif match := REFUTE_LINE.match(row):
            place = f"{match['pkg']}@{match['ver']} {match['path']}" if match["pkg"] else match["path"]
            end = int(match["end"]) if match["end"] else None
            status, detail = check_citation(match["path"], int(match["line"]), match["quote"], base, match["pkg"], match["ver"], end_line=end)
            target = match["id"] or current
            if target:
                notes.refuted.add(target)
                notes.refute_quotes[target].append((match["path"], match["quote"]))
            if status in ("NOT FOUND", "WRONG LINE"):
                notes.problems.append(f"BAD REFUTE   {place}:{match['line']}: {detail}")
            elif is_comment_or_type_only_refute(match["quote"], match["path"]):
                notes.problems.append(
                    f"BAD REFUTE   {place}:{match['line']}: comment, docstring, or type-only declaration cannot disprove a bug (Anti-ALIBI); quote executable code or mark Unverifiable"
                )
            elif status == "UNCHECKED":
                notes.warnings.append(f"{status:<12} {place}:{match['line']}: {detail}")
        elif (match := OUTCOME_LINE.match(row)) and match["outcome"] in OUTCOMES:
            outcome = match["outcome"]
            cid = match["id"]
            notes.outcomes[cid] = outcome
            current = cid
            text = match["text"].strip()
            tier = int(match["tier"]) if match["tier"] is not None else None
            raw_meta = match["meta"]

            # Parse either 5-bit VERA evidence checklist `[11111]` or legacy integer confidence `[0-100]`
            bits = None
            conf = None
            bad_conf = False
            if raw_meta is not None:
                if CHECKLIST_BITS_RE.fullmatch(raw_meta):
                    bits = raw_meta
                elif re.fullmatch(r"\d+", raw_meta):
                    conf = int(raw_meta)
                    if conf > 100:
                        notes.problems.append(f"BAD CONF     {cid}: confidence {conf} must be 0..100")
                        bad_conf = True
                else:
                    notes.problems.append(
                        f"BAD CONF     {cid}: bracket [{raw_meta}] must be 5-bit checklist [01]{{5}} or integer 0..100"
                    )
                    bad_conf = True

            if outcome == "Dependent":
                pm = DEP_PARENT_RE.match(text)
                if not pm:
                    notes.problems.append(f"BAD DEP      {cid}: Dependent must name parent candidate ID (e.g. 'Dependent C1: same root cause')")
                elif pm.group(1) == cid:
                    notes.problems.append(f"BAD DEP      {cid}: cannot depend on itself")
                else:
                    notes.dependents[cid] = pm.group(1)
            elif len(text) < MIN_REASON_CHARS:
                notes.problems.append(f"NO EVIDENCE  {cid}: say what supports {outcome}")
            elif outcome == "Dropped" and not DROP_PREFIX.match(text):
                notes.problems.append(
                    f"BAD DROP     {cid}: Dropped is only for 'taste: ...' or 'uncheckable: ...'; "
                    "use Refuted with a REFUTE quote to disprove a claim, Unverifiable when code is unseen, or LowImpact with a CITE"
                )

            # 2D Truth + Impact Tier + 5-bit VERA consistency checks
            bad_tier_m = re.match(r"^T(\d+)\b", text)
            if tier is None and bad_tier_m:
                notes.problems.append(f"BAD TIER     {cid}: impact tier T{bad_tier_m.group(1)} must be T0..T4")
            if tier is not None:
                if outcome in SURFACED_OUTCOMES and tier == 0:
                    notes.problems.append(f"LOW TIER     {cid}: T0 (style/taste) cannot surface as {outcome}; use Dropped: taste:")
                elif outcome in SURFACED_OUTCOMES and tier in (1, 2):
                    notes.problems.append(f"LOW TIER     {cid}: T{tier} belongs in LowImpact, not {outcome}")
                elif outcome == "LowImpact" and (tier >= 3 or tier == 0):
                    notes.problems.append(f"BAD TIER     {cid}: LowImpact must be T1 or T2, not T{tier}; use Confirmed/Likely if actionable or Dropped: taste: for T0")
            if bits is not None:
                ones = bits.count("1")
                if outcome == "Confirmed" and (bits[0] != "1" or ones < 4):
                    notes.problems.append(
                        f"BAD CHECKLIST {cid}: Confirmed [{bits}] requires PATH=1 and >=4/5 evidence bits; use Likely or Unverifiable"
                    )
                elif outcome in ("Likely", "LowImpact") and bits[0] != "1":
                    notes.problems.append(
                        f"BAD CHECKLIST {cid}: {outcome} [{bits}] requires PATH=1; use Unverifiable if path is unverified"
                    )
            elif not bad_conf and conf is not None:
                if outcome in SURFACED_OUTCOMES and conf < MIN_CONFIDENCE:
                    notes.problems.append(
                        f"LOW CONF     {cid}: confidence [{conf}] is below {MIN_CONFIDENCE}; move to LowImpact instead of surfacing as {outcome}"
                    )
                elif outcome == "LowImpact" and conf >= MIN_CONFIDENCE:
                    notes.problems.append(
                        f"BAD CONF     {cid}: LowImpact confidence [{conf}] must be below {MIN_CONFIDENCE}; use Confirmed/Likely if actionable"
                    )
        elif match := CANDIDATE_LINE.match(row):
            notes.candidates[match["id"]] = row
            current = match["id"]
        else:
            notes.problems.append(f"BAD LINE     line {number}: {row[:80]}")
    return notes


def check_passes(passes, candidate_count):
    """The problem with the PASSES line, if any: missing, too few passes, or a list cut down too far in the merge."""
    if passes is None:
        return ["TOO FEW PASSES no PASSES line: run the hunt in step 2, then add PASSES 2 agents, PASSES 3 agents, PASSES 2 solo, PASSES 1 small, or PASSES 1 trivial: <why>"]
    if passes["how"] == "trivial":
        if int(passes["count"]) < 1:
            return ["TOO FEW PASSES 0: trivial reviews still require PASSES 1 trivial: <why>"]
        if len(passes["reason"].strip()) < MIN_REASON_CHARS:
            return ["NO REASON    PASSES 1 trivial: say why this change is trivial"]
        return []
    min_passes = 1 if passes["how"] == "small" else REQUIRED_PASSES
    if int(passes["count"]) < min_passes or passes["how"] is None:
        return [f"TOO FEW PASSES {passes['count']}: run at least {min_passes} pass(es) in step 2, and say agents, solo, or small"]
    if not SUSPECT_COUNT.match(passes["reason"].strip()):
        return ["BAD LINE     PASSES: end it with the total suspicions the passes returned, such as PASSES 2 agents 14"]
    if candidate_count < MIN_LIST_KEPT * int(passes["reason"]):
        return [f"LIST TRIMMED {candidate_count} candidates from {passes['reason']} suspicions: restore what was dropped in the merge and verify it"]
    return []


def check_coverage(covered, base):
    """A problem for each changed file that no FILE line names or matches."""
    files = changed_files(base)
    if files is None:
        return [f"BAD BASE     {base}: git ref not found or unsafe; pass a valid --base ref"]
    return [
        f"NOT COVERED  {path}: read this changed file, then add a FILE line for it"
        for path in sorted(files)
        if not any(fnmatch.fnmatch(path, pattern) for pattern in covered)
    ]


def candidate_number(candidate):
    return int(candidate[1:])


def check_outcomes(candidates, outcomes, cited, refuted=(), refute_quotes=None, dependents=None):
    """Problems with candidates and outcomes that don't pair up, missing citations/disproofs, or Read-Before-Refute violations."""
    problems = []
    refute_quotes = refute_quotes or {}
    dependents = dependents or {}
    for candidate in sorted(candidates, key=candidate_number):
        outcome = outcomes.get(candidate)
        if outcome is None:
            problems.append(
                f"NO OUTCOME   {candidate}: give it Confirmed, Likely, LowImpact, Unverifiable, Dependent, Question, Preexisting, Refuted, or Dropped"
            )
        elif outcome in NEEDS_CITATION and candidate not in cited:
            problems.append(f"NO CITATION  {candidate}: add a CITE line with the exact code")
        elif outcome in NEEDS_DISPROOF:
            if candidate not in refuted:
                problems.append(f"NO DISPROOF  {candidate}: Refuted needs a REFUTE line quoting the code that disproves it")
            else:
                rquotes = refute_quotes.get(candidate, [])
                if rquotes and all(is_bare_callee_refute(q, p) for p, q in rquotes):
                    fn = is_bare_callee_refute(rquotes[0][1], rquotes[0][0])
                    problems.append(
                        f"BAD REFUTE   {candidate}: bare call to {fn}() cannot refute without quoting its implementation body (Read-Before-Refute); add a second REFUTE inside {fn}() or mark Unverifiable"
                    )
        elif outcome == "Dependent":
            parent = dependents.get(candidate)
            if parent and parent not in candidates:
                problems.append(f"BAD DEP      {candidate}: parent {parent} is not a candidate")
            elif parent:
                # Follow chain to detect cycles or Refuted/Dropped roots
                seen_chain = {candidate}
                cur_p = parent
                while cur_p in dependents:
                    if cur_p in seen_chain:
                        problems.append(f"BAD DEP      {candidate}: dependency cycle involving {cur_p}")
                        cur_p = None
                        break
                    seen_chain.add(cur_p)
                    cur_p = dependents[cur_p]
                if cur_p and outcomes.get(cur_p) in ("Refuted", "Dropped"):
                    problems.append(f"BAD DEP      {candidate}: cannot depend on {outcomes.get(cur_p)} parent {cur_p}")
    for candidate in sorted(set(outcomes) - set(candidates), key=candidate_number):
        problems.append(f"NO CANDIDATE {candidate}: it has an outcome but no line stating the suspicion")
    return problems


def main():
    parser = argparse.ArgumentParser(description="Check review notes against the code.")
    parser.add_argument("--base", help="base ref. Without it, files aren't checked for coverage")
    parser.add_argument("--pre-verify", action="store_true", help="validate PASSES, FILE coverage, candidates, and CITE quotes before verification (Solo Mode mid-pass gate)")
    args = parser.parse_args()

    notes = read_notes(sys.stdin, args.base)
    problems = notes.problems + check_passes(notes.passes, len(notes.candidates))
    if args.base:
        problems += check_coverage(notes.covered, args.base)
    if not args.pre_verify:
        problems += check_outcomes(notes.candidates, notes.outcomes, notes.cited, notes.refuted, notes.refute_quotes, notes.dependents)

    for row in problems + notes.warnings:
        print(row)
    surfaced = sum(1 for outcome in notes.outcomes.values() if outcome in SURFACED_OUTCOMES)
    low_impact = sum(1 for outcome in notes.outcomes.values() if outcome == "LowImpact")
    extra = f", {low_impact} low-impact" if low_impact else ""
    label = "PRE-VERIFY " if args.pre_verify else ""
    print(f"{label}{'FAIL' if problems else 'PASS'}: {len(notes.covered)} file entries, {len(notes.candidates)} candidates, {surfaced} kept{extra}, {len(problems)} problems, {len(notes.warnings)} warnings")
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main())
