"""The `spots`, `verify-plan`, `sweep-plan` and `dedupe-candidates` commands: verifier spot-checks, batching/inputs, and duplicate hints."""

import hashlib
import math
import re
from collections import defaultdict
from pathlib import Path

from ledger import SWEEP_SEVERITIES, VERIFIED, build, files_by_slice, final_severity, owner, primary, read_ledger, read_scope
from shared import finding_order, slice_order

# Share of each slice's files whose notes a verifier checks against the file.
SPOT_SHARE = 0.05
MIN_SPOTS = 2

# Findings at medium+ are packed into balanced verifier groups (~15 findings each) so large repos don't spawn
# dozens of 1-3 finding verifiers; findings below medium are sharded into low/nit batches (~40 each).
BATCHED = {"low", "nit"}
DEFAULT_VERIFY_SIZE = 15
DEFAULT_BATCH_SIZE = 40
DEFAULT_DEDUPE_WINDOW = 10


def spot_sample(commit, rows):
    """The files whose notes a verifier must check, chosen from the commit so they can't be guessed."""
    chosen = set()
    for paths in files_by_slice(rows).values():
        count = min(len(paths), max(MIN_SPOTS, math.ceil(len(paths) * SPOT_SHARE)))
        ranked = sorted(paths, key=lambda p: hashlib.sha256(f"{commit}:{p}".encode()).hexdigest())
        chosen.update(ranked[:count])
    return chosen


def spots(args):
    """Prints each slice's files whose notes a verifier checks."""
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
    """Groups slice owners with slices, flow owners with flows, and system/sweep/lead together when packing verifiers."""
    if re.match(r"^S\d+$", name):
        return "slice"
    if re.match(r"^F\d+$", name):
        return "flow"
    return "other"


