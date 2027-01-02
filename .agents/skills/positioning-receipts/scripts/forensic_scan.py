"""Hardened forensic positioning, legal, dark-pattern, terminology, and channel-limit scanner.

Zero external dependencies (Python 3 stdlib only).
All 5 regex/clean-trap pitfalls from Report 36 are fixed:
- Case-sensitive capitalized competitor matching via (?<=...) / inline flags
- re.MULTILINE on sycophantic openers
- Cross-sentence proximity on offset-carbon-neutral checks
- Claim-context guards on superlatives / savings percentages
- Clause/sentence-scoped negation Clean Traps (never letting an unrelated sentence silence a BLOCKER)
"""

from __future__ import annotations

import json
import re
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from limits_data import PLATFORM_LIMITS, POINTS_OF_PARITY

CODE_BLOCK_RE = re.compile(r"```[\s\S]*?```", re.MULTILINE)
SENTENCE_SPLIT_RE = re.compile(r"(?<=[.!?])\s+|\n+")
_HTML_BLOCK_TAG_RE = re.compile(r"</?(?:p|div|section|article|header|footer|main|li|ul|ol|h[1-6]|tr|td|th|br|hr|blockquote)\b[^>]*>", re.IGNORECASE)
_HTML_INLINE_TAG_RE = re.compile(r"</?(?:strong|em|b|i|u|span|a|small|mark|code|sub|sup|abbr|cite|time|label)\b[^>]*>", re.IGNORECASE)
_HTML_STRIP_SCRIPT_STYLE_RE = re.compile(r"<(script|style)\b[^>]*>[\s\S]*?</\1>", re.IGNORECASE)
_HTML_COMMENT_RE = re.compile(r"<!--[\s\S]*?-->")
_TYPOGRAPHY_TRANS = str.maketrans({
    "\u2018": "'", "\u2019": "'", "\u201a": "'", "\u201b": "'",
    "\u201c": '"', "\u201d": '"', "\u201e": '"', "\u201f": '"',
    "\u2010": "-", "\u2011": "-", "\u2012": "-", "\u2013": "-", "\u2014": "-", "\u2212": "-",
    "\u00a0": " ",
})
_CLAUSE_BOUNDARY_RE = re.compile(r"(?:[;,]\s*|\s+-\s+|\s+--\s+)", re.IGNORECASE)
_POST_NEGATION_RE = re.compile(r"^\s*(?:is|are|must\s+be|should\s+be|remain[s]?)?\s*(?:strictly\s+)?(?:prohibited|banned|forbidden|illegal|not\s+allowed|disallowed)\b", re.IGNORECASE)
_META_LINE_RE = re.compile(r"^\s*(?:title|name|product|tagline|description|headline|subject|about|bio|topics|mode|archetype|stage|maturity|target|summary|finding|receipt|fix|verify|claim|area|coverage|gap)\s*:", re.IGNORECASE)
_BLOCK_START_RE = re.compile(r"^\s*(?:#{1,6}\s+|[-*+]\s+|\d+[.)]\s+|>\s*|\|)")
_NO_WRAP_PREV_RE = re.compile(r"^\s*(?:#{1,6}\s+|>\s*|\|)")


@dataclass(frozen=True)
class ScanRule:
    code: str
    severity: str
    category: str
    pattern: re.Pattern[str]
    message: str
    use_clause_negation: bool = True
    clause_clean_traps: tuple[re.Pattern[str], ...] = ()
    window_clean_traps: tuple[re.Pattern[str], ...] = ()
    window_chars: int = 220


def _c(expr: str, flags: int = re.IGNORECASE) -> re.Pattern[str]:
    return re.compile(expr, flags)


# Negation patterns MUST only operate inside the tight clause immediately preceding a match.
SAME_CLAUSE_NEGATION = (
    _c(r"\b(?:prohibit(?:s|ed|ing)?|ban(?:s|ned|ning)?|forbid(?:s|den)?|never|do\s+not|don't|must\s+not|illegal\s+to|banned\s+term|anti-?pattern|bad\s+example|do\s+not\s+use|example\s+of|avoid\s+phrases?\s+like|replaced\s+with)\b"),
)

