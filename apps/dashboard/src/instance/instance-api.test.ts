import {
  MailgunCredentials,
  PostmarkCredentials,
  Sender,
  SendGridCredentials,
  SesCredentials,
  SmtpCredentials,
  SmtpServer,
} from "@repo/domain";
import { Schema } from "effect";
import { describe, expect, it } from "vitest";

import { cloudflareDnsTokenTemplateUrl } from "../providers/cloudflare-links.ts";
import { sesAccountConsoleUrl } from "../providers/ses-sandbox.ts";
import { systemMailerPayloadFrom } from "./instance-api.ts";

const FROM = Schema.decodeUnknownSync(Sender)({
  email: "accounts@example.com",
  name: "Mailquilt",
});

const SMTP_SERVER = Schema.decodeUnknownSync(SmtpServer)({
  host: "smtp.example.com",
  port: 587,
  security: "starttls",
});

const SMTP_CREDS = Schema.decodeUnknownSync(SmtpCredentials)({
  password: "secret",
  username: "user",
});

const SES_CREDS = Schema.decodeUnknownSync(SesCredentials)({
  accessKeyId: "AKIAEXAMPLE",
  secretAccessKey: "ses-secret",
});

const MAILGUN_CREDS = Schema.decodeUnknownSync(MailgunCredentials)({
  apiKey: "mg-key",
});

const POSTMARK_CREDS = Schema.decodeUnknownSync(PostmarkCredentials)({
  serverToken: "pm-tok",
});

const SENDGRID_CREDS = Schema.decodeUnknownSync(SendGridCredentials)({
  apiKey: "sg-key",
});

describe(systemMailerPayloadFrom, () => {
  it("maps SMTP, SES, Mailgun, Postmark, and SendGrid payloads with and without credentials", () => {
    const smtpBase = {
      emailsPerMinute: 120,
      from: FROM,
      name: "SMTP Relay",
      provider: "smtp" as const,
      smtp: SMTP_SERVER,
    };

    expect({
      mailgunWithCreds: systemMailerPayloadFrom({
        autoConfigureWebhook: true,
        credentials: MAILGUN_CREDS,
        emailsPerMinute: null,
        from: FROM,
        mailgun: { domain: "mg.example.com", region: "eu" },
        name: "Mailgun",
        provider: "mailgun",
      }),
      mailgunWithoutCreds: systemMailerPayloadFrom({
        emailsPerMinute: null,
        from: FROM,
        mailgun: { domain: "mg.example.com", region: "us" },
        name: "Mailgun",
        provider: "mailgun",
      }),
      postmarkWithCreds: systemMailerPayloadFrom({
        autoConfigureWebhook: true,
        credentials: POSTMARK_CREDS,
        emailsPerMinute: null,
        from: FROM,
        name: "Postmark",
        postmark: {
          messageStream: "outbound",
          streamType: "transactional",
        },
        provider: "postmark",
      }),
      postmarkWithoutCreds: systemMailerPayloadFrom({
        emailsPerMinute: null,
        from: FROM,
        name: "Postmark",
        postmark: {
          messageStream: "broadcast",
          streamType: "broadcast",
        },
        provider: "postmark",
      }),
      sendgridWithCreds: systemMailerPayloadFrom({
        autoConfigureWebhook: true,
        credentials: SENDGRID_CREDS,
        emailsPerMinute: null,
        from: FROM,
        name: "SendGrid",
        provider: "sendgrid",
      }),
      sendgridWithoutCreds: systemMailerPayloadFrom({
        emailsPerMinute: null,
        from: FROM,
        name: "SendGrid",
        provider: "sendgrid",
      }),
      sesWithCreds: systemMailerPayloadFrom({
        credentials: SES_CREDS,
        emailsPerMinute: null,
        from: FROM,
        name: "SES",
        provider: "ses",
        ses: {
          authMode: "access-key",
          configurationSetName: "events",
          region: "eu-west-1",
        },
      }),
      sesWithoutCreds: systemMailerPayloadFrom({
        emailsPerMinute: null,
        from: FROM,
        name: "SES",
        provider: "ses",
        ses: { authMode: "access-key", region: "us-east-1" },
      }),
      smtpNullCreds: systemMailerPayloadFrom({
        ...smtpBase,
        credentials: null,
      }),
      smtpWithCreds: systemMailerPayloadFrom({
        ...smtpBase,
        credentials: SMTP_CREDS,
      }),
      smtpWithoutCreds: systemMailerPayloadFrom(smtpBase),
    }).toStrictEqual({
      mailgunWithCreds: {
        credentials: MAILGUN_CREDS,
        from: FROM,
        mailgun: { domain: "mg.example.com", region: "eu" },
        provider: "mailgun",
      },
      mailgunWithoutCreds: {
        from: FROM,
        mailgun: { domain: "mg.example.com", region: "us" },
        provider: "mailgun",
      },
      postmarkWithCreds: {
        credentials: POSTMARK_CREDS,
        from: FROM,
        postmark: { messageStream: "outbound", streamType: "transactional" },
        provider: "postmark",
      },
      postmarkWithoutCreds: {
        from: FROM,
        postmark: { messageStream: "broadcast", streamType: "broadcast" },
        provider: "postmark",
      },
      sendgridWithCreds: {
        credentials: SENDGRID_CREDS,
        from: FROM,
        provider: "sendgrid",
      },
      sendgridWithoutCreds: {
        from: FROM,
        provider: "sendgrid",
      },
      sesWithCreds: {
        credentials: SES_CREDS,
        from: FROM,
        provider: "ses",
        ses: { region: "eu-west-1" },
      },
      sesWithoutCreds: {
        from: FROM,
        provider: "ses",
        ses: { region: "us-east-1" },
      },
      smtpNullCreds: {
        credentials: null,
        from: FROM,
        provider: "smtp",
        smtp: SMTP_SERVER,
      },
      smtpWithCreds: {
        credentials: SMTP_CREDS,
        from: FROM,
        provider: "smtp",
        smtp: SMTP_SERVER,
      },
      smtpWithoutCreds: {
        from: FROM,
        provider: "smtp",
        smtp: SMTP_SERVER,
      },
    });
  });
});

describe("provider console links", () => {
  it("builds commercial and GovCloud AWS SES console URLs and Cloudflare DNS token URLs", () => {
    const cfUrl = new URL(cloudflareDnsTokenTemplateUrl("acme.example"));

    expect({
      accountId: cfUrl.searchParams.get("accountId"),
      commercialSes: sesAccountConsoleUrl("eu-west-1"),
      govCloudSes: sesAccountConsoleUrl("us-gov-west-1"),
      name: cfUrl.searchParams.get("name"),
      origin: cfUrl.origin,
      pathname: cfUrl.pathname,
      permissions: JSON.parse(
        cfUrl.searchParams.get("permissionGroupKeys") ?? "[]"
      ),
      zoneId: cfUrl.searchParams.get("zoneId"),
    }).toStrictEqual({
      accountId: "*",
      commercialSes:
        "https://eu-west-1.console.aws.amazon.com/ses/home?region=eu-west-1#/account",
      govCloudSes:
        "https://console.amazonaws-us-gov.com/ses/home?region=us-gov-west-1#/account",
      name: "Mailquilt DNS (acme.example)",
      origin: "https://dash.cloudflare.com",
      pathname: "/profile/api-tokens",
      permissions: [
        { key: "zone", type: "read" },
        { key: "dns", type: "edit" },
      ],
      zoneId: "all",
    });
  });
});