def pack_medium_groups(own, spot_files, verify_size):
    """Packs neighboring medium+ owners into balanced verifier groups up to verify_size findings.

    A group holding one owner keeps that owner's name (such as S1 or F2). Combined groups are named verify-1,
    verify-2, ...; oversized single owners (> 2 * verify_size) are sharded as <name>-1, <name>-2, ...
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
        if len(fids) > verify_size * 2:
            flush()
            chunks = [fids[i:i + verify_size] for i in range(0, len(fids), verify_size)]
            spot_buckets = [[] for _ in chunks]
            for idx, path in enumerate(spots_list):
                spot_buckets[idx % len(chunks)].append(path)
            for idx, (chunk, sp) in enumerate(zip(chunks, spot_buckets), 1):
                raw_groups.append(([f"{name}-{idx}"], chunk, sp))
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
    packed_idx = 0
    for owners, fids, spots_list in raw_groups:
        if len(owners) == 1:
            gname = owners[0]
            label = gname
        else:
            packed_idx += 1
            gname = f"verify-{packed_idx}"
            label = f"{gname} ({' '.join(owners)})"
        named.append((gname, label, fids, spots_list))
    return named


def verify_plan(args):
    """Prints which findings and spot checks each verifier gets: balanced verifier groups for findings at
    medium and above, and sharded batches for low and nit findings and the spot checks of slices with no verifier."""
    folder = Path(args.dir)
    verify_size = max(1, getattr(args, "verify_size", DEFAULT_VERIFY_SIZE))
    batch_size = max(1, getattr(args, "batch_size", DEFAULT_BATCH_SIZE))
    write_inputs = getattr(args, "write_inputs", False)
    ledger, problems, _ = build(folder)
    bad = [p for p in problems if p.startswith(("BAD LINE", "DUPLICATE ID"))]
    if bad:
        print("Fix these lines first, or their findings are left out of the plan:")
        for row in bad:
            print(f"  {row}")
    own, batch, done = findings_to_verify(ledger)
    spot_files = spots_to_check(ledger)
    batch_spots = []
    for name in sorted(set(spot_files) - set(own), key=slice_order):
        batch_spots += sorted(spot_files[name])
    groups = []
    for gname, label, fids, spots_list in pack_medium_groups(own, spot_files, verify_size):
        spots_text = f"; spot checks {' '.join(spots_list)}" if spots_list else ""
        print(f"{label}: one verifier for {len(fids)} at medium or above: {' '.join(fids)}{spots_text}")
        groups.append((gname, fids, spots_list))
    if batch or batch_spots:
        if len(batch) <= batch_size:
            spots_text = f"; spot checks {' '.join(batch_spots)}" if batch_spots else ""
            print(f"batch: one verifier for {len(batch)} low and nit findings: {' '.join(batch) or 'none'}{spots_text}")
            groups.append(("batch", batch, batch_spots))
        else:
            chunks = [batch[i:i + batch_size] for i in range(0, len(batch), batch_size)]
            spot_buckets = [[] for _ in chunks]
            for idx, path in enumerate(batch_spots):
                spot_buckets[idx % len(chunks)].append(path)
            for idx, (chunk, spots_list) in enumerate(zip(chunks, spot_buckets), 1):
                gname = f"batch-{idx}"
                spots_text = f"; spot checks {' '.join(spots_list)}" if spots_list else ""
                print(f"{gname}: one verifier for {len(chunk)} low and nit findings: {' '.join(chunk)}{spots_text}")
                groups.append((gname, chunk, spots_list))
    if not own and not batch and not batch_spots:
        print("nothing left to verify")
    if done:
        print(f"{done} findings already have a verdict and are left out; duplicates are verified through the finding they duplicate")
    if write_inputs and groups:
        write_verifier_inputs(folder, groups)
    return 0


def write_verifier_inputs(folder, groups, rows=None):
    """Writes inputs/<group>.txt for every verifier group from the exact FIND/CITE/FIX/BARPOINT/FILE lines.

    For spot-check files, only FILE lines written by that file's own slice reviewer(s) are included — never
    narrow flow-reviewer FILE lines from notes/F*.txt, which only describe one flow through the file.
    """
    if rows is None:
        _, rows = read_scope(folder)
    slice_of = {r["path"]: r["slice"] for r in rows if r["slice"] != "excluded"}
    entries, _, _ = read_ledger(folder)
    finding_lines = defaultdict(list)
    file_lines = defaultdict(list)
    for kind, m, where in entries:
        rel, _ = where.rsplit(":", 1)
        if not (rel.startswith("notes/") or rel == "lead.txt"):
            continue
        if kind in ("FIND", "CITE", "FIX", "BARPOINT"):
            finding_lines[m["id"]].append(m.string)
        elif kind == "FILE":
            who = owner(where)
            expected_slice = slice_of.get(m["path"])
            if expected_slice is None or who == expected_slice:
                file_lines[m["path"]].append(m.string)
    inputs_dir = folder / "inputs"
    inputs_dir.mkdir(parents=True, exist_ok=True)
    for name, fids, spots_list in groups:
        lines = []
        for fid in fids:
            lines.extend(finding_lines.get(fid, []))
        for path in spots_list:
            lines.extend(file_lines.get(path, []))
        (inputs_dir / f"{name}.txt").write_text("\n".join(lines) + ("\n" if lines else ""), encoding="utf-8")
    print(f"wrote {len(groups)} verifier input {'file' if len(groups) == 1 else 'files'} in {inputs_dir}")


def sweep_plan(args):
    """Groups unswept verified findings (medium and above by default, or low+ with --include-low) into parallel sweep batches."""
    folder = Path(args.dir)
    batch_size = max(1, getattr(args, "batch_size", DEFAULT_BATCH_SIZE))
    write_inputs = getattr(args, "write_inputs", False)
    include_low = getattr(args, "include_low", False)
    allowed = SWEEP_SEVERITIES | ({"low"} if include_low else set())
    ledger, _, _ = build(folder)
    swept = {primary(ledger, f) for f in ledger["swept"] if f in ledger["finds"]}
    by_owner = defaultdict(list)
    for fid in sorted(ledger["finds"], key=finding_order):
        if re.match(r"P\d*-", fid) or fid in ledger["dups"] or fid in swept:
            continue
        if ledger["verdicts"].get(fid, ("",))[0] not in VERIFIED or final_severity(ledger, fid) not in allowed:
            continue
        by_owner[owner(ledger["finds"][fid]["where"]) or "lead"].append(fid)
    # Keep each slice's or flow's findings together where they fit in a batch.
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
    for idx, fids in enumerate(batches, 1):
        print(f"SWEEP-{idx}: {len(fids)} findings: {' '.join(fids)}")
    if write_inputs:
        entries, _, _ = read_ledger(folder)
        lines_by_id = defaultdict(list)
        for kind, m, _ in entries:
            if kind in ("FIND", "CITE", "VERDICT", "SEVERITY"):
                lines_by_id[m["id"]].append(m.string)
        inputs_dir = folder / "inputs"
        inputs_dir.mkdir(parents=True, exist_ok=True)
        for idx, fids in enumerate(batches, 1):
            lines = [line for fid in fids for line in lines_by_id.get(fid, [])]
            (inputs_dir / f"SWEEP-{idx}.txt").write_text("\n".join(lines) + ("\n" if lines else ""), encoding="utf-8")
        print(f"wrote {len(batches)} sweep input {'file' if len(batches) == 1 else 'files'} in {inputs_dir}")
    return 0


def dedupe_candidates(args):
    """Lists non-duplicate findings on the same file within a line window, to speed up DUP merging."""
    folder = Path(args.dir)
    window = max(0, getattr(args, "window", DEFAULT_DEDUPE_WINDOW))
    ledger, _, _ = build(folder)
    by_path = defaultdict(list)
    for fid, find in ledger["finds"].items():
        if fid not in ledger["dups"]:
            by_path[find["path"]].append((find["line"], fid, find))
    clusters = []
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
    if not clusters:
        print("no nearby duplicate candidates found")
        return 0
    for path, items in clusters:
        lo, hi = items[0][0], items[-1][0]
        span = f"{lo}" if lo == hi else f"{lo}-{hi}"
        print(f"{path}:{span} ({len(items)} findings):")
        for line, fid, find in items:
            print(f"  {fid} ({find['sev']} {find['cat']}, line {line}): {find['claim']}")
    print(f"{len(clusters)} candidate {'cluster' if len(clusters) == 1 else 'clusters'} (within {window} lines)")
    return 0


def findings_to_verify(ledger):
    """Findings with no verdict yet, by the reviewer that raised them, and the batch; and how many already have one."""
    own, batch, done = defaultdict(list), [], 0
    for fid, find in sorted(ledger["finds"].items(), key=lambda item: finding_order(item[0])):
        if fid in ledger["dups"]:
            continue
        if fid in ledger["verdicts"]:
            done += 1
        elif find["sev"] in BATCHED:
            batch.append(fid)
        else:
            own[owner(find["where"]) or "lead"].append(fid)
    return own, batch, done


def spots_to_check(ledger):
    """Each slice's sampled files with no SPOT line yet."""
    spot_files = defaultdict(list)
    chosen = spot_sample(ledger["commit"], ledger["rows"])
    for row in ledger["rows"]:
        if row["path"] in chosen and row["path"] not in ledger["spots"]:
            spot_files[row["slice"]].append(row["path"])
    return spot_files
