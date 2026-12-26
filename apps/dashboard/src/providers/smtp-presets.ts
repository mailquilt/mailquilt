import type { ProviderConnection, SmtpSecurity } from "@repo/domain";

/** Cloudflare Email Sending authenticated SMTP hostname (strictly transactional only). */
export const CLOUDFLARE_EMAIL_SMTP_HOST = "smtp.mx.cloudflare.net";

/** True when an SMTP host targets Cloudflare Email Sending. */
export const isCloudflareEmailSmtpHost = (host: string) =>
  host.trim().toLowerCase() === CLOUDFLARE_EMAIL_SMTP_HOST;

/** True when a Provider Connection uses Cloudflare Email Sending over SMTP. */
export const isCloudflareEmailSmtpConnection = (
  connection: ProviderConnection | undefined
): connection is Extract<ProviderConnection, { readonly provider: "smtp" }> =>
  connection?.provider === "smtp" &&
  isCloudflareEmailSmtpHost(connection.smtp.host);

/** One well-known SMTP sending service preset for quick one-click form fill. */
export interface SmtpPreset {
  readonly defaultUsername?: string;
  readonly docsUrl: string;
  readonly host: string;
  readonly id: string;
  readonly label: string;
  /** Native Mailquilt provider ID when this service also has a direct API integration. */
  readonly nativeProvider?: "mailgun" | "postmark" | "sendgrid";
  readonly note?: string;
  readonly port: string;
  readonly recommendedRate?: string;
  readonly security: SmtpSecurity;
  /** True when the provider prohibits bulk/marketing campaigns and supports transactional email only. */
  readonly transactionalOnly?: boolean;
}

/**
 * Curated SMTP presets that fill host, port, encryption, recommended rate, and
 * default username in one click while still letting any field be edited.
 */
export const SMTP_PRESETS: readonly SmtpPreset[] = [
  {
    docsUrl:
      "https://postmarkapp.com/developer/user-guide/send-email-with-smtp",
    host: "smtp.postmarkapp.com",
    id: "postmark",
    label: "Postmark",
    nativeProvider: "postmark",
    note: "Prefer the native Postmark provider for Broadcast stream discovery and automatic bounce and spam complaint webhooks. For SMTP, use your Server API token for both username and password.",
    port: "587",
    security: "starttls",
  },
  {
    docsUrl:
      "https://documentation.mailgun.com/docs/mailgun/user-manual/sending-messages/send-smtp",
    host: "smtp.mailgun.org",
    id: "mailgun",
    label: "Mailgun",
    nativeProvider: "mailgun",
    note: "Prefer the native Mailgun provider for automatic bounce and complaint webhooks. For EU SMTP, change the host to smtp.eu.mailgun.org.",
    port: "587",
    security: "starttls",
  },
  {
    defaultUsername: "resend",
    docsUrl: "https://resend.com/docs/send-with-smtp",
    host: "smtp.resend.com",
    id: "resend",
    label: "Resend",
    note: "Username is always resend; password is your Resend API key.",
    port: "587",
    security: "starttls",
  },
  {
    docsUrl: "https://help.brevo.com/hc/en-us/articles/7924908994450",
    host: "smtp-relay.brevo.com",
    id: "brevo",
    label: "Brevo",
    port: "587",
    security: "starttls",
  },
  {
    defaultUsername: "apikey",
    docsUrl:
      "https://www.twilio.com/docs/sendgrid/for-developers/sending-email/integrating-with-the-smtp-api",
    host: "smtp.sendgrid.net",
    id: "sendgrid",
    label: "SendGrid",
    nativeProvider: "sendgrid",
    note: "Prefer the native SendGrid provider for scope discovery and automatic ECDSA-signed bounce and complaint webhooks. For SMTP, username is always apikey and password is your SendGrid API key.",
    port: "587",
    security: "starttls",
  },
  {
    defaultUsername: "api_token",
    docsUrl: "https://developers.cloudflare.com/email-service/",
    host: CLOUDFLARE_EMAIL_SMTP_HOST,
    id: "cloudflare-email",
    label: "Cloudflare Email",
    note: "Username is always api_token; password is a Cloudflare API token with Email Sending: Edit.",
    port: "465",
    security: "tls",
    transactionalOnly: true,
  },
  {
    docsUrl:
      "https://learn.microsoft.com/en-us/exchange/mail-flow-best-practices/how-to-set-up-a-multifunction-device-or-application-to-send-email-using-microsoft-365-or-office-365",
    host: "smtp.office365.com",
    id: "microsoft-365",
    label: "Microsoft 365",
    note: "Microsoft 365 caps SMTP submission at 30 emails a minute.",
    port: "587",
    recommendedRate: "30",
    security: "starttls",
  },
];
