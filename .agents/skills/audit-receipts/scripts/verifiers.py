"""The `slices`, `spots`, `dedupe-candidates`, `verify-plan`, `sweep-plan` and `summary` commands:
slice listings, globally capped spot-checks, balanced medium+ verifier packing, bar/high-default variant sweeps,
same-file + cross-file duplicate hints, and severity summaries."""

import hashlib
import math
import re
from collections import Counter, defaultdict
from pathlib import Path

from ledger import SEVERITIES, SWEEP_SEVERITIES, VERIFIED, VERIFY_REQUIRED_SEVERITIES, _parse_file_rest, build, files_by_slice, final_severity, owner, primary, read_ledger, read_scope
from quotes import check_quote, is_library
from shared import finding_order, slice_order

# Spot checks sample notes against code to catch fabricated coverage, capped globally so large repos don't
# burn 150+ full file re-reads.
SPOT_SHARE = 0.05
MIN_SPOTS = 2
MAX_TOTAL_SPOTS = 15

# Balanced verifier groups (~12 findings each) for medium+; low findings are opt-in (--verify-low); nits are never verified.
DEFAULT_VERIFY_SIZE = 12
DEFAULT_BATCH_SIZE = 40
DEFAULT_SWEEP_BATCH_SIZE = 10
DEFAULT_DEDUPE_WINDOW = 40


def spot_sample(commit, rows):
    """Deterministically sampled files whose FILE notes a verifier checks, capped globally at MAX_TOTAL_SPOTS."""
    by_slice = files_by_slice(rows)
    if not by_slice:
        return set()
    chosen = set()
    if len(by_slice) <= 7:
        for paths in by_slice.values():
            count = min(len(paths), max(MIN_SPOTS, math.ceil(len(paths) * SPOT_SHARE)))
            ranked = sorted(paths, key=lambda p: hashlib.sha256(f"{commit}:{p}".encode()).hexdigest())
            chosen.update(ranked[:count])
        if len(chosen) <= MAX_TOTAL_SPOTS:
            return chosen
        ranked_all = sorted(chosen, key=lambda p: hashlib.sha256(f"{commit}:cap:{p}".encode()).hexdigest())
        return set(ranked_all[:MAX_TOTAL_SPOTS])
    # On larger repos (>7 slices), pick at most 1 file per slice across up to MAX_TOTAL_SPOTS slices.
    slice_names = sorted(by_slice, key=lambda s: hashlib.sha256(f"{commit}:slice:{s}".encode()).hexdigest())
    for name in slice_names[:MAX_TOTAL_SPOTS]:
        paths = by_slice[name]
        ranked = sorted(paths, key=lambda p: hashlib.sha256(f"{commit}:{p}".encode()).hexdigest())
        chosen.add(ranked[0])
    return chosen


def spots(args):
    """Prints each slice's sampled files whose notes a verifier checks."""
    commit, rows = read_scope(Path(args.dir))
    chosen = spot_sample(commit, rows)
    by_slice = defaultdict(list)
    for row in rows:
        if row["path"] in chosen:
            by_slice[row["slice"]].append(row["path"])
    for name in sorted(by_slice, key=lambda s: int(s[1:]) if s[1:].isdigit() else 0):
        print(f"{name}: {' '.join(sorted(by_slice[name]))}")
    return 0


def _owner_kind(name):
    if re.match(r"^S\d+$", name):
        return "slice"
    if re.match(r"^F\d+$", name):
        return "flow"
    return "other"


def _next_numbered(folder, sub, prefix):
    """Next free integer suffix for <sub/<prefix>-<n>.txt> so resumed or post-sweep runs never overwrite earlier files."""
    target = folder / sub
    if not target.is_dir():
        return 1
    pat = re.compile(rf"^{re.escape(prefix)}-(\d+)$")
    nums = [int(m.group(1)) for f in target.glob(f"{prefix}-*.txt") if (m := pat.match(f.stem))]
    return max(nums, default=0) + 1


