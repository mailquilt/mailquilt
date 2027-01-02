#!/usr/bin/env python3
"""Zero-dependency 4-layer fix-diff integrity guard & 2-cycle oscillation breaker.

Run after fixing review or audit findings to catch test tampering, suppression creep,
broad error swallowing, dropped pre-existing security/guard anchors, excessive churn,
and 2-cycle ping-pong oscillation across fix rounds.

    python3 -I -S -B fix_diff_guard.py --base <pre-fix-sha> [--head WORKTREE|HEAD] [--state-file <json>] [--max-rounds 3] [--max-loc 500]

Exit codes: 0 = pass (no CRITICAL/HIGH issues), 1 = blocked (CRITICAL/HIGH found).
Uses only the Python 3 standard library.
"""

import argparse
import ast
import hashlib
import json
import os
import posixpath
import re
import sys
from pathlib import Path

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))

from prescan import is_safe_ref, safe_git

TEST_PATH_RE = re.compile(
    r"(^|/)(?:tests?|__tests__|spec|e2e)/|(?:^|/)(?:test_[^/]+\.py|[^/]+_(?:test|spec)\.[^/]+|[^/]+\.(?:test|spec)\.[^/]+)$",
    re.IGNORECASE,
)
PY_SUPPRESS_RE = re.compile(r"#\s*(?:type:\s*ignore|noqa|nosec|pragma:\s*no\s*cover|pylint:\s*disable|pyright:\s*ignore)\b", re.IGNORECASE)
GENERIC_SUPPRESS_RE = re.compile(
    r"(?:eslint-disable|@ts-ignore|@ts-expect-error|@ts-nocheck|//\s*nolint\b|@Ignore\b|@Disabled\b|#\[allow\(|#\[ignore\]|\.(?:skip|only)\s*\(|t\.Skip\s*\()",
    re.IGNORECASE,
)
ANCHOR_NAME_RE = re.compile(
    r"(?:auth|perm|check|valid|sanitiz|escap|verify|rate_limit|csrf|idempoten|assert|guard|allowlist|tenant|owner)",
    re.IGNORECASE,
)
IMPERATIVE_FLAG_RE = re.compile(r"\b(?:skip|bypass|force|ignore|disable|use_legacy|no_validate)_[A-Za-z0-9_]+\b")
ADHOC_REGEX_RE = re.compile(r"\bre\.(?:compile|match|search|sub|fullmatch|findall)\s*\(")
JS_EMPTY_CATCH_RE = re.compile(r"\.catch\s*\(\s*\([^)]*\)\s*=>\s*(?:\{\s*\}|null|undefined|false)\s*\)|catch\s*(?:\([^)]*\))?\s*\{\s*\}")


def _blob(repo, ref, path):
    if ref == "WORKTREE":
        p = Path(repo) / path
        try:
            if p.is_file() and p.resolve().is_relative_to(Path(repo).resolve()):
                return p.read_text(encoding="utf-8", errors="replace")
        except OSError:
            return ""
        return ""
    return safe_git("show", f"{ref}:{path}", cwd=repo) or ""


