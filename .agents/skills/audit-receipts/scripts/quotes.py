"""Checks a CITE or REFUTE quote against the code: the repo at the scoped commit, or an installed library."""

import json
import os
from pathlib import Path

from prescan import is_safe_ref
from shared import git

# Quotes can drift a line or two from the cited line; further is a wrong citation.
LINE_TOLERANCE = 2
MAX_QUOTE_LINES = 30


class Source:
    """Reads files as they were at the scoped commit, so later edits don't break citations."""

    def __init__(self, commit, repo_root=None):
        self.commit = commit
        if repo_root and Path(repo_root).is_dir():
            self.root = Path(repo_root)
        else:
            top = git("rev-parse", "--show-toplevel")
            if top is None:
                raise SystemExit(
                    "Cannot locate git repo root: run from inside the repo, or re-scope with audit.py scope (which pins # repo in scope.tsv)"
                )
            self.root = Path(top.strip())
        self.cache = {}
        # Library files quoted but not installed here, so their quotes couldn't be checked.
        self.unchecked = set()

    def lines(self, path, is_lib=None):
        """The file's lines, or None if it can't be found."""
        lib = is_library(path) if is_lib is None else bool(is_lib)
        key = (lib, path)
        if key not in self.cache:
            self.cache[key] = self.library_lines(path) if lib else self.repo_lines(path)
        return self.cache[key]

    def library_lines(self, place):
        found = installed_file(self.root, place)
        return found.read_text(encoding="utf-8", errors="replace").splitlines() if found else None

    def repo_lines(self, path):
        """The file at the scoped commit, or as it is now (confined to the repo) if git doesn't have it there."""
        text = git("show", f"{self.commit}:{path}", cwd=self.root) if self.commit and is_safe_ref(self.commit) else None
        if text is None:
            p = Path(path)
            if not p.is_absolute() and ".." not in p.parts:
                try:
                    full = self.root / p
                    if full.is_file() and full.resolve().is_relative_to(self.root.resolve()):
                        text = full.read_text(encoding="utf-8", errors="replace")
                except OSError:
                    pass
        return text.splitlines() if text is not None else None


def located(m):
    """A CITE or REFUTE's place: a repo path, or `<package>@<version> <path>` for installed library code."""
    return f"{m['pkg']}@{m['ver']} {m['path']}" if m["pkg"] else m["path"]


def is_library(path):
    """Whether a place is in installed library code (`<pkg>@<ver> <inner>`), distinguishing it from spaced repo paths."""
    if " " not in path:
        return False
    head = path.split(" ", 1)[0]
    # Version `@` must follow the package name (not merely be a leading `@scope/...` prefix).
    return "@" in head[1:] and not head.endswith("@")


def _strip_installed_prefix(name, inner):
    """If an agent pasted a full workspace/store path (e.g. packages/api/node_modules/pkg/dist/a.js), trim to pkg-relative."""
    norm = inner.replace("\\", "/")
    for marker in (f"node_modules/{name}/", f"site-packages/{name}/"):
        idx = norm.rfind(marker)
        if idx >= 0 and (idx == 0 or norm[idx - 1] == "/"):
            trimmed = norm[idx + len(marker):]
            if trimmed:
                return trimmed
    return inner


def installed_file(root, place):
    """The installed copy of a library file, from node_modules (npm, pnpm, bun, workspace) or a Python venv, or None."""
    if " " not in place:
        return None
    package, inner = place.split(" ", 1)
    if "@" not in package[1:]:
        return None
    name, version = package.rsplit("@", 1)
    if not name or not inner or ".." in Path(name).parts or Path(name).is_absolute():
        return None
    if ".." in Path(inner).parts or Path(inner).is_absolute():
        return None
    inner = _strip_installed_prefix(name, inner)
    if not inner or ".." in Path(inner).parts or Path(inner).is_absolute():
        return None
    store_key = name.replace("/", "+")
    candidates = [root / "node_modules" / name]
    candidates += sorted((root / "node_modules" / ".pnpm").glob(f"{store_key}@{version}*/node_modules/{name}"))
    candidates += sorted((root / "node_modules" / ".bun").glob(f"{store_key}@{version}*/node_modules/{name}"))
    for container in ("packages", "apps", "services", "libs"):
        candidates += sorted(root.glob(f"{container}/*/node_modules/{name}"))
    candidates += sorted(root.glob(f".venv/lib/python*/site-packages/{name}"))
    candidates += sorted(root.glob(f"venv/lib/python*/site-packages/{name}"))
    venv = os.environ.get("VIRTUAL_ENV")
    if venv:
        candidates += sorted(Path(venv).glob(f"lib/python*/site-packages/{name}"))
    for folder in candidates:
        manifest = folder / "package.json"
        if manifest.is_file():
            try:
                data = json.loads(manifest.read_text(encoding="utf-8"))
                if not isinstance(data, dict) or data.get("version") != version:
                    continue
            except (OSError, ValueError):
                continue
        target = folder / inner
        try:
            if target.is_file() and target.resolve().is_relative_to(folder.resolve()):
                return target
        except OSError:
            continue
    return None


def check_quote(source, path, line, quote, end_line=None, is_lib=None, allow_unchecked=True):
    """What's wrong with a quote of `path` at `line` (or `line..end_line`), or None if it's there."""
    if len(normalize(quote)) < 4:
        return "no quote given, so it can't be checked"
    lib = is_library(path) if is_lib is None else bool(is_lib)
    lines = source.lines(path, is_lib=lib)
    if lines is None and lib:
        if allow_unchecked:
            source.unchecked.add(path)
            return None
        return "library package isn't installed here, so its code cannot refute a finding (No Memory-Only External Refutation); mark Unverified instead"
    if lines is None:
        return "no such file at the scoped commit"
    spans = find_quote(lines, quote)
    if not spans:
        return "that text isn't in the file"

    if end_line is not None:
        if end_line < line:
            return f"invalid line range {line}-{end_line}"
        if end_line - line > MAX_QUOTE_LINES:
            return f"line range {line}-{end_line} is wider than {MAX_QUOTE_LINES} lines; cite the exact line"
    end = end_line if end_line is not None else line

    def distance(span):
        if span[0] <= end and span[1] >= line:
            return 0
        return span[0] - end if span[0] > end else line - span[1]

    nearest = min(spans, key=distance)
    if distance(nearest) > LINE_TOLERANCE:
        cited = f"{line}-{end}" if end != line else f"{line}"
        return f"the quote is at line {nearest[0]}, not {cited}"
    return None


def find_quote(lines, quote):
    """(first, last) line numbers of each place the quote appears, ignoring whitespace."""
    target = normalize(quote)
    single = [(i + 1, i + 1) for i, text in enumerate(lines) if target in normalize(text)]
    if single:
        return single
    spans = []
    for start in range(len(lines)):
        text = normalize(lines[start])
        for end in range(start + 1, min(start + MAX_QUOTE_LINES, len(lines))):
            text = normalize(f"{text} {lines[end]}")
            if target in text:
                if target not in normalize(" ".join(lines[start + 1 : end + 1])):
                    spans.append((start + 1, end + 1))
                break
    return spans


def normalize(text):
    """Text with each run of whitespace made one space, so line breaks and indentation don't matter."""
    return " ".join(text.split())
