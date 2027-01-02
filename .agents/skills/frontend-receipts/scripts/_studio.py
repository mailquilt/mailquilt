"""Zero-dependency offline self-contained HTML Review Studio generator.

Packs multi-state, multi-viewport, light/dark screenshots (and Before/After pairs)
as base64 data URIs inside a single file://-compatible HTML file with:
- Strict realpath containment + symlink/extension rejection (no local file exfil)
- Global unscoped runtime-error banner + per-capture automated DOM audit findings
- Accessible keyboard-operable <button> cards, 16px mobile selects, aligned pins
- Side-by-side Before/After lightbox + click-to-pin coordinate notes + Markdown export
"""

from __future__ import annotations

import base64
import hashlib
import html
import json
import os
import re
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

IMG_EXTS = {".png": "image/png", ".webp": "image/webp", ".jpg": "image/jpeg", ".jpeg": "image/jpeg"}


def _valid_image_bytes(ext: str, raw: bytes) -> bool:
    if len(raw) < 12:
        return False
    if ext == ".png":
        return raw.startswith(b"\x89PNG\r\n\x1a\n")
    if ext in (".jpg", ".jpeg"):
        return raw.startswith(b"\xff\xd8\xff")
    if ext == ".webp":
        return raw[:4] == b"RIFF" and raw[8:12] == b"WEBP"
    return False


def _safe_within(root: Path, candidate: Path) -> bool:
    try:
        if candidate.is_symlink():
            return False
        real_root = os.path.realpath(str(root))
        real_cand = os.path.realpath(str(candidate))
        return os.path.commonpath([real_root, real_cand]) == real_root
    except (OSError, ValueError):
        return False


def _data_uri(root: Path, path: Path) -> str:
    ext = path.suffix.lower()
    if ext not in IMG_EXTS:
        raise ValueError(f"Refusing non-image asset in studio: {path.name}")
    if not _safe_within(root, path):
        raise ValueError(f"Refusing screenshot outside base directory or symlink: {path}")
    raw = path.read_bytes()
    if not _valid_image_bytes(ext, raw):
        raise ValueError(f"Refusing empty or corrupt image file in studio: {path.name}")
    mime = IMG_EXTS[ext]
    b64 = base64.b64encode(raw).decode("ascii")
    return f"data:{mime};base64,{b64}"


def _parse_shot_meta(filename: str) -> dict[str, str]:
    stem = Path(filename).stem
    if "__" in stem:
        state, rest = stem.split("__", 1)
    else:
        state, rest = "default", stem
    m = re.match(r"^(?:(?P<prefix>.+?)-)?(?P<vp>\d+(?:x\d+)?)-(?P<theme>light|dark)$", rest, re.I)
    if m:
        if state == "default" and m.group("prefix"):
            state = m.group("prefix")
        return {"state": state, "viewport": m.group("vp"), "theme": m.group("theme").lower()}
    return {"state": state, "viewport": rest, "theme": "light"}


def _collect_images(directory: Path) -> tuple[Path, list[Path]]:
    screens = directory / "screens"
    base = screens if (screens.is_dir() and not screens.is_symlink()) else directory
    if not base.is_dir() or base.is_symlink():
        return directory, []
    imgs = sorted(
        p for p in base.iterdir()
        if p.is_file() and not p.is_symlink() and p.suffix.lower() in IMG_EXTS and _safe_within(base, p)
    )
    return base, imgs


