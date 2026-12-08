"""The `check` command: lists every problem with the ledger, and fails until there are none.

`report` runs the same checks first.
"""

import re
from collections import Counter, defaultdict
from pathlib import Path

from ledger import (
    FLOW,
    ID,
    KEPT,
    SEVERITIES,
    SWEEP_SEVERITIES,
    VERDICTS,
    VERIFIED,
    build,
    files_by_slice,
    final_severity,
    lens_needs,
    owner,
    primary,
    refuted,
)
from quotes import check_quote
from shared import finding_order, glob_matches, slice_order
from verifiers import spot_sample

# A note or reason has to say something specific, so "ok" or "fine" isn't accepted.
MIN_NOTE_CHARS = 20
MIN_REASON_CHARS = 12


def check(args):
    """Prints every problem with the ledger, then PASS or FAIL with counts. Returns 1 on any problem."""
    folder = Path(args.dir)
    ledger, problems, source = build(folder)
    problems = validate(ledger, problems, source)
    for row in problems:
        print(row)
    for place in sorted(source.unchecked):
        print(f"UNCHECKED    {place}: library quote kept but not checked, as the package isn't installed here; the report says so")
    finds = ledger["finds"]
    verdicts = Counter(ledger["verdicts"][f][0] for f in finds if f in ledger["verdicts"] and f not in ledger["dups"])
    files = sum(1 for r in ledger["rows"] if r["slice"] != "excluded")
    noted = sum(1 for r in ledger["rows"] if r["slice"] != "excluded" and r["path"] in ledger["notes"])
    print(
        f"{'FAIL' if problems else 'PASS'}: {noted}/{files} files noted, {len(finds)} findings "
        f"({len(ledger['dups'])} duplicates; " + ", ".join(f"{v} {k}" for k, v in sorted(verdicts.items())) + f"), {len(problems)} problems"
    )
    return 1 if problems else 0


def validate(ledger, problems, source):
    """Every problem with the ledger, in the order check prints them. `problems` are those found while reading it."""
    full = ledger["mode"] != "quick"  # no MODE line is checked as Standard, the default
    problems = problems + note_problems(ledger) + spot_problems(ledger) + finding_problems(ledger, source)
    problems += score_problems(ledger) + decision_problems(ledger, source)
    if not ledger["summary"]:
        problems.append("NO SUMMARY   add a SUMMARY line: the overall verdict in one sentence")
    if not ledger["scores"]:
        problems.append("NO SCORES    add SCORE lines for each area")
    if ledger["mode"] is None:
        problems.append("NO MODE      add a MODE line to lead.txt: MODE quick, MODE standard or MODE deep")
    problems += lens_problems(ledger)
    if full:
        problems += part_problems(ledger)
        if not ledger["bars"] and not ledger["bar_default"]:
            problems.append("NO BAR       copy the project's release bar into lead.txt as BAR B-1, B-2 ... lines, or write BAR default to use the skill's own bar")
    problems += bar_point_problems(ledger)
    problems += lesson_problems(ledger)
    if full:
        problems += unswept(ledger)
        problems += unlessoned_clusters(ledger)
    # Listed first, so a run stopped midway knows what to start again.
    return missing_returns(ledger) + problems


# The readers of a slice, each with its reading order: three on a hotspot slice in Deep mode, and two on any
# other slice when the user asked for two readers.
READERS = {"a": "as listed", "b": "reversed", "c": "largest file first"}


def missing_returns(ledger):
    """Slices, slice readers and flows with no notes file yet: what a stopped run starts again.

    A slice has one reviewer, or readers a and b on a hotspot slice in Deep mode (three readers a, b and c
    when reader c was requested). A slice with a reader a or b also needs its pair.
    """
    problems = []
    hot = {r["slice"] for r in ledger["rows"] if r["slice"] != "excluded" and r["note"] == "hot"}
    for name in sorted(set(files_by_slice(ledger["rows"])) | set(ledger["flows"]), key=slice_order):
        if f"{name}-c" in ledger["returned"]:
            readers = "abc"
        elif (ledger["mode"] == "deep" and name in hot) or f"{name}-a" in ledger["returned"] or f"{name}-b" in ledger["returned"]:
            readers = "ab"
        else:
            if name not in ledger["returned"]:
                kind = "flow" if FLOW.match(name) else "slice"
                problems.append(f"NO RETURN    {name}: no notes file; start its {kind} reviewer, which writes notes/{name}.txt")
            continue
        for reader in readers:
            if f"{name}-{reader}" not in ledger["returned"]:
                problems.append(
                    f"NO RETURN    {name}-{reader}: no notes file; start slice {name}'s reader {reader}, "
                    f"reading {READERS[reader]}, which writes notes/{name}-{reader}.txt"
                )
    return problems