def _unique_name(folder, sub, base):
    """Return base if <sub/base.txt> does not exist yet, otherwise base-2, base-3, ..."""
    target = folder / sub
    if not target.is_dir() or not (target / f"{base}.txt").exists():
        return base
    idx = max(2, _next_numbered(folder, sub, base))
    while (target / f"{base}-{idx}.txt").exists():
        idx += 1
    return f"{base}-{idx}"


def pack_medium_groups(own, spot_files, verify_size, folder=None):
    """Packs neighboring medium+ owners into balanced verifier groups up to verify_size findings.

    Oversized single owners (> verify_size) are sharded into <name>-1, <name>-2, ... so no verifier context-rots.
    """
    raw_groups = []
    cur_owners, cur_fids, cur_spots, cur_kind = [], [], [], None

    def flush():
        nonlocal cur_owners, cur_fids, cur_spots, cur_kind
        if cur_fids:
            raw_groups.append((cur_owners, cur_fids, cur_spots))
        cur_owners, cur_fids, cur_spots, cur_kind = [], [], [], None

    for name in sorted(own, key=slice_order):
        fids = own[name]
        spots_list = sorted(spot_files.get(name, ()))
        if len(fids) > verify_size:
            flush()
            chunks = [fids[i:i + verify_size] for i in range(0, len(fids), verify_size)]
            spot_buckets = [[] for _ in chunks]
            for idx, path in enumerate(spots_list):
                spot_buckets[idx % len(chunks)].append(path)
            start_idx = _next_numbered(folder, "verify", name) if folder else 1
            for offset, (chunk, sp) in enumerate(zip(chunks, spot_buckets)):
                raw_groups.append(([f"{name}-{start_idx + offset}"], chunk, sp))
            continue
        kind = _owner_kind(name)
        if cur_fids and (kind != cur_kind or len(cur_fids) + len(fids) > verify_size):
            flush()
        cur_kind = kind
        cur_owners.append(name)
        cur_fids.extend(fids)
        cur_spots.extend(spots_list)
    flush()

    named = []
    packed_idx = (_next_numbered(folder, "verify", "verify") - 1) if folder else 0
    for owners, fids, spots_list in raw_groups:
        if len(owners) == 1:
            gname = _unique_name(folder, "verify", owners[0]) if folder else owners[0]
            label = gname if gname == owners[0] else f"{gname} ({owners[0]})"
        else:
            packed_idx += 1
            gname = f"verify-{packed_idx}"
            label = f"{gname} ({' '.join(owners)})"
        named.append((gname, label, fids, spots_list))
    return named


