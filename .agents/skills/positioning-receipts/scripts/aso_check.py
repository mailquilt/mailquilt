"""Deterministic ASO (Apple App Store, Google Play + Android Vitals) and Marketplace validator.

Zero external dependencies (Python 3 stdlib only).
Implements verified 2025-2027 specs from limits_data.py and honest <50%-coverage scorecard rules.
"""

from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Any

from limits_data import (
    AMAZON_TITLE_EXEMPT_WORDS,
    APPLE_CROSS_LOCALES,
    APPLE_KEYWORD_FILLERS,
    PLATFORM_LIMITS,
)

EMOJI_RE = re.compile(
    "[\U0001F300-\U0001FAFF\U00002600-\U000027BF\U0001F1E0-\U0001F1FF]",
    re.UNICODE,
)
HTML_TAG_RE = re.compile(r"<[a-zA-Z/][^>]*>")
PLAY_TITLE_BANNED_RE = re.compile(
    r"(?:#1\b|\bno\.?\s*1\b|\bbest\b|\btop\s+\d+\b|(?<!-)\bfree\b|\d+%\s*off\b|\bsale\b|\bdiscount\b|\bdownload\s+now\b|!!+)",
    re.IGNORECASE,
)
SHOPIFY_OUTSIDE_PRICING_CLAIMS_RE = re.compile(
    r"(?:[$£€₹]\d|\b\d+%\s+(?:more|higher|faster|increase|lift|off|discount)\b|(?<!\w)#1\b|\b(?:best(?!\s+sellers?\b)|rated\s+\d(?:\.\d)?\s*stars?)\b|\b\d[\d,]*\+?\s+(?:merchants|stores|users|reviews)\b)",
    re.IGNORECASE,
)
PLACEHOLDER_RE = re.compile(r"(?:\{\{[^}]+\}\}|\[TBD\]|\[INSERT[^\]]*\]|<TODO[^>]*>)", re.IGNORECASE)
AMAZON_TITLE_BANNED_CHARS_RE = re.compile(r"[!$?_{}^¬¦]")
_CJK_RUN_RE = re.compile(r"[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af]+")
_TOKEN_SPLIT_RE = re.compile(
    r"[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af]+|[^\W_\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af]+",
    re.UNICODE,
)


def _utf16_len(s: str) -> int:
    return len(s.encode("utf-16-le")) // 2


def _utf8_bytes(s: str) -> int:
    return len(s.encode("utf-8"))


def _tokenize_words(s: str) -> list[str]:
    """Unicode-aware tokenizer splitting CJK runs separately from Latin/other words without diluting density."""
    return [tok.lower() for tok in _TOKEN_SPLIT_RE.findall(s)]


def _expand_apple_overlap_tokens(tokens: list[str]) -> set[str]:
    """Expand CJK compounds (>=3 chars) into 2- and 3-char substrings for Apple cross-field overlap checks."""
    out: set[str] = set()
    for tl in tokens:
        out.add(tl)
        if _CJK_RUN_RE.fullmatch(tl) and len(tl) >= 3:
            for i in range(0, len(tl) - 1):
                out.add(tl[i : i + 2])
            if len(tl) >= 4:
                for i in range(0, len(tl) - 2):
                    out.add(tl[i : i + 3])
    return out


def _is_all_caps_spam(title: str) -> bool:
    letters = [ch for ch in title if ch.isalpha()]
    if len(letters) < 6:
        return False
    return all(ch.isupper() for ch in letters)


def _english_stem_pair(tokens: list[str]) -> list[tuple[str, str]]:
    """Detect simple English singular+plural duplicates (skipping semantic-change pairs like glass/glasses)."""
    exceptions = {("glass", "glasses"), ("custom", "customs"), ("good", "goods"), ("arm", "arms"), ("new", "news")}
    tset = set(tokens)
    pairs: list[tuple[str, str]] = []
    for t in sorted(tset):
        if len(t) >= 4 and (t + "s") in tset and (t, t + "s") not in exceptions:
            pairs.append((t, t + "s"))
    return pairs


