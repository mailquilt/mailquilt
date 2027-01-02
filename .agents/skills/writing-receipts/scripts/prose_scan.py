"""Deterministic, code-block-masked forensic prose scanner & edit-fidelity prover.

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

CHAT_RESIDUE_PATTERNS = [
    (re.compile(r"\b(?:I hope this helps|Let me know if you(?:'d| would)? like|Feel free to ask|Happy to help|Here is (?:a |the )?(?:revised|rewritten|updated) (?:version|draft))\b", re.I), "LLM chat residue or assistant sign-off"),
    (re.compile(r"^(?:Certainly|Sure|Absolutely|Of course)[!,]\s+(?:here(?:'s| is)|I(?:'d| would| can))", re.I), "Assistant opener residue"),
    (re.compile(r"utm_source=(?:chatgpt\.com|claude\.ai|perplexity\.ai)", re.I), "Copy-paste LLM referral parameter (`utm_source`)"),
    (re.compile(r"\b(?:as an AI|as a language model|my knowledge cutoff|I don't have access to real-time)\b", re.I), "Knowledge-cutoff or AI self-reference residue"),
]

# Case-insensitive for bracketed gap markers (e.g. [source wanted: ...]), case-sensitive for <TOKEN>
UNRESOLVED_MARKER_RE = re.compile(
    r"(?i:\[(?:TK|NEED|TBD|TODO|FIXME|INSERT|SOURCE WANTED|INPUT WANTED|INTERNAL-LINK|IMAGE|CHART)(?:[:\s][^\]]*)?\])"
    r"|\b(?:TODO|FIXME|TBD)\b(?=\s*[:\-])"
    r"|<[A-Z][A-Z0-9_]{2,}>",
)

COMPLIANCE_LEGAL_PATTERNS = [
    (re.compile(r"\bSOC\s*2(?:\s+Type\s+(?:I|II|1|2))?\s+certified\b", re.I),
     "LEGAL_SOC2_CERTIFIED", "blocker",
     "Write 'SOC 2 Type II audited/attested' — under AICPA AT-C 105/205, SOC 2 is an attestation report, not a certification."),
    (re.compile(r"\bHIPAA[\s-]+certified\b", re.I),
     "LEGAL_HIPAA_CERTIFIED", "blocker",
     "Write 'supports HIPAA compliance with a signed BAA' — HHS OCR does not recognize private HIPAA certifications."),
    (re.compile(r"\b(?:bank-grade|military-grade)\s+(?:security|encryption)\b", re.I),
     "UNSUPPORTED_SECURITY_SLOGAN", "high",
     "Replace vague security slogan with concrete mechanism (e.g., AES-256 at rest, TLS 1.3 in transit, SOC 2 Type II audited)."),
    (re.compile(r"\b(?:10x|100x)\s+(?:faster|better|cheaper|more\s+\w+)\b", re.I),
     "UNMETHODOLOGIZED_MULTIPLIER", "high",
     "Unsubstantiated multiplier claim (FTC Act § 5 requires documented reasonable basis + methodology/conditions)."),
    (re.compile(r"\b(?:guaranteed\s+(?:to\s+)?(?:increase|boost|double|triple|save|rank|convert)|100%\s+(?:secure|bug-free|accurate|guaranteed))\b", re.I),
     "ABSOLUTE_GUARANTEE", "high",
     "Absolute performance/security guarantee — replace with bounded, verifiable condition or delete."),
    (re.compile(r"\bwithout\s+(?:ever\s+)?(?:compromising|sacrificing)\s+(?:on\s+)?(?:security|performance|quality|speed|reliability|privacy)\b", re.I),
     "ZERO_TRADEOFF_CLICHE", "medium",
     "Zero-trade-off cliché — engineering involves real trade-offs; state what is bounded or given up."),
]

WEASEL_ATTRIBUTION_RE = re.compile(
    r"\b(?:studies\s+show|research\s+shows|experts\s+(?:say|agree)|many\s+(?:organizations|companies|teams)|"
    r"a\s+leading\s+(?:enterprise|company|provider)|industry\s+(?:experts|leaders)\s+(?:say|agree))\b",
    re.I,
)

GENERIC_LINK_RE = re.compile(
    r"\[(?:click\s+here|here|read\s+more|learn\s+more|more\s+info|this\s+link|link)\]\([^)]+\)",
    re.I,
)

INCLUSIVE_DIFFICULTY_PATTERNS = [
    (re.compile(r"\b(?:simply|just)\s+(?:run|click|add|install|copy|paste|configure|deploy|set|open|use|create|call)\b", re.I),
     "CONDESCENDING_DIFFICULTY", "low",
     "Cut condescending difficulty minimizer ('simply'/'just') — frustrates readers if a step fails (Google Style Guide)."),
    (re.compile(r"\b(?:it(?:'s| is)\s+(?:that\s+)?(?:easy|simple)|effortlessly)\b", re.I),
     "CONDESCENDING_DIFFICULTY", "low",
     "Cut difficulty claim ('it's easy'/'effortlessly') — show the concrete step/time instead."),
    (re.compile(r"\b(?:sanity[\s-]+check|crippled\s+by|turn\s+a\s+blind\s+eye|crazy\s+(?:fast|simple|easy))\b", re.I),
     "ABLEIST_IDIOM", "low",
     "Replace ableist/opaque phrasing with plain technical language (Google inclusive docs standard)."),
]

# Structural AI-slop patterns (high precision; individually meaningful)
STRUCTURAL_SLOP_PATTERNS = [
    (re.compile(r"\b(?:(?:it|this)\s+(?:isn't|is\s+not)|it's\s+not)\s+(?:just|merely|only|about)\s+[^.;:!?]{2,60}[,;—–-]+\s*(?:it(?:'s| is)|but)\s+(?:about\s+)?", re.I),
     "NEGATIVE_PARALLELISM", "medium",
     "Formulaic negative parallelism ('not just X, it's Y') — state directly what it IS."),
    (re.compile(r"\bno\s+\w+(?:\s+\w+)?\.\s+no\s+\w+(?:\s+\w+)?\.\s+(?:just|only)\s+", re.I),
     "NEGATION_LIST_REVEAL", "medium",
     "Formulaic negation list ('No X. No Y. Just Z.') — state the concrete mechanism plainly."),
    (re.compile(r",\s+(?:underscoring|highlighting|ensuring|marking|reflecting|demonstrating|signaling|showcasing|paving\s+the\s+way\s+for|positioning\s+(?:it|them|us)\s+as|serving\s+as\s+a\s+testament\s+to)\b", re.I),
     "TRAILING_PARTICIPIAL_PUFF", "medium",
     "Trailing -ing participial significance puffing (5.3x LLM rate) — delete the tail or name the concrete consequence."),
    (re.compile(r"^(?:In\s+today's\s+(?:fast-paced|rapidly\s+evolving|complex|modern|digital|competitive)|In\s+the\s+(?:ever-evolving|rapidly\s+changing)\s+(?:world|landscape)\s+of)\b", re.I),
     "THROAT_CLEARING_OPENER", "medium",
     "Throat-clearing generic opener — delete and open on the concrete problem, anomaly, or verdict."),
    (re.compile(r"^(?:In\s+this\s+(?:article|post|guide|blog|document),?\s+we(?:'ll|\s+will)\s+(?:explore|dive\s+into|discuss|cover|walk\s+through)\b|In\s+conclusion\b,?|To\s+sum\s+up\b,?|Final\s+thoughts:)", re.I),
     "META_NARRATION", "medium",
     "Meta-document narration / summary padding — cut the announcement and deliver the substance directly."),
    (re.compile(r"^(?:Furthermore|Moreover|Additionally|Consequently|Ultimately|Notably|Importantly),\s+", re.I),
     "METRONOMIC_TRANSITION", "low",
     "Metronomic formal transition opener — connect with 'but'/'because'/'so' or drop it."),
    (re.compile(r"\bfrom\s+(?:startups|small\s+teams|beginners)\s+to\s+(?:enterprises|Fortune\s+500|experts|large\s+organizations)\b", re.I),
     "FALSE_RANGE", "low",
     "False range ('from startups to enterprises') — replace with exact operational bounds."),
    (re.compile(r"\b(?:whether\s+you(?:'re|\s+are)\s+a\s+[^,]{3,40}\s+or\s+a\s+[^,]{3,40}|there\s+is\s+no\s+one-size-fits-all|it\s+depends\s+on\s+your\s+(?:unique\s+)?needs)\b", re.I),
     "FALSE_BALANCE_HEDGE", "medium",
     "Hedged non-answer ('no one-size-fits-all' / 'depends on your needs') — state the condition where the recommendation flips."),
    (re.compile(r"\b(?:the\s+(?:cleanest|strongest|most\s+telling)\s+(?:thing|artifact|piece)\s+(?:we\s+found|here)|the\s+other\s+half\s+of\s+the\s+read|what\s+follows\s+is\s+a\s+breakdown)\b", re.I),
     "ARGUMENT_SELF_COMMENTARY", "medium",
     "Argument self-commentary describing the piece instead of making the claim — delete the scaffolding."),
    (re.compile(r"\b(?:that(?:'s| is)\s+it\.\s+that(?:'s| is)\s+all\s+you\s+need\b|it(?:'s| is)\s+that\s+simple\.)", re.I),
     "SMUG_SIMPLICITY", "low",
     "Smug simplicity tag after code/steps — delete."),
]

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

# Surface-specific deterministic patterns (high precision; zero false positives on other surfaces)
SCRIPT_PATTERNS = [
    (re.compile(r"\b(?:as\s+(?:mentioned|noted|stated)\s+above|see\s+below|the\s+(?:former|latter)|aforementioned|herein|thereof|respectively)\b", re.I),
     "WRITTEN_FOR_EYE_PHRASE", "medium",
     "Written-for-the-eye pointer fails in linear audio — repeat the concrete noun instead."),
    (re.compile(r"\b(?:smash\s+that\s+subscribe|ring\s+the\s+notification\s+bell|like,\s*comment,?\s+and\s+subscribe|don't\s+forget\s+to\s+like\s+and\s+subscribe)\b", re.I),
     "SCRIPT_STACKED_CTA", "low",
     "Premature or stacked subscribe/like/comment beg hurts retention — use one earned end-screen bridge."),
    (re.compile(r"\b(?:thanks\s+for\s+watching|that(?:'s| is)\s+all\s+for\s+today|see\s+you\s+in\s+the\s+next\s+video|follow\s+for\s+more)\b", re.I),
     "SCRIPT_GOODBYE_CLIFF", "low",
     "Verbal farewell triggers final-20s retention cliffs — bridge directly into the next problem or end on the payoff."),
]
SCRIPT_UNROUNDED_NUM_RE = re.compile(r"(?:\$\d[\d,]*\.\d{2}\b|\$?\b\d{1,3}(?:,\d{3})+(?:\.\d+)?\b)")

B2C_AD_PATTERNS = [
    (re.compile(
        r"\b(?:(?:cures?|heals?|treats?|eliminates?)\s+(?:acne|rosacea|eczema|insomnia|anxiety|depression|inflammation|chronic\s+\w+|wrinkles?|aging)"
        r"|clinically\s+repairs?"
        r"|repairs?\s+collagen"
        r"|anti[\s-]inflammatory"
        r"|stimulates?\s+(?:cell|collagen)\s+(?:renewal|regeneration)"
        r"|repairs?\s+your\s+sleep\s+cycle"
        r"|cosmeceuticals?)\b",
        re.I,
    ),
     "REG_FDA_DRUG_CLAIM", "blocker",
     "FDA cosmetic/supplement drug-trigger phrasing (§ 201(g)(1) / FTC Health CARSE) — anchor in appearance or sensory routine unless backed by human RCTs on exact formula."),
    (re.compile(r"\b(?:results\s+(?:not|may\s+not\s+be)\s+typical|individual\s+results\s+may\s+vary)\b", re.I),
     "REG_ATYPICAL_DISCLAIMER", "medium",
     "Weak FTC typicality disclaimer does not cure unsubstantiated atypical results — show generally expected outcomes."),
]

META_PERSONAL_ATTR_RE = re.compile(
    r"(?:\b(?:are|do)\s+you\s+(?:have|tired\s+of|struggling\s+with|suffering\s+from|buried\s+in|dealing\s+with)"
    r"|(?:^|[.!?]\s+)(?:tired\s+of|struggling\s+with|suffering\s+from|buried\s+in|dealing\s+with))\s+"
    r"(?:acne|insomnia|anxiety|depression|chronic\s+\w+|debt|bankruptcy|hair\s+loss|weight|belly\s+fat|eczema|rosacea|migraines?|back\s+pain|credit\s+card\s+debt)\b",
    re.I,
)

CLICKBAIT_TEASER_RE = re.compile(
    r"\b(?:you\s+won't\s+believe\s+(?:#\d+|what\s+happens?\s+next)|this\s+one\s+weird\s+trick|doctors\s+hate\s+(?:this|him|her))\b",
    re.I,
)

CRISIS_PATTERNS = [
    (re.compile(
        r"\b(?:service\s+anomaly|platform\s+experience|upstream\s+configuration\s+variance|re-?accommodat(?:e|ing|ed)"
        r"|(?:apologize|sorry)\s+for\s+any\s+inconvenience|worked\s+tirelessly\s+around\s+the\s+clock|reinforce\s+staff\s+procedures)\b",
        re.I,
    ),
     "CRISIS_DEFENSIVE_EUPHEMISM", "high",
     "Defensive crisis euphemism erodes trust (Lewicki/SCCT) — state the plain operational failure, UTC scope, automatic remedy, and verifiable systemic fix."),
    (re.compile(r"\b(?:isolated\s+incident|minor\s+inconvenience|limited\s+impact|hypothetical\s+(?:risk|exposure))\b", re.I),
     "CRISIS_MINIMIZING_ADJECTIVE", "medium",
     "Minimizing adjective carries SEC Item 1.05 / trust-collapse risk — replace with exact verified numerator, denominator, and UTC window."),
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
    "cpp", "c", "php", "swift", "kt", "kotlin", "bash", "sh", "shell", "zsh", "curl", "console",
}
SHELL_LANGS = {"bash", "sh", "shell", "zsh", "curl", "console"}
DOCS_ELLIPSIS_RE = re.compile(r"(?://\s*\.\.\.|/\*\s*\.\.\.|#\s*\.\.\.\s*(?:init|setup|rest|your|snip|omitted|todo|configure))", re.I)
DOCS_UNPINNED_LATEST_RE = re.compile(r"\b(?:npm\s+install|pnpm\s+add|yarn\s+add|npx|pip\s+install|docker\s+pull)\s+[^\n]*?(?:@latest|:latest)\b", re.I)
DOCS_PARSE_ERR_MSG_RE = re.compile(r"\.(?:message|detail)\.(?:includes|indexOf|match|startsWith)\(")
DOCS_REL_PARENT_LINK_RE = re.compile(r"\]\(\.\./")
AGENTS_PROHIBITIVE_RE = re.compile(r"^(?:You\s+must\s+not|Never|Do\s+not|Don't)\b", re.I)
AGENTS_POSITIVE_ALT_RE = re.compile(
    r"(?:\b(?:instead|rather\s+than|prefer)\b|[.;—–:]\s*(?:use|prefer|run|write|keep|return|replace|put|store|read|check|verify|always|call|import)\b)",
    re.I,
)

COPULA_AVOIDANCE_RE = re.compile(
    r"\b(?:serves\s+as\s+a|stands\s+as\s+a|acts\s+as\s+a|represents\s+a\s+(?:pivotal|crucial|key|fundamental))\b",
    re.I,
)

# Register-specific subsets of WEAK_LEXICAL_TELLS that are legitimate in scholarly or grant prose
GRANT_PROTECTED_WORDS = {"transformative", "comprehensive", "pivotal", "crucial"}
ACADEMIC_PROTECTED_WORDS = {"robust", "comprehensive", "crucial"}

# Universal acronyms + common ALL-CAPS English emphasis words that do not require inline expansion
COMMON_ACRONYMS = {
    "API", "APIs", "URL", "URLs", "URI", "HTTP", "HTTPS", "SQL", "HTML", "CSS", "JSON", "YAML", "XML",
    "CLI", "SDK", "SDKs", "UI", "UX", "AI", "LLM", "LLMs", "SEO", "GEO", "AEO", "CRO", "PR", "PRs",
    "CI", "CD", "AWS", "GCP", "VPC", "CPU", "GPU", "RAM", "SSD", "OS", "ID", "IDs", "IP", "DNS", "TLS",
    "SSL", "SSH", "JWT", "SSO", "SAML", "SCIM", "CSV", "PDF", "PNG", "SVG", "GIF", "UTC", "MD", "MDX",
    "DOM", "CSR", "SSR", "CDN", "WAF", "RFC", "RFCs", "ADR", "ADRs", "PRD", "PRDs", "QA", "OK", "FAQ",
    "FAQs", "CTA", "CTAs", "CTV", "B2B", "B2C", "PLG", "ROI", "KPI", "KPIs", "SLA", "SLAs",
    "SLO", "SLOs", "CRM", "ERP", "GA4", "GSC", "CTR", "TCO", "SOC", "HIPAA", "BAA", "FTC", "HHS", "OCR",
    "WCAG", "AICPA", "MIT", "GPL", "USA", "UK", "EU", "US", "EN", "ZH", "FR", "DE", "IT", "HR", "VP",
    "CTO", "CEO", "CFO", "PM", "PMM", "SME", "ICP", "TOC", "H1", "H2", "H3", "H4", "P0", "P1", "P2",
    "PASS", "FAIL", "READY", "BLOCKED", "TODO", "TBD", "FIXME", "TK", "NEED", "GAP", "MODE", "TARGET",
    "SUMMARY", "CLAIM", "AREA", "FIX", "VERIFY", "CODE", "TCP", "UDP", "REST", "GRPC", "ORM",
    "NPM", "JSX", "TSX", "AST", "IDE", "EOF", "UTF", "BOM", "ANSI", "ASCII", "POSIX", "REGEX",
    "NSF", "NIH", "PI", "IEEE", "APA", "DOI", "ISBN", "POV", "TIL", "HN", "DM", "DMs", "TL", "DR",
    "AIO", "AIOs", "TOFU", "BOFU", "MOFU", "JTBD", "ACV", "ARR", "MRR", "SQLs", "MQL", "CVV", "CID",
    "ZIP", "SAP", "HMRC", "S3", "WAL", "GC", "RLHF", "TOEFL", "AA", "AAA", "EXCEEDS", "MEETS",
    "PARTLY_MEETS", "DOES_NOT_MEET", "NOT_ASSESSED", "MEASURED", "SHOWN", "SOURCED", "OPINION",
    "UNVERIFIED", "SCRIPT", "FIDELITY", "DRIFT", "SOURCE", "INFERRED", "CURRENT", "STALE", "UNKNOWN",
    "DRAFT", "REVIEW", "EDIT", "YES", "NO", "NOT", "AND", "THE", "FOR", "ALL", "ANY", "NEW", "OLD",
    "ONE", "TWO", "MAX", "MIN", "AVG", "RAW", "DRY", "RUN", "SET", "GET", "PUT", "POST", "HEAD",
    "README", "SKILL", "AGENTS", "CLAUDE", "VOICE", "STYLE", "GPT", "SRE", "SERP", "CFR",
    "APV", "AVD", "UGC", "PDP", "PDPs", "RSA", "RSAs", "ROAS", "CPA", "CPM", "CPC", "CPI", "LTV",
    "VOC", "FDA", "NAD", "MOCRA", "APR", "SCCT", "SCQA", "MECE", "BLUF", "RAPID", "DACI", "DARE",
    "DRI", "SOW", "SOWs", "MSA", "DPA", "RFP", "RFPs", "RFI", "FOMU", "FUD", "GAAP", "LOI", "LOIs",
    "EBIT", "NPV", "EBITDA", "SEC", "DOJ", "FRCP", "FRE", "PSLRA", "CETU", "NDA", "NDAs", "PII",
    "ABA", "TTFHW", "MCP", "RAG", "BCD", "SPA", "SSG", "DITA", "VLM", "VLMs", "ESM", "UUID", "HMAC",
    "SHA", "WPM", "SVO", "RCT", "RCTs", "OKR", "OKRs", "TAM", "NPS", "CSAT", "TTY", "RPS", "ETC",
    "USD", "EUR", "GBP", "INR", "RBI", "SEBI", "FCA", "IRDAI", "NRR", "GRR", "CAC", "BYOAI", "NDJSON",
    "RLS", "EOL", "OAI", "TTFT", "CVR", "ETA", "ETAs", "DPO", "NLP", "EDI", "SVP", "COO",
    "CMO", "CPO", "CISO", "SWE", "YOY", "MOM", "QOQ", "APAC", "EMEA", "LATAM", "TED", "NPR", "BBC",
    "WSJ", "NYT", "HBR", "PNAS", "CHI", "ACL", "ICSE", "NAACL", "EMNLP", "COLM", "JCR", "JPSP", "AMJ",
    "ACM", "IBM", "BCG", "PMI", "MDN", "IETF", "ISO", "GDPR", "CCPA", "OWASP", "CVE", "SBOM", "SLSA",
    "YKK", "WTP", "RBAC", "CMS", "MJS", "CJS", "SD", "RR",
    # Common ALL-CAPS English emphasis words
    "NEVER", "ONLY", "ONCE", "FIRST", "BEFORE", "AFTER", "ALWAYS", "MUST", "STOP", "NOTE", "READ",
    "KEEP", "NONE", "ZERO", "BOTH", "EACH", "HERE", "THIS", "THAT", "WITH", "FROM", "INTO", "OVER",
    "LAST", "NEXT", "REAL", "TRUE", "FALSE", "OPEN", "FREE", "FULL", "FAST", "GOOD", "BEST", "WARN",
    "INFO", "HIGH", "LOW", "MORE", "LESS", "MOST", "SOME", "ELSE", "WHEN", "WHAT", "WHY", "HOW",
    "WHO", "WHERE", "JUST", "EVEN", "ALSO", "VERY", "MUCH", "WELL", "DONE", "WAIT", "LEFT", "RIGHT",
    "BACK", "DOWN", "ONTO", "UPON", "JOB",
}

INTERNAL_ANCHOR_RE = re.compile(r"\[[^\]]+\]\(#([A-Za-z0-9_-]+)\)")
ACRONYM_RE = re.compile(r"\b([A-Z]{3,6})\b(?!\.(?:md|mdx|txt|py|ts|js|json|yaml|yml|toml|sh)\b)")


def _mask_inline_code(line: str) -> str:
    return INLINE_CODE_RE.sub(" ", line)


def _github_slug(heading_text: str) -> str:
    """Generate GitHub-flavored Markdown heading anchor slug (preserving consecutive hyphens)."""
    # Strip markdown links [label](url) -> label
    cleaned = re.sub(r"\[([^\]]+)\]\([^)]+\)", r"\1", heading_text)
    cleaned = re.sub(r"[`*_~]", "", cleaned).strip().lower()
    cleaned = re.sub(r"[^\w\s-]", "", cleaned)
    return cleaned.replace(" ", "-")


# Hedge / scope / absolute tokens for edit fidelity checks
# Note: "about" and "around" are prepositions before nouns ("about indexes", "around the clock");
# they are counted as hedges ONLY when quantifying a number via QUANT_APPROX_HEDGE_RE.
HEDGE_WORDS = {
    "approximately", "roughly", "nearly", "almost", "most",
    "many", "some", "several", "often", "typically", "usually", "generally",
    "sometimes", "rarely", "partially", "largely", "mainly", "primarily",
    "may", "might", "could", "can", "suggests", "suggest", "indicates",
    "indicate", "appears", "appear", "tends", "tend", "likely", "unlikely",
    "possibly", "potentially", "up to", "at least", "at most", "caveat",
    "estimated", "directional", "observational", "self-reported", "annual",
}
QUANT_APPROX_HEDGE_RE = re.compile(
    r"\b(about|around)\s+(?:[$€£]\s?\d|\d|(?:one|two|three|four|five|six|seven|eight|nine|ten|half|a\s+(?:dozen|hundred|thousand|million|billion))\b)"
)

ABSOLUTE_WORDS = {
    "always", "never", "every", "all", "none", "nobody", "everyone",
    "proves", "proven", "guarantees", "guaranteed", "eliminates",
    "impossible", "undeniably", "completely", "100%",
}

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
# Markdown parsing & masking
# ---------------------------------------------------------------------------

def _mask_markdown(text: str) -> dict[str, Any]:
    """Split markdown into masked prose lines while tracking code blocks, frontmatter, and headings."""
    lines = text.splitlines()

    # Only treat line 1 `---` as YAML frontmatter if a closing `---`/`...` exists later
    has_closed_frontmatter = (
        len(lines) >= 3
        and lines[0].strip() == "---"
        and any(l.strip() in ("---", "...") for l in lines[1:])
    )
    in_frontmatter = False
    in_fence = False
    fence_char = ""
    fence_len = 0
    fence_start = 0
    fence_lang = ""
    fence_lines: list[str] = []

    prose_lines: list[tuple[int, str]] = []  # (1-based line_no, masked line)
    headings: list[tuple[int, int, str]] = []  # (line_no, level, raw heading text)
    code_blocks: list[dict[str, Any]] = []
    bullet_lines: list[tuple[int, str]] = []

    for idx, raw in enumerate(lines, start=1):
        stripped = raw.strip()

        if idx == 1 and has_closed_frontmatter:
            in_frontmatter = True
            continue
        if in_frontmatter:
            if stripped in ("---", "..."):
                in_frontmatter = False
            continue

        # Fenced code blocks (``` or ~~~)
        m_fence = re.match(r"^\s*(`{3,}|~{3,})(.*)$", raw)
        if m_fence:
            marker = m_fence.group(1)
            info = m_fence.group(2).strip()
            if not in_fence:
                in_fence = True
                fence_char = marker[0]
                fence_len = len(marker)
                fence_start = idx
                fence_lang = info.split()[0] if info else ""
                fence_lines = []
            elif marker[0] == fence_char and len(marker) >= fence_len and not info:
                max_col = max((len(l) for l in fence_lines), default=0)
                code_blocks.append({
                    "start_line": fence_start,
                    "end_line": idx,
                    "lang": fence_lang,
                    "line_count": len(fence_lines),
                    "max_col": max_col,
                    "lines": list(fence_lines),
                })
                in_fence = False
            else:
                fence_lines.append(raw)
            continue

        if in_fence:
            fence_lines.append(raw)
            continue

        # Skip blockquotes (quoted source text must not trigger author prose flags)
        if stripped.startswith(">"):
            continue

        # Track headings (and mask inline code inside headings before appending to prose_lines)
        m_h = re.match(r"^(#{1,6})\s+(.+?)\s*#*$", stripped)
        if m_h:
            raw_h = m_h.group(2).strip()
            headings.append((idx, len(m_h.group(1)), raw_h))
            prose_lines.append((idx, _mask_inline_code(raw_h)))
            continue

        # Track bullets
        m_b = re.match(r"^\s*(?:[-*+]|\d+\.)\s+(.+)$", raw)
        if m_b:
            bullet_lines.append((idx, m_b.group(1)))

        prose_lines.append((idx, _mask_inline_code(raw)))

    return {
        "raw_lines": lines,
        "prose_lines": prose_lines,
        "headings": headings,
        "code_blocks": code_blocks,
        "bullet_lines": bullet_lines,
    }


def _split_sentences(text: str) -> list[str]:
    """Lightweight sentence splitter resistant to common abbreviations, decimals, and closing quotes."""
    protected = re.sub(r"\b(e\.g|i\.e|vs|Dr|Mr|Ms|Mrs|Prof|Fig|Eq|St|Jr|Sr|No|Vol|Ch)\.", r"\1<DOT>", text)
    protected = re.sub(r"(\d)\.(\d)", r"\1<DOT>\2", protected)
    parts = re.split(r"(?:(?<=[.!?])|(?<=[.!?][\"'”’\)\]]))\s+(?=[A-Z0-9\"'“\(\[])", protected.strip())
    return [p.replace("<DOT>", ".").strip() for p in parts if len(re.findall(r"[A-Za-z0-9]+", p)) >= 2]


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
    """Scan a single Markdown/text document for mechanical prose, hygiene, legal, and rhythm receipts."""
    surface_key = surface if surface in SURFACE_BUDGETS else "general"
    budget = SURFACE_BUDGETS[surface_key]
    parsed = _mask_markdown(text)
    raw_lines = parsed["raw_lines"]
    prose_lines = parsed["prose_lines"]
    headings = parsed["headings"]
    heading_line_nos = {ln for ln, _, _ in headings}
    code_blocks = parsed["code_blocks"]
    bullet_lines = parsed["bullet_lines"]

    issues: list[dict[str, Any]] = []

    def add(severity: str, code: str, line: int, message: str, snippet: str = "") -> None:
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
            add("low", "CODE_LONG_SNIPPET", cb["start_line"],
                f"Code snippet is {cb['line_count']} lines (budget <= {budget['code_max_lines']}); trim or fold boilerplate.")
        if "code_max_cols" in budget and cb["max_col"] > budget["code_max_cols"]:
            add("low", "CODE_WIDE_LINES", cb["start_line"],
                f"Code snippet reaches {cb['max_col']} columns (budget <= {budget['code_max_cols']}).")
        if surface_key == "docs" and lang_l in CODE_LANGS:
            cb_lines = cb.get("lines", [])
            for offset, c_line in enumerate(cb_lines, start=1):
                if DOCS_ELLIPSIS_RE.search(c_line):
                    add("high", "DOCS_ELLIPSIS_CODE", cb["start_line"] + offset,
                        "Code snippet uses ellipsis placeholder (`// ...`) — inline runnable code or fold boilerplate (Sohan/Meng).", c_line.strip())
                if DOCS_PARSE_ERR_MSG_RE.search(c_line):
                    add("medium", "DOCS_PARSE_ERROR_MESSAGE", cb["start_line"] + offset,
                        "Example parses human error message/detail text — branch on machine-readable `code`/`type` instead (RFC 9457).", c_line.strip())
                if lang_l in SHELL_LANGS and DOCS_UNPINNED_LATEST_RE.search(c_line):
                    add("low", "DOCS_UNPINNED_LATEST", cb["start_line"] + offset,
                        "Unpinned `@latest`/`:latest` install command invites version drift — pin an exact semver/tag.", c_line.strip())
            if lang_l in SHELL_LANGS:
                for cmd_offset, cmd in _join_shell_commands(cb_lines):
                    if not re.search(r"(?:^|[;&|]\s*)curl\b", cmd):
                        continue
                    has_mutating = bool(
                        re.search(r"(?:-X|--request)\s*(?:POST|PUT|PATCH)\b", cmd)
                        or (
                            re.search(r"(?:^|\s)(?:-d|--data|--data-raw|--data-binary)\b", cmd)
                            and not re.search(r"(?:^|\s)(?:-G|--get)\b", cmd)
                        )
                    )
                    if has_mutating and not re.search(r"Content-Type\s*:|(?:^|\s)--json\b", cmd, re.I):
                        add("high", "DOCS_CURL_NO_CONTENT_TYPE", cb["start_line"] + cmd_offset,
                            "Mutating `curl` example omits `Content-Type` header (Sohan et al.: 14/15 devs omitted it without an example).", cmd)

    # 3. Line-level scans on masked non-quoted prose
    for ln, line in prose_lines:
        s = line.strip()
        if not s:
            continue

        for pat, desc in CHAT_RESIDUE_PATTERNS:
            m = pat.search(s)
            if m:
                add("blocker", "LLM_RESIDUE", ln, desc, m.group(0))

        m_unres = UNRESOLVED_MARKER_RE.search(s)
        if m_unres:
            add("high", "UNRESOLVED_MARKER", ln,
                f"Unresolved placeholder/gap marker `{m_unres.group(0)}` — resolve before publishing.", s)

        if surface_key != "fiction":
            for pat, code, sev, msg in COMPLIANCE_LEGAL_PATTERNS:
                m = pat.search(s)
                if m:
                    add(sev, code, ln, msg, m.group(0))

            m_weasel = WEASEL_ATTRIBUTION_RE.search(s)
            if m_weasel:
                add("medium", "WEASEL_ATTRIBUTION", ln,
                    f"Unattributed claim `{m_weasel.group(0)}` — name the source/study/sample or delete.", s)

        m_link = GENERIC_LINK_RE.search(s)
        if m_link:
            add("medium", "GENERIC_LINK_ANCHOR", ln,
                f"Non-descriptive link anchor `{m_link.group(0)}` fails WCAG 2.2 SC 2.4.4/2.4.9; name the destination.", s)

        if surface_key in ("docs", "ux", "copy", "blog", "email", "general"):
            for pat, code, sev, msg in INCLUSIVE_DIFFICULTY_PATTERNS:
                m = pat.search(s)
                if m:
                    add(sev, code, ln, msg, m.group(0))

        # Surface-specific deterministic checks (script, b2c, ad, crisis, exec, pr, docs)
        if surface_key == "script":
            for pat, code, sev, msg in SCRIPT_PATTERNS:
                m = pat.search(s)
                if m:
                    add(sev, code, ln, msg, m.group(0))
            for m_unr in SCRIPT_UNROUNDED_NUM_RE.finditer(s):
                if _is_unrounded_spoken_number(m_unr.group(0)):
                    add("low", "SCRIPT_UNROUNDED_NUMBER", ln,
                        f"Exact large/decimal figure `{m_unr.group(0)}` taxes echoic memory aloud — round verbally unless exact digits carry the punchline.", s)
                    break

        if surface_key in ("b2c", "ad"):
            for pat, code, sev, msg in B2C_AD_PATTERNS:
                m = pat.search(s)
                if m:
                    add(sev, code, ln, msg, m.group(0))
        if surface_key == "ad":
            m_pa = META_PERSONAL_ATTR_RE.search(s)
            if m_pa:
                add("high", "REG_META_PERSONAL_ATTR", ln,
                    f"Asserts viewer medical/financial condition (`{m_pa.group(0)}`) — violates Meta Personal Attributes policy; pivot to first-person narrative or routine.", s)
        if surface_key in ("b2c", "ad", "social", "blog"):
            m_cb = CLICKBAIT_TEASER_RE.search(s)
            if m_cb:
                add("medium", "CLICKBAIT_VAGUE_TEASER", ln,
                    f"Vague clickbait formatting (`{m_cb.group(0)}`) hurts credibility most on accurate content — use a bounded, specific curiosity gap.", s)

        if surface_key == "crisis":
            for pat, code, sev, msg in CRISIS_PATTERNS:
                m = pat.search(s)
                if m:
                    add(sev, code, ln, msg, m.group(0))
        if surface_key in ("exec", "copy"):
            m_fud = EXEC_FUD_RE.search(s)
            if m_fud:
                add("medium", "EXEC_FUD_PRESSURE", ln,
                    f"Artificial urgency/FUD (`{m_fud.group(0)}`) backfires 84% of the time on risk-anxious B2B buyers (JOLT) — use gated risk reversal.", s)
        if surface_key == "exec":
            m_sow = EXEC_ELASTIC_SOW_RE.search(s)
            if m_sow:
                add("medium", "EXEC_ELASTIC_SOW_PHRASE", ln,
                    f"Elastic scope phrase (`{m_sow.group(0)}`) invites scope creep — name explicit deliverables and Out-of-Scope exclusions.", s)
        if surface_key in ("exec", "crisis", "pr", "academic"):
            m_sn = SMALL_N_PCT_RE.search(s)
            if m_sn:
                add("low", "EXEC_SMALL_N_PERCENT", ln,
                    f"Percentage over small denominator (`{m_sn.group(0)}`, n < 20) — lead with raw count ('3 of 4').", s)
        if surface_key == "pr":
            m_pr = PR_PITCH_CLICHE_RE.search(s)
            if m_pr:
                add("medium", "PR_PITCH_CLICHE", ln,
                    f"Journalist-filter / AI-pitch red flag (`{m_pr.group(0)}`) — lead with verifiable news or original data in plain AP style.", s)
        if surface_key == "docs":
            m_rel = DOCS_REL_PARENT_LINK_RE.search(s)
            if m_rel:
                add("low", "DOCS_RELATIVE_PARENT_LINK", ln,
                    "Relative parent doc link `../` breaks during moves/migrations — prefer absolute `/...` paths (Cloudflare link CI).", s)

        if locale.lower().startswith("en") and surface_key != "fiction":
            for pat, code, sev, msg in STRUCTURAL_SLOP_PATTERNS:
                m = pat.search(s)
                if m:
                    add(sev, code, ln, msg, m.group(0))
            m_cop = COPULA_AVOIDANCE_RE.search(s)
            if m_cop:
                add("low", "COPULA_AVOIDANCE", ln,
                    f"Pretentious copula swap `{m_cop.group(0)}` — prefer plain 'is' or a concrete action verb.", s)

    # 4. Heading repeated in immediately following body sentence (skipping subheadings)
    line_map = dict(prose_lines)
    for h_ln, _lvl, h_txt in headings:
        h_words = [w.lower() for w in _word_tokens(h_txt) if len(w) > 3]
        if not h_words:
            continue
        for nxt in range(h_ln + 1, h_ln + 4):
            if nxt in heading_line_nos:
                break
            cand = line_map.get(nxt, "").strip()
            if cand:
                first_sent = _split_sentences(cand)[0] if _split_sentences(cand) else cand
                first_words = [w.lower() for w in _word_tokens(first_sent)[:6]]
                overlap = [w for w in h_words if w in first_words]
                if len(overlap) >= min(2, len(h_words)) and first_sent.lower().startswith(h_txt.lower().split()[0]):
                    add("low", "HEADING_ECHO", nxt,
                        f"Opening sentence echoes heading '{h_txt}' — start with the concrete point instead.", first_sent)
                break

    # 5. Uniform bold-lead bullet walls (`- **Lead:** ...` or `- **Lead**: ...`)
    bold_threshold = 6 if surface_key == "docs" else 4
    bold_lead_run: list[int] = []
    for idx, (ln, btxt) in enumerate(bullet_lines):
        is_bold_lead = bool(re.match(r"^\*\*[^*]{2,50}(?::\*\*|\*\*:)\s+", btxt))
        prev_ln = bullet_lines[idx - 1][0] if idx > 0 else -99
        if is_bold_lead and (not bold_lead_run or ln - prev_ln <= 2):
            bold_lead_run.append(ln)
        else:
            if len(bold_lead_run) >= bold_threshold:
                add("medium", "UNIFORM_BOLD_BULLETS", bold_lead_run[0],
                    f"{len(bold_lead_run)} consecutive `- **Bold:**` bullets — vary structure or convert causal argument to prose.")
            bold_lead_run = [ln] if is_bold_lead else []
    if len(bold_lead_run) >= bold_threshold:
        add("medium", "UNIFORM_BOLD_BULLETS", bold_lead_run[0],
            f"{len(bold_lead_run)} consecutive `- **Bold:**` bullets — vary structure or convert causal argument to prose.")

    # 6. Cluster-gated weak lexical AI tells (>=3 hits, >=2 distinct within 200 words)
    all_prose_with_lines: list[tuple[int, str]] = []
    for ln, line in prose_lines:
        for tok in _word_tokens(line):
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

        reported_windows: set[int] = set()
        for i, (pos, ln, _w) in enumerate(hit_positions):
            window_hits = [h for h in hit_positions[i:] if h[0] - pos <= 200]
            distinct = sorted({h[2] for h in window_hits})
            if len(window_hits) >= 3 and len(distinct) >= 2:
                bucket = pos // 150
                if bucket not in reported_windows:
                    reported_windows.add(bucket)
                    add("medium", "LEXICAL_SLOP_CLUSTER", ln,
                        f"Cluster of {len(window_hits)} weak AI-register words within 200 words ({', '.join(distinct[:6])}).")

    # 7. Em-dash density (contextual, never a blind 0-ban on long prose)
    joined_prose = "\n".join(l for _, l in prose_lines)
    em_dash_count = joined_prose.count("—") + len(re.findall(r"\s--\s", joined_prose))
    em_dash_per_1k = round((em_dash_count / max(total_words, 1)) * 1000, 2)
    if "em_dash_max" in budget and em_dash_count > budget["em_dash_max"]:
        add("low", "EM_DASH_BUDGET", 1,
            f"Found {em_dash_count} em dashes in `{surface_key}` surface (budget <= {budget['em_dash_max']}).")
    elif "em_dash_per_1k" in budget and total_words >= 150 and em_dash_per_1k > budget["em_dash_per_1k"]:
        add("low", "EM_DASH_DENSITY", 1,
            f"High em-dash density ({em_dash_count} in {total_words} words = {em_dash_per_1k}/1k words; cap <= {budget['em_dash_per_1k']}/1k).")

    # 8. Paragraphs, sentence rhythm & flat-cadence 5-sentence runs (reset across headings/code blocks)
    paragraphs: list[tuple[int, int, str]] = []  # (start_line, end_line, text)
    cur_start = 0
    cur_buf: list[str] = []
    prev_ln = -10
    for ln, line in prose_lines:
        s = line.strip()
        if (
            not s
            or s.startswith("|")
            or ln in heading_line_nos
            or re.match(r"^\s*(?:[-*+]|\d+\.)\s+", raw_lines[ln - 1])
        ):
            if cur_buf:
                paragraphs.append((cur_start, prev_ln, " ".join(cur_buf)))
                cur_buf = []
            continue
        if not cur_buf or ln - prev_ln > 1:
            if cur_buf:
                paragraphs.append((cur_start, prev_ln, " ".join(cur_buf)))
            cur_start = ln
            cur_buf = [s]
        else:
            cur_buf.append(s)
        prev_ln = ln
    if cur_buf:
        paragraphs.append((cur_start, prev_ln, " ".join(cur_buf)))

    # Also check UX / Script sentence budget on bullet items
    if "max_sentence_words" in budget:
        sent_code = "SCRIPT_LONG_SENTENCE" if surface_key == "script" else "UX_LONG_SENTENCE"
        sent_label = "spoken breath-unit" if surface_key == "script" else "UX"
        for b_ln, b_txt in bullet_lines:
            masked_b = _mask_inline_code(b_txt)
            for sent in _split_sentences(masked_b):
                wc = len(_word_tokens(sent))
                if wc > budget["max_sentence_words"]:
                    add("medium", sent_code, b_ln,
                        f"Sentence is {wc} words ({sent_label} budget <= {budget['max_sentence_words']}).", sent)

    # AGENTS.md / CLAUDE.md empirical checks (Gloaguen 2026 / Tsuchida Nov 2026)
    src_basename = Path(source).name.upper() if source != "<stdin>" else ""
    if surface_key == "docs" and src_basename in {"AGENTS.MD", "CLAUDE.MD"}:
        if len(raw_lines) > 200:
            add("medium", "AGENTS_INIT_BLOAT", 1,
                f"`{Path(source).name}` is {len(raw_lines)} lines (>200) — auto-generated `/init` bloat lowered solve rates in 5/8 configs and added +20–23% cost (Gloaguen 2026).")
        for h_ln, _lvl, h_txt in headings:
            if re.search(r"^(?:directory|repository|folder)\s+structure$", h_txt.strip(), re.I):
                add("medium", "AGENTS_INIT_BLOAT", h_ln,
                    f"Heading `{h_txt}` looks like an auto-generated `/init` directory tree — cut discoverable trees and keep only non-discoverable commands, invariants, and local doc pointers.")
        for b_ln, b_txt in bullet_lines:
            clean_b = _mask_inline_code(re.sub(r"^\*\*[^*]+\*\*:?\s*", "", b_txt.strip()))
            if AGENTS_PROHIBITIVE_RE.search(clean_b) and not AGENTS_POSITIVE_ALT_RE.search(clean_b):
                add("low", "AGENTS_PROHIBITIVE_NO_REPLACEMENT", b_ln,
                    "Purely prohibitive agent rule without a positive replacement (Tsuchida Nov 2026: 17.3% vs 71.6% compliance) — state what to use/do instead and backstop in CI.", clean_b)

    all_sent_lengths: list[int] = []
    # Check flat cadence within contiguous prose blocks (breaking across headings or code blocks)
    run_start = -1
    run_len = 0
    prev_para_end = -1
    for p_start, p_end, p_txt in paragraphs:
        if prev_para_end != -1:
            crossed_boundary = any(prev_para_end < h_ln < p_start for h_ln in heading_line_nos) or any(
                prev_para_end < cb["start_line"] < p_start for cb in code_blocks
            )
            if crossed_boundary:
                if run_len >= 5:
                    add("low", "FLAT_CADENCE_RUN", run_start,
                        f"{run_len} consecutive sentences all land in 14–23 words — vary sentence length for human rhythm.")
                run_len = 0
        p_words = len(_word_tokens(p_txt))
        if "max_para_words" in budget and p_words > budget["max_para_words"]:
            add("low", "LONG_PARAGRAPH", p_start,
                f"Paragraph is {p_words} words (target <= {budget['max_para_words']} for `{surface_key}`).")
        for sent in _split_sentences(p_txt):
            wc = len(_word_tokens(sent))
            all_sent_lengths.append(wc)
            if "max_sentence_words" in budget and wc > budget["max_sentence_words"]:
                sent_code = "SCRIPT_LONG_SENTENCE" if surface_key == "script" else "UX_LONG_SENTENCE"
                sent_label = "spoken breath-unit" if surface_key == "script" else "UX"
                add("medium", sent_code, p_start,
                    f"Sentence is {wc} words ({sent_label} budget <= {budget['max_sentence_words']}).", sent)
            if 14 <= wc <= 23:
                if run_len == 0:
                    run_start = p_start
                run_len += 1
            else:
                if run_len >= 5:
                    add("low", "FLAT_CADENCE_RUN", run_start,
                        f"{run_len} consecutive sentences all land in 14–23 words — vary sentence length for human rhythm.")
                run_len = 0
        prev_para_end = p_end
    if run_len >= 5:
        add("low", "FLAT_CADENCE_RUN", run_start,
            f"{run_len} consecutive sentences all land in 14–23 words — vary sentence length for human rhythm.")

    sent_mean = round(statistics.mean(all_sent_lengths), 1) if all_sent_lengths else 0.0
    sent_stdev = round(statistics.stdev(all_sent_lengths), 1) if len(all_sent_lengths) >= 2 else 0.0

    # 9. Democratic equal-length H2 subsections check (>=4 H2 sections with CV < 0.12)
    h2_indices = [(ln, txt) for ln, lvl, txt in headings if lvl == 2]
    section_word_counts: list[int] = []
    if len(h2_indices) >= 4:
        for i, (start_ln, _txt) in enumerate(h2_indices):
            end_ln = h2_indices[i + 1][0] if i + 1 < len(h2_indices) else len(raw_lines) + 1
            sec_words = sum(len(_word_tokens(l)) for ln, l in prose_lines if start_ln < ln < end_ln)
            if sec_words >= 40:
                section_word_counts.append(sec_words)
        if len(section_word_counts) >= 4:
            mean_s = statistics.mean(section_word_counts)
            cv = statistics.stdev(section_word_counts) / mean_s if mean_s > 0 else 1.0
            if cv < 0.12:
                add("low", "SYMMETRIC_SUBSECTIONS", h2_indices[0][0],
                    f"All {len(section_word_counts)} H2 sections have nearly identical length (CV={cv:.2f}, counts={section_word_counts}) — allocate depth unevenly by argument weight.")

    # 10. Hero H1 and subhead budget check
    if surface_key == "hero":
        h1s = [(ln, txt) for ln, lvl, txt in headings if lvl == 1]
        for ln, txt in h1s:
            wc = len(_word_tokens(txt))
            if wc > budget["h1_max_words"]:
                add("medium", "HERO_H1_LONG", ln, f"Hero H1 is {wc} words (target 6–12 words; max {budget['h1_max_words']}).", txt)
            # First paragraph immediately after H1 is treated as subhead
            for p_start, _p_end, p_txt in paragraphs:
                if p_start > ln:
                    sub_wc = len(_word_tokens(p_txt))
                    if sub_wc > budget["subhead_max_words"]:
                        add("medium", "HERO_SUBHEAD_LONG", p_start,
                            f"Hero subhead is {sub_wc} words (target <= {budget['subhead_max_words']} words).", p_txt)
                    break

    # 11. Broken internal Markdown #heading anchor links (masked non-quoted prose, including zero-heading docs)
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
                add("medium", "BROKEN_INTERNAL_ANCHOR", ln,
                    f"Internal anchor link `#{m_anc.group(1)}` does not match any heading slug in this file.", m_anc.group(0))

    # 12. Anaphora stacks (3+ consecutive sentences in one paragraph starting with the exact same 2 words)
    for p_start, _p_end, p_txt in paragraphs:
        sents = _split_sentences(p_txt)
        if len(sents) < 3:
            continue
        starters = [" ".join(_word_tokens(s)[:2]).lower() for s in sents]
        run = 1
        for i in range(1, len(starters)):
            if starters[i] and starters[i] == starters[i - 1]:
                run += 1
                if run == 3:
                    add("low", "ANAPHORA_STACK", p_start,
                        f"3+ consecutive sentences open with `{starters[i]}` — vary sentence openings unless deliberate rhetorical emphasis.")
            else:
                run = 1

    # 13. Undefined ALL-CAPS acronyms on first use (docs, blog, academic, grant)
    if surface_key in ("docs", "blog", "academic", "grant"):
        seen_acronyms: set[str] = set()
        for ln, line in prose_lines:
            for m_ac in ACRONYM_RE.finditer(line):
                ac = m_ac.group(1)
                if ac in COMMON_ACRONYMS or ac in seen_acronyms:
                    continue
                defined_here = bool(
                    re.search(rf"\(\s*{re.escape(ac)}\s*\)", line)
                    or re.search(rf"\b{re.escape(ac)}\s*\([A-Za-z][^)]{{3,}}\)", line)
                )
                seen_acronyms.add(ac)
                if not defined_here:
                    add("low", "UNDEFINED_ACRONYM", ln,
                        f"Acronym `{ac}` is used without an inline expansion on first mention (verify audience familiarity).", ac)

    # 14. Proper-noun / concrete-number specificity metric per 300 words
    concrete_numbers = len(re.findall(r"\b\d+(?:[.,]\d+)?(?:%|ms|s|KB|MB|GB|TB|K|M|B|x)?\b", joined_prose))
    proper_like = len(re.findall(r"(?<=[a-z,]\s)[A-Z][A-Za-z0-9.+-]{2,}", joined_prose))
    specificity_per_300 = round(((concrete_numbers + proper_like) / max(total_words, 1)) * 300, 1)
    if total_words >= 300 and surface_key in ("copy", "b2c", "exec", "crisis", "pr", "blog", "docs", "academic") and specificity_per_300 < 2.0:
        add("medium", "LOW_CONCRETE_SPECIFICITY", 1,
            f"Very low concrete anchor density ({specificity_per_300} proper nouns/numbers per 300 words) — ground prose in specific tools, numbers, dates, or versions.")

    sev_counts = {k: 0 for k in ("blocker", "high", "medium", "low", "info")}
    for iss in issues:
        sev_counts[iss["severity"]] = sev_counts.get(iss["severity"], 0) + 1

    metrics_payload: dict[str, Any] = {
        "words": total_words,
        "sentences": len(all_sent_lengths),
        "paragraphs": len(paragraphs),
        "headings": len(headings),
        "code_blocks": len(code_blocks),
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
    if path.is_file():
        return scan_text(path.read_text(encoding="utf-8", errors="replace"), source=str(path), surface=surface, locale=locale)

    files = sorted(
        p for p in path.rglob("*")
        if p.is_file() and p.suffix.lower() in {".md", ".mdx", ".txt", ".rst"}
        and not any(part.startswith(".") or part in {"node_modules", "dist", "build"} for part in p.relative_to(path).parts)
    )
    results = [
        scan_text(f.read_text(encoding="utf-8", errors="replace"), source=str(f.relative_to(path)), surface=surface, locale=locale)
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
        "surface": surface,
        "files_scanned": len(results),
        "summary": totals,
        "files": results,
        "issues": all_issues,
    }


# ---------------------------------------------------------------------------
# Edit-fidelity invariant prover
# ---------------------------------------------------------------------------

# Word-char units take trailing \b; symbol units (% / ×) do not; unary +/- captured only when not preceded by \w
NUMBER_UNIT_RE = re.compile(
    r"(?:(?<!\w)[+-])?(?:[$€£]\s?)?\b\d+(?:,\d{3})*(?:\.\d+)?(?:\s*(?:%|×|(?:ms|s|sec|min|hr|hrs|hours|days|KB|MB|GB|TB|K|M|B|x)\b))?"
)
URL_RE = re.compile(r"https?://[^\s\)\]>\"']+")
CITATION_RE = re.compile(
    r"\\cite[a-z]*(?:\[[^\]]*\])*\{[^}]+\}"
    r"|\[(?:\d+(?:\s*[-,]\s*\d+)*)\]"
    r"|\([A-Z][A-Za-z-]+(?:\s+(?:&|and)\s+[A-Z][A-Za-z-]+|\s+et\s+al\.)?,?\s+\d{4}[a-z]?\)"
)
STRAIGHT_QUOTE_RE = re.compile(r'"([^"\n]+)"')
SMART_QUOTE_RE = re.compile(r"“([^”\n]+)”")


def _strip_fenced_code(text: str) -> str:
    """Remove fenced code blocks before prose invariant extraction (keeps blockquotes intact)."""
    out: list[str] = []
    in_fence = False
    fence_char = ""
    fence_len = 0
    for raw in text.splitlines():
        m = re.match(r"^\s*(`{3,}|~{3,})(.*)$", raw)
        if m:
            marker, info = m.group(1), m.group(2).strip()
            if not in_fence:
                in_fence = True
                fence_char, fence_len = marker[0], len(marker)
            elif marker[0] == fence_char and len(marker) >= fence_len and not info:
                in_fence = False
            continue
        if not in_fence:
            out.append(raw)
    return "\n".join(out)


def _extract_invariants(text: str) -> dict[str, Any]:
    non_code = _strip_fenced_code(text)
    code_spans = sorted(set(m.group(2).strip() for m in INLINE_CODE_RE.finditer(non_code)))
    prose_only = INLINE_CODE_RE.sub(" ", non_code)

    nums = sorted(set(m.group(0).strip() for m in NUMBER_UNIT_RE.finditer(prose_only)))
    urls = sorted(set(m.group(0).rstrip(".,;:") for m in URL_RE.finditer(non_code)))
    cites = sorted(set(m.group(0) for m in CITATION_RE.finditer(prose_only)))

    quotes_found: set[str] = set()
    for m in STRAIGHT_QUOTE_RE.finditer(prose_only):
        q = m.group(1).strip()
        if len(q) >= 12:
            quotes_found.add(q)
    for m in SMART_QUOTE_RE.finditer(prose_only):
        q = m.group(1).strip()
        if len(q) >= 12:
            quotes_found.add(q)
    quotes = sorted(quotes_found)

    low = prose_only.lower()
    hedge_counts = {w: len(re.findall(rf"(?<!\w){re.escape(w)}(?!\w)", low)) for w in HEDGE_WORDS}
    for m_q in QUANT_APPROX_HEDGE_RE.finditer(low):
        kw = m_q.group(1)
        hedge_counts[kw] = hedge_counts.get(kw, 0) + 1
    hedge_counts = {k: v for k, v in hedge_counts.items() if v > 0}
    abs_counts = {w: len(re.findall(rf"(?<!\w){re.escape(w)}(?!\w)", low)) for w in ABSOLUTE_WORDS}
    abs_counts = {k: v for k, v in abs_counts.items() if v > 0}

    return {
        "numbers": nums,
        "urls": urls,
        "citations": cites,
        "quotes": quotes,
        "code_spans": code_spans,
        "hedges": hedge_counts,
        "absolutes": abs_counts,
        "words": len(_word_tokens(prose_only)),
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
