# Mailquilt Voice-of-Customer (VoC) Ledger & Switch Interview Protocol

Shared evidence log for real buyer language, switching triggers, objections, and competitor ceilings. Loaded alongside `.agents/product-marketing.md` before rewriting landing pages, comparisons, pricing FAQs, or flagship guides.

**Strict rule:** Never invent, paraphrase into hype, or synthesize customer quotes. Every row in the ledger must trace to a real verbatim source (onboarding `selfReportedSource` / support notes, GitHub issue/discussion, Reddit/HN thread, 2-to-4-star public competitor review, or recorded switch interview) with source URL/reference and date.

## Primary VoC Streams to Mine

1. **Hosted onboarding & support:** Verbatim `selfReportedSource` + `onboardingGoal` responses (`create-organization-form.tsx`), trial stall replies, and support emails.
2. **2-to-4-star competitor reviews (TrustRadius, G2, Reddit, HN):** Focus on Mailchimp, Klaviyo, Kit, Brevo, Beehiiv, MailerLite, Resend, Loops, Plunk, listmonk, and Sendy. Two-to-four-star reviews expose specific pricing cliffs, deliverability ceilings, and migration friction without five-star fluff or one-star noise.
3. **GitHub issues, discussions & self-hosting forums:** Unfiltered vocabulary and operational constraints from Docker/Coolify/Postgres/SES operators.
4. **Recent switch interviews (30–90 days post-switch):** 8–12 buyers who switched to Mailquilt (or evaluated Mailquilt and chose another tool).

## Tagging Taxonomy

Tag every collected verbatim quote across two dimensions so writers build page sections from dominant clusters rather than one-off lines:

- **Message Type (Momoko Price):** `Motivation` (desired outcome) | `Value Proposition` (unique differentiator) | `Anxiety` (fear, blocker, or migration risk).
- **Four Forces of Progress (Bob Moesta):**
  - `Push` — Concrete operational pain in the current tool (bill jump at 50k contacts, shared-IP suspension, split transactional/marketing lists).
  - `Pull` — Specific desired state in Mailquilt (flat tier + wholesale SES, isolated agency workspaces, verified human clicks).
  - `Anxiety` — Fear of switching (breaking DNS/deliverability, AWS SES sandbox approval, migrating suppressions cleanly, runaway loop billing).
  - `Habit` — Inertia keeping them on the incumbent (rebuilding automations, retraining clients, existing Shopify/WordPress plugins).

## Switch Interview Question Bank

Ask *"what happened next?"* rather than *"why?"* and pause through vague words like `"easy"` or `"expensive"` until the buyer names the exact trigger or dollar jump:

1. *"Take me back to the week you first realized your old email setup wasn't going to cut it anymore. What happened that week?"* (Struggling Moment)
2. *"What made the week you actually looked for alternatives different from the month before?"* (Trigger Event)
3. *"Before trying Mailquilt, what did you try first—including spreadsheets, custom scripts, or staying put?"* (True Competitive Alternatives)
4. *"Take me back to the moment you saw our pricing or tried the dashboard. What almost made you walk away?"* (Anxiety & Habit)
5. *"Who else had to sign off—finance, legal, security, or a client—and what question did they ask first?"* (Buying-Committee Friction)
6. *"If Mailquilt disappeared tomorrow, which exact tool would you switch to next?"* (Pain Point SEO & Comparison Rivals)
7. *"If a peer running a similar team or agency asked whether to pick Mailquilt, what would you tell them—and what would you warn them about?"* (Honest Positioning & Constraints)
8. *"What was the concrete cost of the old setup—monthly bill, hours spent cleaning bounces, or broken workflows?"* (Case-Study Baseline)
9. *"What felt hardest during migration or DNS setup, and how long until you trusted it for a real send?"* (Migration Honesty)
10. *"What specific number or weekly task changed after switching?"* (Verifiable Outcome)

## Verbatim VoC Log

*Add real verified quotes below as interviews, onboarding responses, and review audits are completed. Never populate this table with hypothetical quotes or unverified buyer titles.*

