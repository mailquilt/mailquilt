import { Button, LinkButton } from "@cloudflare/kumo";
import { Drawer } from "@cloudflare/kumo/primitives/drawer";
import {
  isContactSnoozed,
  isSubscriptionActive,
  isSubscriptionConsentExpired,
} from "@repo/domain";
import type {
  Contact,
  ContactField,
  ContactFieldValue,
  ContactId,
  ContactTimelineItem,
  OrganizationId,
  SuppressionReason,
} from "@repo/domain";
import { DateTime, Predicate } from "effect";
import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

import { failedWithoutRealData, loadingFirstTime } from "../../api.ts";
import { QuiltStatusBlock, SquareChip } from "../../brand/quilt-block.tsx";
import { useT } from "../../i18n/i18n-context.tsx";
import type { NamespaceTranslator } from "../../i18n/namespaces.ts";
import { CaretDownIcon, CaretUpIcon, XIcon } from "../../icons/icons.tsx";
import {
  DESKTOP,
  isDesktopNow,
  isReachableFocusTarget,
} from "../../layout/dialog-helpers.ts";
import {
  EmptyState,
  LoadFailed,
  PatchLoader,
} from "../../layout/empty-state.tsx";
import { useContact, useContactTimeline } from "../audience-api.ts";
import { formatCount, formatDay } from "../format.ts";
import {
  STATUS_LABELS,
  StatusBlock,
  SUPPRESSION_REASON_LABELS,
} from "../subscription-status.tsx";
import { timelineItemTone } from "./contact-timeline-panel.tsx";

const SHEET_MOTION = "mq-sheet-motion";
const MAX_RECENT_ACTIVITY_ITEMS = 5;

const subscribeToDesktop = (onChange: () => void) => {
  const query = window.matchMedia(DESKTOP);
  query.addEventListener("change", onChange);

  return () => query.removeEventListener("change", onChange);
};

const isFalseWhilePrerendering = () => false;

const resolveFinalFocus = (target: HTMLElement | null) =>
  isReachableFocusTarget(target)
    ? target
    : document.querySelector<HTMLElement>("#main");

const formatFullDay = (value: DateTime.Utc) =>
  DateTime.toDate(value).toLocaleDateString("en-US", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });

const readStringField = (
  fields: Readonly<Record<string, ContactFieldValue>>,
  key: string
) => {
  const value = fields[key];

  if (!Predicate.isString(value)) {
    return "";
  }

  return value.trim();
};

/** Derives a human display name from common custom fields (`first_name`, `last_name`, `name`, `full_name`) when present. */
export const contactDisplayName = (contact: Contact) => {
  const first = readStringField(contact.fields, "first_name");
  const last = readStringField(contact.fields, "last_name");

  if (first !== "" || last !== "") {
    return [first, last].filter((part) => part !== "").join(" ");
  }

  const full =
    readStringField(contact.fields, "full_name") ||
    readStringField(contact.fields, "name");

  return full === "" ? null : full;
};

/** Resolves the primary status label and quilt tone for a Contact header. */
export const contactPrimaryStatus = (
  contact: Contact,
  now: DateTime.Utc = DateTime.nowUnsafe(),
  t?: NamespaceTranslator<"audience">
) => {
  if (contact.optedOutAt !== null) {
    return {
      label: t ? t("contactDetailDeliverabilityOptedOut") : "Opted out",
      tone: "pale" as const,
    };
  }

  if (isContactSnoozed(contact, now) && contact.snoozedUntil !== null) {
    const date = formatFullDay(contact.snoozedUntil);

    return {
      label: t
        ? t("contactDetailEmailPrefsSnoozedChip", { date })
        : `Snoozed until ${date}`,
      tone: "warn" as const,
    };
  }

  if (contact.subscriptions.some((sub) => isSubscriptionActive(sub, now))) {
    return {
      label: t ? t("statusSubscribed") : "Subscribed",
      tone: "ink" as const,
    };
  }

  if (
    contact.subscriptions.some(
      (sub) =>
        sub.status === "subscribed" && isSubscriptionConsentExpired(sub, now)
    )
  ) {
    return {
      label: t
        ? t("contactDetailDeliverabilityConsentExpired")
        : "Consent expired",
      tone: "danger" as const,
    };
  }

  if (contact.subscriptions.some((sub) => sub.status === "pending")) {
    return {
      label: t ? t("statusPending") : "Pending",
      tone: "slot" as const,
    };
  }

  if (contact.subscriptions.some((sub) => sub.status === "unsubscribed")) {
    return {
      label: t ? t("statusUnsubscribed") : "Unsubscribed",
      tone: "pale" as const,
    };
  }

  return {
    label: t ? t("contactDetailDeliverabilityNoLists") : "No lists",
    tone: "grey" as const,
  };
};

