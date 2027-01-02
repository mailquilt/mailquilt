"""The `check` command: lists every problem with the ledger, and fails until there are none.

`report` runs the same checks first.
"""

import json
import re
from collections import Counter, defaultdict
from pathlib import Path

from ledger import (
    AREA_GATES,
    AREA_HEALTH,
    DEFAULT_BARS,
    FINDING_ID_SHAPE,
    FLOW,
    ID,
    KEPT,
    SEVERITIES,
    SWEEP_SEVERITIES,
    VERDICTS,
    VERIFIED,
    VERIFY_REQUIRED_SEVERITIES,
    build,
    files_by_slice,
    final_severity,
    owner,
    primary,
    refuted,
    unverified,
)
from prescan import is_bare_callee_refute, is_comment_or_type_only_refute
from quotes import check_quote
from shared import finding_order, slice_order
from verifiers import spot_sample

MIN_NOTE_CHARS = 20
MIN_REASON_CHARS = 12


def check(args):
    """Prints every problem with the ledger, then PASS or FAIL with counts. Returns 1 on any problem."""
    folder = Path(args.dir)
    ledger, problems, source = build(folder)
    pre_verify = getattr(args, "pre_verify", False)
    problems = validate_pre_verify(ledger, problems, source) if pre_verify else validate(ledger, problems, source)
    for row in problems:
        print(row)
    for place in sorted(source.unchecked):
        print(f"UNCHECKED    {place}: library quote kept but not checked, as the package isn't installed here; the report says so")
    finds = ledger["finds"]
    verdicts = Counter(ledger["verdicts"][f][0] for f in finds if f in ledger["verdicts"] and f not in ledger["dups"])
    files = sum(1 for r in ledger["rows"] if r["slice"] != "excluded")
    noted = sum(1 for r in ledger["rows"] if r["slice"] != "excluded" and has_slice_note(ledger, r))
    label = "PRE-VERIFY " if pre_verify else ""
    print(
        f"{label}{'FAIL' if problems else 'PASS'}: {noted}/{files} files noted, {len(finds)} findings "
        f"({len(ledger['dups'])} duplicates; " + ", ".join(f"{v} {k}" for k, v in sorted(verdicts.items())) + f"), {len(problems)} problems"
    )
    return 1 if problems else 0


def validate_pre_verify(ledger, problems, source):
    """Structural checks to run after Step 4 (before verification): returns, file coverage, syntax, duplicates, citations."""
    in_scope = {r["path"] for r in ledger["rows"]}
    pre = list(problems) + note_problems(ledger)
    for fid in sorted(ledger["finds"]):
        pre += problems_with_finding(ledger, source, fid, in_scope, pre_verify=True)
    return missing_returns(ledger) + pre


def validate(ledger, problems, source):
    """Every problem with the ledger, in the order check prints them."""
    mode = ledger["mode"] or "standard"
    full = mode != "quick"
    problems = problems + note_problems(ledger)
    if mode in ("standard", "deep"):
        problems += spot_problems(ledger)
    problems += finding_problems(ledger, source)
    problems += cluster_and_depends_problems(ledger)
    problems += area_and_score_problems(ledger) + decision_problems(ledger, source)
    problems += prior_problems(ledger, source)
    problems += prescan_problems(ledger)
    problems += tool_problems(ledger)
    if not ledger["summary"]:
        problems.append("NO SUMMARY   add a SUMMARY line: the overall verdict in one sentence")
    if not ledger["areas"] and not ledger["scores"]:
        problems.append("NO AREAS     add AREA lines for each package or subsystem: AREA <name> <ready|blocked> <strong|solid|debt|risky>: <why>")
    if ledger["mode"] is None:
        problems.append("NO MODE      add a MODE line to lead.txt: MODE gate, MODE quick, MODE standard or MODE deep")
    if full and not ledger["bars"] and not ledger["bar_default"]:
        problems.append("NO BAR       copy the project's release bar into lead.txt as BAR B-1, B-2 ... lines, or write BAR default to use the skill's own bar")
    problems += bar_point_problems(ledger)
    problems += lesson_problems(ledger)
    if mode in ("standard", "deep"):
        problems += unswept(ledger, mode)
        problems += unlessoned_clusters(ledger)
    return missing_returns(ledger) + problems


