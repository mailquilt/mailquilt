"""inventory.md: facts a reader skims past and a script counts exactly.

It lists what each dependency is used for (supporting package-lock.json, pnpm-lock.yaml and yarn.lock),
what each published package exposes, source files nothing imports, tests with the same body, and
deterministic weak/skipped/self-mocking tests. Each row is a lead to check, not a finding.
"""

import fnmatch
import json
import posixpath
import re
from collections import defaultdict, namedtuple

from links import JS_EXTENSIONS, JS_IMPORT, resolve_package, strip_js_comments_preserve_lines
from shared import read_text

TEST_CALL = re.compile(r"""\b(?:test|it)(?:\.(?:only|concurrent))?\s*\(\s*(['"`])((?:(?!\1).)*)\1\s*,""")
PY_TEST = re.compile(r"^([ \t]*)(?:async[ \t]+)?def[ \t]+(test_\w+)\(self[^)]*\):[^\n]*\n", re.MULTILINE)
PY_FUNC_TEST = re.compile(r"^([ \t]*)(?:async[ \t]+)?def[ \t]+(test_\w+)\s*\(", re.MULTILINE)
TEST_PATH = re.compile(r"(^|/)([\w-]*tests?|__tests__)/|[._-](test|spec)\.[cm]?[jt]sx?$|(^|/)test_[^/]*\.py$|_test\.py$")
CONFIG_FILE = re.compile(r"(^|/)[^/]*\.config\.[cm]?[jt]s$")
TOOL_FILE = re.compile(r"(^|/)[^/]*\.config\.[cm]?[jt]s$|(^|/)(Makefile|justfile|\.pre-commit-config\.yaml|lefthook\.yml)$")
IMPORT_NAMES = re.compile(r"""import\s+(?:type\s+)?([^'";]+?)\s+from\s*['"]([^'"]+)['"]|(?:const|let|var)\s+([^=]+?)\s*=\s*require\(\s*['"]([^'"]+)['"]""")
ENTRY_NAMES = ("index.", "main.", "__init__", "__main__", "server.", "cli.", "app.", "worker.")
ENTRY_PATH = re.compile(r"\.config\.|(^|/)(scripts|bin|migrations|docs?|examples?)/|\.d\.ts$")
NAMING_FILES = ("Dockerfile", "Makefile", "Procfile")
NAMING_EXTENSIONS = (".toml", ".cfg", ".ini", ".yml", ".yaml", ".html", ".htm")
MIN_TEST_BODY = 40
MIN_PACKAGE_FILES = 10

# Deterministic weak-test indicators.
JS_MOCK_CALL = re.compile(r"""\b(?:vi|jest)\.mock\(\s*(['"`])([^'"`]+)\1""")
PY_PATCH_CALL = re.compile(r"""\b(?:mock\.patch|patch)(?:\.object)?\(\s*(['"])([^'"]+)\1""")
JS_SKIP_CALL = re.compile(r"""\b(?:(?:test|it|describe)\.skip|xit|xtest)\s*\(\s*(['"`])((?:(?!\1).)*)\1""")
PY_SKIP_DECORATOR = re.compile(r"^\s*@(?:pytest\.mark\.skip|unittest\.skip)\b", re.MULTILINE)
JS_ASSERTION = re.compile(
    r"\b(?:expect\w*|assert\w*|should|rejects|resolves|toThrow\w*|toEqual\w*|toBe\w*|toContain\w*|toMatch\w*|strictEqual|deepStrictEqual|throws|fail)\b",
    re.IGNORECASE,
)
PY_ASSERTION = re.compile(
    r"\b(?:assert|self\.assert\w+|self\.fail|pytest\.raises|pytest\.warns|pytest\.fail|assert_called\w*|assert_any_call|assert_not_called|assert_has_calls)\b"
)

Dependency = namedtuple(
    "Dependency",
    [
        "manifest",
        "field",
        "name",
        "users",
        "size",
        "elsewhere",
        "uses",
        "may_be_tool",
        "package_files",
    ],
)


