"""Surface extractor, cross-surface positioning drift detector, straggler sweep & AI-agent pricing check.

Zero external dependencies (Python 3 stdlib only).
Treats all local/fetched HTML, Markdown, and JSON strictly as untrusted data.
"""

from __future__ import annotations

import hashlib
import html
import ipaddress
import re
import socket
import urllib.parse
import urllib.request
from html.parser import HTMLParser
from pathlib import Path
from typing import Any

_HTML_VOID_TAGS = {
    "area", "base", "br", "col", "embed", "hr", "img", "input",
    "link", "meta", "param", "source", "track", "wbr",
}
_SKIP_DIRS = {".git", ".agents", ".claude", "node_modules", ".venv", "venv", "__pycache__", "dist", "build"}
_CAPTURE_TAGS = ("title", "h1", "h2", "button", "a")

PRICE_RE = re.compile(r"(?:[$£€₹]\s?\d[\d,.]*(?:\s*/\s*(?:mo|month|yr|year|seat|user))?|\bfree\b|\bcontact\s+sales\b)", re.IGNORECASE)
AUDIENCE_SIGNALS: dict[str, re.Pattern[str]] = {
    "enterprise": re.compile(r"\b(?:enterprise|fortune\s*500|ciso|procurement|soc\s*2|sso|saml|custom\s+sla)\b", re.IGNORECASE),
    "smb_freelance": re.compile(r"\b(?:freelancers?|solopreneurs?|solo\s+founders?|hobbyists?|indie\s+hackers?|small\s+shops?)\b", re.IGNORECASE),
    "developer": re.compile(r"\b(?:developers?|engineers?|cli\b|sdk\b|api\b|open[- ]source|git\s+clone|npm\s+install)\b", re.IGNORECASE),
    "consumer": re.compile(r"\b(?:everyday\s+shoppers?|families|daily\s+habit|download\s+on\s+the\s+app\s+store)\b", re.IGNORECASE),
}


class _SimpleHTMLSurfaceParser(HTMLParser):
    def __init__(self) -> None:
        super().__init__()
        self._stack: list[str] = []
        self._buf: list[str] = []
        self.title = ""
        self.meta_desc = ""
        self.og_title = ""
        self.og_desc = ""
        self.h1s: list[str] = []
        self.h2s: list[str] = []
        self.ctas: list[str] = []
        self.visible_text: list[str] = []
        self.form_inputs = 0
        self.preticket_checkboxes = 0
        self.has_carousel = False
        self.has_guest_checkout = False
        self.has_exposed_coupon = False
        self.has_address2 = False
        self.has_password_input = False
        self.has_pricing_table = False
        self._capture_tag: str | None = None

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        t = tag.lower()
        ad = {k.lower(): (v or "") for k, v in attrs}
        if t not in _HTML_VOID_TAGS:
            self._stack.append(t)
        if t in _CAPTURE_TAGS and self._capture_tag is None:
            self._capture_tag = t
            self._buf = []
        if t == "meta":
            name = ad.get("name", "").lower()
            prop = ad.get("property", "").lower()
            content = ad.get("content", "").strip()
            if name == "description":
                self.meta_desc = content
            elif prop == "og:title":
                self.og_title = content
            elif prop == "og:description":
                self.og_desc = content
        if t in ("input", "select", "textarea"):
            itype = ad.get("type", "text").lower()
            if itype not in ("hidden", "submit", "button"):
                self.form_inputs += 1
                if itype == "checkbox" and "checked" in ad:
                    self.preticket_checkboxes += 1
                if itype == "password":
                    self.has_password_input = True
                nm = (ad.get("name", "") + " " + ad.get("id", "") + " " + ad.get("placeholder", "")).lower()
                if re.search(r"\b(?:coupon(?:_code)?|promo(?:_code)?|discount[_-]?code)\b", nm):
                    self.has_exposed_coupon = True
                if re.search(r"\b(?:address[_-]?2|apt|suite)\b", nm):
                    self.has_address2 = True
        cls = (ad.get("class", "") + " " + ad.get("role", "") + " " + ad.get("aria-roledescription", "")).lower()
        if any(k in cls for k in ("carousel", "slider", "swiper")):
            self.has_carousel = True
        if t == "table":
            self.has_pricing_table = True

    def handle_endtag(self, tag: str) -> None:
        t = tag.lower()
        if t in _HTML_VOID_TAGS:
            return
        if self._capture_tag == t:
            txt = re.sub(r"\s+", " ", html.unescape("".join(self._buf))).strip()
            if t == "title" and txt and not self.title:
                self.title = txt
            elif t == "h1" and txt:
                self.h1s.append(txt)
            elif t == "h2" and txt:
                self.h2s.append(txt)
            elif t in ("button", "a") and txt and len(txt) <= 60:
                self.ctas.append(txt)
            self._capture_tag = None
            self._buf = []
        if t in self._stack:
            while self._stack:
                popped = self._stack.pop()
                if popped == t:
                    break

    def handle_data(self, data: str) -> None:
        if any(s in ("script", "style", "noscript") for s in self._stack):
            return
        if self._capture_tag is not None:
            self._buf.append(data)
        cleaned = data.strip()
        if cleaned:
            self.visible_text.append(cleaned)
            if "guest checkout" in cleaned.lower() or "checkout as guest" in cleaned.lower():
                self.has_guest_checkout = True


