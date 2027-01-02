import { createEmail } from "@mailquilt/core";
import { AutomationIdSchema, Organization } from "@repo/domain";
import { Schema } from "effect";
import { http, HttpResponse } from "msw";

import { ACME } from "../organizations/test-organizations.tsx";
import { DEFAULT_SUPPRESSION_SYNC } from "../providers/test-providers.ts";

/** Shared decoded Organization fixture for automation dashboard tests. */
export const AUTOMATION_ORGANIZATION =
  Schema.decodeUnknownSync(Organization)(ACME);

/** Shared primary automation ID fixture. */
export const AUT_ID = AutomationIdSchema.make("aut_01h455vb4pex5vsknk084sn02q");

/** Shared list fixture for automation triggers and blueprints. */
export const LIST_ROAST = {
  confirmationEmail: {
    body: "Confirm your subscription.",
    buttonLabel: "Confirm",
    providerConnectionId: null,
    subject: "Confirm",
  },
  createdAt: "2026-11-01T09:00:00.000Z",
  doubleOptIn: false,
  id: "lst_01h455vb4pex5vsknk084sn02q",
  lastImportedAt: null,
  lastSentAt: null,
  name: "Morning Roast Dispatch",
  publicTopicDescription: null,
  publicTopicEnabled: false,
  signupFormUrl: null,
  subscriptions: { pending: 0, subscribed: 120, unsubscribed: 0 },
};

/** Shared tag fixture for automation triggers and steps. */
export const TAG_ENGAGED = {
  contactCount: 12,
  createdAt: "2026-11-01T09:00:00.000Z",
  id: "tag_01h455vb4pex5vsknk084sn02q",
  name: "Engaged",
};

const FIELD_PLAN = {
  createdAt: "2026-11-01T09:00:00.000Z",
  id: "fld_01h455vb4pex5vsknk084sn02q",
  key: "plan",
  name: "Plan",
  type: "text",
};

