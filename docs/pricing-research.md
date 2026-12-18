# Pricing research and competitor comparison

Verified pricing research across Mailquilt's competitive landscape (100k to 100M emails/month), the unit economics behind Mailquilt's locked 3-plan Cloud model, and how Mailquilt Cloud scales past 10M emails/month without bespoke dedicated servers.

- **Last verified:** 2026-12-18 (check vendor pricing pages before quoting competitor prices publicly, as SaaS tiers change frequently).
- **Related docs:** [docs/product.md](product.md), [docs/architecture.md](architecture.md), [ADR 0002](adr/0002-customers-bring-their-own-provider.md).

---

## Mailquilt locked pricing

Every core feature is included on every plan. Mailquilt never charges per Contact, per Member, or per email markup; customers connect their own sending Provider and pay wholesale rates directly.

### Public hosted plans (launches in Phase 2 after core Automations)

All hosted plans run on one horizontally scalable multi-tenant Mailquilt Cloud. Because customers connect their own sending Provider ([ADR 0002](adr/0002-customers-bring-their-own-provider.md)), Mailquilt's server IP never touches email deliverability, and high-volume teams needing VPC isolation can self-host on Docker + PostgreSQL.

| Plan | Monthly | Annual (2 months free) | Scope & included volume |
| --- | --- | --- | --- |
| **Pro** | **$39/mo** | **$390/yr** (~$33/mo) | 1 Organization · Unlimited Contacts & Members · Up to **1M emails/month** |
| **Scale** | **$149/mo** | **$1,490/yr** (~$124/mo) | 1 Organization · Unlimited Contacts & Members · Up to **10M emails/month** (priority throughput), then **+$150/mo per additional 10M emails/month** (soft account check on first burst past 10M) |
| **Agency** | **$99/mo** + **$15/extra Org** | **$990/yr** (~$83/mo) + **$150/yr per extra Org** | Includes **5 isolated Organizations** (+$15/mo each additional) · Unlimited Contacts & Members · Up to 1M emails/mo per Organization (up to 10M/mo combined, then +$150/mo per extra 10M/mo) · White-label & approval workflow in Phase 4 |

- **Hosted beta:** $0/month (invite-only during Phase 1–2).
- **Trial:** 14-day free trial at paid launch. No free hosted tier (self-hosting AGPL-3.0 is the free tier). No lifetime deals.
- **Dedicated hosting:** Deliberately omitted for now to keep operations simple; revisit only if enterprise demand warrants it later.

### Cloud capacity scaling & unit economics (1M → 100M emails/month)

Above 10M emails/month on Scale, capacity steps cleanly in **10M blocks (+$150/mo per additional 10M emails/month)** on the same Cloud — matching dedicated-cluster margins while pooling headroom across tenants.

| Monthly volume | Mailquilt Cloud plan | Platform price | Est. Hetzner infra share (100% utilization) | Est. gross margin | Customer AWS SES bill ($0.10/1k) | Customer all-in total |
| --- | --- | --- | --- | --- | --- | --- |
| Up to **1M** | **Pro** | **$39/mo** | ~$2–$4/mo | ~90–95% | $100/mo | **$139/mo** |
| Up to **10M** | **Scale** | **$149/mo** | ~$20–$45/mo | ~70–86% | $1,000/mo | **$1,149/mo** |
| Up to **20M** | **Scale (+1 block)** | **$299/mo** | ~$50–$95/mo | ~68–83% | $2,000/mo | **$2,299/mo** |
| Up to **30M** | **Scale (+2 blocks)** | **$449/mo** | ~$90–$150/mo | ~67–80% | $3,000/mo | **$3,449/mo** |
| Up to **50M** | **Scale (+4 blocks)** | **$749/mo** | ~$170–$300/mo | ~60–77% | $5,000/mo | **$5,749/mo** |
| Up to **100M** | **Scale (+9 blocks)** | **$1,499/mo** | ~$350–$600/mo | ~60–77% | $10,000/mo | **$11,499/mo** |

### Self-hosting & commercial `ee/` licenses (Phase 4)