READERS = {"a": "as listed", "b": "reversed", "c": "largest file first"}


def missing_returns(ledger):
    """Slices, slice readers, flows, and (in Deep mode) SYS with no notes file yet."""
    problems = []
    mode = ledger["mode"] or "standard"
    hot = {r["slice"] for r in ledger["rows"] if r["slice"] != "excluded" and r["note"] == "hot"}
    slice_names = set(files_by_slice(ledger["rows"]))
    expected = set(slice_names)
    if mode != "quick":
        expected |= set(ledger["flows"])
        if len(slice_names) >= 2 and not ledger["flows"]:
            problems.append("NO FLOWS     add 2 to 6 `- F1. <question>` trust-boundary flows to map.md")
    for name in sorted(expected, key=slice_order):
        if f"{name}-c" in ledger["returned"]:
            readers = "abc"
        elif (mode == "deep" and name in hot) or f"{name}-a" in ledger["returned"] or f"{name}-b" in ledger["returned"]:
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
    if mode == "deep" and "SYS" not in ledger["returned"]:
        problems.append("NO RETURN    SYS: Deep mode requires a system reviewer, which writes notes/SYS.txt")
    return problems


# ---------------------------------------------------------------- notes and spot checks


def has_slice_note(ledger, row):
    """True when the file's OWN slice reviewer (not merely a narrow flow reviewer) wrote a FILE note for it."""
    entries = ledger["notes"].get(row["path"], [])
    return any(owner(where) == row["slice"] for _, where in entries)


def note_problems(ledger):
    """Every file in scope has a FILE note from its own slice reviewer."""
    problems = []
    for row in (r for r in ledger["rows"] if r["slice"] != "excluded"):
        entries = [(note, where) for note, where in ledger["notes"].get(row["path"], []) if owner(where) == row["slice"]]
        if not entries:
            problems.append(f"NOT COVERED  {row['slice']} {row['path']}: no FILE note from slice {row['slice']}; have it read and noted")
        elif all(len(note) < MIN_NOTE_CHARS for note, _ in entries):
            problems.append(f"THIN NOTE    {row['path']}: say what the file does and what was checked")
    return problems


def spot_problems(ledger):
    """A verifier compared the sampled notes with their files, and each matched."""
    solo = any(g.lower().startswith("solo-mode:") for g in ledger.get("lead_gaps", ()))
    problems = []
    for path, result in sorted(ledger["spots"].items()):
        if result[0] == "wrong":
            problems.append(f"SPOT WRONG   {path}: its note doesn't match the file; review that slice again, then mark the spot accurate")
    if solo:
        return problems
    for path in sorted(spot_sample(ledger["commit"], ledger["rows"])):
        result = ledger["spots"].get(path)
        if result is None:
            problems.append(f"NEED SPOT    {path}: have a verifier compare its FILE note with the file, then add SPOT")
    return problems


# ---------------------------------------------------------------- findings


def finding_problems(ledger, source):
    """Each finding's shape, quotes, verdict and proof, then any verdict with no finding."""
    problems = []
    in_scope = {r["path"] for r in ledger["rows"]}
    for fid, first_w, second_w in ledger.get("dup_verdicts", ()):
        problems.append(f"DUP VERDICT  {fid}: multiple verify files gave verdicts ({first_w} and {second_w}); use verify/recheck-N.txt to supersede")
    for fid in sorted(ledger["finds"]):
        problems += problems_with_finding(ledger, source, fid, in_scope)
    for fid in sorted(set(ledger["verdicts"]) - set(ledger["finds"])):
        problems.append(f"NO FINDING   {fid}: has a verdict but no FIND line")
    return problems


