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
MIN_QUOTE_CHARS = 3
MAX_TRIVIAL_PROD_LINES = 10

# Merging passes removes duplicates, but shouldn't silently discard most suspicions before verification.
MIN_LIST_KEPT = 0.4

OUTCOMES = {"Confirmed", "Likely", "LowImpact", "Question", "Preexisting", "Refuted", "Dropped", "Unverifiable", "Dependent"}
NEEDS_CITATION = {"Confirmed", "Likely", "LowImpact"}
SURFACED_OUTCOMES = {"Confirmed", "Likely"}
NEEDS_DISPROOF = {"Refuted"}
CLEAN_FILE_RE = re.compile(r"^(?:clean|no issues(?:\s+found)?|reviewed,\s*clean)\b", re.IGNORECASE)
BROAD_WILDCARD_RE = re.compile(r"^(?:\./)?\*+(?:/\*+)*(?:\.\*)?$")
TRIVIAL_SAFE_DOC_RE = re.compile(r"\.(?:md|mdx|txt|rst|css|scss)$", re.IGNORECASE)
TRIVIAL_CONTROL_PLANE_RE = re.compile(
    r"(?:^|/)(?:AGENTS\.md|CLAUDE\.md|GEMINI\.md|CONTRIBUTING\.md|REVIEWING\.md|RELEASE[-_]BAR\.md|\.gitattributes|\.github/workflows/[^/]+\.ya?ml|package\.json|pyproject\.toml|Cargo\.toml|go\.mod)$",
    re.IGNORECASE,
)
DECL_HEADER_ONLY_RE = re.compile(
    r"^\s*(?:(?:export\s+(?:default\s+)?|pub(?:\([^)]*\))?\s+|(?:public|private|protected|internal|static|async|override)\s+)*"
    r"(?:def|function\*?|class|fn|func)\s+[A-Za-z_][A-Za-z0-9_]*\s*(?:\([^)]*\))?\s*(?:->\s*[^:{]+)?\s*(?::|\{)?\s*)$"
)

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


def _split_z(raw):
    return [p for p in (raw or "").split("\0") if p]


def locked_skill_prefixes():
    """Installed skill folders declared in skills-lock.json (strictly confined inside .agents/skills or .claude/skills)."""
    root = repo_root()
    listed = _split_z(git("ls-files", "-z", cwd=root))
    listed += _split_z(git("ls-files", "-z", "--others", "--exclude-standard", cwd=root))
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


def _resolve_diff_base(base, head, root):
    target = head or "HEAD"
    mb = git("merge-base", base, target, cwd=root)
    if mb and mb.strip():
        return mb.strip(), False
    return base, True


def changed_files(base, head=None, warnings=None):
    """Files changed since the base, whether committed, staged, unstaged, or untracked. Returns None if base is invalid."""
    if not is_safe_ref(base):
        return None
    if head and not is_safe_ref(head):
        return None
    root = repo_root()
    if git("rev-parse", "--verify", f"{base}^{{commit}}", cwd=root) is None:
        return None
    if head and git("rev-parse", "--verify", f"{head}^{{commit}}", cwd=root) is None:
        return None
    diff_base, shallow_fallback = _resolve_diff_base(base, head, root)
    if shallow_fallback and warnings is not None:
        warnings.append(f"SHALLOW      no merge-base between {base} and {head or 'HEAD'}; using two-dot diff against {base}")
    names = set()
    if head:
        output = git("diff", "--no-ext-diff", "--no-textconv", "-z", "--name-only", diff_base, head, cwd=root)
        if output is None:
            return None
        names.update(_split_z(output))
    else:
        output = git("diff", "--no-ext-diff", "--no-textconv", "-z", "--name-only", diff_base, cwd=root)
        if output is None:
            return None
        names.update(_split_z(output))
        untracked = git("ls-files", "-z", "--others", "--exclude-standard", cwd=root)
        if untracked:
            names.update(_split_z(untracked))
    skill_prefixes = locked_skill_prefixes()
    return {
        name
        for name in names
        if name
        and not SKIPPED_FILES.search(name)
        and not any(name == pre or name.startswith(pre + "/") for pre in skill_prefixes)
    }


