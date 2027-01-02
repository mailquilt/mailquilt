import { createHash } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { auditDomInPage } from "./audit-dom.mjs";
import { buildReviewStudio } from "./build-review-studio.mjs";

const require = createRequire(import.meta.url);
const REPO_ROOT = path.resolve(import.meta.dirname, "../../../..");
const DIST_CLIENT_DIR = path.join(REPO_ROOT, "apps/dashboard/dist/client");

const MIME_TYPES = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".ico": "image/x-icon",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".txt": "text/plain; charset=utf-8",
  ".webp": "image/webp",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
};

const DEFAULT_ORG_ID = "org_01h455vb4pex5vsknk084sn02q";
const SECOND_ORG_ID = "org_01h455vb4pex5vsknk084sn02r";
const DEFAULT_AUTOMATION_ID = "aut_01h455vb4pex5vsknk084sn02q";
const DEFAULT_AUTOMATION_VERSION_ID = "auv_01h455vb4pex5vsknk084sn02q";
const DEFAULT_LIST_ID = "lst_01h455vb4pex5vsknk084sn02q";
const DEFAULT_TAG_ID = "tag_01h455vb4pex5vsknk084sn02q";
const DEFAULT_FIELD_ID = "fld_01h455vb4pex5vsknk084sn02q";
const DEFAULT_CONTACT_ID = "cnt_01h455vb4pex5vsknk084sn02q";
const DEFAULT_CAMPAIGN_ID = "cmp_01h455vb4pex5vsknk084sn02q";
const DEFAULT_PROVIDER_ID = "pcn_01h455vb4pex5vsknk084sn02q";
const SECOND_PROVIDER_ID = "pcn_01h455vb4pex5vsknk084sn02r";
const THIRD_PROVIDER_ID = "pcn_01h455vb4pex5vsknk084sn02s";
const DEFAULT_DOMAIN_ID = "sdm_01h455vb4pex5vsknk084sn02q";
const DEFAULT_BILLING_ACCOUNT_ID = "bac_01h455vb4pex5vsknk084sn02q";
const DEFAULT_INCOMING_WEBHOOK_ID = "whk_01h455vb4pex5vsknk084sn02q";
const DEFAULT_USER_ID = "usr_01h455vb4pex5vsknk084sn02q";
const DEFAULT_FIXTURE_NOW = "2026-04-01T12:00:00.000Z";
const DEFAULT_FIXTURE_PERIOD_END = "2026-05-01T00:00:00.000Z";

