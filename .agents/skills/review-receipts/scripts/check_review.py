#!/usr/bin/env python3
"""Check a review's working notes against the code before the report is written.

Reads notes from stdin, one item per line:

    PASSES 3 agents 2
    FILE src/orders.py: C1 C2
    FILE src/old_name/*: no candidates, only renames an import
    C1 src/orders.py:42: total can be null here
    C1 Confirmed: ran it and got a TypeError
    CITE src/orders.py:42: total = order.total + fee
    C2 src/orders.py:80: retry may double charge
    C2 Dropped: the gateway call passes an idempotency key at line 77

It fails if the hunting passes didn't run, a changed file isn't accounted for, a candidate has no outcome, a kept finding
has no citation, or a citation doesn't match the code. Uses only the standard library.

    python3 check_review.py --base main < notes
"""

import argparse
import fnmatch
import re
import subprocess
import sys
from dataclasses import dataclass, field

# A quote can sit a little away from the cited line after edits, which is still a valid
# citation. Further away is reported as a wrong line.
LINE_TOLERANCE = 2

# Longest quote worth matching across lines. Findings quote a few lines, not whole functions.
MAX_QUOTE_LINES = 30

# Independent passes catch different bugs, and three catch far more than one or two.
REQUIRED_PASSES = 3

# A reason for skipping a file has to say something, so "none" alone isn't accepted.
MIN_REASON_CHARS = 12

# Three passes often report the same bug, but merging them shouldn't remove most of the list.
# In testing, true duplicates took a list down to a little over half its length.
MIN_LIST_KEPT = 0.4

OUTCOMES = {"Confirmed", "Likely", "Question", "Preexisting", "Refuted", "Dropped"}
NEEDS_CITATION = {"Confirmed", "Likely"}
NEEDS_DISPROOF = {"Refuted"}

# Files nobody reviews line by line. Their change is still expected to be noticed in the diff.
SKIPPED_FILES = re.compile(
    r"(^|/)(vendor|vendored|third_party|node_modules|dist|build|__snapshots__)/"
    r"|\.(lock|min\.js|min\.css|map|snap|svg|png|jpe?g|gif|ico|pdf|woff2?|ttf)$"
    r"|(^|/)(package-lock\.json|pnpm-lock\.yaml|yarn\.lock|go\.sum|Cargo\.lock|poetry\.lock|Gemfile\.lock|composer\.lock)$"
    r"|\.(pb|generated|gen)\.\w+$"
)

# One pattern per kind of line in the notes.
PASSES_LINE = re.compile(r"^PASSES\s+(?P<count>\d+)\s*(?P<how>agents|solo|trivial)?\b:?\s*(?P<reason>.*)$")
FILE_LINE = re.compile(r"^FILE\s+(?P<path>.+?):\s*(?P<rest>.*)$")
CANDIDATE_LINE = re.compile(r"^(?P<id>C\d+)\s+(?P<path>[^\s:]+):(?P<line>\d+)(?:-\d+)?:\s*(?P<text>.*)$")
OUTCOME_LINE = re.compile(r"^(?P<id>C\d+)\s+(?P<outcome>[A-Z][a-z]+):?\s*(?P<text>.*)$")
CITE_LINE = re.compile(r"^CITE\s+(?:(?P<id>C\d+)\s+)?(?P<path>[^\s:]+):(?P<line>\d+)(?:-\d+)?:\s?(?P<quote>.*)$")
REFUTE_LINE = re.compile(r"^REFUTE\s+(?:(?P<id>C\d+)\s+)?(?P<path>[^\s:]+):(?P<line>\d+)(?:-\d+)?:\s?(?P<quote>.*)$")

SUSPECT_COUNT = re.compile(r"^\d+$")
CANDIDATE_ID = re.compile(r"\bC\d+\b")
HUNK = re.compile(r"^@@ -\S+ \+(\d+)(?:,(\d+))? @@")


def normalize(text):
    return " ".join(text.split())


def git(*args):
    result = subprocess.run(["git", *args], capture_output=True, text=True, errors="replace", check=False)
    return result.stdout if result.returncode == 0 else None


