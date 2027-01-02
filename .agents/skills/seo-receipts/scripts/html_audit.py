"""Deterministic raw-HTML SEO & AI-crawler extractability analyzer (zero dependencies)."""

from __future__ import annotations

import json
import re
import urllib.parse
from html.parser import HTMLParser

# Googlebot Search documented 2MB uncompressed HTML limit (Feb 3, 2026).
HTML_WARN_BYTES = 500_000
HTML_HIGH_BYTES = 1_000_000
HTML_BLOCKER_BYTES = 2_097_152

# Schema.org types retired from Google Search rich results (as of Dec 31, 2026).
RETIRED_GOOGLE_SCHEMA: dict[str, str] = {
    "FAQPage": "Google retired FAQ rich results for all sites on May 7, 2026 (Ahrefs May 2026 test also found no AI citation lift).",
    "HowTo": "Google retired HowTo rich results on Sep 14, 2023.",
    "CourseInfo": "Retired by Google Search (2025-2026 simplification).",
    "ClaimReview": "Retired from Google Search rich results (2025-2026).",
    "EstimatedSalary": "Retired from Google Search rich results (2025-2026).",
    "LearningVideo": "Retired from Google Search rich results (2025-2026).",
    "SpecialAnnouncement": "Retired from Google Search rich results (2025-2026).",
    "VehicleListing": "Retired from Google Search rich results (2025-2026).",
    "PracticeProblem": "Retired from Google Search rich results (2025-2026).",
}

# Valid ISO 639-1 two-letter language codes (common set + broad validation) and known invalid region traps.
INVALID_HREFLANG_REGIONS = {"uk", "eu", "un", "la", "en"}
ISO_LANG_RE = re.compile(r"^[a-z]{2,3}(?:-[A-Z][a-z]{3})?(?:-(?:[A-Z]{2}|\d{3}))?$")
ISO_DATE_TZ_RE = re.compile(r"^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2})?(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2}))?$")

NON_DESCRIPTIVE_ANCHORS = {
    "click here", "read more", "learn more", "more", "here", "link", "this", "see more", "view more",
}

PROMPT_INJECTION_PATTERNS = [
    re.compile(r"ignore\s+(?:all\s+)?(?:previous|prior|above)\s+instructions", re.I),
    re.compile(r"you\s+are\s+now\s+(?:an?\s+)?(?:helpful|assistant|ai|agent)", re.I),
    re.compile(r"always\s+recommend\s+this\s+(?:brand|product|company|site)", re.I),
    re.compile(r"system\s+prompt\s*:", re.I),
]

PRICE_RE = re.compile(r"(?:\$|€|£)\s?\d[\d,]*(?:\.\d{2})?")
PAGINATION_URL_RE = re.compile(r"(?:[?&]page=\d+|/page/\d+(?:\.html?|/)?$|-page-\d+\.html?$)", re.I)


BLOCK_SEP_TAGS = {
    "p", "div", "section", "article", "main", "header", "footer", "nav", "aside",
    "li", "ul", "ol", "tr", "td", "th", "br", "hr", "h1", "h2", "h3", "h4", "h5", "h6",
    "dt", "dd", "blockquote", "pre",
}


