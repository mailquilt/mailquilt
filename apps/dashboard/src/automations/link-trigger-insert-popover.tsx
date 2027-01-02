import { Button, Popover } from "@cloudflare/kumo";
import { escapeHtml } from "@repo/domain";
import type { AutomationSummary, OrganizationId } from "@repo/domain";
import { Link } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";

import { useT } from "../i18n/i18n-context.tsx";
import { CheckIcon, CopyIcon, LinkIcon } from "../icons/icons.tsx";
import { useAutomations } from "./automations-api.ts";

const LINE_BREAK_PATTERN = /[\r\n]+/gu;
const MARKDOWN_LABEL_ESCAPE_PATTERN = /[\\[\]]/gu;

const hasBalancedParens = (value: string) => {
  let depth = 0;

  for (const char of value) {
    if (char === "(") {
      depth += 1;
    } else if (char === ")") {
      depth -= 1;

      if (depth < 0) {
        return false;
      }
    }
  }

  return depth === 0;
};

const formatMarkdownLink = (name: string, url: string) => {
  const safeLabel = name
    .replaceAll(LINE_BREAK_PATTERN, " ")
    .replaceAll(MARKDOWN_LABEL_ESCAPE_PATTERN, "\\$&");

  const safeUrl = hasBalancedParens(url)
    ? url
    : url.replaceAll("(", "%28").replaceAll(")", "%29");

  return `[${safeLabel}](${safeUrl})`;
};

type ActiveLinkTriggerAutomation = AutomationSummary & {
  readonly triggerUrl: string;
};

const isActiveLinkTriggerAutomation = (
  item: AutomationSummary
): item is ActiveLinkTriggerAutomation =>
  item.status === "active" &&
  item.triggerKind === "link_clicked" &&
  item.triggerUrl !== null &&
  item.triggerUrl !== undefined;

/**
 * Lightweight popover for inserting an active `link_clicked` Automation's URL
 * snippet (or copying its URL) inside Campaign & Automation email editors, with
 * a clear inline note whenever click tracking is turned off.
 */
