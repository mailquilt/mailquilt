import {
  Badge,
  Banner,
  Breadcrumbs,
  Button,
  DropdownMenu,
  InlineCopyText,
  LayerCard,
  LinkButton,
  Tabs,
} from "@cloudflare/kumo";
import type {
  AddressFlag,
  ConsentEvent,
  Contact,
  ContactEvent,
  ContactField,
  ContactFieldValue,
  ContactId,
  ContactSuppression,
  EventId,
  List,
  ListId,
  Organization,
  Subscription,
  SuppressionReason,
  Tag,
} from "@repo/domain";
import {
  ADDRESS_VERIFICATION_CACHE_DAYS,
  splitEmailAddress,
} from "@repo/domain";
import { Link, useNavigate } from "@tanstack/react-router";
import { DateTime, Predicate } from "effect";
import { useId, useRef, useState } from "react";

import { matchApiError } from "../api-errors.ts";
import { loadingFirstTime } from "../api.ts";
import {
  DotsThreeIcon,
  DownloadSimpleIcon,
  PlusIcon,
  TrashIcon,
} from "../icons/icons.tsx";
import { useDialog } from "../layout/action-dialog.tsx";
import { Breakable } from "../layout/breakable.tsx";
import { BusyButton } from "../layout/busy-button.tsx";
import { CursorPager } from "../layout/cursor-pager.tsx";
import type { PageCursor } from "../layout/cursor-pager.tsx";
import { EmptyState, LoadFailed, PatchLoader } from "../layout/empty-state.tsx";
import { PageFrame } from "../layout/page-frame.tsx";
import { PageAreaLoading } from "../layout/page-states.tsx";
import { useConfirmationToast, useProblemToast } from "../layout/toast.tsx";
import { hasOrgRole } from "../organizations/roles.ts";
import { AddToListDialog } from "./add-to-list-dialog.tsx";
import {
  useContact,
  useContactConsentEvents,
  useContactEvents,
  useContactFields,
  useLists,
  useResendListConfirmation,
  useTags,
  useUpdateContact,
} from "./audience-api.ts";
import {
  ContactConsentCard,
  useExportContactJson,
} from "./contact-consent-card.tsx";
import {
  CustomFieldInputs,
  draftsFromFields,
  firstInvalidFieldKey,
  parseCustomFieldDrafts,
} from "./contact-field-inputs.tsx";
import type { CustomFieldInputsHandle } from "./contact-field-inputs.tsx";
import { ContactTagsCard } from "./contact-tags-card.tsx";
import { DeleteContactDialog } from "./delete-contact-dialog.tsx";
import { EditContactEmailDialog } from "./edit-contact-email-dialog.tsx";
import { formatCount, formatDay, wrappableAddress } from "./format.ts";
import {
  StatusBlock,
  SubscriptionStatusLabel,
  SUPPRESSION_REASON_LABELS,
} from "./subscription-status.tsx";
import { UnsubscribeContactDialog } from "./unsubscribe-contact-dialog.tsx";

const ONE_HUNDRED = 100;

type ContactDetailTab = "consent" | "events" | "fields" | "overview";

const isContactDetailTab = (value: string): value is ContactDetailTab =>
  value === "overview" ||
  value === "fields" ||
  value === "events" ||
  value === "consent";

const suppressionImpactSentence = (
  reason: NonNullable<Contact["suppression"]>["reason"]
) =>
  reason === "manual" || reason === "unsubscribed"
    ? "Blocks campaigns and automations. Transactional messages still send."
    : "Blocks campaigns, automations, and transactional messages.";

const EVENT_SOURCE_LABELS: Record<ContactEvent["source"], string> = {
  api: "API",
  "incoming-webhook": "Incoming webhook",
};

const formatEventTimestamp = (value: ContactEvent["occurredAt"]) =>
  DateTime.formatLocal(value, {
    dateStyle: "medium",
    timeStyle: "short",
  });

const ContactEventsPanel = ({
  contactId,
  organization,
}: {
  readonly contactId: ContactId;
  readonly organization: Organization;
}) => {
  const [cursor, setCursor] = useState<PageCursor<EventId> | null>(null);

  const eventsQuery = useContactEvents(
    organization.id,
    contactId,
    cursor ?? {}
  );

  const page = eventsQuery.data;

  const showPager =
    page !== undefined && (page.previous !== null || page.next !== null);

  let body: React.ReactNode;

  if (eventsQuery.isPending) {
    body = (
      <div className="flex flex-col items-center justify-center py-10">
        <PatchLoader />
        <span className="sr-only">Loading events</span>
      </div>
    );
  } else if (eventsQuery.isError && page === undefined) {
    body = (
      <LoadFailed
        onRetry={() => {
          void eventsQuery.refetch();
        }}
        retrying={eventsQuery.isFetching}
        title="Events didn’t load"
      />
    );
  } else if (page === undefined || page.events.length === 0) {
    body = (
      <EmptyState
        description="Custom events sent through POST /events or mapped from Incoming Webhooks appear here so you can verify exact event names and properties."
        title="No events recorded yet"
      />
    );
  } else {
    body = (
      <ul
        aria-label="Recorded contact events"
        className={`divide-y divide-kumo-hairline ${eventsQuery.isPlaceholderData && eventsQuery.isFetching ? "opacity-60" : ""}`}
      >
        {page.events.map((event) => {
          const propEntries = Object.entries(event.properties);

          return (
            <li className="px-4 py-3.5 sm:px-5" key={event.id}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <code className="font-mono text-sm font-medium text-kumo-strong">
                    {event.name}
                  </code>
                  <Badge variant="outline">
                    {EVENT_SOURCE_LABELS[event.source]}
                  </Badge>
                </div>
                <time
                  className="text-xs text-kumo-subtle tabular-nums"
                  dateTime={event.occurredAt.toString()}
                >
                  {formatEventTimestamp(event.occurredAt)}
                </time>
              </div>
              {propEntries.length === 0 ? (
                <p className="mt-1.5 text-xs text-kumo-subtle">No properties</p>
              ) : (
                <dl className="mt-2 flex flex-wrap gap-x-4 gap-y-1.5 text-xs">
                  {propEntries.map(([key, value]) => (
                    <div
                      className="flex max-w-full items-baseline gap-1.5 rounded border border-kumo-hairline bg-kumo-recessed px-2 py-1 font-mono"
                      key={key}
                    >
                      <dt className="text-kumo-subtle">{key}:</dt>
                      <dd className="break-all text-kumo-strong">
                        {JSON.stringify(value)}
                      </dd>
                    </div>
                  ))}
                </dl>
              )}
            </li>
          );
        })}
      </ul>
    );
  }

  return (
    <LayerCard className="overflow-hidden border border-kumo-line">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-kumo-hairline bg-kumo-recessed px-4 py-2.5 sm:px-5">
        <div className="flex items-center gap-2">
          <h2 className="text-sm font-semibold text-kumo-strong">Events</h2>
          {page === undefined ? null : (
            <span className="text-xs text-kumo-subtle tabular-nums">
              {formatCount(page.total)}
            </span>
          )}
        </div>
        <BusyButton
          busy={eventsQuery.isFetching}
          busyLabel="Refreshing…"
          onClick={() => {
            void eventsQuery.refetch();
          }}
          size="sm"
          type="button"
          variant="secondary"
        >
          Refresh
        </BusyButton>
      </div>
      {body}
      {showPager ? (
        <div className="border-t border-kumo-hairline px-4 py-2.5 sm:px-5">
          <CursorPager
            label="Pages of events"
            loading={eventsQuery.isPlaceholderData && eventsQuery.isFetching}
            next={page.next}
            onPage={setCursor}
            previous={page.previous}
            shown={page.events.length}
            start={page.start}
            total={page.total}
          />
        </div>
      ) : null}
    </LayerCard>
  );
};

