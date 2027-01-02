"""Reads an audit folder into a ledger: the scope rows, and every line the agents and the lead wrote.

references/ledger.md describes each line format for the agents; PATTERNS below is the same list for the script.
"""

import re
from collections import defaultdict
from pathlib import Path

from quotes import Source, located
from shared import read_text, slice_order

SEVERITIES = ["bar", "high", "medium", "low", "nit"]
SWEEP_SEVERITIES = {"bar", "high"}
VERIFY_REQUIRED_SEVERITIES = {"bar", "high", "medium"}
VERDICTS = {"Confirmed", "Likely", "Overstated", "Understated", "Refuted", "Unverified"}
KEPT = {"Confirmed", "Likely", "Overstated", "Understated", "Unverified"}
VERIFIED = {"Confirmed", "Likely", "Overstated", "Understated"}
MODES = ["gate", "quick", "standard", "deep"]
AREA_GATES = {"ready", "blocked"}
AREA_HEALTH = {"strong", "solid", "debt", "risky"}
DEFAULT_BARS = {
    "B-1": "a security hole someone can reach, such as reading or changing another user's or tenant's data, running code, or getting a secret",
    "B-2": "lost or corrupted data",
    "B-3": "money charged, paid or recorded wrongly, or wrong results that people make decisions from",
    "B-4": "an action done to someone who mustn't get it, or done twice",
    "B-5": "a crash or failure in a main workflow, or a deployment or upgrade that fails",
    "B-6": "code that does something other than what its docs, API or UI promise, causing one of B-1 to B-5",
    "B-7": "a main workflow that keyboard or screen reader users can't complete",
}

