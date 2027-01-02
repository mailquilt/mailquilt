"""RFC 9309 robots.txt parser, 15-bot AI/search evaluator, and optional live WAF probe."""

from __future__ import annotations

import json
import re
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import dataclass, field
from pathlib import Path

# Categorized bots verified as of late 2026.
BOT_PROFILES: list[dict[str, str]] = [
    {"token": "Googlebot", "category": "search", "owner": "Google", "note": "Google Search, AI Overviews, AI Mode, Discover"},
    {"token": "Bingbot", "category": "search", "owner": "Microsoft", "note": "Bing Search, Copilot, DuckDuckGo web backend"},
    {"token": "Applebot", "category": "search", "owner": "Apple", "note": "Siri, Spotlight, Safari (falls back to Googlebot if absent)"},
    {"token": "YandexBot", "category": "search", "owner": "Yandex", "note": "Yandex Search (supports Clean-param)"},
    {"token": "OAI-SearchBot", "category": "ai-search", "owner": "OpenAI", "note": "ChatGPT Search discovery and citations"},
    {"token": "Claude-SearchBot", "category": "ai-search", "owner": "Anthropic", "note": "Claude Search discovery and citations"},
    {"token": "PerplexityBot", "category": "ai-search", "owner": "Perplexity", "note": "Perplexity search index (states no model training)"},
    {"token": "DuckAssistBot", "category": "ai-search", "owner": "DuckDuckGo", "note": "DuckDuckGo AI answers (no model training)"},
    {"token": "ChatGPT-User", "category": "user-fetch", "owner": "OpenAI", "note": "Live user-triggered fetch (robots.txt may not apply)"},
    {"token": "Claude-User", "category": "user-fetch", "owner": "Anthropic", "note": "Live user-triggered fetch (documented as obeying robots.txt)"},
    {"token": "Perplexity-User", "category": "user-fetch", "owner": "Perplexity", "note": "Live user-triggered fetch (generally ignores robots.txt)"},
    {"token": "GPTBot", "category": "ai-training", "owner": "OpenAI", "note": "Model training opt-out; does not block ChatGPT Search"},
    {"token": "ClaudeBot", "category": "ai-training", "owner": "Anthropic", "note": "Model training opt-out; does not block Claude Search"},
    {"token": "Google-Extended", "category": "ai-training", "owner": "Google", "note": "Gemini training/non-Search grounding opt-out; preserves Google Search"},
    {"token": "Applebot-Extended", "category": "ai-training", "owner": "Apple", "note": "Control token only (never crawls); opts out of Apple model training"},
]

ASSET_BLOCK_PATTERNS = (
    "/_next/",
    "/static/",
    "/assets/",
    "/*.js",
    "/*.css",
    ".js",
    ".css",
)


@dataclass
class RobotRule:
    directive: str  # "allow" | "disallow"
    pattern: str
    line: int


@dataclass
class RobotGroup:
    agents: list[str] = field(default_factory=list)
    rules: list[RobotRule] = field(default_factory=list)
    crawl_delay: str | None = None
    clean_params: list[str] = field(default_factory=list)
    start_line: int = 0


def parse_robots_txt(text: str) -> dict:
    """Parse robots.txt per RFC 9309 grouping semantics."""
    groups: list[RobotGroup] = []
    sitemaps: list[dict] = []
    current: RobotGroup | None = None
    seen_non_ua_in_group = False

    for lineno, raw_line in enumerate(text.splitlines(), 1):
        line = raw_line.split("#", 1)[0].strip()
        if not line or ":" not in line:
            continue
        key, value = line.split(":", 1)
        key_l = key.strip().lower()
        val = value.strip()

        if key_l == "sitemap":
            if val:
                sitemaps.append({"url": val, "line": lineno})
            continue

        if key_l == "user-agent":
            if current is None or seen_non_ua_in_group:
                current = RobotGroup(start_line=lineno)
                groups.append(current)
                seen_non_ua_in_group = False
            if val:
                current.agents.append(val)
            continue

        if current is None:
            continue

        if key_l in ("allow", "disallow"):
            seen_non_ua_in_group = True
            current.rules.append(RobotRule(directive=key_l, pattern=val, line=lineno))
        elif key_l == "crawl-delay":
            seen_non_ua_in_group = True
            current.crawl_delay = val
        elif key_l == "clean-param":
            seen_non_ua_in_group = True
            current.clean_params.append(val)

    return {"groups": groups, "sitemaps": sitemaps}


