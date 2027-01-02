"""Deterministic Google Search Console CSV analyzer (zero dependencies).

Handles standard GSC exports (Pages, Queries, Dates, or Query+Page) as well as
monthly/section rollup CSVs. Detects:
  - Sep 12, 2025 &num=100 impression discontinuity (impressions drop, clicks flat, avg position improves)
  - Great Decoupling / AIO CTR compression (impressions flat/up, position stable, CTR drops)
  - Real traffic crashes (clicks & impressions plunge)
  - Striking-distance quick wins (positions 4-20)
  - Keyword cannibalization (same query served by 2+ URLs)
  - 4-Gate content pruning buckets (Keep/Refresh vs. Consolidate vs. Prune 410)
"""

from __future__ import annotations

import csv
import re
from collections import defaultdict
from pathlib import Path


def _norm_header(h: str) -> str:
    return re.sub(r"[^a-z0-9]+", "_", h.strip().lower()).strip("_")


def _parse_num(val: str | None) -> float | None:
    if val is None:
        return None
    s = str(val).strip().replace(",", "").replace("%", "")
    if not s or s == "-":
        return None
    try:
        return float(s)
    except ValueError:
        return None


def _pick_col(headers: list[str], candidates: tuple[str, ...]) -> str | None:
    norm_map = {_norm_header(h): h for h in headers}
    for c in candidates:
        if c in norm_map:
            return norm_map[c]
    for nh, orig in norm_map.items():
        if any(c in nh for c in candidates):
            return orig
    return None


