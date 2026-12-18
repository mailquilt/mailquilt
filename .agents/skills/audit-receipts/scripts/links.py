"""Which file imports which, for `links.tsv`, and the import cycles that exist at run time, for `cycles.tsv`.

Imports are read from the text of JS, TS, Python and Go files (with comments stripped and tsconfig aliases
resolved), without running or building anything. Other languages get a GAP line instead of links.
"""

import json
import posixpath
import re
from collections import Counter, defaultdict, deque

from shared import read_text, slice_order

JS_EXTENSIONS = (".ts", ".tsx", ".js", ".jsx", ".mts", ".cts", ".mjs", ".cjs", ".vue", ".svelte", ".astro")
JS_SOURCE_FOR = {".js": (".ts", ".tsx"), ".jsx": (".tsx",), ".mjs": (".mts",), ".cjs": (".cts",)}
JS_IMPORT = re.compile(r"""(?:\bfrom|\bimport|\b(?:require|import)\s*\()\s*(['"])([^'"\n]+)\1""")
JS_STATIC = re.compile(r"""^[ \t]*(?:import|export)\b([^;'"]*?)\bfrom\s*(['"])([^'"\n]+)\2|^[ \t]*import\s*(['"])([^'"\n]+)\4""", re.MULTILINE)
JS_REQUIRE = re.compile(r"""\brequire\(\s*(['"])([^'"\n]+)\1\s*\)""")
BUILT_FOLDERS = ("dist/", "build/", "lib/", "out/")
PY_IMPORT = re.compile(r"^[ \t]*import[ \t]+([\w. \t,]+)", re.MULTILINE)
PY_FROM = re.compile(r"^[ \t]*from[ \t]+(\.*)([A-Za-z_][\w.]*)?[ \t]+import[ \t]+\(?([\w \t,*]+)", re.MULTILINE)
GO_BLOCK = re.compile(r"^import\s*\(([^)]*)\)", re.MULTILINE)
GO_SINGLE = re.compile(r'^import\s+(?:[\w.]+\s+)?"([^"]+)"', re.MULTILINE)
GO_PATH = re.compile(r'"([^"]+)"')
GO_MODULE = re.compile(r"^module\s+(\S+)", re.MULTILINE)

# Single-pass string-aware JS/TS/Go/JSONC comment stripper: strings stay intact so globs like "@/*" and "src/**/*" survive.
JS_TOKEN = re.compile(
    r'"(?:[^"\\\n]|\\.)*"'
    r"|'(?:[^'\\\n]|\\.)*'"
    r"|`(?:[^`\\]|\\.)*`"
    r"|/\*[\s\S]*?\*/"
    r"|(?<!\\)//[^\n]*"
)
PY_COMMENT = re.compile(r"(?m)#[^\n]*")

OTHER_CODE = {
    ".rs": "Rust", ".java": "Java", ".kt": "Kotlin", ".kts": "Kotlin", ".scala": "Scala", ".rb": "Ruby",
    ".php": "PHP", ".cs": "C#", ".fs": "F#", ".swift": "Swift", ".m": "Objective-C", ".c": "C", ".h": "C",
    ".cc": "C++", ".cpp": "C++", ".hpp": "C++", ".ex": "Elixir", ".exs": "Elixir", ".erl": "Erlang",
    ".dart": "Dart", ".lua": "Lua", ".zig": "Zig", ".clj": "Clojure", ".hs": "Haskell",
}


def strip_js_comments_preserve_lines(text):
    """Strip JS/TS/Go/JSONC comments outside string/template literals while keeping exact line counts."""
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


def import_graph(root, paths, listed):
    """Which file imports which, the import cycles at run time, and GAP lines for code whose imports can't be read."""
    files, tracked = set(paths), set(listed)
    packages = workspace_packages(root, listed)
    aliases = tsconfig_aliases(root, listed)
    modules = python_modules(paths, tracked)
    go_modules = {}
    for mod in (p for p in listed if posixpath.basename(p) == "go.mod"):
        found = GO_MODULE.search(read_text(root / mod))
        if found:
            go_modules[found.group(1)] = posixpath.dirname(mod) or "."
    go_packages = defaultdict(list)
    for path in (p for p in paths if p.endswith(".go") and not p.endswith("_test.go")):
        go_packages[posixpath.dirname(path) or "."].append(path)

    edges, runtime, unread = {}, {}, Counter()
    for path in paths:
        extension = posixpath.splitext(path)[1]
        if path.endswith(JS_EXTENSIONS):
            text = strip_js_comments_preserve_lines(read_text(root / path))
            edges[path] = js_imports(path, text, files, packages, aliases)
            runtime[path] = js_runtime_imports(path, text, files, packages, aliases)
        elif extension == ".py":
            text = strip_py_comments(read_text(root / path))
            edges[path] = python_imports(path, text, files, modules)
            runtime[path] = python_runtime_imports(path, text, files, modules)
        elif extension == ".go":
            edges[path] = go_imports(path, strip_js_comments_preserve_lines(read_text(root / path)), files, go_modules, go_packages)
        elif extension in OTHER_CODE:
            unread[OTHER_CODE[extension]] += 1
    gaps = [
        f"GAP links for {count} {language} files: scope reads imports only in JS, TS, Python and Go, so links.tsv lists none for them"
        for language, count in sorted(unread.items())
    ]
    return edges, runtime_cycles(runtime), gaps


