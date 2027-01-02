"""Which file imports which, for `links.tsv`, and the import cycles that exist at run time, for `cycles.tsv`.

Imports are read from the text of JS, TS, Python and Go files (with comments stripped and tsconfig aliases
resolved), without running or building anything. Other languages get a GAP line instead of links.
"""

import json
import math
import posixpath
import re
from collections import Counter, defaultdict, deque

from _polyglot_core import build_polyglot_edges
from shared import git, read_text, slice_order

JS_EXTENSIONS = (".ts", ".tsx", ".js", ".jsx", ".mts", ".cts", ".mjs", ".cjs", ".vue", ".svelte", ".astro")
JS_SOURCE_FOR = {".js": (".ts", ".tsx"), ".jsx": (".tsx",), ".mjs": (".mts",), ".cjs": (".cts",)}
JS_IMPORT = re.compile(r"""(?:\bfrom|\bimport|\b(?:require|import)\s*\()\s*(['"])([^'"\n]+)\1""")
JS_STATIC = re.compile(
    r"""^[ \t]*(?:import|export)(?:[ \t]+((?:type[ \t]+)?(?:[\w$]+(?:[ \t]*,[ \t]*(?:\*(?:[ \t]+as[ \t]+[\w$]+)?|\{[^};'"=]*\}))?|\*(?:[ \t]+as[ \t]+[\w$]+)?|\{[^};'"=]*\}))|[ \t]*((?:\*(?:[ \t]+as[ \t]+[\w$]+)?|\{[^};'"=]*\})))\s*from\s*(['"])([^'"\n]+)\3"""
    r"""|^[ \t]*import[ \t]*(['"])([^'"\n]+)\5""",
    re.MULTILINE,
)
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