def _prod_churn_for_trivial(base, head=None):
    """Estimate changed lines in non-pure-doc files (including tests) and detect control-plane edits for `PASSES 1 trivial`."""
    if not base or not is_safe_ref(base):
        return None, False
    root = repo_root()
    if git("rev-parse", "--verify", f"{base}^{{commit}}", cwd=root) is None:
        return None, False
    diff_base, _ = _resolve_diff_base(base, head, root)
    files = changed_files(base, head=head)
    if files is None:
        return None, False
    has_control_plane = any(TRIVIAL_CONTROL_PLANE_RE.search(p) for p in files)
    non_trivial_files = [
        p for p in files
        if not TRIVIAL_SAFE_DOC_RE.search(p)
    ]
    if not non_trivial_files:
        return 0, has_control_plane
    args = ["diff", "--no-ext-diff", "--no-textconv", "--numstat", diff_base]
    if head:
        args.append(head)
    args.extend(["--", *non_trivial_files])
    out = git(*args, cwd=root) or ""
    total = 0
    seen = set()
    for line in out.splitlines():
        parts = line.split("\t", 2)
        if len(parts) == 3:
            add_s, del_s, fpath = parts
            seen.add(fpath)
            if add_s.isdigit():
                total += int(add_s)
            if del_s.isdigit():
                total += int(del_s)
    if not head:
        for p in non_trivial_files:
            if p not in seen:
                full = root / p
                if full.is_file():
                    try:
                        total += sum(1 for _ in open(full, encoding="utf-8", errors="replace"))
                    except OSError:
                        pass
    return total, has_control_plane


def read_lines(path, base, head=None):
    """The file's lines and which version they came from: --head ref, cwd (no-base snippets), working tree, or base."""
    if head and is_safe_ref(head):
        root = repo_root()
        content = git("show", f"{head}:{path}", cwd=root)
        if content is not None:
            return content.splitlines(), "current"
        if base and is_safe_ref(base):
            diff_base, _ = _resolve_diff_base(base, head, root)
            base_content = git("show", f"{diff_base}:{path}", cwd=root)
            if base_content is not None:
                return base_content.splitlines(), "base"
        return None, None
    p = Path(path)
    if not p.is_absolute() and ".." not in p.parts:
        # When reviewing pasted snippets without --base (e.g. from cwd=<repo>/.receipts-tmp/<run-id>), check cwd first.
        if not base:
            cwd = Path.cwd().resolve()
            try:
                local = cwd / p
                if local.is_file() and local.resolve().is_relative_to(cwd):
                    return local.read_text(encoding="utf-8", errors="replace").splitlines(), "current"
            except OSError:
                pass
        root = repo_root()
        try:
            full = root / p
            if full.is_file() and full.resolve().is_relative_to(root.resolve()):
                return full.read_text(encoding="utf-8", errors="replace").splitlines(), "current"
        except OSError:
            pass
    if base and is_safe_ref(base):
        root = repo_root()
        diff_base, _ = _resolve_diff_base(base, head, root)
        content = git("show", f"{diff_base}:{path}", cwd=root)
        if content is not None:
            return content.splitlines(), "base"
    return None, None


def changed_lines(path, base, head=None):
    """Line numbers this change added or modified in the current version of the file (committed or working tree)."""
    if not is_safe_ref(base):
        return None
    root = repo_root()
    diff_base, _ = _resolve_diff_base(base, head, root)
    args = ["diff", "--no-ext-diff", "--no-textconv", "-U0", diff_base]
    if head:
        args.append(head)
    args.extend(["--", path])
    diff = git(*args, cwd=root)
    if diff is None:
        return None
    changed = set()
    for row in diff.splitlines():
        match = HUNK.match(row)
        if match:
            start = int(match.group(1))
            changed.update(range(start, start + int(match.group(2) or 1)))
    if not changed and not head:
        untracked = git("ls-files", "--others", "--exclude-standard", "--", path, cwd=root)
        if untracked and untracked.strip():
            return None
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


