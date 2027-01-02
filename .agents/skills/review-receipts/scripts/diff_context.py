#!/usr/bin/env python3
"""Print fast, deterministic blast-radius and repo context for a code review before hunting starts.

    python3 diff_context.py --base main
    python3 diff_context.py file1.py file2.py

Surfaces what diff-only reading misses (zero LLM tokens):
- changed files and line counts (excluding vendored, generated, lock, migration snapshot, installed skill, and binary files)
- project rule and release-bar files present in the base version
- modified/exported symbol names from diff hunks and exact file:line call sites outside the diff
- files outside the diff that import each changed file (JS/TS incl. workspace packages & @/ aliases, Python, Go)
- recent git commits touching changed files (flagging recent fix/revert commits)
- sibling files in changed folders for pattern comparison
- matching test files and repo check commands (typecheck, lint, test) to run in Step 1
- runtime import cycles touching a changed file
- newly added dependencies in package.json and pyproject.toml

Uses only the Python standard library.
"""

import argparse
import hashlib
import json
import math
import posixpath
import re
import sys
from collections import defaultdict
from pathlib import Path

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))

from _polyglot_core import GENERATED_HEADER_RE, MAX_READ_BYTES, build_polyglot_edges, extract_contract_seams, load_toml
from prescan import find_git_root_safe, is_safe_ref, safe_git, scan_repo, strip_untrusted_markup

SKIPPED_FILES = re.compile(
    r"(^|/)(vendor|vendored|third_party|node_modules|dist|build|out|coverage|__snapshots__)/"
    r"|\.(lock|min\.js|min\.css|map|snap|svg|png|jpe?g|gif|webp|ico|pdf|woff2?|ttf|otf|eot|mp4|mp3|zip|gz|jar|wasm)$"
    r"|(^|/)(package-lock\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb?|go\.sum|Cargo\.lock|poetry\.lock|uv\.lock|Gemfile\.lock|composer\.lock|skills-lock\.json)$"
    r"|\.(pb|generated|gen)\.\w+$"
    r"|(^|/)migrations/(?:.+/)?(?:[^/]*_)?snapshot\.json$"
)

SKILL_LOCK = "skills-lock.json"
SKILL_FOLDERS = (".agents/skills", ".claude/skills")

FIXTURE_PATH = re.compile(r"(^|/)(?:fixtures?|testdata|__fixtures__)/", re.IGNORECASE)

TEST_FILE = re.compile(
    r"(^|/)(?:tests?|__tests__|browser-tests|e2e|spec)/"
    r"|(?:^|/)(?:[^/]+\.(?:test|spec)\.[^/]+|test_[^/]+\.py|[^/]+_test\.go)$",
    re.IGNORECASE,
)

DOC_OR_CONFIG = re.compile(
    r"\.(?:md|mdx|txt|rst|json|ya?ml|toml|ini|cfg|env|example|lock|css|scss|html)$",
    re.IGNORECASE,
)

PURE_DOC_OR_STYLE = re.compile(
    r"\.(?:md|mdx|txt|rst|css|scss)$",
    re.IGNORECASE,
)

CONTROL_PLANE_RE = re.compile(
    r"(?:^|/)(?:AGENTS\.md|CLAUDE\.md|GEMINI\.md|CONTRIBUTING\.md|REVIEWING\.md|RELEASE[-_]BAR\.md|\.gitattributes|\.github/workflows/[^/]+\.ya?ml|package\.json|pyproject\.toml|Cargo\.toml|go\.mod)$",
    re.IGNORECASE,
)

RULE_FILES = re.compile(
    r"(^|/)(?:AGENTS\.md|CLAUDE\.md|GEMINI\.md|CONTRIBUTING\.md|REVIEWING\.md|RELEASE[-_]BAR\.md|docs/agents/review\.md|docs/review\.md)$",
    re.IGNORECASE,
)

JS_EXTS = (".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs")
BUILT_FOLDERS = ("dist/", "build/", "lib/", "out/")
JS_IMPORT_CLAUSE = re.compile(
    r"""(?:^[ \t]*import\s+(?P<imp_type>type\s+)?(?:(?P<imp_clause>[^'";]{1,400}?)\bfrom\s+)?|^[ \t]*export\s+(?P<exp_type>type\s+)?(?P<exp_clause>[^'";]{1,400}?)\bfrom\s+|\b(?:require|import)\s*\(\s*)['"](?P<spec>[^'"\n]+)['"]""",
    re.MULTILINE,
)
TYPE_ONLY_BRACES = re.compile(
    r"^\s*\{\s*type\s+\w+(?:\s+as\s+\w+)?(?:\s*,\s*type\s+\w+(?:\s+as\s+\w+)?)*\s*,?\s*\}\s*$"
)
PY_FROM = re.compile(r"^\s*from\s+(\.+[A-Za-z_][\w.]*|\.+|[A-Za-z_][\w.]*)\s+import\b", re.MULTILINE)
PY_REL_IMPORT = re.compile(r"^\s*from\s+(\.+)\s+import\s+([^\n#]+)", re.MULTILINE)
PY_IMPORT = re.compile(r"^\s*import\s+([\w.,\s]+)", re.MULTILINE)
GO_BLOCK = re.compile(r"^import\s*\(([^)]*)\)", re.MULTILINE)
GO_SINGLE = re.compile(r'^import\s+(?:[\w.]+\s+)?"([^"]+)"', re.MULTILINE)
GO_PATH = re.compile(r'"([^"]+)"')
GO_MODULE = re.compile(r"^module\s+(\S+)", re.MULTILINE)

# Top-level or class/impl member symbols declared in diff hunks (or hunk context headers).
# Allows indented methods (`def`, `fn`, `func`, visibility-prefixed methods) while keeping `const|let|var` top-level only.
SYMBOL_DECL = re.compile(
    r"^(?:"
    r"(?:export\s+(?:default\s+)?|pub(?:\([^)]*\))?\s+)?(?:declare\s+)?(?:async\s+)?"
    r"(?:const|let|var)\s+([A-Za-z_][A-Za-z0-9_]{3,})"
    r"|[ \t]*(?:(?:export\s+(?:default\s+)?|pub(?:\([^)]*\))?\s+|(?:public|private|protected|internal|static|override|virtual|final|abstract|readonly|suspend|extern)\s+)*)"
    r"(?:declare\s+)?(?:async\s+)?"
    r"(?:(?:function\*?|class|interface|type|enum|def|fn|struct|trait)\s+([A-Za-z_][A-Za-z0-9_]{3,})"
    r"|func\s+(?:\([^)]+\)\s*)?([A-Za-z_][A-Za-z0-9_]{3,})"
    r"|(?:[A-Za-z_][A-Za-z0-9_<>,\[\]? ]+\s+)?([A-Za-z_][A-Za-z0-9_]{3,})\s*\([^)]*\)\s*(?::\s*[^={]+)?\s*\{)"
    r")"
)
GENERIC_SYMBOLS = frozenset({
    "main", "init", "setup", "teardown", "test", "tests", "default", "config", "options", "props",
    "state", "value", "values", "result", "error", "data", "item", "items", "index", "type", "types",
    "name", "path", "file", "files", "text", "lines", "count", "start", "stop", "close", "open",
    "constructor", "toString", "valueOf", "prototype", "catch", "while", "switch", "return", "else",
})

# Single-pass string-aware JS/TS/Go/JSONC comment stripper: strings stay untouched so globs like "@/*" and "src/**/*" survive.
JS_TOKEN = re.compile(
    r'"(?:[^"\\\n]|\\.)*"'
    r"|'(?:[^'\\\n]|\\.)*'"
    r"|`(?:[^`\\]|\\.)*`"
    r"|/\*[\s\S]*?\*/"
    r"|(?<!\\)//[^\n]*"
)
PY_COMMENT = re.compile(r"(?m)#[^\n]*")
IMPORT_OR_COMMENT_LINE = re.compile(r"^\s*(?://|/\*|\*|#|import\b|export\b[^;]*\bfrom\b|from\s+\S+\s+import\b)")
SAFE_SKILL_NAME = re.compile(r"^[A-Za-z0-9._-]+$")

CHECK_SCRIPT_KEYS = ("typecheck", "check-types", "type-check", "lint", "check", "test:unit", "test")
MAX_CALLSITE_SYMBOLS = 12
MAX_CALLSITES_PER_SYMBOL = 5

