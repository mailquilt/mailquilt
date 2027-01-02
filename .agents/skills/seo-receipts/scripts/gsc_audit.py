"""Deterministic Google Search Console CSV analyzer (zero dependencies).

Handles standard GSC exports (Pages, Queries, Dates/Chart, or Query+Page) as well as
monthly/section rollup CSVs (comma, semicolon, or tab delimited). Detects:
  - Sep 12, 2025 &num=100 impression discontinuity (impressions drop, clicks flat, avg position improves)
  - Great Decoupling / AIO CTR compression (impressions flat/up, position stable, CTR drops)
  - Real traffic crashes (clicks & impressions plunge; aggregates daily data weekly to avoid weekend false alarms)
  - Gradual multi-period click decay
  - Striking-distance quick wins (positions 4-20)
  - Keyword cannibalization (same query served by 2+ URLs)
  - 4-Gate content pruning buckets (Keep/Refresh vs. Consolidate vs. Prune 410 vs. Manual Check)
"""

from __future__ import annotations

import csv
import re
from collections import defaultdict
from datetime import date, datetime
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
        tokens = set(nh.split("_"))
        for c in candidates:
            # Short tokens like 'rd' must match a whole word segment, never 'word_count'.
            if len(c) < 4:
                if c in tokens:
                    return orig
            elif c in nh:
                return orig
    return None


def _parse_date(raw: str) -> tuple[date | None, str]:
    s = raw.strip()
    if not s:
        return None, ""
    # YYYY-MM-DD
    for fmt in ("%Y-%m-%d", "%Y/%m/%d", "%Y-%m", "%Y/%m", "%m/%Y", "%m-%Y", "%m/%d/%Y", "%d/%m/%Y"):
        try:
            dt = datetime.strptime(s, fmt).date()
            return dt, dt.isoformat()
        except ValueError:
            continue
    # ISO week YYYY-Www
    m_wk = re.match(r"^(\d{4})-W(\d{2})$", s, re.I)
    if m_wk:
        try:
            dt = date.fromisocalendar(int(m_wk.group(1)), int(m_wk.group(2)), 1)
            return dt, dt.isoformat()
        except ValueError:
            pass
    return None, s


def _sniff_delimiter(sample: str) -> str:
    try:
        dialect = csv.Sniffer().sniff(sample, delimiters=",;\t")
        return dialect.delimiter
    except csv.Error:
        first_line = sample.splitlines()[0] if sample else ""
        if first_line.count(";") > first_line.count(","):
            return ";"
        if first_line.count("\t") > first_line.count(","):
            return "\t"
        return ","


