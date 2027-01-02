import { createElement as h } from "react";

import { page } from "../public-pages/shell.ts";
import type { PublicPageFooter } from "../public-pages/shell.ts";

const LEGAL_EFFECTIVE_DATE = "December 21, 2026";

/** Server-rendered `/abuse` page with instructions for reporting email abuse. */
export const renderAbusePage = (
  abuseEmail: string | null,
  footer?: PublicPageFooter
) =>
  page({
    align: "left",
    body: h(
      "div",
      { className: "mq-legal" },
      h(
        "p",
        null,
        "If you received unwanted, deceptive, or abusive email sent through this Mailquilt installation, please report it so the operator can investigate and suspend offending organizations."
      ),
      abuseEmail === null
        ? h(
            "p",
            null,
            "No abuse-reporting email address is configured for this Mailquilt installation. To stop emails from this sender, use the unsubscribe link at the bottom of the message you received. You can also write to the sender at the postal address in the email footer, or report the message to the sending domain’s abuse address or hosting provider."
          )
        : h(
            "p",
            null,
            "Send the full message including original email headers to ",
            h("a", { href: `mailto:${abuseEmail}` }, abuseEmail),
            "."
          ),
      h("h2", null, "What to include"),
      h(
        "ul",
        null,
        h(
          "li",
          null,
          "The full message headers (including From, Return-Path, and Message-ID)."
        ),
        h("li", null, "The date and time you received the message."),
        h(
          "li",
          null,
          "Any links or content that show why the message violates our Acceptable Use Policy."
        )
      ),
      h(
        "p",
        null,
        "To stop receiving emails immediately, use the unsubscribe link at the bottom of the email you received."
      )
    ),
    footer,
    footerVariant: "legal",
    sender: "Mailquilt",
    title: "Report abuse",
  });

/** Server-rendered `/legal/terms` page (Terms of Service). */
export const renderTermsPage = (footer?: PublicPageFooter) =>
  page({
    align: "left",
    body: h(
      "div",
      { className: "mq-legal" },
      h("p", null, `Effective date: ${LEGAL_EFFECTIVE_DATE}`),
      h(
        "p",
        null,
        "By using this Mailquilt service, you agree to these terms of service and our acceptable use policy."
      ),
      h("h2", null, "Accounts and organizations"),
      h(
        "p",
        null,
        "You are responsible for maintaining the security of your account, your provider connection credentials, and all messages sent by members of your organization."
      ),
      h("h2", null, "Sending and suspension"),
      h(
        "p",
        null,
        "You must obtain verifiable permission from every recipient before sending marketing email, include a working unsubscribe link and accurate postal address in every campaign, and honor opt-outs and suppressions promptly. We may suspend an organization immediately if it sends unsolicited email, phishing, or malware, or otherwise violates our acceptable use policy."
      ),
      h("h2", null, "Service availability"),
      h(
        "p",
        null,
        "This service is provided on an as-is basis. Email delivery is performed through the provider connections you configure."
      )
    ),
    footer,
    footerVariant: "legal",
    sender: "Mailquilt",
    title: "Terms of service",
  });

/** Server-rendered `/legal/privacy` page (Privacy Policy). */
export const renderPrivacyPage = (options?: {
  readonly footer?: PublicPageFooter;
  readonly hosted?: boolean;
}) =>
  page({
    align: "left",
    body: h(
      "div",
      { className: "mq-legal" },
      h("p", null, `Effective date: ${LEGAL_EFFECTIVE_DATE}`),
      h(
        "p",
        null,
        "This privacy policy describes how this Mailquilt installation handles account data, contact records, and public page visits."
      ),
      h("h2", null, "Public pages"),
      h(
        "p",
        null,
        "Public unsubscribe, preference center, double opt-in confirmation, signup, legal, and abuse pages do not set tracking cookies."
      ),
      h("h2", null, "Contact and delivery data"),
      h(
        "p",
        null,
        "Organizations using Mailquilt store contact email addresses, subscriptions, opt-outs, suppressions, and delivery events to send requested email and honor consent choices. Raw delivery events are retained only for the installation’s configured retention window."
      ),
      options?.hosted === true
        ? h(
            "div",
            null,
            h("h2", null, "Product analytics"),
            h(
              "p",
              null,
              "This hosted Mailquilt service sends server-side product telemetry, first-touch acquisition attribution, and voluntary trial-expiry or pre-cancellation feedback submitted by Billing Account owners via PostHog (PostHog EU Cloud or configured POSTHOG_HOST) without storing IP addresses, browser cookies, Contact data, or message content. Public recipient pages are never tracked."
            )
          )
        : null,
      h("h2", null, "Security"),
      options?.hosted === true
        ? h(
            "p",
            null,
            "Provider connection credentials and sensitive tokens are encrypted at rest and never written to application logs. For GDPR processing terms and infrastructure disclosures, see our ",
            h("a", { href: "/legal/dpa" }, "Data Processing Agreement"),
            " and ",
            h("a", { href: "/legal/subprocessors" }, "Subprocessors"),
            " page."
          )
        : h(
            "p",
            null,
            "Provider connection credentials and sensitive tokens are encrypted at rest and never written to application logs. Self-hosted installations store and process data solely on the operator’s own infrastructure."
          )
    ),
    footer: options?.footer,
    footerVariant: "legal",
    sender: "Mailquilt",
    title: "Privacy policy",
  });

