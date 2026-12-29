import {
  CampaignNotDraft,
  CampaignNotFound,
  isFeedbackCapableConnection,
  ListNotFound,
  ProviderConnectionIdSchema,
  ProviderConnectionNotFound,
  ProviderConnectionSchema,
  RateLimited,
  SegmentNotFound,
  TrackingDomainRequired,
} from "@repo/domain";
import type { CampaignReport, OrganizationBilling } from "@repo/domain";
import { DateTime, Schema } from "effect";
import { describe, expect, it } from "vitest";

import {
  buildBillingAccount,
  buildBillingUsage,
} from "../billing/test-billing.ts";
import { isSesSandboxConnection } from "../providers/ses-sandbox.ts";
import { saveFailureMessage } from "./campaign-form-pages.tsx";
import { resolveTrialCap } from "./campaign-preflight.tsx";
import {
  bounceDenominatorOf,
  proportionalBarSharesOf,
  untrackedFeedbackNoticeOf,
} from "./campaign-report.tsx";

const decodeConnection = Schema.decodeUnknownSync(ProviderConnectionSchema);
const CREATED_AT = DateTime.makeUnsafe("2026-11-01T09:00:00.000Z");

const baseReport = (overrides: Partial<CampaignReport> = {}) =>
  ({
    abTest: null,
    botClicks: 0,
    bounced: 0,
    clicked: 0,
    complained: 0,
    delivered: 100,
    failed: 0,
    feedbackTracked: true,
    hardBounced: 0,
    humanClicked: 0,
    ispBreakdown: [],
    links: [],
    opened: 0,
    opensInflatedByPrivacyProtection: true,
    reviewClicks: 0,
    sent: 100,
    softBounced: 0,
    unsubscribed: 0,
    ...overrides,
  }) satisfies CampaignReport;

interface SmtpOverrides {
  readonly bounceMailbox?: {
    readonly consecutiveFailures: number;
    readonly createdAt: DateTime.Utc;
    readonly folder: string;
    readonly host: string;
    readonly lastError: string | null;
    readonly lastPolledAt: DateTime.Utc | null;
    readonly nextPollAt: DateTime.Utc | null;
    readonly port: number;
    readonly returnPath: string | null;
    readonly security: "starttls" | "tls";
    readonly updatedAt: DateTime.Utc;
    readonly useVerp: boolean;
  } | null;
  readonly webhookConfigured?: boolean;
}

interface SesOverrides {
  readonly productionAccessEnabled?: boolean | null;
}

const smtpConnection = (overrides: SmtpOverrides = {}) =>
  decodeConnection({
    bounceMailbox: null,
    createdAt: CREATED_AT,
    defaultForCampaigns: false,
    defaultForTransactional: false,
    emailsPerMinute: null,
    from: { email: "news@acme.example", name: "Acme" },
    id: ProviderConnectionIdSchema.make("pcn_01h455vb4pex5vsknk084sn02q"),
    name: "Postmark SMTP",
    provider: "smtp",
    signsIn: true,
    smtp: { host: "smtp.postmarkapp.com", port: 587, security: "starttls" },
    webhookConfigured: false,
    ...overrides,
  });

const sesConnection = (overrides: SesOverrides = {}) =>
  decodeConnection({
    createdAt: CREATED_AT,
    defaultForCampaigns: false,
    defaultForTransactional: false,
    emailsPerMinute: 600,
    from: { email: "news@acme.example", name: "Acme" },
    id: ProviderConnectionIdSchema.make("pcn_01h455vb4pex5vsknk084sn02r"),
    name: "Amazon SES",
    provider: "ses",
    ses: {
      authMode: "access-key",
      bouncePreflight: null,
      configurationSetName: null,
      enforcementStatus: null,
      healthCheckedAt: null,
      productionAccessEnabled: false,
      region: "us-east-1",
      roleArn: null,
      sendingEnabled: null,
      snsConfirmedAt: null,
      ...overrides,
    },
  });

const mailgunConnection = (webhookConfigured: boolean) =>
  decodeConnection({
    createdAt: CREATED_AT,
    defaultForCampaigns: false,
    defaultForTransactional: false,
    emailsPerMinute: null,
    from: { email: "news@acme.example", name: "Acme" },
    id: ProviderConnectionIdSchema.make("pcn_01h455vb4pex5vsknk084sn02s"),
    mailgun: { domain: "mg.acme.example", region: "us", webhookConfigured },
    name: "Mailgun",
    provider: "mailgun",
  });

