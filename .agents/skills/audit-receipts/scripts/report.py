"""The `report` command: writes REPORT.md from the ledger.

Leads with the computed binary Release Gate (READY / NOT READY), summary, Area Health table (decoupled from
raw bug counts), findings at bar/high/medium, and lessons. Low findings follow by category, then an appendix
with unverified, refuted, questioned decisions, coverage, prior rechecks, and full reconciliation.
"""

from collections import Counter
from pathlib import Path

from check import has_slice_note, validate
from ledger import SEVERITIES, VERIFIED, build, final_severity, primary


def report(args):
    """Writes REPORT.md, unless the ledger check fails and --force wasn't given."""
    folder = Path(args.dir)
    ledger, problems, source = build(folder)
    problems = validate(ledger, problems, source)
    if problems and not args.force:
        print(f"FAIL: {len(problems)} problems; run check and fix them first, or pass --force to write a report marked incomplete")
        return 1
    out = report_lines(ledger, problems, source.unchecked)
    (folder / "REPORT.md").write_text("\n".join(out), encoding="utf-8")
    print(f"wrote {folder / 'REPORT.md'}")
    return 0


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
        named = f" ({ledger['bars'][point]})" if point in ledger["bars"] else ""
        lines.append(f"- Bar point: {point}{named}: {why}")
    for item in ledger["cites"].get(fid, [])[:3]:
        path, line, quote = item[:3]
        lines.append(f"- Code: `{path}:{line}` `{quote.strip()}`")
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
    bar_n = sum(1 for f in kept if final_severity(ledger, f) == "bar")
    pending_bar = sum(
        1
        for f in primaries
        if f not in kept and verdict_name(ledger, f) != "Refuted" and final_severity(ledger, f) == "bar"
    )
    high_n = sum(1 for f in kept if final_severity(ledger, f) == "high")
    med_n = sum(1 for f in kept if final_severity(ledger, f) == "medium")
    if bar_n > 0:
        out.append(f"**Release gate: NOT READY** — {bar_n} release-bar blocker{'s' if bar_n != 1 else ''} ({high_n} high, {med_n} medium verified).\n")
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
    return out


def serious_section(ledger, kept):
    out = []
    for sev, title in {"bar": "At the release bar", "high": "High", "medium": "Medium"}.items():
        group = by_place(ledger, (f for f in kept if final_severity(ledger, f) == sev))
        if group:
            out.append(f"## {title} ({len(group)})\n")
            out.extend(entry(ledger, f) for f in group)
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
