"""2x2 Positioning Map geometry validator, Brand Naming linter, CIEDE2000 DBA color & PBCM checker,
and optional live namespace availability checker (RDAP + npm/PyPI/GitHub stars).

Zero external dependencies (Python 3 stdlib only).
"""

from __future__ import annotations

import json
import math
import re
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any

from limits_data import (
    AI_PRODUCT_PREFIXES,
    AI_PRODUCT_SUFFIXES,
    AI_SLOP_NAMES,
    AI_SLOP_SUFFIXES,
    COMMON_CLI_COMMANDS,
    CONGESTED_ENGLISH_WORDS,
    CONGESTED_SURNAMES,
    FILLER_COMPOUND_FIRST,
    FILLER_COMPOUND_SECOND,
    WIPO_NICE_13_SHIFTS,
)


# ---------------------------------------------------------------------------
# 1. 2x2 Positioning Map Geometry & Evidence-ID Validator
# ---------------------------------------------------------------------------

def _pearson_r(xs: list[float], ys: list[float]) -> float:
    n = len(xs)
    if n < 2:
        return 0.0
    mx = sum(xs) / n
    my = sum(ys) / n
    num = sum((x - mx) * (y - my) for x, y in zip(xs, ys))
    dx = math.sqrt(sum((x - mx) ** 2 for x in xs))
    dy = math.sqrt(sum((y - my) ** 2 for y in ys))
    if dx == 0.0 or dy == 0.0:
        return 0.0
    return num / (dx * dy)


def _max_cluster_share(vals: list[float], width: float = 0.30) -> float:
    if not vals:
        return 0.0
    s = sorted(vals)
    best = 0
    j = 0
    for i in range(len(s)):
        while j < len(s) and s[j] - s[i] <= width + 1e-9:
            j += 1
        best = max(best, j - i)
    return best / len(s)