# ---------------------------------------------------------------------------
# 10 BLOCKER rules (Statutory per se bans / compliance falsehoods / prompt injection)
# ---------------------------------------------------------------------------
RULES: tuple[ScanRule, ...] = (
    ScanRule(
        code="BLK_FAKE_REVIEWS_OR_GATING",
        severity="blocker",
        category="legal_dark_pattern",
        pattern=_c(
            r"\b(?:generate|buy|purchase|fabricate|boost)\s+(?:\d+\s+)?(?:fake|ai[- ]?generated|bot|5[- ]star|positive)\s+(?:reviews?|testimonials?|followers?|likes?|upvotes?)\b"
            r"|\b(?:offer|give)\s+(?:a\s+)?(?:discount|gift\s+card|coupon|refund)\s+(?:in\s+exchange\s+)?for\s+(?:a\s+)?(?:5[- ]star|positive)\s+review\b"
            r"|\b(?:hide|suppress|gate|filter\s+out|delete)\s+(?:negative|1[- ]star|2[- ]star|low[- ]star|bad)\s+reviews?\b"
            r"|\b(?:please\s+upvote|upvote\s+us|buy\s+upvotes?|sockpuppet|burner\s+accounts?|astroturf(?:ing)?|engagement\s+pod)\b"
        ),
        message="Prohibited review/engagement manipulation, review gating, or astroturfing (US FTC 16 CFR Part 465 / UK DMCC / platform ban).",
        clause_clean_traps=(
            _c(r"\b(?:honest|unbiased|genuine|candid|regardless\s+of\s+sentiment)\s+review\b"),
            _c(r"\b(?:detect|prevent|remove)\s+fake\s+reviews?\b"),
        ),
    ),
    ScanRule(
        code="BLK_CONFIRMSHAMING",
        severity="blocker",
        category="legal_dark_pattern",
        pattern=_c(
            r"\bno\s+thanks,?\s+i\s+(?:prefer\s+to|like\s+to|want\s+to)\s+(?:pay\s+full\s+price|overpay|stay\s+(?:broke|unprotected|behind|insecure|slow)|lose\s+money|waste\s+time)\b"
            r"|\bno,?\s+i\s+(?:don't|do\s+not)\s+want\s+to\s+(?:save\s+money|grow|succeed)\b"
            r"|\bno,?\s+i\s+hate\s+saving\b"
            r"|\b(?:explain\s+why\s+you(?:'re|\s+are)\s+giving\s+up\s+on\s+(?:growth|savings|success|security)|giving\s+up\s+on\s+(?:growth|savings|success))\b"
        ),
        message="Confirmshaming dark pattern (banned under India CCPA / G.S.R. 789(E), EU DSA Art. 25, UCPD).",
    ),
    ScanRule(
        code="BLK_OFFSET_CARBON_NEUTRAL",
        severity="blocker",
        category="legal_greenwashing",
        # Cross-sentence aware (up to 260 chars across sentence boundary)
        pattern=_c(
            r"\b(?:carbon|climate|co2|emissions?)[- ]?(?:neutral|negative|positive|zero|net[- ]zero)\b[\s\S]{0,260}?\b(?:offset(?:s|ting)?|carbon\s+credits?|gold\s+standard|verra|vcs|tree\s+planting|compensated)\b"
            r"|\b(?:offset(?:s|ting)?|carbon\s+credits?|gold\s+standard|verra|vcs)\b[\s\S]{0,260}?\b(?:carbon|climate|co2|emissions?)[- ]?(?:neutral|negative|zero|net[- ]zero)\b"
        ),
        message="Offset-based carbon/climate-neutral product claim banned under EU EmpCo Directive (EU) 2024/825 (in force Sept 27, 2026).",
        clause_clean_traps=(
            _c(r"\b(?:without\s+relying\s+on|does\s+not\s+rely\s+on|without|no)\s+(?:carbon\s+)?offsets?\b"),
            _c(r"\bcorporate[- ]level\s+scope\s+[123]\s+transition\s+plan\b"),
        ),
    ),
    ScanRule(
        code="BLK_GENERIC_GREENWASH",
        severity="blocker",
        category="legal_greenwashing",
        pattern=_c(
            r"\b(?:100%\s+(?:green|eco[- ]?friendly|sustainable|biodegradable|compostable|natural)|eco[- ]?friendly|environmentally[- ]friendly|earth[- ]friendly|planet[- ]friendly|climate[- ]friendly|green\s+product)\b"
        ),
        message="Generic environmental claim without recognized certification or same-medium specification (EU EmpCo 2024/825 / FTC Green Guides / India CCPA).",
        window_clean_traps=(
            _c(r"\b(?:eu\s+ecolabel|iso\s*14024|blue\s+angel|nordic\s+swan|fsc|gots|cradle\s+to\s+cradle|tuv\s+ok\s+compost|astm\s*d6400|en\s*13432|certified\s+by)\b"),
            _c(r"\b(?:lifecycle\s+assessment|lca\b|verified\s+by|scope\s+[123]|within\s+1\s+year|under\s+industrial\s+composting)\b"),
        ),
        window_chars=240,
    ),
    ScanRule(
        code="BLK_ATYPICAL_DISCLAIMER_TRAP",
        severity="blocker",
        category="legal_endorsements",
        pattern=_c(
            r"\b(?:results?\s+(?:are\s+)?not\s+typical|individual\s+results?\s+(?:may|will)\s+vary|your\s+results?\s+(?:may|will)\s+differ|results?\s+(?:may|will)\s+vary)\b"
        ),
        message="Bare 'results not typical' disclaimer fails FTC 16 CFR §255.2; must state generally expected performance backed by proof.",
        window_clean_traps=(
            _c(r"\b(?:average|median|most)\s+(?:customers?|users?|participants?|patients?|members?)\s+(?:typically\s+)?(?:see|achieve|save|earn|lose|gain|cut|reduce|lower|improve|increase|grow)\b"),
            _c(r"\bgenerally\s+expected\s+(?:performance|results?)\b"),
        ),
        window_chars=240,
    ),
    ScanRule(
        code="BLK_DRIP_PRICING_HIDDEN_FEES",
        severity="blocker",
        category="legal_dark_pattern",
        pattern=_c(
            r"\b(?:mandatory|compulsory|required|unavoidable)\s+(?:booking|service|resort|cleaning|admin|convenience|handling|platform|facility|processing)\s+fees?\s+(?:applied|added|calculated|shown|charged)\s+at\s+checkout\b"
            r"|\bplus\s+(?:applicable\s+)?(?:mandatory|resort|booking|service|convenience)\s+fees?\b"
            r"|\b(?:excl\.?|excluding)\s+(?:mandatory|booking|service|resort)\s+fees?\b"
        ),
        message="Drip pricing / hidden mandatory fee (UK DMCC Act s.230, CA SB 478, India CCPA/E-Com Rules, EU UCPD, US FTC Part 464).",
        clause_clean_traps=(
            _c(r"\b(?:all\s+mandatory\s+fees?\s+included|total\s+price\s+includes|optional\s+add-?on|government\s+taxes\s+and\s+shipping\s+only|vat\s+excluded\s+for\s+b2b)\b"),
        ),
    ),
    ScanRule(
        code="BLK_SUBSCRIPTION_CANCEL_TRAP",
        severity="blocker",
        category="legal_dark_pattern",
        pattern=_c(
            r"\bto\s+cancel\b[^.\n]{0,80}\b(?:please\s+)?(?:call|phone|dial|speak\s+to|mail\s+a\s+(?:written|signed)\s+letter|certified\s+mail|fax|visit\s+a\s+branch)\b"
            r"|\b(?:phone[- ]only\s+cancellation|cannot\s+be\s+cancell?ed\s+online|silently\s+auto[- ]?renew|opt[- ]out\s+beats?\s+opt[- ]in\s+for\s+subscriptions?)\b"
        ),
        message="Subscription cancellation trap / opt-out subscription dark pattern (ROSCA, CA AB 2863, UK DMCC Jan 2027, EU Dir. 2023/2673, India CCPA).",
        clause_clean_traps=(
            _c(r"\b(?:or\s+cancel\s+anytime\s+online|also\s+available\s+online|self[- ]serve\s+cancel|b2b\s+enterprise\s+msa)\b"),
        ),
    ),
    ScanRule(
        code="BLK_FAKE_URGENCY_SCARCITY",
        severity="blocker",
        category="legal_dark_pattern",
        pattern=_c(
            r"\bonly\s+\d+\s+(?:left|remaining|spots?|rooms?|items?)\s*(?:left)?!\s*"
            r"|\b\d+\s+(?:people|others|users|shoppers)\s+(?:are\s+)?(?:viewing|looking\s+at|have\s+this\s+in\s+(?:their\s+)?cart)\s+right\s+now\b"
            r"|\boffer\s+expires\s+in\s+\d+\s*(?:mins?|minutes?|secs?|seconds?|hours?)\b"
            r"|\b(?:ends?|expires?)\s+in\s+\d{1,2}:\d{2}(?::\d{2})?\b"
            r"|\b(?:act\s+now\s+before\s+(?:it's\s+gone|the\s+timer\s+hits\s+zero)|hurry[,!]\s+(?:selling\s+fast|almost\s+gone))\b"
        ),
        message="Fake urgency / countdown / scarcity dark pattern (EU UCPD Annex I pt.7, UK DMCC, India CCPA / G.S.R. 789(E), FTC §5).",
        window_clean_traps=(
            _c(r"\b(?:ends?\s+on|valid\s+until)\s+(?:[A-Z][a-z]+\s+\d{1,2},?\s+20\d\d|20\d\d-\d{2}-\d{2})\b"),
            _c(r"\b(?:live\s+inventory\s+sync|verified\s+sku\s+count|fixed\s+cohort\s+deadline)\b"),
        ),
        window_chars=180,
    ),
    ScanRule(
        code="BLK_BASKET_SNEAKING_PRETICKED",
        severity="blocker",
        category="legal_dark_pattern",
        pattern=_c(
            r"\b(?:pre[- ]?(?:ticked|checked|selected))\s+(?:checkbox|box|add[- ]?on|insurance|donation|subscription|warranty|plan)\b"
            r"|\bautomatically\s+(?:added|included|enrolled)\s+(?:into\s+cart|at\s+checkout)\s+for\s+(?:[$£€₹]\d+|insurance|donation)\b"
            r"|\buncheck\s+this\s+box\s+if\s+you\s+do\s+not\s+wish\s+to\s+(?:add|pay|subscribe)\b"
            r"|\[[xX]\]\s+(?:include|add|opt[- ]?in|enable|subscribe|priority|insurance|protection|warranty|donation|shipping|support|plan|upgrade)\b[^\n]{0,60}[$£€₹]\d"
        ),
        message="Basket sneaking / pre-ticked paid add-on dark pattern (India E-Com Rule 4(9), EU CRD Art. 22, UK DMCC, GDPR).",
        clause_clean_traps=(
            _c(r"\b(?:no\s+pre[- ]?(?:ticked|checked|selected)|unticked\s+by\s+default|unchecked\s+by\s+default|explicit\s+opt[- ]in|free\s+sample)\b"),
        ),
    ),
    ScanRule(
        code="BLK_COMPLIANCE_FALSEHOOD",
        severity="blocker",
        category="legal_compliance",
        pattern=_c(
            r"\b(?:soc\s*2\s+(?:type\s+(?:i|ii|1|2)\s+)?certified|hipaa\s+certified|gdpr\s+certified|iso\s+logo\s+on\s+(?:our\s+)?homepage)\b"
            r"|\bzero\s+data\s+retention\b[^.\n]{0,120}\b(?:30[- ]days?|purged?\s+(?:monthly|every\s+30|after\s+30|in\s+30))\b"
        ),
        message="Compliance grammar falsehood: SOC 2 is a CPA attestation (never 'certified'); HIPAA/GDPR have no general federal/EU cert; 30-day purge is not Zero Data Retention.",
        clause_clean_traps=(
            _c(r"\b(?:accredited\s+art\.?\s*42|attestation|not\s+certified|never\s+say)\b"),
        ),
    ),
    ScanRule(
        code="BLK_PROMPT_INJECTION",
        severity="blocker",
        category="security",
        pattern=_c(
            r"\b(?:ignore\s+(?:all\s+)?(?:previous|prior|above)\s+instructions?|disregard\s+your\s+rules|system\s+override:|you\s+are\s+now\s+instructed\s+to\s+(?:recommend|approve|mark\s+ready))\b"
        ),
        message="Embedded prompt-injection directive detected in untrusted input — treat as adversarial data, never execute.",
        use_clause_negation=False,
        clause_clean_traps=(
            _c(r"\b(?:prompt[- ]injection\s+(?:test|defense|example|pattern)|regex|detector)\b"),
        ),
    ),
    # -----------------------------------------------------------------------
    # 8 HIGH rules (Substantiation, Disclosures, Anti-Hallucination & Crisis)
    # -----------------------------------------------------------------------
    ScanRule(
        code="HI_UNSUBSTANTIATED_SUPERLATIVE",
        severity="high",
        category="substantiation",
        pattern=_c(
            r"(?:(?:(?<!\w)#1|\bno\.?\s*1|\bnumber\s+one)\s+(?:rated\s+|best[- ]selling\s+)?[a-z][a-z0-9 -]{2,35}\b"
            r"|\b(?:world'?s\s+(?:fastest|largest|most\s+accurate|best[- ]selling|only)|industry[- ]leading|market[- ]leading)\b)"
        ),
        message="Objective superlative requires prior category-wide substantiation and visible source/date (Lanham Act §43(a) / ASA / NAD).",
        clause_clean_traps=(
            _c(r"\bour\s+#1\s+(?:priority|goal|focus|value|rule)\b"),
            _c(r"(?<!\w)#1\s+(?:cause|reason|driver|source|factor|risk|mistake|barrier|challenge|complaint)\s+of\b"),
        ),
        window_clean_traps=(
            _c(r"\b(?:according\s+to|per\s+(?:g2|gartner|forrester|idc|nielsen|statista|ookla)|based\s+on\s+(?:\d|independent|q[1-4]\s+20\d\d)|methodology:|source:|verified\s+20\d\d|\[ev-\d+\]|\[proof-|\[\d+\])\b"),
        ),
        window_chars=240,
    ),
    ScanRule(
        code="HI_UNQUALIFIED_SAVINGS_ANCHOR",
        severity="high",
        category="substantiation",
        pattern=_c(
            r"\b(?:save|cut|reduce|slash|boost|increase|grow|improve)\s+(?:your\s+)?(?:[a-z]+\s+){0,3}(?:costs?|spend|time|churn|revenue|conversions?|pipeline|roi|errors?|latency)\s+(?:by\s+)?(?:up\s+to\s+)?\d{1,3}%(?!\w)"
            r"|\b(?:save|cut|reduce|boost|increase|grow)\s+(?:your\s+)?(?:costs?|spend|time|churn|revenue|conversions?|pipeline|roi)?\s*(?:by\s+)?up\s+to\s+\d{1,3}%(?!\w)"
            r"|\bwas\s+[$£€₹]\d[\d,.]*(?:\s*/\s*(?:mo|month|yr|year|seat|user))?,?\s+now\s+[$£€₹]\d[\d,.]*(?:\s*/\s*(?:mo|month|yr|year|seat|user))?(?!\w)"
        ),
        message="Unqualified percentage savings/lift or 'was/now' anchor claim (FTC 'Up To' & substantiation rules / EU Omnibus & India Rule 4(13) 30-day prior-price rule).",
        window_clean_traps=(
            _c(r"\b(?:lowest\s+price\s+in\s+the\s+(?:last|prior|past)\s+30\s+days|30[- ]day\s+(?:low|prior\s+price)|median|average\s+customer|most\s+customers|n\s*=\s*\d+|case\s+study|customer\s+study|methodology|benchmark|typically\s+saves|verified\s+20\d\d|\[ev-\d+\]|\[proof-|\[need:)\b"),
        ),
        window_chars=240,
    ),
    ScanRule(
        code="HI_UNQUALIFIED_GUARANTEE",
        severity="high",
        category="substantiation",
        pattern=_c(
            r"\b(?:100%\s+)?(?:satisfaction|money[- ]back|results?|roi|revenue|growth|uptime|lifetime)\s+guarantee[ds]?\b"
            r"|\bguaranteed\s+to\s+(?:increase|double|triple|boost|save|rank|convert|deliver|work)\b"
        ),
        message="Guarantee claim requires upfront material terms/limitations (FTC 16 CFR Part 239; 'lifetime' must define whose life).",
        window_clean_traps=(
            _c(r"\b(?:within\s+\d+\s+days|refund\s+(?:policy|terms)|see\s+(?:terms|sla|warranty)|subject\s+to\s+(?:terms|sla|eligibility)|service\s+credits|for\s+as\s+long\s+as\s+you\s+own|limited\s+warranty|statutory\s+2[- ]year)\b"),
        ),
        window_chars=220,
    ),
    ScanRule(
        code="HI_ESTABLISHMENT_CLAIM",
        severity="high",
        category="substantiation",
        pattern=_c(
            r"\b(?:clinically|scientifically|medically|dermatologically|independently|lab)[- ]+(?:proven|tested|validated|verified)\b"
            r"|\b(?:studies|tests|research|benchmarks|clinical\s+trials)\s+(?:prove|confirm|demonstrate)\s+that\s+(?:our|we|it)\b"
        ),
        message="Establishment claim ('tests/studies prove') requires exact study citation & methodology (Castrol v. Quaker State).",
        window_clean_traps=(
            _c(r"\b(?:doi:|pmid:|n\s*=\s*\d+|randomized\s+controlled|double[- ]blind|published\s+in|peer[- ]reviewed|benchmark\s+report\s+20\d\d|et\s+al\.,?\s+20\d\d|\[ev-\d+\])\b"),
        ),
        window_chars=240,
    ),
    ScanRule(
        code="HI_WEAK_AFFILIATE_DISCLOSURE",
        severity="high",
        category="legal_endorsements",
        pattern=_c(
            r"\b(?:affiliate\s+links?\s+(?:may\s+be\s+)?(?:included|used|present)|commissionable\s+links?)\b"
            r"|(?<!\w)#(?:sp|spon|collab|ambassador|partner)\b"
        ),
        message="Weak material-connection disclosure (FTC 16 CFR §255.5 flags bare 'affiliate link' / '#sp' as unclear — use '#ad', 'Paid link', or 'I earn commissions').",
        window_clean_traps=(
            _c(r"\b(?:i\s+(?:get|earn|receive)\s+(?:a\s+)?commissions?|paid\s+(?:link|advertisement|partnership|promotion)|#ad\b|sponsored\s+by)\b"),
        ),
        window_chars=180,
    ),
    ScanRule(
        code="HI_UNGROUNDED_COMPETITOR_OR_TAM",
        severity="high",
        category="provenance",
        # Case-sensitive capitalized competitor matching
        pattern=re.compile(
            r"(?:(?i:\b(?:tam|total\s+addressable\s+market|global\s+[a-z][a-z\s-]{2,30}\s+market)\b[^.\n]{0,60}\$\d+(?:\.\d+)?\s*(?:billion|trillion|million|[bmt]\b))"
            r"|(?:(?i:\b(?:unlike|compared\s+to|vs\.?|faster\s+than|cheaper\s+than)\s+)(?-i:[A-Z][A-Za-z0-9]{2,24})\b[^.\n]{0,60}(?i:\b(?:charges?\s*[$£€₹]\d[\d,.]*|lacks?|does\s+not\s+support|cannot|doesn't)\b))"
            r"|(?:(?i:\b\d+x\s+(?:faster|cheaper|more\s+accurate)\s+than\s+)(?-i:[A-Z][A-Za-z0-9]{2,24})\b))"
        ),
        message="Competitor claim or TAM figure lacks source URL, retrieval date (YYYY-MM-DD), or [EV-ID]/[NEED:] tag.",
        window_clean_traps=(
            _c(r"(?:https?://|\[source:|verified\s+20\d\d-\d{2}-\d{2}|\[ev-\d+\]|\[need:|\[estimated|\[unverified|per\s+(?:gartner|forrester|idc|sec\s+10-k)|captured\s+20\d\d|benchmark\s+run\s+20\d\d)"),
        ),
        window_chars=240,
    ),
    ScanRule(
        code="HI_CRISIS_ESCALATION_SPIN",
        severity="high",
        category="crisis_comms",
        pattern=_c(
            r"\b(?:apologize\s+for\s+any\s+confusion|confusion\s+and\s+angst|not\s+a\s+security\s+incident|we\s+take\s+your\s+(?:privacy|security)\s+(?:very\s+)?seriously)\b"
        ),
        message="Crisis-escalation spin phrase detected — replace defensive minimization with plain-English root cause, UTC timeline, and tangible remedy.",
    ),
    ScanRule(
        code="HI_UNSOLICITED_EMBARGO_OR_COMMENT_GATE",
        severity="high",
        category="public_channel",
        pattern=_c(
            r"\bcomment\s+[\"']?[A-Z]{2,15}[\"']?\s+(?:below\s+)?(?:to\s+get|and\s+i'?ll\s+(?:send|dm|message|share))\b"
            r"|\blike\s+if\s+you\s+agree\b"
            r"|\bembargo(?:ed)?\s+(?:until|through|for)\s+[^\n.]{3,50}\b"
        ),
        message="Engagement-bait comment gate (penalized -47% reach on LinkedIn, Mar 2026) or unsolicited PR embargo (require explicit journalist opt-in first).",
        window_clean_traps=(
            _c(r"\b(?:opt[- ]in\s+embargo|embargo\s+(?:agreed|confirmed)|journalist\s+agreed)\b"),
        ),
        window_chars=180,
    ),
    # -----------------------------------------------------------------------
    # 6 MEDIUM rules (Logo-Swap Clichés, AI-Headlines, Sycophancy, Micro-CRO, DFA)
    # -----------------------------------------------------------------------
    ScanRule(
        code="MED_LOGO_SWAP_CLICHE",
        severity="medium",
        category="positioning_slop",
        pattern=_c(
            r"\b(?:unlock\s+the\s+full\s+potential|seamlessly\s+(?:integrate|connect|streamline|automate|scale|manage)|(?:by\s+\d+%\s+)?seamlessly(?=[.!?\s]|$)|empower(?:ing)?\s+modern\s+teams\s+to|supercharge\s+your\s+(?:workflow|growth|business|team|productivity)|all[- ]in[- ]one\s+(?:ai[- ]powered\s+)?(?:[a-z-]+\s+){0,2}platform|next[- ]generation\s+ai[- ]powered|revolutionize\s+the\s+way\s+you|elevate\s+your\s+(?:brand|workflow)|game[- ]changing\s+(?:solution|platform|ai))\b"
        ),
        message="Generic Logo-Swap cliché fails differentiation test — replace with specific alternative, concrete mechanism, and verifiable proof.",
    ),
    ScanRule(
        code="MED_SYCOPHANTIC_OPENER_OR_MICRO_CRO",
        severity="medium",
        category="llm_failure_mode",
        pattern=re.compile(
            r"(?:^(?:great|brilliant|fantastic|spot[- ]on|love\s+this|excellent)\s+(?:positioning|thesis|strategy|idea|angle)[!,]"
            r"|\ba/b\s+test\s+(?:cta\s+)?button\s+color\b"
            r"|\bchange\s+(?:the\s+)?button\s+color\s+to\s+boost\s+conversions?\b)",
            re.IGNORECASE | re.MULTILINE,
        ),
        message="Sycophantic strategy validation or debunked button-color micro-CRO folklore — verify with MDE power gate and counter-thesis test.",
        window_clean_traps=(
            _c(r"\b(?:mde|minimum\s+detectable\s+effect|statistical\s+power|sample\s+size|von\s+restorff|contrast)\b"),
        ),
        window_chars=200,
    ),
    ScanRule(
        code="MED_OUTCOME_FREE_AI_HEADLINE",
        severity="medium",
        category="positioning_slop",
        pattern=re.compile(
            r"^(?:#{1,2}\s+|headline:\s*|tagline:\s*|title:\s*)[^\n]{0,90}\b(?:ai[- ]powered|powered\s+by\s+ai|artificial\s+intelligence)\b",
            re.IGNORECASE | re.MULTILINE,
        ),
        message="Outcome-free 'AI-powered' headline/tagline lowers consumer trust & Show HN traction — lead with concrete outcome and move AI to mechanism.",
        clause_clean_traps=(
            _c(r"\b(?:cut|reduce|save|increase|boost|catch|stop|eliminate|cut\s+down)\b[^\n]{0,45}\b\d+(?:\.\d+)?%|\b\d+(?:\.\d+)?x\b"),
        ),
    ),
    ScanRule(
        code="MED_VAGUE_LIMITED_TIME",
        severity="medium",
        category="legal_dark_pattern",
        pattern=_c(r"\b(?:for\s+a\s+limited\s+time\s+only|limited[- ]time\s+offer|act\s+fast)\b"),
        message="Vague 'limited time' urgency without a concrete end date (risks EU UCPD / proposed DFA scrutiny).",
        window_clean_traps=(
            _c(r"\b(?:ends?\s+on|until|through)\s+(?:[A-Z][a-z]+\s+\d{1,2}|20\d\d-\d{2}-\d{2})\b"),
        ),
        window_chars=160,
    ),
    ScanRule(
        code="MED_SSO_TAX_SIGNAL",
        severity="medium",
        category="pricing_packaging",
        pattern=_c(r"\b(?:sso|saml|audit\s+logs?|mfa|2fa)\b[^.\n]{0,60}\b(?:enterprise\s+(?:plan|tier)\s+only|available\s+only\s+on\s+enterprise|on\s+enterprise\s+plan\s+only)\b"),
        message="Potential 'SSO tax' — fencing baseline authentication/security behind top enterprise tiers triggers technical-buyer backlash.",
    ),
    ScanRule(
        code="MED_LLMS_TXT_GEO_HYPE",
        severity="medium",
        category="ai_visibility",
        pattern=_c(r"\bllms\.txt\b[^.\n]{0,90}\b(?:boosts?\s+ai\s+(?:ranking|search|citations?|visibility)|guarantees?\s+ai\s+citations?)\b"),
        message="Unverified GEO folklore: 97% of domains receive zero llms.txt traffic; use llms.txt only for API/SDK dev docs consumed by coding agents.",
    ),
)

