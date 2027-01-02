"""Zero-dependency anti-convergence design index query engine + icon concept lookup.

Features:
- Negative-exclusion stripping ("without kanban", "no serif, no neon", preserving "no-code")
- Calibrated BM25 with explicit MATCH / PARTIAL / NO_MATCH abstention
- Hard feasibility filter (surface mode, tnum/aperture for operate/dataviz, CVD safety for dataviz)
- Inverse-commonness + privacy-safe 0700 user-dir history ring buffer + Seeded Gumbel-Top-k
- Copy-paste :root / .dark OKLCH CSS tokens, semantic status tokens, metric-adjusted @font-face
  fallback overrides (with Android Roboto), verified Google Fonts URLs, and icon concept lookup
"""

from __future__ import annotations

import hashlib
import json
import math
import os
import re
import tempfile
from collections import Counter
from pathlib import Path
from typing import Any

from _color_math import parse_css_color, wcag_contrast_rgba

DATA_DIR = Path(__file__).resolve().parent.parent / "data"

NEG_TRIGGERS = {"without", "no", "not", "avoid", "exclude", "skip", "ban", "never"}
NEG_CONNECTORS = {"and", "or", "a", "an", "any"}
NEG_STOP_NOUNS = {
    "dashboard", "app", "application", "page", "site", "website", "workspace", "portal",
    "tool", "landing", "editorial", "blog", "docs", "store", "checkout", "settings",
    "analytics", "platform", "interface", "ui", "ux", "screen", "view", "panel", "launch",
}
PRESERVE_NEG_RE = re.compile(r"\b(?:no-code|not\s+only|not\s+just)\b", re.I)
TOKEN_RE = re.compile(r"[a-z0-9]+")

FONT_CLASS_SYNONYMS = {
    "old": "serif oldstyle editorial book",
    "trans": "serif transitional editorial",
    "did": "serif didone display luxury",
    "slab": "serif slab editorial",
    "mono": "mono monospace code technical",
    "ngrot": "sans sans-serif grotesk neo-grotesk",
    "geom": "sans sans-serif geometric",
    "hum": "sans sans-serif humanist",
    "disp": "display sans expressive",
}

MAPPED_ICON_FAMILIES = {"lucide", "phosphor", "tabler", "heroicons"}
UNMAPPED_ICON_CUES = {"hugeicons", "radix", "material", "iconoir", "remix"}
MONO_BRIEF_CUES = {
    "code", "coding", "dev", "developer", "devtools", "cli", "terminal", "api", "sdk",
    "data", "analytics", "telemetry", "metrics", "dashboard", "finance", "fintech",
    "billing", "invoice", "ledger", "table", "grid", "trading", "docs", "documentation",
}
NON_LATIN_SCRIPT_CUES = {
    "arabic": {"arabic", "rtl", "persian", "farsi", "urdu"},
    "japanese": {"japanese", "jp", "cjk", "kanji", "kana"},
}


def _hue_color_words(pal: dict[str, Any]) -> str:
    """Derive searchable/excludable color-family words from palette hue & chroma."""
    accent = (pal.get("light") or {}).get("accent", "")
    m = re.match(r"oklch\(\s*[0-9.]+\s+([0-9.]+)", accent)
    if m and float(m.group(1)) < 0.03:
        return "neutral monochrome gray grey charcoal black white"
    h = float(pal.get("hue", 0)) % 360.0
    if h < 15 or h >= 345:
        return "red crimson rose burgundy"
    if h < 45:
        return "red orange coral terracotta vermilion rust"
    if h < 75:
        return "orange amber copper brown gold bronze"
    if h < 110:
        return "yellow gold ochre chartreuse citron brass"
    if h < 165:
        return "green emerald forest sage olive moss jade"
    if h < 205:
        return "teal cyan turquoise spruce green blue"
    if h < 255:
        return "blue cobalt cerulean navy sapphire harbor"
    if h < 280:
        return "blue indigo ultramarine purple violet"
    if h < 325:
        return "purple violet lavender magenta"
    return "pink magenta rose plum purple"


def _generic_font_family(cls: str) -> str:
    if cls in ("old", "trans", "did", "slab"):
        return "serif"
    if cls == "mono":
        return "monospace"
    return "sans-serif"