const SUPPRESSION_BANNER_PREFIX: Record<SuppressionReason, string> = {
  complaint: "Address suppressed after a spam complaint on",
  "hard-bounce": "Address suppressed after a hard bounce on",
  manual: "Address manually suppressed on",
  "soft-bounce": "Address suppressed after repeated soft bounces on",
  unsubscribed: "Address permanently suppressed after unsubscribing on",
};

const suppressionBannerTitle = (suppression: ContactSuppression) =>
  `${SUPPRESSION_BANNER_PREFIX[suppression.reason]} ${formatDay(suppression.createdAt)}`;

const SUPPRESSION_REMOVABLE_SENTENCE: Record<SuppressionReason, string> = {
  complaint: "Spam complaint suppressions can’t be removed.",
  "hard-bounce": "Bounce suppressions can’t be removed.",
  manual: "Manual suppressions can be removed from Suppressions.",
  "soft-bounce": "Bounce suppressions can’t be removed.",
  unsubscribed: "Unsubscribed suppressions can’t be removed.",
};

const suppressionRemovableSentence = (reason: SuppressionReason) =>
  SUPPRESSION_REMOVABLE_SENTENCE[reason];

const headerStatusSentence = (contact: Contact) => {
  const optedOut = contact.optedOutAt !== null;
  const suppressed = contact.suppression !== null;

  if (optedOut && suppressed) {
    return "Opted out and suppressed.";
  }

  if (suppressed) {
    return "Address suppressed.";
  }

  if (optedOut) {
    return "Opted out of marketing email.";
  }

  if (contact.subscriptions.length === 0) {
    return "Not on any lists yet.";
  }

  if (contact.subscriptions.some((sub) => sub.status === "subscribed")) {
    return "Can receive campaigns.";
  }

  return "Not currently subscribed to any list.";
};

const deliverabilityValue = (contact: Contact) => {
  if (contact.optedOutAt !== null || contact.suppression !== null) {
    return "Blocked";
  }

  if (contact.subscriptions.length === 0) {
    return "No lists";
  }

  if (contact.subscriptions.some((sub) => sub.status === "subscribed")) {
    return "Eligible";
  }

  return "Not subscribed";
};

const subscriptionsSummary = (subscriptions: readonly Subscription[]) => {
  if (subscriptions.length === 0) {
    return "0 lists";
  }

  let subscribed = 0;
  let pending = 0;
  let unsubscribed = 0;

  for (const sub of subscriptions) {
    if (sub.status === "subscribed") {
      subscribed += 1;
    } else if (sub.status === "pending") {
      pending += 1;
    } else {
      unsubscribed += 1;
    }
  }

  const parts: string[] = [];

  if (subscribed > 0) {
    parts.push(`${formatCount(subscribed)} subscribed`);
  }

  if (pending > 0) {
    parts.push(`${formatCount(pending)} pending`);
  }

  if (parts.length === 0 && unsubscribed > 0) {
    parts.push(`${formatCount(unsubscribed)} unsubscribed`);
  }

  return parts.join(", ");
};

const lifetimeSendsSummary = (contact: Contact) => {
  const { opened, sent } = contact.engagement;

  if (sent === 0) {
    return "0 sent";
  }

  const openPct = Math.round((opened / sent) * ONE_HUNDRED);

  return `${formatCount(sent)} sent (${openPct}% opened)`;
};

const subscriptionSubtitle = (subscription: Subscription) => {
  const day = formatDay(subscription.updatedAt);

  if (subscription.status === "subscribed") {
    return `Subscribed ${day}`;
  }

  if (subscription.status === "pending") {
    return `Confirmation sent ${day}`;
  }

  return `Unsubscribed ${day}. Only contact can re-subscribe.`;
};

const percentLabel = (count: number, total: number) =>
  total === 0 ? "0%" : `${((count / total) * ONE_HUNDRED).toFixed(1)}%`;

const bounceSubtitle = (contact: Contact) => {
  const { bounced, sent } = contact.engagement;

  if (bounced === 0) {
    return "None";
  }

  if (contact.suppression?.reason === "hard-bounce") {
    return `Hard ${formatDay(contact.suppression.createdAt)}`;
  }

  if (contact.suppression?.reason === "soft-bounce") {
    return `Soft ${formatDay(contact.suppression.createdAt)}`;
  }

  return `${percentLabel(bounced, sent)} of sends`;
};

const unsubscribedSubtitle = (contact: Contact) => {
  if (contact.engagement.unsubscribed === 0) {
    return "None";
  }

  if (contact.optedOutAt !== null) {
    return formatDay(contact.optedOutAt);
  }

  return "From campaigns";
};

const complaintsSubtitle = (contact: Contact) => {
  if (contact.engagement.complained === 0) {
    return "None";
  }

  if (contact.suppression?.reason === "complaint") {
    return formatDay(contact.suppression.createdAt);
  }

  return "Reported spam";
};

