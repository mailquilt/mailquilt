import { Textarea } from "@cloudflare/kumo";
import { isRtlLocale, renderMarkdownEmailHtml } from "@repo/domain";
import type { Organization, RecipientLocale } from "@repo/domain";
import { useMemo, useRef, useState } from "react";

import { LinkTriggerInsertPopover } from "../automations/link-trigger-insert-popover.tsx";
import { Tabs } from "../layout/tabs.tsx";
import { MAX_BELOW_LG_QUERY, useMediaQuery } from "../layout/virtual-list.tsx";
import { InsertContentBlockButton } from "../templates/content-blocks-dialog.tsx";
import {
  insertTokenAtCursor,
  MergeTagInsertPopover,
} from "../templates/merge-tag-insert.tsx";
import type { MergeTagOption } from "../templates/merge-tag-insert.tsx";
import { AppleLintNotice } from "./apple-lint-notice.tsx";
import { CampaignPreviewFrame } from "./campaign-preview.tsx";

const MOBILE_PANE_TABS = [
  { label: "Write", value: "write" },
  { label: "Preview", value: "preview" },
];

/**
 * Side-by-side Write | Preview split workspace for Markdown and HTML modes
 * inside Campaign Studio (collapsing cleanly to Write | Preview tabs on
 * narrow screens and phones).
 */
export const CampaignStudioCodePane = ({
  contentError,
  format,
  fromEmail,
  fromName,
  html,
  locale,
  markdown,
  mergeTags,
  onChangeHtml,
  onChangeMarkdown,
  organization,
  preheader,
  subject,
  trackClicks = true,
}: {
  readonly contentError?: string | undefined;
  readonly format: "html" | "markdown";
  readonly fromEmail: string;
  readonly fromName: string;
  readonly html: string;
  readonly locale?: RecipientLocale | undefined;
  readonly markdown: string;
  readonly mergeTags: readonly MergeTagOption[];
  readonly onChangeHtml: (next: string) => void;
  readonly onChangeMarkdown: (next: string) => void;
  readonly organization: Organization;
  readonly preheader: string;
  readonly subject: string;
  readonly trackClicks?: boolean;
}) => {
  const isStacked = useMediaQuery(MAX_BELOW_LG_QUERY);
  const [mobileTab, setMobileTab] = useState<"preview" | "write">("write");
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const source = format === "markdown" ? markdown : html;

  const setSource = (next: string) => {
    if (format === "markdown") {
      onChangeMarkdown(next);
    } else {
      onChangeHtml(next);
    }
  };

  const renderedHtml = useMemo(
    () =>
      format === "markdown"
        ? renderMarkdownEmailHtml(markdown, {
            brandKit: organization.brandKit,
            organizationName: organization.name,
          })
        : html,
    [format, html, markdown, organization.brandKit, organization.name]
  );

  const handleInsertContentBlock = (snippet: string) => {
    const element = textareaRef.current;

    const inserted = insertTokenAtCursor(
      source,
      snippet,
      element,
      element !== null && document.activeElement === element
    );

    setSource(inserted.value);

    requestAnimationFrame(() => {
      if (textareaRef.current !== null) {
        textareaRef.current.focus();
        textareaRef.current.setSelectionRange(
          inserted.nextCursor,
          inserted.nextCursor
        );
      }
    });
  };

  const previewFrom =
    fromEmail.trim() === ""
      ? null
      : {
          email: fromEmail.trim(),
          name: fromName.trim() === "" ? null : fromName.trim(),
        };

  const writePane = (
    <div className="flex min-h-0 flex-1 flex-col gap-3 p-5 max-sm:p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label
          className="text-sm font-medium text-kumo-strong"
          htmlFor="campaign-studio-code-source"
        >
          {format === "markdown" ? "Markdown" : "HTML"}
        </label>
        <div className="flex flex-wrap items-center gap-2">
          <MergeTagInsertPopover
            currentValue={source}
            onInsert={setSource}
            tags={mergeTags}
            targetLabel={format === "markdown" ? "Markdown" : "HTML"}
            targetRef={textareaRef}
            triggerClassName="h-8 max-sm:h-9 pointer-coarse:h-11 pointer-coarse:text-base"
          />
          <InsertContentBlockButton
            brandKit={organization.brandKit}
            buttonClassName="h-8 shrink-0 whitespace-nowrap max-sm:h-9 pointer-coarse:h-11 pointer-coarse:text-base"
            defaultFormat={format}
            onInsert={(_block, snippet) => handleInsertContentBlock(snippet)}
            organizationId={organization.id}
            targetFormat={format}
          />
          <LinkTriggerInsertPopover
            format={format}
            onInsert={(snippet) => handleInsertContentBlock(snippet)}
            organizationId={organization.id}
            trackClicks={trackClicks}
          />
        </div>
      </div>

      <Textarea
        aria-invalid={contentError === undefined ? undefined : true}
        dir={
          format === "markdown" && locale !== undefined && isRtlLocale(locale)
            ? "rtl"
            : undefined
        }
        className="min-h-[26rem] w-full flex-1 resize-y font-mono text-sm leading-relaxed max-sm:text-lg pointer-coarse:text-lg"
        id="campaign-studio-code-source"
        onChange={(event) => setSource(event.target.value)}
        placeholder={
          format === "markdown"
            ? "Write your email in Markdown…"
            : "<h1>Hello {{ email }}</h1>\n<p>Write or paste your email HTML here.</p>"
        }
        ref={textareaRef}
        value={source}
      />

      {contentError === undefined ? null : (
        <p className="text-sm text-kumo-danger" role="alert">
          {contentError}
        </p>
      )}

      <AppleLintNotice html={renderedHtml} />
    </div>
  );

  const previewPane = (
    <div className="flex min-h-0 flex-1 flex-col bg-kumo-recessed/40 p-5 max-sm:p-4">
      <CampaignPreviewFrame
        className="min-h-[30rem] flex-1"
        locale={locale}
        fit
        from={previewFrom}
        html={renderedHtml}
        organization={organization}
        preheader={preheader.trim() === "" ? null : preheader.trim()}
        subject={subject}
      />
    </div>
  );

  if (isStacked) {
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <div className="border-b border-kumo-hairline bg-kumo-base px-4 py-2.5">
          <div className="-m-px max-w-[calc(100%+2px)] p-px">
            <Tabs
              listClassName="grid h-9 w-full grid-cols-2 max-sm:h-11 pointer-coarse:h-11"
              onValueChange={(value) => {
                if (value === "write" || value === "preview") {
                  setMobileTab(value);
                }
              }}
              selectedValue={mobileTab}
              tabs={MOBILE_PANE_TABS}
            />
          </div>
        </div>
        {mobileTab === "write" ? writePane : previewPane}
      </div>
    );
  }

  return (
    <div className="grid min-h-0 flex-1 grid-cols-2 divide-x divide-kumo-hairline">
      {writePane}
      {previewPane}
    </div>
  );
};