def _load_jsonl(name: str) -> list[dict[str, Any]]:
    path = DATA_DIR / name
    rows: list[dict[str, Any]] = []
    for line in path.read_text("utf-8").splitlines():
        line = line.strip()
        if line:
            rows.append(json.loads(line))
    return rows


def parse_brief(brief: str, extra_excludes: list[str] | None = None) -> tuple[list[str], set[str]]:
    """Linear O(N) negation parser: strips excluded terms (incl. comma-separated lists) while preserving positive nouns & 'no-code'."""
    placeholders: list[str] = []

    def _stash(m: re.Match[str]) -> str:
        placeholders.append(m.group(0).lower())
        return f" __keep{len(placeholders) - 1}__ "

    cleaned = PRESERVE_NEG_RE.sub(_stash, brief.lower())
    excluded: set[str] = {t.lower() for t in (extra_excludes or []) for t in TOKEN_RE.findall(t) if len(t) >= 2}
    pos_tokens: list[str] = []

    tokens = re.findall(r"__keep\d+__|[a-z0-9]+|[.,;!?]", cleaned)
    neg_remaining = 0
    in_neg_clause = False
    for idx, tok in enumerate(tokens):
        if tok in ".;!?":
            neg_remaining = 0
            in_neg_clause = False
            continue
        if tok == ",":
            # Continue negation across commas ONLY within the same sentence when part of an "or"/"nor" list
            # ("no serif, neon, or glassmorphism") or immediately followed by another negation trigger
            lookahead: list[str] = []
            for lt in tokens[idx + 1 : idx + 6]:
                if lt in ".;!?":
                    break
                lookahead.append(lt)
            has_or_list = any(t in ("or", "nor") for t in lookahead)
            if in_neg_clause and (has_or_list or (lookahead and lookahead[0] in NEG_TRIGGERS)):
                neg_remaining = max(neg_remaining, 2)
            else:
                neg_remaining = 0
                in_neg_clause = False
            continue
        if tok.startswith("__keep"):
            neg_remaining = 0
            in_neg_clause = False
            pidx = int(tok[6:-2])
            pos_tokens.extend(t for t in TOKEN_RE.findall(placeholders[pidx]) if len(t) >= 2)
            continue
        if tok in NEG_TRIGGERS:
            neg_remaining = 2
            in_neg_clause = True
            continue
        if neg_remaining > 0:
            if tok in NEG_CONNECTORS:
                neg_remaining = max(neg_remaining, 1)
                continue
            if tok in NEG_STOP_NOUNS:
                neg_remaining = 0
                in_neg_clause = False
                pos_tokens.append(tok)
                continue
            if len(tok) >= 2:
                excluded.add(tok)
                neg_remaining -= 1
            continue
        if len(tok) >= 2 and tok not in NEG_CONNECTORS:
            pos_tokens.append(tok)

    pos_tokens = [t for t in pos_tokens if t not in excluded]
    return pos_tokens, excluded


def _bm25_scores(docs: list[str], query_tokens: list[str], k1: float = 1.5, b: float = 0.75) -> list[float]:
    if not docs or not query_tokens:
        return [0.0] * len(docs)
    tokenized = [TOKEN_RE.findall(d.lower()) for d in docs]
    avgdl = sum(len(t) for t in tokenized) / max(1, len(tokenized))
    df: Counter[str] = Counter()
    for toks in tokenized:
        for t in set(toks):
            df[t] += 1
    n = len(docs)
    scores: list[float] = []
    for toks in tokenized:
        tf = Counter(toks)
        dl = len(toks)
        sc = 0.0
        for q in query_tokens:
            if q not in tf:
                continue
            idf = math.log((n - df[q] + 0.5) / (df[q] + 0.5) + 1.0)
            num = tf[q] * (k1 + 1.0)
            den = tf[q] + k1 * (1.0 - b + b * dl / max(1.0, avgdl))
            sc += idf * (num / den)
        scores.append(sc)
    return scores


def _seeded_gumbel(seed: int, key: str) -> float:
    h = hashlib.sha256(f"{seed}:{key}".encode("utf-8")).digest()
    u = (int.from_bytes(h[:8], "big") + 1) / (2 ** 64 + 2)
    return -math.log(-math.log(u))


