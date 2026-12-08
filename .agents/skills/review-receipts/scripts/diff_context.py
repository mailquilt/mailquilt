#!/usr/bin/env python3
"""Print fast, deterministic repo context for a code review before hunting starts.

    python3 diff_context.py --base main
    python3 diff_context.py file1.py file2.py

Surfaces what diff-only reading misses:
- changed files (excluding vendored, generated, lock, migration snapshot, installed skill, and binary files)
- files outside the diff that import each changed file (JS/TS incl. workspace packages & @/ aliases, Python, Go)
- sibling files in the same folders for pattern comparison
- changed source files with no test file touched in the diff
- runtime import cycles touching a changed file
- newly added dependencies in package.json and pyproject.toml
- project rule and release-bar files present in the base version

Uses only the Python standard library.
"""

import argparse
import json
import posixpath
import re
import subprocess
import sys
from collections import defaultdict
from pathlib import Path

try:
    import tomllib
except ImportError:  # Python < 3.11
    tomllib = None

SKIPPED_FILES = re.compile(
    r"(^|/)(vendor|vendored|third_party|node_modules|dist|build|out|coverage|__snapshots__)/"
    r"|\.(lock|min\.js|min\.css|map|snap|svg|png|jpe?g|gif|webp|ico|pdf|woff2?|ttf|otf|eot|mp4|mp3|zip|gz|jar|wasm)$"
    r"|(^|/)(package-lock\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb?|go\.sum|Cargo\.lock|poetry\.lock|uv\.lock|Gemfile\.lock|composer\.lock|skills-lock\.json)$"
    r"|\.(pb|generated|gen)\.\w+$"
    r"|(^|/)migrations/(?:.+/)?(?:[^/]*_)?snapshot\.json$"
)

SKILL_LOCK = "skills-lock.json"
SKILL_FOLDERS = (".agents/skills", ".claude/skills")

TEST_FILE = re.compile(
    r"(^|/)(?:tests?|__tests__|browser-tests|e2e|spec)/"
    r"|(?:^|/)(?:[^/]+\.(?:test|spec)\.[^/]+|test_[^/]+\.py|[^/]+_test\.go)$",
    re.IGNORECASE,
)

DOC_OR_CONFIG = re.compile(
    r"\.(?:md|mdx|txt|rst|json|ya?ml|toml|ini|cfg|env|example|lock|css|scss|html)$",
    re.IGNORECASE,
)

RULE_FILES = re.compile(
    r"(^|/)(?:AGENTS\.md|CLAUDE\.md|CONTRIBUTING\.md|REVIEWING\.md|RELEASE[-_]BAR\.md|docs/agents/review\.md|docs/review\.md)$",
    re.IGNORECASE,
)

JS_EXTS = (".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs")
BUILT_FOLDERS = ("dist/", "build/", "lib/", "out/")
JS_IMPORT = re.compile(
    r"""(?:^\s*import\s+(?!type\b)(?:[^'"]+\s+from\s+)?|^\s*export\s+(?!type\b)[^'"]+\s+from\s+|\brequire\s*\(\s*)['"]([^'"]+)['"]""",
    re.MULTILINE,
)
PY_FROM = re.compile(r"^\s*from\s+(\.+[\w.]*|[\w.]+)\s+import\b", re.MULTILINE)
PY_IMPORT = re.compile(r"^\s*import\s+([\w.,\s]+)", re.MULTILINE)
GO_BLOCK = re.compile(r"^import\s*\(([^)]*)\)", re.MULTILINE)
GO_SINGLE = re.compile(r'^import\s+(?:[\w.]+\s+)?"([^"]+)"', re.MULTILINE)
GO_PATH = re.compile(r'"([^"]+)"')
GO_MODULE = re.compile(r"^module\s+(\S+)", re.MULTILINE)


def git(*args, cwd=None):
    result = subprocess.run(["git", *args], cwd=cwd, capture_output=True, text=True, errors="replace", check=False)
    return result.stdout if result.returncode == 0 else None


def read_text(path):
    try:
        return Path(path).read_text(encoding="utf-8", errors="replace")
    except OSError:
        return ""


