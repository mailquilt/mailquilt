"""Deterministic, Markdown/MDX-masked forensic prose scanner & edit-fidelity prover.

Zero external dependencies (Python 3 stdlib only).
Design principle: report concrete, line-cited receipts and passage pointers —
never compute a synthetic /100 score or black-box AI-detector percentage.
"""

from __future__ import annotations

import re
import statistics
from pathlib import Path
from typing import Any

# ---------------------------------------------------------------------------
# Pattern definitions
# ---------------------------------------------------------------------------

INVISIBLE_CHARS = {
    "\u200b": "U+200B ZERO WIDTH SPACE",
    "\u200c": "U+200C ZERO WIDTH NON-JOINER",
    "\u200d": "U+200D ZERO WIDTH JOINER",
    "\ufeff": "U+FEFF BOM / ZERO WIDTH NO-BREAK SPACE",
    "\u202f": "U+202F NARROW NO-BREAK SPACE",
    "\u2060": "U+2060 WORD JOINER",
}

# Mathematical Alphanumeric Symbols block used for fake Unicode bold/italic (breaks screen readers)
UNICODE_FAKE_BOLD_RE = re.compile(r"[\U0001D400-\U0001D7FF]{3,}")

# CommonMark-safe inline code span masker (handles ``double`` and ```triple``` backticks)
INLINE_CODE_RE = re.compile(r"(`+)(?!`)(.+?)(?<!`)\1(?!`)")

# HTML comments & JSX comments (stripped with line-count preserved)
HTML_COMMENT_RE = re.compile(r"<!--[\s\S]*?-->")
JSX_COMMENT_RE = re.compile(r"\{/\*[\s\S]*?\*/\}")

# MDX top-level import/export lines
MDX_IMPORT_EXPORT_RE = re.compile(
    r"^\s*(?:import\s+(?:.+?\s+from\s+)?['\"][^'\"]+['\"]\s*;?|export\s+(?:default|const|let|var|function|type|interface)\b)"
)

# Markdown link/image helpers
MD_IMAGE_RE = re.compile(r"!\[[^\]]*\]\([^)]+\)|<(?:img|svg|figure|video)\b", re.I)
MD_LINK_DEST_RE = re.compile(r"(\[[^\]]+\])\(([^)]+)\)")
MD_REF_DEF_RE = re.compile(r"^\s*\[[^\]]+\]:\s+\S+.*$")

# Closing/self-closing/attributed JSX or HTML tag matcher (linear, no overlapping quantifiers)
CLOSING_TAG_RE = re.compile(r"</([A-Za-z][A-Za-z0-9._-]*)\s*>")
JSX_HTML_TAG_RE = re.compile(r"</?[A-Za-z][A-Za-z0-9._-]*(?:\s[^<>]*)?/?>")

CHAT_RESIDUE_PATTERNS = [
    (
        re.compile(
            r"\b(?:I hope this helps|Let me know if you(?:'d| would)? like|Let me know if you need|"
            r"Would you like me to|Feel free to ask|Happy to help|"
            r"Here(?:'s| is) (?:a |the )?(?:revised|rewritten|updated) (?:version|draft))\b",
            re.I,
        ),
        "LLM chat residue or assistant sign-off",
    ),
    (
        re.compile(r"(?:^|[.!?]\s+)(?:Certainly|Sure|Absolutely|Of course)\s*[!,—–-]\s*(?:here(?:'s| is)|I(?:'d| would| can))", re.I),
        "Assistant opener residue",
    ),
    (re.compile(r"utm_source=(?:chatgpt\.com|claude\.ai|perplexity\.ai)", re.I), "Copy-paste LLM referral parameter (`utm_source`)"),
    (re.compile(r"\b(?:as an AI|as a language model|my knowledge cutoff|I don't have access to real-time)\b", re.I), "Knowledge-cutoff or AI self-reference residue"),
]

# Case-insensitive for bracketed gap markers, case-sensitive for <TOKEN> / {{TOKEN}} / bare TK
UNRESOLVED_BRACKET_RE = re.compile(
    r"(?i:\[(?:TK|NEED|TBD|TODO|FIXME|INSERT|SOURCE WANTED|INPUT WANTED|INTERNAL-LINK|IMAGE|CHART|CITATION NEEDED|PLACEHOLDER)(?:[:\s][^\]]*)?\])"
    r"|\b(?:TODO|FIXME|TBD)\b(?=\s*[:\-])"
    r"|\bTK\b(?=\s*(?:[:\-]|%|\d))"
    r"|\{\{[A-Z][A-Z0-9_]{2,}\}\}",
)
ANGLE_PLACEHOLDER_RE = re.compile(r"<([A-Z][A-Z0-9_]{2,})>")

COMPLIANCE_LEGAL_PATTERNS = [
    (
        re.compile(
            r"\b(?:SOC[\s-]*(?:2|II)(?:[\s-]+Type[\s-]+(?:I|II|1|2))?[\s-]+certif(?:ied|ication)|"
            r"certif(?:ied|ication)\s+(?:for\s+|as\s+)?SOC[\s-]*(?:2|II))\b",
            re.I,
        ),
        "LEGAL_SOC2_CERTIFIED",
        "blocker",
        "Write 'SOC 2 Type II audited/attested' — under AICPA AT-C 105/205, SOC 2 is an attestation report, not a certification.",
    ),
    (
        re.compile(r"\b(?:HIPAA[\s-]+certif(?:ied|ication)|certif(?:ied|ication)\s+HIPAA)\b", re.I),
        "LEGAL_HIPAA_CERTIFIED",
        "blocker",
        "Write 'supports HIPAA compliance with a signed BAA' — HHS OCR does not recognize private HIPAA certifications.",
    ),
    (
        re.compile(r"\b(?:bank-grade|military-grade)\s+(?:security|encryption)\b", re.I),
        "UNSUPPORTED_SECURITY_SLOGAN",
        "high",
        "Replace vague security slogan with concrete mechanism (e.g., AES-256 at rest, TLS 1.3 in transit, SOC 2 Type II audited).",
    ),
    (
        re.compile(r"\b(?:[5-9]|[1-9]\d{1,2})\s*(?:x|×|times)\s+(?:faster|better|cheaper|lower|more\s+\w+)\b", re.I),
        "UNMETHODOLOGIZED_MULTIPLIER",
        "high",
        "Unsubstantiated multiplier claim (FTC Act § 5 requires documented reasonable basis + methodology/conditions).",
    ),
    (
        re.compile(
            r"\b(?:guaranteed\s+(?:to\s+)?(?:increase|boost|double|triple|save|rank|convert|uptime)|"
            r"100%\s+(?:secure|bug-free|accurate|guaranteed|uptime|deliverability|compliant)|unhackable)\b",
            re.I,
        ),
        "ABSOLUTE_GUARANTEE",
        "high",
        "Absolute performance/security guarantee — replace with bounded, verifiable condition or delete.",
    ),
    (
        re.compile(r"\bwithout\s+(?:ever\s+)?(?:compromising|sacrificing)\s+(?:on\s+)?(?:security|performance|quality|speed|reliability|privacy)\b", re.I),
        "ZERO_TRADEOFF_CLICHE",
        "medium",
        "Zero-trade-off cliché — engineering involves real trade-offs; state what is bounded or given up.",
    ),
]

WEASEL_ATTRIBUTION_RE = re.compile(
    r"\b(?:studies\s+show|research\s+shows|experts\s+(?:say|agree)|many\s+(?:organizations|companies|teams)|"
    r"a\s+leading\s+(?:enterprise|company|provider)|industry\s+(?:experts|leaders)\s+(?:say|agree))\b",
    re.I,
)

GENERIC_LINK_RE = re.compile(
    r"(?:\[(?:\*\*|__)?(?:click\s+here|here|read\s+more|learn\s+more|more\s+info|this\s+link|link)(?:\s*[→➜>])?(?:\*\*|__)?\]\s*(?:\([^)]+\)|\[[^\]]+\])"
    r"|<a\b[^>]*>\s*(?:click\s+here|here|read\s+more|learn\s+more|more\s+info|this\s+link)\s*</a>)",
    re.I,
)

INCLUSIVE_DIFFICULTY_PATTERNS = [
    (
        re.compile(
            r"(?<!not\s)(?<!n't\s)(?<!than\s)\b(?:simply|just)\s+(?:run|click|add|install|copy|paste|configure|deploy|set|open|use|create|call)\b",
            re.I,
        ),
        "CONDESCENDING_DIFFICULTY",
        "low",
        "Cut condescending difficulty minimizer ('simply'/'just') — frustrates readers if a step fails (Google Style Guide).",
    ),
    (
        re.compile(r"\b(?:it(?:'s| is)\s+(?:that\s+)?(?:easy|simple)|effortlessly)\b", re.I),
        "CONDESCENDING_DIFFICULTY",
        "low",
        "Cut difficulty claim ('it's easy'/'effortlessly') — show the concrete step/time instead.",
    ),
    (
        re.compile(r"\b(?:sanity[\s-]+check|crippled\s+by|turn\s+a\s+blind\s+eye|crazy\s+(?:fast|simple|easy))\b", re.I),
        "ABLEIST_IDIOM",
        "low",
        "Replace ableist/opaque phrasing with plain technical language (Google inclusive docs standard).",
    ),
]

# Structural AI-slop patterns (matched over reconstructed paragraphs with normalized apostrophes)
STRUCTURAL_SLOP_PATTERNS = [
    (
        re.compile(
            r"\b(?:(?:it|this|that)\s+(?:isn't|is\s+not)|(?:it|that)'s\s+not)\s+(?:just|merely|only|about)\s+[^.;:!?]{2,60}"
            r"(?:[,;—–:-]+|\.)\s*(?:(?:it|this|that)(?:'s| is)|but)\s+(?:about\s+)?",
            re.I,
        ),
        "NEGATIVE_PARALLELISM",
        "medium",
        "Formulaic negative parallelism ('not just X, it's Y') — state directly what it IS.",
    ),
    (
        re.compile(
            r"\b[A-Za-z][A-Za-z0-9_-]{1,24}\s+(?:isn't|is\s+not|aren't|are\s+not|don't|doesn't)\s+(?:just|merely|only)\s+"
            r"[^.;:!?]{2,55}(?:[,;—–:-]+|\.)\s*(?:it(?:'s| is)|they(?:'re| are)|we\s+\w+|but)\s+",
            re.I,
        ),
        "NEGATIVE_PARALLELISM",
        "medium",
        "Formulaic negative parallelism ('X isn't just Y, it's Z') — state directly what it IS.",
    ),
    (
        re.compile(
            r"\b(?:no|not)\s+[\w-]+(?:\s+[\w-]+)?[.,]\s+(?:no|not)\s+[\w-]+(?:\s+[\w-]+)?[.,]\s+(?:just|only)\s+",
            re.I,
        ),
        "NEGATION_LIST_REVEAL",
        "medium",
        "Formulaic negation list ('No X. No Y. Just Z.') — state the concrete mechanism plainly.",
    ),
    (
        re.compile(
            r",\s+(?:(?:underscoring|highlighting|showcasing|paving\s+the\s+way\s+for|positioning\s+(?:it|them|us)\s+as|serving\s+as\s+a\s+testament\s+to)\b"
            r"|(?:ensuring|marking|reflecting|demonstrating|signaling)\s+(?:peak|seamless|optimal|holistic|its\s+(?:pivotal|crucial|vital|key|broader)\s+|a\s+(?:pivotal|crucial|new)\s+(?:shift|era|milestone|chapter|commitment)))",
            re.I,
        ),
        "TRAILING_PARTICIPIAL_PUFF",
        "medium",
        "Trailing -ing participial significance puffing (5.3x LLM rate) — delete the tail or name the concrete consequence.",
    ),
    (
        re.compile(
            r"(?:^|[.!?]\s+)(?:In\s+today's\s+(?:fast-paced|rapidly\s+evolving|complex|modern|digital|competitive)|"
            r"In\s+the\s+(?:ever-evolving|rapidly\s+changing)\s+(?:world|landscape)\s+of|"
            r"In\s+an\s+era\s+of|In\s+the\s+modern\s+era|When\s+it\s+comes\s+to)\b",
            re.I,
        ),
        "THROAT_CLEARING_OPENER",
        "medium",
        "Throat-clearing generic opener — delete and open on the concrete problem, anomaly, or verdict.",
    ),
    (
        re.compile(
            r"(?:^|[.!?]\s+)(?:In\s+this\s+(?:article|post|guide|blog|document),?\s+(?:we|I)(?:'ll|\s+will)\s+(?:explore|dive\s+into|discuss|cover|walk\s+through)\b|"
            r"This\s+(?:article|post|guide|blog)\s+(?:explores|dives\s+into|covers|walks\s+through)\b|"
            r"In\s+conclusion\b,?|To\s+sum\s+up\b,?|Final\s+thoughts:?)",
            re.I,
        ),
        "META_NARRATION",
        "medium",
        "Meta-document narration / summary padding — cut the announcement and deliver the substance directly.",
    ),
    (
        re.compile(r"(?:^|[.!?]\s+)(?:Furthermore|Moreover|Additionally|Consequently|Ultimately|Notably|Importantly),\s+", re.I),
        "METRONOMIC_TRANSITION",
        "low",
        "Metronomic formal transition opener — connect with 'but'/'because'/'so' or drop it.",
    ),
    (
        re.compile(r"\bfrom\s+(?:startups|small\s+teams|beginners)\s+to\s+(?:enterprises|Fortune\s+500|experts|large\s+organizations)\b", re.I),
        "FALSE_RANGE",
        "low",
        "False range ('from startups to enterprises') — replace with exact operational bounds.",
    ),
    (
        re.compile(r"\b(?:whether\s+you(?:'re|\s+are)\s+a\s+[^,]{3,40}\s+or\s+a\s+[^,]{3,40}|there\s+is\s+no\s+one-size-fits-all|it\s+depends\s+on\s+your\s+(?:unique\s+)?needs)\b", re.I),
        "FALSE_BALANCE_HEDGE",
        "medium",
        "Hedged non-answer ('no one-size-fits-all' / 'depends on your needs') — state the condition where the recommendation flips.",
    ),
    (
        re.compile(r"\b(?:the\s+(?:cleanest|strongest|most\s+telling)\s+(?:thing|artifact|piece)\s+(?:we\s+found|here)|the\s+other\s+half\s+of\s+the\s+read|what\s+follows\s+is\s+a\s+breakdown)\b", re.I),
        "ARGUMENT_SELF_COMMENTARY",
        "medium",
        "Argument self-commentary describing the piece instead of making the claim — delete the scaffolding.",
    ),
    (
        re.compile(r"\b(?:that(?:'s| is)\s+it\.\s+that(?:'s| is)\s+all\s+you\s+need\b|it(?:'s| is)\s+that\s+simple\.)", re.I),
        "SMUG_SIMPLICITY",
        "low",
        "Smug simplicity tag after code/steps — delete.",
    ),
]

