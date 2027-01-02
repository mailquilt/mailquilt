"""Live HTTP fetcher, sitemap validator, soft-404 probe, and bounded site crawler."""

from __future__ import annotations

import gzip
import ipaddress
import re
import time
import urllib.error
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from collections import Counter, defaultdict
from pathlib import Path

from html_audit import _eval_robots_noindex, audit_html
from robots_check import SENSITIVE_HEADERS, run_robots_command

DEFAULT_UA = "Mozilla/5.0 (compatible; seo-receipts/0.1)"
SITEMAP_MAX_URLS = 50_000
SITEMAP_MAX_BYTES = 52_428_800  # 50 MB uncompressed
PARITY_SKIP_DIRS = {
    ".git", "node_modules", ".next", ".nuxt", ".svelte-kit", ".turbo",
    ".cache", "__pycache__", ".venv", "venv", "vendor", "coverage", ".astro",
}


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def _collect_headers(headers_obj) -> dict[str, str]:
    """Preserve all duplicate HTTP headers (e.g., multiple X-Robots-Tag or Link headers)."""
    if not headers_obj:
        return {}
    out: dict[str, str] = {}
    seen_lower: set[str] = set()
    for k in headers_obj.keys():
        kl = k.lower()
        if kl in seen_lower:
            continue
        seen_lower.add(kl)
        vals = headers_obj.get_all(k) if hasattr(headers_obj, "get_all") else [headers_obj.get(k)]
        clean = [str(v).strip() for v in (vals or []) if v is not None and str(v).strip()]
        # Keep multiple X-Robots-Tag headers line-separated so a bot-scoped header cannot swallow a subsequent global header.
        sep = "\n" if kl == "x-robots-tag" else ", "
        out[k] = sep.join(clean)
    return out


def _strip_sensitive_headers(target_url: str, origin_url: str, extra_headers: dict[str, str] | None) -> dict[str, str] | None:
    """Drop Authorization/Cookie/Proxy-Authorization on cross-origin or HTTPS->HTTP downgrade requests."""
    if not extra_headers:
        return None
    o_sp = urllib.parse.urlsplit(origin_url)
    t_sp = urllib.parse.urlsplit(target_url)
    same_host = o_sp.netloc.lower() == t_sp.netloc.lower()
    downgraded = o_sp.scheme.lower() == "https" and t_sp.scheme.lower() != "https"
    if same_host and not downgraded:
        return extra_headers
    return {k: v for k, v in extra_headers.items() if k.lower() not in SENSITIVE_HEADERS}


