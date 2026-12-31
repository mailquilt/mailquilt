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

*Add real verified quotes below as interviews, onboarding responses, and review audits are completed. Never populate this table with hypothetical quotes.*

| Date | Buyer Role | Source (URL / Channel) | Force | Message Type | Verbatim Quote | Target Surface |
| --- | --- | --- | --- | --- | --- | --- |
| `[NEED: seed from first review/interview sweep]` | — | — | — | — | `[NEED: verbatim buyer quote]` | `/`, `/pricing`, `/compare/*` |