RISK_PATH_RE = re.compile(
    r"(?:^|[/._-])(?:auth\w*|perm\w*|rbac|acl|crypto\w*|token\w*|jwt|session\w*|oauth\w*|saml|payment\w*|billing|invoice\w*|ledger|money|sql|migrat\w*|lock\w*|mutex|cache\w*|webhook\w*|queue\w*|worker\w*|sandbox\w*|secret\w*)(?:$|[/._-])",
    re.IGNORECASE,
)
SANDBOX_CMD_RE = re.compile(r"\b(?:eslint|prettier|knip|vite|vitest|jest|pytest|cargo|make|mypy|go\s+test|go\s+vet|npm|pnpm|yarn|bun)\b", re.IGNORECASE)
SUPPRESSION_ADD_RE = re.compile(
    r"(?:eslint-disable|#\s*(?:noqa|type:\s*ignore|nosec|pylint:\s*disable|pyright:\s*ignore)\b|@ts-ignore|@ts-expect-error|@ts-nocheck|//\s*nolint\b|#\[allow\()",
    re.IGNORECASE,
)
TEST_SKIP_ADD_RE = re.compile(
    r"(?:#\[ignore\]|\.(?:skip|only)\s*\(|pytest\.mark\.skip|unittest\.skip|@Ignore\b|@Disabled\b|t\.Skip\s*\(|sys\.exit\s*\(\s*0\s*\))",
    re.IGNORECASE,
)
DEFENSIVE_GUARD_RE = re.compile(
    r"\b(?:assert\w*|raise|throw|lock|mutex|auth\w*|perm\w*|validat\w*|sanitiz\w*|timeout|retry|tenant\w*|owner\w*|csrf|verify\w*|require_?\w*|ensure_?\w*|check_?\w*)\b|err\s*!=\s*nil|if\s+not\s+\w+\.(?:is_admin|role|owner|tenant|auth)",
    re.IGNORECASE,
)
ENV_KEY_RE = re.compile(
    r"""(?:process\.env\.([A-Z][A-Z0-9_]{2,})|process\.env\[['"]([A-Z][A-Z0-9_]{2,})['"]\]|os\.(?:getenv|environ\.get)\(\s*['"]([A-Z][A-Z0-9_]{2,})['"]|os\.environ\[['"]([A-Z][A-Z0-9_]{2,})['"]\]|os\.Getenv\(\s*"([A-Z][A-Z0-9_]{2,})"|std::env::var\(\s*"([A-Z][A-Z0-9_]{2,})")"""
)
ENV_STOP_KEYS = frozenset({"PATH", "HOME", "USER", "PWD", "SHELL", "TERM", "LANG", "TZ", "CI", "NODE_ENV", "DEBUG", "PORT", "HOST", "NAME", "TYPE", "TMPDIR"})
CONTRACT_PATH_RE = re.compile(
    r"(?:^|/)(?:\.env[^/]*|docker-compose[^/]*\.ya?ml|compose[^/]*\.ya?ml|Dockerfile[^/]*|[^/]*openapi[^/]*\.(?:ya?ml|json)|[^/]*swagger[^/]*\.(?:ya?ml|json)|schema\.prisma)$|\.(?:sql|graphql|gql|proto|tf)$|(?:^|/)\.github/workflows/[^/]+\.ya?ml$",
    re.IGNORECASE,
)


def git(*args, cwd=None):
    return safe_git(*args, cwd=cwd)


_RESOLVED_ROOT_CACHE = {}


def _resolve_root(root):
    key = str(root)
    res = _RESOLVED_ROOT_CACHE.get(key)
    if res is None:
        res = Path(root).resolve()
        _RESOLVED_ROOT_CACHE[key] = res
    return res


def safe_repo_file(root, rel):
    """Return Path if rel is a regular file contained inside root (blocking symlink escapes)."""
    try:
        full = Path(root) / rel
        if not full.is_file():
            return None
        resolved_root = _resolve_root(root)
        if not full.resolve().is_relative_to(resolved_root):
            return None
        return full
    except OSError:
        return None


def read_text(path):
    try:
        return Path(path).read_text(encoding="utf-8", errors="replace")
    except OSError:
        return ""


def read_bounded_text(path, allow_generated=False):
    """Bounded UTF-8 read (512 KB cap, skips binary and generated files unless allow_generated)."""
    try:
        p = Path(path)
        if p.stat().st_size > MAX_READ_BYTES:
            return ""
        raw = p.read_bytes()
    except OSError:
        return ""
    if b"\x00" in raw[:4096]:
        return ""
    txt = raw.decode("utf-8", errors="replace")
    if not allow_generated:
        head = "\n".join(txt.splitlines()[:5])
        if GENERATED_HEADER_RE.search(head):
            return ""
    return txt


def is_binary_file(path):
    try:
        with open(path, "rb") as handle:
            return b"\x00" in handle.read(4096)
    except OSError:
        return False


def _unquote_git_path(raw):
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
    rest = line[4:]
    if rest.startswith('"'):
        unq = _unquote_git_path(rest.rstrip("\t"))
        return unq[len(prefix):] if unq.startswith(prefix) else unq
    rest = rest.rstrip("\t")
    if rest == "/dev/null":
        return None
    return rest[len(prefix):] if rest.startswith(prefix) else rest


def _split_z(raw):
    return [p for p in (raw or "").split("\0") if p]


def strip_js_comments(text):
    """Removes block and // line comments while preserving string/template literals and line counts."""
    def repl(match):
        tok = match.group(0)
        if tok[0] in ('"', "'", "`"):
            return tok
        if tok.startswith("/*"):
            return "\n" * tok.count("\n") if "\n" in tok else " "
        return ""

    return JS_TOKEN.sub(repl, text)


def strip_py_comments(text):
    return PY_COMMENT.sub("", text)


def locked_skill_prefixes(root, listed):
    """Installed skill folders declared in skills-lock.json (strictly confined inside .agents/skills or .claude/skills)."""
    prefixes = set()
    untracked = _split_z(git("ls-files", "-z", "--others", "--exclude-standard", cwd=root))
    for lock in sorted({p for p in (*listed, *untracked) if posixpath.basename(p) == SKILL_LOCK}):
        full = safe_repo_file(root, lock)
        if not full:
            continue
        try:
            data = json.loads(read_text(full))
        except ValueError:
            continue
        if not isinstance(data, dict):
            continue
        skills = data.get("skills")
        if isinstance(skills, dict):
            names = [k for k in skills.keys() if isinstance(k, str)]
        elif isinstance(skills, list):
            names = [s.get("name") for s in skills if isinstance(s, dict) and isinstance(s.get("name"), str)]
        else:
            continue
        lock_dir = posixpath.dirname(lock)
        for name in names:
            if not SAFE_SKILL_NAME.match(name) or name in (".", ".."):
                continue
            for folder in SKILL_FOLDERS:
                prefixes.add(posixpath.normpath(posixpath.join(lock_dir, folder, name)))
    return tuple(sorted(prefixes))


def is_skipped(path, skill_prefixes=()):
    if SKIPPED_FILES.search(path):
        return True
    return any(path == pre or path.startswith(pre + "/") for pre in skill_prefixes)


def resolve_diff_base(base, head, cwd):
    """Resolve merge-base for 3-dot PR diff; fall back to two-dot base with warning on shallow clones."""
    target = head or "HEAD"
    mb = git("merge-base", base, target, cwd=cwd)
    if mb and mb.strip():
        return mb.strip(), False
    return base, True


def changed_files(base, cwd, skill_prefixes=(), head=None):
    if not is_safe_ref(base) or git("rev-parse", "--verify", f"{base}^{{commit}}", cwd=cwd) is None:
        print(f"error: base ref '{base}' not found or unsafe", file=sys.stderr)
        sys.exit(2)
    if head and (not is_safe_ref(head) or git("rev-parse", "--verify", f"{head}^{{commit}}", cwd=cwd) is None):
        print(f"error: head ref '{head}' not found or unsafe", file=sys.stderr)
        sys.exit(2)
    diff_base, shallow_fallback = resolve_diff_base(base, head, cwd)
    if shallow_fallback:
        print(
            f"warning: no merge-base between '{base}' and '{head or 'HEAD'}' (shallow clone?); falling back to two-dot diff against '{base}'",
            file=sys.stderr,
        )
    names = set()
    if head:
        out = git("diff", "--no-ext-diff", "--no-textconv", "-z", "--name-only", diff_base, head, cwd=cwd)
        if out is None:
            print(f"error: git diff failed for '{base}'..'{head}'", file=sys.stderr)
            sys.exit(2)
        names.update(_split_z(out))
    else:
        # Single unified diff from merge-base (or base) against working tree covers committed + staged + unstaged
        out = git("diff", "--no-ext-diff", "--no-textconv", "-z", "--name-only", diff_base, cwd=cwd)
        if out is None:
            print(f"error: git diff failed against '{base}'", file=sys.stderr)
            sys.exit(2)
        names.update(_split_z(out))
        untracked = git("ls-files", "-z", "--others", "--exclude-standard", cwd=cwd)
        if untracked:
            names.update(_split_z(untracked))
    return sorted(n for n in names if n and not is_skipped(n, skill_prefixes))


