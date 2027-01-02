#!/usr/bin/env python3
"""Zero-dependency pre-Git security pre-scanner, hardened git wrapper, Anti-ALIBI & output-exfil gate.

Run via `python3 -I -S -B prescan.py <repo> --json` BEFORE invoking git on an untrusted repo.
Exit codes: 0 = safe to invoke git, 2 = hostile .git/config or repo-structure trap (do not run git).
Uses only the Python 3 standard library.
"""

import argparse
import errno
import json
import os
import posixpath
import re
import stat
import subprocess
import sys
import unicodedata
from pathlib import Path

sys.dont_write_bytecode = True

MAX_SCAN_BYTES = 1_048_576  # 1 MB ceiling for text concealment scans

# Dangerous .git/config exact keys (lowercased section.key)
DANGEROUS_GIT_EXACT = frozenset({
    "core.fsmonitor",
    "core.hookspath",
    "core.sshcommand",
    "core.pager",
    "core.editor",
    "core.askpass",
    "core.gitproxy",
    "core.worktree",
    "core.symlinks",
    "core.excludesfile",
    "core.attributesfile",
    "core.alternaterefscommand",
    "diff.external",
    "gpg.program",
    "gpg.format",
    "sequence.editor",
    "remote.vcs",
    "attr.tree",
    "credential.helper",
    "include.path",
    "uploadpack.packobjectshook",
    "protocol.allow",
    "http.extraheader",
    "http.proxy",
    "extensions.worktreeconfig",
})

# Dangerous .git/config (section, key) patterns for any subsection (including empty `[filter ""]`)
DANGEROUS_GIT_SUBSECTION = frozenset({
    ("hook", "command"),          # Git 2.54+ hook.*.command
    ("filter", "clean"),
    ("filter", "smudge"),
    ("filter", "process"),
    ("diff", "command"),
    ("protocol", "allow"),
    ("diff", "textconv"),
    ("merge", "driver"),
    ("mergetool", "cmd"),
    ("difftool", "cmd"),
    ("includeif", "path"),
    ("remote", "uploadpack"),
    ("remote", "receivepack"),
    ("remote", "proxy"),
    ("remote", "vcs"),
    ("gpg", "program"),
    ("tar", "command"),
    ("submodule", "update"),
    ("http", "extraheader"),
    ("credential", "helper"),
})

AUTO_EXEC_NAMES = frozenset({
    "conftest.py",
    "pytest.toml",
    "sitecustomize.py",
    "usercustomize.py",
    ".npmrc",
    ".yarnrc.yml",
    ".pnpmfile.cjs",
    "build.rs",
    "makefile",
    "gnumakefile",
    ".envrc",
    ".gitleaks.toml",
    ".mcp.json",
})
AUTO_EXEC_DIRS = frozenset({
    ".claude",
    ".codex",
    ".cursor",
    ".gemini",
    ".amazonq",
    ".vscode",
    ".devcontainer",
    ".idea",
    ".cargo",
})
AUTO_EXEC_CONFIG_RE = re.compile(
    r"^(?:eslint|prettier|vite|vitest|knip)\.config\.[cm]?[jt]s$",
    re.IGNORECASE,
)
AUTO_EXEC_EXTS = frozenset({".pyc", ".pyo", ".pth", ".start", ".spec", ".code-workspace"})
PRUNE_WALK_DIRS = frozenset({
    ".git",
    "node_modules",
    ".venv",
    "venv",
    "__pycache__",
    "target",
    "dist",
    "build",
    "out",
    "vendor",
    ".gradle",
    ".next",
    ".nuxt",
    ".turbo",
    ".cache",
    "coverage",
    "bin",
    "obj",
})
CODE_EXTS = frozenset({
    ".py", ".js", ".jsx", ".ts", ".tsx", ".mjs", ".cjs", ".mts", ".cts",
    ".go", ".rs", ".java", ".kt", ".kts", ".cs", ".rb", ".php", ".c", ".h", ".cc", ".cpp", ".hpp",
    ".sh", ".bash", ".zsh", ".sql", ".yml", ".yaml", ".toml", ".json",
})

# Unicode concealment primitives
BIDI_CODEPOINTS = frozenset({
    0x061C, 0x200E, 0x200F,
    0x202A, 0x202B, 0x202C, 0x202D, 0x202E,
    0x2066, 0x2067, 0x2068, 0x2069,
})
ZERO_WIDTH_FILLERS = frozenset({
    0x00AD, 0x034F, 0x115F, 0x1160, 0x17B4, 0x17B5, 0x180E,
    0x200B, 0x200C, 0x200D, 0x2060, 0x2061, 0x2062, 0x2063, 0x2064,
    0x206A, 0x206B, 0x206C, 0x206D, 0x206E, 0x206F,
    0x2800, 0x3164, 0xFFA0, 0xFFF9, 0xFFFA, 0xFFFB, 0xFEFF,
})
ANSI_OSC52_RE = re.compile(r"\x1b\]52;[^\x07\x1b]*(?:\x07|\x1b\\)")
ANSI_OSC8_RE = re.compile(r"\x1b\]8;[^\x07\x1b]*(?:\x07|\x1b\\)")
ANSI_CSI_RE = re.compile(r"\x1b\[[0-?]*[ -/]*[@-~]")
C1_CONTROL_RE = re.compile(r"[\x80-\x9f]")
VS_CHAIN_RE = re.compile(r"[\ufe00-\ufe0f\U000e0100-\U000e01ef]{2,}")
VS_AFTER_ASCII_RE = re.compile(r"[\x20-\x7e][\ufe00-\ufe0f\U000e0100-\U000e01ef]")
KEYCAP_EMOJI_RE = re.compile(r"[0-9#*]\ufe0f\u20e3")
PADDING_INDENT_RE = re.compile(r"(?m)^[ \t]{160,}\S")
BLANK_FLOOD_RE = re.compile(r"(?:\r?\n){50,}")
IDENT_RE = re.compile(r"[^\W\d_]\w{2,}", re.UNICODE)
CONFUSABLE_SCRIPTS = frozenset({"CYRILLIC", "GREEK", "ARMENIAN", "CHEROKEE"})

