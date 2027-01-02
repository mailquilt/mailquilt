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

# Real Schema.org @type values retired from Google Search rich results (as of Dec 31, 2026).
# (Other retired Google features like Sitelinks Searchbox, Estimated Salary, and Practice Problems
# are matched by their real Schema.org types/properties inside _audit_jsonld.)
RETIRED_GOOGLE_SCHEMA: dict[str, str] = {
    "FAQPage": "Google retired FAQ rich results for all sites on May 7, 2026 (Ahrefs May 2026 test also found no AI citation lift).",
    "HowTo": "Google retired HowTo rich results on Sep 14, 2023.",
    "ClaimReview": "Retired from Google Search rich results (2025-2026).",
    "SpecialAnnouncement": "Retired from Google Search rich results (2025-2026).",
    "Quiz": "Practice Problems rich results retired from Google Search (2025-2026).",
}

# Valid ISO 639-1 two-letter language code + optional ISO 15924 script + optional ISO 3166-1 Alpha-2 region.
# Google does NOT support numeric UN M.49 regions (e.g., es-419) or non-ISO region codes (UK, EU, UN).
INVALID_HREFLANG_REGIONS = {"uk", "eu", "un", "en"}
ISO_LANG_RE = re.compile(r"^[a-z]{2}(?:-[a-z]{4})?(?:-[a-z]{2})?$", re.I)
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
CJK_CHAR_RE = re.compile(r"[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]")
# Matches paginated page >= 2 across ?page=2, &p=2, /page/2, /page/2/index.html, /page-2, -page-2 (ignores ?page=1).
PAGINATION_URL_RE = re.compile(
    r"(?:[?&](?:page|p)=(?:[2-9]|\d{2,})(?:&|$)|[/\-]page[/\-](?:[2-9]|\d{2,})(?:/index\.html?|\.html?|/)?(?:[?#]|$))",
    re.I,
)

# Exact zero-value CSS hidden detectors (allows !important; does not false-match font-size: 0.875rem or opacity: 0.95).
HIDDEN_STYLE_RE = re.compile(
    r"(?:^|;)\s*(?:font-size\s*:\s*0(?:\.0+)?(?:px|em|rem|%|pt|vw|vh)?|opacity\s*:\s*0(?:\.0+)?|visibility\s*:\s*hidden)(?:\s*!important)?\s*(?:;|$)",
    re.I,
)
DISPLAY_NONE_RE = re.compile(r"(?:^|;)\s*display\s*:\s*none(?:\s*!important)?\s*(?:;|$)", re.I)
NOINDEX_EXACT_RE = re.compile(r"^(?:noindex|none)$", re.I)
SEARCH_ROBOTS_BOTS = {"googlebot", "bingbot", "googlebot-news", "all"}
ROBOTS_PARAM_DIRECTIVES = {"max-snippet", "max-image-preview", "max-video-preview", "unavailable_after"}
TRACKING_PARAMS = {"utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content", "gclid", "fbclid", "msclkid", "ref"}
STAGING_SUFFIXES = (".vercel.app", ".pages.dev", ".netlify.app")
STAGING_LABEL_RE = re.compile(r"(?:^|\.)(?:staging|preview|dev)\.", re.I)


def _is_staging_host(host: str) -> bool:
    clean = host.split(":", 1)[0].strip().lower()
    if not clean:
        return False
    if clean.endswith(STAGING_SUFFIXES):
        return True
    return clean.count(".") >= 2 and bool(STAGING_LABEL_RE.search(clean))

VOID_TAGS = {
    "area", "base", "br", "col", "embed", "hr", "img", "input",
    "link", "meta", "param", "source", "track", "wbr",
}
BODY_ONLY_TAGS = {
    "body", "main", "article", "section", "header", "footer", "nav", "aside",
    "div", "p", "h1", "h2", "h3", "h4", "h5", "h6", "ul", "ol", "table", "form",
}
AUTO_CLOSE_P_TAGS = {
    "address", "article", "aside", "blockquote", "div", "dl", "fieldset", "footer",
    "form", "h1", "h2", "h3", "h4", "h5", "h6", "header", "hr", "main", "nav",
    "ol", "p", "pre", "section", "table", "ul",
}
BLOCK_SEP_TAGS = {
    "p", "div", "section", "article", "main", "header", "footer", "nav", "aside",
    "li", "ul", "ol", "tr", "td", "th", "br", "hr", "h1", "h2", "h3", "h4", "h5", "h6",
    "dt", "dd", "blockquote", "pre",
}