def locked_skill_prefixes(root, listed):
    """Installed skill folders declared in skills-lock.json, skipped so diff_context doesn't scan third-party skills."""
    prefixes = set()
    for lock in (p for p in listed if posixpath.basename(p) == SKILL_LOCK):
        try:
            skills = json.loads(read_text(root / lock)).get("skills", {})
        except (ValueError, AttributeError):
            continue
        names = skills.keys() if isinstance(skills, dict) else [s.get("name") for s in skills if isinstance(s, dict)]
        base = posixpath.dirname(lock)
        for name in filter(None, names):
            for folder in SKILL_FOLDERS:
                prefixes.add(posixpath.normpath(posixpath.join(base, folder, name)))
    return tuple(sorted(prefixes))


def is_skipped(path, skill_prefixes=()):
    if SKIPPED_FILES.search(path):
        return True
    return any(path == pre or path.startswith(pre + "/") for pre in skill_prefixes)


def changed_files(base, cwd, skill_prefixes=()):
    listings = (
        ("diff", "--name-only", f"{base}..."),
        ("diff", "--name-only"),
        ("diff", "--name-only", "--cached"),
        ("ls-files", "--others", "--exclude-standard"),
    )
    names = set()
    for args in listings:
        out = git(*args, cwd=cwd)
        if out:
            names.update(out.splitlines())
    return sorted(n for n in names if n and not is_skipped(n, skill_prefixes))


def tracked_files(cwd):
    out = git("ls-files", cwd=cwd) or ""
    raw = [p for p in out.splitlines() if p]
    skill_prefixes = locked_skill_prefixes(cwd, raw)
    return [p for p in raw if not is_skipped(p, skill_prefixes)], skill_prefixes


def workspace_packages(root, files):
    """Map workspace package names to (folder, parsed package.json)."""
    packages = {}
    for path in (p for p in files if posixpath.basename(p) == "package.json"):
        try:
            data = json.loads(read_text(root / path))
        except ValueError:
            continue
        if isinstance(data, dict) and isinstance(data.get("name"), str):
            packages[data["name"]] = (posixpath.dirname(path), data)
    return packages


def tsconfig_aliases(root, files):
    """Extract simple prefix aliases (like '@/*' -> 'src/*') from tsconfig.json files."""
    aliases = []
    for path in (p for p in files if posixpath.basename(p) == "tsconfig.json"):
        raw = re.sub(r"//[^\n]*|/\*[\s\S]*?\*/", "", read_text(root / path))
        raw = re.sub(r",(\s*[}\]])", r"\1", raw)
        try:
            data = json.loads(raw)
        except ValueError:
            continue
        paths = (data.get("compilerOptions") or {}).get("paths")
        if not isinstance(paths, dict):
            continue
        folder = posixpath.dirname(path)
        for key, vals in paths.items():
            if not key.endswith("/*") or not isinstance(vals, list) or not vals:
                continue
            target = vals[0]
            if isinstance(target, str) and target.endswith("/*"):
                aliases.append((folder, key[:-1], posixpath.normpath(posixpath.join(folder, target[:-1]))))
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
    clean = target.lstrip("./")
    for folder in BUILT_FOLDERS:
        if clean.startswith(folder):
            return "src/" + clean[len(folder):]
    return clean


def resolve_js_base(base, all_set):
    base = posixpath.normpath(base)
    candidates = [base]
    stem, ext = posixpath.splitext(base)
    if ext in (".js", ".mjs", ".cjs", ".jsx", ".d.ts"):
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
    # Try tsconfig path aliases scoped to this file's folder first.
    for folder, prefix, target_prefix in aliases:
        if (not folder or src.startswith(folder + "/")) and spec.startswith(prefix):
            found = resolve_js_base(posixpath.join(target_prefix, spec[len(prefix):]), all_set)
            if found:
                return found
    # Try workspace packages by name.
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
    else:
        rel = posixpath.join(*mod.split("."))
    for cand in (rel + ".py", posixpath.join(rel, "__init__.py")):
        cand = posixpath.normpath(cand)
        if cand in all_set:
            return cand
    return None


def resolve_go_imports(text, go_modules, go_packages):
    """Resolve Go import paths belonging to repo modules to non-test .go files in that package."""
    specs = []
    for block in GO_BLOCK.findall(text):
        specs.extend(GO_PATH.findall(block))
    specs.extend(GO_SINGLE.findall(text))
    targets = set()
    for spec in specs:
        for mod_name, mod_dir in sorted(go_modules.items(), key=lambda m: -len(m[0])):
            if spec == mod_name or spec.startswith(mod_name + "/"):
                sub = spec[len(mod_name):].lstrip("/")
                pkg_dir = posixpath.normpath(posixpath.join(mod_dir, sub)) if sub else mod_dir
                targets.update(go_packages.get(pkg_dir, ()))
                break
    return targets