def write_inventory(out, commit, root, paths, listed, edges, test_paths=None):
    """Writes inventory.md. Returns (deps, surface, dups, dead, weak) counts for scope's summary."""
    deps = [d for d in dependency_uses(root, paths, listed) if worth_checking(d)]
    dead = unimported(root, paths, listed, edges)
    surface = package_surface(root, paths, listed)
    scan_tests = sorted(set(paths) | set(test_paths or ()))
    dups = duplicate_tests(root, scan_tests)
    weak = weak_tests(root, scan_tests)
    with open(out / "inventory.md", "w", encoding="utf-8") as handle:
        handle.write(f"# Inventory at commit {commit}\n\nCounted by `audit.py scope`. Each row is a lead to check, not a finding.\n\n")
        handle.write("## Dependencies imported by no file, or by one\n\n| package.json | field | dependency | file that imports it | uses there | packages it installs |\n| --- | --- | --- | --- | --- | --- |\n")
        for dep in deps:
            user = _md_cell(dep.users[0]) if dep.users else "none"
            uses = dep.uses if dep.users else "-"
            size = dep.size if dep.size is not None else "?"
            handle.write(f"| {_md_cell(dep.manifest)} | {dep.field} | {_md_cell(dep.name)} | {user} | {uses} | {size} |\n")
        handle.write("\n## Package entry points no file outside the package imports\n\n| package.json | entry | importers outside |\n| --- | --- | --- |\n")
        for kind, manifest, what, users in surface:
            if kind == "entry" and not users:
                handle.write(f"| {_md_cell(manifest)} | {_md_cell(what)} | none |\n")
        handle.write("\n## `export *` in package entry files\n\n")
        handle.writelines(f"- {what}\n" for kind, _, what, _ in surface if kind == "export *")
        handle.write("\n## Test files a package's `files` list ships\n\n")
        handle.writelines(f"- {manifest} {what}: {', '.join(users[:5])}{' and more' if len(users) > 5 else ''}\n" for kind, manifest, what, users in surface if kind == "ships tests")
        handle.write("\n## Source files no file imports and no package.json, script or config names\n\n")
        handle.writelines(f"- {path}\n" for path in dead)
        handle.write("\n## Tests with the same body\n\n")
        for group in dups:
            handle.write("- " + "; ".join(f'{p}:{line} "{name}"' for p, line, name in group) + "\n")
        handle.write("\n## Potentially weak or skipped tests (self-mocking, skipped, or assertionless)\n\n")
        for kind, path, line, detail in weak[:60]:
            handle.write(f"- [{kind}] `{path}:{line}`: {detail}\n")
        if len(weak) > 60:
            handle.write(f"- ... and {len(weak) - 60} more\n")
    entries = sum(1 for kind, *_, users in surface if kind == "entry" and not users)
    others = sum(1 for kind, *_ in surface if kind != "entry")
    return len(deps), entries + others, len(dups), len(dead), len(weak)


def _md_cell(text):
    return " ".join(str(text).replace("|", "/").split())


def is_manifest(path):
    """A package.json of the repo's own, not of an installed dependency."""
    return posixpath.basename(path) == "package.json" and "node_modules/" not in path


# ---------------------------------------------------------------- lockfile parsers (npm, pnpm, yarn)


def _strip_yaml_quotes(text):
    text = text.strip()
    if len(text) >= 2 and text[0] == text[-1] and text[0] in ("'", '"'):
        return text[1:-1]
    return text


def _split_yaml_kv(stripped):
    """Split 'key: value' respecting single/double-quoted keys (so colons inside quotes stay intact)."""
    if stripped and stripped[0] in ("'", '"'):
        q = stripped[0]
        end = stripped.find(q, 1)
        if end > 0:
            colon = stripped.find(":", end + 1)
            if colon > 0:
                return stripped[:colon].strip(), stripped[colon + 1 :].strip()
    if ":" in stripped:
        k, _, v = stripped.partition(":")
        return k.strip(), v.strip()
    return None, None