def verify_plan(args):
    """Plans balanced verifier groups for medium+ findings (and optional low batches with --verify-low)."""
    folder = Path(args.dir)
    raw_verify_size = getattr(args, "verify_size", None)
    batch_size = max(1, getattr(args, "batch_size", DEFAULT_BATCH_SIZE))
    verify_low = getattr(args, "verify_low", False)
    write_inputs = getattr(args, "write_inputs", False)
    ledger, problems, source = build(folder)
    if raw_verify_size is None:
        # 1-slice fast path: keep findings in 1 verifier (up to 24) instead of spawning 2 cold repo re-reads.
        verify_size = 24 if len(files_by_slice(ledger["rows"])) <= 1 else DEFAULT_VERIFY_SIZE
    else:
        verify_size = max(1, raw_verify_size)
    bad = [p for p in problems if p.startswith(("BAD LINE", "DUPLICATE ID"))]
    if bad:
        print("Fix these lines first, or their findings are left out of the plan:")
        for row in bad:
            print(f"  {row}")
    bad_cites = 0
    for fid in ledger["finds"]:
        if fid in ledger["dups"] or fid in ledger["verdicts"]:
            continue
        for item in ledger["cites"].get(fid, []):
            path, line, quote = item[:3]
            end = item[4] if len(item) > 4 else None
            is_lib = item[5] if len(item) > 5 else None
            if check_quote(source, path, line, quote, end_line=end, is_lib=is_lib):
                bad_cites += 1
    if bad_cites:
        print(f"Warning: {bad_cites} unverified CITE line{'s' if bad_cites != 1 else ''} failed quote check — run `audit.py check --pre-verify {folder}` before verifying")
    own, low_batch, skipped_low, done = findings_to_verify(ledger, include_low=verify_low)
    use_spots = ledger["mode"] in (None, "standard", "deep")
    spot_files = spots_to_check(ledger) if use_spots else {}
    batch_spots = []
    for name in sorted(set(spot_files) - set(own), key=slice_order):
        batch_spots += sorted(spot_files[name])
    groups = []
    for gname, label, fids, spots_list in pack_medium_groups(own, spot_files, verify_size, folder=folder):
        spots_text = f"; spot checks {' '.join(spots_list)}" if spots_list else ""
        print(f"{label}: one verifier for {len(fids)} at medium or above: {' '.join(fids)}{spots_text}")
        groups.append((gname, fids, spots_list))
    if low_batch or batch_spots:
        if len(low_batch) <= batch_size:
            gname = _unique_name(folder, "verify", "batch")
            spots_text = f"; spot checks {' '.join(batch_spots)}" if batch_spots else ""
            print(f"{gname}: one verifier for {len(low_batch)} low findings: {' '.join(low_batch) or 'none'}{spots_text}")
            groups.append((gname, low_batch, batch_spots))
        else:
            chunks = [low_batch[i:i + batch_size] for i in range(0, len(low_batch), batch_size)]
            spot_buckets = [[] for _ in chunks]
            for idx, path in enumerate(batch_spots):
                spot_buckets[idx % len(chunks)].append(path)
            start_batch = _next_numbered(folder, "verify", "batch")
            for offset, (chunk, spots_list) in enumerate(zip(chunks, spot_buckets)):
                gname = f"batch-{start_batch + offset}"
                spots_text = f"; spot checks {' '.join(spots_list)}" if spots_list else ""
                print(f"{gname}: one verifier for {len(chunk)} low findings: {' '.join(chunk)}{spots_text}")
                groups.append((gname, chunk, spots_list))
    if not own and not low_batch and not batch_spots:
        print("nothing left to verify")
    if skipped_low:
        print(f"{skipped_low} low/nit findings skipped by default (pass --verify-low to batch-verify low findings)")
    if done:
        print(f"{done} findings already have a verdict and are left out; duplicates are verified through the finding they duplicate")
    if write_inputs and groups:
        write_verifier_inputs(folder, groups)
    return 0


def write_verifier_inputs(folder, groups, rows=None):
    """Writes inputs/<group>.txt for every verifier group from exact FIND/CITE/BARPOINT/ASSUME_FIND/FILE lines (stripping FIX prose to prevent anchoring)."""
    if rows is None:
        _, rows = read_scope(folder)
    slice_of = {r["path"]: r["slice"] for r in rows if r["slice"] != "excluded"}
    scope_paths = sorted({r["path"] for r in rows}, key=len, reverse=True)
    entries, _, _ = read_ledger(folder)
    finding_lines = defaultdict(list)
    assume_defs = {}
    assume_refs = defaultdict(list)
    file_lines = defaultdict(list)
    for kind, m, where in entries:
        rel, _ = where.rsplit(":", 1)
        rel_parts = Path(rel).parts
        if not ((rel_parts and rel_parts[0] == "notes") or rel == "lead.txt"):
            continue
        if kind == "ASSUME" and m["aid"]:
            assume_defs[(rel, m["aid"])] = m.string
            assume_defs.setdefault((None, m["aid"]), m.string)
        elif kind in ("FIND", "CITE", "BARPOINT", "ASSUME_FIND"):
            finding_lines[m["id"]].append(m.string)
            if kind == "ASSUME_FIND":
                assume_refs[m["id"]].append((rel, m["aid"]))
        elif kind == "FILE":
            fpath, _ = _parse_file_rest(m["rest"], scope_paths)
            if fpath is None:
                continue
            who = owner(where)
            expected_slice = slice_of.get(fpath)
            if expected_slice is None or who == expected_slice:
                file_lines[fpath].append((rel, m.string))
    inputs_dir = folder / "inputs"
    inputs_dir.mkdir(parents=True, exist_ok=True)
    for name, fids, spots_list in groups:
        lines = []
        emitted_assumes = set()
        for fid in fids:
            for rel, aid in assume_refs.get(fid, ()):
                defn = assume_defs.get((rel, aid)) or assume_defs.get((None, aid))
                if defn and defn not in emitted_assumes:
                    emitted_assumes.add(defn)
                    lines.append(defn)
            lines.extend(finding_lines.get(fid, []))
        for path in spots_list:
            notes_for_path = file_lines.get(path, [])
            if len(notes_for_path) > 1:
                lines.append(f"# spot-check {path} (multiple readers — emit one SPOT line for this path)")
                seen_notes = set()
                for rel, text in notes_for_path:
                    if text in seen_notes:
                        continue
                    seen_notes.add(text)
                    lines.append(f"# from {rel}")
                    lines.append(text)
            elif notes_for_path:
                lines.append(notes_for_path[0][1])
        (inputs_dir / f"{name}.txt").write_text("\n".join(lines) + ("\n" if lines else ""), encoding="utf-8")
    print(f"wrote {len(groups)} verifier input {'file' if len(groups) == 1 else 'files'} in {inputs_dir}")