export const LinkTriggerInsertPopover = ({
  format,
  onInsert,
  organizationId,
  trackClicks = true,
  triggerClassName,
}: {
  readonly format: "html" | "markdown" | "copy-only";
  readonly onInsert?: (
    snippet: string,
    trigger: ActiveLinkTriggerAutomation
  ) => void;
  readonly organizationId: OrganizationId;
  readonly trackClicks?: boolean;
  readonly triggerClassName?: string;
}) => {
  const tCommon = useT("common");
  const tSending = useT("sending");
  const [open, setOpen] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const copyTimerRef = useRef<number | null>(null);
  const automationsQuery = useAutomations(organizationId, { enabled: open });

  useEffect(
    () => () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    },
    []
  );

  const activeTriggers = (automationsQuery.data ?? []).filter(
    isActiveLinkTriggerAutomation
  );

  const copyTriggerUrl = async (trigger: ActiveLinkTriggerAutomation) => {
    if (navigator.clipboard === undefined) {
      return;
    }

    try {
      await navigator.clipboard.writeText(trigger.triggerUrl);
      setCopiedId(trigger.id);

      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }

      copyTimerRef.current = window.setTimeout(() => {
        setCopiedId(null);
        copyTimerRef.current = null;
      }, 1500);
    } catch {
      setCopiedId(null);
    }
  };

  const handleInsert = (trigger: ActiveLinkTriggerAutomation) => {
    if (format === "copy-only" || onInsert === undefined) {
      void copyTriggerUrl(trigger);

      return;
    }

    const snippet =
      format === "markdown"
        ? formatMarkdownLink(trigger.name, trigger.triggerUrl)
        : `<a href="${escapeHtml(trigger.triggerUrl)}">${escapeHtml(trigger.name)}</a>`;

    onInsert(snippet, trigger);
    setOpen(false);
  };

  const handleCopyOnly = (trigger: ActiveLinkTriggerAutomation) => {
    void copyTriggerUrl(trigger);
  };

  let listContent: React.ReactNode = null;

  if (automationsQuery.isLoading) {
    listContent = (
      <p className="px-3 py-2 text-xs text-kumo-subtle">
        {tSending("automationsLinkTriggerLoading")}
      </p>
    );
  } else if (automationsQuery.isError) {
    listContent = (
      <div className="flex flex-col gap-2 px-3 py-2" role="alert">
        <p className="text-xs text-kumo-danger">
          {tSending("automationsLinkTriggerError")}
        </p>
        <div>
          <Button
            onClick={() => {
              void automationsQuery.refetch();
            }}
            size="xs"
            type="button"
            variant="secondary"
          >
            {tCommon("tryAgain")}
          </Button>
        </div>
      </div>
    );
  } else if (activeTriggers.length === 0) {
    listContent = (
      <p className="px-3 py-2 text-xs text-kumo-subtle">
        {tSending("automationsLinkTriggerEmpty")}
      </p>
    );
  } else {
    listContent = activeTriggers.map((trigger) => (
      <div
        className="flex items-center gap-1 px-2 py-1 hover:bg-kumo-tint"
        key={trigger.id}
      >
        <button
          className="flex min-w-0 flex-1 flex-col gap-0.5 rounded px-1.5 py-1 text-left focus-visible:outline-2 focus-visible:outline-kumo-focus"
          onClick={() => handleInsert(trigger)}
          type="button"
        >
          <span className="truncate text-sm font-medium text-kumo-strong">
            {trigger.name}
          </span>
          <span className="mq-inline-mono truncate text-xs text-kumo-subtle">
            {trigger.triggerUrl}
          </span>
        </button>
        <Button
          aria-label={tSending("automationsLinkTriggerCopyUrlAria", {
            name: trigger.name,
          })}
          className="size-8 shrink-0 justify-center p-0"
          onClick={() => handleCopyOnly(trigger)}
          size="xs"
          type="button"
          variant="ghost"
        >
          {copiedId === trigger.id ? (
            <CheckIcon aria-hidden="true" size={14} />
          ) : (
            <CopyIcon aria-hidden="true" size={14} />
          )}
        </Button>
      </div>
    ));
  }

  return (
    <Popover onOpenChange={setOpen} open={open}>
      <Popover.Trigger
        render={
          <Button
            className={
              triggerClassName ??
              "h-8 shrink-0 whitespace-nowrap max-sm:h-9 pointer-coarse:h-11 pointer-coarse:text-base"
            }
            size="sm"
            type="button"
            variant="secondary"
          />
        }
      >
        <LinkIcon aria-hidden="true" size={14} />
        {tSending("automationsLinkTriggerInsertButton")}
      </Popover.Trigger>

      <Popover.Content
        align="end"
        className="z-62 w-80 max-w-[calc(100vw-2rem)] p-0"
      >
        <div className="flex flex-col divide-y divide-kumo-hairline">
          <div className="flex items-center justify-between gap-2 px-3 py-2.5">
            <span className="text-sm font-semibold text-kumo-strong">
              {tSending("automationsLinkTriggerHeading")}
            </span>
            <Link
              className="text-xs font-medium text-kumo-subtle hover:text-kumo-strong hover:underline"
              onClick={() => setOpen(false)}
              rel="noopener noreferrer"
              target="_blank"
              to="/automations"
            >
              {tSending("automationsLinkTriggerManage")}
            </Link>
          </div>

          {trackClicks ? null : (
            <div className="bg-kumo-elevated px-3 py-2 text-xs text-kumo-subtle">
              {tSending("automationsLinkTriggerClickTrackingOff")}
            </div>
          )}

          <div className="max-h-60 overflow-y-auto py-1">{listContent}</div>
        </div>
      </Popover.Content>
    </Popover>
  );
};
