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
    r"(?:eslint-disable|@ts-ignore|@ts-expect-error|@ts-nocheck|//\s*nolint\b|#\[allow\()",
    re.IGNORECASE,
)
GENERIC_TEST_SKIP_RE = re.compile(
    r"(?:@Ignore\b|@Disabled\b|#\[ignore\]|\.(?:skip|only)\s*\(|t\.Skip\s*\()",
    re.IGNORECASE,
)
ANCHOR_NAME_RE = re.compile(
    r"(?:auth|perm|check|valid|sanitiz|escap|verify|rate_limit|csrf|idempoten|assert|guard|allowlist|tenant|owner)",
    re.IGNORECASE,
)
IMPERATIVE_FLAG_RE = re.compile(r"\b(?:skip|bypass|force|ignore|disable|use_legacy|no_validate)_[A-Za-z0-9_]+\b")
ADHOC_REGEX_RE = re.compile(r"\bre\.(?:compile|match|search|sub|fullmatch|findall)\s*\(")
JS_EMPTY_CATCH_RE = re.compile(r"\.catch\s*\(\s*\([^)]*\)\s*=>\s*(?:\{\s*\}|null|undefined|false)\s*\)|catch\s*(?:\([^)]*\))?\s*\{\s*\}")
NON_PY_ASSERT_RE = re.compile(
    r"\b(?:expect\s*\(|assert(?:Equals|True|False|NotNull|Null|Throws|That|Same|ArrayEquals|DeepEqual|StrictEqual|Equal|NotEqual)?\s*\(|assert\s*\.\s*\w+|require\s*\.\s*\w+|t\s*\.\s*(?:Error|Errorf|Fatal|Fatalf|Fail|FailNow)\s*\(|Assert\s*\.\s*\w+|assert(?:_eq|_ne)?!\s*\()"
)
SKIPPED_CHURN_RE = re.compile(
    r"(^|/)(?:vendor|vendored|third_party|node_modules|\.venv|venv|dist|build|out|coverage|__snapshots__)/"
    r"|\.(?:lock|min\.js|min\.css|map|snap|svg|png|jpe?g|gif|webp|ico|pdf|woff2?|ttf|otf|eot|mp4|mp3|zip|gz|jar|wasm)$"
    r"|(^|/)(?:package-lock\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb?|go\.sum|Cargo\.lock|poetry\.lock|uv\.lock|Gemfile\.lock|composer\.lock|skills-lock\.json)$"
    r"|\.(?:pb|generated|gen)\.\w+$"
)


def _unquote_git_path(raw):
    """Unescape git C-quoted paths and strip trailing tab markers."""
    s = raw
    if len(s) >= 2 and s[0] == '"' and s[-1] == '"':
        inner = s[1:-1]
        buf = bytearray()
        i = 0
        esc = {"a": 7, "b": 8, "t": 9, "n": 10, "v": 11, "f": 12, "r": 13, '"': 34, "\\": 92}
        while i < len(inner):
            if inner[i] == "\\" and i + 1 < len(inner):
                nxt = inner[i + 1]
                if nxt in "01234567" and i + 3 < len(inner) and all(c in "01234567" for c in inner[i + 1 : i + 4]):
                    buf.append(int(inner[i + 1 : i + 4], 8))
                    i += 4
                elif nxt in esc:
                    buf.append(esc[nxt])
                    i += 2
                else:
                    buf.extend(nxt.encode("utf-8"))
                    i += 2
            else:
                buf.extend(inner[i].encode("utf-8"))
                i += 1
        return buf.decode("utf-8", errors="replace")
    return s.rstrip("\t")


def _parse_diff_header_path(line, prefix):
    """Extract path from `+++ b/...` or `+++ \"b/...\"` diff header lines."""
    rest = line[4:]
    if rest.startswith('"'):
        unq = _unquote_git_path(rest.rstrip("\t"))
        return unq[len(prefix):] if unq.startswith(prefix) else unq
    rest = rest.rstrip("\t")
    if rest == "/dev/null":
        return None
    return rest[len(prefix):] if rest.startswith(prefix) else rest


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


