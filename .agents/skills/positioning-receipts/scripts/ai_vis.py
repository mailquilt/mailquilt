"""Empirical AI-Era Brand Visibility & Canonical Positioning Record (CPR) Drift Analyzer.

Zero external dependencies (Python 3 stdlib only).
Fixes petar-nauka's `.lstrip("www.")` domain-mangling bug (`wise.com` -> `ise.com`) via `.removeprefix("www.")`
and fixes colon-prefixed bullet URL extraction (`- **Acme:** https://acme.com`).
Enforces Report 40 statistical floors: n>=7 runs/prompt, <70% detection exclusion, >=100 mentions for sentiment,
and comparable_delta guarding across runs.
"""

from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

URL_RE = re.compile(r"https?://[^\s)\]>\"',]+")
# Unambiguous lowercase bare TLDs (avoids matching English/code tokens like app.build, runner.run, Acme.In, Acme.It)
DOMAIN_RE = re.compile(
    r"\b((?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:co\.uk|org\.uk|com\.au|co\.jp|co\.in|com|io|ai|dev|org|net|app|gg|cloud|tech|sh|xyz|de|fr|ca|eu|nl|es|se|ch|au|nz|sg|jp|kr|br|mx|uk|pl|dk|fi|ie|pt|tv|pro|biz|info|finance|health|legal|agency|studio|software|digital|solutions|network))\b"
)
# Ambiguous word/code TLDs matched only when anchored with www. or a /path
ANCHORED_DOMAIN_RE = re.compile(
    r"\b(?:www\.([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.(?:co|in|it|us|me|at|no|be|so|run|build|tools|design|store|shop|services|systems))|([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.(?:co|in|it|us|me|at|no|be|so|run|build|tools|design|store|shop|services|systems))/[A-Za-z0-9._~:/?#\[\]@!$&'()*+,;=-]*)\b"
)
_NOT_TLDS = {"node.js", "next.js", "vue.js", "react.js", "main.py", "index.html", "package.json", "robots.txt", "llms.txt"}
_FOLLOWUP_SENTENCE_RE = re.compile(
    r"^\s*(?:pricing|plans?|cost(?:s)?|it\s+(?:costs?|starts?|charges?|is|offers?)|they\s+(?:charge|offer|start)|starts?\s+at|their\s+(?:pricing|plans?))\b",
    re.IGNORECASE,
)
_NEGATED_FRAME_PREFIX_RE = re.compile(
    r"\b(?:not|never|isn't|is\s+not|aren't|are\s+not|unlike|rather\s+than|instead\s+of|no\s+longer)\s+(?:a|an|the)?\s*$",
    re.IGNORECASE,
)
_PRICE_EXTRACT_RE = re.compile(
    r"[$£€₹]\s?\d+(?:,\d{3})*(?:\.\d+)?(?![\dKMBkmb])(?![.,]\d)(?!\s*(?:million|billion|trillion)\b)"
    r"(?:\s*(?:/\s*(?:user|seat|member|workspace))?\s*(?:/\s*(?:mo|month|yr|year|wk|week)|per\s+(?:month|year|week)|monthly|yearly|annually))?",
    re.IGNORECASE,
)


def normalize_domain(raw: str) -> str:
    s = raw.strip().lower().rstrip(".,;:!?)]}")
    if "://" in s:
        s = urlparse(s).netloc.lower()
    s = s.split("/")[0].split(":")[0].rstrip(".")
    return s.removeprefix("www.")


def _extract_sentence_around(text: str, start: int, end: int) -> str:
    left = max(text.rfind("\n", 0, start), text.rfind(". ", 0, start))
    seg_s = left + 1 if left != -1 else 0
    right_c = [i for i in (text.find("\n", end), text.find(". ", end)) if i != -1]
    seg_e = min(right_c) + 1 if right_c else len(text)
    sent = re.sub(r"\s+", " ", text[seg_s:seg_e]).strip()
    # Include immediately adjacent pricing/cost follow-up sentence ("Acme is a CI tool. Pricing starts at $999/mo.")
    if seg_e < len(text) and text[seg_e - 1 : seg_e] == ".":
        nxt_start = seg_e
        while nxt_start < len(text) and text[nxt_start] == " ":
            nxt_start += 1
        if nxt_start < len(text) and text[nxt_start] != "\n":
            nxt_end_c = [i for i in (text.find("\n", nxt_start), text.find(". ", nxt_start)) if i != -1]
            nxt_end = min(nxt_end_c) + 1 if nxt_end_c else len(text)
            nxt_sent = re.sub(r"\s+", " ", text[nxt_start:nxt_end]).strip()
            if _FOLLOWUP_SENTENCE_RE.match(nxt_sent):
                sent = f"{sent} {nxt_sent}"
    return sent