def _extract_prices(text: str) -> list[str]:
    return sorted({re.sub(r"\s+", " ", m.group(0)).strip() for m in PRICE_RE.finditer(text)})


def _detect_audiences(text: str) -> list[str]:
    return sorted(k for k, rx in AUDIENCE_SIGNALS.items() if rx.search(text))


def _extract_thesis_hash(text: str) -> str | None:
    m = re.search(r"(?:^|\n)\s*(?:consensus\s+thesis|positioning\s+thesis|shared\s+thesis)\s*:\s*(.+)", text, re.IGNORECASE)
    if not m:
        return None
    norm = re.sub(r"\s+", " ", m.group(1)).strip().lower()
    return hashlib.sha256(norm.encode("utf-8")).hexdigest()[:16]


def _extract_visible_prices(text: str) -> list[str]:
    """Extract currency prices while ignoring scaled market/TAM figures like $1.5B, $50M, $75K."""
    return sorted({
        m.group(0).strip()
        for m in re.finditer(
            r"[$£€₹]\s?\d+(?:,\d{3})*(?:\.\d+)?(?![\dKMBkmb])(?![.,]\d)(?!\s*(?:million|billion|trillion)\b)",
            text,
        )
    })


_EDITORIAL_SEGMENTS = {
    "blog", "blogs", "post", "posts", "article", "articles", "news", "changelog",
    "security", "trust", "privacy", "terms", "legal", "compliance",
}
_PRICING_SEGMENTS = {"pricing", "plans", "billing", "tiers"}
_CHECKOUT_SEGMENTS = {"checkout", "cart", "payment", "payments"}


def _surface_path_segments(sf: str) -> list[str]:
    path = urllib.parse.urlparse(sf).path if sf.startswith(("http://", "https://")) else sf
    segs: list[str] = []
    for part in re.split(r"[/\\]+", path.lower()):
        if not part:
            continue
        stem = re.sub(r"\.(?:html?|md|txt)$", "", part)
        segs.append(stem)
    return segs


def _is_pricing_surface(surface: dict[str, Any]) -> bool:
    segs = _surface_path_segments(surface["surface"])
    if any(seg in _PRICING_SEGMENTS or any(k in re.split(r"[-_]", seg) for k in _PRICING_SEGMENTS) for seg in segs[-2:]):
        return True
    headers = " ".join([surface.get("title", ""), *surface.get("h1", [])]).lower()
    return bool(re.search(r"\b(?:pricing|plans|tiers|subscriptions?)\b", headers))


def _is_checkout_surface(surface: dict[str, Any], raw_txt: str) -> bool:
    segs = _surface_path_segments(surface["surface"])
    if any(seg in _CHECKOUT_SEGMENTS or any(k in re.split(r"[-_]", seg) for k in _CHECKOUT_SEGMENTS) for seg in segs[-2:]):
        return True
    cro = surface.get("cro_signals", {})
    if cro.get("form_inputs", 0) >= 4 and re.search(
        r"\b(?:billing\s+address|shipping\s+address|card\s+number|credit\s+card|complete\s+(?:order|purchase))\b",
        raw_txt,
        re.IGNORECASE,
    ):
        return True
    return False


def _is_editorial_or_policy_surface(sf: str) -> bool:
    segs = _surface_path_segments(sf)
    return any(seg in _EDITORIAL_SEGMENTS for seg in segs)