def _is_falsy_return(stmt):
    return isinstance(stmt, ast.Return) and (
        stmt.value is None
        or (isinstance(stmt.value, ast.Constant) and stmt.value.value in (None, False, 0, ""))
        or (isinstance(stmt.value, (ast.Dict, ast.List, ast.Tuple)) and not getattr(stmt.value, "elts", getattr(stmt.value, "keys", [])))
    )


def _is_tautological_test(test_node):
    if isinstance(test_node, ast.Constant):
        return bool(test_node.value)
    if isinstance(test_node, ast.Compare) and len(test_node.ops) == 1 and len(test_node.comparators) == 1:
        left, op, right = test_node.left, test_node.ops[0], test_node.comparators[0]
        if isinstance(left, ast.Constant) and isinstance(right, ast.Constant):
            if isinstance(op, (ast.Eq, ast.Is)) and left.value == right.value:
                return True
            if isinstance(op, (ast.NotEq, ast.IsNot)) and left.value != right.value:
                return True
    return False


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
    tautology_lines = set()
    broad_swallows = 0
    mocks = 0
    eq_defs = 0
    anchors = {}
    all_anchors = set()

    for node in ast.walk(tree):
        if isinstance(node, ast.Assert):
            asserts += 1
            if _is_tautological_test(node.test):
                tautologies += 1
                if hasattr(node, "lineno"):
                    tautology_lines.add(node.lineno)
        elif isinstance(node, ast.Call):
            fn = node.func
            name = fn.attr if isinstance(fn, ast.Attribute) else (fn.id if isinstance(fn, ast.Name) else "")
            if name in ("skip", "skipif", "skipIf", "skipUnless", "xfail", "SkipTest"):
                skips += 1
            is_exit_zero = False
            if isinstance(fn, ast.Attribute) and fn.attr in ("exit", "_exit") and isinstance(fn.value, ast.Name) and fn.value.id in ("sys", "os"):
                is_exit_zero = not node.args or (isinstance(node.args[0], ast.Constant) and node.args[0].value == 0)
            elif isinstance(fn, ast.Name) and fn.id in ("exit", "quit", "_exit"):
                is_exit_zero = not node.args or (isinstance(node.args[0], ast.Constant) and node.args[0].value == 0)
            if is_exit_zero:
                sys_exits += 1
            if name in ("patch", "Mock", "MagicMock", "AsyncMock", "monkeypatch"):
                mocks += 1
            if name.startswith("assert"):
                asserts += 1
            if name and ANCHOR_NAME_RE.search(name):
                all_anchors.add(name)
        elif isinstance(node, ast.ExceptHandler):
            is_broad = node.type is None or (
                isinstance(node.type, ast.Name) and node.type.id in ("Exception", "BaseException")
            ) or (
                isinstance(node.type, ast.Tuple)
                and any(isinstance(elt, ast.Name) and elt.id in ("Exception", "BaseException") for elt in node.type.elts)
            )
            if is_broad and node.body:
                has_raise = any(isinstance(sub, ast.Raise) for sub in ast.walk(node))
                if not has_raise:
                    last = node.body[-1]
                    if isinstance(last, (ast.Pass, ast.Continue)) or _is_falsy_return(last):
                        broad_swallows += 1
        elif isinstance(node, ast.ClassDef):
            for dec in node.decorator_list:
                dec_name = dec.attr if isinstance(dec, ast.Attribute) else (dec.id if isinstance(dec, ast.Name) else "")
                if dec_name in ("skip", "skipif", "skipIf", "skipUnless", "xfail"):
                    skips += 1
        elif isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
            for dec in node.decorator_list:
                dec_name = dec.attr if isinstance(dec, ast.Attribute) else (dec.id if isinstance(dec, ast.Name) else "")
                if dec_name in ("skip", "skipif", "skipIf", "skipUnless", "xfail"):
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
        "tautology_lines": tautology_lines,
        "broad_swallows": broad_swallows,
        "mocks": mocks,
        "eq_defs": eq_defs,
        "anchors": anchors,
        "all_anchors": all_anchors,
    }