describe(bounceDenominatorOf, () => {
  it("computes sent + syncBounced and falls back when report is undefined", () => {
    expect(bounceDenominatorOf(undefined, 42)).toBe(42);
    expect(
      bounceDenominatorOf(
        baseReport({ bounced: 5, delivered: 95, sent: 100 }),
        100
      )
    ).toBe(100);
    expect(
      bounceDenominatorOf(
        baseReport({ bounced: 8, delivered: 100, failed: 8, sent: 100 }),
        100
      )
    ).toBe(108);
    expect(
      bounceDenominatorOf(
        baseReport({ bounced: 10, delivered: 96, failed: 6, sent: 100 }),
        100
      )
    ).toBe(106);
    expect(
      bounceDenominatorOf(
        baseReport({ bounced: 4, delivered: 0, failed: 4, sent: 0 }),
        0
      )
    ).toBe(4);
  });
});

describe(proportionalBarSharesOf, () => {
  it("computes empty, untracked, and tracked proportional bar shares without NaN", () => {
    expect(
      proportionalBarSharesOf(baseReport({ delivered: 0, failed: 0, sent: 0 }))
    ).toStrictEqual({ kind: "empty" });

    expect(
      proportionalBarSharesOf(
        baseReport({
          delivered: 0,
          failed: 20,
          feedbackTracked: false,
          sent: 80,
        })
      )
    ).toStrictEqual({
      failedPct: 20,
      kind: "untracked",
      sentPct: 80,
    });

    expect(
      proportionalBarSharesOf(
        baseReport({
          bounced: 10,
          delivered: 70,
          failed: 20,
          feedbackTracked: true,
          sent: 80,
        })
      )
    ).toStrictEqual({
      asyncBounced: 10,
      bouncedPct: 10,
      deliveredPct: 70,
      failedPct: 20,
      kind: "tracked",
    });

    expect(
      proportionalBarSharesOf(
        baseReport({ delivered: 0, failed: 5, feedbackTracked: true, sent: 0 })
      )
    ).toStrictEqual({
      asyncBounced: 0,
      bouncedPct: 0,
      deliveredPct: 0,
      failedPct: 100,
      kind: "tracked",
    });
  });
});

describe(untrackedFeedbackNoticeOf, () => {
  it("adapts copy and setup link by provider type, role, deleted connection, and current tracking status", () => {
    const smtpPlain = smtpConnection();
    const smtpTracked = smtpConnection({ webhookConfigured: true });
    const apiUntracked = mailgunConnection(false);
    const apiTracked = mailgunConnection(true);

    const smtpAdmin = untrackedFeedbackNoticeOf({
      canManage: true,
      connection: smtpPlain,
    });

    const smtpMember = untrackedFeedbackNoticeOf({
      canManage: false,
      connection: smtpPlain,
    });

    const deleted = untrackedFeedbackNoticeOf({
      canManage: true,
      connection: undefined,
    });

    const apiAdmin = untrackedFeedbackNoticeOf({
      canManage: true,
      connection: apiUntracked,
    });

    const apiMember = untrackedFeedbackNoticeOf({
      canManage: false,
      connection: apiUntracked,
    });

    expect({
      apiAdminHref: apiAdmin.setupHref,
      apiAdminMailgun: apiAdmin.body.includes(
        "bounce and complaint webhooks on Mailgun"
      ),
      apiMemberHref: apiMember.setupHref,
      apiMemberMailgun: apiMember.body.includes(
        "bounce and complaint webhooks on Mailgun"
      ),
      apiTrackedBody: untrackedFeedbackNoticeOf({
        canManage: true,
        connection: apiTracked,
      }).body.includes("now has bounce tracking configured"),
      deletedBody: deleted.body.includes("Send-time failures"),
      deletedHref: deleted.setupHref,
      smtpAdminBody:
        smtpAdmin.body.includes("Immediate SMTP rejections") &&
        smtpAdmin.body.includes("bounce mailbox or feedback webhook"),
      smtpAdminHref: smtpAdmin.setupHref,
      smtpMemberBody: smtpMember.body.includes(
        "Ask an organization admin or owner"
      ),
      smtpMemberHref: smtpMember.setupHref,
      smtpTrackedHref: untrackedFeedbackNoticeOf({
        canManage: true,
        connection: smtpTracked,
      }).setupHref,
    }).toStrictEqual({
      apiAdminHref: `/providers/${apiUntracked.id}/bounces`,
      apiAdminMailgun: true,
      apiMemberHref: null,
      apiMemberMailgun: true,
      apiTrackedBody: true,
      deletedBody: true,
      deletedHref: null,
      smtpAdminBody: true,
      smtpAdminHref: `/providers/${smtpPlain.id}/bounces`,
      smtpMemberBody: true,
      smtpMemberHref: null,
      smtpTrackedHref: null,
    });
  });
});