/** Shared verified sending domain fixture. */
export const DOMAIN_READY = {
  check: {
    checkedAt: "2026-11-10T09:00:00.000Z",
    dkim: [
      {
        name: "mailquilt._domainkey.fernhillcoffee.com",
        problem: null,
        selector: "mailquilt",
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
      record: "v=spf1 ~all",
      status: "pass",
    },
    status: "ready",
  },
  createdAt: "2026-11-01T09:00:00.000Z",
  dkimSelectors: ["mailquilt"],
  domain: "fernhillcoffee.com",
  id: "sdm_01h455vb4pex5vsknk084sn02q",
  returnPath: null,
};

/** Shared SES provider connection fixture. */
export const CONNECTION_SES = {
  createdAt: "2026-11-01T09:00:00.000Z",
  defaultForCampaigns: true,
  defaultForTransactional: false,
  emailsPerMinute: 600,
  from: { email: "hello@fernhillcoffee.com", name: "Fernhill Coffee" },
  id: "pcn_01h455vb4pex5vsknk084sn02q",
  name: "Amazon SES",
  provider: "ses",
  suppressionSync: DEFAULT_SUPPRESSION_SYNC,
  ses: {
    authMode: "access-key",
    bouncePreflight: null,
    configurationSetName: null,
    enforcementStatus: null,
    healthCheckedAt: null,
    productionAccessEnabled: null,
    region: "us-east-1",
    roleArn: null,
    sendingEnabled: null,
    snsConfirmedAt: null,
    tenantName: null,
    tenantStatus: null,
    tenantStatusCause: null,
    tenantStatusOrigin: null,
    tenantStatusUpdatedAt: null,
  },
};

/** Shared HTML template fixture for Copy template tests. */
export const TEMPLATE_WELCOME = {
  createdAt: "2026-11-01T09:00:00.000Z",
  defaultLocale: "en",
  document: null,
  format: "html",
  hasUnpublishedChanges: false,
  html: "<h1>Welcome from template!</h1><p>Fresh beans await.</p>",
  id: "tpl_01h455vb4pex5vsknk084sn02q",
  locales: ["en"],
  localeVariants: [],
  markdown: null,
  mjml: null,
  name: "Welcome minimal",
  publishedVersionId: null,
  publishedVersionNumber: null,
  requiredVariables: [],
  revision: 1,
  subject: "Welcome to Fernhill Coffee",
  text: "Welcome from template!",
  updatedAt: "2026-11-05T09:00:00.000Z",
};

/** Shared active automation fixture with send, wait, branch, add_tag, and exit steps. */
export const ACTIVE_AUTOMATION = {
  createdAt: "2026-11-10T09:00:00.000Z",
  draftDefinition: {
    entryStepId: "send_1",
    steps: [
      {
        document: null,
        fromEmail: "hello@fernhillcoffee.com",
        fromName: "Fernhill Coffee",
        html: "<p>Welcome!</p>",
        id: "send_1",
        kind: "send",
        nextStepId: "wait_1",
        preheader: null,
        providerConnectionId: null,
        replyTo: null,
        subject: "Welcome to Fernhill Coffee",
        text: null,
        trackClicks: true,
        trackOpens: true,
      },
      {
        id: "wait_1",
        kind: "wait",
        nextStepId: "branch_1",
        schedule: { amount: 3, kind: "duration", unit: "days" },
      },
      {
        condition: {
          excludeMachineOpens: true,
          kind: "opened_step",
          stepId: "send_1",
        },
        id: "branch_1",
        kind: "branch",
        noStepId: "exit_1",
        yesStepId: "add_tag_1",
      },
      {
        id: "add_tag_1",
        kind: "add_tag",
        nextStepId: null,
        tagId: TAG_ENGAGED.id,
      },
      {
        id: "exit_1",
        kind: "exit",
      },
    ],
    trigger: {
      kind: "list_joined",
      listId: LIST_ROAST.id,
      reEntry: "once",
    },
  },
  id: AUT_ID,
  name: "New contact welcome",
  providerConnectionId: CONNECTION_SES.id,
  publishedVersion: {
    automationId: AUT_ID,
    createdAt: "2026-11-10T10:00:00.000Z",
    entryStepId: "send_1",
    id: "auv_01h455vb4pex5vsknk084sn02q",
    steps: [
      {
        document: null,
        fromEmail: "hello@fernhillcoffee.com",
        fromName: "Fernhill Coffee",
        html: "<p>Welcome!</p>",
        id: "send_1",
        kind: "send",
        nextStepId: "wait_1",
        preheader: null,
        providerConnectionId: null,
        replyTo: null,
        subject: "Welcome to Fernhill Coffee",
        text: null,
        trackClicks: true,
        trackOpens: true,
      },
      {
        id: "wait_1",
        kind: "wait",
        nextStepId: "branch_1",
        schedule: { amount: 3, kind: "duration", unit: "days" },
      },
      {
        condition: {
          excludeMachineOpens: true,
          kind: "opened_step",
          stepId: "send_1",
        },
        id: "branch_1",
        kind: "branch",
        noStepId: "exit_1",
        yesStepId: "add_tag_1",
      },
      {
        id: "add_tag_1",
        kind: "add_tag",
        nextStepId: null,
        tagId: TAG_ENGAGED.id,
      },
      {
        id: "exit_1",
        kind: "exit",
      },
    ],
    trigger: {
      kind: "list_joined",
      listId: LIST_ROAST.id,
      reEntry: "once",
    },
    versionNumber: 2,
  },
  publishedVersionId: "auv_01h455vb4pex5vsknk084sn02q",
  status: "active",
  updatedAt: "2026-11-10T10:00:00.000Z",
};

/** Clones `ACTIVE_AUTOMATION` with an unpublished draft subject change on `send_1`. */
export const withActiveDraftSubject = (subject: string) => ({
  ...ACTIVE_AUTOMATION,
  draftDefinition: {
    ...ACTIVE_AUTOMATION.draftDefinition,
    steps: ACTIVE_AUTOMATION.draftDefinition.steps.map((step) =>
      step.id === "send_1" ? { ...step, subject } : step
    ),
  },
});

/** Default supporting MSW handlers for automation detail and builder tests. */
export const commonAutomationHandlers = (automationId: string = AUT_ID) => [
  http.get("*/api/instance", () =>
    HttpResponse.json({
      hosted: false,
      imageUploadsEnabled: true,
      magicLinkEnabled: true,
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
  ),
  http.get("*/api/organizations", () => HttpResponse.json([ACME])),
  http.get("*/api/organizations/:organizationId/lists", () =>
    HttpResponse.json([LIST_ROAST])
  ),
  http.get("*/api/organizations/:organizationId/tags", () =>
    HttpResponse.json([TAG_ENGAGED])
  ),
  http.get("*/api/organizations/:organizationId/contact-fields", () =>
    HttpResponse.json([FIELD_PLAN])
  ),
  http.get("*/api/organizations/:organizationId/blocks", () =>
    HttpResponse.json([])
  ),
  http.get("*/api/organizations/:organizationId/integrations/ai-writing", () =>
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
  http.get("*/api/organizations/:organizationId/events/names", () =>
    HttpResponse.json([])
  ),
  http.get("*/api/organizations/:organizationId/provider-connections", () =>
    HttpResponse.json([CONNECTION_SES])
  ),
  http.get("*/api/organizations/:organizationId/sending-domains", () =>
    HttpResponse.json([DOMAIN_READY])
  ),
  http.get("*/api/organizations/:organizationId/templates", () =>
    HttpResponse.json({
      next: null,
      previous: null,
      start: 0,
      templates: [TEMPLATE_WELCOME],
      total: 1,
    })
  ),
  http.get(
    `*/api/organizations/:organizationId/templates/${TEMPLATE_WELCOME.id}`,
    () => HttpResponse.json(TEMPLATE_WELCOME)
  ),
  http.get("*/api/organizations/:organizationId/contacts", () =>
    HttpResponse.json({
      contacts: [],
      next: null,
      previous: null,
      start: 0,
      total: 0,
    })
  ),
  http.get(
    `*/api/organizations/:organizationId/automations/${automationId}/runs`,
    () =>
      HttpResponse.json({
        next: null,
        previous: null,
        runs: [],
        start: 0,
        total: 0,
        versions: [],
      })
  ),
  http.get(
    `*/api/organizations/:organizationId/automations/${automationId}/step-counts`,
    () => HttpResponse.json([])
  ),
];

/** Builds a visual document (~255 KiB doc + ~245 KiB exported HTML) so adding 230 KiB plain text stays under each individual cap (512/256/256) while exceeding 900 KiB combined. */
export const makeNearCombinedCapDocument = () => {
  const base = createEmail({
    settings: { preheader: "z".repeat(240 * 1024) },
  });

  return {
    ...base,
    rows: base.rows.map((row) => ({
      ...row,
      id: `r_${"z".repeat(15 * 1024)}`,
    })),
  };
};
