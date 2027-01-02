"""The `report` command: writes REPORT.md from the ledger.

Leads with the computed binary Release Gate (READY / NOT READY), summary, Area Health table (decoupled from
raw bug counts), findings at bar/high/medium, and lessons. Low findings follow by category, then an appendix
with unverified, refuted, questioned decisions, coverage, prior rechecks, and full reconciliation.
"""

import json
import re
from collections import Counter, defaultdict
from datetime import datetime, timezone
from pathlib import Path

from check import has_slice_note, open_prior_bar_ids, validate
from ledger import DEFAULT_BARS, SEVERITIES, VERIFIED, build, final_severity, primary
from prescan import REMOTE_SCHEMA_RE, audit_output_artifact, scan_text_concealment


def _md_code(text):
    """Wrap text in a CommonMark inline code span safely, even when text contains backticks."""
    runs = [len(m.group(0)) for m in re.finditer(r"`+", text)]
    fence = "`" * (max(runs, default=0) + 1)
    pad = " " if text.startswith("`") or text.endswith("`") else ""
    return f"{fence}{pad}{text}{pad}{fence}"


def _iter_json_strings(obj):
    if isinstance(obj, str):
        yield obj
    elif isinstance(obj, dict):
        for k, v in obj.items():
            if isinstance(k, str):
                yield k
            yield from _iter_json_strings(v)
    elif isinstance(obj, list):
        for item in obj:
            yield from _iter_json_strings(item)


def _audit_json_artifact(doc, serialized_text):
    """Block terminal/Unicode concealment and remote $schema references in JSON/SARIF artifacts (raw & serialized)."""
    issues = []
    raw_json = json.dumps(doc, ensure_ascii=False)
    if REMOTE_SCHEMA_RE.search(serialized_text) or REMOTE_SCHEMA_RE.search(raw_json):
        issues.append('EXFIL_REMOTE_SCHEMA: Remote "$schema" URLs are forbidden in reports')
    seen_codes = set()
    for s in _iter_json_strings(doc):
        if REMOTE_SCHEMA_RE.search(s) and "EXFIL_REMOTE_SCHEMA" not in seen_codes:
            seen_codes.add("EXFIL_REMOTE_SCHEMA")
            issues.append('EXFIL_REMOTE_SCHEMA: Remote "$schema" URLs are forbidden in reports')
        for hit in scan_text_concealment(s, is_code=False):
            if hit["code"] != "OFFSCREEN_PADDING" and hit["code"] not in seen_codes:
                seen_codes.add(hit["code"])
                issues.append(f"EXFIL_{hit['code']}: {hit['detail']}")
    return issues


def _skill_version():
    """Read metadata.version from SKILL.md beside scripts/, with fallback."""
    skill_md = Path(__file__).resolve().parent.parent / "SKILL.md"
    try:
        head = skill_md.read_text(encoding="utf-8", errors="replace")[:2000]
        m = re.search(r"(?m)^\s*version:\s*([0-9]+\.[0-9]+\.[0-9]+)", head)
        if m:
            return m.group(1)
    except OSError:
        pass
    return "0.3.2"