# ---------------------------------------------------------------- JS and TS


def workspace_packages(root, listed):
    """Each package in the repo by its name: its folder and its parsed package.json."""
    packages = {}
    for path in (p for p in listed if posixpath.basename(p) == "package.json"):
        try:
            data = json.loads(read_text(root / path))
        except ValueError:
            continue
        if isinstance(data, dict) and isinstance(data.get("name"), str):
            packages[data["name"]] = (posixpath.dirname(path), data)
    return packages


def tsconfig_aliases(root, listed):
    """Extract prefix path aliases (like '@/*' -> 'src/*') from tsconfig.json files."""
    aliases = []
    for path in (p for p in listed if posixpath.basename(p) == "tsconfig.json"):
        raw = strip_js_comments_preserve_lines(read_text(root / path))
        raw = re.sub(r",(\s*[}\]])", r"\1", raw)
        try:
            data = json.loads(raw)
        except ValueError:
            continue
        if not isinstance(data, dict):
            continue
        opts = data.get("compilerOptions")
        if not isinstance(opts, dict):
            continue
        paths = opts.get("paths")
        if not isinstance(paths, dict):
            continue
        folder = posixpath.dirname(path)
        base_url = opts.get("baseUrl")
        base_dir = posixpath.normpath(posixpath.join(folder, base_url.lstrip("/"))) if isinstance(base_url, str) and base_url else folder
        if base_dir == ".":
            base_dir = ""
        for key, vals in paths.items():
            if not isinstance(key, str) or not key.endswith("/*") or not isinstance(vals, list) or not vals:
                continue
            target = vals[0]
            if isinstance(target, str) and target.endswith("/*"):
                clean_target = target[:-1].lstrip("/")
                aliases.append((folder, key[:-1], posixpath.normpath(posixpath.join(base_dir, clean_target))))
    return sorted(aliases, key=lambda a: (-len(a[0]), -len(a[1])))


def js_imports(path, text, files, packages, aliases=()):
    """Every file in scope that a JS or TS file imports, at load time or later."""
    targets = set()
    for _, spec in JS_IMPORT.findall(text):
        found = resolve_import(path, spec, files, packages, aliases)
        if found and found != path:
            targets.add(found)
    return targets


def js_runtime_imports(path, text, files, packages, aliases=()):
    """(line, file) for each import that loads another file in scope when this one loads."""
    found = []
    specs = [(m.start(), m.group(3) or m.group(5)) for m in JS_STATIC.finditer(text) if m.group(5) or not type_only(m.group(1))]
    specs += [(m.start(), m.group(2)) for m in JS_REQUIRE.finditer(text)]
    for start, spec in specs:
        target = resolve_import(path, spec, files, packages, aliases)
        if target and target != path:
            found.append((text.count("\n", 0, start) + 1, target))
    return found


def type_only(clause):
    """`import type { A }`, `export type { A }` and `import { type A, type B }` are erased at run time."""
    clause = clause.strip()
    if re.match(r"type\b(?!\s*(,|from\b))", clause):
        return True
    names = re.fullmatch(r"\{([^}]*)\}", clause, re.DOTALL)
    items = [n.strip() for n in names.group(1).split(",") if n.strip()] if names else []
    return bool(items) and all(re.match(r"type\s", n) for n in items)


def resolve_import(path, spec, files, packages, aliases=()):
    """The file in scope that an import in `path` loads: relative path, tsconfig alias, or workspace package."""
    spec = spec.split("?")[0]
    if spec.startswith("."):
        return resolve_js(posixpath.join(posixpath.dirname(path), spec), files)
    for folder, prefix, target_prefix in aliases:
        if (not folder or path.startswith(folder + "/")) and spec.startswith(prefix):
            found = resolve_js(posixpath.join(target_prefix, spec[len(prefix):]), files)
            if found:
                return found
    return resolve_package(spec, packages, files)


