"""Deterministic statistics, pricing/WTP math, DBA/MA identities, Proven-ICP, Win-Loss, and VoC verifier.

Zero external dependencies (Python 3 stdlib only).
"""

from __future__ import annotations

import csv
import json
import math
import re
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

from limits_data import G2_FAMILY_DOMAINS, GENERIC_PRAISE_PATTERNS


# ---------------------------------------------------------------------------
# Pure-stdlib normal / chi-square / exact binomial / Fisher exact math
# ---------------------------------------------------------------------------

def _norm_cdf(z: float) -> float:
    return 0.5 * (1.0 + math.erf(z / math.sqrt(2.0)))


def _norm_ppf(p: float) -> float:
    """Acklam-grade bisection inverse normal CDF (exact to 1e-10, zero external deps)."""
    if not (0.0 < p < 1.0):
        raise ValueError(f"p must be in (0,1), got {p}")
    lo, hi = -8.0, 8.0
    for _ in range(80):
        mid = 0.5 * (lo + hi)
        if _norm_cdf(mid) < p:
            lo = mid
        else:
            hi = mid
    return 0.5 * (lo + hi)


def _chi2_sf(x: float, df: int) -> float:
    """Survival function P(Chi2_df >= x) using exact closed form (df=1,2) & series/continued fraction."""
    if x <= 0.0:
        return 1.0
    if df == 1:
        return math.erfc(math.sqrt(x / 2.0))
    if df == 2:
        return math.exp(-x / 2.0)
    # Regularized upper incomplete gamma Q(a, z) with a = df/2, z = x/2
    a = df / 2.0
    z = x / 2.0
    if z < a + 1.0:
        # Series for P(a, z) -> Q = 1 - P
        ap = a
        term = 1.0 / a
        total = term
        for _ in range(200):
            ap += 1.0
            term *= z / ap
            total += term
            if abs(term) < abs(total) * 1e-12:
                break
        p_val = total * math.exp(-z + a * math.log(z) - math.lgamma(a))
        return max(0.0, min(1.0, 1.0 - p_val))
    # Lentz continued fraction for Q(a, z)
    b = z + 1.0 - a
    c = 1.0 / 1e-30
    d = 1.0 / b
    h = d
    for i in range(1, 200):
        an = -i * (i - a)
        b += 2.0
        d = an * d + b
        if abs(d) < 1e-30:
            d = 1e-30
        c = b + an / c
        if abs(c) < 1e-30:
            c = 1e-30
        d = 1.0 / d
        delta = d * c
        h *= delta
        if abs(delta - 1.0) < 1e-12:
            break
    q_val = math.exp(-z + a * math.log(z) - math.lgamma(a)) * h
    return max(0.0, min(1.0, q_val))


def exact_binomial_two_sided(k: int, n: int, p0: float = 0.5) -> float:
    if n <= 0:
        return 1.0
    if k < 0 or k > n:
        raise ValueError(f"k ({k}) must be within [0, n] (n={n})")
    if not (0.0 < p0 < 1.0):
        raise ValueError(f"p0 ({p0}) must be in (0, 1)")

    log_p0 = math.log(p0)
    log_q0 = math.log(1.0 - p0)
    lg_n1 = math.lgamma(n + 1)

    def _pmf(i: int) -> float:
        lp = lg_n1 - math.lgamma(i + 1) - math.lgamma(n - i + 1) + i * log_p0 + (n - i) * log_q0
        return math.exp(lp) if lp > -745.0 else 0.0

    p_obs = _pmf(k)
    total = 0.0
    for i in range(n + 1):
        pi = _pmf(i)
        if pi <= p_obs + 1e-12:
            total += pi
    return min(1.0, total)


def fisher_exact_two_sided(a: int, b: int, c: int, d: int) -> float:
    """Exact two-sided Fisher's test on 2x2 table [[a, b], [c, d]]."""
    r1, r2 = a + b, c + d
    c1, n = a + c, a + b + c + d
    if n == 0:
        return 1.0
    def _hyper(x: int) -> float:
        return (math.comb(r1, x) * math.comb(r2, c1 - x)) / math.comb(n, c1)
    lo = max(0, c1 - r2)
    hi = min(r1, c1)
    p_obs = _hyper(a)
    total = sum(_hyper(x) for x in range(lo, hi + 1) if _hyper(x) <= p_obs + 1e-12)
    return min(1.0, total)


def wilson_ci(k: int, n: int, z: float = 1.959963984540054) -> tuple[float, float]:
    if n <= 0:
        return (0.0, 1.0)
    p = k / n
    denom = 1.0 + (z * z) / n
    center = (p + (z * z) / (2.0 * n)) / denom
    half = (z * math.sqrt((p * (1.0 - p)) / n + (z * z) / (4.0 * n * n))) / denom
    return (max(0.0, center - half), min(1.0, center + half))


# ---------------------------------------------------------------------------
# 1. A/B Testing Statistical Power, Inverse MDE, SRM & Bayesian FPR (`abcheck`)
# ---------------------------------------------------------------------------

def _ab_sample_per_variant(p1: float, rel_mde: float, alpha: float = 0.05, power: float = 0.80, arms: int = 2) -> int:
    alpha_adj = alpha / max(1, arms - 1)
    z_a = _norm_ppf(1.0 - alpha_adj / 2.0)
    z_b = _norm_ppf(power)
    p2 = min(0.9999, p1 * (1.0 + rel_mde))
    if p2 <= p1:
        raise ValueError(f"Target conversion p2 ({p2}) must exceed baseline p1 ({p1}); reduce baseline or mde.")
    pbar = 0.5 * (p1 + p2)
    num = (z_a * math.sqrt(2.0 * pbar * (1.0 - pbar)) + z_b * math.sqrt(p1 * (1.0 - p1) + p2 * (1.0 - p2))) ** 2
    den = (p2 - p1) ** 2
    return math.ceil(num / den)


