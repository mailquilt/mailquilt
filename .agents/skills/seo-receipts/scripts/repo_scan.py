"""Offline local codebase and built-HTML SEO/AI-readiness scanner (zero dependencies)."""

from __future__ import annotations

import json
import re
from collections import Counter
from pathlib import Path
from urllib.parse import urlparse

from html_audit import PROMPT_INJECTION_PATTERNS, RETIRED_GOOGLE_SCHEMA, audit_html
from robots_check import analyze_robots_text

SKIP_DIRS = {
    ".git", "node_modules", ".next", ".nuxt", ".svelte-kit", ".turbo", ".cache",
    "__pycache__", ".venv", "venv", "vendor", "coverage", ".astro",
}

BUILD_OUTPUT_DIRS = ("dist", "build", "out", "_site", "public")

FRAMEWORK_DEPS = {
    "next": "Next.js",
    "astro": "Astro",
    "nuxt": "Nuxt",
    "@sveltejs/kit": "SvelteKit",
    "@remix-run/react": "Remix",
    "react-router": "React Router",
    "@docusaurus/core": "Docusaurus",
    "vitepress": "VitePress",
    "gatsby": "Gatsby",
    "@11ty/eleventy": "Eleventy",
    "vite": "Vite",
}

SOURCE_EXTS = {".ts", ".tsx", ".js", ".jsx", ".mjs", ".astro", ".vue", ".svelte", ".html", ".njk", ".hbs", ".erb", ".py"}

FAKE_FRESHNESS_RE = re.compile(
    r"(?:dateModified|lastmod|last[_-]?updated)[^\n]{0,60}(?:new\s+Date\s*\(\s*\)|Date\.now\s*\(|datetime\.now\s*\(|date\.today\s*\()",
    re.I,
)
RETIRED_SCHEMA_RE = re.compile(
    r'["\']@type["\']\s*:\s*["\'](' + "|".join(RETIRED_GOOGLE_SCHEMA.keys()) + r')["\']'
)
REL_PREV_NEXT_RE = re.compile(r'rel\s*=\s*["\'](?:prev|next)["\']', re.I)
NOINDEX_META_RE = re.compile(r'noindex', re.I)
CATCHALL_ROUTE_RE = re.compile(r'\[\.{3}[^\]]+\]|\[slug\]|\[id\]|\$\.tsx?$')


def detect_frameworks(root: Path) -> list[str]:
    found: list[str] = []
    for pkg_path in [root / "package.json", *list(root.glob("apps/*/package.json"))[:8]]:
        if not pkg_path.is_file():
            continue
        try:
            data = json.loads(pkg_path.read_text(encoding="utf-8", errors="replace"))
        except json.JSONDecodeError:
            continue
        deps = {**data.get("dependencies", {}), **data.get("devDependencies", {})}
        for dep, label in FRAMEWORK_DEPS.items():
            if dep in deps and label not in found:
                found.append(label)
    if (root / "mint.json").is_file() or (root / "docs.json").is_file():
        found.append("Mintlify")
    if (root / "hugo.toml").is_file() or (root / "config.toml").is_file():
        found.append("Hugo")
    return found or ["Unknown/Static"]


def _walk_files(root: Path, max_files: int = 4000, skip_extra: set[str] | None = None) -> list[Path]:
    files: list[Path] = []
    skip = SKIP_DIRS | (skip_extra or set())
    stack = [root]
    while stack and len(files) < max_files:
        cur = stack.pop()
        try:
            entries = sorted(cur.iterdir(), key=lambda p: p.name)
        except OSError:
            continue
        for entry in entries:
            if entry.is_symlink():
                continue
            if entry.is_dir():
                if entry.name in skip:
                    continue
                stack.append(entry)
            elif entry.is_file():
                files.append(entry)
    return files


