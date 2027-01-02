import { postalAddressLine, withFooterHtml } from "@repo/domain";
import { http, HttpResponse } from "msw";

import { ACME_DOMAIN } from "../domains/test-domains.ts";
import { ACME } from "../organizations/test-organizations.tsx";

/** Shared answers for the Campaign tests, shaped as the API sends them. */
export const ORGANIZATION = "*/api/organizations/:organizationId";

export const CAMPAIGNS = `${ORGANIZATION}/campaigns`;

export const CAMPAIGN = `${CAMPAIGNS}/:campaignId`;

export const RECIPIENT_COUNT = `${CAMPAIGNS}/recipient-count`;

export const POSTMARK = {
  bounceMailbox: null,
  createdAt: "2026-11-22T09:00:00.000Z",
  from: { email: "news@acme.example", name: "Acme News" },
  id: "pcn_01h455vb4pex5vsknk084sn02q",
  name: "Postmark",
  provider: "smtp",
  signsIn: true,
  webhookConfigured: false,
  emailsPerMinute: null,
  defaultForCampaigns: false,
  defaultForTransactional: false,
  smtp: { host: "smtp.postmarkapp.com", port: 587, security: "starttls" },
};

const CONFIRMATION_EMAIL = {
  body: "Confirm that you want to receive emails from this list. If you didn’t ask to join, you can ignore this email.",
  buttonLabel: "Confirm subscription",
  providerConnectionId: null,
  subject: "Confirm your subscription",
};

export const ROAST = {
  confirmationEmail: CONFIRMATION_EMAIL,
  createdAt: "2026-11-02T09:00:00.000Z",
  doubleOptIn: false,
  id: "lst_01h455vb4pex5vsknk084sn02q",
  lastImportedAt: null,
  lastSentAt: null,
  name: "Roast of the month",
  publicTopicDescription: null,
  publicTopicEnabled: false,
  signupFormUrl: null,
  subscriptions: { pending: 0, subscribed: 3, unsubscribed: 0 },
};

export const OFFERS = {
  confirmationEmail: CONFIRMATION_EMAIL,
  createdAt: "2026-11-03T09:00:00.000Z",
  doubleOptIn: false,
  id: "lst_01h455vb4pex5vsknk084sn02r",
  lastImportedAt: null,
  lastSentAt: null,
  name: "Offers",
  publicTopicDescription: null,
  publicTopicEnabled: false,
  signupFormUrl: null,
  subscriptions: { pending: 0, subscribed: 40, unsubscribed: 2 },
};

export const DRAFT = {
  abState: null,
  abTest: null,
  archiveSlug: null,
  archivedAt: null,
  createdAt: "2026-11-24T09:14:00.000Z",
  defaultLocale: "en",
  document: null,
  format: "html",
  from: { email: "news@acme.example", name: "Acme News" },
  html: "<p>Hello</p>",
  excludedListIds: [],
  excludedSegmentIds: [],
  id: "cmp_01h455vb4pex5vsknk084sn02q",
  listIds: [ROAST.id],
  localeVariants: [],
  markdown: null,
  pauseDetail: null,
  pauseReason: null,
  preheader: null,
  providerConnectionId: POSTMARK.id,
  publishedToArchive: false,
  recipients: { failed: 0, sent: 0, total: 0 },
  replyTo: null,
  revision: 1,
  sampleEvaluateAt: null,
  sampleEvaluatedAt: null,
  sampleFirst: false,
  sampleSize: null,
  schedule: null,
  segmentIds: [],
  sendingStartedAt: null,
  sentAt: null,
  status: "draft",
  subject: "December roast: Ethiopia Guji Hambela",
  trackClicks: false,
  trackOpens: false,
  utmConfig: null,
  warmupCurrentDayLimit: null,
  warmupDay: null,
  warmupDaySentCount: 0,
  warmupNextSliceAt: null,
  warmupRamp: null,
};

export const SENDING = {
  ...DRAFT,
  recipients: { failed: 0, sent: 0, total: 3 },
  sendingStartedAt: "2026-11-24T10:42:00.000Z",
  status: "sending",
};

export const SENT = {
  ...SENDING,
  recipients: { failed: 1, sent: 2, total: 3 },
  sentAt: "2026-11-24T10:45:00.000Z",
  status: "sent",
};

