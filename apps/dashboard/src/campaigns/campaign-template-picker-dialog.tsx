import { Banner, Input } from "@cloudflare/kumo";
import type { Organization, Template, TemplateId } from "@repo/domain";
import { useMutation } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useMemo, useRef, useState } from "react";

import { isApiErrorTag, matchApiError } from "../api-errors.ts";
import { callApi, failedWithoutRealData, loadingFirstTime } from "../api.ts";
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
  restoreFocusTo,
  showPager,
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
  readonly restoreFocusTo: React.RefObject<HTMLElement | null>;
  readonly showPager: boolean;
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
        restoreFocusTo={restoreFocusTo}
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
          className="text-sm font-medium text-kumo-strong underline underline-offset-4 hover:decoration-current focus-visible:rounded-sm focus-visible:outline-2 focus-visible:outline-kumo-focus"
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
        {showPager
          ? "No templates on this page match that filter. Check other pages below."
          : "No templates match that filter."}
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
                  {item.subject ?? "No default subject"}, updated{" "}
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
    readonly defaultLocale?: Template["defaultLocale"];
    readonly document: Template["document"];
    readonly format: Template["format"];
    readonly html: string;
    readonly localeVariants?: Template["localeVariants"];
    readonly markdown: Template["markdown"];
    readonly name: string;
    readonly subject: string | null;
  }) => void;
  readonly open: boolean;
  readonly organization: Organization;
}) => {
  const [search, setSearch] = useState<TemplateSearch>({});
  const templates = useTemplatePage(organization.id, search, { enabled: open });
  const [query, setQuery] = useState("");
  const searchRef = useRef<HTMLInputElement>(null);
  const dialogBodyRef = useRef<HTMLDivElement>(null);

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

  const pickTemplate = useMutation({
    mutationFn: ({
      templateId,
    }: {
      readonly templateId: TemplateId;
      readonly templateName: string;
    }) =>
      callApi((client) =>
        client.templates.get({
          params: { organizationId: organization.id, templateId },
        })
      ),
    onError: (error) => {
      if (isApiErrorTag(error, "TemplateNotFound")) {
        void templates.refetch();
      }
    },
    onSuccess: (full: Template) => {
      onPicked({
        defaultLocale: full.defaultLocale,
        document: full.document,
        format: full.format,
        html: full.html,
        localeVariants: full.localeVariants,
        markdown: full.markdown,
        name: full.name,
        subject: full.subject,
      });
      onOpenChange(false);
    },
  });

  const handlePickTemplate = (templateId: TemplateId, templateName: string) => {
    if (pickTemplate.isPending) {
      return;
    }

    pickTemplate.mutate({ templateId, templateName });
  };

  const pickingId = pickTemplate.isPending
    ? (pickTemplate.variables?.templateId ?? null)
    : null;

  const pickError =
    pickTemplate.error === null
      ? null
      : matchApiError(pickTemplate.error, {
          fallback: `Mailquilt couldn’t load “${pickTemplate.variables?.templateName ?? "this template"}”. Check your connection, then try again.`,
          overrides: {
            TemplateNotFound: "This template was deleted.",
          },
        });

  const page = templates.data;
  const templatesFailed = failedWithoutRealData(templates);
  const totalItems = page?.total ?? 0;

  const showPager =
    !templatesFailed &&
    page !== undefined &&
    (page.next !== null || page.previous !== null);

  const filterLabel = showPager ? "Filter this page" : "Filter templates";
  const showFilter = !templatesFailed && totalItems > 0;

  return (
    <ActionDialog
      busy={pickTemplate.isPending}
      description="Copy a saved template into this draft. Editing the template later won’t change this campaign."
      dismissLabel="Close"
      finalFocus={finalFocus}
      initialFocus={searchRef}
      onExited={onExited}
      onOpenChange={onOpenChange}
      open={open}
      title="Start from template"
    >
      <div
        className="flex flex-col gap-3 outline-none"
        ref={dialogBodyRef}
        tabIndex={-1}
      >
        {hasExistingHtml ? (
          <Banner
            description="Your subject line stays as it is unless it’s empty."
            title="Choosing a template replaces your current email content."
            variant="alert"
          />
        ) : null}

        {showFilter ? (
          <Input
            aria-label={filterLabel}
            className="w-full max-sm:h-11 max-sm:text-lg pointer-coarse:h-11 pointer-coarse:text-lg"
            onChange={(event) => setQuery(event.target.value)}
            placeholder={filterLabel}
            ref={searchRef}
            type="search"
            value={query}
          />
        ) : null}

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
          isError={templatesFailed}
          isFetching={templates.isFetching}
          isPending={loadingFirstTime(templates)}
          onPick={handlePickTemplate}
          onRetry={() => {
            void templates.refetch();
          }}
          pickingId={pickingId}
          restoreFocusTo={dialogBodyRef}
          showPager={showPager}
          totalItems={totalItems}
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
            totalCapped={page.totalCapped}
          />
        ) : null}
      </div>
    </ActionDialog>
  );
};