def audit_positioning_map(map_path: Path, evidence_path: Path | None = None) -> dict[str, Any]:
    data = json.loads(map_path.read_text(encoding="utf-8"))
    issues: list[dict[str, Any]] = []

    valid_ev_ids: set[str] | None = None
    if evidence_path is not None:
        if not evidence_path.exists():
            raise FileNotFoundError(f"Evidence file not found: {evidence_path}")
        ev_raw = json.loads(evidence_path.read_text(encoding="utf-8"))
        entries = ev_raw if isinstance(ev_raw, list) else ev_raw.get("evidence", ev_raw.get("items", []))
        valid_ev_ids = {str(e.get("id") or e.get("evidence_id")) for e in entries if isinstance(e, dict)}

    rivals = data.get("competitors", data.get("rivals", []))
    goal = data.get("goal") or data.get("target") or data.get("brand")

    if len(rivals) < 4:
        issues.append({"severity": "blocker", "code": "MAP_TOO_FEW_RIVALS", "file": str(map_path), "message": f"2x2 map has only {len(rivals)} rivals (minimum 4 direct/status-quo alternatives required)."})

    xs: list[float] = []
    ys: list[float] = []
    for idx, r in enumerate(rivals):
        rname = str(r.get("name", f"rival_{idx+1}"))
        x, y = float(r.get("x", -1)), float(r.get("y", -1))
        if not (0.0 <= x <= 1.0 and 0.0 <= y <= 1.0):
            issues.append({"severity": "blocker", "code": "MAP_OUT_OF_BOUNDS", "file": rname, "message": f"Coordinates ({x}, {y}) must be normalized in [0, 1]."})
        else:
            xs.append(x)
            ys.append(y)
        basis = r.get("basis") or r.get("evidence_id") or r.get("evidence_ids")
        if not basis:
            issues.append({"severity": "high", "code": "MAP_MISSING_BASIS", "file": rname, "message": f"Rival '{rname}' lacks evidence basis ID."})
        elif valid_ev_ids is not None:
            b_list = basis if isinstance(basis, list) else [basis]
            missing = [str(b) for b in b_list if str(b) not in valid_ev_ids]
            if missing:
                issues.append({"severity": "blocker", "code": "MAP_DANGLING_EVIDENCE_ID", "file": rname, "message": f"Rival '{rname}' cites evidence IDs absent from evidence file: {missing}."})

    r_corr = _pearson_r(xs, ys)
    if abs(r_corr) > 0.85 and len(xs) >= 4:
        issues.append({"severity": "blocker", "code": "MAP_COLLINEAR_AXES", "file": str(map_path), "message": f"Map axes are collinear (Pearson |r| = {abs(r_corr):.3f} > 0.85) — axes measure the same dimension."})

    x_cluster = _max_cluster_share(xs, 0.30)
    y_cluster = _max_cluster_share(ys, 0.30)
    why = str(data.get("why") or data.get("cluster_defense") or "").strip()
    if x_cluster >= 0.70 and not why:
        issues.append({"severity": "high", "code": "MAP_X_CLUSTERED", "file": str(map_path), "message": f"{x_cluster*100:.0f}% of rivals cluster within 0.30 on X-axis without an evidence-backed 'why' defense."})
    if y_cluster >= 0.70 and not why:
        issues.append({"severity": "high", "code": "MAP_Y_CLUSTERED", "file": str(map_path), "message": f"{y_cluster*100:.0f}% of rivals cluster within 0.30 on Y-axis without an evidence-backed 'why' defense."})

    min_dist = None
    if isinstance(goal, dict) and xs:
        gx, gy = float(goal.get("x", -1)), float(goal.get("y", -1))
        if not (0.0 <= gx <= 1.0 and 0.0 <= gy <= 1.0):
            issues.append({"severity": "blocker", "code": "MAP_OUT_OF_BOUNDS", "file": "goal", "message": f"Goal coordinates ({gx}, {gy}) must be normalized in [0, 1]."})
        dists = [math.hypot(gx - x, gy - y) for x, y in zip(xs, ys)]
        min_dist = round(min(dists), 4)
        if min_dist < 0.15:
            issues.append({"severity": "blocker", "code": "MAP_GOAL_COLLISION", "file": str(map_path), "message": f"Target brand position ({gx}, {gy}) collides with a rival (min Euclidean distance {min_dist} < 0.15)."})
        g_basis = goal.get("basis") or goal.get("evidence_id") or goal.get("evidence_ids")
        if not g_basis:
            issues.append({"severity": "high", "code": "MAP_GOAL_NO_PROOF", "file": str(map_path), "message": "Target brand position lacks proof/evidence basis (prevents 'open but unsupported' whitespace)."})
        elif valid_ev_ids is not None:
            gb_list = g_basis if isinstance(g_basis, list) else [g_basis]
            g_missing = [str(b) for b in gb_list if str(b) not in valid_ev_ids]
            if g_missing:
                issues.append({"severity": "blocker", "code": "MAP_DANGLING_EVIDENCE_ID", "file": "goal", "message": f"Goal cites evidence IDs absent from evidence file: {g_missing}."})

    sev = {"blocker": 0, "high": 0, "medium": 0, "low": 0, "info": 0}
    for it in issues:
        sev[it["severity"]] = sev.get(it["severity"], 0) + 1
    return {
        "source": str(map_path),
        "rivals_count": len(rivals),
        "pearson_r": round(r_corr, 4),
        "x_cluster_share": round(x_cluster, 3),
        "y_cluster_share": round(y_cluster, 3),
        "min_goal_rival_dist": min_dist,
        "summary": sev,
        "issues": issues,
    }


# ---------------------------------------------------------------------------
# 2. Brand Naming Deterministic Linter + Similarity + Optional Live Availability
# ---------------------------------------------------------------------------

def normalized_levenshtein(a: str, b: str) -> float:
    a, b = a.lower().strip(), b.lower().strip()
    if not a and not b:
        return 1.0
    if not a or not b:
        return 0.0
    m, n = len(a), len(b)
    prev = list(range(n + 1))
    for i in range(1, m + 1):
        curr = [i] + [0] * n
        for j in range(1, n + 1):
            cost = 0 if a[i - 1] == b[j - 1] else 1
            curr[j] = min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost)
        prev = curr
    return 1.0 - (prev[n] / max(m, n))


def trigram_similarity(a: str, b: str) -> float:
    """2-space padded unique letter-trigram Jaccard similarity (Unicode-aware Lambert/FDA lookalike screen)."""
    def _tris(s: str) -> set[str]:
        norm = re.sub(r"[\W_]+", "", s.lower(), flags=re.UNICODE)
        if not norm:
            return set()
        p = f"  {norm}  "
        return {p[i:i + 3] for i in range(max(0, len(p) - 2))}
    ta, tb = _tris(a), _tris(b)
    if not ta or not tb:
        return 0.0
    return len(ta & tb) / len(ta | tb)