def tracked_files(cwd):
    raw = _split_z(git("ls-files", "-z", cwd=cwd))
    skill_prefixes = locked_skill_prefixes(cwd, raw)
    return [p for p in raw if not is_skipped(p, skill_prefixes)], skill_prefixes


def workspace_packages(root, files):
    """Map workspace package names to (folder, parsed package.json)."""
    packages = {}
    for path in (p for p in files if posixpath.basename(p) == "package.json"):
        full = safe_repo_file(root, path)
        if not full:
            continue
        try:
            data = json.loads(read_text(full))
        except ValueError:
            continue
        if isinstance(data, dict) and isinstance(data.get("name"), str):
            packages[data["name"]] = (posixpath.dirname(path), data)
    return packages


def _parse_tsconfig_json(root, path):
    full = safe_repo_file(root, path)
    if not full:
        return None
    raw = strip_js_comments(read_text(full))
    raw = re.sub(r",(\s*[}\]])", r"\1", raw)
    try:
        data = json.loads(raw)
    except ValueError:
        return None
    return data if isinstance(data, dict) else None


def tsconfig_aliases(root, files):
    """Extract simple prefix aliases (like '@/*' -> 'src/*') from tsconfig*.json files, following `extends`."""
    aliases = []
    seen = set()
    tsconfigs = [p for p in files if re.match(r"^tsconfig(?:\.[^/]+)?\.json$", posixpath.basename(p))]
    for path in tsconfigs:
        chain = []
        cur = path
        visited = set()
        while cur and cur not in visited and len(visited) < 5:
            visited.add(cur)
            data = _parse_tsconfig_json(root, cur)
            if not data:
                break
            chain.append((cur, data))
            ext = data.get("extends")
            if isinstance(ext, str) and ext.startswith("."):
                cand = posixpath.normpath(posixpath.join(posixpath.dirname(cur), ext))
                if not cand.endswith(".json"):
                    cand += ".json"
                cur = cand
            else:
                break
        if not chain:
            continue
        folder = posixpath.dirname(path)
        merged_paths = {}
        base_url = None
        base_url_folder = folder
        for cfg_path, data in reversed(chain):
            opts = data.get("compilerOptions")
            if not isinstance(opts, dict):
                continue
            if isinstance(opts.get("baseUrl"), str) and opts["baseUrl"]:
                base_url = opts["baseUrl"]
                base_url_folder = posixpath.dirname(cfg_path)
            if isinstance(opts.get("paths"), dict):
                merged_paths.update(opts["paths"])
        if not merged_paths:
            continue
        base_dir = (
            posixpath.normpath(posixpath.join(base_url_folder, base_url.lstrip("/")))
            if base_url
            else folder
        )
        if base_dir == ".":
            base_dir = ""
        for key, vals in merged_paths.items():
            if not isinstance(key, str) or not key.endswith("/*") or not isinstance(vals, list) or not vals:
                continue
            target = vals[0]
            if isinstance(target, str) and target.endswith("/*"):
                clean_target = target[:-1].lstrip("/")
                entry = (folder, key[:-1], posixpath.normpath(posixpath.join(base_dir, clean_target)))
                if entry not in seen:
                    seen.add(entry)
                    aliases.append(entry)
    return sorted(aliases, key=lambda a: (-len(a[0]), -len(a[1])))


def export_target(value):
    if isinstance(value, str):
        return value
    if isinstance(value, list):
        return next(filter(None, map(export_target, value)), None)
    if isinstance(value, dict):
        for key in ("source", "development", "import", "module", "default", "require", "types"):
            if key in value:
                found = export_target(value[key])
                if found:
                    return found
        for val in value.values():
            found = export_target(val)
            if found:
                return found
    return None


def built_to_source(target):
    clean = target
    while clean.startswith("./"):
        clean = clean[2:]
    clean = posixpath.normpath(clean)
    for folder in BUILT_FOLDERS:
        if clean.startswith(folder):
            return "src/" + clean[len(folder):]
    return clean


def resolve_js_base(base, all_set):
    base = posixpath.normpath(base)
    candidates = [base]
    for decl_ext, repls in ((".d.ts", (".ts", ".tsx")), (".d.mts", (".mts",)), (".d.cts", (".cts",))):
        if base.endswith(decl_ext):
            stem = base[: -len(decl_ext)]
            for rep in repls:
                candidates.append(stem + rep)
            break
    else:
        stem, ext = posixpath.splitext(base)
        if ext in (".js", ".mjs", ".cjs", ".jsx"):
            for rep in (".ts", ".tsx", ".mts", ".cts", ext):
                candidates.append(stem + rep)
    for e in JS_EXTS:
        candidates.append(base + e)
        candidates.append(posixpath.join(base, "index" + e))
    return next((c for c in candidates if c in all_set), None)


def resolve_js(src, spec, all_set, packages=None, aliases=()):
    spec = spec.split("?")[0]
    if spec.startswith("."):
        return resolve_js_base(posixpath.join(posixpath.dirname(src), spec), all_set)
    for folder, prefix, target_prefix in aliases:
        if (not folder or src.startswith(folder + "/")) and spec.startswith(prefix):
            found = resolve_js_base(posixpath.join(target_prefix, spec[len(prefix):]), all_set)
            if found:
                return found
    if packages:
        name = next((n for n in sorted(packages, key=len, reverse=True) if spec == n or spec.startswith(n + "/")), None)
        if name is not None:
            folder, data = packages[name]
            sub = spec[len(name):].lstrip("/")
            exports = data.get("exports")
            wanted = []
            if isinstance(exports, dict) and any(k.startswith(".") for k in exports):
                wanted.append(export_target(exports.get(f"./{sub}" if sub else ".")))
            elif exports is not None and not sub:
                wanted.append(export_target(exports))
            wanted += [sub] if sub else [data.get(k) for k in ("source", "module", "main", "types")]
            wanted += [f"src/{sub or 'index'}", sub or "index"]
            for target in (t for t in wanted if isinstance(t, str)):
                for cand in (target, built_to_source(target)):
                    found = resolve_js_base(posixpath.join(folder, cand), all_set)
                    if found:
                        return found
    return None


def resolve_py(src, mod, all_set):
    if mod.startswith("."):
        dots = len(mod) - len(mod.lstrip("."))
        rest = mod[dots:]
        base = posixpath.dirname(src)
        for _ in range(dots - 1):
            base = posixpath.dirname(base)
        rel = posixpath.join(base, *rest.split(".")) if rest else base
        candidates = (rel + ".py", posixpath.join(rel, "__init__.py"))
    else:
        rel = posixpath.join(*mod.split("."))
        candidates = (
            rel + ".py",
            posixpath.join(rel, "__init__.py"),
            posixpath.join("src", rel + ".py"),
            posixpath.join("src", rel, "__init__.py"),
        )
    for cand in candidates:
        cand = posixpath.normpath(cand)
        if cand in all_set:
            return cand
    return None


def resolve_go_imports(text, go_modules, go_packages):
    """Resolve Go import paths belonging to repo modules to non-test .go files in that package."""
    clean = strip_js_comments(text)
    specs = []
    for block in GO_BLOCK.findall(clean):
        specs.extend(GO_PATH.findall(block))
    specs.extend(GO_SINGLE.findall(clean))
    targets = set()
    for spec in specs:
        for mod_name, mod_dir in sorted(go_modules.items(), key=lambda m: -len(m[0])):
            if spec == mod_name or spec.startswith(mod_name + "/"):
                sub = spec[len(mod_name):].lstrip("/")
                pkg_dir = posixpath.normpath(posixpath.join(mod_dir, sub)) if sub else mod_dir
                targets.update(go_packages.get(pkg_dir, ()))
                break
    return targets