def check_citation(path, line, quote, base, pkg=None, ver=None, end_line=None, allow_base_fallback=True, head=None):
    """Returns (status, detail). NOT FOUND and WRONG LINE fail the check. OUTSIDE DIFF and UNCHECKED are warnings."""
    if not quote.strip():
        return "NOT FOUND", "no quote given, so this citation can't be checked"
    if pkg and ver:
        found = installed_library_file(pkg, ver, path)
        if found is None:
            return "UNCHECKED", f"library {pkg}@{ver} isn't installed here, so this quote wasn't checked"
        lines, version = found.read_text(encoding="utf-8", errors="replace").splitlines(), "library"
    else:
        lines, version = read_lines(path, base if allow_base_fallback else None, head=head)
    if lines is None:
        return "NOT FOUND", "no such file"
    if len(normalize(quote)) < MIN_QUOTE_CHARS:
        return "NOT FOUND", f"quote too short (<{MIN_QUOTE_CHARS} chars) to verify meaningfully"

    if end_line is not None:
        if end_line < line:
            return "WRONG LINE", f"invalid line range {line}-{end_line}"
        if end_line - line > MAX_QUOTE_LINES:
            return "WRONG LINE", f"line range {line}-{end_line} is wider than {MAX_QUOTE_LINES} lines; cite the exact line"
    end = end_line if end_line is not None else line

    spans = find_quote(lines, quote)
    if not spans and allow_base_fallback and version == "current" and base and is_safe_ref(base):
        root = repo_root()
        diff_base, _ = _resolve_diff_base(base, head, root)
        removed = git("show", f"{diff_base}:{path}", cwd=root)
        if removed is not None:
            rem_spans = find_quote(removed.splitlines(), quote)
            if rem_spans:
                r_first, r_last = min(rem_spans, key=lambda span: distance(span, line, end))
                if distance((r_first, r_last), line, end) > LINE_TOLERANCE:
                    cited = f"{line}-{end}" if end != line else f"{line}"
                    return "WRONG LINE", f"the removed quote is at base line {r_first}, not {cited}"
                return "OK", f"a removed line, found at base line {r_first}"
    if not spans:
        return "NOT FOUND", "that text isn't in the file"

    first, last = min(spans, key=lambda span: distance(span, line, end))
    if distance((first, last), line, end) > LINE_TOLERANCE:
        cited = f"{line}-{end}" if end != line else f"{line}"
        return "WRONG LINE", f"the quote is at line {first}, not {cited}"

    if base and version == "current":
        changed = changed_lines(path, base, head=head)
        if changed is not None and not changed.intersection(range(first, last + 1)):
            return "OUTSIDE DIFF", f"line {first} isn't changed here, so the finding must explain how this change makes it matter, or it's pre-existing"
    return "OK", f"line {first}"


@dataclass
class Notes:
    """What the notes say, and the problems found while reading them line by line."""

    passes: object = None
    covered: list = field(default_factory=list)
    candidates: dict = field(default_factory=dict)
    candidate_paths: dict = field(default_factory=dict)
    outcomes: dict = field(default_factory=dict)
    dependents: dict = field(default_factory=dict)
    cited: set = field(default_factory=set)
    refuted: set = field(default_factory=set)
    refute_quotes: dict = field(default_factory=lambda: defaultdict(list))
    problems: list = field(default_factory=list)
    warnings: list = field(default_factory=list)