def phonetic_key(word: str) -> str:
    """Simplified Metaphone-style phonetic key for zero-dep cross-name collision screening."""
    w = re.sub(r"[^a-z]", "", word.lower())
    if not w:
        return ""
    # Drop silent leading prefixes
    for pre in ("kn", "gn", "pn", "ae", "wr"):
        if w.startswith(pre):
            w = w[1:]
            break
    repl = [
        ("ph", "f"), ("gh", ""), ("ck", "k"), ("qu", "kw"), ("sh", "x"), ("ch", "x"),
        ("th", "0"), ("dg", "j"), ("ce", "se"), ("ci", "si"), ("cy", "sy"),
        ("c", "k"), ("q", "k"), ("x", "ks"), ("z", "s"), ("v", "f"), ("w", ""),
    ]
    for old, new in repl:
        w = w.replace(old, new)
    if not w:
        return ""
    # Keep first char + strip interior vowels + collapse adjacent duplicates
    first = w[0]
    rest = re.sub(r"[aeiouy]", "", w[1:])
    collapsed = [first]
    for ch in rest:
        if ch != collapsed[-1]:
            collapsed.append(ch)
    return "".join(collapsed)[:8]


def _http_probe(url: str, timeout: float = 6.0) -> tuple[int, str]:
    if not url.startswith("https://"):
        return 0, ""
    req = urllib.request.Request(url, headers={"User-Agent": "positioning-receipts/1.0"})
    try:
        # safety: hardcoded public HTTPS registry endpoints (rdap/github/npm/pypi) with hardcoded TLD allowlist ("com", "dev", "io")
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            body = resp.read(32_768).decode("utf-8", errors="replace")
            return resp.status, body
    except urllib.error.HTTPError as e:
        return e.code, ""
    except Exception:
        return 0, ""


def check_live_namespace(name: str, tlds: tuple[str, ...] = ("com", "dev", "io")) -> dict[str, Any]:
    """Check domain (RDAP) + npm + PyPI + GitHub org/stars. Strictly separates AVAILABLE / TAKEN / UNVERIFIED."""
    slug = re.sub(r"[^a-z0-9-]", "", name.lower().replace(" ", "-"))
    results: dict[str, Any] = {"slug": slug, "domains": {}, "registries": {}}
    if not slug:
        results["error"] = "UNVERIFIED (empty ASCII slug)"
        return results

    for tld in tlds:
        code, _ = _http_probe(f"https://rdap.org/domain/{slug}.{tld}")
        status = "AVAILABLE" if code == 404 else ("TAKEN" if code == 200 else f"UNVERIFIED (HTTP {code})")
        results["domains"][f"{slug}.{tld}"] = status

    probes = {
        "github_org": f"https://api.github.com/users/{urllib.parse.quote(slug)}",
        "npm": f"https://registry.npmjs.org/{urllib.parse.quote(slug)}",
        "pypi": f"https://pypi.org/pypi/{urllib.parse.quote(slug)}/json",
    }
    for plat, url in probes.items():
        code, _ = _http_probe(url)
        results["registries"][plat] = "AVAILABLE" if code == 404 else ("TAKEN" if code == 200 else f"UNVERIFIED (HTTP {code})")

    # GitHub prior-art stars check (free handle != clear prior art)
    code, body = _http_probe(f"https://api.github.com/search/repositories?q={urllib.parse.quote(slug)}+in:name&sort=stars&per_page=3")
    if code == 200:
        try:
            items = json.loads(body).get("items", [])
            results["github_prior_art"] = [
                {"repo": it.get("full_name"), "stars": it.get("stargazers_count", 0)}
                for it in items
            ]
        except Exception:
            results["github_prior_art"] = "UNVERIFIED (parse error)"
    else:
        results["github_prior_art"] = f"UNVERIFIED (HTTP {code})"
    return results