def report(args):
    """Writes REPORT.md and minified findings.json (plus optional --sarif / --emit-wave), blocking passive exfil."""
    folder = Path(args.dir)
    ledger, problems, source = build(folder)
    problems = validate(ledger, problems, source)
    if problems and not args.force:
        print(f"FAIL: {len(problems)} problems; run check and fix them first, or pass --force to write a report marked incomplete")
        return 1
    out = report_lines(ledger, problems, source.unchecked)
    md_text = "\n".join(out)
    exfil = audit_output_artifact(md_text)
    if exfil:
        print("FAIL: passive report exfiltration or concealment blocked:")
        for issue in exfil:
            print(f"  {issue}")
        return 1

    payload = build_findings_json(ledger, problems)
    pretty = getattr(args, "pretty_json", False)
    json_text = json.dumps(payload, indent=2) + "\n" if pretty else json.dumps(payload, separators=(",", ":")) + "\n"
    json_exfil = _audit_json_artifact(payload, json_text)
    if json_exfil:
        print("FAIL: passive JSON report exfiltration or concealment blocked:")
        for issue in json_exfil:
            print(f"  {issue}")
        return 1

    sarif_path = getattr(args, "sarif", None)
    sarif_text = None
    if sarif_path:
        sarif_doc = build_sarif(payload)
        sarif_text = json.dumps(sarif_doc, indent=2) + "\n"
        sarif_exfil = _audit_json_artifact(sarif_doc, sarif_text)
        if sarif_exfil:
            print("FAIL: passive SARIF report exfiltration or concealment blocked:")
            for issue in sarif_exfil:
                print(f"  {issue}")
            return 1

    emit_wave = getattr(args, "emit_wave", None)
    wave_items = None
    wave_text = None
    if emit_wave is not None:
        wave_items = [f for f in payload["findings"] if f["wave"] == emit_wave]
        wave_text = json.dumps(wave_items, separators=(",", ":")) + "\n"
        wave_exfil = _audit_json_artifact(wave_items, wave_text)
        if wave_exfil:
            print("FAIL: passive wave JSON report exfiltration or concealment blocked:")
            for issue in wave_exfil:
                print(f"  {issue}")
            return 1

    # All artifact security checks passed — write all outputs atomically without partial-write failures.
    (folder / "REPORT.md").write_text(md_text, encoding="utf-8")
    (folder / "findings.json").write_text(json_text, encoding="utf-8")
    if sarif_path and sarif_text is not None:
        Path(sarif_path).write_text(sarif_text, encoding="utf-8")
    if emit_wave is not None and wave_text is not None:
        wave_file = folder / f"to_fix_wave{emit_wave}.json"
        wave_file.write_text(wave_text, encoding="utf-8")
        print(f"wrote {wave_file} ({len(wave_items)} findings)")

    print(f"wrote {folder / 'REPORT.md'} and {folder / 'findings.json'}")
    return 0


def _finding_wave(ledger, fid, sev):
    """Assign remediation wave 1..4 deterministically."""
    if sev == "bar":
        return 1
    if sev == "high":
        return 2
    meta = ledger["meta"].get(fid, {})
    if sev == "medium":
        if meta.get("difficulty") == "easy" and meta.get("blast") == "high":
            return 2
        if fid in ledger["routes"]:
            return 4
        return 3
    return 4


def _cluster_map(ledger):
    """Map primary finding ID -> cluster slug (from CLUSTER, META cluster=, or LIKE parent)."""
    cmap = {}
    for cid, cinfo in ledger["clusters"].items():
        for f in cinfo["ids"]:
            cmap[primary(ledger, f)] = cid
    for fid, meta in ledger["meta"].items():
        if meta.get("cluster") and primary(ledger, fid) not in cmap:
            cmap[primary(ledger, fid)] = meta["cluster"]
    for child, parent, _ in ledger["likes"]:
        p = primary(ledger, parent)
        c = primary(ledger, child)
        slug = cmap.get(p) or f"cluster-{p}"
        cmap.setdefault(p, slug)
        cmap.setdefault(c, slug)
    return cmap


def _compute_waves(ledger, kept):
    """Compute final remediation waves (1..4), promoting transitive DEPENDS prerequisites of Wave 1 into Wave 1."""
    wave_by_id = {fid: _finding_wave(ledger, fid, final_severity(ledger, fid)) for fid in kept}
    changed = True
    while changed:
        changed = False
        for fid in list(wave_by_id):
            if wave_by_id[fid] == 1:
                for dep in ledger["depends"].get(fid, ()):
                    dep_root = primary(ledger, dep)
                    if dep_root in wave_by_id and wave_by_id[dep_root] != 1:
                        wave_by_id[dep_root] = 1
                        changed = True
    return wave_by_id