export const createDefaultCaptureFixtures = ({
  hosted = true,
  nowIso = DEFAULT_FIXTURE_NOW,
  periodEndIso = DEFAULT_FIXTURE_PERIOD_END,
} = {}) => {
  const organizations = [
    {
      brandKit: {
        accentColor: "#B45309",
        backgroundColor: "#FAF8F5",
        enforceBrandInCheck: true,
        fontFamily: "system-sans",
        footerAddress: "Fernhill Coffee Roasters, 412 Cedar Lane, Portland, OR 97205",
        lockEmailStyleForMembers: true,
        logoUrl: null,
        maxHtmlKilobytes: 102,
        primaryColor: "#1F2937",
        socialLinks: [
          { label: "Website", url: "https://fernhillcoffee.com" },
          { label: "Brew Guides", url: "https://fernhillcoffee.com/guides" },
        ],
        textColor: "#18181B",
      },
      id: DEFAULT_ORG_ID,
      grievanceOfficerContact: null,
      legalFooter: null,
      privacyNoticeUrl: null,
      name: "Fernhill Coffee",
      onboardingGoal: null,
      ownBillingAccount: true,
      requireTwoFactor: false,
      trackingPrivacyProfile: "standard",
      postalAddress: "412 Cedar Lane, Portland, OR 97205",
      preferenceCenterShowBrandLogo: true,
      preferenceCenterShowFrequency: true,
      publicArchiveDescription:
        "Weekly roast notes, harvest announcements, and brewing guides.",
      publicArchiveEnabled: true,
      publicArchiveSlug: "fernhill-coffee",
      publicArchiveTitle: "Fernhill Dispatch",
      publicPagesDomain: null,
      publicPagesDomainLastCheck: null,
      publicPagesDomainVerifiedAt: null,
      recipientLocale: "en",
      role: "owner",
      snoozePresetsDays: [7, 30, 60],
      suspendedAt: null,
      suspendedReason: null,
      trackingDomain: null,
      trackingDomainLastCheck: null,
      trackingDomainVerifiedAt: null,
      transactionalBodyRetentionDays: 30,
    },
    {
      brandKit: null,
      id: SECOND_ORG_ID,
      grievanceOfficerContact: null,
      legalFooter: null,
      privacyNoticeUrl: null,
      name: "Alder Roasters",
      onboardingGoal: null,
      ownBillingAccount: true,
      requireTwoFactor: false,
      trackingPrivacyProfile: "standard",
      postalAddress: "880 NW Flanders St, Portland, OR 97209",
      preferenceCenterShowBrandLogo: true,
      preferenceCenterShowFrequency: true,
      publicArchiveDescription: null,
      publicArchiveEnabled: false,
      publicArchiveSlug: null,
      publicArchiveTitle: null,
      publicPagesDomain: null,
      publicPagesDomainLastCheck: null,
      publicPagesDomainVerifiedAt: null,
      recipientLocale: "en",
      role: "owner",
      snoozePresetsDays: [7, 30, 60],
      suspendedAt: null,
      suspendedReason: null,
      trackingDomain: null,
      trackingDomainLastCheck: null,
      trackingDomainVerifiedAt: null,
      transactionalBodyRetentionDays: 0,
    },
  ];

  const SECOND_LIST_ID = "lst_01h455vb4pex5vsknk084sn02r";

  const lists = [
    {
      confirmationEmail: {
        body: "Confirm that you want to receive emails from this list. If you didn’t ask to join, you can ignore this email.",
        buttonLabel: "Confirm subscription",
        providerConnectionId: null,
        subject: "Confirm your subscription",
      },
      createdAt: nowIso,
      doubleOptIn: true,
      id: DEFAULT_LIST_ID,
      lastImportedAt: nowIso,
      lastSentAt: nowIso,
      name: "Weekly Dispatch",
      publicTopicDescription: null,
      publicTopicEnabled: false,
      signupFormUrl: "https://mail.mailquilt.app/subscribe/weekly-dispatch",
      subscriptions: {
        pending: 12,
        subscribed: 1_240,
        unsubscribed: 18,
      },
    },
    {
      confirmationEmail: {
        body: "Confirm that you want to receive emails from this list. If you didn’t ask to join, you can ignore this email.",
        buttonLabel: "Confirm subscription",
        providerConnectionId: null,
        subject: "Confirm your subscription",
      },
      createdAt: nowIso,
      doubleOptIn: false,
      id: SECOND_LIST_ID,
      lastImportedAt: null,
      lastSentAt: null,
      name: "Product Releases",
      publicTopicDescription: null,
      publicTopicEnabled: false,
      signupFormUrl: null,
      subscriptions: {
        pending: 0,
        subscribed: 410,
        unsubscribed: 5,
      },
    },
  ];

  const signupForm = {
    additionalListIds: [SECOND_LIST_ID],
    altchaChallengeUrl:
      "https://mail.mailquilt.app/subscribe/weekly-dispatch/challenge",
    availableCaptchaProviders: {
      hcaptcha: true,
      turnstile: hosted,
    },
    buttonLabel: "Subscribe",
    captchaMode: "altcha",
    captureUtm: true,
    showTrackingOptIn: false,
    consentText:
      "I agree to receive Weekly Dispatch emails and understand I can unsubscribe at any time.",
    defaultCaptchaMode: hosted ? "turnstile" : "honeypot",
    description: "Roast notes, brewing guides, and seasonal drops.",
    embedHtml:
      '<form action="https://mail.mailquilt.app/subscribe/weekly-dispatch" method="post">\n  <label for="mailquilt-email">Email address</label>\n  <input id="mailquilt-email" type="email" name="email" autocomplete="email" required placeholder="you@example.com">\n  <div class="mq-altcha" data-challenge-url="https://mail.mailquilt.app/subscribe/weekly-dispatch/challenge" data-field-name="altcha"></div>\n  <button type="submit">Subscribe</button>\n</form>',
    enabled: true,
    fields: [
      {
        fieldKey: "roast_preference",
        label: "Favorite roast",
        required: true,
      },
    ],
    heading: "Weekly Dispatch",
    hosted,
    hostedUrl: "https://mail.mailquilt.app/subscribe/weekly-dispatch",
    listId: DEFAULT_LIST_ID,
    redirectUrl: "https://fernhillcoffee.com/welcome",
    slug: "weekly-dispatch",
    spamProtection: "altcha",
    successMessage: "Check your email to confirm your subscription.",
  };

  const tags = [
    {
      contactCount: 310,
      createdAt: nowIso,
      id: DEFAULT_TAG_ID,
      name: "Welcome completed",
    },
  ];

  const contactFields = [
    {
      createdAt: nowIso,
      id: DEFAULT_FIELD_ID,
      key: "roast_preference",
      name: "Roast preference",
      type: "text",
    },
  ];

  const contacts = {
    contacts: [
      {
        addressFlags: [],
        addressVerificationStatus: null,
        addressVerifiedAt: null,
        createdAt: nowIso,
        email: "alex@example.com",
        emailFrequency: "all",
        engagement: {
          bounced: 0,
          clicked: 3,
          complained: 0,
          humanClicked: 3,
          humanOpened: 5,
          lastClickedAt: nowIso,
          lastHumanClickedAt: nowIso,
          lastHumanOpenedAt: nowIso,
          lastOpenedAt: nowIso,
          lastSentAt: nowIso,
          opened: 5,
          sent: 6,
          unsubscribed: 0,
        },
        fields: {
          roast_preference: "Light",
        },
        id: DEFAULT_CONTACT_ID,
        locale: "de",
        optedOutAt: null,
        openPixelAllowed: null,
        clickProfilingAllowed: null,
        snoozedUntil: null,
        subscriptions: [
          {
            consentExpiresAt: null,
            consentSource: "double-opt-in",
            consentedAt: nowIso,
            createdAt: nowIso,
            legalBasis: "express",
            listId: DEFAULT_LIST_ID,
            listName: "Weekly Dispatch",
            status: "subscribed",
            updatedAt: nowIso,
          },
          {
            consentExpiresAt: new Date(
              Date.now() + 14 * 86_400_000
            ).toISOString(),
            consentSource: "import",
            consentedAt: nowIso,
            createdAt: nowIso,
            legalBasis: "implied_purchase",
            listId: SECOND_LIST_ID,
            listName: "Roast Releases",
            status: "subscribed",
            updatedAt: nowIso,
          },
          {
            consentExpiresAt: new Date(
              Date.now() - 10 * 86_400_000
            ).toISOString(),
            consentSource: "api",
            consentedAt: nowIso,
            createdAt: nowIso,
            legalBasis: "implied_inquiry",
            listId: "lst_01h455vb4pex5vsknk084sn02s",
            listName: "Wholesale Inquiries",
            status: "subscribed",
            updatedAt: nowIso,
          },
        ],
        suppression: null,
        tags: [
          {
            id: DEFAULT_TAG_ID,
            name: "Welcome completed",
          },
        ],
      },
    ],
    next: null,
    previous: null,
    start: 0,
    total: 1,
  };

  const providerConnections = [
    {
      createdAt: nowIso,
      defaultForCampaigns: true,
      defaultForTransactional: true,
      emailsPerMinute: 600,
      from: {
        email: "hello@fernhillcoffee.com",
        name: "Fernhill Coffee",
      },
      id: DEFAULT_PROVIDER_ID,
      name: "Amazon SES (us-east-1)",
      provider: "ses",
      ses: {
        authMode: "access-key",
        bouncePreflight: null,
        configurationSetName: "mailquilt-feedback",
        enforcementStatus: "HEALTHY",
        healthCheckedAt: nowIso,
        productionAccessEnabled: false,
        region: "us-east-1",
        roleArn: null,
        sendingEnabled: true,
        snsConfirmedAt: nowIso,
        tenantName: "fernhill-coffee",
        tenantStatus: "ENABLED",
        tenantStatusCause: null,
        tenantStatusOrigin: "AWS_SES",
        tenantStatusUpdatedAt: nowIso,
      },
      suppressionSync: {
        enabled: true,
        includeUnsubscribes: false,
        lastError: "SES rate limited suppression sync (HTTP 429).",
        lastErrorAt: nowIso,
        retryingCount: 2,
      },
    },
    {
      bounceMailbox: null,
      createdAt: nowIso,
      defaultForCampaigns: false,
      defaultForTransactional: false,
      emailsPerMinute: 600,
      from: {
        email: "hello@fernhillcoffee.com",
        name: "Fernhill Coffee",
      },
      id: SECOND_PROVIDER_ID,
      name: "Backup SMTP",
      provider: "smtp",
      signsIn: true,
      smtp: {
        host: "smtp.fernhillcoffee.com",
        port: 587,
        security: "starttls",
      },
      webhookConfigured: false,
    },
    {
      createdAt: nowIso,
      defaultForCampaigns: false,
      defaultForTransactional: false,
      emailsPerMinute: 600,
      from: {
        email: "eu@fernhillcoffee.com",
        name: "Fernhill Coffee EU",
      },
      id: THIRD_PROVIDER_ID,
      lettermint: {
        broadcastRoute: "broadcast",
        sandboxRoute: null,
        transactionalRoute: "transactional",
        webhookConfigured: true,
      },
      name: "Lettermint EU",
      provider: "lettermint",
    },
  ];

  const sendingDomains = [
    {
      check: {
        checkedAt: nowIso,
        dkim: [
          {
            name: "s1._domainkey.fernhillcoffee.com",
            problem: null,
            selector: "s1",
            status: "pass",
          },
        ],
        dmarc: {
          name: "_dmarc.fernhillcoffee.com",
          policy: "quarantine",
          problem: null,
          record: "v=DMARC1; p=quarantine",
          status: "pass",
        },
        dnsHost: "cloudflare",
        dnsZoneApex: "fernhillcoffee.com",
        returnPath: null,
        spf: {
          name: "fernhillcoffee.com",
          problem: null,
          record: "v=spf1 include:_spf.fernhillcoffee.com ~all",
          status: "pass",
        },
        status: "ready",
      },
      createdAt: nowIso,
      dkimSelectors: ["s1"],
      domain: "fernhillcoffee.com",
      id: DEFAULT_DOMAIN_ID,
      returnPath: null,
    },
  ];

  const campaignSummary = {
    archiveSlug: "spring-single-origin-harvest",
    archivedAt: nowIso,
    createdAt: nowIso,
    defaultLocale: "en",
    excludedListIds: [],
    excludedSegmentIds: [],
    format: "html",
    from: {
      email: "hello@fernhillcoffee.com",
      name: "Fernhill Coffee",
    },
    id: DEFAULT_CAMPAIGN_ID,
    listIds: [DEFAULT_LIST_ID],
    localeVariants: [
      {
        locale: "de",
        preheader: "Frisch geröstet diese Woche",
        subject: "Frühlings-Single-Origin-Ernte ist da",
      },
      {
        locale: "ar",
        preheader: "محمصة طازجة هذا الأسبوع",
        subject: "وصلت حبوب حصاد الربيع الطازجة",
      },
    ],
    pauseDetail: null,
    pauseReason: null,
    preheader: "Fresh single-origin bags roasting Friday",
    providerConnectionId: DEFAULT_PROVIDER_ID,
    recipients: {
      failed: 2,
      sent: 1_238,
      total: 1_240,
    },
    abState: null,
    abTest: null,
    replyTo: null,
    revision: 1,
    sampleEvaluateAt: null,
    sampleEvaluatedAt: null,
    sampleFirst: false,
    sampleSize: null,
    schedule: null,
    segmentIds: [],
    sendingStartedAt: nowIso,
    sentAt: nowIso,
    status: "sent",
    subject: "Spring single-origin harvest is live",
    publishedToArchive: true,
    trackClicks: true,
    trackOpens: true,
    utmConfig: {
      campaign: "spring-harvest",
      content: null,
      enabled: true,
      medium: "email",
      overwriteExisting: false,
      source: "mailquilt",
      term: null,
    },
    warmupCurrentDayLimit: null,
    warmupDay: null,
    warmupDaySentCount: 0,
    warmupNextSliceAt: null,
    warmupRamp: null,
  };

  const campaign = {
    ...campaignSummary,
    document: null,
    html: "<p>Spring single-origin coffee bags are roasting this week.</p>",
    localeVariants: [
      {
        html: "<p>Frische Single-Origin-Kaffeebohnen werden diese Woche geröstet.</p>",
        locale: "de",
        markdown: null,
        preheader: "Frisch geröstet diese Woche",
        subject: "Frühlings-Single-Origin-Ernte ist da",
      },
      {
        html: "<p>يتم تحميص حبوب القهوة المختصة الطازجة هذا الأسبوع في محمصة فرنهيل.</p>",
        locale: "ar",
        markdown: null,
        preheader: "محمصة طازجة هذا الأسبوع",
        subject: "وصلت حبوب حصاد الربيع الطازجة",
      },
    ],
    markdown: null,
  };

  const campaigns = {
    campaigns: [campaignSummary],
    next: null,
    previous: null,
    start: 0,
    total: 1,
  };

  const campaignOverview = {
    delivered: {
      campaigns: 1,
      sent: 1_238,
      total: 1_240,
    },
    drafts: 0,
    hasActiveCampaign: true,
    nextScheduled: null,
    total: 1,
  };

  const campaignReport = {
    abTest: null,
    botClicks: 64,
    bounced: 8,
    clicked: 214,
    complained: 0,
    delivered: 1_230,
    failed: 2,
    feedbackTracked: true,
    hardBounced: 7,
    humanClicked: 162,
    ispBreakdown: [
      {
        bounced: 1,
        clicked: 108,
        complained: 0,
        delivered: 549,
        hardBounced: 1,
        provider: "gmail",
        sent: 550,
        softBounced: 0,
      },
      {
        bounced: 6,
        clicked: 21,
        complained: 0,
        delivered: 174,
        hardBounced: 5,
        provider: "outlook",
        sent: 180,
        softBounced: 1,
      },
      {
        bounced: 0,
        clicked: 32,
        complained: 0,
        delivered: 168,
        hardBounced: 0,
        provider: "apple",
        sent: 168,
        softBounced: 0,
      },
      {
        bounced: 1,
        clicked: 19,
        complained: 0,
        delivered: 119,
        hardBounced: 1,
        provider: "yahoo",
        sent: 120,
        softBounced: 0,
      },
      {
        bounced: 0,
        clicked: 34,
        complained: 0,
        delivered: 220,
        hardBounced: 0,
        provider: "other",
        sent: 220,
        softBounced: 0,
      },
    ],
    links: [
      {
        botClicks: 38,
        humanClicks: 138,
        reviewClicks: 4,
        totalClicks: 180,
        uniqueClicks: 146,
        uniqueHumanClicks: 118,
        url: "https://roastery.example/spring-single-origin",
      },
      {
        botClicks: 26,
        humanClicks: 61,
        reviewClicks: 2,
        totalClicks: 89,
        uniqueClicks: 74,
        uniqueHumanClicks: 52,
        url: "https://roastery.example/brew-guide",
      },
    ],
    opened: 682,
    opensInflatedByPrivacyProtection: true,
    trackedDeliveredCount: 1_110,
    untrackedDeliveredCount: 120,
    reviewClicks: 6,
    sent: 1_238,
    softBounced: 1,
    unsubscribed: 3,
  };

  const automationSteps = [
    {
      document: null,
      fromEmail: "hello@fernhillcoffee.com",
      fromName: "Fernhill Coffee",
      html: "<p>Your coffee order {{ event.order_id | default: \"cart\" }} is waiting.</p>",
      id: "step_welcome_email",
      kind: "send",
      nextStepId: "step_wait_click",
      preheader: "Finish checkout for {{ event.plan | default: \"your roast\" }}",
      providerConnectionId: null,
      replyTo: null,
      subject: "Your order {{ event.order_id | default: \"cart\" }} is ready",
      text: "Your coffee order {{ event.order_id | default: \"cart\" }} is waiting.",
      trackClicks: true,
      trackOpens: true,
    },
    {
      condition: {
        kind: "clicked_step",
        stepId: "step_welcome_email",
        url: null,
      },
      id: "step_wait_click",
      kind: "wait_for_event",
      matchedStepId: "step_add_vip",
      timeout: {
        amount: 3,
        kind: "duration",
        unit: "days",
      },
      timeoutStepId: "step_ab_reminder",
    },
    {
      id: "step_add_vip",
      kind: "add_to_list",
      listId: DEFAULT_LIST_ID,
      nextStepId: "step_exit",
    },
    {
      id: "step_ab_reminder",
      kind: "ab_split",
      pathAStepId: "step_tag_welcomed",
      pathBStepId: "step_exit",
      percentageA: 50,
    },
    {
      id: "step_tag_welcomed",
      kind: "add_tag",
      nextStepId: "step_exit",
      tagId: DEFAULT_TAG_ID,
    },
    {
      id: "step_exit",
      kind: "exit",
    },
  ];

  const automationTrigger = {
    eventName: "checkout_started",
    kind: "event_recorded",
    reEntry: "when_not_active",
  };

  const automationGoal = {
    conditions: [
      {
        eventName: "order_placed",
        kind: "event_recorded",
        propertyFilter: null,
      },
    ],
  };

  const automation = {
    createdAt: nowIso,
    draftDefinition: {
      entryStepId: "step_welcome_email",
      goal: automationGoal,
      steps: automationSteps,
      trigger: automationTrigger,
    },
    id: DEFAULT_AUTOMATION_ID,
    name: "Checkout recovery",
    providerConnectionId: DEFAULT_PROVIDER_ID,
    publishedVersion: {
      automationId: DEFAULT_AUTOMATION_ID,
      createdAt: nowIso,
      entryStepId: "step_welcome_email",
      goal: automationGoal,
      id: DEFAULT_AUTOMATION_VERSION_ID,
      steps: automationSteps,
      trigger: automationTrigger,
      versionNumber: 1,
    },
    publishedVersionId: DEFAULT_AUTOMATION_VERSION_ID,
    status: "active",
    updatedAt: nowIso,
  };

  const automations = [
    {
      createdAt: nowIso,
      id: DEFAULT_AUTOMATION_ID,
      name: automation.name,
      providerConnectionId: automation.providerConnectionId,
      publishedVersionId: automation.publishedVersionId,
      publishedVersionNumber: 1,
      status: automation.status,
      triggerKind: "event_recorded",
      updatedAt: nowIso,
    },
  ];

  const automationStepCounts = [
    {
      automationId: DEFAULT_AUTOMATION_ID,
      entered: 420,
      exited: 0,
      failed: 2,
      sent: 418,
      stepId: "step_welcome_email",
      versionId: DEFAULT_AUTOMATION_VERSION_ID,
      waiting: 0,
    },
    {
      automationId: DEFAULT_AUTOMATION_ID,
      entered: 418,
      exited: 126,
      failed: 0,
      sent: 0,
      stepId: "step_wait_click",
      versionId: DEFAULT_AUTOMATION_VERSION_ID,
      waiting: 34,
    },
    {
      automationId: DEFAULT_AUTOMATION_ID,
      entered: 142,
      exited: 0,
      failed: 0,
      sent: 0,
      stepId: "step_add_vip",
      versionId: DEFAULT_AUTOMATION_VERSION_ID,
      waiting: 0,
    },
    {
      automationId: DEFAULT_AUTOMATION_ID,
      entered: 116,
      exited: 0,
      failed: 0,
      sent: 0,
      stepId: "step_ab_reminder",
      versionId: DEFAULT_AUTOMATION_VERSION_ID,
      waiting: 0,
    },
    {
      automationId: DEFAULT_AUTOMATION_ID,
      entered: 58,
      exited: 0,
      failed: 0,
      sent: 0,
      stepId: "step_tag_welcomed",
      versionId: DEFAULT_AUTOMATION_VERSION_ID,
      waiting: 0,
    },
  ];

  const automationRuns = {
    next: null,
    previous: null,
    runs: [
      {
        automationId: DEFAULT_AUTOMATION_ID,
        completedAt: nowIso,
        contactEmail: "marta.lindqvist@example.com",
        contactId: "cnt_01h455vb4pex5vsknk084sn02q",
        currentStepId: null,
        exitDetail: "Goal met: event order_placed occurred.",
        exitReason: "goal_met",
        hopDepth: 0,
        id: "aur_01h455vb4pex5vsknk084sn02q",
        startedAt: nowIso,
        status: "exited",
        updatedAt: nowIso,
        versionId: DEFAULT_AUTOMATION_VERSION_ID,
        versionNumber: 1,
        wakeAt: null,
      },
      {
        automationId: DEFAULT_AUTOMATION_ID,
        completedAt: null,
        contactEmail: "devon.brooks@example.com",
        contactId: "cnt_01h455vb4pex5vsknk084sn02r",
        currentStepId: "step_wait_click",
        exitDetail: null,
        exitReason: null,
        hopDepth: 0,
        id: "aur_01h455vb4pex5vsknk084sn02r",
        startedAt: nowIso,
        status: "waiting",
        updatedAt: nowIso,
        versionId: DEFAULT_AUTOMATION_VERSION_ID,
        versionNumber: 1,
        wakeAt: periodEndIso,
      },
      {
        automationId: DEFAULT_AUTOMATION_ID,
        completedAt: nowIso,
        contactEmail: "priya.nair@example.com",
        contactId: "cnt_01h455vb4pex5vsknk084sn02s",
        currentStepId: null,
        exitDetail: null,
        exitReason: null,
        hopDepth: 0,
        id: "aur_01h455vb4pex5vsknk084sn02s",
        startedAt: nowIso,
        status: "completed",
        updatedAt: nowIso,
        versionId: DEFAULT_AUTOMATION_VERSION_ID,
        versionNumber: 1,
        wakeAt: null,
      },
    ],
    start: 0,
    total: 3,
    versions: [
      {
        id: DEFAULT_AUTOMATION_VERSION_ID,
        publishedAt: nowIso,
        versionNumber: 1,
      },
    ],
  };

  const billing = {
    billingAccount: hosted
      ? {
          betaMonthlyLimit: null,
          billingInterval: "monthly",
          createdAt: nowIso,
          deleteAfter: null,
          extraBurstBlocks: 0,
          extraOrganizations: 0,
          extraVolumeBlocks: 0,
          firstSendAt: nowIso,
          graceEndsAt: null,
          hasProviderCustomer: true,
          hasProviderSubscription: true,
          highVolumeVerificationRequestedAt: null,
          highVolumeVerifiedAt: null,
          id: DEFAULT_BILLING_ACCOUNT_ID,
          isBillingAccountOwner: true,
          monthlySendLimit: 5_000_000,
          organizationCount: 2,
          organizationLimit: 5,
          organizationReadOnly: false,
          ownerUserId: DEFAULT_USER_ID,
          perOrganizationMonthlySendLimit: null,
          plan: "agency",
          provider: "creem",
          readOnlySince: null,
          status: "active",
          trialEndsAt: null,
          trialExtendedAt: null,
          updatedAt: nowIso,
        }
      : null,
    billingConfigured: hosted,
    hosted,
    usage: hosted
      ? {
          alert80SentAt: null,
          alert100SentAt: null,
          combinedAllowance: 5_000_000,
          combinedSentCount: 210_750,
          combinedSoftBufferLimit: 5_500_000,
          highVolumeVerificationRequestedAt: null,
          monthlyAllowance: 5_000_000,
          organizationBreakdown: [
            {
              allowance: 5_000_000,
              organizationId: DEFAULT_ORG_ID,
              organizationName: "Fernhill Coffee",
              sentCount: 142_300,
            },
            {
              allowance: 5_000_000,
              organizationId: SECOND_ORG_ID,
              organizationName: "Alder Roasters",
              sentCount: 68_450,
            },
          ],
          periodEnd: periodEndIso,
          periodStart: nowIso,
          sentCount: 142_300,
          softBufferLimit: 5_500_000,
        }
      : null,
  };

  const billingOrganizationsHealth = {
    billingAccountId: DEFAULT_BILLING_ACCOUNT_ID,
    combinedAllowance: 5_000_000,
    combinedSentCount: 210_750,
    organizations: [
      {
        bounced30d: 850,
        complained30d: 42,
        dns: {
          dmarcFailingDomains: 0,
          failingDomains: 0,
          primaryIssueDomain: null,
          primaryIssueKind: null,
          status: "passing",
          totalDomains: 2,
          warningDomains: 0,
        },
        hardBounced30d: 420,
        ispAnomalies: [],
        monthlyHardSendQuota: 150_000,
        monthlySentCount: 142_300,
        monthlySoftSendQuota: 120_000,
        organizationId: DEFAULT_ORG_ID,
        organizationName: "Fernhill Coffee",
        orgSoftQuotaAlertSentAt: nowIso,
        pausedCampaigns: [],
        provider: {
          primaryProvider: "ses",
          sesEnforcementStatus: "HEALTHY",
          sesTenantStatus: "ENABLED",
        },
        role: "owner",
        sent30d: 142_300,
        suspended: false,
      },
      {
        bounced30d: 2680,
        complained30d: 123,
        dns: {
          dmarcFailingDomains: 1,
          failingDomains: 1,
          primaryIssueDomain: "alderroasters.example",
          primaryIssueKind: "dmarc-missing",
          status: "failing",
          totalDomains: 1,
          warningDomains: 0,
        },
        hardBounced30d: 2100,
        ispAnomalies: [
          {
            bounceDenominator: 20_000,
            complained: 18,
            complaintSpike: true,
            hardBounced: 1280,
            hardBounceSpike: true,
            provider: "outlook",
            sent: 20_000,
          },
        ],
        monthlyHardSendQuota: 80_000,
        monthlySentCount: 68_450,
        monthlySoftSendQuota: 65_000,
        organizationId: SECOND_ORG_ID,
        organizationName: "Alder Roasters",
        orgSoftQuotaAlertSentAt: nowIso,
        pausedCampaigns: [
          {
            id: DEFAULT_CAMPAIGN_ID,
            pauseDetail:
              "Complaint rate reached 0.18% (123 of 68,450 sent, limit: 0.08%).",
            pauseReason: "complaint-rate",
            subject: "Winter seasonal blends",
          },
        ],
        provider: {
          primaryProvider: "ses",
          sesEnforcementStatus: "HEALTHY",
          sesTenantStatus: "REINSTATED",
        },
        role: "owner",
        sent30d: 68_450,
        suspended: false,
      },
    ],
    periodEnd: periodEndIso,
    periodStart: nowIso,
    plan: "agency",
    status: "active",
  };

  const segments = [
    {
      createdAt: nowIso,
      definition: {
        match: "all",
        rules: [
          {
            campaignId: DEFAULT_CAMPAIGN_ID,
            kind: "campaign_activity",
            operator: "opened",
          },
          {
            days: 30,
            field: "subscribed_at",
            kind: "contact_date",
            operator: "within_last_days",
          },
        ],
      },
      id: "seg_01h455vb4pex5vsknk084sn02q",
      name: "Recent spring harvest openers",
      updatedAt: nowIso,
    },
    {
      createdAt: nowIso,
      definition: {
        match: "all",
        rules: [
          {
            kind: "locale",
            operator: "is_one_of",
            values: ["de", "fr", "ar"],
          },
          {
            kind: "list_subscription",
            listId: DEFAULT_LIST_ID,
            operator: "subscribed",
          },
        ],
      },
      id: "seg_01h455vb4pex5vsknk084sn02r",
      name: "European and Arabic subscribers",
      updatedAt: nowIso,
    },
  ];

  const segmentPreview = {
    contacts: contacts.contacts,
    emailable: contacts.total,
    next: null,
    previous: null,
    start: 0,
    total: contacts.total,
  };

  const sidebarCounts = {
    automations: automations.length,
    campaigns: campaigns.total,
    campaignsCapped: false,
    contactFields: contactFields.length,
    contacts: contacts.total,
    contactsCapped: false,
    domains: sendingDomains.length,
    lists: lists.length,
    providers: providerConnections.length,
    segments: segments.length,
    suppressions: 4,
    suppressionsCapped: false,
    tags: tags.length,
    templates: 3,
    templatesCapped: false,
  };

  const templateId1 = "tpl_01h455vb4pex5vsknk084sn02q";
  const templateId2 = "tpl_01h455vb4pex5vsknk084sn02r";
  const templateId3 = "tpl_01h455vb4pex5vsknk084sn02s";
  const versionId1 = "tpv_01h455vb4pex5vsknk084sn02q";
  const versionId2 = "tpv_01h455vb4pex5vsknk084sn02r";

  const template = {
    createdAt: "2026-12-01T09:00:00.000Z",
    defaultLocale: "en",
    document: null,
    format: "html",
    hasUnpublishedChanges: true,
    html: "<h1>Order receipt</h1><p>Hello {{ first_name }}, your order total is {{ amount }}.</p>",
    id: templateId1,
    locales: ["de", "ar"],
    localeVariants: [
      {
        html: "<h1>Bestellbeleg</h1><p>Hallo {{ first_name }}, Ihre Bestellung beträgt {{ amount }}.</p>",
        locale: "de",
        markdown: null,
        mjml: null,
        preheader: null,
        subject: "Ihr Fernhill-Beleg",
        text: "Bestellbeleg\n\nHallo {{ first_name }}.",
      },
      {
        html: "<h1>إيصال الطلب</h1><p>مرحباً {{ first_name }}، إجمالي طلبك هو {{ amount }}.</p>",
        locale: "ar",
        markdown: null,
        mjml: null,
        preheader: null,
        subject: "إيصال طلبك من فرنهيل",
        text: "إيصال الطلب\n\nمرحباً {{ first_name }}.",
      },
    ],
    markdown: null,
    mjml: null,
    name: "Order receipt",
    publishedVersionId: versionId2,
    publishedVersionNumber: 2,
    requiredVariables: [
      {
        description: "Customer first name",
        key: "first_name",
        required: true,
        type: "string",
      },
      {
        description: "Formatted order total in USD",
        key: "amount",
        required: true,
        type: "number",
      },
    ],
    revision: 4,
    subject: "Your Fernhill receipt",
    text: "Order receipt\n\nHello {{ first_name }}, your order total is {{ amount }}.",
    updatedAt: "2026-12-04T12:00:00.000Z",
  };

  const templates = {
    next: null,
    previous: null,
    start: 0,
    templates: [
      {
        createdAt: template.createdAt,
        defaultLocale: template.defaultLocale,
        format: template.format,
        hasUnpublishedChanges: template.hasUnpublishedChanges,
        id: template.id,
        locales: template.locales,
        name: template.name,
        publishedVersionId: template.publishedVersionId,
        publishedVersionNumber: template.publishedVersionNumber,
        revision: template.revision,
        subject: template.subject,
        updatedAt: template.updatedAt,
      },
      {
        createdAt: "2026-12-02T09:00:00.000Z",
        defaultLocale: "en",
        format: "visual",
        hasUnpublishedChanges: false,
        id: templateId2,
        locales: [],
        name: "Password reset",
        publishedVersionId: versionId1,
        publishedVersionNumber: 1,
        revision: 2,
        subject: "Reset your password",
        updatedAt: "2026-12-03T10:00:00.000Z",
      },
      {
        createdAt: "2026-12-03T09:00:00.000Z",
        defaultLocale: "en",
        format: "mjml",
        hasUnpublishedChanges: false,
        id: templateId3,
        locales: [],
        name: "Spring launch draft",
        publishedVersionId: null,
        publishedVersionNumber: null,
        revision: 1,
        subject: "Fresh spring single-origin roasts",
        updatedAt: "2026-12-04T09:00:00.000Z",
      },
    ],
    total: 3,
  };

  const templateVersions = {
    next: null,
    previous: null,
    start: 0,
    total: 2,
    versions: [
      {
        createdAt: "2026-12-03T15:30:00.000Z",
        defaultLocale: "en",
        format: "html",
        id: versionId2,
        locales: ["de", "ar"],
        note: "Added itemized order total",
        requiredVariables: template.requiredVariables,
        subject: "Your Fernhill receipt",
        templateId: templateId1,
        versionNumber: 2,
      },
      {
        createdAt: "2026-12-01T11:00:00.000Z",
        defaultLocale: "en",
        format: "html",
        id: versionId1,
        locales: [],
        note: "Initial production release",
        requiredVariables: [template.requiredVariables[0]],
        subject: "Your Fernhill receipt",
        templateId: templateId1,
        versionNumber: 1,
      },
    ],
  };

  const contactTimeline = {
    items: [
      {
        automationId: null,
        automationName: null,
        automationRunId: null,
        automationStepId: null,
        botScore: 5,
        campaignId: "cmp_01h455vb4pex5vsknk084sn02q",
        campaignSubject: "Spring single-origin release",
        clickClassification: "human",
        id: "de:401",
        kind: "link_clicked",
        occurredAt: "2026-12-14T10:15:00.000Z",
        summary: "https://roastery.example/spring-release",
        title: "Link clicked",
        url: "https://roastery.example/spring-release",
      },
      {
        automationId: null,
        automationName: null,
        automationRunId: null,
        automationStepId: null,
        botScore: 92,
        campaignId: "cmp_01h455vb4pex5vsknk084sn02q",
        campaignSubject: "Spring single-origin release",
        clickClassification: "bot",
        id: "de:400",
        kind: "link_clicked",
        occurredAt: "2026-12-14T10:02:00.000Z",
        summary: "https://roastery.example/manage",
        title: "Link clicked",
        url: "https://roastery.example/manage",
      },
      {
        automationId: null,
        automationName: null,
        automationRunId: null,
        automationStepId: null,
        campaignId: "cmp_01h455vb4pex5vsknk084sn02q",
        campaignSubject: "Spring single-origin release",
        id: "de:399",
        kind: "email_opened",
        likelyMachineOpen: false,
        occurredAt: "2026-12-14T10:01:00.000Z",
        summary: "Spring single-origin release",
        title: "Email opened",
      },
      {
        campaignId: "cmp_01h455vb4pex5vsknk084sn02q",
        campaignSubject: "Spring single-origin release",
        id: "de:398",
        kind: "campaign_sent",
        occurredAt: "2026-12-14T09:58:00.000Z",
        summary: "Spring single-origin release",
        title: "Campaign sent",
      },
      {
        id: "trx:trx_01h455vb4pex5vsknk084sn02q",
        kind: "transactional_sent",
        occurredAt: "2026-12-13T16:40:00.000Z",
        status: "sent",
        subject: "Your order #4092 has shipped",
        summary: "Your order #4092 has shipped",
        templateId: null,
        title: "Transactional email sent",
        transactionalMessageId: "trx_01h455vb4pex5vsknk084sn02q",
      },
      {
        eventId: "evt_01h455vb4pex5vsknk084sn02q",
        eventName: "order_completed",
        id: "evt:evt_01h455vb4pex5vsknk084sn02q",
        kind: "contact_event",
        occurredAt: "2026-12-13T16:10:00.000Z",
        properties: { currency: "USD", plan: "roasters_club", total: 64 },
        source: "api",
        summary: 'currency="USD", plan="roasters_club", total=64',
        title: "order_completed",
      },
      {
        action: "confirmed",
        consentArtifactId: "art_01h455vb4pex5vsknk084sn02q",
        metadata: null,
        id: "ce:12",
        kind: "consent_event",
        listId: "lst_01h455vb4pex5vsknk084sn02q",
        listName: "Weekly newsletter",
        occurredAt: "2026-12-10T08:15:00.000Z",
        source: "double-opt-in",
        summary: "Confirmed via double opt-in",
        title: "Confirmed subscription to Weekly newsletter",
      },
    ],
    nextCursor: "2026-12-10T08:15:00.000000Z~ce:12",
  };

  const syncedFooterRow = {
    columns: [
      {
        blocks: [
          {
            id: "blk_sync_footer_1",
            props: {
              content: {
                content: [
                  {
                    content: [
                      {
                        text: "Fernhill Coffee Roasters, 412 Cedar Lane, Portland, OR 97205.",
                        type: "text",
                      },
                    ],
                    type: "paragraph",
                  },
                ],
                type: "doc",
              },
            },
            type: "text",
          },
        ],
        id: "col_sync_footer_1",
        props: {},
        width: 100,
      },
    ],
    id: "row_sync_footer_1",
    props: {
      syncedRowId: "blk_01h455vb4pex5vsknk084sn02s",
      syncedRowName: "Brand footer",
    },
  };

  const contentBlocks = [
    {
      category: "footer",
      content: JSON.stringify(syncedFooterRow),
      createdAt: "2026-12-01T09:00:00.000Z",
      format: "visual",
      id: "blk_01h455vb4pex5vsknk084sn02s",
      kind: "visual_row",
      name: "Brand footer",
      row: syncedFooterRow,
      rowDocumentVersion: 7,
      updatedAt: "2026-12-03T10:00:00.000Z",
      version: 1,
    },
    {
      category: "cta",
      content: "[[Shop spring roasts]](https://fernhillcoffee.com/spring)",
      createdAt: "2026-12-01T09:00:00.000Z",
      format: "markdown",
      id: "blk_01h455vb4pex5vsknk084sn02q",
      kind: "snippet",
      name: "Spring harvest CTA",
      row: null,
      rowDocumentVersion: null,
      updatedAt: "2026-12-02T10:00:00.000Z",
      version: 1,
    },
    {
      category: "signature",
      content: "> Roasted to order in Portland by Maya and the Fernhill team.",
      createdAt: "2026-12-01T09:00:00.000Z",
      format: "markdown",
      id: "blk_01h455vb4pex5vsknk084sn02r",
      name: "Roastery sign-off",
      updatedAt: "2026-12-02T10:00:00.000Z",
    },
  ];

  const growthAnalytics = {
    engagementSeries: [
      {
        botClicked: 14,
        bounced: 2,
        date: "2026-03-26",
        humanClicked: 44,
        opened: 210,
        sent: 420,
      },
      {
        botClicked: 18,
        bounced: 3,
        date: "2026-03-28",
        humanClicked: 58,
        opened: 265,
        sent: 510,
      },
      {
        botClicked: 12,
        bounced: 1,
        date: "2026-03-30",
        humanClicked: 61,
        opened: 290,
        sent: 560,
      },
      {
        botClicked: 20,
        bounced: 2,
        date: "2026-04-01",
        humanClicked: 89,
        opened: 395,
        sent: 748,
      },
    ],
    from: "2026-03-03",
    growthSeries: [
      {
        bounced: 1,
        complained: 0,
        date: "2026-03-26",
        netGrowth: 29,
        newContacts: 34,
        optedOut: 1,
        unsubscribed: 3,
      },
      {
        bounced: 2,
        complained: 0,
        date: "2026-03-28",
        netGrowth: 41,
        newContacts: 48,
        optedOut: 2,
        unsubscribed: 3,
      },
      {
        bounced: 1,
        complained: 0,
        date: "2026-03-30",
        netGrowth: 36,
        newContacts: 42,
        optedOut: 1,
        unsubscribed: 4,
      },
      {
        bounced: 1,
        complained: 0,
        date: "2026-04-01",
        netGrowth: 54,
        newContacts: 61,
        optedOut: 1,
        unsubscribed: 5,
      },
    ],
    listId: null,
    summary: {
      activeSubscribedContacts: 1_650,
      bounced: 5,
      complained: 0,
      growthRate: 0.1074,
      netDelta: 160,
      newContacts: 185,
      optedOut: 5,
      totalBotClicked: 64,
      totalHumanClicked: 252,
      totalOpened: 1_160,
      totalSent: 2_238,
      unsubscribed: 15,
      verifiedHumanCtr: 0.1126,
    },
    timeZone: "UTC",
    to: "2026-04-01",
    topCampaigns: [
      {
        humanClickRate: 0.1317,
        id: DEFAULT_CAMPAIGN_ID,
        name: "Spring single-origin harvest is live",
        openRate: 0.5545,
        sentAt: nowIso,
        sentCount: 1_238,
      },
    ],
    windowDays: 30,
  };

  const transactionalDailyCounts = [
    [54, 0, 0],
    [62, 1, 0],
    [58, 0, 0],
    [67, 0, 1],
    [71, 2, 0],
    [43, 0, 0],
    [39, 0, 0],
    [64, 0, 0],
    [69, 3, 1],
    [61, 0, 0],
    [66, 0, 0],
    [74, 1, 1],
    [46, 0, 0],
    [42, 0, 0],
    [63, 0, 0],
    [68, 2, 0],
    [65, 0, 0],
    [72, 0, 1],
    [76, 3, 1],
    [45, 0, 0],
    [41, 0, 0],
    [66, 0, 0],
    [70, 0, 0],
    [64, 0, 0],
    [73, 2, 1],
    [78, 0, 0],
    [47, 0, 0],
    [44, 0, 0],
    [69, 0, 0],
    [65, 0, 0],
  ];

  const transactionalDaily = transactionalDailyCounts.map(
    ([sent, failed, hardBounced], index) => {
      const dateObj = new Date(Date.UTC(2026, 2, 3 + index));
      const isoDate = dateObj.toISOString().slice(0, 10);
      const sliceStart = Math.max(0, index - 6);
      const windowSlice = transactionalDailyCounts.slice(sliceStart, index + 1);
      const rollingSum = windowSlice.reduce((sum, [count]) => sum + count, 0);

      return {
        date: isoDate,
        delivered: sent - failed - hardBounced,
        failed,
        hardBounced,
        rollingAverage7d: Math.round((rollingSum / windowSlice.length) * 10) / 10,
        sent,
      };
    }
  );

  const txSentTotal = transactionalDaily.reduce((sum, d) => sum + d.sent, 0);
  const txDeliveredTotal = transactionalDaily.reduce((sum, d) => sum + d.delivered, 0);
  const txFailedTotal = transactionalDaily.reduce((sum, d) => sum + d.failed, 0);
  const txHardBouncedTotal = transactionalDaily.reduce((sum, d) => sum + d.hardBounced, 0);
  const txZeroIssueDays = transactionalDaily.filter(
    (d) => d.failed === 0 && d.hardBounced === 0
  ).length;

  const transactionalAnalytics = {
    daily: transactionalDaily,
    from: "2026-03-03",
    summary: {
      averagePerDay: Math.round((txSentTotal / 30) * 10) / 10,
      delivered: txDeliveredTotal,
      deliveryRate: Math.round((txDeliveredTotal / txSentTotal) * 10_000) / 10_000,
      failed: txFailedTotal,
      hardBounced: txHardBouncedTotal,
      sent: txSentTotal,
      zeroIssueDays: txZeroIssueDays,
    },
    timeZone: "UTC",
    to: "2026-04-01",
    topTemplates: [
      {
        delivered: 912,
        failed: 6,
        hardBounced: 3,
        sent: 921,
        templateId: templateId1,
        templateName: "Password reset",
      },
      {
        delivered: 540,
        failed: 5,
        hardBounced: 2,
        sent: 547,
        templateId: templateId2,
        templateName: "Order receipt",
      },
      {
        delivered: 220,
        failed: 3,
        hardBounced: 0,
        sent: 223,
        templateId: templateId3,
        templateName: "Team invitation",
      },
      {
        delivered: txDeliveredTotal - 912 - 540 - 220,
        failed: 0,
        hardBounced: txHardBouncedTotal - 3 - 2,
        sent: txSentTotal - 921 - 547 - 223,
        templateId: null,
        templateName: null,
      },
    ],
    windowDays: 30,
  };

  const mcpApprovals = [
    {
      actionType: "campaign_start",
      clientId: "https://claude.ai/oauth/mcp-client.json",
      clientName: "Claude Desktop",
      createdAt: nowIso,
      decidedAt: null,
      decidedByUserId: null,
      decisionNote: null,
      expiresAt: "2026-04-02T12:00:00.000Z",
      id: "mpa_01h455vb4pex5vsknk084sn02q",
      payload: {
        campaignName: "Spring Espresso Release",
        fromEmail: "roastery@fernhillcoffee.com",
        kind: "campaign_start",
        preflightSummary:
          "Ready: 1,240 recipients, DKIM and DMARC verified, 18.4 KiB estimated HTML.",
        recipientCount: 1240,
        snapshotDigest:
          "0000000000000000000000000000000000000000000000000000000000000000",
        subject: "Spring Espresso Release",
      },
      requestedByUserId: DEFAULT_USER_ID,
      status: "pending",
      targetId: DEFAULT_CAMPAIGN_ID,
    },
    {
      actionType: "automation_activate",
      clientId: "https://cursor.sh/oauth/mcp-client.json",
      clientName: "Cursor",
      createdAt: "2026-03-31T09:15:00.000Z",
      decidedAt: "2026-03-31T09:20:00.000Z",
      decidedByUserId: DEFAULT_USER_ID,
      decisionNote: "Reviewed welcome sequence steps",
      expiresAt: "2026-04-01T09:15:00.000Z",
      id: "mpa_01h455vb4pex5vsknk084sn02r",
      payload: {
        automationName: "Welcome sequence",
        kind: "automation_activate",
        preflightSummary: "Draft validated with 6 step(s).",
        snapshotDigest:
          "0000000000000000000000000000000000000000000000000000000000000000",
        stepCount: 6,
        triggerSummary: "Trigger: list_joined",
      },
      requestedByUserId: DEFAULT_USER_ID,
      status: "approved",
      targetId: DEFAULT_AUTOMATION_ID,
    },
  ];

  const mcpGrants = [
    {
      accessTokenExpiresAt: "2026-04-01T13:00:00.000Z",
      clientHost: "claude.ai",
      clientId: "https://claude.ai/oauth/mcp-client.json",
      clientName: "Claude Desktop",
      createdAt: "2026-03-28T10:00:00.000Z",
      id: "mpg_01h455vb4pex5vsknk084sn02q",
      lastUsedAt: nowIso,
      refreshTokenExpiresAt: periodEndIso,
      revokedAt: null,
      scopes: ["mcp:read", "mcp:write"],
      userEmail: "owner@fernhillcoffee.com",
      userId: DEFAULT_USER_ID,
    },
    {
      accessTokenExpiresAt: "2026-04-01T13:00:00.000Z",
      clientHost: "cursor.sh",
      clientId: "https://cursor.sh/oauth/mcp-client.json",
      clientName: "Cursor",
      createdAt: "2026-03-20T14:30:00.000Z",
      id: "mpg_01h455vb4pex5vsknk084sn02r",
      lastUsedAt: "2026-03-31T16:45:00.000Z",
      refreshTokenExpiresAt: periodEndIso,
      revokedAt: null,
      scopes: ["mcp:read"],
      userEmail: "owner@fernhillcoffee.com",
      userId: DEFAULT_USER_ID,
    },
  ];

  const mcpAuthorizePreview = {
    clientHost: "claude.ai",
    clientId: "https://claude.ai/oauth/mcp-client.json",
    clientName: "Claude Desktop",
    clientUri: "https://claude.ai",
    redirectUri: "https://claude.ai/api/mcp/auth_callback",
    scopes: ["mcp:read", "mcp:write"],
    state: "capture-state-1",
  };

  const organizationTransfer = {
    createdAt: nowIso,
    expiresAt: periodEndIso,
    id: "otr_01h455vb4pex5vsknk084sn02q",
    initiatorStaysAsAdmin: true,
    organizationId: DEFAULT_ORG_ID,
    sourceBillingAccountId: DEFAULT_BILLING_ACCOUNT_ID,
    status: "pending",
    targetBillingAccountId: "bac_01h455vb4pex5vsknk084sn02r",
    targetOwnerEmail: "clara@northboundroasters.com",
  };

  const organizationTransferPreview = {
    blockedReason: null,
    expiresAt: periodEndIso,
    initiatorEmail: "owner@fernhillcoffee.com",
    initiatorName: "Harbor Digital Agency",
    initiatorStaysAsAdmin: true,
    organizationId: DEFAULT_ORG_ID,
    organizationName: "Fernhill Coffee",
    sourceBillingAccountName: "Harbor Digital Agency",
    targetBillingAccountName: "Northbound Coffee Co.",
    targetOrganizationCount: 2,
    targetOrganizationLimit: 5,
    targetPlan: "agency",
    targetStatus: "active",
    transferId: "otr_01h455vb4pex5vsknk084sn02q",
  };

  return {
    automation,
    automationRuns,
    automationStepCounts,
    automations,
    billing,
    billingOrganizationsHealth,
    organizationTransfer,
    organizationTransferPreview,
    campaign,
    campaignOverview,
    campaignReport,
    campaigns,
    contactFields,
    contactImports: {
      imports: [],
      next: null,
      previous: null,
      start: 0,
      total: 0,
    },
    contactTimeline,
    contacts,
    contentBlocks,
    growthAnalytics,
    health: { database: "connected" },
    instance: {
      authCaptchaProvider: "none",
      domainConnectEnabled: hosted,
      hcaptchaSiteKey: null,
      hosted,
      imageUploadsEnabled: false,
      magicLinkEnabled: hosted,
      publicPagesOrigin: hosted ? "https://mail.mailquilt.app" : null,
      setUp: true,
      signUp: hosted ? "open" : "invite-only",
      socialProviders: { github: hosted, google: hosted },
      telemetryEnvDisabled: false,
      securityLogRetentionDays: 365,
      trackingCnameTarget: hosted ? "track.mailquilt.app" : null,
      turnstileSiteKey: null,
    },
    instanceUpdate: {
      currentVersion: "0.7.0",
      latestVersion: null,
      releaseUrl: null,
      updateAvailable: false,
    },
    lists,
    aiWriting: {
      baseUrl: null,
      configured: false,
      enabled: false,
      keyHint: null,
      lastVerifiedAt: null,
      model: null,
      provider: null,
    },
    mcpApprovals,
    mcpAuthorizePreview,
    mcpGrants,
    organizations,
    providerConnections,
    securityEvents: {
      events: [],
      next: null,
      previous: null,
      start: 0,
      total: 0,
    },
    segmentPreview,
    segments,
    sendingDomains,
    sidebarCounts,
    signupForm,
    suppressions: {
      next: null,
      previous: null,
      start: 0,
      suppressions: [
        {
          createdAt: "2026-04-01T14:22:00.000Z",
          email: null,
          erased: true,
          id: "sup_01h455vb4pex5vsknk084sn02q",
          keyedHashPrefix: "hmac:9f2a4c…8b1e",
          reason: "unsubscribed",
        },
        {
          createdAt: "2026-03-28T09:15:00.000Z",
          email: null,
          erased: true,
          id: "sup_01h455vb4pex5vsknk084sn02p",
          keyedHashPrefix: "hmac:3d71e0…c4a9",
          reason: "complaint",
        },
        {
          createdAt: "2026-03-19T18:04:00.000Z",
          email: "bounced@example.com",
          erased: false,
          id: "sup_01h455vb4pex5vsknk084sn02n",
          keyedHashPrefix: null,
          reason: "hard-bounce",
        },
        {
          createdAt: "2026-03-12T11:30:00.000Z",
          email: "manual-block@example.com",
          erased: false,
          id: "sup_01h455vb4pex5vsknk084sn02m",
          keyedHashPrefix: null,
          reason: "manual",
        },
      ],
      total: 4,
    },
    tags,
    template,
    templateVersions,
    templates,
    transactionalAnalytics,
    transactional: {
      messages: [
        {
          attachments: [
            {
              contentId: null,
              contentType: "application/pdf",
              disposition: "attachment",
              filename: "invoice-2048.pdf",
              sizeBytes: 42_180,
            },
            {
              contentId: "logo@fernhill.co",
              contentType: "image/png",
              disposition: "inline",
              filename: "logo.png",
              sizeBytes: 6_420,
            },
          ],
          bcc: ["ledger@fernhill.co"],
          bodyRedactedAt: null,
          bodyRetentionDays: 30,
          cancelledAt: null,
          cc: ["billing@acmeroasters.example"],
          complainedAt: null,
          createdAt: nowIso,
          failedAt: null,
          failureDetail: null,
          failureReason: null,
          from: { email: "receipts@fernhill.co", name: "Fernhill Billing" },
          hardBouncedAt: null,
          headers: {
            "In-Reply-To": "<inv-2047@fernhill.co>",
            "X-Entity-Ref-ID": "inv_2048",
          },
          id: "trx_01h455vb4pex5vsknk084sn02q",
          providerConnectionId: DEFAULT_PROVIDER_ID,
          providerMessageId: "ses-0100019c-2048",
          replayedFromMessageId: null,
          replyTo: "billing@fernhill.co",
          sandbox: false,
          scheduledFor: null,
          sentAt: nowIso,
          softBouncedAt: null,
          status: "sent",
          subject: "Invoice #2048 for Acme Roasters",
          templateId: template.id,
          to: "accounts@acmeroasters.example",
          updatedAt: nowIso,
        },
        {
          attachments: [],
          bcc: [],
          bodyRedactedAt: null,
          bodyRetentionDays: 30,
          cancelledAt: null,
          cc: [],
          complainedAt: null,
          createdAt: nowIso,
          failedAt: null,
          failureDetail: null,
          failureReason: null,
          from: { email: "receipts@fernhill.co", name: "Fernhill Billing" },
          hardBouncedAt: null,
          headers: {},
          id: "trx_01h455vb4pex5vsknk084sn02r",
          providerConnectionId: DEFAULT_PROVIDER_ID,
          providerMessageId: null,
          replayedFromMessageId: null,
          replyTo: null,
          sandbox: false,
          scheduledFor: periodEndIso,
          sentAt: null,
          softBouncedAt: null,
          status: "scheduled",
          subject: "Subscription renewal reminder",
          templateId: template.id,
          to: "clara@acmeroasters.example",
          updatedAt: nowIso,
        },
        {
          attachments: [],
          bcc: [],
          bodyRedactedAt: null,
          bodyRetentionDays: 30,
          cancelledAt: null,
          cc: [],
          complainedAt: null,
          createdAt: nowIso,
          failedAt: nowIso,
          failureDetail: "SMTP 451 temporary mailbox throttle after 5 retries.",
          failureReason: "unavailable",
          from: { email: "receipts@fernhill.co", name: "Fernhill Billing" },
          hardBouncedAt: null,
          headers: {},
          id: "trx_01h455vb4pex5vsknk084sn02s",
          providerConnectionId: DEFAULT_PROVIDER_ID,
          providerMessageId: null,
          replayedFromMessageId: null,
          replyTo: null,
          sandbox: false,
          scheduledFor: null,
          sentAt: null,
          softBouncedAt: null,
          status: "failed",
          subject: "Order #9910 shipment update",
          templateId: null,
          to: "ops@northstar.example",
          updatedAt: nowIso,
        },
        {
          attachments: [],
          bcc: [],
          bodyRedactedAt: nowIso,
          bodyRetentionDays: 0,
          cancelledAt: null,
          cc: [],
          complainedAt: null,
          createdAt: nowIso,
          failedAt: nowIso,
          failureDetail: "550 5.1.1 Mailbox unavailable.",
          failureReason: "rejected",
          from: { email: "security@fernhill.co", name: "Fernhill Security" },
          hardBouncedAt: nowIso,
          headers: {},
          id: "trx_01h455vb4pex5vsknk084sn02t",
          providerConnectionId: DEFAULT_PROVIDER_ID,
          providerMessageId: null,
          replayedFromMessageId: null,
          replyTo: null,
          sandbox: false,
          scheduledFor: null,
          sentAt: null,
          softBouncedAt: null,
          status: "failed",
          subject: "Your one-time sign-in code",
          templateId: null,
          to: "sec@northstar.example",
          updatedAt: nowIso,
        },
        {
          attachments: [],
          bcc: [],
          bodyRedactedAt: null,
          bodyRetentionDays: 30,
          cancelledAt: null,
          cc: [],
          complainedAt: null,
          createdAt: nowIso,
          failedAt: null,
          failureDetail: null,
          failureReason: null,
          from: { email: "receipts@fernhill.co", name: "Fernhill Billing" },
          hardBouncedAt: null,
          headers: { "X-Entity-Ref-ID": "dryrun-7" },
          id: "trx_01h455vb4pex5vsknk084sn02v",
          providerConnectionId: DEFAULT_PROVIDER_ID,
          providerMessageId: null,
          replayedFromMessageId: null,
          replyTo: null,
          sandbox: true,
          scheduledFor: null,
          sentAt: null,
          softBouncedAt: null,
          status: "sandbox",
          subject: "Staging webhook dry-run check",
          templateId: template.id,
          to: "qa@fernhill.co",
          updatedAt: nowIso,
        },
        {
          attachments: [],
          bcc: [],
          bodyRedactedAt: null,
          bodyRetentionDays: 30,
          cancelledAt: null,
          cc: [],
          complainedAt: null,
          createdAt: nowIso,
          failedAt: null,
          failureDetail: null,
          failureReason: null,
          from: { email: "receipts@fernhill.co", name: "Fernhill Billing" },
          hardBouncedAt: null,
          headers: {},
          id: "trx_01h455vb4pex5vsknk084sn02w",
          providerConnectionId: DEFAULT_PROVIDER_ID,
          providerMessageId: "ses-0100019c-replay-9910",
          replayedFromMessageId: "trx_01h455vb4pex5vsknk084sn02s",
          replyTo: null,
          sandbox: false,
          scheduledFor: null,
          sentAt: nowIso,
          softBouncedAt: null,
          status: "sent",
          subject: "Order #9910 shipment update",
          templateId: null,
          to: "ops@northstar.example",
          updatedAt: nowIso,
        },
      ],
      next: null,
      previous: null,
      start: 0,
      total: 6,
    },
    outboundWebhooks: [
      {
        createdAt: nowIso,
        description: "Sync contact changes and bounces to CRM",
        enabled: true,
        events: [
          "contact.created",
          "contact.opted_out",
          "email.bounced",
          "transactional.failed",
        ],
        id: "owh_01h455vb4pex5vsknk084sn02q",
        lastDeliveredAt: nowIso,
        lastDeliveryStatus: "delivered",
        updatedAt: nowIso,
        url: "https://hooks.fernhill.example/mailquilt",
      },
      {
        createdAt: nowIso,
        description: "Ops alert stream for campaign pauses",
        enabled: true,
        events: ["campaign.paused", "campaign.completed"],
        id: "owh_01h455vb4pex5vsknk084sn02r",
        lastDeliveredAt: null,
        lastDeliveryStatus: "failed",
        updatedAt: nowIso,
        url: "https://ops.fernhill.example/alerts",
      },
    ],
    outboundWebhookDeliveries: {
      deliveries: [
        {
          attemptCount: 1,
          createdAt: nowIso,
          deliveredAt: nowIso,
          errorMessage: null,
          eventType: "contact.created",
          failedAt: null,
          httpStatus: 200,
          id: "owd_01h455vb4pex5vsknk084sn02q",
          maxAttempts: 5,
          nextRetryAt: null,
          responseSnippet: '{"received":true}',
          status: "delivered",
          updatedAt: nowIso,
          webhookId: "owh_01h455vb4pex5vsknk084sn02q",
          webhookUrl: "https://hooks.fernhill.example/mailquilt",
        },
        {
          attemptCount: 5,
          createdAt: nowIso,
          deliveredAt: null,
          errorMessage: "Endpoint answered with HTTP 503.",
          eventType: "campaign.paused",
          failedAt: nowIso,
          httpStatus: 503,
          id: "owd_01h455vb4pex5vsknk084sn02r",
          maxAttempts: 5,
          nextRetryAt: null,
          responseSnippet: "upstream unavailable",
          status: "failed",
          updatedAt: nowIso,
          webhookId: "owh_01h455vb4pex5vsknk084sn02r",
          webhookUrl: "https://ops.fernhill.example/alerts",
        },
      ],
      nextCursor: null,
      prevCursor: null,
      total: 2,
      totalCapped: false,
    },
    providerWebhookDeliveries: {
      deliveries: [
        {
          detail: "Processed 2 feedback events.",
          eventCount: 2,
          httpStatus: 200,
          id: "pwd_01h455vb4pex5vsknk084sn02q",
          processedAt: nowIso,
          provider: "ses",
          providerConnectionId: DEFAULT_PROVIDER_ID,
          providerConnectionName: "Amazon SES (us-east-1)",
          receivedAt: nowIso,
          retryable: false,
          status: "processed",
        },
        {
          detail: "Feedback processing failed after 6 attempts.",
          eventCount: 1,
          httpStatus: 200,
          id: "pwd_01h455vb4pex5vsknk084sn02r",
          processedAt: null,
          provider: "postmark",
          providerConnectionId: DEFAULT_PROVIDER_ID,
          providerConnectionName: "Postmark Transactional",
          receivedAt: nowIso,
          retryable: true,
          status: "failed",
        },
      ],
      nextCursor: null,
      prevCursor: null,
      total: 2,
      totalCapped: false,
    },
    failedJobs: {
      jobs: [
        {
          detail: "Endpoint answered with HTTP 503.",
          id: "owd_01h455vb4pex5vsknk084sn02r",
          kind: "outbound_webhook_delivery",
          nonRetryableReason: null,
          occurredAt: nowIso,
          retryable: true,
          status: "failed",
          title: "campaign.paused to https://ops.fernhill.example/alerts",
        },
        {
          detail: "SMTP 451 temporary local problem.",
          id: "trx_01h455vb4pex5vsknk084sn02s",
          kind: "transactional_message",
          nonRetryableReason: null,
          occurredAt: nowIso,
          retryable: true,
          status: "failed",
          title: "Order #9910 receipt (ops@northstar.example)",
        },
        {
          detail: "Provider connection timed out.",
          id: "trx_01h455vb4pex5vsknk084sn02t",
          kind: "transactional_message",
          nonRetryableReason:
            "Message body was redacted per your body retention policy and cannot be replayed.",
          occurredAt: nowIso,
          retryable: false,
          status: "failed",
          title: "Password reset code (alice@northstar.example)",
        },
      ],
    },
    incomingWebhookDeliveries: [
      {
        detail: "Subscribed marta.lindqvist@example.com to Weekly Dispatch and recorded form_submitted.",
        httpStatus: 200,
        id: "whd_01h455vb4pex5vsknk084sn02q",
        outcome: "processed",
        receivedAt: nowIso,
        webhookId: DEFAULT_INCOMING_WEBHOOK_ID,
      },
      {
        detail:
          "Signature verification failed: X-Tally-Signature header did not match the configured signing secret for request payload digest sha256=9f8e7d6c5b4a392817160504030201ffeeddccbbaa99887766.",
        httpStatus: 401,
        id: "whd_01h455vb4pex5vsknk084sn02r",
        outcome: "auth_failed",
        receivedAt: nowIso,
        webhookId: DEFAULT_INCOMING_WEBHOOK_ID,
      },
      {
        detail: "Request body could not be parsed as JSON.",
        httpStatus: 400,
        id: "whd_01h455vb4pex5vsknk084sn02s",
        outcome: "invalid_json",
        receivedAt: nowIso,
        webhookId: DEFAULT_INCOMING_WEBHOOK_ID,
      },
    ],
    incomingWebhookSamples: [
      {
        expiresAt: periodEndIso,
        id: "whs_01h455vb4pex5vsknk084sn02q",
        payload: {
          data: {
            email: "marta.lindqvist@example.com",
            plan: "Roaster Club",
            roast_preference: "Light single origin",
          },
          eventType: "FORM_RESPONSE",
        },
        receivedAt: nowIso,
        sizeBytes: 184,
        webhookId: DEFAULT_INCOMING_WEBHOOK_ID,
      },
    ],
    incomingWebhooks: [
      {
        authHeader: null,
        authMode: "hmac-tally",
        captureMode: false,
        createdAt: nowIso,
        enabled: true,
        endpointUrl:
          "https://mail.mailquilt.app/api/webhooks/incoming/whk_01h455vb4pex5vsknk084sn02q",
        id: DEFAULT_INCOMING_WEBHOOK_ID,
        lastReceivedAt: nowIso,
        mapping: {
          customFields: {
            roast_preference: "data.roast_preference",
          },
          deduplication: null,
          dynamicTagPath: null,
          emailPath: "data.email",
          event: {
            name: "form_submitted",
            properties: {
              plan: "data.plan",
            },
          },
          eventRouting: null,
          fallbackEmailPaths: [],
          listId: DEFAULT_LIST_ID,
          tagIds: [DEFAULT_TAG_ID],
        },
        name: "Tally waitlist form",
        sampleCount: 1,
        updatedAt: nowIso,
      },
    ],
    campaignProofing: {
      comments: [
        {
          authorEmail: "maya@fernhill.example",
          authorKind: "client",
          authorName: "Maya Lin",
          authorUserId: null,
          blockId: "blk_hero",
          blockLabel: "Hero headline",
          body: "Can we tighten the first line so the roast date is visible above the fold?",
          createdAt: nowIso,
          id: "pfc_01h455vb4pex5vsknk084sn02q",
          parentCommentId: null,
          resolvedAt: null,
          resolvedByName: null,
          resolvedByUserId: null,
          targetType: "block",
          versionId: "pfv_01h455vb4pex5vsknk084sn02r",
          versionNumber: 2,
        },
        {
          authorEmail: null,
          authorKind: "team",
          authorName: "Ada Lovelace",
          authorUserId: "usr_01h455vb4pex5vsknk084sn02q",
          blockId: "blk_hero",
          blockLabel: "Hero headline",
          body: "Trimmed it down to one short line in v2.",
          createdAt: nowIso,
          id: "pfc_01h455vb4pex5vsknk084sn02r",
          parentCommentId: "pfc_01h455vb4pex5vsknk084sn02q",
          resolvedAt: null,
          resolvedByName: null,
          resolvedByUserId: null,
          targetType: "block",
          versionId: "pfv_01h455vb4pex5vsknk084sn02r",
          versionNumber: 2,
        },
      ],
      currentVersion: {
        approval: null,
        blockAnchors: [
          {
            id: "blk_hero",
            index: 1,
            kind: "block",
            label: "Hero headline",
          },
          {
            id: "blk_cta",
            index: 2,
            kind: "block",
            label: "Primary button",
          },
        ],
        contentSha256: "b".repeat(64),
        createdAt: nowIso,
        createdByName: "Ada Lovelace",
        id: "pfv_01h455vb4pex5vsknk084sn02r",
        preheader: "Single-origin washed Ethiopia, roasted Tuesday.",
        subject: "December roast: Ethiopia Guji Hambela",
        verificationId: "bbbbbbbb",
        versionNumber: 2,
      },
      invalidatedApproval: {
        approvedAt: nowIso,
        approverEmail: "maya@fernhill.example",
        approverName: "Maya Lin",
        contentSha256: "a".repeat(64),
        id: "pfa_01h455vb4pex5vsknk084sn02q",
        invalidatedAt: nowIso,
        invalidatedReason: "edited",
        note: null,
        verificationId: "aaaaaaaa",
        versionId: "pfv_01h455vb4pex5vsknk084sn02q",
        versionNumber: 1,
      },
      latestApproval: null,
      liveReportLink: {
        createdAt: nowIso,
        expiresAt: null,
        id: "shl_01h455vb4pex5vsknk084sn02r",
        kind: "live_report",
        targetId: "cmp_01h455vb4pex5vsknk084sn02q",
        targetKind: "campaign",
        url: "https://pages.mailquilt.app/report/eyJleGFtcGxlIjoicmVwb3J0In0",
      },
      proofingLink: {
        createdAt: nowIso,
        expiresAt: null,
        id: "shl_01h455vb4pex5vsknk084sn02q",
        kind: "proofing",
        targetId: "cmp_01h455vb4pex5vsknk084sn02q",
        targetKind: "campaign",
        url: "https://pages.mailquilt.app/proof/eyJleGFtcGxlIjoicHJvb2YifQ",
      },
      targetId: "cmp_01h455vb4pex5vsknk084sn02q",
      targetKind: "campaign",
      versions: [
        {
          approval: null,
          blockAnchors: [
            {
              id: "blk_hero",
              index: 1,
              kind: "block",
              label: "Hero headline",
            },
            {
              id: "blk_cta",
              index: 2,
              kind: "block",
              label: "Primary button",
            },
          ],
          contentSha256: "b".repeat(64),
          createdAt: nowIso,
          createdByName: "Ada Lovelace",
          id: "pfv_01h455vb4pex5vsknk084sn02r",
          preheader: "Single-origin washed Ethiopia, roasted Tuesday.",
          subject: "December roast: Ethiopia Guji Hambela",
          verificationId: "bbbbbbbb",
          versionNumber: 2,
        },
        {
          approval: {
            approvedAt: nowIso,
            approverEmail: "maya@fernhill.example",
            approverName: "Maya Lin",
            contentSha256: "a".repeat(64),
            id: "pfa_01h455vb4pex5vsknk084sn02q",
            invalidatedAt: nowIso,
            invalidatedReason: "edited",
            note: null,
            verificationId: "aaaaaaaa",
            versionId: "pfv_01h455vb4pex5vsknk084sn02q",
            versionNumber: 1,
          },
          blockAnchors: [
            {
              id: "blk_hero",
              index: 1,
              kind: "block",
              label: "Hero headline",
            },
          ],
          contentSha256: "a".repeat(64),
          createdAt: nowIso,
          createdByName: "Ada Lovelace",
          id: "pfv_01h455vb4pex5vsknk084sn02q",
          preheader: "Single-origin washed Ethiopia, roasted Tuesday.",
          subject: "December roast: Ethiopia Guji Hambela",
          verificationId: "aaaaaaaa",
          versionNumber: 1,
        },
      ],
    },
    templateProofing: {
      comments: [],
      currentVersion: null,
      invalidatedApproval: null,
      latestApproval: null,
      liveReportLink: null,
      proofingLink: null,
      targetId: "tpl_01h455vb4pex5vsknk084sn02q",
      targetKind: "template",
      versions: [],
    },
  };
};