def build_import_graph(root, files, focus_files=None):
    all_set = set(files)
    packages = workspace_packages(root, files)
    aliases = tsconfig_aliases(root, files)
    go_modules = {}
    for mod in (p for p in files if posixpath.basename(p) == "go.mod"):
        full_mod = safe_repo_file(root, mod)
        if not full_mod:
            continue
        found = GO_MODULE.search(read_text(full_mod))
        if found:
            go_modules[found.group(1)] = posixpath.dirname(mod) or "."
    go_packages = defaultdict(list)
    for path in (p for p in files if p.endswith(".go") and not p.endswith("_test.go")):
        go_packages[posixpath.dirname(path) or "."].append(path)

    edges = defaultdict(set)
    importers = defaultdict(set)
    reexports = defaultdict(set)
    for path in files:
        full = safe_repo_file(root, path)
        if not full:
            continue
        if path.endswith(JS_EXTS):
            raw = read_bounded_text(full)
            if not raw:
                continue
            text = strip_js_comments(raw)
            for m in JS_IMPORT_CLAUSE.finditer(text):
                spec = m.group("spec")
                target = resolve_js(path, spec, all_set, packages, aliases)
                if not target or target == path:
                    continue
                importers[target].add(path)
                if m.group("exp_clause") is not None:
                    reexports[path].add(target)
                clause = m.group("imp_clause") or m.group("exp_clause") or ""
                is_type_only = bool(m.group("imp_type") or m.group("exp_type") or TYPE_ONLY_BRACES.match(clause))
                if not is_type_only:
                    edges[path].add(target)
        elif path.endswith(".py"):
            raw = read_bounded_text(full)
            if not raw:
                continue
            text = strip_py_comments(raw)
            for mod in PY_FROM.findall(text):
                target = resolve_py(path, mod, all_set)
                if target and target != path:
                    edges[path].add(target)
                    importers[target].add(path)
            for dots, imported_names in PY_REL_IMPORT.findall(text):
                for part in imported_names.strip("() \t").split(","):
                    sym = part.strip().split(" as ")[0].strip()
                    if sym and re.match(r"^[A-Za-z_]\w*$", sym):
                        target = resolve_py(path, f"{dots}{sym}", all_set)
                        if target and target != path:
                            edges[path].add(target)
                            importers[target].add(path)
                            if posixpath.basename(path) == "__init__.py":
                                reexports[path].add(target)
            for line in PY_IMPORT.findall(text):
                for part in line.split(","):
                    mod = part.strip().split(" as ")[0].strip()
                    if mod:
                        target = resolve_py(path, mod, all_set)
                        if target and target != path:
                            edges[path].add(target)
                            importers[target].add(path)
        elif path.endswith(".go") and go_modules:
            raw = read_bounded_text(full)
            if not raw:
                continue
            for target in resolve_go_imports(raw, go_modules, go_packages):
                if target != path:
                    edges[path].add(target)
                    importers[target].add(path)

    # Propagate 1-hop importers through barrel re-exports (`export * from './price'` / `__init__.py`)
    for barrel, targets in reexports.items():
        barrel_importers = importers.get(barrel)
        if not barrel_importers:
            continue
        for target in targets:
            for caller in barrel_importers:
                if caller != target:
                    importers[target].add(caller)

    # Merge polyglot static edges (Rust, Java/Kotlin, C#, Ruby, C/C++, PHP) with bounded reads
    def _safe_read(rel):
        full = safe_repo_file(root, rel)
        return read_bounded_text(full) if full else ""

    poly_edges, poly_importers = build_polyglot_edges(root, files, safe_read=_safe_read, focus_files=focus_files)
    for src, tgts in poly_edges.items():
        edges[src].update(tgts)
    for tgt, srcs in poly_importers.items():
        importers[tgt].update(srcs)
    return edges, importers


def _match_symbol_name(line):
    m = SYMBOL_DECL.match(line)
    if not m:
        return None
    return next((g for g in m.groups() if g), None)


def extract_changed_symbols(base, changed, root, head=None):
    """Extract modified or enclosing symbol names from diff hunks of non-test source files."""
    by_file = defaultdict(list)
    if not base:
        return by_file
    src_files = [p for p in changed if not TEST_FILE.search(p) and not DOC_OR_CONFIG.search(p)]
    if not src_files:
        return by_file
    diff_base, _ = resolve_diff_base(base, head, root)
    common = ("diff", "--no-ext-diff", "--no-textconv", "-M", "--src-prefix=a/", "--dst-prefix=b/", "-U0")
    lock_excludes = ("--", ".", ":!*.lock", ":!*package-lock.json", ":!*pnpm-lock.yaml", ":!*yarn.lock", ":!*Cargo.lock", ":!*go.sum")
    src_set = set(src_files)
    if head:
        diffs = [git(*common, diff_base, head, *lock_excludes, cwd=root) or ""]
    else:
        diffs = [git(*common, diff_base, *lock_excludes, cwd=root) or ""]
    seen = defaultdict(set)
    touched_in_diff = set()
    for diff in diffs:
        current = None
        old_path = None
        for line in diff.splitlines():
            if line.startswith("diff --git "):
                current = None
                old_path = None
                continue
            if line.startswith("--- "):
                old_path = _parse_diff_header_path(line, "a/")
                continue
            if line.startswith("+++ "):
                parsed = _parse_diff_header_path(line, "b/")
                cand_cur = parsed if parsed is not None else old_path
                current = cand_cur if cand_cur in src_set else None
                if current:
                    touched_in_diff.add(current)
                continue
            if not current:
                continue
            candidate = None
            if line.startswith("@@ "):
                # Hunk header often carries the enclosing function/class signature after the second @@.
                parts = line.split("@@", 2)
                if len(parts) == 3:
                    candidate = parts[2].strip()
            elif (line.startswith("+") and not line.startswith("+++")) or (line.startswith("-") and not line.startswith("---")):
                candidate = line[1:]
            if not candidate:
                continue
            name = _match_symbol_name(candidate)
            if name and name not in GENERIC_SYMBOLS and name not in seen[current]:
                seen[current].add(name)
                by_file[current].append(name)
    # Also extract symbols from truly untracked source files (not pure renames or chmods)
    if not head:
        untracked_set = set(_split_z(git("ls-files", "-z", "--others", "--exclude-standard", cwd=root)))
        for p in src_files:
            if p in touched_in_diff or p not in untracked_set:
                continue
            full = safe_repo_file(root, p)
            if not full:
                continue
            for line in read_bounded_text(full).splitlines():
                name = _match_symbol_name(line)
                if name and name not in GENERIC_SYMBOLS and name not in seen[p]:
                    seen[p].add(name)
                    by_file[p].append(name)
    return by_file


def find_symbol_callsites(root, symbols_by_file, importers, changed_set):
    """Locate exact file:line references to changed symbols inside external importers (skipping import/comment lines)."""
    results = []
    file_cache = {}
    for src_path in sorted(symbols_by_file):
        ext_importers = sorted(i for i in importers.get(src_path, ()) if i not in changed_set)
        if not ext_importers:
            continue
        for sym in symbols_by_file[src_path]:
            if len(results) >= MAX_CALLSITE_SYMBOLS:
                return results
            pat = re.compile(rf"\b{re.escape(sym)}\b")
            hits = []
            for imp in ext_importers:
                if imp not in file_cache:
                    full = safe_repo_file(root, imp)
                    file_cache[imp] = read_bounded_text(full).splitlines() if full else []
                for lineno, text in enumerate(file_cache[imp], 1):
                    if IMPORT_OR_COMMENT_LINE.match(text):
                        continue
                    if pat.search(text):
                        snippet = strip_untrusted_markup(text.strip())
                        if len(snippet) > 90:
                            snippet = snippet[:87] + "..."
                        hits.append(f"{strip_untrusted_markup(imp)}:{lineno}: {snippet}")
                        if len(hits) >= MAX_CALLSITES_PER_SYMBOL:
                            break
                if len(hits) >= MAX_CALLSITES_PER_SYMBOL:
                    break
            if hits:
                results.append((src_path, sym, hits))
    return results


def recent_history(base, changed, root):
    """Recent commits touching the changed files on the base branch, highlighting recent fix/revert commits."""
    if not base or not changed:
        return []
    src = [p for p in changed if not TEST_FILE.search(p)][:25]
    if not src:
        return []
    out = git("log", "-n", "6", "--oneline", base, "--", *src, cwd=root) or ""
    return [line.strip() for line in out.splitlines() if line.strip()]


def matching_tests(changed_src, all_files, importers):
    """Existing test files that import a changed source file or share its base stem."""
    test_files = [p for p in all_files if TEST_FILE.search(p) and not FIXTURE_PATH.search(p)]
    test_set = set(test_files)
    found = set()
    stems = {posixpath.splitext(posixpath.basename(p))[0].lower() for p in changed_src}
    for src in changed_src:
        for imp in importers.get(src, ()):
            if imp in test_set:
                found.add(imp)
    for tf in test_files:
        base = posixpath.basename(tf).lower()
        stem = posixpath.splitext(base)[0]
        norm = re.sub(r"(^test_|[._-](?:test|spec)$)", "", stem)
        if norm and norm in stems:
            found.add(tf)
    return sorted(found)


