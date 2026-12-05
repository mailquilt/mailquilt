"""inventory.md: facts a reader skims past and a script counts exactly.

It lists what each dependency is used for, what each published package exposes, source files nothing imports,
and tests with the same body. Each row is a lead to check, not a finding.
"""

import fnmatch
import json
import posixpath
import re
from collections import defaultdict, namedtuple

from links import JS_EXTENSIONS, JS_IMPORT, resolve_package
from shared import read_text

TEST_CALL = re.compile(r"""\b(?:test|it)(?:\.(?:only|concurrent))?\s*\(\s*(['"`])((?:(?!\1).)*)\1\s*,""")
PY_TEST = re.compile(r"^([ \t]*)def (test_\w+)\(self[^)]*\):[^\n]*\n", re.MULTILINE)
TEST_PATH = re.compile(r"(^|/)([\w-]*tests?|__tests__)/|[._-](test|spec)\.[cm]?[jt]sx?$|(^|/)test_[^/]*\.py$")
CONFIG_FILE = re.compile(r"(^|/)[^/]*\.config\.[cm]?[jt]s$")
# Files that run tools by name: config files and task runners. CI folders are matched by their path.
TOOL_FILE = re.compile(r"(^|/)[^/]*\.config\.[cm]?[jt]s$|(^|/)(Makefile|justfile|\.pre-commit-config\.yaml|lefthook\.yml)$")
IMPORT_NAMES = re.compile(r"""import\s+(?:type\s+)?([^'";]+?)\s+from\s*['"]([^'"]+)['"]|(?:const|let|var)\s+([^=]+?)\s*=\s*require\(\s*['"]([^'"]+)['"]""")
# Files that are loaded by convention or by a tool, so nothing needs to import them.
ENTRY_NAMES = ("index.", "main.", "__init__", "__main__", "server.", "cli.", "app.", "worker.")
ENTRY_PATH = re.compile(r"\.config\.|(^|/)(scripts|bin|migrations|docs?|examples?)/|\.d\.ts$")
# Files that name the scripts and modules they run.
NAMING_FILES = ("Dockerfile", "Makefile", "Procfile")
NAMING_EXTENSIONS = (".toml", ".cfg", ".ini", ".yml", ".yaml", ".html", ".htm")
# Shorter bodies match too often by chance to be worth listing.
MIN_TEST_BODY = 40
MIN_PACKAGE_FILES = 10

Dependency = namedtuple(
    "Dependency",
    [
        "manifest",  # the package.json that declares it
        "field",  # dependencies, devDependencies or optionalDependencies
        "name",
        "users",  # the package's files that import it
        "size",  # how many packages installing it brings in, from package-lock.json, or None without one
        "elsewhere",  # imported nowhere, but named in a script, CI or config file
        "uses",  # how often the names imported from it are used in those files
        "may_be_tool",  # it has bin names in the lockfile, or there's no lockfile to say
        "package_files",  # how many of the package's files in scope are read for imports
    ],
)


def write_inventory(out, commit, root, paths, listed, edges):
    """Writes inventory.md. Returns how many rows each kind of lead got, for scope's summary."""
    deps = [d for d in dependency_uses(root, paths, listed) if worth_checking(d)]
    dead = unimported(root, paths, listed, edges)
    surface = package_surface(root, paths, listed)
    dups = duplicate_tests(root, paths)
    with open(out / "inventory.md", "w", encoding="utf-8") as handle:
        handle.write(f"# Inventory at commit {commit}\n\nCounted by `audit.py scope`. Each row is a lead to check, not a finding.\n\n")
        handle.write("## Dependencies imported by no file, or by one\n\n| package.json | field | dependency | file that imports it | uses there | packages it installs |\n| --- | --- | --- | --- | --- | --- |\n")
        for dep in deps:
            user = dep.users[0] if dep.users else "none"
            uses = dep.uses if dep.users else "-"
            size = dep.size if dep.size is not None else "?"
            handle.write(f"| {dep.manifest} | {dep.field} | {dep.name} | {user} | {uses} | {size} |\n")
        handle.write("\n## Package entry points no file outside the package imports\n\n| package.json | entry | importers outside |\n| --- | --- | --- |\n")
        for kind, manifest, what, users in surface:
            if kind == "entry" and not users:
                handle.write(f"| {manifest} | {what} | none |\n")
        handle.write("\n## `export *` in package entry files\n\n")
        handle.writelines(f"- {what}\n" for kind, _, what, _ in surface if kind == "export *")
        handle.write("\n## Test files a package's `files` list ships\n\n")
        handle.writelines(f"- {manifest} {what}: {', '.join(users[:5])}{' and more' if len(users) > 5 else ''}\n" for kind, manifest, what, users in surface if kind == "ships tests")
        handle.write("\n## Source files no file imports and no package.json, script or config names\n\n")
        handle.writelines(f"- {path}\n" for path in dead)
        handle.write("\n## Tests with the same body\n\n")
        for group in dups:
            handle.write("- " + "; ".join(f'{p}:{line} "{name}"' for p, line, name in group) + "\n")
    entries = sum(1 for kind, *_, users in surface if kind == "entry" and not users)
    others = sum(1 for kind, *_ in surface if kind != "entry")
    return len(deps), entries + others, len(dups), len(dead)


