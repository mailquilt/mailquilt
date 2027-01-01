import { fireEvent, screen } from "@testing-library/react";

/** Base organization-scoped URL pattern for MSW handlers. */
export const ORGANIZATION_API = "*/api/organizations/:organizationId";

/** Default downstream suppression sync state for raw provider connection JSON fixtures. */
export const DEFAULT_SUPPRESSION_SYNC = {
  enabled: false,
  includeUnsubscribes: false,
  lastError: null,
  lastErrorAt: null,
  retryingCount: 0,
} as const;

/** Shared defaults for raw Mailgun/Postmark/SendGrid test connection JSON objects. */
export const API_CONNECTION_DEFAULTS = {
  createdAt: "2026-12-20T09:00:00.000Z",
  defaultForCampaigns: false,
  defaultForTransactional: false,
  emailsPerMinute: null,
  suppressionSync: DEFAULT_SUPPRESSION_SYNC,
} as const;

/** Provider connections collection URL pattern for MSW handlers. */
export const CONNECTIONS_API = `${ORGANIZATION_API}/provider-connections`;

/** Bounce mailbox fixture shape matching SMTP connection tests. */
export interface SmtpTestMailbox {
  readonly consecutiveFailures: number;
  readonly createdAt: string;
  readonly folder: string;
  readonly host: string;
  readonly lastError: string | null;
  readonly lastPolledAt: string | null;
  readonly nextPollAt: string | null;
  readonly port: number;
  readonly returnPath: string | null;
  readonly security: string;
  readonly updatedAt: string;
  readonly useVerp: boolean;
}

/** Builds an SMTP `ProviderConnection` JSON fixture with sensible defaults. */
export const makeSmtpConnection = (
  overrides: {
    readonly bounceMailbox?: SmtpTestMailbox | null;
    readonly createdAt?: string;
    readonly defaultForCampaigns?: boolean;
    readonly defaultForTransactional?: boolean;
    readonly emailsPerMinute?: number | null;
    readonly from?: { readonly email: string; readonly name: string | null };
    readonly id?: string;
    readonly name?: string;
    readonly signsIn?: boolean;
    readonly smtp?: {
      readonly host: string;
      readonly port: number;
      readonly security: string;
    };
    readonly webhookConfigured?: boolean;
  } = {}
) => ({
  bounceMailbox: null,
  createdAt: "2026-11-22T09:00:00.000Z",
  defaultForCampaigns: false,
  defaultForTransactional: false,
  emailsPerMinute: null,
  from: { email: "news@acme.example", name: null },
  id: "pcn_01h455vb4pex5vsknk084sn02q",
  name: "Postmark",
  provider: "smtp" as const,
  signsIn: true,
  smtp: { host: "smtp.postmarkapp.com", port: 587, security: "starttls" },
  webhookConfigured: false,
  ...overrides,
});