def run_abcheck(
    baseline: float,
    mde: float,
    weekly_visitors: float,
    alpha: float = 0.05,
    power: float = 0.80,
    arms: int = 2,
    prior_win_rate: float = 0.15,
    control_n: int | None = None,
    variant_n: int | None = None,
) -> dict[str, Any]:
    if any(not math.isfinite(x) for x in (baseline, mde, weekly_visitors, alpha, power, prior_win_rate)):
        raise ValueError("All numeric parameters must be finite.")
    if not (0.0 < baseline < 0.9999) or mde <= 0.0 or weekly_visitors <= 0.0:
        raise ValueError("baseline must be in (0, 0.9999), mde > 0, weekly_visitors > 0")
    if not (0.0 < alpha < 0.5):
        raise ValueError(f"alpha must be in (0, 0.5), got {alpha}")
    if not (0.0 < power < 1.0):
        raise ValueError(f"power must be in (0, 1), got {power}")
    if not (0.0 <= prior_win_rate <= 1.0):
        raise ValueError(f"prior_win_rate must be in [0, 1], got {prior_win_rate}")
    if arms < 2:
        raise ValueError("arms must be >= 2 for an A/B test")
    if (control_n is not None and control_n < 0) or (variant_n is not None and variant_n < 0):
        raise ValueError("control_n and variant_n must be non-negative")

    n_per_var = _ab_sample_per_variant(baseline, mde, alpha, power, arms)
    monthly_visitors = weekly_visitors * (30.0 / 7.0)
    monthly_conversions = monthly_visitors * baseline
    daily_visitors = weekly_visitors / 7.0
    raw_days = (arms * n_per_var) / daily_visitors
    planned_days = max(14, 7 * math.ceil(raw_days / 7.0))

    # Inverse MDE detectable in 28 days at 80% power, bounded by feasible max conversion (< 0.9999)
    n_28d_per_var = max(1, int((weekly_visitors * 4.0) / arms))
    max_feasible_mde = min(5.0, (0.9999 - baseline) / baseline)
    detectable_mde_28d: float | None
    if max_feasible_mde <= 0.005 or _ab_sample_per_variant(baseline, max_feasible_mde, alpha, power, arms) > n_28d_per_var:
        detectable_mde_28d = None
    else:
        lo, hi = 0.005, max_feasible_mde
        for _ in range(50):
            mid = 0.5 * (lo + hi)
            if _ab_sample_per_variant(baseline, mid, alpha, power, arms) > n_28d_per_var:
                lo = mid
            else:
                hi = mid
        detectable_mde_28d = round(hi, 4)

    # Tiered gate from Report 34 (<400 hard NO-TEST, 400-999 big swings, >=1000 recurring)
    if monthly_conversions < 400.0 or planned_days > 56:
        decision = "NO_TEST_QUALITATIVE"
    elif monthly_conversions < 1000.0 or planned_days > 28:
        decision = "REDESIGN_BIGGER_SWING"
    else:
        decision = "GO_AB_TEST"

    # Bayesian False Positive Risk (one-sided positive win alpha/2)
    fpr = ((alpha / 2.0) * (1.0 - prior_win_rate)) / (((alpha / 2.0) * (1.0 - prior_win_rate)) + power * prior_win_rate)

    srm = None
    issues: list[dict[str, Any]] = []
    if decision == "NO_TEST_QUALITATIVE":
        mde_str = f"{detectable_mde_28d*100:.1f}%" if detectable_mde_28d is not None else "unachievable in 28d"
        issues.append({"severity": "high", "code": "AB_UNDERPOWERED_NO_TEST", "message": f"Underpowered for A/B testing ({monthly_conversions:.0f} conv/mo, {planned_days}d required, 28d MDE={mde_str}) — route to qualitative CRO / 5s / Wynter testing."})
    if fpr > 0.20:
        issues.append({"severity": "medium", "code": "AB_HIGH_BAYESIAN_FPR", "message": f"At {prior_win_rate*100:.0f}% prior win rate, Bayesian False Positive Risk is {fpr*100:.1f}% (>20%) — tighten alpha or replicate."})

    if control_n is not None and variant_n is not None:
        total_n = control_n + variant_n
        if total_n == 0:
            srm = {"control_n": 0, "variant_n": 0, "chi2": None, "p_value": None, "status": "INVALID_ZERO_SAMPLE"}
            issues.append({"severity": "blocker", "code": "AB_SRM_ZERO_SAMPLE", "message": "SRM check received 0 total visitors (control_n + variant_n == 0) — cannot pass SRM on an empty sample."})
        else:
            if arms > 2:
                issues.append({"severity": "medium", "code": "AB_SRM_MULTI_ARM_NOTE", "message": f"SRM chi-square checked 2-arm 50/50 split while --arms={arms}; verify equal allocation across all {arms} arms."})
            exp = total_n / 2.0
            chi2 = ((control_n - exp) ** 2) / exp + ((variant_n - exp) ** 2) / exp
            p_srm = _chi2_sf(chi2, 1)
            srm_status = "HARD_FAIL_INVALID_TEST" if p_srm < 0.001 else ("WARN_AUDIT_ASSIGNMENT" if p_srm < 0.01 else "PASS")
            srm = {"control_n": control_n, "variant_n": variant_n, "chi2": round(chi2, 4), "p_value": round(p_srm, 6), "status": srm_status}
            if srm_status == "HARD_FAIL_INVALID_TEST":
                issues.append({"severity": "blocker", "code": "AB_SRM_FAILURE", "message": f"Sample Ratio Mismatch detected (χ²={chi2:.2f}, p={p_srm:.6f} < 0.001) — test results are invalid."})
            elif srm_status == "WARN_AUDIT_ASSIGNMENT":
                issues.append({"severity": "high", "code": "AB_SRM_WARN", "message": f"Borderline Sample Ratio Mismatch (χ²={chi2:.2f}, p={p_srm:.4f} < 0.01) — audit assignment/logging."})

    return {
        "decision": decision,
        "baseline_cvr": baseline,
        "target_rel_mde": mde,
        "arms": arms,
        "n_per_variant": n_per_var,
        "total_sample_needed": n_per_var * arms,
        "monthly_conversions": round(monthly_conversions, 1),
        "raw_days": round(raw_days, 1),
        "planned_days": planned_days,
        "detectable_28d_rel_mde": detectable_mde_28d,
        "bayesian_fpr": round(fpr, 4),
        "srm": srm,
        "issues": issues,
    }


# ---------------------------------------------------------------------------
# 2. Survey / Preference / 5-Second / DBA / Mental Availability Math
# ---------------------------------------------------------------------------