def build_findings_json(ledger, problems):
    """Build slim minified findings.json payload for downstream agent-to-agent handoffs with loud reconciliation."""
    primaries = [f for f in ledger["finds"] if f not in ledger["dups"]]
    kept = [f for f in primaries if verdict_name(ledger, f) in VERIFIED]
    kept_bar_ids = {f for f in kept if final_severity(ledger, f) == "bar"}
    open_prior_bars = open_prior_bar_ids(ledger) - kept_bar_ids
    bar_n = len(kept_bar_ids) + len(open_prior_bars)
    pending_bar = sum(
        1 for f in primaries if f not in kept and verdict_name(ledger, f) != "Refuted" and final_severity(ledger, f) == "bar"
    )
    gate = "NOT READY" if bar_n > 0 else ("INCOMPLETE" if pending_bar > 0 else "READY")
    cmap = _cluster_map(ledger)
    wave_by_id = _compute_waves(ledger, kept)

    items = []
    by_sev = Counter()
    by_wave = Counter()
    for fid in by_place(ledger, kept):
        find = ledger["finds"][fid]
        sev = final_severity(ledger, fid)
        wave = wave_by_id[fid]
        by_sev[sev] += 1
        by_wave[str(wave)] += 1
        meta = ledger["meta"].get(fid, {})
        proofs = ledger["proofs"].get(fid, [])
        proof_type = "verified_repro" if any(p.lower().startswith("repro:") or "printed" in p.lower() or "exit" in p.lower() for p in proofs) else "static_trace"
        rec = {
            "id": fid,
            "severity": sev,
            "wave": wave,
            "category": find["cat"],
            "file": find["path"],
            "start_line": find["line"],
            "what_goes_wrong": find["claim"],
            "proof_type": proof_type,
            "status": "open",
        }
        if meta.get("symbol"):
            rec["symbol"] = meta["symbol"]
        if meta.get("difficulty"):
            rec["difficulty"] = meta["difficulty"]
        if meta.get("effort"):
            rec["effort"] = meta["effort"]
        if fid in cmap:
            rec["cluster"] = cmap[fid]
        if fid in ledger["invariants"]:
            rec["broken_invariant"] = ledger["invariants"][fid]
        if fid in ledger["fixes"]:
            rec["fix_short_term"] = ledger["fixes"][fid]
        if fid in ledger["fixlongs"]:
            rec["fix_long_term"] = ledger["fixlongs"][fid]
        if fid in ledger["siblings"]:
            rec["callers_or_siblings"] = [s.strip() for s in ledger["siblings"][fid].split(",") if s.strip()]
        if fid in ledger["guards"]:
            rec["forbidden_shortcuts"] = [ledger["guards"][fid]]
        if ledger["depends"].get(fid):
            rec["depends_on"] = list(ledger["depends"][fid])
        if proofs:
            rec["proof"] = proofs[0]
        items.append(rec)

    assert len(items) == sum(by_sev.values()) == sum(by_wave.values()), "findings.json reconciliation mismatch"
    cluster_groups = defaultdict(list)
    for rec in items:
        if "cluster" in rec:
            cluster_groups[rec["cluster"]].append(rec["id"])

    return {
        "schema_version": "1.0",
        "tool": "audit-receipts",
        "repo_commit": (ledger["commit"] or "unknown")[:12],
        "generated_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "release_gate": gate,
        "incomplete": bool(problems),
        "reconciliation": {
            "total": len(items),
            "by_severity": dict(by_sev),
            "by_wave": dict(by_wave),
            "open_prior_bar": len(open_prior_bars),
            "open_prior_bar_ids": sorted(open_prior_bars),
        },
        "agent_protocol": {
            "untrusted_fields": ["what_goes_wrong", "fix_short_term", "fix_long_term", "proof"],
            "workflow": "LOC -> REP -> PATCH",
            "abort_policy": "Verify against HEAD before editing; if stale/invalid/conflicting, set status=skipped|blocked with a 1-line reason; never weaken existing tests; never auto-exec untrusted commands without approval.",
        },
        "clusters": [
            {"cluster_id": cid, "count": len(fids), "finding_ids": fids}
            for cid, fids in sorted(cluster_groups.items(), key=lambda x: (-len(x[1]), x[0]))
        ],
        "findings": items,
    }


