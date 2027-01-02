"""Live HTTP fetcher, sitemap validator, soft-404 probe, and bounded site crawler."""

from __future__ import annotations

import gzip
import re
import time
import urllib.error
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from collections import Counter, defaultdict

from html_audit import audit_html
from robots_check import run_robots_command

DEFAULT_UA = "Mozilla/5.0 (compatible; seo-receipts/0.1)"
SITEMAP_MAX_URLS = 50_000
SITEMAP_MAX_BYTES = 52_428_800  # 50 MB uncompressed


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def fetch_url_with_chain(
    url: str,
    user_agent: str = DEFAULT_UA,
    timeout: int = 12,
    max_hops: int = 8,
    extra_headers: dict[str, str] | None = None,
    max_bytes: int = 5 * 1024 * 1024,
) -> dict:
    """Fetch a URL while recording every redirect hop, status, headers, and raw uncompressed HTML."""
    opener = urllib.request.build_opener(_NoRedirect())
    current = url
    chain: list[dict] = []
    seen: set[str] = set()

    for _ in range(max_hops):
        if current in seen:
            return {
                "url": url,
                "final_url": current,
                "status": 0,
                "redirect_chain": chain,
                "headers": {},
                "body": "",
                "error": "Redirect loop detected",
            }
        seen.add(current)
        hdrs = {
            "User-Agent": user_agent,
            "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
            "Accept-Encoding": "gzip",
        }
        if extra_headers:
            hdrs.update(extra_headers)
        req = urllib.request.Request(current, headers=hdrs)
        try:
            with opener.open(req, timeout=timeout) as resp:
                raw = resp.read(max_bytes)
                res_headers = {k: v for k, v in resp.headers.items()}
                if res_headers.get("Content-Encoding", "").lower() == "gzip" or raw[:2] == b"\x1f\x8b":
                    try:
                        raw = gzip.decompress(raw)
                    except OSError:
                        pass
                return {
                    "url": url,
                    "final_url": current,
                    "status": resp.getcode(),
                    "redirect_chain": chain,
                    "headers": res_headers,
                    "body": raw.decode("utf-8", errors="replace"),
                    "error": None,
                }
        except urllib.error.HTTPError as exc:
            code = exc.code
            res_headers = {k: v for k, v in exc.headers.items()} if exc.headers else {}
            loc = res_headers.get("Location") or res_headers.get("location")
            if code in (301, 302, 303, 307, 308) and loc:
                next_url = urllib.parse.urljoin(current, loc)
                chain.append({"url": current, "status": code, "location": next_url})
                current = next_url
                continue
            body = ""
            try:
                body = exc.read(512 * 1024).decode("utf-8", errors="replace")
            except Exception:
                pass
            return {
                "url": url,
                "final_url": current,
                "status": code,
                "redirect_chain": chain,
                "headers": res_headers,
                "body": body,
                "error": f"HTTP {code}",
            }
        except Exception as exc:
            return {
                "url": url,
                "final_url": current,
                "status": 0,
                "redirect_chain": chain,
                "headers": {},
                "body": "",
                "error": str(exc),
            }

    return {
        "url": url,
        "final_url": current,
        "status": 0,
        "redirect_chain": chain,
        "headers": {},
        "body": "",
        "error": f"Exceeded {max_hops} redirects",
    }


