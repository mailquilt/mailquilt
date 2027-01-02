"""inventory.md: facts a reader skims past and a script counts exactly.

It lists what each dependency is used for (supporting package-lock.json, pnpm-lock.yaml, yarn.lock and bun.lock),
what each published package exposes, source files nothing imports, tests with the same body, and
deterministic weak/skipped/self-mocking tests. Each row is a lead to check, not a finding.
"""

import ast
import fnmatch
import json
import posixpath
import re
from collections import Counter, defaultdict, namedtuple

from links import JS_EXTENSIONS, JS_IMPORT, resolve_package, strip_js_comments_preserve_lines
from shared import read_text

TEST_CALL = re.compile(r"""\b(?:test|it)(?:\.(?:only|concurrent))?\s*\(\s*(['"`])((?:(?!\1).)*)\1\s*,""")
PY_TEST = re.compile(r"^([ \t]*)(?:async[ \t]+)?def[ \t]+(test_\w+)\(self[^)]*\):[^\n]*\n", re.MULTILINE)
PY_FUNC_TEST = re.compile(r"^([ \t]*)(?:async[ \t]+)?def[ \t]+(test_\w+)\s*\(", re.MULTILINE)
TEST_PATH = re.compile(r"(^|/)([\w-]*tests?|__tests__)/|[._-](test|spec)\.[cm]?[jt]sx?$|(^|/)test_[^/]*\.py$|_test\.py$")
CONFIG_FILE = re.compile(r"(^|/)[^/]*\.config\.[cm]?[jt]s$")
TOOL_FILE = re.compile(r"(^|/)[^/]*\.config\.[cm]?[jt]s$|(^|/)(Makefile|justfile|\.pre-commit-config\.yaml|lefthook\.yml)$")
IMPORT_NAMES = re.compile(r"""import\s+(?:type\s+)?([^'";]+?)\s+from\s*['"]([^'"]+)['"]|(?:const|let|var)\s+([^=]+?)\s*=\s*require\(\s*['"]([^'"]+)['"]""")
REEXPORT_NAMES = re.compile(r"""\bexport\s+(?:type\s+)?(?:\*(?:\s+as\s+\w+)?|\{([^}]*)\})\s*from\s*['"]([^'"]+)['"]""")
DYNAMIC_IMPORT = re.compile(r"""\bimport\(\s*['"]([^'"]+)['"]\s*\)""")
CSS_EXTENSIONS = (".css", ".scss", ".less")
CSS_IMPORT = re.compile(r"""@(?:import|plugin|use)\s+(?:url\(\s*)?['"]~?([^'"\s)]+)['"]""")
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
    r"\bexpect\s*\(|\bassert(?:\.\w+)?\s*\(|\.\s*should\b|\.\s*(?:rejects|resolves)\b"
    r"|\.\s*(?:toThrow\w*|toEqual\w*|toBe\w*|toContain\w*|toMatch\w*|toHave\w*)\s*\("
    r"|\b(?:strictEqual|deepStrictEqual|notStrictEqual|throws|doesNotThrow|rejects|fail)\s*\(",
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
        pub_hygiene = publint_hygiene(root, listed)
        if pub_hygiene:
            handle.write("\n## Package exports / publish hygiene leads (`publint`/`attw`)\n\n")
            for manifest, code, detail in pub_hygiene[:30]:
                handle.write(f"- [{code}] `{manifest}`: {detail}\n")
        route_outliers = route_auth_parity(root, paths)
        if route_outliers:
            handle.write("\n## Route auth-middleware parity outliers\n\n")
            for path, line, detail in route_outliers[:30]:
                handle.write(f"- `{path}:{line}`: {detail}\n")
        env_drift = env_var_drift(root, paths, listed)
        if env_drift:
            handle.write("\n## Undeclared environment variable reads (env-var drift)\n\n")
            for key, path, line in env_drift[:30]:
                handle.write(f"- `{key}` read at `{path}:{line}` (absent from `.env*`/Compose/Dockerfile/CI)\n")
        sec_leads = static_security_leads(root, paths)
        if sec_leads:
            handle.write("\n## Zero-LLM static security & error-silence leads\n\n")
            for code, path, line, detail in sec_leads[:40]:
                handle.write(f"- [{code}] `{path}:{line}`: {detail}\n")
        ci_leads = ci_hygiene_leads(root, listed)
        if ci_leads:
            handle.write("\n## CI workflow failure-masking leads\n\n")
            for code, path, line, detail in ci_leads[:30]:
                handle.write(f"- [{code}] `{path}:{line}`: {detail}\n")
    write_perf_candidates(out, commit, root, paths)
    entries = sum(1 for kind, *_, users in surface if kind == "entry" and not users)
    others = sum(1 for kind, *_ in surface if kind != "entry")
    return (
        len(deps),
        entries + others,
        len(dups),
        len(dead),
        len(weak),
        len(ci_leads),
        len(sec_leads),
        len(route_outliers),
        len(env_drift),
        len(pub_hygiene),
    )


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


def _strip_jsonc_trailing_commas(text):
    """Remove trailing commas before `}` or `]` outside JSON strings so JSONC files parse with stdlib json."""
    out = []
    in_str = False
    i = 0
    n = len(text)
    while i < n:
        ch = text[i]
        if in_str:
            out.append(ch)
            if ch == "\\" and i + 1 < n:
                i += 1
                out.append(text[i])
            elif ch == '"':
                in_str = False
        elif ch == '"':
            in_str = True
            out.append(ch)
        elif ch == ",":
            j = i + 1
            while j < n and text[j] in " \t\r\n":
                j += 1
            if j < n and text[j] in "}]":
                i += 1
                continue
            out.append(ch)
        else:
            out.append(ch)
        i += 1
    return "".join(out)