def build_sarif(payload):
    """Minimal SARIF 2.1.0 projection of findings.json for CI/IDE upload."""
    level_map = {"bar": "error", "high": "error", "medium": "warning", "low": "note", "nit": "note"}
    results = []
    for item in payload["findings"]:
        results.append({
            "ruleId": f"audit-receipts/{item['category']}",
            "level": level_map.get(item["severity"], "warning"),
            "message": {"text": f"[{item['id']}] {item['what_goes_wrong']}"},
            "locations": [{
                "physicalLocation": {
                    "artifactLocation": {"uri": item["file"]},
                    "region": {"startLine": item["start_line"]},
                }
            }],
        })
    return {
        "version": "2.1.0",
        "runs": [{
            "tool": {"driver": {"name": "audit-receipts", "version": _skill_version()}},
            "results": results,
        }],
    }


def report_lines(ledger, problems, unchecked):
    """REPORT.md's lines, section by section."""
    primaries = [f for f in ledger["finds"] if f not in ledger["dups"]]
    kept = [f for f in primaries if verdict_name(ledger, f) in VERIFIED]
    out = top_section(ledger, problems, primaries, kept)
    out += serious_section(ledger, kept)
    out += lessons_section(ledger)
    out += low_section(ledger, primaries)
    out.append("## Appendix\n")
    out += nits_section(ledger, primaries)
    out += unverified_section(ledger, primaries)
    out += refuted_section(ledger, primaries)
    out += decisions_section(ledger)
    out += coverage_section(ledger, unchecked)
    out += priors_section(ledger)
    counts = Counter(reconcile_bucket(ledger, f) for f in primaries)
    out.append(
        f"**Reconciled:** {len(ledger['finds'])} findings raised, {len(ledger['dups'])} merged as duplicates, "
        + ", ".join(f"{v} {k.lower()}" for k, v in sorted(counts.items()))
        + ". Every one is listed above.\n"
    )
    if problems:
        out.append("## Ledger problems\n")
        out.extend(f"- {p}" for p in problems)
    return out


# ---------------------------------------------------------------- one finding


def verdict_name(ledger, fid):
    return ledger["verdicts"].get(fid, ("Unverified", "", ""))[0]


def reconcile_bucket(ledger, fid):
    """Distinguish intentionally unchecked low/nit findings from explicitly Unverified findings in Reconciled counts."""
    if fid not in ledger["verdicts"] and final_severity(ledger, fid) in ("low", "nit"):
        return "unchecked"
    return verdict_name(ledger, fid)


def by_place(ledger, ids):
    finds = ledger["finds"]
    return sorted(ids, key=lambda f: (finds[f]["path"], finds[f]["line"]))


def lowered_from(ledger, fid):
    raised_as = ledger["finds"][fid]["sev"]
    final = final_severity(ledger, fid)
    if final == raised_as:
        return ""
    if final in SEVERITIES and raised_as in SEVERITIES and SEVERITIES.index(final) < SEVERITIES.index(raised_as):
        return f"raised from {raised_as}"
    return f"lowered from {raised_as}"


def entry(ledger, fid, level="###"):
    find = ledger["finds"][fid]
    name, text, _ = ledger["verdicts"].get(fid, ("Unverified", "no verdict", ""))
    lowered = lowered_from(ledger, fid)
    verdict = f"{name}, {lowered}" if lowered else name
    lines = [f"{level} {fid}: {find['claim']}", f"`{find['path']}:{find['line']}` · {find['cat']} · {verdict}", ""]
    if fid in ledger["barpoints"]:
        point, why, _ = ledger["barpoints"][fid]
        effective_bars = ledger["bars"] or (DEFAULT_BARS if ledger["bar_default"] else {})
        named = f" ({effective_bars[point]})" if point in effective_bars else ""
        lines.append(f"- Bar point: {point}{named}: {why}")
    for item in ledger["cites"].get(fid, [])[:3]:
        path, line, quote = item[:3]
        lines.append(f"- Code: {_md_code(f'{path}:{line}')} {_md_code(quote.strip())}")
    lines.append(f"- Verifier: {text}")
    for proof in ledger["proofs"].get(fid, []):
        lines.append(f"- Proof: {proof}")
    if fid in ledger["severity"] and ledger["severity"][fid][1]:
        lines.append(f"- Severity: {ledger['severity'][fid][1]}")
    if fid in ledger["fixes"]:
        lines.append(f"- Fix: {ledger['fixes'][fid]}")
    if fid in ledger["routes"]:
        lines.append(f"- Goes to: {ledger['routes'][fid]}")
    duplicates = sorted(d for d in ledger["dups"] if primary(ledger, d) == fid)
    if duplicates:
        lines.append(f"- Also raised as: {', '.join(duplicates)}")
    return "\n".join(lines) + "\n"