def _history_path() -> Path | None:
    base_env = os.environ.get("XDG_STATE_HOME") or os.environ.get("XDG_CACHE_HOME")
    base = Path(base_env) if base_env else (Path.home() / ".cache")
    hdir = base / "frontend-receipts"
    try:
        hdir.mkdir(mode=0o700, parents=True, exist_ok=True)
        if hdir.is_symlink():
            return None
        return hdir / "history.json"
    except OSError:
        return None


HIST_KEYS = ("palettes", "fonts", "body_fonts", "mono_fonts", "layouts", "surfaces", "motions", "icons")


def _load_history(stateless: bool) -> dict[str, list[str]]:
    empty: dict[str, list[str]] = {k: [] for k in HIST_KEYS}
    if stateless:
        return empty
    p = _history_path()
    if p is None or p.is_symlink():
        return empty
    try:
        data = json.loads(p.read_text("utf-8"))
        if isinstance(data, dict):
            return {
                key: [str(x) for x in data[key]][-10:] if isinstance(data.get(key), list) else []
                for key in HIST_KEYS
            }
    except (OSError, ValueError, TypeError):
        pass
    return empty


def _save_history(hist: dict[str, list[str]], stateless: bool) -> None:
    if stateless:
        return
    p = _history_path()
    if p is None or p.is_symlink():
        return
    payload = json.dumps({k: v[-10:] for k, v in hist.items()}, separators=(",", ":"))
    tmp_path: str | None = None
    try:
        with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=str(p.parent), prefix=".hist-", suffix=".tmp", delete=False) as tf:
            tmp_path = tf.name
            tf.write(payload)
        os.chmod(tmp_path, 0o600)
        os.replace(tmp_path, p)
    except OSError:
        if tmp_path:
            try:
                os.unlink(tmp_path)
            except OSError:
                pass


def _recency_penalty(item_id: str, recent_ids: list[str], gamma: float = 0.25) -> float:
    pen = 0.0
    for age, rid in enumerate(reversed(recent_ids), 1):
        if rid == item_id:
            pen += math.exp(-gamma * (age - 1))
    return min(1.5, pen)


def _rank_candidates(
    rows: list[dict[str, Any]],
    doc_fn,
    query_tokens: list[str],
    excluded: set[str],
    recent_ids: list[str],
    seed: int,
    k: int = 3,
    diversity_key=None,
) -> tuple[list[dict[str, Any]], float]:
    eligible = [r for r in rows if not (excluded & set(TOKEN_RE.findall(doc_fn(r).lower())))]
    if not eligible:
        eligible = rows

    raw_bm25 = _bm25_scores([doc_fn(r) for r in eligible], query_tokens)
    max_b = max(raw_bm25) if raw_bm25 else 0.0

    scored: list[tuple[float, dict[str, Any]]] = []
    for row, b_sc in zip(eligible, raw_bm25):
        fit = (b_sc / max_b) if max_b > 0 else 0.5
        pop = float(row.get("pop", 0.5))
        utility = 0.78 * fit + 0.22 * (1.0 - pop)
        rec = _recency_penalty(row["id"], recent_ids)
        score = 0.65 * utility - 0.28 * rec + 0.055 * _seeded_gumbel(seed, row["id"])
        scored.append((score, row))

    scored.sort(key=lambda x: x[0], reverse=True)

    picked: list[dict[str, Any]] = []
    used_buckets: set[Any] = set()
    for _, row in scored:
        bkt = diversity_key(row) if diversity_key else row["id"]
        if bkt in used_buckets and len(picked) < k:
            continue
        picked.append(row)
        used_buckets.add(bkt)
        if len(picked) == k:
            break
    for _, row in scored:
        if len(picked) >= k:
            break
        if row not in picked:
            picked.append(row)
    return picked, max_b


def _font_doc(r: dict[str, Any]) -> str:
    return f"{r['id']} {r['family']} {r['cls']} {FONT_CLASS_SYNONYMS.get(r['cls'], '')} {r['tags']}"