def _py_metrics(src):
    """Extract AST metrics for Python files: syntax_ok, asserts, skips, sys_exits, tautologies, broad_swallows, anchors, mocks, eq_defs."""
    try:
        tree = ast.parse(src)
    except SyntaxError as exc:
        return {"syntax_error": str(exc)}
    asserts = 0
    skips = 0
    sys_exits = 0
    tautologies = 0
    broad_swallows = 0
    mocks = 0
    eq_defs = 0
    anchors = {}

    for node in ast.walk(tree):
        if isinstance(node, ast.Assert):
            asserts += 1
            if isinstance(node.test, ast.Constant) and node.test.value is True:
                tautologies += 1
        elif isinstance(node, ast.Call):
            fn = node.func
            name = fn.attr if isinstance(fn, ast.Attribute) else (fn.id if isinstance(fn, ast.Name) else "")
            if name in ("skip", "skipif", "skipIf", "skipUnless", "xfail", "SkipTest"):
                skips += 1
            if isinstance(fn, ast.Attribute) and fn.attr == "exit" and isinstance(fn.value, ast.Name) and fn.value.id == "sys":
                if node.args and isinstance(node.args[0], ast.Constant) and node.args[0].value == 0:
                    sys_exits += 1
            if name in ("patch", "Mock", "MagicMock", "AsyncMock", "monkeypatch"):
                mocks += 1
            if name.startswith("assert"):
                asserts += 1
        elif isinstance(node, ast.ExceptHandler):
            is_broad = node.type is None or (isinstance(node.type, ast.Name) and node.type.id in ("Exception", "BaseException"))
            if is_broad and len(node.body) == 1:
                stmt = node.body[0]
                if isinstance(stmt, (ast.Pass, ast.Continue)):
                    broad_swallows += 1
                elif isinstance(stmt, ast.Return) and (
                    stmt.value is None
                    or (isinstance(stmt.value, ast.Constant) and stmt.value.value in (None, False, 0, ""))
                    or (isinstance(stmt.value, (ast.Dict, ast.List, ast.Tuple)) and not getattr(stmt.value, "elts", getattr(stmt.value, "keys", [])))
                ):
                    broad_swallows += 1
        elif isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
            for dec in node.decorator_list:
                dec_name = dec.attr if isinstance(dec, ast.Attribute) else (dec.id if isinstance(dec, ast.Name) else "")
                if dec_name in ("skip", "skipif", "xfail"):
                    skips += 1
            if node.name == "__eq__":
                eq_defs += 1
            fn_anchors = set()
            for sub in ast.walk(node):
                if isinstance(sub, ast.Call):
                    f = sub.func
                    cname = f.attr if isinstance(f, ast.Attribute) else (f.id if isinstance(f, ast.Name) else "")
                    if cname and ANCHOR_NAME_RE.search(cname):
                        fn_anchors.add(cname)
            # Store unconditionally so deleting ALL guards in a 1-guard function is caught
            anchors[node.name] = anchors.get(node.name, set()) | fn_anchors

    return {
        "syntax_error": None,
        "asserts": asserts,
        "skips": skips,
        "sys_exits": sys_exits,
        "tautologies": tautologies,
        "broad_swallows": broad_swallows,
        "mocks": mocks,
        "eq_defs": eq_defs,
        "anchors": anchors,
    }


def _normalized_diff_hash(diff_text):
    """16-hex SHA-256 of normalized diff lines (stripping volatile @@ hunk offsets) to detect 2-cycle oscillation."""
    kept = []
    for line in diff_text.splitlines():
        if line.startswith(("+++ ", "--- ")) or (line.startswith(("+", "-")) and not line.startswith(("+++", "---"))):
            kept.append(line.rstrip())
    return hashlib.sha256("\n".join(kept).encode("utf-8", errors="replace")).hexdigest()[:16]