def problems_with_finding(ledger, source, fid, in_scope, pre_verify=False):
    finds = ledger["finds"]
    find = finds[fid]
    problems = []
    if find["sev"] not in SEVERITIES:
        problems.append(f"BAD SEVERITY {fid}: use one of {', '.join(SEVERITIES)}")
    if find["path"] not in in_scope and source.lines(find["path"]) is None:
        problems.append(f"NO SUCH FILE {fid}: {find['path']}")
    if fid in ledger["dups"]:
        target = ledger["dups"][fid]
        if target not in finds:
            problems.append(f"BAD DUP      {fid}: marked a duplicate of {target}, which doesn't exist")
        elif primary(ledger, fid) == fid:
            problems.append(f"BAD DUP      {fid}: duplicates form a loop")
        else:
            root_id = primary(ledger, fid)
            if refuted(ledger, root_id):
                problems.append(f"BAD DUP      {fid}: cannot mark duplicate of Refuted finding {root_id}; verify {fid} on its own")
            elif find["sev"] in VERIFY_REQUIRED_SEVERITIES and root_id in finds:
                # Compare pre-verification severities so legitimate verifier Overstated downgrades on root_id don't trip BAD DUP.
                root_sev = finds[root_id]["sev"]
                if root_sev in SEVERITIES and SEVERITIES.index(root_sev) > SEVERITIES.index(find["sev"]):
                    problems.append(f"BAD DUP      {fid}: {find['sev']} finding cannot be merged into lower-severity {root_id} ({root_sev})")
        return problems
    cites = ledger["cites"].get(fid, [])
    if not cites:
        problems.append(f"NO CITATION  {fid}: add a CITE line with the exact code")
    for item in cites:
        path, line, quote, where = item[:4]
        end = item[4] if len(item) > 4 else None
        is_lib = item[5] if len(item) > 5 else None
        if error := check_quote(source, path, line, quote, end_line=end, is_lib=is_lib, allow_unchecked=True):
            problems.append(f"BAD CITE     {fid} {path}:{line}: {error} ({where})")
    if pre_verify:
        return problems
    verdict = ledger["verdicts"].get(fid)
    if verdict is None:
        if find["sev"] in VERIFY_REQUIRED_SEVERITIES or final_severity(ledger, fid) in VERIFY_REQUIRED_SEVERITIES:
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
        for item in refutes:
            path, line, quote, where = item[:4]
            end = item[4] if len(item) > 4 else None
            is_lib = item[5] if len(item) > 5 else None
            if error := check_quote(source, path, line, quote, end_line=end, is_lib=is_lib, allow_unchecked=False):
                problems.append(f"BAD REFUTE   {fid} {path}:{line}: {error} ({where})")
            elif is_comment_or_type_only_refute(quote, path):
                problems.append(
                    f"BAD REFUTE   {fid} {path}:{line}: comment, docstring, or type-only declaration cannot disprove a bug (Anti-ALIBI); quote executable code or mark Unverified ({where})"
                )
        if refutes and all(is_bare_callee_refute(item[2], item[0]) for item in refutes):
            fn = is_bare_callee_refute(refutes[0][2], refutes[0][0])
            problems.append(
                f"BAD REFUTE   {fid}: bare call to {fn}() cannot refute without quoting its implementation body (Read-Before-Refute); add a second REFUTE inside {fn}() or mark Unverified"
            )
    if fid in ledger["severity"]:
        new = ledger["severity"][fid]
        if new[0] not in SEVERITIES:
            problems.append(f"BAD SEVERITY {fid}: SEVERITY '{new[0]}' must be one of {', '.join(SEVERITIES)}")
        elif name not in ("Overstated", "Understated"):
            problems.append(
                f"BAD SEVERITY {fid}: SEVERITY line is only allowed with Overstated or Understated verdicts (got {name}); remove SEVERITY or change VERDICT"
            )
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
    if name in VERIFIED and final_severity(ledger, fid) == "bar":
        proofs = ledger["proofs"].get(fid, [])
        has_real_proof = any(len(p.strip()) >= MIN_REASON_CHARS and p.strip().rstrip(".").lower() not in VAGUE_RECEIPTS for p in proofs)
        if name not in ("Confirmed", "Understated") or not has_real_proof:
            problems.append(f"BAR UNPROVEN {fid}: a release-bar finding needs Confirmed (or Understated) and a substantive PROOF line (a failing test, a command, or quoted library source), or a lower severity")
    return problems


