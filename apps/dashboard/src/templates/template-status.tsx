import type { TemplateSummary } from "@repo/domain";

import { QuiltStatusBlock, SquareChip } from "../brand/quilt-block.tsx";

type TemplateVersionState = Pick<
  TemplateSummary,
  "hasUnpublishedChanges" | "publishedVersionId" | "publishedVersionNumber"
>;

/**
 * Displays a Template's Draft vs. Published status using Mailquilt's square
 * quilt status block and 4px square chip grammar.
 */
export const TemplateStatusLabel = ({
  compact = false,
  template,
  unified = false,
}: {
  readonly compact?: boolean;
  readonly template: TemplateVersionState;
  readonly unified?: boolean;
}) => {
  if (
    template.publishedVersionId === null ||
    template.publishedVersionNumber === null
  ) {
    return (
      <span className="inline-flex items-center gap-1.5 text-sm whitespace-nowrap text-kumo-subtle">
        <QuiltStatusBlock tone="slot" />
        <span>Draft</span>
      </span>
    );
  }

  if (unified) {
    if (template.hasUnpublishedChanges) {
      return (
        <span className="inline-flex items-center gap-1.5 text-sm whitespace-nowrap text-kumo-subtle tabular-nums">
          <QuiltStatusBlock tone="warn" />
          <span>{`v${template.publishedVersionNumber} · Unpublished changes`}</span>
        </span>
      );
    }

    return (
      <span className="inline-flex items-center gap-1.5 text-sm whitespace-nowrap text-kumo-subtle tabular-nums">
        <QuiltStatusBlock tone="ink" />
        <span>{`Published v${template.publishedVersionNumber}`}</span>
      </span>
    );
  }

  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      <span className="inline-flex items-center gap-1.5 text-sm font-medium whitespace-nowrap text-kumo-strong tabular-nums">
        <QuiltStatusBlock tone="ink" />
        <span>{`Published v${template.publishedVersionNumber}`}</span>
      </span>
      {template.hasUnpublishedChanges ? (
        <SquareChip className={compact ? "text-xs" : undefined} tone="warn">
          Unpublished changes
        </SquareChip>
      ) : null}
    </span>
  );
};