const suppressionExclusionSentence = (reason: SuppressionReason) =>
  reason === "manual" || reason === "unsubscribed"
    ? "Excluded from campaigns and automations."
    : "Excluded from all sends.";

const withSentLead = (sentPart: string | null, detail: string) =>
  sentPart === null ? detail : `${sentPart}. ${detail}`;

const pausedOrExpiredSummary = (
  contact: Contact,
  now: DateTime.Utc,
  sentPart: string | null,
  t?: NamespaceTranslator<"audience">
) => {
  if (isContactSnoozed(contact, now) && contact.snoozedUntil !== null) {
    const date = formatFullDay(contact.snoozedUntil);

    const snoozeDesc = t
      ? t("contactDetailEmailPrefsSnoozedDesc", { date })
      : `Marketing campaigns and automations skip this contact until ${date}. Transactional messages still send.`;

    return withSentLead(sentPart, snoozeDesc);
  }

  const hasExpiredOnly =
    !contact.subscriptions.some((sub) => isSubscriptionActive(sub, now)) &&
    contact.subscriptions.some(
      (sub) =>
        sub.status === "subscribed" && isSubscriptionConsentExpired(sub, now)
    );

  if (!hasExpiredOnly) {
    return null;
  }

  const expiredDesc = t
    ? t("contactDetailStatusConsentExpired")
    : "Implied consent expired. Excluded from marketing sends.";

  return withSentLead(sentPart, expiredDesc);
};

/** Builds a concise, truthful engagement and suppression summary from real Contact fields. */
export const contactSummarySentence = (
  contact: Contact,
  now: DateTime.Utc = DateTime.nowUnsafe(),
  t?: NamespaceTranslator<"audience">
) => {
  const { clicked, opened, sent } = contact.engagement;

  const sentPart =
    sent === 0
      ? null
      : `${formatCount(sent)} ${sent === 1 ? "campaign" : "campaigns"} sent`;

  if (contact.suppression !== null) {
    const reason =
      SUPPRESSION_REASON_LABELS[contact.suppression.reason].toLowerCase();

    const suppressionPart = `${reason} on ${formatFullDay(contact.suppression.createdAt)}`;

    const lead =
      sentPart === null
        ? `${suppressionPart.charAt(0).toUpperCase()}${suppressionPart.slice(1)}.`
        : `${sentPart}, ${suppressionPart}.`;

    return `${lead} ${suppressionExclusionSentence(contact.suppression.reason)}`;
  }

  if (contact.optedOutAt !== null) {
    const optedOutPart = `opted out on ${formatFullDay(contact.optedOutAt)}`;

    const lead =
      sentPart === null
        ? `Opted out on ${formatFullDay(contact.optedOutAt)}.`
        : `${sentPart}, ${optedOutPart}.`;

    return `${lead} Excluded from campaigns and automations.`;
  }

  const marketingPauseSummary = pausedOrExpiredSummary(
    contact,
    now,
    sentPart,
    t
  );

  if (marketingPauseSummary !== null) {
    return marketingPauseSummary;
  }

  if (sent === 0) {
    return "No campaigns sent yet, no suppressions.";
  }

  const parts = [sentPart];

  if (clicked > 0) {
    parts.push(`${formatCount(clicked)} ${clicked === 1 ? "click" : "clicks"}`);
  } else if (opened > 0) {
    parts.push(`${formatCount(opened)} ${opened === 1 ? "open" : "opens"}`);
  }

  parts.push("no suppressions");

  return `${parts.filter((part) => part !== null).join(", ")}.`;
};

const formatFieldValue = (value: ContactFieldValue) => {
  if (Predicate.isBoolean(value)) {
    return value ? "Yes" : "No";
  }

  if (Predicate.isNumber(value)) {
    return value.toLocaleString("en");
  }

  return value;
};

const isEmptyFieldValue = (value: ContactFieldValue | undefined) =>
  value === undefined || (Predicate.isString(value) && value.trim() === "");

const NAME_FIELD_KEYS = new Set([
  "first_name",
  "full_name",
  "last_name",
  "name",
]);