export const DEFAULT_CAPTURE_FIXTURES = createDefaultCaptureFixtures();

const parseCliArgs = (argv) => {
  const args = {};

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];

    if (!token.startsWith("--")) {
      continue;
    }

    const eqIndex = token.indexOf("=");

    if (eqIndex !== -1) {
      args[token.slice(2, eqIndex)] = token.slice(eqIndex + 1);
    } else {
      const key = token.slice(2);
      const next = argv[i + 1];

      if (next === undefined || next.startsWith("--")) {
        args[key] = "true";
      } else {
        args[key] = next;
        i += 1;
      }
    }
  }

  return args;
};

const parseViewport = (spec) => {
  const [wRaw, hRaw] = String(spec).toLowerCase().split("x");
  const width = Number(wRaw);
  const height = hRaw ? Number(hRaw) : width < 700 ? 844 : 900;

  return {
    height,
    key: hRaw ? `${width}x${height}` : String(width),
    label: hRaw ? `${width}×${height}` : `${width}px`,
    width,
  };
};

const routeToId = (routePath) => {
  const cleaned = routePath
    .replaceAll(/[^a-zA-Z0-9]+/gu, "-")
    .replaceAll(/^-|-$/gu, "")
    .toLowerCase();

  if (cleaned === "") {
    return "home";
  }

  if (cleaned.length <= 64) {
    return cleaned;
  }

  const suffix = createHash("sha256").update(routePath).digest("hex").slice(0, 8);

  return `${cleaned.slice(0, 55).replace(/-+$/u, "")}-${suffix}`;
};