| License | Price | Target |
| --- | --- | --- |
| **Core (AGPL-3.0)** | Free ($0) | Any individual or company self-hosting on Docker + PostgreSQL |
| **Business (`ee/`)** | **$299/yr** per instance | White-label, SSO/SAML, SIEM audit log, advanced roles, approval workflow |
| **Agency (`ee/`)** | **$999/yr** | Multi-Organization agency governance & combined billing |
| **Enterprise VPC (`ee/` + SLA)** | **$1,999–$4,999/yr** | High-volume engineering teams (25M–100M+/mo) deploying Mailquilt inside their own AWS VPC next to SES with priority SLA |

### Horizontal Cloud scaling architecture (no dedicated boxes needed)

1. **Per-Organization fair queueing & stateless workers:** Scale `apps/server` worker replicas horizontally with per-Organization queue fairness so one large Campaign never delays smaller tenants.
2. **Batch-oriented sending & throttling:** P1 updates `send_slots` and claims/records `campaign_recipients` per email ([ADR 0014](adr/0014-queued-work-acts-in-the-organization-its-message-names.md), [ADR 0018](adr/0018-a-provider-connection-keeps-to-its-sending-rate-through-a-send-slot-in-postgres.md)). Above ~200–500 emails/sec, switch workers to batch claims, Redis/in-memory rate limiting ([docs/architecture.md](architecture.md)), and bulk event writes.
3. **Bounded `campaign_recipients` retention:** Partition and prune `campaign_recipients` on a rolling window (just like `delivery_events`), keeping `campaign_totals` and `contact_engagement` forever.
4. **Organization-level PostgreSQL sharding (past ~150M+ total Cloud emails/month):** Because every tenant query requires `CurrentOrganization` ([ADR 0007](adr/0007-tenant-endpoints-name-the-organization-in-the-path.md)), Organizations can be sharded across PostgreSQL clusters behind one control plane without managing bespoke per-customer servers.

---

## Verified competitor catalog (2026-12-18)

### 1. Open-source / source-available with hosted cloud

| Competitor | License | Sending model | Verified pricing rules | Primary source |
| --- | --- | --- | --- | --- |
| **Plunk** | AGPL-3.0 | Managed SES on Cloud; BYO self-hosted | Free: 1,000 emails/mo (branded). Paid Cloud: **€0.001/email** (~$1.08/1k), unlimited contacts, no base fee. Self-host: $0. | `useplunk.com/pricing` |
| **useSend** | AGPL-3.0 | Managed SES on Cloud; BYO self-hosted | Free: 3,000 emails/mo. Paid Cloud: starts at **$10/mo** (10k marketing / 25k transactional), then overages (~$0.40/1k transactional, ~$1.00/1k marketing). Self-host: $0. | `usesend.com/pricing` |
| **Keila** | AGPL-3.0 | Managed or BYO SMTP/SES | Cloud (unlimited contacts, no free tier): tiered by email volume from **€9.60/mo** (2k) up to **L €64/mo** (50k), **XL €128/mo** (100k), **XXL €256/mo** (250k max public tier). >250k requires self-hosting ($0). | `keila.io/pricing` |
| **Notifuse** | BSL (transitions to AGPL-3.0) | BYO Provider | Cloud (EU-hosted): **Lite $16/mo** (2.5k active / 10k stored / 50k events), **Starter $39/mo** (10k active / 50k stored / 200k events), **Pro $99/mo** (25k active / 150k stored / 500k events), **Business $249/mo** (50k active / 300k stored / 1M events); higher = Custom. Self-host: Free (3 workspaces), commercial license from **$290/yr**. | `notifuse.com/pricing` |
| **Dittofeed** | MIT | BYO Provider | Cloud starts at **$75/mo**, scaling by active users & event volume; Custom Enterprise at scale. Self-host: $0. | `dittofeed.com/pricing` |

### 2. Open-source self-hosted only

| Competitor | License | Sending model | Verified pricing |
| --- | --- | --- | --- |
| **listmonk** | AGPL-3.0 | BYO SMTP / SES | $0 software (user manages VPS, PostgreSQL & sending; no visual builder or automations) |
| **SendPortal** | MIT | BYO SES / Mailgun / Postmark | $0 software (user manages Laravel server, DB & sending) |
| **Mautic** | GPL-3.0 | BYO SMTP / SES | $0 software (heavy PHP/MySQL footprint; managed Acquia Cloud is enterprise-priced) |
| **BillionMail** | AGPL-3.0 | Bundled Postfix MTA or relay | $0 software (user manages server IPs, warmup & deliverability) |