def run_survey_check(mode: str, k1: int, n1: int, k2: int | None = None, n2: int | None = None) -> dict[str, Any]:
    if n1 <= 0 or not (0 <= k1 <= n1):
        raise ValueError(f"Invalid survey counts: k1={k1}, n1={n1} (require n1 > 0 and 0 <= k1 <= n1)")
    if k2 is not None or n2 is not None:
        if n2 is None or k2 is None or n2 <= 0 or not (0 <= k2 <= n2):
            raise ValueError(f"Invalid second-wave counts: k2={k2}, n2={n2} (require n2 > 0 and 0 <= k2 <= n2)")
    issues: list[dict[str, Any]] = []
    if mode == "five-sec":
        lo, hi = wilson_ci(k1, n1)
        rate = k1 / n1 if n1 else 0.0
        passed = n1 >= 10 and rate >= 0.80 and (n1 < 25 or lo >= 0.60)
        if n1 < 10:
            issues.append({"severity": "high", "code": "SURVEY_SMALL_N", "message": f"n={n1} is below minimum qualitative floor (n>=10-15) — cannot pass Gate 1."})
        if not passed:
            issues.append({"severity": "high", "code": "FIVE_SEC_GATE_FAIL", "message": f"5-second comprehension {rate*100:.1f}% (n={n1}, 95% Wilson CI [{lo*100:.1f}%, {hi*100:.1f}%]) failed Gate 1 bar (n>=10, >=80%; CI lower >=60% at n>=25)."})
        return {"mode": mode, "k": k1, "n": n1, "rate": round(rate, 4), "wilson_95": [round(lo, 4), round(hi, 4)], "pass": passed, "issues": issues}

    if mode == "choice":
        # Two-option preference panel: k1 votes for option A out of n1 total votes
        p_val = exact_binomial_two_sided(k1, n1, 0.5)
        lo, hi = wilson_ci(k1, n1)
        verdict = "SIGNIFICANT_WINNER" if (n1 >= 30 and p_val < 0.05) else "INCONCLUSIVE_TIE"
        if n1 < 30:
            issues.append({"severity": "high", "code": "PREF_SMALL_N", "message": f"Preference panel n={n1} < 30 minimum — directional only, cannot declare winner."})
        if p_val >= 0.05:
            issues.append({"severity": "medium", "code": "PREF_TIE", "message": f"Split {k1}/{n1} is statistically indistinguishable from 50/50 tie (exact two-sided p={p_val:.4f} >= 0.05)."})
        return {"mode": mode, "k": k1, "n": n1, "share": round(k1 / n1 if n1 else 0.0, 4), "wilson_95": [round(lo, 4), round(hi, 4)], "p_value": round(p_val, 5), "verdict": verdict, "issues": issues}

    if mode == "wave" and k2 is not None and n2 is not None:
        # Newcombe-Wilson 95% CI for difference p2 - p1
        p1, p2 = (k1 / n1 if n1 else 0.0), (k2 / n2 if n2 else 0.0)
        l1, u1 = wilson_ci(k1, n1)
        l2, u2 = wilson_ci(k2, n2)
        diff = p2 - p1
        diff_lo = diff - math.sqrt((p2 - l2) ** 2 + (u1 - p1) ** 2)
        diff_hi = diff + math.sqrt((u2 - p2) ** 2 + (p1 - l1) ** 2)
        sig = (diff_lo > 0.0) or (diff_hi < 0.0)
        if min(n1, n2) < 30:
            issues.append({"severity": "high", "code": "WAVE_SMALL_N", "message": f"Wave sample sizes ({n1}, {n2}) below n=30 directional floor."})
        return {"mode": mode, "p1": round(p1, 4), "p2": round(p2, 4), "diff": round(diff, 4), "newcombe_wilson_95": [round(diff_lo, 4), round(diff_hi, 4)], "significant": sig, "issues": issues}

    raise ValueError("mode must be 'five-sec', 'choice', or 'wave' (with k2, n2)")


def audit_dba_survey(path: Path) -> dict[str, Any]:
    """Validate Romaniuk DBA survey schema, decoy baseline deduction, 50/50 grid, and 80/80 wordmark bar."""
    data = json.loads(path.read_text(encoding="utf-8"))
    issues: list[dict[str, Any]] = []
    n = int(data.get("n_category_buyers", 0))
    is_rebrand = bool(data.get("is_rebrand_wave", False))
    decoy_rate = float(data.get("decoy_fame_rate", 0.0))

    if data.get("elicitation_mode") != "open_ended_unprompted":
        issues.append({"severity": "blocker", "code": "DBA_PROMPTED_INFLATION", "message": "DBA survey must use open_ended_unprompted elicitation (prompted lists inflate Fame up to ~20pp)."})
    if not data.get("decoy_asset_included", False):
        issues.append({"severity": "high", "code": "DBA_NO_DECOY", "message": "DBA survey lacks a fabricated decoy asset to measure and deduct guessing baseline."})
    if float(data.get("non_buyer_share", 0.0)) <= 0.0:
        issues.append({"severity": "high", "code": "DBA_CUSTOMERS_ONLY", "message": "DBA survey excludes non-buyers (violates category-buyer sample requirement)."})
    min_n = 400 if is_rebrand else 300
    if n < min_n:
        issues.append({"severity": "high", "code": "DBA_SAMPLE_FLOOR", "message": f"DBA sample n={n} below {'rebrand wave (n>=400)' if is_rebrand else 'baseline (n>=300)'} floor."})

    decoy_invalid = not (0.0 <= decoy_rate < 1.0)
    if decoy_invalid:
        issues.append({"severity": "blocker", "code": "DBA_INVALID_COUNTS", "message": f"decoy_fame_rate ({decoy_rate}) must be a decimal fraction in [0, 1)."})

    classified: list[dict[str, Any]] = []
    for asset in data.get("assets", []):
        name = str(asset.get("name", "asset"))
        n_target = int(asset.get("target_mentions", 0))
        n_any = int(asset.get("any_brand_mentions", 0))
        count_bad = n_target < 0 or n_any < 0 or (n > 0 and n_target > n) or (n_target > n_any)
        if count_bad:
            issues.append({"severity": "blocker", "code": "DBA_INVALID_COUNTS", "file": name, "message": f"Impossible DBA counts on '{name}': target_mentions={n_target}, any_brand_mentions={n_any}, n={n} (require 0 <= target <= any and target <= n)."})
        invalid_counts = count_bad or decoy_invalid
        raw_fame = min(1.0, (n_target / n)) if (n > 0 and not invalid_counts) else 0.0
        adj_fame = max(0.0, raw_fame - decoy_rate) if not invalid_counts else 0.0
        uniq = min(1.0, (n_target / n_any)) if (n_any > 0 and not invalid_counts) else 0.0

        if invalid_counts:
            quad = "INVALID_COUNTS"
        elif adj_fame >= 0.50 and uniq >= 0.50:
            quad = "USE_OR_LOSE"
        elif adj_fame < 0.50 and uniq >= 0.50:
            quad = "INVEST"
        elif adj_fame >= 0.50 and uniq < 0.50:
            quad = "AVOID_ALONE"
        else:
            quad = "IGNORE"

        wordmark_removal_allowed = (not invalid_counts) and (adj_fame >= 0.80 and uniq >= 0.80)
        if n_any < 100:
            issues.append({"severity": "medium", "code": "DBA_LOW_EFFECTIVE_M", "file": name, "message": f"Asset '{name}' has only m={n_any} any-brand mentions (<100 floor for stable Uniqueness CI)."})
        if asset.get("proposed_wordmark_removal") and not wordmark_removal_allowed:
            issues.append({"severity": "blocker", "code": "DBA_PREMATURE_WORDLESS", "file": name, "message": f"Wordmark removal on '{name}' blocked: requires >=80% Fame AND >=80% Uniqueness (got {adj_fame*100:.1f}% / {uniq*100:.1f}%)."})
        if asset.get("proposed_delete") and quad == "USE_OR_LOSE":
            issues.append({"severity": "blocker", "code": "DBA_DELETE_USE_OR_LOSE", "file": name, "message": f"Proposed deletion of USE_OR_LOSE asset '{name}' ({adj_fame*100:.1f}% Fame / {uniq*100:.1f}% Uniq) destroys core brand equity."})

        classified.append({
            "name": name,
            "raw_fame": round(raw_fame, 4),
            "adjusted_fame": round(adj_fame, 4),
            "uniqueness": round(uniq, 4),
            "quadrant": quad,
            "solo_use_allowed": uniq >= 0.50,
            "wordmark_removal_allowed": wordmark_removal_allowed,
        })

    return {"source": str(path), "n": n, "decoy_fame_rate": decoy_rate, "assets": classified, "issues": issues}