POLYGLOT_CODE = frozenset({
    ".rs", ".java", ".kt", ".kts", ".rb", ".php", ".cs", ".c", ".h", ".cc", ".cpp", ".hpp", ".hh", ".hxx",
})
OTHER_CODE = {
    ".scala": "Scala", ".fs": "F#", ".swift": "Swift", ".m": "Objective-C",
    ".ex": "Elixir", ".exs": "Elixir", ".erl": "Erlang",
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
        elif extension in POLYGLOT_CODE:
            edges.setdefault(path, set())
        elif extension in OTHER_CODE:
            unread[OTHER_CODE[extension]] += 1
    poly_paths = [p for p in paths if posixpath.splitext(p)[1] in POLYGLOT_CODE]
    if poly_paths:
        poly_edges, _ = build_polyglot_edges(root, paths, safe_read=lambda rel: read_text(root / rel))
        for src, tgts in poly_edges.items():
            edges.setdefault(src, set()).update(t for t in tgts if t in files)
    gaps = [
        f"GAP links for {count} {language} files: scope reads imports in JS, TS, Python, Go, Rust, Java/Kotlin, C#, Ruby, C/C++ and PHP, so links.tsv lists none for them"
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


def _load_tsconfig_json(root, rel_path):
    raw = strip_js_comments_preserve_lines(read_text(root / rel_path, root=root))
    raw = re.sub(r",(\s*[}\]])", r"\1", raw)
    try:
        data = json.loads(raw)
        return data if isinstance(data, dict) else None
    except ValueError:
        return None


def _merged_tsconfig_options(root, rel_path, depth=0):
    """Resolve compilerOptions (baseUrl, paths) following relative `extends` chains up to depth 3."""
    if depth > 3:
        return {}, posixpath.dirname(rel_path), posixpath.dirname(rel_path)
    data = _load_tsconfig_json(root, rel_path)
    if not data:
        return {}, posixpath.dirname(rel_path), posixpath.dirname(rel_path)
    folder = posixpath.dirname(rel_path)
    opts = {}
    base_url_folder = folder
    paths_folder = folder
    ext = data.get("extends")
    if isinstance(ext, str) and ext.startswith("."):
        parent_rel = posixpath.normpath(posixpath.join(folder, ext))
        if not parent_rel.endswith(".json"):
            parent_rel += ".json"
        if not parent_rel.startswith(".."):
            p_opts, p_base_folder, p_paths_folder = _merged_tsconfig_options(root, parent_rel, depth + 1)
            opts.update(p_opts)
            base_url_folder = p_base_folder
            paths_folder = p_paths_folder
    own_opts = data.get("compilerOptions")
    if isinstance(own_opts, dict):
        if "baseUrl" in own_opts:
            base_url_folder = folder
        if "paths" in own_opts:
            paths_folder = folder
        opts.update(own_opts)
    return opts, base_url_folder, paths_folder


def tsconfig_aliases(root, listed):
    """Extract prefix path aliases (like '@/*' -> 'src/*') from tsconfig*.json files (including extends)."""
    aliases = []
    seen = set()
    for path in (p for p in listed if posixpath.basename(p) in ("tsconfig.json", "tsconfig.base.json")):
        opts, base_url_folder, paths_folder = _merged_tsconfig_options(root, path)
        paths = opts.get("paths")
        if not isinstance(paths, dict):
            continue
        folder = posixpath.dirname(path)
        base_url = opts.get("baseUrl")
        base_dir = posixpath.normpath(posixpath.join(base_url_folder, base_url.lstrip("/"))) if isinstance(base_url, str) and base_url else paths_folder
        if base_dir == ".":
            base_dir = ""
        for key, vals in paths.items():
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
    specs = [
        (m.start(), m.group(4) or m.group(6))
        for m in JS_STATIC.finditer(text)
        if m.group(6) or not type_only(m.group(1) or m.group(2) or "")
    ]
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
        key = f"./{sub}" if sub else "."
        if key in exports:
            wanted.append(export_target(exports.get(key)))
        elif sub:
            # Support Node exports wildcard subpaths like `"./*": "./dist/*.js"` (longest prefix wins)
            wildcards = []
            for ek, ev in exports.items():
                if "*" in ek and ek.startswith("./"):
                    pre, suf = ek[2:].split("*", 1)
                    if len(sub) >= len(pre) + len(suf) and sub.startswith(pre) and sub.endswith(suf):
                        wildcards.append((len(pre), len(suf), pre, suf, ev))
            if wildcards:
                wildcards.sort(key=lambda w: (-w[0], -w[1]))
                _, _, pre, suf, ev = wildcards[0]
                mid = sub[len(pre): len(sub) - len(suf) if suf else len(sub)]
                tgt = export_target(ev)
                if isinstance(tgt, str):
                    wanted.append(tgt.replace("*", mid))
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


def _pkg_of(path):
    parts = path.split("/")
    if len(parts) >= 3 and parts[0] in ("packages", "apps", "services", "libs", "crates"):
        return f"{parts[0]}/{parts[1]}"
    return parts[0] if len(parts) >= 2 else "."


def _ccd_balanced_tree(k):
    if k <= 1:
        return k
    left = (k - 1) // 2
    right = k - 1 - left
    return k + _ccd_balanced_tree(left) + _ccd_balanced_tree(right)


def _bitset_nccd(adj):
    """Isolated-file-excluded Lakos NCCD and Propagation Cost using Python int bitsets on the condensation DAG."""
    active = sorted({u for u, tgts in adj.items() if tgts} | {v for tgts in adj.values() for v in tgts})
    n = len(active)
    if n <= 1:
        return n, 0.0, 0.0
    sub = {u: sorted(v for v in adj.get(u, ()) if v in active) for u in active}
    sccs = import_groups(sub)
    node_to_cid = {}
    comp_sizes = []
    for cid, grp in enumerate(sccs):
        comp_sizes.append(len(grp))
        for u in grp:
            node_to_cid[u] = cid
    for u in active:
        if u not in node_to_cid:
            node_to_cid[u] = len(comp_sizes)
            comp_sizes.append(1)
    m = len(comp_sizes)
    dag = [set() for _ in range(m)]
    indeg = [0] * m
    for u, tgts in sub.items():
        cu = node_to_cid[u]
        for v in tgts:
            cv = node_to_cid[v]
            if cu != cv and cv not in dag[cu]:
                dag[cu].add(cv)
                indeg[cv] += 1
    order = []
    q = deque(i for i in range(m) if indeg[i] == 0)
    while q:
        c = q.popleft()
        order.append(c)
        for nxt in dag[c]:
            indeg[nxt] -= 1
            if indeg[nxt] == 0:
                q.append(nxt)
    reach = [1 << i for i in range(m)]
    for c in reversed(order):
        mask = reach[c]
        for nxt in dag[c]:
            mask |= reach[nxt]
        reach[c] = mask
    ccd = 0
    for c in range(m):
        # Sum sizes of all components reachable from c, multiplied by comp_sizes[c]
        r = reach[c]
        tot = 0
        for j in range(m):
            if (r >> j) & 1:
                tot += comp_sizes[j]
        ccd += comp_sizes[c] * tot
    nccd = round(ccd / max(1, _ccd_balanced_tree(n)), 2)
    pc = round(100.0 * ccd / (n * n), 1)
    return n, nccd, pc


def _temporal_modularity_violations(root, edges, valid_files=None):
    """Git temporal modularity violations (180d, >=5 shared commits, >=30% coupling, no static edge; N/A if <30 commits)."""
    out = git("log", "--since=180.days", "--no-merges", "--format=COMMIT:%an", "--name-only", cwd=root)
    if not out:
        return None, Counter()
    commits = []
    file_revs = Counter()
    cur = []
    for line in out.splitlines():
        if line.startswith("COMMIT:"):
            if 2 <= len(cur) <= 30:
                commits.append(set(cur))
            cur = []
        elif line.strip():
            f = line.strip()
            if valid_files is not None and f not in valid_files:
                continue
            cur.append(f)
            file_revs[f] += 1
    if 2 <= len(cur) <= 30:
        commits.append(set(cur))
    if len(commits) < 30:
        return None, file_revs
    pair_shared = Counter()
    for fset in commits:
        ordered = sorted(fset)
        for i in range(len(ordered)):
            for j in range(i + 1, len(ordered)):
                if _pkg_of(ordered[i]) != _pkg_of(ordered[j]):
                    pair_shared[(ordered[i], ordered[j])] += 1
    viols = Counter()
    for (a, b), shared in pair_shared.items():
        if shared < 5:
            continue
        deg = shared / max(1.0, (file_revs[a] + file_revs[b]) / 2.0)
        if deg >= 0.30 and b not in edges.get(a, ()) and a not in edges.get(b, ()):
            viols[_pkg_of(a)] += 1
            viols[_pkg_of(b)] += 1
    return viols, file_revs


def write_arch_metrics(out, commit, root, slices, edges, listed):
    """Write deterministic arch_metrics.tsv and pkg_metrics.tsv (RC, NCCD, Arcan Hubs, boundary leaks, DoUD, temporal coupling)."""
    files = [p for members in slices for p, _ in members]
    loc_by_file = {p: n for members in slices for p, n in members}
    file_set = set(files)
    clean_edges = {u: {v for v in edges.get(u, ()) if v in file_set and v != u} for u in files}
    in_deg = Counter()
    out_deg = Counter()
    for u, tgts in clean_edges.items():
        out_deg[u] = len(tgts)
        for v in tgts:
            in_deg[v] += 1
    # Arcan Hub-like Dependencies (excluding pure index/barrel files)
    ca_vals = sorted(in_deg.get(f, 0) for f in files)
    ce_vals = sorted(out_deg.get(f, 0) for f in files)
    med_ca = ca_vals[len(ca_vals) // 2] if ca_vals else 0
    med_ce = ce_vals[len(ce_vals) // 2] if ce_vals else 0
    hubs = {
        f for f in files
        if not posixpath.basename(f).startswith("index.")
        and in_deg[f] > max(med_ca, 3)
        and out_deg[f] > max(med_ce, 3)
        and abs(in_deg[f] - out_deg[f]) < 0.25 * (in_deg[f] + out_deg[f])
    }

    sccs = import_groups({u: sorted(v) for u, v in clean_edges.items()})
    max_scc = max((len(g) for g in sccs), default=1)
    rc_file = round(100.0 * math.sqrt(sum(len(g) ** 2 for g in sccs)) / max(1, len(files)), 1)
    n_active, nccd, pc = _bitset_nccd(clean_edges)

    # Package-level graph & metrics
    by_pkg = defaultdict(list)
    for f in files:
        by_pkg[_pkg_of(f)].append(f)
    pkg_edges = defaultdict(set)
    pkg_in = defaultdict(set)
    pkg_out = defaultdict(set)
    for u, tgts in clean_edges.items():
        pu = _pkg_of(u)
        for v in tgts:
            pv = _pkg_of(v)
            if pu != pv:
                pkg_edges[pu].add(pv)
                pkg_out[pu].add(pv)
                pkg_in[pv].add(pu)
    pkg_sccs = import_groups({p: sorted(pkg_edges.get(p, ())) for p in by_pkg})
    in_pkg_cycle = {p for grp in pkg_sccs for p in grp}
    rc_pkg = round(100.0 * math.sqrt(sum(len(g) ** 2 for g in pkg_sccs)) / max(1, len(by_pkg)), 1)

    instability = {}
    for p in by_pkg:
        ca, ce = len(pkg_in[p]), len(pkg_out[p])
        instability[p] = round(ce / (ca + ce), 2) if (ca + ce) else 0.0

    viols, file_revs = _temporal_modularity_violations(root, clean_edges, valid_files=set(files))

    with open(out / "arch_metrics.tsv", "w", encoding="utf-8") as handle:
        handle.write(f"# commit {commit}\n")
        handle.write("n_files\tn_active\tmax_file_scc\tfile_rc_pct\tpkg_rc_pct\tnccd_excl_isolated\tpc_excl_isolated_pct\tarcan_hubs\n")
        handle.write(f"{len(files)}\t{n_active}\t{max_scc}\t{rc_file}\t{rc_pkg}\t{nccd}\t{pc}\t{len(hubs)}\n")

    with open(out / "pkg_metrics.tsv", "w", encoding="utf-8") as handle:
        handle.write(f"# commit {commit}\n")
        handle.write("pkg\tfiles\tloc\tpkg_ca\tpkg_ce\tinstability\tdoud_ratio\tin_pkg_cycle\tinternal_max_scc\tarcan_hubs\tmod_violations\tcommits_180d\n")
        for p in sorted(by_pkg):
            members = by_pkg[p]
            mset = set(members)
            sub_g = {u: sorted(v for v in clean_edges.get(u, ()) if v in mset) for u in members}
            sub_sccs = import_groups(sub_g)
            imax = max((len(g) for g in sub_sccs), default=1)
            out_deps = pkg_out[p]
            doud = round(sum(1 for d in out_deps if instability[d] > instability[p] + 0.05) / len(out_deps), 2) if out_deps else 0.0
            mv = str(viols[p]) if viols is not None else "N/A"
            c180 = sum(file_revs.get(f, 0) for f in members)
            handle.write(
                f"{p}\t{len(members)}\t{sum(loc_by_file.get(f, 0) for f in members)}\t{len(pkg_in[p])}\t{len(pkg_out[p])}\t"
                f"{instability[p]}\t{doud}\t{'yes' if p in in_pkg_cycle else 'no'}\t{imax}\t"
                f"{sum(1 for f in members if f in hubs)}\t{mv}\t{c180}\n"
            )
    return len(hubs), nccd