_CLEAN_ENGLISH_SUFFIX_EXCEPTIONS: set[str] = {
    "studio", "flora", "aurora", "portfolio", "ratio", "audio", "radio", "patio", "scenario",
    "corolla", "family", "daily", "early", "rally", "reply", "ally", "supply", "holly", "lily",
    "bonsai", "chai", "samurai", "shanghai", "dubai", "hawaii", "masai", "acai", "maitai",
    "autonomy", "autonomous", "automobile", "automatic", "automate", "automation",
    "metaphor", "metadata", "metabolism", "metamorphosis", "metabolic", "metaphysics",
    "supernova", "supermarket", "superior", "supervise", "hyperbole", "neuralgia",
    "matrix", "helix", "phoenix", "prefix", "suffix", "magician", "magical", "smartness",
    "verify", "clarify", "simplify", "notify", "amplify", "identify", "modify", "unify",
}
_CLEAN_ENGLISH_PREFIX_ROOTS: tuple[str, ...] = (
    "autonom", "automob", "automat", "metaphor", "metadata", "metabol", "metamorph",
    "supernov", "superi", "supervis", "hyperbol", "neuralg", "magician",
)


def _has_ai_product_cliche(name: str, clean: str) -> bool:
    if clean in _CLEAN_ENGLISH_SUFFIX_EXCEPTIONS or any(clean.startswith(r) for r in _CLEAN_ENGLISH_PREFIX_ROOTS):
        return False
    stripped = name.strip()
    nl = stripped.lower()
    is_all_caps_word = stripped.isupper() and stripped.isalpha()
    # Prefix check: hyphenated ("AI-Writer"), CamelCase ("SmartDesk"), or lowercase compound ("smartdesk", "autosync")
    for p in AI_PRODUCT_PREFIXES:
        p_clean = p.rstrip("-")
        if p.endswith("-") and nl.startswith(p):
            return True
        if nl.startswith(p_clean) and len(nl) > len(p_clean) + 1:
            rest = stripped[len(p_clean):]
            if rest.startswith(("-", " ", "_")):
                return True
            if not is_all_caps_word and (rest[0].isupper() or stripped.islower()):
                return True
    # Suffix check: ("CodePilot", "DocBot", "WriterAI", "writerai", "Mail-AI")
    for s in AI_PRODUCT_SUFFIXES:
        if nl.endswith(s) and len(nl) > len(s) + 1:
            head = stripped[:-len(s)]
            if s != "ai":
                return True
            if head.endswith(("-", " ", "_")) or stripped.endswith("AI") or (stripped.islower() and len(clean) >= 6):
                return True
    return False


def _parse_strict_bool(v: Any) -> bool:
    if isinstance(v, bool):
        return v
    if isinstance(v, float):
        return (not math.isnan(v)) and v != 0.0
    if isinstance(v, int):
        return v != 0
    if isinstance(v, str):
        return v.strip().lower() in ("true", "1", "yes", "y", "present")
    return False