def audit_mental_availability(path: Path) -> dict[str, Any]:
    """Verify Romaniuk MA algebraic identities, Standalone Brand Break-Even, and ESOV."""
    data = json.loads(path.read_text(encoding="utf-8"))
    issues: list[dict[str, Any]] = []
    out: dict[str, Any] = {"source": str(path)}

    if all(k in data for k in ("L_b", "L_cat", "n_mpen", "N")):
        Lb, Lcat, nm, N = float(data["L_b"]), float(data["L_cat"]), float(data["n_mpen"]), float(data["N"])
        mms = Lb / Lcat if Lcat else 0.0
        mpen = nm / N if N else 0.0
        ns = Lb / nm if nm else 0.0
        identity_err = abs(mms - (mpen * ns * N / Lcat)) if Lcat else 0.0
        som = None
        if "first_mentions" in data and "total_category_first_mentions" in data:
            tot_fm = float(data["total_category_first_mentions"])
            som = round(float(data["first_mentions"]) / tot_fm, 4) if tot_fm > 0 else 0.0
        elif "som_ma" in data:
            som = round(float(data["som_ma"]), 4)
        sales_share = data.get("sales_share")
        route = None
        if sales_share is not None:
            ss = float(sales_share)
            route = "FIX_PHYSICAL_AVAILABILITY_OR_PRICING" if mms > ss + 0.02 else ("BUILD_MENTAL_AVAILABILITY" if mms < ss - 0.02 else "BALANCED")
        out["ma"] = {"mms": round(mms, 4), "mpen": round(mpen, 4), "ns": round(ns, 3), "som": som, "identity_err": identity_err, "route": route}
        if "reported_mms" in data and abs(float(data["reported_mms"]) - mms) > 1e-3:
            issues.append({"severity": "blocker", "code": "MA_IDENTITY_MISMATCH", "message": f"Reported MMS ({data['reported_mms']}) disagrees with exact L_b/L_cat ({mms:.4f})."})

    if "sov" in data and "som" in data:
        sov = float(data["sov"])
        som_mkt = float(data["som"])
        alpha_esov = float(data.get("esov_alpha", 0.06))
        if not (0.0 <= sov <= 1.0 and 0.0 <= som_mkt <= 1.0):
            issues.append({"severity": "blocker", "code": "MA_INVALID_ESOV_FRACTION", "message": f"sov ({sov}) and som ({som_mkt}) must be decimal fractions in [0, 1]."})
        else:
            esov = sov - som_mkt
            expected_delta_som = alpha_esov * esov
            out["esov"] = {"sov": round(sov, 4), "som": round(som_mkt, 4), "esov": round(esov, 4), "alpha": alpha_esov, "expected_annual_delta_som": round(expected_delta_som, 4)}
            if esov < -0.02:
                issues.append({"severity": "medium", "code": "MA_NEGATIVE_ESOV", "message": f"Negative ESOV ({esov*100:.1f}pp; SOV {sov*100:.1f}% < SOM {som_mkt*100:.1f}%) predicts market-share erosion ({expected_delta_som*100:.2f}pp/yr)."})

    if "annual_brand_support_cost" in data and "gross_margin" in data:
        cost = float(data["annual_brand_support_cost"])
        gm = float(data["gross_margin"])
        if not (0.0 < gm <= 1.0):
            out["brand_break_even"] = {"support_cost": cost, "gross_margin": gm, "break_even_rev": None}
            issues.append({"severity": "blocker", "code": "PORTFOLIO_INVALID_MARGIN", "message": f"Gross margin ({gm}) must be a decimal fraction in (0, 1] (e.g. 0.60 for 60%)."})
        else:
            be_rev = cost / gm
            proj = data.get("projected_incremental_rev")
            out["brand_break_even"] = {"support_cost": cost, "gross_margin": gm, "break_even_rev": round(be_rev, 2)}
            if proj is not None and float(proj) < be_rev:
                issues.append({"severity": "high", "code": "PORTFOLIO_BELOW_BREAKEVEN", "message": f"Projected incremental revenue ({proj}) is below standalone brand break-even ({be_rev:,.0f}) — default to Branded House."})

    if "switching_cycle_quarters" in data:
        t_q = float(data["switching_cycle_quarters"])
        in_mkt = min(1.0, 1.0 / t_q) if t_q > 0 else 0.0
        out["switching_cycle"] = {"quarters": t_q, "in_market_share": round(in_mkt, 4), "out_of_market_share": round(1.0 - in_mkt, 4)}
        if "activation_share" in data and float(data["activation_share"]) > 0.70 and not data.get("launch_yr1_2_override"):
            issues.append({"severity": "high", "code": "MA_OVER_ACTIVATION", "message": f"Activation spend ({float(data['activation_share'])*100:.0f}%) exceeds 70% ceiling while {(1-in_mkt)*100:.0f}% of buyers are out-of-market (no Launch Yr 1-2 override)."})

    out["issues"] = issues
    return out


# ---------------------------------------------------------------------------
# 3. Pricing Math: AI Margin Floor, Annual Break-Even, Van Westendorp, Conjoint
# ---------------------------------------------------------------------------