def build_studio_payload(
    *,
    verify_dir: Path | None = None,
    shots_dir: Path | None = None,
    compare_dirs: tuple[Path, Path] | None = None,
    title: str | None = None,
) -> dict[str, Any]:
    now = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC")
    cards: list[dict[str, Any]] = []
    global_findings: list[dict[str, Any]] = []
    mode = "single"
    gate = "UNAUDITED"
    audited = False
    target = ""

    def _load_optional_verify(vdir: Path) -> dict[str, Any] | None:
        vp = vdir / "verify.json"
        if not vp.is_file() or not _safe_within(vdir, vp):
            return None
        try:
            data = json.loads(vp.read_text("utf-8"))
            return data if isinstance(data, dict) else None
        except (OSError, ValueError):
            return None

    if compare_dirs:
        mode = "compare"
        b_dir, a_dir = compare_dirs[0].resolve(), compare_dirs[1].resolve()
        b_base, b_imgs = _collect_images(b_dir)
        a_base, a_imgs = _collect_images(a_dir)
        b_map = {p.name: p for p in b_imgs}
        a_map = {p.name: p for p in a_imgs}
        all_names = sorted(set(b_map) | set(a_map))
        if not all_names:
            raise ValueError(f"No PNG/WebP screenshots found in {b_dir} or {a_dir}")
        b_vj = _load_optional_verify(b_dir)
        a_vj = _load_optional_verify(a_dir)
        a_findings = a_vj.get("findings", []) if a_vj else []
        a_cells = {
            (c.get("state", "default"), c.get("viewport", ""), c.get("theme", "")): c
            for c in (a_vj.get("cells", []) if a_vj else [])
        }
        a_screens_by_name = {
            Path(s.get("relFile") or s.get("file") or "").name: s
            for s in (a_vj.get("screens", []) if a_vj else [])
        }
        if b_vj and a_vj:
            audited = True
            gate = f"{b_vj.get('gate', 'UNKNOWN')} -> {a_vj.get('gate', 'UNKNOWN')}"
        elif a_vj:
            audited = True
            gate = str(a_vj.get("gate", "UNKNOWN"))
        elif b_vj:
            gate = f"{b_vj.get('gate', 'UNKNOWN')} -> UNAUDITED"
        matched_a_ids: set[int] = set()
        for idx, name in enumerate(all_names, 1):
            sc = a_screens_by_name.get(name)
            meta = {"state": sc.get("state", "default"), "viewport": sc.get("viewport", ""), "theme": sc.get("theme", "")} if sc else _parse_shot_meta(name)
            card_findings: list[dict[str, Any]] = []
            for f_idx, f in enumerate(a_findings):
                if f.get("state", "default") == meta["state"] and f.get("viewport") == meta["viewport"] and f.get("theme") == meta["theme"]:
                    card_findings.append(f)
                    matched_a_ids.add(f_idx)
            cell = a_cells.get((meta["state"], meta["viewport"], meta["theme"]), {})
            cards.append({
                "id": f"c{idx}",
                "name": name,
                "state": meta["state"],
                "viewport": meta["viewport"],
                "theme": meta["theme"],
                "beforeSrc": _data_uri(b_base, b_map[name]) if name in b_map else "",
                "afterSrc": _data_uri(a_base, a_map[name]) if name in a_map else "",
                "findings": card_findings,
                "verifiedInFrame": sc.get("verifiedInFrame") if sc else None,
                "cls": cell.get("cls"),
                "scrollWidth": cell.get("scrollWidth"),
                "audited": bool(a_vj),
            })
        for f_idx, f in enumerate(a_findings):
            if f_idx not in matched_a_ids:
                global_findings.append(f)
        target = f"{b_dir.name} vs {a_dir.name}"
    elif verify_dir:
        v_root = verify_dir.resolve()
        vj_path = v_root / "verify.json"
        if not vj_path.exists() or not _safe_within(v_root, vj_path):
            raise ValueError(f"Missing verify.json in {v_root}")
        vdata = json.loads(vj_path.read_text("utf-8"))
        gate = vdata.get("gate", "UNKNOWN")
        audited = True
        target = vdata.get("target", str(v_root))
        findings = vdata.get("findings", [])
        cells_by_key = {
            (c.get("state", "default"), c.get("viewport", ""), c.get("theme", "")): c
            for c in vdata.get("cells", [])
        }
        screens = vdata.get("screens", [])
        if not screens:
            raise ValueError(f"No screenshots listed in {vj_path}; re-run verify with --out <dir>")
        matched_finding_ids: set[int] = set()
        for idx, s in enumerate(screens, 1):
            rel_file = s.get("relFile")
            cand = (v_root / rel_file) if rel_file else Path(s.get("file", ""))
            if not cand.exists() or not _safe_within(v_root, cand) or cand.suffix.lower() not in IMG_EXTS:
                continue
            st = s.get("state", "default")
            vp = s.get("viewport", "")
            th = s.get("theme", "")
            cell = cells_by_key.get((st, vp, th), {})
            card_findings: list[dict[str, Any]] = []
            for f_idx, f in enumerate(findings):
                if f.get("state", "default") == st and f.get("viewport") == vp and f.get("theme") == th:
                    card_findings.append(f)
                    matched_finding_ids.add(f_idx)
            cards.append({
                "id": f"c{idx}",
                "name": cand.name,
                "state": st,
                "viewport": vp,
                "theme": th,
                "src": _data_uri(v_root, cand),
                "findings": card_findings,
                "verifiedInFrame": s.get("verifiedInFrame"),
                "cls": cell.get("cls"),
                "scrollWidth": cell.get("scrollWidth"),
                "sha256": s.get("sha256", ""),
                "audited": True,
            })
        for f_idx, f in enumerate(findings):
            if f_idx not in matched_finding_ids:
                global_findings.append(f)
        if not cards:
            raise ValueError(f"No safe, readable screenshot files found inside {v_root}")
    elif shots_dir:
        s_root = shots_dir.resolve()
        s_base, imgs = _collect_images(s_root)
        if not imgs:
            raise ValueError(f"No PNG/WebP screenshots found in {s_root}")
        for idx, img_path in enumerate(imgs, 1):
            meta = _parse_shot_meta(img_path.name)
            cards.append({
                "id": f"c{idx}",
                "name": img_path.name,
                "state": meta["state"],
                "viewport": meta["viewport"],
                "theme": meta["theme"],
                "src": _data_uri(s_base, img_path),
                "findings": [],
                "verifiedInFrame": None,
                "cls": None,
                "audited": False,
            })
        target = str(s_root)
    else:
        raise ValueError("Provide verify_dir, shots_dir, or compare_dirs")

    resolved_title = title or f"UI Review Studio — {Path(target).name or 'Captures'}"
    studio_sig = hashlib.sha256(
        f"{resolved_title}|{target}|{mode}|{'|'.join(c['name'] + ':' + str(c.get('sha256', '')) for c in cards)}".encode("utf-8")
    ).hexdigest()[:12]
    return {
        "title": resolved_title,
        "studioId": studio_sig,
        "mode": mode,
        "gate": gate,
        "audited": audited,
        "target": target,
        "generatedAt": now,
        "globalFindings": global_findings,
        "cards": cards,
    }