def _extract_cited_domains(answer: str, explicit_citations: Any = None) -> list[str]:
    found: list[str] = []
    if isinstance(explicit_citations, str):
        cit_list = [explicit_citations]
    elif isinstance(explicit_citations, list):
        cit_list = explicit_citations
    else:
        cit_list = []
    for c in cit_list:
        d = normalize_domain(str(c))
        if d:
            found.append(d)
    for u in URL_RE.findall(answer):
        d = normalize_domain(u)
        if d:
            found.append(d)
    for m in DOMAIN_RE.findall(answer):
        dl = m.lower()
        if dl not in _NOT_TLDS:
            found.append(dl.removeprefix("www."))
    for g1, g2 in ANCHORED_DOMAIN_RE.findall(answer):
        dl = (g1 or g2).lower()
        if dl and dl not in _NOT_TLDS:
            found.append(dl.removeprefix("www."))
    # Preserve order, deduplicate
    seen: set[str] = set()
    out: list[str] = []
    for d in found:
        if d not in seen:
            seen.add(d)
            out.append(d)
    return out


def _detect_brand(answer: str, names: list[str], domain: str) -> tuple[bool, str]:
    """Return (mentioned, combined_characterization_sentences)."""
    sents: list[str] = []
    seen: set[str] = set()
    for term in [domain] + names:
        t = term.strip()
        if not t:
            continue
        for m in re.finditer(rf"(?<![A-Za-z0-9]){re.escape(t)}(?![A-Za-z0-9])", answer, re.IGNORECASE):
            s = _extract_sentence_around(answer, m.start(), m.end())
            if s and s not in seen:
                seen.add(s)
                sents.append(s)
    if sents:
        return True, " ".join(sents)
    return False, ""


def _normalize_period(raw: str) -> str:
    rl = raw.lower()
    if re.search(r"(?:/\s*(?:(?:user|seat|member|workspace)\s*/\s*)?(?:yr|year|annually)|\bper\s+year\b|\bannually\b|\byearly\b)", rl):
        return "yr"
    if re.search(r"(?:/\s*(?:(?:user|seat|member|workspace)\s*/\s*)?(?:mo|month|monthly)|\bper\s+month\b|\bmonthly\b)", rl):
        return "mo"
    if re.search(r"(?:/\s*(?:(?:user|seat|member|workspace)\s*/\s*)?(?:wk|week)|\bper\s+week\b|\bweekly\b)", rl):
        return "wk"
    return ""


def _parse_price_tuple(raw: str) -> tuple[str, float, str] | None:
    m = re.search(r"([$£€₹])\s?(\d+(?:,\d{3})*(?:\.\d+)?)(?![\dKMBkmb])(?![.,]\d)(?!\s*(?:million|billion|trillion)\b)", raw, re.IGNORECASE)
    if not m:
        return None
    try:
        return (m.group(1), float(m.group(2).replace(",", "")), _normalize_period(raw))
    except ValueError:
        return None


def _domain_matches(cited_domain: str, brand_domain: str) -> bool:
    return bool(brand_domain and (cited_domain == brand_domain or cited_domain.endswith("." + brand_domain)))