def _pkg_name_from_pnpm_key(key):
    """Extract package name from pnpm-lock v5/v6/v9 keys ('/lodash/4.17.21', '/lodash@4.17.21', '@scope/pkg@1.2.3(react@18)')."""
    key = _strip_yaml_quotes(key).lstrip("/")
    if "(" in key:
        key = key.split("(", 1)[0]
    if key.startswith("@"):
        idx = key.find("@", 1)
        if idx > 0:
            return key[:idx]
        parts = key.split("/")
        return "/".join(parts[:2]) if len(parts) >= 2 else key
    idx = key.find("@")
    if idx > 0:
        return key[:idx]
    return key.split("/", 1)[0] if "/" in key else key


def parse_pnpm_lock(text):
    """Lightweight stdlib parser for pnpm-lock.yaml (v5, v6 and v9): returns {name: {'deps': set, 'has_bin': bool}}."""
    graph = {}
    section = None
    current_pkg = None
    sub_section = None
    for raw in text.splitlines():
        if not raw.strip() or raw.lstrip().startswith("#"):
            continue
        indent = len(raw) - len(raw.lstrip(" "))
        stripped = raw.strip()
        if indent == 0:
            section = stripped.rstrip(":")
            current_pkg = None
            sub_section = None
            continue
        if section not in ("packages", "snapshots"):
            continue
        if indent == 2:
            key_part, val_part = _split_yaml_kv(stripped)
            if key_part:
                name = _pkg_name_from_pnpm_key(key_part)
                current_pkg = name
                sub_section = None
                graph.setdefault(name, {"deps": set(), "has_bin": False})
                if val_part and "hasBin: true" in val_part:
                    graph[name]["has_bin"] = True
            else:
                current_pkg = None
                sub_section = None
        elif indent == 4 and current_pkg:
            if stripped.startswith("hasBin:") and "true" in stripped:
                graph[current_pkg]["has_bin"] = True
                sub_section = None
            elif stripped.startswith(("dependencies:", "optionalDependencies:")):
                _, _, inline = stripped.partition(":")
                inline = inline.strip()
                if inline.startswith("{") and inline.endswith("}"):
                    for item in inline[1:-1].split(","):
                        if ":" in item:
                            dep_name = _strip_yaml_quotes(item.split(":", 1)[0])
                            if dep_name:
                                graph[current_pkg]["deps"].add(dep_name)
                    sub_section = None
                else:
                    sub_section = "deps"
            else:
                sub_section = None
        elif indent == 6 and current_pkg and sub_section == "deps" and ":" in stripped:
            dep_key, _ = _split_yaml_kv(stripped)
            dep_name = _strip_yaml_quotes(dep_key) if dep_key else ""
            if dep_name:
                graph[current_pkg]["deps"].add(dep_name)
    return graph


def _yarn_header_names(header):
    """Extract package names from Yarn v1/Berry headers, handling quoted multi-descriptors and comma ranges."""
    text = header.strip()
    if len(text) >= 2 and text[0] == text[-1] and text[0] in ("'", '"') and text[0] not in text[1:-1]:
        text = text[1:-1]
    names = set()
    for part in text.split(","):
        part = _strip_yaml_quotes(part.strip())
        if not part:
            continue
        idx = part.find("@", 1) if part.startswith("@") else part.find("@")
        if idx > 0:
            names.add(part[:idx])
    return sorted(names)


def parse_yarn_lock(text):
    """Lightweight parser for yarn.lock v1/berry: returns {name: {'deps': set, 'has_bin': bool}}."""
    graph = {}
    current_names = []
    in_deps = False
    for raw in text.splitlines():
        if not raw.strip() or raw.lstrip().startswith("#"):
            continue
        if not raw[0].isspace() and raw.rstrip().endswith(":"):
            current_names = _yarn_header_names(raw.rstrip()[:-1])
            for name in current_names:
                graph.setdefault(name, {"deps": set(), "has_bin": False})
            in_deps = False
            continue
        indent = len(raw) - len(raw.lstrip(" "))
        stripped = raw.strip()
        if indent == 2:
            in_deps = stripped in ("dependencies:", "optionalDependencies:")
        elif indent >= 4 and in_deps and current_names and stripped:
            dep = _strip_yaml_quotes(stripped.split()[0].rstrip(":"))
            if dep:
                for name in current_names:
                    graph[name]["deps"].add(dep)
    return graph


