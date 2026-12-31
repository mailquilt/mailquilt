import type {
  Organization,
  ProviderConnection,
  SendingDomain,
  SendingDomainId,
  SesConnection,
} from "@repo/domain";
import { DateTime } from "effect";

import { domainOf } from "../domains/dns-records.ts";
import type { useConfirmationToast } from "../layout/toast.tsx";
import { sesRegionLabel } from "./ses-regions.ts";

/** Stop polling automatically and show troubleshooting guidance if a bounce-loop probe stays pending longer than 5 minutes. */
export const SES_BOUNCE_PREFLIGHT_TIMEOUT_MS = 5 * 60 * 1000;

/** Returns true when a bounce-loop preflight probe has been pending for at least 5 minutes. */
export const isSesBouncePreflightTimedOut = (
  bouncePreflight: SesConnection["ses"]["bouncePreflight"],
  nowMs = Date.now()
) =>
  bouncePreflight?.status === "pending" &&
  nowMs - DateTime.toEpochMillis(bouncePreflight.startedAt) >=
    SES_BOUNCE_PREFLIGHT_TIMEOUT_MS;

/** Returns true when a connection is an Amazon SES account confirmed to be in Sandbox mode (`productionAccessEnabled === false`). */
export const isSesSandboxConnection = (
  connection: ProviderConnection | undefined
): connection is SesConnection =>
  connection?.provider === "ses" &&
  connection.ses.productionAccessEnabled === false;

type SesHealthSeverity = "danger" | "warn";

/** Returns true when an Amazon SES connection is in `PROBATION`, `SHUTDOWN`, has `sendingEnabled === false`, or its configured tenant is `DISABLED`. */
export const isSesHealthDegraded = (
  connection: ProviderConnection | undefined
): connection is SesConnection =>
  connection?.provider === "ses" &&
  (connection.ses.enforcementStatus === "PROBATION" ||
    connection.ses.enforcementStatus === "SHUTDOWN" ||
    connection.ses.sendingEnabled === false ||
    connection.ses.tenantStatus === "DISABLED");

/** Classifies a degraded SES connection into a short label, severity, and actionable description. */
export const sesHealthSummary = (connection: SesConnection) => {
  const {
    enforcementStatus,
    region,
    sendingEnabled,
    tenantName,
    tenantStatus,
    tenantStatusCause,
    tenantStatusOrigin,
  } = connection.ses;

  if (enforcementStatus === "SHUTDOWN") {
    return {
      description: `AWS shut down sending for this SES account in ${region}. Open the AWS SES Account dashboard to review the enforcement notice and submit a remediation case to AWS Support.`,
      rowLabel: "Account shutdown",
      severity: "danger" as const satisfies SesHealthSeverity,
      title: `${connection.name} is shut down in Amazon SES`,
    };
  }

  if (sendingEnabled === false) {
    return {
      description: `Sending is turned off for this SES account in ${region}. Open the AWS SES Account dashboard to re-enable sending or review any AWS enforcement notice.`,
      rowLabel: "Sending disabled",
      severity: "danger" as const satisfies SesHealthSeverity,
      title: `Sending is disabled on ${connection.name}`,
    };
  }

  if (tenantStatus === "DISABLED") {
    const tenantLabel = tenantName ?? "configured tenant";

    const originPhrase =
      tenantStatusOrigin === "CUSTOMER_MANAGED"
        ? "Sending was paused via customer-managed tenant status"
        : "AWS SES disabled sending for this tenant";

    let causeText = tenantStatusCause?.trim() ?? "";

    while (causeText.endsWith(".")) {
      causeText = causeText.slice(0, -1).trimEnd();
    }

    let causeSentence = "";

    if (causeText !== "") {
      const endsWithPunctuation =
        causeText.endsWith("!") || causeText.endsWith("?");

      causeSentence = ` Reason: ${endsWithPunctuation ? causeText : `${causeText}.`}`;
    }

    return {
      description: `${originPhrase} (${tenantLabel}) in ${region}.${causeSentence} Active campaigns using this connection are paused automatically until the tenant is reinstated in AWS SES.`,
      rowLabel: "Tenant disabled",
      severity: "danger" as const satisfies SesHealthSeverity,
      title: `SES tenant ${tenantLabel} is disabled on ${connection.name}`,
    };
  }

  if (enforcementStatus === "PROBATION") {
    return {
      description: `AWS placed this SES account in ${region} on probation due to elevated bounce or complaint rates. Review recent campaigns, verify bounce routing, and fix the cause before AWS suspends sending.`,
      rowLabel: "On probation",
      severity: "warn" as const satisfies SesHealthSeverity,
      title: `${connection.name} is on Amazon SES probation`,
    };
  }

  return null;
};

