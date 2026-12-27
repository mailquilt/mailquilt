import { LayerCard } from "@cloudflare/kumo";
import { analyzeEmailPreflight } from "@repo/domain";
import type {
  EmailPreflightIssue,
  Organization,
  PreflightCategory,
} from "@repo/domain";
import { useMemo, useState } from "react";

import { QuiltStatusBlock, SquareChip } from "../brand/quilt-block.tsx";
import { CaretDownIcon } from "../icons/icons.tsx";
import { formatClipKiB } from "./email-clip-meter.tsx";

const CATEGORY_LABELS: Readonly<Record<PreflightCategory, string>> = {
  images: "Images",
  links: "Links",
  liquid: "Liquid",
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

/**
 * Deterministic, live content preflight panel checking Gmail's 102 KiB clip
 * ceiling, link integrity, image alt attributes & text ratio, spam heuristics,
 * and Liquid template syntax.
 */
export const EmailPreflightCard = ({
  defaultExpanded = false,
  html,
  organization,
  preheader,
  publicPagesOrigin,
  subject,
  trackClicks,
  trackOpens,
}: {
  readonly defaultExpanded?: boolean;
  readonly html: string;
  readonly organization: Organization;
  readonly preheader?: string | null;
  readonly publicPagesOrigin?: string | null;
  readonly subject: string;
  readonly trackClicks?: boolean;
  readonly trackOpens?: boolean;
}) => {
  const [overrideExpanded, setOverrideExpanded] = useState<boolean | null>(
    defaultExpanded ? true : null
  );

  const trackingDomain =
    organization.trackingDomain !== null &&
    organization.trackingDomainVerifiedAt !== null
      ? organization.trackingDomain
      : null;

  const report = useMemo(
    () =>
      analyzeEmailPreflight({
        hasSystemUnsubscribeFooter: true,
        html,
        legalFooter: organization.legalFooter,
        locale: organization.recipientLocale,
        preheader: preheader ?? null,
        publicPagesOrigin,
        subject,
        trackClicks,
        trackingDomain,
        trackOpens,
      }),
    [
      html,
      organization.legalFooter,
      organization.recipientLocale,
      preheader,
      publicPagesOrigin,
      subject,
      trackClicks,
      trackingDomain,
      trackOpens,
    ]
  );

  if (html.trim() === "" && subject.trim() === "") {
    return null;
  }

  const actionableIssues = report.issues.filter(
    (issue) => issue.severity !== "info"
  );

  const infoIssues = report.issues.filter((issue) => issue.severity === "info");

  const headline = statusHeadline(
    report.status,
    report.summary.errorCount,
    report.summary.warningCount
  );

  const isOpen =
    overrideExpanded === null ? actionableIssues.length > 0 : overrideExpanded;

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
            <QuiltStatusBlock tone={statusToneFor(report.status)} />
            <span className="text-sm font-medium text-kumo-strong">
              {headline}
            </span>
            <SquareChip>{`${report.score}/100`}</SquareChip>
            <span className="text-xs text-kumo-subtle tabular-nums">
              {`${formatClipKiB(report.size.estimatedDeliveredBytes)} of 102 KB, ${report.summary.linkCount} ${report.summary.linkCount === 1 ? "link" : "links"}, ${report.summary.imageCount} ${report.summary.imageCount === 1 ? "image" : "images"}`}
            </span>
          </div>
          <CaretDownIcon
            aria-hidden="true"
            className={`size-4 shrink-0 text-kumo-subtle transition-transform ${isOpen ? "rotate-180" : ""}`}
          />
        </button>

        {isOpen ? (
          <div className="border-t border-kumo-hairline px-4 py-3">
            {report.issues.length === 0 ? (
              <p className="text-sm text-kumo-subtle">
                HTML size, links, image alt attributes, spam heuristics, and
                Liquid syntax all look healthy.
              </p>
            ) : (
              <ul className="divide-y divide-kumo-hairline">
                {[...actionableIssues, ...infoIssues].map((issue, idx) => (
                  <li
                    className="flex items-start gap-3 py-2.5 first:pt-0 last:pb-0"
                    key={`${issue.code}:${idx}`}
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
                ))}
              </ul>
            )}
          </div>
        ) : null}
      </div>
    </LayerCard>
  );
};