const startStaticServer = (distDir) =>
  new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const urlPath = new URL(req.url ?? "/", "http://127.0.0.1").pathname;
      let decoded = urlPath;

      try {
        decoded = decodeURIComponent(urlPath);
      } catch {
        res.writeHead(400);
        res.end("Bad request");

        return;
      }
      const safeRel = path
        .normalize(decoded)
        .replace(/^(\.\.(\/|\\|$))+/u, "");
      let filePath = path.join(distDir, safeRel === "/" ? "index.html" : safeRel);

      if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        if (path.extname(decoded)) {
          res.writeHead(404);
          res.end("Not found");

          return;
        }

        filePath = path.join(distDir, "index.html");
      }

      const ext = path.extname(filePath).toLowerCase();

      res.writeHead(200, {
        "Content-Type": MIME_TYPES[ext] ?? "application/octet-stream",
      });
      fs.createReadStream(filePath).pipe(res);
    });

    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();

      resolve({
        baseUrl: `http://127.0.0.1:${address.port}`,
        close: () =>
          new Promise((done) => {
            server.close(() => done());
          }),
      });
    });
  });

export const createDefaultApiHandler = ({ hosted, signedOut }) => {
  const nowIso = new Date().toISOString();
  const periodEndIso = new Date(Date.now() + 14 * 86_400_000).toISOString();
  const fixtures = createDefaultCaptureFixtures({
    hosted,
    nowIso,
    periodEndIso,
  });

  const json = (route, data, status = 200) =>
    route.fulfill({
      body: JSON.stringify(data),
      contentType: "application/json",
      status,
    });

  return async (route, url) => {
    const p = url.pathname;
    const method = route.request().method();

    if (p === "/health") {
      return json(route, fixtures.health);
    }

    if (p === "/api/instance") {
      return json(route, fixtures.instance);
    }

    if (p === "/api/instance/update") {
      return json(route, fixtures.instanceUpdate);
    }

    if (p === "/api/auth/get-session") {
      if (signedOut) {
        return json(route, null);
      }

      return json(route, {
        session: {
          createdAt: nowIso,
          expiresAt: periodEndIso,
          id: "ses_01h455vb4pex5vsknk084sn02q",
          token: "tok_preview_session",
          updatedAt: nowIso,
          userId: DEFAULT_USER_ID,
        },
        user: {
          createdAt: nowIso,
          email: "maya@fernhillcoffee.com",
          emailVerified: true,
          id: DEFAULT_USER_ID,
          instanceAdmin: !hosted,
          name: "Maya Lin",
          updatedAt: nowIso,
        },
      });
    }

    if (p === "/api/account/step-up") {
      return json(route, { hasPassword: true, socialProviders: [] });
    }

    if (p === "/api/account/onboarding-emails") {
      return json(route, { optedOut: false });
    }

    if (p === "/api/invitations/pending") {
      return json(route, []);
    }

    if (p === "/api/organizations") {
      return json(route, signedOut ? [] : fixtures.organizations);
    }

    if (p.endsWith("/sidebar-counts")) {
      return json(route, fixtures.sidebarCounts);
    }

    if (p.endsWith("/billing")) {
      return json(route, fixtures.billing);
    }

    if (p.endsWith("/billing/organizations-health")) {
      return json(route, fixtures.billingOrganizationsHealth);
    }

    if (p.endsWith("/ownership-transfer") && method === "GET") {
      return json(route, null);
    }

    if (p.endsWith("/ownership-transfer") && method === "POST") {
      return json(route, fixtures.organizationTransfer, 201);
    }

    if (p.includes("/ownership-transfer/") && method === "DELETE") {
      return route.fulfill({ status: 204 });
    }

    if (p === "/api/transfers/preview") {
      return json(route, fixtures.organizationTransferPreview);
    }

    if (p === "/api/transfers/accept" && method === "POST") {
      return json(route, fixtures.organizations[0]);
    }

    if (
      method === "PUT" &&
      p.includes("/billing/organizations/") &&
      p.endsWith("/quota")
    ) {
      const body = route.request().postDataJSON?.() ?? {};
      const match = /\/billing\/organizations\/([^/]+)\/quota$/u.exec(p);
      const targetOrgId = match?.[1] ?? DEFAULT_ORG_ID;

      const nextSoft = body.monthlySoftSendQuota ?? null;
      const nextHard = body.monthlyHardSendQuota ?? null;

      fixtures.billingOrganizationsHealth = {
        ...fixtures.billingOrganizationsHealth,
        organizations: fixtures.billingOrganizationsHealth.organizations.map(
          (row) =>
            row.organizationId === targetOrgId
              ? {
                  ...row,
                  monthlyHardSendQuota: nextHard,
                  monthlySoftSendQuota: nextSoft,
                }
              : row
        ),
      };

      return json(route, {
        monthlyHardSendQuota: nextHard,
        monthlySoftSendQuota: nextSoft,
        organizationId: targetOrgId,
        orgSoftQuotaAlertSentAt: null,
      });
    }

    if (p.endsWith("/analytics/growth")) {
      const daysParam = url.searchParams.get("days");
      const fromParam = url.searchParams.get("from");
      const toParam = url.searchParams.get("to");
      const tzParam = url.searchParams.get("tz") || "UTC";
      const listId = url.searchParams.get("listId");

      let windowDays = daysParam === "7" ? 7 : daysParam === "90" ? 90 : 30;
      let from = fixtures.growthAnalytics.from;
      let to = fixtures.growthAnalytics.to;

      if (fromParam && toParam) {
        const startMs = Date.parse(`${fromParam}T00:00:00Z`);
        const endMs = Date.parse(`${toParam}T00:00:00Z`);

        if (!Number.isNaN(startMs) && !Number.isNaN(endMs) && endMs >= startMs) {
          from = fromParam;
          to = toParam;
          windowDays = Math.min(
            365,
            Math.max(1, Math.round((endMs - startMs) / 86_400_000) + 1)
          );
        }
      }

      return json(route, {
        ...fixtures.growthAnalytics,
        from,
        listId,
        timeZone: tzParam,
        to,
        windowDays,
      });
    }

    if (p.endsWith("/analytics/transactional")) {
      const daysParam = url.searchParams.get("days");
      const fromParam = url.searchParams.get("from");
      const toParam = url.searchParams.get("to");
      const tzParam = url.searchParams.get("tz") || "UTC";

      let windowDays = daysParam === "7" ? 7 : daysParam === "90" ? 90 : 30;
      let from = fixtures.transactionalAnalytics.from;
      let to = fixtures.transactionalAnalytics.to;

      if (fromParam && toParam) {
        const startMs = Date.parse(`${fromParam}T00:00:00Z`);
        const endMs = Date.parse(`${toParam}T00:00:00Z`);

        if (!Number.isNaN(startMs) && !Number.isNaN(endMs) && endMs >= startMs) {
          from = fromParam;
          to = toParam;
          windowDays = Math.min(
            365,
            Math.max(1, Math.round((endMs - startMs) / 86_400_000) + 1)
          );
        }
      }

      return json(route, {
        ...fixtures.transactionalAnalytics,
        from,
        timeZone: tzParam,
        to,
        windowDays,
      });
    }

    if (p.endsWith("/campaigns/overview")) {
      return json(route, fixtures.campaignOverview);
    }

    if (p.endsWith("/campaigns/recipient-count")) {
      return json(route, { recipients: 1_240 });
    }

    if (p.endsWith("/contacts")) {
      return json(route, fixtures.contacts);
    }

    if (/\/contacts\/cnt_[a-z0-9]+\/timeline$/u.test(p)) {
      const kind = url.searchParams.get("kind") ?? "all";
      const all = fixtures.contactTimeline.items;

      if (kind === "sends") {
        return json(route, {
          items: all.filter(
            (item) =>
              item.kind === "campaign_sent" ||
              item.kind === "automation_sent" ||
              item.kind === "transactional_sent"
          ),
          nextCursor: null,
        });
      }

      if (kind === "engagement") {
        return json(route, {
          items: all.filter(
            (item) =>
              item.kind === "email_opened" ||
              item.kind === "link_clicked" ||
              item.kind === "bounced" ||
              item.kind === "complained"
          ),
          nextCursor: null,
        });
      }

      if (kind === "consent") {
        return json(route, {
          items: all.filter(
            (item) =>
              item.kind === "consent_event" || item.kind === "unsubscribed"
          ),
          nextCursor: null,
        });
      }

      if (kind === "events") {
        return json(route, {
          items: all.filter((item) => item.kind === "contact_event"),
          nextCursor: null,
        });
      }

      return json(route, fixtures.contactTimeline);
    }

    if (/\/contacts\/cnt_[a-z0-9]+\/consent-events$/u.test(p)) {
      return json(route, [
        {
          action: "confirmed",
          consentArtifactId: "art_01h455vb4pex5vsknk084sn02q",
          consentManagerId: null,
          externalRef: null,
          id: 12,
          ipAddress: "203.0.113.42",
          listId: "lst_01h455vb4pex5vsknk084sn02q",
          listName: "Weekly newsletter",
          metadata: null,
          occurredAt: "2026-12-10T08:15:00.000Z",
          source: "double-opt-in",
          userAgent: "Safari on macOS",
          utm: null,
        },
      ]);
    }

    if (/\/contacts\/cnt_[a-z0-9]+\/events$/u.test(p)) {
      return json(route, {
        events: [],
        next: null,
        previous: null,
        start: 0,
        total: 0,
      });
    }

    if (/\/contacts\/cnt_[a-z0-9]+$/u.test(p)) {
      return json(route, fixtures.contacts.contacts[0]);
    }

    if (p.endsWith("/suppressions")) {
      return json(route, fixtures.suppressions);
    }

    if (p.endsWith("/campaigns")) {
      return json(route, fixtures.campaigns);
    }

    if (/\/campaigns\/cmp_[a-z0-9]+\/report$/u.test(p)) {
      return json(route, fixtures.campaignReport);
    }

    if (/\/campaigns\/cmp_[a-z0-9]+\/proofing$/u.test(p)) {
      return json(route, fixtures.campaignProofing);
    }

    if (/\/campaigns\/cmp_[a-z0-9]+\/proofing\/link$/u.test(p)) {
      if (route.request().method() === "DELETE") {
        return route.fulfill({ status: 204 });
      }

      return json(route, fixtures.campaignProofing.proofingLink, 201);
    }

    if (/\/campaigns\/cmp_[a-z0-9]+\/report\/link$/u.test(p)) {
      if (route.request().method() === "DELETE") {
        return route.fulfill({ status: 204 });
      }

      return json(route, fixtures.campaignProofing.liveReportLink, 201);
    }

    if (/\/campaigns\/cmp_[a-z0-9]+\/proofing\/comments/u.test(p)) {
      if (route.request().method() === "DELETE") {
        return route.fulfill({ status: 204 });
      }

      return json(
        route,
        fixtures.campaignProofing.comments[0],
        route.request().method() === "POST" ? 201 : 200
      );
    }

    if (/\/templates\/tpl_[a-z0-9]+\/proofing$/u.test(p)) {
      return json(route, fixtures.templateProofing);
    }

    if (/\/templates\/tpl_[a-z0-9]+\/proofing\/link$/u.test(p)) {
      if (route.request().method() === "DELETE") {
        return route.fulfill({ status: 204 });
      }

      return json(route, fixtures.campaignProofing.proofingLink, 201);
    }

    if (/\/templates\/tpl_[a-z0-9]+\/proofing\/comments/u.test(p)) {
      if (route.request().method() === "DELETE") {
        return route.fulfill({ status: 204 });
      }

      return json(
        route,
        fixtures.campaignProofing.comments[0],
        route.request().method() === "POST" ? 201 : 200
      );
    }

    if (/\/campaigns\/cmp_[a-z0-9]+\/issues$/u.test(p)) {
      return json(route, {
        issues: [],
        next: null,
        previous: null,
        start: 0,
        total: 0,
      });
    }

    if (p.endsWith("/brand-kit")) {
      return json(route, fixtures.organizations[0]);
    }

    if (p.endsWith("/blocks")) {
      return json(route, fixtures.contentBlocks);
    }

    if (/\/blocks\/blk_[a-z0-9]+\/usage$/u.test(p)) {
      return json(route, {
        blockId: fixtures.contentBlocks[0].id,
        blockName: fixtures.contentBlocks[0].name,
        campaignsCount: 1,
        drafts: [
          {
            id: fixtures.campaign.id,
            kind: "campaign",
            subject: fixtures.campaign.subject,
            updatedAt: fixtures.campaign.updatedAt,
          },
          {
            hasPublishedVersion: false,
            id: fixtures.templates[0].id,
            kind: "template",
            name: fixtures.templates[0].name,
            updatedAt: fixtures.templates[0].updatedAt,
          },
        ],
        templatesCount: 1,
        totalDrafts: 2,
        version: 1,
      });
    }

    if (/\/blocks\/blk_[a-z0-9]+\/sync$/u.test(p)) {
      return json(route, {
        block: { ...fixtures.contentBlocks[0], version: 2 },
        updatedCampaigns: [{ id: fixtures.campaign.id, revision: 2 }],
        updatedTemplates: [{ id: fixtures.templates[0].id, revision: 2 }],
      });
    }

    if (/\/blocks\/blk_[a-z0-9]+$/u.test(p)) {
      return json(route, fixtures.contentBlocks[0]);
    }

    if (p.endsWith("/templates/check-links")) {
      const body = route.request().postDataJSON?.() ?? { urls: [] };
      const urls = Array.isArray(body?.urls) ? body.urls : [];

      return json(route, {
        results: urls.map((url) => ({
          ok: !String(url).includes("old-roast"),
          ...(String(url).includes("old-roast")
            ? { reason: "Not Found", status: 404 }
            : { status: 200 }),
          url: String(url),
        })),
      });
    }

    if (/\/campaigns\/cmp_[a-z0-9]+\/preflight$/u.test(p)) {
      return json(route, {
        issues: [],
        localeBreakdown: [
          {
            exactCount: 640,
            fallbackCount: 180,
            isDefault: true,
            locale: "en",
            prefixCount: 20,
            samplePrefixLocale: "en-GB",
            totalCount: 840,
          },
          {
            exactCount: 210,
            fallbackCount: 0,
            isDefault: false,
            locale: "de",
            prefixCount: 40,
            samplePrefixLocale: "de-AT",
            totalCount: 250,
          },
          {
            exactCount: 135,
            fallbackCount: 0,
            isDefault: false,
            locale: "ar",
            prefixCount: 15,
            samplePrefixLocale: "ar-SA",
            totalCount: 150,
          },
        ],
        localeChecks: [
          {
            clipStatus: "ok",
            estimatedDeliveredBytes: 4_200,
            hasSubject: true,
            htmlBytes: 1_800,
            isDefault: true,
            locale: "en",
          },
          {
            clipStatus: "ok",
            estimatedDeliveredBytes: 4_350,
            hasSubject: true,
            htmlBytes: 1_920,
            isDefault: false,
            locale: "de",
          },
          {
            clipStatus: "ok",
            estimatedDeliveredBytes: 4_480,
            hasSubject: true,
            htmlBytes: 2_010,
            isDefault: false,
            locale: "ar",
          },
        ],
        score: 100,
        size: {
          estimatedDeliveredBytes: 4_200,
          htmlBytes: 1_800,
          limitBytes: 104_448,
          status: "ok",
          warningBytes: 92_160,
        },
        status: "pass",
        summary: {
          errorCount: 0,
          imageCount: 0,
          imagesMissingAlt: 0,
          infoCount: 0,
          linkCount: 1,
          warningCount: 0,
        },
      });
    }

    if (/\/campaigns\/cmp_[a-z0-9]+\/preview$/u.test(p)) {
      return json(route, {
        html: fixtures.campaign.html,
        preheader: fixtures.campaign.preheader,
        subject: fixtures.campaign.subject,
        text: "Spring single-origin coffee bags are roasting this week.",
      });
    }

    if (/\/campaigns\/cmp_[a-z0-9]+$/u.test(p)) {
      if (p.endsWith("/cmp_01h455vb4pex5vsknk084sn02r")) {
        return json(route, {
          ...fixtures.campaign,
          id: "cmp_01h455vb4pex5vsknk084sn02r",
          recipients: { failed: 0, sent: 0, total: 0 },
          sendingStartedAt: null,
          sentAt: null,
          status: "draft",
        });
      }

      return json(route, fixtures.campaign);
    }

    if (p.endsWith("/templates")) {
      return json(route, fixtures.templates);
    }

    if (/\/templates\/tpl_[a-z0-9]+\/clone$/u.test(p)) {
      const body = route.request().postDataJSON?.() ?? {};

      return json(
        route,
        {
          summary: {
            matched: [
              {
                detail: "Locked brand regions stayed intact.",
                kind: "locked_region",
                label: "2 locked brand regions",
                status: "preserved",
              },
            ],
            unresolved: [],
          },
          targetOrganizationId: body.targetOrganizationId ?? SECOND_ORG_ID,
          template: {
            ...fixtures.template,
            id: "tpl_01h455vb4pex5vsknk084sn02z",
            publishedVersionId: null,
            publishedVersionNumber: null,
          },
        },
        201
      );
    }

    if (/\/segments\/seg_[a-z0-9]+\/clone$/u.test(p)) {
      const body = route.request().postDataJSON?.() ?? {};

      return json(
        route,
        {
          segment: {
            ...fixtures.segments[0],
            id: "seg_01h455vb4pex5vsknk084sn02z",
          },
          summary: {
            matched: [
              {
                detail: "Matched list “Weekly Dispatch” in destination.",
                kind: "list",
                label: "List “Weekly Dispatch”",
                status: "remapped",
              },
            ],
            unresolved: [],
          },
          targetOrganizationId: body.targetOrganizationId ?? SECOND_ORG_ID,
        },
        201
      );
    }

    if (/\/automations\/aut_[a-z0-9]+\/clone$/u.test(p)) {
      const body = route.request().postDataJSON?.() ?? {};

      return json(
        route,
        {
          automation: {
            ...fixtures.automation,
            id: "aut_01h455vb4pex5vsknk084sn02z",
            publishedVersion: null,
            publishedVersionId: null,
            status: "draft",
          },
          summary: {
            matched: [
              {
                detail: "Matched tag “Welcome completed” in destination.",
                kind: "tag",
                label: "Tag “Welcome completed”",
                status: "remapped",
              },
            ],
            unresolved: [
              {
                actionLabel: "Needs provider",
                detail:
                  "Choose a provider connection in the destination organization.",
                kind: "provider",
                label: "Provider connection",
              },
            ],
          },
          targetOrganizationId: body.targetOrganizationId ?? SECOND_ORG_ID,
        },
        201
      );
    }

    if (/\/templates\/tpl_[a-z0-9]+\/versions$/u.test(p)) {
      return json(route, fixtures.templateVersions);
    }

    if (p.endsWith("/templates/tpl_01h455vb4pex5vsknk084sn02r")) {
      return json(route, {
        ...fixtures.template,
        document: {
          kind: "blocks",
          rows: [
            {
              columns: [
                {
                  blocks: [
                    {
                      id: "blk_hdr_1",
                      props: {
                        content: {
                          content: [
                            {
                              content: [
                                { text: "Fernhill Coffee Roasters", type: "text" },
                              ],
                              type: "paragraph",
                            },
                          ],
                          type: "doc",
                        },
                      },
                      type: "text",
                    },
                  ],
                  id: "col_hdr_1",
                  props: {},
                  width: 100,
                },
              ],
              id: "row_hdr_1",
              props: {
                lock: { content: true, design: true },
              },
            },
            {
              columns: [
                {
                  blocks: [
                    {
                      id: "blk_body_1",
                      props: {
                        content: {
                          content: [
                            {
                              content: [
                                {
                                  text: "Click below to reset your password safely.",
                                  type: "text",
                                },
                              ],
                              type: "paragraph",
                            },
                          ],
                          type: "doc",
                        },
                      },
                      type: "text",
                    },
                  ],
                  id: "col_body_1",
                  props: {},
                  width: 100,
                },
              ],
              id: "row_body_1",
              props: {},
            },
            {
              columns: [
                {
                  blocks: [
                    {
                      id: "blk_ftr_1",
                      props: {
                        content: {
                          content: [
                            {
                              content: [
                                {
                                  text: "412 Cedar Lane, Portland, OR 97205",
                                  type: "text",
                                },
                              ],
                              type: "paragraph",
                            },
                          ],
                          type: "doc",
                        },
                      },
                      type: "text",
                    },
                  ],
                  id: "col_ftr_1",
                  props: {},
                  width: 100,
                },
              ],
              id: "row_ftr_1",
              props: {
                lock: { content: true, design: true },
              },
            },
          ],
          settings: {
            backgroundColor: "#FAF8F5",
            fontFamily: "system-sans",
            width: 600,
          },
          version: 7,
        },
        format: "visual",
        hasUnpublishedChanges: false,
        id: "tpl_01h455vb4pex5vsknk084sn02r",
        name: "Password reset",
        publishedVersionNumber: 1,
        revision: 2,
        subject: "Reset your password",
      });
    }

    if (/\/templates\/tpl_[a-z0-9]+$/u.test(p)) {
      return json(route, fixtures.template);
    }

    if (p.endsWith("/transactional")) {
      return json(route, fixtures.transactional);
    }

    const transactionalMatch = /\/transactional\/(trx_[a-z0-9]+)$/u.exec(p);

    if (transactionalMatch) {
      const found = fixtures.transactional.messages.find(
        (item) => item.id === transactionalMatch[1]
      );

      if (found) {
        return json(route, found);
      }

      return json(route, { _tag: "TransactionalMessageNotFound" }, 404);
    }

    if (p.endsWith("/contact-imports")) {
      return json(route, fixtures.contactImports);
    }

    if (p.endsWith("/security-events")) {
      return json(route, fixtures.securityEvents);
    }

    if (p.endsWith("/security-policy")) {
      return json(route, {
        enrolledMemberCount: 2,
        requireTwoFactor: false,
        totalMemberCount: 2,
      });
    }

    if (p.endsWith("/consent-manager/secret")) {
      return json(route, {
        configured: true,
        prefix: "cmsec_8f2a9c41",
      });
    }

    if (p.endsWith("/lists")) {
      return json(route, fixtures.lists);
    }

    const listSignupFormMatch = /\/lists\/(lst_[a-z0-9]+)\/signup-form$/u.exec(
      p
    );

    if (listSignupFormMatch) {
      return json(route, {
        ...fixtures.signupForm,
        listId: listSignupFormMatch[1],
      });
    }

    const listDetailMatch = /\/lists\/(lst_[a-z0-9]+)$/u.exec(p);

    if (listDetailMatch) {
      const requestedList =
        fixtures.lists.find((item) => item.id === listDetailMatch[1]) ??
        fixtures.lists[0];

      return json(route, requestedList);
    }

    if (p.endsWith("/tags")) {
      return json(route, fixtures.tags);
    }

    if (p.endsWith("/contact-fields")) {
      return json(route, fixtures.contactFields);
    }

    if (p.endsWith("/provider-connections")) {
      return json(route, fixtures.providerConnections);
    }

    const providerConnectionMatch =
      /\/provider-connections\/(pcn_[a-z0-9]+)$/u.exec(p);

    if (providerConnectionMatch) {
      const found =
        fixtures.providerConnections.find(
          (item) => item.id === providerConnectionMatch[1]
        ) ?? fixtures.providerConnections[0];

      return json(route, found);
    }

    if (
      p.endsWith("/ses-notifications-url") ||
      p.endsWith("/smtp-notifications-url") ||
      p.endsWith("/mailgun-notifications-url") ||
      p.endsWith("/postmark-notifications-url") ||
      p.endsWith("/sendgrid-notifications-url")
    ) {
      return json(route, {
        url: "https://mailquilt.example/api/webhooks/ses?token=fixture-signed-token",
      });
    }

    if (p.endsWith("/ses-bounce-preflight") && method === "POST") {
      const sesConn = fixtures.providerConnections.find(
        (conn) => conn.provider === "ses"
      );

      if (sesConn) {
        return json(route, {
          connection: {
            ...sesConn,
            ses: {
              ...sesConn.ses,
              bouncePreflight: {
                confirmedAt: null,
                startedAt: DEFAULT_FIXTURE_NOW,
                status: "pending",
              },
            },
          },
          messageId: "ses-preflight-fixture-1",
        });
      }
    }

    if (p.endsWith("/tracking-domain/domain-connect")) {
      return json(route, {
        available: fixtures.instance.domainConnectEnabled === true,
        providerName:
          fixtures.instance.domainConnectEnabled === true ? "Cloudflare" : null,
      });
    }

    if (/\/sending-domains\/sdm_[a-z0-9]+\/domain-connect$/u.test(p)) {
      return json(route, {
        available: fixtures.instance.domainConnectEnabled === true,
        providerName:
          fixtures.instance.domainConnectEnabled === true ? "Cloudflare" : null,
      });
    }

    if (p.endsWith("/sending-domains")) {
      return json(route, fixtures.sendingDomains);
    }

    if (p.endsWith("/automations")) {
      return json(route, fixtures.automations);
    }

    const automationStepCountsMatch = /\/automations\/(aut_[a-z0-9]+)\/step-counts$/u.exec(
      p
    );

    if (automationStepCountsMatch) {
      return json(route, fixtures.automationStepCounts);
    }

    if (p.endsWith("/events/names")) {
      return json(route, [
        { count: 148, name: "checkout_started" },
        { count: 94, name: "order_placed" },
        { count: 27, name: "plan_upgraded" },
      ]);
    }

    const automationRunStepsMatch =
      /\/automations\/(aut_[a-z0-9]+)\/runs\/(aur_[a-z0-9]+)\/steps$/u.exec(p);

    if (automationRunStepsMatch) {
      return json(route, [
        {
          detail: "Sent email to marta.lindqvist@example.com.",
          executedAt: fixtures.automation.updatedAt,
          id: "ars_01h455vb4pex5vsknk084sn02q",
          stepId: "step_welcome_email",
          status: "completed",
        },
        {
          detail: "Goal met: event order_placed occurred.",
          executedAt: fixtures.automation.updatedAt,
          id: "ars_01h455vb4pex5vsknk084sn02r",
          stepId: "step_wait_click",
          status: "skipped",
        },
      ]);
    }

    const automationRunsMatch = /\/automations\/(aut_[a-z0-9]+)\/runs$/u.exec(p);

    if (automationRunsMatch) {
      return json(route, fixtures.automationRuns);
    }

    const automationDetailMatch = /\/automations\/(aut_[a-z0-9]+)$/u.exec(p);

    if (automationDetailMatch) {
      const requestedId = automationDetailMatch[1];

      return json(route, {
        ...fixtures.automation,
        id: requestedId,
        publishedVersion:
          fixtures.automation.publishedVersion === null
            ? null
            : {
                ...fixtures.automation.publishedVersion,
                automationId: requestedId,
              },
      });
    }

    if (p.endsWith("/segments/preview")) {
      return json(route, fixtures.segmentPreview);
    }

    if (p.endsWith("/segments")) {
      return json(route, fixtures.segments);
    }

    const segmentDetailMatch = /\/segments\/(seg_[a-z0-9]+)$/u.exec(p);

    if (segmentDetailMatch) {
      const requestedId = segmentDetailMatch[1];
      const found =
        fixtures.segments.find((item) => item.id === requestedId) ??
        fixtures.segments[0];

      return json(route, found);
    }

    if (p.endsWith("/outbound-webhooks")) {
      if (route.request().method() === "POST") {
        return json(
          route,
          {
            secret: "whsec_aaaa_aaaa_aaaa_1111",
            webhook: fixtures.outboundWebhooks[0],
          },
          201
        );
      }

      return json(route, fixtures.outboundWebhooks);
    }

    if (p.endsWith("/outbound-webhooks/deliveries")) {
      return json(route, fixtures.outboundWebhookDeliveries);
    }

    if (p.endsWith("/operations/incoming-webhooks")) {
      return json(route, fixtures.providerWebhookDeliveries);
    }

    if (p.endsWith("/incoming-webhooks")) {
      return json(route, fixtures.incomingWebhooks);
    }

    const incomingWebhookSamplesMatch =
      /\/incoming-webhooks\/(whk_[a-z0-9]+)\/samples$/u.exec(p);

    if (incomingWebhookSamplesMatch) {
      return json(route, fixtures.incomingWebhookSamples);
    }

    const incomingWebhookDeliveriesMatch =
      /\/incoming-webhooks\/(whk_[a-z0-9]+)\/deliveries$/u.exec(p);

    if (incomingWebhookDeliveriesMatch) {
      return json(route, fixtures.incomingWebhookDeliveries);
    }

    const incomingWebhookDetailMatch =
      /\/incoming-webhooks\/(whk_[a-z0-9]+)$/u.exec(p);

    if (incomingWebhookDetailMatch) {
      const requestedId = incomingWebhookDetailMatch[1];
      const found =
        fixtures.incomingWebhooks.find((item) => item.id === requestedId) ??
        fixtures.incomingWebhooks[0];

      return json(route, found);
    }

    if (p.endsWith("/operations/failed-jobs")) {
      return json(route, fixtures.failedJobs);
    }

    if (p === "/api/oauth/authorize/preview") {
      return json(route, fixtures.mcpAuthorizePreview);
    }

    if (p.endsWith("/integrations/ai-writing")) {
      const requestMethod = route.request().method();

      if (requestMethod === "DELETE") {
        return route.fulfill({ status: 204 });
      }

      if (requestMethod === "PUT") {
        const body = route.request().postDataJSON?.() ?? {};

        if (fixtures.aiWritingSaveError) {
          return json(route, fixtures.aiWritingSaveError.body, fixtures.aiWritingSaveError.status ?? 400);
        }

        return json(route, {
          baseUrl: body.baseUrl ?? null,
          configured: true,
          enabled: body.enabled ?? true,
          keyHint: "sk-or-••••4k9a",
          lastVerifiedAt: "2026-12-28T10:00:00.000Z",
          model: body.model ?? "anthropic/claude-sonnet-4",
          provider: body.provider ?? "openrouter",
        });
      }

      return json(route, fixtures.aiWriting);
    }

    if (p.endsWith("/integrations/ai-writing/test")) {
      return json(route, {
        model: fixtures.aiWriting?.model ?? "anthropic/claude-sonnet-4",
        ok: true,
        verifiedAt: "2026-12-28T10:00:00.000Z",
      });
    }

    if (p.endsWith("/ai/complete")) {
      return json(route, {
        model: fixtures.aiWriting?.model ?? "anthropic/claude-sonnet-4",
        text: '{"suggested":"Crisp updated email copy."}',
        usage: { inputTokens: 120, outputTokens: 28 },
      });
    }

    if (p.endsWith("/mcp/approvals")) {
      return json(route, fixtures.mcpApprovals);
    }

    if (p.endsWith("/mcp/grants")) {
      return json(route, fixtures.mcpGrants);
    }

    if (
      p.endsWith("/members") ||
      p.endsWith("/invitations") ||
      p.endsWith("/api-keys") ||
      p.endsWith("/events") ||
      p.endsWith("/events/names") ||
      p.endsWith("/images") ||
      p.endsWith("/integrations")
    ) {
      return json(route, []);
    }

    return json(route, {});
  };
};