def audit_pricing_math(path: Path) -> dict[str, Any]:
    data = json.loads(path.read_text(encoding="utf-8"))
    issues: list[dict[str, Any]] = []
    out: dict[str, Any] = {"source": str(path)}

    # AI Margin Floor & Per-Seat Inference Cliff
    if "unit_cost" in data and "target_margin" in data:
        c = float(data["unit_cost"])
        m = float(data["target_margin"])
        if not (0.0 <= m < 1.0):
            raise ValueError(f"target_margin ({m}) must be a decimal fraction in [0, 1) (e.g. 0.70 for 70%).")
        floor = c / (1.0 - m)
        out["ai_unit_floor"] = round(floor, 4)
        if "seat_price" in data and "p90_actions_per_seat" in data:
            p_seat = float(data["seat_price"])
            m_floor = float(data.get("margin_floor", m))
            if not (0.0 <= m_floor < 1.0):
                raise ValueError(f"margin_floor ({m_floor}) must be a decimal fraction in [0, 1).")
            n_max = ((p_seat * (1.0 - m_floor)) / c) if c > 0 else None
            p90 = float(data["p90_actions_per_seat"])
            out["per_seat_cliff"] = {"max_actions_per_seat": round(n_max, 1) if n_max is not None else None, "p90_actions": p90}
            if n_max is not None and p90 > n_max:
                issues.append({"severity": "blocker", "code": "AI_CRITICAL_MARGIN_LEAK", "message": f"p90 usage ({p90:.0f} actions/seat) exceeds profitable ceiling ({n_max:.0f} at {m_floor*100:.0f}% margin floor) — switch to Hybrid or add usage caps."})

    # Year-1 Annual Break-Even Discount
    if "monthly_churn" in data:
        c = float(data["monthly_churn"])
        if not (0.0 <= c <= 1.0):
            raise ValueError(f"monthly_churn ({c}) must be a decimal fraction in [0, 1] (e.g. 0.05 for 5%).")
        m_y1 = (1.0 - (1.0 - c) ** 12) / c if c > 0 else 12.0
        d_be = 1.0 - (m_y1 / 12.0)
        out["annual_discount"] = {"monthly_churn": c, "expected_y1_months": round(m_y1, 3), "break_even_discount": round(d_be, 4)}
        if "offered_annual_discount" in data:
            d_off = float(data["offered_annual_discount"])
            if not (0.0 <= d_off <= 1.0):
                raise ValueError(f"offered_annual_discount ({d_off}) must be a decimal fraction in [0, 1].")
            if d_off > d_be + 0.03:
                issues.append({"severity": "high", "code": "PRICING_OVER_DISCOUNTING_ANNUAL", "message": f"Offered annual discount ({d_off*100:.1f}%) exceeds Year-1 churn break-even ({d_be*100:.1f}% at {c*100:.1f}% monthly churn) by >3pp."})

    # Conjoint Orme Adequacy
    if all(k in data for k in ("conjoint_n", "conjoint_tasks", "conjoint_alts", "conjoint_max_levels")):
        n, t, a, c_lv = int(data["conjoint_n"]), int(data["conjoint_tasks"]), int(data["conjoint_alts"]), int(data["conjoint_max_levels"])
        orme = (n * t * a) / c_lv if c_lv > 0 else 0.0
        out["conjoint_orme"] = round(orme, 1)
        if orme < 500 or n < 300:
            issues.append({"severity": "high", "code": "CONJOINT_UNDERPOWERED", "message": f"Conjoint Orme index {orme:.0f} (<500 min) or n={n} (<300 total min)."})

    # Van Westendorp 4-curve intersection solver (R pricesensitivitymeter convention)
    if isinstance(data.get("van_westendorp"), list):
        rows = data["van_westendorp"]
        valid: list[tuple[float, float, float, float]] = []
        invalid_mono = 0
        for r in rows:
            tc, ch, ex, te = float(r["too_cheap"]), float(r["cheap"]), float(r["expensive"]), float(r["too_expensive"])
            if 0.0 <= tc <= ch <= ex <= te:
                valid.append((tc, ch, ex, te))
            else:
                invalid_mono += 1
        n_v = len(valid)
        if n_v < 50:
            issues.append({"severity": "blocker", "code": "VW_SAMPLE_TOO_SMALL", "message": f"Only {n_v} monotonic Van Westendorp responses (<50 hard floor; target >=100-200/segment)."})
        elif n_v < 100:
            issues.append({"severity": "medium", "code": "VW_SAMPLE_DIRECTIONAL", "message": f"Van Westendorp n={n_v} is directional only (target >=100-200/segment)."})
        if invalid_mono:
            issues.append({"severity": "medium", "code": "VW_NON_MONOTONIC", "message": f"Dropped {invalid_mono} non-monotonic or negative-price respondents (violating 0 <= too_cheap <= cheap <= expensive <= too_expensive)."})

        if n_v >= 2:
            grid = sorted({v for tup in valid for v in tup})
            def _curves(p: float) -> tuple[float, float, float, float]:
                tc_s = sum(1 for r in valid if r[0] >= p) / n_v
                not_ch = sum(1 for r in valid if r[1] < p) / n_v
                not_ex = sum(1 for r in valid if r[2] > p) / n_v
                te_s = sum(1 for r in valid if r[3] <= p) / n_v
                return tc_s, not_ch, not_ex, te_s

            def _intersect(idx_a: int, idx_b: int) -> float:
                pts = [(p, _curves(p)[idx_a] - _curves(p)[idx_b]) for p in grid]
                zero_pts = [p for p, d in pts if abs(d) < 1e-12]
                if zero_pts:
                    # Midpoint of zero-gap plateau (prevents left-edge bias on gapped discrete curves)
                    return 0.5 * (min(zero_pts) + max(zero_pts))
                for i in range(len(pts) - 1):
                    p0, d0 = pts[i]
                    p1, d1 = pts[i + 1]
                    if (d0 > 0 and d1 < 0) or (d0 < 0 and d1 > 0):
                        return p0 + (p1 - p0) * abs(d0) / (abs(d0) + abs(d1))
                return min(pts, key=lambda kv: abs(kv[1]))[0]

            pmc = _intersect(0, 1)  # Too Cheap x Not Cheap
            pme = _intersect(2, 3)  # Not Expensive x Too Expensive
            opp = _intersect(0, 3)  # Too Cheap x Too Expensive
            idp = _intersect(1, 2)  # Not Cheap x Not Expensive
            out["van_westendorp"] = {
                "valid_n": n_v,
                "dropped_non_monotonic": invalid_mono,
                "pmc": round(pmc, 2),
                "opp": round(opp, 2),
                "idp": round(idp, 2),
                "pme": round(pme, 2),
                "calibrated_opp_haircut_range": [round(opp * 0.74, 2), round(opp * 0.83, 2)],
                "note": "Schmidt & Bijmolt (2020) / Murphy (2005) hypothetical-bias calibration haircut 0.74-0.83 applied; validate with revealed preference.",
            }

    out["issues"] = issues
    return out


# ---------------------------------------------------------------------------
# 4. Proven-ICP & Win-Loss CSV Analyzer (+ 2x2 Cohort-Lift Fisher Exact)
# ---------------------------------------------------------------------------

def _parse_money_optional(raw: Any) -> float | None:
    s = re.sub(r"[$£€₹,\s]", "", str(raw or "").strip())
    if not s or s.lower() in ("na", "n/a", "null", "none", "-"):
        return None
    try:
        v = float(s)
        return v if math.isfinite(v) else None
    except ValueError:
        return None


def _parse_money(raw: Any) -> float:
    val = _parse_money_optional(raw)
    return val if val is not None else 0.0