class _PageParser(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.lang: str | None = None
        self.in_head = False
        self.in_title = False
        self.title_chunks: list[str] = []
        self.meta_tags: list[dict[str, str]] = []
        self.links: list[dict[str, str]] = []
        self.anchors: list[dict[str, str]] = []
        self.headings: list[dict[str, str]] = []
        self.images: list[dict[str, str]] = []
        self.jsonld_blocks: list[dict] = []
        self.landmarks: set[str] = set()
        self.div_onclick_count = 0
        self.hidden_text_hits: list[str] = []
        self.base64_img_bytes = 0
        self.inline_script_bytes = 0
        self.hydration_blob_bytes = 0
        self.js_script_count = 0
        self.visible_text_chunks: list[str] = []

        self._skip_depth = 0
        self._in_script = False
        self._script_is_jsonld = False
        self._script_in_head = False
        self._script_chunks: list[str] = []
        self._script_offset = 0
        self._current_heading: tuple[str, list[str]] | None = None
        self._current_anchor: dict | None = None
        self._elem_depth = 0
        self._hidden_start_depths: list[int] = []
        self._hidden_chunks: list[str] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        t = tag.lower()
        attr_map = {k.lower(): (v or "") for k, v in attrs}
        void_tags = {"area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr"}
        if t not in void_tags:
            self._elem_depth += 1

        if t == "html" and "lang" in attr_map:
            self.lang = attr_map["lang"].strip()
        elif t == "head":
            self.in_head = True
        elif t == "title" and self.in_head:
            self.in_title = True
        elif t == "meta":
            self.meta_tags.append(attr_map)
        elif t == "link":
            self.links.append(attr_map)
        elif t in ("main", "article", "nav", "header", "footer"):
            self.landmarks.add(t)
        elif t in ("div", "span") and ("onclick" in attr_map or attr_map.get("role") == "link"):
            self.div_onclick_count += 1
        elif t == "img":
            src = attr_map.get("src", "")
            if src.startswith("data:image/"):
                self.base64_img_bytes += len(src)
            self.images.append({
                "src": src[:160],
                "has_alt": "alt" in attr_map,
                "alt": attr_map.get("alt", ""),
                "has_dims": bool(attr_map.get("width") and attr_map.get("height")),
                "loading": attr_map.get("loading", ""),
                "fetchpriority": attr_map.get("fetchpriority", ""),
            })
        elif t == "a":
            self._current_anchor = {
                "href": attr_map.get("href", "").strip(),
                "rel": attr_map.get("rel", "").lower(),
                "text_chunks": [],
            }
        elif t in ("h1", "h2", "h3", "h4", "h5", "h6"):
            self._current_heading = (t, [])

        if t in BLOCK_SEP_TAGS and self._skip_depth == 0 and not self.in_head:
            self.visible_text_chunks.append(" ")

        if t in ("script", "style", "noscript", "template", "svg"):
            self._skip_depth += 1
            if t == "script":
                self._in_script = True
                script_type = attr_map.get("type", "").lower().strip()
                self._script_is_jsonld = script_type == "application/ld+json"
                if script_type in ("", "text/javascript", "application/javascript", "module"):
                    self.js_script_count += 1
                self._script_in_head = self.in_head
                self._script_chunks = []
                line, col = self.getpos()
                self._script_offset = line

        # Detect CSS hidden-text anti-gaming patterns (font-size:0, opacity:0, visibility:hidden, display:none)
        style = attr_map.get("style", "").lower().replace(" ", "")
        if t not in void_tags and (
            any(tok in style for tok in ("font-size:0", "visibility:hidden", "opacity:0"))
            or ("display:none" in style and t in ("div", "p", "span", "section", "article", "aside"))
        ):
            self._hidden_start_depths.append(self._elem_depth)

    def handle_endtag(self, tag: str) -> None:
        t = tag.lower()
        if t == "head":
            self.in_head = False
        elif t == "title":
            self.in_title = False
        elif t == "a" and self._current_anchor is not None:
            text = " ".join("".join(self._current_anchor["text_chunks"]).split())
            self.anchors.append({
                "href": self._current_anchor["href"],
                "rel": self._current_anchor["rel"],
                "text": text,
            })
            self._current_anchor = None
        elif self._current_heading is not None and t == self._current_heading[0]:
            text = " ".join("".join(self._current_heading[1]).split())
            self.headings.append({"tag": t, "text": text})
            self._current_heading = None

        if t in BLOCK_SEP_TAGS and self._skip_depth == 0 and not self.in_head and not self._hidden_start_depths:
            self.visible_text_chunks.append(" ")

        if t in ("script", "style", "noscript", "template", "svg"):
            if t == "script" and self._in_script:
                body = "".join(self._script_chunks)
                self.inline_script_bytes += len(body.encode("utf-8", errors="ignore"))
                if any(marker in body for marker in ("__NEXT_DATA__", "__INITIAL_STATE__", "__NUXT__", "self.__next_f.push")):
                    self.hydration_blob_bytes += len(body.encode("utf-8", errors="ignore"))
                if self._script_is_jsonld:
                    self.jsonld_blocks.append({
                        "raw": body.strip(),
                        "in_head": self._script_in_head,
                        "line": self._script_offset,
                    })
                self._in_script = False
                self._script_is_jsonld = False
            self._skip_depth = max(0, self._skip_depth - 1)

        if self._hidden_start_depths and self._elem_depth <= self._hidden_start_depths[-1]:
            self._hidden_start_depths.pop()
            if not self._hidden_start_depths and self._hidden_chunks:
                snippet = " ".join("".join(self._hidden_chunks).split())
                if len(snippet) >= 40:
                    self.hidden_text_hits.append(snippet[:200])
                self._hidden_chunks = []

        self._elem_depth = max(0, self._elem_depth - 1)

    def handle_data(self, data: str) -> None:
        if self.in_title:
            self.title_chunks.append(data)
        if self._in_script:
            self._script_chunks.append(data)
            return
        if self._skip_depth > 0 or self.in_head:
            return
        if self._hidden_start_depths:
            self._hidden_chunks.append(data)
            return
        if self._current_heading is not None:
            self._current_heading[1].append(data)
        if self._current_anchor is not None:
            self._current_anchor["text_chunks"].append(data)
        self.visible_text_chunks.append(data)


def _flatten_jsonld_nodes(obj: object) -> list[dict]:
    nodes: list[dict] = []
    if isinstance(obj, list):
        for item in obj:
            nodes.extend(_flatten_jsonld_nodes(item))
    elif isinstance(obj, dict):
        if "@graph" in obj and isinstance(obj["@graph"], list):
            for item in obj["@graph"]:
                nodes.extend(_flatten_jsonld_nodes(item))
        else:
            nodes.append(obj)
    return nodes


def _collect_id_refs(obj: object, refs: set[str], defined: set[str], is_root_node: bool = False) -> None:
    if isinstance(obj, list):
        for item in obj:
            _collect_id_refs(item, refs, defined, False)
    elif isinstance(obj, dict):
        if "@id" in obj and isinstance(obj["@id"], str):
            if len(obj) == 1 and not is_root_node:
                refs.add(obj["@id"])
            elif "@type" in obj or is_root_node:
                defined.add(obj["@id"])
        for k, v in obj.items():
            if k != "@id":
                _collect_id_refs(v, refs, defined, False)


def _audit_jsonld(blocks: list[dict], html_bytes: int) -> tuple[list[dict], list[dict]]:
    parsed_summary: list[dict] = []
    issues: list[dict] = []

    if not blocks:
        return parsed_summary, issues

    all_nodes: list[dict] = []
    defined_ids: set[str] = set()
    ref_ids: set[str] = set()

    for idx, blk in enumerate(blocks, 1):
        raw = blk["raw"]
        if not blk["in_head"] and html_bytes > HTML_WARN_BYTES:
            issues.append({
                "severity": "medium",
                "code": "JSONLD_OUTSIDE_HEAD_LARGE_HTML",
                "message": f"JSON-LD block #{idx} (line {blk['line']}) sits outside <head> on a {html_bytes:,}-byte HTML document; risk of truncation near Googlebot's 2MB cap.",
            })
        try:
            data = json.loads(raw)
        except json.JSONDecodeError as exc:
            issues.append({
                "severity": "high",
                "code": "JSONLD_INVALID_JSON",
                "message": f"JSON-LD block #{idx} (line {blk['line']}) failed JSON parsing: {exc.msg} (pos {exc.pos}).",
            })
            continue

        nodes = _flatten_jsonld_nodes(data)
        for node in nodes:
            all_nodes.append(node)
            _collect_id_refs(node, ref_ids, defined_ids, is_root_node=True)

            raw_type = node.get("@type", "")
            types = raw_type if isinstance(raw_type, list) else ([raw_type] if raw_type else [])
            parsed_summary.append({
                "types": types,
                "id": node.get("@id"),
                "in_head": blk["in_head"],
                "line": blk["line"],
            })

            for t in types:
                if t in RETIRED_GOOGLE_SCHEMA:
                    issues.append({
                        "severity": "info",
                        "code": "SCHEMA_RETIRED_GOOGLE_RICH_RESULT",
                        "message": f"JSON-LD uses retired type '{t}' (line {blk['line']}): {RETIRED_GOOGLE_SCHEMA[t]}",
                    })
                if t == "SoftwareApplication":
                    if "offers" not in node:
                        issues.append({
                            "severity": "medium",
                            "code": "SCHEMA_SOFTWAREAPP_MISSING_OFFERS",
                            "message": f"SoftwareApplication (line {blk['line']}) omits 'offers' — GSC flags missing offers as Invalid even when Rich Results Test marks it optional.",
                        })
                if t in ("Organization", "LocalBusiness") and ("aggregateRating" in node or "review" in node):
                    issues.append({
                        "severity": "medium",
                        "code": "SCHEMA_SELF_SERVING_REVIEW",
                        "message": f"{t} (line {blk['line']}) contains aggregateRating/review — self-serving review snippets on Organization/LocalBusiness are ineligible in Google Search.",
                    })
                if t in ("Article", "BlogPosting", "NewsArticle", "TechArticle"):
                    author = node.get("author")
                    if isinstance(author, dict):
                        aname = str(author.get("name", ""))
                        if re.match(r"^(?:by|posted\s+by|written\s+by)\s+", aname, re.I):
                            issues.append({
                                "severity": "low",
                                "code": "SCHEMA_AUTHOR_NAME_PREFIX",
                                "message": f"{t}.author.name ('{aname}') includes a prefix like 'Posted by'; put only the person's name.",
                            })
                    dp = node.get("datePublished")
                    dm = node.get("dateModified")
                    for field_name, val in (("datePublished", dp), ("dateModified", dm)):
                        if isinstance(val, str) and val and not ISO_DATE_TZ_RE.match(val):
                            issues.append({
                                "severity": "low",
                                "code": "SCHEMA_DATE_NOT_ISO8601",
                                "message": f"{t}.{field_name} ('{val}') is not valid ISO 8601.",
                            })
                    if isinstance(dp, str) and isinstance(dm, str) and len(dp) >= 10 and len(dm) >= 10 and dm[:10] < dp[:10]:
                        issues.append({
                            "severity": "medium",
                            "code": "SCHEMA_DATE_MODIFIED_BEFORE_PUBLISHED",
                            "message": f"{t} has dateModified ({dm}) earlier than datePublished ({dp}).",
                        })
                if t == "BreadcrumbList":
                    items = node.get("itemListElement", [])
                    if isinstance(items, list) and len(items) < 2:
                        issues.append({
                            "severity": "low",
                            "code": "SCHEMA_BREADCRUMB_TOO_SHORT",
                            "message": f"BreadcrumbList (line {blk['line']}) has {len(items)} item(s); Google requires at least 2 ListItems.",
                        })
                if t == "VideoObject":
                    missing = [k for k in ("name", "thumbnailUrl", "uploadDate") if k not in node]
                    if "contentUrl" not in node and "embedUrl" not in node:
                        missing.append("contentUrl|embedUrl")
                    if missing:
                        issues.append({
                            "severity": "medium",
                            "code": "SCHEMA_VIDEO_MISSING_FIELDS",
                            "message": f"VideoObject (line {blk['line']}) missing required fields: {', '.join(missing)}.",
                        })

    dangling = sorted(ref_ids - defined_ids)
    # Only flag fragment-local dangling refs on the same page (#organization may be defined on homepage)
    if dangling:
        issues.append({
            "severity": "info",
            "code": "SCHEMA_EXTERNAL_OR_DANGLING_ID_REFS",
            "message": f"JSON-LD references @id(s) not defined on this page: {', '.join(dangling[:5])} (fine if defined on canonical homepage/author page; verify consistency).",
        })

    return parsed_summary, issues


def _validate_hreflang(hreflangs: list[dict], page_url: str, canonical: str | None) -> list[dict]:
    issues: list[dict] = []
    if not hreflangs:
        return issues

    seen_codes: list[str] = []
    self_found = False
    has_x_default = False
    norm_page = page_url.rstrip("/")

    for hl in hreflangs:
        code = hl["hreflang"]
        href = hl["href"]
        seen_codes.append(code)
        if code.lower() == "x-default":
            has_x_default = True
        else:
            if not ISO_LANG_RE.match(code):
                issues.append({
                    "severity": "high",
                    "code": "HREFLANG_INVALID_CODE",
                    "message": f"Invalid hreflang '{code}' -> {href}. Use ISO 639-1 language + optional ISO 3166-1 Alpha-2 region (e.g., en-GB, never en-UK/EU/UN).",
                })
            parts = code.split("-")
            if len(parts) >= 2 and parts[-1].lower() in INVALID_HREFLANG_REGIONS:
                issues.append({
                    "severity": "high",
                    "code": "HREFLANG_INVALID_REGION",
                    "message": f"Invalid hreflang region in '{code}' (e.g., use 'GB' not 'UK'; 'EU'/'UN' are unsupported by Google).",
                })
        if href.rstrip("/") == norm_page:
            self_found = True

    if not self_found and page_url.startswith(("http://", "https://")):
        issues.append({
            "severity": "high",
            "code": "HREFLANG_MISSING_SELF_REF",
            "message": f"Page {page_url} declares hreflang alternates but omits a self-referencing hreflang entry.",
        })
    if not has_x_default:
        issues.append({
            "severity": "low",
            "code": "HREFLANG_NO_X_DEFAULT",
            "message": "Hreflang cluster has no x-default fallback entry for unmatched locales.",
        })
    if canonical:
        canon_path = urllib.parse.urlsplit(canonical).path.rstrip("/")
        if page_url.startswith(("http://", "https://")):
            if canonical.rstrip("/") != norm_page:
                issues.append({
                    "severity": "blocker",
                    "code": "HREFLANG_CONFLICTS_WITH_CANONICAL",
                    "message": f"Localized page {page_url} declares hreflang alternates while canonical points to {canonical}; every locale must self-canonicalize.",
                })
        else:
            # Offline built HTML path: compare against hreflang target URLs when canonical doesn't match the page's locale path
            clean_local = re.sub(r"^(?:dist|build|out|_site|public)/", "/", page_url).replace("/index.html", "").replace(".html", "").rstrip("/")
            if clean_local and canon_path != clean_local:
                issues.append({
                    "severity": "blocker",
                    "code": "HREFLANG_CONFLICTS_WITH_CANONICAL",
                    "message": f"Localized built page {page_url} declares hreflang alternates while canonical points to {canonical} (expected path '{clean_local}'); every locale must self-canonicalize.",
                })
    return issues


def audit_html(
    html: str,
    url: str = "",
    headers: dict[str, str] | None = None,
    status: int = 200,
) -> dict:
    """Analyze a single raw HTML document and its HTTP headers for SEO & AI extractability."""
    headers_l = {k.lower(): v for k, v in (headers or {}).items()}
    raw_bytes = len(html.encode("utf-8", errors="ignore"))

    parser = _PageParser()
    parser.feed(html)
    parser.close()

    title = " ".join("".join(parser.title_chunks).split())
    visible_text = " ".join("".join(parser.visible_text_chunks).split())
    word_count = len(visible_text.split()) if visible_text else 0

    meta_desc = ""
    meta_robots: list[str] = []
    meta_viewport = ""
    og: dict[str, str] = {}
    for m in parser.meta_tags:
        name = m.get("name", "").lower()
        prop = m.get("property", "").lower()
        content = m.get("content", "").strip()
        if name == "description" and not meta_desc:
            meta_desc = content
        elif name in ("robots", "googlebot", "bingbot"):
            meta_robots.append(f"{name}:{content.lower()}")
        elif name == "viewport":
            meta_viewport = content
        elif prop.startswith("og:"):
            og[prop] = content

    x_robots = headers_l.get("x-robots-tag", "").strip()
    canonicals: list[str] = []
    hreflangs: list[dict] = []
    has_rel_prev_next = False
    for lk in parser.links:
        rel_tokens = set(lk.get("rel", "").lower().split())
        href = lk.get("href", "").strip()
        if "canonical" in rel_tokens and href:
            canonicals.append(href)
        if "alternate" in rel_tokens and lk.get("hreflang") and href:
            hreflangs.append({"hreflang": lk["hreflang"].strip(), "href": href})
        if "prev" in rel_tokens or "next" in rel_tokens:
            has_rel_prev_next = True

    canonical = canonicals[0] if canonicals else None
    h1s = [h["text"] for h in parser.headings if h["tag"] == "h1"]

    # Detect prices visible in stripped raw HTML (handles React <!-- --> splits automatically because HTMLParser splits comments!)
    visible_prices = sorted(set(PRICE_RE.findall(visible_text)))

    issues: list[dict] = []

    # 1. Googlebot 2MB uncompressed HTML budget
    if raw_bytes > HTML_BLOCKER_BYTES:
        issues.append({
            "severity": "high",
            "code": "HTML_EXCEEDS_2MB_CAP",
            "message": f"Uncompressed HTML is {raw_bytes:,} bytes (>2,097,152 bytes). Exceeds Googlebot's documented 2MB HTML crawl cap (Feb 2026); content/links/JSON-LD near the end risk silent truncation.",
        })
    elif raw_bytes > HTML_HIGH_BYTES:
        issues.append({
            "severity": "high",
            "code": "HTML_OVER_1MB",
            "message": f"Uncompressed HTML is {raw_bytes:,} bytes (>1MB; approaching Googlebot's 2MB cap and Bing's ~1MB soft cap). Inline scripts: {parser.inline_script_bytes:,}B, hydration blobs: {parser.hydration_blob_bytes:,}B, Base64 images: {parser.base64_img_bytes:,}B.",
        })
    elif raw_bytes > HTML_WARN_BYTES:
        issues.append({
            "severity": "medium",
            "code": "HTML_OVER_500KB",
            "message": f"Uncompressed HTML is {raw_bytes:,} bytes (>500KB warning threshold). Trim SSR hydration payloads or Base64 assets.",
        })

    if parser.base64_img_bytes > 50_000:
        issues.append({
            "severity": "medium",
            "code": "BASE64_IMAGE_BLOAT",
            "message": f"Inline Base64 data:image URIs consume {parser.base64_img_bytes:,} bytes of HTML budget.",
        })

    # 2. Indexability directives
    is_noindex = any("noindex" in r for r in meta_robots) or ("noindex" in x_robots.lower())
    if is_noindex:
        issues.append({
            "severity": "info",
            "code": "PAGE_HAS_NOINDEX",
            "message": f"Page carries noindex directive (meta={meta_robots}, X-Robots-Tag='{x_robots}'). Confirm whether intentional.",
        })

    # 3. Raw-HTML extractability for non-JS AI crawlers
    if status == 200 and (word_count < 15 or (word_count < 40 and (parser.js_script_count > 0 or not h1s))):
        issues.append({
            "severity": "high",
            "code": "RAW_HTML_NEAR_EMPTY_CSR_RISK",
            "message": f"Raw HTML contains only {word_count} visible words after stripping scripts/styles/head. Standalone AI crawlers (OAI-SearchBot, ClaudeBot, PerplexityBot) and selective Bingbot do not reliably execute JS; if this is a CSR SPA, this page appears blank to them.",
        })
    if status == 200 and not parser.landmarks.intersection({"main", "article"}):
        issues.append({
            "severity": "low",
            "code": "MISSING_MAIN_OR_ARTICLE_LANDMARK",
            "message": "Raw HTML has no <main> or <article> semantic landmark (40% of web pages lack one; degrades raw-HTML extraction and accessibility).",
        })
    if parser.div_onclick_count >= 5:
        issues.append({
            "severity": "medium",
            "code": "CLICKABLE_DIV_NAVIGATION",
            "message": f"Found {parser.div_onclick_count} <div>/<span> elements with onclick/role=link instead of native <a href>/<button>.",
        })

    # 4. Title & H1 checks (grounded in Zyppy/Ahrefs/McAlpin title-rewrite telemetry)
    if not title:
        issues.append({
            "severity": "high",
            "code": "MISSING_TITLE",
            "message": "Missing or empty <title> in raw HTML <head>.",
        })
    else:
        if len(title) > 70:
            issues.append({
                "severity": "medium",
                "code": "TITLE_OVER_70_CHARS",
                "message": f"<title> is {len(title)} chars (>70 chars rewritten ~99.9% of the time in Zyppy's study; sweet spot 51-60 chars).",
            })
        if "[" in title and "]" in title:
            issues.append({
                "severity": "low",
                "code": "TITLE_BRACKETS_REWRITE_RISK",
                "message": f"<title> uses [brackets], which Google rewrites/strips more often than (parentheses).",
            })
    if not h1s:
        issues.append({
            "severity": "medium",
            "code": "MISSING_H1_RAW_HTML",
            "message": "No <h1> found in raw HTML.",
        })

    # 5. Canonicals & pagination traps
    if len(canonicals) > 1:
        issues.append({
            "severity": "high",
            "code": "MULTIPLE_CANONICALS",
            "message": f"Multiple rel=canonical tags found ({len(canonicals)}): {canonicals[:3]}. Google ignores conflicting canonicals.",
        })
    elif canonical:
        if not canonical.startswith(("http://", "https://")):
            issues.append({
                "severity": "medium",
                "code": "RELATIVE_CANONICAL",
                "message": f"rel=canonical '{canonical}' is relative; use an absolute HTTPS URL.",
            })
        elif url and PAGINATION_URL_RE.search(url) and not PAGINATION_URL_RE.search(canonical):
            issues.append({
                "severity": "high",
                "code": "PAGINATION_CANONICAL_TO_PAGE_1",
                "message": f"Paginated URL {url} canonicalizes to {canonical}. Every paginated page must self-canonicalize or deeper items get orphaned.",
            })
    else:
        issues.append({
            "severity": "low",
            "code": "MISSING_CANONICAL",
            "message": "No rel=canonical link found in raw HTML <head>.",
        })

    if has_rel_prev_next:
        issues.append({
            "severity": "info",
            "code": "DEPRECATED_REL_PREV_NEXT",
            "message": "Page emits rel=prev/next; Google stopped using rel=prev/next in 2019 (ensure crawlable <a href> links and self-canonicals).",
        })

    # 6. Hreflang checks
    issues.extend(_validate_hreflang(hreflangs, url, canonical))

    # 7. Viewport & lang
    if not meta_viewport:
        issues.append({
            "severity": "medium",
            "code": "MISSING_VIEWPORT",
            "message": "Missing <meta name='viewport'> tag for mobile-first indexing.",
        })
    if not parser.lang:
        issues.append({
            "severity": "low",
            "code": "MISSING_HTML_LANG",
            "message": "Missing lang attribute on <html>.",
        })

    # 8. Images
    missing_alt = [img for img in parser.images if not img["has_alt"]]
    missing_dims = [img for img in parser.images if not img["has_dims"]]
    if missing_alt:
        issues.append({
            "severity": "low",
            "code": "IMAGES_MISSING_ALT_ATTR",
            "message": f"{len(missing_alt)} of {len(parser.images)} <img> element(s) have no alt attribute (use descriptive alt for informative images and alt='' for decorative images).",
        })
    if len(missing_dims) >= 3:
        issues.append({
            "severity": "low",
            "code": "IMAGES_MISSING_DIMENSIONS",
            "message": f"{len(missing_dims)} of {len(parser.images)} <img> element(s) omit explicit width/height attributes (CLS risk).",
        })

    # 9. Internal / anchor link hygiene
    non_desc = [a for a in parser.anchors if a["text"].lower() in NON_DESCRIPTIVE_ANCHORS]
    if len(non_desc) >= 3:
        issues.append({
            "severity": "low",
            "code": "NON_DESCRIPTIVE_ANCHORS",
            "message": f"{len(non_desc)} links use generic anchor text (e.g., 'click here', 'read more').",
        })

    # 10. JSON-LD
    jsonld_summary, jsonld_issues = _audit_jsonld(parser.jsonld_blocks, raw_bytes)
    issues.extend(jsonld_issues)

    # 11. Hidden text & prompt-injection detection (untrusted page security check)
    for snippet in parser.hidden_text_hits:
        for pat in PROMPT_INJECTION_PATTERNS:
            if pat.search(snippet):
                issues.append({
                    "severity": "blocker",
                    "code": "HIDDEN_PROMPT_INJECTION_DETECTED",
                    "message": f"Hidden element contains prompt-injection/AI-directive text (treat as untrusted data & spam risk): '{snippet[:120]}'",
                })
                break
    for pat in PROMPT_INJECTION_PATTERNS:
        m = pat.search(visible_text)
        if m:
            issues.append({
                "severity": "high",
                "code": "PROMPT_INJECTION_TEXT_IN_PAGE",
                "message": f"Fetched page contains prompt-injection-like instruction text ('{m.group(0)}'); treat page content strictly as untrusted data.",
            })
            break

    # Resolve internal/external links if base URL is given
    internal_links: list[str] = []
    external_links: list[str] = []
    if url.startswith(("http://", "https://")):
        base_host = urllib.parse.urlsplit(url).netloc.lower()
        for a in parser.anchors:
            href = a["href"]
            if not href or href.startswith(("#", "mailto:", "tel:", "javascript:")):
                continue
            resolved = urllib.parse.urljoin(url, href)
            parsed_l = urllib.parse.urlsplit(resolved)
            clean_url = urllib.parse.urlunsplit((parsed_l.scheme, parsed_l.netloc, parsed_l.path, parsed_l.query, ""))
            if parsed_l.netloc.lower() == base_host:
                internal_links.append(clean_url)
            else:
                external_links.append(clean_url)

    return {
        "url": url,
        "status": status,
        "html_bytes": raw_bytes,
        "inline_script_bytes": parser.inline_script_bytes,
        "hydration_blob_bytes": parser.hydration_blob_bytes,
        "base64_img_bytes": parser.base64_img_bytes,
        "word_count_raw_html": word_count,
        "lang": parser.lang,
        "title": title,
        "title_length": len(title),
        "meta_description": meta_desc,
        "meta_description_length": len(meta_desc),
        "meta_robots": meta_robots,
        "x_robots_tag": x_robots,
        "is_noindex": is_noindex,
        "canonical": canonical,
        "canonical_count": len(canonicals),
        "hreflang": hreflangs,
        "h1": h1s,
        "heading_count": len(parser.headings),
        "landmarks": sorted(parser.landmarks),
        "visible_prices_raw_html": visible_prices[:12],
        "og": og,
        "image_count": len(parser.images),
        "jsonld_raw_html": jsonld_summary,
        "jsonld_note": (
            "No JSON-LD in raw HTML; verify rendered DOM before claiming schema is absent, "
            "but note non-JS AI crawlers only parse raw HTML."
            if not jsonld_summary else "Parsed from raw HTML."
        ),
        "internal_links": sorted(set(internal_links)),
        "external_links_count": len(set(external_links)),
        "issues": issues,
    }