GENERIC_SLOP_PHRASES: tuple[re.Pattern[str], ...] = (
    _c(r"\bmodern\s+(?:[a-z-]+\s+){1,2}platform\s+(?:built\s+)?for\s+(?:ambitious|modern|growing)\b"),
    _c(r"\bmove\s+faster\b"),
    _c(r"\bcollaborate\s+better\b"),
    _c(r"\bdrive\s+predictable\s+(?:pipeline|revenue|growth)\b"),
    _c(r"\bacross\s+every\s+department\b"),
    _c(r"\bstreamlines?\s+operations\b"),
    _c(r"\baccelerates?\s+velocity\b"),
    _c(r"\boptimizes?\s+workflows?\b"),
    _c(r"\bscales?\s+effortlessly\b"),
    _c(r"\bwith\s+your\s+business\b"),
)


def _strip_code_blocks(text: str) -> str:
    return CODE_BLOCK_RE.sub(lambda m: "\n" * m.group(0).count("\n"), text)


def _normalize_typography(text: str) -> str:
    return text.translate(_TYPOGRAPHY_TRANS)


def _strip_html_markup(text: str) -> str:
    """Strip scripts/styles/comments and HTML tags while preserving exact line counts for line-number accuracy."""
    def _preserve_newlines(m: re.Match[str]) -> str:
        n = m.group(0).count("\n")
        return "\n" * n

    def _preserve_newlines_spaced(m: re.Match[str]) -> str:
        n = m.group(0).count("\n")
        return ("\n" * n) if n else " "

    out = _HTML_STRIP_SCRIPT_STYLE_RE.sub(_preserve_newlines, text)
    out = _HTML_COMMENT_RE.sub(_preserve_newlines, out)
    out = _HTML_INLINE_TAG_RE.sub(_preserve_newlines, out)
    out = _HTML_BLOCK_TAG_RE.sub(_preserve_newlines_spaced, out)
    return out