class _PageParser(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.lang: str | None = None
        self.base_href: str | None = None
        self.in_head = False
        self.in_title = False
        self.title_chunks: list[str] = []
        self.meta_tags: list[dict[str, str]] = []
        self.meta_refresh: list[str] = []
        self.links: list[dict[str, str]] = []
        self.anchors: list[dict[str, str]] = []
        self.headings: list[dict[str, str]] = []
        self.images: list[dict[str, str]] = []
        self.jsonld_blocks: list[dict] = []
        self.landmarks: set[str] = set()
        self.div_onclick_count = 0
        self.hidden_text_hits: list[str] = []
        self.comments: list[str] = []
        self.base64_img_bytes = 0
        self.inline_script_bytes = 0
        self.hydration_blob_bytes = 0
        self.js_script_count = 0
        self.visible_text_chunks: list[str] = []
        self.main_text_chunks: list[str] = []
        self.element_ids: set[str] = set()

        self._skip_depth = 0
        self._svg_depth = 0
        self._chrome_depth = 0
        self._main_depth = 0
        self._in_script = False
        self._script_is_jsonld = False
        self._script_in_head = False
        self._script_chunks: list[str] = []
        self._script_offset = 0
        self._current_heading: tuple[str, list[str]] | None = None
        self._current_anchor: dict | None = None
        self._tag_stack: list[tuple[str, bool]] = []
        self._hidden_depth = 0
        self._hidden_chunks: list[str] = []

    def _pop_one(self) -> None:
        if not self._tag_stack:
            return
        ptag, phidden = self._tag_stack.pop()
        if ptag in ("nav", "header", "footer"):
            self._chrome_depth = max(0, self._chrome_depth - 1)
        elif ptag in ("main", "article"):
            self._main_depth = max(0, self._main_depth - 1)
        elif ptag == "svg":
            self._svg_depth = max(0, self._svg_depth - 1)
        if phidden:
            self._hidden_depth = max(0, self._hidden_depth - 1)
            if self._hidden_depth == 0 and self._hidden_chunks:
                snippet = " ".join("".join(self._hidden_chunks).split())
                if snippet:
                    self.hidden_text_hits.append(snippet[:300])
                self._hidden_chunks = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        t = tag.lower()
        attr_map = {k.lower(): (v or "") for k, v in attrs}

        # HTML5 implicit close rules for <p> and <li> prevent unclosed tags from drifting hidden-element state.
        if t in AUTO_CLOSE_P_TAGS and self._tag_stack and self._tag_stack[-1][0] == "p":
            self._pop_one()
        elif t == "li" and self._tag_stack and self._tag_stack[-1][0] == "li":
            self._pop_one()

        # HTML5 optional </head> end tag: entering <body> or any body-only element exits <head>.
        if self.in_head and t in BODY_ONLY_TAGS:
            self.in_head = False

        if attr_map.get("id"):
            self.element_ids.add(attr_map["id"].strip())
        if t == "a" and attr_map.get("name"):
            self.element_ids.add(attr_map["name"].strip())

        if t == "html" and "lang" in attr_map:
            self.lang = attr_map["lang"].strip()
        elif t == "head":
            self.in_head = True
        elif t == "base" and attr_map.get("href") and not self.base_href:
            self.base_href = attr_map["href"].strip()
        elif t == "title" and self._svg_depth == 0:
            self.in_title = True
        elif t == "meta":
            self.meta_tags.append(attr_map)
            if attr_map.get("http-equiv", "").lower() == "refresh" and attr_map.get("content"):
                self.meta_refresh.append(attr_map["content"].strip())
        elif t == "link":
            self.links.append(attr_map)
        elif t in ("main", "article", "nav", "header", "footer"):
            self.landmarks.add(t)
            if t in ("nav", "header", "footer"):
                self._chrome_depth += 1
            elif t in ("main", "article"):
                self._main_depth += 1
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
                "in_chrome": self._chrome_depth > 0,
                "text_chunks": [],
            }
        elif t in ("h1", "h2", "h3", "h4", "h5", "h6"):
            self._current_heading = (t, [])

        if t in BLOCK_SEP_TAGS and self._skip_depth == 0 and not self.in_head and self._hidden_depth == 0:
            self.visible_text_chunks.append(" ")
            if self._main_depth > 0 and self._chrome_depth == 0:
                self.main_text_chunks.append(" ")

        if t in ("script", "style", "noscript", "template", "svg"):
            self._skip_depth += 1
            if t == "svg":
                self._svg_depth += 1
            if t == "script":
                self._in_script = True
                script_type = attr_map.get("type", "").lower().strip()
                script_mime = script_type.split(";", 1)[0].strip()
                self._script_is_jsonld = script_mime == "application/ld+json"
                if script_mime in ("", "text/javascript", "application/javascript", "module"):
                    self.js_script_count += 1
                self._script_in_head = self.in_head
                self._script_chunks = []
                line, _col = self.getpos()
                self._script_offset = line

        if t not in VOID_TAGS:
            style = attr_map.get("style", "")
            is_hidden = (
                "hidden" in attr_map
                or bool(HIDDEN_STYLE_RE.search(style))
                or (bool(DISPLAY_NONE_RE.search(style)) and t in ("div", "p", "span", "section", "article", "aside", "li", "td"))
            )
            self._tag_stack.append((t, is_hidden))
            if is_hidden:
                self._hidden_depth += 1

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
                "in_chrome": self._current_anchor["in_chrome"],
                "text": text,
            })
            self._current_anchor = None
        elif self._current_heading is not None and t == self._current_heading[0]:
            text = " ".join("".join(self._current_heading[1]).split())
            self.headings.append({"tag": t, "text": text})
            self._current_heading = None

        if t in BLOCK_SEP_TAGS and self._skip_depth == 0 and not self.in_head and self._hidden_depth == 0:
            self.visible_text_chunks.append(" ")
            if self._main_depth > 0 and self._chrome_depth == 0:
                self.main_text_chunks.append(" ")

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

        # Unwind tag stack to the nearest matching open tag (without crossing body/html on stray end tags).
        for idx in range(len(self._tag_stack) - 1, -1, -1):
            open_tag = self._tag_stack[idx][0]
            if open_tag == t:
                for _ in range(len(self._tag_stack) - idx):
                    self._pop_one()
                break
            if open_tag in ("body", "html") and t not in ("body", "html"):
                break

    def handle_data(self, data: str) -> None:
        if self.in_title:
            self.title_chunks.append(data)
        if self._in_script:
            self._script_chunks.append(data)
            return
        if self._skip_depth > 0 or self.in_head:
            return
        if self._hidden_depth > 0:
            self._hidden_chunks.append(data)
            return
        if self._current_heading is not None:
            self._current_heading[1].append(data)
        if self._current_anchor is not None:
            self._current_anchor["text_chunks"].append(data)
        self.visible_text_chunks.append(data)
        if self._main_depth > 0 and self._chrome_depth == 0:
            self.main_text_chunks.append(data)

    def handle_comment(self, data: str) -> None:
        c = " ".join(data.split())
        if c:
            self.comments.append(c[:300])

    def close(self) -> None:
        super().close()
        if self._hidden_chunks:
            snippet = " ".join("".join(self._hidden_chunks).split())
            if snippet:
                self.hidden_text_hits.append(snippet[:300])
            self._hidden_chunks = []