GHOST_QA_RE = re.compile(
    r"(?:^|[.!?]\s+)(?:so\s+)?(?:why\s+does\s+this\s+matter|what\s+does\s+this\s+mean|the\s+(?:catch|result|fix|twist|kicker|problem))\?\s+",
    re.I,
)
DEFERRED_SUBJECT_RE = re.compile(
    r"\b(?:here's\s+the\s+(?:catch|kicker|hard\s+truth|real\s+story):|there's\s+one\s+thing\s+every\s+\w+\s+misses:)",
    re.I,
)
PASSIVE_ACCOUNTABILITY_RE = re.compile(
    r"\b(?:alignment\s+will\s+be\s+prioritized|steps\s+are\s+being\s+taken|measures\s+will\s+be\s+implemented|lessons\s+have\s+been\s+learned|mistakes\s+were\s+made)\b",
    re.I,
)
BOILERPLATE_END_H2_BLOG_RE = re.compile(
    r"^(?:conclusion|in\s+conclusion|final\s+thoughts|summary|key\s+takeaways|wrapping\s+up|to\s+sum\s+up|next\s+steps|further\s+reading)$",
    re.I,
)
BOILERPLATE_END_H2_RECAP_RE = re.compile(
    r"^(?:conclusion|in\s+conclusion|final\s+thoughts|summary|key\s+takeaways|wrapping\s+up|to\s+sum\s+up)$",
    re.I,
)

# Weak lexical tells — NEVER flagged singly; only flagged when >=3 cluster in a 200-word window
WEAK_LEXICAL_TELLS = {
    "delve", "delves", "delving", "underscore", "underscores", "underscoring",
    "showcase", "showcases", "showcasing", "pivotal", "crucial", "intricate",
    "meticulous", "meticulously", "comprehensive", "tapestry", "realm",
    "testament", "vibrant", "boasts", "foster", "fosters", "fostering",
    "navigate", "navigating", "landscape", "leverage", "leveraging", "unlock",
    "unlocking", "streamline", "streamlines", "streamlining", "seamlessly",
    "seamless", "robust", "cutting-edge", "game-changing", "holistic", "synergy",
    "synergies", "synergistic", "transformative", "empower", "empowers",
    "empowering", "elevate", "elevating", "unleash", "unleashing", "cornerstone",
    "paradigm", "operationalize", "operationalizing", "actionable", "impactful",
    "best-in-class", "world-class",
}

# Surface-specific deterministic patterns
SCRIPT_PATTERNS = [
    (
        re.compile(r"\b(?:as\s+(?:mentioned|noted|stated)\s+above|see\s+below|the\s+(?:former|latter)|aforementioned|herein|thereof|respectively)\b", re.I),
        "WRITTEN_FOR_EYE_PHRASE",
        "medium",
        "Written-for-the-eye pointer fails in linear audio — repeat the concrete noun instead.",
    ),
    (
        re.compile(r"\b(?:hey\s+(?:guys|everyone|folks),?\s+welcome(?:\s+back)?|in\s+today's\s+video)\b", re.I),
        "SCRIPT_GREETING_FILLER",
        "medium",
        "Slow greeting preamble triggers 0–30s retention cliffs — confirm the click and open on tension in sentence 1.",
    ),
    (
        re.compile(r"[,”\"]\s+said\s+[A-Z][a-z]+"),
        "SCRIPT_BACK_ATTRIBUTION",
        "low",
        "Print back-attribution ('...,' said X) forces listeners to hold an unanchored quote — lead with the speaker.",
    ),
    (
        re.compile(r"\b(?:smash\s+that\s+subscribe|ring\s+the\s+notification\s+bell|like,\s*comment,?\s+and\s+subscribe|don't\s+forget\s+to\s+like\s+and\s+subscribe)\b", re.I),
        "SCRIPT_STACKED_CTA",
        "low",
        "Premature or stacked subscribe/like/comment beg hurts retention — use one earned end-screen bridge.",
    ),
    (
        re.compile(r"\b(?:thanks\s+for\s+watching|that(?:'s| is)\s+all\s+for\s+today|see\s+you\s+in\s+the\s+next\s+video|follow\s+for\s+more)\b", re.I),
        "SCRIPT_GOODBYE_CLIFF",
        "low",
        "Verbal farewell triggers final-20s retention cliffs — bridge directly into the next problem or end on the payoff.",
    ),
]
SCRIPT_UNROUNDED_NUM_RE = re.compile(r"(?:[$€£]\d[\d,]*\.\d{2}\b|[$€£]?\b\d{1,3}(?:,\d{3})+(?:\.\d+)?\b)")

B2C_AD_PATTERNS = [
    (
        re.compile(
            r"\b(?:(?:cures?|heals?|treats?|eliminates?|prevents?)\s+(?:acne|rosacea|eczema|psoriasis|insomnia|anxiety|depression|inflammation|migraines?|hair\s+loss|diabetes|chronic\s+\w+|wrinkles?|aging)"
            r"|clinically\s+repairs?"
            r"|(?:repairs?|restores?)\s+(?:collagen|(?:the\s+)?skin\s+barrier)"
            r"|reverses?\s+aging"
            r"|boosts?\s+immunity"
            r"|anti[\s-]inflammatory"
            r"|stimulates?\s+(?:cell|collagen)\s+(?:renewal|regeneration)"
            r"|repairs?\s+your\s+sleep\s+cycle"
            r"|cosmeceuticals?)\b",
            re.I,
        ),
        "REG_FDA_DRUG_CLAIM",
        "blocker",
        "FDA cosmetic/supplement drug-trigger phrasing (§ 201(g)(1) / FTC Health CARSE) — anchor in appearance or sensory routine unless backed by human RCTs on exact formula.",
    ),
    (
        re.compile(r"\b(?:results\s+(?:not|may\s+not\s+be)\s+typical|individual\s+results\s+may\s+vary)\b", re.I),
        "REG_ATYPICAL_DISCLAIMER",
        "medium",
        "Weak FTC typicality disclaimer does not cure unsubstantiated atypical results — show generally expected outcomes.",
    ),
]

META_PERSONAL_ATTR_RE = re.compile(
    r"(?:\b(?:are|do)\s+you\s+(?:have|tired\s+of|struggling\s+with|suffering\s+from|buried\s+in|dealing\s+with)"
    r"|\bif\s+you\s+(?:have|suffer\s+from|struggle\s+with)"
    r"|(?:^|[.!?]\s+)(?:tired\s+of|struggling\s+with|suffering\s+from|buried\s+in|dealing\s+with|living\s+with))\s+(?:your\s+)?"
    r"(?:acne|insomnia|anxiety|depression|chronic\s+\w+|debt|bankruptcy|hair\s+loss|weight|belly\s+fat|eczema|psoriasis|rosacea|migraines?|back\s+pain|credit\s+card\s+debt)\b",
    re.I,
)

CLICKBAIT_TEASER_RE = re.compile(
    r"\b(?:you\s+won't\s+believe\s+(?:#\d+|what\s+happens?\s+next)|this\s+one\s+weird\s+trick|doctors\s+hate\s+(?:this|him|her))\b",
    re.I,
)

CRISIS_PATTERNS = [
    (
        re.compile(
            r"\b(?:service\s+anomaly|platform\s+experience|upstream\s+configuration\s+variance|re-?accommodat(?:e|ing|ed)"
            r"|(?:apologize|sorry)\s+for\s+any\s+inconvenience|worked\s+tirelessly\s+around\s+the\s+clock|reinforce\s+staff\s+procedures)\b",
            re.I,
        ),
        "CRISIS_DEFENSIVE_EUPHEMISM",
        "high",
        "Defensive crisis euphemism erodes trust (Lewicki/SCCT) — state the plain operational failure, UTC scope, automatic remedy, and verifiable systemic fix.",
    ),
    (
        re.compile(r"\b(?:isolated\s+incident|minor\s+inconvenience|limited\s+impact|hypothetical\s+(?:risk|exposure))\b", re.I),
        "CRISIS_MINIMIZING_ADJECTIVE",
        "medium",
        "Minimizing adjective carries SEC Item 1.05 / trust-collapse risk — replace with exact verified numerator, denominator, and UTC window.",
    ),
]

EXEC_FUD_RE = re.compile(
    r"\b(?:every\s+day\s+you\s+wait\s+(?:costs?|loses?)|sign\s+(?:by|before)\s+(?:friday|end\s+of\s+(?:week|month|quarter))\s+to\s+lock\s+in|leaves?\s+money\s+on\s+the\s+table)\b",
    re.I,
)
EXEC_ELASTIC_SOW_RE = re.compile(
    r"\b(?:including\s+but\s+not\s+limited\s+to|reasonable\s+efforts?|as[\s-]needed\s+basis)\b",
    re.I,
)
SMALL_N_PCT_RE = re.compile(
    r"\b\d{1,3}(?:\.\d+)?%\s+of\s+(?:our\s+|the\s+)?(?:[2-9]|1[0-9])\s+(?:customers?|users?|respondents?|accounts?|teams?|interviewees?|clients?|tenants?)\b",
    re.I,
)
PR_PITCH_CLICHE_RE = re.compile(
    r"\b(?:loved\s+your\s+recent\s+(?:piece|article|story|post)|hope\s+this\s+(?:email\s+)?finds\s+you\s+well"
    r"|(?:thrilled|excited|delighted)\s+to\s+announce"
    r"|(?:revolutionary|game-changing|world-class|industry-leading|disruptive)\s+(?:platform|solution|ai|launch|announcement))\b",
    re.I,
)

# Technical docs & AGENTS.md code-block / policy checks
CODE_LANGS = {
    "ts", "tsx", "typescript", "js", "jsx", "javascript", "mjs", "cjs",
    "py", "python", "go", "rs", "rust", "java", "rb", "ruby", "cs", "csharp",
    "cpp", "c", "php", "swift", "kt", "kotlin", "bash", "sh", "shell", "zsh", "curl", "console", "html",
}
SHELL_LANGS = {"bash", "sh", "shell", "zsh", "curl", "console"}
DOCS_ELLIPSIS_RE = re.compile(
    r"(?://\s*(?:\.\.\.|…|\bsnip\b|\bomitted\b)|/\*\s*(?:\.\.\.|…)|<!--\s*(?:\.\.\.|…)\s*-->|"
    r"\{/\*\s*(?:\.\.\.|…)\s*\*/\}|#\s*(?:\.\.\.|…)\s*(?:$|init|setup|rest|your|snip|omitted|todo|configure))",
    re.I,
)
DOCS_UNPINNED_LATEST_RE = re.compile(
    r"\b(?:npm\s+(?:install|i)|pnpm\s+add|yarn\s+add|bun\s+add|bunx|npx|uv\s+pip\s+install|pip\s+install|go\s+install|docker\s+pull)\s+[^\n]*?(?:@latest|:latest)\b",
    re.I,
)
DOCS_PARSE_ERR_MSG_RE = re.compile(
    r"(?:\.(?:message|detail)\.(?:includes|indexOf|match|startsWith|endsWith|search|startswith)\("
    r"|\bin\s+str\((?:e|err|exc)\)"
    r"|strings\.Contains\([^,]*\.Error\(\)"
    r"|\.to_string\(\)\.contains\()"
)
DOCS_REL_PARENT_LINK_RE = re.compile(r"\]\(\.\./")
AGENTS_PROHIBITIVE_RE = re.compile(r"^(?:You\s+must\s+not|Never|Do\s+not|Don't)\b", re.I)
AGENTS_POSITIVE_ALT_RE = re.compile(
    r"(?:\b(?:instead|rather\s+than|prefer)\b|[.;—–:]\s*(?:use|prefer|run|write|keep|return|replace|put|store|read|check|verify|always|call|import)\b)",
    re.I,
)

