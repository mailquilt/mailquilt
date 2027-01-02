"""Canonical 2025-2027 platform limits, cross-locale tables, and lexicons for positioning-receipts.

Single source of truth imported by scripts and verified against references/ by instruction-integrity tests.
Zero external dependencies (Python 3 stdlib only).
"""

from __future__ import annotations

# Verified 2025-2027 store, marketplace, and public-channel limits.
PLATFORM_LIMITS: dict[str, dict] = {
    "apple_app_store": {
        "app_name_min": 2,
        "app_name_max": 30,
        "app_name_warn": 25,
        "subtitle_max": 30,
        "keywords_max_chars": 100,
        "keywords_warn_utf8_bytes": 100,
        "promotional_text_max": 170,
        "description_max": 4000,
        "whats_new_max": 4000,
        "app_review_notes_max_utf8_bytes": 4000,
        "iap_display_name_min": 2,
        "iap_display_name_warn": 30,
        "iap_display_name_max": 35,
        "iap_description_warn": 45,
        "iap_description_max": 55,
        "event_ref_name_max": 64,
        "event_name_min": 2,
        "event_name_max": 30,
        "event_short_min": 2,
        "event_short_max": 50,
        "event_long_min": 2,
        "event_long_max": 120,
        "event_max_live": 10,
        "event_max_approved": 15,
        "event_max_days": 31,
        "event_min_minutes": 15,
        "event_advance_promo_days": 14,
        "cpp_max": 70,
        "ppo_max_treatments": 3,
        "ppo_max_days": 90,
        "review_prompt_max_per_365d": 3,
        "localizations_supported": 50,
    },
    "google_play": {
        "title_max_utf16": 30,
        "short_description_max_utf16": 80,
        "full_description_max_utf16": 4000,
        "developer_name_warn": 50,
        "developer_name_max": 64,
        "whats_new_max": 500,
        "review_reply_max": 350,
        "tags_max": 5,
        "csl_max": 50,
        "experiments_max_variants": 2,
        "experiments_max_months": 6,
        "promo_tagline_max": 80,
        "promo_spotlight_max": 48,
        "promo_desc_max": 500,
        "vitals_crash_overall_pct": 1.09,
        "vitals_crash_phone_pct": 8.0,
        "vitals_crash_watch_pct": 4.0,
        "vitals_anr_overall_pct": 0.47,
        "vitals_anr_phone_pct": 8.0,
        "vitals_anr_watch_pct": 5.0,
        "vitals_wake_lock_session_pct": 5.0,
        "vitals_wake_lock_hours_24h": 2.0,
        "vitals_watch_battery_session_pct": 1.0,
        "vitals_watch_battery_pct_hr": 4.44,
    },
    "amazon": {
        "title_non_media_max": 75,
        "title_non_media_warn": 70,
        "title_media_max": 200,
        "title_max_word_repeat": 2,
        "item_highlights_max": 125,
        "bullets_count": 5,
        "bullet_min": 10,
        "bullet_max": 255,
        "bullets_combined_warn_bytes": 1000,
        "description_max": 2000,
        "backend_bytes_us_uk_eu": 249,
        "backend_bytes_jp": 500,
        "backend_bytes_in": 200,
    },
    "shopify": {
        "app_name_max": 30,
        "card_subtitle_max": 62,
        "app_intro_max": 100,
        "app_details_max": 500,
        "features_max_count": 5,
        "feature_max_chars": 80,
        "search_terms_max": 5,
        "integrations_max": 6,
        "bfs_min_paid_installs": 50,
        "bfs_min_reviews": 5,
        "bfs_admin_lcp_s": 2.5,
        "bfs_admin_cls": 0.1,
        "bfs_admin_inp_ms": 200,
    },
    "chrome_web_store": {
        "manifest_version": 3,
        "name_max": 75,
        "name_warn": 45,
        "short_name_max": 12,
        "description_max": 132,
        "detailed_description_max": 16000,
    },
    "slack": {
        "name_max": 35,
        "short_desc_max_words": 10,
        "short_desc_max_chars": 140,
        "long_desc_max": 4000,
        "min_active_workspaces_28d": 10,
    },
    "vscode": {
        "keywords_max": 30,
    },
    "mcp_registry": {
        "name_min": 3,
        "name_max": 200,
        "title_max": 100,
        "description_max": 100,
        "tool_count_warn": 8,
        "tool_count_hard_warn": 20,
    },
    "chatgpt_plugins": {
        "display_name_max": 30,
        "short_description_max": 30,
        "long_description_max": 4000,
        "default_prompt_max_count": 3,
        "default_prompt_max_chars": 128,
        "capabilities_max_count": 20,
        "capabilities_max_chars": 120,
    },
    "agent_skills": {
        "name_max": 64,
        "description_max": 1024,
        "description_warn_claude_web": 200,
        "body_max_lines": 500,
        "body_max_tokens": 5000,
    },
    "public_channels": {
        "show_hn_title_max": 80,
        "show_hn_comment_min_words": 300,
        "reddit_title_max": 300,
        "reddit_bio_max": 200,
        "product_hunt_name_max": 40,
        "product_hunt_tagline_max": 60,
        "product_hunt_desc_max": 500,
        "product_hunt_offer_max": 25,
        "product_hunt_code_max": 15,
        "linkedin_headline_max": 220,
        "linkedin_headline_clip": 65,
        "linkedin_about_max": 2600,
        "linkedin_post_max": 3000,
        "linkedin_post_fold_mobile": 140,
        "linkedin_post_fold_desktop": 210,
        "linkedin_max_hashtags": 5,
        "x_post_free_max": 280,
        "x_post_premium_max": 25000,
        "x_bio_max": 160,
        "github_desc_max": 350,
        "github_topics_max": 20,
        "pr_subject_opt_max": 30,
        "pr_body_opt_max_words": 150,
        "pr_body_hard_warn_words": 200,
        "og_title_warn": 60,
        "og_desc_warn": 160,
    },
}