const formatAuditLine = (audit) => {
  const parts = [];

  if (audit.overflowPx > 0) parts.push(`overflow=${audit.overflowPx}px`);
  if ((audit.overlayOverflows?.length ?? 0) > 0)
    parts.push(`overlay-overflow=${audit.overlayOverflows.length}`);
  if (audit.contrastIssues.length > 0) parts.push(`contrast=${audit.contrastIssues.length}`);
  if (audit.smallInputs.length > 0) parts.push(`inputs<16px=${audit.smallInputs.length}`);
  if ((audit.smallTouchButtons?.length ?? 0) > 0)
    parts.push(`touch-btn<14px=${audit.smallTouchButtons.length}`);
  if ((audit.tableHeaderIssues?.length ?? 0) > 0)
    parts.push(`table-hdr=${audit.tableHeaderIssues.length}`);
  if ((audit.rowWidthGaps?.length ?? 0) > 0)
    parts.push(`row-gap=${audit.rowWidthGaps.length}`);
  if (audit.heightMismatches.length > 0) parts.push(`height=${audit.heightMismatches.length}`);
  if ((audit.iconRowMisalignments?.length ?? 0) > 0)
    parts.push(`icon-row=${audit.iconRowMisalignments.length}`);
  if (audit.dualBorders.length > 0) parts.push(`dual-border=${audit.dualBorders.length}`);
  if (audit.pillBadges.length > 0) parts.push(`pills=${audit.pillBadges.length}`);
  if (audit.slopSignals.length > 0) parts.push(`slop=${audit.slopSignals.length}`);

  return parts.length === 0 ? "CLEAN" : parts.join(", ");
};

