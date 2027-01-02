"""Helpers every command uses: hardened git, reading files, matching globs, and slice/finding ordering."""

import fnmatch
import re
import sys
from pathlib import Path

sys.dont_write_bytecode = True

from prescan import safe_git


def git(*args, cwd=None):
    """Hardened git output (scrubbed env + defensive -c flags), or None if the command failed."""
    return safe_git(*args, cwd=cwd)


def read_text(path, root=None):
    """A file's text, or "" if it can't be read (or escapes `root` when provided)."""
    try:
        p = Path(path)
        if root is not None and not p.resolve().is_relative_to(Path(root).resolve()):
            return ""
        return p.read_text(encoding="utf-8", errors="replace")
    except OSError:
        return ""


def glob_matches(pattern, path):
    """A glob, or a folder that holds the path: `packages/core`, `packages/core/` and `packages/core/**` all match its files."""
    folder = pattern.rstrip("/")
    return fnmatch.fnmatch(path, pattern) or folder in (".", "") or path.startswith(folder + "/")


def slice_order(name):
    """Sorts S1, S2, ... first, then flows, then PEER, then the system reviewer, then anything else."""
    match = re.match(r"^([A-Z]+)(\d*)$", name)
    prefix, number = (match.group(1), int(match.group(2) or 0)) if match else (name, 0)
    return ({"S": 0, "F": 1, "PEER": 2, "SYS": 3}.get(prefix, 4), prefix, number, name)


def finding_order(fid):
    """Sorts findings by their slice or flow, then by number, so S2-10 comes after S2-9."""
    owner, number = fid.split("-")
    return (slice_order(owner), int(number))