/** Server-rendered `/legal/acceptable-use` page (Acceptable Use Policy). */
export const renderAcceptableUsePage = (footer?: PublicPageFooter) =>
  page({
    align: "left",
    body: h(
      "div",
      { className: "mq-legal" },
      h("p", null, `Effective date: ${LEGAL_EFFECTIVE_DATE}`),
      h(
        "p",
        null,
        "Mailquilt may only be used to send lawful, permission-based email. Organizations that violate this policy may be suspended without notice."
      ),
      h("h2", null, "Prohibited uses"),
      h(
        "ul",
        null,
        h(
          "li",
          null,
          "Sending unsolicited bulk email (spam) or emailing purchased, rented, or scraped contact lists."
        ),
        h(
          "li",
          null,
          "Phishing, credential harvesting, impersonation, or distributing malware."
        ),
        h(
          "li",
          null,
          "Circumventing unsubscribe requests, opt-outs, or bounce and complaint suppressions."
        ),
        h(
          "li",
          null,
          "Using public pages or outbound connections to probe or attack third-party or internal networks."
        )
      ),
      h("h2", null, "Reporting violations"),
      footer?.showAbuseLink === true
        ? h(
            "p",
            null,
            "Suspected violations can be reported on our ",
            h("a", { href: "/abuse" }, "Report abuse"),
            " page."
          )
        : h(
            "p",
            null,
            "To report a suspected violation, use the sender’s postal address in the email footer or forward the full message with original headers to the sending domain’s abuse address or hosting provider."
          )
    ),
    footer,
    footerVariant: "legal",
    sender: "Mailquilt",
    title: "Acceptable use policy",
  });