# Copula avoidance: on marketing/copy surfaces flag broadly; on tech/academic surfaces guard literal systems roles
COPULA_AVOIDANCE_BROAD_RE = re.compile(
    r"\b(?:serves\s+as\s+a|stands\s+as\s+a|acts\s+as\s+a|represents\s+a\s+(?:pivotal|crucial|key|fundamental))\b",
    re.I,
)
COPULA_AVOIDANCE_TECH_RE = re.compile(
    r"\b(?:(?:serves|stands|acts)\s+as\s+a\s+(?:cornerstone|testament|beacon|catalyst|pillar|reminder|bridge\s+between)|"
    r"represents\s+a\s+(?:pivotal|crucial|key|fundamental))\b",
    re.I,
)

# Register-specific subsets of WEAK_LEXICAL_TELLS that are legitimate in scholarly or grant prose
GRANT_PROTECTED_WORDS = {"transformative", "comprehensive", "pivotal", "crucial"}
ACADEMIC_PROTECTED_WORDS = {"robust", "comprehensive", "crucial"}

# Valid 3–6 letter ALL-CAPS acronyms & emphasis words (pruned of dead non-[A-Z]{3,6} entries)
COMMON_ACRONYMS = {
    # Web, email, protocols, security, formats & systems
    "API", "URL", "URI", "HTTP", "HTTPS", "SQL", "HTML", "CSS", "JSON", "YAML", "TOML", "XML", "XSLT",
    "CLI", "SDK", "LLM", "SEO", "GEO", "AEO", "CRO", "AWS", "GCP", "VPC", "CPU", "GPU", "RAM", "SSD",
    "DNS", "TLS", "SSL", "SSH", "JWT", "SSO", "SAML", "SCIM", "CSV", "TSV", "PDF", "PNG", "SVG", "GIF",
    "UTC", "GMT", "EST", "PST", "CET", "IST", "MDX", "DOM", "CSR", "SSR", "SSG", "SPA", "CDN", "WAF",
    "RFC", "ADR", "PRD", "FAQ", "CTA", "CTV", "PLG", "ROI", "KPI", "SLA", "SLO", "CRM", "ERP", "GSC",
    "CTR", "TCO", "SOC", "HIPAA", "BAA", "FTC", "HHS", "OCR", "WCAG", "AICPA", "MIT", "GPL", "USA",
    "CTO", "CEO", "CFO", "COO", "CMO", "CPO", "CISO", "PMM", "SME", "ICP", "TOC", "TCP", "UDP", "FTP",
    "SFTP", "REST", "GRPC", "ORM", "NPM", "JSX", "TSX", "AST", "IDE", "EOF", "UTF", "BOM", "ANSI",
    "ASCII", "POSIX", "REGEX", "WASM", "LLVM", "JIT", "AOT", "LSP", "ESM", "CJS", "MJS", "UUID", "ULID",
    "HMAC", "SHA", "CORS", "CSRF", "XSS", "CSP", "HSTS", "SNI", "MTLS", "OIDC", "PKCE", "RBAC", "RLS",
    "CIDR", "TTL", "PTR", "CNAME", "DMZ", "NAT", "VPN", "EBPF", "NVME", "OOM", "CRLF", "ACID", "CRUD",
    "MVCC", "OLTP", "OLAP", "ETL", "CDC", "SSE", "WSS", "PWA", "AMP", "RGB", "HDR", "WEBM", "HLS",
    "SES", "SQS", "SNS", "RDS", "IAM", "KMS", "EKS", "WAL", "CMS", "BCD", "DITA", "VLM", "MCP", "RAG",
    # Email / a11y / publishing standards (real-world blogs)
    "MJML", "MSO", "VML", "RSS", "RTL", "LTR", "NVDA", "JAWS", "ARIA", "SMTP", "IMAP", "DKIM", "SPF",
    "DMARC", "MIME", "BIMI", "ESP", "ISP", "DNSSEC", "UTF",
    # Business, finance, legal, research, venues
    "NSF", "NIH", "IEEE", "APA", "DOI", "ISBN", "POV", "TIL", "AIO", "TOFU", "BOFU", "MOFU", "JTBD",
    "ACV", "ARR", "MRR", "MQL", "CVV", "CID", "ZIP", "SAP", "HMRC", "RLHF", "TOEFL", "AAA", "SRE",
    "SERP", "CFR", "APV", "AVD", "UGC", "PDP", "RSA", "ROAS", "CPA", "CPM", "CPC", "CPI", "LTV", "VOC",
    "FDA", "NAD", "MOCRA", "APR", "SCCT", "SCQA", "MECE", "BLUF", "RAPID", "DACI", "DARE", "DRI", "SOW",
    "MSA", "DPA", "RFP", "RFI", "FOMU", "FUD", "GAAP", "LOI", "EBIT", "NPV", "EBITDA", "SEC", "DOJ",
    "FRCP", "FRE", "PSLRA", "CETU", "NDA", "PII", "ABA", "TTFHW", "WPM", "SVO", "RCT", "OKR", "TAM",
    "NPS", "CSAT", "TTY", "RPS", "ETC", "USD", "EUR", "GBP", "INR", "RBI", "SEBI", "FCA", "IRDAI",
    "NRR", "GRR", "CAC", "BYOAI", "NDJSON", "EOL", "OAI", "TTFT", "CVR", "ETA", "DPO", "NLP", "EDI",
    "SVP", "SWE", "YOY", "MOM", "QOQ", "APAC", "EMEA", "LATAM", "TED", "NPR", "BBC", "WSJ", "NYT",
    "HBR", "PNAS", "CHI", "ACL", "ICSE", "NAACL", "EMNLP", "COLM", "JCR", "JPSP", "AMJ", "ACM", "IBM",
    "BCG", "PMI", "MDN", "IETF", "ISO", "GDPR", "CCPA", "OWASP", "CVE", "SBOM", "SLSA", "YKK", "WTP",
    "GPT",
    # Common uppercase HTTP/SQL/log/skill/status tokens
    "PASS", "FAIL", "READY", "TODO", "TBD", "FIXME", "NEED", "GAP", "MODE", "TARGET", "CLAIM", "AREA",
    "FIX", "VERIFY", "CODE", "MEETS", "SHOWN", "SCRIPT", "DRIFT", "SOURCE", "STALE", "DRAFT", "REVIEW",
    "EDIT", "GET", "PUT", "POST", "HEAD", "PATCH", "DELETE", "SELECT", "WHERE", "NULL", "ERROR",
    "FATAL", "DEBUG", "TRACE", "WARN", "INFO", "TIP", "PRO", "APP", "DEV", "OPS", "KEY", "LOG", "ADD",
    "USE", "END", "TOP", "NOW", "README", "SKILL", "AGENTS", "CLAUDE", "VOICE", "STYLE",
    # Common ALL-CAPS English emphasis words
    "YES", "NOT", "AND", "THE", "FOR", "ALL", "ANY", "NEW", "OLD", "ONE", "TWO", "MAX", "MIN", "AVG",
    "RAW", "DRY", "RUN", "SET", "JOB", "NEVER", "ONLY", "ONCE", "FIRST", "BEFORE", "AFTER", "ALWAYS",
    "MUST", "STOP", "NOTE", "READ", "KEEP", "NONE", "ZERO", "BOTH", "EACH", "HERE", "THIS", "THAT",
    "WITH", "FROM", "INTO", "OVER", "LAST", "NEXT", "REAL", "TRUE", "FALSE", "OPEN", "FREE", "FULL",
    "FAST", "GOOD", "BEST", "HIGH", "LOW", "MORE", "LESS", "MOST", "SOME", "ELSE", "WHEN", "WHAT",
    "WHY", "HOW", "WHO", "WHERE", "JUST", "EVEN", "ALSO", "VERY", "MUCH", "WELL", "DONE", "WAIT",
    "LEFT", "RIGHT", "BACK", "DOWN", "ONTO", "UPON",
}

INTERNAL_ANCHOR_RE = re.compile(r"\[[^\]]+\]\(#([A-Za-z0-9_-]+)\)")
ACRONYM_RE = re.compile(r"\b([A-Z]{3,6})\b(?!\.(?:md|mdx|txt|py|ts|js|json|yaml|yml|toml|sh)\b)")

# Hedge / scope / absolute tokens for edit fidelity checks
HEDGE_WORDS = {
    "approximately", "roughly", "nearly", "almost", "most",
    "many", "some", "several", "often", "typically", "usually", "generally",
    "sometimes", "rarely", "partially", "largely", "mainly", "primarily",
    "may", "might", "could", "suggests", "suggest", "indicates",
    "indicate", "appears", "appear", "tends", "tend", "likely", "unlikely",
    "possibly", "potentially", "up to", "at least", "at most", "caveat",
    "estimated", "directional", "observational", "self-reported",
}
QUANT_APPROX_HEDGE_RE = re.compile(
    r"\b(about|around)\s+(?:[$€£]\s?\d|\d|(?:one|two|three|four|five|six|seven|eight|nine|ten|half|a\s+(?:dozen|hundred|thousand|million|billion))\b)"
)

ABSOLUTE_WORDS = {
    "always", "never", "every", "all", "none", "nobody", "everyone",
    "proves", "proven", "guarantees", "guaranteed", "eliminates",
    "impossible", "undeniably", "completely", "100%",
}
# Structural numeric phrases where 'all'/'every'/'none' are not scope-widening absolutes
STRUCTURAL_QUANT_ABS_RE = re.compile(r"\b(?:all|every)\s+\d+\b|\bnone\s+of\s+the\s+\d+\b", re.I)

SURFACE_BUDGETS: dict[str, dict[str, Any]] = {
    "hero": {"h1_max_words": 12, "subhead_max_words": 30, "em_dash_max": 1},
    "copy": {"max_para_words": 90, "em_dash_per_1k": 8.0},
    "script": {"max_sentence_words": 22, "em_dash_per_1k": 10.0},
    "b2c": {"max_para_words": 80, "em_dash_per_1k": 8.0},
    "ad": {"max_para_words": 60, "em_dash_max": 2},
    "exec": {"max_para_words": 110, "em_dash_per_1k": 8.0},
    "crisis": {"max_para_words": 95, "em_dash_max": 2},
    "pr": {"max_para_words": 85, "em_dash_max": 3},
    "blog": {"max_para_words": 110, "em_dash_per_1k": 10.0, "code_max_lines": 30, "code_max_cols": 88},
    "docs": {"max_para_words": 100, "em_dash_per_1k": 8.0, "code_max_lines": 25, "code_max_cols": 80},
    "ux": {"max_sentence_words": 20, "em_dash_max": 0},
    "email": {"max_para_words": 65, "em_dash_max": 2},
    "social": {"max_para_words": 45, "em_dash_max": 2},
    "academic": {"max_para_words": 220, "em_dash_per_1k": 6.0},
    "grant": {"max_para_words": 200, "em_dash_per_1k": 6.0},
    "fiction": {"max_para_words": 250, "em_dash_per_1k": 15.0},
    "general": {"max_para_words": 120, "em_dash_per_1k": 10.0},
}


# ---------------------------------------------------------------------------
# Normalization, Markdown/MDX parsing & masking helpers
# ---------------------------------------------------------------------------

def _norm_quotes(text: str) -> str:
    """Normalize typographic single/double quotes for ASCII-pattern matching."""
    return text.replace("\u2018", "'").replace("\u2019", "'")


def _match_fence(raw: str, *, in_fence: bool, fence_char: str = "", fence_len: int = 0) -> tuple[str, str] | None:
    """Match a CommonMark §4.5 fenced code opener/closer (rejecting backtick openers with backticks in info)."""
    m = re.match(r"^\s*(`{3,}|~{3,})(.*)$", raw)
    if not m:
        return None
    marker, info = m.group(1), m.group(2).strip()
    if not in_fence:
        if marker[0] == "`" and "`" in info:
            return None
        return marker, info
    if marker[0] == fence_char and len(marker) >= fence_len and not info:
        return marker, ""
    return None


def _strip_comments_outside_code(lines: list[str], fm_end: int) -> list[str]:
    """Strip HTML (`<!-- ... -->`) and JSX (`{/* ... */}`) comments outside frontmatter, fences, and inline code."""
    out: list[str] = []
    in_fence = False
    fence_char = ""
    fence_len = 0
    in_html = False
    in_jsx = False

    for idx0, raw in enumerate(lines):
        if fm_end >= 0 and idx0 <= fm_end:
            out.append(raw)
            continue

        fm = _match_fence(raw, in_fence=in_fence, fence_char=fence_char, fence_len=fence_len)
        if fm is not None and not in_html and not in_jsx:
            marker, info = fm
            if not in_fence:
                in_fence, fence_char, fence_len = True, marker[0], len(marker)
            else:
                in_fence = False
            out.append(raw)
            continue

        if in_fence:
            out.append(raw)
            continue

        # Protect inline code spans before stripping comments on this line
        code_placeholders: list[str] = []

        def _stash(m: re.Match[str]) -> str:
            code_placeholders.append(m.group(0))
            return f"\x00CODE{len(code_placeholders) - 1}\x00"

        work = raw if (in_html or in_jsx) else INLINE_CODE_RE.sub(_stash, raw)
        res_chars: list[str] = []
        i = 0
        n = len(work)
        while i < n:
            if in_html:
                end_pos = work.find("-->", i)
                if end_pos == -1:
                    res_chars.append(" " * (n - i))
                    break
                res_chars.append(" " * (end_pos + 3 - i))
                i = end_pos + 3
                in_html = False
            elif in_jsx:
                end_pos = work.find("*/}", i)
                if end_pos == -1:
                    res_chars.append(" " * (n - i))
                    break
                res_chars.append(" " * (end_pos + 3 - i))
                i = end_pos + 3
                in_jsx = False
            elif work.startswith("<!--", i):
                in_html = True
                res_chars.append("    ")
                i += 4
            elif work.startswith("{/*", i):
                in_jsx = True
                res_chars.append("   ")
                i += 3
            else:
                res_chars.append(work[i])
                i += 1

        cleaned_line = "".join(res_chars)
        for ci, orig_span in enumerate(code_placeholders):
            cleaned_line = cleaned_line.replace(f"\x00CODE{ci}\x00", orig_span)
        out.append(cleaned_line)

    return out


