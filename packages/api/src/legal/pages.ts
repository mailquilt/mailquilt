import { createElement as h } from "react";

import { page } from "../public-pages/shell.ts";

/** Server-rendered `/abuse` page with instructions for reporting email abuse. */
export const renderAbusePage = (abuseEmail: string | null) =>
  page({
    block: "full",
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
            "Forward the full message including original email headers to the operator of this Mailquilt installation."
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
    title: "Report abuse",
  });

/** Server-rendered `/legal/terms` page (Terms of Service). */
export const renderTermsPage = () =>
  page({
    block: "full",
    body: h(
      "div",
      { className: "mq-legal" },
      h(
        "p",
        null,
        "By using this Mailquilt service, you agree to these Terms of Service and our Acceptable Use Policy."
      ),
      h("h2", null, "Accounts and Organizations"),
      h(
        "p",
        null,
        "You are responsible for maintaining the security of your account, your Provider Connection credentials, and all messages sent by members of your Organization."
      ),
      h("h2", null, "Sending and Suspension"),
      h(
        "p",
        null,
        "You must obtain verifiable permission from every recipient before sending marketing email, include a working unsubscribe link and accurate postal address in every Campaign, and honor opt-outs and suppressions promptly. We may suspend an Organization immediately if it sends unsolicited email, phishing, or malware, or otherwise violates our Acceptable Use Policy."
      ),
      h("h2", null, "Service Availability"),
      h(
        "p",
        null,
        "This service is provided on an as-is basis. Email delivery is performed through the Provider Connections you configure."
      )
    ),
    title: "Terms of Service",
  });

/** Server-rendered `/legal/privacy` page (Privacy Policy). */
export const renderPrivacyPage = () =>
  page({
    block: "full",
    body: h(
      "div",
      { className: "mq-legal" },
      h(
        "p",
        null,
        "This Privacy Policy describes how this Mailquilt installation handles account data, Contact records, and public page visits."
      ),
      h("h2", null, "Public Pages"),
      h(
        "p",
        null,
        "Public unsubscribe, preference center, double opt-in confirmation, signup, legal, and abuse pages do not set tracking cookies."
      ),
      h("h2", null, "Contact and Delivery Data"),
      h(
        "p",
        null,
        "Organizations using Mailquilt store Contact email addresses, Subscriptions, Opt-outs, Suppressions, and delivery events to send requested email and honor consent choices. Raw delivery events are retained only for the installation’s configured retention window."
      ),
      h("h2", null, "Security"),
      h(
        "p",
        null,
        "Provider Connection credentials and sensitive tokens are encrypted at rest and never written to application logs."
      )
    ),
    title: "Privacy Policy",
  });

/** Server-rendered `/legal/acceptable-use` page (Acceptable Use Policy). */
export const renderAcceptableUsePage = () =>
  page({
    block: "full",
    body: h(
      "div",
      { className: "mq-legal" },
      h(
        "p",
        null,
        "Mailquilt may only be used to send lawful, permission-based email. Organizations that violate this policy may be suspended without notice."
      ),
      h("h2", null, "Prohibited Uses"),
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
          "Circumventing unsubscribe requests, Opt-outs, or bounce and complaint Suppressions."
        ),
        h(
          "li",
          null,
          "Using public pages or outbound connections to probe or attack third-party or internal networks."
        )
      ),
      h("h2", null, "Reporting Violations"),
      h(
        "p",
        null,
        "Suspected violations can be reported on our ",
        h("a", { href: "/abuse" }, "Report abuse"),
        " page."
      )
    ),
    title: "Acceptable Use Policy",
  });