def graph_closure(graph, name):
    """How many packages installing `name` brings in, from a parsed pnpm/yarn dependency graph."""
    if name not in graph:
        return None
    seen, todo = set(), [name]
    while todo:
        cur = todo.pop()
        if cur in seen or cur not in graph:
            continue
        seen.add(cur)
        for dep in graph[cur]["deps"]:
            if dep not in seen:
                todo.append(dep)
    return len(seen)


# ---------------------------------------------------------------- dependencies


def worth_checking(dep):
    """Whether a dependency is imported by no file, or by one file that uses it lightly."""
    if dep.package_files < MIN_PACKAGE_FILES and (dep.size is None or dep.size < 2):
        return False
    if not dep.users:
        return not (dep.elsewhere or (dep.field == "devDependencies" and dep.may_be_tool))
    lone_user = dep.users[0]
    return not (len(dep.users) > 1 or dep.uses > 3 or CONFIG_FILE.search(lone_user) or TEST_PATH.search(lone_user))


def _repo_js_files(listed):
    """Tracked JS/TS files excluding node_modules, dist/build, vendor and installed skills."""
    skip = re.compile(r"(^|/)(?:vendor|vendored|third_party|node_modules|dist|build|out|coverage|__snapshots__|\.agents/skills|\.claude/skills)/")
    return [p for p in listed if p.endswith(JS_EXTENSIONS) and not skip.search(p)]


def dependency_uses(root, paths, listed):
    """For each dependency each package.json declares: the files in that package that import it, and its install size."""
    npm_lock = {}
    pnpm_graph = {}
    yarn_graph = {}
    if "package-lock.json" in listed:
        try:
            parsed = json.loads(read_text(root / "package-lock.json"))
            npm_lock = parsed if isinstance(parsed, dict) else {}
        except ValueError:
            npm_lock = {}
    elif "pnpm-lock.yaml" in listed:
        pnpm_graph = parse_pnpm_lock(read_text(root / "pnpm-lock.yaml"))
    elif "yarn.lock" in listed:
        yarn_graph = parse_yarn_lock(read_text(root / "yarn.lock"))

    manifests = sorted(p for p in listed if is_manifest(p))
    folders = [posixpath.dirname(m) for m in manifests]
    all_js = sorted(set(p for p in paths if p.endswith(JS_EXTENSIONS)) | set(_repo_js_files(listed)))
    texts = {p: strip_js_comments_preserve_lines(read_text(root / p)) for p in all_js}
    run_text = command_text(root, listed)
    rows = []
    for manifest, folder in zip(manifests, folders):
        try:
            data = json.loads(read_text(root / manifest))
        except ValueError:
            continue
        if not isinstance(data, dict):
            continue
        inner = [f for f in folders if f != folder and (not folder or f.startswith(folder + "/"))]
        mine = [p for p in texts if (not folder or p.startswith(folder + "/")) and not any(p.startswith(f + "/") for f in inner)]
        for field in ("dependencies", "devDependencies", "optionalDependencies"):
            sec = data.get(field)
            if not isinstance(sec, dict):
                continue
            for name in sorted(n for n in sec if isinstance(n, str) and not n.startswith("@types/")):
                spec = re.compile(rf"""(['"]){re.escape(name)}(/[^'"]*)?\1""")
                users = [p for p in mine if spec.search(texts[p]) and any(s == name or s.startswith(name + "/") for _, s in JS_IMPORT.findall(texts[p]))]
                uses = sum(references(texts[p], name) for p in users)
                bins = []
                if npm_lock:
                    pkgs = npm_lock.get("packages")
                    entry = pkgs.get(f"node_modules/{name}") if isinstance(pkgs, dict) else None
                    raw_bin = entry.get("bin") if isinstance(entry, dict) else None
                    if isinstance(raw_bin, dict):
                        bins = [k for k in raw_bin.keys() if isinstance(k, str)]
                    elif isinstance(raw_bin, str) and raw_bin:
                        bins = [name.split("/")[-1]]
                    size = lock_closure(npm_lock, name)
                    may_be_tool = bool(bins)
                elif pnpm_graph:
                    info = pnpm_graph.get(name)
                    size = graph_closure(pnpm_graph, name)
                    may_be_tool = bool(info["has_bin"]) if info else True
                elif yarn_graph:
                    size = graph_closure(yarn_graph, name)
                    may_be_tool = True
                else:
                    size = None
                    may_be_tool = True
                words = [name, name.split("/")[-1], *bins]
                elsewhere = not users and any(re.search(rf"(?<![\w@/-]){re.escape(w)}(?![\w-])", run_text) for w in words)
                rows.append(Dependency(manifest, field, name, users, size, elsewhere, uses, may_be_tool, len(mine)))
    return rows