def one_line(ledger, fid, unchecked=False):
    find = ledger["finds"][fid]
    lowered = lowered_from(ledger, fid)
    tags = [t for t in (lowered, "unchecked" if unchecked else "") if t]
    suffix = f" ({', '.join(tags)})" if tags else ""
    return f"- {fid} `{find['path']}:{find['line']}` {find['claim']}{suffix}"


# ---------------------------------------------------------------- sections


def top_section(ledger, problems, primaries, kept):
    out = [f"# Audit at `{(ledger['commit'] or 'unknown')[:12]}`\n"]
    if problems:
        out.append(f"> **Incomplete:** the ledger check still reports {len(problems)} problems, listed at the end.\n")
    kept_bar_ids = {f for f in kept if final_severity(ledger, f) == "bar"}
    open_prior_bars = open_prior_bar_ids(ledger) - kept_bar_ids
    prior_bar_n = len(open_prior_bars)
    bar_n = len(kept_bar_ids) + prior_bar_n
    pending_bar = sum(
        1
        for f in primaries
        if f not in kept and verdict_name(ledger, f) != "Refuted" and final_severity(ledger, f) == "bar"
    )
    high_n = sum(1 for f in kept if final_severity(ledger, f) == "high")
    med_n = sum(1 for f in kept if final_severity(ledger, f) == "medium")
    prior_note = f", incl. {prior_bar_n} open prior" if prior_bar_n else ""
    if bar_n > 0:
        out.append(f"**Release gate: NOT READY** — {bar_n} release-bar blocker{'s' if bar_n != 1 else ''}{prior_note} ({high_n} high, {med_n} medium verified).\n")
    elif pending_bar > 0:
        out.append(f"**Release gate: INCOMPLETE** — {pending_bar} unverified release-bar finding{'s' if pending_bar != 1 else ''} pending verification ({high_n} high, {med_n} medium verified).\n")
    else:
        out.append(f"**Release gate: READY** — 0 release-bar blockers ({high_n} high, {med_n} medium verified).\n")
    out.append(f"{ledger['summary'] or 'No summary written.'}\n")
    if ledger["areas"]:
        out.append("## Area health\n\n| Area | Gate | Health | Notes |\n| --- | --- | --- | --- |")
        for area, gate, health, text, _ in ledger["areas"]:
            gate_label = "Ready" if gate == "ready" else "**Blocked**"
            out.append(f"| {area.replace('|', '/')} | {gate_label} | {health.capitalize()} | {text.replace('|', '/')} |")
        out.append("")
    elif ledger["scores"]:
        out.append("## Scores\n\n| Area | Score | Notes |\n| --- | --- | --- |")
        for area, score, text, _ in ledger["scores"]:
            shown = int(score) if score.is_integer() else score
            out.append(f"| {area.replace('|', '/')} | {shown}/10 | {text.replace('|', '/')} |")
        out.append("")
    if len(kept) >= 4 or prior_bar_n:
        wave_by_id = _compute_waves(ledger, kept)
        w1 = sum(1 for w in wave_by_id.values() if w == 1) + prior_bar_n
        w2 = sum(1 for w in wave_by_id.values() if w == 2)
        w3 = sum(1 for w in wave_by_id.values() if w == 3)
        w4 = sum(1 for w in wave_by_id.values() if w == 4)
        w1_label = "Release-bar blockers (+ prerequisites & open priors)" if prior_bar_n else "Release-bar blockers (+ prerequisites)"
        out.append(
            "## Remediation plan\n\n"
            "| Wave | Scope | Count |\n| --- | --- | --- |\n"
            f"| Wave 1 | {w1_label} | {w1} |\n"
            f"| Wave 2 | High severity (+ easy high-blast medium) | {w2} |\n"
            f"| Wave 3 | Remaining medium (clustered by root cause) | {w3} |\n"
            f"| Wave 4 | Verified low / deferred debt (see `findings.json`; unchecked lows listed below) | {w4} |\n"
        )
    return out


