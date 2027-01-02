import {
  Banner,
  Breadcrumbs,
  Button,
  DropdownMenu,
  InlineCopyText,
  LinkButton,
} from "@cloudflare/kumo";
import {
  daysUntilConsentExpiry,
  hasRole,
  isContactSnoozed,
  isRtlLocale,
  isSubscriptionActive,
  isSubscriptionConsentExpired,
  legalBasisSupportsExpiry,
  RECIPIENT_LOCALE_INFO,
  ADDRESS_VERIFICATION_CACHE_DAYS,
  splitEmailAddress,
} from "@repo/domain";
import type {
  AddressFlag,
  ConsentEvent,
  ConsentLegalBasis,
  Contact,
  ContactEvent,
  ContactField,
  ContactFieldValue,
  ContactId,
  ContactSuppression,
  EmailFrequency,
  EventId,
  List,
  ListId,
  Organization,
  RecipientLocale,
  Subscription,
  SuppressionReason,
  Tag,
} from "@repo/domain";
import { Link, useNavigate } from "@tanstack/react-router";
import { DateTime, Predicate } from "effect";
import { useEffect, useId, useRef, useState } from "react";

import { matchApiError } from "../../api-errors.ts";
import { loadingFirstTime } from "../../api.ts";
import { QuiltStatusBlock, SquareChip } from "../../brand/quilt-block.tsx";
import {
  ALL_RECIPIENT_LOCALE_OPTIONS,
  BdiLocaleFullLabel,
  parseRecipientLocaleOption,
} from "../../i18n/locale-ui.tsx";
import {
  CaretUpDownIcon,
  DotsThreeIcon,
  DownloadSimpleIcon,
  PlusIcon,
  TrashIcon,
} from "../../icons/icons.tsx";
import { useDialog } from "../../layout/action-dialog.tsx";
import { Breakable } from "../../layout/breakable.tsx";
import { BusyButton } from "../../layout/busy-button.tsx";
import { CursorPager } from "../../layout/cursor-pager.tsx";
import type { PageCursor } from "../../layout/cursor-pager.tsx";
import {
  EmptyState,
  LoadFailed,
  PatchLoader,
} from "../../layout/empty-state.tsx";
import { PageFrame } from "../../layout/page-frame.tsx";
import { PageAreaLoading } from "../../layout/page-states.tsx";
import { SearchablePicker } from "../../layout/searchable-picker.tsx";
import { UnderlineTabs } from "../../layout/tabs.tsx";
import { useConfirmationToast, useProblemToast } from "../../layout/toast.tsx";
import {
  UnsavedChangesDialog,
  useUnsavedChangesGuard,
} from "../../layout/unsaved-changes-guard.tsx";
import {
  useContact,
  useContactConsentEvents,
  useContactEvents,
  useContactFields,
  useLists,
  useResendListConfirmation,
  useSendReconfirmation,
  useTags,
  useUpdateContact,
  useUpdateSubscriptionConsent,
} from "../audience-api.ts";
import { formatCount, formatDay, wrappableAddress } from "../format.ts";
import { LabeledSelect } from "../labeled-select.tsx";
import { AddToListDialog } from "../lists/add-to-list-dialog.tsx";
import {
  SubscriptionStatusLabel,
  SUPPRESSION_REASON_LABELS,
} from "../subscription-status.tsx";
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
import { ContactTimelinePanel } from "./contact-timeline-panel.tsx";
import { DeleteContactDialog } from "./delete-contact-dialog.tsx";
import { EditContactEmailDialog } from "./edit-contact-email-dialog.tsx";
import { UnsubscribeContactDialog } from "./unsubscribe-contact-dialog.tsx";

const ONE_HUNDRED = 100;

type ContactDetailTab =
  | "activity"
  | "consent"
  | "events"
  | "fields"
  | "overview";