def sweep_plan(args):
    """Groups unswept verified findings (bar+high in standard/deep; none in gate/quick unless opted in) into parallel sweep batches."""
    folder = Path(args.dir)
    batch_size = max(1, getattr(args, "batch_size", DEFAULT_SWEEP_BATCH_SIZE))
    write_inputs = getattr(args, "write_inputs", False)
    include_medium = getattr(args, "include_medium", False)
    include_low = getattr(args, "include_low", False)
    ledger, _, _ = build(folder)
    if ledger["mode"] in ("quick", "gate"):
        base_allowed = set()
    else:
        base_allowed = set(SWEEP_SEVERITIES)
    allowed = set(base_allowed)
    if include_low:
        allowed |= {"bar", "high", "medium", "low"}
    elif include_medium:
        allowed |= {"bar", "high", "medium"}
    swept = {primary(ledger, f) for f in ledger["swept"] if f in ledger["finds"]}
    by_owner = defaultdict(list)
    for fid in sorted(ledger["finds"], key=finding_order):
        if re.match(r"P\d*-", fid) or fid in ledger["dups"] or fid in swept:
            continue
        if ledger["verdicts"].get(fid, ("",))[0] not in VERIFIED or final_severity(ledger, fid) not in allowed:
            continue
        by_owner[owner(ledger["finds"][fid]["where"]) or "lead"].append(fid)
    batches, current = [], []
    for name in sorted(by_owner, key=slice_order):
        group = by_owner[name]
        if current and len(current) + len(group) > batch_size:
            batches.append(current)
            current = []
        for i in range(0, len(group), batch_size):
            part = group[i:i + batch_size]
            if current and len(current) + len(part) > batch_size:
                batches.append(current)
                current = []
            current.extend(part)
    if current:
        batches.append(current)
    if not batches:
        print("nothing left to sweep")
        return 0
    start_sweep = _next_numbered(folder, "notes", "SWEEP")
    for offset, fids in enumerate(batches):
        print(f"SWEEP-{start_sweep + offset}: {len(fids)} findings: {' '.join(fids)}")
    if write_inputs:
        entries, _, _ = read_ledger(folder)
        base_lines = defaultdict(list)
        for kind, m, _ in entries:
            if kind in ("FIND", "CITE"):
                base_lines[m["id"]].append(m.string)
        inputs_dir = folder / "inputs"
        inputs_dir.mkdir(parents=True, exist_ok=True)
        for offset, fids in enumerate(batches):
            lines = []
            for fid in fids:
                lines.extend(base_lines.get(fid, []))
                if fid in ledger["verdicts"]:
                    vname, vtext, _ = ledger["verdicts"][fid]
                    lines.append(f"VERDICT {fid} {vname}: {vtext}")
                if fid in ledger["severity"]:
                    sval, stext, _ = ledger["severity"][fid]
                    lines.append(f"SEVERITY {fid} {sval}: {stext}")
            (inputs_dir / f"SWEEP-{start_sweep + offset}.txt").write_text("\n".join(lines) + ("\n" if lines else ""), encoding="utf-8")
        print(f"wrote {len(batches)} sweep input {'file' if len(batches) == 1 else 'files'} in {inputs_dir}")
    return 0


