# On-Page Metadata, Semantic HTML & Verified Schema.org Blueprint (Late 2026)

## 1. On-Page Metadata & Semantic HTML Standard

| Element | Verified Empirical Behavior | Engineering Standard |
| --- | --- | --- |
| **`<title>` Tag** | Google rewrites 33.4% (Ahrefs) to 61.6% (Zyppy 2021–2022, 80,959 URLs) to 76.0% (McAlpin 2025). Sweet spot **~51–60 chars** (~580–600px) shows lowest rewrite rate; `>70` chars is frequently truncated/rewritten (`low` hygiene signal, not a blocker). `[brackets]` are stripped/rewritten more often than `(parentheses)`; `|` altered more often than `-`. | Primary query first, one factual differentiator second, brand last. Use `-` or `:` and `()`, never `[]`. Align terms and numbers with `<h1>`. Fix bad templates at the generator/layout level, not page-by-page whack-a-mole. |
| **Meta Description** | Not a ranking factor; Google frequently builds query-specific snippets from body text. | One accurate, non-clickbait sentence (~120–155 chars, main value upfront for mobile) per high-value page; skip generic boilerplate filler. |
| **Semantic HTML & Headings** | HTTP Archive (Aug 2026, 17M pages): 21% ship <80% of rendered text in initial HTML, 33% omit `<h1>` in initial HTML, 40% lack `<main>`/`<article>`, 25% use `<div>`/`<span>` as links/buttons. | Clear primary `<h1>` aligned with `<title>`; logical `<h2>`→`<h3>` nesting; wrap main content in `<main>`/`<article>`; use native `<a href>` for all internal links (improves WCAG + non-JS AI extraction simultaneously). |
| **Canonicals & URLs** | Lowercase, hyphenated, stable slugs. Self-referencing absolute HTTPS `rel="canonical"` in raw HTML `<head>` (or HTTP `Link` header; never emit conflicting canonicals via JS, never point subpages to `/` or staging hosts, and never include UTM/tracking params). | Enforce single host (`www` vs apex) + HTTPS + trailing-slash via `301`/`308`. Paginated pages (page 2+) MUST self-canonicalize. Localized pages MUST self-canonicalize. |
| **Images & Media** | Descriptive filenames + factual `alt` (empty `alt=""` for purely decorative images); WebP/AVIF with explicit `width`/`height` (prevents CLS). Discover favors ≥1200px images with `max-image-preview:large`. **Google Merchant Center / EU AI Act provenance** uses IPTC `DigitalSourceType: trainedAlgorithmicMedia` (lowercase `t`) for AI-generated product/editorial images where applicable (not an organic SaaS ranking requirement). | Externalize all images (never Base64-inline into HTML — eats Googlebot's 2MB HTML budget); preload hero LCP image with `fetchpriority="high"`. |
| **Open Graph** | Controls Slack/LinkedIn/X/Discord/AI link cards; Google can fall back to `og:title` on weak titles. | Emit matching `og:title`, `og:description`, `og:image`, and `og:url` aligned with canonical URL. |
| **Core Web Vitals** | Evaluated on 28-day mobile/desktop CrUX **field** data at p75: **Good** = LCP ≤2.5s, INP ≤200ms (replaced FID Mar 2024), CLS ≤0.1; **Poor** = LCP >4.0s, INP >500ms, CLS >0.25. Modest ranking tie-breaker; major conversion & NavBoost (`badClicks`) lever. | Fix `Poor` field-data templates first. Treat Playwright/Lighthouse metrics as **lab diagnostics** (prefer mobile throttling); stop chasing Lighthouse 100/100 once mobile CrUX is green. |
| **Author Bylines & Dates** | Visible labeled dates matching ISO 8601 `datePublished`/`dateModified` with timezone. Dec 2026 QRG Sec. 9.4 marks fake/bumped dates Low/Lowest. | Link bylines to `/authors/<name>` `ProfilePage`. Update `dateModified` and sitemap `<lastmod>` only on substantive edits. |

## 2. Verified JSON-LD / Schema.org Eligibility Matrix (as of Dec 31, 2026)

**Detection rule:** Static `curl`/`fetch` cannot see client-side JS-injected JSON-LD — never claim "no schema exists" without checking rendered DOM (browser/Rich Results Test/crawler). Conversely, **JS-only JSON-LD is invisible to non-JS AI crawlers**, so always output JSON-LD in server-rendered `<head>`.

**AI citation reality:** Ahrefs' May 11, 2026 causal study (1,885 pages adding JSON-LD vs. 4,000 matched controls) measured **zero positive 30-day AI citation uplift** across Google AI Overviews, AI Mode, and ChatGPT. Implement schema for **supported Google rich results** and clean `@id`/`sameAs` entity disambiguation — never promise AI citation lifts from schema alone.

| Schema.org Type | Google Rich Result Status | Required / Critical Gotchas |
| --- | --- | --- |
| **`WebSite`** | **Active** (Site Names on homepage) | Emit on homepage with `name`, `alternateName` (optional), and `url` aligned with product/brand naming. **Gotcha:** `potentialAction` / `SearchAction` (Sitelinks Searchbox) was **retired Nov 2024** — keep `WebSite.name`, omit dead `SearchAction`. |
| **`Organization`** | **Active** (Knowledge Panel, logo, site attribution) | Homepage or About page only (not needed site-wide). Include `name`, `url`, `logo`, `sameAs`, `contactPoint`. **Gotcha:** Self-serving `aggregateRating`/`review` on `Organization` is ineligible. |
| **`ProfilePage` + `Person`** | **Active** (Author/team profiles) | Dedicated author bio page (`mainEntity` → `Person` with `name`, `url`, `sameAs`, `jobTitle`). Reference via `@id` from `Article.author`. |
| **`SoftwareApplication`** | **Active** (App details, price, ratings) | Include `name`, `offers`, `applicationCategory`, `operatingSystem`. **Gotcha:** GSC flags missing `offers` as Invalid even when Rich Results Test marks it optional — include real pricing (`price: "0"` **only** for genuinely free/freemium tiers; never fabricate `price: "0"` for custom-quote enterprise software — use real starting price or omit `SoftwareApplication` rich-result claims). |
| **`Product` / `ProductGroup` & `Review` / `AggregateRating`** | **Active** (Product snippets / Merchant listings) | Use `ProductGroup` (`hasVariant`, `variesBy`) for multi-SKU variants and Merchant `shippingDetails`/`hasMerchantReturnPolicy` where selling physical goods. Ratings must be authentic, visible, first-party user reviews collected on-site — **never** scrape G2/Trustpilot ratings or invent AI reviews (FTC 16 CFR Part 465 violation). |
| **`Article` / `BlogPosting` / `NewsArticle`** | **Active** | Recommend `headline`, `image` (16x9, 4x3, 1x1), ISO 8601 `datePublished`/`dateModified`, `author` (person's name ONLY in `author.name`, no "Posted by" or job title). |
| **`TechArticle`** | **Partial** (Inherits `Article` only) | Valid Schema.org subtype for docs/tutorials; Google has no special rich result for `dependencies` or `proficiencyLevel`. |
| **`BreadcrumbList`** | **Active** | Interior/nested pages only (not needed on homepage `/`). Minimum 2 `ListItem` entries (`position`, `name`, `item`; `item` optional on final item). |
| **`VideoObject`** | **Active — Restricted** | Requires `name`, `thumbnailUrl`, `uploadDate`, plus `contentUrl` or `embedUrl`. Video Mode indexes only dedicated watch pages where the video is the **main above-the-fold content**. |
| **`FAQPage`** | **RETIRED (May 7, 2026)** | Removed for **all** sites (including gov/health); GSC report & API dropped Jun–Aug 2026. Flag existing markup at `info` (never `blocker`); never recommend adding `FAQPage` for Google rich results or guaranteed AI citations. |
| **`HowTo`** | **RETIRED (Sep 14, 2023)** | Fully deprecated; never recommend. |
| **ClaimReview, SpecialAnnouncement, Quiz (Practice Problems), Occupation.estimatedSalary, Course Info, Learning Video, Vehicle Listing, Sitelinks Searchbox (`SearchAction`)** | **RETIRED (Nov 2024 – Jan 2026)** | Retired from Google Search rich results, GSC reports, and API. Flag at `info` — do **not** strip still-active `Course` lists, `VideoObject`, `JobPosting`, or `WebSite.name` markup (`Book Actions` was reprieved; `Dataset` serves Dataset Search only). |

## 3. Copy-Ready JSON-LD `@graph` Patterns (Server-Rendered in `<head>`)

### Homepage (`WebSite` + `Organization` + `SoftwareApplication`)

```json
<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "WebSite",
      "@id": "https://example.com/#website",
      "name": "Example App",
      "url": "https://example.com/",
      "publisher": { "@id": "https://example.com/#organization" }
    },
    {
      "@type": "Organization",
      "@id": "https://example.com/#organization",
      "name": "Example Software Inc.",
      "url": "https://example.com/",
      "logo": { "@type": "ImageObject", "url": "https://example.com/assets/logo.png", "width": 512, "height": 512 },
      "sameAs": [
        "https://github.com/example",
        "https://www.youtube.com/@example",
        "https://www.linkedin.com/company/example"
      ],
      "contactPoint": { "@type": "ContactPoint", "contactType": "technical support", "email": "support@example.com" }
    },
    {
      "@type": "SoftwareApplication",
      "@id": "https://example.com/#software",
      "name": "Example App",
      "url": "https://example.com/",
      "applicationCategory": "DeveloperApplication",
      "operatingSystem": "Linux, macOS, Windows, Web",
      "publisher": { "@id": "https://example.com/#organization" },
      "offers": { "@type": "Offer", "price": "0", "priceCurrency": "USD", "url": "https://example.com/pricing" }
    }
  ]
}
</script>
```
*(Add `aggregateRating` only when backed by genuine first-party reviews visible on that page; add `BreadcrumbList` on interior pages like `/pricing` or `/docs/...`, not on `/`.)*

### Technical Guide / Docs (`TechArticle` / `BlogPosting` + `Person` + `BreadcrumbList`)

```json
<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "TechArticle",
      "@id": "https://example.com/docs/migrations/#article",
      "headline": "Zero-Downtime Database Migrations",
      "description": "Expand-and-contract migration pattern without table locks.",
      "image": ["https://example.com/images/migrations-16x9.png"],
      "datePublished": "2026-03-14T09:00:00Z",
      "dateModified": "2026-11-18T14:30:00Z",
      "author": {
        "@type": "Person",
        "@id": "https://example.com/authors/alex-chen/#person",
        "name": "Alex Chen",
        "jobTitle": "Staff Database Engineer",
        "url": "https://example.com/authors/alex-chen/"
      },
      "publisher": { "@id": "https://example.com/#organization" },
      "mainEntityOfPage": { "@type": "WebPage", "@id": "https://example.com/docs/migrations/" }
    },
    {
      "@type": "BreadcrumbList",
      "itemListElement": [
        { "@type": "ListItem", "position": 1, "name": "Docs", "item": "https://example.com/docs/" },
        { "@type": "ListItem", "position": 2, "name": "Zero-Downtime Database Migrations" }
      ]
    }
  ]
}
</script>
```
*(For blog posts, use `"@type": "BlogPosting"` or `"Article"`. Link `author.@id` to a dedicated `ProfilePage` with `"mainEntity": { "@type": "Person", ... }`.)*