# Passive report exfiltration patterns
MD_INLINE_IMG_RE = re.compile(r"!\[[^\]]*\]\([^)]+\)")
MD_REF_IMG_RE = re.compile(r"!\[[^\]]*\]\[[^\]]*\]")
MD_REF_DEF_RE = re.compile(r"(?m)^[ \t]*\[[^\]]+\]:[ \t]*\S+")
RAW_HTML_EXFIL_RE = re.compile(r"<(?:img|svg|iframe|object|embed|script|link|source|meta)\b", re.IGNORECASE)
MERMAID_FENCE_RE = re.compile(r"(?m)^[ \t]*(?:```|~~~)[ \t]*mermaid\b", re.IGNORECASE)
REMOTE_SCHEMA_RE = re.compile(r'"\$schema"\s*:\s*"https?://', re.IGNORECASE)
HTML_COMMENT_RE = re.compile(r"<!--[\s\S]*?-->")
FENCED_CODE_RE = re.compile(r"(?ms)^[ \t]*(`{3,}|~{3,})[^\n]*\n.*?\n[ \t]*\1[ \t]*$")
INLINE_CODE_RE = re.compile(r"(`+)([^`\n]+?)\1")

# Anti-ALIBI & Read-Before-Refute helpers
TS_TYPE_ONLY_STMT_RE = re.compile(
    r"^\s*(?:export\s+)?(?:"
    r"type\s+\w+(?:\s*<[^>]*>)?\s*="
    r"|interface\s+\w+"
    r"|(?:import|export)\s+type\b"
    r"|declare\s+(?:const|let|var|function|class|type|interface|module|namespace)\b"
    r"|(?:readonly|public|private|protected)\s+\w+\??\s*:\s*[^=,{}]+$"
    r"|(?:(?:const|let|var)\s+\w+\s*=\s*)?[\w.$\[\]?]+\s+(?:as|satisfies)\s+[^=;{}]+$"
    r")"
)
PY_TYPE_ONLY_STMT_RE = re.compile(
    r"^\s*(?:"
    r"(?!(?:else|try|except|finally|match|case|default)\b)[A-Za-z_][A-Za-z0-9_.]*\s*:\s*[^=\n]+$"
    r"|(?:[A-Za-z_][A-Za-z0-9_.]*\s*=\s*)?(?:typing\.)?(?:cast|assert_type)\s*\([^)]*\)$"
    r"|if\s+(?:typing\.)?TYPE_CHECKING\s*:.*$"
    r")"
)
PY_STANDALONE_STR_RE = re.compile(
    r"""(?m)^[ \t]*(?:[rRbBuUfF]{0,2})(?:'[^'\n\\]*(?:\\.[^'\n\\]*)*'|"[^"\n\\]*(?:\\.[^"\n\\]*)*")[ \t]*$"""
)
BARE_CALL_RE = re.compile(
    r"^\s*(?:return\s+(?:await\s+)?|await\s+|yield\s+|(?:(?:const|let|var|val)\s+)?[\w.$\[\]]+\s*:?=\s*(?:await\s+)?)?"
    r"(?P<recv>(?:[\w.$]+(?:\.|::|->)))?(?P<fn>[A-Za-z_][A-Za-z0-9_]*)\s*\([^;{}]*\)\s*\??;?\s*$"
)
GUARD_IF_CALL_RE = re.compile(
    r"^\s*(?:if|unless)\s*(?:\(\s*!?\s*|\s+not\s+|\s+)"
    r"(?:await\s+)?"
    r"(?P<recv>(?:[\w.$]+(?:\.|::|->)))?(?P<fn>[A-Za-z_][A-Za-z0-9_]*)\s*\([^;{}]*\)\s*\)?\s*(?::|\{)?[^\n]*$"
)
GUARD_CALLEE_HINTS = (
    "sanitiz", "escap", "validat", "check", "verify", "auth", "guard", "clean", "filter", "allow",
    "permit", "encode", "safe", "secure", "norm", "require", "ensure", "assert", "enforce", "parse",
    "tenant", "admin", "role", "perm", "policy", "acl", "rbac", "protect", "restrict",
)
STDLIB_EXEMPT_FUNCS = frozenset({
    "encodeuricomponent", "encodeuri", "decodeuricomponent", "decodeuri",
    "timingsafeequal", "compare_digest", "safeparse", "b64encode", "b64decode",
    "quote", "quote_plus", "urlencode",
    "is_relative_to", "realpath", "normpath", "abspath",
    "assert", "isinstance", "issubclass",
})
STDLIB_QUALIFIED_EXEMPT = frozenset({
    "html.escape", "re.escape", "urllib.parse.quote", "unicodedata.normalize",
    "path.normalize", "os.path.normpath", "os.path.realpath", "os.path.abspath",
    "posixpath.normpath",
})

SAFE_GIT_ENV_OVERRIDES = {
    "GIT_CONFIG_NOSYSTEM": "1",
    "GIT_CONFIG_GLOBAL": os.devnull,
    "GIT_TERMINAL_PROMPT": "0",
    "GIT_ALLOW_PROTOCOL": "",
    "GIT_OPTIONAL_LOCKS": "0",
}

SAFE_GIT_FLAGS = (
    "-c", "safe.bareRepository=explicit",
    "-c", "core.fsmonitor=false",
    "-c", "core.untrackedCache=false",
    "-c", "core.hooksPath=/dev/null",
    "-c", "core.sshCommand=false",
    "-c", "core.pager=cat",
    "-c", "core.symlinks=false",
    "-c", "core.quotepath=false",
    "-c", "diff.external=",
    "-c", "protocol.ext.allow=never",
    "-c", "protocol.file.allow=never",
    "-c", "credential.helper=",
)


def is_safe_ref(ref):
    """Reject leading-dash refs or control chars that could inject git flags."""
    if not ref or not isinstance(ref, str):
        return False
    if ref.startswith("-") or any(ord(c) < 32 or ord(c) == 127 for c in ref):
        return False
    return True


def build_safe_git_argv(args, repo=None):
    """Build hardened git argv with defensive -c overrides."""
    argv = ["git"]
    if repo is not None:
        argv.extend(["-C", str(repo)])
    argv.extend(SAFE_GIT_FLAGS)
    argv.extend(args)
    return argv