/** Server-rendered `/legal/dpa` page (GDPR Data Processing Agreement). */
export const renderDpaPage = (footer?: PublicPageFooter) =>
  page({
    align: "left",
    body: h(
      "div",
      { className: "mq-legal" },
      h("p", null, `Effective date: ${LEGAL_EFFECTIVE_DATE}`),
      h(
        "p",
        null,
        "This Data Processing Agreement (DPA) forms part of the ",
        h("a", { href: "/legal/terms" }, "Terms of service"),
        " for Mailquilt Cloud (operated by Mailquilt, mailquilt.com) and governs Mailquilt’s processing of personal data on behalf of each Customer Organization under the EU General Data Protection Regulation (GDPR), the UK GDPR, and applicable data protection laws. Self-hosted Mailquilt installations run exclusively on infrastructure operated by the self-hoster and are not processed by Mailquilt."
      ),
      h("h2", null, "Roles and scope of processing"),
      h(
        "p",
        null,
        "Each Customer acts as the data controller (or processor on behalf of its own clients) for Contact records, Subscriptions, Tags, Segments, Events, Templates, Campaigns, Automations, and delivery records stored in its Organization. Mailquilt acts solely as a data processor processing personal data on documented Customer instructions to provide, secure, and maintain Mailquilt Cloud."
      ),
      h("h2", null, "Categories of personal data"),
      h(
        "ul",
        null,
        h(
          "li",
          null,
          "Contact identifiers and attributes: email addresses, Customer-defined typed custom fields, Tags, List Subscriptions, Opt-outs, Suppressions, and append-only consent records."
        ),
        h(
          "li",
          null,
          "Activity and delivery metadata: Contact Events reported through the Events API or Incoming Webhooks, plus per-recipient delivery, open, click, bounce, complaint, and unsubscribe events."
        ),
        h(
          "li",
          null,
          "Member account records: Member names, email addresses, role assignments, and security audit entries."
        )
      ),
      h("h2", null, "Data retention and post-cancellation deletion"),
      h(
        "div",
        { className: "mq-legal-table-wrap" },
        h(
          "table",
          null,
          h(
            "thead",
            null,
            h(
              "tr",
              null,
              h("th", null, "Data category"),
              h("th", null, "Retention window")
            )
          ),
          h(
            "tbody",
            null,
            h(
              "tr",
              null,
              h(
                "td",
                null,
                "Contacts, Lists, Subscriptions, Tags, Segments, Templates, Campaigns, Automations, Suppressions, aggregate Campaign totals, and Contact engagement summaries"
              ),
              h("td", null, "Retained while the hosted Plan remains active.")
            ),
            h(
              "tr",
              null,
              h(
                "td",
                null,
                "Raw delivery events, Contact Events, per-recipient Campaign delivery records, Transactional Message records, per-link click records, terminal Automation delivery records, and Automation Run step history"
              ),
              h(
                "td",
                null,
                "13 months, after which monthly database partitions are dropped and terminal operational rows are pruned automatically."
              )
            ),
            h(
              "tr",
              null,
              h(
                "td",
                null,
                "Organization security event log, double opt-in confirmation delivery logs, deduplication claims, and consent manager withdrawal ledger"
              ),
              h(
                "td",
                null,
                "365 days by default (configurable 90–3650 days via SECURITY_LOG_RETENTION_DAYS), pruned daily."
              )
            ),
            h(
              "tr",
              null,
              h(
                "td",
                null,
                "Contact import skipped rows, billing webhook deduplication records, outbound webhook delivery logs, and incoming provider webhook delivery logs"
              ),
              h("td", null, "90 days, pruned daily.")
            ),
            h(
              "tr",
              null,
              h(
                "td",
                null,
                "Expired authentication sessions, verification tokens, consumed ALTCHA challenge hashes, MCP OAuth authorization codes, expired or revoked MCP OAuth tokens, and expired MCP human approval requests"
              ),
              h("td", null, "Until expiration, pruned daily once expired.")
            ),
            h(
              "tr",
              null,
              h("td", null, "All Organization data after Plan cancellation"),
              h(
                "td",
                null,
                "30-day read-only export window, followed by permanent deletion of database records and uploaded object-storage images."
              )
            )
          )
        )
      ),
      h("h2", null, "Security controls"),
      h(
        "ul",
        null,
        h(
          "li",
          null,
          "Strict tenant isolation: every Organization endpoint and database repository query is scoped to a single Organization, backed by automated cross-Organization isolation tests."
        ),
        h(
          "li",
          null,
          "Encryption in transit and at rest: HTTPS with HSTS for web and API traffic; AES-256-GCM row-bound encryption under versioned keys for Provider Connection credentials, SMTP and Lettermint webhook signing secrets, Incoming and Outbound Webhook signing secrets, and BYO address verification API keys, which are write-only and never logged."
        ),
        h(
          "li",
          null,
          "Access and authentication controls: role-based access control (owner, admin, member), optional TOTP two-factor authentication, 10-minute recent sign-in re-confirmation on sensitive actions, scoped SHA-256-hashed API keys, and SSRF protection on outbound network requests."
        ),
        h(
          "li",
          null,
          "Cookieless public pages: unsubscribe, preference center, double opt-in confirmation, signup, tracking, and legal pages run on a separate domain without session cookies and with strict Content Security Policy headers."
        ),
        h(
          "li",
          null,
          "Scrubbed logs and no Contact telemetry: application logs exclude email addresses and message content, and server-side telemetry contains zero Contact data or IP addresses."
        )
      ),
      h("h2", null, "Data subject rights assistance"),
      h(
        "p",
        null,
        "Mailquilt Cloud provides built-in tools enabling Customers to respond to GDPR data subject requests directly: single-Contact GDPR JSON export (including custom fields, Subscriptions, Tags, consent history, Events, and delivery history), append-only consent logs, self-service unsubscribe and preference center pages, and Contact deletion (which erases personal attributes while preserving a non-removable unsubscribed Suppression when required to keep honoring an Opt-out or unsubscribe)."
      ),
      h("h2", null, "Subprocessors"),
      h(
        "p",
        null,
        "Mailquilt Cloud engages a limited set of infrastructure and billing subprocessors listed on our public ",
        h("a", { href: "/legal/subprocessors" }, "Subprocessors"),
        " page and provides at least 30 days’ advance notice before adding a new subprocessor that processes Customer personal data. Customer-connected sending Providers (Amazon SES, Mailgun, Postmark, SendGrid, Lettermint, and SMTP relays) and optional third-party address verification accounts (ZeroBounce, MillionVerifier, or Bouncer) are contracted and controlled directly by the Customer as the Customer’s own subprocessors."
      ),
      h("h2", null, "Personal data breach notification"),
      h(
        "p",
        null,
        "If Mailquilt confirms a personal data breach affecting Customer data on Mailquilt Cloud, Mailquilt will notify affected Organization owners without undue delay—and no later than 48 hours after confirmation—with the nature of the breach, the categories and approximate scope of affected records, mitigation steps taken or planned, and a contact point to assist the Customer with GDPR Articles 33 and 34 obligations."
      )
    ),
    footer,
    footerVariant: "legal",
    sender: "Mailquilt",
    title: "Data processing agreement",
  });