# ---------------------------------------------------------------- notes and spot checks


def note_problems(ledger):
    """Every file in scope has a note that says something about it.

    A note on a file outside the scope, such as one a flow followed a call into, is kept but counts for nothing.
    """
    problems = []
    for row in (r for r in ledger["rows"] if r["slice"] != "excluded"):
        entries = ledger["notes"].get(row["path"])
        if not entries:
            problems.append(f"NOT COVERED  {row['slice']} {row['path']}: no FILE note; have it read and noted")
        elif all(len(note) < MIN_NOTE_CHARS for note, _ in entries):
            problems.append(f"THIN NOTE    {row['path']}: say what the file does and what was checked")
    return problems


def spot_problems(ledger):
    """A verifier compared the sampled notes with their files, and each matched."""
    problems = []
    for path in sorted(spot_sample(ledger["commit"], ledger["rows"])):
        result = ledger["spots"].get(path)
        if result is None:
            problems.append(f"NEED SPOT    {path}: have a verifier compare its FILE note with the file, then add SPOT")
        elif result[0] == "wrong":
            problems.append(f"SPOT WRONG   {path}: its note doesn't match the file; review that slice again, then mark the spot accurate")
    return problems


# ---------------------------------------------------------------- findings


def finding_problems(ledger, source):
    """Each finding's shape, quotes, verdict and proof, then any verdict with no finding."""
    problems = []
    # scope.tsv's paths, left-out files included; a finding elsewhere must name a file that exists.
    in_scope = {r["path"] for r in ledger["rows"]}
    for fid in sorted(ledger["finds"]):
        problems += problems_with_finding(ledger, source, fid, in_scope)
    for fid in sorted(set(ledger["verdicts"]) - set(ledger["finds"])):
        problems.append(f"NO FINDING   {fid}: has a verdict but no FIND line")
    return problems


def problems_with_finding(ledger, source, fid, in_scope):
    finds = ledger["finds"]
    find = finds[fid]
    problems = []
    if find["sev"] not in SEVERITIES:
        problems.append(f"BAD SEVERITY {fid}: use one of {', '.join(SEVERITIES)}")
    if find["path"] not in in_scope and source.lines(find["path"]) is None:
        problems.append(f"NO SUCH FILE {fid}: {find['path']}")
    # A duplicate is verified through the finding it duplicates.
    if fid in ledger["dups"]:
        target = ledger["dups"][fid]
        if target not in finds:
            problems.append(f"BAD DUP      {fid}: marked a duplicate of {target}, which doesn't exist")
        elif primary(ledger, fid) == fid:
            problems.append(f"BAD DUP      {fid}: duplicates form a loop")
        return problems
    cites = ledger["cites"].get(fid, [])
    if not cites:
        problems.append(f"NO CITATION  {fid}: add a CITE line with the exact code")
    for path, line, quote, where in cites:
        if error := check_quote(source, path, line, quote):
            problems.append(f"BAD CITE     {fid} {path}:{line}: {error} ({where})")
    verdict = ledger["verdicts"].get(fid)
    if verdict is None:
        problems.append(f"NO VERDICT   {fid}: a verifier must give Confirmed, Likely, Overstated, Understated, Refuted or Unverified")
        return problems
    name, text, _ = verdict
    if name not in VERDICTS:
        problems.append(f"BAD VERDICT  {fid}: {name} isn't one of {', '.join(sorted(VERDICTS))}")
        return problems
    if len(text) < MIN_REASON_CHARS:
        problems.append(f"NO EVIDENCE  {fid}: say what supports {name}")
    if name == "Refuted":
        refutes = ledger["refutes"].get(fid, [])
        if not refutes:
            problems.append(f"NO DISPROOF  {fid}: Refuted needs a REFUTE line quoting the code that disproves it; a judgment that it doesn't matter lowers its severity instead")
        for path, line, quote, where in refutes:
            if error := check_quote(source, path, line, quote):
                problems.append(f"BAD REFUTE   {fid} {path}:{line}: {error} ({where})")
    if name == "Overstated":
        new = ledger["severity"].get(fid)
        if new is None:
            problems.append(f"NO SEVERITY  {fid}: Overstated needs a SEVERITY line with the lower severity")
        elif new[0] in SEVERITIES and find["sev"] in SEVERITIES and SEVERITIES.index(new[0]) <= SEVERITIES.index(find["sev"]):
            problems.append(f"NOT LOWER    {fid}: Overstated must lower the severity, from {find['sev']}")
    if name == "Understated":
        new = ledger["severity"].get(fid)
        if new is None:
            problems.append(f"NO SEVERITY  {fid}: Understated needs a SEVERITY line with the higher severity")
        elif new[0] in SEVERITIES and find["sev"] in SEVERITIES and SEVERITIES.index(new[0]) >= SEVERITIES.index(find["sev"]):
            problems.append(f"NOT HIGHER   {fid}: Understated must raise the severity, from {find['sev']}")
    if name in KEPT and final_severity(ledger, fid) == "bar":
        if name not in ("Confirmed", "Understated") or not ledger["proofs"].get(fid):
            problems.append(f"BAR UNPROVEN {fid}: a release-bar finding needs Confirmed (or Understated) and a PROOF line (a failing test, a command, or quoted library source), or a lower severity")
    return problems