def resolve_js(base, files):
    """The file a JS or TS import of `base` loads, trying extensions and index files the way bundlers do."""
    base = posixpath.normpath(base)
    tries = [base]
    for decl_ext, repls in ((".d.ts", (".ts", ".tsx")), (".d.mts", (".mts",)), (".d.cts", (".cts",))):
        if base.endswith(decl_ext):
            stem = base[: -len(decl_ext)]
            tries += [stem + e for e in repls]
            break
    else:
        stem, extension = posixpath.splitext(base)
        tries += [stem + e for e in JS_SOURCE_FOR.get(extension, ())]
    tries += [base + e for e in JS_EXTENSIONS] + [f"{base}/index{e}" for e in JS_EXTENSIONS]
    return next((t for t in tries if t in files), None)


def resolve_package(spec, packages, files):
    """The file an import of a workspace package by name loads: its exports entry, mapped back to source."""
    name = next((n for n in sorted(packages, key=len, reverse=True) if spec == n or spec.startswith(n + "/")), None)
    if name is None:
        return None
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
        for candidate in (target, built_to_source(target)):
            found = resolve_js(posixpath.join(folder, candidate), files)
            if found:
                return found
    manifest = posixpath.join(folder, "package.json")
    return manifest if manifest in files else None


def export_target(value):
    """The file an entry of package.json's exports points at, preferring source over types."""
    if isinstance(value, str):
        return value
    if isinstance(value, list):
        return next(filter(None, map(export_target, value)), None)
    if isinstance(value, dict):
        keys = ["source", "development", "import", "module", "default", "require", "node", "browser", "types"]
        ordered = [value[k] for k in keys if k in value] + [v for k, v in value.items() if k not in keys]
        return next(filter(None, map(export_target, ordered)), None)
    return None


def built_to_source(target):
    """`dist/index.js` or `dist/index.d.ts` was most likely built from `src/index.ts` or `src/index.tsx`."""
    clean = target
    while clean.startswith("./"):
        clean = clean[2:]
    clean = posixpath.normpath(clean)
    for folder in BUILT_FOLDERS:
        if clean.startswith(folder):
            return "src/" + clean[len(folder):]
    return clean


# ---------------------------------------------------------------- Python and Go


def python_modules(paths, tracked):
    """Every dotted name each Python file can be imported by, from each folder that could be on the path."""
    index = defaultdict(set)
    for path in (p for p in paths if p.endswith(".py")):
        parts = path[: -len(".py")].split("/")
        for start in range(len(parts)):
            if start and "/".join(parts[:start]) + "/__init__.py" in tracked:
                continue
            module = parts[start:]
            if module[-1] == "__init__":
                module = module[:-1]
            if module:
                index[".".join(module)].add(path)
    return index


def python_imports(path, text, files, modules):
    """Every file in scope that a Python file imports, wherever the import is."""
    targets = set()
    for names in PY_IMPORT.findall(text):
        for name in (n.split()[0] for n in names.split(",") if n.strip()):
            parts = name.split(".")
            found = next((modules[".".join(parts[:n])] for n in range(len(parts), 0, -1) if ".".join(parts[:n]) in modules), set())
            targets |= found
    for dots, module, names in PY_FROM.findall(text):
        if not dots and not module:
            continue
        names = [n.split()[0] for n in names.split(",") if n.strip() and n.strip() != "*"]
        if dots:
            base = posixpath.dirname(path)
            for _ in range(len(dots) - 1):
                base = posixpath.dirname(base)
            folder = posixpath.join(base, *module.split(".")) if module else base
            for stem in [folder] + [posixpath.join(folder, n) for n in names]:
                targets |= {c for c in (f"{stem}.py", f"{stem}/__init__.py") if c in files}
        else:
            targets |= set().union(*(modules.get(f"{module}.{n}", set()) for n in names)) | modules.get(module, set())
    targets.discard(path)
    return targets


def python_runtime_imports(path, text, files, modules):
    """(line, file) for each import at the top level of a module."""
    found = []
    for number, line in enumerate(text.splitlines(), 1):
        if line.startswith(("import ", "from ")):
            found += [(number, t) for t in sorted(python_imports(path, line, files, modules))]
    return found


def go_imports(path, text, files, go_modules, go_packages):
    """Every Go file in scope in the packages a Go file imports from a module in the repo."""
    specs = GO_SINGLE.findall(text) + [s for block in GO_BLOCK.findall(text) for s in GO_PATH.findall(block)]
    targets = set()
    for spec in specs:
        for module, folder in go_modules.items():
            if spec == module or spec.startswith(module + "/"):
                package = posixpath.normpath(posixpath.join(folder, spec[len(module):].lstrip("/")))
                targets |= {p for p in go_packages.get(package, ()) if p in files}
    targets.discard(path)
    return targets