# ---------------------------------------------------------------- area health, scores, decisions, priors


def open_prior_bar_ids(ledger):
    """Earlier release-bar findings from prior.tsv whose PRIOR status is still or partly."""
    return {
        fid
        for fid, sev in ledger.get("prior_ids", ())
        if sev == "bar" and ledger["priors"].get(fid, ("",))[0] in ("still", "partly")
    }


def verified_bar_ids(ledger):
    """Primary finding IDs verified at severity `bar`, plus any still/partly release-bar PRIOR findings."""
    current = {
        fid
        for fid in ledger["finds"]
        if fid not in ledger["dups"]
        and ledger["verdicts"].get(fid, ("",))[0] in VERIFIED
        and final_severity(ledger, fid) == "bar"
    }
    return current | open_prior_bar_ids(ledger)


def _cited_finding_ids(ledger, text):
    """Finding IDs cited in free-form AREA/SCORE text, ignoring bar/lesson/decision IDs (B-1, L-1, D-1) and tokens like UTF-8."""
    prior_set = {fid for fid, _ in ledger.get("prior_ids", ())}
    return {
        tok
        for tok in re.findall(ID, text)
        if tok in ledger["finds"] or tok in prior_set or FINDING_ID_SHAPE.fullmatch(tok)
    }


def area_and_score_problems(ledger):
    """Checks AREA lines (binary gate + architectural health) and legacy SCORE lines."""
    problems = []
    bar_ids = verified_bar_ids(ledger)
    open_prior_bars = open_prior_bar_ids(ledger)
    prior_map = dict(ledger.get("prior_ids", ()))
    seen_areas = set()
    any_blocked = False
    all_cited_bars = set()
    for area, gate, health, text, where in ledger["areas"]:
        key = area.lower()
        if key in seen_areas:
            problems.append(f"DUP AREA     {area}: listed more than once ({where})")
        seen_areas.add(key)
        if gate not in AREA_GATES:
            problems.append(f"BAD AREA     {area}: gate '{gate}' must be ready or blocked ({where})")
        if health not in AREA_HEALTH:
            problems.append(f"BAD AREA     {area}: health '{health}' must be strong, solid, debt or risky ({where})")
        ids = _cited_finding_ids(ledger, text)
        cited_bars = set()
        for fid in sorted(ids):
            if fid in open_prior_bars:
                cited_bars.add(fid)
            elif fid in prior_map and fid not in ledger["finds"]:
                if ledger["priors"].get(fid, ("",))[0] == "fixed":
                    problems.append(f"AREA REASON  {area}: prior {fid} is marked fixed ({where})")
            elif fid not in ledger["finds"]:
                problems.append(f"AREA REASON  {area}: {fid} isn't a finding ({where})")
            else:
                root_id = primary(ledger, fid)
                if root_id not in ledger["finds"]:
                    problems.append(f"AREA REASON  {area}: {fid} points to missing finding {root_id} ({where})")
                elif refuted(ledger, root_id):
                    problems.append(f"AREA REASON  {area}: {fid} was refuted ({where})")
                elif unverified(ledger, root_id):
                    problems.append(f"AREA REASON  {area}: {fid} is unverified, so it cannot determine gate or health ({where})")
                elif final_severity(ledger, root_id) == "nit":
                    problems.append(f"AREA REASON  {area}: {fid} is a nit, so it cannot determine gate or health ({where})")
                elif root_id in bar_ids:
                    cited_bars.add(root_id)
        if gate == "blocked":
            any_blocked = True
            all_cited_bars |= cited_bars
            if not cited_bars:
                problems.append(f"AREA REASON  {area}: marked blocked without naming a verified release-bar finding ({where})")
        elif gate == "ready" and cited_bars:
            problems.append(f"AREA REASON  {area}: marked ready while citing verified release-bar finding(s) {' '.join(sorted(cited_bars))} ({where})")
    if ledger["areas"] and bar_ids:
        if not any_blocked:
            problems.append(f"AREA GATE    verified release-bar finding(s) exist ({' '.join(sorted(bar_ids))}), so at least one AREA must be marked blocked")
        elif bar_ids - all_cited_bars:
            missing_bars = " ".join(sorted(bar_ids - all_cited_bars))
            problems.append(f"AREA GATE    verified release-bar finding(s) not cited in any blocked AREA: {missing_bars}")

    seen_scores = set()
    score_cited_bars = set()
    for area, score, text, where in ledger["scores"]:
        key = area.lower()
        if key in seen_scores:
            problems.append(f"DUP SCORE    {area}: listed more than once ({where})")
        seen_scores.add(key)
        ids = _cited_finding_ids(ledger, text)
        if score > 10:
            problems.append(f"BAD SCORE    {area}: over 10 ({where})")
        if score < 10 and not ids:
            problems.append(f"SCORE REASON {area}: name the finding IDs behind each point lost ({where})")
        non_nit = 0
        for fid in sorted(ids):
            if fid in open_prior_bars:
                non_nit += 1
                if score < 10:
                    score_cited_bars.add(fid)
            elif fid not in ledger["finds"]:
                problems.append(f"SCORE REASON {area}: {fid} isn't a finding ({where})")
            else:
                root_id = primary(ledger, fid)
                if root_id not in ledger["finds"]:
                    problems.append(f"SCORE REASON {area}: {fid} points to missing finding {root_id} ({where})")
                elif refuted(ledger, root_id):
                    problems.append(f"SCORE REASON {area}: {fid} was refuted, so it can't cost points ({where})")
                elif unverified(ledger, root_id):
                    problems.append(f"SCORE REASON {area}: {fid} is unverified, so it can't cost points ({where})")
                elif final_severity(ledger, root_id) == "nit":
                    problems.append(f"SCORE REASON {area}: {fid} is a nit, so it can't cost points ({where})")
                else:
                    non_nit += 1
                    if score < 10 and root_id in bar_ids:
                        score_cited_bars.add(root_id)
        if score < 10 and ids and non_nit == 0 and not any(p.startswith(f"SCORE REASON {area}:") for p in problems):
            problems.append(f"SCORE REASON {area}: no valid verified finding justifies points lost ({where})")
    if ledger["scores"] and not ledger["areas"] and bar_ids and (bar_ids - score_cited_bars):
        missing_bars = " ".join(sorted(bar_ids - score_cited_bars))
        problems.append(f"SCORE GATE   verified release-bar finding(s) exist ({missing_bars}) but are not cited in any SCORE < 10")
    return problems