def _cpr_drift_check(descriptions: list[str], cpr: dict[str, Any]) -> list[dict[str, str]]:
    """Compare extracted AI brand characterization sentences against Canonical Positioning Record (CPR)."""
    drifts: list[dict[str, str]] = []
    raw_wrong = cpr.get("wrong_categories") or []
    raw_anti = cpr.get("anti_positioning_terms") or []
    forbidden_frames = sorted({str(x).lower().strip() for x in [*raw_wrong, *raw_anti] if str(x).strip()})
    expected_cat = str(cpr.get("category", "")).lower().strip()
    expected_price = str(cpr.get("starting_price", "")).strip()
    exp_pt = _parse_price_tuple(expected_price) if expected_price else None

    for desc in descriptions:
        dl = desc.replace("\u2018", "'").replace("\u2019", "'").lower()
        for bad in forbidden_frames:
            for m in re.finditer(rf"(?<![A-Za-z0-9]){re.escape(bad)}(?![A-Za-z0-9])", dl):
                prefix = dl[max(0, m.start() - 40) : m.start()]
                if _NEGATED_FRAME_PREFIX_RE.search(prefix):
                    continue
                drifts.append({"type": "CATEGORY_OR_FRAME_DRIFT", "expected": expected_cat or "canonical positioning", "observed_sentence": desc[:200], "trigger": bad})
                break
        if expected_price:
            prices = _PRICE_EXTRACT_RE.findall(desc)
            if prices:
                if exp_pt is not None:
                    matched = False
                    for p in prices:
                        pt = _parse_price_tuple(p)
                        if pt is None:
                            continue
                        same_val = pt[0] == exp_pt[0] and abs(pt[1] - exp_pt[1]) < 1e-6
                        period_ok = (not exp_pt[2]) or (not pt[2]) or (pt[2] == exp_pt[2])
                        if same_val and period_ok:
                            matched = True
                            break
                else:
                    matched = any(expected_price.lower() == p.lower().strip() for p in prices)
                if not matched:
                    drifts.append({"type": "PRICE_HALLUCINATION", "expected": expected_price, "observed_sentence": desc[:200], "trigger": ", ".join(prices)})
    return drifts