def is_manifest(path):
    """A package.json of the repo's own, not of an installed dependency."""
    return posixpath.basename(path) == "package.json" and "node_modules/" not in path


# ---------------------------------------------------------------- dependencies


def worth_checking(dep):
    """Whether a dependency is imported by no file, or by one file that uses it lightly."""
    # In a package of a few files, such as a sample project, each dependency used once is the norm,
    # unless the lockfile shows it brings in more than itself.
    if dep.package_files < MIN_PACKAGE_FILES and (dep.size is None or dep.size < 2):
        return False
    if not dep.users:
        # A dev tool is run as a command, not imported; without its bin names from the lockfile, leave it out.
        return not (dep.elsewhere or (dep.field == "devDependencies" and dep.may_be_tool))
    lone_user = dep.users[0]
    return not (len(dep.users) > 1 or dep.uses > 3 or CONFIG_FILE.search(lone_user) or TEST_PATH.search(lone_user))


def dependency_uses(root, paths, listed):
    """For each dependency each package.json declares: the files in that package that import it, and its install size."""
    lock = {}
    if "package-lock.json" in listed:
        try:
            lock = json.loads(read_text(root / "package-lock.json"))
        except ValueError:
            lock = {}
    manifests = sorted(p for p in listed if is_manifest(p))
    folders = [posixpath.dirname(m) for m in manifests]
    texts = {p: read_text(root / p) for p in paths if p.endswith(JS_EXTENSIONS)}
    run_text = command_text(root, listed)
    rows = []
    for manifest, folder in zip(manifests, folders):
        try:
            data = json.loads(read_text(root / manifest))
        except ValueError:
            continue
        # The package's own files: under its folder, and not under a package inside it.
        inner = [f for f in folders if f != folder and (not folder or f.startswith(folder + "/"))]
        mine = [p for p in texts if (not folder or p.startswith(folder + "/")) and not any(p.startswith(f + "/") for f in inner)]
        for field in ("dependencies", "devDependencies", "optionalDependencies"):
            for name in sorted(n for n in (data.get(field) or {}) if not n.startswith("@types/")):
                spec = re.compile(rf"""(['"]){re.escape(name)}(/[^'"]*)?\1""")
                users = [p for p in mine if spec.search(texts[p]) and any(s == name or s.startswith(name + "/") for _, s in JS_IMPORT.findall(texts[p]))]
                uses = sum(references(texts[p], name) for p in users)
                bins = list((lock.get("packages", {}).get(f"node_modules/{name}", {}).get("bin") or {}))
                words = [name, name.split("/")[-1], *bins]
                elsewhere = not users and any(re.search(rf"(?<![\w@/-]){re.escape(w)}(?![\w-])", run_text) for w in words)
                size = lock_closure(lock, name) if lock else None
                rows.append(Dependency(manifest, field, name, users, size, elsewhere, uses, bool(bins) or not lock, len(mine)))
    return rows