def _aggregate_series(raw_pts: list[dict]) -> list[dict]:
    """Aggregate duplicate (group, date) rows and roll up daily exports into 7-day buckets."""
    by_date: dict[str, dict] = {}
    for pt in raw_pts:
        key = pt["sort_key"]
        rec = by_date.setdefault(key, {
            "date": pt["date"],
            "parsed_date": pt["parsed_date"],
            "sort_key": key,
            "clicks": 0.0,
            "impressions": 0.0,
            "pos_num": 0.0,
            "pos_den": 0.0,
            "rd": None,
            "conv": None,
        })
        rec["clicks"] += pt["clicks"]
        rec["impressions"] += pt["impressions"]
        if pt["pos"] is not None:
            weight = pt["impressions"] if pt["impressions"] > 0 else 1.0
            rec["pos_num"] += pt["pos"] * weight
            rec["pos_den"] += weight
        if pt["rd"] is not None:
            rec["rd"] = max(rec["rd"] or 0.0, pt["rd"])
        if pt["conv"] is not None:
            rec["conv"] = max(rec["conv"] or 0.0, pt["conv"])

    pts = []
    for rec in sorted(by_date.values(), key=lambda x: x["sort_key"]):
        pos = round(rec["pos_num"] / rec["pos_den"], 2) if rec["pos_den"] > 0 else None
        pts.append({
            "date": rec["date"],
            "parsed_date": rec["parsed_date"],
            "sort_key": rec["sort_key"],
            "clicks": rec["clicks"],
            "impressions": rec["impressions"],
            "pos": pos,
            "rd": rec["rd"],
            "conv": rec["conv"],
        })

    # Detect daily granularity (median step <= 2 days) and roll into 7-day buckets so weekend dips don't trigger crashes.
    dated = [p["parsed_date"] for p in pts if p["parsed_date"] is not None]
    if len(dated) >= 8:
        gaps = sorted((b - a).days for a, b in zip(dated, dated[1:]) if (b - a).days > 0)
        if gaps and gaps[len(gaps) // 2] <= 2:
            weekly: list[dict] = []
            # Anchor 7-day buckets from the end so the most recent 1-6 days are never discarded.
            start_idx = len(pts) % 7
            for idx in range(start_idx, len(pts), 7):
                chunk = pts[idx: idx + 7]
                imp_sum = sum(c["impressions"] for c in chunk)
                clk_sum = sum(c["clicks"] for c in chunk)
                pos_pairs = [(c["pos"], c["impressions"] or 1.0) for c in chunk if c["pos"] is not None]
                pos_avg = round(sum(p * w for p, w in pos_pairs) / sum(w for _, w in pos_pairs), 2) if pos_pairs else None
                rds = [c["rd"] for c in chunk if c["rd"] is not None]
                convs = [c["conv"] for c in chunk if c["conv"] is not None]
                weekly.append({
                    "date": f"{chunk[0]['date']}..{chunk[-1]['date']}",
                    "parsed_date": chunk[0]["parsed_date"],
                    "sort_key": chunk[0]["sort_key"],
                    "clicks": clk_sum,
                    "impressions": imp_sum,
                    "pos": pos_avg,
                    "rd": max(rds) if rds else None,
                    "conv": max(convs) if convs else None,
                })
            if len(weekly) >= 2:
                return weekly
    return pts


def _classify_4_gate(
    pruning: dict[str, list[dict]],
    target: str,
    total_clicks: float,
    latest_clicks: float,
    latest_impressions: float,
    pos: float | None,
    rd: float | None,
    conv: float | None,
    has_rd_col: bool,
    has_conv_col: bool,
) -> None:
    if (rd and rd > 0) or (conv and conv > 0) or latest_clicks >= 100 or total_clicks >= 100:
        pruning["keep_or_refresh"].append({
            "target": target,
            "latest_clicks": int(latest_clicks),
            "referring_domains": rd,
            "conversions": conv,
            "action": "Keep and refresh (holds active traffic, referring domains, or conversions).",
        })
        return

    if total_clicks == 0 and (rd is None or rd == 0) and (conv is None or conv == 0):
        # When backlink/conversion columns are absent, protect high-impression or page-1/2 pages from blind pruning.
        if (not has_rd_col and not has_conv_col) and ((pos is not None and pos <= 20.0) or latest_impressions >= 500):
            pruning["needs_manual_check"].append({
                "target": target,
                "total_clicks": 0,
                "latest_impressions": int(latest_impressions),
                "position": pos,
                "action": "Manual check required: 0 clicks in GSC, but ranks <=20 or holds >=500 impressions and backlink/conversion columns are absent.",
            })
            return
        note = (
            "Prune (410/noindex) if also off-ICP/thin — never bulk-301 to homepage."
            if (has_rd_col or has_conv_col)
            else "Candidate for 410/noindex if off-ICP/thin — verify referring domains and conversions first (columns absent in CSV); never bulk-301 to homepage."
        )
        pruning["prune_candidates"].append({
            "target": target,
            "total_clicks": 0,
            "latest_impressions": int(latest_impressions),
            "referring_domains": rd,
            "conversions": conv,
            "action": note,
        })
        return

    pruning["needs_manual_check"].append({"target": target, "total_clicks": int(total_clicks)})


def analyze_gsc_csv(csv_path: str) -> dict:
    p = Path(csv_path)
    if not p.is_file():
        raise FileNotFoundError(f"CSV file not found: {csv_path}")

    with p.open("r", encoding="utf-8-sig", newline="") as fh:
        sample = fh.read(4096)
        fh.seek(0)
        delim = _sniff_delimiter(sample)
        reader = csv.DictReader(fh, delimiter=delim)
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

    # 1. Time-series / section trend analysis (detects Sep 2025 &num=100 artifact, AIO decoupling, real crashes, gradual decay)
    if col_date and col_clicks and col_impr:
        by_group: dict[str, list[dict]] = defaultdict(list)
        for r in rows:
            grp = (r.get(col_page) or "site").strip() if col_page else "site"
            raw_d = (r.get(col_date) or "").strip()
            pdate, sort_k = _parse_date(raw_d)
            by_group[grp].append({
                "date": raw_d,
                "parsed_date": pdate,
                "sort_key": sort_k,
                "clicks": _parse_num(r.get(col_clicks)) or 0.0,
                "impressions": _parse_num(r.get(col_impr)) or 0.0,
                "ctr": _parse_num(r.get(col_ctr)),
                "pos": _parse_num(r.get(col_pos)),
                "rd": _parse_num(r.get(col_rd)),
                "conv": _parse_num(r.get(col_conv)),
            })

        for grp, raw_pts in sorted(by_group.items()):
            pts = _aggregate_series(raw_pts)
            if len(pts) < 2:
                continue
            had_step_crash = False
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
                    is_sep2025 = curr["sort_key"].startswith("2025-09")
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
                # Real crash: clicks AND impressions collapse >=50% (high until technical/manual root cause confirmed)
                elif p_clk >= 50 and clk_ratio <= 0.50 and imp_ratio <= 0.50:
                    had_step_crash = True
                    issues.append({
                        "severity": "high",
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

            # Cumulative gradual decay detection across >=4 periods
            if not had_step_crash and len(pts) >= 4:
                first_clk = pts[0]["clicks"]
                last_clk = pts[-1]["clicks"]
                if first_clk >= 100 and (last_clk / first_clk) <= 0.50:
                    drop_pct = round((1 - last_clk / first_clk) * 100, 1)
                    issues.append({
                        "severity": "high",
                        "code": "GSC_GRADUAL_TRAFFIC_DECAY",
                        "target": grp,
                        "message": (
                            f"{grp} ({pts[0]['date']} -> {pts[-1]['date']}): cumulative clicks declined {drop_pct}% "
                            f"({int(first_clk):,} -> {int(last_clk):,}) across {len(pts)} periods without a single-step cliff. "
                            "Audit index bloat, content decay, cannibalization, and SERP/AIO shifts."
                        ),
                    })

            # 4-Gate Pruning classification on latest period
            latest = pts[-1]
            total_clicks = sum(x["clicks"] for x in pts)
            _classify_4_gate(
                pruning,
                target=grp,
                total_clicks=total_clicks,
                latest_clicks=latest["clicks"],
                latest_impressions=latest["impressions"],
                pos=latest["pos"],
                rd=latest["rd"],
                conv=latest["conv"],
                has_rd_col=col_rd is not None,
                has_conv_col=col_conv is not None,
            )

    # 1b. 4-Gate Pruning on standard date-less GSC Pages.csv exports
    elif col_page and col_clicks and col_impr:
        by_page: dict[str, dict] = {}
        for r in rows:
            pg = (r.get(col_page) or "").strip()
            if not pg:
                continue
            rec = by_page.setdefault(pg, {"clicks": 0.0, "impressions": 0.0, "pos_num": 0.0, "pos_den": 0.0, "rd": None, "conv": None})
            clk = _parse_num(r.get(col_clicks)) or 0.0
            imp = _parse_num(r.get(col_impr)) or 0.0
            pos = _parse_num(r.get(col_pos))
            rec["clicks"] += clk
            rec["impressions"] += imp
            if pos is not None:
                w = imp if imp > 0 else 1.0
                rec["pos_num"] += pos * w
                rec["pos_den"] += w
            if col_rd and _parse_num(r.get(col_rd)) is not None:
                rec["rd"] = _parse_num(r.get(col_rd))
            if col_conv and _parse_num(r.get(col_conv)) is not None:
                rec["conv"] = _parse_num(r.get(col_conv))
        for pg, rec in sorted(by_page.items()):
            avg_pos = round(rec["pos_num"] / rec["pos_den"], 2) if rec["pos_den"] > 0 else None
            _classify_4_gate(
                pruning,
                target=pg,
                total_clicks=rec["clicks"],
                latest_clicks=rec["clicks"],
                latest_impressions=rec["impressions"],
                pos=avg_pos,
                rd=rec["rd"],
                conv=rec["conv"],
                has_rd_col=col_rd is not None,
                has_conv_col=col_conv is not None,
            )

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
        "delimiter": delim,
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
            "needs_manual_check": len(pruning["needs_manual_check"]),
            "striking_distance": len(striking_distance),
            "cannibalization": len(cannibalization),
        },
    }