# ---------------------------------------------------------------- scores and decisions


def score_problems(ledger):
    """Scores point at real findings, so every point lost has a reason."""
    problems = []
    for area, score, text, where in ledger["scores"]:
        ids = set(re.findall(ID, text))
        if score > 10:
            problems.append(f"BAD SCORE    {area}: over 10 ({where})")
        if score < 10 and not ids:
            problems.append(f"SCORE REASON {area}: name the finding IDs behind each point lost ({where})")
        for fid in sorted(ids):
            if fid not in ledger["finds"]:
                problems.append(f"SCORE REASON {area}: {fid} isn't a finding ({where})")
            elif refuted(ledger, primary(ledger, fid)):
                problems.append(f"SCORE REASON {area}: {fid} was refuted, so it can't cost points ({where})")
    return problems


def decision_problems(ledger, source):
    """A questioned decision names a file in the repo and the evidence against it."""
    problems = []
    for did, (path, _, text) in ledger["decisions"].items():
        if source.lines(path) is None:
            problems.append(f"BAD DECISION {did}: {path} isn't in the repo")
        if "evidence" not in text.lower():
            problems.append(f"NO EVIDENCE  {did}: a questioned decision says what evidence shows it's wrong or costly")
    return problems


# ---------------------------------------------------------------- lenses, parts and the bar


def lens_problems(ledger):
    """Each returned slice wrote a LENS line for every lens its parts need."""
    problems = []
    for name, needed in sorted(lens_needs(ledger).items(), key=lambda s: slice_order(s[0])):
        if name not in ledger["returned"]:
            continue  # NO RETURN already says to start it
        for lens in sorted(set(needed) - set(ledger["lenses"].get(name, {}))):
            problems.append(f"NO LENS      {name} {lens}: part {needed[lens]} needs it; have a reviewer of {name} check it and write a LENS line")
    return problems


def part_problems(ledger):
    """Every part is reached by a flow or by the system reviewer."""
    return [
        f"UNREACHED PART {pattern}: no flow's FILE lines and no system reviewer's notes touch it ({where}); add a flow through it or have the system reviewer cover it"
        for pattern, _, _, _, where in ledger["parts"]
        if not part_reached(ledger, pattern)
    ]


def part_reached(ledger, pattern):
    """Whether a flow's FILE lines, or the system reviewer's notes, touch a part."""
    for who, paths in ledger["touched"].items():
        if (FLOW.match(who) or who == "SYS") and any(glob_matches(pattern, p) for p in paths):
            return True
    folder = re.split(r"[*?\[]", pattern)[0].rstrip("/")
    if not folder:
        return False
    # The system reviewer may name the part's folder in a LENS line or a finding rather than note its files.
    mention = re.compile(rf"(^|[\s`'\"(]){re.escape(folder)}($|[/\s`'\").,:;])")
    return any(mention.search(text) for text in ledger["lenses"].get("SYS", {}).values()) or any(
        mention.search(f["claim"]) for f in ledger["finds"].values() if owner(f["where"]) == "SYS"
    )


def bar_point_problems(ledger):
    """BARPOINT lines name real findings and bar points, and every finding at the bar names its point."""
    finds = ledger["finds"]
    problems = []
    for fid, (point, _, where) in sorted(ledger["barpoints"].items()):
        if fid not in finds:
            problems.append(f"BAD BARPOINT {fid}: no FIND line has this ID ({where})")
        elif ledger["bars"] and point not in ledger["bars"]:
            problems.append(f"BAD BARPOINT {fid}: {point} isn't one of the BAR lines ({where})")
    if ledger["bars"]:
        for fid in sorted(finds):
            if fid not in ledger["dups"] and not refuted(ledger, fid) and final_severity(ledger, fid) == "bar" and fid not in ledger["barpoints"]:
                problems.append(f"BAR UNNAMED  {fid}: add a BARPOINT line naming the bar point it meets, or have a verifier lower its severity")
    return problems