/** Returns a short status badge label and quilt tone for a healthy configured SES tenant (`ENABLED` or `REINSTATED`). */
export const sesTenantHealthySummary = (connection: SesConnection) => {
  if (connection.ses.tenantName === null) {
    return null;
  }

  if (connection.ses.tenantStatus === "REINSTATED") {
    return { label: "Tenant reinstated", tone: "ok" as const };
  }

  if (connection.ses.tenantStatus === "ENABLED") {
    return { label: "Tenant enabled", tone: "ok" as const };
  }

  return null;
};

/** Builds the AWS SES account dashboard URL where production access and enforcement notices live, handling GovCloud hosts. */
export const sesAccountConsoleUrl = (region: string) => {
  const host = region.startsWith("us-gov-")
    ? "console.amazonaws-us-gov.com"
    : `${region}.console.aws.amazon.com`;

  return `https://${host}/ses/home?region=${encodeURIComponent(region)}#/account`;
};

/** Typed navigation action for an unready item in the SES Production-Access Readiness Audit. */
export type SesReadinessAction =
  | {
      readonly domain: string;
      readonly kind: "add-domain";
      readonly label: string;
    }
  | {
      readonly domainId: SendingDomainId;
      readonly kind: "view-domain";
      readonly label: string;
    }
  | {
      readonly kind: "settings";
      readonly label: string;
    };

/** Status of one item in the SES Production-Access Readiness Audit. */
export type SesReadinessCheckStatus = "error" | "loading" | "pass" | "warn";

interface SesReadinessCheck {
  readonly action?: SesReadinessAction;
  readonly detail: string;
  readonly id: "domain" | "sns" | "bounce-preflight" | "postal-address";
  readonly label: string;
  readonly passed: boolean;
  readonly status: SesReadinessCheckStatus;
}

const buildDomainReadinessCheck = ({
  domains,
  domainsState,
  fromDomain,
}: {
  readonly domains: readonly SendingDomain[] | undefined;
  readonly domainsState: "error" | "loading" | "ready";
  readonly fromDomain: string;
}) => {
  if (domainsState === "loading") {
    return {
      detail: "Checking your sending domains…",
      id: "domain",
      label: "Sending domain DKIM and DMARC ready",
      passed: false,
      status: "loading",
    } satisfies SesReadinessCheck;
  }

  if (domainsState === "error") {
    return {
      detail:
        "Couldn’t load sending domains. Try again to check DKIM and DMARC.",
      id: "domain",
      label: "Sending domain DKIM and DMARC ready",
      passed: false,
      status: "error",
    } satisfies SesReadinessCheck;
  }

  const matchedDomain = domains?.find(
    (entry) => entry.domain.toLowerCase() === fromDomain
  );

  const domainReady =
    matchedDomain?.check !== null &&
    matchedDomain?.check !== undefined &&
    matchedDomain.check.status !== "blocked";

  if (matchedDomain !== undefined && domainReady) {
    const hasWarning = matchedDomain.check?.status === "warning";

    return {
      detail: hasWarning
        ? `${matchedDomain.domain} passes DKIM and DMARC checks, with a non-blocking DNS warning.`
        : `${matchedDomain.domain} passes DKIM and DMARC checks.`,
      id: "domain",
      label: "Sending domain DKIM and DMARC ready",
      passed: true,
      status: "pass",
    } satisfies SesReadinessCheck;
  }

  if (matchedDomain !== undefined) {
    return {
      action: {
        domainId: matchedDomain.id,
        kind: "view-domain",
        label: "Check DNS records",
      },
      detail: `${matchedDomain.domain} is added, but DKIM or DMARC still needs verification.`,
      id: "domain",
      label: "Sending domain DKIM and DMARC ready",
      passed: false,
      status: "warn",
    } satisfies SesReadinessCheck;
  }

  return {
    action: {
      domain: fromDomain,
      kind: "add-domain",
      label: `Add ${fromDomain}`,
    },
    detail: `Add ${fromDomain} in Domains and verify its DKIM and DMARC records.`,
    id: "domain",
    label: "Sending domain DKIM and DMARC ready",
    passed: false,
    status: "warn",
  } satisfies SesReadinessCheck;
};