| Date | Source (URL / Channel) | Cluster | Force | Message Type | Verbatim Quote | Target Surface |
| --- | --- | --- | --- | --- | --- | --- |
| 2024-03-15 | [HN #39713816](https://news.ycombinator.com/item?id=39713816) | Forced tracking | Push | Motivation | "I used Brevo to announce the end of free beta to my users, and to my horror, all the links I inserted in the email body had been turned into tracking links. I won't be using Brevo anymore, that's for certain." | `/compare/brevo`, `/campaigns`, `/deliverability` |
| 2024-07-07 | [HN #40899884](https://news.ycombinator.com/item?id=40899884) | Bill shock & deliverability | Push + Anxiety | Motivation | "Mailchimp is annoyingly expensive for what it is. With that said the sending of the emails is the easy part. Deliverability is hard. Sending via SES is pretty likely to go straight to spam folders or worse." | `/`, `/deliverability`, `/providers`, `/compare/mailchimp` |
| 2024-09-24 | [HN #41632301](https://news.ycombinator.com/item?id=41632301) | AWS SES sandbox | Anxiety | Anxiety | "SES + Sendy is pretty cheap but SES production approval is not very easy to get these day, specially for new projects" | `/providers`, `/pricing`, `/compare/sendy` |
| 2025-03-25 | [HN #43477037](https://news.ycombinator.com/item?id=43477037) | Multi-system email | Push | Motivation | "It's so you can also mark those emails as unsubscribed in any other systems you have, not everyone uses mailchimp for 100% of their email" | `/`, `/transactional`, `/automations` |
| 2025-07-22 | [HN #44642998](https://news.ycombinator.com/item?id=44642998) | BYO deliverability | Anxiety | Anxiety | "Deliverability. Email marketing providers like MailChimp charge a premium because they have highly trustworthy send addresses and IPs that email servers can trust. The BYO SMTP aspect of your product has the potential to ruin that for customers who aren't aware of those issues." | `/`, `/deliverability`, `/providers` |
| 2025-11-27 | [HN #46070314](https://news.ycombinator.com/item?id=46070314) | Bill shock | Push | Motivation | "mailing to 20,000 subscribers costs $200–$400/mo at Mailchimp/ConvertKit/Klaviyo, three of the top choices in the space. If it's 50,000 subscribers, that's $380–$800/mo." | `/`, `/pricing`, `/compare/mailchimp`, `/compare/kit`, `/compare/klaviyo` |
| 2026-01-18 | [HN #46667451](https://news.ycombinator.com/item?id=46667451) | Multi-system email | Push | Motivation | "There are just too many things for the same thing eg for email there's - mailchimp, resend, loops , ofc a simple smtp server" | `/`, `/transactional`, `/compare/resend`, `/compare/loops` |
| 2026-04-16 | [HN #47794802](https://news.ycombinator.com/item?id=47794802) | AWS SES sandbox | Anxiety | Anxiety | "After ticking every documented box to get out of AWS SES sandbox mode and being told nope and we can't tell you why, I'm all for this." | `/pricing`, `/providers`, `/compare/sendy` |
| 2026-11-09 | [HN #50422596](https://news.ycombinator.com/item?id=50422596) | Bill shock | Push | Motivation | "I have a small client with a large email list who wants to switch from once a month constant contact newsletters to sending them through SES with a self-hosted Sendy instance. This seemed like a reasonable way to save $10k a year or so." | `/agencies`, `/pricing`, `/compare/sendy` |

## Initial HN VoC Themes (Seed Sweep: 9 Comments)

*Preliminary signals from Hacker News comments only (`n = 9`). Do not treat as a complete buyer sample until expanded with G2/TrustRadius/Reddit reviews, hosted `selfReportedSource` entries, and 10–15 switch interviews.*

1. **Per-subscriber bill shock (`Push`):** Commenters cite `$200–$400/mo` at `20k` subscribers, `$380–$800/mo` at `50k` subscribers across Mailchimp, ConvertKit, and Klaviyo, and `~$10k/yr` savings when moving a large low-frequency client list off Constant Contact.
2. **AWS SES sandbox & BYO deliverability anxiety (`Anxiety`):** Commenters repeatedly flag opaque AWS SES production-access rejections and fear that bringing their own SMTP/SES setup without safeguards will hurt inbox placement. Copy and onboarding should emphasize providers without AWS SES sandbox friction (such as Lettermint EU and Postmark) alongside Mailquilt's code-enforced deliverability gates (`DKIM`/`DMARC` send block, `2.0%`/`0.08%` auto-pause, sample-first sends, warm-up ramps).
3. **Fragmented email tools & cross-system unsubscribes (`Push`):** Commenters note frustration with tool overlap (`Mailchimp`, `Resend`, `Loops`, `SMTP`) and the need to propagate unsubscribes across multiple email systems.
4. **Unexpected forced link tracking (`Push`):** Commenters object when ESPs rewrite plain email links into tracking redirects without explicit opt-in, reinforcing Mailquilt's per-campaign click-tracking control.

*Next research priorities: (1) mine 2-to-4-star G2/TrustRadius/Reddit reviews for agency and EU/GDPR buyers, (2) collect hosted `selfReportedSource` + `onboardingGoal` responses, and (3) run 10–15 post-switch buyer interviews (30–90 days post-switch).*