def analyze_icp_csv(csv_path: Path) -> dict[str, Any]:
    """Compute revenue- & retention-weighted Proven-ICP, whale concentration (>=25%), and Anti-ICP flags."""
    reader = csv.DictReader(csv_path.read_text(encoding="utf-8").splitlines())
    headers = {h.strip().lower() for h in (reader.fieldnames or []) if h}
    rows = [{k.strip().lower(): v for k, v in r.items() if k} for r in reader]
    issues: list[dict[str, Any]] = []
    if not (headers & {"segment"}) or not (headers & {"arr", "acv", "revenue"}):
        issues.append({
            "severity": "blocker",
            "code": "ICP_MISSING_COLUMNS",
            "message": f"ICP CSV is missing required columns (found {sorted(headers)}; expected 'segment' and one of 'arr'/'acv'/'revenue').",
        })
        return {"source": str(csv_path), "total_deals": len(rows), "total_revenue": 0.0, "whales": [], "segments": [], "issues": issues}
    segs: dict[str, dict[str, Any]] = {}
    total_rev = 0.0
    acct_revs: dict[str, float] = {}

    for idx, r in enumerate(rows):
        seg = (r.get("segment") or "unknown").strip()
        acct = (r.get("account") or r.get("company") or "").strip()
        rev = _parse_money(r.get("arr") or r.get("acv") or r.get("revenue"))
        churned = str(r.get("churned", "")).strip().lower() in ("1", "true", "yes")
        total_rev += rev
        acct_key = acct or f"{seg}_row_{idx}"
        acct_revs[acct_key] = acct_revs.get(acct_key, 0.0) + rev
        s = segs.setdefault(seg, {"accounts": set(), "deals": 0, "revenue": 0.0, "churned": 0})
        s["accounts"].add(acct or f"row_{s['deals']}")
        s["deals"] += 1
        s["revenue"] += rev
        if churned:
            s["churned"] += 1

    # Whale concentration check (>=25% from single aggregated account)
    whales = [(a, round(rv, 2), round(rv / total_rev * 100.0, 1)) for a, rv in acct_revs.items() if total_rev > 0 and (rv / total_rev) >= 0.25]
    if whales:
        issues.append({"severity": "high", "code": "ICP_WHALE_CONCENTRATION", "message": f"Whale concentration >=25% of total revenue skews segment averages: {whales}."})

    summary_segs: list[dict[str, Any]] = []
    for seg, d in sorted(segs.items(), key=lambda kv: -kv[1]["revenue"]):
        n_accts = len(d["accounts"])
        rev_share = (d["revenue"] / total_rev * 100.0) if total_rev > 0 else 0.0
        churn_rate = (d["churned"] / d["deals"] * 100.0) if d["deals"] > 0 else 0.0
        status = "PROVEN_ICP"
        if n_accts < 2:
            status = "DISQUALIFIED_SINGLE_ACCOUNT"
            issues.append({"severity": "medium", "code": "ICP_SINGLE_ACCOUNT_SEGMENT", "message": f"Segment '{seg}' has <2 distinct accounts — cannot declare an ICP archetype."})
        elif churn_rate >= 30.0:
            status = "ANTI_ICP_HIGH_CHURN"
            issues.append({"severity": "high", "code": "ICP_HIGH_CHURN_ANTI_ICP", "message": f"Segment '{seg}' has {churn_rate:.1f}% churn — route to Anti-ICP despite bookings."})
        summary_segs.append({"segment": seg, "accounts": n_accts, "revenue": round(d["revenue"], 2), "rev_share_pct": round(rev_share, 1), "churn_pct": round(churn_rate, 1), "status": status})

    return {"source": str(csv_path), "total_deals": len(rows), "total_revenue": round(total_rev, 2), "whales": whales, "segments": summary_segs, "issues": issues}


def analyze_winloss_csv(csv_path: Path) -> dict[str, Any]:
    """Deterministic Win-Loss analyzer + 2x2 Cohort-Lift Filter (RR >= 2.0 & Fisher p < 0.05)."""
    reader = csv.DictReader(csv_path.read_text(encoding="utf-8").splitlines())
    rows = [{k.strip().lower(): v for k, v in r.items() if k} for r in reader]
    issues: list[dict[str, Any]] = []
    wins = [r for r in rows if str(r.get("outcome", "")).strip().lower() in ("won", "win", "retained")]
    losses = [r for r in rows if str(r.get("outcome", "")).strip().lower() in ("lost", "loss", "churned", "no_decision", "no decision")]
    n_w, n_l = len(wins), len(losses)

    if (n_w + n_l) < 10:
        issues.append({"severity": "high", "code": "WL_SMALL_N", "message": f"Win-Loss closed-deal sample n={n_w + n_l} (<10 floor; directional only, do not extrapolate percentages)."})

    def _median(vals: list[float]) -> float | None:
        if not vals:
            return None
        s = sorted(vals)
        m = len(s) // 2
        return s[m] if len(s) % 2 else 0.5 * (s[m - 1] + s[m])

    # Differential themes / objections with 2x2 Cohort-Lift Filter
    themes: set[str] = set()
    for r in rows:
        for t in str(r.get("themes") or r.get("objections") or "").split(";"):
            ts = t.strip().lower()
            if ts:
                themes.add(ts)

    cohort_lift: list[dict[str, Any]] = []
    for th in sorted(themes):
        l_has = sum(1 for r in losses if th in {t.strip().lower() for t in str(r.get("themes") or r.get("objections") or "").split(";")})
        w_has = sum(1 for r in wins if th in {t.strip().lower() for t in str(r.get("themes") or r.get("objections") or "").split(";")})
        l_rate = (l_has / n_l) if n_l else 0.0
        w_rate = (w_has / n_w) if n_w else 0.0
        rr = (l_rate / w_rate) if w_rate > 0 else (float("inf") if l_rate > 0 else 1.0)
        p_val = fisher_exact_two_sided(l_has, n_l - l_has, w_has, n_w - w_has)
        label = "GENUINE_SWITCH_TRIGGER" if (rr >= 2.0 and p_val < 0.05) else "LOUD_MINORITY_OR_NOISE"
        cohort_lift.append({
            "theme": th,
            "lost_count": l_has,
            "won_count": w_has,
            "lost_rate": round(l_rate, 3),
            "won_rate": round(w_rate, 3),
            "risk_ratio": round(rr, 2) if math.isfinite(rr) else "inf",
            "fisher_p": round(p_val, 6),
            "classification": label,
        })

    # Behavioral Champion Gate check (if columns present)
    fake_champions = [
        r.get("account", "unknown")
        for r in rows
        if str(r.get("champion_labeled", "")).strip().lower() in ("1", "true", "yes")
        and not str(r.get("champion_action", "")).strip()
    ]
    if fake_champions:
        issues.append({"severity": "high", "code": "WL_UNVERIFIED_CHAMPION", "message": f"{len(fake_champions)} deal(s) labeled a 'champion' with zero concrete behavioral action (intro/info/meeting): {fake_champions[:5]}."})

    win_rate = (n_w / (n_w + n_l)) if (n_w + n_l) > 0 else None
    won_acvs = [v for r in wins if (v := _parse_money_optional(r.get("acv"))) is not None]
    lost_acvs = [v for r in losses if (v := _parse_money_optional(r.get("acv"))) is not None]
    return {
        "source": str(csv_path),
        "n_total": len(rows),
        "n_won": n_w,
        "n_lost": n_l,
        "win_rate": round(win_rate, 4) if win_rate is not None else None,
        "median_won_acv": _median(won_acvs),
        "median_lost_acv": _median(lost_acvs),
        "cohort_lift": cohort_lift,
        "issues": issues,
    }


