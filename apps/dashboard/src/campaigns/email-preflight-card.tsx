import { LayerCard } from "@cloudflare/kumo";
import { analyzeEmailPreflight } from "@repo/domain";
import type {
  EmailPreflightIssue,
  Organization,
  PreflightCategory,
  RecipientLocale,
} from "@repo/domain";
import { useMemo, useState } from "react";

import { QuiltStatusBlock, SquareChip } from "../brand/quilt-block.tsx";
import { CaretDownIcon } from "../icons/icons.tsx";
import { formatClipKiB } from "./email-clip-meter.tsx";

export interface EmailPreflightVariant {
  readonly html: string;
  readonly id: string;
  readonly label?: string;
  readonly locale?: RecipientLocale;
  readonly preheader?: string | null;
  readonly subject: string;
}

const CATEGORY_LABELS: Readonly<Record<PreflightCategory, string>> = {
  images: "Images",
  links: "Links",
  liquid: "Liquid",
  readability: "Readability",
  size: "Size",
  spam: "Spam",
};

const statusToneFor = (status: "fail" | "pass" | "warning") => {
  if (status === "fail") {
    return "danger" as const;
  }

  return status === "warning" ? ("slot-warn" as const) : ("ink" as const);
};

const severityToneFor = (severity: EmailPreflightIssue["severity"]) => {
  if (severity === "error") {
    return "danger" as const;
  }

  return severity === "warning" ? ("slot-warn" as const) : ("slot" as const);
};

const statusHeadline = (
  status: "fail" | "pass" | "warning",
  errorCount: number,
  warningCount: number
) => {
  if (status === "fail") {
    return `${errorCount} ${errorCount === 1 ? "issue" : "issues"} to fix before sending`;
  }

  if (status === "warning") {
    return `${warningCount} ${warningCount === 1 ? "warning" : "warnings"} found`;
  }

  return "Content preflight passed";
};

const worstStatus = (statuses: readonly ("fail" | "pass" | "warning")[]) => {
  if (statuses.includes("fail")) {
    return "fail" as const;
  }

  if (statuses.includes("warning")) {
    return "warning" as const;
  }

  return "pass" as const;
};

const variantSummaryLabel = (
  status: "fail" | "pass" | "warning",
  errorCount: number,
  warningCount: number
) => {
  if (status === "fail") {
    return `${errorCount} ${errorCount === 1 ? "issue" : "issues"}`;
  }

  if (status === "warning") {
    return `${warningCount} ${warningCount === 1 ? "warning" : "warnings"}`;
  }

  return "Passed";
};

const summarizePreflightCard = ({
  isMultiVariant,
  maxDeliveredBytes,
  maxImages,
  maxLinks,
  variantCount,
  variantKind,
}: {
  readonly isMultiVariant: boolean;
  readonly maxDeliveredBytes: number;
  readonly maxImages: number;
  readonly maxLinks: number;
  readonly variantCount: number;
  readonly variantKind: "ab" | "locale";
}) => {
  const plural = variantKind === "locale" ? "languages" : "variants";
  const singular = variantKind === "locale" ? "language" : "variant";

  const summaryMeta = isMultiVariant
    ? `${variantCount} ${plural} checked, up to ${formatClipKiB(maxDeliveredBytes)} of 102 KB`
    : `${formatClipKiB(maxDeliveredBytes)} of 102 KB, ${maxLinks} ${maxLinks === 1 ? "link" : "links"}, ${maxImages} ${maxImages === 1 ? "image" : "images"}`;

  const emptyMessage = isMultiVariant
    ? `HTML size, links, image alt attributes, spam heuristics, and Liquid syntax all look healthy across every ${singular}.`
    : "HTML size, links, image alt attributes, spam heuristics, and Liquid syntax all look healthy.";

  return { emptyMessage, summaryMeta };
};

/**
 * Deterministic, live content preflight panel checking Gmail's 102 KiB clip
 * ceiling, link integrity, image alt attributes & text ratio, spam heuristics,
 * and Liquid template syntax. When `variants` are supplied for an A/B test or
 * multilingual campaign, every variant is checked and issues are tagged.
 */