def command_text(root, listed):
    """Where a tool is used without an import: package.json scripts, CI and config files, as one text."""
    runs = []
    for path in listed:
        if is_manifest(path):
            try:
                data = json.loads(read_text(root / path))
                scripts = data.get("scripts") if isinstance(data, dict) else None
                if isinstance(scripts, dict):
                    runs += [str(v) for v in scripts.values()]
            except (ValueError, AttributeError):
                pass
        elif path.startswith((".github/", ".gitlab", ".circleci/")) or TOOL_FILE.search(path):
            runs.append(read_text(root / path))
    return "\n".join(runs)


def references(text, name):
    """How many times the names a file imports from `name` are used in it, not counting the import."""
    count = 0
    for m in IMPORT_NAMES.finditer(text):
        clause, source = (m.group(1), m.group(2)) if m.group(2) else (m.group(3), m.group(4))
        if source != name and not source.startswith(name + "/"):
            continue
        locals_ = [part.split(" as ")[-1].strip(" {}*") for part in re.split(r"[,{}]", clause.replace("* as ", "")) if part.strip(" {}")]
        rest = text[: m.start()] + text[m.end():]
        count += sum(len(re.findall(rf"(?<![\w.$]){re.escape(n)}(?![\w$])", rest)) for n in locals_ if n and n != "type")
    return count


def lock_closure(lock, name):
    """How many packages installing `name` brings in, from package-lock.json's packages map."""
    packages = lock.get("packages") if isinstance(lock, dict) else None
    if not isinstance(packages, dict):
        return None
    seen, todo = set(), [f"node_modules/{name}"]
    while todo:
        key = todo.pop()
        if key in seen or key not in packages:
            continue
        entry = packages[key]
        if not isinstance(entry, dict):
            continue
        seen.add(key)
        deps = entry.get("dependencies") if isinstance(entry.get("dependencies"), dict) else {}
        opt = entry.get("optionalDependencies") if isinstance(entry.get("optionalDependencies"), dict) else {}
        for dep in {**deps, **opt}:
            parent = key
            while True:
                candidate = f"{parent}/node_modules/{dep}"
                if candidate in packages or parent == "":
                    break
                parent = parent.rsplit("/node_modules/", 1)[0] if "/node_modules/" in parent else ""
            todo.append(candidate if candidate in packages else f"node_modules/{dep}")
    return len(seen)


# ---------------------------------------------------------------- package surface