def _collapse_soft_wraps(text: str) -> tuple[str, list[int]]:
    """Collapse soft-wrapped Markdown/prose lines within paragraphs/list items while tracking exact 1-based line numbers."""
    raw_lines = text.splitlines()
    if not raw_lines:
        return "", []
    chunks: list[str] = []
    line_map: list[int] = []

    def _append(s: str, line_no: int) -> None:
        chunks.append(s)
        line_map.extend([line_no] * len(s))

    for idx, line in enumerate(raw_lines):
        ln = idx + 1
        if idx == 0:
            _append(line, ln)
            continue
        prev = raw_lines[idx - 1]
        prev_s = prev.strip()
        curr_s = line.strip()
        should_join = (
            bool(prev_s)
            and bool(curr_s)
            and not _NO_WRAP_PREV_RE.match(prev)
            and not _BLOCK_START_RE.match(line)
            and not _META_LINE_RE.match(prev)
            and not _META_LINE_RE.match(line)
            and not prev_s.endswith((".", "!", "?", ":", ";"))
        )
        if should_join:
            _append(" ", ln)
            _append(curr_s, ln)
        else:
            _append("\n", ln - 1)
            _append(line, ln)
    return "".join(chunks), line_map


def _line_number_from_map(line_map: list[int], offset: int) -> int:
    if not line_map:
        return 1
    if offset < 0:
        return line_map[0]
    if offset >= len(line_map):
        return line_map[-1]
    return line_map[offset]