def parse_bun_lock(text):
    """Lightweight stdlib parser for Bun's JSONC bun.lock: returns {name: {'deps': set, 'has_bin': bool}}."""
    cleaned = _strip_jsonc_trailing_commas(strip_js_comments_preserve_lines(text))
    try:
        data = json.loads(cleaned)
    except ValueError:
        return {}
    if not isinstance(data, dict):
        return {}
    packages = data.get("packages")
    if not isinstance(packages, dict):
        return {}
    graph = {}
    for key, val in packages.items():
        if not isinstance(val, list) or not val or not isinstance(val[0], str):
            continue
        spec = val[0]
        idx = spec.find("@", 1) if spec.startswith("@") else spec.find("@")
        name = spec[:idx] if idx > 0 else key
        if not name:
            continue
        entry = graph.setdefault(name, {"deps": set(), "has_bin": False})
        meta = next((item for item in val[1:] if isinstance(item, dict)), {})
        if meta.get("bin"):
            entry["has_bin"] = True
        for sec in ("dependencies", "optionalDependencies"):
            deps = meta.get(sec)
            if isinstance(deps, dict):
                entry["deps"].update(d for d in deps if isinstance(d, str))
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


def _repo_code_files(listed, extensions):
    """Tracked code files excluding node_modules, dist/build, vendor and installed skills."""
    skip = re.compile(r"(^|/)(?:vendor|vendored|third_party|node_modules|dist|build|out|coverage|__snapshots__|\.agents/skills|\.claude/skills)/")
    return [p for p in listed if p.endswith(extensions) and not skip.search(p)]


def _repo_js_files(listed):
    return _repo_code_files(listed, JS_EXTENSIONS)