def _parse_http_link_header(link_header: str) -> tuple[list[str], list[dict]]:
    """Parse RFC 8288 HTTP Link headers for rel=canonical and rel=alternate hreflang."""
    canonicals: list[str] = []
    hreflangs: list[dict] = []
    if not link_header:
        return canonicals, hreflangs
    for entry in re.split(r",\s*(?=<)", link_header):
        m_url = re.match(r"^\s*<([^>]+)>", entry)
        if not m_url:
            continue
        href = m_url.group(1).strip()
        params_raw = entry[m_url.end():]
        rel_m = re.search(r';\s*rel\s*=\s*"?([^";]+)"?', params_raw, re.I)
        if not rel_m:
            continue
        rel_tokens = set(rel_m.group(1).lower().split())
        if "canonical" in rel_tokens and href:
            canonicals.append(href)
        if "alternate" in rel_tokens and href:
            hl_m = re.search(r';\s*hreflang\s*=\s*"?([^";]+)"?', params_raw, re.I)
            if hl_m:
                hreflangs.append({"hreflang": hl_m.group(1).strip(), "href": href})
    return canonicals, hreflangs


def _eval_robots_noindex(meta_robots: list[str], x_robots: str) -> tuple[bool, list[str]]:
    """Return (is_global_or_search_noindex, bot_scoped_directives).

    Respects bare 'none' (== noindex, nofollow), ignores 'max-image-preview:none',
    resets bot scope across newline-separated X-Robots-Tag header lines, and avoids
    flagging AI-training-only headers like 'X-Robots-Tag: GPTBot: noindex' as global deindexation.
    """
    is_noindex = False
    bot_scoped: list[str] = []

    for entry in meta_robots:
        name, _, val = entry.partition(":")
        if name not in ("robots", "googlebot", "bingbot"):
            continue
        for tok in val.split(","):
            t = tok.strip()
            if NOINDEX_EXACT_RE.match(t):
                is_noindex = True

    if x_robots:
        for header_line in x_robots.splitlines():
            current_bot: str | None = None
            for part in header_line.split(","):
                seg = part.strip()
                if not seg:
                    continue
                m_bot = re.match(r"^([a-z0-9_-]+)\s*:\s*(.+)$", seg, re.I)
                if m_bot:
                    bot_tok = m_bot.group(1).lower()
                    directive = m_bot.group(2).strip()
                    if bot_tok in ROBOTS_PARAM_DIRECTIVES:
                        # Parameterized directives like max-image-preview:none are never noindex.
                        continue
                    current_bot = bot_tok
                    bot_scoped.append(f"{bot_tok}:{directive.lower()}")
                    if bot_tok in SEARCH_ROBOTS_BOTS and NOINDEX_EXACT_RE.match(directive):
                        is_noindex = True
                else:
                    if current_bot is None or current_bot in SEARCH_ROBOTS_BOTS:
                        if NOINDEX_EXACT_RE.match(seg):
                            is_noindex = True
                    else:
                        bot_scoped.append(f"{current_bot}:{seg.lower()}")

    return is_noindex, bot_scoped