ID = r"[A-Z][A-Z0-9]*-\d+"
FINDING_ID_SHAPE = re.compile(r"^(?:S\d+[A-Z]?|F\d+|PEER\d*|P\d*|SYS|LEAD|T)-\d+$")
LOC = r"(?P<path>[^\n]+?):(?P<line>\d+)(?:-(?P<end>\d+))?"
LIB = r"(?:(?P<pkg>(?:@[\w.-]+/)?[\w.-]+)@(?P<ver>\d[\w.+-]*)\s+)?"
CAUSE_MECHS = frozenset({
    "MISSING_GUARD", "VACUOUS_OR_WRONG_OBJECT_CHECK", "UNVALIDATED_BOUNDARY_INPUT",
    "UNBOUNDED_SINK_INTERPOLATION", "STATE_ORDERING_OR_TOCTOU",
    "MISSING_ERROR_OR_REJECTION_EXIT", "UNSAFE_DEFAULT_OR_ESCAPE_HATCH",
})
PATTERNS = {
    "FILE": re.compile(r"^FILE\s+(?P<rest>.+)$"),
    "SITE": re.compile(rf"^SITE\s+{LOC}(?::\s*(?P<status_colon>.+)|\s+(?P<cat>[a-z0-9_]+)\s+(?P<status>.+))$"),
    "ASSUME": re.compile(rf"^ASSUME\s+(?:(?P<aid>A\d+)\s+)?{LOC}:?\s+(?P<text>.+)$"),
    "ASSUME_FIND": re.compile(rf"^ASSUME_FIND\s+(?P<id>{ID})\s+(?P<aid>A\d+):\s*(?P<text>.+)$"),
    "FIND": re.compile(rf"^FIND\s+(?P<id>{ID})\s+{LOC}\s+(?P<sev>[a-z]+)\s+(?P<cat>[a-z0-9-]+):\s*(?P<claim>.+)$"),
    "CITE": re.compile(rf"^CITE\s+(?P<id>{ID})\s+{LIB}{LOC}:\s?(?P<quote>.*)$"),
    "FIX": re.compile(rf"^FIX\s+(?P<id>{ID}):\s*(?P<text>.+)$"),
    "FIXLONG": re.compile(rf"^FIXLONG\s+(?P<id>{ID}):\s*(?P<text>.+)$"),
    "META": re.compile(rf"^META\s+(?P<id>{ID})\s+(?P<kv>.+)$"),
    "INVARIANT": re.compile(rf"^INVARIANT\s+(?P<id>{ID}):\s*(?P<text>.+)$"),
    "SIBLINGS": re.compile(rf"^SIBLINGS\s+(?P<id>{ID}):\s*(?P<text>.+)$"),
    "GUARD": re.compile(rf"^GUARD\s+(?P<id>{ID}):\s*(?P<text>.+)$"),
    "DEPENDS": re.compile(rf"^DEPENDS\s+(?P<id>{ID}):\s*(?P<deps>{ID}(?:[\s,]+{ID})*)$"),
    "CAUSE": re.compile(rf"^CAUSE\s+(?P<id>{ID})\s+(?P<fields>[^|]+?)(?:\s*\|\s*(?P<inv>.+))?$"),
    "CLUSTER": re.compile(rf"^CLUSTER\s+(?P<cid>C-\d+)\s+(?P<ids>{ID}(?:[\s,]+{ID})*):\s*(?P<text>.+)$"),
    "VERDICT": re.compile(rf"^VERDICT\s+(?P<id>{ID})\s+(?P<verdict>[A-Z][a-z]+):?\s*(?P<text>.*)$"),
    "SEVERITY": re.compile(rf"^SEVERITY\s+(?P<id>{ID})\s+(?P<sev>[a-z]+):?\s*(?P<text>.+)$"),
    "REFUTE": re.compile(rf"^REFUTE\s+(?P<id>{ID})\s+{LIB}{LOC}:\s?(?P<quote>.*)$"),
    "PROOF": re.compile(rf"^PROOF\s+(?P<id>{ID}):\s*(?P<text>.+)$"),
    "DUP": re.compile(rf"^DUP\s+(?P<id>{ID})\s+(?:of\s+)?(?P<of>{ID})\b"),
    "ROUTE": re.compile(rf"^ROUTE\s+(?P<id>{ID}):?\s*(?P<text>.+)$"),
    "SPOT": re.compile(r"^SPOT\s+(?P<path>[^\n]+?):\s*(?P<result>accurate|wrong|partly accurate|partly wrong)\b:?\s*(?P<text>.*)$"),
    "AREA": re.compile(r"^AREA\s+(?P<area>.+?)\s+(?P<gate>[a-z]+)\s+(?P<health>[a-z]+):\s*(?P<text>.+)$"),
    "SCORE": re.compile(r"^SCORE\s+(?P<area>.+?)\s+(?P<score>\d+(?:\.[05])?)/10:\s*(?P<text>.+)$"),
    "DECISION": re.compile(rf"^DECISION\s+(?P<id>{ID})\s+{LOC}:\s*(?P<text>.+)$"),
    "TOOL": re.compile(r"^TOOL\s+(?P<name>[^:]+):\s*(?P<text>.+)$"),
    "GAP": re.compile(r"^GAP:?\s*(?P<text>.+)$"),
    "SUMMARY": re.compile(r"^SUMMARY:?\s*(?P<text>.+)$"),
    "MODE": re.compile(r"^MODE:?\s+(?P<mode>[a-z]+)\s*$"),
    "BAR": re.compile(r"^BAR\s+(?:(?P<default>default)\b.*|(?P<id>B-\d+):\s*(?P<text>.+))$"),
    "BARPOINT": re.compile(rf"^BARPOINT\s+(?P<id>{ID})\s+(?P<point>B-\d+):\s*(?P<text>.+)$"),
    "LESSON": re.compile(
        r"^LESSON\s+(?P<id>L-\d+):\s*(?P<pattern>.+?);\s*findings\s+(?P<ids>.+?);\s*existing rule\s+(?P<rule>.+?);"
        r"\s*guard\s+(?P<guard>check|pattern|rule|type|fitness|config|lint|mutation):\s*(?P<change>.+)$"
    ),
    "PRIOR": re.compile(rf"^PRIOR\s+(?P<id>{ID}):\s*(?P<status>fixed|partly|still):\s*(?P<text>.+)$"),
    "LIKE": re.compile(rf"^LIKE\s+(?P<id>{ID})\s+(?:of\s+)?(?P<of>{ID})\b"),
    "SWEPT": re.compile(rf"^SWEPT\s+(?P<ids>{ID}(?:[\s,]+{ID})*):\s*(?P<text>.+)$"),
    "NOLESSON": re.compile(rf"^NOLESSON\s+(?P<id>{ID}):\s*(?P<text>.+)$"),
}