def build_import_graph(root, files):
    all_set = set(files)
    packages = workspace_packages(root, files)
    aliases = tsconfig_aliases(root, files)
    go_modules = {}
    for mod in (p for p in files if posixpath.basename(p) == "go.mod"):
        found = GO_MODULE.search(read_text(root / mod))
        if found:
            go_modules[found.group(1)] = posixpath.dirname(mod) or "."
    go_packages = defaultdict(list)
    for path in (p for p in files if p.endswith(".go") and not p.endswith("_test.go")):
        go_packages[posixpath.dirname(path) or "."].append(path)

    edges = defaultdict(set)
    importers = defaultdict(set)
    for path in files:
        full = root / path
        if not full.is_file():
            continue
        if path.endswith(JS_EXTS):
            text = read_text(full)
            for spec in JS_IMPORT.findall(text):
                target = resolve_js(path, spec, all_set, packages, aliases)
                if target and target != path:
                    edges[path].add(target)
                    importers[target].add(path)
        elif path.endswith(".py"):
            text = read_text(full)
            for mod in PY_FROM.findall(text):
                target = resolve_py(path, mod, all_set)
                if target and target != path:
                    edges[path].add(target)
                    importers[target].add(path)
            for line in PY_IMPORT.findall(text):
                for part in line.split(","):
                    mod = part.strip().split(" as ")[0].strip()
                    if mod:
                        target = resolve_py(path, mod, all_set)
                        if target and target != path:
                            edges[path].add(target)
                            importers[target].add(path)
        elif path.endswith(".go") and go_modules:
            text = read_text(full)
            for target in resolve_go_imports(text, go_modules, go_packages):
                if target != path:
                    edges[path].add(target)
                    importers[target].add(path)
    return edges, importers


def find_cycles_touching(edges, targets):
    """Finds simple cycles that include at least one file in `targets`."""
    cycles = []
    seen_cycles = set()
    for start in sorted(targets):
        if start not in edges:
            continue
        stack = [(start, [start])]
        visited_depth = set()
        while stack:
            node, path = stack.pop()
            if len(path) > 8:
                continue
            for nxt in sorted(edges.get(node, ())):
                if nxt == start and len(path) >= 2:
                    key = tuple(sorted(path))
                    if key not in seen_cycles:
                        seen_cycles.add(key)
                        cycles.append(path + [start])
                elif nxt not in path and (nxt, len(path)) not in visited_depth:
                    visited_depth.add((nxt, len(path)))
                    stack.append((nxt, path + [nxt]))
    return cycles


def _pyproject_deps(raw):
    """Extract normalized dependency names from pyproject.toml text (PEP 621 & Poetry)."""
    if not raw:
        return set()
    names = set()
    if tomllib is not None:
        try:
            data = tomllib.loads(raw)
        except ValueError:
            return set()
        proj = data.get("project") or {}
        for item in proj.get("dependencies") or []:
            if isinstance(item, str):
                m = re.match(r"^\s*([A-Za-z0-9._-]+)", item)
                if m:
                    names.add(m.group(1).lower())
        for group in (proj.get("optional-dependencies") or {}).values():
            for item in group or []:
                if isinstance(item, str):
                    m = re.match(r"^\s*([A-Za-z0-9._-]+)", item)
                    if m:
                        names.add(m.group(1).lower())
        poetry = (data.get("tool") or {}).get("poetry") or {}
        for key in (poetry.get("dependencies") or {}):
            if key.lower() != "python":
                names.add(key.lower())
        return names
    # Fallback for Python < 3.11: extract quoted specs inside dependencies = [...]
    for block in re.findall(r"dependencies\s*=\s*\[([^\]]*)\]", raw, re.DOTALL):
        for item in re.findall(r'["\']([A-Za-z0-9._-]+)', block):
            names.add(item.lower())
    return names