def analyze_gsc_csv(csv_path: str) -> dict:
    p = Path(csv_path)
    if not p.is_file():
        raise FileNotFoundError(f"CSV file not found: {csv_path}")

    with p.open("r", encoding="utf-8-sig", newline="") as fh:
        reader = csv.DictReader(fh)
        headers = list(reader.fieldnames or [])
        rows = list(reader)

    col_date = _pick_col(headers, ("date", "month", "period", "week"))
    col_page = _pick_col(headers, ("top_pages", "page", "url", "section", "path", "landing_page"))
    col_query = _pick_col(headers, ("top_queries", "query", "keyword"))
    col_clicks = _pick_col(headers, ("clicks", "organic_clicks"))
    col_impr = _pick_col(headers, ("impressions", "impr"))
    col_ctr = _pick_col(headers, ("ctr", "click_through_rate"))
    col_pos = _pick_col(headers, ("position", "avg_position", "average_position"))
    col_rd = _pick_col(headers, ("referring_domains", "ref_domains", "rd", "backlinks"))
    col_conv = _pick_col(headers, ("conversions", "trial_signups", "signups", "leads", "revenue"))

    issues: list[dict] = []
    striking_distance: list[dict] = []
    cannibalization: list[dict] = []
    pruning: dict[str, list[dict]] = {"keep_or_refresh": [], "prune_candidates": [], "needs_manual_check": []}

    # 1. Time-series / section trend analysis (detects Sep 2025 &num=100 artifact, AIO decoupling, real crashes)
    if col_date and col_clicks and col_impr:
        by_group: dict[str, list[dict]] = defaultdict(list)
        for r in rows:
            grp = (r.get(col_page) or "site").strip() if col_page else "site"
            by_group[grp].append({
                "date": (r.get(col_date) or "").strip(),
                "clicks": _parse_num(r.get(col_clicks)) or 0.0,
                "impressions": _parse_num(r.get(col_impr)) or 0.0,
                "ctr": _parse_num(r.get(col_ctr)),
                "pos": _parse_num(r.get(col_pos)),
                "rd": _parse_num(r.get(col_rd)),
                "conv": _parse_num(r.get(col_conv)),
            })

        for grp, pts in sorted(by_group.items()):
            pts.sort(key=lambda x: x["date"])
            if len(pts) < 2:
                continue
            # Compare consecutive periods for sharp step changes
            for prev, curr in zip(pts, pts[1:]):
                p_imp, c_imp = prev["impressions"], curr["impressions"]
                p_clk, c_clk = prev["clicks"], curr["clicks"]
                p_pos, c_pos = prev["pos"], curr["pos"]

                imp_ratio = (c_imp / p_imp) if p_imp > 0 else 1.0
                clk_ratio = (c_clk / p_clk) if p_clk > 0 else 1.0

                # Sep 2025 &num=100 signature: impressions drop >=30%, clicks stay flat (>=0.85), position improves
                if p_imp >= 1000 and imp_ratio <= 0.70 and clk_ratio >= 0.85 and (
                    p_pos is not None and c_pos is not None and c_pos < p_pos - 1.5
                ):
                    is_sep2025 = curr["date"].startswith("2025-09")
                    issues.append({
                        "severity": "info",
                        "code": "GSC_NUM100_ARTIFACT_SUSPECTED",
                        "target": grp,
                        "message": (
                            f"{grp} ({prev['date']} -> {curr['date']}): impressions dropped {round((1-imp_ratio)*100,1)}% "
                            f"({int(p_imp):,} -> {int(c_imp):,}) while clicks stayed flat ({int(p_clk):,} -> {int(c_clk):,}) "
                            f"and avg position improved ({p_pos} -> {c_pos}). "
                            + ("Matches Google's Sep 12, 2025 &num=100 bot-impression cleanup — NOT a ranking drop; do NOT prune."
                               if is_sep2025 else "Signature matches a reporting/impression artifact rather than real click loss.")
                        ),
                    })
                # Real crash: clicks AND impressions collapse >=50%
                elif p_clk >= 50 and clk_ratio <= 0.50 and imp_ratio <= 0.50:
                    issues.append({
                        "severity": "blocker",
                        "code": "GSC_TRAFFIC_AND_IMPRESSION_CRASH",
                        "target": grp,
                        "message": (
                            f"{grp} ({prev['date']} -> {curr['date']}): clicks fell {round((1-clk_ratio)*100,1)}% "
                            f"({int(p_clk):,} -> {int(c_clk):,}) and impressions fell {round((1-imp_ratio)*100,1)}% "
                            f"({int(p_imp):,} -> {int(c_imp):,}). Check deploys, noindex/X-Robots-Tag, robots.txt, and Manual Actions first."
                        ),
                    })
                # Great Decoupling / AIO CTR compression: impressions steady/up, position stable, clicks drop >=20%
                elif p_clk >= 50 and imp_ratio >= 0.95 and clk_ratio <= 0.80 and (
                    p_pos is None or c_pos is None or abs(c_pos - p_pos) <= 1.5
                ):
                    issues.append({
                        "severity": "medium",
                        "code": "GSC_CTR_DECOUPLING_AIO_COMPRESSION",
                        "target": grp,
                        "message": (
                            f"{grp} ({prev['date']} -> {curr['date']}): impressions held/grew ({int(p_imp):,} -> {int(c_imp):,}) "
                            f"at stable position ({p_pos} -> {c_pos}) while clicks fell {round((1-clk_ratio)*100,1)}% "
                            f"({int(p_clk):,} -> {int(c_clk):,}). Classic Great Decoupling / AIO CTR compression — refresh & protect equity; do not delete."
                        ),
                    })

            # 4-Gate Pruning classification on latest period
            latest = pts[-1]
            total_clicks = sum(x["clicks"] for x in pts)
            rd = latest["rd"]
            conv = latest["conv"]
            if total_clicks == 0 and (rd is None or rd == 0) and (conv is None or conv == 0):
                pruning["prune_candidates"].append({
                    "target": grp,
                    "total_clicks": int(total_clicks),
                    "latest_impressions": int(latest["impressions"]),
                    "referring_domains": rd,
                    "conversions": conv,
                    "action": "Prune (410/noindex) if also off-ICP/thin — never bulk-301 to homepage.",
                })
            elif (rd and rd > 0) or (conv and conv > 0) or latest["clicks"] >= 100:
                pruning["keep_or_refresh"].append({
                    "target": grp,
                    "latest_clicks": int(latest["clicks"]),
                    "referring_domains": rd,
                    "conversions": conv,
                    "action": "Keep and refresh (holds active traffic, referring domains, or conversions).",
                })
            else:
                pruning["needs_manual_check"].append({"target": grp, "total_clicks": int(total_clicks)})

    # 1b. 4-Gate Pruning on standard date-less GSC Pages.csv exports
    elif col_page and col_clicks and col_impr:
        by_page: dict[str, dict] = {}
        for r in rows:
            pg = (r.get(col_page) or "").strip()
            if not pg:
                continue
            rec = by_page.setdefault(pg, {"clicks": 0.0, "impressions": 0.0, "rd": None, "conv": None})
            rec["clicks"] += _parse_num(r.get(col_clicks)) or 0.0
            rec["impressions"] += _parse_num(r.get(col_impr)) or 0.0
            if col_rd and _parse_num(r.get(col_rd)) is not None:
                rec["rd"] = _parse_num(r.get(col_rd))
            if col_conv and _parse_num(r.get(col_conv)) is not None:
                rec["conv"] = _parse_num(r.get(col_conv))
        for pg, rec in sorted(by_page.items()):
            rd, conv = rec["rd"], rec["conv"]
            if rec["clicks"] == 0 and (rd is None or rd == 0) and (conv is None or conv == 0):
                pruning["prune_candidates"].append({
                    "target": pg,
                    "total_clicks": 0,
                    "latest_impressions": int(rec["impressions"]),
                    "referring_domains": rd,
                    "conversions": conv,
                    "action": "Prune (410/noindex) if also off-ICP/thin — never bulk-301 to homepage.",
                })
            elif (rd and rd > 0) or (conv and conv > 0) or rec["clicks"] >= 100:
                pruning["keep_or_refresh"].append({
                    "target": pg,
                    "latest_clicks": int(rec["clicks"]),
                    "referring_domains": rd,
                    "conversions": conv,
                    "action": "Keep and refresh (holds active traffic, referring domains, or conversions).",
                })
            else:
                pruning["needs_manual_check"].append({"target": pg, "total_clicks": int(rec["clicks"])})

    # 2. Striking-distance quick wins (positions 4-20)
    if col_pos and col_impr and (col_query or col_page):
        for r in rows:
            pos = _parse_num(r.get(col_pos))
            imp = _parse_num(r.get(col_impr)) or 0.0
            clk = _parse_num(r.get(col_clicks)) if col_clicks else 0.0
            if pos is not None and 4.0 <= pos <= 20.0 and imp >= 500:
                striking_distance.append({
                    "target": (r.get(col_query) or r.get(col_page) or "").strip(),
                    "page": (r.get(col_page) or "").strip() if col_page else None,
                    "impressions": int(imp),
                    "clicks": int(clk or 0),
                    "position": pos,
                })
        striking_distance.sort(key=lambda x: x["impressions"], reverse=True)

    # 3. Cannibalization (only when both Query and Page columns exist)
    if col_query and col_page and col_impr:
        q_pages: dict[str, dict[str, float]] = defaultdict(lambda: defaultdict(float))
        for r in rows:
            q = (r.get(col_query) or "").strip().lower()
            pg = (r.get(col_page) or "").strip()
            imp = _parse_num(r.get(col_impr)) or 0.0
            if q and pg and imp > 0:
                q_pages[q][pg] += imp
        for q, pm in q_pages.items():
            if len(pm) >= 2:
                total_q_imp = sum(pm.values())
                ranked = sorted(pm.items(), key=lambda kv: kv[1], reverse=True)
                # Flag when 2nd URL carries >=20% of the query's impressions
                if total_q_imp >= 200 and ranked[1][1] / total_q_imp >= 0.20:
                    cannibalization.append({
                        "query": q,
                        "total_impressions": int(total_q_imp),
                        "pages": [{"page": pg, "impressions": int(v)} for pg, v in ranked[:4]],
                    })
        cannibalization.sort(key=lambda x: x["total_impressions"], reverse=True)

    return {
        "source": str(p),
        "rows_parsed": len(rows),
        "detected_columns": {
            "date": col_date, "page": col_page, "query": col_query,
            "clicks": col_clicks, "impressions": col_impr, "ctr": col_ctr,
            "position": col_pos, "referring_domains": col_rd, "conversions": col_conv,
        },
        "issues": issues,
        "pruning_4_gate": pruning,
        "striking_distance_top": striking_distance[:20],
        "cannibalization_top": cannibalization[:20],
        "summary": {
            "total_issues": len(issues),
            "prune_candidates": len(pruning["prune_candidates"]),
            "keep_or_refresh": len(pruning["keep_or_refresh"]),
            "striking_distance": len(striking_distance),
            "cannibalization": len(cannibalization),
        },
    }