def dedupe_candidates(args):
    """Lists nearby same-file findings and cross-file CITE overlaps that may be duplicates, to speed up DUP merging."""
    folder = Path(args.dir)
    window = max(0, getattr(args, "window", DEFAULT_DEDUPE_WINDOW))
    ledger, _, _ = build(folder)
    by_path = defaultdict(list)
    for fid, find in ledger["finds"].items():
        if fid not in ledger["dups"]:
            by_path[find["path"]].append((find["line"], fid, find))
    clusters = []
    clustered_pairs = set()
    for path in sorted(by_path):
        items = sorted(by_path[path], key=lambda item: (item[0], finding_order(item[1])))
        current = []
        for item in items:
            if current and item[0] - current[-1][0] <= window:
                current.append(item)
            else:
                if len(current) > 1:
                    clusters.append((path, current))
                current = [item]
        if len(current) > 1:
            clusters.append((path, current))
    for _, items in clusters:
        fids = [fid for _, fid, _ in items]
        for i in range(len(fids)):
            for j in range(i + 1, len(fids)):
                clustered_pairs.add(tuple(sorted((fids[i], fids[j]))))

    # Cross-file overlaps: cluster findings whose primary FIND or non-library CITE locations land within `window` lines
    # of each other on the same file, keeping only clusters that connect at least one pair not already in `clusters`.
    by_ref = defaultdict(list)
    for fid, find in ledger["finds"].items():
        if fid in ledger["dups"]:
            continue
        seen_locs = {(find["path"], find["line"])}
        by_ref[find["path"]].append((find["line"], fid))
        for item in ledger["cites"].get(fid, []):
            cpath, cline = item[0], item[1]
            c_is_lib = item[5] if len(item) > 5 else is_library(cpath)
            if not c_is_lib and (cpath, cline) not in seen_locs:
                seen_locs.add((cpath, cline))
                by_ref[cpath].append((cline, fid))
    cross_groups = []
    for cpath in sorted(by_ref):
        refs = sorted(by_ref[cpath], key=lambda item: (item[0], finding_order(item[1])))
        cur = []
        ref_clusters = []
        for item in refs:
            if cur and item[0] - cur[-1][0] <= window:
                cur.append(item)
            else:
                if cur:
                    ref_clusters.append(cur)
                cur = [item]
        if cur:
            ref_clusters.append(cur)
        for rc in ref_clusters:
            fids = sorted({fid for _, fid in rc}, key=finding_order)
            if len(fids) < 2:
                continue
            has_new_pair = any(
                tuple(sorted((fids[i], fids[j]))) not in clustered_pairs
                for i in range(len(fids))
                for j in range(i + 1, len(fids))
            )
            if has_new_pair:
                lo, hi = rc[0][0], rc[-1][0]
                span = f"{lo}" if lo == hi else f"{lo}-{hi}"
                cross_groups.append((f"{cpath}:{span}", fids))

    if not clusters and not cross_groups:
        print("no nearby duplicate candidates found")
        return 0
    for path, items in clusters:
        lo, hi = items[0][0], items[-1][0]
        span = f"{lo}" if lo == hi else f"{lo}-{hi}"
        print(f"{path}:{span} ({len(items)} findings):")
        for line, fid, find in items:
            print(f"  {fid} ({find['sev']} {find['cat']}, line {line}): {find['claim']}")
    if clusters:
        print(f"{len(clusters)} candidate {'cluster' if len(clusters) == 1 else 'clusters'} (within {window} lines)")
    if cross_groups:
        if clusters:
            print()
        print("Cross-file citation overlaps:")
        for loc, fids in cross_groups:
            print(f"{loc} ({len(fids)} findings citing this span):")
            for fid in fids:
                find = ledger["finds"][fid]
                print(f"  {fid} ({find['sev']} {find['cat']}, {find['path']}:{find['line']}): {find['claim']}")
        print(f"{len(cross_groups)} cross-file overlap {'group' if len(cross_groups) == 1 else 'groups'}")
    return 0