def _is_marketplace_side_pair(ent_surfs: list[str], smb_surfs: list[str]) -> bool:
    demand_kw = ("hire", "buyer", "client", "business", "company", "employer")
    supply_kw = ("talent", "seller", "freelancer", "provider", "host", "driver", "creator", "supply")
    ent_is_demand = all(any(k in s.lower() for k in demand_kw) for s in ent_surfs)
    smb_is_supply = all(any(k in s.lower() for k in supply_kw) for s in smb_surfs)
    return bool(ent_surfs and smb_surfs and ent_is_demand and smb_is_supply)


def _inspect_html(content: str, label: str) -> dict[str, Any]:
    p = _SimpleHTMLSurfaceParser()
    p.feed(content)
    vis = "\n".join(p.visible_text)
    dollar_prices = _extract_visible_prices(vis)
    return {
        "surface": label,
        "kind": "html",
        "title": p.title,
        "meta_description": p.meta_desc,
        "og_title": p.og_title,
        "og_description": p.og_desc,
        "h1": p.h1s[:3],
        "h2": p.h2s[:6],
        "ctas": p.ctas[:10],
        "word_count_raw_html": len(re.findall(r"\b\w+\b", vis)),
        "visible_prices": dollar_prices,
        "price_signals": _extract_prices(vis),
        "audiences": _detect_audiences(vis),
        "thesis_hash": _extract_thesis_hash(vis),
        "cro_signals": {
            "form_inputs": p.form_inputs,
            "preticked_checkboxes": p.preticket_checkboxes,
            "has_carousel": p.has_carousel,
            "has_guest_checkout": p.has_guest_checkout,
            "has_exposed_coupon": p.has_exposed_coupon,
            "has_address2": p.has_address2,
            "has_password_input": p.has_password_input,
            "has_table": p.has_pricing_table,
        },
        "_raw_text": "\n".join(x for x in (p.title, p.meta_desc, p.og_title, p.og_desc, vis) if x),
    }


def _inspect_markdown(content: str, label: str) -> dict[str, Any]:
    h1s = re.findall(r"^#\s+(.+)$", content, re.MULTILINE)
    h2s = re.findall(r"^##\s+(.+)$", content, re.MULTILINE)
    dollar_prices = _extract_visible_prices(content)
    return {
        "surface": label,
        "kind": "markdown",
        "h1": [h.strip() for h in h1s[:3]],
        "h2": [h.strip() for h in h2s[:6]],
        "word_count": len(re.findall(r"\b\w+\b", content)),
        "visible_prices": dollar_prices,
        "price_signals": _extract_prices(content),
        "audiences": _detect_audiences(content),
        "thesis_hash": _extract_thesis_hash(content),
        "_raw_text": content,
    }