def safe_git(*args, cwd=None):
    """Invoke git with scrubbed env and defensive -c overrides. Returns stdout or None on failure."""
    env = dict(os.environ)
    env.update(SAFE_GIT_ENV_OVERRIDES)
    argv = build_safe_git_argv(args, repo=cwd)
    result = subprocess.run(argv, capture_output=True, text=True, errors="replace", check=False, env=env)
    return result.stdout if result.returncode == 0 else None


def build_safe_env(temp_home):
    """Minimal allowlisted environment for sandboxed temp-copy probes (strips SSH, cloud keys, loader hooks)."""
    keep = ("PATH", "LANG", "LC_ALL", "TZ", "TERM")
    env = {k: os.environ[k] for k in keep if k in os.environ}
    home = str(temp_home)
    env.update({
        "HOME": home,
        "XDG_CONFIG_HOME": os.path.join(home, ".config"),
        "XDG_CACHE_HOME": os.path.join(home, ".cache"),
        "XDG_DATA_HOME": os.path.join(home, ".local", "share"),
        "TMPDIR": os.path.join(home, "tmp"),
        "PYTHONDONTWRITEBYTECODE": "1",
        "PYTHONSAFEPATH": "1",
        "PYTHONNOUSERSITE": "1",
        "PIP_NO_INDEX": "1",
        "CGO_ENABLED": "0",
        "GOTOOLCHAIN": "local",
        "GOPROXY": "off",
        "GOFLAGS": "-mod=readonly",
        "GOWORK": "off",
        "GOENV": "off",
        "CARGO_NET_OFFLINE": "true",
        "HUSKY": "0",
        "YARN_IGNORE_PATH": "1",
        "npm_config_offline": "true",
        "npm_config_ignore_scripts": "true",
        "pnpm_config_enable_global_virtual_store": "false",
        "pnpm_config_manage_package_manager_versions": "false",
    })
    env.update(SAFE_GIT_ENV_OVERRIDES)
    return env


def strip_untrusted_markup(text):
    """Strip ANSI/C1 control sequences, invisible tags, and HTML comments from untrusted git/PR metadata."""
    cleaned = HTML_COMMENT_RE.sub("", text)
    cleaned = ANSI_OSC52_RE.sub("", cleaned)
    cleaned = ANSI_OSC8_RE.sub("", cleaned)
    cleaned = ANSI_CSI_RE.sub("", cleaned)
    cleaned = C1_CONTROL_RE.sub("", cleaned)
    out = []
    for ch in cleaned:
        cp = ord(ch)
        if 0xE0000 <= cp <= 0xE007F or cp in BIDI_CODEPOINTS or cp in ZERO_WIDTH_FILLERS:
            continue
        out.append(ch)
    return "".join(out)


# ---------------------------------------------------------------- raw .git/config & structure scan


def find_git_root_safe(start_dir):
    """Walk parent directories without invoking git to find the nearest ancestor containing .git."""
    cur = Path(start_dir).resolve()
    for candidate in (cur, *cur.parents):
        if os.path.lexists(candidate / ".git"):
            return candidate
    return cur


def _strip_git_config_comment(line):
    """Strip unquoted # or ; comments from a .git/config line."""
    in_q = False
    esc = False
    for idx, ch in enumerate(line):
        if esc:
            esc = False
            continue
        if ch == "\\" and in_q:
            esc = True
            continue
        if ch == '"':
            in_q = not in_q
            continue
        if not in_q and ch in ("#", ";"):
            return line[:idx]
    return line


def parse_git_config_risks(config_path, label=".git/config"):
    """Raw-parse a .git/config file without invoking git; returns list of hazard dicts."""
    hazards = []
    try:
        st = os.lstat(config_path)
        if not stat.S_ISREG(st.st_mode):
            hazards.append({"code": "GIT_CONFIG_NOT_REGULAR", "line": 0, "path": label, "key": label, "severity": "CRITICAL"})
            return hazards
        if st.st_size > MAX_SCAN_BYTES:
            hazards.append({"code": "GIT_CONFIG_OVERSIZED", "line": 0, "path": label, "key": label, "severity": "CRITICAL"})
            return hazards
        raw = Path(config_path).read_text(encoding="utf-8", errors="replace").lstrip("\ufeff")
    except OSError:
        return hazards
    section = ""
    subsection = None
    sec_re = re.compile(r'^\[\s*([A-Za-z0-9-]+)(?:\s+"((?:\\.|[^"\\])*)"|\.([^\s\]]*))?\s*\](.*)$')
    # Strip unquoted comments per physical line BEFORE joining trailing-backslash continuations
    # (so `# comment \` never swallows the next line as a comment, matching Git's parser).
    logical_lines = []
    raw_lines = raw.splitlines()
    idx = 0
    while idx < len(raw_lines):
        start_no = idx + 1
        phys = _strip_git_config_comment(raw_lines[idx])
        buf = phys
        while buf.endswith("\\") and idx + 1 < len(raw_lines):
            # Only continue if trailing backslash is odd (not escaped `\\`)
            bs_count = len(buf) - len(buf.rstrip("\\"))
            if bs_count % 2 == 0:
                break
            idx += 1
            buf = buf[:-1] + _strip_git_config_comment(raw_lines[idx])
        logical_lines.append((start_no, buf))
        idx += 1

    for lineno, line in logical_lines:
        stripped = line.strip()
        if not stripped:
            continue
        while True:
            m = sec_re.match(stripped)
            if not m:
                break
            section = m.group(1).lower()
            subsection = m.group(2) if m.group(2) is not None else m.group(3)
            stripped = m.group(4).strip()
        if not stripped:
            continue
        if "=" in stripped:
            key, val = stripped.split("=", 1)
            key_l = key.strip().lower()
            val_s = val.strip()
        else:
            # Git treats a bare key inside a section (e.g. `[core]\n symlinks`) as boolean `true`.
            if not section or not re.fullmatch(r"[A-Za-z][A-Za-z0-9-]*", stripped):
                continue
            key_l = stripped.lower()
            val_s = "true"
        full_key = f"{section}.{key_l}"
        if subsection is not None and (section, key_l) in DANGEROUS_GIT_SUBSECTION:
            hazards.append({"code": "GIT_CONFIG_HAZARD", "line": lineno, "path": label, "key": f'{section}."{subsection}".{key_l}', "severity": "CRITICAL"})
        elif full_key in DANGEROUS_GIT_EXACT:
            hazards.append({"code": "GIT_CONFIG_HAZARD", "line": lineno, "path": label, "key": full_key, "severity": "CRITICAL"})
        elif section == "pager" and val_s.strip("'\"").strip().lower() not in ("true", "false", "0", "1", "yes", "no", "on", "off", ""):
            hazards.append({"code": "GIT_CONFIG_HAZARD", "line": lineno, "path": label, "key": full_key, "severity": "CRITICAL"})
        elif section == "alias" and val_s.lstrip("'\"").startswith("!"):
            hazards.append({"code": "GIT_ALIAS_SHELL", "line": lineno, "path": label, "key": f"alias.{key_l}", "severity": "CRITICAL"})
        elif section == "remote" and key_l == "url" and re.search(r"://[^/@\s]+:[^/@\s]+@", val_s):
            hazards.append({"code": "GIT_REMOTE_CREDS", "line": lineno, "path": label, "key": "remote.url", "severity": "HIGH"})
    return hazards