### 3. Proprietary BYO-SES / BYO-Provider platforms

| Competitor | Deployment | Sending model | Verified pricing rules | Primary source |
| --- | --- | --- | --- | --- |
| **Sendune** _(ex-Send With SES)_ | Hosted SaaS | BYO AWS SES | Free: 5k contacts / 50k emails/mo. **Pay As You Send:** **$10/mo + $0.0001/email** ($0.10/1k platform fee, unlimited contacts subject to fair use; legacy tier was $24/mo up to 250k emails). Enterprise: Custom. Plus AWS SES directly ($0.10/1k). | `sendune.com` |
| **MailBluster** | Hosted SaaS | BYO AWS SES (or managed add-on) | Free: 3,000 lifetime emails. **Pro (BYO):** **$60/yr ($5/mo) + $0.60/1,000 emails** (Executive: $120/yr + $0.60/1k). Plus AWS SES directly. | `mailbluster.com/pricing` |
| **Mailcoach Cloud** | Hosted SaaS + Self-host | BYO SES / Postmark / Mailgun (or managed) | Cloud: **$9.99/mo** (€9.99/mo) includes 2,000 emails, then **$0.001/email** ($1.00/1k) with BYO provider ($0.002/email managed), unlimited subscribers. Self-hosted Laravel license: **$249 one-time**. | `mailcoach.app/pricing` |
| **BigMailer (Business Lite)** | Hosted SaaS | BYO AWS SES | Starts at **~$10 per 5,000 contacts/mo** (e.g., 20k contacts ~$40/mo, 100k contacts ~$200/mo), includes 10×–12× monthly send allowance, **$0.75/1,000 overage**. Plus AWS SES directly. | `bigmailer.io/pricing` |
| **EmailOctopus Connect** | Hosted SaaS | BYO AWS SES | Connect Free up to 2,500 subs (branded, 30-day reports). Connect Pro scales by subscriber tier (~$33.50/mo at 10k, ~$100/mo at 50k; >50k–100k moves to higher/custom tiers). Plus AWS SES directly. | `emailoctopus.com/pricing` |
| **EasySendy (Managed Sendy)** | Managed hosting | BYO AWS SES (+ own Sendy license) | **$29/mo** (100k subs), **$49/mo** (200k), **$89/mo** (500k), **Enterprise from $169/mo** (1M subs). Requires own $69 Sendy license + AWS SES. | `easysendy.com` |
| **Sendy** | Self-hosted PHP | BYO AWS SES / SMTP | **$69 one-time** license (+ VPS + AWS SES). | `sendy.co` |
| **Broadcast** | Self-hosted | BYO SES / Postmark / Mailgun | **$250 one-time** (1 server), $450 (5 servers), $1,000 (25 servers) (+ VPS + provider). | `sendbroadcast.net` |
| **MailWizz** | Self-hosted PHP | BYO SMTP / SES | **~$59–$89** regular license / ~$275 extended (+ VPS + provider). | `mailwizz.com` |

### 4. Managed marketing ESPs & high-volume email APIs