# Verified Apple App Store cross-localization mapping (storefront -> indexed locales).
APPLE_CROSS_LOCALES: dict[str, list[str]] = {
    "US": ["en-US", "es-MX", "ru", "zh-Hans", "ar", "fr-FR", "pt-BR", "zh-Hant", "vi", "ko"],
    "GB": ["en-GB", "en-AU"],
    "DE": ["de-DE", "en-GB"],
    "ES": ["es-ES", "en-GB", "ca"],
    "HK": ["zh-Hant", "en-GB", "yue"],
    "CA": ["en-CA", "fr-CA", "en-GB"],
    "AU": ["en-AU", "en-GB"],
}

# G2 acquired Capterra, Software Advice, and GetApp (closed Feb 2026, unified my.G2).
# All 4 domains belong to ONE review source family and cannot corroborate each other independently.
G2_FAMILY_DOMAINS: set[str] = {
    "g2.com",
    "capterra.com",
    "softwareadvice.com",
    "getapp.com",
}

# WIPO Nice Classification 13th Edition (NCL 13-2026, eff. Jan 1, 2026) shifted goods/services.
WIPO_NICE_13_SHIFTS: dict[str, str] = {
    "ai": "AI-as-a-Service (AIaaS) is explicitly Class 42; downloadable apps/software remain Class 9 (clear both 12th & 13th ed.).",
    "eyewear": "Spectacles/sunglasses/corrective lenses moved Class 9 -> Class 10 (smart glasses remain Class 9).",
    "glasses": "Spectacles/sunglasses moved Class 9 -> Class 10 (computing smart glasses remain Class 9).",
    "ambulance": "Emergency/rescue vehicles moved Class 9 -> Class 12.",
    "heated": "Electrically heated clothing moved Class 11 -> Class 25.",
    "essential oil": "Essential oils split by use across Classes 1 (industrial), 3 (cosmetic), 5 (therapeutic), 30 (culinary).",
}

# Apple App Store keyword filler words that waste indexed slots.
APPLE_KEYWORD_FILLERS: set[str] = {
    "app", "apps", "free", "iphone", "ipad", "ios", "best", "new", "top", "official",
}

# Common Amazon title exempt words (allowed to repeat >2 times per Amazon Jan 2025 title policy).
AMAZON_TITLE_EXEMPT_WORDS: set[str] = {
    "a", "an", "and", "at", "by", "for", "from", "in", "of", "on", "or", "the", "to", "with",
}

# Generic AI-slop synthetic brand names & cliché suffixes/compounds.
AI_SLOP_NAMES: set[str] = {
    "nexa", "vanta", "zyra", "fluxo", "lumio", "velora", "synthetix", "aetheris",
    "cognify", "optima", "veritas", "solaris", "elevate", "catalyst", "synergix",
    "quanta", "novai", "zenva", "kinetix", "aurix", "omnify", "stratix",
}

AI_SLOP_SUFFIXES: tuple[str, ...] = ("-ly", "-ify", "-ora", "-ix", "-io", "-hub", "-labs", "-works")
AI_PRODUCT_PREFIXES: tuple[str, ...] = ("ai-", "smart", "magic", "neural", "auto", "hyper", "super", "meta")
AI_PRODUCT_SUFFIXES: tuple[str, ...] = ("pilot", "copilot", "gpt", "bot", "ai")
FILLER_COMPOUND_FIRST: set[str] = {"smart", "cloud", "quick", "fast", "easy", "pro", "next", "super", "auto", "my", "get", "go"}
FILLER_COMPOUND_SECOND: set[str] = {"hub", "flow", "sync", "guard", "stack", "desk", "base", "box", "space", "ware", "ify", "ly", "io", "ai"}