export const EmailPreflightCard = ({
  defaultExpanded = false,
  html,
  locale,
  organization,
  preheader,
  publicPagesOrigin,
  subject,
  trackClicks,
  trackOpens,
  variantKind = "ab",
  variants,
}: {
  readonly defaultExpanded?: boolean;
  readonly html: string;
  readonly locale?: RecipientLocale;
  readonly organization: Organization;
  readonly preheader?: string | null;
  readonly publicPagesOrigin?: string | null;
  readonly subject: string;
  readonly trackClicks?: boolean;
  readonly trackOpens?: boolean;
  readonly variantKind?: "ab" | "locale";
  readonly variants?: readonly EmailPreflightVariant[];
}) => {
  const [overrideExpanded, setOverrideExpanded] = useState<boolean | null>(
    defaultExpanded ? true : null
  );

  const trackingDomain =
    organization.trackingDomain !== null &&
    organization.trackingDomainVerifiedAt !== null
      ? organization.trackingDomain
      : null;

  const isMultiVariant = variants !== undefined && variants.length > 1;

  const variantReports = useMemo(() => {
    const targets: readonly EmailPreflightVariant[] = isMultiVariant
      ? variants
      : [
          {
            html,
            id: "A",
            locale,
            preheader: preheader ?? null,
            subject,
          },
        ];

    return targets.map((variant) => ({
      id: variant.id,
      label: variant.label ?? `Variant ${variant.id}`,
      report: analyzeEmailPreflight({
        hasSystemUnsubscribeFooter: true,
        html: variant.html,
        legalFooter: organization.legalFooter,
        locale: variant.locale ?? locale ?? organization.recipientLocale,
        preheader: variant.preheader ?? null,
        publicPagesOrigin,
        subject: variant.subject,
        trackClicks,
        trackingDomain,
        trackOpens,
      }),
    }));
  }, [
    html,
    isMultiVariant,
    locale,
    organization.legalFooter,
    organization.recipientLocale,
    preheader,
    publicPagesOrigin,
    subject,
    trackClicks,
    trackingDomain,
    trackOpens,
    variants,
  ]);

  const allEmpty = isMultiVariant
    ? variants.every(
        (variant) => variant.html.trim() === "" && variant.subject.trim() === ""
      )
    : html.trim() === "" && subject.trim() === "";

  if (allEmpty) {
    return null;
  }

  const allIssues = variantReports.flatMap(({ id, label, report }) =>
    report.issues.map((issue) => ({
      issue,
      variantId: id,
      variantLabel: label,
    }))
  );

  const actionableIssues = allIssues.filter(
    ({ issue }) => issue.severity !== "info"
  );

  const infoIssues = allIssues.filter(({ issue }) => issue.severity === "info");

  const totalErrors = variantReports.reduce(
    (sum, entry) => sum + entry.report.summary.errorCount,
    0
  );

  const totalWarnings = variantReports.reduce(
    (sum, entry) => sum + entry.report.summary.warningCount,
    0
  );

  const overallStatus = worstStatus(
    variantReports.map((entry) => entry.report.status)
  );

  const lowestScore = Math.min(
    ...variantReports.map((entry) => entry.report.score)
  );

  const maxDeliveredBytes = Math.max(
    ...variantReports.map((entry) => entry.report.size.estimatedDeliveredBytes)
  );

  const maxLinks = Math.max(
    ...variantReports.map((entry) => entry.report.summary.linkCount)
  );

  const maxImages = Math.max(
    ...variantReports.map((entry) => entry.report.summary.imageCount)
  );

  const headline = statusHeadline(overallStatus, totalErrors, totalWarnings);

  const isOpen =
    overrideExpanded === null ? actionableIssues.length > 0 : overrideExpanded;

  const { emptyMessage, summaryMeta } = summarizePreflightCard({
    isMultiVariant,
    maxDeliveredBytes,
    maxImages,
    maxLinks,
    variantCount: variantReports.length,
    variantKind,
  });

  return (
    <LayerCard className="bg-kumo-base">
      <div className="flex flex-col">
        <button
          aria-expanded={isOpen}
          className="flex w-full cursor-pointer items-center justify-between gap-3 px-4 py-3 text-left focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-kumo-focus"
          onClick={() => setOverrideExpanded(!isOpen)}
          type="button"
        >
          <div className="flex min-w-0 flex-wrap items-center gap-2.5">
            <QuiltStatusBlock tone={statusToneFor(overallStatus)} />
            <span className="text-sm font-medium text-kumo-strong">
              {headline}
            </span>
            <SquareChip>{`${lowestScore}/100`}</SquareChip>
            <span className="text-xs text-kumo-subtle tabular-nums">
              {summaryMeta}
            </span>
          </div>
          <CaretDownIcon
            aria-hidden="true"
            className={`size-4 shrink-0 text-kumo-subtle transition-transform ${isOpen ? "rotate-180" : ""}`}
          />
        </button>

        {isOpen ? (
          <div className="border-t border-kumo-hairline px-4 py-3">
            {isMultiVariant ? (
              <div className="mb-3 flex flex-wrap gap-x-4 gap-y-2 border-b border-kumo-hairline pb-3">
                {variantReports.map(({ id, label, report }) => (
                  <div
                    className="flex items-center gap-2 text-xs text-kumo-subtle tabular-nums"
                    key={id}
                  >
                    <QuiltStatusBlock tone={statusToneFor(report.status)} />
                    <span className="font-medium text-kumo-strong">
                      {label}
                    </span>
                    <span>
                      {variantSummaryLabel(
                        report.status,
                        report.summary.errorCount,
                        report.summary.warningCount
                      )}
                    </span>
                    <span>{`(${report.score}/100, ${formatClipKiB(report.size.estimatedDeliveredBytes)})`}</span>
                  </div>
                ))}
              </div>
            ) : null}

            {allIssues.length === 0 ? (
              <p className="text-sm text-kumo-subtle">{emptyMessage}</p>
            ) : (
              <ul className="divide-y divide-kumo-hairline">
                {[...actionableIssues, ...infoIssues].map(
                  ({ issue, variantId, variantLabel }, idx) => (
                    <li
                      className="flex items-start gap-3 py-2.5 first:pt-0 last:pb-0"
                      key={`${variantId}:${issue.code}:${idx}`}
                    >
                      <span className="mt-1 shrink-0">
                        <QuiltStatusBlock
                          tone={severityToneFor(issue.severity)}
                        />
                      </span>
                      <div className="flex min-w-0 flex-1 flex-col gap-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-medium text-kumo-strong">
                            {issue.title}
                          </span>
                          {isMultiVariant ? (
                            <SquareChip>{variantLabel}</SquareChip>
                          ) : null}
                          <SquareChip>
                            {CATEGORY_LABELS[issue.category]}
                          </SquareChip>
                        </div>
                        <p className="text-xs leading-5 text-kumo-subtle">
                          {issue.detail}
                        </p>
                        {issue.sample === null ? null : (
                          <code className="mq-inline-mono block max-w-full truncate text-xs text-kumo-subtle">
                            {issue.sample}
                          </code>
                        )}
                      </div>
                    </li>
                  )
                )}
              </ul>
            )}
          </div>
        ) : null}
      </div>
    </LayerCard>
  );
};
