import { assert, describe, it } from "@effect/vitest";

import {
  billingPaymentFailedEmailContent,
  billingReadOnlyReminderEmailContent,
  billingUsageAlertEmailContent,
  campaignAutoPausedEmailContent,
  campaignAutoPausedEmailSubject,
  EMAIL_LOGO_PATH,
  emailVerificationContent,
  invitationEmailContent,
  invitationEmailSubject,
  MAGIC_LINK_EMAIL_SUBJECT,
  magicLinkEmailContent,
  PASSWORD_RESET_EMAIL_SUBJECT,
  passwordResetEmailContent,
  providerTestEmailContent,
  securityAlertEmailContent,
  securityAlertEmailSubject,
  systemMailerTestEmailContent,
  TEST_EMAIL_SUBJECT,
  VERIFICATION_EMAIL_SUBJECT,
} from "./system-email.ts";

describe("system email rendering", () => {
  it("renders multipart verification, magic-link, and password-reset emails with truthful lifetimes and escaped links", () => {
    const verify = emailVerificationContent({
      appOrigin: "https://app.mailquilt.example",
      url: "https://app.mailquilt.example/api/auth/verify-email?token=tok_1&next=%2F",
    });

    assert.strictEqual(verify.subject, VERIFICATION_EMAIL_SUBJECT);
    assert.include(verify.html, "Verify your email");
    assert.include(verify.html, "Verify email address");
    assert.include(
      verify.html,
      'href="https://app.mailquilt.example/api/auth/verify-email?token=tok_1&amp;next=%2F"'
    );
    assert.include(verify.html, "one hour");
    assert.include(
      verify.html,
      `src="https://app.mailquilt.example${EMAIL_LOGO_PATH}"`
    );
    assert.include(
      verify.text,
      "https://app.mailquilt.example/api/auth/verify-email?token=tok_1&next=%2F"
    );
    assert.include(verify.text, "one hour");

    const magic = magicLinkEmailContent({
      appOrigin: "https://app.mailquilt.example",
      url: "https://app.mailquilt.example/api/auth/magic-link/verify?token=tok_2",
    });

    assert.strictEqual(magic.subject, MAGIC_LINK_EMAIL_SUBJECT);
    assert.include(magic.html, "Sign in to Mailquilt");
    assert.include(magic.html, "5 minutes");
    assert.include(magic.text, "5 minutes");

    const reset = passwordResetEmailContent({
      appOrigin: "https://app.mailquilt.example",
      url: "https://app.mailquilt.example/reset-password?token=tok_3",
    });

    assert.strictEqual(reset.subject, PASSWORD_RESET_EMAIL_SUBJECT);
    assert.include(reset.html, "Reset your password");
    assert.include(reset.html, "signs out all active sessions");
    assert.include(reset.text, "signs out all active sessions");
  });

  it("uses grammatical role articles and escapes organization names in invitation emails", () => {
    const ownerInvite = invitationEmailContent({
      appOrigin: "https://app.mailquilt.example",
      organizationName: "Acme <Roasters> & Co",
      role: "owner",
      url: "https://app.mailquilt.example/invitations/accept?token=inv_1&ref=a",
    });

    assert.strictEqual(
      ownerInvite.subject,
      invitationEmailSubject("Acme <Roasters> & Co")
    );
    assert.notInclude(ownerInvite.html, "<Roasters>");
    assert.include(ownerInvite.html, "Acme &lt;Roasters&gt; &amp; Co");
    assert.include(ownerInvite.html, "as an owner.");
    assert.include(ownerInvite.text, "as an owner.");
    assert.include(ownerInvite.html, "Accept invitation");
    assert.include(
      ownerInvite.html,
      'href="https://app.mailquilt.example/invitations/accept?token=inv_1&amp;ref=a"'
    );

    const adminInvite = invitationEmailContent({
      organizationName: "Acme",
      role: "admin",
      url: "https://app.mailquilt.example/invitations/accept?token=inv_2",
    });

    assert.include(adminInvite.text, "as an admin.");

    const memberInvite = invitationEmailContent({
      organizationName: "Acme",
      role: "member",
      url: "https://app.mailquilt.example/invitations/accept?token=inv_3",
    });

    assert.include(memberInvite.text, "as a member.");
  });

  it("renders escaped security alert details and omits Performed by when actorEmail is null", () => {
    const withActor = securityAlertEmailContent({
      action: "API key <created>",
      actorEmail: "alex+ops@acmeroasters.example",
      appOrigin: "https://app.mailquilt.example",
      detail: 'Created key "Prod & <Stage>"',
      organizationName: "Acme <HQ>",
    });

    assert.strictEqual(
      withActor.subject,
      securityAlertEmailSubject("Acme <HQ>", "API key <created>")
    );
    assert.notInclude(withActor.html, "<created>");
    assert.notInclude(withActor.html, "<Stage>");
    assert.notInclude(withActor.html, "<HQ>");
    assert.include(withActor.html, "API key &lt;created&gt;");
    assert.include(
      withActor.html,
      "Created key &quot;Prod &amp; &lt;Stage&gt;&quot;"
    );
    assert.include(withActor.html, "Performed by");
    assert.include(withActor.html, "alex+ops@acmeroasters.example");
    assert.include(
      withActor.text,
      "Performed by: alex+ops@acmeroasters.example"
    );

    const withoutActor = securityAlertEmailContent({
      action: "Organization deleted",
      actorEmail: null,
      detail: "Deleted permanently.",
      organizationName: "Acme",
    });

    assert.notInclude(withoutActor.html, "Performed by");
    assert.notInclude(withoutActor.text, "Performed by");
  });

  it("renders provider test emails with escaped connection details and plain-text parity", () => {
    const testEmail = providerTestEmailContent({
      appOrigin: "https://app.mailquilt.example",
      connectionName: 'Main <SMTP> & "Relay"',
      providerDetail: "Amazon SES, eu-west-1",
    });

    assert.strictEqual(testEmail.subject, TEST_EMAIL_SUBJECT);
    assert.notInclude(testEmail.html, "<SMTP>");
    assert.include(testEmail.html, "Main &lt;SMTP&gt; &amp; &quot;Relay&quot;");
    assert.include(testEmail.html, "Amazon SES, eu-west-1");
    assert.include(testEmail.html, "Your connection works");
    assert.include(
      testEmail.text,
      'It was sent through your provider connection "Main <SMTP> & "Relay"" (Amazon SES, eu-west-1).'
    );
  });

  it("renders system mailer test emails with escaped provider details and plain-text parity", () => {
    const testEmail = systemMailerTestEmailContent({
      appOrigin: "https://app.mailquilt.example",
      providerDetail: "SMTP <relay.example>:587",
    });

    assert.strictEqual(testEmail.subject, TEST_EMAIL_SUBJECT);
    assert.notInclude(testEmail.html, "<relay.example>");
    assert.include(testEmail.html, "SMTP &lt;relay.example&gt;:587");
    assert.include(testEmail.html, "Account emails work");
    assert.include(
      testEmail.text,
      "account-email provider (SMTP <relay.example>:587)"
    );
  });

  it.each([
    ["plain HTTP on public host", "http://app.mailquilt.example"],
    ["HTTPS localhost", "https://localhost"],
    ["trailing-dot localhost", "https://localhost."],
    ["userinfo in origin", "https://user.name@localhost"],
    ["loopback IP", "https://127.0.0.1:8443"],
    ["shorthand IPv4", "https://127.1"],
    ["hex IPv4", "https://0x7f.0.0.1"],
    ["IPv6 loopback", "https://[::1]:8443"],
    ["local mDNS host", "https://mailquilt.local."],
    ["internal host", "https://mail.internal"],
    ["missing origin", null],
  ])(
    "falls back to text brand header without broken remote img for %s",
    (_label, appOrigin) => {
      const rendered = emailVerificationContent({
        appOrigin,
        url: "https://app.mailquilt.example/api/auth/verify-email?token=tok_local",
      });

      assert.notInclude(rendered.html, "<img ");
      assert.include(rendered.html, ">Mailquilt</span>");
    }
  );

  it("omits action links with non-http(s) URL schemes", () => {
    const scriptUrl = `${"java"}script:alert(1)`;
    const rendered = emailVerificationContent({ url: scriptUrl });

    assert.notInclude(rendered.html, "alert(1)");
    assert.notInclude(rendered.html, "<a ");
  });

  it("renders campaign auto-pause alerts with escaped subjects, details, and safe links", () => {
    const rendered = campaignAutoPausedEmailContent({
      appOrigin: "https://app.mailquilt.example",
      campaignSubject: "December <Roast> & Drop",
      campaignUrl:
        "https://app.mailquilt.example/campaigns/cmp_01h455vb4pex5vsknk084sn02q",
      detail: "Complaint rate reached 0.28% (4 of 1420 sent, limit: 0.2%).",
      organizationName: "Acme <HQ>",
      reason: "complaint-rate",
      remaining: 3380,
    });

    assert.strictEqual(
      rendered.subject,
      campaignAutoPausedEmailSubject("Acme <HQ>")
    );
    assert.notInclude(rendered.html, "<Roast>");
    assert.notInclude(rendered.html, "<HQ>");
    assert.include(rendered.html, "December &lt;Roast&gt; &amp; Drop");
    assert.include(rendered.html, "0.28%");
    assert.include(rendered.html, "3,380 unsent");
    assert.include(rendered.html, "Review campaign");
    assert.include(
      rendered.text,
      "https://app.mailquilt.example/campaigns/cmp_01h455vb4pex5vsknk084sn02q"
    );
  });

  it("explains the fixed 1M per-org Agency cap instead of recommending +10M combined blocks on organization-scoped alerts", () => {
    const agencyOrg = billingUsageAlertEmailContent({
      allowance: 1_000_000,
      appOrigin: "https://app.mailquilt.example",
      billingUrl: "https://app.mailquilt.example/billing",
      organizationName: "Client One",
      plan: "agency",
      scope: "organization",
      sentCount: 850_000,
      softBufferLimit: 1_100_000,
      status: "active",
      threshold: 80,
    });

    assert.include(agencyOrg.text, "fixed 1M emails/month cap");
    assert.include(agencyOrg.text, "do not lift this per-organization limit");
    assert.include(agencyOrg.text, "dedicated Scale plan");
    assert.notInclude(agencyOrg.text, "+$150/mo");
    assert.notInclude(agencyOrg.html, "+$150/mo");

    const agencyAccount = billingUsageAlertEmailContent({
      allowance: 10_000_000,
      appOrigin: "https://app.mailquilt.example",
      billingUrl: "https://app.mailquilt.example/billing",
      plan: "agency",
      scope: "account",
      sentCount: 8_500_000,
      softBufferLimit: 11_000_000,
      status: "active",
      threshold: 80,
    });

    assert.include(agencyAccount.text, "+$150/mo (+10M emails/month)");

    const pro = billingUsageAlertEmailContent({
      allowance: 1_000_000,
      appOrigin: "https://app.mailquilt.example",
      billingUrl: "https://app.mailquilt.example/billing",
      plan: "pro",
      scope: "account",
      sentCount: 850_000,
      softBufferLimit: 1_100_000,
      status: "active",
      threshold: 80,
    });

    assert.include(pro.text, "Upgrade to Scale (10M emails/month)");

    const scale = billingUsageAlertEmailContent({
      allowance: 10_000_000,
      appOrigin: "https://app.mailquilt.example",
      billingUrl: "https://app.mailquilt.example/billing",
      plan: "scale",
      scope: "account",
      sentCount: 8_500_000,
      softBufferLimit: 11_000_000,
      status: "active",
      threshold: 80,
    });

    assert.include(scale.text, "+$150/mo (+10M emails/month)");

    const trialing = billingUsageAlertEmailContent({
      allowance: 10_000,
      appOrigin: "https://app.mailquilt.example",
      billingUrl: "https://app.mailquilt.example/billing",
      plan: "pro",
      scope: "account",
      sentCount: 10_000,
      softBufferLimit: 11_000,
      status: "trialing",
      threshold: 100,
    });

    assert.include(trialing.text, "until you choose a paid plan.");
    assert.notInclude(trialing.text, "next billing period");
    assert.notInclude(trialing.text, "Upgrade to Scale");

    const beta = billingUsageAlertEmailContent({
      allowance: 500_000,
      appOrigin: "https://app.mailquilt.example",
      billingUrl: "https://app.mailquilt.example/billing",
      plan: "scale",
      scope: "account",
      sentCount: 400_000,
      softBufferLimit: 550_000,
      status: "beta",
      threshold: 80,
    });

    assert.include(beta.text, "comped beta limit");
    assert.notInclude(beta.text, "+$150/mo");
  });

  it("renders /billing links in payment-failed and read-only reminder emails", () => {
    const failed = billingPaymentFailedEmailContent({
      appOrigin: "https://app.mailquilt.example",
      billingUrl: "https://app.mailquilt.example/billing",
      graceEndsIso: "2026-12-30T00:00:00.000Z",
    });

    assert.include(failed.html, 'href="https://app.mailquilt.example/billing"');
    assert.include(failed.text, "https://app.mailquilt.example/billing");

    const reminder = billingReadOnlyReminderEmailContent({
      appOrigin: "https://app.mailquilt.example",
      billingUrl: "https://app.mailquilt.example/billing",
      day: 23,
      deleteAfterIso: "2027-01-15T00:00:00.000Z",
    });

    assert.include(
      reminder.html,
      'href="https://app.mailquilt.example/billing"'
    );
    assert.include(reminder.text, "https://app.mailquilt.example/billing");
  });
});