# Common Unix/dev CLI commands that open-source product names shouldn't shadow.
COMMON_CLI_COMMANDS: set[str] = {
    "ls", "cd", "cp", "mv", "rm", "cat", "grep", "find", "sed", "awk", "git", "ssh", "scp",
    "curl", "wget", "tar", "zip", "unzip", "make", "node", "npm", "npx", "bun", "deno",
    "python", "python3", "pip", "uv", "go", "cargo", "rustc", "java", "docker", "kubectl",
    "helm", "terraform", "aws", "gcloud", "az", "test", "stat", "sort", "uniq", "head", "tail",
    "diff", "patch", "man", "env", "ps", "top", "kill", "ping", "dig", "whois", "open", "code",
}

# Compact high-congestion English dictionary words & surnames (Beebe & Fromer trademark depletion warning list).
CONGESTED_ENGLISH_WORDS: set[str] = {
    "apple", "atlas", "aura", "apex", "beacon", "bloom", "bolt", "bridge", "bright", "canvas",
    "circle", "clarity", "cloud", "compass", "core", "craft", "crest", "crown", "dash", "dawn",
    "delta", "drift", "echo", "edge", "element", "ember", "fabric", "field", "flame", "flow",
    "focus", "forge", "frame", "frost", "fuse", "glow", "grain", "grid", "grove", "halo",
    "harbor", "haven", "horizon", "hub", "ignite", "index", "iris", "ivory", "jade", "kindred",
    "kinetic", "lattice", "launch", "layer", "leaf", "lens", "lever", "light", "line", "link",
    "loom", "lumen", "maple", "matrix", "meadow", "meridian", "mesh", "mint", "mirror", "moment",
    "mosaic", "motion", "nexus", "nimbus", "noble", "north", "nova", "oak", "oasis", "orbit",
    "origin", "pulse", "prism", "peak", "path", "pilot", "pine", "pivot", "plain", "plaza",
    "point", "polar", "portal", "prime", "quill", "radar", "radius", "rally", "range", "ray",
    "reach", "realm", "relay", "ridge", "ripple", "rise", "river", "root", "route", "sage",
    "scale", "scope", "scout", "seed", "sense", "shade", "shift", "shore", "signal", "slate",
    "slice", "slope", "smith", "snap", "solar", "solid", "source", "spark", "sphere", "spire",
    "spring", "sprint", "sprout", "stack", "stage", "star", "state", "steam", "stone", "story",
    "strand", "stream", "stride", "stripe", "studio", "summit", "surge", "swift", "switch", "sync",
    "table", "tempo", "terra", "thread", "thrive", "tide", "timber", "token", "torch", "trace",
    "track", "trail", "trend", "tribe", "trust", "truth", "unity", "valor", "vault", "vector",
    "velvet", "venture", "verge", "verse", "vertex", "vibe", "vista", "vital", "vivid", "voice",
    "wave", "weave", "wedge", "wheel", "wick", "wild", "willow", "wind", "wing", "wire", "wise",
    "work", "world", "wren", "zenith", "zero",
}

CONGESTED_SURNAMES: set[str] = {
    "smith", "johnson", "williams", "brown", "jones", "garcia", "miller", "davis", "rodriguez",
    "martinez", "hernandez", "lopez", "gonzalez", "wilson", "anderson", "thomas", "taylor",
    "moore", "jackson", "martin", "lee", "perez", "thompson", "white", "harris", "sanchez",
    "clark", "ramirez", "lewis", "robinson", "walker", "young", "allen", "king", "wright",
    "scott", "torres", "nguyen", "hill", "flores", "green", "adams", "nelson", "baker", "hall",
    "rivera", "campbell", "mitchell", "carter", "roberts", "patel", "sharma", "singh", "kumar",
}

# Generic low-specificity VoC praise patterns.
GENERIC_PRAISE_PATTERNS: tuple[str, ...] = (
    r"\bgreat service\b",
    r"\bvery professional\b",
    r"\b5 stars?\b",
    r"\bfive stars?\b",
    r"\bhighly recommend\b",
    r"\blove (this|it|them)\b",
    r"\bawesome (product|app|tool|team)\b",
    r"\bbest (product|app|tool|team) ever\b",
)

# Points of Parity (PoP) words that never constitute differentiation on their own.
POINTS_OF_PARITY: tuple[str, ...] = (
    "easy to use",
    "user-friendly",
    "intuitive",
    "reliable",
    "fast and secure",
    "high quality",
    "great support",
    "world-class support",
    "scalable",
    "flexible",
    "powerful",
    "all-in-one platform",
    "seamless",
    "best-in-class",
    "cutting-edge",
    "next-generation",
)
