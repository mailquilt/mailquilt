import { Button, LayerCard } from "@cloudflare/kumo";
import {
  ListIdSchema,
  MAX_CAMPAIGN_LISTS,
  MAX_CAMPAIGN_SEGMENTS,
  SegmentIdSchema,
} from "@repo/domain";
import type {
  List,
  ListId,
  OrganizationId,
  Segment,
  SegmentId,
} from "@repo/domain";
import type { AnyFieldApi } from "@tanstack/react-form";
import { useId, useLayoutEffect, useMemo, useRef } from "react";

import { failedWithoutRealData } from "../api.ts";
import { formatCount } from "../audience/format.ts";
import { useFieldError } from "../forms/field-error.tsx";
import { PlusIcon, XIcon } from "../icons/icons.tsx";
import { SearchablePicker } from "../layout/searchable-picker.tsx";
import type { SearchablePickerOption } from "../layout/searchable-picker.tsx";
import { useRecipientCount } from "./campaigns-api.ts";

const LIST_PREFIX = "list:";
const SEGMENT_PREFIX = "segment:";

const encodeListOption = (id: string) => `${LIST_PREFIX}${id}`;
const encodeSegmentOption = (id: string) => `${SEGMENT_PREFIX}${id}`;

const decodeAudienceOption = (encoded: string) => {
  if (encoded.startsWith(SEGMENT_PREFIX)) {
    return {
      id: encoded.slice(SEGMENT_PREFIX.length),
      kind: "segment" as const,
    };
  }

  return {
    id: encoded.slice(LIST_PREFIX.length),
    kind: "list" as const,
  };
};

const inOrder = <T extends { readonly id: string }>(
  items: readonly T[],
  chosen: ReadonlySet<string>
) => items.flatMap((item) => (chosen.has(item.id) ? [item.id] : []));

/**
 * Whether the recipient count failed: also while it's asked for again, when
 * TanStack Query clears the error of a query that has no data yet. Shown as
 * failed until it comes, it's never drawn as a count it doesn't have.
 */
export const failedToCount = (count: {
  readonly isError: boolean;
  readonly data: number | undefined;
  readonly errorUpdatedAt: number;
  readonly isPlaceholderData: boolean;
}) => failedWithoutRealData(count) || count.isError;

// WARNING: Try again leaves the page once the count comes; this runs while it's still there, so focus moves to the element around it that takes focus (`tabIndex={-1}`) rather than dropping to the page. Its ref may not be attached yet when this first runs, so it's found in the page.
/** Asks for the recipient count again after it failed; "Trying again…" while it does. */
export const TryAgain = ({
  className,
  onRetry,
  retrying,
  size,
}: {
  className?: string;
  onRetry: () => void;
  retrying: boolean;
  size?: React.ComponentProps<typeof Button>["size"];
}) => {
  const button = useRef<HTMLButtonElement>(null);

  useLayoutEffect(() => {
    const node = button.current;
    const holder = node?.parentElement?.closest<HTMLElement>('[tabindex="-1"]');

    return () => {
      if (node !== null && node === document.activeElement) {
        holder?.focus({ preventScroll: true });
      }
    };
  }, []);

  return (
    <Button
      aria-disabled={retrying || undefined}
      className={className}
      onClick={() => {
        if (!retrying) {
          onRetry();
        }
      }}
      ref={button}
      size={size}
      type="button"
      variant="secondary"
    >
      {retrying ? "Trying again…" : "Try again"}
    </Button>
  );
};