CHECKLIST_RULES = (
    ("services.md", re.compile(r"(?:^|/)(?:api|server|routes?|handlers?|controllers?|middleware|webhooks?|auth|oauth|session|workers?|queues?|jobs?|services?|rpc|graphql)/|(?:server|router|handler|controller|middleware|webhook|worker|auth)\.[^/]+$", re.I)),
    ("data.md", re.compile(r"\.sql$|(?:^|/)(?:db|database|migrations?|schema|models?|repositories?|repo|store|storage|prisma|drizzle|alembic|billing|payments?|ledger|invoices?)/|(?:schema|migration|model|repository|store|ledger|billing)\.[^/]+$", re.I)),
    ("clients.md", re.compile(r"\.(?:tsx|jsx|vue|svelte|astro|css|scss|html)$|(?:^|/)(?:web|ui|frontend|client|components?|pages?|app|hooks|views?)/", re.I)),
    ("systems.md", re.compile(r"\.(?:go|rs|c|h|cc|cpp|hpp|java|kt|kts|cs|zig)$", re.I)),
    ("infrastructure.md", re.compile(r"(?:^|/)(?:\.github/workflows|terraform|k8s|helm|deploy|infra|docker|ops)/|(?:Dockerfile|docker-compose|compose\.ya?ml|\.gitlab-ci\.ya?ml|\.circleci/config\.ya?ml|Makefile|justfile|\.env)", re.I)),
    ("interfaces.md", re.compile(r"(?:^|/)(?:cli|cmd|bin|sdk|public|exports?|openapi|proto|schemas?)/|(?:^|/)package\.json$|\.(?:proto|graphql|gql|d\.ts)$|(?:cli|index)\.[^/]+$", re.I)),
    ("ai.md", re.compile(r"(?:^|/)(?:ai|llm|agent|agents|prompts?|rag|embeddings?|mcp|tools?)/|(?:prompt|agent|llm|openai|anthropic|gemini|mcp)\.[^/]+$", re.I)),
)


def _slice_checklists(paths):
    """Deterministic checklist hints for a slice based on its file paths and extensions."""
    hints = []
    for name, pat in CHECKLIST_RULES:
        if any(pat.search(p) for p in paths):
            hints.append(name)
    return hints


def slices_cmd(args):
    """Prints each slice's files, line total, hotspot tag, and checklist hints from scope.tsv (ready for Step 4 briefs)."""
    _, rows = read_scope(Path(args.dir))
    by_slice = defaultdict(list)
    hot_slices = set()
    for row in rows:
        if row["slice"] == "excluded":
            continue
        by_slice[row["slice"]].append(row)
        if row["note"] == "hot":
            hot_slices.add(row["slice"])
    if not by_slice:
        print("no slices in scope.tsv")
        return 0
    for name in sorted(by_slice, key=slice_order):
        members = by_slice[name]
        lines = sum(r["lines"] for r in members)
        tag = " [hotspot]" if name in hot_slices else ""
        file_paths = [r["path"] for r in members]
        hints = _slice_checklists(file_paths)
        hint_tag = f" [checklists: {', '.join(hints)}]" if hints else ""
        paths = ", ".join(file_paths)
        print(f"{name}{tag}{hint_tag} ({len(members)} files, {lines} lines): {paths}")
    return 0