def read_notes(rows, base, head=None):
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
            fpath = match["path"].strip()
            rest = match["rest"].strip()
            if BROAD_WILDCARD_RE.fullmatch(fpath):
                notes.problems.append(f"BAD FILE     {fpath}: bare wildcard too broad; name the changed file or folder")
            elif not CANDIDATE_ID.search(rest) and len(rest) < MIN_REASON_CHARS and not CLEAN_FILE_RE.match(rest):
                notes.problems.append(f"NO REASON    {fpath}: list its candidates, or say why it has none")
            if "BLOCKED_UNREVIEWED_REFUSAL" in rest:
                notes.warnings.append(f"UNREVIEWED   {fpath}: model refusal recorded — qualify verdict and list under Not checked")
            notes.covered.append(fpath)
        elif match := CITE_LINE.match(row):
            place = f"{match['pkg']}@{match['ver']} {match['path']}" if match["pkg"] else match["path"]
            end = int(match["end"]) if match["end"] else None
            status, detail = check_citation(
                match["path"], int(match["line"]), match["quote"], base, match["pkg"], match["ver"],
                end_line=end, allow_base_fallback=True, head=head,
            )
            target = match["id"] or current
            if target and status not in ("NOT FOUND", "WRONG LINE"):
                notes.cited.add(target)
            if status in ("NOT FOUND", "WRONG LINE"):
                notes.problems.append(f"{status:<12} {place}:{match['line']}: {detail}")
            elif status in ("OUTSIDE DIFF", "UNCHECKED"):
                notes.warnings.append(f"{status:<12} {place}:{match['line']}: {detail}")
        elif match := REFUTE_LINE.match(row):
            place = f"{match['pkg']}@{match['ver']} {match['path']}" if match["pkg"] else match["path"]
            end = int(match["end"]) if match["end"] else None
            line_no = int(match["line"])
            status, detail = check_citation(
                match["path"], line_no, match["quote"], base, match["pkg"], match["ver"],
                end_line=end, allow_base_fallback=False, head=head,
            )
            target = match["id"] or current
            if status in ("NOT FOUND", "WRONG LINE"):
                notes.problems.append(f"BAD REFUTE   {place}:{match['line']}: {detail}")
            elif status == "UNCHECKED":
                notes.problems.append(
                    f"BAD REFUTE   {place}:{match['line']}: uninstalled library cannot disprove a bug ({detail}); mark Unverifiable"
                )
            elif is_comment_or_type_only_refute(match["quote"], match["path"]):
                notes.problems.append(
                    f"BAD REFUTE   {place}:{match['line']}: comment, docstring, or type-only declaration cannot disprove a bug (Anti-ALIBI); quote executable code or mark Unverifiable"
                )
            elif target:
                notes.refuted.add(target)
                notes.refute_quotes[target].append((match["path"], line_no, match["quote"]))
        elif (match := OUTCOME_LINE.match(row)) and match["outcome"] in OUTCOMES:
            outcome = match["outcome"]
            cid = match["id"]
            if cid in notes.outcomes:
                notes.problems.append(f"DUP ID       {cid}: duplicate outcome line")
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
                if outcome in NEEDS_CITATION and bits is None and conf is None and not bad_conf:
                    notes.problems.append(f"BAD CHECKLIST {cid}: {outcome} T{tier} must include the 5-bit checklist [01]{{5}}")
            if bits is not None:
                if outcome in NEEDS_CITATION and tier is None:
                    notes.problems.append(f"BAD TIER     {cid}: {outcome} [{bits}] must include an impact tier T0..T4")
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
            elif not bad_conf and outcome in NEEDS_CITATION and tier is None:
                notes.warnings.append(f"NO RUBRIC    {cid}: include T0..T4 and 5-bit checklist [01]{{5}} on {outcome}")
        elif match := CANDIDATE_LINE.match(row):
            cid = match["id"]
            if cid in notes.candidates:
                notes.problems.append(f"DUP ID       {cid}: duplicate candidate definition")
            notes.candidates[cid] = row
            notes.candidate_paths[cid] = match["path"]
            current = cid
        else:
            notes.problems.append(f"BAD LINE     line {number}: {row[:80]}")
    return notes


def check_passes(passes, candidate_count, base=None, head=None):
    """The problem with the PASSES line, if any: missing, too few passes, invalid trivial claim, or list cut down too far."""
    if passes is None:
        return ["TOO FEW PASSES no PASSES line: run the hunt in step 2, then add PASSES 2 agents, PASSES 3 agents, PASSES 2 solo, PASSES 1 small, or PASSES 1 trivial: <why>"]
    if passes["how"] == "trivial":
        if int(passes["count"]) < 1:
            return ["TOO FEW PASSES 0: trivial reviews still require PASSES 1 trivial: <why>"]
        if len(passes["reason"].strip()) < MIN_REASON_CHARS:
            return ["NO REASON    PASSES 1 trivial: say why this change is trivial"]
        if base:
            prod_churn, has_wf = _prod_churn_for_trivial(base, head=head)
            if has_wf:
                return ["BAD TRIVIAL  PASSES 1 trivial: CI workflows/manifests cannot use trivial tier; run full passes"]
            if prod_churn is not None and prod_churn > MAX_TRIVIAL_PROD_LINES:
                return [f"BAD TRIVIAL  PASSES 1 trivial: {prod_churn} prod/config lines changed (>{MAX_TRIVIAL_PROD_LINES}); run Small/Normal/Deep passes"]
        return []
    min_passes = 1 if passes["how"] == "small" else REQUIRED_PASSES
    if int(passes["count"]) < min_passes or passes["how"] is None:
        return [f"TOO FEW PASSES {passes['count']}: run at least {min_passes} pass(es) in step 2, and say agents, solo, or small"]
    if not SUSPECT_COUNT.match(passes["reason"].strip()):
        return ["BAD LINE     PASSES: end it with the total suspicions the passes returned, such as PASSES 2 agents 14"]
    if candidate_count < MIN_LIST_KEPT * int(passes["reason"]):
        return [f"LIST TRIMMED {candidate_count} candidates from {passes['reason']} suspicions: restore what was dropped in the merge and verify it"]
    return []