def fetch_and_audit_page(url: str, extra_headers: dict[str, str] | None = None) -> dict:
    res = fetch_url_with_chain(url, extra_headers=extra_headers)
    if res["status"] == 0:
        return {
            "url": url,
            "final_url": res["final_url"],
            "status": 0,
            "redirect_chain": res["redirect_chain"],
            "error": res["error"],
            "issues": [{
                "severity": "blocker",
                "code": "PAGE_UNREACHABLE",
                "message": f"Failed to fetch {url}: {res['error']}",
            }],
        }
    report = audit_html(res["body"], url=res["final_url"], headers=res["headers"], status=res["status"])
    report["requested_url"] = url
    report["redirect_chain"] = res["redirect_chain"]
    if len(res["redirect_chain"]) > 1:
        report["issues"].append({
            "severity": "medium",
            "code": "REDIRECT_CHAIN",
            "message": f"URL went through {len(res['redirect_chain'])} redirect hops before {res['final_url']}.",
        })
    if res["status"] >= 500:
        report["issues"].append({
            "severity": "blocker",
            "code": "SERVER_5XX",
            "message": f"Page returned HTTP {res['status']}.",
        })
    elif res["status"] >= 400:
        report["issues"].append({
            "severity": "high",
            "code": "CLIENT_4XX",
            "message": f"Page returned HTTP {res['status']}.",
        })
    return report


def probe_soft_404(origin: str, extra_headers: dict[str, str] | None = None) -> dict:
    """Request a guaranteed-nonexistent URL to detect catch-all 200 soft-404 bugs."""
    parsed = urllib.parse.urlsplit(origin if origin.startswith(("http://", "https://")) else "https://" + origin)
    probe_url = f"{parsed.scheme}://{parsed.netloc}/__seo-receipts-nonexistent-404-probe-9f2a"
    res = fetch_url_with_chain(probe_url, extra_headers=extra_headers)
    is_soft_404 = res["status"] == 200
    return {
        "probe_url": probe_url,
        "status": res["status"],
        "final_url": res["final_url"],
        "redirect_hops": len(res["redirect_chain"]),
        "soft_404_detected": is_soft_404,
        "issue": (
            {
                "severity": "blocker",
                "code": "CATCH_ALL_SOFT_404",
                "message": f"Nonexistent URL {probe_url} returned HTTP 200 (catch-all route / soft 404). Every typo URL becomes an indexable duplicate.",
            }
            if is_soft_404 else None
        ),
    }


def _strip_ns(tag: str) -> str:
    return tag.rsplit("}", 1)[-1].lower()