def summary_cmd(args):
    """Prints a concise ledger summary and lists findings by final severity (for Step 7 AREA/LESSON/SUMMARY)."""
    folder = Path(args.dir)
    ledger, _, _ = build(folder)
    show_all = getattr(args, "all", False)
    raw_sev = getattr(args, "sev", None)
    if show_all:
        wanted = set(SEVERITIES)
    elif raw_sev:
        wanted = {s.strip().lower() for s in raw_sev.split(",") if s.strip()}
    else:
        wanted = {"bar", "high"}

    verdicts = Counter()
    by_sev = defaultdict(list)
    for fid in sorted(ledger["finds"], key=finding_order):
        if fid in ledger["dups"]:
            continue
        v = ledger["verdicts"].get(fid)
        if v is None:
            verdicts["Pending"] += 1
            vname = "Pending"
        else:
            vname = v[0]
            verdicts[vname] += 1
        if vname == "Refuted":
            continue
        sev = final_severity(ledger, fid)
        by_sev[sev].append((fid, vname, ledger["finds"][fid]))

    primaries = sum(verdicts.values())
    sev_counts = ", ".join(f"{len(by_sev[s])} {s}" for s in SEVERITIES if by_sev[s]) or "none"
    v_counts = ", ".join(f"{v} {k}" for k, v in sorted(verdicts.items())) or "none"
    print(f"Findings: {len(ledger['finds'])} total, {len(ledger['dups'])} duplicates, {primaries} primary ({v_counts})")
    print(f"Non-refuted by severity: {sev_counts}")
    for sev in SEVERITIES:
        if sev not in wanted or not by_sev[sev]:
            continue
        print(f"\n=== {sev.upper()} ({len(by_sev[sev])}) ===")
        for fid, vname, find in by_sev[sev]:
            bp = ledger["barpoints"].get(fid)
            bp_tag = f" [{bp[0]}]" if bp else ""
            print(f"  {fid}{bp_tag} [{vname}] {find['path']}:{find['line']} ({find['cat']}): {find['claim']}")
    return 0


def findings_to_verify(ledger, include_low=False):
    """Medium+ findings needing verification, optional low batch, skipped low/nit count, and already-verified count."""
    own, low_batch, skipped_low, done = defaultdict(list), [], 0, 0
    for fid, find in sorted(ledger["finds"].items(), key=lambda item: finding_order(item[0])):
        if fid in ledger["dups"]:
            continue
        if fid in ledger["verdicts"]:
            done += 1
        elif find["sev"] in VERIFY_REQUIRED_SEVERITIES:
            own[owner(find["where"]) or "lead"].append(fid)
        elif find["sev"] in ("low", "nit"):
            if find["sev"] == "low" and include_low:
                low_batch.append(fid)
            else:
                skipped_low += 1
        else:
            own[owner(find["where"]) or "lead"].append(fid)
    return own, low_batch, skipped_low, done


def cluster_plan(args):
    """Groups verified non-duplicate findings sharing CAUSE (mech, guard, fix) blocks for cross-slice Verified Merge."""
    folder = Path(args.dir)
    ledger, _, _ = build(folder)
    blocks = defaultdict(list)
    for fid in sorted(ledger["finds"], key=finding_order):
        if fid in ledger["dups"]:
            continue
        if ledger["verdicts"].get(fid, ("",))[0] not in VERIFIED:
            continue
        cause = ledger["causes"].get(fid)
        if not cause:
            continue
        key = (cause.get("mech", ""), cause.get("guard", ""), cause.get("fix", ""))
        if all(key):
            blocks[key].append(fid)
    candidates = [(k, fids) for k, fids in sorted(blocks.items()) if len(fids) >= 2]
    if not candidates:
        print("no cross-slice CAUSE cluster candidates (emit CAUSE lines during verification to link independent repeats)")
        return 0
    for idx, ((mech, guard, fix), fids) in enumerate(candidates, 1):
        print(f"C-{idx} ({mech} / {guard} / {fix}): {' '.join(fids)}")
        for fid in fids:
            find = ledger["finds"][fid]
            print(f"  {fid} ({final_severity(ledger, fid)} {find['cat']}, {find['path']}:{find['line']}): {find['claim']}")
    print(f"{len(candidates)} candidate cluster {'block' if len(candidates) == 1 else 'blocks'} ready for pairwise Verified Merge")
    return 0


def spots_to_check(ledger):
    """Each slice's sampled files with no SPOT line yet."""
    spot_files = defaultdict(list)
    chosen = spot_sample(ledger["commit"], ledger["rows"])
    for row in ledger["rows"]:
        if row["path"] in chosen and row["path"] not in ledger["spots"]:
            spot_files[row["slice"]].append(row["path"])
    return spot_files