def dependency_uses(root, paths, listed):
    """For each dependency each package.json declares: the files in that package that import it, and its install size."""
    npm_lock = {}
    pnpm_graph = {}
    yarn_graph = {}
    bun_graph = {}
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
    elif "bun.lock" in listed:
        bun_graph = parse_bun_lock(read_text(root / "bun.lock"))

    manifests = sorted(p for p in listed if is_manifest(p))
    folders = [posixpath.dirname(m) for m in manifests]
    all_js = sorted(set(p for p in paths if p.endswith(JS_EXTENSIONS)) | set(_repo_js_files(listed)))
    texts = {p: strip_js_comments_preserve_lines(read_text(root / p)) for p in all_js}
    all_css = _repo_code_files(listed, CSS_EXTENSIONS)
    css_texts = {p: strip_js_comments_preserve_lines(read_text(root / p)) for p in all_css}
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
        mine_css = [p for p in css_texts if (not folder or p.startswith(folder + "/")) and not any(p.startswith(f + "/") for f in inner)]
        for field in ("dependencies", "devDependencies", "optionalDependencies"):
            sec = data.get(field)
            if not isinstance(sec, dict):
                continue
            for name in sorted(n for n in sec if isinstance(n, str) and not n.startswith("@types/")):
                spec = re.compile(rf"""(['"]){re.escape(name)}(/[^'"]*)?\1""")
                users = [p for p in mine if spec.search(texts[p]) and any(s == name or s.startswith(name + "/") for _, s in JS_IMPORT.findall(texts[p]))]
                uses = sum(references(texts[p], name) for p in users)
                css_users = [
                    p
                    for p in mine_css
                    if any(s == name or s.startswith(name + "/") for s in CSS_IMPORT.findall(css_texts[p]))
                ]
                if css_users:
                    users = sorted(set(users) | set(css_users))
                    uses += sum(
                        sum(1 for s in CSS_IMPORT.findall(css_texts[p]) if s == name or s.startswith(name + "/"))
                        for p in css_users
                    )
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
                elif bun_graph:
                    info = bun_graph.get(name)
                    size = graph_closure(bun_graph, name)
                    may_be_tool = bool(info["has_bin"]) if info else True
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
    """How many times the names a file imports, re-exports, or dynamically imports from `name` are used."""
    count = 0
    for m in IMPORT_NAMES.finditer(text):
        clause, source = (m.group(1), m.group(2)) if m.group(2) else (m.group(3), m.group(4))
        if source != name and not source.startswith(name + "/"):
            continue
        locals_ = [part.split(" as ")[-1].strip(" {}*") for part in re.split(r"[,{}]", clause.replace("* as ", "")) if part.strip(" {}")]
        rest = text[: m.start()] + text[m.end():]
        count += sum(len(re.findall(rf"(?<![\w.$]){re.escape(n)}(?![\w$])", rest)) for n in locals_ if n and n != "type")
    for m in REEXPORT_NAMES.finditer(text):
        spec_list, source = m.group(1), m.group(2)
        if source != name and not source.startswith(name + "/"):
            continue
        if spec_list is None:
            count += 1
        else:
            count += max(1, sum(1 for part in spec_list.split(",") if part.strip()))
    for m in DYNAMIC_IMPORT.finditer(text):
        source = m.group(1)
        if source == name or source.startswith(name + "/"):
            count += 1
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
    # Scan all tracked JS/TS/Python files (including tests and generated manifests excluded from scope) as importers/references
    # so test helpers under --runtime-only and generated-registry files (e.g. file-based route trees) aren't flagged as dead.
    ref_files = sorted(set(paths) | set(_repo_code_files(listed, JS_EXTENSIONS + (".py",))))
    source_texts = {
        p: (strip_js_comments_preserve_lines(read_text(root / p)) if p.endswith(JS_EXTENSIONS) else _strip_py_comments_preserve_lines(read_text(root / p)))
        for p in ref_files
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
        stem_base = posixpath.basename(stem)
        word = re.escape(stem_base)
        if path in named:
            continue
        if len(stem_base) > 3 and re.search(rf"""(?:['"`/\s:]){word}(?:\.[\w]+)?(?:['"`\s,;\]]|$)""", named):
            continue
        if len(stem_base) <= 3 and re.search(rf"""['"`/]{word}(?:\.[\w]+)?['"`]""", named):
            continue
        quoted_pat = re.compile(rf"""['"`/]{word}(\.[\w]+)?['"`]""")
        if any(quoted_pat.search(text) for other, text in source_texts.items() if other != path):
            continue
        if path.endswith(".py"):
            py_import_pat = re.compile(rf"(?:^|[ \t])(?:from[ \t]+[\w.]*\b{word}\b[ \t]+import|import[ \t]+[\w., \t]*\b{word}\b)", re.MULTILINE)
            if any(
                py_import_pat.search(text)
                for other, text in source_texts.items()
                if other != path and other.endswith(".py")
            ):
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
    for path in sorted(p for p in paths if TEST_PATH.search(p) and p.endswith(JS_EXTENSIONS + (".py", ".rs"))):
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
        elif path.endswith(".rs"):
            for m in re.finditer(r"(?m)^[ \t]*#\[ignore\b", raw):
                leads.append(("skipped", path, raw.count("\n", 0, m.start()) + 1, "Rust #[ignore] test"))
            for m in re.finditer(r"(?m)^[ \t]*#\[should_panic\]", raw):
                leads.append(("broad-panic", path, raw.count("\n", 0, m.start()) + 1, "bare #[should_panic] without expected = message"))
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
                line = clean.count("\n", 0, m.start()) + 1
                if raw_body and not JS_ASSERTION.search(raw_body):
                    leads.append(("no-assert", path, line, f'"{m.group(2)[:60]}" has no assertion call'))
                elif raw_body and re.search(r"\bexpect\s*\(\s*true\s*\)\.toBe\s*\(\s*true\s*\)", raw_body):
                    leads.append(("tautology", path, line, f'"{m.group(2)[:60]}" asserts tautological expect(true).toBe(true)'))
                elif raw_body and re.search(r"(?<!await\s)(?<!return\s)\bexpect\s*\([^\n;]*\)\.(?:resolves|rejects)\.", raw_body):
                    leads.append(("unawaited-assert", path, line, f'"{m.group(2)[:60]}" has un-awaited .resolves/.rejects assertion'))
    # Python AST tautology, unawaited async test & swallowed-AssertionError checks (DET-01 / DET-03 / DET-05)
    for path in paths:
        if not (path.endswith(".py") and TEST_PATH.search(path)):
            continue
        raw = read_text(root / path)
        try:
            tree = ast.parse(raw)
        except SyntaxError:
            continue
        for node in ast.walk(tree):
            if isinstance(node, ast.Assert) and isinstance(node.test, ast.Constant) and node.test.value is True:
                leads.append(("tautology", path, node.lineno, "tautological `assert True`"))
            elif isinstance(node, ast.AsyncFunctionDef) and node.name.startswith("test_"):
                if not any(isinstance(sub, (ast.Await, ast.AsyncFor, ast.AsyncWith)) for sub in ast.walk(node)):
                    leads.append(("unawaited-assert", path, node.lineno, f"async test `{node.name}` contains no await"))
            elif isinstance(node, ast.ExceptHandler):
                is_broad = node.type is None or (isinstance(node.type, ast.Name) and node.type.id in ("Exception", "BaseException", "AssertionError"))
                if is_broad and len(node.body) == 1 and isinstance(node.body[0], ast.Pass):
                    leads.append(("swallowed-assert", path, node.lineno, "empty broad except: pass inside test"))
    return leads


# ---------------------------------------------------------------- v0.3.0 zero-LLM static hygiene, auth parity, env drift, security & perf pre-scanner


def _check_export_conditions(path, label, obj, issues):
    if not isinstance(obj, dict):
        return
    keys = list(obj.keys())
    if "types" in keys and keys[0] != "types":
        issues.append((path, "EXPORTS_TYPES_FIRST", f'"{label}" exports puts "types" after {keys[0]!r} (TS expects "types" first)'))
    if "default" in keys and keys[-1] != "default":
        issues.append((path, "EXPORTS_DEFAULT_LAST", f'"{label}" exports puts "default" before {keys[-1]!r} ("default" must be last)'))
    for subk, subv in obj.items():
        if isinstance(subk, str) and subk.startswith("./") and subk.endswith("/") and len(subk) > 2:
            issues.append((path, "EXPORTS_TRAILING_SLASH", f'deprecated trailing-slash subpath "{subk}" (use "{subk}*")'))
        if isinstance(subv, dict):
            _check_export_conditions(path, subk, subv, issues)


def publint_hygiene(root, listed):
    """5 stdlib publint/attw package.json export contract checks (recursive across conditions; skips node_modules)."""
    issues = []
    for path in (p for p in listed if posixpath.basename(p) == "package.json" and "node_modules/" not in p and not p.startswith("node_modules/")):
        raw = read_text(root / path)
        try:
            data = json.loads(raw)
        except ValueError:
            continue
        if not isinstance(data, dict):
            continue
        exports = data.get("exports")
        if isinstance(exports, dict):
            _check_export_conditions(path, ".", exports, issues)
    return issues


ROUTE_DEF_RE = re.compile(
    r"""(?:\b(?:app|router|r)\.(post|put|patch|delete)\s*\(\s*['"]([^'"]+)['"]([^\n]*))|@(?:app|router)\.(post|put|patch|delete)\s*\(\s*['"]([^'"]+)['"]([^\n]*)""",
    re.IGNORECASE,
)
AUTH_TOKEN_RE = re.compile(
    r"\b(?:auth|requireAuth|authenticate|authorize|guard|session|jwt|verifyToken|current_user|login_required|permission|require_admin|require_role)\b"
    r"|\bDepends\s*\([^)]*(?:auth|user|admin|role|perm|token|session|guard|tenant|verify|jwt|login|acl)",
    re.IGNORECASE,
)
PUBLIC_ROUTE_RE = re.compile(r"/(?:health|ready|live|ping|login|signin|signup|register|logout|oauth|callback|webhook|public)\b", re.IGNORECASE)


def route_auth_parity(root, paths):
    """Flag mutation routes omitting auth middleware present on >=75% of sibling routes in the same file."""
    outliers = []
    for path in paths:
        if TEST_PATH.search(path) or not path.endswith((".ts", ".tsx", ".js", ".mjs", ".py")):
            continue
        txt = read_text(root / path)
        if not txt:
            continue
        routes = []
        matches = list(ROUTE_DEF_RE.finditer(txt))
        for idx, m in enumerate(matches):
            verb = (m.group(1) or m.group(4) or "").upper()
            rpath = m.group(2) or m.group(5) or ""
            rest = m.group(3) or m.group(6) or ""
            line = txt.count("\n", 0, m.start()) + 1
            next_start = matches[idx + 1].start() if idx + 1 < len(matches) else len(txt)
            window = txt[m.start(): min(next_start, m.end() + 220)]
            has_auth = bool(AUTH_TOKEN_RE.search(rest) or AUTH_TOKEN_RE.search(window))
            routes.append((line, verb, rpath, has_auth))
        if len(routes) < 3:
            continue
        authed = sum(1 for _, _, _, a in routes if a)
        if authed / len(routes) >= 0.75:
            for line, verb, rpath, has_auth in routes:
                if not has_auth and not PUBLIC_ROUTE_RE.search(rpath):
                    outliers.append((path, line, f"{verb} {rpath} omits auth guard present on {authed}/{len(routes)} sibling routes"))
    return outliers


ENV_READ_RE = re.compile(
    r"""(?:process\.env\.([A-Z][A-Z0-9_]{2,})|os\.(?:getenv|environ\.get)\(\s*['"]([A-Z][A-Z0-9_]{2,})['"]|os\.environ\[['"]([A-Z][A-Z0-9_]{2,})['"]\]|os\.Getenv\(\s*"([A-Z][A-Z0-9_]{2,})")"""
)
ENV_STD_ALLOW = frozenset({"PATH", "HOME", "USER", "PWD", "SHELL", "TERM", "LANG", "TZ", "CI", "NODE_ENV", "DEBUG", "PORT", "HOST", "TMPDIR", "VIRTUAL_ENV"})
ENV_DECL_FILE_RE = re.compile(r"(?:^|/)(?:\.env[^/]*|docker-compose[^/]*\.ya?ml|compose[^/]*\.ya?ml|Dockerfile[^/]*)$|(?:^|/)\.github/workflows/[^/]+\.ya?ml$", re.IGNORECASE)


def env_var_drift(root, paths, listed):
    """Compare literal env-var reads in runtime code against keys declared in .env*/Compose/Dockerfile/CI."""
    decl_files = [p for p in listed if ENV_DECL_FILE_RE.search(p)]
    if not decl_files:
        return []
    declared_blob = "\n".join(read_text(root / p) for p in decl_files[:50])
    seen = set()
    drift = []
    for path in paths:
        if TEST_PATH.search(path) or not path.endswith((".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".py", ".go", ".rs", ".java", ".kt", ".rb", ".php")):
            continue
        txt = read_text(root / path)
        for m in ENV_READ_RE.finditer(txt):
            key = next((g for g in m.groups() if g), None)
            if not key or key in ENV_STD_ALLOW or key in seen:
                continue
            seen.add(key)
            if not re.search(rf"\b{re.escape(key)}\b", declared_blob):
                drift.append((key, path, txt.count("\n", 0, m.start()) + 1))
    return drift


PREFIX_SECRET_RE = re.compile(
    r"\b(?:ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|sk-ant-[A-Za-z0-9_-]{20,}|sk-proj-[A-Za-z0-9_-]{20,}|sk_live_[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16}|hf_[A-Za-z0-9]{20,}|xox[baprs]-[A-Za-z0-9-]{16,})\b"
    r"|-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP )?PRIVATE KEY-----"
    r"|\b(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis)://[^:/@\s]{1,40}:[^@\s]{6,80}@[^\s'\"]+"
)
UNSAFE_SINK_RE = re.compile(r"(?:\bpickle\.loads\s*\(|\byaml\.load\s*\([^)]*\)|\bchild_process\.execSync\s*\(\s*`[^`]*\$\{|\bsubprocess\.(?:run|Popen|call)\s*\([^)]*shell\s*=\s*True)")
SQL_INTERP_RE = re.compile(
    r"""\.(?:query|execute|raw)\s*\(\s*(?:`[^`\n]{0,160}\b(?:SELECT|INSERT|UPDATE|DELETE)\b[^`\n]*\$\{|f['"][^'"\n]{0,160}\b(?:SELECT|INSERT|UPDATE|DELETE)\b[^'"\n]*\{)""",
    re.IGNORECASE,
)
SILENT_CATCH_RE = re.compile(r"\.catch\s*\(\s*\([^)]*\)\s*=>\s*(?:\{\s*\}|null|undefined)\s*\)")
NESTED_QUANT_RE = re.compile(r"\([^()]*[+*][^()]*\)[+*]")


def static_security_leads(root, paths):
    """High-precision zero-LLM security & agent-silence leads (redacts all secrets; strips comments before sink scans)."""
    leads = []
    for path in paths:
        if TEST_PATH.search(path) or not path.endswith((".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".py", ".go", ".rs", ".java", ".kt", ".rb", ".php")):
            continue
        ext = posixpath.splitext(path.lower())[1]
        raw = read_text(root / path, root=root)
        if not raw:
            continue
        for m in PREFIX_SECRET_RE.finditer(raw):
            prefix = m.group(0)[:12] + "...[REDACTED]"
            leads.append(("SECRET_PREFIX", path, raw.count("\n", 0, m.start()) + 1, f"prefixed secret literal `{prefix}`"))
        if ext == ".py":
            txt = _strip_py_comments_preserve_lines(raw)
        elif ext in (".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".go", ".rs", ".java", ".kt", ".php"):
            txt = strip_js_comments_preserve_lines(raw)
        else:
            txt = _strip_py_comments_preserve_lines(raw)
        for m in UNSAFE_SINK_RE.finditer(txt):
            if "yaml.load" in m.group(0) and "SafeLoader" in m.group(0):
                continue
            leads.append(("UNSAFE_SINK", path, txt.count("\n", 0, m.start()) + 1, f"unsafe sink `{m.group(0)[:60]}`"))
        for m in SQL_INTERP_RE.finditer(txt):
            leads.append(("SQL_INTERP", path, txt.count("\n", 0, m.start()) + 1, "interpolated SQL string passed directly to query/execute"))
        for m in SILENT_CATCH_RE.finditer(txt):
            leads.append(("AGENT_SILENT_CATCH", path, txt.count("\n", 0, m.start()) + 1, f"silent promise handler `{m.group(0)[:45]}`"))
        if ext in (".js", ".ts", ".jsx", ".tsx", ".mjs", ".cjs", ".py", ".java", ".kt", ".rb", ".php"):
            for m in re.finditer(r"""(?:re\.compile|new\s+RegExp)\s*\(\s*r?['"]([^'"\n]{4,120})['"]""", txt):
                pat = m.group(1)
                if NESTED_QUANT_RE.search(pat):
                    leads.append(("REDOS_CANDIDATE", path, txt.count("\n", 0, m.start()) + 1, f"nested quantifier in backtracking regex `{pat[:50]}`"))
    return leads


CI_WORKFLOW_RE = re.compile(r"(?:^|/)\.github/workflows/[^/]+\.ya?ml$|(?:^|/)\.gitlab-ci\.ya?ml$|(?:^|/)\.circleci/config\.ya?ml$", re.IGNORECASE)
CI_CHECK_CMD_RE = re.compile(
    r"\b(?:pytest|unittest|jest|vitest|mocha|rspec|phpunit|mypy|ruff|eslint|oxlint|tsc|compileall)\b"
    r"|\bnode\s+--test\b"
    r"|\b(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?(?:test|lint|check|typecheck)\b"
    r"|\b(?:cargo|go|mvn|gradle|dotnet|make)\s+(?:test|clippy|vet|check)\b",
    re.IGNORECASE,
)
CI_CHECK_STEP_NAME_RE = re.compile(r"\b(?:test|tests|lint|typecheck|check|verify|security)\b", re.IGNORECASE)
CI_PIPE_CONSUMER_RE = re.compile(r"(?<!\|)\|(?:\&|(?![|&]))\s*[A-Za-z0-9_./-]+")
CI_PIPEFAIL_ENABLE_RE = re.compile(r"\bset\s+(?:-[a-zA-Z]*o\s+pipefail|-[a-zA-Z]+\s+-o\s+pipefail)\b|\bPIPESTATUS\b")
CI_PIPEFAIL_DISABLE_RE = re.compile(r"\bset\s+\+[a-zA-Z]*o\s+pipefail\b")
CI_SET_PLUS_E_RE = re.compile(r"\bset\s+\+[a-zA-Z]*e\b")
CI_SET_MINUS_E_RE = re.compile(r"\bset\s+-[a-zA-Z]*e\b")
CI_ERROR_MASK_RE = re.compile(r"""(?:\|\|\s*(?:true|:|exit\s+0)(?:\s|[;)'"]|$)|;\s*(?:true|:)\s*['"]?$)""")
CI_BLOCK_SCALAR_RE = re.compile(r"^([|>])(?:[+-]?[1-9]?|[1-9][+-]?)$")
CI_NON_CHECK_UTIL_RE = re.compile(r"^(?:echo|printf|git|rm|mkdir|pkill|cat|ls|env|export|cp|mv|touch|curl|wget)\b")


def _strip_yaml_comment(line):
    in_quote = None
    for idx, ch in enumerate(line):
        if in_quote:
            if ch == in_quote:
                in_quote = None
        elif ch in ("'", '"'):
            in_quote = ch
        elif ch == "#" and (idx == 0 or line[idx - 1].isspace()):
            return line[:idx].rstrip()
    return line.rstrip()


def _parse_block_scalar(lines, start_idx, parent_indent, folded=False):
    """Consume a YAML block scalar starting after start_idx; return (next_idx, list[(lineno, text)])."""
    n = len(lines)
    block_indent = None
    collected = []
    j = start_idx + 1
    while j < n:
        nxt = lines[j]
        if not nxt.strip():
            j += 1
            continue
        nind = len(nxt) - len(nxt.lstrip(" "))
        if block_indent is None:
            if nind <= parent_indent:
                break
            block_indent = nind
        if nind < block_indent:
            break
        collected.append((j + 1, nxt[block_indent:]))
        j += 1
    if folded and collected:
        return j, [(collected[0][0], " ".join(text.strip() for _, text in collected))]
    return j, collected


def _strip_shell_quotes(cmd):
    """Replace single- and double-quoted shell arguments so regex alternations like `pytest -k \"a|b\"` aren't parsed as pipes."""
    return re.sub(r"""'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*""" + '"', " ", cmd)


def _join_shell_continuations(run_lines):
    """Join trailing odd-backslash shell continuations into logical commands preserving start line number."""
    joined = []
    i = 0
    n = len(run_lines)
    while i < n:
        lineno, cmd = run_lines[i]
        buf = _strip_yaml_comment(cmd).strip()
        while buf.endswith("\\") and (len(buf) - len(buf.rstrip("\\"))) % 2 == 1 and i + 1 < n:
            i += 1
            buf = buf[:-1].rstrip() + " " + _strip_yaml_comment(run_lines[i][1]).strip()
        if buf:
            joined.append((lineno, buf))
        i += 1
    return joined


def _parse_gha_steps(lines):
    """Lightweight stdlib GitHub Actions step parser returning list of step dicts with line numbers and shell context."""
    wf_default_shell = None
    in_wf_defaults = False
    wf_defaults_run_indent = None
    in_jobs = False
    job_indent = None
    job_name = ""
    job_runs_on = ""
    runs_on_indent = None
    job_default_shell = None
    job_continue_on_error = False
    job_continue_line = None
    in_job_defaults = False
    job_defaults_run_indent = None
    in_steps = False
    steps_indent = None
    steps = []
    cur = None

    def flush():
        nonlocal cur
        if cur is not None:
            steps.append(cur)
            cur = None

    def apply_step_kv(step_obj, key, raw_val, lineno, parent_indent, idx):
        val_clean = _strip_yaml_comment(raw_val).strip()
        unquoted = _strip_yaml_quotes(val_clean)
        if key == "name":
            step_obj["name"] = unquoted
        elif key == "shell":
            step_obj["shell"] = unquoted
        elif key == "continue-on-error" and unquoted.lower() == "true":
            step_obj["continue_on_error"] = True
            step_obj["continue_line"] = lineno
        elif key == "run":
            step_obj["run_line"] = lineno
            m_blk = CI_BLOCK_SCALAR_RE.match(val_clean)
            if m_blk:
                next_idx, collected = _parse_block_scalar(lines, idx, parent_indent, folded=(m_blk.group(1) == ">"))
                step_obj["run_lines"].extend(collected)
                return next_idx
            if unquoted:
                step_obj["run_lines"].append((lineno, unquoted))
        return idx + 1

    i = 0
    n = len(lines)
    while i < n:
        raw = lines[i]
        stripped = raw.strip()
        if not stripped or stripped.startswith("#"):
            i += 1
            continue
        clean_stripped = _strip_yaml_comment(stripped).strip()
        indent = len(raw) - len(raw.lstrip(" "))
        if indent == 0:
            flush()
            in_wf_defaults = clean_stripped == "defaults:"
            wf_defaults_run_indent = None
            in_jobs = clean_stripped == "jobs:"
            job_indent = None
            runs_on_indent = None
            in_steps = False
            i += 1
            continue
        if in_wf_defaults:
            if wf_defaults_run_indent is None and clean_stripped == "run:":
                wf_defaults_run_indent = indent
            elif wf_defaults_run_indent is not None:
                if indent <= wf_defaults_run_indent:
                    wf_defaults_run_indent = indent if clean_stripped == "run:" else None
                elif clean_stripped.startswith("shell:"):
                    wf_default_shell = _strip_yaml_quotes(clean_stripped.partition(":")[2].strip())
            i += 1
            continue
        if not in_jobs:
            i += 1
            continue
        if job_indent is None:
            job_indent = indent
        if indent == job_indent and clean_stripped.endswith(":"):
            flush()
            job_name = clean_stripped[:-1].strip()
            job_runs_on = ""
            runs_on_indent = None
            job_default_shell = None
            job_continue_on_error = False
            job_continue_line = None
            in_job_defaults = False
            job_defaults_run_indent = None
            in_steps = False
            steps_indent = None
            i += 1
            continue
        if indent > job_indent:
            if not in_steps:
                if runs_on_indent is not None:
                    if indent > runs_on_indent and clean_stripped.startswith("- "):
                        job_runs_on = (job_runs_on + " " + _strip_yaml_quotes(clean_stripped[2:].strip()).lower()).strip()
                        i += 1
                        continue
                    runs_on_indent = None
                if clean_stripped.startswith("runs-on:"):
                    val = _strip_yaml_quotes(clean_stripped.partition(":")[2].strip()).lower()
                    if val:
                        job_runs_on = val
                    else:
                        runs_on_indent = indent
                elif clean_stripped.startswith("continue-on-error:"):
                    val = _strip_yaml_quotes(clean_stripped.partition(":")[2].strip()).lower()
                    if val == "true":
                        job_continue_on_error = True
                        job_continue_line = i + 1
                elif clean_stripped == "defaults:":
                    in_job_defaults = True
                    job_defaults_run_indent = None
                elif in_job_defaults and job_defaults_run_indent is None and clean_stripped == "run:":
                    job_defaults_run_indent = indent
                elif in_job_defaults and job_defaults_run_indent is not None:
                    if indent <= job_defaults_run_indent:
                        job_defaults_run_indent = indent if clean_stripped == "run:" else None
                    elif clean_stripped.startswith("shell:"):
                        job_default_shell = _strip_yaml_quotes(clean_stripped.partition(":")[2].strip())
                elif clean_stripped == "steps:":
                    in_steps = True
                    in_job_defaults = False
                    job_defaults_run_indent = None
                    steps_indent = indent
                i += 1
                continue
            if indent < steps_indent or (indent == steps_indent and not stripped.startswith("- ")):
                flush()
                in_steps = False
                continue
            if stripped.startswith("- ") and (cur is None or indent <= cur["indent"]):
                flush()
                cur = {
                    "indent": indent,
                    "key_indent": None,
                    "job_name": job_name,
                    "job_continue_on_error": job_continue_on_error,
                    "job_continue_line": job_continue_line,
                    "name": "",
                    "shell": None,
                    "continue_on_error": False,
                    "continue_line": None,
                    "run_line": None,
                    "run_lines": [],
                    "runs_on": job_runs_on,
                    "default_shell": job_default_shell or wf_default_shell,
                }
                rest = stripped[1:].lstrip(" ")
                if rest:
                    cur["key_indent"] = indent + (len(stripped) - len(rest))
                    key, sep, val = rest.partition(":")
                    if sep:
                        i = apply_step_kv(cur, key.strip(), val, i + 1, indent, i)
                        continue
                i += 1
                continue
            if cur is not None:
                if cur["key_indent"] is None and indent > cur["indent"]:
                    cur["key_indent"] = indent
                if cur["key_indent"] is not None and indent == cur["key_indent"]:
                    key, sep, val = stripped.partition(":")
                    if sep:
                        i = apply_step_kv(cur, key.strip(), val, i + 1, indent, i)
                        continue
        i += 1
    flush()
    return steps


def ci_hygiene_leads(root, listed):
    """Zero-LLM CI workflow leads where test/check steps can silently pass on failure."""
    leads = []
    for path in sorted(p for p in listed if CI_WORKFLOW_RE.search(p)):
        raw = read_text(root / path, root=root)
        if not raw:
            continue
        lines = raw.splitlines()
        if "/.github/workflows/" in f"/{path}":
            flagged_job_coe = set()
            for step in _parse_gha_steps(lines):
                step_is_check = bool(CI_CHECK_STEP_NAME_RE.search(step["name"])) or any(
                    CI_CHECK_CMD_RE.search(_strip_yaml_comment(cmd)) for _, cmd in step["run_lines"]
                )
                job_is_check = step_is_check or bool(CI_CHECK_STEP_NAME_RE.search(step.get("job_name", "")))
                if job_is_check and step.get("job_continue_on_error") and step.get("job_continue_line") and step["job_continue_line"] not in flagged_job_coe:
                    flagged_job_coe.add(step["job_continue_line"])
                    leads.append(("CI_ERROR_MASKED", path, step["job_continue_line"], f'job "{step.get("job_name") or "check"}" sets `continue-on-error: true`, masking check failures'))
                if not step_is_check:
                    continue
                if step["continue_on_error"] and step["continue_line"]:
                    leads.append(("CI_ERROR_MASKED", path, step["continue_line"], f'step "{step["name"] or "test"}" sets `continue-on-error: true`, masking check failures'))
                clean_run_lines = _join_shell_continuations(step["run_lines"])
                effective_shell = (step["shell"] or step["default_shell"] or "").strip().lower()
                shell_has_pipefail = effective_shell in ("bash", "pwsh", "powershell") or "pipefail" in effective_shell
                is_windows = "windows" in step["runs_on"]
                pipefail_on = shell_has_pipefail
                errexit_disabled = False
                for lineno, clean_cmd in clean_run_lines:
                    if CI_PIPEFAIL_DISABLE_RE.search(clean_cmd):
                        pipefail_on = False
                    elif CI_PIPEFAIL_ENABLE_RE.search(clean_cmd):
                        pipefail_on = True
                    if CI_SET_PLUS_E_RE.search(clean_cmd):
                        errexit_disabled = True
                    elif CI_SET_MINUS_E_RE.search(clean_cmd):
                        errexit_disabled = False
                    # Only skip pure standalone echo/printf/set lines without compound chaining (`&&`, `||`, `;`).
                    if re.match(r"^(?:echo|printf|set)\b", clean_cmd) and not re.search(r"&&|\|\||;", _strip_shell_quotes(clean_cmd)):
                        continue
                    unquoted_cmd = _strip_shell_quotes(clean_cmd)
                    is_check_line = bool(CI_CHECK_CMD_RE.search(clean_cmd)) or (
                        bool(CI_CHECK_STEP_NAME_RE.search(step["name"])) and not CI_NON_CHECK_UTIL_RE.match(clean_cmd)
                    )
                    if not is_check_line:
                        continue
                    if CI_ERROR_MASK_RE.search(unquoted_cmd):
                        leads.append(("CI_ERROR_MASKED", path, lineno, f'check command masks non-zero exit (`{clean_cmd[:70]}`)'))
                    elif errexit_disabled:
                        leads.append(("CI_ERROR_MASKED", path, lineno, f'check command runs after `set +e`, masking non-zero exit (`{clean_cmd[:70]}`)'))
                    if (
                        not is_windows
                        and not pipefail_on
                        and CI_PIPE_CONSUMER_RE.search(unquoted_cmd)
                    ):
                        leads.append(
                            (
                                "CI_PIPEFAIL_MASKED",
                                path,
                                lineno,
                                f'piped check command without active `pipefail` (GitHub Actions only enables `-eo pipefail` when `shell: bash` is explicit; omitted `shell:` runs `bash -e {{0}}` and masks test failure): `{clean_cmd[:70]}`',
                            )
                        )
        else:
            pipefail_on = False
            for idx, line in enumerate(lines, 1):
                indent = len(line) - len(line.lstrip(" "))
                clean = _strip_yaml_comment(line).strip()
                if indent == 0 and clean.endswith(":"):
                    pipefail_on = False
                    continue
                if re.match(r"^allow_failure\s*:\s*true\b", clean, re.I):
                    leads.append(("CI_ERROR_MASKED", path, idx, "CI job sets `allow_failure: true`, masking failures"))
                    continue
                if clean.startswith("- "):
                    clean = _strip_yaml_quotes(clean[2:].strip())
                if CI_PIPEFAIL_DISABLE_RE.search(clean):
                    pipefail_on = False
                elif CI_PIPEFAIL_ENABLE_RE.search(clean):
                    pipefail_on = True
                unquoted = _strip_shell_quotes(clean)
                if (not re.match(r"^(?:echo|printf)\b", clean) or re.search(r"&&|\|\||;", unquoted)) and CI_CHECK_CMD_RE.search(clean):
                    if CI_ERROR_MASK_RE.search(unquoted):
                        leads.append(("CI_ERROR_MASKED", path, idx, f'CI check command masks non-zero exit (`{clean[:70]}`)'))
                    elif not pipefail_on and CI_PIPE_CONSUMER_RE.search(unquoted):
                        leads.append(("CI_PIPEFAIL_MASKED", path, idx, f'piped CI check command without `set -o pipefail` (`{clean[:70]}`)'))
    return leads


PERF_PATTERNS = (
    ("PERF-EVENTLOOP", 3, (".ts", ".tsx", ".js", ".mjs", ".cjs"), re.compile(r"\b(?:readFileSync|writeFileSync|pbkdf2Sync|scryptSync|gzipSync|spawnSync|execSync)\s*\("), "synchronous blocking call on Node event loop"),
    ("PERF-TIMEOUT", 3, (".ts", ".tsx", ".js", ".mjs", ".cjs"), re.compile(r"(?m)^(?:export\s+)?const\s+\w+\s*=\s*AbortSignal\.timeout\s*\("), "module-level AbortSignal.timeout() expires once for all requests"),
    ("PERF-SSR-BLOAT", 2, (".tsx", ".jsx"), re.compile(r"""^['"]use client['"]"""), "root/layout 'use client' boundary (check leaf scoping)"),
    ("PERF-QUADRATIC", 2, (".ts", ".tsx", ".js", ".mjs", ".cjs"), re.compile(r"\.reduce\s*\(\s*\([^)]*\)\s*=>\s*(?:\[\s*\.\.\.|\(\s*\{\s*\.\.\.)"), "O(N^2) array/object spread inside .reduce() accumulator"),
    ("PERF-POOL-STARVE", 3, (".ts", ".tsx", ".js", ".mjs", ".cjs", ".py"), re.compile(r"\bPromise\.all\s*\(\s*\w+\.map\s*\(\s*async\b"), "unbounded Promise.all(items.map(async ...)) concurrency fan-out"),
)


def write_perf_candidates(out, commit, root, paths):
    """Top-30 systemic performance candidates written to perf_candidates.tsv for SYS counterfactual verification."""
    hits = []
    for path in paths:
        if TEST_PATH.search(path) or re.search(r"(^|/)(?:cli|scripts|bin|migrations)/", path, re.I):
            continue
        ext = posixpath.splitext(path.lower())[1]
        txt = read_text(root / path)
        if not txt:
            continue
        for pid, weight, exts, pat, desc in PERF_PATTERNS:
            if ext not in exts:
                continue
            if pid == "PERF-SSR-BLOAT" and posixpath.basename(path) not in ("layout.tsx", "layout.jsx", "page.tsx", "page.jsx"):
                continue
            for m in pat.finditer(txt):
                line = txt.count("\n", 0, m.start()) + 1
                hits.append((weight, pid, path, line, desc))
                break
        if ext == ".py":
            try:
                tree = ast.parse(txt)
            except SyntaxError:
                continue
            for node in ast.walk(tree):
                if isinstance(node, ast.AsyncFunctionDef):
                    for sub in ast.walk(node):
                        if isinstance(sub, ast.Call):
                            fn = sub.func
                            if isinstance(fn, ast.Attribute) and fn.attr == "sleep" and isinstance(fn.value, ast.Name) and fn.value.id == "time":
                                hits.append((3, "PERF-EVENTLOOP", path, sub.lineno, "blocking time.sleep() inside async def"))
                            elif isinstance(fn, ast.Attribute) and isinstance(fn.value, ast.Name) and fn.value.id == "requests":
                                hits.append((3, "PERF-EVENTLOOP", path, sub.lineno, f"blocking requests.{fn.attr}() inside async def"))
                elif isinstance(node, (ast.For, ast.AsyncFor)):
                    for sub in ast.walk(node):
                        if isinstance(sub, ast.Call):
                            fn = sub.func
                            if isinstance(fn, ast.Attribute) and isinstance(fn.value, ast.Name) and fn.value.id == "requests":
                                hits.append((3, "PERF-NPLUS1", path, sub.lineno, f"HTTP call requests.{fn.attr}() inside loop"))
                            elif isinstance(fn, ast.Attribute) and fn.attr in ("execute", "fetchall", "fetchone"):
                                hits.append((3, "PERF-NPLUS1", path, sub.lineno, f"DB .{fn.attr}() call inside loop"))
                elif isinstance(node, ast.ClassDef):
                    for item in node.body:
                        if isinstance(item, (ast.FunctionDef, ast.AsyncFunctionDef)):
                            for dec in item.decorator_list:
                                dtxt = ast.unparse(dec) if hasattr(ast, "unparse") else ""
                                is_unbounded = False
                                if re.search(r"(?:^|\.)cache(?:\(\))?$", dtxt):
                                    is_unbounded = True
                                elif "lru_cache" in dtxt and isinstance(dec, ast.Call):
                                    pos_none = bool(dec.args) and isinstance(dec.args[0], ast.Constant) and dec.args[0].value is None
                                    kw_none = any(
                                        kw.arg == "maxsize" and isinstance(kw.value, ast.Constant) and kw.value.value is None
                                        for kw in dec.keywords
                                    )
                                    is_unbounded = pos_none or kw_none
                                if is_unbounded:
                                    hits.append((3, "PERF-UNBOUNDED-CACHE", path, item.lineno, f"unbounded @{dtxt} on class method retains self"))
    hits.sort(key=lambda h: (-h[0], h[2], h[3]))
    top = hits[:30]
    with open(out / "perf_candidates.tsv", "w", encoding="utf-8") as handle:
        handle.write(f"# commit {commit}\npattern_id\tfile\tline\tdescription\n")
        for _, pid, path, line, desc in top:
            handle.write(f"{pid}\t{path}\t{line}\t{desc}\n")
    return top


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


JS_REGEX_PREV_KEYWORDS = frozenset(
    {"return", "case", "throw", "in", "of", "typeof", "void", "delete", "await", "yield", "new", "else", "do"}
)
JS_REGEX_PREV_CHARS = frozenset("(=,:[!&|?{};+-*%^~<>\n")


def _can_start_js_regex(text, slash_pos):
    """Whether `/` at `slash_pos` can start a JS regex literal rather than a division operator."""
    j = slash_pos - 1
    while j >= 0 and text[j] in " \t\r":
        j -= 1
    if j < 0:
        return True
    ch = text[j]
    if ch in ("+", "-") and j > 0 and text[j - 1] == ch:
        return False
    if ch in JS_REGEX_PREV_CHARS:
        return True
    if ch.isalnum() or ch in ("_", "$"):
        k = j
        while k >= 0 and (text[k].isalnum() or text[k] in ("_", "$")):
            k -= 1
        return text[k + 1 : j + 1] in JS_REGEX_PREV_KEYWORDS
    return False


def _skip_js_slash(text, i, limit):
    """If `text[i]` starts a JS comment or regex literal, return the index just past it; else None."""
    if i + 1 < limit and text[i + 1] == "/":
        nl = text.find("\n", i + 2, limit)
        return limit if nl < 0 else nl + 1
    if i + 1 < limit and text[i + 1] == "*":
        end = text.find("*/", i + 2, limit)
        return limit if end < 0 else end + 2
    # Reject JSX closing tags (`</span>`, `</>`) and self-closing tags (`<Tag a={1} />`, while still allowing `/>/`).
    if i > 0 and text[i - 1] == "<":
        return None
    if i + 1 < limit and text[i + 1] == ">" and not (i + 2 < limit and text[i + 2] == "/"):
        return None
    if not _can_start_js_regex(text, i):
        return None
    j = i + 1
    in_class = False
    while j < limit:
        c = text[j]
        if c == "\n":
            return None
        if c == "\\":
            if j + 1 >= limit or text[j + 1] == "\n":
                return None
            j += 2
            continue
        if c == "[":
            in_class = True
        elif c == "]" and in_class:
            in_class = False
        elif c == "/" and not in_class:
            return j + 1
        j += 1
    return None


def _scan_balanced_call_end(text, start):
    """Return index of the closing ')' matching the already-open test(...) call starting at start."""
    depth, quote, i, limit = 1, None, start, len(text)
    while i < limit and depth > 0:
        ch = text[i]
        if quote:
            if ch == "\\":
                i += 1
            elif ch == quote:
                quote = None
        elif ch in "'\"`":
            quote = ch
        elif ch == "/":
            skipped = _skip_js_slash(text, i, limit)
            if skipped is not None:
                i = skipped
                continue
        elif ch == "(":
            depth += 1
        elif ch == ")":
            depth -= 1
            if depth == 0:
                return i
        i += 1
    return limit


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
        elif ch == "/":
            skipped = _skip_js_slash(text, i, call_end)
            if skipped is not None:
                i = skipped
                continue
        elif ch == "{":
            depth += 1
        elif ch == "}":
            depth -= 1
            if depth == 0:
                return text[open_at + 1 : i]
        i += 1
    return ""