OWNER = re.compile(r"^(?P<owner>PEER-\d+|[A-Z][A-Z0-9]*?)(?:-[A-Za-z0-9]+)?$")
FLOW = re.compile(r"^F\d+$")
RECHECK = re.compile(r"^recheck-(\d+)$")
RECHECKED = ("VERDICT", "SEVERITY", "PROOF", "REFUTE", "BARPOINT", "CAUSE")
MAP_FLOW = re.compile(r"^\s*[-*]\s+\**(F\d+)\.", re.MULTILINE)
FILE_FALLBACK = re.compile(r"^(?P<path>[^:\n]+?)(?:\s+\([^)]*\))?:\s*(?P<note>.*)$")
PAREN_SUFFIX = re.compile(r"\s+\([^)]*\)$")


def _parse_file_rest(rest, scope_paths):
    """Split `FILE <rest>` into (path, note), honoring exact scope paths containing colons or trailing parentheses."""
    for p in scope_paths:
        if rest.startswith(p + ":"):
            return p, rest[len(p) + 1:].strip()
        if rest.startswith(p + " ("):
            close = rest.find("):", len(p) + 2)
            if close != -1:
                return p, rest[close + 2:].strip()
    m = FILE_FALLBACK.match(rest)
    if not m:
        return None, None
    return m["path"], m["note"].strip()


def clean_row(raw):
    """Strip markdown bullet prefixes and wrapping outer backticks without damaging quotes ending in backticks."""
    row = raw.strip()
    if row.startswith(("- ", "* ")):
        row = row[2:].strip()
    if len(row) >= 2 and row.startswith("`") and row.endswith("`"):
        inner = row[1:-1].strip()
        first = inner.split(maxsplit=1)[0].rstrip(":") if inner else ""
        if row.count("`") == 2 or first in PATTERNS:
            row = inner
    return row


def build(folder):
    """Reads an audit folder. Returns the ledger, reading problems, and the Source quotes are checked against."""
    commit, rows = read_scope(folder)
    repo_root = read_repo_root(folder)
    entries, problems, returned = read_ledger(folder)
    source = Source(commit, repo_root=repo_root)
    flows = sorted(set(MAP_FLOW.findall(read_text(folder / "map.md"))), key=slice_order)
    prior_rows = read_prior_rows(folder)
    prior_ids = [(r[0], r[3]) for r in prior_rows]
    ledger = empty_ledger(commit, rows, returned, flows, prior_ids, prior_rows=prior_rows)
    ledger["folder"] = str(folder)
    rechecked = set()
    for kind, m, where in entries:
        file = where.rsplit(":", 1)[0]
        if kind in RECHECKED and recheck_number(Path(file)) is not None and (file, m["id"]) not in rechecked:
            rechecked.add((file, m["id"]))
            forget_verdict(ledger, m["id"])
        record(ledger, problems, kind, m, where)
    return ledger, problems, source


def read_scope(folder):
    """The commit scope.tsv pins, and its rows: each file with its slice, or `excluded` and the reason."""
    commit, rows = None, []
    with open(folder / "scope.tsv", encoding="utf-8") as handle:
        for raw in handle:
            row = raw.rstrip("\n")
            if row.startswith("# commit "):
                commit = row.split()[2]
            elif row and not row.startswith("#") and not row.startswith("slice\t"):
                cells = row.split("\t")
                rows.append({"slice": cells[0], "path": cells[1], "lines": int(cells[2]), "changes": int(cells[3]), "note": cells[4] if len(cells) > 4 else ""})
    return commit, rows


def read_repo_root(folder):
    """The repository root pinned by `# repo <path>` in scope.tsv, or None."""
    scope_file = folder / "scope.tsv"
    if not scope_file.is_file():
        return None
    for raw in scope_file.read_text(encoding="utf-8", errors="replace").splitlines():
        if raw.startswith("# repo "):
            return raw[len("# repo "):].strip()
        if not raw.startswith("#"):
            break
    return None


def read_prior_rows(folder):
    """Earlier finding rows from prior.tsv (written by `scope --since`), as [(id, path, line, severity, claim)]."""
    prior_file = folder / "prior.tsv"
    if not prior_file.is_file():
        return []
    found = []
    for raw in prior_file.read_text(encoding="utf-8", errors="replace").splitlines():
        if not raw or raw.startswith("#") or raw.startswith("id\t"):
            continue
        cells = raw.split("\t")
        if len(cells) >= 4:
            claim = cells[4].strip() if len(cells) >= 5 else ""
            found.append((cells[0].strip(), cells[1].strip(), cells[2].strip(), cells[3].strip(), claim))
    return found