def _mask_inline_code(line: str, repl: str = " ") -> str:
    return INLINE_CODE_RE.sub(repl, line)


def _strip_jsx_tags(line: str, closed_tags: set[str]) -> str:
    """Strip HTML/JSX tags from prose while preserving standalone uppercase <TOKEN> placeholders."""
    def _repl(m: re.Match[str]) -> str:
        raw = m.group(0)
        # Keep standalone uppercase <TOKEN> placeholders that have no closing </TOKEN> tag in the doc
        m_ph = ANGLE_PLACEHOLDER_RE.fullmatch(raw)
        if m_ph and m_ph.group(1) not in closed_tags:
            return raw
        return " "

    return JSX_HTML_TAG_RE.sub(_repl, line)


def _strip_link_urls(text: str) -> str:
    return MD_LINK_DEST_RE.sub(r"\1", text)


def _github_slug(heading_text: str) -> str:
    """Generate GitHub-flavored Markdown heading anchor slug (preserving consecutive hyphens)."""
    cleaned = re.sub(r"\[([^\]]+)\]\([^)]+\)", r"\1", heading_text)
    cleaned = re.sub(r"[`*_~]", "", cleaned).strip().lower()
    cleaned = re.sub(r"[^\w\s-]", "", cleaned)
    return cleaned.replace(" ", "-")


def _frontmatter_end_index(lines: list[str]) -> int:
    """Return 0-based closing line index of valid YAML/TOML frontmatter (allowing `#` comments), or -1 if none."""
    if len(lines) < 3:
        return -1
    first = lines[0].strip()
    if first == "---":
        for i in range(1, len(lines)):
            s = lines[i].strip()
            if s in ("---", "..."):
                body = lines[1:i]
                has_key = False
                valid_yaml = True
                for b in body:
                    bs = b.strip()
                    if not bs or bs.startswith("#"):
                        continue
                    if re.match(r"^[A-Za-z0-9_.-]+\s*:", b):
                        has_key = True
                    elif b.startswith((" ", "\t", "- ")):
                        continue
                    else:
                        valid_yaml = False
                        break
                return i if (has_key and valid_yaml) else -1
        return -1
    if first == "+++":
        for i in range(1, len(lines)):
            if lines[i].strip() == "+++":
                body = lines[1:i]
                has_key = any(re.match(r"^[A-Za-z0-9_.-]+\s*=", b) for b in body)
                return i if has_key else -1
        return -1
    return -1


def _mask_markdown(text: str) -> dict[str, Any]:
    """Split Markdown/MDX into masked prose lines, bullets, tables, headings, and code blocks."""
    raw_lines = text.splitlines()
    fm_end = _frontmatter_end_index(raw_lines)
    comment_stripped_lines = _strip_comments_outside_code(raw_lines, fm_end)

    # First pass outside fences: collect closing tag names (</FAQ>, </Callout>) for JSX disambiguation
    closed_tags: set[str] = set()
    in_f = False
    f_ch = ""
    f_len = 0
    for idx0, raw in enumerate(comment_stripped_lines):
        if fm_end >= 0 and idx0 <= fm_end:
            continue
        mf = _match_fence(raw, in_fence=in_f, fence_char=f_ch, fence_len=f_len)
        if mf is not None:
            mk, _info = mf
            if not in_f:
                in_f, f_ch, f_len = True, mk[0], len(mk)
            else:
                in_f = False
            continue
        if not in_f:
            for cm in CLOSING_TAG_RE.finditer(_mask_inline_code(raw)):
                closed_tags.add(cm.group(1))

    in_fence = False
    fence_char = ""
    fence_len = 0
    fence_start = 0
    fence_lang = ""
    fence_lines: list[str] = []
    unclosed_fence_line: int | None = None

    prose_lines: list[tuple[int, str]] = []  # (1-based line_no, masked non-table prose line)
    prose_sent_lines: list[tuple[int, str]] = []  # Same, with inline code replaced by `CODE` for sentence splitting
    table_lines: list[tuple[int, str]] = []
    headings: list[tuple[int, int, str]] = []  # (line_no, level, raw heading text)
    code_blocks: list[dict[str, Any]] = []
    bullet_items: list[dict[str, Any]] = []  # {start_line, end_line, text, line_spans, raw_first}
    inline_code_tokens: set[str] = set()
    media_count = 0
    table_count = 0
    in_table = False
    cur_bullet: dict[str, Any] | None = None

    def flush_bullet() -> None:
        nonlocal cur_bullet
        if cur_bullet is not None:
            bullet_items.append(cur_bullet)
            cur_bullet = None

    for idx0, raw in enumerate(comment_stripped_lines):
        ln = idx0 + 1
        stripped = raw.strip()

        if fm_end >= 0 and idx0 <= fm_end:
            continue

        # Fenced code blocks (``` or ~~~), respecting CommonMark §4.5
        mf = _match_fence(raw, in_fence=in_fence, fence_char=fence_char, fence_len=fence_len)
        if mf is not None:
            flush_bullet()
            in_table = False
            marker, info = mf
            if not in_fence:
                in_fence = True
                fence_char = marker[0]
                fence_len = len(marker)
                fence_start = ln
                fence_lang = info.split()[0] if info else ""
                fence_lines = []
            else:
                max_col = max((len(l) for l in fence_lines), default=0)
                code_blocks.append({
                    "start_line": fence_start,
                    "end_line": ln,
                    "lang": fence_lang,
                    "line_count": len(fence_lines),
                    "max_col": max_col,
                    "lines": list(fence_lines),
                })
                in_fence = False
            continue

        if in_fence:
            fence_lines.append(raw_lines[idx0])
            continue

        # Track media/images/diagrams even before tag stripping
        if MD_IMAGE_RE.search(raw):
            media_count += 1

        # Skip blockquotes (quoted source text must not trigger author prose flags)
        if stripped.startswith(">"):
            flush_bullet()
            in_table = False
            continue

        # Skip MDX import/export statements & Markdown link reference definitions
        if MDX_IMPORT_EXPORT_RE.match(raw) or MD_REF_DEF_RE.match(raw):
            flush_bullet()
            in_table = False
            continue

        # Collect distinct backticked inline-code tokens for technical-anchor credit
        for m_ic in INLINE_CODE_RE.finditer(raw):
            tok = m_ic.group(2).strip()
            if tok:
                inline_code_tokens.add(tok)

        # Separate Markdown tables from prose lines
        if stripped.startswith("|") and stripped.count("|") >= 2:
            flush_bullet()
            if not in_table:
                table_count += 1
                in_table = True
            # Skip separator rows like | --- | :---: |
            if not re.match(r"^\|[\s:|-]+\|$", stripped):
                cleaned_tbl = _strip_jsx_tags(_mask_inline_code(raw), closed_tags)
                table_lines.append((ln, cleaned_tbl))
            continue
        in_table = False

        # Track headings (mask inline code + JSX tags)
        m_h = re.match(r"^(#{1,6})\s+(.+?)\s*#*$", stripped)
        if m_h:
            flush_bullet()
            raw_h = m_h.group(2).strip()
            headings.append((ln, len(m_h.group(1)), raw_h))
            masked_h = _strip_jsx_tags(_mask_inline_code(raw_h), closed_tags)
            prose_lines.append((ln, masked_h))
            prose_sent_lines.append((ln, _strip_jsx_tags(_mask_inline_code(raw_h, "CODE"), closed_tags)))
            continue

        # Track bullet items including indented wrapped continuation lines
        m_b = re.match(r"^\s*(?:[-*+]|\d+\.)\s+(.+)$", raw)
        if m_b:
            flush_bullet()
            b_body = m_b.group(1)
            masked_b = _strip_jsx_tags(_mask_inline_code(b_body), closed_tags)
            masked_b_sent = _strip_jsx_tags(_mask_inline_code(b_body, "CODE"), closed_tags)
            cur_bullet = {
                "start_line": ln,
                "end_line": ln,
                "raw_first": b_body,
                "text": masked_b.strip(),
                "sent_text": masked_b_sent.strip(),
                "line_spans": [(0, len(masked_b.strip()), ln)],
            }
            prose_lines.append((ln, masked_b))
            prose_sent_lines.append((ln, masked_b_sent))
            continue

        if cur_bullet is not None:
            if stripped and (raw.startswith("  ") or raw.startswith("\t")):
                masked_cont = _strip_jsx_tags(_mask_inline_code(stripped), closed_tags).strip()
                masked_cont_sent = _strip_jsx_tags(_mask_inline_code(stripped, "CODE"), closed_tags).strip()
                if masked_cont:
                    start_off = len(cur_bullet["text"]) + 1
                    cur_bullet["text"] += " " + masked_cont
                    cur_bullet["sent_text"] += " " + masked_cont_sent
                    cur_bullet["line_spans"].append((start_off, len(cur_bullet["text"]), ln))
                    cur_bullet["end_line"] = ln
                prose_lines.append((ln, masked_cont))
                prose_sent_lines.append((ln, masked_cont_sent))
                continue
            flush_bullet()

        masked_line = _strip_jsx_tags(_mask_inline_code(raw), closed_tags)
        masked_sent_line = _strip_jsx_tags(_mask_inline_code(raw, "CODE"), closed_tags)
        prose_lines.append((ln, masked_line))
        prose_sent_lines.append((ln, masked_sent_line))

    flush_bullet()
    if in_fence:
        unclosed_fence_line = fence_start

    return {
        "raw_lines": raw_lines,
        "prose_lines": prose_lines,
        "prose_sent_lines": prose_sent_lines,
        "table_lines": table_lines,
        "headings": headings,
        "code_blocks": code_blocks,
        "bullet_items": bullet_items,
        "inline_code_tokens": inline_code_tokens,
        "media_count": media_count,
        "table_count": table_count,
        "closed_tags": closed_tags,
        "unclosed_fence_line": unclosed_fence_line,
        "fm_end": fm_end,
    }


def _line_for_offset(offset: int, line_spans: list[tuple[int, int, int]]) -> int:
    for start, end, ln in line_spans:
        if start <= offset <= end:
            return ln
    return line_spans[-1][2] if line_spans else 1


def _split_sentences(text: str) -> list[str]:
    """Sentence splitter resistant to abbreviations, decimals, dates, and closing quotes."""
    protected = re.sub(
        r"\b(e\.g|i\.e|vs|Dr|Mr|Ms|Mrs|Prof|Fig|Eq|St|Jr|Sr|No|Vol|Ch|Inc|Ltd|Corp|Sec|Jan|Feb|Mar|Apr|Aug|Sept|Oct|Nov|Dec|etc|al|p|pp)\.",
        r"\1<DOT>",
        text,
    )
    protected = re.sub(r"\b([A-Z])\.([A-Z])\.", r"\1<DOT>\2<DOT>", protected)  # U.S., U.K.
    protected = re.sub(r"(\d)\.(\d)", r"\1<DOT>\2", protected)
    parts = re.split(r"(?:(?<=[.!?])|(?<=[.!?][\"'”’\)\]]))\s+(?=[A-Z0-9\"'“\(\[])", protected.strip())
    out: list[str] = []
    for p in parts:
        cleaned = p.replace("<DOT>", ".").strip()
        toks = re.findall(r"[A-Za-z0-9]+", cleaned)
        if len(toks) >= 2:
            out.append(cleaned)
        elif len(toks) == 1 and toks[0].isalpha() and cleaned.endswith((".", "!", "?")):
            out.append(cleaned)
    return out


def _is_unrounded_spoken_number(token: str) -> bool:
    """Return True if a numeric token has >=3 significant digits (not cleanly rounded like $10,000, $0.05, or 1,000,000)."""
    digits = re.sub(r"\D", "", token)
    return len(digits.strip("0")) >= 3


def _join_shell_commands(lines: list[str]) -> list[tuple[int, str]]:
    """Join backslash-continued shell lines into logical commands with 1-based offset line numbers."""
    cmds: list[tuple[int, str]] = []
    cur_start = 0
    buf: list[str] = []
    for offset, raw in enumerate(lines, start=1):
        s = raw.rstrip()
        if not buf:
            if not s.strip() or s.lstrip().startswith("#"):
                continue
            cur_start = offset
            # Strip interactive shell prompt prefix (`$ ` or `> `) on command start
            s = re.sub(r"^\s*\$\s+", "", s)
        if s.endswith("\\"):
            buf.append(s[:-1].strip())
        else:
            buf.append(s.strip())
            cmds.append((cur_start, " ".join(buf)))
            buf = []
    if buf:
        cmds.append((cur_start, " ".join(buf)))
    return cmds


def _word_tokens(text: str) -> list[str]:
    return re.findall(r"[A-Za-z0-9]+(?:['’-][A-Za-z0-9]+)*", text)