/** Evaluates the 4 readiness checks operators should complete before requesting Amazon SES production access. */
export const buildSesReadinessChecks = ({
  connection,
  domains,
  domainsState,
  organization,
  preflightTimedOut = false,
}: {
  readonly connection: SesConnection;
  readonly domains: readonly SendingDomain[] | undefined;
  readonly domainsState?: "error" | "loading" | "ready";
  readonly organization: Organization;
  readonly preflightTimedOut?: boolean;
}) => {
  const fromDomain = domainOf(connection.from.email).toLowerCase();

  let effectiveDomainsState: "error" | "loading" | "ready" = "ready";

  if (domainsState !== undefined) {
    effectiveDomainsState = domainsState;
  } else if (domains === undefined) {
    effectiveDomainsState = "loading";
  }

  const snsReady = connection.ses.snsConfirmedAt !== null;
  const preflightReady = connection.ses.bouncePreflight?.status === "passed";

  const postalAddressReady =
    organization.postalAddress !== null &&
    organization.postalAddress.trim() !== "";

  const domainCheck = buildDomainReadinessCheck({
    domains,
    domainsState: effectiveDomainsState,
    fromDomain,
  });

  let preflightDetail =
    "Run the bounce-loop preflight above to prove SNS bounces reach Mailquilt end to end.";

  if (preflightReady) {
    preflightDetail =
      "A simulator bounce reached Mailquilt through your SNS topic.";
  } else if (preflightTimedOut) {
    preflightDetail =
      "No SNS bounce arrived within 5 minutes. Check your SNS topic policy and bounce feedback routing, then retry above.";
  } else if (connection.ses.bouncePreflight?.status === "pending") {
    preflightDetail =
      "Probe sent to bounce@simulator.amazonses.com. Waiting for the SNS bounce notification.";
  }

  const postalCheck: SesReadinessCheck = postalAddressReady
    ? {
        detail: "Included automatically in every Campaign footer.",
        id: "postal-address",
        label: "Organization postal address configured",
        passed: true,
        status: "pass",
      }
    : {
        action: { kind: "settings", label: "Add postal address" },
        detail: "Required for CAN-SPAM compliance and Campaign footers.",
        id: "postal-address",
        label: "Organization postal address configured",
        passed: false,
        status: "warn",
      };

  const checks: readonly SesReadinessCheck[] = [
    domainCheck,
    {
      detail: snsReady
        ? "Mailquilt confirmed your SNS subscription for bounces and complaints."
        : "Subscribe Mailquilt’s notifications URL to an SNS topic in this region.",
      id: "sns",
      label: "SNS bounce and complaint routing",
      passed: snsReady,
      status: snsReady ? "pass" : "warn",
    },
    {
      detail: preflightDetail,
      id: "bounce-preflight",
      label: "Bounce-loop preflight verified",
      passed: preflightReady,
      status: preflightReady ? "pass" : "warn",
    },
    postalCheck,
  ];

  return checks;
};