def _match_pattern(pattern: str, path: str) -> int | None:
    """Return RFC 9309 match length in pattern characters, or None if no match."""
    if pattern == "":
        # RFC 9309: empty Disallow matches nothing (allows everything).
        return None
    end_anchor = pattern.endswith("$")
    core = pattern[:-1] if end_anchor else pattern
    parts = [re.escape(part) for part in core.split("*")]
    regex = "^" + ".*".join(parts) + ("$" if end_anchor else "")
    if re.search(regex, path):
        return len(pattern)
    return None


def _select_groups(groups: list[RobotGroup], bot_token: str) -> tuple[list[RobotGroup], str]:
    """Select the most specific RFC 9309 group(s), including Yandex alias and Applebot -> Googlebot fallback."""
    token_l = bot_token.lower()
    exact = [g for g in groups if any(a.lower() == token_l for a in g.agents)]
    if exact:
        return exact, f"explicit:{bot_token}"
    # Documented Yandex alias: 'User-agent: Yandex' matches YandexBot (do NOT prefix-match Applebot -> Applebot-Extended).
    if token_l == "yandexbot":
        yx = [g for g in groups if any(a.lower() == "yandex" for a in g.agents)]
        if yx:
            return yx, "alias:Yandex"
    # Documented Applebot behavior: falls back to Googlebot if no Applebot group exists.
    if token_l == "applebot":
        gb = [g for g in groups if any(a.lower() == "googlebot" for a in g.agents)]
        if gb:
            return gb, "fallback:Googlebot"
    wildcard = [g for g in groups if any(a == "*" for a in g.agents)]
    if wildcard:
        return wildcard, "wildcard:*"
    return [], "none(default-allow)"


def evaluate_path(groups: list[RobotGroup], bot_token: str, path: str = "/") -> dict:
    """Evaluate whether bot_token is allowed on path under RFC 9309."""
    selected, matched_via = _select_groups(groups, bot_token)
    if not selected:
        return {
            "allowed": True,
            "matched_via": matched_via,
            "matched_rule": None,
            "matched_line": None,
        }

    best_len = -1
    best_directive = "allow"
    best_rule: RobotRule | None = None

    for grp in selected:
        for rule in grp.rules:
            mlen = _match_pattern(rule.pattern, path)
            if mlen is None:
                continue
            # RFC 9309: longest match wins; on equal length, Allow wins over Disallow.
            if mlen > best_len or (mlen == best_len and rule.directive == "allow" and best_directive == "disallow"):
                best_len = mlen
                best_directive = rule.directive
                best_rule = rule

    return {
        "allowed": best_directive == "allow",
        "matched_via": matched_via,
        "matched_rule": f"{best_rule.directive.title()}: {best_rule.pattern}" if best_rule else None,
        "matched_line": best_rule.line if best_rule else None,
    }