def _check_apple(meta: dict[str, Any], storefront: str = "US") -> list[dict[str, Any]]:
    issues: list[dict[str, Any]] = []
    lim = PLATFORM_LIMITS["apple_app_store"]
    locales = meta.get("locales") or {meta.get("locale", "en-US"): meta}

    # Track per-locale tokens for cross-localization dedup (case-insensitive locale keys)
    storefront_tokens: dict[str, set[str]] = {}
    indexed_locales = {lc.lower() for lc in APPLE_CROSS_LOCALES.get(storefront.upper(), [])}

    primary_desc = None
    for loc, data in locales.items():
        if not isinstance(data, dict):
            continue
        loc_prefix = f"apple:{loc}"
        title = str(data.get("app_name") or data.get("title") or "")
        subtitle = str(data.get("subtitle") or "")
        keywords = str(data.get("keywords") or "")
        promo = str(data.get("promotional_text") or "")
        desc = str(data.get("description") or "")
        whats_new = str(data.get("whats_new") or "")
        review_notes = str(data.get("app_review_notes") or "")

        # 1. Exact char & UTF-8 byte limits
        if title:
            if len(title) < lim["app_name_min"] or len(title) > lim["app_name_max"]:
                issues.append({"severity": "blocker", "code": "APPLE_TITLE_LEN", "file": loc_prefix, "message": f"App Name is {len(title)} chars (allowed {lim['app_name_min']}-{lim['app_name_max']})."})
            elif len(title) > lim["app_name_warn"]:
                issues.append({"severity": "info", "code": "APPLE_TITLE_TRUNC", "file": loc_prefix, "message": f"App Name is {len(title)} chars (may visually truncate past ~{lim['app_name_warn']} chars on small screens)."})
        if len(subtitle) > lim["subtitle_max"]:
            issues.append({"severity": "blocker", "code": "APPLE_SUBTITLE_LEN", "file": loc_prefix, "message": f"Subtitle is {len(subtitle)} chars (max {lim['subtitle_max']})."})
        if keywords:
            if len(keywords) > lim["keywords_max_chars"]:
                issues.append({"severity": "blocker", "code": "APPLE_KW_CHARS", "file": loc_prefix, "message": f"Keywords field is {len(keywords)} chars (max {lim['keywords_max_chars']})."})
            elif _utf8_bytes(keywords) > lim["keywords_warn_utf8_bytes"]:
                issues.append({"severity": "high", "code": "APPLE_KW_UTF8_BYTES", "file": loc_prefix, "message": f"Keywords field is {_utf8_bytes(keywords)} UTF-8 bytes ({len(keywords)} chars) — Connect Help enforces 100 bytes on some locales/APIs."})
            if ", " in keywords or " ," in keywords:
                issues.append({"severity": "high", "code": "APPLE_KW_COMMA_SPACE", "file": loc_prefix, "message": "Spaces around commas waste Apple keyword slots — use 'a,b,c' with zero spaces."})

        if len(promo) > lim["promotional_text_max"]:
            issues.append({"severity": "blocker", "code": "APPLE_PROMO_LEN", "file": loc_prefix, "message": f"Promotional Text is {len(promo)} chars (max {lim['promotional_text_max']})."})
        if len(desc) > lim["description_max"]:
            issues.append({"severity": "blocker", "code": "APPLE_DESC_LEN", "file": loc_prefix, "message": f"Description is {len(desc)} chars (max {lim['description_max']})."})
        if HTML_TAG_RE.search(desc):
            issues.append({"severity": "high", "code": "APPLE_DESC_HTML", "file": loc_prefix, "message": "HTML tags are unsupported in Apple App Store descriptions."})
        if EMOJI_RE.search(desc):
            issues.append({"severity": "medium", "code": "APPLE_DESC_EMOJI", "file": loc_prefix, "message": "Emojis in Apple App Store description risk rejection or rendering failure."})
        if re.match(r"^\s*(?:welcome\s+to|the\s+best\s+app\s+for)\b", desc, re.IGNORECASE):
            issues.append({"severity": "medium", "code": "APPLE_DESC_WEAK_HOOK", "file": loc_prefix, "message": "Description opens with generic 'Welcome to...' / 'best app for...' — lead first 2 lines with concrete outcome."})
        if len(whats_new) > lim["whats_new_max"]:
            issues.append({"severity": "blocker", "code": "APPLE_WHATS_NEW_LEN", "file": loc_prefix, "message": f"What's New is {len(whats_new)} chars (max {lim['whats_new_max']})."})
        if _utf8_bytes(review_notes) > lim["app_review_notes_max_utf8_bytes"]:
            issues.append({"severity": "blocker", "code": "APPLE_REVIEW_NOTES_BYTES", "file": loc_prefix, "message": f"App Review Notes is {_utf8_bytes(review_notes)} UTF-8 bytes (max {lim['app_review_notes_max_utf8_bytes']} bytes; causes silent ITMS upload failure)."})

        # Untranslated locale check
        if primary_desc is None and desc:
            primary_desc = (loc, desc)
        elif primary_desc and desc and loc != primary_desc[0] and desc.strip() == primary_desc[1].strip():
            issues.append({"severity": "high", "code": "APPLE_UNTRANSLATED_LOCALE", "file": loc_prefix, "message": f"Locale '{loc}' description is byte-identical to primary locale '{primary_desc[0]}'."})

        # Unresolved placeholders
        for fname, fval in (("title", title), ("subtitle", subtitle), ("keywords", keywords), ("description", desc)):
            if PLACEHOLDER_RE.search(fval):
                issues.append({"severity": "blocker", "code": "ASO_UNRESOLVED_PLACEHOLDER", "file": f"{loc_prefix}.{fname}", "message": f"Unresolved placeholder token in {fname}."})

        # Keyword waste: cross-field repeats, fillers, <=2-char English tokens, singular/plural
        t_toks = _expand_apple_overlap_tokens(_tokenize_words(title))
        s_toks = _expand_apple_overlap_tokens(_tokenize_words(subtitle))
        kw_raw = [k.strip() for k in keywords.split(",") if k.strip()] if keywords else []
        kw_toks = [w for item in kw_raw for w in _tokenize_words(item)]
        kw_set = _expand_apple_overlap_tokens(kw_toks)

        dup_ts = sorted(t_toks & s_toks)
        if dup_ts:
            issues.append({"severity": "medium", "code": "APPLE_DUP_TITLE_SUBTITLE", "file": loc_prefix, "message": f"Subtitle repeats App Name tokens (zero ranking boost): {dup_ts}."})
        kw_tok_counts: dict[str, int] = {}
        for w in kw_toks:
            kw_tok_counts[w] = kw_tok_counts.get(w, 0) + 1
        dup_kw_internal = sorted(w for w, cnt in kw_tok_counts.items() if cnt > 1)
        if dup_kw_internal:
            issues.append({"severity": "high", "code": "APPLE_KW_INTERNAL_DUP", "file": loc_prefix, "message": f"Keywords field repeats terms within itself: {dup_kw_internal}."})
        dup_kw = sorted(kw_set & (t_toks | s_toks))
        if dup_kw:
            issues.append({"severity": "high", "code": "APPLE_DUP_KW_VISIBLE", "file": loc_prefix, "message": f"Keywords field repeats Title/Subtitle tokens (wasted indexed slots): {dup_kw}."})
        fillers = sorted(kw_set & APPLE_KEYWORD_FILLERS)
        if fillers:
            issues.append({"severity": "medium", "code": "APPLE_KW_FILLER", "file": loc_prefix, "message": f"Low-value Apple filler keywords detected: {fillers}."})
        if loc.lower().startswith("en"):
            short_en = [k for k in kw_raw if len(k) <= 2 and k.isascii()]
            if short_en:
                issues.append({"severity": "medium", "code": "APPLE_KW_SHORT_EN", "file": loc_prefix, "message": f"English keyword tokens <=2 chars waste slots: {short_en}."})
            sp_pairs = _english_stem_pair(list(kw_set | t_toks | s_toks))
            if sp_pairs:
                issues.append({"severity": "medium", "code": "APPLE_KW_PLURAL_DUP", "file": loc_prefix, "message": f"Redundant English singular/plural pairs (Apple auto-stems regular English plurals): {sp_pairs[:5]}."})

        if loc.lower() in indexed_locales:
            storefront_tokens[loc] = t_toks | s_toks | kw_set

    # Cross-localization duplicate check within storefront
    if len(storefront_tokens) >= 2:
        seen_toks: dict[str, str] = {}
        cross_dups: list[str] = []
        for loc, toks in storefront_tokens.items():
            for tok in sorted(toks):
                if len(tok) <= 2:
                    continue
                if tok in seen_toks:
                    cross_dups.append(f"{tok} ({seen_toks[tok]} & {loc})")
                else:
                    seen_toks[tok] = loc
        if cross_dups:
            issues.append({"severity": "medium", "code": "APPLE_CROSS_LOCALE_DUP", "file": f"apple:{storefront}", "message": f"Duplicate keywords repeated across storefront-indexed locales ({storefront}): {cross_dups[:8]}."})

    # CPPs, PPO, In-App Events, API deprecation
    cpps = meta.get("cpps") or []
    if len(cpps) > lim["cpp_max"]:
        issues.append({"severity": "blocker", "code": "APPLE_CPP_COUNT", "file": "apple:cpps", "message": f"{len(cpps)} CPPs exceed Apple's cap of {lim['cpp_max']}."})
    # Organic CPP keywords must come from existing keyword field & be unique across CPPs
    all_kw_pool = set()
    for loc_data in locales.values():
        if isinstance(loc_data, dict):
            all_kw_pool.update(k.strip().lower() for k in str(loc_data.get("keywords", "")).split(",") if k.strip())
    cpp_kw_owner: dict[str, str] = {}
    for idx, cpp in enumerate(cpps):
        if not isinstance(cpp, dict):
            continue
        cid = str(cpp.get("id") or f"cpp_{idx+1}")
        for okw in cpp.get("organic_keywords") or []:
            okw_l = str(okw).strip().lower()
            if okw_l and okw_l not in all_kw_pool:
                issues.append({"severity": "high", "code": "APPLE_CPP_KW_NOT_IN_FIELD", "file": f"apple:cpp:{cid}", "message": f"Organic CPP keyword '{okw}' is not present in the Keyword Field (Apple restricts organic CPP routing to Keyword Field terms)."})
            if okw_l in cpp_kw_owner:
                issues.append({"severity": "blocker", "code": "APPLE_CPP_KW_COLLISION", "file": f"apple:cpp:{cid}", "message": f"Organic CPP keyword '{okw}' already assigned to '{cpp_kw_owner[okw_l]}' (must be unique per CPP)."})
            else:
                cpp_kw_owner[okw_l] = cid

    ppo = meta.get("ppo")
    if isinstance(ppo, dict):
        if int(ppo.get("treatments", 0)) > lim["ppo_max_treatments"]:
            issues.append({"severity": "blocker", "code": "APPLE_PPO_TREATMENTS", "file": "apple:ppo", "message": f"PPO has {ppo['treatments']} treatments (max {lim['ppo_max_treatments']})."})
        if int(ppo.get("days", 0)) > lim["ppo_max_days"]:
            issues.append({"severity": "blocker", "code": "APPLE_PPO_DAYS", "file": "apple:ppo", "message": f"PPO duration {ppo['days']} days exceeds max {lim['ppo_max_days']} days."})
        if ppo.get("tests_text"):
            issues.append({"severity": "blocker", "code": "APPLE_PPO_NO_TEXT", "file": "apple:ppo", "message": "Apple PPO cannot test text fields (icon, screenshots, previews, and Creative Assets only)."})

    events = meta.get("in_app_events") or []
    live_events = [e for e in events if isinstance(e, dict) and e.get("status", "published") == "published"]
    if len(live_events) > lim["event_max_live"]:
        issues.append({"severity": "blocker", "code": "APPLE_EVENT_LIVE_CAP", "file": "apple:events", "message": f"{len(live_events)} published In-App Events exceed max {lim['event_max_live']}."})
    if len(events) > lim["event_max_approved"]:
        issues.append({"severity": "blocker", "code": "APPLE_EVENT_APPROVED_CAP", "file": "apple:events", "message": f"{len(events)} total In-App Events exceed max {lim['event_max_approved']}."})
    for idx, ev in enumerate(events):
        if not isinstance(ev, dict):
            continue
        eid = f"apple:event:{idx+1}"
        if len(str(ev.get("name", ""))) > lim["event_name_max"]:
            issues.append({"severity": "blocker", "code": "APPLE_EVENT_NAME_LEN", "file": eid, "message": f"Event name exceeds {lim['event_name_max']} chars."})
        if len(str(ev.get("short_description", ""))) > lim["event_short_max"]:
            issues.append({"severity": "blocker", "code": "APPLE_EVENT_SHORT_LEN", "file": eid, "message": f"Event short description exceeds {lim['event_short_max']} chars."})
        if len(str(ev.get("long_description", ""))) > lim["event_long_max"]:
            issues.append({"severity": "blocker", "code": "APPLE_EVENT_LONG_LEN", "file": eid, "message": f"Event long description exceeds {lim['event_long_max']} chars."})
        if float(ev.get("duration_days", 1)) > lim["event_max_days"]:
            issues.append({"severity": "blocker", "code": "APPLE_EVENT_DURATION", "file": eid, "message": f"Event duration exceeds {lim['event_max_days']} days."})
        if float(ev.get("advance_promo_days", 0)) > lim["event_advance_promo_days"]:
            issues.append({"severity": "blocker", "code": "APPLE_EVENT_ADVANCE", "file": eid, "message": f"Event advance promotion exceeds {lim['event_advance_promo_days']} days."})

    # IAP Display Name & Description limits
    for idx, iap in enumerate(meta.get("iaps") or [], 1):
        if not isinstance(iap, dict):
            continue
        iname = str(iap.get("display_name") or "")
        idesc = str(iap.get("description") or "")
        if iname and (len(iname) < lim["iap_display_name_min"] or len(iname) > lim["iap_display_name_max"]):
            issues.append({"severity": "blocker", "code": "APPLE_IAP_NAME_LEN", "file": f"apple:iap:{idx}", "message": f"IAP display name is {len(iname)} chars (allowed {lim['iap_display_name_min']}-{lim['iap_display_name_max']})."})
        elif len(iname) > lim["iap_display_name_warn"]:
            issues.append({"severity": "medium", "code": "APPLE_IAP_NAME_WARN", "file": f"apple:iap:{idx}", "message": f"IAP display name is {len(iname)} chars (warn > {lim['iap_display_name_warn']})."})
        if len(idesc) > lim["iap_description_max"]:
            issues.append({"severity": "blocker", "code": "APPLE_IAP_DESC_LEN", "file": f"apple:iap:{idx}", "message": f"IAP description is {len(idesc)} chars (max {lim['iap_description_max']})."})
        elif len(idesc) > lim["iap_description_warn"]:
            issues.append({"severity": "medium", "code": "APPLE_IAP_DESC_WARN", "file": f"apple:iap:{idx}", "message": f"IAP description is {len(idesc)} chars (warn > {lim['iap_description_warn']})."})

    # Deprecated SKStoreReviewController check
    if str(meta.get("review_prompt_api", "")).startswith("SKStoreReviewController"):
        issues.append({"severity": "high", "code": "APPLE_DEPRECATED_REVIEW_API", "file": "apple:sdk", "message": "SKStoreReviewController.requestReview was deprecated in iOS 18.0 — migrate to StoreKit 2 AppStore.requestReview(in:)."})

    return issues