# ---------------------------------------------------------------------------
# Forensic scanner
# ---------------------------------------------------------------------------

def scan_text(text: str, *, source: str = "<stdin>", surface: str = "general", locale: str = "en") -> dict[str, Any]:
    """Scan a single Markdown/MDX/text document for mechanical prose, structural, legal, and rhythm receipts."""
    surface_key = surface if surface in SURFACE_BUDGETS else "general"
    budget = SURFACE_BUDGETS[surface_key]
    parsed = _mask_markdown(text)
    raw_lines = parsed["raw_lines"]
    prose_lines = parsed["prose_lines"]
    prose_sent_lines = parsed["prose_sent_lines"]
    table_lines = parsed["table_lines"]
    headings = parsed["headings"]
    heading_line_nos = {ln for ln, _, _ in headings}
    code_blocks = parsed["code_blocks"]
    bullet_items = parsed["bullet_items"]
    bullet_line_nos: set[int] = set()
    for bi in bullet_items:
        for ln_b in range(bi["start_line"], bi["end_line"] + 1):
            bullet_line_nos.add(ln_b)
    closed_tags: set[str] = parsed["closed_tags"]

    issues: list[dict[str, Any]] = []
    seen_code_lines: set[tuple[str, int]] = set()

    def add(severity: str, code: str, line: int, message: str, snippet: str = "") -> None:
        if (code, line) in seen_code_lines:
            return
        seen_code_lines.add((code, line))
        item: dict[str, Any] = {
            "severity": severity,
            "code": code,
            "file": source,
            "line": line,
            "message": message,
        }
        if snippet:
            item["snippet"] = snippet[:160]
        issues.append(item)

    if parsed["unclosed_fence_line"] is not None:
        add(
            "low",
            "UNCLOSED_CODE_FENCE",
            parsed["unclosed_fence_line"],
            "Fenced code block has no closing fence before EOF — trailing content was skipped as code.",
        )

    # 1. Invisible Unicode & fake Unicode bold (scan raw lines excluding code fences)
    code_line_ranges = [(cb["start_line"], cb["end_line"]) for cb in code_blocks]

    def in_code(ln: int) -> bool:
        return any(s <= ln <= e for s, e in code_line_ranges)

    for ln, raw in enumerate(raw_lines, start=1):
        if in_code(ln):
            continue
        for ch, cname in INVISIBLE_CHARS.items():
            if ch in raw:
                add("high", "INVISIBLE_UNICODE", ln, f"Contains invisible character {cname}.", raw.strip())
        if UNICODE_FAKE_BOLD_RE.search(raw):
            add("high", "UNICODE_FAKE_BOLD", ln, "Unicode mathematical bold/italic breaks screen readers; use plain Markdown.", raw.strip())

    # 2. Code block hygiene (lang tag, line/col budgets, and empirical docs checks)
    for cb in code_blocks:
        lang_l = cb["lang"].lower()
        if not lang_l and surface_key in ("docs", "blog"):
            add("low", "CODE_NO_LANG", cb["start_line"], "Fenced code block is missing a language tag.")
        if "code_max_lines" in budget and cb["line_count"] > budget["code_max_lines"]:
            add(
                "low",
                "CODE_LONG_SNIPPET",
                cb["start_line"],
                f"Code snippet is {cb['line_count']} lines (budget <= {budget['code_max_lines']}); trim or fold boilerplate.",
            )
        if "code_max_cols" in budget and cb["max_col"] > budget["code_max_cols"]:
            add(
                "low",
                "CODE_WIDE_LINES",
                cb["start_line"],
                f"Code snippet reaches {cb['max_col']} columns (budget <= {budget['code_max_cols']}).",
            )
        if surface_key == "docs" and lang_l in CODE_LANGS:
            cb_lines = cb.get("lines", [])
            for offset, c_line in enumerate(cb_lines, start=1):
                if DOCS_ELLIPSIS_RE.search(c_line):
                    add(
                        "high",
                        "DOCS_ELLIPSIS_CODE",
                        cb["start_line"] + offset,
                        "Code snippet uses ellipsis placeholder (`// ...`) — inline runnable code or fold boilerplate (Sohan/Meng).",
                        c_line.strip(),
                    )
                if DOCS_PARSE_ERR_MSG_RE.search(c_line):
                    add(
                        "medium",
                        "DOCS_PARSE_ERROR_MESSAGE",
                        cb["start_line"] + offset,
                        "Example parses human error message/detail text — branch on machine-readable `code`/`type` instead (RFC 9457).",
                        c_line.strip(),
                    )
                if lang_l in SHELL_LANGS and DOCS_UNPINNED_LATEST_RE.search(c_line):
                    add(
                        "low",
                        "DOCS_UNPINNED_LATEST",
                        cb["start_line"] + offset,
                        "Unpinned `@latest`/`:latest` install command invites version drift — pin an exact semver/tag.",
                        c_line.strip(),
                    )
            if lang_l in SHELL_LANGS:
                for cmd_offset, cmd in _join_shell_commands(cb_lines):
                    for seg in re.split(r"\s*(?:&&|\|\||;|\|)\s*", cmd):
                        seg_s = seg.strip()
                        if not re.match(r"^curl\b", seg_s):
                            continue
                        has_mutating = bool(
                            re.search(r"(?:-X|--request)\s*(?:POST|PUT|PATCH)\b", seg_s, re.I)
                            or (
                                re.search(r"(?:^|\s)(?:-d|--data|--data-raw|--data-binary)\b", seg_s)
                                and not re.search(r"(?:^|\s)(?:-G|--get)\b", seg_s)
                            )
                        )
                        if has_mutating and not re.search(r"Content-Type\s*:|(?:^|\s)--json\b", seg_s, re.I):
                            add(
                                "high",
                                "DOCS_CURL_NO_CONTENT_TYPE",
                                cb["start_line"] + cmd_offset,
                                "Mutating `curl` example omits `Content-Type` header (Sohan et al.: 14/15 devs omitted it without an example).",
                                seg_s,
                            )

    # 3. Reconstruct contiguous paragraphs (so 80-col wraps never bypass phrase/compliance checks)
    sent_line_map = dict(prose_sent_lines)
    paragraphs: list[dict[str, Any]] = []  # {start_line, end_line, text, sent_text, line_spans}
    cur_start = 0
    cur_end = 0
    cur_parts: list[str] = []
    cur_sent_parts: list[str] = []
    cur_spans: list[tuple[int, int, int]] = []
    cur_len = 0
    prev_ln = -10

    def flush_para() -> None:
        nonlocal cur_parts, cur_sent_parts, cur_spans, cur_len
        if cur_parts:
            paragraphs.append({
                "start_line": cur_start,
                "end_line": cur_end,
                "text": " ".join(cur_parts),
                "sent_text": " ".join(cur_sent_parts),
                "line_spans": list(cur_spans),
            })
            cur_parts = []
            cur_sent_parts = []
            cur_spans = []
            cur_len = 0

    for ln, line in prose_lines:
        s = line.strip()
        if not s or ln in heading_line_nos or ln in bullet_line_nos:
            flush_para()
            continue
        if not cur_parts or ln - prev_ln > 1:
            flush_para()
            cur_start = ln
        if cur_parts:
            cur_len += 1  # joining space
        cur_spans.append((cur_len, cur_len + len(s), ln))
        cur_len += len(s)
        cur_parts.append(s)
        cur_sent_parts.append(sent_line_map.get(ln, s).strip())
        cur_end = ln
        prev_ln = ln
    flush_para()

    # Build unified scan blocks: paragraphs + bullet items + headings + table rows
    scan_units: list[tuple[str, str, list[tuple[int, int, int]]]] = []
    for p in paragraphs:
        scan_units.append(("para", p["text"], p["line_spans"]))
    for bi in bullet_items:
        scan_units.append(("bullet", bi["text"], bi["line_spans"]))
    for h_ln, _lvl, h_txt in headings:
        h_masked = _strip_jsx_tags(_mask_inline_code(h_txt), closed_tags).strip()
        if h_masked:
            scan_units.append(("heading", h_masked, [(0, len(h_masked), h_ln)]))
    for t_ln, t_txt in table_lines:
        ts = t_txt.strip()
        if ts:
            scan_units.append(("table", ts, [(0, len(ts), t_ln)]))

    # 4. Unit-level scans (wrap-safe + curly-apostrophe-normalized)
    copula_re = COPULA_AVOIDANCE_TECH_RE if surface_key in ("docs", "blog", "academic", "grant") else COPULA_AVOIDANCE_BROAD_RE
    for kind, raw_unit, spans in scan_units:
        norm_unit = _norm_quotes(raw_unit)

        for pat, desc in CHAT_RESIDUE_PATTERNS:
            for m in pat.finditer(norm_unit):
                add("blocker", "LLM_RESIDUE", _line_for_offset(m.start(), spans), desc, m.group(0))

        for m_unres in UNRESOLVED_BRACKET_RE.finditer(norm_unit):
            add(
                "high",
                "UNRESOLVED_MARKER",
                _line_for_offset(m_unres.start(), spans),
                f"Unresolved placeholder/gap marker `{m_unres.group(0)}` — resolve before publishing.",
                m_unres.group(0),
            )
        for m_ang in ANGLE_PLACEHOLDER_RE.finditer(norm_unit):
            if m_ang.group(1) not in closed_tags:
                add(
                    "high",
                    "UNRESOLVED_MARKER",
                    _line_for_offset(m_ang.start(), spans),
                    f"Unresolved placeholder/gap marker `{m_ang.group(0)}` — resolve before publishing.",
                    m_ang.group(0),
                )

        if surface_key != "fiction":
            for pat, code, sev, msg in COMPLIANCE_LEGAL_PATTERNS:
                for m in pat.finditer(norm_unit):
                    add(sev, code, _line_for_offset(m.start(), spans), msg, m.group(0))

            if kind != "table":
                for m_weasel in WEASEL_ATTRIBUTION_RE.finditer(norm_unit):
                    add(
                        "medium",
                        "WEASEL_ATTRIBUTION",
                        _line_for_offset(m_weasel.start(), spans),
                        f"Unattributed claim `{m_weasel.group(0)}` — name the source/study/sample or delete.",
                        m_weasel.group(0),
                    )

        for m_link in GENERIC_LINK_RE.finditer(norm_unit):
            add(
                "medium",
                "GENERIC_LINK_ANCHOR",
                _line_for_offset(m_link.start(), spans),
                f"Non-descriptive link anchor `{m_link.group(0)}` fails WCAG 2.2 SC 2.4.4/2.4.9; name the destination.",
                m_link.group(0),
            )

        if kind == "table":
            continue

        if surface_key in ("docs", "ux", "copy", "blog", "email", "general"):
            for pat, code, sev, msg in INCLUSIVE_DIFFICULTY_PATTERNS:
                for m in pat.finditer(norm_unit):
                    add(sev, code, _line_for_offset(m.start(), spans), msg, m.group(0))

        # Surface-specific deterministic checks
        if surface_key == "script":
            for pat, code, sev, msg in SCRIPT_PATTERNS:
                for m in pat.finditer(norm_unit):
                    add(sev, code, _line_for_offset(m.start(), spans), msg, m.group(0))
            for m_unr in SCRIPT_UNROUNDED_NUM_RE.finditer(norm_unit):
                if _is_unrounded_spoken_number(m_unr.group(0)):
                    add(
                        "low",
                        "SCRIPT_UNROUNDED_NUMBER",
                        _line_for_offset(m_unr.start(), spans),
                        f"Exact large/decimal figure `{m_unr.group(0)}` taxes echoic memory aloud — round verbally unless exact digits carry the punchline.",
                        m_unr.group(0),
                    )
                    break

        if surface_key in ("b2c", "ad"):
            for pat, code, sev, msg in B2C_AD_PATTERNS:
                for m in pat.finditer(norm_unit):
                    add(sev, code, _line_for_offset(m.start(), spans), msg, m.group(0))
        if surface_key == "ad":
            for m_pa in META_PERSONAL_ATTR_RE.finditer(norm_unit):
                add(
                    "high",
                    "REG_META_PERSONAL_ATTR",
                    _line_for_offset(m_pa.start(), spans),
                    f"Asserts viewer medical/financial condition (`{m_pa.group(0)}`) — violates Meta Personal Attributes policy; pivot to first-person narrative or routine.",
                    m_pa.group(0),
                )
        if surface_key in ("b2c", "ad", "social", "blog"):
            for m_cb in CLICKBAIT_TEASER_RE.finditer(norm_unit):
                add(
                    "medium",
                    "CLICKBAIT_VAGUE_TEASER",
                    _line_for_offset(m_cb.start(), spans),
                    f"Vague clickbait formatting (`{m_cb.group(0)}`) hurts credibility most on accurate content — use a bounded, specific curiosity gap.",
                    m_cb.group(0),
                )

        if surface_key == "crisis":
            for pat, code, sev, msg in CRISIS_PATTERNS:
                for m in pat.finditer(norm_unit):
                    add(sev, code, _line_for_offset(m.start(), spans), msg, m.group(0))
        if surface_key in ("exec", "copy"):
            for m_fud in EXEC_FUD_RE.finditer(norm_unit):
                add(
                    "medium",
                    "EXEC_FUD_PRESSURE",
                    _line_for_offset(m_fud.start(), spans),
                    f"Artificial urgency/FUD (`{m_fud.group(0)}`) backfires 84% of the time on risk-anxious B2B buyers (JOLT) — use gated risk reversal.",
                    m_fud.group(0),
                )
        if surface_key == "exec":
            for m_sow in EXEC_ELASTIC_SOW_RE.finditer(norm_unit):
                add(
                    "medium",
                    "EXEC_ELASTIC_SOW_PHRASE",
                    _line_for_offset(m_sow.start(), spans),
                    f"Elastic scope phrase (`{m_sow.group(0)}`) invites scope creep — name explicit deliverables and Out-of-Scope exclusions.",
                    m_sow.group(0),
                )
        if surface_key in ("exec", "crisis", "pr"):
            for m_pa_h in PASSIVE_ACCOUNTABILITY_RE.finditer(norm_unit):
                add(
                    "medium",
                    "PASSIVE_ACCOUNTABILITY_HIDING",
                    _line_for_offset(m_pa_h.start(), spans),
                    f"Passive accountability hiding (`{m_pa_h.group(0)}`) — name the concrete owner, artifact, and target date.",
                    m_pa_h.group(0),
                )
        if surface_key in ("exec", "crisis", "pr", "academic"):
            for m_sn in SMALL_N_PCT_RE.finditer(norm_unit):
                add(
                    "low",
                    "EXEC_SMALL_N_PERCENT",
                    _line_for_offset(m_sn.start(), spans),
                    f"Percentage over small denominator (`{m_sn.group(0)}`, n < 20) — lead with raw count ('3 of 4').",
                    m_sn.group(0),
                )
        if surface_key == "pr":
            for m_pr in PR_PITCH_CLICHE_RE.finditer(norm_unit):
                add(
                    "medium",
                    "PR_PITCH_CLICHE",
                    _line_for_offset(m_pr.start(), spans),
                    f"Journalist-filter / AI-pitch red flag (`{m_pr.group(0)}`) — lead with verifiable news or original data in plain AP style.",
                    m_pr.group(0),
                )
        if surface_key == "docs":
            for m_rel in DOCS_REL_PARENT_LINK_RE.finditer(norm_unit):
                add(
                    "low",
                    "DOCS_RELATIVE_PARENT_LINK",
                    _line_for_offset(m_rel.start(), spans),
                    "Relative parent doc link `../` breaks during moves/migrations — prefer absolute `/...` paths (Cloudflare link CI).",
                )

        if locale.lower().startswith("en") and surface_key != "fiction":
            for pat, code, sev, msg in STRUCTURAL_SLOP_PATTERNS:
                for m in pat.finditer(norm_unit):
                    add(sev, code, _line_for_offset(m.start(), spans), msg, m.group(0))
            if surface_key in ("blog", "copy", "exec", "general"):
                for m_gq in GHOST_QA_RE.finditer(norm_unit):
                    add(
                        "medium",
                        "GHOST_QA_SCAFFOLDING",
                        _line_for_offset(m_gq.start(), spans),
                        f"Self-answered rhetorical Q&A scaffolding (`{m_gq.group(0).strip()}`) — state the point directly.",
                        m_gq.group(0).strip(),
                    )
            if surface_key in ("blog", "copy", "social"):
                for m_ds in DEFERRED_SUBJECT_RE.finditer(norm_unit):
                    add(
                        "low",
                        "DEFERRED_SUBJECT_TEASER",
                        _line_for_offset(m_ds.start(), spans),
                        f"Deferred-subject teaser (`{m_ds.group(0)}`) — open directly on the concrete fact.",
                        m_ds.group(0),
                    )
            for m_cop in copula_re.finditer(norm_unit):
                add(
                    "low",
                    "COPULA_AVOIDANCE",
                    _line_for_offset(m_cop.start(), spans),
                    f"Pretentious copula swap `{m_cop.group(0)}` — prefer plain 'is' or a concrete action verb.",
                    m_cop.group(0),
                )

    # 5. Heading repeated in immediately following body paragraph (skipping images/tables/subheadings)
    echo_stopwords = {"how", "why", "the", "a", "an", "what", "when", "where", "your", "our"}
    for h_ln, _lvl, h_txt in headings:
        h_words = [w.lower() for w in _word_tokens(h_txt) if len(w) > 3 and w.lower() not in echo_stopwords]
        if not h_words:
            continue
        next_heading_ln = next((ln2 for ln2, _, _ in headings if ln2 > h_ln), len(raw_lines) + 1)
        for p in paragraphs:
            if p["start_line"] <= h_ln:
                continue
            if p["start_line"] >= next_heading_ln:
                break
            sents = _split_sentences(p["sent_text"])
            first_sent = sents[0] if sents else p["text"]
            first_words = [w.lower() for w in _word_tokens(first_sent)[:6]]
            overlap = [w for w in h_words if w in first_words]
            if len(overlap) >= min(2, len(h_words)) and first_words and first_words[0] in h_words:
                add(
                    "low",
                    "HEADING_ECHO",
                    p["start_line"],
                    f"Opening sentence echoes heading '{h_txt}' — start with the concrete point instead.",
                    first_sent,
                )
            break

    # 6. Uniform bold-lead bullet walls (`- **Lead:**`, `- **Lead.**`, `- **Lead** —`, wrapped bullets)
    bold_threshold = 6 if surface_key == "docs" else 4
    bold_lead_re = re.compile(r"^(?:\*\*[^*]{2,80}[:.\u2014\u2013-]?\*\*|__[^_]{2,80}[:.\u2014\u2013-]?__)(?:\s*[:.\u2014\u2013-]?\s+)")
    bold_lead_run: list[int] = []
    for idx, bi in enumerate(bullet_items):
        is_bold_lead = bool(bold_lead_re.match(bi["raw_first"].strip()))
        # Contiguous list check: allow blank lines between consecutive bullet items (ignoring wrapped continuation lines)
        contiguous = False
        if idx > 0 and bold_lead_run:
            prev_end = bullet_items[idx - 1]["end_line"]
            gap_lines = [raw_lines[k - 1].strip() for k in range(prev_end + 1, bi["start_line"])]
            contiguous = all(g == "" for g in gap_lines)
        if is_bold_lead and (not bold_lead_run or contiguous):
            bold_lead_run.append(bi["start_line"])
        else:
            if len(bold_lead_run) >= bold_threshold:
                add(
                    "medium",
                    "UNIFORM_BOLD_BULLETS",
                    bold_lead_run[0],
                    f"{len(bold_lead_run)} consecutive bold-lead bullets (`- **Lead:**/. /—`) — vary structure or convert causal argument to prose.",
                )
            bold_lead_run = [bi["start_line"]] if is_bold_lead else []
    if len(bold_lead_run) >= bold_threshold:
        add(
            "medium",
            "UNIFORM_BOLD_BULLETS",
            bold_lead_run[0],
            f"{len(bold_lead_run)} consecutive bold-lead bullets (`- **Lead:**/. /—`) — vary structure or convert causal argument to prose.",
        )

    # 6b. Title-Case bullet walls (`>=4` consecutive bullets where >=70% of 4+ char alpha words are Title-Cased)
    if surface_key in ("blog", "copy", "exec") and locale.lower().startswith("en"):
        tc_run: list[int] = []
        for idx, bi in enumerate(bullet_items):
            alpha_words = [w for w in _word_tokens(_strip_link_urls(bi["text"])) if len(w) >= 4 and w.isalpha()]
            is_tc = len(alpha_words) >= 4 and (sum(1 for w in alpha_words if w[0].isupper() and not w.isupper()) / len(alpha_words)) >= 0.7
            contiguous = False
            if idx > 0 and tc_run:
                prev_end = bullet_items[idx - 1]["end_line"]
                contiguous = all(raw_lines[k - 1].strip() == "" for k in range(prev_end + 1, bi["start_line"]))
            if is_tc and (not tc_run or contiguous):
                tc_run.append(bi["start_line"])
            else:
                if len(tc_run) >= 4:
                    add("low", "TITLE_CASE_BULLET_WALL", tc_run[0], f"{len(tc_run)} consecutive Title Case bullets — write bullets in plain sentence case.")
                tc_run = [bi["start_line"]] if is_tc else []
        if len(tc_run) >= 4:
            add("low", "TITLE_CASE_BULLET_WALL", tc_run[0], f"{len(tc_run)} consecutive Title Case bullets — write bullets in plain sentence case.")

    # 7. Cluster-gated weak lexical AI tells (>=3 hits, >=2 distinct within 200 words, deduplicated cleanly)
    all_prose_with_lines: list[tuple[int, str]] = []
    for ln, line in prose_lines:
        for tok in _word_tokens(_strip_link_urls(line)):
            all_prose_with_lines.append((ln, tok))

    total_words = len(all_prose_with_lines)
    protected = set()
    if surface_key == "academic":
        protected = ACADEMIC_PROTECTED_WORDS
    elif surface_key == "grant":
        protected = GRANT_PROTECTED_WORDS

    if locale.lower().startswith("en") and total_words > 0:
        hit_positions: list[tuple[int, int, str]] = []
        for w_idx, (ln, tok) in enumerate(all_prose_with_lines):
            tl = tok.lower()
            if tl in WEAK_LEXICAL_TELLS and tl not in protected:
                hit_positions.append((w_idx, ln, tl))

        last_reported_end = -1
        for i, (pos, ln, _w) in enumerate(hit_positions):
            if pos <= last_reported_end:
                continue
            window_hits = [h for h in hit_positions[i:] if h[0] - pos <= 200]
            distinct = sorted({h[2] for h in window_hits})
            if len(window_hits) >= 3 and len(distinct) >= 2:
                last_reported_end = window_hits[-1][0]
                add(
                    "medium",
                    "LEXICAL_SLOP_CLUSTER",
                    ln,
                    f"Cluster of {len(window_hits)} weak AI-register words within 200 words ({', '.join(distinct[:6])}).",
                )

    # 8. Em-dash density (non-table prose only so table `| — |` placeholders never false-fire)
    joined_prose = "\n".join(l for _, l in prose_lines)
    em_dash_count = joined_prose.count("—") + len(re.findall(r"\s--\s", joined_prose))
    em_dash_per_1k = round((em_dash_count / max(total_words, 1)) * 1000, 2)
    if "em_dash_max" in budget and em_dash_count > budget["em_dash_max"]:
        add(
            "low",
            "EM_DASH_BUDGET",
            1,
            f"Found {em_dash_count} em dashes in `{surface_key}` surface (budget <= {budget['em_dash_max']}).",
        )
    elif "em_dash_per_1k" in budget and total_words >= 150 and em_dash_per_1k > budget["em_dash_per_1k"]:
        add(
            "low",
            "EM_DASH_DENSITY",
            1,
            f"High em-dash density ({em_dash_count} in {total_words} words = {em_dash_per_1k}/1k words; cap <= {budget['em_dash_per_1k']}/1k).",
        )

    # 9. UX / Script sentence budget on bullet items
    if "max_sentence_words" in budget:
        sent_code = "SCRIPT_LONG_SENTENCE" if surface_key == "script" else "UX_LONG_SENTENCE"
        sent_label = "spoken breath-unit" if surface_key == "script" else "UX"
        for bi in bullet_items:
            for sent in _split_sentences(bi["sent_text"]):
                wc = len(_word_tokens(sent))
                if wc > budget["max_sentence_words"]:
                    add(
                        "medium",
                        sent_code,
                        bi["start_line"],
                        f"Sentence is {wc} words ({sent_label} budget <= {budget['max_sentence_words']}).",
                        sent,
                    )

    # 10. AGENTS.md / CLAUDE.md empirical checks (Gloaguen 2026 / Tsuchida Nov 2026)
    src_basename = Path(source).name.upper() if source != "<stdin>" else ""
    if surface_key == "docs" and src_basename in {"AGENTS.MD", "CLAUDE.MD"}:
        if len(raw_lines) > 200:
            add(
                "medium",
                "AGENTS_INIT_BLOAT",
                1,
                f"`{Path(source).name}` is {len(raw_lines)} lines (>200) — auto-generated `/init` bloat lowered solve rates in 5/8 configs and added +20–23% cost (Gloaguen 2026).",
            )
        for h_ln, _lvl, h_txt in headings:
            if re.search(r"^(?:directory|repository|folder)\s+structure$", h_txt.strip(), re.I):
                add(
                    "medium",
                    "AGENTS_INIT_BLOAT",
                    h_ln,
                    f"Heading `{h_txt}` looks like an auto-generated `/init` directory tree — cut discoverable trees and keep only non-discoverable commands, invariants, and local doc pointers.",
                )
        for bi in bullet_items:
            clean_b = _norm_quotes(re.sub(r"^\*\*[^*]+\*\*:?\s*", "", bi["text"].strip()))
            if AGENTS_PROHIBITIVE_RE.search(clean_b) and not AGENTS_POSITIVE_ALT_RE.search(clean_b):
                add(
                    "low",
                    "AGENTS_PROHIBITIVE_NO_REPLACEMENT",
                    bi["start_line"],
                    "Purely prohibitive agent rule without a positive replacement (Tsuchida Nov 2026: 17.3% vs 71.6% compliance) — state what to use/do instead and backstop in CI.",
                    clean_b,
                )

    # 11. Paragraph lengths, sentence rhythm, flat-cadence runs & monotone/staccato walls
    non_para_boundary_lines = (
        set(heading_line_nos)
        | {t_ln for t_ln, _ in table_lines}
        | bullet_line_nos
        | {ln_q for ln_q, raw_q in enumerate(raw_lines, start=1) if raw_q.strip().startswith(">")}
    )
    all_sent_lengths: list[int] = []
    para_word_counts: list[int] = []
    staccato_run: list[int] = []
    run_start = -1
    run_len = 0
    prev_para_end = -1

    for p in paragraphs:
        p_start, p_end = p["start_line"], p["end_line"]
        if prev_para_end != -1:
            crossed_boundary = any(prev_para_end < bl < p_start for bl in non_para_boundary_lines) or any(
                prev_para_end < cb["start_line"] < p_start for cb in code_blocks
            )
            if crossed_boundary:
                if run_len >= 5:
                    add(
                        "low",
                        "FLAT_CADENCE_RUN",
                        run_start,
                        f"{run_len} consecutive sentences all land in 14–23 words — vary sentence length for human rhythm.",
                    )
                run_len = 0
                if len(staccato_run) >= 6 and surface_key in ("blog", "copy", "exec"):
                    add(
                        "low",
                        "STACCATO_PARAGRAPH_WALL",
                        staccato_run[0],
                        f"{len(staccato_run)} consecutive single-sentence paragraphs — vary paragraph weight instead of choppy 1-line blocks.",
                    )
                staccato_run = []

        p_words = len(_word_tokens(_strip_link_urls(p["text"])))
        if p_words >= 8:
            para_word_counts.append(p_words)
        if "max_para_words" in budget and p_words > budget["max_para_words"]:
            add(
                "low",
                "LONG_PARAGRAPH",
                p_start,
                f"Paragraph is {p_words} words (target <= {budget['max_para_words']} for `{surface_key}`).",
            )

        p_sents = _split_sentences(p["sent_text"])
        if len(p_sents) == 1 and p_words >= 6:
            staccato_run.append(p_start)
        else:
            if len(staccato_run) >= 6 and surface_key in ("blog", "copy", "exec"):
                add(
                    "low",
                    "STACCATO_PARAGRAPH_WALL",
                    staccato_run[0],
                    f"{len(staccato_run)} consecutive single-sentence paragraphs — vary paragraph weight instead of choppy 1-line blocks.",
                )
            staccato_run = []

        for sent in p_sents:
            wc = len(_word_tokens(sent))
            all_sent_lengths.append(wc)
            if "max_sentence_words" in budget and wc > budget["max_sentence_words"]:
                sent_code = "SCRIPT_LONG_SENTENCE" if surface_key == "script" else "UX_LONG_SENTENCE"
                sent_label = "spoken breath-unit" if surface_key == "script" else "UX"
                add(
                    "medium",
                    sent_code,
                    p_start,
                    f"Sentence is {wc} words ({sent_label} budget <= {budget['max_sentence_words']}).",
                    sent,
                )
            if 14 <= wc <= 23:
                if run_len == 0:
                    run_start = p_start
                run_len += 1
            else:
                if run_len >= 5:
                    add(
                        "low",
                        "FLAT_CADENCE_RUN",
                        run_start,
                        f"{run_len} consecutive sentences all land in 14–23 words — vary sentence length for human rhythm.",
                    )
                run_len = 0
        prev_para_end = p_end

    if run_len >= 5:
        add(
            "low",
            "FLAT_CADENCE_RUN",
            run_start,
            f"{run_len} consecutive sentences all land in 14–23 words — vary sentence length for human rhythm.",
        )
    if len(staccato_run) >= 6 and surface_key in ("blog", "copy", "exec"):
        add(
            "low",
            "STACCATO_PARAGRAPH_WALL",
            staccato_run[0],
            f"{len(staccato_run)} consecutive single-sentence paragraphs — vary paragraph weight instead of choppy 1-line blocks.",
        )
    if surface_key in ("blog", "copy", "exec") and len(para_word_counts) >= 6:
        mean_p = statistics.mean(para_word_counts)
        p_cv = statistics.stdev(para_word_counts) / mean_p if mean_p > 0 else 1.0
        if p_cv < 0.18:
            add(
                "low",
                "MONOTONE_PARAGRAPHS",
                paragraphs[0]["start_line"],
                f"All {len(para_word_counts)} narrative paragraphs have nearly identical length (CV={p_cv:.2f}) — vary depth between punchy turns and sustained analysis.",
            )

    sent_mean = round(statistics.mean(all_sent_lengths), 1) if all_sent_lengths else 0.0
    sent_stdev = round(statistics.stdev(all_sent_lengths), 1) if len(all_sent_lengths) >= 2 else 0.0

    # 12. Structural editorial checks: catalog ratio, boilerplate closing H2, artifact presence, H2 symmetry & fragmentation
    para_words_total = sum(len(_word_tokens(_strip_link_urls(p["text"]))) for p in paragraphs)
    bullet_words_total = sum(len(_word_tokens(_strip_link_urls(bi["text"]))) for bi in bullet_items)
    table_words_total = sum(len(_word_tokens(_strip_link_urls(t))) for _, t in table_lines)
    body_words_total = para_words_total + bullet_words_total + table_words_total
    catalog_pct = round(((bullet_words_total + table_words_total) / max(body_words_total, 1)) * 100, 1)

    if body_words_total >= 400:
        if surface_key == "blog" and catalog_pct > 45.0:
            add(
                "medium",
                "CATALOG_PROSE_RATIO",
                1,
                f"{catalog_pct}% of body words live inside bullets/tables (threshold <= 45% for `blog`) — reads like a docs catalog; convert causal arguments into narrative prose.",
            )
        elif surface_key in ("exec", "pr") and catalog_pct > 40.0:
            add(
                "medium",
                "CATALOG_PROSE_RATIO",
                1,
                f"{catalog_pct}% of body words live inside bullets/tables (threshold <= 40% for `{surface_key}`) — bullets hide causal voids; write narrative prose.",
            )

    artifact_count = len(code_blocks) + parsed["table_count"] + parsed["media_count"]
    if artifact_count == 0:
        if surface_key == "blog" and total_words >= 700:
            add(
                "low",
                "NO_FUNCTIONAL_ARTIFACT",
                1,
                f"{total_words}-word blog post has zero code blocks, tables, or visual exhibits — anchor key claims with a concrete exhibit (skip if pure POV essay).",
            )
        elif surface_key == "docs" and total_words >= 500:
            add(
                "medium",
                "NO_FUNCTIONAL_ARTIFACT",
                1,
                f"{total_words}-word doc has zero code examples, tables, or diagrams — engineers rely on working examples (Sohan et al.).",
            )

    h2_indices = [(ln, txt) for ln, lvl, txt in headings if lvl == 2]
    if h2_indices and surface_key in ("blog", "exec", "pr"):
        last_h2_ln, last_h2_txt = h2_indices[-1]
        end_re = BOILERPLATE_END_H2_BLOG_RE if surface_key == "blog" else BOILERPLATE_END_H2_RECAP_RE
        if end_re.match(last_h2_txt.strip()):
            tail_links = sum(len(re.findall(r"\[[^\]]+\]\([^)]+\)", l)) for ln_t, l in prose_lines if ln_t > last_h2_ln)
            extra = f" with {tail_links} links (link-dump footer)" if (surface_key == "blog" and tail_links >= 2) else ""
            fix_hint = "replace with an Earned Ending or cut it." if surface_key == "blog" else "cut the recap padding or close on the concrete decision/action."
            add(
                "medium",
                "BOILERPLATE_ENDING_SECTION",
                last_h2_ln,
                f"Final H2 `{last_h2_txt}` looks like a generic recap/boilerplate closer{extra} — {fix_hint}",
                last_h2_txt,
            )

    # Democratic equal-length H2 subsections check (>=4 H2 sections with CV < 0.12)
    section_word_counts: list[int] = []
    if len(h2_indices) >= 4:
        for i, (start_ln, _txt) in enumerate(h2_indices):
            end_ln = h2_indices[i + 1][0] if i + 1 < len(h2_indices) else len(raw_lines) + 1
            sec_words = sum(len(_word_tokens(_strip_link_urls(l))) for ln, l in prose_lines if start_ln < ln < end_ln)
            if sec_words >= 40:
                section_word_counts.append(sec_words)
        if len(section_word_counts) >= 4:
            mean_s = statistics.mean(section_word_counts)
            cv = statistics.stdev(section_word_counts) / mean_s if mean_s > 0 else 1.0
            if cv < 0.12:
                add(
                    "low",
                    "SYMMETRIC_SUBSECTIONS",
                    h2_indices[0][0],
                    f"All {len(section_word_counts)} H2 sections have nearly identical length (CV={cv:.2f}, counts={section_word_counts}) — allocate depth unevenly by argument weight.",
                )

    # Over-fragmented sections (expanded-outline feel on blogs >=500w)
    h23_indices = [(ln, txt) for ln, lvl, txt in headings if lvl in (2, 3)]
    if surface_key == "blog" and total_words >= 500 and len(h23_indices) >= 5:
        sec_lens = []
        for i, (start_ln, _txt) in enumerate(h23_indices):
            end_ln = h23_indices[i + 1][0] if i + 1 < len(h23_indices) else len(raw_lines) + 1
            sec_w = sum(len(_word_tokens(_strip_link_urls(l))) for ln, l in prose_lines if start_ln < ln < end_ln)
            if sec_w > 0:
                sec_lens.append(sec_w)
        if len(sec_lens) >= 5 and statistics.median(sec_lens) < 65:
            add(
                "low",
                "OVER_FRAGMENTED_SECTIONS",
                h23_indices[0][0],
                f"{len(sec_lens)} H2/H3 sections average only {round(statistics.median(sec_lens))} median words — reads like an expanded outline; merge shallow subheads and deepen the core argument.",
            )

    # 13. Hero H1 and subhead budget check (stop before next heading!)
    if surface_key == "hero":
        h1s = [(ln, txt) for ln, lvl, txt in headings if lvl == 1]
        for ln, txt in h1s:
            wc = len(_word_tokens(txt))
            if wc > budget["h1_max_words"]:
                add("medium", "HERO_H1_LONG", ln, f"Hero H1 is {wc} words (target 6–12 words; max {budget['h1_max_words']}).", txt)
            next_h_ln = next((ln2 for ln2, _, _ in headings if ln2 > ln), len(raw_lines) + 1)
            for p in paragraphs:
                if p["start_line"] <= ln:
                    continue
                if p["start_line"] >= next_h_ln:
                    break
                sub_wc = len(_word_tokens(_strip_link_urls(p["text"])))
                if sub_wc > budget["subhead_max_words"]:
                    add(
                        "medium",
                        "HERO_SUBHEAD_LONG",
                        p["start_line"],
                        f"Hero subhead is {sub_wc} words (target <= {budget['subhead_max_words']} words).",
                        p["text"],
                    )
                break

    # 14. Broken internal Markdown #heading anchor links (masked non-quoted prose, including zero-heading docs)
    slug_counts: dict[str, int] = {}
    valid_slugs: set[str] = set()
    for _ln, _lvl, h_txt in headings:
        base = _github_slug(h_txt)
        if not base:
            continue
        cnt = slug_counts.get(base, 0)
        slug_counts[base] = cnt + 1
        valid_slugs.add(base if cnt == 0 else f"{base}-{cnt}")

    for ln, line in prose_lines:
        for m_anc in INTERNAL_ANCHOR_RE.finditer(line):
            target_slug = m_anc.group(1).lower()
            if target_slug not in valid_slugs:
                add(
                    "medium",
                    "BROKEN_INTERNAL_ANCHOR",
                    ln,
                    f"Internal anchor link `#{m_anc.group(1)}` does not match any heading slug in this file.",
                    m_anc.group(0),
                )

    # 15. Anaphora stacks (3+ consecutive sentences in one paragraph starting with exact same 2 words)
    for p in paragraphs:
        sents = _split_sentences(p["sent_text"])
        if len(sents) < 3:
            continue
        starters = [" ".join(_word_tokens(s)[:2]).lower() for s in sents]
        run = 1
        for i in range(1, len(starters)):
            if starters[i] and starters[i] == starters[i - 1]:
                run += 1
                if run == 3:
                    add(
                        "low",
                        "ANAPHORA_STACK",
                        p["start_line"],
                        f"3+ consecutive sentences open with `{starters[i]}` — vary sentence openings unless deliberate rhetorical emphasis.",
                    )
            else:
                run = 1

    # 16. Undefined ALL-CAPS acronyms (strip URLs, check document-wide definitions, aggregate into 1 low issue)
    if surface_key in ("docs", "blog", "academic", "grant"):
        doc_no_urls = "\n".join(_strip_link_urls(l) for _, l in prose_lines)
        undefined_acronyms: list[tuple[str, int]] = []
        seen_acronyms: set[str] = set()
        for ln, line in prose_lines:
            clean_l = _strip_link_urls(line)
            for m_ac in ACRONYM_RE.finditer(clean_l):
                ac = m_ac.group(1)
                if ac in COMMON_ACRONYMS or ac in seen_acronyms:
                    continue
                seen_acronyms.add(ac)
                defined_in_doc = bool(
                    re.search(rf"\(\s*{re.escape(ac)}\s*\)", doc_no_urls)
                    or re.search(rf"\b{re.escape(ac)}\s*\([A-Za-z][^)]{{3,}}\)", doc_no_urls)
                    or re.search(rf"\b{re.escape(ac)}\s*(?:—|–|\b(?:stands\s+for|short\s+for|is\s+(?:a|an|the))\b)", doc_no_urls, re.I)
                )
                if not defined_in_doc:
                    undefined_acronyms.append((ac, ln))
        if undefined_acronyms:
            first_ln = undefined_acronyms[0][1]
            listed = ", ".join(f"`{ac}` (L{ln_a})" for ac, ln_a in undefined_acronyms[:8])
            more = f" +{len(undefined_acronyms) - 8} more" if len(undefined_acronyms) > 8 else ""
            add(
                "low",
                "UNDEFINED_ACRONYM",
                first_ln,
                f"Acronym(s) used without inline expansion: {listed}{more} (verify audience familiarity).",
                ", ".join(ac for ac, _ in undefined_acronyms[:8]),
            )

    # 17. Concrete anchor specificity per 300w (exclude headings/URLs/list markers; credit backticked tools & code blocks)
    body_text_no_urls = "\n".join(
        _strip_link_urls(l) for ln, l in prose_lines if ln not in heading_line_nos
    )
    body_text_no_list_nums = re.sub(r"(?m)^\s*\d+\.\s+", "", body_text_no_urls)
    concrete_numbers = len(re.findall(r"\b\d+(?:[.,]\d+)?(?:%|ms|s|KB|MB|GB|TB|K|M|B|x)?\b", body_text_no_list_nums))
    proper_like = len(re.findall(r"(?<=[a-z,]\s)[A-Z][A-Za-z0-9.+-]{2,}", body_text_no_list_nums))
    code_anchor_credit = min(len(parsed["inline_code_tokens"]), 25) + (len(code_blocks) * 2)
    specificity_per_300 = round(((concrete_numbers + proper_like + code_anchor_credit) / max(total_words, 1)) * 300, 1)
    if total_words >= 300 and surface_key in ("copy", "b2c", "exec", "crisis", "pr", "blog", "docs", "academic") and specificity_per_300 < 2.0:
        add(
            "medium",
            "LOW_CONCRETE_SPECIFICITY",
            1,
            f"Very low concrete anchor density ({specificity_per_300} proper nouns/numbers/code anchors per 300 words) — ground prose in specific tools, numbers, dates, or versions.",
        )

    sev_counts = {k: 0 for k in ("blocker", "high", "medium", "low", "info")}
    for iss in issues:
        sev_counts[iss["severity"]] = sev_counts.get(iss["severity"], 0) + 1

    metrics_payload: dict[str, Any] = {
        "words": total_words + table_words_total,
        "sentences": len(all_sent_lengths),
        "paragraphs": len(paragraphs),
        "headings": len(headings),
        "code_blocks": len(code_blocks),
        "tables": parsed["table_count"],
        "artifacts": artifact_count,
        "catalog_pct": catalog_pct,
        "sentence_words_mean": sent_mean,
        "sentence_words_stdev": sent_stdev,
        "em_dashes": em_dash_count,
        "em_dashes_per_1k": em_dash_per_1k,
        "concrete_anchors_per_300w": specificity_per_300,
    }
    if surface_key == "script":
        metrics_payload["spoken_minutes_145wpm"] = round(total_words / 145.0, 2)

    return {
        "source": source,
        "surface": surface_key,
        "locale": locale,
        "metrics": metrics_payload,
        "summary": sev_counts,
        "issues": issues,
    }