const verifyTargetsInViewport = async (page, expectVisible) => {
  const targets = Array.isArray(expectVisible)
    ? expectVisible
    : String(expectVisible)
        .split(",")
        .map((item) => item.trim())
        .filter(Boolean);

  if (targets.length === 0) {
    return undefined;
  }

  for (const target of targets) {
    const locator = target.startsWith("text=")
      ? page.getByText(target.slice(5))
      : page.locator(target);
    const count = await locator.count();
    let matchedInFrame = false;

    for (let index = 0; index < count; index += 1) {
      const box = await locator.nth(index).boundingBox();

      if (!box || box.width <= 0 || box.height <= 0) {
        continue;
      }

      const vp = page.viewportSize();

      if (
        vp &&
        box.y + box.height > 0 &&
        box.y < vp.height &&
        box.x + box.width > 0 &&
        box.x < vp.width
      ) {
        matchedInFrame = true;
        break;
      }
    }

    if (!matchedInFrame) {
      return false;
    }
  }

  return true;
};

const runInteractiveProbes = async (page) => {
  const issues = [];
  const canvases = page.locator("canvas");
  const canvasCount = await canvases.count();

  for (let index = 0; index < canvasCount; index += 1) {
    const canvas = canvases.nth(index);
    const box = await canvas.boundingBox();

    if (!box || box.width < 80 || box.height < 60) {
      continue;
    }

    const measureOpaquePixels = () =>
      canvas.evaluate((el) => {
        const ctx = el.getContext("2d");

        if (!ctx) {
          return -1;
        }

        const { data } = ctx.getImageData(0, 0, el.width, el.height);
        let nonZero = 0;

        for (let i = 3; i < data.length; i += 16) {
          if (data[i] > 20) {
            nonZero += 1;
          }
        }

        return nonZero;
      });

    const baseline = await measureOpaquePixels();

    if (baseline <= 0) {
      continue;
    }

    let minHoverPixels = baseline;

    for (const ratio of [0.25, 0.4, 0.55, 0.7, 0.85]) {
      await page.mouse.move(box.x + box.width * ratio, box.y + box.height * 0.6);
      await page.waitForTimeout(80);
      const duringHover = await measureOpaquePixels();

      if (duringHover >= 0 && duringHover < minHoverPixels) {
        minHoverPixels = duringHover;
      }
    }

    await page.mouse.move(0, 0);
    await page.waitForTimeout(50);

    if (minHoverPixels < baseline * 0.6) {
      issues.push({
        detail: `Canvas #${index + 1} dropped opaque pixels on hover (${baseline} -> ${minHoverPixels}); check ZRender/oklch color normalization.`,
        kind: "chart-hover-vanish",
      });
    }
  }

  return issues;
};

