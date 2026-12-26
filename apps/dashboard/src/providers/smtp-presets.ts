import type { ProviderConnection, SmtpSecurity } from "@repo/domain";

/** Cloudflare Email Sending authenticated SMTP hostname (strictly transactional only). */
export const CLOUDFLARE_EMAIL_SMTP_HOST = "smtp.mx.cloudflare.net";

/** Resend authenticated SMTP hostname (transactional only). */
export const RESEND_SMTP_HOST = "smtp.resend.com";

/** Brevo authenticated SMTP relay hostname (transactional oriented). */
export const BREVO_SMTP_HOST = "smtp-relay.brevo.com";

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
  /** True when the provider is transactional-only and should not be used as a Campaigns default. */
  readonly transactionalOnly?: boolean;
  /** Factual explanation displayed whenever a transactional-only SMTP preset or host is selected. */
  readonly transactionalOnlyReason?: string;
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
    host: RESEND_SMTP_HOST,
    id: "resend",
    label: "Resend",
    note: "Transactional only. Username is always resend; password is your Resend API key.",
    port: "587",
    security: "starttls",
    transactionalOnly: true,
    transactionalOnlyReason:
      "Resend SMTP is transactional only and is not built for Mailquilt bulk Campaigns. Keep this connection for Transactional Messages and use Amazon SES, Lettermint, Postmark, Mailgun, or SendGrid as your Campaigns default.",
  },
  {
    docsUrl: "https://help.brevo.com/hc/en-us/articles/7924908994450",
    host: BREVO_SMTP_HOST,
    id: "brevo",
    label: "Brevo",
    note: "Transactional only. Use your Brevo SMTP login and SMTP key.",
    port: "587",
    security: "starttls",
    transactionalOnly: true,
    transactionalOnlyReason:
      "Brevo’s SMTP relay is designed for transactional email rather than bulk Mailquilt Campaigns. Keep this connection for Transactional Messages and use Amazon SES, Lettermint, Postmark, Mailgun, or SendGrid as your Campaigns default.",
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
    note: "Transactional only. Username is always api_token; password is a Cloudflare API token with Email Sending: Edit.",
    port: "465",
    security: "tls",
    transactionalOnly: true,
    transactionalOnlyReason:
      "Cloudflare Email Sending strictly prohibits bulk and marketing email and has no open or click tracking. Keep this connection for Transactional Messages only and use Amazon SES, Lettermint, Mailgun, Postmark, or SendGrid for Campaigns.",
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

const TRANSACTIONAL_ONLY_BY_HOST = new Map<string, SmtpPreset>();

for (const preset of SMTP_PRESETS) {
  if (preset.transactionalOnly === true) {
    TRANSACTIONAL_ONLY_BY_HOST.set(preset.host.toLowerCase(), preset);
  }
}

/** Returns the matching transactional-only SMTP preset (Cloudflare Email, Resend, or Brevo) for `host`, or `undefined`. */
export const getTransactionalOnlySmtpPreset = (host: string) =>
  TRANSACTIONAL_ONLY_BY_HOST.get(host.trim().toLowerCase());

const isTransactionalOnlySmtpHost = (host: string) =>
  getTransactionalOnlySmtpPreset(host) !== undefined;

/** True when a Provider Connection uses a transactional-only SMTP preset (Cloudflare Email, Resend, or Brevo). */
export const isTransactionalOnlySmtpConnection = (
  connection: ProviderConnection | undefined
): connection is Extract<ProviderConnection, { readonly provider: "smtp" }> =>
  connection?.provider === "smtp" &&
  isTransactionalOnlySmtpHost(connection.smtp.host);

const isCloudflareEmailSmtpHost = (host: string) =>
  host.trim().toLowerCase() === CLOUDFLARE_EMAIL_SMTP_HOST;

/** True when a Provider Connection uses Cloudflare Email Sending over SMTP. */
export const isCloudflareEmailSmtpConnection = (
  connection: ProviderConnection | undefined
): connection is Extract<ProviderConnection, { readonly provider: "smtp" }> =>
  connection?.provider === "smtp" &&
  isCloudflareEmailSmtpHost(connection.smtp.host);