def added_dependencies(base, changed, root):
    """Dependencies added to package.json or pyproject.toml files in this diff."""
    added = []
    if not base:
        return added
    for path in changed:
        base_name = posixpath.basename(path)
        if base_name == "package.json":
            old_raw = git("show", f"{base}:{path}", cwd=root)
            new_raw = read_text(root / path)
            try:
                old_pkg = json.loads(old_raw) if old_raw else {}
                new_pkg = json.loads(new_raw) if new_raw else {}
            except ValueError:
                continue
            old_deps = set(old_pkg.get("dependencies", {})) | set(old_pkg.get("devDependencies", {}))
            new_deps = set(new_pkg.get("dependencies", {})) | set(new_pkg.get("devDependencies", {}))
            for dep in sorted(new_deps - old_deps):
                added.append((path, dep))
        elif base_name == "pyproject.toml":
            old_raw = git("show", f"{base}:{path}", cwd=root) or ""
            new_raw = read_text(root / path)
            for dep in sorted(_pyproject_deps(new_raw) - _pyproject_deps(old_raw)):
                added.append((path, dep))
    return added


def main():
    parser = argparse.ArgumentParser(description="Print pre-diff context for a code review.")
    parser.add_argument("--base", help="base git ref (omit when passing explicit files)")
    parser.add_argument("files", nargs="*", help="explicit files to review when there is no base")
    args = parser.parse_args()

    top = git("rev-parse", "--show-toplevel")
    root = Path(top.strip()) if top else Path.cwd()
    all_files, skill_prefixes = tracked_files(root) if top else ([], ())
    changed = changed_files(args.base, root, skill_prefixes) if args.base else sorted(args.files)
    changed_set = set(changed)

    print(f"Changed files ({len(changed)}):")
    for p in changed:
        full = root / p
        loc = sum(1 for _ in open(full, encoding="utf-8", errors="replace")) if full.is_file() else 0
        tag = " [test]" if TEST_FILE.search(p) else ""
        print(f"  {p} ({loc} lines){tag}")

    # Rule / release-bar files in base (or current if no base)
    base_files = (git("ls-tree", "-r", "--name-only", args.base, cwd=root) or "").splitlines() if args.base else all_files
    rules = sorted(p for p in base_files if RULE_FILES.search(p) and not is_skipped(p, skill_prefixes))
    if rules:
        print(f"\nProject rules / release bar ({len(rules)} — read from {args.base or 'repo'}):")
        for r in rules:
            print(f"  {r}")

    if all_files and changed:
        edges, importers = build_import_graph(root, sorted(set(all_files) | changed_set))
        print("\nImporters outside the diff (callers to check):")
        any_imp = False
        for p in changed:
            ext = sorted(i for i in importers.get(p, ()) if i not in changed_set)
            if ext:
                any_imp = True
                shown = ", ".join(ext[:8]) + (f" (+{len(ext) - 8} more)" if len(ext) > 8 else "")
                print(f"  {p} <- {shown}")
        if not any_imp:
            print("  (none found in JS/TS/Python/Go static imports)")

        # Sibling files in the same folders
        by_dir = defaultdict(list)
        for p in all_files:
            if p not in changed_set and not TEST_FILE.search(p) and not DOC_OR_CONFIG.search(p):
                by_dir[posixpath.dirname(p)].append(p)
        print("\nSibling files in changed folders (for pattern comparison):")
        any_sib = False
        for folder in sorted({posixpath.dirname(p) for p in changed if not TEST_FILE.search(p) and not DOC_OR_CONFIG.search(p)}):
            sibs = sorted(by_dir.get(folder, ()))
            if sibs:
                any_sib = True
                shown = ", ".join(sibs[:5]) + (f" (+{len(sibs) - 5} more)" if len(sibs) > 5 else "")
                print(f"  {folder or '.'}/: {shown}")
        if not any_sib:
            print("  (none)")

        # Source files with no test touched
        changed_tests = [p for p in changed if TEST_FILE.search(p)]
        changed_src = [p for p in changed if not TEST_FILE.search(p) and not DOC_OR_CONFIG.search(p)]
        if changed_src and not changed_tests:
            print("\nTest coverage hint:")
            print(f"  {len(changed_src)} source file(s) changed with 0 test files touched in this diff")

        # Runtime import cycles touching changed files
        cycles = find_cycles_touching(edges, changed_set)
        if cycles:
            print(f"\nRuntime import cycles touching changed files ({len(cycles)}):")
            for cyc in cycles[:10]:
                print("  " + " -> ".join(cyc))

        # Added dependencies
        new_deps = added_dependencies(args.base, changed, root)
        if new_deps:
            print(f"\nNew dependencies added ({len(new_deps)}):")
            for pkg_path, dep in new_deps:
                print(f"  {pkg_path}: {dep}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