export const captureBuiltDashboard = async ({
  outDir,
  routes,
  viewports,
  themes,
  hosted = true,
  signedOut = false,
  fixturesPath,
  expectVisible,
  interact = false,
  buildStudio = false,
  title = "Mailquilt Built Dashboard Review Studio",
  distDir = DIST_CLIENT_DIR,
}) => {
  if (!fs.existsSync(path.join(distDir, "index.html"))) {
    throw new Error(
      `Built dashboard not found at ${distDir}. Run \`bun --filter dashboard build\` first.`
    );
  }

  let playwright;

  try {
    playwright = require(path.join(REPO_ROOT, "e2e/node_modules/@playwright/test"));
  } catch {
    playwright = require("@playwright/test");
  }

  let customHandler = null;

  if (fixturesPath) {
    const mod = await import(pathToFileURL(path.resolve(fixturesPath)).href);
    customHandler = mod.handleRoute ?? mod.default ?? null;
  }

  const resolvedOut = path.resolve(outDir);
  const shotDir = path.join(resolvedOut, "screenshots");

  fs.mkdirSync(shotDir, { recursive: true });

  const staticServer = await startStaticServer(distDir);
  const browser = await playwright.chromium.launch();
  const defaultHandler = createDefaultApiHandler({ hosted, signedOut });
  const screens = [];
  let totalIssues = 0;

  try {
    for (const routePath of routes) {
      const screenId = routeToId(routePath);
      const captures = [];

      for (const theme of themes) {
        for (const vp of viewports) {
          const isMobile = Math.min(vp.width, vp.height) < 700;
          const context = await browser.newContext({
            colorScheme: theme,
            hasTouch: isMobile,
            isMobile,
            viewport: { height: vp.height, width: vp.width },
          });
          const page = await context.newPage();
          const pageErrors = [];

          page.on("pageerror", (err) => pageErrors.push(err.message));

          await page.route("**/*", async (route) => {
            const reqUrl = new URL(route.request().url());

            if (reqUrl.pathname === "/health" || reqUrl.pathname.startsWith("/api/")) {
              if (customHandler) {
                const handled = await customHandler(route, reqUrl, defaultHandler);

                if (handled !== false) {
                  return;
                }
              }

              await defaultHandler(route, reqUrl);

              return;
            }

            await route.continue();
          });

          await page.addInitScript((selectedTheme) => {
            try {
              localStorage.setItem("mailquilt-theme", selectedTheme);
            } catch {
              // ignore storage errors
            }
          }, theme);

          await page.goto(`${staticServer.baseUrl}${routePath}`, {
            waitUntil: "networkidle",
          });
          await page.evaluate(async () => {
            await document.fonts.ready;
            await new Promise((resolve) =>
              requestAnimationFrame(() => requestAnimationFrame(resolve))
            );
          });
          await page.waitForTimeout(250);

          const audit = await page.evaluate(auditDomInPage);
          const verifiedInFrame =
            expectVisible === undefined
              ? undefined
              : await verifyTargetsInViewport(page, expectVisible);
          const interactionIssues = interact
            ? await runInteractiveProbes(page)
            : [];
          const relFile = `screenshots/${screenId}__default__${vp.key}__${theme}.png`;

          await page.screenshot({
            fullPage: false,
            path: path.join(resolvedOut, relFile),
          });

          const issueCount =
            (audit.overflowPx > 0 ? 1 : 0) +
            (audit.overlayOverflows?.length ?? 0) +
            audit.contrastIssues.length +
            audit.smallInputs.length +
            (audit.smallTouchButtons?.length ?? 0) +
            (audit.tableHeaderIssues?.length ?? 0) +
            (audit.rowWidthGaps?.length ?? 0) +
            audit.heightMismatches.length +
            (audit.iconRowMisalignments?.length ?? 0) +
            audit.dualBorders.length +
            audit.pillBadges.length +
            audit.slopSignals.length +
            (verifiedInFrame === false ? 1 : 0) +
            interactionIssues.length +
            pageErrors.length;

          totalIssues += issueCount;

          captures.push({
            audit,
            engine: "chromium",
            file: relFile,
            interactionIssues,
            pageErrors,
            state: "default",
            stateLabel: "Default",
            theme,
            ...(verifiedInFrame === undefined ? {} : { verifiedInFrame }),
            viewport: vp.key,
            viewportLabel: vp.label,
          });

          const extra = [];

          if (verifiedInFrame === false) extra.push("not-in-frame=1");
          if (interactionIssues.length > 0)
            extra.push(`interact=${interactionIssues.length}`);
          if (pageErrors.length > 0) extra.push(`pageErrors=${pageErrors.length}`);

          const errSuffix = extra.length > 0 ? `  ${extra.join(" ")}` : "";

          console.log(
            `${relFile}  ${formatAuditLine(audit)}${errSuffix}`
          );

          await context.close();
        }
      }

      screens.push({
        captures,
        group: signedOut ? "Signed-out" : "Built Dashboard",
        id: screenId,
        route: routePath,
        title: screenId.replaceAll("-", " ").replace(/^\w/u, (c) => c.toUpperCase()),
      });
    }
  } finally {
    await browser.close();
    await staticServer.close();
  }

  const manifest = {
    baseUrl: staticServer.baseUrl,
    clsResults: [],
    focusResults: [],
    generatedAt: new Date().toISOString(),
    screens,
    webkitResults: [],
    zoom200Results: [],
  };

  const manifestFile = path.join(resolvedOut, "manifest.json");

  fs.writeFileSync(manifestFile, JSON.stringify(manifest, null, 2));
  console.log(`Wrote ${manifestFile}`);

  if (buildStudio) {
    buildReviewStudio({
      assetDir: resolvedOut,
      manifest,
      outFile: path.join(resolvedOut, "index.html"),
      title,
    });
  }

  return { manifest, manifestFile, totalIssues };
};