def lint_names(
    candidates_path: Path,
    check_live: bool = False,
    oss: bool = False,
    pharma: bool = False,
) -> dict[str, Any]:
    raw = json.loads(candidates_path.read_text(encoding="utf-8"))
    candidates = raw if isinstance(raw, list) else raw.get("candidates", [])
    rivals = [] if isinstance(raw, list) else [str(r) for r in raw.get("competitors", raw.get("rivals", []))]
    category = "" if isinstance(raw, list) else str(raw.get("category", "")).lower()

    issues: list[dict[str, Any]] = []
    audited: list[dict[str, Any]] = []

    # WIPO Nice 13th Edition shift reminder
    nice_notes = [msg for kw, msg in WIPO_NICE_13_SHIFTS.items() if kw in category]

    for item in candidates:
        name = item.get("name", "") if isinstance(item, dict) else str(item)
        nl = name.lower().strip()
        clean = re.sub(r"[^a-z0-9]", "", nl)
        norm_uni = re.sub(r"[\W_]+", "", nl, flags=re.UNICODE)
        c_issues: list[dict[str, Any]] = []

        if not nl:
            continue
        if clean in AI_SLOP_NAMES:
            c_issues.append({"severity": "high", "code": "NAM_AI_SLOP_CLICHE", "file": name, "message": f"'{name}' is a high-frequency synthetic AI-slop brand name."})
        if clean not in _CLEAN_ENGLISH_SUFFIX_EXCEPTIONS and any(nl.endswith(suf.lstrip("-")) and len(clean) >= 5 for suf in AI_SLOP_SUFFIXES):
            c_issues.append({"severity": "medium", "code": "NAM_SLOP_SUFFIX", "file": name, "message": f"'{name}' uses a heavily saturated startup suffix (-ly/-ify/-ora/-ix/-io/-hub/-labs/-works)."})
        if _has_ai_product_cliche(name, clean):
            c_issues.append({"severity": "medium", "code": "NAM_AI_PRODUCT_CLICHE", "file": name, "message": f"'{name}' uses an AI/tech naming cliché prefix or suffix (AI-/Smart-/Neural-/-pilot/-bot)."})

        # Filler compound check (e.g., SmartHub, CloudGuard)
        for p1 in FILLER_COMPOUND_FIRST:
            if clean.startswith(p1) and clean[len(p1):] in FILLER_COMPOUND_SECOND:
                c_issues.append({"severity": "high", "code": "NAM_FILLER_COMPOUND", "file": name, "message": f"'{name}' is a generic filler+noun compound ({p1}+{clean[len(p1):]}) with weak trademark/memorability moat."})
                break

        # Beebe & Fromer lexical depletion check
        if clean in CONGESTED_ENGLISH_WORDS:
            c_issues.append({"severity": "medium", "code": "NAM_CONGESTED_WORD", "file": name, "message": f"'{name}' is in the high-depletion English brand vocabulary (81.3% top-1k words registered; high §2(d) refusal & SERP homonym tax)."})
        if clean in CONGESTED_SURNAMES:
            c_issues.append({"severity": "high", "code": "NAM_CONGESTED_SURNAME", "file": name, "message": f"'{name}' is a congested surname (99.8% of top-10k US surnames face trademark congestion)."})

        # Non-ASCII diacritic warning
        if not name.isascii():
            c_issues.append({"severity": "medium", "code": "NAM_NON_ASCII", "file": name, "message": f"'{name}' contains non-ASCII characters — confirm clean ASCII domain/handle fallback."})

        # Open-source CLI shadowing check
        if oss and clean in COMMON_CLI_COMMANDS:
            c_issues.append({"severity": "blocker", "code": "NAM_CLI_SHADOW", "file": name, "message": f"'{name}' shadows a standard CLI command ({clean}) — unacceptable for an OSS/CLI tool."})

        # Rival lookalike & phonetic collision screening (Unicode-aware whenever either side has non-ASCII)
        pk = phonetic_key(clean)
        for rival in rivals:
            r_clean = re.sub(r"[^a-z0-9]", "", rival.lower())
            r_uni = re.sub(r"[\W_]+", "", rival.lower(), flags=re.UNICODE)
            has_non_ascii = (clean != norm_uni) or (r_clean != r_uni)
            cmp_a, cmp_b = (norm_uni, r_uni) if has_non_ascii else (clean, r_clean)
            if not cmp_a or not cmp_b:
                continue
            lev = normalized_levenshtein(cmp_a, cmp_b)
            tri = trigram_similarity(cmp_a, cmp_b)
            r_pk = phonetic_key(r_clean) if r_clean else ""
            if lev >= 0.70:
                c_issues.append({"severity": "blocker", "code": "NAM_LEVENSHTEIN_COLLISION", "file": name, "message": f"'{name}' has high Levenshtein similarity ({lev:.2f} >= 0.70) to rival '{rival}'."})
            elif lev >= 0.50:
                c_issues.append({"severity": "high", "code": "NAM_LEVENSHTEIN_WARN", "file": name, "message": f"'{name}' has moderate Levenshtein similarity ({lev:.2f} >= 0.50) to rival '{rival}'."})
            tri_fail = 0.11 if pharma else 0.20
            if tri > tri_fail:
                c_issues.append({"severity": "high", "code": "NAM_TRIGRAM_LOOKALIKE", "file": name, "message": f"'{name}' exceeds letter-trigram lookalike threshold ({tri:.2f} > {tri_fail}) against '{rival}'."})
            if pk and r_pk and pk == r_pk and clean != r_clean:
                c_issues.append({"severity": "blocker", "code": "NAM_PHONETIC_COLLISION", "file": name, "message": f"'{name}' shares phonetic key '{pk}' with rival '{rival}'."})

        live = check_live_namespace(name) if check_live else None
        issues.extend(c_issues)
        audited.append({"name": name, "phonetic_key": pk, "issues": len(c_issues), "live": live})

    sev = {"blocker": 0, "high": 0, "medium": 0, "low": 0, "info": 0}
    for it in issues:
        sev[it["severity"]] = sev.get(it["severity"], 0) + 1
    return {
        "source": str(candidates_path),
        "candidates_checked": len(audited),
        "wipo_nice_13_notes": nice_notes,
        "summary": sev,
        "candidates": audited,
        "issues": issues,
    }