def _check_google_play(meta: dict[str, Any]) -> list[dict[str, Any]]:
    issues: list[dict[str, Any]] = []
    lim = PLATFORM_LIMITS["google_play"]
    locales = meta.get("locales") or {meta.get("locale", "en-US"): meta}

    for loc, data in locales.items():
        if not isinstance(data, dict):
            continue
        p = f"play:{loc}"
        title = str(data.get("title") or data.get("app_name") or "")
        short_desc = str(data.get("short_description") or "")
        full_desc = str(data.get("full_description") or data.get("description") or "")
        dev_name = str(data.get("developer_name") or "")
        whats_new = str(data.get("whats_new") or "")

        if _utf16_len(title) > lim["title_max_utf16"]:
            issues.append({"severity": "blocker", "code": "PLAY_TITLE_LEN", "file": p, "message": f"Play Title is {_utf16_len(title)} UTF-16 units (max {lim['title_max_utf16']})."})
        if PLAY_TITLE_BANNED_RE.search(title) or EMOJI_RE.search(title):
            issues.append({"severity": "blocker", "code": "PLAY_TITLE_POLICY", "file": p, "message": f"Play Title violates metadata policy (promo/ranking/price claim or emoji): '{title}'."})
        if _is_all_caps_spam(title):
            issues.append({"severity": "blocker", "code": "PLAY_TITLE_ALL_CAPS", "file": p, "message": f"Play Title uses ALL-CAPS spam (violates Google Play Metadata Policy): '{title}'."})
        review_reply = str(data.get("review_reply") or "")
        if len(review_reply) > lim["review_reply_max"]:
            issues.append({"severity": "blocker", "code": "PLAY_REVIEW_REPLY_LEN", "file": p, "message": f"Play review reply is {len(review_reply)} chars (max {lim['review_reply_max']})."})
        if _utf16_len(short_desc) > lim["short_description_max_utf16"]:
            issues.append({"severity": "blocker", "code": "PLAY_SHORT_LEN", "file": p, "message": f"Play Short Description is {_utf16_len(short_desc)} UTF-16 units (max {lim['short_description_max_utf16']})."})
        if _utf16_len(full_desc) > lim["full_description_max_utf16"]:
            issues.append({"severity": "blocker", "code": "PLAY_FULL_LEN", "file": p, "message": f"Play Full Description is {_utf16_len(full_desc)} UTF-16 units (max {lim['full_description_max_utf16']})."})
        if dev_name:
            if len(dev_name) > lim["developer_name_max"]:
                issues.append({"severity": "blocker", "code": "PLAY_DEV_NAME_LEN", "file": p, "message": f"Play Developer Name is {len(dev_name)} chars (max {lim['developer_name_max']})."})
            elif len(dev_name) > lim["developer_name_warn"]:
                issues.append({"severity": "medium", "code": "PLAY_DEV_NAME_WARN", "file": p, "message": f"Play Developer Name is {len(dev_name)} chars (account-creation docs cap at {lim['developer_name_warn']})."})
        if len(whats_new) > lim["whats_new_max"]:
            issues.append({"severity": "blocker", "code": "PLAY_WHATS_NEW_LEN", "file": p, "message": f"Play What's New is {len(whats_new)} chars (max {lim['whats_new_max']})."})

        # Play keyword stuffing / bottom keyword block check
        if re.search(r"(?:^|\n)\s*keywords?\s*:\s*\S+,\s*\S+,\s*\S+", full_desc, re.IGNORECASE):
            issues.append({"severity": "blocker", "code": "PLAY_KEYWORD_STUFFING_BLOCK", "file": p, "message": "Keyword-stuffed block at bottom of Google Play description violates Play Metadata Policy."})
        words = _tokenize_words(full_desc)
        if len(words) >= 60:
            counts: dict[str, int] = {}
            for w in words:
                if len(w) >= 4:
                    counts[w] = counts.get(w, 0) + 1
            if counts:
                top_w, top_c = max(counts.items(), key=lambda kv: kv[1])
                if (top_c / len(words)) > 0.04 and top_c >= 8:
                    issues.append({"severity": "high", "code": "PLAY_KEYWORD_DENSITY", "file": p, "message": f"Term '{top_w}' appears {top_c} times ({top_c/len(words)*100:.1f}%) in Play description — risk of keyword-stuffing rejection."})

        for fname, fval in (("title", title), ("short_description", short_desc), ("full_description", full_desc)):
            if PLACEHOLDER_RE.search(fval):
                issues.append({"severity": "blocker", "code": "ASO_UNRESOLVED_PLACEHOLDER", "file": f"{p}.{fname}", "message": f"Unresolved placeholder in {fname}."})

    if len(meta.get("tags") or []) > lim["tags_max"]:
        issues.append({"severity": "blocker", "code": "PLAY_TAGS_MAX", "file": "play:tags", "message": f"{len(meta.get('tags') or [])} tags exceed Google Play max of {lim['tags_max']}."})
    if len(meta.get("csls") or []) > lim["csl_max"]:
        issues.append({"severity": "blocker", "code": "PLAY_CSL_MAX", "file": "play:csls", "message": f"{len(meta.get('csls') or [])} Custom Store Listings exceed max {lim['csl_max']}."})

    exp = meta.get("experiment")
    if isinstance(exp, dict):
        if int(exp.get("variants", 0)) > lim["experiments_max_variants"]:
            issues.append({"severity": "blocker", "code": "PLAY_EXP_VARIANTS", "file": "play:experiment", "message": f"Google Play Store Listing Experiments allow max {lim['experiments_max_variants']} experimental variants vs control (got {exp['variants']})."})

    # Android Vitals bad-behavior thresholds (28-day DAU rolling avg)
    vitals = meta.get("android_vitals")
    if isinstance(vitals, dict):
        if float(vitals.get("crash_overall_pct", 0)) > lim["vitals_crash_overall_pct"]:
            issues.append({"severity": "blocker", "code": "PLAY_VITALS_CRASH_OVERALL", "file": "play:vitals", "message": f"User-perceived crash rate {vitals['crash_overall_pct']}% exceeds {lim['vitals_crash_overall_pct']}% bad-behavior ceiling (penalizes discovery)."})
        if float(vitals.get("crash_max_phone_pct", 0)) > lim["vitals_crash_phone_pct"]:
            issues.append({"severity": "high", "code": "PLAY_VITALS_CRASH_DEVICE", "file": "play:vitals", "message": f"Per-phone crash rate {vitals['crash_max_phone_pct']}% exceeds {lim['vitals_crash_phone_pct']}% (silent per-model discovery suppression)."})
        if float(vitals.get("anr_overall_pct", 0)) > lim["vitals_anr_overall_pct"]:
            issues.append({"severity": "blocker", "code": "PLAY_VITALS_ANR_OVERALL", "file": "play:vitals", "message": f"User-perceived ANR rate {vitals['anr_overall_pct']}% exceeds {lim['vitals_anr_overall_pct']}% bad-behavior ceiling."})
        if float(vitals.get("partial_wake_lock_session_pct", 0)) > lim["vitals_wake_lock_session_pct"]:
            issues.append({"severity": "blocker", "code": "PLAY_VITALS_WAKE_LOCK", "file": "play:vitals", "message": f"Excessive partial wake locks ({vitals['partial_wake_lock_session_pct']}% sessions >=2h/24h) exceed {lim['vitals_wake_lock_session_pct']}% (enforced Mar 1, 2026: discovery exclusion + battery warning)."})

    return issues


