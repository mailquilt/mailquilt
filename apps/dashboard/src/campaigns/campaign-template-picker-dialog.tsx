import { Banner, Input } from "@cloudflare/kumo";
import type { Organization, Template, TemplateId } from "@repo/domain";
import { Link } from "@tanstack/react-router";
import { useMemo, useRef, useState } from "react";

import { callApi } from "../api.ts";
import { formatDay } from "../audience/format.ts";
import { WarningCircleIcon } from "../icons/icons.tsx";
import { ActionDialog } from "../layout/action-dialog.tsx";
import { CursorPager } from "../layout/cursor-pager.tsx";
import { LoadFailed, PatchLoader } from "../layout/empty-state.tsx";
import type { TemplateSearch } from "../templates/template-search.ts";
import { useTemplatePage } from "../templates/templates-api.ts";

const TemplateListBody = ({
  filtered,
  isError,
  isFetching,
  isPending,
  onPick,
  onRetry,
  pickingId,
  totalItems,
}: {
  readonly filtered: readonly {
    readonly id: TemplateId;
    readonly name: string;
    readonly subject: string | null;
    readonly updatedAt: Template["updatedAt"];
  }[];
  readonly isError: boolean;
  readonly isFetching: boolean;
  readonly isPending: boolean;
  readonly onPick: (templateId: TemplateId, templateName: string) => void;
  readonly onRetry: () => void;
  readonly pickingId: TemplateId | null;
  readonly totalItems: number;
}) => {
  if (isPending) {
    return (
      <div className="flex flex-col items-center justify-center py-8">
        <PatchLoader />
        <span className="sr-only">Loading templates</span>
      </div>
    );
  }

  if (isError) {
    return (
      <LoadFailed
        onRetry={onRetry}
        retrying={isFetching}
        title="Templates didn’t load"
      />
    );
  }

  if (totalItems === 0) {
    return (
      <div className="flex flex-col items-center gap-2 py-8 text-center">
        <p className="text-sm text-kumo-subtle">
          No templates yet. Design one once, then reuse it in any campaign.
        </p>
        <Link
          className="hover:decoration-kumo-strong text-sm font-medium text-kumo-strong underline underline-offset-4 focus-visible:rounded-sm focus-visible:outline-2 focus-visible:outline-kumo-focus"
          to="/templates/new"
        >
          Create a template
        </Link>
      </div>
    );
  }

  if (filtered.length === 0) {
    return (
      <p className="py-8 text-center text-sm text-kumo-subtle">
        No templates match that filter.
      </p>
    );
  }

  return (
    <ul
      aria-label="Organization templates"
      className="max-h-72 divide-y divide-kumo-hairline overflow-y-auto rounded-lg border border-kumo-line bg-kumo-elevated"
    >
      {filtered.map((item) => {
        const isPicking = pickingId === item.id;

        return (
          <li key={item.id}>
            <button
              aria-busy={isPicking || undefined}
              className="flex w-full cursor-pointer items-center justify-between gap-3 px-3.5 py-2.5 text-left hover:bg-kumo-tint focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-kumo-focus"
              onClick={() => onPick(item.id, item.name)}
              type="button"
            >
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium text-kumo-strong">
                  {item.name}
                </p>
                <p className="truncate text-xs text-kumo-subtle">
                  {item.subject ?? "No default subject"} · Updated{" "}
                  {formatDay(item.updatedAt)}
                </p>
              </div>
              <span className="shrink-0 text-xs font-medium text-kumo-subtle">
                {isPicking ? "Copying…" : "Use"}
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
};

/**
 * Dialog that picks an Organization Template and copies its HTML (plus its
 * default subject when the draft subject is empty) into a Campaign draft.
 */
export const CampaignTemplatePickerDialog = ({
  finalFocus,
  hasExistingHtml,
  onExited,
  onOpenChange,
  onPicked,
  open,
  organization,
}: {
  readonly finalFocus: React.RefObject<HTMLElement | null>;
  readonly hasExistingHtml: boolean;
  readonly onExited: () => void;
  readonly onOpenChange: (open: boolean) => void;
  readonly onPicked: (picked: {
    readonly html: string;
    readonly name: string;
    readonly subject: string | null;
  }) => void;
  readonly open: boolean;
  readonly organization: Organization;
}) => {
  const [search, setSearch] = useState<TemplateSearch>({});
  const templates = useTemplatePage(organization.id, search, { enabled: open });
  const [query, setQuery] = useState("");
  const [pickingId, setPickingId] = useState<TemplateId | null>(null);
  const [pickError, setPickError] = useState<string | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  const templateList = templates.data?.templates;

  const filtered = useMemo(() => {
    const items = templateList ?? [];
    const needle = query.trim().toLowerCase();

    if (needle === "") {
      return items;
    }

    return items.filter(
      (item) =>
        item.name.toLowerCase().includes(needle) ||
        (item.subject ?? "").toLowerCase().includes(needle)
    );
  }, [query, templateList]);

  const handlePickTemplate = async (
    templateId: TemplateId,
    templateName: string
  ) => {
    if (pickingId !== null) {
      return;
    }

    setPickingId(templateId);
    setPickError(null);

    try {
      const full: Template = await callApi((client) =>
        client.templates.get({
          params: { organizationId: organization.id, templateId },
        })
      );

      setPickingId(null);
      onPicked({
        html: full.html,
        name: full.name,
        subject: full.subject,
      });
      onOpenChange(false);
    } catch {
      setPickingId(null);
      setPickError(
        `Mailquilt couldn’t load “${templateName}”. Check your connection, then try again.`
      );
    }
  };

  const page = templates.data;

  const showPager =
    page !== undefined && (page.next !== null || page.previous !== null);

  return (
    <ActionDialog
      busy={pickingId !== null}
      description="Copy a saved template’s rendered HTML into this draft. Editing the template later won’t change this campaign."
      dismissLabel="Close"
      finalFocus={finalFocus}
      initialFocus={searchRef}
      onExited={onExited}
      onOpenChange={onOpenChange}
      open={open}
      title="Start from template"
    >
      <div className="flex flex-col gap-3">
        {hasExistingHtml ? (
          <Banner
            description="Your subject line stays as it is unless it’s empty."
            title="Choosing a template replaces your current HTML."
            variant="alert"
          />
        ) : null}

        <Input
          aria-label="Filter templates"
          className="w-full max-sm:h-11 max-sm:text-lg pointer-coarse:h-11 pointer-coarse:text-lg"
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Filter templates"
          ref={searchRef}
          type="search"
          value={query}
        />

        {pickError === null ? null : (
          <Banner
            icon={<WarningCircleIcon />}
            role="alert"
            title={pickError}
            variant="error"
          />
        )}

        <TemplateListBody
          filtered={filtered}
          isError={templates.isError && templates.data === undefined}
          isFetching={templates.isFetching}
          isPending={templates.isPending}
          onPick={handlePickTemplate}
          onRetry={() => {
            void templates.refetch();
          }}
          pickingId={pickingId}
          totalItems={page?.total ?? 0}
        />

        {showPager ? (
          <CursorPager
            label="Pages of templates"
            loading={templates.isPlaceholderData}
            next={page.next}
            onPage={(cursor) => {
              setQuery("");
              setSearch(cursor);
            }}
            previous={page.previous}
            shown={page.templates.length}
            start={page.start}
            total={page.total}
          />
        ) : null}
      </div>
    </ActionDialog>
  );
};