def cluster_and_depends_problems(ledger):
    """Validate CLUSTER hard vetoes (verified-only, matching CAUSE mech/guard/fix) and DEPENDS acyclicity."""
    problems = []
    finds = ledger["finds"]
    causes = ledger["causes"]
    for cid, cinfo in sorted(ledger["clusters"].items()):
        members = cinfo["ids"]
        roots = []
        for fid in members:
            if fid not in finds:
                problems.append(f"BAD CLUSTER  {cid}: {fid} isn't a finding ({cinfo['where']})")
                continue
            root_id = primary(ledger, fid)
            if root_id not in finds:
                problems.append(f"BAD CLUSTER  {cid}: {fid} points to missing finding {root_id} ({cinfo['where']})")
            elif refuted(ledger, root_id):
                problems.append(f"BAD CLUSTER  {cid}: cannot cluster refuted finding {fid} ({cinfo['where']})")
            elif unverified(ledger, root_id):
                problems.append(f"BAD CLUSTER  {cid}: cannot cluster unverified finding {fid} ({cinfo['where']})")
            else:
                roots.append(root_id)
        with_cause = [causes[r] for r in roots if r in causes]
        if len(with_cause) >= 2:
            for field in ("mech", "guard", "fix"):
                vals = {c[field] for c in with_cause if c.get(field)}
                if len(vals) > 1:
                    problems.append(
                        f"BAD CLUSTER  {cid}: hard veto — members disagree on CAUSE {field} ({', '.join(sorted(vals))}); split into separate clusters ({cinfo['where']})"
                    )
    # Check DEPENDS for missing IDs and self-loops; normalize graph through primary()
    norm_deps = defaultdict(set)
    for fid, deps in sorted(ledger["depends"].items()):
        if fid not in finds:
            problems.append(f"BAD DEPENDS  {fid}: isn't a finding")
            continue
        src_root = primary(ledger, fid)
        for dep in deps:
            if dep not in finds:
                problems.append(f"BAD DEPENDS  {fid}: dependency {dep} isn't a finding")
                continue
            dep_root = primary(ledger, dep)
            if dep == fid or dep_root == src_root:
                problems.append(f"BAD DEPENDS  {fid}: cannot depend on itself")
            elif dep_root in finds:
                norm_deps[src_root].add(dep_root)
    # Cycle detection over normalized DEPENDS (always cleans up visiting state)
    visiting, visited = set(), set()

    def dfs(node):
        visiting.add(node)
        for nxt in sorted(norm_deps.get(node, ())):
            if nxt in visiting:
                problems.append(f"BAD DEPENDS  {node}: dependency cycle involving {nxt}")
                continue
            if nxt in finds and nxt not in visited:
                dfs(nxt)
        visiting.discard(node)
        visited.add(node)

    for fid in sorted(norm_deps):
        if fid in finds and fid not in visited:
            dfs(fid)
    return problems