const saveFieldsFailureMessage = (error: Error) =>
  matchApiError(error, {
    fallback:
      "Mailquilt couldn’t save custom fields. Check your connection, then try again.",
    overrides: {
      ContactNotFound:
        "This contact no longer exists. Reload the page, then try again.",
      InsufficientScope:
        "You don’t have permission to update contacts in this organization.",
      InvalidContactFieldValue: (failure) => {
        if (
          Predicate.hasProperty(failure, "detail") &&
          Predicate.isString(failure.detail)
        ) {
          const detail = failure.detail.trim();

          if (detail !== "") {
            return detail;
          }
        }

        return "One of the custom field values isn’t valid. Check your entries and try again.";
      },
      OrganizationNotFound: "This organization is no longer available.",
    },
  });

const deliverabilityIndicatorClass = (contact: Contact) => {
  if (contact.optedOutAt !== null || contact.suppression !== null) {
    return "bg-(--mq-danger-button)";
  }

  if (contact.addressFlags.length > 0) {
    return "bg-(--mq-warn)";
  }

  if (contact.subscriptions.some((sub) => sub.status === "subscribed")) {
    return "bg-(--mq-ok)";
  }

  return "bg-(--mq-patch-grey)";
};

const addressFlagDetails = (flag: AddressFlag, email: string) => {
  const parts = splitEmailAddress(email);
  const domain = parts?.domain ?? "This domain";
  const local = parts?.local ?? "This address";

  if (flag === "disposable") {
    return {
      description: `${domain} is on Mailquilt’s disposable-domain list.`,
      isVendor: false,
      title: "Throwaway domain",
      tone: "warn" as const,
    };
  }

  if (flag === "role") {
    return {
      description: `${local}@ matches a shared role prefix, which tends to have higher complaint rates.`,
      isVendor: false,
      title: "Role address",
      tone: "warn" as const,
    };
  }

  if (flag === "vendor-invalid") {
    return {
      description:
        "The address verifier reported that this mailbox cannot receive mail.",
      isVendor: true,
      title: "Invalid address (address verifier)",
      tone: "danger" as const,
    };
  }

  if (flag === "vendor-catch-all") {
    return {
      description:
        "The receiving domain accepts all addresses, so mailbox validity cannot be confirmed before sending.",
      isVendor: true,
      title: "Catch-all domain (address verifier)",
      tone: "warn" as const,
    };
  }

  if (flag === "vendor-unknown") {
    return {
      description:
        "The address verifier couldn’t confirm whether this mailbox accepts mail.",
      isVendor: true,
      title: "Unverifiable address (address verifier)",
      tone: "warn" as const,
    };
  }

  return {
    description: `${domain} doesn’t publish MX or address records to receive mail.`,
    isVendor: false,
    title: "No MX record",
    tone: "warn" as const,
  };
};

const AddressFlagsCard = ({
  contact,
  organization,
}: {
  readonly contact: Contact;
  readonly organization: Organization;
}) => {
  const canManage = hasOrgRole(organization.role, "admin");

  const recheckDay =
    contact.addressVerifiedAt === null
      ? null
      : formatDay(
          DateTime.add(contact.addressVerifiedAt, {
            days: ADDRESS_VERIFICATION_CACHE_DAYS,
          })
        );

  return (
    <LayerCard>
      <LayerCard.Secondary className="flex-wrap justify-between gap-2">
        <span className="inline-flex items-center gap-2 text-sm font-semibold text-kumo-strong">
          <span>Address flags</span>
          <span className="font-normal text-kumo-subtle tabular-nums">
            {formatCount(contact.addressFlags.length)}
          </span>
        </span>
        <div className="flex flex-wrap items-center gap-3">
          {recheckDay === null ? null : (
            <span className="text-sm font-normal text-kumo-subtle">
              Cached for {ADDRESS_VERIFICATION_CACHE_DAYS} days (rechecks after{" "}
              {recheckDay})
            </span>
          )}
          {canManage ? (
            <Link
              className="rounded-xs text-sm font-medium text-kumo-strong underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-kumo-focus"
              search={{ tab: "address-checks" }}
              to="/settings"
            >
              Address check rules
            </Link>
          ) : null}
        </div>
      </LayerCard.Secondary>
      <LayerCard.Primary className="gap-0 overflow-hidden p-0">
        <ul className="divide-y divide-kumo-hairline">
          {contact.addressFlags.map((flag) => {
            const detail = addressFlagDetails(flag, contact.email);

            return (
              <li
                className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3"
                key={flag}
              >
                <div className="min-w-48 flex-1">
                  <div className="flex items-center gap-2 text-sm font-semibold text-kumo-strong">
                    <span
                      aria-hidden="true"
                      className={`inline-block size-2 shrink-0 rounded-xs ${detail.tone === "danger" ? "bg-(--mq-danger-button)" : "bg-(--mq-warn)"}`}
                    />
                    <span>{detail.title}</span>
                  </div>
                  <p className="mt-0.5 text-sm text-kumo-subtle">
                    {detail.description}
                  </p>
                </div>
                {detail.isVendor && contact.addressVerifiedAt !== null ? (
                  <span className="shrink-0 text-xs text-kumo-subtle">
                    Verified {formatDay(contact.addressVerifiedAt)}
                  </span>
                ) : null}
              </li>
            );
          })}
        </ul>
        <div className="border-t border-kumo-hairline bg-kumo-canvas px-4 py-2.5 text-sm text-kumo-subtle">
          This contact stays subscribed. Exclude flagged addresses from
          campaigns using a Segment rule.
        </div>
      </LayerCard.Primary>
    </LayerCard>
  );
};

const resendConfirmationFailureMessage = (error: Error) =>
  matchApiError(error, {
    fallback:
      "Mailquilt couldn’t resend the confirmation email. Check your connection, then try again.",
    overrides: {
      ContactNotFound:
        "This contact no longer exists. Reload the page, then try again.",
      InsufficientScope:
        "You don’t have permission to manage list subscriptions in this organization.",
      ListNotFound:
        "This list no longer exists. Reload the page, then try again.",
      OrganizationNotFound: "This organization is no longer available.",
      RateLimited:
        "Too many confirmation requests. Wait a moment and try again.",
      SubscriptionNotPending:
        "This contact is no longer pending confirmation on that list.",
    },
  });