const AudienceChip = ({
  count,
  kind,
  name,
  onRemove,
}: {
  count?: number;
  kind: "List" | "Segment";
  name: string;
  onRemove: () => void;
}) => (
  <span className="inline-flex max-w-full items-center gap-1.5 rounded border border-kumo-hairline bg-kumo-elevated px-2 py-1 text-sm text-kumo-strong">
    <span className="shrink-0 text-xs font-medium text-kumo-subtle">
      {kind}
    </span>
    <span className="min-w-0 truncate">{name}</span>
    {count === undefined ? null : (
      <span className="shrink-0 text-xs text-kumo-subtle tabular-nums">
        {formatCount(count)}
      </span>
    )}
    <button
      aria-label={`Remove ${kind.toLowerCase()} ${name}`}
      className="mq-press -mr-0.5 flex size-6 shrink-0 cursor-pointer items-center justify-center rounded text-kumo-subtle hover:bg-kumo-tint hover:text-kumo-strong focus-visible:outline-2 focus-visible:outline-kumo-focus"
      onClick={onRemove}
      type="button"
    >
      <XIcon aria-hidden="true" className="size-3.5" />
    </button>
  </span>
);

const GroupError = ({
  id,
  message,
  submissions,
}: {
  id: string;
  message: string | undefined;
  submissions: number;
}) =>
  message === undefined ? null : (
    <p
      className="text-sm text-kumo-danger"
      id={id}
      key={submissions}
      role="alert"
    >
      {message}
    </p>
  );

const AudienceReachStatus = ({
  excludedListIds,
  excludedSegmentIds,
  listIds,
  organizationId,
  segmentIds,
}: {
  excludedListIds: readonly ListId[];
  excludedSegmentIds: readonly SegmentId[];
  listIds: readonly ListId[];
  organizationId: OrganizationId;
  segmentIds: readonly SegmentId[];
}) => {
  const count = useRecipientCount(organizationId, {
    excludedListIds,
    excludedSegmentIds,
    listIds,
    segmentIds,
  });

  if (listIds.length === 0 && segmentIds.length === 0) {
    return (
      <span className="text-xs text-kumo-subtle">Choose a list or segment</span>
    );
  }

  const overLimits =
    listIds.length > MAX_CAMPAIGN_LISTS ||
    excludedListIds.length > MAX_CAMPAIGN_LISTS ||
    segmentIds.length > MAX_CAMPAIGN_SEGMENTS ||
    excludedSegmentIds.length > MAX_CAMPAIGN_SEGMENTS;

  if (overLimits) {
    return (
      <span className="text-xs text-kumo-danger">
        Up to {MAX_CAMPAIGN_LISTS} lists and {MAX_CAMPAIGN_SEGMENTS} segments
      </span>
    );
  }

  if (failedToCount(count)) {
    return (
      <span
        className="inline-flex flex-wrap items-center gap-2 text-xs text-kumo-subtle outline-none"
        tabIndex={-1}
      >
        <span>Couldn’t count recipients</span>
        <TryAgain
          onRetry={() => count.refetch()}
          retrying={count.isFetching}
          size="xs"
        />
      </span>
    );
  }

  if (count.isPlaceholderData) {
    return (
      <span
        aria-live="polite"
        className="text-xs text-kumo-subtle tabular-nums opacity-60"
      >
        Counting recipients…
      </span>
    );
  }

  if (count.data === undefined) {
    return (
      <span aria-live="polite" className="text-xs text-kumo-subtle">
        Counting recipients…
      </span>
    );
  }

  if (count.data === 0) {
    return (
      <span
        aria-live="polite"
        className="text-xs font-medium text-kumo-strong tabular-nums"
      >
        Will reach 0 subscribed contacts
      </span>
    );
  }

  return (
    <span aria-live="polite" className="text-xs text-kumo-subtle tabular-nums">
      Will reach{" "}
      <strong className="font-medium text-kumo-strong">
        {formatCount(count.data)}
      </strong>{" "}
      subscribed {count.data === 1 ? "contact" : "contacts"}
    </span>
  );
};

/**
 * Unified Campaign `Audience` card: live deduplicated reach line in the header,
 * grouped virtualized `SearchablePicker` controls for **Send to** and **Exclude
 * (optional)** (up to 20 Lists + 10 Segments each, kept mutually disjoint),
 * selected square chips with `List` / `Segment` prefix, and the calm
 * `Segment-only consent boundary` banner when targeting Segments without Lists.
 */