VAGUE_RECEIPTS = frozenset({
    "ok", "done", "fixed", "looks good", "looks fixed", "appears resolved",
    "seems fixed", "resolved", "probably fixed", "verified", "lgtm", "checked", "yes", "pass",
})


def prior_problems(ledger, source=None):
    """In a follow-up audit (`prior.tsv` present), every earlier finding must have a PRIOR line; validate structured fields when present."""
    problems = []
    for fid, sev in ledger["prior_ids"]:
        if fid not in ledger["priors"]:
            problems.append(f"NO PRIOR     {fid} ({sev}): listed in prior.tsv with no PRIOR {fid}: <fixed|partly|still>: <evidence> line in lead.txt")
    for fid, (status, text) in sorted(ledger["priors"].items()):
        m_rec = re.search(r"\breceipt=([^;]+)", text)
        if m_rec:
            rec_val = m_rec.group(1).strip()
            if rec_val.lower() in VAGUE_RECEIPTS:
                problems.append(f"BAD PRIOR    {fid}: receipt='{rec_val}' is vague; name the exact command/test or changed file:line")
            elif source is not None:
                m_rfile = re.match(r"([^\s:;]+):(\d+)(?:-\d+)?(?:\s|$)", rec_val)
                if m_rfile:
                    rpath, rnum = m_rfile.group(1), int(m_rfile.group(2))
                    rlines = source.lines(rpath)
                    if rlines is None or rnum < 1 or rnum > len(rlines):
                        problems.append(f"BAD PRIOR    {fid}: receipt={rpath}:{rnum} does not exist or is out of range")
        elif text.strip().rstrip(".").lower() in VAGUE_RECEIPTS:
            problems.append(f"BAD PRIOR    {fid}: '{text.strip()}' is vague; cite changed file:line or verification command")
        m_live = re.search(r"\blive=([^:\s;]+):(\d+)", text)
        if status == "still" and m_live and source is not None:
            lpath, lnum = m_live.group(1), int(m_live.group(2))
            lines = source.lines(lpath)
            if lines is None or lnum < 1 or lnum > len(lines):
                problems.append(f"BAD PRIOR    {fid}: live={lpath}:{lnum} is out of range for post-fix file")
    return problems