def changed_files(base):
    """Files changed since the base, whether committed, staged, unstaged, or untracked."""
    listings = (
        ("diff", "--name-only", f"{base}..."),
        ("diff", "--name-only"),
        ("diff", "--name-only", "--cached"),
        ("ls-files", "--others", "--exclude-standard"),
    )
    names = set()
    for args in listings:
        output = git(*args)
        if output:
            names.update(output.splitlines())
    return {name for name in names if not SKIPPED_FILES.search(name)}


def read_lines(path, base):
    """The file's lines and which version they came from: the working tree, or the base for a deleted file."""
    try:
        with open(path, encoding="utf-8", errors="replace") as handle:
            return handle.read().splitlines(), "current"
    except OSError:
        pass
    if base:
        content = git("show", f"{base}:{path}")
        if content is not None:
            return content.splitlines(), "base"
    return None, None


def changed_lines(path, base):
    """Line numbers this change added or modified in the current version of the file."""
    diff = git("diff", "-U0", f"{base}...", "--", path)
    if diff is None:
        diff = git("diff", "-U0", base, "--", path)
    if diff is None:
        return None
    changed = set()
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
                # Keep the span only if the quote really needs its first line.
                if target not in normalize(" ".join(lines[start + 1 : end + 1])):
                    spans.append((start + 1, end + 1))
                break
    return spans


def distance(span, line):
    """How many lines the span is from the cited line, or 0 if it covers it."""
    first, last = span
    return 0 if first <= line <= last else min(abs(first - line), abs(last - line))


def check_citation(path, line, quote, base):
    """Returns (status, detail). NOT FOUND and WRONG LINE fail the check. OUTSIDE DIFF is a warning."""
    if not quote.strip():
        return "NOT FOUND", "no quote given, so this citation can't be checked"
    lines, version = read_lines(path, base)
    if lines is None:
        return "NOT FOUND", "no such file"

    spans = find_quote(lines, quote)
    if not spans and version == "current" and base:
        removed = git("show", f"{base}:{path}")
        if removed is not None and find_quote(removed.splitlines(), quote):
            return "OK", "a removed line, found in the base version"
    if not spans:
        return "NOT FOUND", "that text isn't in the file"

    first, last = min(spans, key=lambda span: distance(span, line))
    if distance((first, last), line) > LINE_TOLERANCE:
        return "WRONG LINE", f"the quote is at line {first}, not {line}"

    if base and version == "current":
        changed = changed_lines(path, base)
        if changed is not None and not changed.intersection(range(first, last + 1)):
            return "OUTSIDE DIFF", f"line {first} isn't changed here, so the finding must explain how this change makes it matter, or it's pre-existing"
    return "OK", f"line {first}"


@dataclass
class Notes:
    """What the notes say, and the problems found while reading them line by line."""

    # The PASSES line's match, or None if the notes have none.
    passes: object = None
    # FILE paths and globs.
    covered: list = field(default_factory=list)
    # Candidate id to the line stating its suspicion.
    candidates: dict = field(default_factory=dict)
    # Candidate id to its outcome, such as Confirmed.
    outcomes: dict = field(default_factory=dict)
    # Candidates with at least one CITE line.
    cited: set = field(default_factory=set)
    # Candidates with at least one REFUTE line.
    refuted: set = field(default_factory=set)
    problems: list = field(default_factory=list)
    warnings: list = field(default_factory=list)


def read_notes(rows, base):
    notes = Notes()
    # The candidate named by the last candidate or outcome line. A CITE line belongs to it.
    current = None

    for number, raw in enumerate(rows, 1):
        row = raw.strip()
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
            status, detail = check_citation(match["path"], int(match["line"]), match["quote"], base)
            target = match["id"] or current
            if target:
                notes.cited.add(target)
            if status in ("NOT FOUND", "WRONG LINE"):
                notes.problems.append(f"{status:<12} {match['path']}:{match['line']}: {detail}")
            elif status == "OUTSIDE DIFF":
                notes.warnings.append(f"{status:<12} {match['path']}:{match['line']}: {detail}")
        elif match := REFUTE_LINE.match(row):
            status, detail = check_citation(match["path"], int(match["line"]), match["quote"], base)
            target = match["id"] or current
            if target:
                notes.refuted.add(target)
            if status in ("NOT FOUND", "WRONG LINE"):
                notes.problems.append(f"BAD REFUTE   {match['path']}:{match['line']}: {detail}")
        elif match := CANDIDATE_LINE.match(row):
            notes.candidates[match["id"]] = row
            current = match["id"]
        elif (match := OUTCOME_LINE.match(row)) and match["outcome"] in OUTCOMES:
            notes.outcomes[match["id"]] = match["outcome"]
            current = match["id"]
            if len(match["text"].strip()) < MIN_REASON_CHARS:
                notes.problems.append(f"NO EVIDENCE  {match['id']}: say what supports {match['outcome']}")
        else:
            notes.problems.append(f"BAD LINE     line {number}: {row[:80]}")
    return notes