const humanizeFieldKey = (key: string) => {
  const spaced = key.replaceAll("_", " ").trim();

  if (spaced === "") {
    return key;
  }

  return `${spaced.charAt(0).toUpperCase()}${spaced.slice(1)}`;
};

interface DetailEntry {
  readonly key: string;
  readonly label: string;
  readonly value: string;
}

const buildDetailEntries = (
  contact: Contact,
  customFields: readonly ContactField[],
  now: DateTime.Utc = DateTime.nowUnsafe(),
  t?: NamespaceTranslator<"audience">
) => {
  const entries: DetailEntry[] = [];

  if (contact.suppression !== null) {
    entries.push(
      {
        key: "__suppression_reason",
        label: "Suppression",
        value: SUPPRESSION_REASON_LABELS[contact.suppression.reason],
      },
      {
        key: "__suppressed_at",
        label: "Suppressed on",
        value: formatFullDay(contact.suppression.createdAt),
      }
    );
  }

  if (contact.optedOutAt !== null) {
    entries.push({
      key: "__opted_out_at",
      label: "Opted out",
      value: formatFullDay(contact.optedOutAt),
    });
  }

  if (isContactSnoozed(contact, now) && contact.snoozedUntil !== null) {
    const date = formatFullDay(contact.snoozedUntil);

    entries.push({
      key: "__snoozed_until",
      label: t ? t("consentActionSnoozed") : "Paused marketing emails",
      value: t
        ? t("contactDetailEmailPrefsSnoozedChip", { date })
        : `Snoozed until ${date}`,
    });
  }

  const labelsByKey = new Map(
    customFields.map((field) => [field.key, field.name])
  );

  const seenKeys = new Set<string>();

  for (const field of customFields) {
    if (!Object.hasOwn(contact.fields, field.key)) {
      continue;
    }

    const raw = contact.fields[field.key];

    if (isEmptyFieldValue(raw) || raw === undefined) {
      continue;
    }

    seenKeys.add(field.key);
    entries.push({
      key: field.key,
      label: field.name,
      value: formatFieldValue(raw),
    });
  }

  for (const [key, raw] of Object.entries(contact.fields)) {
    if (
      seenKeys.has(key) ||
      NAME_FIELD_KEYS.has(key) ||
      isEmptyFieldValue(raw)
    ) {
      continue;
    }

    entries.push({
      key,
      label: labelsByKey.get(key) ?? humanizeFieldKey(key),
      value: formatFieldValue(raw),
    });
  }

  return entries;
};

const activityRowTitle = (item: ContactTimelineItem) => {
  if (item.kind === "contact_event") {
    return item.eventName;
  }

  if (item.kind === "transactional_sent" && item.subject.trim() !== "") {
    return `${item.title} “${item.subject}”`;
  }

  if (
    (item.kind === "campaign_sent" ||
      item.kind === "email_opened" ||
      item.kind === "link_clicked" ||
      item.kind === "bounced" ||
      item.kind === "complained" ||
      item.kind === "unsubscribed") &&
    item.campaignSubject !== null &&
    item.campaignSubject.trim() !== "" &&
    !item.title.includes(item.campaignSubject)
  ) {
    return `${item.title} “${item.campaignSubject}”`;
  }

  return item.title;
};

const formatDrawerSubtitle = (contact: Contact | null | undefined) => {
  if (contact === null || contact === undefined) {
    return null;
  }

  const displayName = contactDisplayName(contact);

  if (displayName === null) {
    return `Added ${formatFullDay(contact.createdAt)}`;
  }

  return `${displayName}, added ${formatFullDay(contact.createdAt)}`;
};