def analyze_robots_text(text: str, test_paths: list[str] | None = None) -> dict:
    """Run full RFC 9309 analysis and detect common SEO/AI-search self-own bugs."""
    parsed = parse_robots_txt(text)
    groups: list[RobotGroup] = parsed["groups"]
    sitemaps: list[dict] = parsed["sitemaps"]
    paths = test_paths or ["/"]

    bot_matrix: list[dict] = []
    for bot in BOT_PROFILES:
        res_root = evaluate_path(groups, bot["token"], paths[0])
        per_path = {p: evaluate_path(groups, bot["token"], p)["allowed"] for p in paths}
        bot_matrix.append({
            **bot,
            "root_allowed": res_root["allowed"],
            "matched_via": res_root["matched_via"],
            "matched_rule": res_root["matched_rule"],
            "matched_line": res_root["matched_line"],
            "paths": per_path,
        })

    issues: list[dict] = []

    # 1. Classic search engines blocked at root
    for row in bot_matrix:
        if row["category"] == "search" and not row["root_allowed"]:
            issues.append({
                "severity": "blocker",
                "code": "ROBOTS_BLOCKS_SEARCH_ENGINE",
                "message": f"{row['token']} ({row['owner']}) is blocked at '/' via {row['matched_via']} ({row['matched_rule']} at line {row['matched_line']}).",
            })

    # 2. AI search/grounding crawlers blocked at root
    blocked_ai_search = [r for r in bot_matrix if r["category"] == "ai-search" and not r["root_allowed"]]
    if blocked_ai_search:
        names = ", ".join(f"{r['token']} ({r['matched_via']})" for r in blocked_ai_search)
        sev = "high" if any(r["matched_via"] == "wildcard:*" for r in blocked_ai_search) else "info"
        issues.append({
            "severity": sev,
            "code": "ROBOTS_BLOCKS_AI_SEARCH",
            "message": f"AI search/grounding crawlers blocked at '/': {names}. Confirm whether this is intentional; blocking training bots (GPTBot, ClaudeBot, Google-Extended) does not require blocking AI search crawlers.",
        })

    # 3. RFC 9309 named-group private-path omission trap
    wildcard_disallows = {
        r.pattern
        for g in groups
        if any(a == "*" for a in g.agents)
        for r in g.rules
        if r.directive == "disallow" and r.pattern and r.pattern != "/"
    }
    if wildcard_disallows:
        for g in groups:
            named = [a for a in g.agents if a != "*"]
            if not named:
                continue
            has_root_disallow = any(r.directive == "disallow" and r.pattern == "/" for r in g.rules)
            if has_root_disallow:
                continue
            grp_disallows = {r.pattern for r in g.rules if r.directive == "disallow" and r.pattern}
            missing = sorted(wildcard_disallows - grp_disallows)
            if missing:
                issues.append({
                    "severity": "medium",
                    "code": "RFC9309_NAMED_GROUP_DROPS_WILDCARD_DISALLOWS",
                    "message": f"Named group {', '.join(named)} (line {g.start_line}) overrides User-agent: * under RFC 9309 and does not repeat private disallows: {', '.join(missing[:6])}.",
                })

    # 4. Rendering assets (CSS/JS/_next/static) blocked
    for g in groups:
        for r in g.rules:
            if r.directive == "disallow" and any(pat in r.pattern.lower() for pat in ASSET_BLOCK_PATTERNS):
                issues.append({
                    "severity": "high",
                    "code": "ROBOTS_BLOCKS_RENDER_ASSETS",
                    "message": f"Line {r.line} ({', '.join(g.agents)}) disallows rendering assets '{r.pattern}', which can break Googlebot/Applebot rendering.",
                })

    # 5. Missing Sitemap directive
    if not sitemaps:
        issues.append({
            "severity": "low",
            "code": "ROBOTS_NO_SITEMAP",
            "message": "No Sitemap directive declared in robots.txt (useful for discovery, though not strictly required if submitted in Search Console).",
        })

    # 6. Check Crawl-delay on Googlebot (ignored by Googlebot, respected by Bingbot/Claude/Yandex)
    for g in groups:
        if g.crawl_delay and any(a.lower() == "googlebot" for a in g.agents):
            issues.append({
                "severity": "info",
                "code": "GOOGLEBOT_IGNORES_CRAWL_DELAY",
                "message": f"Line {g.start_line}: Googlebot ignores Crawl-delay (Bingbot, YandexBot, and Claude bots obey it).",
            })

    return {
        "group_count": len(groups),
        "sitemaps": sitemaps,
        "bots": bot_matrix,
        "issues": issues,
    }


def fetch_robots(origin_or_file: str, timeout: int = 12, extra_headers: dict[str, str] | None = None) -> dict:
    """Fetch robots.txt from a URL/domain or read from a local file path."""
    path_obj = Path(origin_or_file)
    if path_obj.is_file():
        text = path_obj.read_text(encoding="utf-8", errors="replace")
        return {
            "source": str(path_obj),
            "status": 200,
            "final_url": str(path_obj),
            "rfc9309_policy": "parsed",
            "text": text,
        }

    url = origin_or_file.strip()
    if not url.startswith(("http://", "https://")):
        url = "https://" + url
    parsed = urllib.parse.urlsplit(url)
    robots_url = f"{parsed.scheme}://{parsed.netloc}/robots.txt"

    hdrs = {"User-Agent": "Mozilla/5.0 (compatible; seo-receipts/0.1)"}
    if extra_headers:
        hdrs.update(extra_headers)
    req = urllib.request.Request(robots_url, headers=hdrs)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            status = resp.getcode()
            body = resp.read(512 * 1024).decode("utf-8", errors="replace")
            return {
                "source": robots_url,
                "status": status,
                "final_url": resp.geturl(),
                "rfc9309_policy": "parsed",
                "text": body,
            }
    except urllib.error.HTTPError as exc:
        code = exc.code
        policy = "allow-all (RFC 9309 4xx)" if 400 <= code < 500 else "disallow-all (RFC 9309 5xx)"
        return {
            "source": robots_url,
            "status": code,
            "final_url": robots_url,
            "rfc9309_policy": policy,
            "text": "",
            "error": f"HTTP {code}",
        }
    except Exception as exc:
        return {
            "source": robots_url,
            "status": 0,
            "final_url": robots_url,
            "rfc9309_policy": "unreachable",
            "text": "",
            "error": str(exc),
        }