def prescan_problems(ledger):
    """Require CRITICAL prescan.json hazards (SYMLINK_ESCAPE, UNICODE_TAGS, ANSI_OSC52, etc.) to be acknowledged."""
    folder = ledger.get("folder")
    if not folder:
        return []
    pfile = Path(folder) / "prescan.json"
    if not pfile.is_file():
        return []
    try:
        data = json.loads(pfile.read_text(encoding="utf-8", errors="replace"))
    except (OSError, ValueError):
        return ["PRESCAN BAD  prescan.json could not be parsed; re-run audit.py scope"]
    if not isinstance(data, dict):
        return ["PRESCAN BAD  prescan.json must be a JSON object; re-run audit.py scope"]
    crits = []
    for group in ("git_hazards", "fs_hazards", "concealment"):
        items = data.get(group, ())
        if not isinstance(items, list):
            return [f"PRESCAN BAD  prescan.json field '{group}' is malformed; re-run audit.py scope"]
        for item in items:
            if isinstance(item, dict) and item.get("severity") == "CRITICAL":
                crits.append(item)
    if not crits:
        return []
    ack_prescan = any(name.lower() == "prescan" for name, _ in ledger["tools"]) or any("prescan" in g.lower() for g in ledger.get("lead_gaps", ()))
    if ack_prescan:
        return []
    cited_paths = {
        f["path"]
        for fid, f in ledger["finds"].items()
        if fid not in ledger["dups"] and not refuted(ledger, fid)
    }
    unack = [c for c in crits if not (c.get("path") and c.get("path") in cited_paths)]
    if not unack:
        return []
    summary = ", ".join(f"{c.get('code', 'CRIT')}@{c.get('path') or c.get('key') or '?'}" for c in unack[:4])
    return [f"PRESCAN CRIT {summary}: prescan.json recorded CRITICAL hazard(s); raise a FIND or acknowledge in lead.txt with TOOL prescan: / GAP:"]


TOOL_FAIL_RE = re.compile(
    r"(?<![-\w])(?:FAILED|FAIL:|exit(?:ed)?\s+(?:code\s+)?[1-9]\d*|nonzero\s+exit)(?![-\w])",
    re.IGNORECASE,
)
TOOL_ZERO_FAIL_RE = re.compile(r"\b(?:0\s+(?:\w+\s+)?failed|failed\s*[:=]\s*0)\b", re.IGNORECASE)


def tool_problems(ledger):
    """Flag failed project TOOL runs unless a non-refuted T- finding, matching blocked AREA, or GAP accounts for it."""
    if not ledger["tools"]:
        return []
    has_t_finding = any(
        fid.startswith("T-") and fid not in ledger["dups"] and not refuted(ledger, fid)
        for fid in ledger["finds"]
    )
    problems = []
    for name, text in ledger["tools"]:
        result_side = text.rsplit("->", 1)[1] if "->" in text else text
        cleaned = TOOL_ZERO_FAIL_RE.sub("", result_side)
        if TOOL_FAIL_RE.search(cleaned):
            low = name.lower()
            noted_gap = any(low in g.lower() for g in ledger.get("lead_gaps", ()))
            noted_blocked_area = any(
                gate == "blocked" and (low in area.lower() or low in atext.lower() or "T-" in atext)
                for area, gate, _, atext, _ in ledger["areas"]
            )
            if not (noted_gap or has_t_finding or noted_blocked_area):
                problems.append(
                    f"TOOL FAILED  {name}: TOOL line reports a failing check ('{text[:60]}'), yet no T- finding, matching blocked AREA, or GAP accounts for it"
                )
    return problems


