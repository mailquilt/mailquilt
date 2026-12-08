"""Reads an audit folder into a ledger: the scope rows, and every line the agents and the lead wrote.

references/ledger.md describes each line format for the agents; PATTERNS below is the same list for the script.
"""

import re
from collections import defaultdict
from pathlib import Path

from quotes import Source, located
from shared import glob_matches, read_text, slice_order

SEVERITIES = ["bar", "high", "medium", "low", "nit"]
SWEEP_SEVERITIES = {"bar", "high", "medium"}
VERDICTS = {"Confirmed", "Likely", "Overstated", "Understated", "Refuted", "Unverified"}
# Verdicts that let a finding stand, and those that also count it as verified.
KEPT = {"Confirmed", "Likely", "Overstated", "Understated", "Unverified"}
VERIFIED = {"Confirmed", "Likely", "Overstated", "Understated"}
LENSES = [
    "services", "data", "clients", "systems", "infrastructure", "interfaces",
    "ai", "package", "ease-of-use", "performance", "tests", "observability",
]
MODES = ["quick", "standard", "deep"]

ID = r"[A-Z][A-Z0-9]*-\d+"
LOC = r"(?P<path>[^\s:]+):(?P<line>\d+)(?:-(?P<end>\d+))?"
# Installed library code is quoted as `<package>@<version> <path inside the package>:<line>`.
LIB = r"(?:(?P<pkg>(?:@[\w.-]+/)?[\w.-]+)@(?P<ver>\d[\w.+-]*)\s+)?"
PATTERNS = {
    "FILE": re.compile(r"^FILE\s+(?P<path>\S+?)(?:\s+\([^)]*\))?:\s*(?P<note>.*)$"),
    "FIND": re.compile(rf"^FIND\s+(?P<id>{ID})\s+{LOC}\s+(?P<sev>[a-z]+)\s+(?P<cat>[a-z0-9-]+):\s*(?P<claim>.+)$"),
    "CITE": re.compile(rf"^CITE\s+(?P<id>{ID})\s+{LIB}{LOC}:\s?(?P<quote>.*)$"),
    "FIX": re.compile(rf"^FIX\s+(?P<id>{ID}):\s*(?P<text>.+)$"),
    "VERDICT": re.compile(rf"^VERDICT\s+(?P<id>{ID})\s+(?P<verdict>[A-Z][a-z]+):?\s*(?P<text>.*)$"),
    "SEVERITY": re.compile(rf"^SEVERITY\s+(?P<id>{ID})\s+(?P<sev>[a-z]+):?\s*(?P<text>.*)$"),
    "REFUTE": re.compile(rf"^REFUTE\s+(?P<id>{ID})\s+{LIB}{LOC}:\s?(?P<quote>.*)$"),
    "PROOF": re.compile(rf"^PROOF\s+(?P<id>{ID}):\s*(?P<text>.+)$"),
    "DUP": re.compile(rf"^DUP\s+(?P<id>{ID})\s+(?:of\s+)?(?P<of>{ID})\b"),
    "ROUTE": re.compile(rf"^ROUTE\s+(?P<id>{ID}):?\s*(?P<text>.+)$"),
    "SPOT": re.compile(r"^SPOT\s+(?P<path>\S+?):\s*(?P<result>accurate|wrong|partly accurate|partly wrong)\b:?\s*(?P<text>.*)$"),
    "SCORE": re.compile(r"^SCORE\s+(?P<area>.+?)\s+(?P<score>\d+(?:\.5)?)/10:\s*(?P<text>.+)$"),
    "DECISION": re.compile(rf"^DECISION\s+(?P<id>{ID})\s+{LOC}:\s*(?P<text>.+)$"),
    "TOOL": re.compile(r"^TOOL\s+(?P<name>[^:]+):\s*(?P<text>.+)$"),
    "GAP": re.compile(r"^GAP:?\s*(?P<text>.+)$"),
    "SUMMARY": re.compile(r"^SUMMARY:?\s*(?P<text>.+)$"),
    "MODE": re.compile(r"^MODE:?\s+(?P<mode>[a-z]+)\s*$"),
    "BAR": re.compile(r"^BAR\s+(?:(?P<default>default)\b.*|(?P<id>B-\d+):\s*(?P<text>.+))$"),
    "PART": re.compile(r"^PART\s+(?P<path>\S+?):\s*(?P<kind>[^;]+);\s*(?P<stack>[^;]*);\s*lenses\s+(?P<lenses>[a-z, -]+?)\s*$"),
    "LENS": re.compile(r"^LENS\s+(?P<who>[A-Z][A-Z0-9]*)\s+(?P<lens>[a-z-]+):\s*(?P<text>.+)$"),
    "BARPOINT": re.compile(rf"^BARPOINT\s+(?P<id>{ID})\s+(?P<point>B-\d+):\s*(?P<text>.+)$"),
    "LESSON": re.compile(
        r"^LESSON\s+(?P<id>L-\d+):\s*(?P<pattern>.+?);\s*findings\s+(?P<ids>.+?);\s*existing rule\s+(?P<rule>.+?);"
        r"\s*guard\s+(?P<guard>check|pattern|rule):\s*(?P<change>.+)$"
    ),
    "PRIOR": re.compile(rf"^PRIOR\s+(?P<id>{ID}):\s*(?P<status>fixed|partly|still):\s*(?P<text>.+)$"),
    "LIKE": re.compile(rf"^LIKE\s+(?P<id>{ID})\s+(?:of\s+)?(?P<of>{ID})\b"),
    "SWEPT": re.compile(rf"^SWEPT\s+(?P<ids>{ID}(?:[\s,]+{ID})*):\s*(?P<text>.+)$"),
    "NOLESSON": re.compile(rf"^NOLESSON\s+(?P<id>{ID}):\s*(?P<text>.+)$"),
}