def probe_waf_for_bots(url: str, timeout: int = 6, extra_headers: dict[str, str] | None = None) -> list[dict]:
    """Probe a live URL in parallel with representative search & AI bot UAs to spot CDN/WAF 403/challenge blocks."""
    from concurrent.futures import ThreadPoolExecutor

    probe_uas = [
        ("Googlebot", "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)"),
        ("Bingbot", "Mozilla/5.0 (compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)"),
        ("OAI-SearchBot", "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; OAI-SearchBot/1.0; +https://openai.com/searchbot"),
        ("Claude-SearchBot", "Claude-SearchBot/1.0 (+https://support.anthropic.com)"),
        ("PerplexityBot", "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; PerplexityBot/1.0; +https://perplexity.ai/perplexitybot"),
        ("GPTBot", "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; GPTBot/1.2; +https://openai.com/gptbot"),
    ]

    def _one(item: tuple[str, str]) -> dict:
        name, ua = item
        hdrs = {"User-Agent": ua, "Accept": "text/html,*/*"}
        if extra_headers:
            hdrs.update(extra_headers)
        req = urllib.request.Request(url, headers=hdrs)
        try:
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                chunk = resp.read(32768).decode("utf-8", errors="replace")
                cf_challenge = "cf-browser-verification" in chunk.lower() or "just a moment..." in chunk.lower()
                return {
                    "bot": name,
                    "status": resp.getcode(),
                    "final_url": resp.geturl(),
                    "challenge_suspected": cf_challenge,
                    "note": "Local IP probe; IP-verifying CDNs may treat real verified bot IPs differently.",
                }
        except urllib.error.HTTPError as exc:
            return {
                "bot": name,
                "status": exc.code,
                "final_url": url,
                "challenge_suspected": exc.code in (403, 429, 503),
                "note": "HTTP error on UA probe; confirm CDN/WAF bot rules.",
            }
        except Exception as exc:
            return {
                "bot": name,
                "status": 0,
                "final_url": url,
                "challenge_suspected": False,
                "error": str(exc),
            }

    with ThreadPoolExecutor(max_workers=len(probe_uas)) as ex:
        return list(ex.map(_one, probe_uas))


def run_robots_command(
    target: str,
    test_paths: list[str] | None = None,
    probe_url: str | None = None,
    extra_headers: dict[str, str] | None = None,
) -> dict:
    fetched = fetch_robots(target, extra_headers=extra_headers)
    if fetched["status"] == 200:
        analysis = analyze_robots_text(fetched["text"], test_paths=test_paths)
    else:
        analysis = {
            "group_count": 0,
            "sitemaps": [],
            "bots": [],
            "issues": [{
                "severity": "blocker" if fetched["status"] >= 500 or fetched["status"] == 0 else "info",
                "code": "ROBOTS_HTTP_NON_200",
                "message": f"robots.txt returned status {fetched['status']} ({fetched['rfc9309_policy']}).",
            }],
        }
    out = {
        "source": fetched["source"],
        "status": fetched["status"],
        "rfc9309_policy": fetched["rfc9309_policy"],
        **analysis,
    }
    if probe_url:
        out["waf_probe"] = probe_waf_for_bots(probe_url, extra_headers=extra_headers)
    return out


if __name__ == "__main__":
    import sys
    if len(sys.argv) < 2:
        raise SystemExit("Usage: robots_check.py <url-or-file>")
    print(json.dumps(run_robots_command(sys.argv[1]), indent=2))
