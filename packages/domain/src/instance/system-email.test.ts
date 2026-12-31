import { assert, describe, it } from "@effect/vitest";

import {
  billingHighVolumeVerificationEmailContent,
  billingPaymentFailedEmailContent,
  billingReadOnlyReminderEmailContent,
  billingUsageAlertEmailContent,
  campaignAutoPausedEmailContent,
  EMAIL_LOGO_PATH,
  emailVerificationContent,
  invitationEmailContent,
  organizationTransferCancelledEmailContent,
  organizationTransferCompletedEmailContent,
  organizationTransferRequestEmailContent,
  magicLinkEmailContent,
  onboardingTrialEndingEmailContent,
  onboardingWelcomeEmailContent,
  passwordResetEmailContent,
  providerTestEmailContent,
  securityAlertEmailContent,
  sesHealthAlertEmailContent,
  systemMailerTestEmailContent,
} from "./system-email.ts";

describe("system email rendering", () => {
  it("renders multipart auth emails with escaped action links, logo URL, and accurate link lifetimes", () => {
    const verify = emailVerificationContent({
      appOrigin: "https://app.mailquilt.example",
      url: "https://app.mailquilt.example/api/auth/verify-email?token=tok_1&next=%2F",
    });

    assert.include(
      verify.html,
      'href="https://app.mailquilt.example/api/auth/verify-email?token=tok_1&amp;next=%2F"'
    );
    assert.include(
      verify.html,
      `src="https://app.mailquilt.example${EMAIL_LOGO_PATH}"`
    );
    assert.include(verify.html, "one hour");
    assert.include(
      verify.text,
      "https://app.mailquilt.example/api/auth/verify-email?token=tok_1&next=%2F"
    );

    const magic = magicLinkEmailContent({
      appOrigin: "https://app.mailquilt.example",
      url: "https://app.mailquilt.example/api/auth/magic-link/verify?token=tok_2",
    });

    assert.include(magic.html, "5 minutes");
    assert.include(magic.text, "5 minutes");

    const reset = passwordResetEmailContent({
      appOrigin: "https://app.mailquilt.example",
      url: "https://app.mailquilt.example/reset-password?token=tok_3",
    });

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

    assert.notInclude(ownerInvite.html, "<Roasters>");
    assert.include(ownerInvite.html, "Acme &lt;Roasters&gt; &amp; Co");
    assert.include(ownerInvite.html, "as an owner.");
    assert.include(ownerInvite.text, "as an owner.");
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

  it("renders and escapes Organization ownership transfer request, cancellation, and completion emails", () => {
    const requestEmail = organizationTransferRequestEmailContent({
      appOrigin: "https://app.mailquilt.example",
      initiatorEmail: "maya@harbor.example",
      initiatorName: "Maya <Agency>",
      initiatorStaysAsAdmin: true,
      organizationName: "Northbound <Roasters>",
      url: "https://app.mailquilt.example/transfers/accept?token=otr_1&x=2",
    });

    assert.notInclude(requestEmail.html, "<Roasters>");
    assert.notInclude(requestEmail.html, "<Agency>");
    assert.include(requestEmail.html, "Northbound &lt;Roasters&gt;");
    assert.include(requestEmail.html, "Maya &lt;Agency&gt;");
    assert.include(
      requestEmail.html,
      'href="https://app.mailquilt.example/transfers/accept?token=otr_1&amp;x=2"'
    );
    assert.include(requestEmail.text, "stay as an admin");

    const cancelledEmail = organizationTransferCancelledEmailContent({
      appOrigin: "https://app.mailquilt.example",
      cancelledByEmail: "maya@harbor.example",
      organizationName: "Northbound <Roasters>",
    });

    assert.notInclude(cancelledEmail.html, "<Roasters>");
    assert.include(cancelledEmail.html, "Northbound &lt;Roasters&gt;");
    assert.include(cancelledEmail.text, "maya@harbor.example");

    const completedTarget = organizationTransferCompletedEmailContent({
      appOrigin: "https://app.mailquilt.example",
      initiatorEmail: "maya@harbor.example",
      initiatorStaysAsAdmin: false,
      organizationName: "Northbound Roasters",
      recipientRole: "target",
      targetOwnerEmail: "clara@northbound.example",
    });

    assert.include(
      completedTarget.text,
      "now owned by your Mailquilt billing account"
    );
    assert.include(completedTarget.text, "removed from the organization");

    const completedInitiator = organizationTransferCompletedEmailContent({
      appOrigin: "https://app.mailquilt.example",
      initiatorEmail: "maya@harbor.example",
      initiatorStaysAsAdmin: true,
      organizationName: "Northbound Roasters",
      recipientRole: "initiator",
      targetOwnerEmail: "clara@northbound.example",
    });

    assert.include(completedInitiator.text, "clara@northbound.example");
    assert.include(
      completedInitiator.text,
      "remains a member with the admin role"
    );
  });

  it("escapes user-controlled fields in security, test, and auto-pause emails and omits Performed by when actorEmail is null", () => {
    const withActor = securityAlertEmailContent({
      action: "API key <created>",
      actorEmail: "alex+ops@acmeroasters.example",
      appOrigin: "https://app.mailquilt.example",
      detail: 'Created key "Prod & <Stage>"',
      organizationName: "Acme <HQ>",
    });

    assert.notInclude(withActor.html, "<created>");
    assert.notInclude(withActor.html, "<Stage>");
    assert.notInclude(withActor.html, "<HQ>");
    assert.include(withActor.html, "API key &lt;created&gt;");
    assert.include(
      withActor.html,
      "Created key &quot;Prod &amp; &lt;Stage&gt;&quot;"
    );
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

    const providerTest = providerTestEmailContent({
      appOrigin: "https://app.mailquilt.example",
      connectionName: 'Main <SMTP> & "Relay"',
      providerDetail: "Amazon SES, eu-west-1",
    });

    assert.notInclude(providerTest.html, "<SMTP>");
    assert.include(
      providerTest.html,
      "Main &lt;SMTP&gt; &amp; &quot;Relay&quot;"
    );
    assert.include(providerTest.text, 'Main <SMTP> & "Relay"');

    const mailerTest = systemMailerTestEmailContent({
      appOrigin: "https://app.mailquilt.example",
      providerDetail: "SMTP <relay.example>:587",
    });

    assert.notInclude(mailerTest.html, "<relay.example>");
    assert.include(mailerTest.html, "SMTP &lt;relay.example&gt;:587");
    assert.include(mailerTest.text, "SMTP <relay.example>:587");

    const autoPaused = campaignAutoPausedEmailContent({
      appOrigin: "https://app.mailquilt.example",
      campaignSubject: "December <Roast> & Drop",
      campaignUrl:
        "https://app.mailquilt.example/campaigns/cmp_01h455vb4pex5vsknk084sn02q",
      detail: "Complaint rate reached 0.28% (4 of 1420 sent, limit: 0.08%).",
      organizationName: "Acme <HQ>",
      reason: "complaint-rate",
      remaining: 3380,
    });

    assert.notInclude(autoPaused.html, "<Roast>");
    assert.notInclude(autoPaused.html, "<HQ>");
    assert.include(autoPaused.html, "December &lt;Roast&gt; &amp; Drop");
    assert.include(autoPaused.html, "Complaint rate exceeded 0.08%");
    assert.include(autoPaused.html, "3,380 unsent");
    assert.include(
      autoPaused.text,
      "https://app.mailquilt.example/campaigns/cmp_01h455vb4pex5vsknk084sn02q"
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

  it("branches billing usage guidance across Starter, Pro, Agency, Scale, trialing, and beta", () => {
    const starter = billingUsageAlertEmailContent({
      allowance: 100_000,
      appOrigin: "https://app.mailquilt.example",
      billingUrl: "https://app.mailquilt.example/billing",
      organizationName: "Client <One>",
      plan: "starter",
      scope: "account",
      sentCount: 85_000,
      softBufferLimit: 110_000,
      status: "active",
      threshold: 80,
    });

    assert.notInclude(starter.html, "<One>");
    assert.include(starter.text, "Upgrade to Pro (1M emails/month)");

    const agencyOrg = billingUsageAlertEmailContent({
      allowance: 5_000_000,
      appOrigin: "https://app.mailquilt.example",
      billingUrl: "https://app.mailquilt.example/billing",
      organizationName: "Client <One>",
      plan: "agency",
      scope: "organization",
      sentCount: 4_250_000,
      softBufferLimit: 5_500_000,
      status: "active",
      threshold: 80,
    });

    assert.notInclude(agencyOrg.html, "<One>");
    assert.include(agencyOrg.html, "Client &lt;One&gt;");
    assert.include(agencyOrg.text, "+$25/mo (+1M emails/month)");
    assert.include(agencyOrg.text, "+$150/mo (+10M emails/month)");

    const agencyAccount = billingUsageAlertEmailContent({
      allowance: 5_000_000,
      appOrigin: "https://app.mailquilt.example",
      billingUrl: "https://app.mailquilt.example/billing",
      organizationName: "Client One",
      plan: "agency",
      scope: "account",
      sentCount: 4_250_000,
      softBufferLimit: 5_500_000,
      status: "active",
      threshold: 80,
    });

    assert.include(agencyAccount.text, "+$25/mo (+1M emails/month)");
    assert.include(agencyAccount.text, "+$150/mo (+10M emails/month)");

    const pro = billingUsageAlertEmailContent({
      allowance: 1_000_000,
      appOrigin: "https://app.mailquilt.example",
      billingUrl: "https://app.mailquilt.example/billing",
      organizationName: "Client One",
      plan: "pro",
      scope: "account",
      sentCount: 850_000,
      softBufferLimit: 1_100_000,
      status: "active",
      threshold: 80,
    });

    assert.include(pro.text, "+$25/mo (+1M emails/month)");
    assert.include(pro.text, "upgrade to Scale (10M emails/month)");

    const scale = billingUsageAlertEmailContent({
      allowance: 10_000_000,
      appOrigin: "https://app.mailquilt.example",
      billingUrl: "https://app.mailquilt.example/billing",
      organizationName: "Client One",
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
      organizationName: "Client One",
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
      organizationName: "Client One",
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

  it('renders details/action tables outside <p class="mq-body">, rejects malformed URLs, and lists Lettermint in welcome copy', () => {
    const samples = [
      campaignAutoPausedEmailContent({
        appOrigin: "https://app.mailquilt.example",
        campaignSubject: "Spring",
        campaignUrl: "https://app.mailquilt.example/campaigns/cmp_1",
        detail: "Bounce spike",
        organizationName: "Acme",
        reason: "hard-bounce-rate",
        remaining: 100,
      }),
      sesHealthAlertEmailContent({
        appOrigin: "https://app.mailquilt.example",
        connectionName: "Primary SES",
        enforcementStatus: "PROBATION",
        organizationName: "Acme",
        providersUrl: "https://app.mailquilt.example/providers",
        region: "us-east-1",
        sendingEnabled: true,
      }),
      billingPaymentFailedEmailContent({
        appOrigin: "https://app.mailquilt.example",
        billingUrl: "https://app.mailquilt.example/billing",
        graceEndsIso: "2026-12-30T00:00:00.000Z",
      }),
      billingReadOnlyReminderEmailContent({
        appOrigin: "https://app.mailquilt.example",
        billingUrl: "https://app.mailquilt.example/billing",
        day: 1,
        deleteAfterIso: "2027-01-15T00:00:00.000Z",
      }),
      billingUsageAlertEmailContent({
        allowance: 100_000,
        appOrigin: "https://app.mailquilt.example",
        billingUrl: "https://app.mailquilt.example/billing",
        organizationName: "Acme",
        plan: "starter",
        scope: "account",
        sentCount: 85_000,
        softBufferLimit: 110_000,
        status: "active",
        threshold: 80,
      }),
      billingHighVolumeVerificationEmailContent({
        appOrigin: "https://app.mailquilt.example",
        billingUrl: "https://app.mailquilt.example/billing",
        outcome: "approved",
      }),
      onboardingTrialEndingEmailContent({
        appOrigin: "https://app.mailquilt.example",
        daysLeft: 3,
      }),
    ];

    for (const email of samples) {
      const bodyMatch = /<p class="mq-body"[^>]*>(?<inner>.*?)<\/p>/su.exec(
        email.html
      );

      assert.isNotNull(bodyMatch);
      assert.notInclude(bodyMatch?.groups?.inner ?? "", "<table");
    }

    const badOrigin = emailVerificationContent({
      appOrigin: "https://app.mailquilt.example\\evil",
      url: "https://app.mailquilt.example/verify\nbad",
    });

    assert.notInclude(badOrigin.html, EMAIL_LOGO_PATH);
    assert.notInclude(badOrigin.html, 'class="mq-btn-link"');

    const welcome = onboardingWelcomeEmailContent({
      appOrigin: "https://app.mailquilt.example",
    });

    assert.include(welcome.text, "Lettermint");
    assert.include(welcome.html, "Lettermint");
  });

  it("renders Sending enabled as Unknown when null, No when false, and Yes when true in SES health alerts", () => {
    const unknown = sesHealthAlertEmailContent({
      appOrigin: "https://app.mailquilt.example",
      connectionName: "Primary SES",
      enforcementStatus: "SHUTDOWN",
      organizationName: "Acme",
      region: "us-east-1",
      sendingEnabled: null,
    });

    assert.include(unknown.text, "Sending enabled: Unknown");
    assert.notInclude(unknown.text, "Sending enabled: Yes");
    assert.include(unknown.html, ">Unknown<");
    assert.notInclude(unknown.html, ">Yes<");

    const disabled = sesHealthAlertEmailContent({
      appOrigin: "https://app.mailquilt.example",
      connectionName: "Primary SES",
      enforcementStatus: "PROBATION",
      organizationName: "Acme",
      region: "us-east-1",
      sendingEnabled: false,
    });

    assert.include(disabled.text, "Sending enabled: No");
    assert.include(disabled.html, ">No<");

    const enabled = sesHealthAlertEmailContent({
      appOrigin: "https://app.mailquilt.example",
      connectionName: "Primary SES",
      enforcementStatus: "PROBATION",
      organizationName: "Acme",
      region: "us-east-1",
      sendingEnabled: true,
    });

    assert.include(enabled.text, "Sending enabled: Yes");
    assert.include(enabled.html, ">Yes<");
  });
});