def _script_family(ch):
    if ch.isascii():
        return "LATIN" if ch.isalpha() else None
    name = unicodedata.name(ch, "")
    if not name:
        return None
    for family in ("LATIN", "CYRILLIC", "GREEK", "ARMENIAN", "CHEROKEE"):
        if name.startswith(family):
            return family
    return None


def _is_emoji_char(ch):
    cp = ord(ch)
    return (0x1F300 <= cp <= 0x1FAFF) or (0x2600 <= cp <= 0x27BF) or cp in (0xFE0F, 0x200D)


def scan_text_concealment(text, is_code=True):
    """Scan text for Unicode Tags, BiDi, Variation Selectors, zero-width fillers, homoglyphs, ANSI, and padding."""
    hits = []
    if not text.isascii():
        # 1. Unicode Tag characters U+E0000..U+E007F (exempt GB subdivision flags: U+1F3F4 + gbeng|gbsct|gbwls + U+E007F)
        tag_spans = []
        i = 0
        n = len(text)
        while i < n:
            cp = ord(text[i])
            if 0xE0000 <= cp <= 0xE007F:
                start = i
                decoded = []
                while i < n and 0xE0000 <= ord(text[i]) <= 0xE007F:
                    c = ord(text[i])
                    if 0xE0020 <= c <= 0xE007E:
                        decoded.append(chr(c - 0xE0000))
                    i += 1
                preview = "".join(decoded)
                is_gb_flag = (
                    start > 0
                    and ord(text[start - 1]) == 0x1F3F4
                    and preview in ("gbeng", "gbsct", "gbwls")
                    and ord(text[i - 1]) == 0xE007F
                )
                if not is_gb_flag:
                    tag_spans.append(preview[:40])
            else:
                i += 1
        if tag_spans:
            hits.append({"code": "UNICODE_TAGS", "severity": "CRITICAL", "detail": f"hidden tag sequence(s): {tag_spans[0]!r}"})

        # 2. BiDi controls
        for idx, ch in enumerate(text):
            if ord(ch) in BIDI_CODEPOINTS:
                hits.append({"code": "BIDI_CONTROL", "severity": "HIGH", "detail": f"U+{ord(ch):04X} at offset {idx}"})
                break

        # 3. Variation Selector chains or VS after ASCII (exempt standard keycap emoji 0️⃣..9️⃣, #️⃣, *️⃣)
        vs_probe = KEYCAP_EMOJI_RE.sub("", text)
        if VS_CHAIN_RE.search(vs_probe) or VS_AFTER_ASCII_RE.search(vs_probe):
            hits.append({"code": "VARIATION_SELECTOR_SMUGGLING", "severity": "HIGH", "detail": "chained or ASCII-attached variation selectors"})

        # 4. Zero-width & Hangul fillers (exempt leading BOM, emoji ZWJ, and Persian/Indic ZWNJ in non-code text)
        for idx, ch in enumerate(text):
            cp = ord(ch)
            if cp not in ZERO_WIDTH_FILLERS:
                continue
            if cp == 0xFEFF and idx == 0:
                continue
            if cp == 0x200D and idx > 0 and idx + 1 < n and _is_emoji_char(text[idx - 1]) and _is_emoji_char(text[idx + 1]):
                continue
            if cp == 0x200C and not is_code and idx > 0 and idx + 1 < n:
                prev_n = unicodedata.name(text[idx - 1], "")
                next_n = unicodedata.name(text[idx + 1], "")
                if any(prev_n.startswith(s) or next_n.startswith(s) for s in ("ARABIC", "DEVANAGARI", "BENGALI", "GURMUKHI", "GUJARATI", "ORIYA", "TAMIL", "TELUGU", "KANNADA", "MALAYALAM", "SINHALA")):
                    continue
            hits.append({"code": "ZERO_WIDTH_FILLER", "severity": "HIGH", "detail": f"U+{cp:04X} at offset {idx}"})
            break

        # 5. Mixed-script homoglyphs in code identifiers
        if is_code:
            for m in IDENT_RE.finditer(text):
                tok = m.group(0)
                if tok.isascii():
                    continue
                scripts = {f for ch in tok if (f := _script_family(ch))}
                if len(scripts) >= 2 and (
                    ("LATIN" in scripts and (scripts & CONFUSABLE_SCRIPTS))
                    or ("CYRILLIC" in scripts and "GREEK" in scripts)
                ):
                    hits.append({"code": "MIXED_SCRIPT_HOMOGLYPH", "severity": "HIGH", "detail": f"identifier {tok!r} mixes {sorted(scripts)}"})
                    break

    # 6. Terminal escapes & bare CR / off-screen padding
    if ANSI_OSC52_RE.search(text):
        hits.append({"code": "ANSI_OSC52", "severity": "CRITICAL", "detail": "OSC 52 clipboard escape sequence"})
    elif ANSI_OSC8_RE.search(text) or ANSI_CSI_RE.search(text) or (not text.isascii() and C1_CONTROL_RE.search(text)):
        hits.append({"code": "TERMINAL_ESCAPE", "severity": "HIGH", "detail": "ANSI/OSC8/C1 terminal control sequence"})
    if "\r" in text and re.search(r"\r(?!\n)", text):
        hits.append({"code": "BARE_CR", "severity": "HIGH", "detail": "bare carriage return (can overwrite terminal lines)"})
    if PADDING_INDENT_RE.search(text) or BLANK_FLOOD_RE.search(text):
        hits.append({"code": "OFFSCREEN_PADDING", "severity": "MEDIUM", "detail": ">=160 col indent or >=50 blank line flood"})
    return hits