# ---------------------------------------------------------------------------
# 5. VoC Provenance, G2_FAMILY Dedup, PII, Cohen's κ + Gwet's AC1 & Distinct Hooks
# ---------------------------------------------------------------------------

PII_RE = re.compile(
    r"(?:[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}"
    r"|\b\d{3}-\d{2}-\d{4}\b"
    r"|\b(?:\+?1[-.\s]?)?\(?\d{3}\)?[-.\s]\d{3}[-.\s]\d{4}\b"
    r"|(?<!\w)\+[1-9]\d{7,14}\b"
    r"|(?<!\w)\+\d{1,3}[-.\s]?\(?\d{1,5}\)?(?:[-.\s]\d{2,6}){1,3}\b)"
)
_VOC_TYPO_TRANS = str.maketrans({
    "\u2018": "'", "\u2019": "'", "\u201a": "'", "\u201b": "'",
    "\u201c": '"', "\u201d": '"', "\u201e": '"', "\u201f": '"',
    "\u2010": "-", "\u2011": "-", "\u2012": "-", "\u2013": "-", "\u2014": "-", "\u2212": "-",
    "\u00a0": " ",
})
REVIEW_PLATFORM_DOMAINS: set[str] = {
    "g2.com", "capterra.com", "softwareadvice.com", "getapp.com",
    "trustradius.com", "gartner.com", "peerspot.com", "trustpilot.com",
    "reddit.com", "apps.apple.com", "play.google.com", "producthunt.com",
    "yelp.com", "glassdoor.com", "bbb.org", "sourceforge.net", "crunchbase.com",
    "amazon.com", "apps.shopify.com", "chromewebstore.google.com", "news.ycombinator.com",
    "marketplace.visualstudio.com", "slack.com",
}


def audit_icr_json(path: Path) -> dict[str, Any]:
    """Run Cohen's kappa + Gwet's AC1 intercoder reliability check from JSON."""
    data = json.loads(path.read_text(encoding="utf-8"))
    raw_a, raw_b = data.get("coder_a"), data.get("coder_b")
    if not isinstance(raw_a, list) or not isinstance(raw_b, list):
        raise ValueError("ICR JSON must contain binary list fields 'coder_a' and 'coder_b'.")
    res = compute_icr([int(x) for x in raw_a], [int(x) for x in raw_b])
    issues: list[dict[str, Any]] = []
    if not res["pass"]:
        issues.append({
            "severity": "high",
            "code": "VOC_ICR_BELOW_THRESHOLD",
            "file": str(path),
            "message": f"Intercoder reliability failed threshold (kappa={res['cohens_kappa']}, AC1={res['gwets_ac1']}, raw={res['raw_agreement']*100:.1f}%).",
        })
    return {"source": str(path), **res, "issues": issues}


def normalize_source_family(url_or_domain: str) -> str:
    s = url_or_domain.strip().lower()
    if "://" in s:
        host = urlparse(s).netloc.lower()
    else:
        host = s.split("/")[0]
    host = host.removeprefix("www.")
    if any(host == d or host.endswith("." + d) for d in G2_FAMILY_DOMAINS):
        return "G2_FAMILY"
    return host or "unknown"


def compute_icr(coder_a: list[int], coder_b: list[int]) -> dict[str, Any]:
    """Compute per-code Cohen's kappa + Gwet's AC1 + raw agreement (guards against prevalence paradox)."""
    n = len(coder_a)
    if n == 0 or n != len(coder_b):
        raise ValueError("coder_a and coder_b must be non-empty equal-length binary lists")
    if any(x not in (0, 1) for x in coder_a) or any(y not in (0, 1) for y in coder_b):
        raise ValueError("coder_a and coder_b values must be binary (0 or 1)")
    a = sum(1 for x, y in zip(coder_a, coder_b) if x == 1 and y == 1)
    b = sum(1 for x, y in zip(coder_a, coder_b) if x == 1 and y == 0)
    c = sum(1 for x, y in zip(coder_a, coder_b) if x == 0 and y == 1)
    d = sum(1 for x, y in zip(coder_a, coder_b) if x == 0 and y == 0)
    po = (a + d) / n
    pe_kappa = ((a + b) * (a + c) + (c + d) * (b + d)) / (n * n)
    kappa = (po - pe_kappa) / (1.0 - pe_kappa) if abs(1.0 - pe_kappa) > 1e-12 else 1.0
    p_pos = ((a + b) + (a + c)) / (2.0 * n)
    pe_gwet = 2.0 * p_pos * (1.0 - p_pos)
    ac1 = (po - pe_gwet) / (1.0 - pe_gwet) if abs(1.0 - pe_gwet) > 1e-12 else 1.0
    rare = p_pos < 0.15 or p_pos > 0.85
    passed = (kappa >= 0.70) or (rare and ac1 >= 0.80 and po >= 0.85)
    return {
        "n": n,
        "prevalence": round(p_pos, 4),
        "raw_agreement": round(po, 4),
        "cohens_kappa": round(kappa, 4),
        "gwets_ac1": round(ac1, 4),
        "prevalence_paradox_guard_applied": rare,
        "pass": passed,
    }


def check_hooks_distinct(hooks: list[str], max_jaccard: float = 0.50) -> dict[str, Any]:
    """Verify positioning/hook variants test genuinely distinct ideas (Jaccard content-word overlap < 0.5)."""
    stop = {"the", "a", "an", "to", "for", "of", "in", "on", "with", "and", "or", "is", "are", "your", "you", "our", "we", "it", "that", "this"}
    sets = [set(re.findall(r"[a-z0-9]+", h.lower())) - stop for h in hooks]
    collisions: list[dict[str, Any]] = []
    for i in range(len(sets)):
        for j in range(i + 1, len(sets)):
            union = sets[i] | sets[j]
            jac = (len(sets[i] & sets[j]) / len(union)) if union else 0.0
            if jac >= max_jaccard:
                collisions.append({"i": i, "j": j, "jaccard": round(jac, 3), "a": hooks[i][:60], "b": hooks[j][:60]})
    return {"hooks_count": len(hooks), "max_jaccard": max_jaccard, "collisions": collisions, "pass": len(collisions) == 0}


