import { assert, describe, it } from "@effect/vitest";
import type { PublicSignupForm } from "@repo/core";
import {
  ListIdSchema,
  OrganizationIdSchema,
  signupFormEmbedHtml,
} from "@repo/domain";

import { signupFormPage, submittedSignupPage } from "./pages.ts";

const XSS = '<script>alert("xss")</script>';

const sampleForm = (overrides: Partial<PublicSignupForm> = {}) =>
  ({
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

  it("renders Cloudflare Turnstile script and widget when Turnstile is active", () => {
    const html = signupFormPage({
      action: "/subscribe/acme-dispatch",
      challenge: { kind: "turnstile", siteKey: "0x4AAAAAAA" },
      form: sampleForm(),
    });

    assert.isTrue(
      html.includes("https://challenges.cloudflare.com/turnstile/v0/api.js")
    );
    assert.isTrue(html.includes('class="cf-turnstile"'));
    assert.isTrue(html.includes('data-sitekey="0x4AAAAAAA"'));
    assert.isFalse(html.includes('name="website"'));

    const embed = signupFormEmbedHtml({
      actionUrl: "https://mail.example.com/subscribe/acme-dispatch",
      buttonLabel: "Subscribe",
      challenge: { kind: "turnstile", siteKey: "0x4AAAAAAA" },
    });

    assert.isTrue(
      embed.includes("https://challenges.cloudflare.com/turnstile/v0/api.js")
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
});