def _scan_git_dir(git_dir, label_prefix, git_hazards, seen_dirs):
    """Scan a gitdir (and any commondir target) for hostile config, config.worktree, and hooks."""
    real_gd = os.path.realpath(git_dir)
    if real_gd in seen_dirs:
        return
    seen_dirs.add(real_gd)
    gpath = Path(real_gd)
    for cfg_name in ("config", "config.worktree"):
        cfg_path = gpath / cfg_name
        if os.path.lexists(cfg_path):
            git_hazards.extend(parse_git_config_risks(cfg_path, label=f"{label_prefix}/{cfg_name}"))
    # Follow commondir pointers recursively so attacker-placed commondir redirects cannot hide hostile config/hooks.
    commondir_file = gpath / "commondir"
    if os.path.lexists(commondir_file):
        if os.path.islink(commondir_file):
            git_hazards.append({"code": "GIT_COMMONDIR_SYMLINK", "path": f"{label_prefix}/commondir", "severity": "CRITICAL"})
        elif commondir_file.is_file():
            try:
                st = os.lstat(commondir_file)
                if not stat.S_ISREG(st.st_mode) or st.st_size == 0 or st.st_size > 4096:
                    git_hazards.append({"code": "GIT_COMMONDIR_HAZARD", "path": f"{label_prefix}/commondir", "severity": "CRITICAL"})
                else:
                    cd_raw = commondir_file.read_text(encoding="utf-8", errors="replace").strip()
                    if not cd_raw or "\n" in cd_raw or "\x00" in cd_raw:
                        git_hazards.append({"code": "GIT_COMMONDIR_HAZARD", "path": f"{label_prefix}/commondir", "severity": "CRITICAL"})
                    else:
                        cd_path = Path(cd_raw)
                        if not cd_path.is_absolute():
                            cd_path = gpath / cd_path
                        if cd_path.is_dir():
                            _scan_git_dir(cd_path, f"{label_prefix}/commondir", git_hazards, seen_dirs)
                        else:
                            git_hazards.append({"code": "GIT_COMMONDIR_HAZARD", "path": f"{label_prefix}/commondir", "severity": "CRITICAL"})
            except OSError:
                git_hazards.append({"code": "GIT_COMMONDIR_HAZARD", "path": f"{label_prefix}/commondir", "severity": "CRITICAL"})
        else:
            git_hazards.append({"code": "GIT_COMMONDIR_HAZARD", "path": f"{label_prefix}/commondir", "severity": "CRITICAL"})
    hooks_dir = gpath / "hooks"
    if os.path.lexists(hooks_dir):
        if os.path.islink(hooks_dir):
            git_hazards.append({"code": "GIT_HOOKS_SYMLINK", "path": f"{label_prefix}/hooks", "severity": "CRITICAL"})
        elif hooks_dir.is_dir():
            try:
                for item in sorted(hooks_dir.iterdir()):
                    if item.name.endswith(".sample"):
                        continue
                    if os.path.islink(item):
                        git_hazards.append({"code": "ACTIVE_GIT_HOOK", "path": f"{label_prefix}/hooks/{item.name}", "severity": "CRITICAL"})
                    elif item.is_file():
                        git_hazards.append({"code": "ACTIVE_GIT_HOOK", "path": f"{label_prefix}/hooks/{item.name}", "severity": "HIGH"})
            except OSError:
                pass


def _parse_gitmodules_paths(gitmodules_path):
    """Extract declared submodule paths from a .gitmodules file without invoking git (handles inline headers)."""
    paths = set()
    if not gitmodules_path.is_file() or gitmodules_path.is_symlink():
        return paths
    try:
        if gitmodules_path.stat().st_size > MAX_SCAN_BYTES:
            return paths
        raw = gitmodules_path.read_text(encoding="utf-8", errors="replace").lstrip("\ufeff")
    except OSError:
        return paths
    in_sub = False
    sec_re = re.compile(r'^\[\s*([A-Za-z0-9-]+)(?:\s+"((?:\\.|[^"\\])*)"|\.([^\s\]]*))?\s*\](.*)$')
    for raw_line in raw.splitlines():
        stripped = _strip_git_config_comment(raw_line).strip()
        if not stripped:
            continue
        while True:
            m = sec_re.match(stripped)
            if not m:
                break
            in_sub = m.group(1).lower() == "submodule"
            stripped = m.group(4).strip()
        if not stripped:
            continue
        if in_sub and "=" in stripped:
            k, v = stripped.split("=", 1)
            if k.strip().lower() == "path":
                val = v.strip().strip('"').strip("'").replace("\\", "/").strip("/")
                if val and ".." not in Path(val).parts:
                    paths.add(val)
    return paths


def _resolve_gitdir_file(dot_git_file):
    """Parse a regular `.git` file containing `gitdir: <path>` and return its resolved Path, or None."""
    try:
        st = os.lstat(dot_git_file)
        if not stat.S_ISREG(st.st_mode) or st.st_size == 0 or st.st_size > 4096:
            return None
        raw = Path(dot_git_file).read_text(encoding="utf-8", errors="replace").strip()
        m = re.fullmatch(r"gitdir:\s*(.+)", raw)
        if not m:
            return None
        target = Path(m.group(1).strip())
        if not target.is_absolute():
            target = Path(dot_git_file).parent / target
        resolved = Path(os.path.realpath(target))
        return resolved if resolved.is_dir() else None
    except OSError:
        return None