# ---------------------------------------------------------------- cycles


def runtime_cycles(edges):
    """One shortest cycle through each group of files that import each other at load time, as (from, line, to) steps."""
    graph = {a: sorted({t for _, t in targets if t in edges}) for a, targets in edges.items()}
    cycles = []
    for group in import_groups(graph):
        files = shortest_cycle(graph, group)
        cycles.append([(x, min(n for n, t in edges[x] if t == y), y) for x, y in zip(files, files[1:])])
    return sorted(cycles)


def import_groups(graph):
    """Groups of two or more files that each reach the others by imports: Tarjan's strongly connected components."""
    index, low, stack, on_stack, groups = {}, {}, [], set(), []
    counter = [0]

    def visit(start):
        work = [(start, iter(graph[start]))]
        index[start] = low[start] = counter[0]
        counter[0] += 1
        stack.append(start)
        on_stack.add(start)
        while work:
            node, children = work[-1]
            child = next(children, None)
            if child is None:
                work.pop()
                if work:
                    low[work[-1][0]] = min(low[work[-1][0]], low[node])
                if low[node] == index[node]:
                    group = set()
                    while True:
                        member = stack.pop()
                        on_stack.discard(member)
                        group.add(member)
                        if member == node:
                            break
                    if len(group) > 1:
                        groups.append(group)
            elif child not in index:
                index[child] = low[child] = counter[0]
                counter[0] += 1
                stack.append(child)
                on_stack.add(child)
                work.append((child, iter(graph[child])))
            elif child in on_stack:
                low[node] = min(low[node], index[child])

    for node in sorted(graph):
        if node not in index:
            visit(node)
    return groups


def shortest_cycle(graph, group):
    """The shortest cycle through a group's first file, found breadth first."""
    start = min(group)
    previous, queue, last = {start: None}, deque([start]), None
    while last is None:
        node = queue.popleft()
        for child in graph[node]:
            if child == start:
                last = node
                break
            if child in group and child not in previous:
                previous[child] = node
                queue.append(child)
    path = [last]
    while previous[path[-1]] is not None:
        path.append(previous[path[-1]])
    return path[::-1] + [start]


# ---------------------------------------------------------------- links.tsv and cycles.tsv


def write_links(out, commit, slices, edges, gaps):
    """links.tsv: for each slice, the slices it imports and the slices that import it, then each cross-slice import."""
    slice_of = slice_names(slices)
    cross = sorted(
        (slice_of[a], a, slice_of[b], b)
        for a, targets in edges.items()
        for b in targets
        if a in slice_of and b in slice_of and slice_of[a] != slice_of[b]
    )
    imports, importers = defaultdict(set), defaultdict(set)
    for source, _, target, _ in cross:
        imports[source].add(target)
        importers[target].add(source)
    with open(out / "links.tsv", "w", encoding="utf-8") as handle:
        handle.write(f"# commit {commit}\n# from static imports in JS, TS, Python and Go: relative paths, tsconfig aliases and workspace packages\n")
        handle.write("slice\timports\timported_by\n")
        for number in range(1, len(slices) + 1):
            name = f"S{number}"
            handle.write(f"{name}\t{' '.join(sorted(imports[name], key=slice_order))}\t{' '.join(sorted(importers[name], key=slice_order))}\n")
        handle.write("\n# each import that crosses slices\nfrom_slice\tfrom\tto_slice\tto\n")
        for row in cross:
            handle.write("\t".join(row) + "\n")
        if gaps:
            handle.write("\n# copy these into lead.txt\n")
            handle.writelines(f"# {gap}\n" for gap in gaps)
    return sum(len(t) for t in edges.values()), len(cross)


def write_cycles(out, commit, slices, cycles):
    """cycles.tsv: each group of files that import each other when they load, as one shortest cycle."""
    slice_of = slice_names(slices)
    with open(out / "cycles.tsv", "w", encoding="utf-8") as handle:
        handle.write(f"# commit {commit}\n# import cycles that exist at run time, from static value imports in JS, TS and Python;\n")
        handle.write("# type-only imports, dynamic import() and imports inside functions or TYPE_CHECKING blocks are left out\n")
        handle.write("cycle\tslice\tfrom\tline\tto\n")
        for number, steps in enumerate(cycles, 1):
            for source, line, target in steps:
                handle.write(f"C{number}\t{slice_of.get(source, '-')}\t{source}\t{line}\t{target}\n")


def slice_names(slices):
    """Each file's slice name: S1 for the first slice, and so on."""
    return {p: f"S{n}" for n, members in enumerate(slices, 1) for p, _ in members}