def _read_base_or_repo(root, rel, base):
    if base:
        out = git("show", f"{base}:{rel}", cwd=root)
        return out if out is not None else ""
    full = safe_repo_file(root, rel)
    return read_text(full) if full else ""


def project_check_commands(root, all_files, base=None):
    """Fast static/unit check commands declared in base (not untrusted PR edits), tagging code-executing tools [sandbox-required]."""
    cmds = []
    pkg_raw = _read_base_or_repo(root, "package.json", base)
    if pkg_raw:
        try:
            data = json.loads(pkg_raw)
        except ValueError:
            data = {}
        scripts = data.get("scripts") if isinstance(data, dict) else None
        if isinstance(scripts, dict):
            runner = "pnpm" if (root / "pnpm-lock.yaml").is_file() else "yarn" if (root / "yarn.lock").is_file() else "npm run"
            for key in CHECK_SCRIPT_KEYS:
                val = scripts.get(key)
                if isinstance(val, str) and val.strip():
                    clean_val = strip_untrusted_markup(" ".join(val.split()))[:100]
                    # All package-manager scripts execute working-tree scripts/pre-hooks/plugins -> always sandbox-required.
                    cmds.append(f"{runner} {key}  # {clean_val} [sandbox-required]")
    py_raw = _read_base_or_repo(root, "pyproject.toml", base)
    if py_raw:
        if "pytest" in py_raw:
            cmds.append("pytest -q [sandbox-required]")
        if "ruff" in py_raw:
            cmds.append("ruff check --no-fix .")
        if "mypy" in py_raw:
            cmds.append("mypy . [sandbox-required]")
    if _read_base_or_repo(root, "go.mod", base):
        cmds.append("CGO_ENABLED=0 GOPROXY=off go vet ./... [sandbox-required]")
        cmds.append("CGO_ENABLED=0 GOPROXY=off go test ./... [sandbox-required]")
    if _read_base_or_repo(root, "Cargo.toml", base):
        cmds.append("CARGO_NET_OFFLINE=true cargo check --locked [sandbox-required]")
    return cmds[:6]


def detect_pinned_runtimes(root):
    """Detect repo-local runtimes for fail-closed verification probes."""
    found = []
    for rel in (".venv/bin/python", "venv/bin/python"):
        if (root / rel).is_file():
            found.append(f"python={rel}")
            break
    if (root / "node_modules" / ".bin").is_dir():
        found.append("node=node_modules/.bin")
    if (root / "go.mod").is_file():
        found.append("go=go.mod")
    if (root / "Cargo.toml").is_file():
        found.append("rust=Cargo.toml")
    return found


def _is_suppression_line(path, body):
    if PURE_DOC_OR_STYLE.search(path):
        return False
    is_test = bool(TEST_FILE.search(path))
    if SUPPRESSION_ADD_RE.search(body):
        if is_test and "@ts-expect-error" in body.lower():
            return False
        return True
    return is_test and bool(TEST_SKIP_ADD_RE.search(body))


def scan_diff_signals(base, changed, root, all_files, head=None):
    """Single diff pass for risk triage, suppression/test-cheat alerts, moved blocks, control-plane edits, and touched env keys."""
    control_plane = [p for p in changed if CONTROL_PLANE_RE.search(p)]
    if not changed:
        return {"churn": {}, "suppressions": [], "dropped_guards": [], "env_keys": set(), "moved_blocks": [], "control_plane": []}
    if not base:
        # Explicit-file review (no --base): treat every line of each passed file as changed
        churn = {}
        env_keys = set()
        suppressions = []
        for p in changed:
            full = safe_repo_file(root, p)
            if full and not is_binary_file(full):
                lines = read_bounded_text(full, allow_generated=True).splitlines()
                churn[p] = len(lines)
                for lineno, body in enumerate(lines, 1):
                    if _is_suppression_line(p, body):
                        suppressions.append(f"{strip_untrusted_markup(p)}:{lineno}: {strip_untrusted_markup(body.strip())[:80]}")
                    for em in ENV_KEY_RE.finditer(body):
                        key = next((g for g in em.groups() if g), None)
                        if key and key not in ENV_STOP_KEYS:
                            env_keys.add((p, lineno, key))
            else:
                churn[p] = 0
        return {
            "churn": churn,
            "suppressions": suppressions[:12],
            "dropped_guards": [],
            "env_keys": env_keys,
            "moved_blocks": [],
            "control_plane": control_plane,
        }
    diff_base, _ = resolve_diff_base(base, head, root)
    common = ("diff", "--no-ext-diff", "--no-textconv", "-M", "--src-prefix=a/", "--dst-prefix=b/", "-U0")
    lock_excludes = ("--", ".", ":!*.lock", ":!*package-lock.json", ":!*pnpm-lock.yaml", ":!*yarn.lock", ":!*Cargo.lock", ":!*go.sum")
    changed_set = set(changed)
    if head:
        raw = git(*common, diff_base, head, *lock_excludes, cwd=root) or ""
    else:
        raw = git(*common, diff_base, *lock_excludes, cwd=root) or ""
    churn = defaultdict(int)
    suppressions = []
    dropped_guards = []
    env_keys = set()
    added_runs = defaultdict(list)
    removed_runs = defaultdict(list)
    touched_in_diff = set()
    cur = None
    prev_old = None
    cur_line = 0
    for line in raw.splitlines():
        if line.startswith("diff --git "):
            cur = None
            prev_old = None
            continue
        if line.startswith("--- "):
            prev_old = _parse_diff_header_path(line, "a/")
            continue
        if line.startswith("+++ "):
            parsed = _parse_diff_header_path(line, "b/")
            cand_cur = parsed if parsed is not None else prev_old
            cur = cand_cur if cand_cur in changed_set else None
            if cur:
                touched_in_diff.add(cur)
            continue
        if line.startswith("@@ "):
            m = re.search(r"\+(\d+)", line)
            cur_line = int(m.group(1)) if m else 0
            continue
        if not cur:
            continue
        if line.startswith("+") and not line.startswith("+++"):
            body = line[1:]
            churn[cur] += 1
            if _is_suppression_line(cur, body):
                suppressions.append(f"{strip_untrusted_markup(cur)}:{cur_line}: {strip_untrusted_markup(body.strip())[:80]}")
            for em in ENV_KEY_RE.finditer(body):
                key = next((g for g in em.groups() if g), None)
                if key and key not in ENV_STOP_KEYS:
                    env_keys.add((cur, cur_line, key))
            norm = " ".join(body.split())
            if len(norm) >= 12:
                added_runs[cur].append((cur_line, norm))
            cur_line += 1
        elif line.startswith("-") and not line.startswith("---"):
            body = line[1:]
            churn[cur] += 1
            if not TEST_FILE.search(cur) and not DOC_OR_CONFIG.search(cur) and DEFENSIVE_GUARD_RE.search(body):
                dropped_guards.append(f"{strip_untrusted_markup(cur)}: removed guard `{strip_untrusted_markup(body.strip())[:70]}`")
            norm = " ".join(body.split())
            if len(norm) >= 12:
                removed_runs[cur].append(norm)

    # Include truly untracked new files as all-added lines (never pure renames or mode-only changes)
    if not head:
        untracked_set = set(_split_z(git("ls-files", "-z", "--others", "--exclude-standard", cwd=root)))
        for p in changed:
            if p in touched_in_diff or p not in untracked_set:
                continue
            full = safe_repo_file(root, p)
            if not full or is_binary_file(full):
                continue
            for lineno, body in enumerate(read_bounded_text(full, allow_generated=True).splitlines(), 1):
                churn[p] += 1
                if _is_suppression_line(p, body):
                    suppressions.append(f"{strip_untrusted_markup(p)}:{lineno}: {strip_untrusted_markup(body.strip())[:80]}")
                for em in ENV_KEY_RE.finditer(body):
                    key = next((g for g in em.groups() if g), None)
                    if key and key not in ENV_STOP_KEYS:
                        env_keys.add((p, lineno, key))
                norm = " ".join(body.split())
                if len(norm) >= 12:
                    added_runs[p].append((lineno, norm))

    # Detect >=3-line exact moved blocks across files
    rem_hashes = {}
    for fpath, rlines in removed_runs.items():
        for i in range(0, max(0, len(rlines) - 2)):
            h = hashlib.sha256("\n".join(rlines[i:i + 3]).encode()).hexdigest()[:12]
            rem_hashes.setdefault(h, fpath)
    moved_blocks = []
    seen_moves = set()
    for fpath, alines in added_runs.items():
        for i in range(0, max(0, len(alines) - 2)):
            h = hashlib.sha256("\n".join(x[1] for x in alines[i:i + 3]).encode()).hexdigest()[:12]
            src = rem_hashes.get(h)
            if src and src != fpath and (src, fpath) not in seen_moves:
                seen_moves.add((src, fpath))
                moved_blocks.append(f"{strip_untrusted_markup(src)} -> {strip_untrusted_markup(fpath)}:{alines[i][0]} (>=3 unchanged lines)")

    # Snapshot churn check: .snap/.golden touched without non-snapshot test assertions
    snap_args = ("diff", "--no-ext-diff", "--no-textconv", "-z", "--name-only", diff_base, head) if head else ("diff", "--no-ext-diff", "--no-textconv", "-z", "--name-only", diff_base)
    raw_names = _split_z(git(*snap_args, cwd=root))
    snaps = [p for p in raw_names if p.endswith((".snap", ".ambr", ".golden"))]
    if snaps and not any(TEST_FILE.search(p) for p in changed):
        suppressions.append(f"snapshot-only test churn ({len(snaps)} file(s): {', '.join(snaps[:3])}) with 0 test files edited")

    return {
        "churn": dict(churn),
        "suppressions": suppressions[:12],
        "dropped_guards": dropped_guards[:8],
        "env_keys": env_keys,
        "moved_blocks": moved_blocks[:8],
        "control_plane": control_plane,
    }