def _check_marketplace(meta: dict[str, Any], store: str) -> list[dict[str, Any]]:
    issues: list[dict[str, Any]] = []
    if store == "amazon":
        lim = PLATFORM_LIMITS["amazon"]
        is_media = bool(meta.get("is_media", False))
        title = str(meta.get("title") or "")
        cap = lim["title_media_max"] if is_media else lim["title_non_media_max"]
        if len(title) > cap:
            issues.append({"severity": "blocker", "code": "AMZ_TITLE_LEN", "file": "amazon:title", "message": f"Amazon title is {len(title)} chars (max {cap} for {'media' if is_media else 'non-media'}; triggers AI rewrite)."})
        if AMAZON_TITLE_BANNED_CHARS_RE.search(title):
            issues.append({"severity": "blocker", "code": "AMZ_TITLE_BANNED_CHAR", "file": "amazon:title", "message": "Amazon title contains banned character from [!$?_{}^¬¦]."})
        wcounts: dict[str, int] = {}
        for w in _tokenize_words(title):
            if w not in AMAZON_TITLE_EXEMPT_WORDS:
                wcounts[w] = wcounts.get(w, 0) + 1
        repeated = {w: c for w, c in wcounts.items() if c > lim["title_max_word_repeat"]}
        if repeated:
            issues.append({"severity": "blocker", "code": "AMZ_TITLE_WORD_REPEAT", "file": "amazon:title", "message": f"Amazon title repeats words >{lim['title_max_word_repeat']} times: {repeated}."})
        highlights = str(meta.get("item_highlights") or "")
        if len(highlights) > lim["item_highlights_max"]:
            issues.append({"severity": "blocker", "code": "AMZ_HIGHLIGHTS_LEN", "file": "amazon:highlights", "message": f"Amazon Item Highlights is {len(highlights)} chars (max {lim['item_highlights_max']})."})
        bullets = meta.get("bullets") or []
        if bullets:
            combined_b = sum(_utf8_bytes(str(b)) for b in bullets)
            for idx, b in enumerate(bullets, 1):
                bs = str(b)
                if len(bs) > lim["bullet_max"]:
                    issues.append({"severity": "blocker", "code": "AMZ_BULLET_LEN", "file": f"amazon:bullet:{idx}", "message": f"Bullet {idx} is {len(bs)} chars (max {lim['bullet_max']})."})
                elif bs.strip() and len(bs.strip()) < lim["bullet_min"]:
                    issues.append({"severity": "medium", "code": "AMZ_BULLET_MIN", "file": f"amazon:bullet:{idx}", "message": f"Bullet {idx} is {len(bs.strip())} chars (min {lim['bullet_min']})."})
            if combined_b > lim["bullets_combined_warn_bytes"]:
                issues.append({"severity": "medium", "code": "AMZ_BULLETS_INDEX_BYTES", "file": "amazon:bullets", "message": f"Combined bullets are {combined_b} UTF-8 bytes (first ~{lim['bullets_combined_warn_bytes']} bytes observed indexed)."})
        desc_amz = str(meta.get("description") or "")
        if len(desc_amz) > lim["description_max"]:
            issues.append({"severity": "blocker", "code": "AMZ_DESC_LEN", "file": "amazon:description", "message": f"Amazon description is {len(desc_amz)} chars (max {lim['description_max']})."})
        backend = str(meta.get("backend_keywords") or "")
        region = str(meta.get("region", "US")).upper()
        bcap = lim["backend_bytes_jp"] if region == "JP" else (lim["backend_bytes_in"] if region == "IN" else lim["backend_bytes_us_uk_eu"])
        if _utf8_bytes(backend) > bcap:
            issues.append({"severity": "blocker", "code": "AMZ_BACKEND_BYTES", "file": "amazon:backend", "message": f"Amazon backend keywords are {_utf8_bytes(backend)} bytes (cap {bcap} for {region})."})

    elif store == "shopify":
        lim = PLATFORM_LIMITS["shopify"]
        checks = [
            ("app_name", lim["app_name_max"]),
            ("card_subtitle", lim["card_subtitle_max"]),
            ("app_intro", lim["app_intro_max"]),
            ("app_details", lim["app_details_max"]),
        ]
        for field, mx in checks:
            val = str(meta.get(field) or "")
            if len(val) > mx:
                issues.append({"severity": "blocker", "code": f"SHOPIFY_{field.upper()}_LEN", "file": f"shopify:{field}", "message": f"Shopify {field} is {len(val)} chars (max {mx})."})
            if val and SHOPIFY_OUTSIDE_PRICING_CLAIMS_RE.search(val):
                issues.append({"severity": "blocker", "code": "SHOPIFY_CLAIMS_OUTSIDE_PRICING", "file": f"shopify:{field}", "message": f"Shopify prohibits prices, stats, review counts, and superlative claims outside the Pricing section (found in {field})."})
        features = meta.get("features") or []
        for idx, feat in enumerate(features, 1):
            if len(str(feat)) > lim["feature_max_chars"]:
                issues.append({"severity": "blocker", "code": "SHOPIFY_FEATURE_LEN", "file": f"shopify:feature:{idx}", "message": f"Shopify feature {idx} exceeds {lim['feature_max_chars']} chars."})
        if len(features) > lim["features_max_count"]:
            issues.append({"severity": "blocker", "code": "SHOPIFY_FEATURES_MAX", "file": "shopify:features", "message": f"Shopify allows max {lim['features_max_count']} features."})
        if len(meta.get("search_terms") or []) > lim["search_terms_max"]:
            issues.append({"severity": "blocker", "code": "SHOPIFY_SEARCH_TERMS_MAX", "file": "shopify:search_terms", "message": f"Shopify allows max {lim['search_terms_max']} search terms."})
        if len(meta.get("integrations") or []) > lim["integrations_max"]:
            issues.append({"severity": "blocker", "code": "SHOPIFY_INTEGRATIONS_MAX", "file": "shopify:integrations", "message": f"Shopify allows max {lim['integrations_max']} integrations."})

    elif store == "slack":
        lim = PLATFORM_LIMITS["slack"]
        name = str(meta.get("name") or "")
        short_d = str(meta.get("short_description") or "")
        long_d = str(meta.get("long_description") or "")
        if len(name) > lim["name_max"]:
            issues.append({"severity": "blocker", "code": "SLACK_NAME_LEN", "file": "slack:name", "message": f"Slack app name is {len(name)} chars (max {lim['name_max']})."})
        if re.search(r"\bslack(?:bot)?\b", name, re.IGNORECASE):
            issues.append({"severity": "blocker", "code": "SLACK_TRADEMARK_NAME", "file": "slack:name", "message": "Slack Marketplace forbids 'Slack'/'Slackbot' in app names."})
        if len(short_d.split()) > lim["short_desc_max_words"] or len(short_d) > lim["short_desc_max_chars"]:
            issues.append({"severity": "blocker", "code": "SLACK_SHORT_LEN", "file": "slack:short_description", "message": f"Slack short description must be <= {lim['short_desc_max_words']} words and <= {lim['short_desc_max_chars']} chars."})
        if len(long_d) > lim["long_desc_max"]:
            issues.append({"severity": "blocker", "code": "SLACK_LONG_LEN", "file": "slack:long_description", "message": f"Slack long description exceeds {lim['long_desc_max']} chars."})
        if meta.get("mcp_only"):
            issues.append({"severity": "blocker", "code": "SLACK_MCP_ONLY_BAN", "file": "slack:listing", "message": "Slack Marketplace (Jul 2026) prohibits MCP-only listings."})
        if "active_workspaces_28d" in meta and int(meta["active_workspaces_28d"]) < lim["min_active_workspaces_28d"]:
            issues.append({"severity": "blocker", "code": "SLACK_MIN_WORKSPACES", "file": "slack:eligibility", "message": f"Slack Marketplace requires >= {lim['min_active_workspaces_28d']} active workspaces over 28 days (got {meta['active_workspaces_28d']})."})

    elif store == "mcp":
        lim = PLATFORM_LIMITS["mcp_registry"]
        name = str(meta.get("name") or "")
        if name and not re.match(r"^[a-zA-Z0-9.-]+/[a-zA-Z0-9._-]+$", name):
            issues.append({"severity": "blocker", "code": "MCP_NAME_FORMAT", "file": "mcp:name", "message": f"Invalid MCP server.json name format: '{name}'."})
        if len(str(meta.get("description") or "")) > lim["description_max"]:
            issues.append({"severity": "blocker", "code": "MCP_DESC_LEN", "file": "mcp:description", "message": f"MCP server description exceeds {lim['description_max']} chars."})
        tools = meta.get("tools") or []
        if len(tools) > lim["tool_count_hard_warn"]:
            issues.append({"severity": "high", "code": "MCP_TOOL_BLOAT", "file": "mcp:tools", "message": f"{len(tools)} MCP tools severely degrade LLM selection accuracy (target <= {lim['tool_count_warn']} focused tools)."})
        elif len(tools) > lim["tool_count_warn"]:
            issues.append({"severity": "medium", "code": "MCP_TOOL_COUNT_WARN", "file": "mcp:tools", "message": f"{len(tools)} MCP tools exceed recommended <= {lim['tool_count_warn']} focused tools."})

    elif store == "chatgpt":
        lim = PLATFORM_LIMITS["chatgpt_plugins"]
        name = str(meta.get("displayName") or "")
        if len(name) > lim["display_name_max"]:
            issues.append({"severity": "blocker", "code": "CHATGPT_NAME_LEN", "file": "chatgpt:displayName", "message": f"ChatGPT displayName exceeds {lim['display_name_max']} chars."})
        if re.search(r"(?:\s+mcp(?:\s+server)?|\s+plugin)$", name, re.IGNORECASE):
            issues.append({"severity": "blocker", "code": "CHATGPT_BANNED_SUFFIX", "file": "chatgpt:displayName", "message": "ChatGPT Apps/Plugins prohibit appending 'MCP', 'MCP Server', or 'Plugin' to displayName."})
        if len(str(meta.get("shortDescription") or "")) > lim["short_description_max"]:
            issues.append({"severity": "blocker", "code": "CHATGPT_SHORT_LEN", "file": "chatgpt:shortDescription", "message": f"ChatGPT shortDescription exceeds {lim['short_description_max']} chars."})
        dprompts = meta.get("defaultPrompts") or []
        if len(dprompts) > lim["default_prompt_max_count"]:
            issues.append({"severity": "blocker", "code": "CHATGPT_PROMPTS_MAX", "file": "chatgpt:defaultPrompts", "message": f"ChatGPT defaultPrompts exceeds max {lim['default_prompt_max_count']}."})
        for idx, dp in enumerate(dprompts, 1):
            if len(str(dp)) > lim["default_prompt_max_chars"]:
                issues.append({"severity": "blocker", "code": "CHATGPT_PROMPT_LEN", "file": f"chatgpt:defaultPrompt:{idx}", "message": f"ChatGPT default prompt {idx} exceeds {lim['default_prompt_max_chars']} chars."})

    elif store == "chrome":
        lim = PLATFORM_LIMITS["chrome_web_store"]
        if int(meta.get("manifest_version", 3)) != 3:
            issues.append({"severity": "blocker", "code": "CHROME_MV3_REQUIRED", "file": "chrome:manifest", "message": "Chrome Web Store requires Manifest V3 (MV2 removed)."})
        cname = str(meta.get("name") or "")
        if len(cname) > lim["name_max"]:
            issues.append({"severity": "blocker", "code": "CHROME_NAME_LEN", "file": "chrome:name", "message": f"Chrome extension name exceeds {lim['name_max']} chars."})
        elif len(cname) > lim["name_warn"]:
            issues.append({"severity": "info", "code": "CHROME_NAME_WARN", "file": "chrome:name", "message": f"Chrome extension name is {len(cname)} chars (truncates visually past ~{lim['name_warn']} chars)."})
        if len(str(meta.get("short_name") or "")) > lim["short_name_max"]:
            issues.append({"severity": "blocker", "code": "CHROME_SHORT_NAME_LEN", "file": "chrome:short_name", "message": f"Chrome short_name exceeds {lim['short_name_max']} chars."})
        if len(str(meta.get("description") or "")) > lim["description_max"]:
            issues.append({"severity": "blocker", "code": "CHROME_DESC_LEN", "file": "chrome:description", "message": f"Chrome description exceeds {lim['description_max']} chars."})
        if len(str(meta.get("detailed_description") or "")) > lim["detailed_description_max"]:
            issues.append({"severity": "blocker", "code": "CHROME_DETAILED_DESC_LEN", "file": "chrome:detailed_description", "message": f"Chrome detailed_description exceeds {lim['detailed_description_max']} chars."})

    return issues