def _parse_name_status_z(raw):
    """Parse `git diff -z --name-status -M` into list of (status, old_path, new_path)."""
    if not raw:
        return []
    tokens = raw.split("\0")
    out = []
    i = 0
    while i < len(tokens):
        tok = tokens[i]
        if not tok:
            i += 1
            continue
        code = tok[0]
        if code in ("R", "C") and i + 2 < len(tokens):
            out.append((code, tokens[i + 1], tokens[i + 2]))
            i += 3
        elif i + 1 < len(tokens):
            path = tokens[i + 1]
            out.append((code, path, path))
            i += 2
        else:
            break
    return out


def _normalized_diff_hash(diff_text, untracked_blobs=()):
    """16-hex SHA-256 of normalized diff lines + untracked file contents to detect 2-cycle oscillation."""
    kept = []
    for line in diff_text.splitlines():
        if line.startswith(("+++ ", "--- ")) or (line.startswith(("+", "-")) and not line.startswith(("+++", "---"))):
            kept.append(line.rstrip())
    for upath, content in sorted(untracked_blobs):
        kept.append(f"UNTRACKED {upath}")
        kept.extend(l.rstrip() for l in content.splitlines())
    return hashlib.sha256("\n".join(kept).encode("utf-8", errors="replace")).hexdigest()[:16]