# ---------------------------------------------------------------------------
# 3. DBA Colorimetric (CIEDE2000 Delta E00 + WCAG 2.2 AA) & PBCM Portfolio Cohesion
# ---------------------------------------------------------------------------

def _hex_to_rgb(h: str) -> tuple[float, float, float]:
    s = h.strip().lstrip("#")
    if len(s) == 3:
        s = "".join(c * 2 for c in s)
    if len(s) != 6:
        raise ValueError(f"Invalid hex color: {h}")
    return (int(s[0:2], 16) / 255.0, int(s[2:4], 16) / 255.0, int(s[4:6], 16) / 255.0)


def _srgb_to_linear(c: float) -> float:
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def wcag_contrast(hex1: str, hex2: str) -> float:
    def _lum(h: str) -> float:
        r, g, b = (_srgb_to_linear(v) for v in _hex_to_rgb(h))
        return 0.2126 * r + 0.7152 * g + 0.0722 * b
    l1, l2 = _lum(hex1), _lum(hex2)
    hi, lo = max(l1, l2), min(l1, l2)
    return (hi + 0.05) / (lo + 0.05)


def _rgb_to_lab(hex_color: str) -> tuple[float, float, float]:
    r, g, b = (_srgb_to_linear(v) for v in _hex_to_rgb(hex_color))
    # sRGB D65 -> XYZ
    x = (0.4124564 * r + 0.3575761 * g + 0.1804375 * b) / 0.95047
    y = (0.2126729 * r + 0.7151522 * g + 0.0721750 * b) / 1.00000
    z = (0.0193339 * r + 0.1191920 * g + 0.9503041 * b) / 1.08883
    def _f(t: float) -> float:
        return t ** (1 / 3) if t > 0.008856 else (7.787 * t) + (16 / 116)
    fx, fy, fz = _f(x), _f(y), _f(z)
    return (116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz))


def ciede2000(hex1: str, hex2: str) -> float:
    """Exact CIEDE2000 Delta E00 color distance in pure Python."""
    L1, a1, b1 = _rgb_to_lab(hex1)
    L2, a2, b2 = _rgb_to_lab(hex2)
    C1 = math.hypot(a1, b1)
    C2 = math.hypot(a2, b2)
    Cbar = (C1 + C2) / 2.0
    G = 0.5 * (1.0 - math.sqrt((Cbar ** 7) / (Cbar ** 7 + 25.0 ** 7)))
    a1p, a2p = (1.0 + G) * a1, (1.0 + G) * a2
    C1p, C2p = math.hypot(a1p, b1), math.hypot(a2p, b2)
    def _hp(b: float, ap: float) -> float:
        return 0.0 if (b == 0 and ap == 0) else (math.degrees(math.atan2(b, ap)) % 360.0)
    h1p, h2p = _hp(b1, a1p), _hp(b2, a2p)
    dLp = L2 - L1
    dCp = C2p - C1p
    if C1p * C2p == 0:
        dhp = 0.0
    elif abs(h2p - h1p) <= 180.0:
        dhp = h2p - h1p
    elif h2p - h1p > 180.0:
        dhp = (h2p - h1p) - 360.0
    else:
        dhp = (h2p - h1p) + 360.0
    dHp = 2.0 * math.sqrt(C1p * C2p) * math.sin(math.radians(dhp / 2.0))
    Lbarp = (L1 + L2) / 2.0
    Cbarp = (C1p + C2p) / 2.0
    if C1p * C2p == 0:
        hbarp = h1p + h2p
    elif abs(h1p - h2p) <= 180.0:
        hbarp = (h1p + h2p) / 2.0
    elif h1p + h2p < 360.0:
        hbarp = (h1p + h2p + 360.0) / 2.0
    else:
        hbarp = (h1p + h2p - 360.0) / 2.0
    T = (
        1.0
        - 0.17 * math.cos(math.radians(hbarp - 30.0))
        + 0.24 * math.cos(math.radians(2.0 * hbarp))
        + 0.32 * math.cos(math.radians(3.0 * hbarp + 6.0))
        - 0.20 * math.cos(math.radians(4.0 * hbarp - 63.0))
    )
    dtheta = 30.0 * math.exp(-(((hbarp - 275.0) / 25.0) ** 2))
    RC = 2.0 * math.sqrt((Cbarp ** 7) / (Cbarp ** 7 + 25.0 ** 7))
    SL = 1.0 + (0.015 * ((Lbarp - 50.0) ** 2)) / math.sqrt(20.0 + ((Lbarp - 50.0) ** 2))
    SC = 1.0 + 0.045 * Cbarp
    SH = 1.0 + 0.015 * Cbarp * T
    RT = -math.sin(math.radians(2.0 * dtheta)) * RC
    return math.sqrt((dLp / SL) ** 2 + (dCp / SC) ** 2 + (dHp / SH) ** 2 + RT * (dCp / SC) * (dHp / SH))