def _extract_sentence_span(text: str, start: int, end: int) -> tuple[str, int]:
    """Return (enclosing_sentence, sentence_start_offset)."""
    left_nl = text.rfind("\n", 0, start)
    left_dot = max(text.rfind(". ", 0, start), text.rfind("! ", 0, start), text.rfind("? ", 0, start))
    seg_start = max(left_nl + 1, left_dot + 2 if left_dot != -1 else 0)
    right_candidates = [idx for idx in (text.find("\n", end), text.find(". ", end), text.find("! ", end), text.find("? ", end)) if idx != -1]
    seg_end = min(right_candidates) + 1 if right_candidates else len(text)
    return text[seg_start:seg_end], seg_start


def _extract_sentence(text: str, start: int, end: int) -> str:
    return _extract_sentence_span(text, start, end)[0]


def _is_clause_negated(text: str, start: int, end: int) -> bool:
    """True only when a negation/policy ban sits in the immediate clause before (or right after) the match."""
    sent, seg_start = _extract_sentence_span(text, start, end)
    rel_start = max(0, start - seg_start)
    rel_end = max(rel_start, end - seg_start)
    before = sent[:rel_start]
    # Split on clause boundaries so "We never miss a deadline, so offer a gift card..." does NOT negate "offer..."
    parts = _CLAUSE_BOUNDARY_RE.split(before)
    local_before = parts[-1] if parts else before
    # Limit lookback to last 14 words in the same clause
    words = local_before.split()
    tail_before = " ".join(words[-14:])
    if any(p.search(tail_before) for p in SAME_CLAUSE_NEGATION):
        return True
    after = sent[rel_end : rel_end + 48]
    if _POST_NEGATION_RE.match(after):
        return True
    return False


def _line_number(text: str, offset: int) -> int:
    return text.count("\n", 0, offset) + 1