# Who wrote a notes file: `S3.txt` and `S3-a.txt` are slice S3, `F2.txt` flow F2, `SYS.txt` the system reviewer.
OWNER = re.compile(r"^(?P<owner>[A-Z][A-Z0-9]*?)(?:-[A-Za-z0-9]+)?$")
FLOW = re.compile(r"^F\d+$")
# A verifier's second look at a finding, such as one re-rated at the bar, is saved as
# verify/recheck-<n>.txt; its verdict, with its severity, proof, disproof and bar point, replaces earlier ones.
RECHECK = re.compile(r"^recheck-(\d+)$")
RECHECKED = ("VERDICT", "SEVERITY", "PROOF", "REFUTE", "BARPOINT")

# Flows are listed in map.md as `- F1. <question>`.
MAP_FLOW = re.compile(r"^\s*[-*]\s+\**(F\d+)\.", re.MULTILINE)


def build(folder):
    """Reads an audit folder. Returns the ledger, the problems found while reading it, and the code its quotes are checked against."""
    commit, rows = read_scope(folder)
    entries, problems, returned = read_ledger(folder)
    source = Source(commit)
    flows = sorted(set(MAP_FLOW.findall(read_text(folder / "map.md"))), key=slice_order)
    ledger = empty_ledger(commit, rows, returned, flows)
    rechecked = set()
    for kind, m, where in entries:
        file = where.rsplit(":", 1)[0]
        # The first line a recheck file has about a finding clears what earlier files said about it.
        if kind in RECHECKED and recheck_number(Path(file)) is not None and (file, m["id"]) not in rechecked:
            rechecked.add((file, m["id"]))
            forget_verdict(ledger, m["id"])
        record(ledger, problems, kind, m, where)
    return ledger, problems, source


def read_scope(folder):
    """The commit scope.tsv pins, and its rows: each file with its slice, or `excluded` and the reason as its note."""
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


def read_ledger(folder):
    """Every ledger line as (kind, match, "file:line"); a BAD LINE problem for each line that starts like one but
    doesn't match its format; and the reviewers whose notes file isn't empty."""
    entries, bad, returned = [], [], set()
    for file in ledger_files(folder):
        text = file.read_text(encoding="utf-8", errors="replace")
        if file.parent.name == "notes" and text.strip():
            # Both the reviewer it belongs to (S3) and the file itself (S3-a), so each reader can be checked.
            returned.add(owner(f"notes/{file.name}:0"))
            returned.add(file.stem)
        for number, raw in enumerate(text.splitlines(), 1):
            # Agents often write a line as a list item or in backticks.
            row = raw.strip().lstrip("-* ").strip("`").strip()
            if not row or row.startswith("#"):
                continue
            kind = row.split(maxsplit=1)[0].rstrip(":")
            pattern = PATTERNS.get(kind)
            if pattern is None:
                continue  # prose around the lines is allowed
            match = pattern.match(row)
            if match:
                entries.append((kind, match, f"{file.relative_to(folder)}:{number}"))
            else:
                bad.append(f"BAD LINE     {file.relative_to(folder)}:{number}: {row[:90]}")
    return entries, bad, returned