const SubscriptionsCard = ({
  contact,
  emptyAddButton,
  hasLists,
  onAddToList,
  onUnsubscribe,
  organization,
}: {
  contact: Contact;
  emptyAddButton: React.RefObject<HTMLButtonElement | null>;
  hasLists: boolean;
  onAddToList: () => void;
  onUnsubscribe: (
    subscription: Subscription,
    trigger: HTMLButtonElement
  ) => void;
  organization: Organization;
}) => {
  const resend = useResendListConfirmation(organization.id);
  const confirmToast = useConfirmationToast();

  const problemToast = useProblemToast(
    `contact-resend-confirmation-${contact.id}`,
    contact.id
  );

  const [resendingListId, setResendingListId] = useState<ListId | null>(null);

  const handleResendConfirmation = (subscription: Subscription) => {
    if (resendingListId !== null) {
      return;
    }

    problemToast.clear();
    setResendingListId(subscription.listId);

    resend.mutate(
      { contactId: contact.id, listId: subscription.listId },
      {
        onError: (error) => {
          problemToast.show({ title: resendConfirmationFailureMessage(error) });
        },
        onSettled: () => {
          setResendingListId((current) =>
            current === subscription.listId ? null : current
          );
        },
        onSuccess: () => {
          confirmToast.add({
            description: `A new confirmation link is on its way to ${wrappableAddress(contact.email)}.`,
            title: "Confirmation email queued",
          });
        },
      }
    );
  };

  return (
    <LayerCard>
      <LayerCard.Secondary className="flex-wrap justify-between gap-2">
        <span className="inline-flex items-center gap-2 text-sm font-semibold text-kumo-strong">
          Subscriptions
          <span className="font-normal text-kumo-subtle tabular-nums">
            {formatCount(contact.subscriptions.length)}
          </span>
        </span>
        <span className="text-sm font-normal text-kumo-subtle">
          Consent status per list
        </span>
      </LayerCard.Secondary>
      <LayerCard.Primary className="gap-0 p-0">
        {contact.subscriptions.length === 0 ? (
          <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-4">
            <div className="min-w-0">
              <p className="text-sm font-medium text-kumo-strong">
                Not on any lists yet
              </p>
              <p className="text-sm text-kumo-subtle">
                Add this contact to a list so they can receive campaigns sent to
                it.
              </p>
            </div>
            {hasLists ? (
              <Button
                icon={PlusIcon}
                onClick={onAddToList}
                ref={emptyAddButton}
                size="sm"
                variant="primary"
              >
                Add to list
              </Button>
            ) : (
              <LinkButton href="/lists" size="sm" variant="primary">
                Create a list
              </LinkButton>
            )}
          </div>
        ) : (
          <ul className="divide-y divide-kumo-hairline">
            {contact.subscriptions.map((subscription) => (
              <li
                className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3"
                key={subscription.listId}
              >
                <div className="min-w-0 flex-1">
                  <Link
                    className="rounded-xs text-sm font-medium text-kumo-strong hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-kumo-focus"
                    params={{ listId: subscription.listId }}
                    to="/lists/$listId"
                  >
                    {subscription.listName}
                  </Link>
                  <p className="text-sm text-kumo-subtle">
                    {subscriptionSubtitle(subscription)}
                  </p>
                </div>
                <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 sm:gap-3">
                  <SubscriptionStatusLabel status={subscription.status} />
                  {subscription.status === "pending" &&
                  contact.optedOutAt === null &&
                  contact.suppression === null ? (
                    <BusyButton
                      busy={resendingListId === subscription.listId}
                      busyLabel="Sending…"
                      onClick={() => handleResendConfirmation(subscription)}
                      size="sm"
                      type="button"
                      variant="secondary"
                    >
                      Resend confirmation
                      <span className="sr-only">
                        {" "}
                        for {subscription.listName}
                      </span>
                    </BusyButton>
                  ) : null}
                  {subscription.status === "subscribed" ||
                  subscription.status === "pending" ? (
                    <Button
                      onClick={(event) =>
                        onUnsubscribe(subscription, event.currentTarget)
                      }
                      size="sm"
                      variant="ghost"
                    >
                      Unsubscribe
                      <span className="sr-only">
                        {" "}
                        from {subscription.listName}
                      </span>
                    </Button>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        )}
      </LayerCard.Primary>
    </LayerCard>
  );
};

const EngagementSwatch = ({
  tone,
}: {
  tone: "danger" | "grey" | "ink" | "pale";
}) => {
  const fill = {
    danger: "bg-(--mq-danger-button)",
    grey: "bg-(--mq-patch-grey)",
    ink: "bg-(--mq-block-ink)",
    pale: "bg-(--mq-patch-pale)",
  }[tone];

  return (
    <span
      aria-hidden="true"
      className={`inline-block size-3 shrink-0 rounded-quilt ${fill}`}
    />
  );
};

const LifetimeEngagementCard = ({ contact }: { contact: Contact }) => {
  const { engagement } = contact;
  const { bounced } = engagement;

  const headerRight =
    engagement.sent === 0
      ? "No sends yet"
      : `${formatCount(engagement.sent)} ${engagement.sent === 1 ? "campaign" : "campaigns"} sent${engagement.lastSentAt === null ? "" : `, last ${formatDay(engagement.lastSentAt)}`}`;

  const clickedCount = Math.min(engagement.sent, engagement.clicked);

  const openedOnlyCount = Math.max(
    0,
    Math.min(engagement.sent - clickedCount, engagement.opened - clickedCount)
  );

  const bouncedCount = Math.max(
    0,
    Math.min(engagement.sent - clickedCount - openedOnlyCount, bounced)
  );

  // SAFETY: a CSS custom property, which React passes through to the style attribute but CSSProperties doesn't list.
  const openedOnlyShare = {
    "--mq-share": `${(openedOnlyCount / engagement.sent) * ONE_HUNDRED}%`,
  } as React.CSSProperties;

  // SAFETY: as above.
  const clickedShare = {
    "--mq-share": `${(clickedCount / engagement.sent) * ONE_HUNDRED}%`,
  } as React.CSSProperties;

  // SAFETY: as above.
  const bouncedShare = {
    "--mq-share": `${(bouncedCount / engagement.sent) * ONE_HUNDRED}%`,
  } as React.CSSProperties;

  return (
    <LayerCard>
      <LayerCard.Secondary className="flex-wrap justify-between gap-2">
        <span className="text-sm font-semibold text-kumo-strong">
          Lifetime engagement
        </span>
        <span className="text-sm font-normal text-kumo-subtle tabular-nums">
          {headerRight}
        </span>
      </LayerCard.Secondary>
      <LayerCard.Primary className="gap-0 px-4 py-3.5">
        {engagement.sent === 0 ? (
          <p className="text-sm text-kumo-subtle">
            Delivery, open, and click counts appear here once a campaign reaches
            this contact.
          </p>
        ) : (
          <>
            <div aria-hidden="true" className="mq-report-bar">
              {openedOnlyCount > 0 ? (
                <div
                  className="w-(--mq-share) rounded-xs bg-(--mq-block-ink)"
                  style={openedOnlyShare}
                />
              ) : null}
              {clickedCount > 0 ? (
                <div
                  className="w-(--mq-share) rounded-xs bg-(--mq-patch-grey)"
                  style={clickedShare}
                />
              ) : null}
              {bouncedCount > 0 ? (
                <div
                  className="w-(--mq-share) rounded-xs bg-(--mq-danger-button)"
                  style={bouncedShare}
                />
              ) : null}
            </div>
            <div className="mq-contact-engagement">
              <div className="mq-contact-engagement-cell">
                <span className="inline-flex items-center gap-1.5 text-xs text-kumo-subtle">
                  <StatusBlock status="subscribed" />
                  Opened
                </span>
                <span className="inline-flex items-baseline gap-1.5 font-display text-xl font-semibold text-kumo-strong tabular-nums">
                  {formatCount(engagement.opened)}
                  <span className="font-sans text-xs font-normal text-kumo-subtle">
                    {percentLabel(engagement.opened, engagement.sent)}
                  </span>
                </span>
                <span className="text-xs text-kumo-subtle tabular-nums">
                  {engagement.lastOpenedAt === null
                    ? "None"
                    : `Last ${formatDay(engagement.lastOpenedAt)}`}
                </span>
              </div>
              <div className="mq-contact-engagement-cell">
                <span className="inline-flex items-center gap-1.5 text-xs text-kumo-subtle">
                  <EngagementSwatch tone="grey" />
                  Clicked
                </span>
                <span className="inline-flex items-baseline gap-1.5 font-display text-xl font-semibold text-kumo-strong tabular-nums">
                  {formatCount(engagement.clicked)}
                  <span className="font-sans text-xs font-normal text-kumo-subtle">
                    {percentLabel(engagement.clicked, engagement.sent)}
                  </span>
                </span>
                <span className="text-xs text-kumo-subtle tabular-nums">
                  {engagement.lastClickedAt === null
                    ? "None"
                    : `Last ${formatDay(engagement.lastClickedAt)}`}
                </span>
              </div>
              <div className="mq-contact-engagement-cell">
                <span className="inline-flex items-center gap-1.5 text-xs text-kumo-subtle">
                  <EngagementSwatch tone="danger" />
                  Bounced
                </span>
                <span className="inline-flex items-baseline gap-1.5 font-display text-xl font-semibold text-kumo-strong tabular-nums">
                  {formatCount(bounced)}
                </span>
                <span className="text-xs text-kumo-subtle tabular-nums">
                  {bounceSubtitle(contact)}
                </span>
              </div>
              <div className="mq-contact-engagement-cell">
                <span className="inline-flex items-center gap-1.5 text-xs text-kumo-subtle">
                  <StatusBlock status="unsubscribed" />
                  Unsubscribed
                </span>
                <span className="inline-flex items-baseline gap-1.5 font-display text-xl font-semibold text-kumo-strong tabular-nums">
                  {formatCount(engagement.unsubscribed)}
                </span>
                <span className="text-xs text-kumo-subtle tabular-nums">
                  {unsubscribedSubtitle(contact)}
                </span>
              </div>
              <div className="mq-contact-engagement-cell">
                <span className="inline-flex items-center gap-1.5 text-xs text-kumo-subtle">
                  <EngagementSwatch tone="pale" />
                  Complaints
                </span>
                <span className="inline-flex items-baseline gap-1.5 font-display text-xl font-semibold text-kumo-strong tabular-nums">
                  {formatCount(engagement.complained)}
                </span>
                <span className="text-xs text-kumo-subtle tabular-nums">
                  {complaintsSubtitle(contact)}
                </span>
              </div>
            </div>
          </>
        )}
      </LayerCard.Primary>
    </LayerCard>
  );
};

const CustomFieldsTabPanel = ({
  contact,
  customFields,
  edits,
  errors,
  onEditsChange,
  onErrorsChange,
  onSubmissionAttempt,
  organization,
  submissionAttempt,
}: {
  contact: Contact;
  customFields: readonly ContactField[];
  edits: Record<string, string>;
  errors: Readonly<Record<string, string>>;
  onEditsChange: React.Dispatch<React.SetStateAction<Record<string, string>>>;
  onErrorsChange: React.Dispatch<
    React.SetStateAction<Readonly<Record<string, string>>>
  >;
  onSubmissionAttempt: React.Dispatch<React.SetStateAction<number>>;
  organization: Organization;
  submissionAttempt: number;
}) => {
  const update = useUpdateContact(organization.id);
  const toasts = useConfirmationToast();
  const formId = useId();
  const customFieldInputs = useRef<CustomFieldInputsHandle>(null);

  const savedDrafts = draftsFromFields(customFields, contact.fields);

  const drafts = {
    ...savedDrafts,
    ...edits,
  };

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();

    if (update.isPending) {
      return;
    }

    const parsed = parseCustomFieldDrafts(customFields, edits, {
      includeCleared: true,
    });

    if (!parsed.ok) {
      onSubmissionAttempt((count) => count + 1);
      onErrorsChange(parsed.errors);

      const firstInvalid = firstInvalidFieldKey(customFields, parsed.errors);

      if (firstInvalid !== undefined) {
        customFieldInputs.current?.focusField(firstInvalid);
      }

      return;
    }

    const dirtyPatch: Record<string, ContactFieldValue | null> = {};

    for (const [key, nextValue] of Object.entries(parsed.patch)) {
      const hadInitial = Object.hasOwn(contact.fields, key);
      const initialValue = hadInitial ? contact.fields[key] : undefined;

      if (nextValue === null) {
        if (hadInitial) {
          dirtyPatch[key] = null;
        }

        continue;
      }

      if (!hadInitial || !Object.is(nextValue, initialValue)) {
        dirtyPatch[key] = nextValue;
      }
    }

    onErrorsChange({});

    if (Object.keys(dirtyPatch).length === 0) {
      onEditsChange({});
      toasts.add({ title: `Saved ${wrappableAddress(contact.email)}` });

      return;
    }

    update.mutate(
      { contactId: contact.id, fields: dirtyPatch },
      {
        onSuccess: (updated) => {
          onEditsChange({});
          toasts.add({
            title: `Saved ${wrappableAddress(updated.email)}`,
          });
        },
      }
    );
  };

  return (
    <LayerCard>
      <LayerCard.Secondary className="flex-wrap justify-between gap-2">
        <span className="text-sm font-semibold text-kumo-strong">
          Custom fields
        </span>
        {customFields.length > 0 ? (
          <BusyButton
            busy={update.isPending}
            form={formId}
            size="sm"
            type="submit"
            variant="primary"
          >
            Save changes
          </BusyButton>
        ) : null}
      </LayerCard.Secondary>
      <LayerCard.Primary className="p-4.5">
        {customFields.length === 0 ? (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-kumo-subtle">
              No custom fields defined in {organization.name} yet.
            </p>
            <LinkButton href="/contacts/fields" size="sm" variant="secondary">
              Manage custom fields
            </LinkButton>
          </div>
        ) : (
          <form
            className="flex flex-col gap-4"
            id={formId}
            noValidate
            onSubmit={handleSubmit}
          >
            {update.isError ? (
              <Banner
                role="alert"
                title={saveFieldsFailureMessage(update.error)}
                variant="error"
              />
            ) : null}
            <CustomFieldInputs
              definitions={customFields}
              drafts={drafts}
              errors={errors}
              onChange={(key, nextValue) => {
                onEditsChange((current) => {
                  if (nextValue === (savedDrafts[key] ?? "")) {
                    return Object.fromEntries(
                      Object.entries(current).filter(
                        ([entryKey]) => entryKey !== key
                      )
                    );
                  }

                  return { ...current, [key]: nextValue };
                });

                if (Object.hasOwn(errors, key)) {
                  onErrorsChange((current) =>
                    Object.fromEntries(
                      Object.entries(current).filter(
                        ([entryKey]) => entryKey !== key
                      )
                    )
                  );
                }

                if (update.isError) {
                  update.reset();
                }
              }}
              ref={customFieldInputs}
              showLegend={false}
              submissionAttempt={submissionAttempt}
            />
          </form>
        )}
      </LayerCard.Primary>
    </LayerCard>
  );
};

const ContactDetailContent = ({
  consentEvents,
  contact,
  customFields,
  lists,
  organization,
  tags,
}: {
  consentEvents: readonly ConsentEvent[];
  contact: Contact;
  customFields: readonly ContactField[];
  lists: readonly List[];
  organization: Organization;
  tags: readonly Tag[];
}) => {
  const navigate = useNavigate();
  const tabsId = useId();
  const [activeTab, setActiveTab] = useState<ContactDetailTab>("overview");
  const [fieldEdits, setFieldEdits] = useState<Record<string, string>>({});

  const [fieldErrors, setFieldErrors] = useState<
    Readonly<Record<string, string>>
  >({});

  const [fieldSubmissionAttempt, setFieldSubmissionAttempt] = useState(0);
  const contactExport = useExportContactJson(organization.id, contact.id);

  const [unsubscribingSub, setUnsubscribingSub] = useState<
    Subscription | undefined
  >();

  const editingEmail = useDialog();
  const addingToList = useDialog();
  const unsubscribing = useDialog();
  const deleting = useDialog();

  const editEmailButton = useRef<HTMLButtonElement>(null);
  const headerAddToListButton = useRef<HTMLButtonElement>(null);
  const emptyAddToListButton = useRef<HTMLButtonElement>(null);
  const addToListFocusRef = useRef<HTMLButtonElement | null>(null);
  const moreActionsButton = useRef<HTMLButtonElement>(null);
  const unsubscribeTriggerRef = useRef<HTMLButtonElement | null>(null);

  const hasSubscriptions = contact.subscriptions.length > 0;
  const hasLists = lists.length > 0;
  const savedDrafts = draftsFromFields(customFields, contact.fields);

  const hasUnsavedFields = Object.entries(fieldEdits).some(
    ([key, value]) => value !== (savedDrafts[key] ?? "")
  );

  const openAddToList = (trigger: HTMLButtonElement | null) => {
    addToListFocusRef.current = trigger;
    addingToList.setOpen(true);
  };

  const openUnsubscribe = (
    subscription: Subscription,
    trigger: HTMLButtonElement
  ) => {
    unsubscribeTriggerRef.current = trigger;
    setUnsubscribingSub(subscription);
    unsubscribing.setOpen(true);
  };

  const tabs = [
    {
      label: "Overview",
      render: (props: React.ComponentPropsWithoutRef<"button">) => (
        <button
          {...props}
          aria-controls={
            activeTab === "overview" ? `${tabsId}-panel-overview` : undefined
          }
          id={`${tabsId}-tab-overview`}
          type="button"
        />
      ),
      value: "overview",
    },
    {
      label: (
        <span className="inline-flex items-center gap-1.5">
          Custom fields
          <span className="text-kumo-subtle tabular-nums">
            {formatCount(customFields.length)}
          </span>
          {hasUnsavedFields ? (
            <span className="text-xs text-kumo-subtle">· Unsaved</span>
          ) : null}
        </span>
      ),
      render: (props: React.ComponentPropsWithoutRef<"button">) => (
        <button
          {...props}
          aria-controls={
            activeTab === "fields" ? `${tabsId}-panel-fields` : undefined
          }
          id={`${tabsId}-tab-fields`}
          type="button"
        />
      ),
      value: "fields",
    },
    {
      label: "Events",
      render: (props: React.ComponentPropsWithoutRef<"button">) => (
        <button
          {...props}
          aria-controls={
            activeTab === "events" ? `${tabsId}-panel-events` : undefined
          }
          id={`${tabsId}-tab-events`}
          type="button"
        />
      ),
      value: "events",
    },
    {
      label: (
        <span className="inline-flex items-center gap-1.5">
          Consent
          <span className="text-kumo-subtle tabular-nums">
            {formatCount(consentEvents.length)}
          </span>
        </span>
      ),
      render: (props: React.ComponentPropsWithoutRef<"button">) => (
        <button
          {...props}
          aria-controls={
            activeTab === "consent" ? `${tabsId}-panel-consent` : undefined
          }
          id={`${tabsId}-tab-consent`}
          type="button"
        />
      ),
      value: "consent",
    },
  ];

  let tabPanel: React.ReactNode;

  if (activeTab === "overview") {
    tabPanel = (
      <div className="flex flex-col gap-4">
        {contact.addressFlags.length > 0 ? (
          <AddressFlagsCard contact={contact} organization={organization} />
        ) : null}
        <SubscriptionsCard
          contact={contact}
          emptyAddButton={emptyAddToListButton}
          hasLists={hasLists}
          onAddToList={() => openAddToList(emptyAddToListButton.current)}
          onUnsubscribe={openUnsubscribe}
          organization={organization}
        />
        <ContactTagsCard
          contact={contact}
          organization={organization}
          tags={tags}
        />
        <LifetimeEngagementCard contact={contact} />
      </div>
    );
  } else if (activeTab === "fields") {
    tabPanel = (
      <CustomFieldsTabPanel
        contact={contact}
        customFields={customFields}
        edits={fieldEdits}
        errors={fieldErrors}
        onEditsChange={setFieldEdits}
        onErrorsChange={setFieldErrors}
        onSubmissionAttempt={setFieldSubmissionAttempt}
        organization={organization}
        submissionAttempt={fieldSubmissionAttempt}
      />
    );
  } else if (activeTab === "events") {
    tabPanel = (
      <ContactEventsPanel contactId={contact.id} organization={organization} />
    );
  } else {
    tabPanel = (
      <ContactConsentCard
        contact={contact}
        events={consentEvents}
        exporting={contactExport.busy}
        onExportJson={() => {
          void contactExport.exportJson();
        }}
      />
    );
  }

  return (
    <PageFrame>
      <div className="mx-auto max-w-[60rem]">
        <header className="mb-5 flex flex-wrap items-end justify-between gap-x-6 gap-y-4">
          <Breadcrumbs className="mq-crumbs -mb-1 w-full" size="sm">
            <Breadcrumbs.Link href="/contacts">Contacts</Breadcrumbs.Link>
            <Breadcrumbs.Separator />
            <Breadcrumbs.Current>{contact.email}</Breadcrumbs.Current>
          </Breadcrumbs>
          <div className="flex min-w-0 flex-1 basis-[20rem] flex-col gap-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="font-display text-display font-semibold break-words text-kumo-strong max-sm:text-2xl max-sm:leading-7.5">
                <Breakable value={contact.email} />
              </h1>
              <InlineCopyText
                className="flex-row-reverse gap-1.5 rounded-md bg-kumo-tint px-2 py-1 text-kumo-subtle ring-1 ring-kumo-hairline hover:bg-kumo-fill hover:text-kumo-strong [&_svg]:opacity-100"
                labels={{
                  copied: "Copied",
                  copyAction: `Copy ${contact.email}`,
                }}
                size="xs"
                value={contact.email}
                variant="secondary"
              >
                Copy
              </InlineCopyText>
            </div>
            <p className="text-sm text-pretty text-(--mq-body)">
              {headerStatusSentence(contact)} Added{" "}
              {formatDay(contact.createdAt)}.
              {contact.addressVerifiedAt === null
                ? ""
                : ` Verified ${formatDay(contact.addressVerifiedAt)} via address verifier.`}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 max-sm:w-full max-sm:*:min-w-fit max-sm:*:flex-1 max-sm:*:justify-center max-sm:*:whitespace-nowrap max-sm:[&>[aria-haspopup=menu]]:flex-none">
            <Button
              onClick={() => editingEmail.setOpen(true)}
              ref={editEmailButton}
              variant="secondary"
            >
              Edit email
            </Button>
            {hasSubscriptions && hasLists ? (
              <Button
                icon={PlusIcon}
                onClick={() => openAddToList(headerAddToListButton.current)}
                ref={headerAddToListButton}
                variant="primary"
              >
                Add to list
              </Button>
            ) : null}
            <DropdownMenu>
              <DropdownMenu.Trigger
                className="mq-press inline-flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-lg bg-kumo-base text-kumo-strong shadow-xs ring ring-kumo-line hover:bg-kumo-tint focus-visible:outline-2 focus-visible:outline-kumo-focus data-popup-open:bg-kumo-tint max-sm:flex-none"
                ref={moreActionsButton}
                render={
                  <button aria-label="More contact actions" type="button" />
                }
              >
                <DotsThreeIcon
                  aria-hidden="true"
                  className="size-5"
                  weight="bold"
                />
              </DropdownMenu.Trigger>
              <DropdownMenu.Content align="end" className="min-w-48 rounded-xl">
                <DropdownMenu.Item
                  icon={DownloadSimpleIcon}
                  onClick={() => {
                    void contactExport.exportJson();
                  }}
                >
                  Export data (JSON)
                </DropdownMenu.Item>
                <DropdownMenu.Separator />
                <DropdownMenu.Item
                  icon={TrashIcon}
                  onClick={() => deleting.setOpen(true)}
                  variant="danger"
                >
                  Delete contact
                </DropdownMenu.Item>
              </DropdownMenu.Content>
            </DropdownMenu>
          </div>
        </header>

        {contactExport.error === undefined ? null : (
          <div className="mb-4">
            <Banner
              description={contactExport.error}
              role="alert"
              title="Couldn’t export contact data"
              variant="error"
            />
          </div>
        )}

        {contact.optedOutAt !== null || contact.suppression !== null ? (
          <div className="mb-4 flex flex-col gap-3">
            {contact.optedOutAt === null ? null : (
              <Banner
                description="Campaigns skip this contact. Only they can lift this opt-out from their preferences link."
                title={`Opted out of all marketing email on ${formatDay(contact.optedOutAt)}`}
                variant="alert"
              />
            )}
            {contact.suppression === null ? null : (
              <Banner
                description={
                  <>
                    {suppressionImpactSentence(contact.suppression.reason)}{" "}
                    {suppressionRemovableSentence(contact.suppression.reason)}{" "}
                    <Link
                      className="font-medium underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-kumo-focus"
                      search={{ search: contact.email }}
                      to="/suppressions"
                    >
                      View in Suppressions
                    </Link>
                  </>
                }
                title={suppressionBannerTitle(contact.suppression)}
                variant="error"
              />
            )}
          </div>
        ) : null}

        <dl className="mq-contact-summary mb-5">
          <div className="mq-contact-summary-cell">
            <dt className="text-xs text-kumo-subtle">Deliverability</dt>
            <dd className="flex items-center gap-1.5 text-sm font-semibold text-kumo-strong tabular-nums">
              <span
                aria-hidden="true"
                className={`inline-block size-2 shrink-0 rounded-xs ${deliverabilityIndicatorClass(contact)}`}
              />
              <span>{deliverabilityValue(contact)}</span>
            </dd>
            {contact.addressFlags.length > 0 ? (
              <dd className="text-xs text-kumo-subtle tabular-nums">
                {formatCount(contact.addressFlags.length)}{" "}
                {contact.addressFlags.length === 1
                  ? "address flag"
                  : "address flags"}
              </dd>
            ) : null}
          </div>
          <div className="mq-contact-summary-cell">
            <dt className="text-xs text-kumo-subtle">Subscriptions</dt>
            <dd className="text-sm font-semibold text-kumo-strong tabular-nums">
              {subscriptionsSummary(contact.subscriptions)}
            </dd>
          </div>
          <div className="mq-contact-summary-cell">
            <dt className="text-xs text-kumo-subtle">Lifetime sends</dt>
            <dd className="text-sm font-semibold text-kumo-strong tabular-nums">
              {lifetimeSendsSummary(contact)}
            </dd>
          </div>
          <div className="mq-contact-summary-cell">
            <dt className="text-xs text-kumo-subtle">Suppression</dt>
            <dd className="text-sm font-semibold text-kumo-strong">
              {contact.suppression === null
                ? "None"
                : SUPPRESSION_REASON_LABELS[contact.suppression.reason]}
            </dd>
          </div>
        </dl>

        <Tabs
          indicatorClassName="mq-tabs-indicator"
          onValueChange={(value) => {
            if (isContactDetailTab(value)) {
              setActiveTab(value);
            }
          }}
          tabs={tabs}
          value={activeTab}
          variant="underline"
        />

        <div
          aria-labelledby={`${tabsId}-tab-${activeTab}`}
          className="mt-5"
          id={`${tabsId}-panel-${activeTab}`}
          role="tabpanel"
        >
          {tabPanel}
        </div>
      </div>

      <EditContactEmailDialog
        contact={contact}
        finalFocus={editEmailButton}
        key={editingEmail.key}
        onExited={editingEmail.handleExited}
        onOpenChange={editingEmail.handleOpenChange}
        open={editingEmail.open}
        organization={organization}
      />

      {hasLists ? (
        <AddToListDialog
          contactIds={[contact.id]}
          finalFocus={addToListFocusRef}
          key={addingToList.key}
          lists={lists}
          onExited={addingToList.handleExited}
          onOpenChange={addingToList.handleOpenChange}
          open={addingToList.open}
          organization={organization}
        />
      ) : null}

      <UnsubscribeContactDialog
        contact={contact}
        finalFocus={unsubscribeTriggerRef}
        key={unsubscribing.key}
        onExited={() => {
          unsubscribing.handleExited();
          setUnsubscribingSub(undefined);
        }}
        onOpenChange={unsubscribing.handleOpenChange}
        open={unsubscribing.open}
        organization={organization}
        subscription={unsubscribingSub}
      />

      <DeleteContactDialog
        contact={contact}
        finalFocus={moreActionsButton}
        key={deleting.key}
        onDeleted={() => {
          void navigate({ replace: true, to: "/contacts" });
          requestAnimationFrame(() => {
            document.querySelector<HTMLElement>("#main")?.focus();
          });
        }}
        onExited={deleting.handleExited}
        onOpenChange={deleting.handleOpenChange}
        open={deleting.open}
        organization={organization}
      />
    </PageFrame>
  );
};

/**
 * Contact detail view (`/contacts/$contactId`): profile summary, consent and
 * Suppression notices, manual Subscription management, Lifetime engagement
 * breakdown, custom field editing, email editing, and Contact deletion.
 */
export const ContactDetailPage = ({
  contactId,
  organization,
}: {
  contactId: ContactId;
  organization: Organization;
}) => {
  const contactQuery = useContact(organization.id, contactId);
  const consentQuery = useContactConsentEvents(organization.id, contactId);
  const listsQuery = useLists(organization.id);
  const fieldsQuery = useContactFields(organization.id);
  const tagsQuery = useTags(organization.id);

  const queries = [
    contactQuery,
    consentQuery,
    listsQuery,
    fieldsQuery,
    tagsQuery,
  ] as const;

  if (queries.some(loadingFirstTime)) {
    return (
      <PageFrame>
        <PageAreaLoading label="Loading contact" />
      </PageFrame>
    );
  }

  if (contactQuery.data === undefined) {
    return (
      <PageFrame>
        <LoadFailed
          headingLevel="h1"
          onRetry={() => {
            for (const query of queries) {
              if (query.isError) {
                void query.refetch();
              }
            }
          }}
          retrying={contactQuery.isFetching}
          title="Contact didn’t load"
        />
      </PageFrame>
    );
  }

  if (contactQuery.data === null) {
    return (
      <PageFrame>
        <EmptyState
          actions={
            <LinkButton href="/contacts" variant="primary">
              Back to contacts
            </LinkButton>
          }
          description="It may have been deleted, or it belongs to another organization."
          headingLevel="h1"
          icon="slot"
          title="That contact doesn’t exist"
        />
      </PageFrame>
    );
  }

  if (
    consentQuery.data === undefined ||
    listsQuery.data === undefined ||
    fieldsQuery.data === undefined ||
    tagsQuery.data === undefined
  ) {
    return (
      <PageFrame>
        <LoadFailed
          headingLevel="h1"
          onRetry={() => {
            for (const query of queries) {
              if (query.isError) {
                void query.refetch();
              }
            }
          }}
          retrying={queries.some((query) => query.isFetching)}
          title="Contact details didn’t load"
        />
      </PageFrame>
    );
  }

  return (
    <ContactDetailContent
      consentEvents={consentQuery.data}
      contact={contactQuery.data}
      customFields={fieldsQuery.data}
      key={contactQuery.data.id}
      lists={listsQuery.data}
      organization={organization}
      tags={tagsQuery.data}
    />
  );
};