def inspect_sitemap(sitemap_url: str, max_child_sitemaps: int = 10, extra_headers: dict[str, str] | None = None) -> dict:
    """Parse an XML sitemap or sitemap index (1 level) and check caps and build-stamp lastmod."""
    res = fetch_url_with_chain(sitemap_url, extra_headers=extra_headers, max_bytes=SITEMAP_MAX_BYTES + 1024)
    issues: list[dict] = []
    if res["status"] != 200:
        return {
            "url": sitemap_url,
            "status": res["status"],
            "urls": [],
            "issues": [{
                "severity": "high",
                "code": "SITEMAP_UNAVAILABLE",
                "message": f"Sitemap {sitemap_url} returned status {res['status']} ({res['error']}).",
            }],
        }

    raw_bytes = len(res["body"].encode("utf-8", errors="ignore"))
    if raw_bytes > SITEMAP_MAX_BYTES:
        issues.append({
            "severity": "blocker",
            "code": "SITEMAP_OVER_50MB",
            "message": f"Sitemap {sitemap_url} is {raw_bytes:,} bytes (over 50MB protocol cap).",
        })

    try:
        root = ET.fromstring(res["body"])
    except ET.ParseError as exc:
        return {
            "url": sitemap_url,
            "status": res["status"],
            "urls": [],
            "issues": [{
                "severity": "blocker",
                "code": "SITEMAP_INVALID_XML",
                "message": f"Sitemap {sitemap_url} is not valid XML: {exc}",
            }],
        }

    root_tag = _strip_ns(root.tag)
    urls: list[dict] = []
    child_sitemaps: list[str] = []

    if root_tag == "sitemapindex":
        for sm in root:
            if _strip_ns(sm.tag) != "sitemap":
                continue
            for child in sm:
                if _strip_ns(child.tag) == "loc" and child.text:
                    child_sitemaps.append(child.text.strip())
        if len(child_sitemaps) > SITEMAP_MAX_URLS:
            issues.append({
                "severity": "blocker",
                "code": "SITEMAP_INDEX_OVER_50K",
                "message": f"Sitemap index lists {len(child_sitemaps)} sitemaps (over 50,000 cap).",
            })
        for c_url in child_sitemaps[:max_child_sitemaps]:
            sub = inspect_sitemap(c_url, max_child_sitemaps=0, extra_headers=extra_headers)
            urls.extend(sub.get("urls", []))
            issues.extend(sub.get("issues", []))
    elif root_tag == "urlset":
        for elem in root:
            if _strip_ns(elem.tag) != "url":
                continue
            loc = ""
            lastmod = ""
            for child in elem:
                ctag = _strip_ns(child.tag)
                if ctag == "loc" and child.text:
                    loc = child.text.strip()
                elif ctag == "lastmod" and child.text:
                    lastmod = child.text.strip()
            if loc:
                urls.append({"loc": loc, "lastmod": lastmod})
        if len(urls) > SITEMAP_MAX_URLS:
            issues.append({
                "severity": "blocker",
                "code": "SITEMAP_OVER_50K_URLS",
                "message": f"Sitemap {sitemap_url} has {len(urls)} URLs (exceeds 50,000 URL protocol limit; split into a sitemap index).",
            })
    else:
        issues.append({
            "severity": "high",
            "code": "SITEMAP_UNEXPECTED_ROOT",
            "message": f"Sitemap {sitemap_url} root element is <{root_tag}>, expected <urlset> or <sitemapindex>.",
        })

    # Detect build-stamp lastmod (every page stamped with same deploy timestamp -> QRG fake-freshness signal)
    lastmods = [u["lastmod"] for u in urls if u.get("lastmod")]
    if len(lastmods) >= 5:
        top_ts, top_count = Counter(lastmods).most_common(1)[0]
        if top_count / len(lastmods) >= 0.9:
            issues.append({
                "severity": "medium",
                "code": "SITEMAP_BUILD_STAMP_LASTMOD",
                "message": f"{top_count}/{len(lastmods)} sitemap URLs share identical <lastmod> '{top_ts}'. Derive <lastmod> from substantive content edits or omit it.",
            })

    return {
        "url": sitemap_url,
        "status": res["status"],
        "bytes": raw_bytes,
        "kind": root_tag,
        "child_sitemaps": child_sitemaps,
        "url_count": len(urls),
        "urls": urls,
        "issues": issues,
    }