def check_scorecard_coverage(components: list[dict[str, Any]]) -> dict[str, Any]:
    """Honest partial-rubric calculator: refuses composite rating when <50% of weight is assessed."""
    total_w = sum(float(c.get("weight", 0)) for c in components)
    assessed = [c for c in components if c.get("assessed", True) and c.get("status") != "NOT_ASSESSED"]
    assessed_w = sum(float(c.get("weight", 0)) for c in assessed)
    coverage_pct = (assessed_w / total_w * 100.0) if total_w > 0 else 0.0
    return {
        "total_components": len(components),
        "assessed_components": len(assessed),
        "coverage_pct": round(coverage_pct, 1),
        "verdict_allowed": coverage_pct >= 50.0,
        "status": "OK" if coverage_pct >= 50.0 else "REFUSED_INSUFFICIENT_COVERAGE",
    }


SUPPORTED_STORES = {"apple", "google", "play", "both", "amazon", "shopify", "slack", "mcp", "chatgpt", "chrome"}


def run_aso_audit(meta_path: Path, store: str = "both", storefront: str = "US") -> dict[str, Any]:
    raw = json.loads(meta_path.read_text(encoding="utf-8"))
    issues: list[dict[str, Any]] = []
    st = store.lower()
    if st not in SUPPORTED_STORES:
        raise ValueError(f"Unsupported store '{store}'. Valid stores: {sorted(SUPPORTED_STORES)}")
    if st in ("apple", "both"):
        issues.extend(_check_apple(raw.get("apple", raw), storefront))
    if st in ("google", "play", "both"):
        issues.extend(_check_google_play(raw.get("google", raw.get("play", raw))))
    if st in ("amazon", "shopify", "slack", "mcp", "chatgpt", "chrome"):
        issues.extend(_check_marketplace(raw.get(st, raw), st))

    cov = check_scorecard_coverage(raw["scorecard"]) if isinstance(raw.get("scorecard"), list) else None
    if cov and not cov["verdict_allowed"]:
        issues.append({
            "severity": "high",
            "code": "ASO_INSUFFICIENT_COVERAGE",
            "file": str(meta_path),
            "message": f"Scorecard assessed only {cov['coverage_pct']}% of listing weight (<50% floor) — composite rating refused (INCOMPLETE_COVERAGE).",
        })
    sev = {"blocker": 0, "high": 0, "medium": 0, "low": 0, "info": 0}
    for it in issues:
        sev[it["severity"]] = sev.get(it["severity"], 0) + 1
    return {
        "source": str(meta_path),
        "store": st,
        "storefront": storefront,
        "summary": sev,
        "coverage": cov,
        "issues": issues,
    }