def decision_problems(ledger, source):
    problems = []
    for did, (path, _, text) in ledger["decisions"].items():
        if source.lines(path) is None:
            problems.append(f"BAD DECISION {did}: {path} isn't in the repo")
        if "evidence" not in text.lower():
            problems.append(f"NO EVIDENCE  {did}: a questioned decision says what evidence shows it's wrong or costly")
    return problems


# ---------------------------------------------------------------- the bar, lessons and sweeps


def bar_point_problems(ledger):
    finds = ledger["finds"]
    problems = []
    effective_bars = ledger["bars"] or (DEFAULT_BARS if ledger["bar_default"] else {})
    for fid, (point, _, where) in sorted(ledger["barpoints"].items()):
        if fid not in finds:
            problems.append(f"BAD BARPOINT {fid}: no FIND line has this ID ({where})")
        elif effective_bars and point not in effective_bars:
            problems.append(f"BAD BARPOINT {fid}: {point} isn't one of the BAR lines ({where})")
    if effective_bars:
        for fid in sorted(finds):
            if fid not in ledger["dups"] and not refuted(ledger, fid) and final_severity(ledger, fid) == "bar" and fid not in ledger["barpoints"]:
                problems.append(f"BAR UNNAMED  {fid}: add a BARPOINT line naming the bar point it meets, or have a verifier lower its severity")
    return problems


def counts_for_lesson(ledger, fid):
    return ledger["verdicts"].get(fid, ("",))[0] in VERIFIED and final_severity(ledger, fid) != "nit"


def lesson_problems(ledger):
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


def counts_for_sweep(ledger, fid, mode="standard"):
    if mode in ("quick", "gate"):
        return False
    return ledger["verdicts"].get(fid, ("",))[0] in VERIFIED and final_severity(ledger, fid) in SWEEP_SEVERITIES


def unswept(ledger, mode="standard"):
    swept = {primary(ledger, f) for f in ledger["swept"] if f in ledger["finds"]}
    problems = []
    for fid in sorted(ledger["finds"], key=finding_order):
        if re.match(r"P\d*-", fid) or fid in ledger["dups"] or not counts_for_sweep(ledger, fid, mode) or fid in swept:
            continue
        problems.append(f"NOT SWEPT    {fid}: search the repo for more of its cause and add SWEPT {fid}: <what you searched> -> <what it found>")
    for fid, (text, where) in sorted(ledger["swept"].items()):
        if fid not in ledger["finds"]:
            problems.append(f"BAD SWEPT    {fid}: isn't a finding ({where})")
        elif "->" not in text:
            problems.append(f"BAD SWEPT    {fid}: say what was searched, then -> and what it found ({where})")
    return problems


def unlessoned_clusters(ledger):
    problems = []
    lessons = [{primary(ledger, f) for f in lesson["ids"] if f in ledger["finds"]} for lesson in ledger["lessons"].values()]
    excused = {primary(ledger, f) for f in ledger["nolessons"] if f in ledger["finds"]}
    clusters = list(like_clusters(ledger))
    for cinfo in ledger["clusters"].values():
        members = {primary(ledger, f) for f in cinfo["ids"] if f in ledger["finds"]}
        if len(members) > 1:
            clusters.append(members)
    seen_sets = set()
    for members in clusters:
        key = frozenset(members)
        if key in seen_sets:
            continue
        seen_sets.add(key)
        verified = {f for f in members if counts_for_lesson(ledger, f)}
        at_bar = {f for f in verified if final_severity(ledger, f) == "bar"}
        if len(verified) < 2 and not at_bar:
            continue
        covered = any(len(named & verified) >= 2 or named & at_bar for named in lessons)
        if not covered and not verified & excused:
            ids = " ".join(sorted(verified, key=finding_order))
            problems.append(f"NO LESSON    {ids}: LIKE/CLUSTER lines say these share one mistake; write a LESSON naming two of them (or the one at the bar), or NOLESSON <id>: why not")
    return problems


def like_clusters(ledger):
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