def cross_boundary_contracts(root, env_keys, all_files, changed_set):
    """Map touched env keys against repo contract files and list cross-language seams touching changed files."""
    out = []
    contract_files = [p for p in all_files if CONTRACT_PATH_RE.search(p)]
    if env_keys and contract_files:
        contract_texts = {}
        for cf in contract_files[:80]:
            full = safe_repo_file(root, cf)
            if full:
                contract_texts[cf] = read_bounded_text(full, allow_generated=True)
        seen_keys = set()
        for src, line, key in sorted(env_keys):
            if key in seen_keys:
                continue
            seen_keys.add(key)
            hits = [cf for cf, txt in contract_texts.items() if re.search(rf"\b{re.escape(key)}\b", txt)]
            if hits:
                out.append(f"ENV {key} ({strip_untrusted_markup(src)}:{line}) -> declared in {', '.join(hits[:4])}")
            else:
                out.append(f"ENV {key} ({strip_untrusted_markup(src)}:{line}) -> [observational: absent from .env/compose/CI files]")
    def _safe_read_contract(rel):
        full = safe_repo_file(root, rel)
        return read_bounded_text(full, allow_generated=True) if full else ""

    seams = extract_contract_seams(root, all_files, safe_read=_safe_read_contract, focus_files=changed_set)
    for anchor, paths in sorted(seams.items()):
        if paths & changed_set and len(paths - changed_set) > 0:
            partners = sorted(paths - changed_set)[:4]
            out.append(f"SEAM {anchor} -> partner(s): {', '.join(strip_untrusted_markup(p) for p in partners)}")
            if len(out) >= 14:
                break
    return out[:14]


def cochange_partners(root, changed_set, importers):
    """Temporal-decayed, hub-dampened git co-change partners (skips shallow clones and >30-file commits)."""
    if (git("rev-parse", "--is-shallow-repository", cwd=root) or "").strip() == "true":
        return []
    out = git("log", "--no-merges", "--no-renames", "--first-parent", "--since=180 days ago", "-n", "400", "--format=C %ct", "--name-only", cwd=root)
    if not out:
        return []
    commits = []
    cur_ts, cur_files = 0, []
    for line in out.splitlines():
        if line.startswith("C "):
            if 2 <= len(cur_files) <= 30:
                commits.append((cur_ts, set(cur_files)))
            parts = line.split()
            cur_ts = int(parts[1]) if len(parts) > 1 and parts[1].isdigit() else 0
            cur_files = []
        elif line.strip() and not is_skipped(line.strip()):
            cur_files.append(line.strip())
    if 2 <= len(cur_files) <= 30:
        commits.append((cur_ts, set(cur_files)))
    if not commits:
        return []
    now_ts = max(ts for ts, _ in commits) or 1
    file_freq = defaultdict(int)
    for _, fset in commits:
        for f in fset:
            file_freq[f] += 1
    direct_importers = set()
    for p in changed_set:
        direct_importers.update(importers.get(p, ()))
    scores = defaultdict(float)
    co_counts = defaultdict(int)
    for ts, fset in commits:
        touched = fset & changed_set
        if not touched:
            continue
        days = max(0.0, (now_ts - ts) / 86400.0)
        w = math.exp(-math.log(2.0) * days / 90.0) / math.log2(1.0 + len(fset))
        for partner in fset - changed_set:
            if partner in direct_importers or TEST_FILE.search(partner):
                continue
            co_counts[partner] += 1
            scores[partner] += w
    changed_commits = sum(1 for _, fset in commits if fset & changed_set)
    ranked = []
    for partner, cnt in co_counts.items():
        if cnt < 3:
            continue
        jacc = cnt / max(1, file_freq[partner] + changed_commits - cnt)
        if jacc >= 0.35 or (cnt >= 4 and scores[partner] >= 0.6):
            ranked.append((scores[partner], cnt, jacc, partner))
    ranked.sort(reverse=True)
    return [f"{p} (co-changed {cnt}x, jaccard={j:.2f})" for _, cnt, j, p in ranked[:5]]


DOMAIN_SIGNALS = (
    ("services.md", re.compile(r"(?:^|/)(?:api|routes?|controllers?|handlers?|server|backend|services?|auth|middleware|workers?|jobs?|queues?|webhooks?|cache)(?:/|[._-])", re.IGNORECASE)),
    ("data.md", re.compile(r"\.sql$|(?:^|/)(?:migrations?|db|database|models?|repositor\w*|queries?|prisma|pipelines?|etl|ml|train\w*)(?:/|[._-])|schema\.(?:prisma|rb)$", re.IGNORECASE)),
    ("clients.md", re.compile(r"\.(?:tsx|jsx|vue|svelte|swift|css|scss|html)$|(?:^|/)(?:components?|pages?|views?|screens?|ui|frontend|web|mobile|app)(?:/|[._-])", re.IGNORECASE)),
    ("systems.md", re.compile(r"\.(?:go|rs|c|cc|cpp|cxx|h|hh|hpp|java|kt|kts|cs)$|(?:^|/)(?:concurrency|lock|mutex|worker|runtime|engine|kernel)(?:/|[._-])", re.IGNORECASE)),
    ("infrastructure.md", re.compile(r"(?:^|/)(?:\.github/workflows/|Dockerfile|docker-compose|compose\.|k8s/|helm/|terraform/|deploy/|scripts/|Makefile|package\.json|pyproject\.toml|Cargo\.toml|go\.mod)|\.(?:tf|hcl|sh|bash|zsh)$", re.IGNORECASE)),
    ("interfaces.md", re.compile(r"(?:^|/)(?:cli|sdk|public|exports?|docs/|README\.md|CHANGELOG\.md)|(?:openapi|swagger)|\.(?:proto|graphql|gql|d\.ts)$", re.IGNORECASE)),
    ("ai.md", re.compile(r"(?:^|/)(?:llm|prompts?|agents?|mcp|rag|embed\w*|vector\w*|openai|anthropic|gemini|langchain)(?:/|[._-])", re.IGNORECASE)),
)


def recommend_domain_checklists(changed):
    """Deterministically suggest domain checklists in references/ from changed file paths/extensions."""
    hits = []
    for name, pat in DOMAIN_SIGNALS:
        if any(pat.search(p) for p in changed):
            hits.append(name)
    return hits