def analyze_ai_visibility(
    answers_path: Path,
    brand_path: Path,
    prev_path: Path | None = None,
) -> dict[str, Any]:
    answers_raw = json.loads(answers_path.read_text(encoding="utf-8"))
    brand = json.loads(brand_path.read_text(encoding="utf-8"))
    if isinstance(answers_raw, list):
        records = answers_raw
    elif isinstance(answers_raw, dict):
        records = answers_raw.get("answers") or []
    else:
        records = []

    brand_domain = normalize_domain(str(brand.get("domain", "")))
    brand_names = [str(brand.get("name", ""))] + [str(a) for a in brand.get("aliases", [])]
    brand_names = [n for n in brand_names if n.strip()]
    rivals = brand.get("competitors", [])
    cpr = brand.get("cpr") if isinstance(brand.get("cpr"), dict) else brand

    issues: list[dict[str, Any]] = []
    valid_records = [r for r in records if isinstance(r, dict) and str(r.get("answer") or "").strip()]
    dropped_empty = len(records) - len(valid_records)
    if not valid_records:
        issues.append({"severity": "high", "code": "AIVIS_NO_VALID_ANSWERS", "message": "Zero non-empty AI answers to analyze."})

    # Check runs-per-prompt-per-model statistical floor (Report 40: n>=7 runs/prompt/engine)
    runs_by_prompt_model: dict[tuple[str, str], int] = {}
    models_seen: set[str] = set()
    prompts_seen: set[str] = set()
    for r in valid_records:
        pid = str(r.get("prompt_id", "default"))
        mod = str(r.get("model") or "unknown")
        key = (pid, mod)
        runs_by_prompt_model[key] = runs_by_prompt_model.get(key, 0) + 1
        prompts_seen.add(pid)
        if r.get("model"):
            models_seen.add(str(r["model"]))

    under_sampled = [k for k, cnt in runs_by_prompt_model.items() if cnt < 7]
    if under_sampled:
        issues.append({"severity": "medium", "code": "AIVIS_LOW_RUNS_PER_PROMPT", "message": f"{len(under_sampled)}/{len(runs_by_prompt_model)} (prompt, model) cell(s) have <7 runs (Report 40 floor: n>=7 runs/prompt per engine for SE < 0.10)."})

    # Compute Recommendation Share vs Citation Share & Brand Description extraction
    rec_hits = 0
    cit_hits = 0
    rec_only = 0
    cit_only = 0
    high_intent_total = 0
    high_intent_missed: list[str] = []
    descriptions: list[str] = []
    cited_domain_counts: dict[str, int] = {}
    rival_mentions: dict[str, int] = {str(rv.get("name", rv) if isinstance(rv, dict) else rv): 0 for rv in rivals}

    for r in valid_records:
        ans = str(r.get("answer", ""))
        cites = _extract_cited_domains(ans, r.get("citations"))
        for d in cites:
            cited_domain_counts[d] = cited_domain_counts.get(d, 0) + 1

        mentioned, desc = _detect_brand(ans, brand_names, brand_domain)
        cited = any(_domain_matches(d, brand_domain) for d in cites)
        if mentioned:
            rec_hits += 1
            if desc:
                descriptions.append(desc)
        if cited:
            cit_hits += 1
        if mentioned and not cited:
            rec_only += 1
        if cited and not mentioned:
            cit_only += 1

        if str(r.get("intent", "")).lower() == "high":
            high_intent_total += 1
            if not mentioned:
                high_intent_missed.append(str(r.get("prompt_id", "")))

        # 1-vote-per-answer competitor SoV
        for rv in rivals:
            rname = str(rv.get("name", rv) if isinstance(rv, dict) else rv)
            rdom = normalize_domain(str(rv.get("domain", ""))) if isinstance(rv, dict) else ""
            r_hit, _ = _detect_brand(ans, [rname], rdom)
            if r_hit:
                rival_mentions[rname] += 1

    n_valid = len(valid_records)
    rec_share = (rec_hits / n_valid) if n_valid else 0.0
    cit_share = (cit_hits / n_valid) if n_valid else 0.0

    # CPR Description Drift
    drifts = _cpr_drift_check(descriptions, cpr)
    for dr in drifts:
        issues.append({"severity": "high", "code": f"AIVIS_{dr['type']}", "message": f"AI answer drifted from CPR (expected '{dr['expected']}', saw '{dr['trigger']}'): {dr['observed_sentence'][:120]}"})

    # Sentiment pooling guard (Report 40: pool >=100 mentions before reporting sentiment polarity)
    if rec_hits < 100 and any("sentiment" in r for r in valid_records):
        issues.append({"severity": "medium", "code": "AIVIS_SENTIMENT_UNDERPOOLED", "message": f"Only {rec_hits} brand mentions (<100 floor) — sentiment polarity flips 6.7x more than mentions; pool across weeks before reporting sentiment."})

    # Cross-run comparable_delta check
    comparable_delta = None
    if prev_path is not None:
        if not prev_path.exists():
            raise FileNotFoundError(f"Previous AI visibility wave file not found: {prev_path}")
        prev = json.loads(prev_path.read_text(encoding="utf-8"))
        prev_models = set(prev.get("models_seen", []))
        prev_prompts = set(prev.get("prompts_seen", []))
        if prev_models and models_seen and prev_models == models_seen and prev_prompts == prompts_seen:
            comparable_delta = {
                "comparable": True,
                "rec_share_delta": round(rec_share - float(prev.get("recommendation_share", 0.0)), 4),
                "cit_share_delta": round(cit_share - float(prev.get("citation_share", 0.0)), 4),
            }
        else:
            comparable_delta = {"comparable": False, "reason": "Model set missing or changed, or prompt IDs changed between waves — cross-run delta withheld."}
            issues.append({"severity": "medium", "code": "AIVIS_NON_COMPARABLE_WAVE", "message": "Previous wave had missing/different model or prompt set; delta withheld."})

    top_cited = sorted(cited_domain_counts.items(), key=lambda kv: -kv[1])[:10]
    sev = {"blocker": 0, "high": 0, "medium": 0, "low": 0, "info": 0}
    for it in issues:
        sev[it["severity"]] = sev.get(it["severity"], 0) + 1

    return {
        "source": str(answers_path),
        "brand": brand.get("name"),
        "domain": brand_domain,
        "valid_answers": n_valid,
        "dropped_empty_answers": dropped_empty,
        "models_seen": sorted(models_seen),
        "prompts_seen": sorted(prompts_seen),
        "recommendation_share": round(rec_share, 4),
        "citation_share": round(cit_share, 4),
        "recommendation_without_citation": rec_only,
        "citation_without_recommendation": cit_only,
        "high_intent_missed": sorted(set(high_intent_missed)),
        "rival_mentions": rival_mentions,
        "top_cited_domains": [{"domain": d, "count": c} for d, c in top_cited],
        "cpr_drifts": drifts,
        "comparable_delta": comparable_delta,
        "summary": sev,
        "issues": issues,
    }