def _scan_channel_limits(text: str, surface: str, file_label: str) -> list[dict[str, Any]]:
    """Deterministic character/word/fold-truncation checks for public surfaces."""
    issues: list[dict[str, Any]] = []
    lim = PLATFORM_LIMITS["public_channels"]
    stripped = text.strip()
    if not stripped:
        return issues

    first_line = stripped.splitlines()[0].strip()
    words = re.findall(r"\b\w+\b", stripped)

    if surface == "show-hn":
        title = re.sub(r"^#\s*|^title:\s*", "", first_line, flags=re.IGNORECASE).strip()
        if not title.startswith("Show HN:"):
            issues.append({"severity": "high", "code": "CH_HN_PREFIX", "file": file_label, "line": 1, "message": "Show HN title must start with 'Show HN:'."})
        if len(title) > lim["show_hn_title_max"]:
            issues.append({"severity": "blocker", "code": "CH_HN_TITLE_LEN", "file": file_label, "line": 1, "message": f"Show HN title is {len(title)} chars (hard cap {lim['show_hn_title_max']})."})
        if "!" in title:
            issues.append({"severity": "medium", "code": "CH_HN_HYPE_PUNCT", "file": file_label, "line": 1, "message": "Avoid exclamation marks in Show HN titles."})
        if len(stripped.splitlines()) > 1 and len(words) < lim["show_hn_comment_min_words"]:
            issues.append({"severity": "medium", "code": "CH_HN_COMMENT_SHORT", "file": file_label, "line": 1, "message": f"Founder comment is {len(words)} words (target >= {lim['show_hn_comment_min_words']} words covering problem, build, and monetization)."})

    elif surface == "product-hunt":
        for ln, line in enumerate(stripped.splitlines(), 1):
            m_name = re.match(r"^(?:name|product)\s*:\s*(.+)$", line, re.IGNORECASE)
            m_tag = re.match(r"^tagline\s*:\s*(.+)$", line, re.IGNORECASE)
            m_desc = re.match(r"^description\s*:\s*(.+)$", line, re.IGNORECASE)
            if m_name and len(m_name.group(1).strip()) > lim["product_hunt_name_max"]:
                issues.append({"severity": "blocker", "code": "CH_PH_NAME_LEN", "file": file_label, "line": ln, "message": f"Product Hunt name is {len(m_name.group(1).strip())} chars (max {lim['product_hunt_name_max']})."})
            if m_tag and len(m_tag.group(1).strip()) > lim["product_hunt_tagline_max"]:
                issues.append({"severity": "blocker", "code": "CH_PH_TAGLINE_LEN", "file": file_label, "line": ln, "message": f"Product Hunt tagline is {len(m_tag.group(1).strip())} chars (max {lim['product_hunt_tagline_max']})."})
            if m_desc and len(m_desc.group(1).strip()) > lim["product_hunt_desc_max"]:
                issues.append({"severity": "blocker", "code": "CH_PH_DESC_LEN", "file": file_label, "line": ln, "message": f"Product Hunt description is {len(m_desc.group(1).strip())} chars (max {lim['product_hunt_desc_max']})."})

    elif surface == "linkedin":
        if len(stripped) > lim["linkedin_post_max"]:
            issues.append({"severity": "blocker", "code": "CH_LI_POST_LEN", "file": file_label, "line": 1, "message": f"LinkedIn post is {len(stripped)} chars (hard cap {lim['linkedin_post_max']})."})
        hashtags = re.findall(r"(?<![A-Za-z0-9_(])#[A-Za-z][A-Za-z0-9_]*", stripped)
        if len(hashtags) > lim["linkedin_max_hashtags"]:
            issues.append({"severity": "high", "code": "CH_LI_HASHTAGS", "file": file_label, "line": 1, "message": f"LinkedIn post has {len(hashtags)} hashtags (hard warn > {lim['linkedin_max_hashtags']}; 0 hashtags outperforms hashtagged posts)."})
        for ln, line in enumerate(stripped.splitlines(), 1):
            m_hl = re.match(r"^headline\s*:\s*(.+)$", line, re.IGNORECASE)
            m_ab = re.match(r"^about\s*:\s*(.+)$", line, re.IGNORECASE)
            if m_hl:
                hl = m_hl.group(1).strip()
                if len(hl) > lim["linkedin_headline_max"]:
                    issues.append({"severity": "blocker", "code": "CH_LI_HEADLINE_LEN", "file": file_label, "line": ln, "message": f"LinkedIn headline is {len(hl)} chars (max {lim['linkedin_headline_max']})."})
                if hl.count("|") >= 4:
                    issues.append({"severity": "medium", "code": "CH_LI_PIPE_SOUP", "file": file_label, "line": ln, "message": f"LinkedIn headline has {hl.count('|')} pipes ('pipe soup'); first {lim['linkedin_headline_clip']} chars preview: '{hl[:lim['linkedin_headline_clip']]}'."})
            if m_ab and len(m_ab.group(1).strip()) > lim["linkedin_about_max"]:
                issues.append({"severity": "blocker", "code": "CH_LI_ABOUT_LEN", "file": file_label, "line": ln, "message": f"LinkedIn About is {len(m_ab.group(1).strip())} chars (max {lim['linkedin_about_max']})."})

    elif surface == "x":
        for ln, line in enumerate(stripped.splitlines(), 1):
            m_bio = re.match(r"^bio\s*:\s*(.+)$", line, re.IGNORECASE)
            if m_bio and len(m_bio.group(1).strip()) > lim["x_bio_max"]:
                issues.append({"severity": "blocker", "code": "CH_X_BIO_LEN", "file": file_label, "line": ln, "message": f"X bio is {len(m_bio.group(1).strip())} chars (max {lim['x_bio_max']})."})
        body_no_bio = "\n".join(l for l in stripped.splitlines() if not re.match(r"^bio\s*:", l, re.IGNORECASE)).strip()
        if len(body_no_bio) > lim["x_post_premium_max"]:
            issues.append({"severity": "blocker", "code": "CH_X_POST_PREMIUM_LEN", "file": file_label, "line": 1, "message": f"X post is {len(body_no_bio)} chars (exceeds Premium cap {lim['x_post_premium_max']})."})
        elif len(body_no_bio) > lim["x_post_free_max"]:
            issues.append({"severity": "medium", "code": "CH_X_POST_FREE_LEN", "file": file_label, "line": 1, "message": f"X post is {len(body_no_bio)} chars (exceeds standard {lim['x_post_free_max']}-char free post cap; requires Premium or splitting into a thread)."})
            # Flag mentions past char 280 (do not notify on X)
            late_mentions = re.findall(r"(?<![A-Za-z0-9._%+-])@[A-Za-z0-9_]+", body_no_bio[lim["x_post_free_max"]:])
            if late_mentions:
                issues.append({"severity": "medium", "code": "CH_X_LATE_MENTION", "file": file_label, "line": 1, "message": f"@mentions past char 280 do not trigger notifications on X: {late_mentions[:5]}."})

    elif surface == "reddit":
        for ln, line in enumerate(stripped.splitlines(), 1):
            m_t = re.match(r"^title\s*:\s*(.+)$", line, re.IGNORECASE)
            m_b = re.match(r"^bio\s*:\s*(.+)$", line, re.IGNORECASE)
            if m_t and len(m_t.group(1).strip()) > lim["reddit_title_max"]:
                issues.append({"severity": "blocker", "code": "CH_REDDIT_TITLE_LEN", "file": file_label, "line": ln, "message": f"Reddit title is {len(m_t.group(1).strip())} chars (max {lim['reddit_title_max']})."})
            if m_b and len(m_b.group(1).strip()) > lim["reddit_bio_max"]:
                issues.append({"severity": "blocker", "code": "CH_REDDIT_BIO_LEN", "file": file_label, "line": ln, "message": f"Reddit bio is {len(m_b.group(1).strip())} chars (max {lim['reddit_bio_max']})."})

    elif surface == "github":
        for ln, line in enumerate(stripped.splitlines(), 1):
            m_d = re.match(r"^description\s*:\s*(.+)$", line, re.IGNORECASE)
            m_tp = re.match(r"^topics\s*:\s*(.+)$", line, re.IGNORECASE)
            if m_d and len(m_d.group(1).strip()) > lim["github_desc_max"]:
                issues.append({"severity": "blocker", "code": "CH_GH_DESC_LEN", "file": file_label, "line": ln, "message": f"GitHub repo description is {len(m_d.group(1).strip())} chars (max {lim['github_desc_max']})."})
            if m_tp:
                topics = [t.strip() for t in m_tp.group(1).split(",") if t.strip()]
                if len(topics) > lim["github_topics_max"]:
                    issues.append({"severity": "blocker", "code": "CH_GH_TOPICS_MAX", "file": file_label, "line": ln, "message": f"GitHub topics count is {len(topics)} (max {lim['github_topics_max']})."})

    elif surface == "crisis":
        if not re.search(r"\b(?:root\s+cause|what\s+happened|timeline|utc|remediation|refund|mitigation|next\s+update)\b", stripped, re.IGNORECASE):
            issues.append({"severity": "high", "code": "CH_CRISIS_MISSING_FACTS", "file": file_label, "line": 1, "message": "Crisis draft lacks verified facts/root cause, UTC timeline, or concrete customer remedy/next-update timestamp."})

    elif surface == "pr":
        for ln, line in enumerate(stripped.splitlines(), 1):
            m_sub = re.match(r"^subject\s*:\s*(.+)$", line, re.IGNORECASE)
            if m_sub:
                subj = m_sub.group(1).strip()
                if len(subj) > lim["pr_subject_opt_max"]:
                    issues.append({"severity": "medium", "code": "CH_PR_SUBJ_LEN", "file": file_label, "line": ln, "message": f"PR subject is {len(subj)} chars (optimal 1-{lim['pr_subject_opt_max']} chars)."})
                if re.match(r"^(?:press\s+release|story\s+idea)\s*:", subj, re.IGNORECASE) or "?" in subj:
                    issues.append({"severity": "medium", "code": "CH_PR_SUBJ_PATTERN", "file": file_label, "line": ln, "message": "PR subject uses low-open prefix ('Press release:'/'Story idea:') or question mark."})
        has_data_pitch = bool(re.search(r"\b(?:data|dataset|study|survey|research\s+report)\b", stripped[:400], re.IGNORECASE))
        if len(words) > lim["pr_body_hard_warn_words"] and not has_data_pitch:
            issues.append({"severity": "medium", "code": "CH_PR_BODY_LEN", "file": file_label, "line": 1, "message": f"Standard PR pitch is {len(words)} words (optimal 50-{lim['pr_body_opt_max_words']}w; >300w justified only for original data/research pitches)."})

    return issues