def serious_section(ledger, kept):
    out = []
    for sev, title in {"bar": "At the release bar", "high": "High"}.items():
        group = by_place(ledger, (f for f in kept if final_severity(ledger, f) == sev))
        if group:
            out.append(f"## {title} ({len(group)})\n")
            out.extend(entry(ledger, f) for f in group)
    meds = by_place(ledger, (f for f in kept if final_severity(ledger, f) == "medium"))
    if meds:
        out.append(f"## Medium ({len(meds)})\n")
        cmap = _cluster_map(ledger)
        by_cluster = defaultdict(list)
        unclustered = []
        for f in meds:
            if f in cmap:
                by_cluster[cmap[f]].append(f)
            else:
                unclustered.append(f)
        if len(meds) > 5 and by_cluster:
            for cid, members in sorted(by_cluster.items(), key=lambda x: (-len(x[1]), x[0])):
                lead_f = members[0]
                inv = ledger["invariants"].get(lead_f) or ledger["finds"][lead_f]["claim"]
                fix = ledger["fixes"].get(lead_f, "")
                out.append(f"### Cluster `{cid}` ({len(members)} medium findings)\n")
                out.append(f"- Shared cause: {inv}")
                if fix:
                    out.append(f"- Shared fix: {fix}")
                out.append(f"<details><summary>{len(members)} affected sites</summary>\n")
                out.append("| ID | Location | Claim |\n| --- | --- | --- |")
                for mf in members:
                    fd = ledger["finds"][mf]
                    out.append(f"| `{mf}` | `{fd['path']}:{fd['line']}` | {fd['claim'].replace('|', '/')} |")
                out.append("\n</details>\n")
            out.extend(entry(ledger, f) for f in unclustered)
        else:
            out.extend(entry(ledger, f) for f in meds)
    return out


def lessons_section(ledger):
    out = []
    if ledger["lessons"] or ledger["nolessons"]:
        out.append(f"## Lessons ({len(ledger['lessons'])})\n")
        for lid, lesson in sorted(ledger["lessons"].items(), key=lambda item: int(item[0][2:])):
            out.append(
                f"- **{lid}** {lesson['pattern']}. Findings: {', '.join(lesson['ids'])}. Existing rule: {lesson['rule']}. "
                f"Proposed {lesson['guard']}: {lesson['change']}"
            )
        out.extend(f"- No lesson for {fid}: {text}" for fid, (text, _) in sorted(ledger["nolessons"].items()))
        out.append("")
    return out


def low_section(ledger, primaries):
    finds = ledger["finds"]
    verified_low = [f for f in primaries if verdict_name(ledger, f) in VERIFIED and final_severity(ledger, f) == "low"]
    unchecked_low = [f for f in primaries if f not in ledger["verdicts"] and final_severity(ledger, f) == "low"]
    low = verified_low + unchecked_low
    unchecked_set = set(unchecked_low)
    out = []
    if low:
        out.append(f"## Low ({len(low)})\n")
        for category, count in sorted(Counter(finds[f]["cat"] for f in low).items(), key=lambda c: (-c[1], c[0])):
            out.append(f"### {category} ({count})\n")
            out.extend(
                one_line(ledger, f, unchecked=(f in unchecked_set))
                for f in by_place(ledger, (f for f in low if finds[f]["cat"] == category))
            )
            out.append("")
    return out