/** Server-rendered `/legal/subprocessors` page (Public Subprocessor List). */
export const renderSubprocessorsPage = (footer?: PublicPageFooter) =>
  page({
    align: "left",
    body: h(
      "div",
      { className: "mq-legal" },
      h("p", null, `Last updated: ${LEGAL_EFFECTIVE_DATE}`),
      h(
        "p",
        null,
        "This page lists the third-party subprocessors engaged by Mailquilt (mailquilt.com) to operate Mailquilt Cloud, in connection with our ",
        h("a", { href: "/legal/dpa" }, "Data processing agreement"),
        " and ",
        h("a", { href: "/legal/privacy" }, "Privacy policy"),
        ". Self-hosted Mailquilt installations run on your own infrastructure and do not use Mailquilt Cloud subprocessors."
      ),
      h("h2", null, "Mailquilt Cloud subprocessors"),
      h(
        "div",
        { className: "mq-legal-table-wrap" },
        h(
          "table",
          null,
          h(
            "thead",
            null,
            h(
              "tr",
              null,
              h("th", null, "Subprocessor"),
              h("th", null, "Purpose"),
              h("th", null, "Data handled")
            )
          ),
          h(
            "tbody",
            null,
            h(
              "tr",
              null,
              h("td", null, h("strong", null, "Hetzner Cloud")),
              h(
                "td",
                null,
                "Application compute and PostgreSQL database hosting (EU)"
              ),
              h(
                "td",
                null,
                "Organization data, Contacts, Subscriptions, Templates, Campaigns, Automations, and encrypted credentials."
              )
            ),
            h(
              "tr",
              null,
              h("td", null, h("strong", null, "Cloudflare / R2")),
              h(
                "td",
                null,
                "Edge DNS/network protection, Turnstile bot protection on hosted forms and sign-in, and R2 object storage"
              ),
              h(
                "td",
                null,
                "Edge HTTP routing metadata, Turnstile challenge verification, and uploaded Template images stored in R2."
              )
            ),
            h(
              "tr",
              null,
              h("td", null, h("strong", null, "Creem")),
              h(
                "td",
                null,
                "Merchant of Record billing, invoicing, payment processing, and global VAT/tax compliance"
              ),
              h(
                "td",
                null,
                "Billing Account holder details, Plan tier, and payment/tax records. Zero Contact data or email content."
              )
            ),
            h(
              "tr",
              null,
              h("td", null, h("strong", null, "PostHog")),
              h(
                "td",
                null,
                "Server-side product telemetry, hosted first-touch acquisition attribution, and voluntary hosted trial-expiry/cancellation feedback (PostHog EU Cloud or configured POSTHOG_HOST, $geoip_disable: true, IP discarding enabled)"
              ),
              h(
                "td",
                null,
                "Coarse enum, boolean, and bucketed feature counts; hosted first-touch UTM/referrer/channel attribution; and optional owner-submitted trial/cancellation reason codes and short notes. Zero Contact data, zero IP addresses, and no browser or public-page tracking."
              )
            )
          )
        )
      ),
      h(
        "h2",
        null,
        "Customer-connected services (not Mailquilt subprocessors)"
      ),
      h(
        "p",
        null,
        "Mailquilt does not operate email sending infrastructure or resell third-party list verification. Each Organization connects and pays its own third-party services directly:"
      ),
      h(
        "ul",
        null,
        h(
          "li",
          null,
          h(
            "strong",
            null,
            "Sending Providers (Amazon SES, Mailgun, Postmark, SendGrid, Lettermint, SMTP): "
          ),
          "Each Organization connects its own Provider Connection credentials and contracts directly with its chosen Provider. Your sending Provider is your own subprocessor, not Mailquilt’s."
        ),
        h(
          "li",
          null,
          h(
            "strong",
            null,
            "Optional address verification account (ZeroBounce, MillionVerifier, or Bouncer): "
          ),
          "Organizations that opt into third-party address verification supply their own API key under their own contract with ZeroBounce, MillionVerifier, or Bouncer. Your chosen verifier is the Customer’s subprocessor, not Mailquilt’s."
        )
      ),
      h("h2", null, "Updates and notice"),
      h(
        "p",
        null,
        "We keep this list current whenever Mailquilt Cloud adds or replaces an infrastructure or billing subprocessor, with at least 30 days’ advance notice to affected Customers for new subprocessors handling personal data."
      )
    ),
    footer,
    footerVariant: "legal",
    sender: "Mailquilt",
    title: "Subprocessors",
  });
