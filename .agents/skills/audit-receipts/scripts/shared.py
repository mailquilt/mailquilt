"""Helpers every command uses: running git, reading files, matching globs, and the order slices and findings are listed in."""

import fnmatch
import re
import subprocess
from pathlib import Path


def git(*args, cwd=None):
    """Git's output, or None if the command failed."""
    result = subprocess.run(["git", *args], capture_output=True, text=True, errors="replace", check=False, cwd=cwd)
    return result.stdout if result.returncode == 0 else None


def read_text(path):
    """A file's text, or "" if it can't be read."""
    try:
        return Path(path).read_text(encoding="utf-8", errors="replace")
    except OSError:
        return ""


def glob_matches(pattern, path):
    """A glob, or a folder that holds the path: `packages/core`, `packages/core/` and `packages/core/**` all match its files."""
    folder = pattern.rstrip("/")
    return fnmatch.fnmatch(path, pattern) or folder in (".", "") or path.startswith(folder + "/")


def slice_order(name):
    """Sorts S1, S2, ... first, then flows, then the system reviewer, then anything else."""
    match = re.match(r"^([A-Z]+)(\d*)$", name)
    prefix, number = (match.group(1), int(match.group(2) or 0)) if match else (name, 0)
    return ({"S": 0, "F": 1, "SYS": 2}.get(prefix, 3), prefix, number, name)


def finding_order(fid):
    """Sorts findings by their slice or flow, then by number, so S2-10 comes after S2-9."""
    owner, number = fid.split("-")
    return (slice_order(owner), int(number))