def _matches_file(path, pattern):
    return path == pattern or fnmatch.fnmatchcase(path, pattern)


def check_coverage(covered, base, head=None, explicit_files=None, warnings=None):
    """A problem for each changed or explicitly listed file that no FILE line names or matches."""
    if explicit_files:
        files = set(explicit_files)
    else:
        files = changed_files(base, head=head, warnings=warnings)
        if files is None:
            return [f"BAD BASE     {base}: git ref not found or unsafe; pass a valid --base ref"]
    return [
        f"NOT COVERED  {path}: read this changed file, then add a FILE line for it"
        for path in sorted(files)
        if not any(_matches_file(path, pattern) for pattern in covered)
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
                bare_calls = [(p, ln, is_bare_callee_refute(q, p)) for p, ln, q in rquotes if is_bare_callee_refute(q, p)]
                if bare_calls:
                    # Require at least one substantive non-call, non-header executable REFUTE on another line/file
                    has_callee_body = False
                    for p, ln, q in rquotes:
                        if is_bare_callee_refute(q, p):
                            continue
                        if DECL_HEADER_ONLY_RE.match(q.strip()):
                            continue
                        if any(p != cp or ln != cln for cp, cln, _ in bare_calls):
                            has_callee_body = True
                            break
                    if not has_callee_body:
                        fn = bare_calls[0][2]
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


def check_report_file(report_path, notes):
    """Audit the final Step 5 Markdown report for exfil tags and missing Confirmed/Likely findings."""
    problems = []
    try:
        text = Path(report_path).read_text(encoding="utf-8", errors="replace")
    except OSError as exc:
        return [f"BAD REPORT   {report_path}: {exc}"]
    for issue in audit_output_artifact(text):
        problems.append(f"BAD REPORT   {issue}")
    for cid, outcome in sorted(notes.outcomes.items(), key=lambda kv: candidate_number(kv[0])):
        if outcome in SURFACED_OUTCOMES:
            cpath = notes.candidate_paths.get(cid, "")
            if cpath and cpath not in text and posixpath.basename(cpath) not in text:
                problems.append(f"DROPPED FIND {cid}: {outcome} finding in {cpath} is missing from {report_path}")
    return problems


def main():
    parser = argparse.ArgumentParser(description="Check review notes against the code.")
    parser.add_argument("--base", help="base ref. Without it, files aren't checked for coverage unless --files is set")
    parser.add_argument("--head", help="optional head ref for historical range review")
    parser.add_argument("--files", nargs="+", help="explicit file list to require FILE coverage when --base is omitted")
    parser.add_argument("--report", help="optional Step 5 Markdown report path to audit for exfil and dropped findings")
    parser.add_argument("--pre-verify", action="store_true", help="validate PASSES, FILE coverage, candidates, and CITE quotes before verification (Solo Mode mid-pass gate)")
    args = parser.parse_args()

    notes = read_notes(sys.stdin, args.base, head=args.head)
    problems = notes.problems + check_passes(notes.passes, len(notes.candidates), base=args.base, head=args.head)
    if args.base or args.files:
        problems += check_coverage(notes.covered, args.base, head=args.head, explicit_files=args.files, warnings=notes.warnings)
    if not args.pre_verify:
        problems += check_outcomes(notes.candidates, notes.outcomes, notes.cited, notes.refuted, notes.refute_quotes, notes.dependents)
    if args.report:
        problems += check_report_file(args.report, notes)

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