def inspect_target(
    target: str,
    deprecated_terms: list[str] | None = None,
    extra_urls: list[str] | None = None,
    archetype: str | None = None,
) -> dict[str, Any]:
    """Extract positioning surfaces from a local repo/file and/or live URLs, and flag cross-surface drift."""
    surfaces: list[dict[str, Any]] = []
    issues: list[dict[str, Any]] = []
    deprecated = [d.strip() for d in (deprecated_terms or []) if d.strip()]
    files_total = 0
    files_truncated = 0

    def _validate_public_http_url(url: str) -> None:
        parsed = urllib.parse.urlparse(url)
        if parsed.scheme.lower() not in ("http", "https") or not parsed.hostname:
            raise ValueError(f"Unsupported or unsafe URL scheme: {url}")
        host = parsed.hostname
        try:
            infos = socket.getaddrinfo(host, parsed.port or (443 if parsed.scheme == "https" else 80))
        except OSError:
            return
        for _, _, _, _, sockaddr in infos:
            ip = ipaddress.ip_address(sockaddr[0])
            if not ip.is_global:
                raise ValueError(f"Refused non-public IP address ({ip}) for URL: {url}")

    class _SafeRedirectHandler(urllib.request.HTTPRedirectHandler):
        def redirect_request(self, req: Any, fp: Any, code: int, msg: str, headers: Any, newurl: str) -> Any:
            target_url = urllib.parse.urljoin(req.full_url, newurl)
            _validate_public_http_url(target_url)
            return super().redirect_request(req, fp, code, msg, headers, target_url)

    opener = urllib.request.build_opener(_SafeRedirectHandler())

    def _fetch_url(url: str) -> None:
        try:
            _validate_public_http_url(url)
        except ValueError as exc:
            issues.append({"severity": "blocker", "code": "INSPECT_UNSAFE_URL", "file": url, "message": str(exc)})
            return
        req = urllib.request.Request(url, headers={"User-Agent": "positioning-receipts/1.1"})
        try:
            with opener.open(req, timeout=12) as resp:
                _validate_public_http_url(resp.geturl())
                body = resp.read(2_000_000).decode("utf-8", errors="replace")
            surfaces.append(_inspect_html(body, url))
        except ValueError as exc:
            issues.append({"severity": "blocker", "code": "INSPECT_UNSAFE_URL", "file": url, "message": str(exc)})
        except Exception as exc:
            issues.append({"severity": "info", "code": "INSPECT_FETCH_FAILED", "file": url, "message": f"Could not fetch live URL ({exc}) — log in GAP."})

    if target.startswith(("http://", "https://")):
        _fetch_url(target)
    else:
        p = Path(target)
        if not p.exists():
            raise FileNotFoundError(f"Inspect target not found: {target}")
        files = [p] if p.is_file() else sorted(
            f for f in p.rglob("*")
            if f.is_file() and f.suffix.lower() in {".html", ".htm", ".md", ".txt"} and not (_SKIP_DIRS & set(f.parts))
        )
        files_total = len(files)
        if files_total > 60:
            files_truncated = files_total - 60
            issues.append({
                "severity": "medium",
                "code": "INSPECT_FILE_CAP_TRUNCATED",
                "file": str(target),
                "message": f"Inspect capped at 60 of {files_total} files ({files_truncated} skipped) — inspect key subdirectories explicitly and log skipped scope in GAP.",
            })
        for f in files[:60]:
            rel = str(f.relative_to(p)) if p.is_dir() else f.name
            raw = f.read_text(encoding="utf-8", errors="replace")
            if f.suffix.lower() in {".html", ".htm"}:
                surfaces.append(_inspect_html(raw, rel))
            else:
                surfaces.append(_inspect_markdown(raw, rel))

    for u in extra_urls or []:
        _fetch_url(u)

    # 1. Cross-surface Buying-Group Consensus Thesis hash check
    hashes = {s["surface"]: s["thesis_hash"] for s in surfaces if s.get("thesis_hash")}
    if len(set(hashes.values())) > 1:
        issues.append({"severity": "blocker", "code": "DRIFT_CONSENSUS_THESIS_MISMATCH", "file": "cross-surface", "message": f"Shared Buying-Group Consensus Thesis differs across surfaces: {hashes}."})

    # 2. Cross-surface audience contradiction (skipping bifurcated marketplaces & security/blog pages)
    if archetype != "marketplace-platform":
        primary_surfs = [s for s in surfaces if not _is_editorial_or_policy_surface(s["surface"])]
        ent_surfs = [s["surface"] for s in primary_surfs if "enterprise" in s.get("audiences", [])]
        smb_surfs = [s["surface"] for s in primary_surfs if "smb_freelance" in s.get("audiences", [])]
        if ent_surfs and smb_surfs:
            only_ent = [x for x in ent_surfs if x not in smb_surfs]
            only_smb = [x for x in smb_surfs if x not in ent_surfs]
            if only_ent and only_smb and not _is_marketplace_side_pair(only_ent, only_smb):
                issues.append({"severity": "high", "code": "DRIFT_AUDIENCE_CONTRADICTION", "file": "cross-surface", "message": f"Cross-surface audience drift: {only_ent[:3]} position for Enterprise while {only_smb[:3]} position for freelancers/solo hobbyists."})

    # 3. Cross-surface price-number divergence partitioned by currency symbol (skip editorial/D2C multi-SKU)
    if archetype != "d2c-ecom-cpg":
        price_map: dict[str, list[str]] = {}
        for s in surfaces:
            if not s.get("visible_prices") or _is_editorial_or_policy_surface(s["surface"]):
                continue
            raw_t = s.get("_raw_text", "")
            has_plan_context = _is_pricing_surface(s) or bool(
                re.search(r"(?:/\s*(?:mo|month|yr|year|seat|user)|\b(?:starts?\s+at|plan|tier|pricing|subscription)\b)", raw_t, re.IGNORECASE)
            )
            if has_plan_context:
                price_map[s["surface"]] = s["visible_prices"]
        if len(price_map) >= 2:
            by_currency: dict[str, dict[str, float]] = {}
            for sf, vs in price_map.items():
                per_cur: dict[str, list[float]] = {}
                for v in vs:
                    m = re.match(r"([$£€₹])\s?(\d[\d,.]*)", v)
                    if not m:
                        continue
                    cur, num_s = m.group(1), m.group(2).replace(",", "")
                    try:
                        val = float(num_s)
                    except ValueError:
                        continue
                    if val > 0:
                        per_cur.setdefault(cur, []).append(val)
                for cur, vals in per_cur.items():
                    by_currency.setdefault(cur, {})[sf] = min(vals)

            for cur, mins in by_currency.items():
                if len(mins) >= 2 and len(set(mins.values())) > 1:
                    issues.append({"severity": "high", "code": "DRIFT_PRICE_MISMATCH", "file": "cross-surface", "message": f"Lowest listed {cur} price diverges across surfaces: {mins}."})

    # 4. Per-surface AI-agent pricing readability, CRO DOM hazards, & straggler sweep
    for s in surfaces:
        sf = s["surface"]
        raw_txt = s.pop("_raw_text", "")
        if s["kind"] == "html" and _is_pricing_surface(s):
            is_contact_sales_only = bool(re.search(r"\b(?:contact\s+sales|request\s+a\s+quote|custom\s+pricing)\b", raw_txt, re.IGNORECASE))
            if not s["visible_prices"] and not is_contact_sales_only and (s["word_count_raw_html"] < 40 or s["cro_signals"]["has_carousel"] or not s["cro_signals"]["has_table"]):
                issues.append({"severity": "high", "code": "AI_PRICING_UNREADABLE_HTML", "file": sf, "message": "Pricing HTML contains no visible server-rendered prices (invisible to non-JS AI agents)."})
        if s["kind"] == "html":
            cro = s["cro_signals"]
            if cro["preticked_checkboxes"] > 0:
                issues.append({"severity": "blocker", "code": "DOM_PRETICKED_CHECKBOX", "file": sf, "message": f"Found {cro['preticked_checkboxes']} pre-ticked <input type='checkbox' checked> element(s) (basket sneaking / GDPR/India Rule 4(9) dark-pattern risk)."})
            if cro["has_carousel"]:
                issues.append({"severity": "medium", "code": "CRO_AUTO_CAROUSEL", "file": sf, "message": "Carousel/slider markup detected — homepage carousels average ~1% CTR and trigger banner blindness."})
            if _is_checkout_surface(s, raw_txt):
                if cro["form_inputs"] > 8:
                    issues.append({"severity": "high", "code": "CRO_CHECKOUT_FIELD_BLOAT", "file": sf, "message": f"Checkout page exposes {cro['form_inputs']} form inputs (Baymard ideal <= 7-8 fields)."})
                if cro["has_exposed_coupon"]:
                    issues.append({"severity": "medium", "code": "CRO_EXPOSED_COUPON_FIELD", "file": sf, "message": "Checkout exposes an open coupon/promo input (collapse behind a text link to prevent coupon-hunting abandonment)."})
                if cro["has_address2"]:
                    issues.append({"severity": "low", "code": "CRO_VISIBLE_ADDRESS2_FIELD", "file": sf, "message": "Checkout shows Address Line 2 by default (collapse behind an optional link per Baymard ergonomics)."})
                if cro.get("has_password_input") and not cro["has_guest_checkout"]:
                    issues.append({"severity": "medium", "code": "CRO_NO_GUEST_CHECKOUT", "file": sf, "message": "Checkout asks for a password with no visible guest-checkout option."})
        for dep in deprecated:
            if re.search(rf"(?<![A-Za-z0-9]){re.escape(dep)}(?![A-Za-z0-9])", raw_txt, re.IGNORECASE):
                issues.append({"severity": "high", "code": "REPOSITION_STRAGGLER", "file": sf, "message": f"Post-repositioning straggler '{dep}' still present in {sf}."})

    sev = {"blocker": 0, "high": 0, "medium": 0, "low": 0, "info": 0}
    for it in issues:
        sev[it["severity"]] = sev.get(it["severity"], 0) + 1
    return {
        "target": target,
        "archetype": archetype,
        "surfaces_inspected": len(surfaces),
        "files_total": files_total or len(surfaces),
        "files_truncated": files_truncated,
        "summary": sev,
        "surfaces": surfaces,
        "issues": issues,
    }