const DrawerHeader = ({
  closeRef,
  displayedContact,
  nextButtonRef,
  nextContactId,
  onStep,
  previousButtonRef,
  previousContactId,
  titleId,
}: {
  readonly closeRef: React.RefObject<HTMLButtonElement | null>;
  readonly displayedContact: Contact | null | undefined;
  readonly nextButtonRef: React.RefObject<HTMLButtonElement | null>;
  readonly nextContactId: ContactId | undefined;
  readonly onStep: (
    direction: "next" | "previous",
    targetId: ContactId
  ) => void;
  readonly previousButtonRef: React.RefObject<HTMLButtonElement | null>;
  readonly previousContactId: ContactId | undefined;
  readonly titleId: string;
}) => {
  const t = useT("audience");
  const now = DateTime.nowUnsafe();

  const showRowStepper =
    previousContactId !== undefined || nextContactId !== undefined;

  const status = displayedContact
    ? contactPrimaryStatus(displayedContact, now, t)
    : null;

  const subtitle = formatDrawerSubtitle(displayedContact);

  return (
    <div className="shrink-0 border-b border-kumo-hairline bg-kumo-base px-5 py-4 max-sm:px-4 max-sm:pt-3 max-sm:pb-3.5">
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2 pt-0.5">
          {status === null ? null : (
            <span className="inline-flex items-center gap-2 text-sm font-medium text-kumo-strong">
              <QuiltStatusBlock tone={status.tone} />
              <span>{status.label}</span>
            </span>
          )}
          {displayedContact?.suppression ? (
            <SquareChip tone="warn">
              Suppressed:{" "}
              {SUPPRESSION_REASON_LABELS[
                displayedContact.suppression.reason
              ].toLowerCase()}
            </SquareChip>
          ) : null}
          {displayedContact && displayedContact.addressFlags.length > 0 ? (
            <SquareChip>Flagged</SquareChip>
          ) : null}
        </div>

        <div className="-mt-0.5 -mr-1 flex shrink-0 items-center gap-1">
          {showRowStepper ? (
            <>
              <button
                aria-label="Previous contact"
                className="mq-press flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-lg text-kumo-subtle hover:bg-kumo-tint hover:text-kumo-strong focus-visible:outline-2 focus-visible:outline-kumo-focus disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-kumo-subtle max-sm:size-10 pointer-coarse:size-10"
                disabled={previousContactId === undefined}
                onClick={() => {
                  if (previousContactId !== undefined) {
                    onStep("previous", previousContactId);
                  }
                }}
                ref={previousButtonRef}
                title="Previous contact"
                type="button"
              >
                <CaretUpIcon aria-hidden="true" className="size-4" />
              </button>
              <button
                aria-label="Next contact"
                className="mq-press flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-lg text-kumo-subtle hover:bg-kumo-tint hover:text-kumo-strong focus-visible:outline-2 focus-visible:outline-kumo-focus disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-kumo-subtle max-sm:size-10 pointer-coarse:size-10"
                disabled={nextContactId === undefined}
                onClick={() => {
                  if (nextContactId !== undefined) {
                    onStep("next", nextContactId);
                  }
                }}
                ref={nextButtonRef}
                title="Next contact"
                type="button"
              >
                <CaretDownIcon aria-hidden="true" className="size-4" />
              </button>
              <span
                aria-hidden="true"
                className="mx-0.5 h-4 w-px bg-kumo-hairline"
              />
            </>
          ) : null}

          <Drawer.Close
            aria-label="Close contact inspector"
            className="mq-press flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-lg text-kumo-subtle hover:bg-kumo-tint hover:text-kumo-strong focus-visible:outline-2 focus-visible:outline-kumo-focus max-sm:size-10 pointer-coarse:size-10"
            ref={closeRef}
          >
            <XIcon aria-hidden="true" className="size-4" />
          </Drawer.Close>
        </div>
      </div>

      <h2
        className="mt-2 font-display text-display-xs font-semibold [overflow-wrap:anywhere] text-kumo-strong"
        id={titleId}
      >
        {displayedContact ? displayedContact.email : "Contact details"}
      </h2>
      {subtitle === null ? null : (
        <p className="mt-1 text-sm text-kumo-subtle">{subtitle}</p>
      )}
    </div>
  );
};