def _pair_fonts(
    fonts: list[dict[str, Any]],
    surface: str,
    query_tokens: list[str],
    excluded: set[str],
    recent_disp: list[str],
    recent_body: list[str],
    recent_mono: list[str],
    seed: int,
    k: int = 3,
) -> list[dict[str, Any]]:
    qset = set(query_tokens)
    want_serif = bool(qset & {"serif", "slab", "editorial", "magazine", "book", "literary", "monograph"})

    # Script-aware locking for non-Latin briefs (Arabic/RTL, Japanese/CJK)
    script_match: str | None = None
    for script_name, cues in NON_LATIN_SCRIPT_CUES.items():
        if qset & cues:
            script_match = script_name
            break

    if script_match:
        script_fonts = [f for f in fonts if script_match in f["tags"].lower().split()]
        if script_fonts:
            body_pool = [f for f in script_fonts if "b" in f["roles"]] or script_fonts
            disp_pool = [f for f in script_fonts if "d" in f["roles"]] or body_pool
        else:
            body_pool = [f for f in fonts if "b" in f["roles"]]
            disp_pool = [f for f in fonts if "d" in f["roles"]]
    else:
        body_pool = [
            f for f in fonts
            if "b" in f["roles"]
            and (surface in f["modes"] or surface == "experience")
            and (surface not in ("operate", "dataviz") or (f["tnum"] and f["ap"] >= 2))
            and (surface not in ("operate", "dataviz") or want_serif or f["cls"] in ("ngrot", "geom", "hum"))
        ] or [f for f in fonts if "b" in f["roles"]]

        disp_pool = [
            f for f in fonts
            if "d" in f["roles"] and (surface in f["modes"] or surface == "persuade")
        ] or [f for f in fonts if "d" in f["roles"]]

    mono_pool = [f for f in fonts if "m" in f["roles"]]

    disp_picks, _ = _rank_candidates(
        disp_pool, _font_doc, query_tokens, excluded, recent_disp, seed + 11, k=k, diversity_key=lambda r: r["cls"],
    )
    body_picks, _ = _rank_candidates(
        body_pool, _font_doc, query_tokens, excluded, recent_body, seed + 23, k=max(k + 6, 10), diversity_key=lambda r: r["id"],
    )
    mono_picks, _ = _rank_candidates(
        mono_pool, _font_doc, query_tokens, excluded, recent_mono, seed + 37, k=k, diversity_key=lambda r: r["id"],
    )

    pairings: list[dict[str, Any]] = []
    used_bodies: set[str] = set()
    for idx in range(min(k, len(disp_picks), len(body_picks))):
        d = disp_picks[idx]

        def _good_body(cand: dict[str, Any]) -> bool:
            if cand["id"] == d["id"]:
                return True
            if cand["cls"] == d["cls"] and (d.get("fam") is None or d.get("fam") != cand.get("fam")):
                return False
            return abs(float(d.get("xh", 0.52)) - float(cand.get("xh", 0.52))) <= 0.05

        b = next((cand for cand in body_picks if cand["id"] not in used_bodies and _good_body(cand)), None)
        if b is None:
            b = next((cand for cand in body_picks if _good_body(cand)), body_picks[idx])
        used_bodies.add(b["id"])
        m = mono_picks[idx % len(mono_picks)]
        pairings.append({"display": d, "body": b, "mono": m})
    return pairings


def _fallback_face_css(font: dict[str, Any]) -> tuple[str, str]:
    fb = font["fallback"]
    fb_name = f"{font['family']} Fallback"
    generic = _generic_font_family(font["cls"])
    tags = set(font.get("tags", "").lower().split())
    is_non_latin = bool(tags & {"arabic", "japanese", "cjk", "persian", "urdu"})
    locals_list = [f"local('{fb['local']}')"]
    if generic == "sans-serif" and not is_non_latin and fb["local"].lower() != "roboto":
        locals_list.append("local('Roboto')")
    block = (
        f"@font-face {{ font-family: '{fb_name}'; src: {', '.join(locals_list)}; "
        f"size-adjust: {fb['size_adjust']}%; ascent-override: {fb['ascent']}%; descent-override: {fb['descent']}%; }}"
    )
    stack = f"'{font['family']}', '{fb_name}', '{fb['local']}', {generic}"
    return block, stack