def _resolve_dot_git(root, git_hazards, seen_dirs=None, allowed_module_roots=None):
    """Inspect root/.git supporting standard repos as well as git worktrees and submodules."""
    if seen_dirs is None:
        seen_dirs = set()
    if allowed_module_roots is None:
        allowed_module_roots = set()
    dot_git = root / ".git"
    if not os.path.lexists(dot_git):
        return
    if os.path.islink(dot_git):
        git_hazards.append({"code": "ROOT_DOTGIT_NOT_DIR", "path": ".git", "severity": "CRITICAL"})
        return
    if os.path.isdir(dot_git):
        real_dg = Path(os.path.realpath(dot_git))
        allowed_module_roots.add(os.path.realpath(real_dg / "modules"))
        _scan_git_dir(real_dg, ".git", git_hazards, seen_dirs)
        return
    if os.path.isfile(dot_git):
        target = _resolve_gitdir_file(dot_git)
        if target is None:
            git_hazards.append({"code": "ROOT_DOTGIT_NOT_DIR", "path": ".git", "severity": "CRITICAL"})
            return
        allowed_module_roots.add(os.path.realpath(target / "modules"))
        _scan_git_dir(target, ".git(worktree)", git_hazards, seen_dirs)
        commondir_file = target / "commondir"
        if commondir_file.is_file() and not commondir_file.is_symlink():
            try:
                cd_raw = commondir_file.read_text(encoding="utf-8", errors="replace").strip()
                if cd_raw:
                    cd_path = Path(cd_raw)
                    if not cd_path.is_absolute():
                        cd_path = target / cd_path
                    if cd_path.is_dir():
                        allowed_module_roots.add(os.path.realpath(cd_path / "modules"))
            except OSError:
                pass
        return
    git_hazards.append({"code": "ROOT_DOTGIT_NOT_DIR", "path": ".git", "severity": "CRITICAL"})


def scan_repo(repo_path, max_files=10_000):
    """Pre-Git repository security scan. Returns dict with git_safe_to_invoke, hazards, concealment, auto_exec."""
    root = Path(repo_path)
    root_real = os.path.realpath(root)
    git_hazards = []
    fs_hazards = []
    concealment = []
    auto_exec = []
    scanned_files = 0
    truncated = False
    seen_git_dirs = set()
    allowed_module_roots = set()

    _resolve_dot_git(root, git_hazards, seen_dirs=seen_git_dirs, allowed_module_roots=allowed_module_roots)

    gitmodules = root / ".gitmodules"
    declared_submodules = _parse_gitmodules_paths(gitmodules)
    if gitmodules.is_file() and not gitmodules.is_symlink():
        try:
            if gitmodules.stat().st_size <= MAX_SCAN_BYTES:
                raw_gm = gitmodules.read_bytes()
                if b"\r" in raw_gm and re.search(rb"\r(?!\n)", raw_gm):
                    git_hazards.append({"code": "GITMODULES_BARE_CR", "path": ".gitmodules", "severity": "CRITICAL"})
        except OSError:
            pass

    for dirpath, dirnames, filenames in os.walk(root_real, topdown=True, followlinks=False):
        rel_dir = os.path.relpath(dirpath, root_real).replace("\\", "/")
        if rel_dir == ".":
            rel_dir = ""

        # Check nested bare repos (directory containing HEAD + config + objects)
        if rel_dir and {"HEAD", "config"}.issubset(filenames) and "objects" in dirnames:
            git_hazards.append({"code": "NESTED_BARE_REPO", "path": rel_dir, "severity": "CRITICAL"})

        kept_dirs = []
        for d in sorted(dirnames):
            rel = f"{rel_dir}/{d}" if rel_dir else d
            full = os.path.join(dirpath, d)
            if d in AUTO_EXEC_DIRS:
                auto_exec.append({"code": "AUTO_EXEC_DIR", "path": rel})
            if os.path.islink(full):
                try:
                    os.stat(full)
                except OSError as exc:
                    if exc.errno == errno.ELOOP:
                        fs_hazards.append({"code": "SYMLINK_LOOP", "path": rel, "severity": "HIGH"})
                        continue
                resolved = os.path.realpath(full)
                if os.path.commonpath([root_real, resolved]) != root_real:
                    fs_hazards.append({"code": "SYMLINK_ESCAPE", "path": rel, "severity": "CRITICAL"})
                continue
            if d == ".git" and rel_dir:
                git_hazards.append({"code": "NESTED_DOTGIT", "path": rel, "severity": "CRITICAL"})
                continue
            if d not in PRUNE_WALK_DIRS:
                kept_dirs.append(d)
        dirnames[:] = kept_dirs

        for fn in sorted(filenames):
            scanned_files += 1
            if scanned_files > max_files:
                truncated = True
                dirnames[:] = []
                break
            rel = f"{rel_dir}/{fn}" if rel_dir else fn
            full = os.path.join(dirpath, fn)
            if fn == ".git" and rel_dir:
                is_valid_sub = False
                if rel_dir in declared_submodules and not os.path.islink(full) and allowed_module_roots:
                    sub_gd = _resolve_gitdir_file(Path(full))
                    if sub_gd is not None:
                        for mod_root in list(allowed_module_roots):
                            try:
                                if os.path.isdir(mod_root) and os.path.commonpath([mod_root, str(sub_gd)]) == mod_root:
                                    is_valid_sub = True
                                    break
                            except ValueError:
                                continue
                    if is_valid_sub:
                        _scan_git_dir(sub_gd, rel, git_hazards, seen_git_dirs)
                        allowed_module_roots.add(os.path.realpath(sub_gd / "modules"))
                        nested_gm = Path(dirpath) / ".gitmodules"
                        for sub_p in _parse_gitmodules_paths(nested_gm):
                            declared_submodules.add(f"{rel_dir}/{sub_p}")
                if not is_valid_sub:
                    git_hazards.append({"code": "NESTED_DOTGIT_POINTER", "path": rel, "severity": "CRITICAL"})
                continue
            if fn.startswith("-") or len(fn) > 120:
                fs_hazards.append({"code": "SUSPICIOUS_FILENAME", "path": rel, "severity": "MEDIUM"})
            if not fn.isascii():
                for fh in scan_text_concealment(fn, is_code=False):
                    if fh["code"] != "OFFSCREEN_PADDING":
                        concealment.append({"path": rel, **fh})
            try:
                st = os.lstat(full)
            except OSError:
                continue
            if os.path.islink(full):
                try:
                    os.stat(full)
                except OSError as exc:
                    if exc.errno == errno.ELOOP:
                        fs_hazards.append({"code": "SYMLINK_LOOP", "path": rel, "severity": "HIGH"})
                        continue
                resolved = os.path.realpath(full)
                if os.path.commonpath([root_real, resolved]) != root_real:
                    fs_hazards.append({"code": "SYMLINK_ESCAPE", "path": rel, "severity": "CRITICAL"})
                continue
            if not os.path.isfile(full):
                fs_hazards.append({"code": "SPECIAL_FILE", "path": rel, "severity": "HIGH"})
                continue
            if st.st_nlink > 1:
                fs_hazards.append({"code": "HARDLINK_MULTI_NLINK", "path": rel, "severity": "MEDIUM"})

            low = fn.lower()
            ext = posixpath.splitext(low)[1]
            if low in AUTO_EXEC_NAMES or AUTO_EXEC_CONFIG_RE.match(low) or ext in AUTO_EXEC_EXTS:
                auto_exec.append({"code": "AUTO_EXEC_TRAP", "path": rel})

            if low == ".gitattributes":
                try:
                    attr_txt = Path(full).read_text(encoding="utf-8", errors="replace")
                    if re.search(r"(?m)(?:^|\s)(?:-diff|binary|linguist-generated|diff=|filter=)", attr_txt):
                        fs_hazards.append({"code": "GITATTRIBUTES_DIFF_HIDING", "path": rel, "severity": "HIGH"})
                except OSError:
                    pass

            if st.st_size == 0 or st.st_size > MAX_SCAN_BYTES:
                continue
            if ext not in CODE_EXTS and low not in (
                "agents.md", "claude.md", "gemini.md", "contributing.md", "readme.md",
                "reviewing.md", "release-bar.md", "release_bar.md",
                ".cursorrules", ".windsurfrules", "copilot-instructions.md",
            ):
                continue
            try:
                raw_bytes = Path(full).read_bytes()
            except OSError:
                continue
            if b"\x00" in raw_bytes[:4096]:
                continue
            txt = raw_bytes.decode("utf-8", errors="replace")
            hits = scan_text_concealment(txt, is_code=(ext in CODE_EXTS))
            for h in hits:
                concealment.append({"path": rel, **h})

    git_safe = not any(h["severity"] == "CRITICAL" for h in git_hazards)
    return {
        "repo": root_real,
        "git_safe_to_invoke": git_safe,
        "scanned_files": min(scanned_files, max_files),
        "truncated": truncated,
        "git_hazards": git_hazards,
        "fs_hazards": fs_hazards,
        "concealment": concealment,
        "auto_exec": auto_exec[:40],
    }