def scan_path(path: Path, *, surface: str = "general", locale: str = "en") -> dict[str, Any]:
    """Scan a single file or all Markdown/text files in a directory."""
    surface_key = surface if surface in SURFACE_BUDGETS else "general"
    if path.is_file():
        return scan_text(path.read_text(encoding="utf-8", errors="replace"), source=str(path), surface=surface_key, locale=locale)

    files = sorted(
        p for p in path.rglob("*")
        if p.is_file() and p.suffix.lower() in {".md", ".mdx", ".txt", ".rst"}
        and not any(part.startswith(".") or part in {"node_modules", "dist", "build"} for part in p.relative_to(path).parts)
    )
    results = [
        scan_text(f.read_text(encoding="utf-8", errors="replace"), source=str(f.relative_to(path)), surface=surface_key, locale=locale)
        for f in files
    ]
    totals = {k: 0 for k in ("blocker", "high", "medium", "low", "info")}
    all_issues: list[dict[str, Any]] = []
    for r in results:
        for k, v in r["summary"].items():
            totals[k] += v
        all_issues.extend(r["issues"])
    return {
        "source": str(path),
        "surface": surface_key,
        "locale": locale,
        "files_scanned": len(results),
        "summary": totals,
        "files": results,
        "issues": all_issues,
    }