def read_prior_ids(folder):
    """Earlier finding IDs from prior.tsv (written by `scope --since`), as [(id, severity)]."""
    return [(r[0], r[3]) for r in read_prior_rows(folder)]


def read_ledger(folder):
    """Every ledger line as (kind, match, 'file:line'), BAD LINE problems, and non-empty notes files."""
    entries, bad, returned = [], [], set()
    for file in ledger_files(folder):
        text = file.read_text(encoding="utf-8", errors="replace")
        if file.parent.name == "notes" and text.strip():
            returned.add(owner(f"notes/{file.name}:0"))
            returned.add(file.stem)
        for number, raw in enumerate(text.splitlines(), 1):
            row = clean_row(raw)
            if not row or row.startswith("#"):
                continue
            kind = row.split(maxsplit=1)[0].rstrip(":")
            pattern = PATTERNS.get(kind)
            if pattern is None:
                continue
            match = pattern.match(row)
            if match:
                entries.append((kind, match, f"{file.relative_to(folder)}:{number}"))
            else:
                bad.append(f"BAD LINE     {file.relative_to(folder)}:{number}: {row[:90]}")
    return entries, bad, returned


def ledger_files(folder):
    """The only files check reads lines from. Recheck files come last in numeric order."""
    lead = [folder / "lead.txt"] if (folder / "lead.txt").is_file() else []
    verify_dir = folder / "verify"
    verify = sorted(verify_dir.glob("*.txt")) if verify_dir.is_dir() else []
    first = [f for f in verify if recheck_number(f) is None]
    rechecks = sorted((f for f in verify if recheck_number(f) is not None), key=recheck_number)
    notes_dir = folder / "notes"
    notes = sorted(notes_dir.glob("*.txt")) if notes_dir.is_dir() else []
    return lead + notes + first + rechecks


def recheck_number(file):
    match = RECHECK.match(file.stem) if file.parent.name == "verify" else None
    return int(match.group(1)) if match else None


def owner(where):
    """The slice, flow or system reviewer whose notes file a line came from, or None for verify/ and lead.txt."""
    file = Path(where.rsplit(":", 1)[0])
    if file.parent.name != "notes":
        return None
    match = OWNER.match(file.stem)
    return match["owner"] if match else file.stem


def empty_ledger(commit, rows, returned, flows, prior_ids=(), prior_rows=()):
    scope_paths = sorted({r["path"] for r in rows}, key=len, reverse=True)
    return {
        "commit": commit,
        "rows": rows,
        "scope_paths": scope_paths,
        "returned": returned,
        "flows": flows,
        "prior_ids": list(prior_ids),
        "prior_rows": list(prior_rows),
        "notes": {},
        "sites": defaultdict(list),
        "assumptions": defaultdict(list),
        "assume_finds": defaultdict(list),
        "finds": {},
        "cites": defaultdict(list),
        "fixes": {},
        "fixlongs": {},
        "meta": defaultdict(dict),
        "invariants": {},
        "siblings": {},
        "guards": {},
        "depends": defaultdict(list),
        "causes": {},
        "clusters": {},
        "verdicts": {},
        "dup_verdicts": [],
        "severity": {},
        "refutes": defaultdict(list),
        "proofs": defaultdict(list),
        "dups": {},
        "routes": {},
        "spots": {},
        "areas": [],  # (area, gate, health, text, where)
        "scores": [],  # legacy (area, score, text, where)
        "decisions": {},
        "tools": [],
        "gaps": [],
        "lead_gaps": [],
        "summary": None,
        "mode": None,
        "bars": {},
        "bar_default": False,
        "touched": defaultdict(set),
        "barpoints": {},
        "lessons": {},
        "priors": {},
        "likes": [],
        "nolessons": {},
        "swept": {},
        "folder": None,
    }