def classify_risk(changed, churn, importers, signals):
    """Deterministic risk triage: EARLY_EXIT | CHEAP_LOCALIZED | FRONTIER_MANDATORY + functional clustering hint."""
    prod = [p for p in changed if not TEST_FILE.search(p) and not DOC_OR_CONFIG.search(p)]
    exec_or_infra = [
        p for p in changed
        if not TEST_FILE.search(p) and not PURE_DOC_OR_STYLE.search(p) and p not in prod
    ]
    prod_churn = sum(churn.get(p, 0) for p in prod)
    exec_churn = sum(churn.get(p, 0) for p in exec_or_infra)
    reasons = []

    if signals.get("control_plane"):
        reasons.append(f"control-plane/CI/manifest edit ({', '.join(signals['control_plane'][:3])})")
    if signals["dropped_guards"]:
        reasons.append(f"{len(signals['dropped_guards'])} removed guard line(s)")
    if signals["suppressions"]:
        reasons.append(f"{len(signals['suppressions'])} suppression/test-cheat addition(s)")
    for p in (*prod, *exec_or_infra):
        if RISK_PATH_RE.search(p) or CONTRACT_PATH_RE.search(p):
            reasons.append(f"sensitive/contract path ({p})")
        ext_imp = len([i for i in importers.get(p, ()) if i not in changed])
        if ext_imp >= 5:
            reasons.append(f"hub file ({p}, {ext_imp} external importers)")

    # EARLY_EXIT applies ONLY to pure prose/style changes with zero alerts/control-plane edits
    if not prod and not exec_or_infra and not reasons and all(PURE_DOC_OR_STYLE.search(p) for p in changed):
        return "EARLY_EXIT", 0, ["pure docs/styles only"]

    effective_churn = prod_churn + exec_churn
    if effective_churn > 150:
        reasons.append(f"large diff ({effective_churn} prod/config lines — split into 2–4 functional clusters)")
    if reasons or effective_churn > 50:
        return "FRONTIER_MANDATORY", effective_churn, reasons[:4] or [f"{effective_churn} prod/config lines changed"]
    if not prod and not exec_or_infra:
        test_churn = sum(churn.get(p, 0) for p in changed)
        return "CHEAP_LOCALIZED", test_churn, [f"tests-only change ({test_churn} lines, no suppression alerts)"]
    return "CHEAP_LOCALIZED", effective_churn, [f"localized {effective_churn} prod/config lines, no high-risk triggers"]


def find_cycles_touching(edges, targets, max_steps=5000):
    """Finds simple cycles that include at least one file in `targets` with a hard DFS step cap."""
    cycles = []
    seen_cycles = set()
    for start in sorted(targets):
        if start not in edges:
            continue
        stack = [(start, [start])]
        steps = 0
        while stack and steps < max_steps:
            steps += 1
            node, path = stack.pop()
            if len(path) > 8:
                continue
            for nxt in sorted(edges.get(node, ())):
                if nxt == start and len(path) >= 2:
                    key = tuple(sorted(path))
                    if key not in seen_cycles:
                        seen_cycles.add(key)
                        cycles.append(path + [start])
                elif nxt not in path and len(path) < 8:
                    stack.append((nxt, path + [nxt]))
    return cycles


def _pyproject_deps(raw):
    """Extract normalized dependency names from pyproject.toml text (PEP 621 & Poetry, Python 3.9+ safe)."""
    if not raw:
        return set()
    names = set()
    data = load_toml(raw)
    proj = data.get("project") if isinstance(data, dict) else None
    if isinstance(proj, dict):
        deps = proj.get("dependencies")
        if isinstance(deps, list):
            for item in deps:
                if isinstance(item, str):
                    m = re.match(r"^\s*([A-Za-z0-9._-]+)", item)
                    if m:
                        names.add(m.group(1).lower())
        opt = proj.get("optional-dependencies")
        if isinstance(opt, dict):
            for group in opt.values():
                if isinstance(group, list):
                    for item in group:
                        if isinstance(item, str):
                            m = re.match(r"^\s*([A-Za-z0-9._-]+)", item)
                            if m:
                                names.add(m.group(1).lower())
    tool = data.get("tool") if isinstance(data, dict) else None
    poetry = tool.get("poetry") if isinstance(tool, dict) else None
    pdeps = poetry.get("dependencies") if isinstance(poetry, dict) else None
    if isinstance(pdeps, dict):
        for key in pdeps:
            if isinstance(key, str) and key.lower() != "python":
                names.add(key.lower())
    return names


def _cargo_deps(raw):
    data = load_toml(raw) if raw else {}
    names = set()
    for sec in ("dependencies", "dev-dependencies", "build-dependencies"):
        block = data.get(sec) if isinstance(data, dict) else None
        if isinstance(block, dict):
            names.update(k.lower() for k in block if isinstance(k, str))
    return names


def _pkg_dep_names(pkg):
    if not isinstance(pkg, dict):
        return set()
    names = set()
    for field in ("dependencies", "devDependencies"):
        sec = pkg.get(field)
        if isinstance(sec, dict):
            names.update(k for k in sec if isinstance(k, str))
    return names


def added_dependencies(base, changed, root, head=None):
    """Dependencies added to package.json, pyproject.toml, or Cargo.toml in this diff."""
    added = []
    if not base:
        return added
    diff_base, _ = resolve_diff_base(base, head, root)
    def _new_raw(path):
        if head:
            return git("show", f"{head}:{path}", cwd=root) or ""
        full = safe_repo_file(root, path)
        return read_text(full) if full else ""

    for path in changed:
        base_name = posixpath.basename(path)
        if base_name == "package.json":
            old_raw = git("show", f"{diff_base}:{path}", cwd=root)
            new_raw = _new_raw(path)
            try:
                old_pkg = json.loads(old_raw) if old_raw else {}
                new_pkg = json.loads(new_raw) if new_raw else {}
            except ValueError:
                continue
            for dep in sorted(_pkg_dep_names(new_pkg) - _pkg_dep_names(old_pkg)):
                added.append((path, dep))
        elif base_name == "pyproject.toml":
            old_raw = git("show", f"{diff_base}:{path}", cwd=root) or ""
            new_raw = _new_raw(path)
            for dep in sorted(_pyproject_deps(new_raw) - _pyproject_deps(old_raw)):
                added.append((path, dep))
        elif base_name == "Cargo.toml":
            old_raw = git("show", f"{diff_base}:{path}", cwd=root) or ""
            new_raw = _new_raw(path)
            for dep in sorted(_cargo_deps(new_raw) - _cargo_deps(old_raw)):
                added.append((path, dep))
    return added


def normalize_explicit_files(root, raw_files):
    cwd = Path.cwd().resolve()
    resolved_root = root.resolve()
    out = []
    for raw in raw_files:
        p = Path(raw)
        abs_p = (cwd / p).resolve() if not p.is_absolute() else p.resolve()
        try:
            rel = abs_p.relative_to(resolved_root).as_posix()
        except ValueError:
            rel = posixpath.normpath(raw.replace("\\", "/"))
        out.append(rel)
    return sorted(set(out))