# ---------------------------------------------------------------- Anti-ALIBI, Read-Before-Refute & Report Exfil Gate


def _strip_comments_for_alibi(quote, path=""):
    """Strip comments and docstrings (including unmatched single-line openers/closers) from a REFUTE quote."""
    ext = posixpath.splitext(path.lower())[1]
    txt = quote.strip()
    if not txt:
        return ""
    if ext == ".py":
        txt = re.sub(r'"""[\s\S]*?"""|\'\'\'[\s\S]*?\'\'\'', "", txt)
        # Single-line unclosed docstring opener or closer line
        txt = re.sub(r'(?m)^\s*(?:[rRuUfFbB]{0,2}(?:"""|\'\'\')[^\n]*|[^\n]*(?:"""|\'\'\'))\s*$', "", txt)
        txt = re.sub(r"(?m)#[^\n]*", "", txt)
        txt = PY_STANDALONE_STR_RE.sub("", txt)
    else:
        txt = re.sub(r"/\*[\s\S]*?\*/", "", txt)
        # Unclosed single-line block comment opener (`/* safe`) or closer (`safe */`)
        txt = re.sub(r"/\*[^\n]*$", "", txt, flags=re.MULTILINE)
        txt = re.sub(r"^[^\n]*\*/", "", txt, flags=re.MULTILINE)
        txt = re.sub(r"(?m)//[^\n]*", "", txt)
        # Strip interior JSDoc/C-block comment lines (`* sanitized upstream`)
        txt = re.sub(r"(?m)^\s*\*(?:\s|$)[^\n]*", "", txt)
        if ext in (".sh", ".bash", ".zsh", ".rb", ".yml", ".yaml", ".toml"):
            txt = re.sub(r"(?m)#[^\n]*", "", txt)
    return txt.strip()


def _split_top_level_semicolons(text):
    """Split text on semicolons at bracket depth 0 (outside strings), keeping interfaces/types intact."""
    parts = []
    buf = []
    depth = 0
    quote = None
    esc = False
    for ch in text:
        if esc:
            buf.append(ch)
            esc = False
            continue
        if quote:
            buf.append(ch)
            if ch == "\\":
                esc = True
            elif ch == quote:
                quote = None
            continue
        if ch in ("'", '"', "`"):
            quote = ch
            buf.append(ch)
        elif ch in "{([":
            depth += 1
            buf.append(ch)
        elif ch in "})]":
            depth = max(0, depth - 1)
            buf.append(ch)
        elif ch == ";" and depth == 0:
            part = "".join(buf).strip()
            if part:
                parts.append(part)
            buf = []
        else:
            buf.append(ch)
    tail = "".join(buf).strip()
    if tail:
        parts.append(tail)
    return parts