def audit_dba_visuals(spec_path: Path) -> dict[str, Any]:
    """Audit DBA colorimetric drift, rival Delta E00 collision, WCAG AA contrast, and PBCM portfolio cohesion."""
    data = json.loads(spec_path.read_text(encoding="utf-8"))
    issues: list[dict[str, Any]] = []

    brand_hex = str(data.get("primary_hex") or "")
    rendered_hex = str(data.get("rendered_hex") or "")
    if brand_hex and rendered_hex:
        de = ciede2000(brand_hex, rendered_hex)
        if de > 5.0:
            issues.append({"severity": "blocker", "code": "VIS_COLOR_DRIFT", "file": str(spec_path), "message": f"Rendered color {rendered_hex} drifts Delta E00={de:.2f} (>5.0) from brand spec {brand_hex}."})
        elif de >= 2.0:
            issues.append({"severity": "medium", "code": "VIS_COLOR_DRIFT_WARN", "file": str(spec_path), "message": f"Rendered color {rendered_hex} drifts Delta E00={de:.2f} (2.0-5.0) from spec {brand_hex}."})

    for r in data.get("competitor_colors", []):
        rname = str(r.get("name", "rival"))
        rhex = str(r.get("hex", ""))
        if brand_hex and rhex:
            de = ciede2000(brand_hex, rhex)
            if de < 5.0:
                issues.append({"severity": "high", "code": "VIS_COLOR_COLLISION", "file": rname, "message": f"Brand color {brand_hex} collides with rival '{rname}' ({rhex}, Delta E00={de:.2f} < 5.0) — AVOID_SOLO_USE."})
            elif de < 10.0:
                issues.append({"severity": "medium", "code": "VIS_COLOR_NEAR_COLLISION", "file": rname, "message": f"Brand color {brand_hex} is close to rival '{rname}' ({rhex}, Delta E00={de:.2f} < 10.0)."})

    for pair in data.get("contrast_pairs", []):
        fg, bg = str(pair.get("fg", "")), str(pair.get("bg", ""))
        min_ratio = float(pair.get("min_ratio", 4.5))
        if fg and bg:
            cr = wcag_contrast(fg, bg)
            if cr < min_ratio:
                issues.append({"severity": "blocker", "code": "VIS_WCAG_CONTRAST", "file": f"{fg}/{bg}", "message": f"Contrast ratio {cr:.2f}:1 fails WCAG AA floor {min_ratio}:1."})

    # PBCM Portfolio Cohesion (Ward et al. 2024-2026: >=80% PASS, 65-79% WARN, <65% FAIL)
    pbcm_pct = None
    skus = data.get("portfolio_skus", [])
    if skus:
        total_cells = 0
        present_cells = 0
        for sku in skus:
            raw_flags = sku.get("elements", []) if isinstance(sku, dict) else []
            vals = list(raw_flags.values()) if isinstance(raw_flags, dict) else list(raw_flags)
            total_cells += len(vals)
            present_cells += sum(1 for v in vals if _parse_strict_bool(v))
        if total_cells > 0:
            pbcm_pct = round(present_cells / total_cells * 100.0, 1)
            if pbcm_pct < 65.0:
                issues.append({"severity": "high", "code": "VIS_PBCM_LOW", "file": str(spec_path), "message": f"Portfolio visual cohesion (PBCM) is {pbcm_pct}% (<65% category floor — portfolio fragmentation risk)."})
            elif pbcm_pct < 80.0:
                issues.append({"severity": "medium", "code": "VIS_PBCM_WARN", "file": str(spec_path), "message": f"Portfolio visual cohesion (PBCM) is {pbcm_pct}% (65-79% watch band; target >=80%)."})

    sev = {"blocker": 0, "high": 0, "medium": 0, "low": 0, "info": 0}
    for it in issues:
        sev[it["severity"]] = sev.get(it["severity"], 0) + 1
    return {"source": str(spec_path), "pbcm_pct": pbcm_pct, "summary": sev, "issues": issues}