def package_surface(root, paths, listed):
    """Rows of (kind, package.json, what, files) for each published package.json."""
    rows = []
    all_js = sorted(set(p for p in paths if p.endswith(JS_EXTENSIONS)) | set(_repo_js_files(listed)))
    raw_texts = {p: read_text(root / p) for p in all_js}
    clean_texts = {p: strip_js_comments_preserve_lines(t) for p, t in raw_texts.items()}
    docs = "\n".join(read_text(root / p) for p in listed if p.endswith((".md", ".mdx")) and not posixpath.basename(p).upper().startswith(("CHANGELOG", "HISTORY")))
    for manifest in sorted(p for p in listed if is_manifest(p)):
        try:
            data = json.loads(read_text(root / manifest))
        except ValueError:
            continue
        if not isinstance(data, dict):
            continue
        name, folder = data.get("name"), posixpath.dirname(manifest)
        if not isinstance(name, str) or data.get("private") is True:
            continue
        rows += entry_points(manifest, name, folder, data, clean_texts, docs)
        rows += export_stars(name, folder, data, paths, raw_texts)
        rows += shipped_tests(manifest, folder, data, listed)
    return rows


def entry_spec(name, key):
    return name if key == "." else f"{name}/{key[2:]}"


def entry_points(manifest, name, folder, data, texts, docs):
    exports = data.get("exports")
    if not (isinstance(exports, dict) and any(k.startswith(".") for k in exports)):
        return []
    outside = [p for p in texts if not p.startswith(folder + "/")]
    rows = []
    for key in sorted(k for k in exports if k.startswith(".") and not k.endswith("package.json")):
        spec = entry_spec(name, key)
        users = [p for p in outside if any(s == spec for _, s in JS_IMPORT.findall(texts[p]))]
        if key != "." and not users and re.search(rf"{re.escape(spec)}(?![\w/-])", docs):
            continue
        rows.append(("entry", manifest, spec, users))
    return rows


def export_stars(name, folder, data, paths, texts):
    exports = data.get("exports")
    keys = exports if isinstance(exports, dict) else {".": 0}
    entries = {resolve_package(entry_spec(name, k), {name: (folder, data)}, set(paths)) for k in keys if str(k).startswith(".")}
    rows = []
    for entry in sorted(entries - {None}):
        for number, line in enumerate(texts.get(entry, "").splitlines(), 1):
            if re.match(r"\s*export\s+\*\s+from", line):
                rows.append(("export *", entry, f"{entry}:{number}: {line.strip()}", []))
    return rows


def shipped_tests(manifest, folder, data, listed):
    shipped = data.get("files")
    if not isinstance(shipped, list):
        return []
    mine = [p for p in listed if p.startswith(folder + "/")]
    rows = []
    for pattern in shipped:
        if not isinstance(pattern, str):
            continue
        base = posixpath.normpath(posixpath.join(folder, pattern.rstrip("/")))
        tests = [p for p in mine if (p == base or p.startswith(base + "/") or fnmatch.fnmatch(p, base)) and TEST_PATH.search(p[len(folder) + 1:])]
        if tests:
            rows.append(("ships tests", manifest, f'"files": "{pattern}"', tests))
    return rows


# ---------------------------------------------------------------- unimported files


def unimported(root, paths, listed, edges):
    """Source files no other file imports and no package.json, script or config names: candidates for dead code."""
    imported = {t for targets in edges.values() for t in targets}
    source_texts = {
        p: (strip_js_comments_preserve_lines(read_text(root / p)) if p.endswith(JS_EXTENSIONS) else _strip_py_comments_preserve_lines(read_text(root / p)))
        for p in paths
        if p.endswith(JS_EXTENSIONS) or p.endswith(".py")
    }
    named = "\n".join(
        read_text(root / p)
        for p in listed
        if is_manifest(p) or p.startswith(".github/") or posixpath.basename(p) in NAMING_FILES or p.endswith(NAMING_EXTENSIONS)
    )
    found = []
    for path in paths:
        if path in imported or TEST_PATH.search(path) or not (path.endswith(JS_EXTENSIONS) or path.endswith(".py")):
            continue
        stem, base = posixpath.splitext(path)[0], posixpath.basename(path)
        if base.startswith(ENTRY_NAMES) or ENTRY_PATH.search(path):
            continue
        if posixpath.basename(stem) in named or path in named:
            continue
        word = re.escape(posixpath.basename(stem))
        if any(re.search(rf"""['"`/]{word}(\.[\w]+)?['"`]""", text) for other, text in source_texts.items() if other != path):
            continue
        found.append(path)
    return sorted(found)