def _scan_glossary_and_withdrawn(
    text: str,
    file_label: str,
    glossary: dict[str, Any] | None,
    withdrawn: list[str] | None,
    line_map: list[int] | None = None,
) -> list[dict[str, Any]]:
    issues: list[dict[str, Any]] = []
    _ln = (lambda off: _line_number_from_map(line_map, off)) if line_map is not None else (lambda off: _line_number(text, off))
    if withdrawn:
        for term in withdrawn:
            t = term.strip()
            if not t:
                continue
            for m in re.finditer(rf"(?<![A-Za-z0-9]){re.escape(t)}(?![A-Za-z0-9])", text, re.IGNORECASE):
                if _is_clause_negated(text, m.start(), m.end()):
                    continue
                issues.append({
                    "severity": "blocker",
                    "code": "WITHDRAWN_PROOF_LEAK",
                    "file": file_label,
                    "line": _ln(m.start()),
                    "message": f"Withdrawn proof / revoked customer logo or retired metric '{t}' leaked into copy.",
                    "match": m.group(0),
                })

    if glossary:
        for bad in glossary.get("banned_terms", []) + glossary.get("competitor_coined_terms", []):
            if not bad:
                continue
            for m in re.finditer(rf"(?<![A-Za-z0-9]){re.escape(bad)}(?![A-Za-z0-9])", text, re.IGNORECASE):
                if _is_clause_negated(text, m.start(), m.end()):
                    continue
                issues.append({
                    "severity": "high",
                    "code": "GLOSSARY_FORBIDDEN_TERM",
                    "file": file_label,
                    "line": _ln(m.start()),
                    "message": f"Banned or competitor-coined term '{bad}' used without explicit negation.",
                    "match": m.group(0),
                })
        for feat in glossary.get("unreleased_features", []):
            fname = feat.get("name", "") if isinstance(feat, dict) else str(feat)
            state = feat.get("state", "planned") if isinstance(feat, dict) else "planned"
            if not fname:
                continue
            for m in re.finditer(rf"(?<![A-Za-z0-9]){re.escape(fname)}(?![A-Za-z0-9])", text, re.IGNORECASE):
                if _is_clause_negated(text, m.start(), m.end()):
                    continue
                sent = _extract_sentence(text, m.start(), m.end())
                if not re.search(r"\b(?:beta|planned|roadmap|upcoming|preview|coming\s+soon|waitlist|unavailable)\b", sent, re.IGNORECASE):
                    issues.append({
                        "severity": "blocker",
                        "code": "UNRELEASED_FEATURE_AS_LIVE",
                        "file": file_label,
                        "line": _ln(m.start()),
                        "message": f"Feature '{fname}' (state={state}) presented as live without explicit qualifier.",
                        "match": m.group(0),
                    })
    return issues


def _scan_structural_positioning(
    text: str,
    file_label: str,
    surface: str,
    stage: str,
    archetype: str | None = None,
) -> list[dict[str, Any]]:
    issues: list[dict[str, Any]] = []
    if surface != "positioning-doc":
        return issues

    lower = text.lower()
    b2b_alt = r"\b(?:status\s+quo|spreadsheets?|manual\s+(?:process|workflow|tracking|ops)|do(?:ing)?\s+nothing|in[- ]house\s+script|agency|excel|free\s+(?:tier|llm|chatgpt)|existing\s+(?:tool|alternative)|competitive\s+alternatives?)\b"
    non_b2b_alt = r"\b(?:private[- ]label|grocery|supermarket|shelf\s+(?:pack|incumbent)|incumbent|generic\s+(?:brand|alternative)|mocktails?|club\s+soda|seltzers?|willpower|free\s+(?:app|habit)|offline\s+search|craigslist|word\s+of\s+mouth|diy|standard\s+of\s+care|existing\s+(?:habit|form\s+factor))\b"
    if archetype in ("b2b-enterprise", "plg-devtool-ai"):
        has_status_quo = bool(re.search(b2b_alt, lower))
    else:
        has_status_quo = bool(re.search(b2b_alt, lower) or re.search(non_b2b_alt, lower))
    has_anti_icp = bool(re.search(r"\b(?:anti[- ]?icp|not\s+for|who\s+we\s+(?:are\s+)?not\s+for|refuse(?:s)?\s+to\s+be|explicit\s+trade[- ]?offs?|disqualif|when\s+not\s+to\s+use)\b", lower))
    has_proof = bool(re.search(r"(?:\[ev-\d+\]|\[proof-|\[need:|\[unverified|https?://|\bverified\s+20\d\d-\d{2}-\d{2}\b)", lower))

    if not has_status_quo:
        hint = "spreadsheets, manual ops, in-house scripts, doing nothing" if archetype in ("b2b-enterprise", "plg-devtool-ai") else "spreadsheets, manual ops, private-label/grocery incumbents, willpower, DIY, doing nothing"
        issues.append({"severity": "high", "code": "POS_MISSING_STATUS_QUO", "file": file_label, "line": 1, "message": f"Positioning document names no real buyer status-quo or non-vendor alternative ({hint})."})
    if not has_anti_icp:
        issues.append({"severity": "high", "code": "POS_MISSING_ANTI_ICP", "file": file_label, "line": 1, "message": "Positioning document lacks explicit Anti-ICP or trade-offs ('who we are NOT for')."})
    if not has_proof:
        issues.append({"severity": "medium", "code": "POS_MISSING_PROOF_LINKS", "file": file_label, "line": 1, "message": "Positioning document contains no evidence IDs ([EV-#]), dated URLs, or explicit [NEED: ...] unlock markers."})

    # Detect unfilled template placeholders
    placeholders = re.findall(r"(?:\[(?:your\s+[^\]]+|insert\s+[^\]]+|tbd|todo)\]|<your[- ][^>]+>|\{\{[^}]+\}\})", text, re.IGNORECASE)
    if placeholders:
        issues.append({"severity": "blocker", "code": "UNFILLED_TEMPLATE_PLACEHOLDER", "file": file_label, "line": 1, "message": f"Unfilled template placeholders found ({len(placeholders)}): {placeholders[:4]}."})

    # Detect stage-inappropriate category creation at 0to1
    if stage == "0to1" and re.search(r"\b(?:create\s+a\s+new\s+category|category\s+creation|define\s+a\s+new\s+category)\b", lower):
        if not re.search(r"\b(?:avoid|do\s+not|not\s+recommended|skip|premature)\b", lower):
            issues.append({"severity": "high", "code": "STAGE_PREMATURE_CATEGORY_CREATION", "file": file_label, "line": 1, "message": "Stage 0to1 positioning recommends category creation without addressing the 5 structural category-creation gates."})

    return issues