_BLOCKQUOTE_CALLOUT_RE = re.compile(
    r"^(?:\[!|(?:note|tip|warning|important|caution|summary|caveat|context|disclaimer)\s*:)",
    re.IGNORECASE,
)
_BLOCKQUOTE_ATTRIB_RE = re.compile(r"^(?:[-]{1,2}|~)\s+\S")


def _extract_quoted_verbatims(text: str) -> list[str]:
    """Extract balanced double-quoted spans (20..400 chars) per paragraph without pairing closing quotes with later opening quotes."""
    quotes: list[str] = []
    for para in re.split(r"\n\s*\n", text):
        # Strip leading blockquote markers so multi-line quoted blockquotes normalize cleanly
        cleaned_para = re.sub(r"(?m)^\s*>\s?", "", para)
        idx = 0
        n = len(cleaned_para)
        while idx < n:
            open_i = cleaned_para.find('"', idx)
            if open_i == -1:
                break
            close_i = cleaned_para.find('"', open_i + 1)
            if close_i == -1:
                break
            span = re.sub(r"\s+", " ", cleaned_para[open_i + 1 : close_i]).strip()
            if 20 <= len(span) <= 400:
                quotes.append(span)
            idx = close_i + 1
    return quotes


def _extract_blockquotes(text: str) -> list[str]:
    blocks: list[str] = []
    cur: list[str] = []

    def _flush() -> None:
        if not cur:
            return
        joined = " ".join(cur).strip()
        cur.clear()
        if not joined or _BLOCKQUOTE_CALLOUT_RE.match(joined):
            return
        stripped = joined.strip('"').strip()
        if len(stripped) >= 20:
            blocks.append(stripped)

    for line in text.splitlines():
        m = re.match(r"^\s*>\s?(.*)$", line)
        if m:
            content = m.group(1).strip()
            if not content:
                _flush()
            elif _BLOCKQUOTE_ATTRIB_RE.match(content):
                # Attribution footer (e.g., "> — VP Ops") terminates quote without polluting verbatim text
                _flush()
            else:
                cur.append(content)
        else:
            _flush()
    _flush()
    return blocks


def audit_voc(artifact_path: Path, corpus_path: Path | None = None, hooks_path: Path | None = None) -> dict[str, Any]:
    raw_text = artifact_path.read_text(encoding="utf-8", errors="replace")
    text = raw_text.translate(_VOC_TYPO_TRANS)
    issues: list[dict[str, Any]] = []

    # PII pre-flight scan (emails, SSNs, US & E.164 international phones with >=8 digits)
    pii = [m for m in PII_RE.findall(text) if ("@" in m or sum(ch.isdigit() for ch in m) >= 8)]
    if pii:
        issues.append({"severity": "blocker", "code": "VOC_PII_DETECTED", "file": str(artifact_path), "message": f"Unredacted PII detected ({len(pii)} match(es)) — strip emails/phones/SSNs before VoC storage."})

    # Verbatim quote provenance check against corpus (supports curly quotes, soft wraps, and > blockquotes)
    corpus_text = ""
    if corpus_path is not None:
        if not corpus_path.exists():
            raise FileNotFoundError(f"VoC corpus path not found: {corpus_path}")
        if corpus_path.is_file():
            corpus_text = corpus_path.read_text(encoding="utf-8", errors="replace")
        else:
            corpus_text = "\n".join(p.read_text(encoding="utf-8", errors="replace") for p in corpus_path.rglob("*") if p.is_file())
        norm_corpus = re.sub(r"\s+", " ", corpus_text.translate(_VOC_TYPO_TRANS)).lower()
        checked_quotes: set[str] = set()
        for raw_q in _extract_quoted_verbatims(text):
            q = raw_q.lower()
            if q and q not in checked_quotes:
                checked_quotes.add(q)
                if q not in norm_corpus:
                    issues.append({"severity": "blocker", "code": "VOC_UNVERIFIED_QUOTE", "file": str(artifact_path), "message": f"Quoted verbatim string not found in source corpus: '{raw_q[:80]}...'"})
        for bq in _extract_blockquotes(text):
            q = re.sub(r"\s+", " ", bq).strip().lower()
            if q and q not in checked_quotes:
                checked_quotes.add(q)
                if q not in norm_corpus:
                    issues.append({"severity": "blocker", "code": "VOC_UNVERIFIED_QUOTE", "file": str(artifact_path), "message": f"Blockquoted verbatim string not found in source corpus: '{bq[:80]}...'"})

    # Generic praise detection
    for pat in GENERIC_PRAISE_PATTERNS:
        if re.search(pat, text, re.IGNORECASE):
            issues.append({"severity": "low", "code": "VOC_GENERIC_PRAISE", "file": str(artifact_path), "message": f"Generic low-specificity praise pattern ({pat}) kept in VoC bank — filter out praise that could fit any business."})

    # G2_FAMILY multi-source deduplication check scoped to review-platform domains only
    urls = re.findall(r"https?://[^\s)\]>\"']+", text)
    families = sorted({normalize_source_family(u) for u in urls})
    review_families = sorted({
        normalize_source_family(u)
        for u in urls
        if any(
            (host := urlparse(u).netloc.lower().removeprefix("www.")) == d or host.endswith("." + d)
            for d in REVIEW_PLATFORM_DOMAINS
        )
    })
    g2_urls = [u for u in urls if normalize_source_family(u) == "G2_FAMILY"]
    if len(g2_urls) >= 2 and review_families == ["G2_FAMILY"]:
        issues.append({"severity": "high", "code": "VOC_G2_FAMILY_COLLAPSE", "file": str(artifact_path), "message": "Cited review sources all collapse into ONE G2_FAMILY (G2/Capterra/GetApp/Software Advice unified post-Feb 2026) — triangulate with an independent review source."})

    # Distinct hooks check if provided
    hooks_res = None
    if hooks_path is not None:
        if not hooks_path.exists():
            raise FileNotFoundError(f"VoC hooks file not found: {hooks_path}")
        hooks_raw = json.loads(hooks_path.read_text(encoding="utf-8"))
        hooks_list = hooks_raw if isinstance(hooks_raw, list) else hooks_raw.get("hooks", [])
        hooks_res = check_hooks_distinct([str(h) for h in hooks_list])
        if not hooks_res["pass"]:
            issues.append({"severity": "medium", "code": "VOC_DUPLICATE_HOOK_ANGLES", "file": str(hooks_path), "message": f"{len(hooks_res['collisions'])} hook/variant pair(s) exceed Jaccard 0.50 overlap — test distinct positioning angles, not paraphrases."})

    sev = {"blocker": 0, "high": 0, "medium": 0, "low": 0, "info": 0}
    for it in issues:
        sev[it["severity"]] = sev.get(it["severity"], 0) + 1
    return {
        "source": str(artifact_path),
        "distinct_source_families": families,
        "hooks_check": hooks_res,
        "summary": sev,
        "issues": issues,
    }
