import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";

import { assert, describe, it } from "@effect/vitest";
import type { PublicSignupForm } from "@repo/core";
import {
  DEFAULT_ADDRESS_CHECK_SETTINGS,
  ListIdSchema,
  OrganizationIdSchema,
  signupFormEmbedHtml,
} from "@repo/domain";

import { SIGNUP_HCAPTCHA_SCRIPT_PATH } from "./hcaptcha-script.ts";
import { signupFormPage, submittedSignupPage } from "./pages.ts";
import {
  SIGNUP_TYPO_SCRIPT,
  SIGNUP_TYPO_SCRIPT_HASH,
  SIGNUP_TYPO_SCRIPT_PATH,
} from "./typo-script.ts";

const PUBLIC_PAGES_CSS = readFileSync(
  path.join(import.meta.dirname, "..", "public-pages", "public-pages.css"),
  "utf-8"
);

const XSS = '<script>alert("xss")</script>';

const SCRIPT_SRC_PATTERN = /<script\b[^>]*\bsrc="(?<src>[^"]+)"/gu;

const extractScriptSrcs = (html: string) =>
  [...html.matchAll(SCRIPT_SRC_PATTERN)].map(
    (match) => match.groups?.src ?? ""
  );

const sampleForm = (overrides: Partial<PublicSignupForm> = {}) =>
  ({
    addressCheckSettings: DEFAULT_ADDRESS_CHECK_SETTINGS,
    buttonLabel: "Join now",
    description: "Weekly product notes.",
    doubleOptIn: true,
    heading: "Acme Dispatch",
    listId: ListIdSchema.make("lst_01h455vb4pex5vsknk084sn02q"),
    listName: "Newsletter",
    organizationId: OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02q"),
    organizationName: "Acme Co",
    slug: "acme-dispatch",
    successMessage: null,
    ...overrides,
  }) satisfies PublicSignupForm;