def _compute_border_control(theme_tokens: dict[str, str], dark: bool) -> str:
    """Derive a WCAG 1.4.11 (>=3:1) interactive control border matching the palette's neutral hue."""
    if theme_tokens.get("bctrl"):
        return theme_tokens["bctrl"]
    m = re.match(r"oklch\(\s*[0-9.]+\s+([0-9.]+)\s+([0-9.]+)\s*\)", theme_tokens.get("border", ""))
    c = min(0.015, (float(m.group(1)) if m else 0.008) + 0.004)
    h = m.group(2) if m else "245"
    bg_c = parse_css_color(theme_tokens["bg"])
    sf_c = parse_css_color(theme_tokens["surface"])
    if not bg_c or not sf_c:
        return "oklch(0.60 0.012 245)" if dark else "oklch(0.54 0.012 245)"
    L = 0.52 if dark else 0.60
    step = 0.01 if dark else -0.01
    for _ in range(30):
        cand = f"oklch({L:.2f} {c:.3f} {h})"
        cc = parse_css_color(cand)
        if cc and wcag_contrast_rgba(cc, bg_c) >= 3.10 and wcag_contrast_rgba(cc, sf_c) >= 3.10:
            return cand
        L += step
    return f"oklch({L:.2f} {c:.3f} {h})"


def _format_css_root(
    pal: dict[str, Any],
    fonts: dict[str, Any],
    sm_surf: dict[str, Any],
    sm_mot: dict[str, Any],
    include_mono_font: bool = True,
) -> str:
    l, d = pal["light"], pal["dark"]
    df, bf, mf = fonts["display"], fonts["body"], fonts["mono"]
    rad = sm_surf["radius"]
    d_fb_rule, d_stack = _fallback_face_css(df)
    b_fb_rule, b_stack = _fallback_face_css(bf)
    fb_rules = [d_fb_rule] if df["id"] == bf["id"] else [d_fb_rule, b_fb_rule]
    mono_stack = f"'{mf['family']}', ui-monospace, monospace" if include_mono_font else "ui-monospace, SFMono-Regular, Menlo, monospace"
    l_bctrl = _compute_border_control(l, dark=False)
    d_bctrl = _compute_border_control(d, dark=True)
    return "\n".join([
        *fb_rules,
        ":root {",
        "  color-scheme: light dark;",
        f"  --bg: {l['bg']};",
        f"  --surface: {l['surface']};",
        f"  --surface-subtle: {l['subtle']};",
        f"  --border: {l['border']};",
        f"  --border-control: {l_bctrl};",
        f"  --ink: {l['ink']};",
        f"  --ink-muted: {l['muted']};",
        f"  --accent: {l['accent']};",
        f"  --on-accent: {l['on_accent']};",
        f"  --success: {l.get('success', 'oklch(0.46 0.12 152)')};",
        f"  --warning: {l.get('warning', 'oklch(0.49 0.11 68)')};",
        f"  --danger: {l.get('danger', 'oklch(0.49 0.18 25)')};",
        f"  --info: {l.get('info', 'oklch(0.47 0.12 245)')};",
        f"  --font-display: {d_stack};",
        f"  --font-body: {b_stack};",
        f"  --font-mono: {mono_stack};",
        f"  --radius-sm: {rad[0]}px; --radius-md: {rad[1]}px; --radius-lg: {rad[2]}px;",
        f"  --motion-micro: {sm_mot['micro_ms']}ms; --motion-enter: {sm_mot['enter_ms']}ms; --motion-exit: {sm_mot['exit_ms']}ms;",
        f"  --ease-enter: {sm_mot['ease_enter']}; --ease-morph: {sm_mot['ease_morph']};",
        "}",
        '.dark, [data-theme="dark"] {',
        f"  --bg: {d['bg']};",
        f"  --surface: {d['surface']};",
        f"  --surface-subtle: {d['subtle']};",
        f"  --border: {d['border']};",
        f"  --border-control: {d_bctrl};",
        f"  --surface-rim: {sm_surf['dark_rim']};",
        f"  --ink: {d['ink']};",
        f"  --ink-muted: {d['muted']};",
        f"  --accent: {d['accent']};",
        f"  --on-accent: {d['on_accent']};",
        f"  --success: {d.get('success', 'oklch(0.82 0.14 152)')};",
        f"  --warning: {d.get('warning', 'oklch(0.84 0.13 75)')};",
        f"  --danger: {d.get('danger', 'oklch(0.82 0.1 24)')};",
        f"  --info: {d.get('info', 'oklch(0.82 0.095 245)')};",
        "}",
    ])