describe(saveFailureMessage, () => {
  it("maps every campaign save API error tag and fallback copy", () => {
    expect({
      fallback: saveFailureMessage(new Error("boom"), "your changes"),
      listNotFound: saveFailureMessage(new ListNotFound({}), "the draft"),
      none: saveFailureMessage(null, "the draft"),
      notDraft: saveFailureMessage(new CampaignNotDraft({}), "your changes"),
      notFound: saveFailureMessage(new CampaignNotFound({}), "your changes"),
      providerNotFound: saveFailureMessage(
        new ProviderConnectionNotFound({}),
        "the draft"
      ),
      rateLimited: saveFailureMessage(
        new RateLimited({ retryAfterSeconds: 30 }),
        "the draft"
      ),
      segmentNotFound: saveFailureMessage(new SegmentNotFound({}), "the draft"),
      trackingDomainRequired: saveFailureMessage(
        new TrackingDomainRequired({}),
        "the draft"
      ),
    }).toStrictEqual({
      fallback:
        "Mailquilt couldn’t save your changes. Check your connection, then try again.",
      listNotFound: expect.stringContaining("list you chose was deleted"),
      none: undefined,
      notDraft: expect.stringContaining("scheduled or has started sending"),
      notFound: expect.stringContaining("was deleted"),
      providerNotFound: expect.stringContaining(
        "provider connection you chose was deleted"
      ),
      rateLimited: expect.stringContaining("30"),
      segmentNotFound: expect.stringContaining("segment you chose was deleted"),
      trackingDomainRequired: expect.stringContaining(
        "verified tracking domain"
      ),
    });
  });
});

describe("SES sandbox, feedback capability, and trial cap helpers", () => {
  it("detects SES sandbox connections only when productionAccessEnabled is explicitly false", () => {
    expect({
      sesNull: isSesSandboxConnection(
        sesConnection({ productionAccessEnabled: null })
      ),
      sesProd: isSesSandboxConnection(
        sesConnection({ productionAccessEnabled: true })
      ),
      sesSandbox: isSesSandboxConnection(
        sesConnection({ productionAccessEnabled: false })
      ),
      smtp: isSesSandboxConnection(smtpConnection()),
      undef: isSesSandboxConnection(undefined),
    }).toStrictEqual({
      sesNull: false,
      sesProd: false,
      sesSandbox: true,
      smtp: false,
      undef: false,
    });
  });

  it("classifies feedback capability across SMTP, SES, and API providers", () => {
    expect({
      mailgunOff: isFeedbackCapableConnection(mailgunConnection(false)),
      mailgunOn: isFeedbackCapableConnection(mailgunConnection(true)),
      ses: isFeedbackCapableConnection(sesConnection()),
      smtpMailbox: isFeedbackCapableConnection(
        smtpConnection({
          bounceMailbox: {
            consecutiveFailures: 0,
            createdAt: CREATED_AT,
            folder: "INBOX",
            host: "imap.example.com",
            lastError: null,
            lastPolledAt: null,
            nextPollAt: null,
            port: 993,
            returnPath: null,
            security: "tls",
            updatedAt: CREATED_AT,
            useVerp: false,
          },
        })
      ),
      smtpPlain: isFeedbackCapableConnection(smtpConnection()),
      smtpWebhook: isFeedbackCapableConnection(
        smtpConnection({ webhookConfigured: true })
      ),
    }).toStrictEqual({
      mailgunOff: false,
      mailgunOn: true,
      ses: true,
      smtpMailbox: true,
      smtpPlain: false,
      smtpWebhook: true,
    });
  });

  it("resolves trial cap only for hosted trialing accounts with usage", () => {
    const baseBilling: OrganizationBilling = {
      billingAccount: buildBillingAccount({ status: "trialing" }),
      billingConfigured: true,
      hosted: true,
      usage: buildBillingUsage({
        monthlyAllowance: 10_000,
        sentCount: 6500,
        softBufferLimit: 11_000,
      }),
    };

    expect({
      activePlan: resolveTrialCap({
        ...baseBilling,
        billingAccount: buildBillingAccount({ status: "active" }),
      }),
      clampedZero: resolveTrialCap({
        ...baseBilling,
        usage: buildBillingUsage({
          combinedAllowance: 10_000,
          combinedSentCount: 12_000,
          combinedSoftBufferLimit: 11_000,
          monthlyAllowance: 10_000,
          sentCount: 12_000,
          softBufferLimit: 11_000,
        }),
      }),
      noUsage: resolveTrialCap({ ...baseBilling, usage: null }),
      remaining: resolveTrialCap(baseBilling),
      selfHosted: resolveTrialCap({ ...baseBilling, hosted: false }),
      undef: resolveTrialCap(undefined),
    }).toStrictEqual({
      activePlan: undefined,
      clampedZero: {
        allowance: 10_000,
        isBillingAccountOwner: true,
        remaining: 0,
        sentCount: 12_000,
      },
      noUsage: undefined,
      remaining: {
        allowance: 10_000,
        isBillingAccountOwner: true,
        remaining: 3500,
        sentCount: 6500,
      },
      selfHosted: undefined,
      undef: undefined,
    });
  });
});