def _flatten_jsonld_nodes(obj: object) -> list[dict]:
    """Flatten top-level, @graph, and nested typed Schema.org nodes (e.g., mainEntity, publisher)."""
    nodes: list[dict] = []

    def _walk(item: object, is_top: bool = False) -> None:
        if isinstance(item, list):
            for el in item:
                _walk(el, is_top)
        elif isinstance(item, dict):
            if "@graph" in item and isinstance(item["@graph"], list):
                for el in item["@graph"]:
                    _walk(el, True)
                return
            if is_top or "@type" in item:
                nodes.append(item)
            for k, v in item.items():
                if k in ("@context", "@id", "@type"):
                    continue
                if isinstance(v, (dict, list)):
                    _walk(v, False)

    _walk(obj, True)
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

    defined_ids: set[str] = set()
    ref_ids: set[str] = set()
    website_names: set[str] = set()
    app_names: set[str] = set()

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

        _collect_id_refs(data, ref_ids, defined_ids, is_root_node=True)
        nodes = _flatten_jsonld_nodes(data)
        for node in nodes:
            raw_type = node.get("@type", "")
            types = raw_type if isinstance(raw_type, list) else ([raw_type] if raw_type else [])
            node_name = node.get("name")
            if isinstance(node_name, str) and node_name.strip():
                if "WebSite" in types:
                    website_names.add(node_name.strip())
                if "SoftwareApplication" in types or "WebApplication" in types:
                    app_names.add(node_name.strip())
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
                if t == "WebSite":
                    pot = node.get("potentialAction")
                    pots = pot if isinstance(pot, list) else ([pot] if isinstance(pot, dict) else [])
                    if any(isinstance(p, dict) and p.get("@type") == "SearchAction" for p in pots):
                        issues.append({
                            "severity": "info",
                            "code": "SCHEMA_RETIRED_GOOGLE_RICH_RESULT",
                            "message": f"WebSite.potentialAction SearchAction (line {blk['line']}): Google retired the Sitelinks Searchbox rich result in Nov 2024 (keep WebSite.name for Site Names).",
                        })
                if t == "Occupation" and "estimatedSalary" in node:
                    issues.append({
                        "severity": "info",
                        "code": "SCHEMA_RETIRED_GOOGLE_RICH_RESULT",
                        "message": f"Occupation.estimatedSalary (line {blk['line']}): Google retired Estimated Salary rich results (2025-2026).",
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

    if website_names and app_names:
        ws_l = {n.lower() for n in website_names}
        app_l = {n.lower() for n in app_names}
        if not ws_l.intersection(app_l):
            issues.append({
                "severity": "medium",
                "code": "SCHEMA_ENTITY_NAME_MISMATCH",
                "message": (
                    f"WebSite.name ({sorted(website_names)}) differs from SoftwareApplication/WebApplication.name "
                    f"({sorted(app_names)}); align product/site naming to avoid multi-product entity collision."
                ),
            })

    dangling = sorted(ref_ids - defined_ids)
    if dangling:
        issues.append({
            "severity": "info",
            "code": "SCHEMA_EXTERNAL_OR_DANGLING_ID_REFS",
            "message": f"JSON-LD references @id(s) not defined on this page: {', '.join(dangling[:5])} (fine if defined on canonical homepage/author page; verify consistency).",
        })

    return parsed_summary, issues


def _local_path_to_route(page_url: str) -> str:
    clean = re.sub(
        r"^(?:.*/)?(?:dist|build|out|_site|public)/",
        "/",
        page_url.replace("\\", "/"),
    )
    if clean.endswith("/index.html"):
        clean = clean[: -len("index.html")]
    elif clean.endswith(".html"):
        clean = clean[: -len(".html")]
    return clean.rstrip("/") or "/"


def _validate_hreflang(hreflangs: list[dict], page_url: str, canonical: str | None) -> list[dict]:
    issues: list[dict] = []
    if not hreflangs:
        return issues

    seen_codes: set[str] = set()
    dup_codes: set[str] = set()
    self_found = False
    has_x_default = False
    norm_page = page_url.rstrip("/")

    for hl in hreflangs:
        code = hl["hreflang"]
        code_l = code.lower()
        href = hl["href"]
        if code_l in seen_codes and code_l not in dup_codes:
            dup_codes.add(code_l)
            issues.append({
                "severity": "medium",
                "code": "HREFLANG_DUPLICATE_CODE",
                "message": f"Duplicate hreflang code '{code}' declared multiple times on {page_url}.",
            })
        seen_codes.add(code_l)

        if code_l == "x-default":
            has_x_default = True
        else:
            if not ISO_LANG_RE.match(code):
                issues.append({
                    "severity": "high",
                    "code": "HREFLANG_INVALID_CODE",
                    "message": f"Invalid hreflang '{code}' -> {href}. Use ISO 639-1 2-letter language + optional ISO 15924 script + optional ISO 3166-1 Alpha-2 region (Google does not support UN M.49 codes like es-419).",
                })
            parts = code.split("-")
            if len(parts) >= 2 and parts[-1].lower() in INVALID_HREFLANG_REGIONS:
                issues.append({
                    "severity": "high",
                    "code": "HREFLANG_INVALID_REGION",
                    "message": f"Invalid hreflang region in '{code}' (e.g., use 'GB' not 'UK'; 'EU'/'UN' are unsupported by Google).",
                })
            elif code_l == "es-la":
                issues.append({
                    "severity": "low",
                    "code": "HREFLANG_SUSPICIOUS_REGION",
                    "message": "hreflang 'es-LA' targets Spanish in Laos (ISO 3166-1 'LA'); for Latin America use country codes (es-MX, es-AR) or generic 'es'.",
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
        canon_path = urllib.parse.urlsplit(canonical).path.rstrip("/") or "/"
        if page_url.startswith(("http://", "https://")):
            if canonical.rstrip("/") != norm_page:
                issues.append({
                    "severity": "blocker",
                    "code": "HREFLANG_CONFLICTS_WITH_CANONICAL",
                    "message": f"Localized page {page_url} declares hreflang alternates while canonical points to {canonical}; every locale must self-canonicalize.",
                })
        else:
            clean_local = _local_path_to_route(page_url)
            if clean_local and canon_path != clean_local:
                issues.append({
                    "severity": "blocker",
                    "code": "HREFLANG_CONFLICTS_WITH_CANONICAL",
                    "message": f"Localized built page {page_url} declares hreflang alternates while canonical points to {canonical} (expected path '{clean_local}'); every locale must self-canonicalize.",
                })
    return issues


def _count_words(text: str) -> int:
    """Count words across both space-delimited scripts and CJK/Hangul scripts."""
    if not text:
        return 0
    cjk_chars = len(CJK_CHAR_RE.findall(text))
    non_cjk = CJK_CHAR_RE.sub(" ", text)
    latin_words = len(non_cjk.split())
    return latin_words + (cjk_chars + 1) // 2


def audit_html(
    html: str,
    url: str = "",
    headers: dict[str, str] | None = None,
    status: int = 200,
    include_link_graph: bool = False,
) -> dict:
    """Analyze a single raw HTML document and its HTTP headers for SEO & AI extractability."""
    headers_l = {k.lower(): v for k, v in (headers or {}).items()}
    raw_bytes = len(html.encode("utf-8", errors="ignore"))

    parser = _PageParser()
    parser.feed(html)
    parser.close()

    title = " ".join("".join(parser.title_chunks).split())
    visible_text = " ".join("".join(parser.visible_text_chunks).split())
    main_text = " ".join("".join(parser.main_text_chunks).split())
    word_count = _count_words(visible_text)
    main_word_count = _count_words(main_text)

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
    http_canonicals, http_hreflangs = _parse_http_link_header(headers_l.get("link", ""))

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

    for hc in http_canonicals:
        if hc not in canonicals:
            canonicals.append(hc)
    existing_hl = {(h["hreflang"].lower(), h["href"]) for h in hreflangs}
    for hhl in http_hreflangs:
        if (hhl["hreflang"].lower(), hhl["href"]) not in existing_hl:
            hreflangs.append(hhl)

    canonical = canonicals[0] if canonicals else None
    h1s = [h["text"] for h in parser.headings if h["tag"] == "h1"]

    # Detect prices visible in stripped raw HTML (handles React <!-- --> splits automatically)
    visible_prices = sorted(set(PRICE_RE.findall(visible_text)))

    issues: list[dict] = []

    # 1. Googlebot 2MB uncompressed HTML budget (aligned with ledger-and-rubric.md)
    if raw_bytes > HTML_BLOCKER_BYTES:
        issues.append({
            "severity": "high",
            "code": "HTML_EXCEEDS_2MB_CAP",
            "message": f"Uncompressed HTML is {raw_bytes:,} bytes (>2,097,152 bytes). Exceeds Googlebot's documented 2MB HTML crawl cap (Feb 2026); content/links/JSON-LD near the end risk silent truncation.",
        })
    elif raw_bytes > HTML_HIGH_BYTES:
        issues.append({
            "severity": "medium",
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

    # 2. Indexability directives (supports 'none' and ignores AI-training-only bot scopes like GPTBot: noindex)
    is_noindex, bot_scoped_x_robots = _eval_robots_noindex(meta_robots, x_robots)
    if is_noindex:
        issues.append({
            "severity": "info",
            "code": "PAGE_HAS_NOINDEX",
            "message": f"Page carries noindex directive (meta={meta_robots}, X-Robots-Tag='{x_robots}'). Confirm whether intentional.",
        })

    # 2b. Meta http-equiv="refresh" redirect detection
    for mr in parser.meta_refresh:
        if "url=" in mr.lower():
            issues.append({
                "severity": "high",
                "code": "META_REFRESH_REDIRECT",
                "message": f"Page emits <meta http-equiv='refresh' content='{mr}'>; use server-side 301/308 redirects instead of meta refresh.",
            })

    # 3. Raw-HTML extractability for non-JS AI crawlers (including empty <main>/<article> behind nav/footer chrome)
    csr_empty_whole = word_count < 15 or (word_count < 40 and (parser.js_script_count > 0 or not h1s))
    csr_empty_main = bool(parser.landmarks.intersection({"main", "article"})) and main_word_count < 15 and parser.js_script_count > 0
    if status == 200 and (csr_empty_whole or csr_empty_main):
        detail = (
            f"Raw HTML contains only {word_count} visible words"
            if csr_empty_whole
            else f"<main>/<article> contains only {main_word_count} visible words (behind {word_count} total chrome words)"
        )
        issues.append({
            "severity": "high",
            "code": "RAW_HTML_NEAR_EMPTY_CSR_RISK",
            "message": f"{detail} after stripping scripts/styles/head. Standalone AI crawlers (OAI-SearchBot, Claude-SearchBot, PerplexityBot) and selective Bingbot do not reliably execute JS; if this is a CSR SPA, this page appears blank to them.",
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

    # 4. Title & H1 checks
    if not title:
        issues.append({
            "severity": "high",
            "code": "MISSING_TITLE",
            "message": "Missing or empty <title> in raw HTML <head>.",
        })
    else:
        if len(title) > 70:
            issues.append({
                "severity": "low",
                "code": "TITLE_OVER_70_CHARS",
                "message": f"<title> is {len(title)} chars (>70 chars rewritten frequently in Zyppy's study; target ~51-60 chars).",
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
    is_paginated_bad = False
    if len(canonicals) > 1:
        issues.append({
            "severity": "high",
            "code": "MULTIPLE_CANONICALS",
            "message": f"Multiple rel=canonical tags/headers found ({len(canonicals)}): {canonicals[:3]}. Google ignores conflicting canonicals.",
        })
    elif canonical:
        if not canonical.startswith(("http://", "https://")):
            issues.append({
                "severity": "medium",
                "code": "RELATIVE_CANONICAL",
                "message": f"rel=canonical '{canonical}' is relative; use an absolute HTTPS URL.",
            })
        else:
            c_sp = urllib.parse.urlsplit(canonical)
            c_host = c_sp.netloc.lower()
            c_params = {k.lower() for k, _ in urllib.parse.parse_qsl(c_sp.query)}

            if url and PAGINATION_URL_RE.search(url) and not PAGINATION_URL_RE.search(canonical):
                is_paginated_bad = True
                issues.append({
                    "severity": "high",
                    "code": "PAGINATION_CANONICAL_TO_PAGE_1",
                    "message": f"Paginated URL {url} canonicalizes to {canonical}. Every paginated page must self-canonicalize or deeper items get orphaned.",
                })

            if c_params.intersection(TRACKING_PARAMS):
                bad_p = sorted(c_params.intersection(TRACKING_PARAMS))
                issues.append({
                    "severity": "medium",
                    "code": "CANONICAL_HAS_TRACKING_PARAMS",
                    "message": f"rel=canonical '{canonical}' includes tracking parameter(s): {', '.join(bad_p)}.",
                })

            if _is_staging_host(c_host):
                is_live_staging = url.startswith(("http://", "https://")) and urllib.parse.urlsplit(url).netloc.lower() == c_host
                if not is_live_staging:
                    issues.append({
                        "severity": "blocker",
                        "code": "CANONICAL_POINTS_TO_STAGING",
                        "message": f"rel=canonical '{canonical}' points to a staging/preview host ({c_host}).",
                    })

            if url.startswith(("http://", "https://")):
                u_sp = urllib.parse.urlsplit(url)
                u_host = u_sp.netloc.lower()
                if u_sp.scheme == "https" and c_sp.scheme == "http":
                    issues.append({
                        "severity": "high",
                        "code": "CANONICAL_HTTP_ON_HTTPS",
                        "message": f"HTTPS page {url} emits an HTTP canonical '{canonical}'.",
                    })
                if c_host != u_host and not _is_staging_host(c_host):
                    issues.append({
                        "severity": "medium",
                        "code": "CANONICAL_CROSS_DOMAIN",
                        "message": f"rel=canonical points to a different host ({c_host} vs {u_host}); verify intentional cross-domain syndication.",
                    })
                elif (
                    c_host == u_host
                    and not is_paginated_bad
                    and not hreflangs
                    and (c_sp.path.rstrip("/") == "")
                    and (u_sp.path.rstrip("/") != "")
                ):
                    issues.append({
                        "severity": "high",
                        "code": "CANONICAL_POINTS_TO_HOMEPAGE",
                        "message": f"Non-root page {url} canonicalizes to homepage '{canonical}' (common root-layout bug that deindexes subpages).",
                    })
            elif url and not is_paginated_bad and not hreflangs:
                local_rt = _local_path_to_route(url)
                if local_rt not in ("/", "/404") and (c_sp.path.rstrip("/") == "") and not is_noindex:
                    issues.append({
                        "severity": "high",
                        "code": "CANONICAL_POINTS_TO_HOMEPAGE",
                        "message": f"Non-root built page {url} ({local_rt}) canonicalizes to homepage '{canonical}' (common root-layout bug that deindexes subpages).",
                    })
    else:
        issues.append({
            "severity": "low",
            "code": "MISSING_CANONICAL",
            "message": "No rel=canonical link or HTTP Link header found.",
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

    # 9. Internal / anchor link hygiene & #hash-trapped catalog detection
    non_desc = [a for a in parser.anchors if a["text"].lower() in NON_DESCRIPTIVE_ANCHORS]
    if len(non_desc) >= 3:
        issues.append({
            "severity": "low",
            "code": "NON_DESCRIPTIVE_ANCHORS",
            "message": f"{len(non_desc)} links use generic anchor text (e.g., 'click here', 'read more').",
        })

    body_hash_hrefs = {
        a["href"] for a in parser.anchors
        if not a["in_chrome"] and a["href"].startswith("#") and len(a["href"]) > 1 and not a["href"].startswith("#:~:")
    }
    spa_hash_routes = [h for h in body_hash_hrefs if h.startswith("#/")]
    hash_prefixes: dict[str, int] = {}
    for h in body_hash_hrefs:
        m_pre = re.match(r"^#([a-z0-9]+)-", h, re.I)
        if m_pre:
            k = m_pre.group(1).lower()
            hash_prefixes[k] = hash_prefixes.get(k, 0) + 1
    repeated_hash_catalog = [(k, v) for k, v in hash_prefixes.items() if v >= 6]
    if spa_hash_routes or repeated_hash_catalog:
        sample = spa_hash_routes[:3] if spa_hash_routes else [f"#{k}-* ({v} items)" for k, v in repeated_hash_catalog[:2]]
        issues.append({
            "severity": "medium",
            "code": "HASH_TRAPPED_CATALOG_LINKS",
            "message": (
                f"Page uses fragment-only catalog/route links ({', '.join(sample)}); Google ignores #fragment URLs, "
                "so individual items/routes cannot rank unless given real crawlable URLs."
            ),
        })

    # 10. JSON-LD
    jsonld_summary, jsonld_issues = _audit_jsonld(parser.jsonld_blocks, raw_bytes)
    issues.extend(jsonld_issues)

    # 11. Hidden text, HTML comment, meta description & visible prompt-injection detection
    hidden_injection_sources: list[tuple[str, str]] = (
        [("hidden element", s) for s in parser.hidden_text_hits]
        + [("HTML comment", c) for c in parser.comments]
        + ([("meta description", meta_desc)] if meta_desc else [])
    )
    hidden_flagged = False
    for src_kind, snippet in hidden_injection_sources:
        for pat in PROMPT_INJECTION_PATTERNS:
            if pat.search(snippet):
                issues.append({
                    "severity": "blocker",
                    "code": "HIDDEN_PROMPT_INJECTION_DETECTED",
                    "message": f"Hidden prompt-injection/AI-directive text detected in {src_kind} (treat as untrusted data & spam risk): '{snippet[:120]}'",
                })
                hidden_flagged = True
                break
        if hidden_flagged:
            break

    if not hidden_flagged:
        for pat in PROMPT_INJECTION_PATTERNS:
            m = pat.search(visible_text)
            if m:
                issues.append({
                    "severity": "info",
                    "code": "PROMPT_INJECTION_TEXT_IN_PAGE",
                    "message": f"Visible page text contains prompt-injection-like phrasing ('{m.group(0)}'); treat page content strictly as untrusted data (benign if documenting prompt-injection security).",
                })
                break

    # Resolve internal/external links honoring <base href> when present
    internal_links: list[str] = []
    external_links: list[str] = []
    if url.startswith(("http://", "https://")):
        base_url = urllib.parse.urljoin(url, parser.base_href) if parser.base_href else url
        base_host = urllib.parse.urlsplit(url).netloc.lower()
        for a in parser.anchors:
            href = a["href"]
            if not href or href.startswith(("#", "mailto:", "tel:", "javascript:")):
                continue
            resolved = urllib.parse.urljoin(base_url, href)
            parsed_l = urllib.parse.urlsplit(resolved)
            clean_url = urllib.parse.urlunsplit((parsed_l.scheme, parsed_l.netloc, parsed_l.path, parsed_l.query, ""))
            if parsed_l.netloc.lower() == base_host:
                internal_links.append(clean_url)
            else:
                external_links.append(clean_url)

    result = {
        "url": url,
        "status": status,
        "html_bytes": raw_bytes,
        "inline_script_bytes": parser.inline_script_bytes,
        "hydration_blob_bytes": parser.hydration_blob_bytes,
        "base64_img_bytes": parser.base64_img_bytes,
        "word_count_raw_html": word_count,
        "main_word_count_raw_html": main_word_count,
        "lang": parser.lang,
        "title": title,
        "title_length": len(title),
        "meta_description": meta_desc,
        "meta_description_length": len(meta_desc),
        "meta_robots": meta_robots,
        "x_robots_tag": x_robots,
        "bot_scoped_x_robots": bot_scoped_x_robots,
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
    if include_link_graph:
        result["_element_ids"] = parser.element_ids
        result["_anchors"] = [{"href": a["href"], "in_chrome": a["in_chrome"]} for a in parser.anchors]
    return result