def render_studio_html(payload: dict[str, Any]) -> str:
    safe_title = html.escape(payload["title"])
    safe_json = json.dumps(payload, separators=(",", ":")).replace("<", "\\u003c").replace(">", "\\u003e")
    return f"""<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>{safe_title}</title>
<style>
:root{{--bg:#f8f9fb;--surface:#fff;--border:#dde2ea;--ink:#131722;--muted:#525d73;--accent:#1652c5;--ok:#147a42;--warn:#9a5b00;--bad:#b42318;--chip:#eef2f8}}
.dark{{--bg:#11141a;--surface:#191e27;--border:#2b3342;--ink:#f1f4f9;--muted:#9aa5b8;--accent:#6ca0ff;--ok:#4ade80;--warn:#fbbf24;--bad:#f87171;--chip:#232a36}}
*{{box-sizing:border-box}}
body{{margin:0;background:var(--bg);color:var(--ink);font:14px/1.45 system-ui,-apple-system,Segoe UI,Roboto,sans-serif}}
header{{position:sticky;top:0;z-index:20;background:var(--surface);border-bottom:1px solid var(--border);padding:12px 20px;display:flex;flex-wrap:wrap;gap:12px;align-items:center;justify-content:space-between}}
h1{{margin:0;font-size:16px;font-weight:700}}
.meta{{color:var(--muted);font-size:12px}}
.bar{{display:flex;flex-wrap:wrap;gap:8px;align-items:center}}
select,button{{font:inherit;font-size:14px;min-height:36px;padding:6px 10px;border-radius:6px;border:1px solid var(--border);background:var(--surface);color:var(--ink);cursor:pointer}}
@media(max-width:480px){{select,button{{font-size:16px;min-height:44px}}}}
select:focus-visible,button:focus-visible{{outline:2px solid var(--accent);outline-offset:2px}}
button.primary{{background:var(--accent);color:#fff;border-color:var(--accent)}}
.badge{{display:inline-flex;align-items:center;padding:2px 8px;border-radius:4px;font-size:11px;font-weight:600;background:var(--chip)}}
.badge.ok{{color:var(--ok)}}.badge.bad{{color:var(--bad)}}.badge.warn{{color:var(--warn)}}
.global-banner{{margin:14px 20px 0;padding:12px 14px;border:1px solid var(--bad);border-radius:8px;background:var(--surface)}}
main{{padding:18px 20px 64px;display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,380px),1fr));gap:18px}}
.card{{background:var(--surface);border:1px solid var(--border);border-radius:10px;overflow:hidden;display:flex;flex-direction:column}}
.card-h{{padding:10px 12px;border-bottom:1px solid var(--border);display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap}}
.card-title{{font-weight:600;font-size:13px}}
.shot-btn{{display:flex;justify-content:center;align-items:center;width:100%;padding:0;border:0;border-radius:0;background:#0c0e12;cursor:zoom-in;min-height:0}}
.shot-inner{{position:relative;display:inline-block;max-width:100%}}
.shot-inner img{{display:block;max-width:100%;max-height:420px;width:auto;height:auto}}
.cmp{{display:grid;grid-template-columns:1fr 1fr;gap:2px;width:100%;background:var(--border)}}
.cmp figure{{margin:0;background:#0c0e12;position:relative;display:flex;justify-content:center}}
.cmp figcaption{{position:absolute;top:6px;left:6px;background:rgba(0,0,0,.78);color:#fff;font-size:11px;padding:2px 6px;border-radius:4px;z-index:2}}
.pin{{position:absolute;width:22px;height:22px;margin:-11px 0 0 -11px;border-radius:999px;background:var(--bad);color:#fff;font:700 11px/22px system-ui;text-align:center;border:2px solid #fff;box-shadow:0 2px 6px rgba(0,0,0,.45);pointer-events:none;z-index:3}}
.card-f{{padding:10px 12px;border-top:1px solid var(--border);font-size:12px;display:flex;flex-direction:column;gap:6px}}
.findings{{margin:0;padding-left:16px;color:var(--muted)}}
.findings li{{margin:2px 0}}
.sev-blocker{{color:var(--bad);font-weight:700}}.sev-high{{color:var(--bad)}}.sev-medium{{color:var(--warn)}}
dialog{{max-width:94vw;max-height:92vh;padding:0;border:1px solid var(--border);border-radius:10px;background:var(--surface);color:var(--ink)}}
dialog::backdrop{{background:rgba(0,0,0,.65)}}
.lb-h{{padding:10px 14px;border-bottom:1px solid var(--border);display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap}}
.lb-body{{padding:12px;overflow:auto;max-height:calc(92vh - 58px)}}
.lb-grid{{display:flex;gap:12px;flex-wrap:wrap;align-items:flex-start}}
.lb-stage{{position:relative;display:inline-block}}
.lb-img-wrap{{position:relative;display:inline-block;cursor:crosshair}}
.lb-stage img{{display:block;max-width:86vw;max-height:74vh;height:auto}}
.lb-grid.dual .lb-stage img{{max-width:42vw}}
.pins-list{{margin-top:10px;font-size:12px;display:flex;flex-direction:column;gap:6px}}
</style>
</head>
<body>
<header>
<div>
<h1 id="studio-title"></h1>
<div class="meta" id="studio-meta"></div>
</div>
<div class="bar">
<select id="f-state" aria-label="Filter by state"></select>
<select id="f-vp" aria-label="Filter by viewport"></select>
<select id="f-theme" aria-label="Filter by theme"></select>
<button type="button" id="f-issues">Issues only</button>
<button type="button" id="btn-theme">Dark UI</button>
<button type="button" class="primary" id="btn-copy">Copy Markdown Feedback</button>
<button type="button" id="btn-dl">Export .md</button>
</div>
</header>
<div id="global-box"></div>
<main id="grid"></main>
<dialog id="lb" aria-labelledby="lb-title">
<div class="lb-h">
<strong id="lb-title"></strong>
<span class="meta">Click screenshot to pin coordinate feedback</span>
<button type="button" id="lb-close">Close</button>
</div>
<div class="lb-body">
<div class="lb-grid" id="lb-grid"></div>
<div class="pins-list" id="lb-pins"></div>
</div>
</dialog>
<script>
const DATA = {safe_json};
const STORE_KEY = "fe-studio-pins:" + (DATA.studioId || DATA.title);
let pins = [];
try {{ pins = JSON.parse(localStorage.getItem(STORE_KEY) || "[]"); }} catch {{ pins = []; }}
let issuesOnly = false;
const el = (tag, cls, txt) => {{
const n = document.createElement(tag);
if (cls) n.className = cls;
if (txt !== undefined) n.textContent = txt;
return n;
}};
document.getElementById("studio-title").textContent = DATA.title;
document.getElementById("studio-meta").textContent = `${{DATA.gate}} · ${{DATA.cards.length}} captures · ${{DATA.target}} · ${{DATA.generatedAt}}`;
if (DATA.globalFindings && DATA.globalFindings.length) {{
const gb = document.getElementById("global-box");
const wrap = el("section", "global-banner");
wrap.append(el("strong", "sev-blocker", `Global runtime findings (${{DATA.globalFindings.length}})`));
const ul = el("ul", "findings");
for (const f of DATA.globalFindings) ul.append(el("li", "sev-" + (f.severity || "high"), `[${{(f.severity || "high").toUpperCase()}}] (${{f.rule}}) ${{f.msg}}`));
wrap.append(ul);
gb.append(wrap);
}}
const fillSelect = (id, label, vals) => {{
const s = document.getElementById(id);
s.append(el("option", "", `All ${{label}}`));
s.lastChild.value = "";
for (const v of [...new Set(vals)].sort()) {{
const o = el("option", "", v); o.value = v; s.append(o);
}}
s.addEventListener("change", render);
}};
fillSelect("f-state", "states", DATA.cards.map(c => c.state));
fillSelect("f-vp", "viewports", DATA.cards.map(c => c.viewport));
fillSelect("f-theme", "themes", DATA.cards.map(c => c.theme));
document.getElementById("f-issues").addEventListener("click", (e) => {{
issuesOnly = !issuesOnly;
e.target.classList.toggle("primary", issuesOnly);
render();
}});
document.getElementById("btn-theme").addEventListener("click", () => document.documentElement.classList.toggle("dark"));
const savePins = () => {{ try {{ localStorage.setItem(STORE_KEY, JSON.stringify(pins)); }} catch {{}} }};
const buildMarkdown = () => {{
const lines = [`# Review Feedback — ${{DATA.title}}`, `Gate: ${{DATA.gate}} | Target: ${{DATA.target}}`, ""];
if (pins.length) {{
lines.push("## Pinned Visual Notes");
pins.forEach((p, i) => lines.push(`${{i + 1}}. **${{p.cardLabel}}** @ (${{p.x}}%, ${{p.y}}%): ${{p.note}}`));
lines.push("");
}}
const allF = [
...(DATA.globalFindings || []).map(f => ({{ ...f, cardLabel: "global" }})),
...DATA.cards.flatMap(c => c.findings.map(f => ({{ ...f, cardLabel: `${{c.state}} / ${{c.viewport}} / ${{c.theme}}` }}))),
];
if (allF.length) {{
lines.push("## Automated DOM Audit Findings");
for (const f of allF) lines.push(`- [${{(f.severity || "info").toUpperCase()}}] **${{f.cardLabel}}** (${{f.rule}}): ${{f.msg}}`);
}}
if (!pins.length && !allF.length) lines.push("No issues or pinned notes.");
return lines.join("\\n");
}};
document.getElementById("btn-copy").addEventListener("click", async (e) => {{
const md = buildMarkdown();
try {{ await navigator.clipboard.writeText(md); e.target.textContent = "Copied!"; setTimeout(() => e.target.textContent = "Copy Markdown Feedback", 1400); }}
catch {{ window.prompt("Copy feedback Markdown:", md); }}
}});
document.getElementById("btn-dl").addEventListener("click", () => {{
const blob = new Blob([buildMarkdown() + "\\n"], {{ type: "text/markdown" }});
const a = document.createElement("a");
a.href = URL.createObjectURL(blob);
a.download = "review-feedback.md";
a.click();
}});
const openLightbox = (card) => {{
document.getElementById("lb-title").textContent = `${{card.state}} · ${{card.viewport}} · ${{card.theme}}`;
const grid = document.getElementById("lb-grid");
grid.replaceChildren();
const isDual = DATA.mode === "compare" && card.beforeSrc && card.afterSrc;
grid.classList.toggle("dual", isDual);
const stage = el("div", "lb-stage");
if (isDual) {{
const beforeWrap = el("div", "lb-stage");
beforeWrap.append(el("div", "meta", "Before"));
const bi = document.createElement("img"); bi.src = card.beforeSrc; bi.alt = "Before " + card.name;
beforeWrap.append(bi);
grid.append(beforeWrap);
stage.append(el("div", "meta", "After (click to pin)"));
}}
const imgWrap = el("div", "lb-img-wrap");
const img = document.createElement("img");
img.src = card.src || card.afterSrc || card.beforeSrc;
img.alt = card.name;
imgWrap.append(img);
stage.append(imgWrap);
grid.append(stage);
const drawPins = () => {{
imgWrap.querySelectorAll(".pin").forEach(p => p.remove());
const cardPins = pins.filter(p => p.cardId === card.id);
cardPins.forEach((p, idx) => {{
const dot = el("div", "pin", String(idx + 1));
dot.style.left = p.x + "%"; dot.style.top = p.y + "%";
imgWrap.append(dot);
}});
const list = document.getElementById("lb-pins");
list.replaceChildren();
cardPins.forEach((p, idx) => {{
const row = el("div", "", `#${{idx + 1}} (${{p.x}}%, ${{p.y}}%): ${{p.note}} `);
const rm = el("button", "", "Remove");
rm.type = "button";
rm.onclick = () => {{ pins = pins.filter(x => x !== p); savePins(); drawPins(); render(); }};
row.append(rm);
list.append(row);
}});
}};
img.onclick = (ev) => {{
const r = img.getBoundingClientRect();
const x = Math.round(((ev.clientX - r.left) / r.width) * 100);
const y = Math.round(((ev.clientY - r.top) / r.height) * 100);
const note = window.prompt(`Pin note at (${{x}}%, ${{y}}%) for ${{card.state}} (${{card.viewport}} ${{card.theme}}):`);
if (note && note.trim()) {{
pins.push({{ cardId: card.id, cardLabel: `${{card.state}} / ${{card.viewport}} / ${{card.theme}}`, x, y, note: note.trim() }});
savePins(); drawPins(); render();
}}
}};
drawPins();
document.getElementById("lb").showModal();
}};
document.getElementById("lb-close").addEventListener("click", () => document.getElementById("lb").close());
function render() {{
const fs = document.getElementById("f-state").value;
const fv = document.getElementById("f-vp").value;
const ft = document.getElementById("f-theme").value;
const grid = document.getElementById("grid");
grid.replaceChildren();
for (const c of DATA.cards) {{
if (fs && c.state !== fs) continue;
if (fv && c.viewport !== fv) continue;
if (ft && c.theme !== ft) continue;
if (issuesOnly && c.findings.length === 0) continue;
const card = el("article", "card");
const head = el("div", "card-h");
head.append(el("span", "card-title", `${{c.state}} · ${{c.viewport}} · ${{c.theme}}`));
const badges = el("div", "bar");
if (c.verifiedInFrame === true) badges.append(el("span", "badge ok", "Verified in frame"));
if (c.verifiedInFrame === false) badges.append(el("span", "badge bad", "Target missing"));
const cnt = c.findings.length;
const isAudited = c.audited !== undefined ? c.audited : Boolean(DATA.audited);
if (cnt) {{
badges.append(el("span", "badge bad", `${{cnt}} issue(s)`));
}} else if (isAudited) {{
badges.append(el("span", "badge ok", "CLEAN"));
}} else {{
badges.append(el("span", "badge", "UNAUDITED"));
}}
const pCount = pins.filter(p => p.cardId === c.id).length;
if (pCount) badges.append(el("span", "badge warn", `${{pCount}} pin(s)`));
head.append(badges);
card.append(head);
const shotBtn = el("button", "shot-btn");
shotBtn.type = "button";
shotBtn.setAttribute("aria-label", `Inspect ${{c.state}} ${{c.viewport}} ${{c.theme}}`);
shotBtn.onclick = () => openLightbox(c);
if (DATA.mode === "compare") {{
const cmp = el("div", "cmp");
for (const [lbl, src, showPins] of [["Before", c.beforeSrc, false], ["After", c.afterSrc, true]]) {{
const fig = el("figure");
fig.append(el("figcaption", "", lbl));
const inner = el("div", "shot-inner");
if (src) {{
const im = document.createElement("img"); im.src = src; im.alt = lbl + " " + c.name; inner.append(im);
if (showPins) pins.filter(p => p.cardId === c.id).forEach((p, idx) => {{
const dot = el("div", "pin", String(idx + 1)); dot.style.left = p.x + "%"; dot.style.top = p.y + "%"; inner.append(dot);
}});
}} else inner.append(el("div", "meta", "Missing"));
fig.append(inner);
cmp.append(fig);
}}
shotBtn.append(cmp);
}} else {{
const inner = el("div", "shot-inner");
const im = document.createElement("img");
im.src = c.src; im.alt = c.name;
inner.append(im);
pins.filter(p => p.cardId === c.id).forEach((p, idx) => {{
const dot = el("div", "pin", String(idx + 1));
dot.style.left = p.x + "%"; dot.style.top = p.y + "%";
inner.append(dot);
}});
shotBtn.append(inner);
}}
card.append(shotBtn);
const foot = el("div", "card-f");
if (c.cls !== null && c.cls !== undefined) foot.append(el("div", "meta", `CLS=${{c.cls}} · scrollWidth=${{c.scrollWidth || ""}}`));
if (c.findings.length) {{
const ul = el("ul", "findings");
for (const f of c.findings) {{
const li = el("li", "sev-" + (f.severity || "low"), `[${{(f.severity || "").toUpperCase()}}] (${{f.rule}}) ${{f.msg}}`);
ul.append(li);
}}
foot.append(ul);
}}
card.append(foot);
grid.append(card);
}}
}}
render();
</script>
</body>
</html>
"""


def write_studio(
    out_html: Path,
    *,
    verify_dir: Path | None = None,
    shots_dir: Path | None = None,
    compare_dirs: tuple[Path, Path] | None = None,
    title: str | None = None,
) -> Path:
    payload = build_studio_payload(
        verify_dir=verify_dir,
        shots_dir=shots_dir,
        compare_dirs=compare_dirs,
        title=title,
    )
    out_html.parent.mkdir(parents=True, exist_ok=True)
    out_html.write_text(render_studio_html(payload), encoding="utf-8")
    return out_html