| Competitor | Pricing meter | Verified pricing anchors | Primary source |
| --- | --- | --- | --- |
| **Amazon SES** _(wholesale floor)_ | Pay-as-you-go | **$0.10 per 1,000 emails** à la carte ($10 at 100k · $100 at 1M · $1,000 at 10M · $10,000 at 100M) + $0.12/GB attachments. | `aws.amazon.com/ses/pricing` |
| **Brevo** | Monthly email volume | Free: 300/day. Standard (with automations): **~$129–$139/mo** at 100k emails (caps at 500k). Professional: starts $499/mo (150k), **~$1,600/mo** at 1M emails. Enterprise: starts **~$2,499/mo** (scales to 10M+). | `brevo.com/pricing` |
| **Resend** | Volume (Transactional) / Contacts (Broadcasts) | Transactional: Pro from $20/mo (50k); Scale **$650/mo** at 1M ($0.65/1k overage); 10M+ Custom Enterprise. Broadcasts: $80/mo (10k), $450/mo (100k), $650/mo (150k), higher = Enterprise. | `resend.com/pricing` |
| **SendGrid (Twilio)** | Monthly email volume | Email API: Essentials from $19.95 (50k), Pro from **$89.95** (100k) up to **$1,099/mo** (2.5M); >2.5M Premier Custom (~$3.5k–$5k at 10M, ~$25k–$35k+ at 100M). | `sendgrid.com/en-us/pricing` |
| **Mailgun** | Monthly email volume | Foundation/Scale: $35/mo (50k), **$90/mo** (100k), up to **$1,250/mo** (2.5M); >2.5M Enterprise Custom (~$3k–$4.5k at 10M, ~$20k–$30k+ at 100M). | `mailgun.com/pricing` |
| **Kit (ConvertKit)** | Active subscribers (unlimited sends) | Free: up to 10k (no automations). Creator: **$139/mo** at 10k ($116 annual), **~$525–$600/mo** at 100k. Pro: **$189/mo** at 10k, **~$1,050/mo** at 100k. 500k+: Custom Enterprise. | `kit.com/pricing` |
| **Mailchimp** | Total contacts (12× send cap on Standard) | Standard: **~$135/mo** at 10k contacts, **~$800/mo** at 100k contacts (caps at 100k on Standard). >100k requires Premium / Custom Enterprise. | `mailchimp.com/pricing` |
| **Klaviyo** | Active profiles (~10× send cap) | Email: **~$150/mo** at 10k profiles (100k sends), **~$1,380/mo** at 100k profiles (1M sends). >150k profiles: Custom Enterprise. | `klaviyo.com/pricing` |
| **MailerLite** | Subscribers | Comfort/Power: **~$439–$489/mo** at 100k subscribers; >200k–500k Enterprise Custom. | `mailerlite.com/pricing` |
| **Beehiiv** | Subscribers (unlimited sends) | Free up to 2.5k. At 100k: **Lite $469/mo** ($399 annual), **Pro $699/mo** ($599 annual). Pro caps at 250k ($999/mo); >250k Enterprise Custom. | `beehiiv.com/pricing` |
| **Loops** | Subscribed contacts (unlimited sends) | Free up to 1k (4k sends/30d). Growth: $49/mo (5k), **$99/mo** (10k), $199/mo (25k), scaling to Custom Enterprise at 1M+. | `loops.so/pricing` |

---

## Apples-to-apples monthly cost comparison (100k → 100M emails/month)

**Methodology:**

- Every BYO-Provider tool shows **All-in monthly cost = Platform fee + AWS SES ($0.10/1,000 emails)**, with the platform fee in parentheses.
- Contact-based platforms are modeled at the industry standard **10 emails per contact per month** (100k emails = 10k contacts · 1M = 100k · 10M = 1M · 25M = 2.5M · 50M = 5M · 100M = 10M).
- `~` denotes estimated market pricing past a vendor's published self-serve calculator (Enterprise custom quotes). `*` denotes linear list rate before negotiated enterprise volume discounts.