def ledger_files(folder):
    """The only files the check reads lines from. Anything else in the folder, such as a verifier's input, is ignored.

    Recheck files come last, in the order of their numbers, so their verdicts replace earlier ones.
    """
    lead = [folder / "lead.txt"] if (folder / "lead.txt").is_file() else []
    verify = sorted((folder / "verify").glob("*.txt"))
    first = [f for f in verify if recheck_number(f) is None]
    rechecks = sorted((f for f in verify if recheck_number(f) is not None), key=recheck_number)
    return lead + sorted((folder / "notes").glob("*.txt")) + first + rechecks


def recheck_number(file):
    """The n of `verify/recheck-<n>.txt`, or None for any other file."""
    match = RECHECK.match(file.stem) if file.parent.name == "verify" else None
    return int(match.group(1)) if match else None


def owner(where):
    """The slice, flow or system reviewer whose notes file a line came from, or None for verify/ and lead.txt."""
    file = Path(where.rsplit(":", 1)[0])
    if file.parent.name != "notes":
        return None
    match = OWNER.match(file.stem)
    return match["owner"] if match else file.stem


def empty_ledger(commit, rows, returned, flows):
    """The ledger before any line is recorded. `where` in a value is the "file:line" the line came from."""
    return {
        "commit": commit,
        "rows": rows,
        "returned": returned,  # reviewers, and notes file names such as S3-a, with a notes file that isn't empty
        "flows": flows,  # flow names from map.md
        "notes": {},  # path: [(note, where)] from FILE lines
        "finds": {},  # id: {path, line, sev, cat, claim, where} from FIND lines
        "cites": defaultdict(list),  # id: [(place, line, quote, where)]
        "fixes": {},  # id: text
        "verdicts": {},  # id: (verdict, reason, where)
        "severity": {},  # id: (new severity, reason, where), from SEVERITY lines
        "refutes": defaultdict(list),  # id: [(place, line, quote, where)]
        "proofs": defaultdict(list),  # id: [text]
        "dups": {},  # id: the id it duplicates
        "routes": {},  # id: text
        "spots": {},  # path: ("accurate" or "wrong", text)
        "scores": [],  # (area, score, text, where)
        "decisions": {},  # id: (path, line, text)
        "tools": [],  # (name, text)
        "gaps": [],  # text
        "summary": None,
        "mode": None,
        "bars": {},  # bar point id: text
        "bar_default": False,  # BAR default: the skill's own bar
        "parts": [],  # (glob, kind, stack, lenses, where)
        "lenses": defaultdict(dict),  # reviewer: {lens: text}
        "touched": defaultdict(set),  # reviewer: paths its FILE, FIND and CITE lines name
        "barpoints": {},  # id: (bar point, text, where)
        "lessons": {},  # id: {pattern, ids, rule, guard, change, where}
        "priors": {},  # id of an earlier finding: (status, text)
        "likes": [],  # (id, id it's like, where)
        "nolessons": {},  # id: (text, where)
        "swept": {},  # id: (text, where)
    }