export const AudienceCard = ({
  excludedListsField,
  excludedSegmentsField,
  lists,
  listsField,
  organizationId,
  segments,
  segmentsField,
}: {
  excludedListsField: AnyFieldApi;
  excludedSegmentsField: AnyFieldApi;
  lists: readonly List[];
  listsField: AnyFieldApi;
  organizationId: OrganizationId;
  segments: readonly Segment[];
  segmentsField: AnyFieldApi;
}) => {
  const sendToListIds: readonly string[] = listsField.state.value;
  const sendToSegmentIds: readonly string[] = segmentsField.state.value;
  const excludedListIds: readonly string[] = excludedListsField.state.value;

  const excludedSegmentIds: readonly string[] =
    excludedSegmentsField.state.value;

  const listsError = useFieldError(listsField);
  const segmentsError = useFieldError(segmentsField);
  const excludedListsError = useFieldError(excludedListsField);
  const excludedSegmentsError = useFieldError(excludedSegmentsField);

  const sendToErrorId = useId();
  const excludeErrorId = useId();

  const sendToError =
    listsError.message === undefined ? segmentsError : listsError;

  const excludeError =
    excludedListsError.message === undefined
      ? excludedSegmentsError
      : excludedListsError;

  const listById = useMemo(
    () => new Map<string, List>(lists.map((list) => [list.id, list])),
    [lists]
  );

  const segmentById = useMemo(
    () =>
      new Map<string, Segment>(
        segments.map((segment) => [segment.id, segment])
      ),
    [segments]
  );

  const sendToValues = useMemo(
    () => [
      ...sendToListIds.map(encodeListOption),
      ...sendToSegmentIds.map(encodeSegmentOption),
    ],
    [sendToListIds, sendToSegmentIds]
  );

  const excludeValues = useMemo(
    () => [
      ...excludedListIds.map(encodeListOption),
      ...excludedSegmentIds.map(encodeSegmentOption),
    ],
    [excludedListIds, excludedSegmentIds]
  );

  const sendToOptions = useMemo<readonly SearchablePickerOption[]>(() => {
    const options: SearchablePickerOption[] = [];

    for (const list of lists) {
      const excluded = excludedListIds.includes(list.id);

      options.push({
        detail: excluded
          ? "Excluded below"
          : formatCount(list.subscriptions.subscribed),
        group: "Lists",
        id: encodeListOption(list.id),
        label: list.name,
        searchText: `list ${list.name}`,
      });
    }

    for (const segment of segments) {
      const excluded = excludedSegmentIds.includes(segment.id);

      options.push({
        detail: excluded ? "Excluded below" : "Live rules",
        group: "Segments",
        id: encodeSegmentOption(segment.id),
        label: segment.name,
        searchText: `segment ${segment.name}`,
      });
    }

    return options;
  }, [excludedListIds, excludedSegmentIds, lists, segments]);

  const excludeOptions = useMemo<readonly SearchablePickerOption[]>(() => {
    const options: SearchablePickerOption[] = [];

    for (const list of lists) {
      if (sendToListIds.includes(list.id)) {
        continue;
      }

      options.push({
        detail: formatCount(list.subscriptions.subscribed),
        group: "Lists",
        id: encodeListOption(list.id),
        label: list.name,
        searchText: `list ${list.name}`,
      });
    }

    for (const segment of segments) {
      if (sendToSegmentIds.includes(segment.id)) {
        continue;
      }

      options.push({
        detail: "Live rules",
        group: "Segments",
        id: encodeSegmentOption(segment.id),
        label: segment.name,
        searchText: `segment ${segment.name}`,
      });
    }

    return options;
  }, [lists, segments, sendToListIds, sendToSegmentIds]);

  const toggleSendTo = (encoded: string) => {
    const { id, kind } = decodeAudienceOption(encoded);

    if (kind === "list") {
      const chosen = new Set(sendToListIds);
      const adding = !chosen.has(id);

      if (adding) {
        chosen.add(id);
      } else {
        chosen.delete(id);
      }

      listsField.handleChange(inOrder(lists, chosen));

      if (adding && excludedListIds.includes(id)) {
        excludedListsField.handleChange(
          excludedListIds.filter((other) => other !== id)
        );
      }

      return;
    }

    const chosen = new Set(sendToSegmentIds);
    const adding = !chosen.has(id);

    if (adding) {
      chosen.add(id);
    } else {
      chosen.delete(id);
    }

    segmentsField.handleChange(inOrder(segments, chosen));

    if (adding && excludedSegmentIds.includes(id)) {
      excludedSegmentsField.handleChange(
        excludedSegmentIds.filter((other) => other !== id)
      );
    }
  };

  const toggleExclude = (encoded: string) => {
    const { id, kind } = decodeAudienceOption(encoded);

    if (kind === "list") {
      const chosen = new Set(excludedListIds);

      if (chosen.has(id)) {
        chosen.delete(id);
      } else {
        chosen.add(id);
      }

      excludedListsField.handleChange(inOrder(lists, chosen));

      return;
    }

    const chosen = new Set(excludedSegmentIds);

    if (chosen.has(id)) {
      chosen.delete(id);
    } else {
      chosen.add(id);
    }

    excludedSegmentsField.handleChange(inOrder(segments, chosen));
  };

  const segmentOnly = sendToSegmentIds.length > 0 && sendToListIds.length === 0;

  return (
    <LayerCard>
      <LayerCard.Secondary className="flex-wrap justify-between gap-2">
        <span className="text-sm font-medium text-kumo-strong">Audience</span>
        <AudienceReachStatus
          excludedListIds={excludedListIds.map((id) => ListIdSchema.make(id))}
          excludedSegmentIds={excludedSegmentIds.map((id) =>
            SegmentIdSchema.make(id)
          )}
          listIds={sendToListIds.map((id) => ListIdSchema.make(id))}
          organizationId={organizationId}
          segmentIds={sendToSegmentIds.map((id) => SegmentIdSchema.make(id))}
        />
      </LayerCard.Secondary>

      <LayerCard.Primary className="flex flex-col gap-3.5 px-4 py-3.5">
        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-sm font-medium text-kumo-default">
              Send to
            </span>
            <SearchablePicker
              align="end"
              closeOnSelect={false}
              contentClassName="w-80"
              emptyMessage="No matching lists or segments"
              invalid={sendToError.message !== undefined}
              itemPlural="audiences"
              itemSingular="audience"
              label="Send to lists or segments"
              mode="multiple"
              onSelect={toggleSendTo}
              options={sendToOptions}
              searchPlaceholder="Search lists and segments…"
              trigger={
                <Button
                  aria-describedby={
                    sendToError.message === undefined
                      ? undefined
                      : sendToErrorId
                  }
                  aria-invalid={sendToError.message !== undefined || undefined}
                  data-invalid={
                    sendToError.message === undefined ? undefined : ""
                  }
                  icon={PlusIcon}
                  name={listsField.name}
                  size="sm"
                  type="button"
                  variant="secondary"
                >
                  Add list or segment
                </Button>
              }
              values={sendToValues}
            />
          </div>

          {sendToListIds.length === 0 && sendToSegmentIds.length === 0 ? (
            <p className="text-sm text-kumo-subtle">
              No lists or segments selected yet.
            </p>
          ) : (
            <div className="flex flex-wrap gap-1.5">
              {sendToListIds.map((id) => {
                const list = listById.get(id);

                if (list === undefined) {
                  return null;
                }

                return (
                  <AudienceChip
                    count={list.subscriptions.subscribed}
                    key={id}
                    kind="List"
                    name={list.name}
                    onRemove={() => toggleSendTo(encodeListOption(id))}
                  />
                );
              })}
              {sendToSegmentIds.map((id) => {
                const segment = segmentById.get(id);

                if (segment === undefined) {
                  return null;
                }

                return (
                  <AudienceChip
                    key={id}
                    kind="Segment"
                    name={segment.name}
                    onRemove={() => toggleSendTo(encodeSegmentOption(id))}
                  />
                );
              })}
            </div>
          )}

          <GroupError
            id={sendToErrorId}
            message={sendToError.message}
            submissions={sendToError.submissions}
          />
          {sendToListIds.length === 0 &&
          sendToSegmentIds.length === 0 ? null : (
            <p className="text-xs text-kumo-subtle">
              Reach deduplicates contacts across lists and segments and leaves
              out suppressed, opted-out, unsubscribed, and pending contacts, so
              it can be lower than raw list sizes.
            </p>
          )}
        </div>

        <div className="h-px bg-kumo-hairline" />

        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-sm font-medium text-kumo-default">
              Exclude{" "}
              <span className="font-normal text-kumo-subtle">(optional)</span>
            </span>
            <SearchablePicker
              align="end"
              closeOnSelect={false}
              contentClassName="w-80"
              disabled={excludeOptions.length === 0}
              emptyMessage="No matching lists or segments"
              invalid={excludeError.message !== undefined}
              itemPlural="audiences"
              itemSingular="audience"
              label="Exclude lists or segments"
              mode="multiple"
              onSelect={toggleExclude}
              options={excludeOptions}
              searchPlaceholder="Search lists and segments…"
              trigger={
                <Button
                  aria-describedby={
                    excludeError.message === undefined
                      ? undefined
                      : excludeErrorId
                  }
                  aria-invalid={excludeError.message !== undefined || undefined}
                  data-invalid={
                    excludeError.message === undefined ? undefined : ""
                  }
                  disabled={excludeOptions.length === 0}
                  icon={PlusIcon}
                  name={excludedListsField.name}
                  size="sm"
                  type="button"
                  variant="ghost"
                >
                  Exclude list or segment
                </Button>
              }
              values={excludeValues}
            />
          </div>

          {excludedListIds.length === 0 &&
          excludedSegmentIds.length === 0 ? null : (
            <div className="flex flex-wrap gap-1.5">
              {excludedListIds.map((id) => {
                const list = listById.get(id);

                if (list === undefined) {
                  return null;
                }

                return (
                  <AudienceChip
                    count={list.subscriptions.subscribed}
                    key={id}
                    kind="List"
                    name={list.name}
                    onRemove={() => toggleExclude(encodeListOption(id))}
                  />
                );
              })}
              {excludedSegmentIds.map((id) => {
                const segment = segmentById.get(id);

                if (segment === undefined) {
                  return null;
                }

                return (
                  <AudienceChip
                    key={id}
                    kind="Segment"
                    name={segment.name}
                    onRemove={() => toggleExclude(encodeSegmentOption(id))}
                  />
                );
              })}
            </div>
          )}

          <p className="text-xs text-kumo-subtle">
            Anyone on an excluded list (including previously unsubscribed or
            pending contacts) or matching an excluded segment won’t receive this
            campaign.
          </p>

          <GroupError
            id={excludeErrorId}
            message={excludeError.message}
            submissions={excludeError.submissions}
          />
        </div>

        {segmentOnly ? (
          <div className="flex items-start gap-2.5 rounded-lg border border-kumo-hairline bg-kumo-elevated px-3.5 py-2.5">
            <span className="flex h-lh shrink-0 items-center text-sm">
              <span
                aria-hidden="true"
                className="block size-2 rounded-xs bg-(--mq-block-ink)"
              />
            </span>
            <div className="min-w-0 text-sm">
              <p className="font-medium text-kumo-strong">
                Segment-only consent boundary
              </p>
              <p className="mt-0.5 text-pretty text-kumo-subtle">
                Only matched contacts with at least one subscribed list will
                receive this email. Clicking Unsubscribe records an
                organization-wide opt-out.
              </p>
            </div>
          </div>
        ) : null}
      </LayerCard.Primary>
    </LayerCard>
  );
};