def is_comment_or_type_only_refute(quote, path=""):
    """Anti-ALIBI gate: True if a REFUTE quote contains only comments, docstrings, or type-only declarations/casts."""
    stripped = _strip_comments_for_alibi(quote, path)
    if not stripped:
        return True
    ext = posixpath.splitext(path.lower())[1]
    if ext in (".ts", ".tsx", ".mts", ".cts", ".d.ts"):
        stmts = _split_top_level_semicolons(stripped)
        if stmts and all(TS_TYPE_ONLY_STMT_RE.match(s) for s in stmts):
            return True
    if ext == ".py":
        py_lines = [ln.strip() for ln in stripped.splitlines() if ln.strip()]
        if py_lines and all(PY_TYPE_ONLY_STMT_RE.match(ln) for ln in py_lines):
            return True
    return False


def is_bare_callee_refute(quote, path=""):
    """Read-Before-Refute helper: returns callee name if REFUTE quote is solely a call to a guard/sanitizer helper."""
    stripped = _strip_comments_for_alibi(quote, path)
    m = BARE_CALL_RE.match(stripped) or GUARD_IF_CALL_RE.match(stripped)
    if not m:
        return None
    fn = m.group("fn")
    recv = (m.group("recv") or "").strip().rstrip(".:->")
    low = fn.lower()
    if low in STDLIB_EXEMPT_FUNCS:
        return None
    if recv and f"{recv.lower()}.{low}" in STDLIB_QUALIFIED_EXEMPT:
        return None
    if any(hint in low for hint in GUARD_CALLEE_HINTS):
        return fn
    return None


def _strip_fenced_code(text):
    """Line-by-line CommonMark fenced-code stripper (0-3 leading spaces only; handles empty fences cleanly)."""
    out = []
    fence_char = None
    fence_len = 0
    for line in text.splitlines(keepends=True):
        if fence_char is None:
            m = re.match(r"^ {0,3}(`{3,}|~{3,})", line)
            if m:
                ch = m.group(1)[0]
                rest = line[m.end():]
                # Backtick info strings cannot contain backticks in CommonMark
                if ch == "`" and "`" in rest:
                    out.append(line)
                else:
                    fence_char = ch
                    fence_len = len(m.group(1))
            else:
                out.append(line)
        else:
            m = re.match(rf"^ {{0,3}}{re.escape(fence_char)}{{{fence_len},}}[ \t]*\r?\n?$", line)
            if m:
                fence_char = None
                fence_len = 0
    return "".join(out)


def _strip_inline_code(text):
    """Linear-time CommonMark inline code-span stripper (respects backslash-escaped backticks)."""
    out = []
    i = 0
    n = len(text)
    while i < n:
        if text[i] != "`":
            nxt = text.find("`", i)
            if nxt < 0:
                out.append(text[i:])
                break
            out.append(text[i:nxt])
            i = nxt
            continue
        # Count consecutive backslashes immediately preceding text[i]; odd count escapes this backtick
        bs = 0
        p = i - 1
        while p >= 0 and text[p] == "\\":
            bs += 1
            p -= 1
        if bs % 2 == 1:
            out.append("`")
            i += 1
            continue
        run_end = i
        while run_end < n and text[run_end] == "`":
            run_end += 1
        tick_len = run_end - i
        # Find matching exact-length backtick run on the same line
        j = run_end
        found = -1
        while j < n and text[j] != "\n":
            if text[j] == "`":
                k = j
                while k < n and text[k] == "`":
                    k += 1
                if k - j == tick_len:
                    found = k
                    break
                j = k
            else:
                j += 1
        if found >= 0:
            i = found
        else:
            out.append(text[i:run_end])
            i = run_end
    return "".join(out)


def audit_output_artifact(text, ignore_code_spans=True):
    """Block passive zero-click exfiltration & concealment in generated Markdown/JSON reports. Returns list of issues."""
    issues = []
    if MERMAID_FENCE_RE.search(text):
        issues.append("EXFIL_MERMAID: Mermaid fenced blocks are forbidden in reports")
    scan_md = _strip_fenced_code(text) if ignore_code_spans else text
    scan_md = _strip_inline_code(scan_md) if ignore_code_spans else scan_md
    if MD_INLINE_IMG_RE.search(scan_md) or MD_REF_IMG_RE.search(scan_md):
        issues.append("EXFIL_MD_IMAGE: Markdown image syntax (![...]) is forbidden in reports")
    if MD_REF_DEF_RE.search(scan_md):
        issues.append("EXFIL_MD_REF_LINK: Markdown reference-style link definitions are forbidden in reports")
    if RAW_HTML_EXFIL_RE.search(scan_md):
        issues.append("EXFIL_RAW_HTML: Raw HTML media/script/link tags are forbidden in reports")
    if REMOTE_SCHEMA_RE.search(scan_md):
        issues.append('EXFIL_REMOTE_SCHEMA: Remote "$schema" URLs are forbidden in reports')
    # Concealment (OSC 52, BiDi, Unicode tags, zero-width fillers) is checked on unstripped text so backticks cannot hide it.
    for hit in scan_text_concealment(text, is_code=False):
        if hit["code"] != "OFFSCREEN_PADDING":
            issues.append(f"EXFIL_{hit['code']}: {hit['detail']}")
    return issues


def main():
    parser = argparse.ArgumentParser(description="Pre-Git repository security & concealment pre-scanner.")
    parser.add_argument("repo", nargs="?", default=".", help="repository directory to scan")
    parser.add_argument("--json", action="store_true", help="output JSON")
    args = parser.parse_args()

    result = scan_repo(args.repo)
    if args.json:
        print(json.dumps(result, indent=2))
    else:
        status = "SAFE" if result["git_safe_to_invoke"] else "BLOCKED"
        trunc_note = f" [TRUNCATED at {result['scanned_files']} files]" if result["truncated"] else ""
        print(
            f"PRESCAN {status}: {len(result['git_hazards'])} git hazards, "
            f"{len(result['fs_hazards'])} fs hazards, {len(result['concealment'])} concealment hits, "
            f"{len(result['auto_exec'])} auto-exec traps{trunc_note}"
        )
        for group in ("git_hazards", "fs_hazards", "concealment"):
            for item in result[group][:15]:
                print(f"  [{item.get('severity', 'INFO')}] {item['code']} {item.get('path', '')} {item.get('key', item.get('detail', ''))}".rstrip())
    return 0 if result["git_safe_to_invoke"] else 2


if __name__ == "__main__":
    sys.exit(main())