def scan_repo(repo_path: str, scan_built_html: bool = True, max_html_files: int = 200) -> dict:
    """Scan a local repository for SEO/GEO configuration, code patterns, and built HTML output."""
    root = Path(repo_path).resolve()
    if not root.is_dir():
        raise FileNotFoundError(f"Repository path not found: {repo_path}")

    frameworks = detect_frameworks(root)
    # Walk source files first without letting huge build output dirs exhaust the scan budget.
    source_files = _walk_files(root, skip_extra={"dist", "build", "out", "_site"})
    built_files: list[Path] = []
    for bdir in ("dist", "build", "out", "_site"):
        bp = root / bdir
        if bp.is_dir():
            built_files.extend(_walk_files(bp, max_files=500))
    files = source_files + [
        f for f in built_files
        if f.suffix.lower() in (".html", ".xml") or f.name.lower() in ("robots.txt", "llms.txt", "llms-full.txt", "_headers", "_redirects")
    ]

    robots_files: list[dict] = []
    sitemap_files: list[str] = []
    header_configs: list[str] = []
    llms_files: list[dict] = []
    catchall_routes: list[str] = []
    issues: list[dict] = []
    built_html_candidates: list[Path] = []

    source_set = set(source_files)
    robots_texts: list[str] = []
    sitemap_loc_paths: set[str] = set()
    for f in files:
        rel = str(f.relative_to(root))
        name_l = f.name.lower()

        if name_l == "robots.txt":
            txt = f.read_text(encoding="utf-8", errors="replace")
            robots_texts.append(txt)
            analysis = analyze_robots_text(txt)
            robots_files.append({"path": rel, "analysis": analysis})
            for iss in analysis["issues"]:
                issues.append({**iss, "file": rel})
        elif name_l in ("robots.ts", "robots.js", "robots.mjs"):
            robots_files.append({"path": rel, "analysis": {"note": "Dynamic robots route; verify rendered output."}})

        if name_l in ("sitemap.xml", "sitemap.ts", "sitemap.js", "sitemap.mjs", "sitemap-index.xml"):
            sitemap_files.append(rel)
            if name_l.endswith(".xml") and f.stat().st_size < 10_000_000:
                sm_txt = f.read_text(encoding="utf-8", errors="replace")
                for loc in re.findall(r"<loc>\s*([^<]+?)\s*</loc>", sm_txt, re.I):
                    lp = urlparse(loc.strip()).path.rstrip("/") or "/"
                    sitemap_loc_paths.add(lp)
                lastmods = re.findall(r"<lastmod>\s*([^<]+?)\s*</lastmod>", sm_txt, re.I)
                if len(lastmods) >= 5:
                    top_ts, top_cnt = Counter(lastmods).most_common(1)[0]
                    if top_cnt / len(lastmods) >= 0.9:
                        issues.append({
                            "severity": "medium",
                            "code": "SITEMAP_BUILD_STAMP_LASTMOD",
                            "file": rel,
                            "message": f"{top_cnt}/{len(lastmods)} URLs in {rel} share identical <lastmod> '{top_ts}'. Derive <lastmod> from substantive content edits or omit it.",
                        })

        if name_l in ("_headers", "_redirects", "vercel.json", "netlify.toml") or re.match(r"next\.config\.", name_l):
            header_configs.append(rel)
            txt = f.read_text(encoding="utf-8", errors="replace")
            if "x-robots-tag" in txt.lower() and "noindex" in txt.lower():
                issues.append({
                    "severity": "high",
                    "code": "HEADERS_CONTAINS_NOINDEX",
                    "file": rel,
                    "message": f"{rel} sets X-Robots-Tag with noindex; verify it applies only to preview/staging hosts and never production routes.",
                })

        if name_l in ("llms.txt", "llms-full.txt"):
            txt = f.read_text(encoding="utf-8", errors="replace")
            inj_hits = [pat.pattern for pat in PROMPT_INJECTION_PATTERNS if pat.search(txt)]
            llms_files.append({"path": rel, "bytes": len(txt.encode("utf-8", errors="ignore")), "injection_hits": inj_hits})
            if inj_hits:
                issues.append({
                    "severity": "blocker",
                    "code": "LLMSTXT_PROMPT_INJECTION",
                    "file": rel,
                    "message": f"{rel} contains prompt-injection-like text; audit and lock down write access.",
                })

        if CATCHALL_ROUTE_RE.search(rel) and any(seg in f.parts for seg in ("app", "pages", "routes")):
            catchall_routes.append(rel)

        # Source template checks (skip built HTML files so they are audited once by audit_html, never double-counted)
        if f in source_set and f.suffix.lower() in SOURCE_EXTS and f.stat().st_size < 512_000:
            txt = f.read_text(encoding="utf-8", errors="replace")
            for lineno, line in enumerate(txt.splitlines(), 1):
                if FAKE_FRESHNESS_RE.search(line):
                    issues.append({
                        "severity": "high",
                        "code": "DYNAMIC_FAKE_FRESHNESS_DATE",
                        "file": f"{rel}:{lineno}",
                        "message": "Template appears to stamp dateModified/lastmod with current runtime date (Dec 2026 QRG Sec. 9.4 demotion trigger).",
                    })
                m_schema = RETIRED_SCHEMA_RE.search(line)
                if m_schema:
                    stype = m_schema.group(1)
                    issues.append({
                        "severity": "info",
                        "code": "SOURCE_RETIRED_SCHEMA",
                        "file": f"{rel}:{lineno}",
                        "message": f"Source template references retired Google rich-result type '{stype}': {RETIRED_GOOGLE_SCHEMA[stype]}",
                    })
                if REL_PREV_NEXT_RE.search(line):
                    issues.append({
                        "severity": "info",
                        "code": "SOURCE_DEPRECATED_REL_PREV_NEXT",
                        "file": f"{rel}:{lineno}",
                        "message": "Template emits deprecated rel=prev/next (ignored by Google since 2019; ensure self-canonicals on paginated pages).",
                    })

        # Collect built HTML files for full deterministic auditing
        if scan_built_html and f.suffix.lower() == ".html":
            if any(part in BUILD_OUTPUT_DIRS for part in f.parts):
                built_html_candidates.append(f)

    # Audit sampled built HTML files + cross-page built checks (duplicate titles, bidirectional hreflang, Disallow+noindex conflict)
    from robots_check import evaluate_path, parse_robots_txt
    parsed_robots_groups = [g for rt in robots_texts for g in parse_robots_txt(rt)["groups"]]

    html_reports: list[dict] = []
    title_map: dict[str, list[str]] = {}
    hreflang_graph: dict[str, set[str]] = {}
    for hf in built_html_candidates[:max_html_files]:
        rel = str(hf.relative_to(root))
        html = hf.read_text(encoding="utf-8", errors="replace")
        rep = audit_html(html, url=rel)
        html_reports.append({
            "file": rel,
            "html_bytes": rep["html_bytes"],
            "word_count_raw_html": rep["word_count_raw_html"],
            "title": rep["title"],
            "canonical": rep["canonical"],
            "is_noindex": rep["is_noindex"],
            "jsonld_count": len(rep["jsonld_raw_html"]),
            "issues": rep["issues"],
        })
        if rep["title"]:
            title_map.setdefault(rep["title"], []).append(rel)
        if rep["hreflang"] and rep["canonical"]:
            hreflang_graph[rep["canonical"].rstrip("/")] = {h["href"].rstrip("/") for h in rep["hreflang"]}
        if rep["is_noindex"]:
            web_path = re.sub(r"^(?:dist|build|out|_site|public)/", "/", rel).replace("/index.html", "/")
            norm_paths = {web_path.rstrip("/") or "/", re.sub(r"\.html$", "", web_path).rstrip("/") or "/"}
            if rep["canonical"]:
                norm_paths.add(urlparse(rep["canonical"]).path.rstrip("/") or "/")
            if sitemap_loc_paths and norm_paths.intersection(sitemap_loc_paths):
                issues.append({
                    "severity": "high",
                    "code": "SITEMAP_NOINDEX_URL",
                    "file": rel,
                    "message": f"Built page {rel} carries noindex but is listed in an XML sitemap (contradictory indexation signals).",
                })
            if parsed_robots_groups and not evaluate_path(parsed_robots_groups, "Googlebot", web_path)["allowed"]:
                issues.append({
                    "severity": "blocker",
                    "code": "ROBOTS_DISALLOW_CONFLICTS_WITH_NOINDEX",
                    "file": rel,
                    "message": f"Built page {rel} ({web_path}) carries noindex while robots.txt disallows Googlebot from crawling it — crawlers cannot see noindex on blocked paths.",
                })
        for iss in rep["issues"]:
            issues.append({**iss, "file": rel})

    for src_norm, targets in hreflang_graph.items():
        for tgt_norm in targets:
            if tgt_norm != src_norm and tgt_norm in hreflang_graph and src_norm not in hreflang_graph[tgt_norm]:
                issues.append({
                    "severity": "high",
                    "code": "HREFLANG_NOT_BIDIRECTIONAL",
                    "file": src_norm,
                    "message": f"One-way hreflang in built HTML: {src_norm} links to {tgt_norm}, which does not link back.",
                })

    for t, paths in title_map.items():
        if len(paths) > 1:
            issues.append({
                "severity": "medium",
                "code": "BUILT_HTML_DUPLICATE_TITLES",
                "file": paths[0],
                "message": f"{len(paths)} built HTML files share identical <title> '{t[:80]}': {', '.join(paths[:4])}",
            })

    if not robots_files:
        issues.append({
            "severity": "low",
            "code": "REPO_NO_ROBOTS_FILE",
            "file": ".",
            "message": "No robots.txt or robots.ts/js route found in repo (verify if generated at CDN/platform edge).",
        })
    if not sitemap_files:
        issues.append({
            "severity": "low",
            "code": "REPO_NO_SITEMAP_FILE",
            "file": ".",
            "message": "No sitemap.xml or sitemap.ts/js route found in repo (verify if generated at build/edge).",
        })

    sev_counts = Counter(i["severity"] for i in issues)

    return {
        "repo": str(root),
        "frameworks": frameworks,
        "files_scanned": len(files),
        "robots_files": robots_files,
        "sitemap_files": sitemap_files,
        "header_and_redirect_configs": header_configs,
        "llms_files": llms_files,
        "catchall_routes": catchall_routes[:20],
        "built_html_audited": len(html_reports),
        "built_html_total_found": len(built_html_candidates),
        "built_html_reports": html_reports,
        "issues": issues,
        "summary": {
            "total_issues": len(issues),
            "by_severity": dict(sev_counts),
        },
    }