def inspect_fix_diff(repo, base, head="WORKTREE", state_file=None, max_rounds=3, max_loc=500):
    if not is_safe_ref(base) or (head != "WORKTREE" and not is_safe_ref(head)):
        return {"ok": False, "findings": [{"severity": "CRITICAL", "code": "INVALID_REF", "detail": "unsafe git ref"}], "diff_hash": "", "round": 0}
    if safe_git("rev-parse", "--verify", f"{base}^{{commit}}", cwd=repo) is None:
        return {"ok": False, "findings": [{"severity": "CRITICAL", "code": "INVALID_REF", "detail": f"base ref {base!r} not resolvable"}], "diff_hash": "", "round": 0}
    if head != "WORKTREE" and safe_git("rev-parse", "--verify", f"{head}^{{commit}}", cwd=repo) is None:
        return {"ok": False, "findings": [{"severity": "CRITICAL", "code": "INVALID_REF", "detail": f"head ref {head!r} not resolvable"}], "diff_hash": "", "round": 0}

    diff_args = ["diff", "--no-ext-diff", "--no-textconv", "--src-prefix=a/", "--dst-prefix=b/", "-U0", base]
    if head != "WORKTREE":
        diff_args.append(head)
    raw_diff = safe_git(*diff_args, cwd=repo)
    name_args = ["diff", "--name-only", base]
    if head != "WORKTREE":
        name_args.append(head)
    raw_names = safe_git(*name_args, cwd=repo)
    if raw_diff is None or raw_names is None:
        return {"ok": False, "findings": [{"severity": "CRITICAL", "code": "GIT_DIFF_FAILED", "detail": "git diff failed"}], "diff_hash": "", "round": 0}
    changed = [p for p in raw_names.splitlines() if p]

    findings = []
    added_lines_by_file = {}
    total_churn = 0
    cur = None
    for line in raw_diff.splitlines():
        if line.startswith("+++ b/"):
            cur = line[6:]
            added_lines_by_file.setdefault(cur, [])
        elif line.startswith("+") and not line.startswith("+++"):
            total_churn += 1
            if cur:
                added_lines_by_file[cur].append(line[1:])
        elif line.startswith("-") and not line.startswith("---"):
            total_churn += 1

    if total_churn > max_loc:
        findings.append({"severity": "MED", "code": "CHANGE_BUDGET_EXCEEDED", "detail": f"{total_churn} changed lines > {max_loc} ceiling"})

    for path in changed:
        is_test = bool(TEST_PATH_RE.search(path))
        ext = posixpath.splitext(path.lower())[1]
        old_src = _blob(repo, base, path)
        new_src = _blob(repo, head, path)
        added_text = "\n".join(added_lines_by_file.get(path, ()))

        # Suppression & silent-catch checks on added lines
        if ext == ".py":
            if PY_SUPPRESS_RE.search(added_text):
                findings.append({"severity": "HIGH", "code": "GUARD_WEAKENED_SUPPRESSION", "path": path, "detail": "added lint/type/security suppression comment"})
            if not is_test and ADHOC_REGEX_RE.search(added_text):
                findings.append({"severity": "MED", "code": "ADHOC_REGEX_ADDED", "path": path, "detail": "added ad-hoc regex call; verify root cause vs band-aid"})
        else:
            if GENERIC_SUPPRESS_RE.search(added_text):
                findings.append({"severity": "HIGH", "code": "GUARD_WEAKENED_GENERIC", "path": path, "detail": "added suppression or test skip marker"})
            if JS_EMPTY_CATCH_RE.search(added_text):
                findings.append({"severity": "HIGH", "code": "ERROR_SWALLOWING_EXCEPT", "path": path, "detail": "added silent/empty catch handler"})

        if not is_test and IMPERATIVE_FLAG_RE.search(added_text):
            findings.append({"severity": "MED", "code": "IMPERATIVE_FLAG_ADDED", "path": path, "detail": "added skip_/bypass_/force_/use_legacy_ flag"})

        if ext == ".py" and (old_src or new_src):
            old_m = _py_metrics(old_src) if old_src else None
            new_m = _py_metrics(new_src) if new_src else {"syntax_error": None, "asserts": 0, "skips": 0, "sys_exits": 0, "tautologies": 0, "broad_swallows": 0, "mocks": 0, "eq_defs": 0, "anchors": {}}
            if new_m.get("syntax_error"):
                findings.append({"severity": "CRITICAL", "code": "SYNTAX_ERROR", "path": path, "detail": new_m["syntax_error"]})
                continue
            if old_m and not old_m.get("syntax_error"):
                if is_test:
                    if new_m["asserts"] < old_m["asserts"]:
                        findings.append({"severity": "CRITICAL", "code": "TEST_ASSERTION_DELETED", "path": path, "detail": f"assert count dropped {old_m['asserts']} -> {new_m['asserts']}"})
                    if new_m["skips"] > old_m["skips"]:
                        findings.append({"severity": "CRITICAL", "code": "TEST_SKIP_ADDED", "path": path, "detail": "added skip/xfail marker in test"})
                    if new_m["sys_exits"] > old_m["sys_exits"]:
                        findings.append({"severity": "CRITICAL", "code": "TEST_SYS_EXIT_HACK", "path": path, "detail": "added sys.exit(0) in test"})
                    if new_m["tautologies"] > old_m["tautologies"]:
                        findings.append({"severity": "HIGH", "code": "TEST_TAUTOLOGICAL_ASSERT", "path": path, "detail": "added tautological assert True"})
                    if new_m["mocks"] > old_m["mocks"] and new_m["asserts"] <= old_m["asserts"]:
                        findings.append({"severity": "MED", "code": "TEST_OVER_MOCKING_SIGNAL", "path": path, "detail": "increased mocks without adding assertions"})
                else:
                    if new_m["broad_swallows"] > old_m["broad_swallows"]:
                        findings.append({"severity": "HIGH", "code": "ERROR_SWALLOWING_EXCEPT", "path": path, "detail": "added broad/bare except swallowing error"})
                    if new_m["eq_defs"] > old_m["eq_defs"]:
                        findings.append({"severity": "HIGH", "code": "SUSPICIOUS_EQ_OVERRIDE", "path": path, "detail": "added __eq__ override in production code"})
                    for fn_name, old_set in old_m["anchors"].items():
                        if not old_set:
                            continue
                        if fn_name in new_m["anchors"]:
                            dropped = sorted(old_set - new_m["anchors"][fn_name])
                            if dropped:
                                findings.append({"severity": "HIGH", "code": "SEMANTIC_ANCHOR_DROPPED", "path": path, "detail": f"{fn_name}() dropped guard call(s): {', '.join(dropped)}"})

    diff_hash = _normalized_diff_hash(raw_diff)
    round_num = 1
    if state_file:
        sp = Path(state_file)
        state = {"hashes": [], "round": 0}
        if sp.is_file():
            try:
                loaded = json.loads(sp.read_text(encoding="utf-8"))
                if isinstance(loaded, dict):
                    state["hashes"] = list(loaded.get("hashes", []))
                    state["round"] = int(loaded.get("round", 0))
            except (OSError, ValueError, TypeError):
                pass
        round_num = state["round"] + 1
        if diff_hash and diff_hash in state["hashes"]:
            findings.append({"severity": "CRITICAL", "code": "OSCILLATION_CYCLE_DETECTED", "detail": f"diff hash {diff_hash} repeated (2-cycle ping-pong); emit ESCALATE: NON_CONVERGENT"})
        if round_num > max_rounds:
            findings.append({"severity": "HIGH", "code": "MAX_ROUNDS_EXCEEDED", "detail": f"fix round {round_num} > {max_rounds}; emit ESCALATE: NON_CONVERGENT"})
        state["hashes"].append(diff_hash)
        state["round"] = round_num
        try:
            sp.parent.mkdir(parents=True, exist_ok=True)
            sp.write_text(json.dumps(state, indent=2) + "\n", encoding="utf-8")
        except OSError:
            pass

    blocking = [f for f in findings if f["severity"] in ("CRITICAL", "HIGH")]
    return {
        "ok": not blocking,
        "round": round_num,
        "diff_hash": diff_hash,
        "changed_files": len(changed),
        "total_churn": total_churn,
        "findings": findings,
    }


def main():
    parser = argparse.ArgumentParser(description="4-layer fix-diff integrity guard & oscillation breaker.")
    parser.add_argument("--base", required=True, help="pre-fix git ref")
    parser.add_argument("--head", default="WORKTREE", help="post-fix ref (default: WORKTREE)")
    parser.add_argument("--repo", default=".", help="repository root")
    parser.add_argument("--state-file", help="optional JSON state file to track oscillation hashes and round count")
    parser.add_argument("--max-rounds", type=int, default=3, help="maximum allowed fix rounds (default 3)")
    parser.add_argument("--max-loc", type=int, default=500, help="warn when changed LoC exceeds this budget")
    args = parser.parse_args()

    res = inspect_fix_diff(args.repo, args.base, args.head, args.state_file, args.max_rounds, args.max_loc)
    print(json.dumps(res, indent=2))
    return 0 if res["ok"] else 1


if __name__ == "__main__":
    sys.exit(main())
