import { http, HttpResponse } from "msw";

/** Shared MSW URL patterns for Home setup and overview tests. */
export const HOME_CONNECTIONS =
  "*/api/organizations/:organizationId/provider-connections";

export const HOME_DOMAINS =
  "*/api/organizations/:organizationId/sending-domains";

export const HOME_CONTACTS = "*/api/organizations/:organizationId/contacts";

export const HOME_CAMPAIGNS = "*/api/organizations/:organizationId/campaigns";

export const HOME_CAMPAIGN_OVERVIEW =
  "*/api/organizations/:organizationId/campaigns/overview";

export const HOME_POSTMARK = {
  bounceMailbox: null,
  createdAt: "2026-11-22T09:00:00.000Z",
  defaultForCampaigns: true,
  defaultForTransactional: true,
  emailsPerMinute: 120,
  from: { email: "news@acme.example", name: "Acme" },
  id: "pcn_01h455vb4pex5vsknk084sn02q",
  name: "Postmark",
  provider: "smtp",
  signsIn: true,
  smtp: { host: "smtp.postmarkapp.com", port: 587, security: "starttls" },
  webhookConfigured: false,
};

export const HOME_SESSION = {
  session: { expiresAt: "2026-12-01T00:00:00.000Z", id: "s", userId: "u" },
  user: { email: "ada@example.com", emailVerified: true, id: "u", name: "Ada" },
};

export const homeInstanceHandler = () =>
  http.get("*/api/instance", () =>
    HttpResponse.json({
      hosted: false,
      imageUploadsEnabled: false,
      magicLinkEnabled: false,
      publicPagesOrigin: null,
      setUp: true,
      signUp: "invite-only",
      socialProviders: { github: false, google: false },
      telemetryEnvDisabled: false,
      securityLogRetentionDays: 365,
      trackingCnameTarget: null,
      authCaptchaProvider: "none",
      hcaptchaSiteKey: null,
      turnstileSiteKey: null,
    })
  );

export const emptyContactsPage = () => ({
  contacts: [],
  next: null,
  previous: null,
  start: 0,
  total: 0,
});

export const emptyCampaignOverview = () => ({
  delivered: { campaigns: 0, sent: 0, total: 0 },
  drafts: 0,
  hasActiveCampaign: false,
  nextScheduled: null,
  total: 0,
});

export interface TestListOverrides {
  readonly doubleOptIn?: boolean;
  readonly id?: string;
  readonly name?: string;
  readonly signupFormUrl?: string | null;
  readonly subscriptions?: {
    readonly pending: number;
    readonly subscribed: number;
    readonly unsubscribed: number;
  };
}

export interface TestContactOverrides {
  readonly email?: string;
  readonly id?: string;
  readonly optedOutAt?: string | null;
  readonly subscriptions?: readonly object[];
  readonly suppression?: {
    readonly createdAt: string;
    readonly id: string;
    readonly reason: string;
  } | null;
}

export const makeTestList = (overrides: TestListOverrides = {}) => ({
  confirmationEmail: {
    body: "Confirm your subscription",
    buttonLabel: "Confirm subscription",
    providerConnectionId: null,
    subject: "Confirm your subscription",
  },
  createdAt: "2026-12-05T10:00:00.000Z",
  doubleOptIn: false,
  id: "lst_01h455vb4pex5vsknk084sn02q",
  lastImportedAt: null,
  lastSentAt: null,
  name: "Test recipients",
  publicTopicDescription: null,
  publicTopicEnabled: false,
  signupFormUrl: null,
  subscriptions: { pending: 0, subscribed: 0, unsubscribed: 0 },
  ...overrides,
});

export const makeTestContact = (overrides: TestContactOverrides = {}) => ({
  addressFlags: [],
  addressVerificationStatus: null,
  addressVerifiedAt: null,
  createdAt: "2026-12-05T10:00:00.000Z",
  email: "ada@example.com",
  emailFrequency: "all",
  engagement: {
    bounced: 0,
    clicked: 0,
    complained: 0,
    humanClicked: 0,
    humanOpened: 0,
    lastClickedAt: null,
    lastHumanClickedAt: null,
    lastHumanOpenedAt: null,
    lastOpenedAt: null,
    lastSentAt: null,
    opened: 0,
    sent: 0,
    unsubscribed: 0,
  },
  fields: {},
  id: "cnt_01h455vb4pex5vsknk084sn02q",
  locale: null,
  optedOutAt: null,
  openPixelAllowed: null,
  clickProfilingAllowed: null,
  snoozedUntil: null,
  subscriptions: [],
  suppression: null,
  tags: [],
  ...overrides,
});