const isContactDetailTab = (value: string): value is ContactDetailTab =>
  value === "overview" ||
  value === "activity" ||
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
  const headingId = useId();
  const [cursor, setCursor] = useState<PageCursor<EventId> | null>(null);

  const eventsQuery = useContactEvents(
    organization.id,
    contactId,
    cursor ?? {}
  );

  const page = eventsQuery.data;

  const showPager =
    page !== undefined && (page.previous !== null || page.next !== null);

  const isRefetchError = eventsQuery.isError && page !== undefined;

  const refetchErrorBanner = isRefetchError ? (
    <div className="border-b border-kumo-hairline p-3 sm:px-5">
      <Banner
        action={
          <BusyButton
            busy={eventsQuery.isFetching}
            busyLabel="Retrying…"
            onClick={() => {
              void eventsQuery.refetch();
            }}
            size="sm"
            type="button"
            variant="secondary"
          >
            Try again
          </BusyButton>
        }
        className="[&>div]:flex-wrap"
        role="alert"
        title="Couldn’t load the latest events"
        variant="error"
      />
    </div>
  ) : null;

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
      <>
        {refetchErrorBanner}
        <EmptyState
          description="Custom events sent through POST /events or mapped from Incoming Webhooks appear here so you can verify exact event names and properties."
          title="No events recorded yet"
        />
      </>
    );
  } else {
    body = (
      <>
        {refetchErrorBanner}
        <ul
          aria-label="Recorded contact events"
          className={`divide-y divide-kumo-hairline ${eventsQuery.isPlaceholderData && eventsQuery.isFetching ? "opacity-60" : ""}`}
        >
          {page.events.map((event) => {
            const propEntries = Object.entries(event.properties);

            return (
              <li className="px-4 py-3.5 sm:px-5" key={event.id}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <code className="mq-inline-mono font-medium text-kumo-strong">
                      {event.name}
                    </code>
                    <SquareChip>{EVENT_SOURCE_LABELS[event.source]}</SquareChip>
                  </div>
                  <time
                    className="text-sm text-kumo-subtle tabular-nums"
                    dateTime={DateTime.formatIso(event.occurredAt)}
                  >
                    {formatEventTimestamp(event.occurredAt)}
                  </time>
                </div>
                {propEntries.length === 0 ? (
                  <p className="mt-1.5 text-sm text-kumo-subtle">
                    No properties
                  </p>
                ) : (
                  <dl className="mt-2 flex flex-wrap gap-x-4 gap-y-1.5 text-sm">
                    {propEntries.map(([key, value]) => (
                      <div
                        className="mq-inline-mono flex max-w-full items-baseline gap-1.5 rounded border border-kumo-hairline bg-kumo-recessed px-2 py-1"
                        key={key}
                      >
                        <dt className="break-words text-kumo-subtle">{key}:</dt>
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
      </>
    );
  }

  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-3">
      <h2 className="sr-only" id={headingId}>
        Events
      </h2>
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center sm:justify-end">
        <BusyButton
          busy={eventsQuery.isFetching}
          busyLabel="Refreshing…"
          className="h-8 rounded-lg px-3 text-sm max-sm:h-11 max-sm:w-full max-sm:justify-center max-sm:text-base"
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
      <div className="overflow-hidden rounded-xl border border-kumo-hairline bg-kumo-base">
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
              totalCapped={page.totalCapped}
            />
          </div>
        ) : null}
      </div>
    </section>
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

const headerStatusSentence = (contact: Contact, now: DateTime.Utc) => {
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

  if (contact.subscriptions.some((sub) => isSubscriptionActive(sub, now))) {
    return "Can receive campaigns.";
  }

  if (
    contact.subscriptions.some(
      (sub) =>
        sub.status === "subscribed" && isSubscriptionConsentExpired(sub, now)
    )
  ) {
    return "Implied consent expired. Excluded from marketing sends.";
  }

  return "Not currently subscribed to any list.";
};

const deliverabilityValue = (contact: Contact, now: DateTime.Utc) => {
  if (contact.suppression !== null) {
    return "Suppressed";
  }

  if (contact.optedOutAt !== null) {
    return "Opted out";
  }

  if (contact.subscriptions.length === 0) {
    return "No lists";
  }

  if (contact.subscriptions.some((sub) => isSubscriptionActive(sub, now))) {
    return "Reachable";
  }

  if (
    contact.subscriptions.some(
      (sub) =>
        sub.status === "subscribed" && isSubscriptionConsentExpired(sub, now)
    )
  ) {
    return "Consent expired";
  }

  return "Not subscribed";
};

const deliverabilitySubline = (contact: Contact) => {
  const parts: string[] = [];

  if (contact.suppression !== null && contact.optedOutAt !== null) {
    parts.push("Opted out");
  }

  if (contact.addressFlags.length > 0) {
    parts.push(
      `${formatCount(contact.addressFlags.length)} ${contact.addressFlags.length === 1 ? "address flag" : "address flags"}`
    );
  }

  return parts.length === 0 ? null : parts.join(", ");
};

const EXPIRING_SOON_DAYS = 30;

const LEGAL_BASIS_LABELS: Readonly<Record<ConsentLegalBasis, string>> = {
  express: "Express",
  implied_inquiry: "Implied inquiry",
  implied_purchase: "Implied purchase",
  legitimate_interest: "Legitimate interest",
};

const subscriptionsSummary = (
  subscriptions: readonly Subscription[],
  now: DateTime.Utc
) => {
  if (subscriptions.length === 0) {
    return "0 lists";
  }

  let subscribed = 0;
  let expired = 0;
  let pending = 0;
  let unsubscribed = 0;

  for (const sub of subscriptions) {
    if (sub.status === "subscribed") {
      if (isSubscriptionConsentExpired(sub, now)) {
        expired += 1;
      } else {
        subscribed += 1;
      }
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

  if (expired > 0) {
    parts.push(`${formatCount(expired)} expired`);
  }

  if (pending > 0) {
    parts.push(`${formatCount(pending)} pending`);
  }

  if (parts.length === 0 && unsubscribed > 0) {
    parts.push(`${formatCount(unsubscribed)} unsubscribed`);
  }

  return parts.join(", ");
};

const engagementSummary = (contact: Contact) => {
  const { sent } = contact.engagement;

  return sent === 0 ? "No emails sent yet" : `${formatCount(sent)} sent`;
};

const engagementDetail = (contact: Contact) => {
  const { clicked, opened, sent } = contact.engagement;

  if (sent === 0) {
    return null;
  }

  const openLabel = opened === 1 ? "open" : "opens";
  const clickLabel = clicked === 1 ? "click" : "clicks";

  return `${formatCount(opened)} ${openLabel}, ${formatCount(clicked)} ${clickLabel}`;
};

const issuesSummary = (contact: Contact) => {
  const { bounced, complained, unsubscribed } = contact.engagement;

  if (bounced === 0 && complained === 0 && unsubscribed === 0) {
    return "0 bounces, 0 complaints";
  }

  const parts: string[] = [];

  if (bounced > 0) {
    parts.push(
      `${formatCount(bounced)} ${bounced === 1 ? "bounce" : "bounces"}`
    );
  }

  if (complained > 0) {
    parts.push(
      `${formatCount(complained)} ${complained === 1 ? "complaint" : "complaints"}`
    );
  }

  if (unsubscribed > 0) {
    parts.push(`${formatCount(unsubscribed)} unsubscribed`);
  }

  return parts.join(", ");
};

const subscriptionSubtitleInfo = (
  subscription: Subscription,
  now: DateTime.Utc
) => {
  const day = formatDay(subscription.updatedAt);

  if (subscription.status === "pending") {
    return {
      text: `Confirmation sent ${day}`,
      tone: "muted" as const,
    };
  }

  if (subscription.status === "unsubscribed") {
    return {
      text: `Unsubscribed ${day}. Only contact can re-subscribe.`,
      tone: "muted" as const,
    };
  }

  const daysLeft = daysUntilConsentExpiry(subscription, now);

  if (subscription.consentExpiresAt !== null && daysLeft !== null) {
    const expiryDay = formatDay(subscription.consentExpiresAt);

    if (daysLeft <= 0) {
      return {
        text: `Expired ${expiryDay}. Automatically excluded from marketing sends.`,
        tone: "danger" as const,
      };
    }

    if (daysLeft <= EXPIRING_SOON_DAYS) {
      const dayLabel = daysLeft === 1 ? "day" : "days";

      return {
        text: `Consent expires in ${formatCount(daysLeft)} ${dayLabel} (${expiryDay})`,
        tone: "warn" as const,
      };
    }

    return {
      text: `Subscribed ${day}. Expires ${expiryDay}.`,
      tone: "muted" as const,
    };
  }

  if (subscription.consentSource === "double-opt-in") {
    return {
      text: `Double opt-in confirmed ${subscription.consentedAt === null ? day : formatDay(subscription.consentedAt)}. No expiry.`,
      tone: "muted" as const,
    };
  }

  return {
    text: `Subscribed ${day}. No expiry.`,
    tone: "muted" as const,
  };
};

const percentLabel = (count: number, total: number) =>
  total === 0 ? "0%" : `${((count / total) * ONE_HUNDRED).toFixed(1)}%`;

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

const deliverabilityTone = (contact: Contact, now: DateTime.Utc) => {
  if (contact.suppression !== null) {
    return "danger" as const;
  }

  if (contact.optedOutAt !== null || contact.addressFlags.length > 0) {
    return "warn" as const;
  }

  if (contact.subscriptions.some((sub) => isSubscriptionActive(sub, now))) {
    return "ok" as const;
  }

  if (
    contact.subscriptions.some(
      (sub) =>
        sub.status === "subscribed" && isSubscriptionConsentExpired(sub, now)
    )
  ) {
    return "danger" as const;
  }

  return "grey" as const;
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

const AddressFlagsSection = ({
  contact,
  organization,
}: {
  readonly contact: Contact;
  readonly organization: Organization;
}) => {
  const headingId = useId();
  const canManage = hasRole(organization.role, "admin");

  const recheckDay =
    contact.addressVerifiedAt === null
      ? null
      : formatDay(
          DateTime.add(contact.addressVerifiedAt, {
            days: ADDRESS_VERIFICATION_CACHE_DAYS,
          })
        );

  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-3">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <div className="flex items-baseline gap-2">
          <h2
            className="font-display text-display-xs font-semibold text-kumo-strong"
            id={headingId}
          >
            Address flags
          </h2>
          <span className="text-sm font-normal text-kumo-subtle tabular-nums">
            {formatCount(contact.addressFlags.length)}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {recheckDay === null ? null : (
            <span className="text-xs text-kumo-subtle">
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
      </div>
      <ul className="border-t border-kumo-hairline">
        {contact.addressFlags.map((flag) => {
          const detail = addressFlagDetails(flag, contact.email);

          return (
            <li
              className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-kumo-hairline py-3 last:border-b-0"
              key={flag}
            >
              <div className="min-w-0 flex-1">
                <div className="flex items-start gap-2 text-base font-semibold text-kumo-strong">
                  <span className="flex h-lh shrink-0 items-center">
                    <QuiltStatusBlock tone={detail.tone} />
                  </span>
                  <span>{detail.title}</span>
                </div>
                <p className="mt-0.5 text-sm break-words text-kumo-subtle">
                  {detail.description}
                </p>
              </div>
              {detail.isVendor && contact.addressVerifiedAt !== null ? (
                <span className="shrink-0 text-sm text-kumo-subtle">
                  Verified {formatDay(contact.addressVerifiedAt)}
                </span>
              ) : null}
            </li>
          );
        })}
      </ul>
      <p className="text-sm text-kumo-subtle">
        This contact stays subscribed. Exclude flagged addresses from campaigns
        using a Segment rule.
      </p>
    </section>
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
      SubscriptionNotPending:
        "This contact is no longer pending confirmation on that list.",
    },
  });

const detailOrFallback = (error: Error, fallback: string) =>
  Predicate.hasProperty(error, "detail") &&
  Predicate.isString(error.detail) &&
  error.detail.trim() !== ""
    ? error.detail.trim()
    : fallback;

/** Maps API errors from sending a CASL re-confirmation email to user-facing copy. */
export const sendReconfirmationFailureMessage = (error: Error) =>
  matchApiError(error, {
    fallback:
      "Mailquilt couldn’t send the re-confirmation email. Check your connection, then try again.",
    overrides: {
      InsufficientScope:
        "You don’t have permission to manage list subscriptions in this organization.",
      OrganizationNotFound: "This organization is no longer available.",
      OrganizationSuspended:
        "This organization is suspended and cannot send email.",
      PlanVolumeLimitReached:
        "Your plan’s monthly send limit has been reached.",
      SendFailed:
        "Your provider refused the re-confirmation email. Check Provider settings.",
      SubscriptionNotFound: "This subscription no longer exists.",
      SubscriptionNotSubscribed: (failure) =>
        detailOrFallback(
          failure,
          "This subscription is not eligible for a re-confirmation email."
        ),
    },
  });

/** Maps API errors from upgrading a Subscription's consent basis to user-facing copy. */
export const upgradeConsentFailureMessage = (error: Error) =>
  matchApiError(error, {
    fallback:
      "Mailquilt couldn’t update consent. Check your connection, then try again.",
    overrides: {
      ContactNotFound:
        "This contact no longer exists. Reload the page, then try again.",
      InsufficientScope:
        "You don’t have permission to update contacts in this organization.",
      ListNotFound: "This list no longer exists.",
      OrganizationNotFound: "This organization is no longer available.",
      SubscriptionNotFound: "This subscription no longer exists.",
      SubscriptionNotSubscribed: (failure) =>
        detailOrFallback(
          failure,
          "This contact is no longer subscribed to that list."
        ),
    },
  });

const SubscriptionsSection = ({
  contact,
  emptyAddButton,
  hasLists,
  now,
  onAddToList,
  onUnsubscribe,
  organization,
}: {
  contact: Contact;
  emptyAddButton: React.RefObject<HTMLButtonElement | null>;
  hasLists: boolean;
  now: DateTime.Utc;
  onAddToList: () => void;
  onUnsubscribe: (
    subscription: Subscription,
    trigger: HTMLButtonElement
  ) => void;
  organization: Organization;
}) => {
  const headingId = useId();
  const resend = useResendListConfirmation(organization.id);
  const sendReconfirm = useSendReconfirmation(organization.id);
  const updateConsent = useUpdateSubscriptionConsent(organization.id);
  const confirmToast = useConfirmationToast();

  const problemToast = useProblemToast(
    `contact-resend-confirmation-${contact.id}`,
    contact.id
  );

  const [resendingListId, setResendingListId] = useState<ListId | null>(null);

  const [reconfirmingListId, setReconfirmingListId] = useState<ListId | null>(
    null
  );

  const [upgradingListId, setUpgradingListId] = useState<ListId | null>(null);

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

  const handleSendReconfirmation = (subscription: Subscription) => {
    if (reconfirmingListId !== null) {
      return;
    }

    problemToast.clear();
    setReconfirmingListId(subscription.listId);

    sendReconfirm.mutate(
      { contactId: contact.id, listId: subscription.listId },
      {
        onError: (error) => {
          problemToast.show({ title: sendReconfirmationFailureMessage(error) });
        },
        onSettled: () => {
          setReconfirmingListId((current) =>
            current === subscription.listId ? null : current
          );
        },
        onSuccess: () => {
          confirmToast.add({
            description: `A re-confirmation link was sent to ${wrappableAddress(contact.email)}.`,
            title: "Re-confirmation email sent",
          });
        },
      }
    );
  };

  const handleUpgradeToExpress = (subscription: Subscription) => {
    if (upgradingListId !== null) {
      return;
    }

    problemToast.clear();
    setUpgradingListId(subscription.listId);

    updateConsent.mutate(
      {
        consentExpiresAt: null,
        contactId: contact.id,
        legalBasis: "express",
        listId: subscription.listId,
      },
      {
        onError: (error) => {
          problemToast.show({ title: upgradeConsentFailureMessage(error) });
        },
        onSettled: () => {
          setUpgradingListId((current) =>
            current === subscription.listId ? null : current
          );
        },
        onSuccess: () => {
          confirmToast.add({
            description: `${subscription.listName} now has express consent with no expiry.`,
            title: "Upgraded to express consent",
          });
        },
      }
    );
  };

  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-3">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <div className="flex items-baseline gap-2">
          <h2
            className="font-display text-display-xs font-semibold text-kumo-strong"
            id={headingId}
          >
            Subscriptions
          </h2>
          <span className="text-sm font-normal text-kumo-subtle tabular-nums">
            {formatCount(contact.subscriptions.length)}
          </span>
        </div>
        <span className="text-xs text-kumo-subtle">
          Consent status per list
        </span>
      </div>
      {contact.subscriptions.length === 0 ? (
        <div className="border-t border-kumo-hairline pt-2">
          <EmptyState
            actions={
              hasLists ? (
                <Button
                  icon={PlusIcon}
                  onClick={onAddToList}
                  ref={emptyAddButton}
                  variant="primary"
                >
                  Add to list
                </Button>
              ) : (
                <LinkButton href="/lists" variant="primary">
                  Create a list
                </LinkButton>
              )
            }
            description="Add this contact to a list so they can receive campaigns sent to it."
            icon="slot"
            title="Not on any lists yet"
          />
        </div>
      ) : (
        <ul className="border-t border-kumo-hairline">
          {contact.subscriptions.map((subscription) => {
            const subtitle = subscriptionSubtitleInfo(subscription, now);

            const expired =
              subscription.status === "subscribed" &&
              isSubscriptionConsentExpired(subscription, now);

            const isImpliedActive =
              subscription.status === "subscribed" &&
              !expired &&
              legalBasisSupportsExpiry(subscription.legalBasis) &&
              contact.optedOutAt === null &&
              contact.suppression === null;

            const canUpgradeExpired = expired && contact.optedOutAt === null;

            const toneClasses = {
              danger: "text-sm text-kumo-danger",
              muted: "text-sm text-kumo-subtle",
              warn: "text-sm text-(--mq-warning-text)",
            } as const;

            const subtitleClass = toneClasses[subtitle.tone];

            return (
              <li
                className="flex flex-col gap-2.5 border-b border-kumo-hairline py-3.5 last:border-b-0 sm:flex-row sm:items-center sm:justify-between sm:gap-x-4"
                key={subscription.listId}
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <Link
                      className="rounded-xs text-base font-medium break-words text-kumo-strong hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-kumo-focus"
                      params={{ listId: subscription.listId }}
                      to="/lists/$listId"
                    >
                      {subscription.listName}
                    </Link>
                    <SquareChip>
                      {LEGAL_BASIS_LABELS[subscription.legalBasis]}
                    </SquareChip>
                    {expired ? (
                      <SquareChip tone="danger">Expired</SquareChip>
                    ) : null}
                  </div>
                  <p className={subtitleClass}>{subtitle.text}</p>
                </div>
                <div className="flex flex-wrap items-center gap-2 sm:shrink-0 sm:justify-end sm:gap-3">
                  {expired ? null : (
                    <SubscriptionStatusLabel status={subscription.status} />
                  )}
                  {canUpgradeExpired ? (
                    <BusyButton
                      busy={upgradingListId === subscription.listId}
                      busyLabel="Upgrading…"
                      disabled={
                        upgradingListId !== null &&
                        upgradingListId !== subscription.listId
                      }
                      onClick={() => handleUpgradeToExpress(subscription)}
                      size="sm"
                      type="button"
                      variant="secondary"
                    >
                      Upgrade to express
                      <span className="sr-only">
                        {" "}
                        for {subscription.listName}
                      </span>
                    </BusyButton>
                  ) : null}
                  {isImpliedActive ? (
                    <BusyButton
                      busy={reconfirmingListId === subscription.listId}
                      busyLabel="Sending…"
                      disabled={
                        reconfirmingListId !== null &&
                        reconfirmingListId !== subscription.listId
                      }
                      onClick={() => handleSendReconfirmation(subscription)}
                      size="sm"
                      type="button"
                      variant="secondary"
                    >
                      Send re-confirmation
                      <span className="sr-only">
                        {" "}
                        for {subscription.listName}
                      </span>
                    </BusyButton>
                  ) : null}
                  {subscription.status === "pending" &&
                  contact.optedOutAt === null &&
                  contact.suppression === null ? (
                    <BusyButton
                      busy={resendingListId === subscription.listId}
                      busyLabel="Sending…"
                      disabled={
                        resendingListId !== null &&
                        resendingListId !== subscription.listId
                      }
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
                      variant="secondary"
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
            );
          })}
        </ul>
      )}
    </section>
  );
};

const OverviewActivityNote = ({ contact }: { contact: Contact }) => {
  const { engagement } = contact;

  if (engagement.sent === 0) {
    return null;
  }

  const parts: string[] = [];

  if (engagement.lastSentAt !== null) {
    parts.push(`Last sent ${formatDay(engagement.lastSentAt)}`);
  }

  parts.push(
    engagement.lastOpenedAt === null
      ? `Opened ${percentLabel(engagement.opened, engagement.sent)}`
      : `Last opened ${formatDay(engagement.lastOpenedAt)} (${percentLabel(engagement.opened, engagement.sent)})`,
    engagement.lastClickedAt === null
      ? `Clicked ${percentLabel(engagement.clicked, engagement.sent)}`
      : `Last clicked ${formatDay(engagement.lastClickedAt)} (${percentLabel(engagement.clicked, engagement.sent)})`
  );

  return (
    <p className="border-t border-kumo-hairline pt-4 text-sm text-kumo-subtle tabular-nums">
      {parts.join(", ")}
    </p>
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
  const headingId = useId();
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
    <section aria-labelledby={headingId} className="flex flex-col gap-4">
      <h2 className="sr-only" id={headingId}>
        Custom fields
      </h2>
      {customFields.length === 0 ? (
        <EmptyState
          actions={
            <LinkButton href="/contacts/fields" variant="secondary">
              Manage custom fields
            </LinkButton>
          }
          description={`No custom fields defined in ${organization.name} yet.`}
          icon="slot"
          title="No custom fields yet"
        />
      ) : (
        <form
          className="flex flex-col gap-5"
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
          <div className="mq-form-end">
            <BusyButton
              busy={update.isPending}
              busyLabel="Saving…"
              type="submit"
              variant="primary"
            >
              Save changes
            </BusyButton>
          </div>
        </form>
      )}
    </section>
  );
};

const PREFERRED_LANGUAGE_FAILURE_OVERRIDES = {
  ContactNotFound:
    "This contact no longer exists. Reload the page, then try again.",
  InsufficientScope:
    "You don’t have permission to update contacts in this organization.",
  OrganizationNotFound: "This organization is no longer available.",
};

const PreferredLanguageSection = ({
  contact,
  organization,
}: {
  readonly contact: Contact;
  readonly organization: Organization;
}) => {
  const headingId = useId();
  const pickerId = useId();
  const valueId = useId();
  const update = useUpdateContact(organization.id);
  const toasts = useConfirmationToast();

  const problemToast = useProblemToast(
    `contact-locale-${contact.id}`,
    `${contact.id}-${contact.locale ?? "unset"}`
  );

  const [selectedLocale, setSelectedLocale] = useState<RecipientLocale | null>(
    contact.locale
  );

  const [lastSyncedContactLocale, setLastSyncedContactLocale] =
    useState<RecipientLocale | null>(contact.locale);

  if (lastSyncedContactLocale !== contact.locale) {
    setLastSyncedContactLocale(contact.locale);
    setSelectedLocale(contact.locale);
  }

  const fallbackInfo = RECIPIENT_LOCALE_INFO[organization.recipientLocale];

  const saveLocale = (nextLocale: RecipientLocale | null) => {
    if (update.isPending || nextLocale === contact.locale) {
      return;
    }

    const previousLocale = selectedLocale;
    problemToast.clear();
    setSelectedLocale(nextLocale);

    update.mutate(
      { contactId: contact.id, locale: nextLocale },
      {
        onError: (error) => {
          setSelectedLocale(previousLocale);
          problemToast.show({
            title: matchApiError(error, {
              fallback:
                "Mailquilt couldn’t save the preferred language. Try again.",
              overrides: PREFERRED_LANGUAGE_FAILURE_OVERRIDES,
            }),
          });
        },
        onSuccess: (updated) => {
          setSelectedLocale(updated.locale);
          setLastSyncedContactLocale(updated.locale);
          toasts.add({
            title:
              updated.locale === null
                ? "Cleared preferred language"
                : `Saved preferred language (${updated.locale})`,
          });
        },
      }
    );
  };

  return (
    <section
      aria-labelledby={headingId}
      className="flex flex-col gap-3 border-t border-kumo-hairline pt-6 sm:flex-row sm:items-center sm:justify-between sm:gap-6"
    >
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <h2
            className="font-display text-display-xs font-semibold text-kumo-strong"
            id={headingId}
          >
            Preferred language
          </h2>
          {selectedLocale !== null && isRtlLocale(selectedLocale) ? (
            <SquareChip tone="strong">RTL</SquareChip>
          ) : null}
        </div>
        <p className="mt-0.5 text-sm text-kumo-subtle">
          Picks a matching language variant on multilingual sends. Falls back to{" "}
          {fallbackInfo.englishName} when unset.
        </p>
      </div>

      <div className="flex w-full min-w-0 items-center gap-2 sm:w-auto sm:shrink-0">
        <div className="min-w-0 flex-1 sm:min-w-[220px]">
          <SearchablePicker
            clearOption={{
              detail: `Fallback to ${fallbackInfo.englishName}`,
              label: "Unset (use campaign default)",
            }}
            disabled={update.isPending}
            emptyMessage="No matching language"
            label="Preferred language"
            mode="single"
            onClear={() => saveLocale(null)}
            onSelect={(id) => {
              const parsed = parseRecipientLocaleOption(id);

              if (parsed !== undefined) {
                saveLocale(parsed);
              }
            }}
            options={ALL_RECIPIENT_LOCALE_OPTIONS}
            searchPlaceholder="Search 50 languages…"
            trigger={
              <button
                aria-labelledby={`${headingId} ${valueId}`}
                className="mq-picker-button inline-flex h-9 w-full cursor-pointer items-center justify-between gap-2 rounded-lg bg-kumo-control px-3 text-base text-kumo-strong ring ring-kumo-line hover:bg-kumo-tint focus-visible:outline-2 focus-visible:outline-kumo-focus disabled:cursor-not-allowed disabled:opacity-50 max-sm:h-11 max-sm:text-lg pointer-coarse:h-11 pointer-coarse:text-lg"
                data-empty={selectedLocale === null ? "" : undefined}
                disabled={update.isPending}
                id={pickerId}
                type="button"
              >
                <span className="min-w-0 truncate" id={valueId}>
                  {selectedLocale === null ? (
                    "Unset (use campaign default)"
                  ) : (
                    <BdiLocaleFullLabel locale={selectedLocale} />
                  )}
                </span>
                <CaretUpDownIcon
                  aria-hidden="true"
                  className="size-4 shrink-0 text-kumo-subtle"
                />
              </button>
            }
            value={selectedLocale ?? undefined}
          />
        </div>

        {selectedLocale === null ? null : (
          <Button
            className="shrink-0 justify-center max-sm:h-11 max-sm:text-lg pointer-coarse:h-11"
            disabled={update.isPending}
            onClick={() => saveLocale(null)}
            type="button"
            variant="secondary"
          >
            Clear
          </Button>
        )}
      </div>
    </section>
  );
};

const EMAIL_FREQUENCY_OPTIONS: Readonly<Record<EmailFrequency, string>> = {
  all: "All updates",
  monthly: "Monthly highlights",
  weekly: "Weekly digest",
};

const isEmailFrequency = (value: unknown): value is EmailFrequency =>
  value === "all" || value === "weekly" || value === "monthly";

const EmailPreferencesSection = ({
  contact,
  now,
  organization,
}: {
  readonly contact: Contact;
  readonly now: DateTime.Utc;
  readonly organization: Organization;
}) => {
  const headingId = useId();
  const frequencyId = useId();
  const update = useUpdateContact(organization.id);
  const toasts = useConfirmationToast();

  const problemToast = useProblemToast(
    `contact-email-preferences-${contact.id}`,
    contact.id
  );

  const snoozed = isContactSnoozed(contact, now);

  const saveFrequency = (next: EmailFrequency) => {
    if (update.isPending || next === contact.emailFrequency) {
      return;
    }

    problemToast.clear();

    update.mutate(
      { contactId: contact.id, emailFrequency: next },
      {
        onError: (error) => {
          problemToast.show({
            title: matchApiError(error, {
              fallback:
                "Mailquilt couldn’t update email frequency. Check your connection, then try again.",
              overrides: {
                ContactNotFound: "This contact no longer exists.",
                InsufficientScope:
                  "You don’t have permission to edit contacts.",
              },
            }),
          });
        },
        onSuccess: () => {
          toasts.add({
            title: `Updated email frequency to ${EMAIL_FREQUENCY_OPTIONS[next]}`,
          });
        },
      }
    );
  };

  const resumeSnooze = () => {
    if (update.isPending || !snoozed) {
      return;
    }

    problemToast.clear();

    update.mutate(
      { contactId: contact.id, snoozedUntil: null },
      {
        onError: (error) => {
          problemToast.show({
            title: matchApiError(error, {
              fallback:
                "Mailquilt couldn’t resume marketing emails. Check your connection, then try again.",
              overrides: {
                ContactNotFound: "This contact no longer exists.",
                InsufficientScope:
                  "You don’t have permission to edit contacts.",
              },
            }),
          });
        },
        onSuccess: () => {
          toasts.add({ title: "Resumed marketing emails" });
        },
      }
    );
  };

  return (
    <section
      aria-labelledby={headingId}
      className="flex flex-col gap-4 border-t border-kumo-hairline pt-6 sm:flex-row sm:items-center sm:justify-between sm:gap-6"
    >
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <h2
            className="font-display text-display-xs font-semibold text-kumo-strong"
            id={headingId}
          >
            Email preferences
          </h2>
          {snoozed && contact.snoozedUntil !== null ? (
            <SquareChip tone="strong">
              Snoozed until {formatDay(contact.snoozedUntil)}
            </SquareChip>
          ) : null}
        </div>
        <p className="mt-0.5 text-sm text-kumo-subtle">
          {snoozed && contact.snoozedUntil !== null
            ? `Marketing campaigns and automations skip this contact until ${formatDay(contact.snoozedUntil)}. Transactional messages still send.`
            : "Recipient-chosen marketing cadence and temporary snooze status."}
        </p>
      </div>

      <div className="flex w-full flex-col gap-3 sm:w-auto sm:shrink-0 sm:flex-row sm:items-center">
        <div className="flex items-center gap-2 sm:shrink-0">
          <label
            className="shrink-0 text-sm font-medium whitespace-nowrap text-kumo-subtle"
            htmlFor={frequencyId}
          >
            Frequency
          </label>
          <div className="min-w-[180px] flex-1 sm:flex-initial">
            <LabeledSelect
              className="w-full"
              disabled={update.isPending}
              id={frequencyId}
              items={EMAIL_FREQUENCY_OPTIONS}
              onValueChange={(value) => {
                if (isEmailFrequency(value)) {
                  saveFrequency(value);
                }
              }}
              touchTall
              value={contact.emailFrequency}
            >
              <LabeledSelect.Option value="all">
                All updates
              </LabeledSelect.Option>
              <LabeledSelect.Option value="weekly">
                Weekly digest
              </LabeledSelect.Option>
              <LabeledSelect.Option value="monthly">
                Monthly highlights
              </LabeledSelect.Option>
            </LabeledSelect>
          </div>
        </div>

        {snoozed ? (
          <BusyButton
            busy={update.isPending}
            busyLabel="Resuming…"
            className="shrink-0 justify-center max-sm:h-11 max-sm:w-full max-sm:text-base pointer-coarse:h-11"
            onClick={resumeSnooze}
            type="button"
            variant="secondary"
          >
            Resume emails
          </BusyButton>
        ) : null}
      </div>
    </section>
  );
};

type TrackingConsentChoice = "inherit" | "opt_in" | "opt_out";

const trackingChoiceOf = (value: boolean | null) => {
  if (value === true) {
    return "opt_in" as const;
  }

  if (value === false) {
    return "opt_out" as const;
  }

  return "inherit" as const;
};

const trackingValueFromChoice = (choice: TrackingConsentChoice) => {
  if (choice === "opt_in") {
    return true;
  }

  if (choice === "opt_out") {
    return false;
  }

  return null;
};

const isTrackingConsentChoice = (
  value: unknown
): value is TrackingConsentChoice =>
  value === "inherit" || value === "opt_in" || value === "opt_out";

const TrackingConsentSection = ({
  contact,
  organization,
}: {
  readonly contact: Contact;
  readonly organization: Organization;
}) => {
  const headingId = useId();
  const opensId = useId();
  const clicksId = useId();
  const update = useUpdateContact(organization.id);
  const toasts = useConfirmationToast();

  const problemToast = useProblemToast(
    `contact-tracking-consent-${contact.id}`,
    contact.id
  );

  const defaultLabel =
    organization.trackingPrivacyProfile === "strict_default_off"
      ? "Org default (Off)"
      : "Org default (On)";

  const options = {
    inherit: defaultLabel,
    opt_in: "Opted in",
    opt_out: "Opted out",
  };

  const saveOverride = (
    field: "openPixelAllowed" | "clickProfilingAllowed",
    choice: TrackingConsentChoice
  ) => {
    const nextValue = trackingValueFromChoice(choice);
    const currentValue = contact[field];

    if (update.isPending || nextValue === currentValue) {
      return;
    }

    problemToast.clear();
    update.mutate(
      field === "openPixelAllowed"
        ? { contactId: contact.id, openPixelAllowed: nextValue }
        : { clickProfilingAllowed: nextValue, contactId: contact.id },
      {
        onError: (error) => {
          problemToast.show({
            title: matchApiError(error, {
              fallback: "Mailquilt couldn’t save tracking consent. Try again.",
              overrides: PREFERRED_LANGUAGE_FAILURE_OVERRIDES,
            }),
          });
        },
        onSuccess: () => {
          toasts.add({
            title:
              field === "openPixelAllowed"
                ? "Updated open-tracking preference"
                : "Updated click-tracking preference",
          });
        },
      }
    );
  };

  return (
    <section
      aria-labelledby={headingId}
      className="flex flex-col gap-3 border-t border-kumo-hairline pt-6 sm:flex-row sm:items-center sm:justify-between sm:gap-6"
    >
      <div className="min-w-0 flex-1">
        <h2
          className="font-display text-display-xs font-semibold text-kumo-strong"
          id={headingId}
        >
          Tracking consent
        </h2>
        <p className="mt-0.5 text-sm text-kumo-subtle">
          Override open-pixel and click-link measurement for this contact. Unset
          inherits your organization profile.
        </p>
      </div>

      <div className="flex w-full flex-col gap-3 sm:w-auto sm:shrink-0 sm:flex-row sm:items-center">
        <div className="flex items-center gap-2 sm:shrink-0">
          <label
            className="shrink-0 text-sm font-medium whitespace-nowrap text-kumo-subtle"
            htmlFor={opensId}
          >
            Opens
          </label>
          <div className="min-w-[172px] flex-1 sm:flex-initial">
            <LabeledSelect
              className="w-full"
              disabled={update.isPending}
              id={opensId}
              items={options}
              onValueChange={(value) => {
                if (isTrackingConsentChoice(value)) {
                  saveOverride("openPixelAllowed", value);
                }
              }}
              touchTall
              value={trackingChoiceOf(contact.openPixelAllowed)}
            >
              <LabeledSelect.Option value="inherit">
                {defaultLabel}
              </LabeledSelect.Option>
              <LabeledSelect.Option value="opt_in">
                Opted in
              </LabeledSelect.Option>
              <LabeledSelect.Option value="opt_out">
                Opted out
              </LabeledSelect.Option>
            </LabeledSelect>
          </div>
        </div>

        <div className="flex items-center gap-2 sm:shrink-0">
          <label
            className="shrink-0 text-sm font-medium whitespace-nowrap text-kumo-subtle"
            htmlFor={clicksId}
          >
            Clicks
          </label>
          <div className="min-w-[172px] flex-1 sm:flex-initial">
            <LabeledSelect
              className="w-full"
              disabled={update.isPending}
              id={clicksId}
              items={options}
              onValueChange={(value) => {
                if (isTrackingConsentChoice(value)) {
                  saveOverride("clickProfilingAllowed", value);
                }
              }}
              touchTall
              value={trackingChoiceOf(contact.clickProfilingAllowed)}
            >
              <LabeledSelect.Option value="inherit">
                {defaultLabel}
              </LabeledSelect.Option>
              <LabeledSelect.Option value="opt_in">
                Opted in
              </LabeledSelect.Option>
              <LabeledSelect.Option value="opt_out">
                Opted out
              </LabeledSelect.Option>
            </LabeledSelect>
          </div>
        </div>
      </div>
    </section>
  );
};

const ContactOverviewTabPanel = ({
  contact,
  emptyAddToListButton,
  hasLists,
  now,
  onAddToList,
  onUnsubscribe,
  organization,
  tags,
}: {
  readonly contact: Contact;
  readonly emptyAddToListButton: React.RefObject<HTMLButtonElement | null>;
  readonly hasLists: boolean;
  readonly now: DateTime.Utc;
  readonly onAddToList: () => void;
  readonly onUnsubscribe: (
    subscription: Subscription,
    trigger: HTMLButtonElement
  ) => void;
  readonly organization: Organization;
  readonly tags: readonly Tag[];
}) => (
  <div className="flex flex-col gap-7">
    {contact.addressFlags.length > 0 ? (
      <AddressFlagsSection contact={contact} organization={organization} />
    ) : null}
    <SubscriptionsSection
      contact={contact}
      emptyAddButton={emptyAddToListButton}
      hasLists={hasLists}
      now={now}
      onAddToList={onAddToList}
      onUnsubscribe={onUnsubscribe}
      organization={organization}
    />
    <PreferredLanguageSection contact={contact} organization={organization} />
    <EmailPreferencesSection
      contact={contact}
      now={now}
      organization={organization}
    />
    <TrackingConsentSection contact={contact} organization={organization} />
    <ContactTagsCard
      contact={contact}
      organization={organization}
      tags={tags}
    />
    <OverviewActivityNote contact={contact} />
  </div>
);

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

  const tabsContainerRef = useRef<HTMLDivElement>(null);

  const [scrollOverflow, setScrollOverflow] = useState({
    canScrollLeft: false,
    canScrollRight: false,
  });

  useEffect(() => {
    const container = tabsContainerRef.current;

    if (container === null) {
      return;
    }

    const tablist = container.querySelector<HTMLElement>('[role="tablist"]');

    if (tablist === null) {
      return;
    }

    const updateScrollFade = () => {
      const maxScroll = Math.max(0, tablist.scrollWidth - tablist.clientWidth);
      const nextLeft = tablist.scrollLeft > 1;
      const nextRight = maxScroll - tablist.scrollLeft > 1;

      setScrollOverflow((prev) =>
        prev.canScrollLeft === nextLeft && prev.canScrollRight === nextRight
          ? prev
          : { canScrollLeft: nextLeft, canScrollRight: nextRight }
      );
    };

    updateScrollFade();
    tablist.addEventListener("scroll", updateScrollFade, { passive: true });

    const observer =
      "ResizeObserver" in globalThis
        ? new ResizeObserver(updateScrollFade)
        : null;

    observer?.observe(tablist);

    return () => {
      tablist.removeEventListener("scroll", updateScrollFade);
      observer?.disconnect();
    };
  }, []);

  const hasSubscriptions = contact.subscriptions.length > 0;
  const hasLists = lists.length > 0;
  const savedDrafts = draftsFromFields(customFields, contact.fields);

  const hasUnsavedFields = Object.entries(fieldEdits).some(
    ([key, value]) => value !== (savedDrafts[key] ?? "")
  );

  const unsavedGuard = useUnsavedChangesGuard(hasUnsavedFields);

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
      label: "Activity",
      render: (props: React.ComponentPropsWithoutRef<"button">) => (
        <button
          {...props}
          aria-controls={
            activeTab === "activity" ? `${tabsId}-panel-activity` : undefined
          }
          id={`${tabsId}-tab-activity`}
          type="button"
        />
      ),
      value: "activity",
    },
    {
      label: (
        <span className="inline-flex items-center gap-1.5">
          Custom fields
          <span className="text-kumo-subtle tabular-nums">
            {formatCount(customFields.length)}
          </span>
          {hasUnsavedFields ? (
            <SquareChip tone="warn">Unsaved</SquareChip>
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

  const now = DateTime.nowUnsafe();
  let tabPanel: React.ReactNode;

  if (activeTab === "overview") {
    tabPanel = (
      <ContactOverviewTabPanel
        contact={contact}
        emptyAddToListButton={emptyAddToListButton}
        hasLists={hasLists}
        now={now}
        onAddToList={() => openAddToList(emptyAddToListButton.current)}
        onUnsubscribe={openUnsubscribe}
        organization={organization}
        tags={tags}
      />
    );
  } else if (activeTab === "activity") {
    tabPanel = (
      <ContactTimelinePanel
        contactId={contact.id}
        organization={organization}
      />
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

  const deliverabilityNote = deliverabilitySubline(contact);
  const engagementNote = engagementDetail(contact);

  return (
    <PageFrame>
      <div className="mq-capped">
        <header className="mb-5 flex flex-wrap items-end justify-between gap-x-6 gap-y-4">
          <Breadcrumbs className="mq-crumbs -mb-1 w-full" size="sm">
            <Breadcrumbs.Link href="/contacts">Contacts</Breadcrumbs.Link>
            <Breadcrumbs.Separator />
            <Breadcrumbs.Current>{contact.email}</Breadcrumbs.Current>
          </Breadcrumbs>
          <div className="flex min-w-0 flex-1 basis-[20rem] flex-col gap-1.5">
            <h1 className="font-display text-display font-semibold break-words text-kumo-strong max-sm:text-2xl max-sm:leading-7.5">
              <Breakable value={contact.email} />
            </h1>
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
              <p className="text-base text-pretty text-(--mq-body)">
                {headerStatusSentence(contact, now)} Added{" "}
                {formatDay(contact.createdAt)}.
                {contact.addressVerifiedAt === null
                  ? ""
                  : ` Verified ${formatDay(contact.addressVerifiedAt)} via address verifier.`}
              </p>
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
          </div>
          <div className="flex flex-wrap items-center gap-2 max-sm:w-full max-sm:*:h-11 max-sm:*:min-w-fit max-sm:*:flex-1 max-sm:*:justify-center max-sm:*:whitespace-nowrap max-sm:[&>[aria-haspopup=menu]]:size-11 max-sm:[&>[aria-haspopup=menu]]:flex-none">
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

        {contact.optedOutAt !== null ||
        contact.suppression !== null ||
        isContactSnoozed(contact, now) ? (
          <div className="mb-4 flex flex-col gap-3">
            {contact.optedOutAt === null ? null : (
              <Banner
                description="Campaigns skip this contact. Only they can lift this opt-out from their preferences link."
                title={`Opted out of all marketing email on ${formatDay(contact.optedOutAt)}`}
                variant="alert"
              />
            )}
            {isContactSnoozed(contact, now) && contact.snoozedUntil !== null ? (
              <Banner
                description="Marketing campaigns and automations skip this contact while paused. List subscriptions and transactional messages are unaffected."
                title={`Marketing emails snoozed until ${formatDay(contact.snoozedUntil)}`}
                variant="alert"
              />
            ) : null}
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

        <dl className="mq-meta-row mb-5">
          <div className="mq-meta-item">
            <dt className="text-sm text-kumo-subtle">Deliverability</dt>
            <dd className="flex items-start gap-2 text-base font-semibold text-kumo-strong tabular-nums">
              <span className="flex h-lh shrink-0 items-center">
                <QuiltStatusBlock tone={deliverabilityTone(contact, now)} />
              </span>
              <span>{deliverabilityValue(contact, now)}</span>
            </dd>
            {deliverabilityNote === null ? null : (
              <dd className="text-sm text-kumo-subtle tabular-nums">
                {deliverabilityNote}
              </dd>
            )}
          </div>
          <div className="mq-meta-item">
            <dt className="text-sm text-kumo-subtle">Subscriptions</dt>
            <dd className="text-base font-semibold text-kumo-strong tabular-nums">
              {subscriptionsSummary(contact.subscriptions, now)}
            </dd>
          </div>
          <div className="mq-meta-item">
            <dt className="text-sm text-kumo-subtle">Engagement</dt>
            <dd className="text-base font-semibold text-kumo-strong tabular-nums">
              {engagementSummary(contact)}
            </dd>
            {engagementNote === null ? null : (
              <dd className="text-sm text-kumo-subtle tabular-nums">
                {engagementNote}
              </dd>
            )}
          </div>
          <div className="mq-meta-item">
            <dt className="text-sm text-kumo-subtle">Suppression</dt>
            <dd
              className={
                contact.suppression === null
                  ? "text-base font-semibold text-kumo-strong"
                  : "text-base font-semibold text-(--mq-danger-text)"
              }
            >
              {contact.suppression === null
                ? "None"
                : SUPPRESSION_REASON_LABELS[contact.suppression.reason]}
            </dd>
            <dd className="text-sm text-kumo-subtle tabular-nums">
              {issuesSummary(contact)}
            </dd>
          </div>
        </dl>

        <UnderlineTabs
          containerRef={tabsContainerRef}
          onValueChange={(value) => {
            if (isContactDetailTab(value)) {
              setActiveTab(value);
            }
          }}
          scrollFade={scrollOverflow}
          tabs={tabs}
          value={activeTab}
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
          unsavedGuard.allowNextNavigation();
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

      <UnsavedChangesDialog guard={unsavedGuard} />
    </PageFrame>
  );
};

/**
 * Contact detail view (`/contacts/$contactId`): profile summary, consent and
 * Suppression notices, manual Subscription management, tag management,
 * custom field editing, email editing, and Contact deletion.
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
    return <PageAreaLoading label="Loading contact" />;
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