describe("public signup pages", () => {
  it("escapes user and List content in the hosted page and embed snippet", () => {
    const form = sampleForm({
      buttonLabel: `Join ${XSS}`,
      description: `Read ${XSS}`,
      heading: `News ${XSS}`,
      organizationName: `Acme ${XSS}`,
      successMessage: `Thanks ${XSS}`,
    });

    const pageHtml = signupFormPage({
      action: "/subscribe/acme-dispatch",
      challenge: { fieldName: "website", kind: "honeypot" },
      email: `a" onclick="${XSS}`,
      form,
    });

    assert.isFalse(pageHtml.includes(XSS));
    assert.isTrue(pageHtml.includes("&lt;script&gt;"));
    assert.isTrue(pageHtml.includes('name="website"'));
    assert.isFalse(pageHtml.includes("cf-turnstile"));

    const submittedHtml = submittedSignupPage(form);

    assert.isFalse(submittedHtml.includes(XSS));
    assert.isTrue(submittedHtml.includes("&lt;script&gt;"));

    const embed = signupFormEmbedHtml({
      actionUrl: 'https://mail.example.com/subscribe/acme?a="b"',
      buttonLabel: `Subscribe ${XSS}`,
      challenge: { fieldName: "website", kind: "honeypot" },
    });

    assert.isFalse(embed.includes(XSS));
    assert.isTrue(embed.includes("&lt;script&gt;"));
    assert.isTrue(embed.includes("&quot;b&quot;"));
  });

  it("renders hCaptcha script, widget, embed snippet, and fail-closed unavailable notice", () => {
    const html = signupFormPage({
      action: "/subscribe/acme-dispatch",
      challenge: { kind: "hcaptcha", siteKey: "hc-site-123" },
      form: sampleForm(),
    });

    const scriptSrcs = extractScriptSrcs(html);
    assert.strictEqual(scriptSrcs.length, 3);
    assert.isTrue(
      scriptSrcs.every(
        (src) =>
          new URL(src, "https://mail.example.com").hostname !==
          "challenges.cloudflare.com"
      )
    );
    assert.include(
      scriptSrcs,
      "https://js.hcaptcha.com/1/api.js?render=explicit&amp;onload=__mailquiltHCaptchaOnLoad"
    );
    assert.include(scriptSrcs, SIGNUP_HCAPTCHA_SCRIPT_PATH);
    assert.isTrue(html.includes('class="h-captcha"'));
    assert.isTrue(html.includes('data-sitekey="hc-site-123"'));
    assert.isFalse(html.includes("cf-turnstile"));

    const embed = signupFormEmbedHtml({
      actionUrl: "https://mail.example.com/subscribe/acme-dispatch",
      buttonLabel: "Subscribe",
      challenge: { kind: "hcaptcha", siteKey: "hc-site-123" },
    });

    assert.include(
      extractScriptSrcs(embed),
      "https://js.hcaptcha.com/1/api.js"
    );
    assert.isTrue(embed.includes('class="h-captcha"'));
    assert.isTrue(embed.includes('data-sitekey="hc-site-123"'));

    const unavailableHtml = signupFormPage({
      action: "/subscribe/acme-dispatch",
      challenge: { kind: "unavailable", provider: "hcaptcha" },
      form: sampleForm(),
    });

    assert.strictEqual(extractScriptSrcs(unavailableHtml).length, 1);
    assert.include(unavailableHtml, "mq-notice mq-notice-error");
    assert.include(unavailableHtml, "hCaptcha isn’t configured");
  });

  it("renders Cloudflare Turnstile script and widget when Turnstile is active", () => {
    const html = signupFormPage({
      action: "/subscribe/acme-dispatch",
      challenge: { kind: "turnstile", siteKey: "0x4AAAAAAA" },
      form: sampleForm(),
    });

    assert.include(
      extractScriptSrcs(html),
      "https://challenges.cloudflare.com/turnstile/v0/api.js"
    );
    assert.isTrue(html.includes('class="cf-turnstile"'));
    assert.isTrue(html.includes('data-sitekey="0x4AAAAAAA"'));
    assert.isFalse(html.includes('name="website"'));

    const embed = signupFormEmbedHtml({
      actionUrl: "https://mail.example.com/subscribe/acme-dispatch",
      buttonLabel: "Subscribe",
      challenge: { kind: "turnstile", siteKey: "0x4AAAAAAA" },
    });

    assert.include(
      extractScriptSrcs(embed),
      "https://challenges.cloudflare.com/turnstile/v0/api.js"
    );
    assert.isTrue(embed.includes('data-sitekey="0x4AAAAAAA"'));
  });

  it("ties validation errors directly to the email input", () => {
    const html = signupFormPage({
      action: "/subscribe/acme-dispatch",
      challenge: { fieldName: "website", kind: "honeypot" },
      email: "bad",
      error: "Enter an email address like name@example.com.",
      form: sampleForm(),
    });

    assert.isTrue(html.includes('aria-invalid="true"'));
    assert.isTrue(html.includes('aria-describedby="signup-email-error"'));
    assert.isTrue(html.includes('id="signup-email-error"'));
    assert.isTrue(
      html.includes("Enter an email address like name@example.com.")
    );
  });

  it("renders form-level verification errors without marking the email input invalid", () => {
    const html = signupFormPage({
      action: "/subscribe/acme-dispatch",
      challenge: { kind: "turnstile", siteKey: "0x4AAAAAAA" },
      email: "ada@example.com",
      form: sampleForm(),
      formError: "We couldn’t verify your submission. Please try again.",
    });

    const formHtml = html.slice(html.indexOf("<form"));

    assert.notInclude(formHtml, 'aria-invalid="true"');
    assert.notInclude(formHtml, "mq-signup-input-error");
    assert.include(formHtml, 'class="mq-notice mq-notice-error"');
    assert.include(formHtml, 'id="signup-form-error"');
    assert.include(
      formHtml,
      "We couldn’t verify your submission. Please try again."
    );
  });

  it("renders a non-destructive inline typo suggestion and matches its CSP script hash", () => {
    assert.strictEqual(
      SIGNUP_TYPO_SCRIPT_HASH,
      `sha256-${createHash("sha256").update(SIGNUP_TYPO_SCRIPT).digest("base64")}`
    );

    const html = signupFormPage({
      action: "/subscribe/acme-dispatch",
      challenge: { fieldName: "website", kind: "honeypot" },
      email: "ada@gmial.com",
      form: sampleForm(),
      typoSuggestion: {
        original: "ada@gmial.com",
        suggested: "ada@gmail.com",
        suggestedDomain: "gmail.com",
      },
    });

    assert.isTrue(html.includes("Did you mean "));
    assert.isTrue(html.includes("ada@gmail.com"));
    assert.isTrue(html.includes("Use gmail.com"));
    assert.isTrue(html.includes("Keep"));
    assert.isTrue(html.includes('id="signup-typo-slot"'));
    assert.isTrue(html.includes('name="keep_email"'));

    const formHtml = html.slice(html.indexOf("<form"));
    const submitIndex = formHtml.indexOf("mq-public-action");
    const typoSlotIndex = formHtml.indexOf('id="signup-typo-slot"');
    const formCloseIndex = formHtml.indexOf("</form>");

    assert.isAbove(submitIndex, -1);
    assert.isAbove(typoSlotIndex, submitIndex);
    assert.isBelow(typoSlotIndex, formCloseIndex);
    assert.include(
      html,
      `<script src="${SIGNUP_TYPO_SCRIPT_PATH}" defer></script>`
    );
    assert.notInclude(html, "<style>");
    assert.include(PUBLIC_PAGES_CSS, ".mq-signup-typo-slot:empty");
    assert.include(PUBLIC_PAGES_CSS, "margin-top: -12px;");
    assert.notInclude(
      PUBLIC_PAGES_CSS,
      ".mq-signup-typo-slot:empty { display: none; }"
    );

    const emptySlotHtml = signupFormPage({
      action: "/subscribe/acme-dispatch",
      challenge: { fieldName: "website", kind: "honeypot" },
      form: sampleForm(),
    });

    const emptyFormHtml = emptySlotHtml.slice(emptySlotHtml.indexOf("<form"));
    const emptySubmitIndex = emptyFormHtml.indexOf("mq-public-action");
    const emptySlotIndex = emptyFormHtml.indexOf('id="signup-typo-slot"');

    assert.isAbove(emptySubmitIndex, -1);
    assert.isAbove(emptySlotIndex, emptySubmitIndex);
  });

  it("adds spam-folder and 7-day expiry guidance only for double opt-in submissions", () => {
    const doubleOptInHtml = submittedSignupPage(
      sampleForm({ doubleOptIn: true, successMessage: null })
    );

    assert.include(
      doubleOptInHtml,
      "Check your email to confirm your subscription."
    );
    assert.include(doubleOptInHtml, "spam or junk folder");
    assert.include(doubleOptInHtml, "expire after 7 days");
    assert.notInclude(doubleOptInHtml.toLowerCase(), "we sent");

    const customDoubleOptInHtml = submittedSignupPage(
      sampleForm({ doubleOptIn: true, successMessage: "Thanks for joining." })
    );

    assert.include(customDoubleOptInHtml, "Thanks for joining.");
    assert.include(customDoubleOptInHtml, "spam or junk folder");
    assert.include(customDoubleOptInHtml, "expire after 7 days");

    const singleOptInHtml = submittedSignupPage(
      sampleForm({ doubleOptIn: false, successMessage: null })
    );

    assert.include(singleOptInHtml, "You’re subscribed.");
    assert.notInclude(singleOptInHtml, "spam or junk folder");
    assert.notInclude(singleOptInHtml, "expire after 7 days");
  });

  it("renders unchecked optional tracking opt-in checkbox in EN and fr-CA when enabled", () => {
    const offHtml = signupFormPage({
      action: "/subscribe/acme-dispatch",
      challenge: { fieldName: "website", kind: "honeypot" },
      form: sampleForm({ showTrackingOptIn: false }),
    });

    assert.notInclude(offHtml, 'name="tracking_opt_in"');

    const enHtml = signupFormPage({
      action: "/subscribe/acme-dispatch",
      challenge: { fieldName: "website", kind: "honeypot" },
      form: sampleForm({ recipientLocale: "en", showTrackingOptIn: true }),
    });

    assert.include(enHtml, 'name="tracking_opt_in"');
    assert.notInclude(enHtml, 'id="signup-tracking-opt-in" checked');
    assert.include(
      enHtml,
      "Allow email open and link click measurement so we can improve future editions (optional)."
    );

    const frCaHtml = signupFormPage({
      action: "/subscribe/acme-dispatch",
      challenge: { fieldName: "website", kind: "honeypot" },
      form: sampleForm({ recipientLocale: "fr-CA", showTrackingOptIn: true }),
    });

    assert.include(
      frCaHtml,
      "Autoriser la mesure des ouvertures et des clics afin que nous puissions améliorer les prochaines éditions (facultatif)."
    );

    const checkedHtml = signupFormPage({
      action: "/subscribe/acme-dispatch",
      challenge: { fieldName: "website", kind: "honeypot" },
      form: sampleForm({ recipientLocale: "en", showTrackingOptIn: true }),
      trackingOptIn: true,
    });

    assert.include(checkedHtml, 'id="signup-tracking-opt-in"');
    assert.match(
      checkedHtml,
      /<input[^>]*id="signup-tracking-opt-in"[^>]*checked=""/u
    );

    for (const locale of ["ar", "he", "fa", "ur"] as const) {
      const rtlHtml = signupFormPage({
        action: "/subscribe/acme-dispatch",
        challenge: { fieldName: "website", kind: "honeypot" },
        form: sampleForm({ recipientLocale: locale, showTrackingOptIn: true }),
      });

      assert.include(rtlHtml, `<html lang="${locale}" dir="rtl"`);
      assert.include(
        rtlHtml,
        '<div class="mq-signup-field" dir="ltr" lang="en">'
      );
    }
  });
});