const runCli = async () => {
  const args = parseCliArgs(process.argv.slice(2));

  if (!args.out) {
    console.error(
      "Usage: node capture-built.mjs --out <dir> [--routes /,/providers/new,/templates] [--widths 390,1440] [--themes light,dark] [--mode hosted|selfhosted] [--signed-out] [--fixtures <routes.mjs>] [--expect-visible <selector-or-text>] [--interact] [--studio] [--title <title>] [--fail-on-issues]"
    );
    process.exit(1);
  }

  const routes = (args.routes ?? "/")
    .split(",")
    .map((r) => r.trim())
    .filter(Boolean);
  const viewports = (args.widths ?? "390,1440")
    .split(",")
    .map((v) => parseViewport(v.trim()));
  const themes = (args.themes ?? "light,dark")
    .split(",")
    .map((t) => t.trim())
    .filter(Boolean);

  const { totalIssues } = await captureBuiltDashboard({
    buildStudio: args.studio === "true" || args.studio === "1",
    expectVisible: args["expect-visible"],
    fixturesPath: args.fixtures,
    hosted: (args.mode ?? "hosted") !== "selfhosted",
    interact: args.interact === "true" || args.interact === "1",
    outDir: args.out,
    routes,
    signedOut: args["signed-out"] === "true" || args["signed-out"] === "1",
    themes,
    title: args.title ?? "Mailquilt Built Dashboard Review Studio",
    viewports,
  });

  if ((args["fail-on-issues"] === "true" || args["fail-on-issues"] === "1") && totalIssues > 0) {
    console.error(`Audit found ${totalIssues} issue(s).`);
    process.exit(1);
  }
};

if (
  process.argv[1] &&
  fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url))
) {
  await runCli();
}