# ---------------------------------------------------------------------------
# Edit-fidelity invariant prover
# ---------------------------------------------------------------------------

NUMBER_UNIT_RE = re.compile(
    r"(?:(?<!\w)[+-])?(?:[$€£]\s?)?\b\d+(?:,\d{3})*(?:\.\d+)?(?:\s*(?:%|×|(?:ms|s|sec|min|hr|hrs|hours|days|KB|MB|GB|TB|K|M|B|x)\b))?"
)
URL_RE = re.compile(r"https?://[^\s\)\]>\"']+")
# Exclude Markdown reference links `[text][1]` and definitions `[1]: https://...`
CITATION_RE = re.compile(
    r"\\cite[a-z]*(?:\[[^\]]*\])*\{[^}]+\}"
    r"|(?<!\])\[(?:\d+(?:\s*[-,]\s*\d+)*)\](?!:)"
    r"|\([A-Z][A-Za-z-]+(?:\s+(?:&|and)\s+[A-Z][A-Za-z-]+|\s+et\s+al\.)?,?\s+\d{4}[a-z]?\)"
)
STRAIGHT_QUOTE_RE = re.compile(r'"([^"]+)"')
SMART_QUOTE_RE = re.compile(r"“([^”]+)”")


def _strip_non_prose_for_fidelity(text: str) -> str:
    """Remove frontmatter, fenced code blocks, HTML/JSX comments & tags, and ref-link defs (keep blockquotes)."""
    raw_lines = text.splitlines()
    fm_end = _frontmatter_end_index(raw_lines)
    lines = _strip_comments_outside_code(raw_lines, fm_end)
    out: list[str] = []
    in_fence = False
    fence_char = ""
    fence_len = 0
    for idx0, raw in enumerate(lines):
        if fm_end >= 0 and idx0 <= fm_end:
            continue
        mf = _match_fence(raw, in_fence=in_fence, fence_char=fence_char, fence_len=fence_len)
        if mf is not None:
            marker, _info = mf
            if not in_fence:
                in_fence, fence_char, fence_len = True, marker[0], len(marker)
            else:
                in_fence = False
            continue
        if not in_fence:
            if MDX_IMPORT_EXPORT_RE.match(raw):
                continue
            out.append(raw)
    return "\n".join(out)