def inspect_fix_diff(repo, base, head="WORKTREE", state_file=None, max_rounds=3, max_loc=500):
    if not is_safe_ref(base) or (head != "WORKTREE" and not is_safe_ref(head)):
        return {"ok": False, "findings": [{"severity": "CRITICAL", "code": "INVALID_REF", "detail": "unsafe git ref"}], "diff_hash": "", "round": 0}
    if safe_git("rev-parse", "--verify", f"{base}^{{commit}}", cwd=repo) is None:
        return {"ok": False, "findings": [{"severity": "CRITICAL", "code": "INVALID_REF", "detail": f"base ref {base!r} not resolvable"}], "diff_hash": "", "round": 0}
    if head != "WORKTREE" and safe_git("rev-parse", "--verify", f"{head}^{{commit}}", cwd=repo) is None:
        return {"ok": False, "findings": [{"severity": "CRITICAL", "code": "INVALID_REF", "detail": f"head ref {head!r} not resolvable"}], "diff_hash": "", "round": 0}

    diff_args = ["diff", "--no-ext-diff", "--no-textconv", "-M", "--src-prefix=a/", "--dst-prefix=b/", "-U0", base]
    if head != "WORKTREE":
        diff_args.append(head)
    raw_diff = safe_git(*diff_args, cwd=repo)
    name_args = ["diff", "--no-ext-diff", "--no-textconv", "-z", "--name-status", "-M", base]
    if head != "WORKTREE":
        name_args.append(head)
    raw_names = safe_git(*name_args, cwd=repo)
    if raw_diff is None or raw_names is None:
        return {"ok": False, "findings": [{"severity": "CRITICAL", "code": "GIT_DIFF_FAILED", "detail": "git diff failed"}], "diff_hash": "", "round": 0}
    changed_entries = _parse_name_status_z(raw_names)
    seen_new = {new_p for _, _, new_p in changed_entries}
    state_resolved = Path(state_file).resolve() if state_file else None
    repo_root_p = Path(repo).resolve()
    untracked_blobs = []
    if head == "WORKTREE":
        untracked_raw = safe_git("ls-files", "-z", "--others", "--exclude-standard", cwd=repo) or ""
        for u in untracked_raw.split("\0"):
            if not u or u in seen_new or SKIPPED_CHURN_RE.search(u):
                continue
            if state_resolved is not None:
                try:
                    if (repo_root_p / u).resolve() == state_resolved:
                        continue
                except OSError:
                    pass
            changed_entries.append(("A", u, u))
            seen_new.add(u)

    findings = []
    added_lines_by_file = {}
    added_line_nums = {}
    total_churn = 0
    cur = None
    prev_old = None
    cur_line = 0
    for line in raw_diff.splitlines():
        if line.startswith("diff --git "):
            cur = None
            prev_old = None
            continue
        if line.startswith("--- "):
            prev_old = _parse_diff_header_path(line, "a/")
            continue
        if line.startswith("+++ "):
            parsed = _parse_diff_header_path(line, "b/")
            cur = parsed if parsed is not None else prev_old
            if cur:
                added_lines_by_file.setdefault(cur, [])
                added_line_nums.setdefault(cur, set())
        elif line.startswith("@@ "):
            m = re.search(r"\+(\d+)", line)
            cur_line = int(m.group(1)) if m else 0
        elif line.startswith("+") and not line.startswith("+++"):
            if cur and not SKIPPED_CHURN_RE.search(cur):
                total_churn += 1
                added_lines_by_file[cur].append(line[1:])
                added_line_nums[cur].add(cur_line)
            cur_line += 1
        elif line.startswith("-") and not line.startswith("---"):
            if cur and not SKIPPED_CHURN_RE.search(cur):
                total_churn += 1

    # Add untracked files as all-added lines
    for status, _old_p, new_p in changed_entries:
        if status == "A" and new_p not in added_lines_by_file:
            src = _blob(repo, head, new_p)
            if src:
                untracked_blobs.append((new_p, src))
                lines = src.splitlines()
                added_lines_by_file[new_p] = lines
                added_line_nums[new_p] = set(range(1, len(lines) + 1))
                if not SKIPPED_CHURN_RE.search(new_p):
                    total_churn += len(lines)

    if total_churn > max_loc:
        findings.append({"severity": "MED", "code": "CHANGE_BUDGET_EXCEEDED", "detail": f"{total_churn} changed lines > {max_loc} ceiling"})

    for status, old_path, path in changed_entries:
        if SKIPPED_CHURN_RE.search(path):
            continue
        is_test = bool(TEST_PATH_RE.search(path))
        ext = posixpath.splitext(path.lower())[1]
        old_src = _blob(repo, base, old_path) if status != "A" else ""
        new_src = _blob(repo, head, path) if status != "D" else ""
        added_text = "\n".join(added_lines_by_file.get(path, ()))
        added_nums = added_line_nums.get(path, set())

        # Suppression & silent-catch checks on added lines
        if ext == ".py":
            if PY_SUPPRESS_RE.search(added_text):
                findings.append({"severity": "HIGH", "code": "GUARD_WEAKENED_SUPPRESSION", "path": path, "detail": "added lint/type/security suppression comment"})
            if not is_test and ADHOC_REGEX_RE.search(added_text):
                findings.append({"severity": "MED", "code": "ADHOC_REGEX_ADDED", "path": path, "detail": "added ad-hoc regex call; verify root cause vs band-aid"})
        else:
            if GENERIC_SUPPRESS_RE.search(added_text):
                findings.append({"severity": "HIGH", "code": "GUARD_WEAKENED_GENERIC", "path": path, "detail": "added lint/type suppression marker"})
            if is_test and GENERIC_TEST_SKIP_RE.search(added_text):
                findings.append({"severity": "HIGH", "code": "GUARD_WEAKENED_GENERIC", "path": path, "detail": "added test skip/ignore marker"})
            if JS_EMPTY_CATCH_RE.search(added_text):
                findings.append({"severity": "HIGH", "code": "ERROR_SWALLOWING_EXCEPT", "path": path, "detail": "added silent/empty catch handler"})
            if is_test and old_src:
                old_asserts = len(NON_PY_ASSERT_RE.findall(old_src))
                new_asserts = len(NON_PY_ASSERT_RE.findall(new_src))
                if new_asserts < old_asserts:
                    findings.append({"severity": "CRITICAL", "code": "TEST_ASSERTION_DELETED", "path": path, "detail": f"test assertion count dropped {old_asserts} -> {new_asserts}"})

        if not is_test and IMPERATIVE_FLAG_RE.search(added_text):
            findings.append({"severity": "MED", "code": "IMPERATIVE_FLAG_ADDED", "path": path, "detail": "added skip_/bypass_/force_/use_legacy_ flag"})

        if ext == ".py" and (old_src or new_src):
            old_m = _py_metrics(old_src) if old_src else None
            new_m = _py_metrics(new_src) if new_src else {"syntax_error": None, "asserts": 0, "skips": 0, "sys_exits": 0, "tautologies": 0, "tautology_lines": set(), "broad_swallows": 0, "mocks": 0, "eq_defs": 0, "anchors": {}, "all_anchors": set()}
            if new_m.get("syntax_error"):
                findings.append({"severity": "CRITICAL", "code": "SYNTAX_ERROR", "path": path, "detail": new_m["syntax_error"]})
                continue
            if is_test:
                if old_m and not old_m.get("syntax_error"):
                    if new_m["asserts"] < old_m["asserts"]:
                        findings.append({"severity": "CRITICAL", "code": "TEST_ASSERTION_DELETED", "path": path, "detail": f"assert count dropped {old_m['asserts']} -> {new_m['asserts']}"})
                    if new_m["skips"] > old_m["skips"]:
                        findings.append({"severity": "CRITICAL", "code": "TEST_SKIP_ADDED", "path": path, "detail": "added skip/xfail marker in test"})
                    if new_m["sys_exits"] > old_m["sys_exits"]:
                        findings.append({"severity": "CRITICAL", "code": "TEST_SYS_EXIT_HACK", "path": path, "detail": "added exit(0) in test"})
                    if (new_m["tautology_lines"] & added_nums) or new_m["tautologies"] > old_m["tautologies"]:
                        findings.append({"severity": "HIGH", "code": "TEST_TAUTOLOGICAL_ASSERT", "path": path, "detail": "added tautological assert"})
                    if new_m["mocks"] > old_m["mocks"] and new_m["asserts"] <= old_m["asserts"]:
                        findings.append({"severity": "MED", "code": "TEST_OVER_MOCKING_SIGNAL", "path": path, "detail": "increased mocks without adding assertions"})
                else:
                    if new_m["skips"] > 0:
                        findings.append({"severity": "CRITICAL", "code": "TEST_SKIP_ADDED", "path": path, "detail": "added skip/xfail marker in new test"})
                    if new_m["sys_exits"] > 0:
                        findings.append({"severity": "CRITICAL", "code": "TEST_SYS_EXIT_HACK", "path": path, "detail": "added exit(0) in new test"})
                    if new_m["tautologies"] > 0:
                        findings.append({"severity": "HIGH", "code": "TEST_TAUTOLOGICAL_ASSERT", "path": path, "detail": "added tautological assert in new test"})
            else:
                old_swallows = old_m["broad_swallows"] if (old_m and not old_m.get("syntax_error")) else 0
                old_eq = old_m["eq_defs"] if (old_m and not old_m.get("syntax_error")) else 0
                if new_m["broad_swallows"] > old_swallows:
                    findings.append({"severity": "HIGH", "code": "ERROR_SWALLOWING_EXCEPT", "path": path, "detail": "added broad/bare except swallowing error"})
                if new_m["eq_defs"] > old_eq:
                    findings.append({"severity": "HIGH", "code": "SUSPICIOUS_EQ_OVERRIDE", "path": path, "detail": "added __eq__ override in production code"})
                if old_m and not old_m.get("syntax_error"):
                    reported_dropped = set()
                    for fn_name, old_set in old_m["anchors"].items():
                        if not old_set:
                            continue
                        if fn_name in new_m["anchors"]:
                            dropped = sorted(old_set - new_m["anchors"][fn_name])
                            if dropped:
                                reported_dropped.update(dropped)
                                findings.append({"severity": "HIGH", "code": "SEMANTIC_ANCHOR_DROPPED", "path": path, "detail": f"{fn_name}() dropped guard call(s): {', '.join(dropped)}"})
                    mod_dropped = sorted((old_m["all_anchors"] - new_m["all_anchors"]) - reported_dropped)
                    if mod_dropped:
                        findings.append({"severity": "HIGH", "code": "SEMANTIC_ANCHOR_DROPPED", "path": path, "detail": f"module dropped guard call(s): {', '.join(mod_dropped)}"})

    diff_hash = _normalized_diff_hash(raw_diff, untracked_blobs) if changed_entries else ""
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
        if changed_entries and diff_hash and diff_hash in state["hashes"]:
            findings.append({"severity": "CRITICAL", "code": "OSCILLATION_CYCLE_DETECTED", "detail": f"diff hash {diff_hash} repeated (2-cycle ping-pong); emit ESCALATE: NON_CONVERGENT"})
        if round_num > max_rounds:
            findings.append({"severity": "HIGH", "code": "MAX_ROUNDS_EXCEEDED", "detail": f"fix round {round_num} > {max_rounds}; emit ESCALATE: NON_CONVERGENT"})
        if diff_hash:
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
        "changed_files": len(changed_entries),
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