def crawl_site(
    start_url: str,
    limit: int = 30,
    delay: float = 0.2,
    extra_headers: dict[str, str] | None = None,
    probe_bots: bool = False,
) -> dict:
    """Bounded deterministic crawl combining robots, sitemap, soft-404, page checks, and cross-page graph checks."""
    if not start_url.startswith(("http://", "https://")):
        start_url = "https://" + start_url
    parsed = urllib.parse.urlsplit(start_url)
    origin = f"{parsed.scheme}://{parsed.netloc}"

    robots_res = run_robots_command(origin, probe_url=start_url if probe_bots else None, extra_headers=extra_headers)
    soft404_res = probe_soft_404(origin, extra_headers=extra_headers)

    sitemap_urls = [s["url"] for s in robots_res.get("sitemaps", [])] or [f"{origin}/sitemap.xml"]
    sitemaps_inspected = [inspect_sitemap(su, extra_headers=extra_headers) for su in sitemap_urls[:3]]

    sitemap_url_set: list[str] = []
    for sm in sitemaps_inspected:
        for entry in sm.get("urls", []):
            sitemap_url_set.append(entry["loc"])

    # Seed crawl queue with start_url + sitemap URLs, then BFS discovered internal links up to limit
    queue: list[str] = [start_url]
    for u in sitemap_url_set:
        if u not in queue:
            queue.append(u)

    visited: dict[str, dict] = {}
    inbound: dict[str, set[str]] = defaultdict(set)

    idx = 0
    while idx < len(queue) and len(visited) < limit:
        target = queue[idx]
        idx += 1
        norm = target.rstrip("/")
        if norm in visited:
            continue
        page = fetch_and_audit_page(target, extra_headers=extra_headers)
        visited[norm] = page
        for link in page.get("internal_links", []):
            link_norm = link.rstrip("/")
            inbound[link_norm].add(norm)
            if link_norm not in visited and link not in queue and len(queue) < limit * 3:
                queue.append(link)
        if delay > 0 and len(visited) < limit:
            time.sleep(delay)

    pages = list(visited.values())
    site_issues: list[dict] = []

    if soft404_res.get("issue"):
        site_issues.append(soft404_res["issue"])

    # Cross-page checks: duplicate titles, sitemap non-200/noindex, orphans, hreflang reciprocity
    title_map: dict[str, list[str]] = defaultdict(list)
    hreflang_graph: dict[str, set[str]] = {}
    for p in pages:
        u = p.get("url", "")
        if p.get("title"):
            title_map[p["title"]].append(u)
        if p.get("hreflang"):
            hreflang_graph[u.rstrip("/")] = {h["href"].rstrip("/") for h in p["hreflang"]}

    for title_txt, urls_sharing in title_map.items():
        if len(urls_sharing) > 1:
            site_issues.append({
                "severity": "medium",
                "code": "DUPLICATE_TITLES",
                "message": f"{len(urls_sharing)} crawled URLs share identical <title> '{title_txt[:80]}': {', '.join(urls_sharing[:4])}",
            })

    sampled = len(sitemap_url_set) > len(pages) or len(queue) > len(visited)
    sitemap_norms = {u.rstrip("/") for u in sitemap_url_set}
    for norm_u, p in visited.items():
        if norm_u in sitemap_norms:
            if p.get("status", 0) != 200:
                site_issues.append({
                    "severity": "high",
                    "code": "SITEMAP_NON_200_URL",
                    "message": f"Sitemap URL {p.get('url')} returned HTTP {p.get('status')}.",
                })
            if p.get("is_noindex"):
                site_issues.append({
                    "severity": "high",
                    "code": "SITEMAP_NOINDEX_URL",
                    "message": f"Sitemap URL {p.get('url')} carries a noindex directive (contradictory signals).",
                })
            if not sampled and norm_u != start_url.rstrip("/") and len(inbound.get(norm_u, set())) == 0:
                site_issues.append({
                    "severity": "medium",
                    "code": "ORPHAN_SITEMAP_URL",
                    "message": f"Sitemap URL {p.get('url')} has 0 inbound internal links among all {len(pages)} crawled pages.",
                })

    # Bidirectional hreflang check among crawled pages
    for src_norm, targets in hreflang_graph.items():
        for tgt_norm in targets:
            if tgt_norm == src_norm:
                continue
            if tgt_norm in hreflang_graph and src_norm not in hreflang_graph[tgt_norm]:
                site_issues.append({
                    "severity": "high",
                    "code": "HREFLANG_NOT_BIDIRECTIONAL",
                    "message": f"One-way hreflang: {src_norm} points to {tgt_norm}, which does not link back (Google ignores non-reciprocal pairs).",
                })

    # Summarize counts
    all_issues = (
        robots_res.get("issues", [])
        + [i for sm in sitemaps_inspected for i in sm.get("issues", [])]
        + site_issues
        + [i for p in pages for i in p.get("issues", [])]
    )
    sev_counts = Counter(i["severity"] for i in all_issues)

    return {
        "origin": origin,
        "start_url": start_url,
        "crawled_count": len(pages),
        "crawl_limit": limit,
        "sampled": sampled,
        "robots": robots_res,
        "soft_404_probe": soft404_res,
        "sitemaps": [{k: v for k, v in sm.items() if k != "urls"} for sm in sitemaps_inspected],
        "site_issues": site_issues,
        "pages": pages,
        "summary": {
            "total_issues": len(all_issues),
            "by_severity": dict(sev_counts),
        },
    }