def query_design(
    brief: str,
    surface: str = "operate",
    excludes: list[str] | None = None,
    seed: int = 1,
    stateless: bool = False,
) -> dict[str, Any]:
    surface = surface.lower()
    if surface not in ("operate", "persuade", "read", "dataviz", "experience"):
        surface = "operate"

    q_tokens, excluded = parse_brief(brief, excludes)
    hist = _load_history(stateless)

    palettes = [p for p in _load_jsonl("palettes.jsonl") if surface in p["modes"] or surface == "experience"]
    fonts = _load_jsonl("fonts.jsonl")
    layouts = [l for l in _load_jsonl("layouts.jsonl") if surface in l["modes"]]
    sm_all = _load_jsonl("surfaces-motion.jsonl")
    surfaces_pool = [s for s in sm_all if s["kind"] == "surface" and (surface in s["modes"] or surface == "experience")]
    motions_pool = [s for s in sm_all if s["kind"] == "motion" and (surface in s["modes"] or surface == "experience")]
    icons_all = _load_jsonl("icons.jsonl")
    explicit_unmapped_icon = bool(set(q_tokens) & UNMAPPED_ICON_CUES)
    icon_fams = [
        i for i in icons_all
        if i["kind"] == "family"
        and i["id"] != "simple-icons"
        and (surface in i["fit"] or surface == "experience")
        and (explicit_unmapped_icon or i["id"] in MAPPED_ICON_FAMILIES)
    ] or [i for i in icons_all if i["kind"] == "family" and i["id"] in MAPPED_ICON_FAMILIES]

    pal_picks, max_p = _rank_candidates(
        palettes,
        lambda r: f"{r['id']} {r['name']} {r['temp']} {r['tags']} {_hue_color_words(r)}",
        q_tokens, excluded, hist["palettes"], seed, k=3,
        diversity_key=lambda r: int(r["hue"] // 45),
    )
    lay_picks, max_l = _rank_candidates(
        layouts, lambda r: f"{r['id']} {r['name']} {r['arch']} {r['tags']}", q_tokens, excluded, hist["layouts"], seed + 5, k=3,
        diversity_key=lambda r: r["arch"],
    )
    font_pairs = _pair_fonts(fonts, surface, q_tokens, excluded, hist["fonts"], hist["body_fonts"], hist["mono_fonts"], seed, k=3)
    surf_picks, _ = _rank_candidates(surfaces_pool, lambda r: f"{r['id']} {r['name']} {r['mech']} {r['tags']}", q_tokens, excluded, hist["surfaces"], seed + 17, k=3, diversity_key=lambda r: r["mech"])
    mot_picks, _ = _rank_candidates(motions_pool, lambda r: f"{r['id']} {r['name']} {r['tags']}", q_tokens, excluded, hist["motions"], seed + 29, k=3, diversity_key=lambda r: r["id"])
    icon_picks, _ = _rank_candidates(icon_fams, lambda r: f"{r['id']} {r['quirks']}", q_tokens, excluded, hist["icons"], seed + 41, k=3, diversity_key=lambda r: r["id"])

    status = "MATCH" if (max_p > 0.4 or max_l > 0.4) else ("PARTIAL" if (max_p > 0 or max_l > 0) else "NO_MATCH_USING_MODE_DEFAULTS")
    include_mono = surface in ("operate", "dataviz") or bool(set(q_tokens) & MONO_BRIEF_CUES)

    slates: list[dict[str, Any]] = []
    for i in range(min(3, len(pal_picks), len(lay_picks), len(font_pairs))):
        pal = pal_picks[i]
        lay = lay_picks[i]
        fp = font_pairs[i]
        sf = surf_picks[i % len(surf_picks)]
        mt = mot_picks[i % len(mot_picks)]
        ic = icon_picks[i % len(icon_picks)]
        url_list = [fp["display"]["css_url"], fp["body"]["css_url"]]
        if include_mono:
            url_list.append(fp["mono"]["css_url"])
        urls = list(dict.fromkeys(url_list))
        slates.append({
            "rank": i + 1,
            "recommended": i == 0,
            "palette": {"id": pal["id"], "name": pal["name"], "hue": pal["hue"], "temp": pal["temp"]},
            "fonts": {
                "display": fp["display"]["family"],
                "body": fp["body"]["family"],
                "mono": fp["mono"]["family"] if include_mono else "system-ui-monospace",
                "googleFontsUrls": urls,
            },
            "layout": {"id": lay["id"], "name": lay["name"], "tracks": lay["tracks"], "c390": lay["c390"], "behavior": lay["behavior"]},
            "surface": {"id": sf["id"], "name": sf["name"], "mech": sf["mech"], "radius": sf["radius"], "shadowCap": sf["shadow_cap"], "darkRim": sf["dark_rim"], "nestMax": sf["nest_max"]},
            "motion": {"id": mt["id"], "name": mt["name"], "microMs": mt["micro_ms"], "enterMs": mt["enter_ms"], "exitMs": mt["exit_ms"], "easeEnter": mt["ease_enter"], "easeMorph": mt["ease_morph"], "spring": mt["spring"]},
            "iconFamily": {"id": ic["id"], "pkg": ic["pkg"], "grid": ic["grid"], "stroke": ic["stroke"], "quirks": ic["quirks"]},
            "cssTokens": _format_css_root(pal, fp, sf, mt, include_mono_font=include_mono),
        })

    dataviz_bundle = None
    if surface == "dataviz" or (set(q_tokens) & {"chart", "charts", "graph", "analytics", "dashboard", "kpi", "metrics", "data", "viz"}):
        dv_rows = _load_jsonl("dataviz.jsonl")
        tasks = [r for r in dv_rows if r["kind"] == "task"]
        task_picks, _ = _rank_candidates(tasks, lambda r: f"{r['id']} {r['name']} {r['tags']}", q_tokens, excluded, [], seed, k=3)
        cat8 = next(r for r in dv_rows if r["id"] == "oklch-cat8-cvd")
        ramps = [r for r in dv_rows if r.get("scale") in ("sequential", "diverging")]
        chrome = next(r for r in dv_rows if r["kind"] == "chrome")
        dataviz_bundle = {"tasks": task_picks, "categoricalCvd8": cat8, "ramps": ramps, "chrome": chrome}

    if slates:
        hist["palettes"].append(slates[0]["palette"]["id"])
        hist["fonts"].append(font_pairs[0]["display"]["id"])
        hist["body_fonts"].append(font_pairs[0]["body"]["id"])
        if include_mono:
            hist["mono_fonts"].append(font_pairs[0]["mono"]["id"])
        hist["layouts"].append(slates[0]["layout"]["id"])
        hist["surfaces"].append(slates[0]["surface"]["id"])
        hist["motions"].append(slates[0]["motion"]["id"])
        hist["icons"].append(slates[0]["iconFamily"]["id"])
        _save_history(hist, stateless)

    return {
        "status": status,
        "surface": surface,
        "queryTokens": q_tokens,
        "excludedTokens": sorted(excluded),
        "seed": seed,
        "slates": slates,
        "dataviz": dataviz_bundle,
    }


def query_icons(query: str, family: str | None = None, limit: int = 12) -> dict[str, Any]:
    """Query curated icon concepts and family grammars from data/icons.jsonl."""
    rows = _load_jsonl("icons.jsonl")
    fams = {r["id"]: r for r in rows if r["kind"] == "family"}
    concepts = [r for r in rows if r["kind"] == "concept"]
    q_tokens = [t for t in TOKEN_RE.findall(query.lower()) if len(t) >= 2]
    icon_keys = ("lucide", "phosphor", "tabler", "heroicons")
    docs = [
        f"{c['id']} {c.get('tags', '')} {' '.join(str(c.get(k) or '') for k in icon_keys)}"
        for c in concepts
    ]
    scores = _bm25_scores(docs, q_tokens) if q_tokens else [1.0] * len(concepts)
    ranked = sorted(zip(scores, concepts), key=lambda x: (-x[0], x[1]["id"]))
    matches = [c for sc, c in ranked if sc > 0][:limit]
    fam_info = fams.get(family) if family else None
    note = None
    if family and family not in MAPPED_ICON_FAMILIES:
        note = (
            f"Curated concept-to-symbol mappings cover {', '.join(sorted(MAPPED_ICON_FAMILIES))}; "
            f"showing reference names below alongside '{family}' family metadata."
        )
    return {"query": query, "family": fam_info, "note": note, "matches": matches}


def format_icons_md(res: dict[str, Any]) -> str:
    lines = [f"# Icon Concept Lookup (`{res['query']}`)"]
    if res["family"]:
        f = res["family"]
        lines.append(f"- **Family:** `{f['id']}` (`{f['pkg']}`, `{f['grid']}px` grid, `{f['stroke']}px` stroke — {f['quirks']})")
    if res.get("note"):
        lines.append(f"- **Note:** {res['note']}")
    if not res["matches"]:
        lines.append("- No matching icon concepts found.")
        return "\n".join(lines)
    icon_keys = ("lucide", "phosphor", "tabler", "heroicons")
    for c in res["matches"]:
        rtl = f" · **RTL={c['rtl']}**" if c.get("rtl") and c["rtl"] != "fixed" else ""
        names = ", ".join(f"{k}=`{c[k]}`" for k in icon_keys if c.get(k))
        lines.append(f"- `{c['id']}`{rtl}: {names}")
    return "\n".join(lines)


def format_query_md(res: dict[str, Any]) -> str:
    lines = [
        f"# Design Direction Shortlist (`surface={res['surface']}` · `status={res['status']}` · `seed={res['seed']}`)",
        f"- **Matched tokens:** {', '.join(res['queryTokens']) or '(mode defaults)'}"
        + (f" · **Excluded:** {', '.join(res['excludedTokens'])}" if res["excludedTokens"] else ""),
        "- **Rule:** Pick ONE slate below and copy its `:root` / `.dark` CSS tokens and verified Google Fonts URLs verbatim (do not revert to Inter/Space Grotesk/purple defaults).",
    ]
    for s in res["slates"]:
        tag = " **(RECOMMENDED DEFAULT)**" if s["recommended"] else ""
        lines.append(f"\n## Slate {s['rank']}: {s['palette']['name']} + {s['fonts']['display']} / {s['fonts']['body']}{tag}")
        lines.append(f"- **Layout:** `{s['layout']['id']}` (`{s['layout']['tracks']}`) — {s['layout']['behavior']} | **390px:** {s['layout']['c390']}")
        lines.append(f"- **Surface & Motion:** `{s['surface']['name']}` (`shadowCap={s['surface']['shadowCap']}`) · `{s['motion']['name']}` (`{s['motion']['enterMs']}ms/{s['motion']['exitMs']}ms`)")
        lines.append(f"- **Icons:** `{s['iconFamily']['pkg']}` (`{s['iconFamily']['grid']}px` grid, `{s['iconFamily']['stroke']}px` stroke — {s['iconFamily']['quirks']})")
        lines.append("- **Verified Font CSS2 URLs:** " + " | ".join(s["fonts"]["googleFontsUrls"]))
        lines.append("```css\n" + s["cssTokens"] + "\n```")
    if res.get("dataviz"):
        dv = res["dataviz"]
        lines.append("\n## Data-Viz Pack (CVD-Safe OKLCH-8)")
        if dv.get("tasks"):
            lines.append("- **Matched chart tasks:** " + "; ".join(f"`{t['name']}` → {t['default']}" for t in dv["tasks"]))
        lines.append(f"- **Light categorical (prefix-slice):** `{', '.join(dv['categoricalCvd8']['light'])}`")
        lines.append(f"- **Dark categorical (prefix-slice):** `{', '.join(dv['categoricalCvd8']['dark'])}`")
        if dv["categoricalCvd8"].get("shapes"):
            lines.append(f"- **Redundant shapes:** `{', '.join(dv['categoricalCvd8']['shapes'])}`")
        if dv["categoricalCvd8"].get("dashes"):
            lines.append(f"- **Redundant dashes:** `{', '.join(dv['categoricalCvd8']['dashes'])}`")
        if dv.get("ramps"):
            lines.append("- **Ramps:** " + "; ".join(f"`{r['id']}` ({r.get('scale', r['kind'])})" for r in dv["ramps"]))
        if dv["chrome"].get("delta"):
            dl = dv["chrome"]["delta"]
            lines.append(f"- **CVD-safe KPI deltas:** light `{dl['light']}` · dark `{dl['dark']}`")
        lines.append(f"- **A11y:** {dv['chrome']['a11y']}")
    return "\n".join(lines)