/** The Organization, its one connection, its one Sending Domain, its one List, and how many a Campaign to its Lists reaches. */
export const ready = ({
  connections = [POSTMARK],
  domains = [ACME_DOMAIN],
  hosted = false,
  lists = [ROAST],
  organization = ACME,
  recipients = 3,
  segments = [],
  trackingCnameTarget = "track.mailquilt.test",
}: {
  connections?: readonly object[];
  domains?: readonly object[];
  hosted?: boolean;
  lists?: readonly object[];
  organization?: object;
  recipients?: number;
  segments?: readonly object[];
  trackingCnameTarget?: string | null;
} = {}) => [
  http.get("*/api/instance", () =>
    HttpResponse.json({
      hosted,
      imageUploadsEnabled: false,
      magicLinkEnabled: false,
      setUp: true,
      signUp: "invite-only",
      socialProviders: { github: false, google: false },
      publicPagesOrigin: null,
      telemetryEnvDisabled: false,
      securityLogRetentionDays: 365,
      trackingCnameTarget,
      authCaptchaProvider: "none",
      hcaptchaSiteKey: null,
      turnstileSiteKey: null,
    })
  ),
  http.get("*/api/organizations", () => HttpResponse.json([organization])),
  http.get(`${ORGANIZATION}/provider-connections`, () =>
    HttpResponse.json(connections)
  ),
  http.get(`${ORGANIZATION}/sending-domains`, () => HttpResponse.json(domains)),
  http.get(`${ORGANIZATION}/lists`, () => HttpResponse.json(lists)),
  http.get(`${ORGANIZATION}/segments`, () => HttpResponse.json(segments)),
  http.get(`${ORGANIZATION}/contact-fields`, () => HttpResponse.json([])),
  http.get(`${ORGANIZATION}/blocks`, () => HttpResponse.json([])),
  http.get(`${ORGANIZATION}/integrations/ai-writing`, () =>
    HttpResponse.json({
      baseUrl: null,
      configured: false,
      enabled: false,
      keyHint: null,
      lastVerifiedAt: null,
      model: null,
      provider: null,
    })
  ),
  http.get(`${ORGANIZATION}/contacts`, () =>
    HttpResponse.json({
      contacts: [],
      next: null,
      previous: null,
      start: 0,
      total: 0,
    })
  ),
  http.get(RECIPIENT_COUNT, () => HttpResponse.json({ recipients })),
  http.get(`${ORGANIZATION}/campaigns/:campaignId/proofing`, ({ params }) =>
    HttpResponse.json({
      comments: [],
      currentVersion: null,
      invalidatedApproval: null,
      latestApproval: null,
      liveReportLink: null,
      proofingLink: null,
      targetId: String(params.campaignId),
      targetKind: "campaign",
      versions: [],
    })
  ),
];

/** Empty CampaignReport payload with all counters zeroed. */
export const EMPTY_CAMPAIGN_REPORT = {
  abTest: null,
  botClicks: 0,
  bounced: 0,
  clicked: 0,
  complained: 0,
  delivered: 0,
  failed: 0,
  feedbackTracked: true,
  hardBounced: 0,
  humanClicked: 0,
  ispBreakdown: [],
  links: [],
  opened: 0,
  opensInflatedByPrivacyProtection: true,
  trackedDeliveredCount: 0,
  untrackedDeliveredCount: 0,
  reviewClicks: 0,
  sent: 0,
  softBounced: 0,
  unsubscribed: 0,
};

export const campaignPageDefaults = [
  http.get(`${ORGANIZATION}/contacts`, () =>
    HttpResponse.json({
      contacts: [],
      next: null,
      previous: null,
      start: 0,
      total: 0,
    })
  ),
  http.post(`${ORGANIZATION}/campaigns/:campaignId/preview`, () =>
    HttpResponse.json({
      html: withFooterHtml(DRAFT.html, {
        addressLine: postalAddressLine(ACME.name, ACME.postalAddress),
        preferencesUrl: null,
        unsubscribeUrl: null,
      }),
      preheader: null,
      subject: DRAFT.subject,
      text: "Hello",
    })
  ),
  http.get(`${ORGANIZATION}/campaigns/:campaignId/report`, () =>
    HttpResponse.json(EMPTY_CAMPAIGN_REPORT)
  ),
  http.get(`${ORGANIZATION}/campaigns/:campaignId/issues`, () =>
    HttpResponse.json({
      issues: [],
      next: null,
      previous: null,
      start: 0,
      total: 0,
    })
  ),
  http.get(`${ORGANIZATION}/campaigns/:campaignId/proofing`, ({ params }) =>
    HttpResponse.json({
      comments: [],
      currentVersion: null,
      invalidatedApproval: null,
      latestApproval: null,
      liveReportLink: null,
      proofingLink: null,
      targetId: String(params.campaignId),
      targetKind: "campaign",
      versions: [],
    })
  ),
];