const RecentActivitySection = ({
  contactId,
  enabled,
  organizationId,
}: {
  readonly contactId: ContactId;
  readonly enabled: boolean;
  readonly organizationId: OrganizationId;
}) => {
  const timelineQuery = useContactTimeline(
    organizationId,
    contactId,
    "all",
    enabled
  );

  const items = useMemo(
    () =>
      (timelineQuery.data?.pages.flatMap((page) => page.items) ?? []).slice(
        0,
        MAX_RECENT_ACTIVITY_ITEMS
      ),
    [timelineQuery.data]
  );

  let content: React.ReactNode;

  if (timelineQuery.isPending) {
    content = (
      <div className="flex items-center gap-2 py-3 text-sm text-kumo-subtle">
        <PatchLoader />
        <span>Loading recent activity…</span>
      </div>
    );
  } else if (timelineQuery.isError && items.length === 0) {
    content = (
      <div className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm text-kumo-subtle">
        <span>Recent activity didn’t load.</span>
        <Button
          onClick={() => {
            void timelineQuery.refetch();
          }}
          size="sm"
          type="button"
          variant="secondary"
        >
          Try again
        </Button>
      </div>
    );
  } else if (items.length === 0) {
    content = (
      <p className="text-sm text-kumo-subtle">No activity recorded yet.</p>
    );
  } else {
    content = (
      <ol aria-label="Recent activity" className="flex flex-col gap-2.5">
        {items.map((item) => (
          <li
            className="flex items-start justify-between gap-3 text-sm"
            key={item.id}
          >
            <span className="flex min-w-0 items-start gap-2 text-kumo-default">
              <span className="flex h-lh shrink-0 items-center">
                <QuiltStatusBlock tone={timelineItemTone(item)} />
              </span>
              <span className="min-w-0 break-words">
                {activityRowTitle(item)}
              </span>
            </span>
            <time
              className="shrink-0 text-xs leading-5 text-kumo-subtle tabular-nums"
              dateTime={DateTime.formatIso(item.occurredAt)}
            >
              {formatDay(item.occurredAt)}
            </time>
          </li>
        ))}
      </ol>
    );
  }

  return (
    <section className="flex flex-col gap-2.5 border-t border-kumo-hairline pt-4">
      <h3 className="text-sm font-semibold text-kumo-strong">
        Recent activity
      </h3>
      {content}
    </section>
  );
};