/** Builds an Amazon SES `ProviderConnection` JSON fixture with sensible defaults. */
export const makeSesConnection = (
  overrides: {
    readonly createdAt?: string;
    readonly defaultForCampaigns?: boolean;
    readonly defaultForTransactional?: boolean;
    readonly emailsPerMinute?: number | null;
    readonly from?: { readonly email: string; readonly name: string | null };
    readonly id?: string;
    readonly name?: string;
    readonly suppressionSync?: {
      readonly enabled: boolean;
      readonly includeUnsubscribes: boolean;
      readonly lastError: string | null;
      readonly lastErrorAt: string | null;
      readonly retryingCount: number;
    };
    readonly ses?: Partial<{
      readonly authMode: "access-key" | "iam-role";
      readonly bouncePreflight: {
        readonly confirmedAt: string | null;
        readonly startedAt: string;
        readonly status: "pending" | "passed" | "failed";
      } | null;
      readonly configurationSetName: string | null;
      readonly enforcementStatus: "HEALTHY" | "PROBATION" | "SHUTDOWN" | null;
      readonly healthCheckedAt: string | null;
      readonly productionAccessEnabled: boolean | null;
      readonly region: string;
      readonly roleArn: string | null;
      readonly sendingEnabled: boolean | null;
      readonly snsConfirmedAt: string | null;
      readonly tenantName: string | null;
      readonly tenantStatus: "ENABLED" | "REINSTATED" | "DISABLED" | null;
      readonly tenantStatusCause: string | null;
      readonly tenantStatusOrigin: "CUSTOMER_MANAGED" | "AWS_SES" | null;
      readonly tenantStatusUpdatedAt: string | null;
    }>;
  } = {}
) => ({
  createdAt: "2026-11-27T09:00:00.000Z",
  defaultForCampaigns: true,
  defaultForTransactional: true,
  emailsPerMinute: null,
  from: { email: "news@acme.example", name: null },
  id: "pcn_01h455vb4pex5vsknk084sn02r",
  name: "SES",
  provider: "ses" as const,
  ...overrides,
  ses: {
    authMode: "access-key" as const,
    bouncePreflight: null,
    configurationSetName: null,
    enforcementStatus: null,
    healthCheckedAt: null,
    productionAccessEnabled: null,
    region: "eu-west-1",
    roleArn: null,
    sendingEnabled: null,
    snsConfirmedAt: null,
    tenantName: null,
    tenantStatus: null,
    tenantStatusCause: null,
    tenantStatusOrigin: null,
    tenantStatusUpdatedAt: null,
    ...overrides.ses,
  },
  suppressionSync: overrides.suppressionSync ?? {
    enabled: false,
    includeUnsubscribes: false,
    lastError: null,
    lastErrorAt: null,
    retryingCount: 0,
  },
});

/** Builds a Lettermint `ProviderConnection` JSON fixture with sensible defaults. */
export const makeLettermintConnection = (
  overrides: {
    readonly createdAt?: string;
    readonly defaultForCampaigns?: boolean;
    readonly defaultForTransactional?: boolean;
    readonly emailsPerMinute?: number | null;
    readonly from?: { readonly email: string; readonly name: string | null };
    readonly id?: string;
    readonly lettermint?: Partial<{
      readonly broadcastRoute: string | null;
      readonly sandboxRoute: string | null;
      readonly transactionalRoute: string;
      readonly webhookConfigured: boolean;
    }>;
    readonly name?: string;
  } = {}
) => ({
  createdAt: "2026-11-28T09:00:00.000Z",
  defaultForCampaigns: false,
  defaultForTransactional: true,
  emailsPerMinute: null,
  from: { email: "news@acme.example", name: "Acme EU" },
  id: "pcn_01h455vb4pex5vsknk084sn02s",
  name: "Lettermint EU",
  provider: "lettermint" as const,
  ...overrides,
  lettermint: {
    broadcastRoute: "broadcast",
    sandboxRoute: null,
    transactionalRoute: "transactional",
    webhookConfigured: false,
    ...overrides.lettermint,
  },
});

const END_ANCHOR = /\$$/u;

/** Picks a provider option in the connection radio group. */
export const chooseProvider = async (name: RegExp) => {
  const matcher = new RegExp(name.source.replace(END_ANCHOR, ""), name.flags);

  fireEvent.click(await screen.findByRole("radio", { name: matcher }));
};

/** Picks an AWS Region option from the Kumo Select combobox. */
export const chooseRegion = async (name: RegExp) => {
  fireEvent.click(screen.getByRole("combobox", { name: /Region/u }));

  const region = await screen.findByRole("option", { name });

  // WARNING: Base UI's Select picks an option on the pointer's release, which happy-dom only sends when asked.
  fireEvent.pointerDown(region, { pointerType: "mouse" });
  fireEvent.pointerUp(region, { pointerType: "mouse" });
  fireEvent.click(region);
};