# ---------------------------------------------------------------- tests: duplicate bodies & deterministic weak tests


def duplicate_tests(root, paths):
    """Groups of tests, anywhere in the repo, whose bodies are the same once whitespace is ignored."""
    groups = defaultdict(list)
    for path in (p for p in paths if TEST_PATH.search(p) and p.endswith(JS_EXTENSIONS + (".py",))):
        for line, name, body in test_bodies(path, read_text(root / path)):
            if len(body) >= MIN_TEST_BODY:
                groups[body].append((path, line, name))
    return sorted(g for g in groups.values() if len(g) > 1)


def _test_stem(path):
    base = posixpath.basename(path).lower()
    stem = posixpath.splitext(base)[0]
    return re.sub(r"(^test_|[._-](?:test|spec)$)", "", stem)


PY_TOKEN = re.compile(
    r'"""[\s\S]*?"""'
    r"|'''[\s\S]*?'''"
    r'|"(?:[^"\\\n]|\\.)*"'
    r"|'(?:[^'\\\n]|\\.)*'"
    r"|#[^\n]*"
)


def _strip_py_comments_preserve_lines(text):
    return PY_TOKEN.sub(lambda m: "" if m.group(0).startswith("#") else m.group(0), text)


def _py_func_body(text, open_paren_end, indent):
    """Find the end of a Python def signature (handling nested parens) and return its indented body lines."""
    depth, quote, i = 1, None, open_paren_end
    while i < len(text) and depth > 0:
        ch = text[i]
        if quote:
            if ch == "\\":
                i += 1
            elif ch == quote:
                quote = None
        elif ch in ("'", '"'):
            quote = ch
        elif ch == "(":
            depth += 1
        elif ch == ")":
            depth -= 1
        i += 1
    colon = text.find(":", i)
    if colon < 0:
        return ""
    nl = text.find("\n", colon)
    if nl < 0:
        return text[colon + 1 :].strip()
    lines = []
    triple = None
    for row in text[nl + 1 :].splitlines():
        if triple is None and row.strip() and len(row) - len(row.lstrip()) <= indent:
            break
        lines.append(row)
        # Track triple-quoted multiline strings so col-0 lines inside them don't terminate the function body.
        j = 0
        while j < len(row):
            if triple:
                if row[j : j + 3] == triple:
                    triple = None
                    j += 3
                    continue
            else:
                if row[j] == "#":
                    break
                if row[j : j + 3] in ('"""', "'''"):
                    triple = row[j : j + 3]
                    j += 3
                    continue
            j += 1
    return "\n".join(lines).strip()