| Platform | Category | 100k / mo | 1M / mo | 10M / mo | 25M / mo | 50M / mo | 100M / mo |
| --- | --- | --- | --- | --- | --- | --- | --- |
| **Raw AWS SES (floor)** | Wholesale relay | $10 | $100 | $1,000 | $2,500 | $5,000 | $10,000 |
| **Mailquilt Cloud** | **BYO · Flat Cloud + 10M blocks** | **$49** ($39) | **$139** ($39) | **$1,149** ($149) | **$2,949** ($449 · 30M cap) | **$5,749** ($749) | **$11,499** ($1,499) |
| **Mailquilt Self-Host** | BYO · AGPL / `ee/` VPC | ~$20 ($0) | ~$130 ($0) | ~$1,150 ($25) | ~$2,850 ($167) | ~$5,600 ($250) | ~$11,000 ($417) |
| **listmonk / SendPortal** | Self-host only · BYO | ~$20 ($0) | ~$130 ($0) | ~$1,150 ($0) | ~$2,750 ($0) | ~$5,400 ($0) | ~$10,700 ($0) |
| **Sendy / Broadcast / MailWizz** | Self-host · 1-time license | ~$25 | ~$135 | ~$1,150 | ~$2,750 | ~$5,400 | ~$10,700 |
| **Sendune (PAYS)** | BYO · $10 + $0.0001/email | $30 ($20) | $210 ($110) | $2,010 ($1,010)* | $5,010 ($2,510)* | $10,010 ($5,010)* | $20,010 ($10,010)* |
| **EasySendy (Managed Sendy)** | BYO · Managed tiers | $39 ($29) | $129 ($29) | ~$1,169+ ($169+) | Custom | Custom | Custom |
| **Notifuse Cloud** | BYO · Active contacts | $49 ($39) | Custom (>50k active) | Custom | Custom | Custom | Custom |
| **EmailOctopus Connect** | BYO · Per contact | $44 ($34) | ~$280 (~$180) | Custom | Custom | Custom | Custom |
| **BigMailer (Business Lite)** | BYO · ~$10/5k contacts | $30 ($20) | $300 ($200) | ~$3,000 (~$2k) | Custom | Custom | Custom |
| **MailBluster (BYO Pro)** | BYO · $5/mo + $0.60/1k | $75 ($65) | $705 ($605) | $7,005 ($6,005)* | $17,505* | $35,005* | $70,005* |
| **Mailcoach Cloud (BYO)** | BYO · $9.99 + $0.001/email | $118 ($108) | $1,108 ($1,008) | $11,008 ($10,008)* | Custom | Custom | Custom |
| **Keila Cloud** | Managed/BYO · Email tiers | ~€128 | Self-host only (>250k) | Self-host only | Self-host only | Self-host only | Self-host only |
| **useSend Cloud** | Managed · Per email | $40–$100 | $400–$1,000 | ~$4k–$10k* | Custom | Custom | Custom |
| **Plunk Cloud** | Managed · €0.001/email | ~€100 (~$108) | ~€1,000 (~$1,080) | ~€10,000* (~$10.8k) | Custom (~$25k) | Custom (~$45k) | Custom (~$80k) |
| **Resend (Transactional)** | Managed · Volume | ~$90 | $650 | Custom (~$4k) | Custom (~$9k) | Custom (~$16k) | Custom (~$28k) |
| **SendGrid / Mailgun** | Managed · Volume API | $90 | ~$450–$650 | ~$3.5k–$5k | ~$8k–$10k | ~$15k–$18k | ~$22k–$35k+ |
| **Brevo (Standard / Pro)** | Managed · Volume | ~$129–$139 | ~$1,600 | ~$2.5k–$5k+ | ~$7k–$10k | ~$12k–$18k | ~$20k–$30k+ |
| **Loops** | Managed · Subscribed contacts | $99 | ~$400–$500 | Custom | Custom | Custom | Custom |
| **MailerLite / Beehiiv** | Managed · Per contact | ~$75–$120 | ~$439–$699 | Custom | Custom | Custom | Custom |
| **Kit (Creator / Pro)** | Managed · Per contact | $139–$189 | ~$525–$1,050 | Custom ($3k–$5k+) | Custom | Custom | Custom |
| **Mailchimp (Standard)** | Managed · Per contact | ~$135 | ~$800 (caps 100k) | ~$5k–$7k+ | ~$12k+ | ~$20k+ | ~$35k+ |
| **Klaviyo (Email)** | Managed · Active profiles | ~$150 | ~$1,380 | ~$8k–$12k+ | ~$20k+ | ~$35k+ | ~$60k+ |

---

## Strategic takeaways

1. **Why flat-capacity tiers beat pure per-email on BYO:** Even the cheapest per-email BYO tool (Sendune at $0.0001/email) costs **$2,010/mo at 10M** and **$20,010/mo at 100M** — pushing high-volume customers to self-host. Mailquilt stays within **10–15% of raw AWS SES** from 1M all the way to 100M emails/month.
2. **Why Agency is priced per Organization above 5 Orgs:** Flat "$99 unlimited Organizations" lets a 30-client agency pay $3.30/Org while multiplying storage, queue load, and support tickets. **$99/mo for 5 Orgs + $15/extra Org** keeps agencies at ~85–90% savings versus separate per-Contact accounts while keeping every agency profitable.
3. **Why Scale adds +$150/mo per 10M block instead of a Dedicated hosting tier:** Mailquilt's server IP never touches email delivery (customers bring their own Provider), and large engineering teams who want VPC isolation will mostly self-host AGPL Mailquilt (and buy `ee/` + SLA). Baking extra 10M blocks (+$150/mo) directly into Scale keeps one scalable multi-tenant Cloud to operate, hits the same **$749/mo (50M)** and **$1,499/mo (100M)** economics undercutting internal DevOps costs, and leaves Dedicated hosting as an easy future add-on if enterprise demand appears.