def fetch_url_with_chain(
    url: str,
    user_agent: str = DEFAULT_UA,
    timeout: int = 12,
    max_hops: int = 8,
    extra_headers: dict[str, str] | None = None,
    max_bytes: int = 5 * 1024 * 1024,
) -> dict:
    """Fetch a URL while recording every redirect hop, status, headers, and raw uncompressed HTML."""
    opener = urllib.request.build_opener(urllib.request.HTTPHandler(), urllib.request.HTTPSHandler(), _NoRedirect())
    orig_sp = urllib.parse.urlsplit(url)
    orig_netloc = orig_sp.netloc.lower()
    orig_scheme = orig_sp.scheme.lower()
    current = url
    chain: list[dict] = []
    seen: set[str] = set()

    for _ in range(max_hops):
        cur_sp = urllib.parse.urlsplit(current)
        if cur_sp.scheme.lower() not in ("http", "https"):
            return {
                "url": url,
                "final_url": current,
                "status": 0,
                "redirect_chain": chain,
                "headers": {},
                "body": "",
                "error": f"Blocked non-HTTP(S) URL scheme: {cur_sp.scheme or 'none'}",
            }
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
        same_origin = (cur_sp.netloc.lower() == orig_netloc) and not (orig_scheme == "https" and cur_sp.scheme.lower() != "https")
        hdrs = {
            "User-Agent": user_agent,
            "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
            "Accept-Encoding": "gzip",
        }
        if extra_headers:
            for k, v in extra_headers.items():
                if not same_origin and k.lower() in SENSITIVE_HEADERS:
                    continue
                hdrs[k] = v
        req = urllib.request.Request(current, headers=hdrs)
        try:
            with opener.open(req, timeout=timeout) as resp:
                raw = resp.read(max_bytes)
                res_headers = _collect_headers(resp.headers)
                ce = next((v for k, v in res_headers.items() if k.lower() == "content-encoding"), "")
                if ce.lower() == "gzip" or raw[:2] == b"\x1f\x8b":
                    try:
                        raw = gzip.decompress(raw)
                    except OSError:
                        pass
                return {
                    "url": url,
                    "final_url": current,
                    "status": int(resp.getcode() or 0),
                    "redirect_chain": chain,
                    "headers": res_headers,
                    "body": raw.decode("utf-8", errors="replace"),
                    "error": None,
                }
        except urllib.error.HTTPError as exc:
            code = exc.code
            res_headers = _collect_headers(exc.headers)
            loc = next((v for k, v in res_headers.items() if k.lower() == "location"), None)
            if code in (301, 302, 303, 307, 308) and loc:
                exc.close()
                next_url = urllib.parse.urljoin(current, loc)
                if urllib.parse.urlsplit(next_url).scheme.lower() not in ("http", "https"):
                    return {
                        "url": url,
                        "final_url": current,
                        "status": 0,
                        "redirect_chain": chain,
                        "headers": res_headers,
                        "body": "",
                        "error": f"Blocked redirect to non-HTTP(S) URL: {next_url}",
                    }
                chain.append({"url": current, "status": code, "location": next_url})
                current = next_url
                continue
            body = ""
            try:
                body = exc.read(512 * 1024).decode("utf-8", errors="replace")
            except Exception:
                pass
            finally:
                exc.close()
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
            "requested_url": url,
            "status": 0,
            "redirect_chain": res["redirect_chain"],
            "error": res["error"],
            "internal_links": [],
            "issues": [{
                "severity": "blocker",
                "code": "PAGE_UNREACHABLE",
                "message": f"Failed to fetch {url}: {res['error']}",
            }],
        }

    headers_l = {k.lower(): v for k, v in res["headers"].items()}
    ctype = headers_l.get("content-type", "").split(";", 1)[0].strip().lower()
    if ctype and ctype not in ("text/html", "application/xhtml+xml"):
        x_rob = headers_l.get("x-robots-tag", "")
        non_html_noindex, _ = _eval_robots_noindex([], x_rob)
        report: dict = {
            "url": res["final_url"],
            "final_url": res["final_url"],
            "requested_url": url,
            "status": res["status"],
            "content_type": ctype,
            "non_html": True,
            "redirect_chain": res["redirect_chain"],
            "x_robots_tag": x_rob,
            "is_noindex": non_html_noindex,
            "internal_links": [],
            "issues": [],
        }
    else:
        report = audit_html(res["body"], url=res["final_url"], headers=res["headers"], status=res["status"])
        report["final_url"] = res["final_url"]
        report["requested_url"] = url
        report["content_type"] = ctype or "text/html"
        report["non_html"] = False
        report["redirect_chain"] = res["redirect_chain"]

    if len(res["redirect_chain"]) > 1:
        report["issues"].append({
            "severity": "medium",
            "code": "REDIRECT_CHAIN",
            "message": f"URL went through {len(res['redirect_chain'])} redirect hops before {res['final_url']}.",
        })
    elif len(res["redirect_chain"]) == 1 and res["redirect_chain"][0]["status"] in (302, 307):
        code = res["redirect_chain"][0]["status"]
        report["issues"].append({
            "severity": "medium",
            "code": "TEMPORARY_REDIRECT",
            "message": f"URL returned temporary HTTP {code} redirect to {res['final_url']}; use 301/308 for permanent moves.",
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
                "url": probe_url,
                "message": f"Nonexistent URL {probe_url} returned HTTP 200 (catch-all route / soft 404). Every typo URL becomes an indexable duplicate.",
            }
            if is_soft_404 else None
        ),
    }