def weak_tests(root, paths):
    """Deterministic leads for weak tests: self-mocking tests, skipped tests, and assertionless test bodies."""
    leads = []
    for path in sorted(p for p in paths if TEST_PATH.search(p) and p.endswith(JS_EXTENSIONS + (".py",))):
        raw = read_text(root / path)
        if not raw:
            continue
        stem = _test_stem(path)
        if path.endswith(".py"):
            clean = _strip_py_comments_preserve_lines(raw)
            for m in PY_PATCH_CALL.finditer(clean):
                target = m.group(2).lower()
                if stem and len(stem) >= 3 and re.search(rf"(?:^|\.){re.escape(stem)}(?:\.|$)", target):
                    line = clean.count("\n", 0, m.start()) + 1
                    leads.append(("self-mock", path, line, f'patches "{m.group(2)}" matching test file stem "{stem}"'))
            for m in PY_SKIP_DECORATOR.finditer(clean):
                line = clean.count("\n", 0, m.start()) + 1
                leads.append(("skipped", path, line, m.group(0).strip()))
            for m in PY_FUNC_TEST.finditer(clean):
                body = _py_func_body(clean, m.end(), len(m.group(1)))
                if body and not PY_ASSERTION.search(body):
                    line = clean.count("\n", 0, m.start()) + 1
                    leads.append(("no-assert", path, line, f'{m.group(2)}() has no assert or pytest.raises'))
        else:
            clean = strip_js_comments_preserve_lines(raw)
            for m in JS_MOCK_CALL.finditer(clean):
                target = m.group(2).lower()
                tbase = posixpath.splitext(posixpath.basename(target))[0]
                if stem and len(stem) >= 3 and tbase == stem:
                    line = clean.count("\n", 0, m.start()) + 1
                    leads.append(("self-mock", path, line, f'mocks "{m.group(2)}" matching test file stem "{stem}"'))
            for m in JS_SKIP_CALL.finditer(clean):
                line = clean.count("\n", 0, m.start()) + 1
                leads.append(("skipped", path, line, f'skipped test "{m.group(2)[:60]}"'))
            for m in TEST_CALL.finditer(clean):
                raw_body = block_after(clean, m.end()).strip()
                if raw_body and not JS_ASSERTION.search(raw_body):
                    line = clean.count("\n", 0, m.start()) + 1
                    leads.append(("no-assert", path, line, f'"{m.group(2)[:60]}" has no assertion call'))
    return leads


def test_bodies(path, text):
    """(line, name, normalized body) for each test case in a JS, TS or Python test file."""
    found = []
    if path.endswith(".py"):
        for m in PY_TEST.finditer(text):
            indent, lines = len(m.group(1)), []
            for line in text[m.end():].splitlines():
                if line.strip() and len(line) - len(line.lstrip()) <= indent:
                    break
                lines.append(line)
            found.append((text.count("\n", 0, m.start()) + 1, m.group(2), "".join("".join(lines).split())))
    else:
        for m in TEST_CALL.finditer(text):
            body = "".join(block_after(text, m.end()).split()).replace("'", '"')
            found.append((text.count("\n", 0, m.start()) + 1, m.group(2), body))
    return found


def _scan_balanced_call_end(text, start):
    """Return index of the closing ')' matching the already-open test(...) call starting at start."""
    depth, quote, i = 1, None, start
    while i < len(text) and depth > 0:
        ch = text[i]
        if quote:
            if ch == "\\":
                i += 1
            elif ch == quote:
                quote = None
        elif ch in "'\"`":
            quote = ch
        elif ch == "(":
            depth += 1
        elif ch == ")":
            depth -= 1
            if depth == 0:
                return i
        i += 1
    return len(text)


def block_after(text, start):
    """Extract the test callback body (block `{...}` or expression-bodied arrow) without spilling into later tests."""
    call_end = _scan_balanced_call_end(text, start)
    call_slice = text[start:call_end]
    arrow = call_slice.find("=>")
    func = call_slice.find("function")
    open_at = -1
    if arrow >= 0 and (func < 0 or arrow < func):
        after_arrow = start + arrow + 2
        while after_arrow < call_end and text[after_arrow].isspace():
            after_arrow += 1
        if after_arrow < call_end and text[after_arrow] == "{":
            open_at = after_arrow
        else:
            # Expression-bodied arrow: `test("ok", () => expect(fn()).toEqual({ a: 1 }))`
            return text[after_arrow:call_end]
    elif func >= 0:
        close_paren = call_slice.find(")", func)
        if close_paren >= 0:
            brace = call_slice.find("{", close_paren)
            if brace >= 0:
                open_at = start + brace
    else:
        return ""
    if open_at < 0:
        return ""
    depth, quote, i = 0, None, open_at
    while i < call_end:
        ch = text[i]
        if quote:
            if ch == "\\":
                i += 1
            elif ch == quote:
                quote = None
        elif ch in "'\"`":
            quote = ch
        elif ch == "{":
            depth += 1
        elif ch == "}":
            depth -= 1
            if depth == 0:
                return text[open_at + 1 : i]
        i += 1
    return ""