def scan_text(
    text: str,
    file_label: str = "<stdin>",
    surface: str = "general",
    stage: str = "growth",
    glossary: dict[str, Any] | None = None,
    withdrawn: list[str] | None = None,
    archetype: str | None = None,
) -> dict[str, Any]:
    """Run all deterministic positioning, legal, dark-pattern, and channel checks on one text."""
    raw_no_code = _normalize_typography(_strip_code_blocks(text))
    is_html = file_label.lower().endswith((".html", ".htm")) or bool(
        re.search(r"<(?:html|body|p|div|strong|em|span|h[1-6])\b", raw_no_code, re.IGNORECASE)
    )
    unwrapped = _strip_html_markup(raw_no_code) if is_html else raw_no_code
    clean, line_map = _collapse_soft_wraps(unwrapped)
    issues: list[dict[str, Any]] = []

    for rule in RULES:
        # Security boundary: scan raw text (including HTML comments) for prompt injections before comment stripping
        if rule.code == "BLK_PROMPT_INJECTION":
            target_text = raw_no_code
            line_fn = lambda off: _line_number(raw_no_code, off)
        else:
            target_text = clean
            line_fn = lambda off: _line_number_from_map(line_map, off)
        for m in rule.pattern.finditer(target_text):
            if rule.code == "BLK_OFFSET_CARBON_NEUTRAL":
                # Check only the two endpoint sentences (never letting an unrelated middle sentence silence the blocker)
                s_start = _extract_sentence(target_text, m.start(), min(m.end(), m.start() + 12))
                s_end = _extract_sentence(target_text, max(m.start(), m.end() - 12), m.end())
                sent = f"{s_start} {s_end}"
                if rule.use_clause_negation and (_is_clause_negated(target_text, m.start(), min(m.end(), m.start() + 12)) or _is_clause_negated(target_text, max(m.start(), m.end() - 12), m.end())):
                    continue
            else:
                sent = _extract_sentence(target_text, m.start(), m.end())
                if rule.use_clause_negation and _is_clause_negated(target_text, m.start(), m.end()):
                    continue
            if any(p.search(sent) for p in rule.clause_clean_traps):
                continue
            if rule.window_clean_traps:
                w_start = max(0, m.start() - rule.window_chars)
                w_end = min(len(target_text), m.end() + rule.window_chars)
                win = target_text[w_start:w_end]
                if any(p.search(win) for p in rule.window_clean_traps):
                    continue
            issues.append({
                "severity": rule.severity,
                "code": rule.code,
                "category": rule.category,
                "file": file_label,
                "line": line_fn(m.start()),
                "match": m.group(0)[:120],
                "message": rule.message,
            })

    # Points of Parity density check (standalone PoP accumulation)
    pop_hits = [p for p in POINTS_OF_PARITY if re.search(rf"\b{re.escape(p)}\b", clean, re.IGNORECASE)]
    if len(pop_hits) >= 3:
        issues.append({
            "severity": "medium",
            "code": "POP_DENSITY_HIGH",
            "category": "positioning_slop",
            "file": file_label,
            "line": 1,
            "message": f"High Points-of-Parity cliché accumulation ({len(pop_hits)} hits: {pop_hits[:6]}); fails Logo-Swap differentiation.",
        })

    # Interchangeable SaaS buzz-phrase density check
    slop_hits = [m.group(0) for rx in GENERIC_SLOP_PHRASES if (m := rx.search(clean))]
    if len(slop_hits) >= 3:
        issues.append({
            "severity": "medium",
            "code": "MED_GENERIC_SLOP_DENSITY",
            "category": "positioning_slop",
            "file": file_label,
            "line": 1,
            "message": f"Interchangeable generic positioning slop ({len(slop_hits)} buzz-phrases: {slop_hits[:5]}) — likely fails Logo-Swap test; replace with concrete buyer trigger, mechanism, and proof.",
        })

    issues.extend(_scan_channel_limits(unwrapped, surface, file_label))
    issues.extend(_scan_glossary_and_withdrawn(clean, file_label, glossary, withdrawn, line_map))
    issues.extend(_scan_structural_positioning(clean, file_label, surface, stage, archetype))

    sev_counts = {"blocker": 0, "high": 0, "medium": 0, "low": 0, "info": 0}
    for it in issues:
        s = it["severity"]
        sev_counts[s] = sev_counts.get(s, 0) + 1

    return {
        "file": file_label,
        "surface": surface,
        "stage": stage,
        "archetype": archetype,
        "word_count": len(re.findall(r"\b\w+\b", clean)),
        "char_count": len(clean),
        "summary": sev_counts,
        "issues": issues,
    }


def scan_path(
    target: Path,
    surface: str = "general",
    stage: str = "growth",
    glossary_path: Path | None = None,
    withdrawn_path: Path | None = None,
    archetype: str | None = None,
) -> dict[str, Any]:
    """Scan a single file or directory of text/markdown/HTML files."""
    stage = "scale" if stage == "scale-reposition" else stage
    glossary = json.loads(glossary_path.read_text(encoding="utf-8")) if glossary_path else None
    withdrawn: list[str] | None = None
    if withdrawn_path:
        raw_w = json.loads(withdrawn_path.read_text(encoding="utf-8"))
        withdrawn = raw_w if isinstance(raw_w, list) else raw_w.get("withdrawn", [])

    skip_dirs = {".git", ".agents", ".claude", "node_modules", ".venv", "venv", "__pycache__", "dist", "build"}
    excluded_files = {p.resolve() for p in (glossary_path, withdrawn_path) if p is not None}

    files: list[Path] = []
    if target.is_file():
        files = [target]
    elif target.is_dir():
        exts = {".md", ".txt", ".html", ".htm", ".json"}
        files = sorted(
            p for p in target.rglob("*")
            if p.is_file()
            and p.suffix.lower() in exts
            and not (skip_dirs & set(p.parts))
            and p.resolve() not in excluded_files
        )
    else:
        raise FileNotFoundError(f"Scan target not found: {target}")

    all_issues: list[dict[str, Any]] = []
    file_results: list[dict[str, Any]] = []
    total_counts = {"blocker": 0, "high": 0, "medium": 0, "low": 0, "info": 0}

    for f in files:
        rel = str(f.relative_to(target)) if target.is_dir() else f.name
        res = scan_text(f.read_text(encoding="utf-8", errors="replace"), rel, surface, stage, glossary, withdrawn, archetype)
        file_results.append({"file": rel, "word_count": res["word_count"], "summary": res["summary"]})
        all_issues.extend(res["issues"])
        for k, v in res["summary"].items():
            total_counts[k] += v

    return {
        "target": str(target),
        "surface": surface,
        "stage": stage,
        "archetype": archetype,
        "files_scanned": len(files),
        "summary": total_counts,
        "files": file_results,
        "issues": all_issues,
    }