/** Formats an honest, 5-part AWS SES production-access request brief tailored to this Organization and connection. */
export const buildSesProductionAccessTemplate = ({
  bouncePreflightVerified = false,
  domain,
  domainReady,
  organizationName,
  postalAddress,
  region,
  snsConfigured,
}: {
  readonly bouncePreflightVerified?: boolean;
  readonly domain: string;
  readonly domainReady?: boolean;
  readonly organizationName: string;
  readonly postalAddress?: string | null;
  readonly region: string;
  readonly snsConfigured: boolean;
}) => {
  let bounceHandling =
    "Mailquilt automatically suppresses hard bounces and spam complaints once Amazon SNS notifications are connected to this provider connection.";

  if (snsConfigured && bouncePreflightVerified) {
    bounceHandling =
      "Amazon SNS bounce and complaint notifications are connected and end-to-end verified against bounce@simulator.amazonses.com. Mailquilt automatically suppresses hard bounces, spam complaints, and repeated soft bounces before future sends.";
  } else if (snsConfigured) {
    bounceHandling =
      "Amazon SNS bounce and complaint notifications are connected to Mailquilt, which automatically suppresses hard bounces, spam complaints, and repeated soft bounces before future sends.";
  }

  const trimmedAddress = postalAddress?.trim() ?? "";

  const addressLine =
    trimmedAddress === ""
      ? `Organization: ${organizationName}`
      : `Organization: ${organizationName} (${trimmedAddress.replaceAll(/\r?\n/gu, ", ")})`;

  let domainLine = `Sending domain: ${domain}`;

  if (domainReady === true) {
    domainLine = `Sending domain: ${domain} (authenticated with DKIM and DMARC)`;
  } else if (domainReady === false) {
    domainLine = `Sending domain: ${domain} (DKIM and DMARC verification pending)`;
  }

  return [
    `1. Mail type & sender details`,
    `Mail type: Transactional and marketing email for ${organizationName}`,
    domainLine,
    `AWS region: ${sesRegionLabel(region)}`,
    "",
    "2. How we collect recipient consent",
    `Recipients opt in directly to ${organizationName} through our signup forms or existing customer relationships. Mailquilt supports double opt-in confirmation, and we never send to purchased, rented, or scraped lists.`,
    "",
    "3. How we handle bounces, complaints, and unsubscribes",
    bounceHandling,
    "Every marketing campaign includes RFC 8058 one-click unsubscribe headers (List-Unsubscribe and List-Unsubscribe-Post) and a visible footer unsubscribe link. Unsubscribe requests take effect immediately.",
    "",
    "4. Sender identity & list hygiene",
    addressLine,
    "Campaigns also support automated bounce/complaint auto-pause guardrails and sample-first sending before full list delivery.",
    "",
    "5. Before you submit in AWS (do not paste this note into the AWS form)",
    "- Pricing default: AWS defaults new SES accounts to SES Essentials ($0.16 per 1,000 emails). Switch to À-la-carte ($0.10 per 1,000 emails) in the SES pricing step if you do not need AWS Virtual Deliverability Manager.",
    "- Review time: AWS Trust & Safety reviews production-access requests in up to 96 hours (often within 24 hours when DNS, SNS, and consent details are complete).",
  ].join("\n");
};

/** Copies the 5-part AWS SES production-access request brief to the clipboard and shows feedback. */
export const copySesRequestTemplate = async ({
  bouncePreflightVerified = false,
  domain,
  domainReady,
  hasPreview = true,
  organizationName,
  postalAddress,
  region,
  snsConfigured,
  toasts,
}: {
  readonly bouncePreflightVerified?: boolean;
  readonly domain: string;
  readonly domainReady?: boolean;
  readonly hasPreview?: boolean;
  readonly organizationName: string;
  readonly postalAddress?: string | null;
  readonly region: string;
  readonly snsConfigured: boolean;
  readonly toasts: ReturnType<typeof useConfirmationToast>;
}) => {
  const text = buildSesProductionAccessTemplate({
    bouncePreflightVerified,
    domain,
    domainReady,
    organizationName,
    postalAddress,
    region,
    snsConfigured,
  });

  // WARNING: a page served over plain http, as a self-hosted install reached by its LAN address can be, has no clipboard, so a copy can fail.
  try {
    await navigator.clipboard.writeText(text);
    toasts.add({
      description:
        "Paste parts 1 to 4 into the AWS SES production access form, and check part 5 for pricing.",
      title: "AWS support brief copied",
    });

    return true;
  } catch {
    toasts.add({
      description: hasPreview
        ? "Your browser blocked clipboard access. Expand Preview 5-part AWS brief to copy it manually."
        : "Your browser blocked clipboard access. Open Providers to view and copy the request brief.",
      title: "Couldn’t reach the clipboard",
    });

    return false;
  }
};
