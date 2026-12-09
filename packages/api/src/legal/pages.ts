import { createElement as h } from "react";

import { page } from "../public-pages/shell.ts";

/** Server-rendered `/abuse` page with instructions for reporting email abuse. */
export const renderAbusePage = (abuseEmail: string | null) =>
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
    sender: "Mailquilt",
    title: "Report abuse",
  });

/** Server-rendered `/legal/terms` page (Terms of Service). */
export const renderTermsPage = () =>
  page({
    align: "left",
    body: h(
      "div",
      { className: "mq-legal" },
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
    sender: "Mailquilt",
    title: "Terms of service",
  });

/** Server-rendered `/legal/privacy` page (Privacy Policy). */
export const renderPrivacyPage = (options?: { readonly hosted?: boolean }) =>
  page({
    align: "left",
    body: h(
      "div",
      { className: "mq-legal" },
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
              "This hosted Mailquilt service collects anonymous, server-side product usage metrics (such as provider types and coarse feature counts) via PostHog US Cloud without storing IP addresses, browser cookies, email addresses, or message content. Public recipient pages are never tracked."
            )
          )
        : null,
      h("h2", null, "Security"),
      h(
        "p",
        null,
        "Provider connection credentials and sensitive tokens are encrypted at rest and never written to application logs."
      )
    ),
    sender: "Mailquilt",
    title: "Privacy policy",
  });

/** Server-rendered `/legal/acceptable-use` page (Acceptable Use Policy). */
export const renderAcceptableUsePage = () =>
  page({
    align: "left",
    body: h(
      "div",
      { className: "mq-legal" },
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
      h(
        "p",
        null,
        "Suspected violations can be reported on our ",
        h("a", { href: "/abuse" }, "Report abuse"),
        " page."
      )
    ),
    sender: "Mailquilt",
    title: "Acceptable use policy",
  });