def record(ledger, problems, kind, m, where):
    who = owner(where)
    if kind == "FILE":
        path, note = _parse_file_rest(m["rest"], ledger["scope_paths"])
        if path is None:
            problems.append(f"BAD LINE     {where}: FILE {m['rest'][:85]}")
            return
        if who:
            ledger["touched"][who].add(path)
        ledger["notes"].setdefault(path, []).append((note, where))
        return
    if kind in ("FIND", "CITE") and who:
        ledger["touched"][who].add(m["path"])
    if kind == "SITE":
        cat = m["cat"] or "site"
        status = (m["status"] or m["status_colon"] or "").strip()
        ledger["sites"][m["path"]].append((int(m["line"]), cat, status, where))
    elif kind == "ASSUME":
        ledger["assumptions"][m["path"]].append((int(m["line"]), m["text"].strip(), where))
    elif kind == "ASSUME_FIND":
        ledger["assume_finds"][m["id"]].append((m["aid"], m["text"].strip(), where))
    elif kind == "FIND":
        if m["id"] in ledger["finds"]:
            problems.append(f"DUPLICATE ID {m['id']}: raised at {ledger['finds'][m['id']]['where']} and {where}; give each finding its own ID")
            return
        ledger["finds"][m["id"]] = {"path": m["path"], "line": int(m["line"]), "sev": m["sev"], "cat": m["cat"], "claim": m["claim"].strip(), "where": where}
    elif kind == "CITE":
        end = int(m["end"]) if m["end"] else None
        ledger["cites"][m["id"]].append((located(m), int(m["line"]), m["quote"], where, end, bool(m["pkg"])))
    elif kind == "FIX":
        ledger["fixes"][m["id"]] = m["text"].strip()
    elif kind == "FIXLONG":
        ledger["fixlongs"][m["id"]] = m["text"].strip()
    elif kind == "META":
        for tok in m["kv"].split():
            if "=" in tok:
                k, v = tok.split("=", 1)
                ledger["meta"][m["id"]][k.strip().lower()] = v.strip()
    elif kind == "INVARIANT":
        ledger["invariants"][m["id"]] = m["text"].strip()
    elif kind == "SIBLINGS":
        ledger["siblings"][m["id"]] = m["text"].strip()
    elif kind == "GUARD":
        ledger["guards"][m["id"]] = m["text"].strip()
    elif kind == "DEPENDS":
        ledger["depends"][m["id"]].extend(re.findall(ID, m["deps"]))
    elif kind == "CAUSE":
        parsed = {}
        for tok in m["fields"].split():
            if "=" in tok:
                k, v = tok.split("=", 1)
                parsed[k.strip().lower()] = v.strip()
        parsed["invariant"] = (m["inv"] or "").strip()
        parsed["where"] = where
        ledger["causes"][m["id"]] = parsed
    elif kind == "CLUSTER":
        ledger["clusters"][m["cid"]] = {"ids": re.findall(ID, m["ids"]), "text": m["text"].strip(), "where": where}
    elif kind == "VERDICT":
        if not where.startswith("verify/"):
            problems.append(f"BAD VERDICT  {where}: VERDICT lines belong in verify/*.txt (independent verification, never self-certified in notes/ or lead.txt)")
            return
        prev = ledger["verdicts"].get(m["id"])
        if prev is not None:
            prev_file = prev[2].rsplit(":", 1)[0]
            cur_file = where.rsplit(":", 1)[0]
            if recheck_number(Path(cur_file)) is None or prev_file == cur_file:
                ledger["dup_verdicts"].append((m["id"], prev[2], where))
        ledger["verdicts"][m["id"]] = (m["verdict"], m["text"].strip(), where)
    elif kind == "SEVERITY":
        if not where.startswith("verify/"):
            problems.append(f"BAD SEVERITY {where}: SEVERITY lines belong in verify/*.txt")
            return
        ledger["severity"][m["id"]] = (m["sev"], m["text"].strip(), where)
    elif kind == "REFUTE":
        if not where.startswith("verify/"):
            problems.append(f"BAD REFUTE   {where}: REFUTE lines belong in verify/*.txt")
            return
        end = int(m["end"]) if m["end"] else None
        ledger["refutes"][m["id"]].append((located(m), int(m["line"]), m["quote"], where, end, bool(m["pkg"])))
    elif kind == "PROOF":
        if not where.startswith("verify/"):
            problems.append(f"BAD PROOF    {where}: PROOF lines belong in verify/*.txt")
            return
        ledger["proofs"][m["id"]].append(m["text"].strip())
    elif kind == "DUP":
        ledger["dups"][m["id"]] = m["of"]
    elif kind == "ROUTE":
        ledger["routes"][m["id"]] = m["text"].strip()
    elif kind == "SPOT":
        if not where.startswith("verify/"):
            problems.append(f"BAD SPOT     {where}: SPOT lines belong in verify/*.txt")
            return
        result = "accurate" if m["result"] == "partly accurate" else "wrong" if m["result"] == "partly wrong" else m["result"]
        ledger["spots"][m["path"]] = (result, m["text"].strip())
    elif kind == "AREA":
        if not where.startswith("lead.txt:"):
            problems.append(f"BAD AREA     {where}: AREA lines belong in lead.txt")
        else:
            ledger["areas"].append((m["area"].strip(), m["gate"], m["health"], m["text"].strip(), where))
    elif kind == "SCORE":
        if not where.startswith("lead.txt:"):
            problems.append(f"BAD SCORE    {where}: SCORE lines belong in lead.txt")
        else:
            ledger["scores"].append((m["area"].strip(), float(m["score"]), m["text"].strip(), where))
    elif kind == "DECISION":
        ledger["decisions"][m["id"]] = (m["path"], int(m["line"]), m["text"].strip())
    elif kind == "TOOL":
        ledger["tools"].append((m["name"].strip(), m["text"].strip()))
    elif kind == "GAP":
        gap_text = m["text"].strip()
        ledger["gaps"].append(gap_text)
        if where.startswith("lead.txt:"):
            ledger["lead_gaps"].append(gap_text)
    elif kind == "SUMMARY":
        ledger["summary"] = m["text"].strip()
    elif kind == "MODE":
        if not where.startswith("lead.txt:"):
            problems.append(f"BAD MODE     {where}: the MODE line belongs in lead.txt")
        elif m["mode"] not in MODES:
            problems.append(f"BAD MODE     {where}: use MODE gate, MODE quick, MODE standard or MODE deep")
        else:
            ledger["mode"] = m["mode"]
    elif kind == "BAR":
        if m["default"]:
            ledger["bar_default"] = True
        else:
            ledger["bars"][m["id"]] = m["text"].strip()
    elif kind == "BARPOINT":
        ledger["barpoints"][m["id"]] = (m["point"], m["text"].strip(), where)
    elif kind == "LESSON":
        ledger["lessons"][m["id"]] = {
            "pattern": m["pattern"].strip(),
            "ids": re.findall(ID, m["ids"]),
            "rule": m["rule"].strip(),
            "guard": m["guard"],
            "change": m["change"].strip(),
            "where": where,
        }
    elif kind == "PRIOR":
        ledger["priors"][m["id"]] = (m["status"], m["text"].strip())
    elif kind == "LIKE":
        ledger["likes"].append((m["id"], m["of"], where))
    elif kind == "NOLESSON":
        ledger["nolessons"][m["id"]] = (m["text"].strip(), where)
    elif kind == "SWEPT":
        for fid in re.findall(ID, m["ids"]):
            ledger["swept"][fid] = (m["text"].strip(), where)