def main():
    parser = argparse.ArgumentParser(description="Print pre-diff blast-radius and context for a code review.")
    parser.add_argument("--base", help="base git ref (omit when passing explicit files)")
    parser.add_argument("--head", help="optional head git ref for historical range review (default: working tree)")
    parser.add_argument("--order", choices=("normal", "reverse"), default="normal", help="file ordering (use reverse for Pass B shuffled-hunk scenario tracing)")
    parser.add_argument("--skip-prescan", action="store_true", help="skip pre-Git security/concealment scan")
    parser.add_argument("files", nargs="*", help="explicit files to review when there is no base")
    args = parser.parse_args()

    cwd = Path.cwd()
    if not args.skip_prescan:
        pre = scan_repo(find_git_root_safe(cwd))
        if not pre["git_safe_to_invoke"]:
            print("PRESCAN BLOCKED: hostile .git/config or repo structure detected — do NOT invoke git!", file=sys.stderr)
            for h in pre["git_hazards"][:10]:
                print(f"  [{h['severity']}] {h['code']} {h.get('path', '')} {h.get('key', '')}", file=sys.stderr)
            return 2
        if pre["truncated"]:
            print(f"Prescan warning: [TRUNCATED at {pre['scanned_files']} files — repo exceeds default pre-scan ceiling]")
        if pre["concealment"] or pre["fs_hazards"]:
            print(f"Prescan security alerts ({len(pre['concealment'])} concealment, {len(pre['fs_hazards'])} fs hazards):")
            for item in (pre["concealment"] + pre["fs_hazards"])[:8]:
                print(f"  [{item.get('severity', 'HIGH')}] {item['code']} {strip_untrusted_markup(item.get('path', ''))} {strip_untrusted_markup(item.get('detail', ''))}".rstrip())
            print()

    top = git("rev-parse", "--show-toplevel")
    root = Path(top.strip()) if top else cwd
    all_files, skill_prefixes = tracked_files(root) if top else ([], ())
    changed = changed_files(args.base, root, skill_prefixes, head=args.head) if args.base else normalize_explicit_files(root, args.files)
    if args.order == "reverse":
        changed = list(reversed(changed))
    changed_set = set(changed)

    print(f"Changed files ({len(changed)}):")
    for p in changed:
        loc = 0
        binary_tag = ""
        if args.head:
            content = git("show", f"{args.head}:{p}", cwd=root)
            if content is not None:
                if "\x00" in content[:4096]:
                    binary_tag = " [binary]"
                else:
                    loc = len(content.splitlines())
        else:
            full = safe_repo_file(root, p)
            if full:
                if is_binary_file(full):
                    binary_tag = " [binary]"
                else:
                    try:
                        with open(full, encoding="utf-8", errors="replace") as handle:
                            loc = sum(1 for _ in handle)
                    except OSError:
                        loc = 0
        tag = " [test]" if TEST_FILE.search(p) else ""
        print(f"  {strip_untrusted_markup(p)} ({loc} lines){tag}{binary_tag}")

    base_files = _split_z(git("ls-tree", "-r", "-z", "--name-only", args.base, cwd=root)) if args.base else all_files
    rules = sorted(p for p in base_files if RULE_FILES.search(p) and not is_skipped(p, skill_prefixes) and not FIXTURE_PATH.search(p))
    if rules:
        print(f"\nProject rules / release bar ({len(rules)} — read from {args.base or 'repo'}):")
        for r in rules:
            print(f"  {strip_untrusted_markup(r)}")

    checks = project_check_commands(root, all_files, base=args.base)
    if checks:
        print(f"\nFast repo checks (from {args.base or 'repo'} — run safe static/targeted checks in Step 1):")
        for cmd in checks:
            print(f"  {cmd}")

    if changed:
        edges, importers = build_import_graph(root, sorted(set(all_files) | changed_set), focus_files=changed_set) if all_files else (defaultdict(set), defaultdict(set))
        if all_files:
            print("\nImporters outside the diff (callers to check):")
            any_imp = False
            for p in changed:
                ext = sorted(i for i in importers.get(p, ()) if i not in changed_set)
                if ext:
                    any_imp = True
                    shown = ", ".join(strip_untrusted_markup(x) for x in ext[:8]) + (f" (+{len(ext) - 8} more)" if len(ext) > 8 else "")
                    print(f"  {strip_untrusted_markup(p)} <- {shown}")
            if not any_imp:
                print("  (none found in static imports)")

            # Symbol-level call sites outside the diff
            symbols = extract_changed_symbols(args.base, changed, root, head=args.head)
            callsites = find_symbol_callsites(root, symbols, importers, changed_set)
            if callsites:
                print("\nChanged symbol call sites outside the diff:")
                for src_path, sym, hits in callsites:
                    print(f"  {strip_untrusted_markup(src_path)} :: {sym}")
                    for hit in hits:
                        print(f"    {hit}")

            # Recent git history on changed files
            history = recent_history(args.base, changed, root)
            if history:
                print(f"\nRecent commits on changed files ({args.base}):")
                for row in history:
                    print(f"  {strip_untrusted_markup(row)}")

        # Risk triage, domain checklists, suppressions/test-cheats, moved blocks, cross-boundary contracts, co-change partners
        signals = scan_diff_signals(args.base, changed, root, all_files, head=args.head)
        risk_tier, prod_churn, risk_reasons = classify_risk(changed, signals["churn"], importers, signals)
        print(f"\nRisk triage: {risk_tier} ({prod_churn} prod changed lines)")
        if risk_reasons:
            print("  " + "; ".join(risk_reasons))
        domain_lists = recommend_domain_checklists(changed)
        if domain_lists:
            print(f"  Domain checklists: {', '.join(domain_lists)}")
        runtimes = detect_pinned_runtimes(root)
        if runtimes:
            print(f"  Pinned runtimes: {', '.join(runtimes)}")
        if signals.get("control_plane"):
            print("\nControl-plane / CI / manifest files modified:")
            for cp in signals["control_plane"]:
                print(f"  {strip_untrusted_markup(cp)}")
        if signals["suppressions"]:
            print("\nSuppression / test-cheat alerts in diff (+ lines):")
            for row in signals["suppressions"]:
                print(f"  {row}")
        if signals["dropped_guards"]:
            print("\nRemoved defensive guard lines (- lines):")
            for row in signals["dropped_guards"]:
                print(f"  {row}")
        if signals["moved_blocks"]:
            print("\nMoved code blocks (unchanged >=3-line spans):")
            for row in signals["moved_blocks"]:
                print(f"  [MOVED] {row}")
        contracts = cross_boundary_contracts(root, signals["env_keys"], sorted(set(all_files) | changed_set), changed_set)
        if contracts:
            print("\nCross-boundary contracts & polyglot seams:")
            for row in contracts:
                print(f"  {row}")

        if all_files:
            cochanges = cochange_partners(root, changed_set, importers)
            if cochanges:
                print("\nHistorical co-change partners missing from diff:")
                for row in cochanges:
                    print(f"  {strip_untrusted_markup(row)}")

            # Sibling files in the same folders
            by_dir = defaultdict(list)
            for p in all_files:
                if p not in changed_set and not TEST_FILE.search(p) and not DOC_OR_CONFIG.search(p):
                    by_dir[posixpath.dirname(p)].append(p)
            changed_dirs = {posixpath.dirname(p) for p in changed if not TEST_FILE.search(p) and not DOC_OR_CONFIG.search(p)}
            print("\nSibling files in changed folders (for pattern comparison):")
            any_sib = False
            for folder in sorted(changed_dirs):
                sibs = sorted(by_dir.get(folder, ()))
                if sibs:
                    any_sib = True
                    shown = ", ".join(strip_untrusted_markup(x) for x in sibs[:5]) + (f" (+{len(sibs) - 5} more)" if len(sibs) > 5 else "")
                    print(f"  {folder or '.'}/: {shown}")
            if not any_sib:
                print("  (none)")

            changed_src_set = {p for p in changed if not TEST_FILE.search(p) and not DOC_OR_CONFIG.search(p)}
            imported_targets = {
                target
                for target, srcs in importers.items()
                if not TEST_FILE.search(target) and not DOC_OR_CONFIG.search(target) and (srcs & changed_src_set)
            } | {
                target
                for p in changed_src_set
                for target in edges.get(p, ())
                if not TEST_FILE.search(target) and not DOC_OR_CONFIG.search(target)
            }
            dir_import_counts = defaultdict(int)
            for t in imported_targets:
                d = posixpath.dirname(t)
                if d not in changed_dirs:
                    dir_import_counts[d] += 1
            imported_dirs = sorted(dir_import_counts, key=lambda d: (-dir_import_counts[d], d))
            imported_sib_lines = []
            for folder in imported_dirs:
                sibs = sorted(p for p in by_dir.get(folder, ()) if p not in imported_targets)
                if sibs:
                    shown = ", ".join(strip_untrusted_markup(x) for x in sibs[:5]) + (f" (+{len(sibs) - 5} more)" if len(sibs) > 5 else "")
                    imported_sib_lines.append(f"  {folder or '.'}/: {shown}")
                    if len(imported_sib_lines) >= 8:
                        break
            if imported_sib_lines:
                print("\nSibling files in imported domain folders (check for existing helpers/rules):")
                for row in imported_sib_lines:
                    print(row)

            # Matching test files & test coverage hint
            changed_tests = [p for p in changed if TEST_FILE.search(p)]
            changed_src = [p for p in changed if not TEST_FILE.search(p) and not DOC_OR_CONFIG.search(p)]
            related_tests = matching_tests(changed_src, all_files, importers)
            if related_tests:
                shown = ", ".join(strip_untrusted_markup(x) for x in related_tests[:8]) + (f" (+{len(related_tests) - 8} more)" if len(related_tests) > 8 else "")
                print(f"\nRelated test files ({len(related_tests)}):")
                print(f"  {shown}")
            if changed_src and not changed_tests:
                print("\nTest coverage hint:")
                print(f"  {len(changed_src)} source file(s) changed with 0 test files touched in this diff")

            # Runtime import cycles touching changed files
            cycles = find_cycles_touching(edges, changed_set)
            if cycles:
                print(f"\nRuntime import cycles touching changed files ({len(cycles)}):")
                for cyc in cycles[:10]:
                    print("  " + " -> ".join(strip_untrusted_markup(x) for x in cyc))

            # Added dependencies
            new_deps = added_dependencies(args.base, changed, root, head=args.head)
            if new_deps:
                print(f"\nNew dependencies added ({len(new_deps)}):")
                for pkg_path, dep in new_deps:
                    print(f"  {strip_untrusted_markup(pkg_path)}: {strip_untrusted_markup(dep)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