# ---------------------------------------------------------------- lessons and sweeps


def counts_for_lesson(ledger, fid):
    """A finding counts toward a lesson if it's verified and, after any Overstated, at low or above: nits never do."""
    return ledger["verdicts"].get(fid, ("",))[0] in VERIFIED and final_severity(ledger, fid) != "nit"


def lesson_problems(ledger):
    """LIKE lines name real findings, and each lesson rests on enough verified findings."""
    finds = ledger["finds"]
    problems = []
    for fid, of, where in ledger["likes"]:
        for missing in (f for f in (fid, of) if f not in finds):
            problems.append(f"BAD LIKE     {fid}: {missing} isn't a finding ({where})")
    for lid, lesson in sorted(ledger["lessons"].items()):
        named = {primary(ledger, f) for f in lesson["ids"] if f in finds}
        verified = {f for f in named if counts_for_lesson(ledger, f)}
        if len(verified) < 2 and not any(final_severity(ledger, f) == "bar" for f in verified):
            problems.append(
                f"WEAK LESSON  {lid}: it names {len(verified)} verified finding{'s' if len(verified) != 1 else ''}; "
                "a lesson needs two verified findings at low or above of one pattern, or one at the bar (nits, refuted, unverified and duplicate findings don't count)"
            )
    return problems


def counts_for_sweep(ledger, fid):
    """A finding requires a sweep if it's verified and at medium or above."""
    return ledger["verdicts"].get(fid, ("",))[0] in VERIFIED and final_severity(ledger, fid) in SWEEP_SEVERITIES


def unswept(ledger):
    """Every verified finding at medium or above, other than the sweep's own, says what was searched for more of its cause."""
    swept = {primary(ledger, f) for f in ledger["swept"] if f in ledger["finds"]}
    problems = []
    for fid in sorted(ledger["finds"], key=finding_order):
        # Findings with a P ID (P1-, P2-) come from the sweep agents.
        if re.match(r"P\d*-", fid) or fid in ledger["dups"] or not counts_for_sweep(ledger, fid) or fid in swept:
            continue
        problems.append(f"NOT SWEPT    {fid}: search the repo for more of its cause and add SWEPT {fid}: <what you searched> -> <what it found>")
    for fid, (text, where) in sorted(ledger["swept"].items()):
        if fid not in ledger["finds"]:
            problems.append(f"BAD SWEPT    {fid}: isn't a finding ({where})")
        elif "->" not in text:
            problems.append(f"BAD SWEPT    {fid}: say what was searched, then -> and what it found ({where})")
    return problems


def unlessoned_clusters(ledger):
    """A cluster of two verified findings at low or above, or one at the bar, needs a lesson or a reason for none."""
    problems = []
    lessons = [{primary(ledger, f) for f in lesson["ids"] if f in ledger["finds"]} for lesson in ledger["lessons"].values()]
    excused = {primary(ledger, f) for f in ledger["nolessons"] if f in ledger["finds"]}
    for members in like_clusters(ledger):
        verified = {f for f in members if counts_for_lesson(ledger, f)}
        at_bar = {f for f in verified if final_severity(ledger, f) == "bar"}
        if len(verified) < 2 and not at_bar:
            continue
        covered = any(len(named & verified) >= 2 or named & at_bar for named in lessons)
        if not covered and not verified & excused:
            ids = " ".join(sorted(verified, key=finding_order))
            problems.append(f"NO LESSON    {ids}: LIKE lines say these share one mistake; write a LESSON naming two of them (or the one at the bar), or NOLESSON <id>: why not")
    return problems


def like_clusters(ledger):
    """Findings that LIKE lines say share one mistake, joined transitively, each as its primary finding."""
    group = {}

    def root(fid):
        while group.setdefault(fid, fid) != fid:
            fid = group[fid]
        return fid

    for fid, of, _ in ledger["likes"]:
        if fid in ledger["finds"] and of in ledger["finds"]:
            group[root(primary(ledger, fid))] = root(primary(ledger, of))
    clusters = defaultdict(set)
    for fid in list(group):
        clusters[root(fid)].add(fid)
    return [members for members in clusters.values() if len(members) > 1]
