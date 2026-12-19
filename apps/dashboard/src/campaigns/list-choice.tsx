import { Button } from "@cloudflare/kumo";
import { MAX_CAMPAIGN_LISTS } from "@repo/domain";
import type { List, ListId, OrganizationId } from "@repo/domain";
import type { AnyFieldApi } from "@tanstack/react-form";
import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { failedWithoutRealData } from "../api.ts";
import { formatCount } from "../audience/format.ts";
import { useFieldError } from "../forms/field-error.tsx";
import { MinusIcon } from "../icons/icons.tsx";
import { SearchablePickerList } from "../layout/searchable-picker.tsx";
import type { SearchablePickerOption } from "../layout/searchable-picker.tsx";
import { CampaignBlock } from "./campaign-status.tsx";
import { useRecipientCount } from "./campaigns-api.ts";

const subscribed = (count: number) =>
  count === 0 ? "No one subscribed" : `${formatCount(count)} subscribed`;

const inListOrder = (lists: readonly List[], chosen: ReadonlySet<string>) =>
  lists.flatMap((list) => (chosen.has(list.id) ? [list.id] : []));

const SelectionSummary = ({
  count,
  onClear,
}: {
  count: number;
  onClear: () => void;
}) =>
  count === 0 ? null : (
    <div className="flex items-center justify-between text-xs text-kumo-subtle">
      <span className="tabular-nums">
        {formatCount(count)} {count === 1 ? "list" : "lists"} selected
      </span>
      <button
        className="cursor-pointer font-medium text-kumo-strong hover:underline focus-visible:outline-2 focus-visible:outline-kumo-focus"
        onClick={onClear}
        type="button"
      >
        Clear selection
      </button>
    </div>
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

/**
 * "Who gets it": a checklist of the Organization's Lists to send to, and
 * behind "Leave out a list", a checklist of the others to leave out. A List is
 * in one or the other, never both: ticking a left-out List to send to takes
 * it out of Leave out. With one List there's nothing to leave out, so the
 * button isn't there.
 */
export const ListChecklists = ({
  leaveOut,
  lists,
  sendTo,
}: {
  leaveOut: AnyFieldApi;
  lists: readonly List[];
  sendTo: AnyFieldApi;
}) => {
  const sendToIds: readonly string[] = sendTo.state.value;
  const leaveOutIds: readonly string[] = leaveOut.state.value;
  const [open, setOpen] = useState(leaveOutIds.length > 0);
  const justOpened = useRef(false);
  const leaveOutGroup = useRef<HTMLFieldSetElement>(null);
  const sendToError = useFieldError(sendTo);
  const leaveOutError = useFieldError(leaveOut);
  const sendToErrorId = useId();
  const leaveOutErrorId = useId();

  const others = useMemo(
    () => lists.filter((list) => !sendToIds.includes(list.id)),
    [lists, sendToIds]
  );

  const sendToOptions = useMemo<readonly SearchablePickerOption[]>(
    () =>
      lists.map((list) => ({
        detail: leaveOutIds.includes(list.id)
          ? "Left out below"
          : subscribed(list.subscriptions.subscribed),
        id: list.id,
        label: list.name,
      })),
    [leaveOutIds, lists]
  );

  const leaveOutOptions = useMemo<readonly SearchablePickerOption[]>(
    () =>
      others.map((list) => ({
        detail: subscribed(list.subscriptions.subscribed),
        id: list.id,
        label: list.name,
      })),
    [others]
  );

  // WARNING: "Leave out a list" leaves the page as it opens, so focus moves on purpose to what it opened; otherwise it drops to the page.
  useEffect(() => {
    if (!open || !justOpened.current) {
      return;
    }

    justOpened.current = false;

    const group = leaveOutGroup.current;

    (
      group?.querySelector<HTMLElement>('[role="combobox"]') ??
      group?.querySelector<HTMLElement>("legend")
    )?.focus();
  }, [open]);

  const toggleSendTo = (id: string) => {
    const chosen = new Set(sendToIds);
    const adding = !chosen.has(id);

    if (adding) {
      chosen.add(id);
    } else {
      chosen.delete(id);
    }

    sendTo.handleChange(inListOrder(lists, chosen));

    if (adding && leaveOutIds.includes(id)) {
      leaveOut.handleChange(leaveOutIds.filter((other) => other !== id));
    }
  };

  const toggleLeaveOut = (id: string) => {
    const chosen = new Set(leaveOutIds);

    if (chosen.has(id)) {
      chosen.delete(id);
    } else {
      chosen.add(id);
    }

    leaveOut.handleChange(inListOrder(lists, chosen));
  };

  let leaveOutPart: React.ReactNode = (
    <div>
      <Button
        icon={MinusIcon}
        onClick={() => {
          justOpened.current = true;
          setOpen(true);
        }}
        variant="secondary"
      >
        Leave out a list
      </Button>
    </div>
  );

  if (lists.length === 1) {
    leaveOutPart = null;
  } else if (open) {
    leaveOutPart = (
      <fieldset
        aria-describedby={
          leaveOutError.message === undefined ? undefined : leaveOutErrorId
        }
        className="flex flex-col gap-2"
        ref={leaveOutGroup}
      >
        <legend
          className="mb-0.5 text-base font-medium text-kumo-default outline-none"
          tabIndex={-1}
        >
          Leave out
        </legend>
        <p className="mb-1.5 text-sm text-pretty text-kumo-subtle">
          Anyone who is or was on these lists won’t get it, even if they’re on a
          list above.
        </p>
        {others.length === 0 ? (
          <p className="text-sm text-kumo-subtle">
            Every list is chosen above.
          </p>
        ) : (
          <div
            className="mq-pick gap-2 p-3"
            data-invalid={leaveOutError.message === undefined ? undefined : ""}
          >
            <SearchablePickerList
              emptyMessage="No matching lists"
              inputName={leaveOut.name}
              invalid={leaveOutError.message !== undefined}
              itemPlural="lists"
              itemSingular="list"
              label="Leave out lists"
              maxHeight={240}
              mode="multiple"
              onSelect={toggleLeaveOut}
              options={leaveOutOptions}
              searchPlaceholder="Search lists"
              values={leaveOutIds}
            />
            <SelectionSummary
              count={leaveOutIds.length}
              onClear={() => leaveOut.handleChange([])}
            />
          </div>
        )}
        <GroupError
          id={leaveOutErrorId}
          message={leaveOutError.message}
          submissions={leaveOutError.submissions}
        />
      </fieldset>
    );
  }

  return (
    <>
      <fieldset
        aria-describedby={
          sendToError.message === undefined ? undefined : sendToErrorId
        }
        className="flex flex-col gap-2"
      >
        <legend className="mb-2 text-base font-medium text-kumo-default">
          Send to
        </legend>
        <div
          className="mq-pick gap-2 p-3"
          data-invalid={sendToError.message === undefined ? undefined : ""}
        >
          <SearchablePickerList
            emptyMessage="No matching lists"
            inputName={sendTo.name}
            invalid={sendToError.message !== undefined}
            itemPlural="lists"
            itemSingular="list"
            label="Send to lists"
            maxHeight={240}
            mode="multiple"
            onSelect={toggleSendTo}
            options={sendToOptions}
            searchPlaceholder="Search lists"
            values={sendToIds}
          />
          <SelectionSummary
            count={sendToIds.length}
            onClear={() => sendTo.handleChange([])}
          />
        </div>
        <GroupError
          id={sendToErrorId}
          message={sendToError.message}
          submissions={sendToError.submissions}
        />
      </fieldset>
      {leaveOutPart}
    </>
  );
};

const Spinner = () => <span aria-hidden="true" className="mq-spin" />;

const contactsWouldGetIt = (count: number) => (
  <>
    <strong className="mq-reach-number">{formatCount(count)}</strong>{" "}
    {count === 1 ? "contact" : "contacts"} would get it now
  </>
);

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

/**
 * How many Contacts the Lists chosen reach now, under the checklists, from
 * the same count the send uses. While a change is counted, the last number
 * stays, dimmed and said to be counting; it's never shown as current. When
 * it can't be counted, the draft can still be saved.
 */
export const ReachLine = ({
  excludedListIds,
  listIds,
  lists,
  organizationId,
}: {
  excludedListIds: readonly ListId[];
  listIds: readonly ListId[];
  lists: readonly List[];
  organizationId: OrganizationId;
}) => {
  const count = useRecipientCount(organizationId, { excludedListIds, listIds });

  if (listIds.length === 0) {
    return null;
  }

  let mark: React.ReactNode = <span className="mq-reach-block" />;
  let main: React.ReactNode;
  let detail = "Counted again at the moment you send.";
  let action: React.ReactNode = null;
  let dimmed = false;

  const tooManySendTo = listIds.length > MAX_CAMPAIGN_LISTS;
  const tooManyExcluded = excludedListIds.length > MAX_CAMPAIGN_LISTS;

  if (tooManySendTo || tooManyExcluded) {
    mark = <CampaignBlock status="draft" />;
    main = (
      <strong className="font-medium text-kumo-strong">
        Too many lists chosen
      </strong>
    );

    if (tooManySendTo && tooManyExcluded) {
      detail = `Choose at most ${MAX_CAMPAIGN_LISTS} lists to send to and at most ${MAX_CAMPAIGN_LISTS} lists to leave out.`;
    } else if (tooManySendTo) {
      detail = `Choose at most ${MAX_CAMPAIGN_LISTS} lists to send to.`;
    } else {
      detail = `Choose at most ${MAX_CAMPAIGN_LISTS} lists to leave out.`;
    }
  } else if (failedToCount(count)) {
    mark = <CampaignBlock status="draft" />;
    main = (
      <span className="text-kumo-strong">
        Mailquilt couldn’t count who it goes to.
      </span>
    );
    detail =
      "Check your connection, then try again. You can still save the draft.";
    action = (
      <TryAgain
        className="self-center"
        onRetry={() => count.refetch()}
        retrying={count.isFetching}
      />
    );
  } else if (count.isPlaceholderData) {
    dimmed = true;
    mark = <Spinner />;
    main = contactsWouldGetIt(count.data ?? 0);
    detail = "Counting again for the lists you just changed…";
  } else if (count.data === undefined) {
    mark = <Spinner />;
    main = <span className="text-kumo-subtle">Counting who it goes to…</span>;
  } else if (count.data === 0) {
    const anyoneSubscribed = lists.some(
      (list) => listIds.includes(list.id) && list.subscriptions.subscribed > 0
    );

    mark = <CampaignBlock status="draft" />;
    main = (
      <strong className="font-medium text-kumo-strong">
        No one would get it now
      </strong>
    );
    detail = anyoneSubscribed
      ? "Everyone subscribed to these lists is or was on a list you leave out, stopped all marketing email, or has a suppressed address. You can save the draft, but it can’t be sent until someone would get it."
      : "No one is subscribed to these lists yet. You can save the draft, but it can’t be sent until someone is.";
  } else {
    main = contactsWouldGetIt(count.data);
  }

  return (
    <div
      aria-live="polite"
      className="mq-reach outline-none"
      data-dimmed={dimmed ? "" : undefined}
      tabIndex={-1}
    >
      <span className="mq-reach-mark">{mark}</span>
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <p className="mq-reach-main">{main}</p>
        <p className="text-sm leading-5 text-pretty text-kumo-subtle">
          {detail}
        </p>
      </div>
      {action}
    </div>
  );
};