def command_text(root, listed):
    """Where a tool is used without an import: package.json scripts, CI and config files, as one text."""
    runs = []
    for path in listed:
        if is_manifest(path):
            try:
                runs += [str(v) for v in (json.loads(read_text(root / path)).get("scripts") or {}).values()]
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
    packages = lock.get("packages", {})
    seen, todo = set(), [f"node_modules/{name}"]
    while todo:
        key = todo.pop()
        if key in seen or key not in packages:
            continue
        seen.add(key)
        for dep in {**packages[key].get("dependencies", {}), **packages[key].get("optionalDependencies", {})}:
            # A dependency is found in the nearest node_modules folder, walking up from the package that needs it.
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
    """Rows of (kind, package.json, what, files) for each published package.json.

    Kinds: "entry" for each entry point, with the files outside the package that import it; "export *" for each
    such line in its entry files; and "ships tests" for each `files` pattern that ships test files.
    """
    rows = []
    texts = {p: read_text(root / p) for p in paths if p.endswith(JS_EXTENSIONS)}
    # A changelog announcing an entry point doesn't document it.
    docs = "\n".join(read_text(root / p) for p in paths if p.endswith((".md", ".mdx")) and not posixpath.basename(p).upper().startswith(("CHANGELOG", "HISTORY")))
    for manifest in sorted(p for p in listed if is_manifest(p)):
        try:
            data = json.loads(read_text(root / manifest))
        except ValueError:
            continue
        name, folder = data.get("name"), posixpath.dirname(manifest)
        if not isinstance(name, str) or data.get("private") is True:
            continue
        rows += entry_points(manifest, name, folder, data, texts, docs)
        rows += export_stars(name, folder, data, paths, texts)
        rows += shipped_tests(manifest, folder, data, listed)
    return rows


def entry_spec(name, key):
    """The import that loads an exports key: `pkg` for ".", `pkg/sub` for "./sub"."""
    return name if key == "." else f"{name}/{key[2:]}"


def entry_points(manifest, name, folder, data, texts, docs):
    """An "entry" row for each entry point in exports, with the files outside the package that import it."""
    exports = data.get("exports")
    if not (isinstance(exports, dict) and any(k.startswith(".") for k in exports)):
        return []
    outside = [p for p in texts if not p.startswith(folder + "/")]
    rows = []
    for key in sorted(k for k in exports if k.startswith(".") and not k.endswith("package.json")):
        spec = entry_spec(name, key)
        users = [p for p in outside if any(s == spec for _, s in JS_IMPORT.findall(texts[p]))]
        # A documented entry point is public API for the package's own users, whoever imports it here.
        if key != "." and not users and re.search(rf"{re.escape(spec)}(?![\w/-])", docs):
            continue
        rows.append(("entry", manifest, spec, users))
    return rows


def export_stars(name, folder, data, paths, texts):
    """An "export *" row for each `export * from` line in the package's entry files."""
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
    """A "ships tests" row for each pattern in the `files` list that takes test files into the published package."""
    shipped = data.get("files")
    if not isinstance(shipped, list):
        return []
    mine = [p for p in listed if p.startswith(folder + "/")]
    rows = []
    for pattern in shipped:
        base = posixpath.normpath(posixpath.join(folder, pattern.rstrip("/")))
        tests = [p for p in mine if (p == base or p.startswith(base + "/") or fnmatch.fnmatch(p, base)) and TEST_PATH.search(p[len(folder) + 1:])]
        if tests:
            rows.append(("ships tests", manifest, f'"files": "{pattern}"', tests))
    return rows


# ---------------------------------------------------------------- unimported files


def unimported(root, paths, listed, edges):
    """Source files no other file imports and no package.json, script or config names: candidates for dead code."""
    imported = {t for targets in edges.values() for t in targets}
    source_texts = {p: read_text(root / p) for p in paths if p.endswith(JS_EXTENSIONS) or p.endswith(".py")}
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
        # Loaded by a name in a string, such as a job runner's list or path.join(dir, "prepare.ts").
        word = re.escape(posixpath.basename(stem))
        if any(re.search(rf"""['"`/]{word}(\.[\w]+)?['"`]""", text) for other, text in source_texts.items() if other != path):
            continue
        found.append(path)
    return sorted(found)


# ---------------------------------------------------------------- tests with the same body


def duplicate_tests(root, paths):
    """Groups of tests, anywhere in the repo, whose bodies are the same once whitespace is ignored."""
    groups = defaultdict(list)
    for path in (p for p in paths if TEST_PATH.search(p) and p.endswith(JS_EXTENSIONS + (".py",))):
        for line, name, body in test_bodies(path, read_text(root / path)):
            if len(body) >= MIN_TEST_BODY:
                groups[body].append((path, line, name))
    return sorted(g for g in groups.values() if len(g) > 1)


def test_bodies(path, text):
    """(line, name, normalized body) for each test case in a JS, TS or Python test file."""
    found = []
    if path.endswith(".py"):
        for m in PY_TEST.finditer(text):
            # The body is every line after the `def` that's indented deeper than it, blank lines included.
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


def block_after(text, start):
    """The text of the first {...} block from start, by counting braces outside strings."""
    open_at = text.find("{", start)
    if open_at < 0:
        return ""
    depth, quote, i = 0, None, open_at
    while i < len(text):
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