def _norm_number_unit(tok: str) -> str:
    """Normalize optional space between number and unit (e.g., '14 ms' -> '14ms')."""
    s = tok.strip()
    return re.sub(r"(\d)\s+(%|×|ms|s|sec|min|hr|hrs|hours|days|KB|MB|GB|TB|K|M|B|x)$", r"\1\2", s)


def _extract_invariants(text: str) -> dict[str, Any]:
    non_code = _strip_non_prose_for_fidelity(text)
    code_spans = sorted(set(m.group(2).strip() for m in INLINE_CODE_RE.finditer(non_code)))
    urls = sorted(set(m.group(0).rstrip(".,;:") for m in URL_RE.finditer(non_code)))

    # Strip reference-link definitions, inline code, JSX/HTML tags, and Markdown link destinations for prose invariants
    lines_no_ref = [l for l in non_code.splitlines() if not MD_REF_DEF_RE.match(l)]
    prose_raw = "\n".join(lines_no_ref)
    prose_no_code = INLINE_CODE_RE.sub(" ", prose_raw)
    prose_no_tags = JSX_HTML_TAG_RE.sub(" ", prose_no_code)
    prose_no_urls = URL_RE.sub(" ", _strip_link_urls(prose_no_tags))
    prose_no_refs = re.sub(r"(\[[^\]]+\])\[[^\]]+\]", r"\1", prose_no_urls)
    prose_no_list_nums = re.sub(r"(?m)^\s*\d+\.\s+", "", prose_no_refs)

    nums = sorted(set(_norm_number_unit(m.group(0)) for m in NUMBER_UNIT_RE.finditer(prose_no_list_nums)))
    cites = sorted(set(m.group(0) for m in CITATION_RE.finditer(prose_no_tags)))

    # Join single line-wraps within paragraphs so re-wrapping does not falsely split verbatim quotes
    para_joined = re.sub(r"(?<!\n)\n(?!\n)", " ", prose_no_tags)
    quotes_found: set[str] = set()
    for m in STRAIGHT_QUOTE_RE.finditer(para_joined):
        q = re.sub(r"\s+", " ", m.group(1)).strip()
        if len(q) >= 12 and "\n" not in m.group(1):
            quotes_found.add(q)
    for m in SMART_QUOTE_RE.finditer(para_joined):
        q = re.sub(r"\s+", " ", m.group(1)).strip()
        if len(q) >= 12 and "\n" not in m.group(1):
            quotes_found.add(q)
    quotes = sorted(quotes_found)

    low = _norm_quotes(prose_no_urls).lower()
    hedge_counts = {w: len(re.findall(rf"(?<!\w){re.escape(w)}(?!\w)", low)) for w in HEDGE_WORDS}
    for m_q in QUANT_APPROX_HEDGE_RE.finditer(low):
        kw = m_q.group(1)
        hedge_counts[kw] = hedge_counts.get(kw, 0) + 1
    hedge_counts = {k: v for k, v in hedge_counts.items() if v > 0}

    low_no_struct_abs = STRUCTURAL_QUANT_ABS_RE.sub(" ", low)
    abs_counts = {w: len(re.findall(rf"(?<!\w){re.escape(w)}(?!\w)", low_no_struct_abs)) for w in ABSOLUTE_WORDS}
    abs_counts = {k: v for k, v in abs_counts.items() if v > 0}

    return {
        "numbers": nums,
        "urls": urls,
        "citations": cites,
        "quotes": quotes,
        "code_spans": code_spans,
        "hedges": hedge_counts,
        "absolutes": abs_counts,
        "words": len(_word_tokens(prose_no_urls)),
    }


def check_fidelity(original_text: str, revised_text: str, *, orig_label: str = "original", rev_label: str = "revised") -> dict[str, Any]:
    """Compare original vs. revised text to catch silent fact/number/citation/quote/hedge mutations."""
    orig = _extract_invariants(original_text)
    rev = _extract_invariants(revised_text)

    issues: list[dict[str, Any]] = []

    def diff_sets(field: str, sev_dropped: str, sev_added: str, label: str) -> dict[str, list[str]]:
        o_set, r_set = set(orig[field]), set(rev[field])
        dropped = sorted(o_set - r_set)
        added = sorted(r_set - o_set)
        if dropped:
            issues.append({
                "severity": sev_dropped,
                "code": f"FIDELITY_DROPPED_{field.upper()}",
                "message": f"{len(dropped)} {label} present in {orig_label} disappeared in {rev_label}: {dropped[:10]}",
            })
        if added:
            issues.append({
                "severity": sev_added,
                "code": f"FIDELITY_ADDED_{field.upper()}",
                "message": f"{len(added)} new {label} appeared in {rev_label} (verify sourced, never invented from memory): {added[:10]}",
            })
        return {"dropped": dropped, "added": added}

    diffs = {
        "numbers": diff_sets("numbers", "high", "high", "number(s)/metric(s)"),
        "urls": diff_sets("urls", "high", "medium", "URL(s)"),
        "citations": diff_sets("citations", "blocker", "high", "citation(s)"),
        "quotes": diff_sets("quotes", "high", "high", "verbatim direct quote(s)"),
        "code_spans": diff_sets("code_spans", "medium", "low", "inline code span(s)"),
    }

    dropped_hedges = {
        k: (orig["hedges"][k], rev["hedges"].get(k, 0))
        for k in orig["hedges"]
        if rev["hedges"].get(k, 0) < orig["hedges"][k]
    }
    added_absolutes = {
        k: (orig["absolutes"].get(k, 0), rev["absolutes"][k])
        for k in rev["absolutes"]
        if rev["absolutes"][k] > orig["absolutes"].get(k, 0)
    }
    if dropped_hedges:
        issues.append({
            "severity": "medium",
            "code": "FIDELITY_HEDGE_DROPPED",
            "message": f"Qualifiers/hedges decreased during edit (verify no claim scope was silently widened): {dropped_hedges}",
        })
    if added_absolutes:
        issues.append({
            "severity": "high",
            "code": "FIDELITY_ABSOLUTE_INJECTED",
            "message": f"Absolute intensifier(s) increased during edit (verify not strengthening source claim): {added_absolutes}",
        })

    sev_counts = {k: 0 for k in ("blocker", "high", "medium", "low", "info")}
    for iss in issues:
        sev_counts[iss["severity"]] += 1

    word_delta = rev["words"] - orig["words"]
    word_pct = round((word_delta / max(orig["words"], 1)) * 100, 1)

    return {
        "original": orig_label,
        "revised": rev_label,
        "word_counts": {"original": orig["words"], "revised": rev["words"], "delta": word_delta, "delta_pct": word_pct},
        "diffs": diffs,
        "dropped_hedges": dropped_hedges,
        "added_absolutes": added_absolutes,
        "summary": sev_counts,
        "issues": issues,
    }