def _is_public_domain(hostname: str | None) -> bool:
    if not hostname or hostname.lower() in ("localhost", "localhost.localdomain") or "." not in hostname:
        return False
    try:
        ipaddress.ip_address(hostname)
        return False
    except ValueError:
        return True


def probe_host_canonicalization(origin: str, extra_headers: dict[str, str] | None = None) -> list[dict]:
    """Check HTTP->HTTPS and www/apex canonicalization on real public domains."""
    sp = urllib.parse.urlsplit(origin)
    if not _is_public_domain(sp.hostname) or sp.port is not None:
        return []
    issues: list[dict] = []
    host = sp.hostname.lower()

    if sp.scheme == "https":
        http_url = f"http://{host}/"
        r_http = fetch_url_with_chain(
            http_url,
            timeout=5,
            max_hops=4,
            extra_headers=_strip_sensitive_headers(http_url, origin, extra_headers),
        )
        if r_http["status"] == 200 and not r_http["redirect_chain"] and r_http["final_url"].startswith("http://"):
            issues.append({
                "severity": "high",
                "code": "HTTP_NOT_REDIRECTING_TO_HTTPS",
                "url": http_url,
                "message": f"{http_url} returned HTTP 200 without redirecting to HTTPS (duplicate protocol indexation risk).",
            })

    alt_host = host[4:] if host.startswith("www.") else f"www.{host}"
    alt_url = f"{sp.scheme}://{alt_host}/"
    r_alt = fetch_url_with_chain(
        alt_url,
        timeout=5,
        max_hops=4,
        extra_headers=_strip_sensitive_headers(alt_url, origin, extra_headers),
    )
    if r_alt["status"] == 200 and urllib.parse.urlsplit(r_alt["final_url"]).netloc.lower() == alt_host:
        issues.append({
            "severity": "medium",
            "code": "HOST_CANONICALIZATION_SPLIT",
            "url": alt_url,
            "message": f"Both {origin}/ and {alt_url} return HTTP 200 without redirecting to a single canonical host.",
        })
    return issues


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
                "url": sitemap_url,
                "message": f"Sitemap {sitemap_url} returned status {res['status']} ({res['error']}).",
            }],
        }

    raw_bytes = len(res["body"].encode("utf-8", errors="ignore"))
    if raw_bytes > SITEMAP_MAX_BYTES:
        issues.append({
            "severity": "blocker",
            "code": "SITEMAP_OVER_50MB",
            "url": sitemap_url,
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
                "url": sitemap_url,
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
                "url": sitemap_url,
                "message": f"Sitemap index lists {len(child_sitemaps)} sitemaps (over 50,000 cap).",
            })
        for c_url in child_sitemaps[:max_child_sitemaps]:
            child_hdrs = _strip_sensitive_headers(c_url, sitemap_url, extra_headers)
            sub = inspect_sitemap(c_url, max_child_sitemaps=0, extra_headers=child_hdrs)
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
                "url": sitemap_url,
                "message": f"Sitemap {sitemap_url} has {len(urls)} URLs (exceeds 50,000 URL protocol limit; split into a sitemap index).",
            })
    else:
        issues.append({
            "severity": "high",
            "code": "SITEMAP_UNEXPECTED_ROOT",
            "url": sitemap_url,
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
                "url": sitemap_url,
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
    origin_netloc = parsed.netloc.lower()

    robots_res = run_robots_command(origin, probe_url=start_url if probe_bots else None, extra_headers=extra_headers)
    soft404_res = probe_soft_404(origin, extra_headers=extra_headers)
    host_canon_issues = probe_host_canonicalization(origin, extra_headers=extra_headers)

    sitemap_urls = [s["url"] for s in robots_res.get("sitemaps", [])] or [f"{origin}/sitemap.xml"]
    sitemaps_inspected = [
        inspect_sitemap(su, extra_headers=_strip_sensitive_headers(su, origin, extra_headers))
        for su in sitemap_urls[:3]
    ]

    sitemap_url_set: list[str] = []
    for sm in sitemaps_inspected:
        for entry in sm.get("urls", []):
            sitemap_url_set.append(entry["loc"])

    # Seed crawl queue with start_url + same-origin sitemap URLs, deduplicating by trailing-slash normalized URL
    queue: list[str] = [start_url]
    queued_norms: set[str] = {start_url.rstrip("/")}
    for u in sitemap_url_set:
        u_norm = u.rstrip("/")
        if urllib.parse.urlsplit(u).netloc.lower() == origin_netloc and u_norm not in queued_norms:
            queue.append(u)
            queued_norms.add(u_norm)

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
        # Never follow links from pages that redirected off-origin.
        final_netloc = urllib.parse.urlsplit(page.get("final_url") or target).netloc.lower()
        if final_netloc == origin_netloc:
            for link in page.get("internal_links", []):
                if urllib.parse.urlsplit(link).netloc.lower() != origin_netloc:
                    continue
                link_norm = link.rstrip("/")
                inbound[link_norm].add(norm)
                if link_norm not in visited and link_norm not in queued_norms and len(queue) < limit * 3:
                    queue.append(link)
                    queued_norms.add(link_norm)
        if delay > 0 and len(visited) < limit:
            time.sleep(delay)

    pages = list(visited.values())
    site_issues: list[dict] = list(host_canon_issues)

    if soft404_res.get("issue"):
        site_issues.append(soft404_res["issue"])

    # Cross-page checks: duplicate titles (deduped by final_url, excluding noindex/non-HTML),
    # homepage canonical collapse, sitemap non-200/redirect/noindex, orphans, hreflang reciprocity.
    title_map: dict[str, list[str]] = defaultdict(list)
    hreflang_graph: dict[str, set[str]] = {}
    homepage_canon_pages: set[str] = set()
    for p in pages:
        if p.get("non_html"):
            continue
        u = (p.get("final_url") or p.get("url") or "").rstrip("/")
        if not u:
            continue
        if p.get("title") and not p.get("is_noindex") and p.get("status") == 200:
            if u not in title_map[p["title"]]:
                title_map[p["title"]].append(u)
        if p.get("hreflang"):
            hreflang_graph[u] = {h["href"].rstrip("/") for h in p["hreflang"]}
        if not p.get("is_noindex") and p.get("status") == 200 and p.get("canonical"):
            u_sp = urllib.parse.urlsplit(u)
            c_sp = urllib.parse.urlsplit(p["canonical"])
            if u_sp.path.rstrip("/") != "" and c_sp.netloc.lower() == origin_netloc and c_sp.path.rstrip("/") == "":
                homepage_canon_pages.add(u)

    if len(homepage_canon_pages) >= 2:
        sample = sorted(homepage_canon_pages)[:4]
        site_issues.append({
            "severity": "blocker",
            "code": "CANONICAL_HOMEPAGE_COLLAPSE",
            "url": sample[0],
            "message": f"{len(homepage_canon_pages)} distinct indexable pages collapse rel=canonical onto homepage '/': {', '.join(sample)}.",
        })

    for title_txt, urls_sharing in title_map.items():
        if len(urls_sharing) > 1:
            site_issues.append({
                "severity": "medium",
                "code": "DUPLICATE_TITLES",
                "url": urls_sharing[0],
                "message": f"{len(urls_sharing)} crawled URLs share identical <title> '{title_txt[:80]}': {', '.join(urls_sharing[:4])}",
            })

    same_origin_sitemap_norms = {
        u.rstrip("/") for u in sitemap_url_set
        if urllib.parse.urlsplit(u).netloc.lower() == origin_netloc
    }
    sampled = (idx < len(queue)) or any(u not in visited for u in same_origin_sitemap_norms)
    sitemap_norms = {u.rstrip("/") for u in sitemap_url_set}
    for norm_u, p in visited.items():
        if norm_u in sitemap_norms:
            req_u = p.get("requested_url") or p.get("url") or norm_u
            if p.get("status", 0) != 200:
                site_issues.append({
                    "severity": "high",
                    "code": "SITEMAP_NON_200_URL",
                    "url": req_u,
                    "message": f"Sitemap URL {req_u} returned HTTP {p.get('status')}.",
                })
            elif p.get("redirect_chain"):
                hops = " -> ".join(f"{h['status']} {h['location']}" for h in p["redirect_chain"])
                site_issues.append({
                    "severity": "high",
                    "code": "SITEMAP_REDIRECTING_URL",
                    "url": req_u,
                    "message": f"Sitemap URL {req_u} redirects ({hops}); XML sitemaps must list only final HTTP 200 canonical URLs.",
                })
            if p.get("is_noindex"):
                site_issues.append({
                    "severity": "high",
                    "code": "SITEMAP_NOINDEX_URL",
                    "url": req_u,
                    "message": f"Sitemap URL {req_u} carries a noindex directive (contradictory signals).",
                })
            if not sampled and norm_u != start_url.rstrip("/") and len(inbound.get(norm_u, set())) == 0:
                site_issues.append({
                    "severity": "medium",
                    "code": "ORPHAN_SITEMAP_URL",
                    "url": req_u,
                    "message": f"Sitemap URL {req_u} has 0 inbound internal links among all {len(pages)} crawled pages.",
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
                    "url": src_norm,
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


def _find_local_build_root(local_path: Path) -> Path:
    """Prefer build output directories over root index.html (e.g., Vite root shell)."""
    for sub in ("dist", "out", "build", "_site"):
        cand = local_path / sub
        if cand.is_dir() and any(cand.rglob("*.html")):
            return cand
    for mono in ("apps", "packages"):
        mp = local_path / mono
        if mp.is_dir():
            for child in sorted(mp.iterdir(), key=lambda p: p.name)[:12]:
                for sub in ("dist", "out", "build", "_site"):
                    cand = child / sub
                    if cand.is_dir() and any(cand.rglob("*.html")):
                        return cand
    if any(local_path.glob("*.html")):
        return local_path
    return local_path


def _iter_build_html(build_root: Path) -> list[Path]:
    found: list[Path] = []
    stack = [build_root]
    while stack:
        cur = stack.pop()
        try:
            entries = sorted(cur.iterdir(), key=lambda p: p.name)
        except OSError:
            continue
        for entry in entries:
            if entry.is_symlink():
                continue
            if entry.is_dir():
                if entry.name in PARITY_SKIP_DIRS:
                    continue
                stack.append(entry)
            elif entry.is_file() and entry.suffix.lower() == ".html":
                found.append(entry)
    return sorted(found)


def _route_to_local_html(build_root: Path, route: str) -> Path | None:
    resolved_root = build_root.resolve()
    clean = route.strip("/")
    if not clean:
        cand = resolved_root / "index.html"
        return cand if cand.is_file() else None
    for cand in (resolved_root / clean / "index.html", resolved_root / f"{clean}.html", resolved_root / clean):
        try:
            resolved_cand = cand.resolve()
        except OSError:
            continue
        if resolved_cand.is_relative_to(resolved_root) and resolved_cand.is_file():
            return resolved_cand
    return None


def check_live_local_parity(
    live_origin: str,
    local_path: str,
    sample_paths: list[str] | None = None,
    max_pages: int = 10,
    extra_headers: dict[str, str] | None = None,
) -> dict:
    """Compare live production HTTP/HTML/schema/headers against local built HTML to catch undeployed commits or edge drift."""
    raw_origin = live_origin.strip()
    if not raw_origin.startswith(("http://", "https://")):
        raw_origin = "https://" + raw_origin
    sp = urllib.parse.urlsplit(raw_origin)
    origin = f"{sp.scheme}://{sp.netloc}"
    root = Path(local_path).resolve()
    if not root.exists():
        raise FileNotFoundError(f"Local path not found: {local_path}")
    build_root = _find_local_build_root(root)

    # Select routes to compare
    routes: list[str] = []
    if sample_paths:
        routes = [p if p.startswith("/") else "/" + p for p in sample_paths]
    else:
        priority = ["/", "/pricing", "/docs", "/templates", "/compare", "/convert", "/blog", "/changelog"]
        for r in priority:
            if _route_to_local_html(build_root, r) is not None and r not in routes:
                routes.append(r)
        for hf in _iter_build_html(build_root):
            if len(routes) >= max_pages:
                break
            rel = str(hf.relative_to(build_root)).replace("\\", "/")
            if hf.name.lower() == "404.html":
                continue
            rt = "/" + re.sub(r"(?:^|/)index\.html$", "", rel)
            rt = re.sub(r"\.html$", "", rt).rstrip("/") or "/"
            if rt not in routes:
                routes.append(rt)

    comparisons: list[dict] = []
    issues: list[dict] = []

    if not routes:
        issues.append({
            "severity": "medium",
            "code": "PARITY_NO_LOCAL_HTML_FOUND",
            "file": str(build_root),
            "message": f"No built .html files found under {build_root}; build the site first or pass the built output directory.",
        })

    for rt in routes[:max_pages]:
        local_file = _route_to_local_html(build_root, rt)
        encoded_rt = urllib.parse.quote(rt, safe="/:@!$&'()*+,;=-._~")
        live_url = origin + encoded_rt
        live_res = fetch_url_with_chain(live_url, extra_headers=extra_headers)

        local_rel = None
        if local_file is not None:
            try:
                local_rel = str(local_file.relative_to(root))
            except ValueError:
                try:
                    local_rel = str(local_file.relative_to(build_root.resolve()))
                except ValueError:
                    local_rel = str(local_file)

        entry: dict = {
            "route": rt,
            "live_url": live_url,
            "local_file": local_rel,
            "live_status": live_res["status"],
            "live_final_url": live_res["final_url"],
            "live_redirect_chain": live_res["redirect_chain"],
            "diffs": [],
        }

        if live_res["status"] == 0 or live_res["status"] >= 500:
            iss = {
                "severity": "blocker",
                "code": "PARITY_LIVE_HTTP_ERROR",
                "file": rt,
                "message": f"Live URL {live_url} returned HTTP {live_res['status']} ({live_res.get('error') or 'server error'}) while local build has {entry['local_file']}.",
            }
            entry["diffs"].append(iss)
            issues.append(iss)
            comparisons.append(entry)
            continue

        if live_res["status"] >= 400:
            iss = {
                "severity": "high",
                "code": "PARITY_LIVE_HTTP_ERROR",
                "file": rt,
                "message": f"Live URL {live_url} returned HTTP {live_res['status']} while local build has {entry['local_file']}.",
            }
            entry["diffs"].append(iss)
            issues.append(iss)
            comparisons.append(entry)
            continue

        if live_res["redirect_chain"]:
            statuses = [h["status"] for h in live_res["redirect_chain"]]
            final_path = urllib.parse.unquote(urllib.parse.urlsplit(live_res["final_url"]).path or "/")
            is_temp = any(s in (302, 307) for s in statuses)
            path_changed = final_path.rstrip("/") != rt.rstrip("/")
            if is_temp or path_changed or len(statuses) > 1:
                sev = "high" if is_temp else "medium"
                iss = {
                    "severity": sev,
                    "code": "PARITY_LIVE_REDIRECT_DRIFT",
                    "file": rt,
                    "message": f"Live URL {live_url} redirected ({statuses}) to {live_res['final_url']}; verify edge html_handling/trailing-slash config.",
                }
                entry["diffs"].append(iss)
                issues.append(iss)

        if local_file is None:
            if sample_paths:
                iss = {
                    "severity": "medium",
                    "code": "PARITY_LOCAL_FILE_MISSING",
                    "file": rt,
                    "message": f"Requested parity route '{rt}' has no matching built HTML file under {build_root}.",
                }
                entry["diffs"].append(iss)
                issues.append(iss)
            comparisons.append(entry)
            continue

        local_rep = audit_html(local_file.read_text(encoding="utf-8", errors="replace"), url=live_url)
        live_rep = audit_html(live_res["body"], url=live_res["final_url"], headers=live_res["headers"], status=live_res["status"])

        if local_rep["title"] != live_rep["title"]:
            iss = {
                "severity": "high",
                "code": "PARITY_TITLE_MISMATCH",
                "file": rt,
                "message": f"Live <title> '{live_rep['title']}' differs from local build '{local_rep['title']}' — commit may not be deployed or CDN cache is stale.",
            }
            entry["diffs"].append(iss)
            issues.append(iss)

        if local_rep["h1"] != live_rep["h1"]:
            sev = "high" if (local_rep["h1"] and not live_rep["h1"]) else "medium"
            iss = {
                "severity": sev,
                "code": "PARITY_H1_MISMATCH",
                "file": rt,
                "message": f"Live <h1> {live_rep['h1']} differs from local build {local_rep['h1']}.",
            }
            entry["diffs"].append(iss)
            issues.append(iss)

        if local_rep["meta_description"] != live_rep["meta_description"]:
            iss = {
                "severity": "low",
                "code": "PARITY_META_DESCRIPTION_MISMATCH",
                "file": rt,
                "message": f"Live meta description differs from local build on {rt}.",
            }
            entry["diffs"].append(iss)
            issues.append(iss)

        if local_rep["word_count_raw_html"] >= 50 and (
            live_rep["word_count_raw_html"] < 15
            or live_rep["word_count_raw_html"] < local_rep["word_count_raw_html"] * 0.25
        ):
            iss = {
                "severity": "high",
                "code": "PARITY_CONTENT_COLLAPSE",
                "file": rt,
                "message": (
                    f"Live raw HTML word count collapsed on {rt} ({live_rep['word_count_raw_html']} words vs "
                    f"{local_rep['word_count_raw_html']} local); possible SSR->CSR regression or edge error shell."
                ),
            }
            entry["diffs"].append(iss)
            issues.append(iss)

        if (local_rep["canonical"] or "").rstrip("/") != (live_rep["canonical"] or "").rstrip("/"):
            iss = {
                "severity": "high",
                "code": "PARITY_CANONICAL_MISMATCH",
                "file": rt,
                "message": f"Live canonical '{live_rep['canonical']}' differs from local build '{local_rep['canonical']}'.",
            }
            entry["diffs"].append(iss)
            issues.append(iss)

        if local_rep["is_noindex"] != live_rep["is_noindex"]:
            iss = {
                "severity": "blocker",
                "code": "PARITY_ROBOTS_HEADER_DRIFT",
                "file": rt,
                "message": f"Indexability mismatch on {rt}: live is_noindex={live_rep['is_noindex']} (X-Robots-Tag='{live_rep['x_robots_tag']}') vs local is_noindex={local_rep['is_noindex']}.",
            }
            entry["diffs"].append(iss)
            issues.append(iss)

        local_types = sorted({t for blk in local_rep["jsonld_raw_html"] for t in blk.get("types", [])})
        live_types = sorted({t for blk in live_rep["jsonld_raw_html"] for t in blk.get("types", [])})
        if local_types != live_types:
            iss = {
                "severity": "medium",
                "code": "PARITY_SCHEMA_DRIFT",
                "file": rt,
                "message": f"Live JSON-LD @types {live_types} differ from local build {local_types}.",
            }
            entry["diffs"].append(iss)
            issues.append(iss)

        comparisons.append(entry)

    sev_counts = Counter(i["severity"] for i in issues)
    return {
        "origin": origin,
        "local_build_root": str(build_root),
        "routes_compared": len(comparisons),
        "comparisons": comparisons,
        "issues": issues,
        "summary": {
            "total_issues": len(issues),
            "by_severity": dict(sev_counts),
        },
    }