const ContactDrawerDetails = ({
  contact,
  customFields,
  open,
  organizationId,
}: {
  readonly contact: Contact;
  readonly customFields: readonly ContactField[];
  readonly open: boolean;
  readonly organizationId: OrganizationId;
}) => {
  const t = useT("audience");
  const now = DateTime.nowUnsafe();

  const details = useMemo(
    () => buildDetailEntries(contact, customFields, now, t),
    [contact, customFields, now, t]
  );

  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm leading-relaxed text-kumo-subtle">
        {contactSummarySentence(contact, now, t)}
      </p>

      <section className="flex flex-col gap-2.5 border-t border-kumo-hairline pt-4">
        <h3 className="text-sm font-semibold text-kumo-strong">Lists</h3>
        {contact.subscriptions.length === 0 ? (
          <p className="text-sm text-kumo-subtle">Not in any lists yet.</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {contact.subscriptions.map((subscription) => {
              const expired =
                subscription.status === "subscribed" &&
                isSubscriptionConsentExpired(subscription, now);

              return (
                <li
                  className="flex items-baseline justify-between gap-3 text-sm"
                  key={subscription.listId}
                >
                  <span className="flex min-w-0 items-center gap-2 text-kumo-default">
                    {expired ? (
                      <QuiltStatusBlock tone="danger" />
                    ) : (
                      <StatusBlock status={subscription.status} />
                    )}
                    <span className="min-w-0 break-words">
                      {subscription.listName}
                    </span>
                  </span>
                  <span className="shrink-0 text-xs text-kumo-subtle tabular-nums">
                    {expired
                      ? t("contactDetailSubExpiredChip")
                      : STATUS_LABELS[subscription.status]}{" "}
                    {formatDay(subscription.updatedAt)}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section className="flex flex-col gap-2.5 border-t border-kumo-hairline pt-4">
        <h3 className="text-sm font-semibold text-kumo-strong">Tags</h3>
        {contact.tags.length === 0 ? (
          <p className="text-sm text-kumo-subtle">No tags assigned.</p>
        ) : (
          <div className="flex flex-wrap gap-1.5">
            {contact.tags.map((tag) => (
              <SquareChip key={tag.id}>{tag.name}</SquareChip>
            ))}
          </div>
        )}
      </section>

      <section className="flex flex-col gap-2.5 border-t border-kumo-hairline pt-4">
        <h3 className="text-sm font-semibold text-kumo-strong">Details</h3>
        {details.length === 0 ? (
          <p className="text-sm text-kumo-subtle">No custom fields set.</p>
        ) : (
          <dl className="grid grid-cols-2 gap-x-4 gap-y-3">
            {details.map((entry) => (
              <div className="min-w-0" key={entry.key}>
                <dt className="text-xs text-kumo-subtle">{entry.label}</dt>
                <dd className="mt-0.5 text-sm font-medium break-words text-kumo-strong">
                  {entry.value}
                </dd>
              </div>
            ))}
          </dl>
        )}
      </section>

      <RecentActivitySection
        contactId={contact.id}
        enabled={open}
        organizationId={organizationId}
      />
    </div>
  );
};

const ContactDrawerFrame = ({
  body,
  closeRef,
  displayedContact,
  editButtonRef,
  nextButtonRef,
  nextContactId,
  onEditContact,
  onStep,
  previousButtonRef,
  previousContactId,
  titleId,
}: {
  readonly body: React.ReactNode;
  readonly closeRef: React.RefObject<HTMLButtonElement | null>;
  readonly displayedContact: Contact | null | undefined;
  readonly editButtonRef: React.RefObject<HTMLButtonElement | null>;
  readonly nextButtonRef: React.RefObject<HTMLButtonElement | null>;
  readonly nextContactId: ContactId | undefined;
  readonly onEditContact: (
    contact: Contact,
    trigger: HTMLButtonElement | null
  ) => void;
  readonly onStep: (
    direction: "next" | "previous",
    targetId: ContactId
  ) => void;
  readonly previousButtonRef: React.RefObject<HTMLButtonElement | null>;
  readonly previousContactId: ContactId | undefined;
  readonly titleId: string;
}) => (
  <>
    <DrawerHeader
      closeRef={closeRef}
      displayedContact={displayedContact}
      nextButtonRef={nextButtonRef}
      nextContactId={nextContactId}
      onStep={onStep}
      previousButtonRef={previousButtonRef}
      previousContactId={previousContactId}
      titleId={titleId}
    />

    <Drawer.Content className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain px-5 pt-4 pb-6 max-sm:px-4 max-sm:pt-3.5 max-sm:pb-5">
      {body}
    </Drawer.Content>

    {displayedContact ? (
      <div className="flex shrink-0 items-center justify-end gap-2.5 border-t border-kumo-hairline bg-kumo-base px-5 py-3.5 max-sm:flex-col-reverse max-sm:items-stretch max-sm:px-4 max-sm:pb-sheet-bottom">
        <Button
          className="max-sm:h-11 max-sm:w-full max-sm:justify-center"
          onClick={() => onEditContact(displayedContact, editButtonRef.current)}
          ref={editButtonRef}
          type="button"
          variant="secondary"
        >
          Edit contact
        </Button>
        <LinkButton
          className="max-sm:h-11 max-sm:w-full max-sm:justify-center"
          href={`/contacts/${displayedContact.id}`}
          variant="primary"
        >
          Open full profile
        </LinkButton>
      </div>
    ) : null}
  </>
);

const OffPageContactDrawerContent = ({
  closeRef,
  contactId,
  customFields,
  editButtonRef,
  nextButtonRef,
  nextContactId,
  onEditContact,
  onResolvedContact,
  onStep,
  open,
  organizationId,
  previousButtonRef,
  previousContactId,
  titleId,
}: {
  readonly closeRef: React.RefObject<HTMLButtonElement | null>;
  readonly contactId: ContactId;
  readonly customFields: readonly ContactField[];
  readonly editButtonRef: React.RefObject<HTMLButtonElement | null>;
  readonly nextButtonRef: React.RefObject<HTMLButtonElement | null>;
  readonly nextContactId: ContactId | undefined;
  readonly onEditContact: (
    contact: Contact,
    trigger: HTMLButtonElement | null
  ) => void;
  readonly onResolvedContact: (contact: Contact | null) => void;
  readonly onStep: (
    direction: "next" | "previous",
    targetId: ContactId
  ) => void;
  readonly open: boolean;
  readonly organizationId: OrganizationId;
  readonly previousButtonRef: React.RefObject<HTMLButtonElement | null>;
  readonly previousContactId: ContactId | undefined;
  readonly titleId: string;
}) => {
  const contactQuery = useContact(organizationId, contactId, open);
  const resolved = contactQuery.data;

  useEffect(() => {
    if (resolved !== undefined) {
      onResolvedContact(resolved);
    }
  }, [onResolvedContact, resolved]);

  let body: React.ReactNode;

  if (loadingFirstTime(contactQuery)) {
    body = (
      <div className="flex flex-col items-center justify-center py-10">
        <PatchLoader />
        <span className="sr-only">Loading contact details</span>
      </div>
    );
  } else if (
    failedWithoutRealData({
      data: contactQuery.data,
      errorUpdatedAt: contactQuery.errorUpdatedAt,
      isError: contactQuery.isError,
      isPlaceholderData: contactQuery.isPlaceholderData,
    })
  ) {
    body = (
      <LoadFailed
        onRetry={() => {
          void contactQuery.refetch();
        }}
        retrying={contactQuery.isFetching}
        title="Contact details didn’t load"
      />
    );
  } else if (resolved === null || resolved === undefined) {
    body = (
      <EmptyState
        description="No contact with that ID exists in this organization."
        icon="slot"
        title="Contact not found"
      />
    );
  } else {
    body = (
      <ContactDrawerDetails
        contact={resolved}
        customFields={customFields}
        open={open}
        organizationId={organizationId}
      />
    );
  }

  return (
    <ContactDrawerFrame
      body={body}
      closeRef={closeRef}
      displayedContact={resolved}
      editButtonRef={editButtonRef}
      nextButtonRef={nextButtonRef}
      nextContactId={nextContactId}
      onEditContact={onEditContact}
      onStep={onStep}
      previousButtonRef={previousButtonRef}
      previousContactId={previousContactId}
      titleId={titleId}
    />
  );
};

const syncRetainedContact = ({
  contactId,
  open,
  pageContact,
  retainedContact,
}: {
  readonly contactId: ContactId | undefined;
  readonly open: boolean;
  readonly pageContact: Contact | undefined;
  readonly retainedContact: Contact | null;
}) => {
  if (!open) {
    return retainedContact;
  }

  if (pageContact !== undefined) {
    return pageContact;
  }

  return retainedContact !== null && retainedContact.id !== contactId
    ? null
    : retainedContact;
};

/**
 * URL-synced Contact quick-inspect overlay drawer (`Drawer.Root`).
 * Flush-right slide-over on `>= 40rem` desktop and swipeable bottom sheet on
 * `< 40rem` phones, sharing `TransactionalInspector`'s header controls (`^ v | ×`),
 * exit retention, `z-55`/`z-56` layering below modal dialogs, and focus restoration.
 */
export const ContactQuickInspectDrawer = ({
  blockedByDialog = false,
  contactId,
  customFields,
  nextContactId,
  onClose,
  onEditContact,
  onSelectContact,
  organizationId,
  pageContact,
  previousContactId,
  returnFocusRef,
}: {
  readonly blockedByDialog?: boolean;
  readonly contactId: ContactId | undefined;
  readonly customFields: readonly ContactField[];
  readonly nextContactId: ContactId | undefined;
  readonly onClose: () => void;
  readonly onEditContact: (
    contact: Contact,
    trigger: HTMLButtonElement | null
  ) => void;
  readonly onSelectContact: (contactId: ContactId) => void;
  readonly organizationId: OrganizationId;
  readonly pageContact: Contact | undefined;
  readonly previousContactId: ContactId | undefined;
  readonly returnFocusRef: React.RefObject<HTMLElement | null>;
}) => {
  const open = contactId !== undefined;
  const titleId = useId();
  const popupRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const previousButtonRef = useRef<HTMLButtonElement>(null);
  const nextButtonRef = useRef<HTMLButtonElement>(null);
  const editButtonRef = useRef<HTMLButtonElement>(null);
  const lastStepDirectionRef = useRef<"next" | "previous" | null>(null);

  const [retainedContact, setRetainedContact] = useState<Contact | null>(null);

  const isDesktopWidth = useSyncExternalStore(
    subscribeToDesktop,
    isDesktopNow,
    isFalseWhilePrerendering
  );

  const [openedOnDesktop, setOpenedOnDesktop] = useState<boolean | null>(null);

  if (open && openedOnDesktop === null) {
    setOpenedOnDesktop(isDesktopWidth);
  }

  const nextRetained = syncRetainedContact({
    contactId,
    open,
    pageContact,
    retainedContact,
  });

  if (nextRetained !== retainedContact) {
    setRetainedContact(nextRetained);
  }

  const isDesktop = openedOnDesktop ?? isDesktopWidth;

  useEffect(() => {
    const direction = lastStepDirectionRef.current;

    if (!open || direction === null) {
      return;
    }

    lastStepDirectionRef.current = null;

    if (direction === "previous" && previousContactId === undefined) {
      (nextContactId === undefined
        ? closeRef.current
        : nextButtonRef.current
      )?.focus();
    } else if (direction === "next" && nextContactId === undefined) {
      (previousContactId === undefined
        ? closeRef.current
        : previousButtonRef.current
      )?.focus();
    }
  }, [nextContactId, open, previousContactId]);

  const handleStep = (direction: "next" | "previous", targetId: ContactId) => {
    lastStepDirectionRef.current = direction;
    onSelectContact(targetId);
  };

  const handleDrawerOpenChange = (
    nextOpen: boolean,
    details: {
      readonly cancel: () => void;
      readonly event?: { readonly defaultPrevented?: boolean };
      readonly reason: string;
    }
  ) => {
    const blockedByEscape =
      details.reason === "escape-key" &&
      details.event?.defaultPrevented === true;

    if (!nextOpen && (blockedByDialog || blockedByEscape)) {
      details.cancel();

      return;
    }

    if (!nextOpen) {
      onClose();
    }
  };

  let innerContent: React.ReactNode = null;

  if (open && pageContact === undefined && contactId !== undefined) {
    innerContent = (
      <OffPageContactDrawerContent
        closeRef={closeRef}
        contactId={contactId}
        customFields={customFields}
        editButtonRef={editButtonRef}
        nextButtonRef={nextButtonRef}
        nextContactId={nextContactId}
        onEditContact={onEditContact}
        onResolvedContact={setRetainedContact}
        onStep={handleStep}
        open={open}
        organizationId={organizationId}
        previousButtonRef={previousButtonRef}
        previousContactId={previousContactId}
        titleId={titleId}
      />
    );
  } else {
    const displayedContact = open ? pageContact : retainedContact;

    innerContent = (
      <ContactDrawerFrame
        body={
          displayedContact ? (
            <ContactDrawerDetails
              contact={displayedContact}
              customFields={customFields}
              open={open}
              organizationId={organizationId}
            />
          ) : null
        }
        closeRef={closeRef}
        displayedContact={displayedContact}
        editButtonRef={editButtonRef}
        nextButtonRef={nextButtonRef}
        nextContactId={nextContactId}
        onEditContact={onEditContact}
        onStep={handleStep}
        previousButtonRef={previousButtonRef}
        previousContactId={previousContactId}
        titleId={titleId}
      />
    );
  }

  return (
    <Drawer.Root
      onOpenChange={handleDrawerOpenChange}
      onOpenChangeComplete={(isOpen) => {
        if (!isOpen) {
          setOpenedOnDesktop(null);
          setRetainedContact(null);
        }
      }}
      open={open}
      swipeDirection={isDesktop ? "right" : "down"}
    >
      <Drawer.Portal>
        <Drawer.Backdrop
          className={`fixed inset-0 z-55 bg-(--mq-scrim) transition-opacity data-[ending-style]:opacity-0 data-[starting-style]:opacity-0 ${SHEET_MOTION}`}
        />
        <Drawer.Viewport
          className={
            isDesktop
              ? "fixed inset-0 z-56 flex justify-end"
              : "fixed inset-0 z-56 flex items-end"
          }
        >
          <Drawer.Popup
            aria-labelledby={titleId}
            className={
              isDesktop
                ? `mq-sheet-popup fixed inset-y-0 right-0 flex w-[min(480px,100vw)] [transform:translate3d(var(--drawer-swipe-movement-x,0px),0,0)] flex-col border-l border-kumo-line bg-kumo-base shadow-sheet outline-none data-[ending-style]:[transform:translate3d(100%,0,0)] data-[starting-style]:[transform:translate3d(100%,0,0)] ${SHEET_MOTION}`
                : `mq-sheet-popup flex max-h-[86dvh] w-full [transform:translate3d(0,var(--drawer-swipe-movement-y,0px),0)] flex-col overflow-hidden rounded-t-2xl bg-kumo-base shadow-sheet outline-none data-[ending-style]:[transform:translate3d(0,100%,0)] data-[starting-style]:[transform:translate3d(0,100%,0)] ${SHEET_MOTION}`
            }
            finalFocus={() => resolveFinalFocus(returnFocusRef.current)}
            initialFocus={() =>
              isDesktop ? closeRef.current : popupRef.current
            }
            ref={popupRef}
          >
            {isDesktop ? null : (
              <span
                aria-hidden="true"
                className="mx-auto mt-2 block h-1 w-9 shrink-0 rounded-full bg-kumo-line"
              />
            )}
            {innerContent}
          </Drawer.Popup>
        </Drawer.Viewport>
      </Drawer.Portal>
    </Drawer.Root>
  );
};