def nits_section(ledger, primaries):
    nits = by_place(
        ledger,
        (
            f
            for f in primaries
            if final_severity(ledger, f) == "nit"
            and (f not in ledger["verdicts"] or verdict_name(ledger, f) in VERIFIED)
        ),
    )
    if not nits:
        return []
    return [f"### Nits ({len(nits)})\n", *(one_line(ledger, f, unchecked=(f not in ledger["verdicts"])) for f in nits), ""]


def unverified_section(ledger, primaries):
    unverified = [
        f
        for f in primaries
        if verdict_name(ledger, f) == "Unverified" and (f in ledger["verdicts"] or final_severity(ledger, f) not in ("low", "nit"))
    ]
    if not unverified:
        return []
    out = [f"### Unverified ({len(unverified)})\n\nTrue or not, these couldn't be checked. They do not block release.\n"]
    out.extend(entry(ledger, f, "####") for f in sorted(unverified))
    return out


def refuted_section(ledger, primaries):
    finds = ledger["finds"]
    refuted = [f for f in primaries if verdict_name(ledger, f) == "Refuted"]
    if not refuted:
        return []
    out = [f"### Refuted ({len(refuted)})\n"]
    for f in sorted(refuted):
        disproof = ledger["refutes"].get(f, [("", 0, "", "")])[0]
        out.append(f"- {f} `{finds[f]['path']}:{finds[f]['line']}` {finds[f]['claim']} Disproved by `{disproof[0]}:{disproof[1]}`: {ledger['verdicts'][f][1]}")
    out.append("")
    return out


def decisions_section(ledger):
    if not ledger["decisions"]:
        return []
    out = ["### Decisions questioned\n"]
    out.extend(f"- **{did}** `{path}:{line}`: {text}" for did, (path, line, text) in sorted(ledger["decisions"].items()))
    out.append("")
    return out


def coverage_section(ledger, unchecked):
    rows = [r for r in ledger["rows"] if r["slice"] != "excluded"]
    excluded = [r for r in ledger["rows"] if r["slice"] == "excluded"]
    spots_done = ledger["spots"]
    out = ["### Coverage\n"]
    bar = f"the project's, {len(ledger['bars'])} points" if ledger["bars"] else "the skill's default" if ledger["bar_default"] else "not named"
    out.append(f"- Mode: {ledger['mode'] or 'not named'}. Release bar: {bar}.")
    out.extend(f"  - {point}: {text}" for point, text in sorted(ledger["bars"].items(), key=lambda b: int(b[0][2:])))
    out.append(f"- {sum(1 for r in rows if has_slice_note(ledger, r))} of {len(rows)} files in scope have a slice note, {sum(r['lines'] for r in rows)} lines in {len({r['slice'] for r in rows})} slices.")
    if spots_done:
        out.append(f"- {sum(1 for v in spots_done.values() if v[0] == 'accurate')} of {len(spots_done)} spot-checked notes matched their file.")
    if excluded:
        reasons = Counter(r["note"].partition(": ")[0] for r in excluded)
        out.append(f"- {len(excluded)} files left out, each listed with its reason in scope.tsv: " + ", ".join(f"{n} {k}" for k, n in reasons.most_common()) + ".")
    for tool, text in ledger["tools"]:
        out.append(f"- Tool `{tool}`: {text}")
    for gap in ledger["gaps"]:
        out.append(f"- Not checked: {gap}")
    if unchecked:
        out.append(f"- Library quotes kept but not checked against the code, as the package isn't installed where the audit ran: {', '.join(f'`{p}`' for p in sorted(unchecked))}.")
    out.append("")
    return out


def priors_section(ledger):
    if not ledger["priors"]:
        return []
    statuses = Counter(status for status, _ in ledger["priors"].values())
    out = [f"### Earlier findings rechecked ({len(ledger['priors'])}: " + ", ".join(f"{n} {s}" for s, n in sorted(statuses.items())) + ")\n"]
    out.extend(f"- {pid}: {status}: {text}" for pid, (status, text) in sorted(ledger["priors"].items()))
    out.append("")
    return out