def forget_verdict(ledger, fid):
    for key in ("verdicts", "severity", "proofs", "refutes", "barpoints", "causes"):
        ledger[key].pop(fid, None)
    ledger["dup_verdicts"] = [d for d in ledger["dup_verdicts"] if d[0] != fid]


# ---------------------------------------------------------------- questions the commands ask of a ledger


def final_severity(ledger, fid):
    verdict = ledger["verdicts"].get(fid, ("",))[0]
    if fid in ledger["severity"] and verdict in ("Overstated", "Understated"):
        override = ledger["severity"][fid][0]
        if override in SEVERITIES:
            return override
    return ledger["finds"][fid]["sev"]


def refuted(ledger, fid):
    return ledger["verdicts"].get(fid, ("",))[0] == "Refuted"


def unverified(ledger, fid):
    """True when a finding has verdict Unverified or was never verified (no VERDICT line)."""
    return fid not in ledger["verdicts"] or ledger["verdicts"][fid][0] == "Unverified"


def primary(ledger, fid):
    seen = set()
    while fid in ledger["dups"] and fid not in seen:
        seen.add(fid)
        fid = ledger["dups"][fid]
    return fid


def files_by_slice(rows):
    by_slice = defaultdict(list)
    for row in rows:
        if row["slice"] != "excluded":
            by_slice[row["slice"]].append(row["path"])
    return by_slice