def record(ledger, problems, kind, m, where):
    """Adds one ledger line to the ledger, or a problem if the line can't be used."""
    who = owner(where)
    if kind in ("FILE", "FIND", "CITE") and who:
        ledger["touched"][who].add(m["path"])
    if kind == "FILE":
        ledger["notes"].setdefault(m["path"], []).append((m["note"].strip(), where))
    elif kind == "FIND":
        if m["id"] in ledger["finds"]:
            problems.append(f"DUPLICATE ID {m['id']}: raised at {ledger['finds'][m['id']]['where']} and {where}; give each finding its own ID")
            return
        ledger["finds"][m["id"]] = {"path": m["path"], "line": int(m["line"]), "sev": m["sev"], "cat": m["cat"], "claim": m["claim"].strip(), "where": where}
    elif kind == "CITE":
        ledger["cites"][m["id"]].append((located(m), int(m["line"]), m["quote"], where))
    elif kind == "FIX":
        ledger["fixes"][m["id"]] = m["text"].strip()
    elif kind == "VERDICT":
        ledger["verdicts"][m["id"]] = (m["verdict"], m["text"].strip(), where)
    elif kind == "SEVERITY":
        ledger["severity"][m["id"]] = (m["sev"], m["text"].strip(), where)
    elif kind == "REFUTE":
        ledger["refutes"][m["id"]].append((located(m), int(m["line"]), m["quote"], where))
    elif kind == "PROOF":
        ledger["proofs"][m["id"]].append(m["text"].strip())
    elif kind == "DUP":
        ledger["dups"][m["id"]] = m["of"]
    elif kind == "ROUTE":
        ledger["routes"][m["id"]] = m["text"].strip()
    elif kind == "SPOT":
        # A partly accurate note passes and a partly wrong one fails.
        result = "accurate" if m["result"] == "partly accurate" else "wrong" if m["result"] == "partly wrong" else m["result"]
        ledger["spots"][m["path"]] = (result, m["text"].strip())
    elif kind == "SCORE":
        ledger["scores"].append((m["area"].strip(), float(m["score"]), m["text"].strip(), where))
    elif kind == "DECISION":
        ledger["decisions"][m["id"]] = (m["path"], int(m["line"]), m["text"].strip())
    elif kind == "TOOL":
        ledger["tools"].append((m["name"].strip(), m["text"].strip()))
    elif kind == "GAP":
        ledger["gaps"].append(m["text"].strip())
    elif kind == "SUMMARY":
        ledger["summary"] = m["text"].strip()
    elif kind == "MODE":
        if not where.startswith("lead.txt:"):
            problems.append(f"BAD MODE     {where}: the MODE line belongs in lead.txt")
        elif m["mode"] not in MODES:
            problems.append(f"BAD MODE     {where}: use MODE quick, MODE standard or MODE deep")
        else:
            ledger["mode"] = m["mode"]
    elif kind == "BAR":
        if m["default"]:
            ledger["bar_default"] = True
        else:
            ledger["bars"][m["id"]] = m["text"].strip()
    elif kind == "PART":
        lenses = [name for name in re.split(r"[,\s]+", m["lenses"]) if name]
        for name in (n for n in lenses if n not in LENSES):
            problems.append(f"BAD LENS     {where}: {name} isn't a lens; use one of {', '.join(LENSES)}")
        ledger["parts"].append((m["path"], m["kind"].strip(), m["stack"].strip(), [n for n in lenses if n in LENSES], where))
    elif kind == "LENS":
        if m["lens"] not in LENSES:
            problems.append(f"BAD LENS     {where}: {m['lens']} isn't a lens; use one of {', '.join(LENSES)}")
        elif who:
            ledger["lenses"][who][m["lens"]] = m["text"].strip()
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
    """Drops a finding's verdict and what came with it, before a recheck file gives a new one."""
    for key in ("verdicts", "severity", "proofs", "refutes", "barpoints"):
        ledger[key].pop(fid, None)


# ---------------------------------------------------------------- questions the commands ask of a ledger


def final_severity(ledger, fid):
    """A finding's severity after any SEVERITY line from a verifier."""
    if fid in ledger["severity"]:
        return ledger["severity"][fid][0]
    return ledger["finds"][fid]["sev"]


def refuted(ledger, fid):
    return ledger["verdicts"].get(fid, ("",))[0] == "Refuted"


def primary(ledger, fid):
    """The finding a duplicate leads to, following DUP lines until one isn't a duplicate or the chain loops."""
    seen = set()
    while fid in ledger["dups"] and fid not in seen:
        seen.add(fid)
        fid = ledger["dups"][fid]
    return fid


def files_by_slice(rows):
    """Each slice's files, from the scope rows."""
    by_slice = defaultdict(list)
    for row in rows:
        if row["slice"] != "excluded":
            by_slice[row["slice"]].append(row["path"])
    return by_slice


def lens_needs(ledger):
    """For each slice, the lenses its files' parts name, each with the first part that names it."""
    needs = {}
    for name, paths in files_by_slice(ledger["rows"]).items():
        needed = {}
        for pattern, _, _, lenses, _ in ledger["parts"]:
            if any(glob_matches(pattern, p) for p in paths):
                for lens in lenses:
                    needed.setdefault(lens, pattern)
        needs[name] = needed
    return needs