def check_passes(passes, candidate_count):
    """The problem with the PASSES line, if any: missing, too few passes, or a list cut down too far in the merge."""
    if passes is None:
        return ["TOO FEW PASSES no PASSES line: run the hunt in step 2, then add PASSES 3 agents, PASSES 3 solo, or PASSES 1 trivial: <why>"]
    if passes["how"] == "trivial":
        if len(passes["reason"].strip()) < MIN_REASON_CHARS:
            return ["NO REASON    PASSES 1 trivial: say why this change is trivial"]
        return []
    if int(passes["count"]) < REQUIRED_PASSES or passes["how"] is None:
        return [f"TOO FEW PASSES {passes['count']}: run all {REQUIRED_PASSES} passes in step 2, and say agents or solo"]
    if not SUSPECT_COUNT.match(passes["reason"].strip()):
        return ["BAD LINE     PASSES: end it with the total suspicions the passes returned, such as PASSES 3 agents 24"]
    if candidate_count < MIN_LIST_KEPT * int(passes["reason"]):
        return [f"LIST TRIMMED {candidate_count} candidates from {passes['reason']} suspicions: restore what was dropped in the merge and verify it"]
    return []


def check_coverage(covered, base):
    """A problem for each changed file that no FILE line names or matches."""
    return [
        f"NOT COVERED  {path}: read this changed file, then add a FILE line for it"
        for path in sorted(changed_files(base))
        if not any(fnmatch.fnmatch(path, pattern) for pattern in covered)
    ]


def candidate_number(candidate):
    return int(candidate[1:])


def check_outcomes(candidates, outcomes, cited, refuted=()):
    """Problems with candidates and outcomes that don't pair up, kept findings with no citation, and refutations with no disproof."""
    problems = []
    for candidate in sorted(candidates, key=candidate_number):
        outcome = outcomes.get(candidate)
        if outcome is None:
            problems.append(f"NO OUTCOME   {candidate}: give it Confirmed, Likely, Question, Preexisting, Refuted, or Dropped")
        elif outcome in NEEDS_CITATION and candidate not in cited:
            problems.append(f"NO CITATION  {candidate}: add a CITE line with the exact code")
        elif outcome in NEEDS_DISPROOF and candidate not in refuted:
            problems.append(f"NO DISPROOF  {candidate}: Refuted needs a REFUTE line quoting the code that disproves it")
    for candidate in sorted(set(outcomes) - set(candidates), key=candidate_number):
        problems.append(f"NO CANDIDATE {candidate}: it has an outcome but no line stating the suspicion")
    return problems


def main():
    parser = argparse.ArgumentParser(description="Check review notes against the code.")
    parser.add_argument("--base", help="base ref. Without it, files aren't checked for coverage")
    args = parser.parse_args()

    notes = read_notes(sys.stdin, args.base)
    problems = notes.problems + check_passes(notes.passes, len(notes.candidates))
    if args.base:
        problems += check_coverage(notes.covered, args.base)
    problems += check_outcomes(notes.candidates, notes.outcomes, notes.cited, notes.refuted)

    for row in problems + notes.warnings:
        print(row)
    kept = sum(1 for outcome in notes.outcomes.values() if outcome in NEEDS_CITATION)
    print(f"{'FAIL' if problems else 'PASS'}: {len(notes.covered)} file entries, {len(notes.candidates)} candidates, {kept} kept, {len(problems)} problems, {len(notes.warnings)} warnings")
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main())
