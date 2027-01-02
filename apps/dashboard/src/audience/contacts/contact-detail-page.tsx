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
import { useI18n, useT } from "../../i18n/i18n-context.tsx";
import {
  ALL_RECIPIENT_LOCALE_OPTIONS,
  BdiLocaleFullLabel,
  parseRecipientLocaleOption,
} from "../../i18n/locale-ui.tsx";
import type {
  NamespaceTranslator,
  PlainMessageKey,
} from "../../i18n/namespaces.ts";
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
  suppressionReasonLabel,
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
  reason: NonNullable<Contact["suppression"]>["reason"],
  t: NamespaceTranslator<"audience">
) =>
  reason === "manual" || reason === "unsubscribed"
    ? t("contactDetailSuppressionImpactMarketing")
    : t("contactDetailSuppressionImpactAll");

const EVENT_SOURCE_KEYS: Record<
  ContactEvent["source"],
  PlainMessageKey<"audience">
> = {
  api: "eventSourceApi",
  "incoming-webhook": "eventSourceIncomingWebhook",
};

const ContactEventsPanel = ({
  contactId,
  organization,
}: {
  readonly contactId: ContactId;
  readonly organization: Organization;
}) => {
  const t = useT("audience");
  const tCommon = useT("common");
  const { formatDateTime: formatLocaleDateTime } = useI18n();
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
            busyLabel={t("actionRetrying")}
            onClick={() => {
              void eventsQuery.refetch();
            }}
            size="sm"
            type="button"
            variant="secondary"
          >
            {tCommon("tryAgain")}
          </BusyButton>
        }
        className="[&>div]:flex-wrap"
        role="alert"
        title={t("contactDetailEventsRefetchFailed")}
        variant="error"
      />
    </div>
  ) : null;

  let body: React.ReactNode;

  if (eventsQuery.isPending) {
    body = (
      <div className="flex flex-col items-center justify-center py-10">
        <PatchLoader />
        <span className="sr-only">{t("contactDetailEventsLoading")}</span>
      </div>
    );
  } else if (eventsQuery.isError && page === undefined) {
    body = (
      <LoadFailed
        onRetry={() => {
          void eventsQuery.refetch();
        }}
        retrying={eventsQuery.isFetching}
        title={t("contactDetailEventsLoadFailed")}
      />
    );
  } else if (page === undefined || page.events.length === 0) {
    body = (
      <>
        {refetchErrorBanner}
        <EmptyState
          description={t("contactDetailEventsEmptyDesc")}
          title={t("contactDetailEventsEmptyTitle")}
        />
      </>
    );
  } else {
    body = (
      <>
        {refetchErrorBanner}
        <ul
          aria-label={t("contactDetailEventsListAria")}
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
                    <SquareChip>
                      {t(EVENT_SOURCE_KEYS[event.source])}
                    </SquareChip>
                  </div>
                  <time
                    className="text-sm text-kumo-subtle tabular-nums"
                    dateTime={DateTime.formatIso(event.occurredAt)}
                  >
                    {formatLocaleDateTime(event.occurredAt)}
                  </time>
                </div>
                {propEntries.length === 0 ? (
                  <p className="mt-1.5 text-sm text-kumo-subtle">
                    {t("contactDetailNoProperties")}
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
        {t("contactDetailEventsHeading")}
      </h2>
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center sm:justify-end">
        <BusyButton
          busy={eventsQuery.isFetching}
          busyLabel={t("actionRefreshing")}
          className="h-8 rounded-lg px-3 text-sm max-sm:h-11 max-sm:w-full max-sm:justify-center max-sm:text-base"
          onClick={() => {
            void eventsQuery.refetch();
          }}
          size="sm"
          type="button"
          variant="secondary"
        >
          {t("actionRefresh")}
        </BusyButton>
      </div>
      <div className="overflow-hidden rounded-xl border border-kumo-hairline bg-kumo-base">
        {body}
        {showPager ? (
          <div className="border-t border-kumo-hairline px-4 py-2.5 sm:px-5">
            <CursorPager
              label={t("contactDetailEventsPagerLabel")}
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

const suppressionBannerTitle = (
  suppression: ContactSuppression,
  t: NamespaceTranslator<"audience">,
  locale: ReturnType<typeof useI18n>["locale"]
) => {
  const date = formatDay(suppression.createdAt, locale);

  if (suppression.reason === "complaint") {
    return t("contactDetailSuppressionBannerComplaint", { date });
  }

  if (suppression.reason === "hard-bounce") {
    return t("contactDetailSuppressionBannerHardBounce", { date });
  }

  if (suppression.reason === "manual") {
    return t("contactDetailSuppressionBannerManual", { date });
  }

  if (suppression.reason === "soft-bounce") {
    return t("contactDetailSuppressionBannerSoftBounce", { date });
  }

  return t("contactDetailSuppressionBannerUnsubscribed", { date });
};

const SUPPRESSION_REMOVABLE_KEYS: Record<
  SuppressionReason,
  PlainMessageKey<"audience">
> = {
  complaint: "contactDetailSuppressionRemovableComplaint",
  "hard-bounce": "contactDetailSuppressionRemovableBounce",
  manual: "contactDetailSuppressionRemovableManual",
  "soft-bounce": "contactDetailSuppressionRemovableBounce",
  unsubscribed: "contactDetailSuppressionRemovableUnsubscribed",
};

const suppressionRemovableSentence = (
  reason: SuppressionReason,
  t: NamespaceTranslator<"audience">
) => t(SUPPRESSION_REMOVABLE_KEYS[reason]);

const headerStatusSentence = (
  contact: Contact,
  now: DateTime.Utc,
  t: NamespaceTranslator<"audience">,
  locale: ReturnType<typeof useI18n>["locale"]
) => {
  const optedOut = contact.optedOutAt !== null;
  const suppressed = contact.suppression !== null;

  if (optedOut && suppressed) {
    return t("contactDetailStatusOptedOutAndSuppressed");
  }

  if (suppressed) {
    return t("contactDetailStatusSuppressed");
  }

  if (optedOut) {
    return t("contactDetailStatusOptedOut");
  }

  if (isContactSnoozed(contact, now) && contact.snoozedUntil !== null) {
    return `${t("contactDetailSnoozedBannerTitle", {
      date: formatDay(contact.snoozedUntil, locale),
    })}.`;
  }

  if (contact.subscriptions.length === 0) {
    return t("contactDetailStatusNoLists");
  }

  if (contact.subscriptions.some((sub) => isSubscriptionActive(sub, now))) {
    return t("contactDetailStatusCanReceive");
  }

  if (
    contact.subscriptions.some(
      (sub) =>
        sub.status === "subscribed" && isSubscriptionConsentExpired(sub, now)
    )
  ) {
    return t("contactDetailStatusConsentExpired");
  }

  return t("contactDetailStatusNotSubscribed");
};

const deliverabilityValue = (
  contact: Contact,
  now: DateTime.Utc,
  t: NamespaceTranslator<"audience">,
  locale: ReturnType<typeof useI18n>["locale"]
) => {
  if (contact.suppression !== null) {
    return t("contactDetailDeliverabilitySuppressed");
  }

  if (contact.optedOutAt !== null) {
    return t("contactDetailDeliverabilityOptedOut");
  }

  if (isContactSnoozed(contact, now) && contact.snoozedUntil !== null) {
    return t("contactDetailEmailPrefsSnoozedChip", {
      date: formatDay(contact.snoozedUntil, locale),
    });
  }

  if (contact.subscriptions.length === 0) {
    return t("contactDetailDeliverabilityNoLists");
  }

  if (contact.subscriptions.some((sub) => isSubscriptionActive(sub, now))) {
    return t("contactDetailDeliverabilityReachable");
  }

  if (
    contact.subscriptions.some(
      (sub) =>
        sub.status === "subscribed" && isSubscriptionConsentExpired(sub, now)
    )
  ) {
    return t("contactDetailDeliverabilityConsentExpired");
  }

  return t("contactDetailDeliverabilityNotSubscribed");
};

const deliverabilitySubline = (
  contact: Contact,
  t: NamespaceTranslator<"audience">,
  locale: ReturnType<typeof useI18n>["locale"]
) => {
  const parts: string[] = [];

  if (contact.suppression !== null && contact.optedOutAt !== null) {
    parts.push(t("contactDetailDeliverabilityOptedOut"));
  }

  if (contact.addressFlags.length > 0) {
    parts.push(
      `${formatCount(contact.addressFlags.length, locale)} ${contact.addressFlags.length === 1 ? "address flag" : "address flags"}`
    );
  }

  return parts.length === 0 ? null : parts.join(", ");
};

const EXPIRING_SOON_DAYS = 30;

const LEGAL_BASIS_KEYS: Readonly<
  Record<ConsentLegalBasis, PlainMessageKey<"audience">>
> = {
  express: "legalBasisExpress",
  implied_inquiry: "legalBasisImpliedInquiry",
  implied_purchase: "legalBasisImpliedPurchase",
  legitimate_interest: "legalBasisLegitimateInterest",
};

const subscriptionsSummary = (
  subscriptions: readonly Subscription[],
  now: DateTime.Utc,
  t: NamespaceTranslator<"audience">,
  locale: ReturnType<typeof useI18n>["locale"]
) => {
  if (subscriptions.length === 0) {
    return t("contactDetailSubscriptionsZero");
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
    parts.push(
      `${formatCount(subscribed, locale)} ${t("statusSubscribed").toLowerCase()}`
    );
  }

  if (expired > 0) {
    parts.push(
      `${formatCount(expired, locale)} ${t("contactDetailSubExpiredChip").toLowerCase()}`
    );
  }

  if (pending > 0) {
    parts.push(
      `${formatCount(pending, locale)} ${t("statusPending").toLowerCase()}`
    );
  }

  if (parts.length === 0 && unsubscribed > 0) {
    parts.push(
      `${formatCount(unsubscribed, locale)} ${t("statusUnsubscribed").toLowerCase()}`
    );
  }

  return parts.join(", ");
};

const engagementSummary = (
  contact: Contact,
  t: NamespaceTranslator<"audience">,
  locale: ReturnType<typeof useI18n>["locale"]
) => {
  const { sent } = contact.engagement;

  return sent === 0
    ? t("contactDetailEngagementNoEmails")
    : t("contactDetailEngagementSent", { count: formatCount(sent, locale) });
};

const engagementDetail = (
  contact: Contact,
  locale: ReturnType<typeof useI18n>["locale"]
) => {
  const { clicked, opened, sent } = contact.engagement;

  if (sent === 0) {
    return null;
  }

  const openLabel = opened === 1 ? "open" : "opens";
  const clickLabel = clicked === 1 ? "click" : "clicks";

  return `${formatCount(opened, locale)} ${openLabel}, ${formatCount(clicked, locale)} ${clickLabel}`;
};

const issuesSummary = (
  contact: Contact,
  t: NamespaceTranslator<"audience">,
  locale: ReturnType<typeof useI18n>["locale"]
) => {
  const { bounced, complained, unsubscribed } = contact.engagement;

  if (bounced === 0 && complained === 0 && unsubscribed === 0) {
    return t("contactDetailNoBouncesComplaints");
  }

  const parts: string[] = [];

  if (bounced > 0) {
    parts.push(
      `${formatCount(bounced, locale)} ${bounced === 1 ? "bounce" : "bounces"}`
    );
  }

  if (complained > 0) {
    parts.push(
      `${formatCount(complained, locale)} ${complained === 1 ? "complaint" : "complaints"}`
    );
  }

  if (unsubscribed > 0) {
    parts.push(
      `${formatCount(unsubscribed, locale)} ${t("statusUnsubscribed").toLowerCase()}`
    );
  }

  return parts.join(", ");
};

const subscriptionSubtitleInfo = (
  subscription: Subscription,
  now: DateTime.Utc,
  t: NamespaceTranslator<"audience">,
  locale: ReturnType<typeof useI18n>["locale"]
) => {
  const day = formatDay(subscription.updatedAt, locale);

  if (subscription.status === "pending") {
    return {
      text: t("contactDetailSubPending", { date: day }),
      tone: "muted" as const,
    };
  }

  if (subscription.status === "unsubscribed") {
    return {
      text: t("contactDetailSubUnsubscribed", { date: day }),
      tone: "muted" as const,
    };
  }

  const daysLeft = daysUntilConsentExpiry(subscription, now);

  if (subscription.consentExpiresAt !== null && daysLeft !== null) {
    const expiryDay = formatDay(subscription.consentExpiresAt, locale);

    if (daysLeft <= 0) {
      return {
        text: t("contactDetailSubExpired", { date: expiryDay }),
        tone: "danger" as const,
      };
    }

    if (daysLeft <= EXPIRING_SOON_DAYS) {
      return {
        text:
          daysLeft === 1
            ? t("contactDetailSubConsentExpiresOne", {
                date: expiryDay,
                days: formatCount(daysLeft, locale),
              })
            : t("contactDetailSubConsentExpiresMany", {
                date: expiryDay,
                days: formatCount(daysLeft, locale),
              }),
        tone: "warn" as const,
      };
    }

    return {
      text: t("contactDetailSubSubscribedExpires", {
        date: day,
        expiryDate: expiryDay,
      }),
      tone: "muted" as const,
    };
  }

  if (subscription.consentSource === "double-opt-in") {
    return {
      text: t("contactDetailSubConfirmedDoi", {
        date:
          subscription.consentedAt === null
            ? day
            : formatDay(subscription.consentedAt, locale),
      }),
      tone: "muted" as const,
    };
  }

  return {
    text: t("contactDetailSubSubscribedNoExpiry", { date: day }),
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

  if (
    contact.optedOutAt !== null ||
    isContactSnoozed(contact, now) ||
    contact.addressFlags.length > 0
  ) {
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

const addressFlagDetails = (
  flag: AddressFlag,
  email: string,
  t: NamespaceTranslator<"audience">
) => {
  const parts = splitEmailAddress(email);
  const domain = parts?.domain ?? "This domain";
  const local = parts?.local ?? "This address";

  if (flag === "disposable") {
    return {
      description: t("addressFlagDisposableDesc", { domain }),
      isVendor: false,
      title: t("addressFlagDisposableTitle"),
      tone: "warn" as const,
    };
  }

  if (flag === "role") {
    return {
      description: t("addressFlagRoleDesc", { local }),
      isVendor: false,
      title: t("addressFlagRoleTitle"),
      tone: "warn" as const,
    };
  }

  if (flag === "vendor-invalid") {
    return {
      description: t("addressFlagInvalidDesc"),
      isVendor: true,
      title: t("addressFlagInvalidTitle"),
      tone: "danger" as const,
    };
  }

  if (flag === "vendor-catch-all") {
    return {
      description: t("addressFlagCatchAllDesc"),
      isVendor: true,
      title: t("addressFlagCatchAllTitle"),
      tone: "warn" as const,
    };
  }

  if (flag === "vendor-unknown") {
    return {
      description: t("addressFlagUnknownDesc"),
      isVendor: true,
      title: t("addressFlagUnknownTitle"),
      tone: "warn" as const,
    };
  }

  return {
    description: t("addressFlagNoMxDesc", { domain }),
    isVendor: false,
    title: t("addressFlagNoMxTitle"),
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
  const t = useT("audience");
  const { locale } = useI18n();
  const headingId = useId();
  const canManage = hasRole(organization.role, "admin");

  const recheckDay =
    contact.addressVerifiedAt === null
      ? null
      : formatDay(
          DateTime.add(contact.addressVerifiedAt, {
            days: ADDRESS_VERIFICATION_CACHE_DAYS,
          }),
          locale
        );

  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-3">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <div className="flex items-baseline gap-2">
          <h2
            className="font-display text-display-xs font-semibold text-kumo-strong"
            id={headingId}
          >
            {t("addressFlagsHeading")}
          </h2>
          <span className="text-sm font-normal text-kumo-subtle tabular-nums">
            {formatCount(contact.addressFlags.length, locale)}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {recheckDay === null ? null : (
            <span className="text-xs text-kumo-subtle">
              {t("addressFlagsCachedNote", {
                date: recheckDay,
                days: ADDRESS_VERIFICATION_CACHE_DAYS,
              })}
            </span>
          )}
          {canManage ? (
            <Link
              className="rounded-xs text-sm font-medium text-kumo-strong underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-kumo-focus"
              search={{ tab: "address-checks" }}
              to="/settings"
            >
              {t("addressFlagsRulesLink")}
            </Link>
          ) : null}
        </div>
      </div>
      <ul className="border-t border-kumo-hairline">
        {contact.addressFlags.map((flag) => {
          const detail = addressFlagDetails(flag, contact.email, t);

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
                  {t("addressFlagsVerifiedDate", {
                    date: formatDay(contact.addressVerifiedAt, locale),
                  })}
                </span>
              ) : null}
            </li>
          );
        })}
      </ul>
      <p className="text-sm text-kumo-subtle">{t("addressFlagsExcludeNote")}</p>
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
  const t = useT("audience");
  const { locale } = useI18n();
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
            {t("contactDetailSubscriptions")}
          </h2>
          <span className="text-sm font-normal text-kumo-subtle tabular-nums">
            {formatCount(contact.subscriptions.length, locale)}
          </span>
        </div>
        <span className="text-xs text-kumo-subtle">
          {t("contactDetailSubscriptionsPerList")}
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
                  {t("actionAddToList")}
                </Button>
              ) : (
                <LinkButton href="/lists" variant="primary">
                  {t("actionCreateList")}
                </LinkButton>
              )
            }
            description={t("contactDetailSubscriptionsEmptyDesc")}
            icon="slot"
            title={t("contactDetailSubscriptionsEmptyTitle")}
          />
        </div>
      ) : (
        <ul className="border-t border-kumo-hairline">
          {contact.subscriptions.map((subscription) => {
            const subtitle = subscriptionSubtitleInfo(
              subscription,
              now,
              t,
              locale
            );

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
                      {t(LEGAL_BASIS_KEYS[subscription.legalBasis])}
                    </SquareChip>
                    {expired ? (
                      <SquareChip tone="danger">
                        {t("contactDetailSubExpiredChip")}
                      </SquareChip>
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
                      busyLabel={t("actionUpgrading")}
                      disabled={
                        upgradingListId !== null &&
                        upgradingListId !== subscription.listId
                      }
                      onClick={() => handleUpgradeToExpress(subscription)}
                      size="sm"
                      type="button"
                      variant="secondary"
                    >
                      {t("actionUpgradeToExpress")}
                      <span className="sr-only">
                        {" "}
                        for {subscription.listName}
                      </span>
                    </BusyButton>
                  ) : null}
                  {isImpliedActive ? (
                    <BusyButton
                      busy={reconfirmingListId === subscription.listId}
                      busyLabel={t("actionSending")}
                      disabled={
                        reconfirmingListId !== null &&
                        reconfirmingListId !== subscription.listId
                      }
                      onClick={() => handleSendReconfirmation(subscription)}
                      size="sm"
                      type="button"
                      variant="secondary"
                    >
                      {t("actionSendReconfirmation")}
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
                      busyLabel={t("actionSending")}
                      disabled={
                        resendingListId !== null &&
                        resendingListId !== subscription.listId
                      }
                      onClick={() => handleResendConfirmation(subscription)}
                      size="sm"
                      type="button"
                      variant="secondary"
                    >
                      {t("actionResendConfirmation")}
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
                      {t("actionUnsubscribe")}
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
  const t = useT("audience");
  const tCommon = useT("common");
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
        {t("contactDetailFieldsHeading")}
      </h2>
      {customFields.length === 0 ? (
        <EmptyState
          actions={
            <LinkButton href="/contacts/fields" variant="secondary">
              {t("actionManageCustomFields")}
            </LinkButton>
          }
          description={t("contactDetailFieldsEmptyDesc", {
            organization: organization.name,
          })}
          icon="slot"
          title={t("contactDetailFieldsEmptyTitle")}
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
              busyLabel={t("actionSaving")}
              type="submit"
              variant="primary"
            >
              {tCommon("saveChanges")}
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
  const t = useT("audience");
  const tCommon = useT("common");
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
            {t("contactDetailPrefLangHeading")}
          </h2>
          {selectedLocale !== null && isRtlLocale(selectedLocale) ? (
            <SquareChip tone="strong">RTL</SquareChip>
          ) : null}
        </div>
        <p className="mt-0.5 text-sm text-kumo-subtle">
          {t("contactDetailPrefLangDesc", {
            language: fallbackInfo.englishName,
          })}
        </p>
      </div>

      <div className="flex w-full min-w-0 items-center gap-2 sm:w-auto sm:shrink-0">
        <div className="min-w-0 flex-1 sm:min-w-[220px]">
          <SearchablePicker
            clearOption={{
              detail: t("contactDetailPrefLangClearDetail", {
                language: fallbackInfo.englishName,
              }),
              label: t("contactDetailPrefLangUnset"),
            }}
            disabled={update.isPending}
            emptyMessage={t("contactDetailPrefLangEmpty")}
            label={t("contactDetailPrefLangHeading")}
            mode="single"
            onClear={() => saveLocale(null)}
            onSelect={(id) => {
              const parsed = parseRecipientLocaleOption(id);

              if (parsed !== undefined) {
                saveLocale(parsed);
              }
            }}
            options={ALL_RECIPIENT_LOCALE_OPTIONS}
            searchPlaceholder={t("contactDetailPrefLangSearch")}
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
                    t("contactDetailPrefLangUnset")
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
            {tCommon("clear")}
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
  const t = useT("audience");
  const { locale } = useI18n();
  const headingId = useId();
  const frequencyId = useId();
  const update = useUpdateContact(organization.id);
  const toasts = useConfirmationToast();

  const frequencyOptions: Readonly<Record<EmailFrequency, string>> = {
    all: t("emailFrequencyAll"),
    monthly: t("emailFrequencyMonthly"),
    weekly: t("emailFrequencyWeekly"),
  };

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
            {t("contactDetailEmailPrefsHeading")}
          </h2>
          {snoozed && contact.snoozedUntil !== null ? (
            <SquareChip tone="strong">
              {t("contactDetailEmailPrefsSnoozedChip", {
                date: formatDay(contact.snoozedUntil, locale),
              })}
            </SquareChip>
          ) : null}
        </div>
        <p className="mt-0.5 text-sm text-kumo-subtle">
          {snoozed && contact.snoozedUntil !== null
            ? t("contactDetailEmailPrefsSnoozedDesc", {
                date: formatDay(contact.snoozedUntil, locale),
              })
            : t("contactDetailEmailPrefsDesc")}
        </p>
      </div>

      <div className="flex w-full flex-col gap-3 sm:w-auto sm:shrink-0 sm:flex-row sm:items-center">
        <div className="flex items-center gap-2 sm:shrink-0">
          <label
            className="shrink-0 text-sm font-medium whitespace-nowrap text-kumo-subtle"
            htmlFor={frequencyId}
          >
            {t("contactDetailFrequencyLabel")}
          </label>
          <div className="min-w-[180px] flex-1 sm:flex-initial">
            <LabeledSelect
              className="w-full"
              disabled={update.isPending}
              id={frequencyId}
              items={frequencyOptions}
              onValueChange={(value) => {
                if (isEmailFrequency(value)) {
                  saveFrequency(value);
                }
              }}
              touchTall
              value={contact.emailFrequency}
            >
              <LabeledSelect.Option value="all">
                {frequencyOptions.all}
              </LabeledSelect.Option>
              <LabeledSelect.Option value="weekly">
                {frequencyOptions.weekly}
              </LabeledSelect.Option>
              <LabeledSelect.Option value="monthly">
                {frequencyOptions.monthly}
              </LabeledSelect.Option>
            </LabeledSelect>
          </div>
        </div>

        {snoozed ? (
          <BusyButton
            busy={update.isPending}
            busyLabel={t("actionResuming")}
            className="shrink-0 justify-center max-sm:h-11 max-sm:w-full max-sm:text-base pointer-coarse:h-11"
            onClick={resumeSnooze}
            type="button"
            variant="secondary"
          >
            {t("actionResumeEmails")}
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
  const t = useT("audience");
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
      ? t("contactDetailTrackingDefaultOff")
      : t("contactDetailTrackingDefaultOn");

  const options = {
    inherit: defaultLabel,
    opt_in: t("contactDetailTrackingOptedIn"),
    opt_out: t("contactDetailTrackingOptedOut"),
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
          {t("contactDetailTrackingHeading")}
        </h2>
        <p className="mt-0.5 text-sm text-kumo-subtle">
          {t("contactDetailTrackingDesc")}
        </p>
      </div>

      <div className="flex w-full flex-col gap-3 sm:w-auto sm:shrink-0 sm:flex-row sm:items-center">
        <div className="flex items-center gap-2 sm:shrink-0">
          <label
            className="shrink-0 text-sm font-medium whitespace-nowrap text-kumo-subtle"
            htmlFor={opensId}
          >
            {t("contactDetailTrackingOpens")}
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
                {options.opt_in}
              </LabeledSelect.Option>
              <LabeledSelect.Option value="opt_out">
                {options.opt_out}
              </LabeledSelect.Option>
            </LabeledSelect>
          </div>
        </div>

        <div className="flex items-center gap-2 sm:shrink-0">
          <label
            className="shrink-0 text-sm font-medium whitespace-nowrap text-kumo-subtle"
            htmlFor={clicksId}
          >
            {t("contactDetailTrackingClicks")}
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
                {options.opt_in}
              </LabeledSelect.Option>
              <LabeledSelect.Option value="opt_out">
                {options.opt_out}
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
  const t = useT("audience");
  const tCommon = useT("common");
  const { locale } = useI18n();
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
      label: t("contactDetailTabOverview"),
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
      label: t("contactDetailTabActivity"),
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
          {t("contactDetailTabCustomFields")}
          <span className="text-kumo-subtle tabular-nums">
            {formatCount(customFields.length, locale)}
          </span>
          {hasUnsavedFields ? (
            <SquareChip tone="warn">{t("badgeUnsaved")}</SquareChip>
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
      label: t("contactDetailTabEvents"),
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
          {t("contactDetailTabConsent")}
          <span className="text-kumo-subtle tabular-nums">
            {formatCount(consentEvents.length, locale)}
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

  const deliverabilityNote = deliverabilitySubline(contact, t, locale);
  const engagementNote = engagementDetail(contact, locale);

  return (
    <PageFrame>
      <div className="mq-capped">
        <header className="mb-5 flex flex-wrap items-end justify-between gap-x-6 gap-y-4">
          <Breadcrumbs className="mq-crumbs -mb-1 w-full" size="sm">
            <Breadcrumbs.Link href="/contacts">
              {t("contactsTitle")}
            </Breadcrumbs.Link>
            <Breadcrumbs.Separator />
            <Breadcrumbs.Current>{contact.email}</Breadcrumbs.Current>
          </Breadcrumbs>
          <div className="flex min-w-0 flex-1 basis-[20rem] flex-col gap-1.5">
            <h1 className="font-display text-display font-semibold break-words text-kumo-strong max-sm:text-2xl max-sm:leading-7.5">
              <Breakable value={contact.email} />
            </h1>
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
              <p className="text-base text-pretty text-(--mq-body)">
                {headerStatusSentence(contact, now, t, locale)}{" "}
                {t("contactDetailAddedOn", {
                  date: formatDay(contact.createdAt, locale),
                })}
                {contact.addressVerifiedAt === null
                  ? ""
                  : ` ${t("contactDetailVerifiedVia", { date: formatDay(contact.addressVerifiedAt, locale) })}`}
              </p>
              <InlineCopyText
                className="flex-row-reverse gap-1.5 rounded-md bg-kumo-tint px-2 py-1 text-kumo-subtle ring-1 ring-kumo-hairline hover:bg-kumo-fill hover:text-kumo-strong [&_svg]:opacity-100"
                labels={{
                  copied: tCommon("copied"),
                  copyAction: t("contactDetailCopyEmailAria", {
                    email: contact.email,
                  }),
                }}
                size="xs"
                value={contact.email}
                variant="secondary"
              >
                {tCommon("copy")}
              </InlineCopyText>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 max-sm:w-full max-sm:*:h-11 max-sm:*:min-w-fit max-sm:*:flex-1 max-sm:*:justify-center max-sm:*:whitespace-nowrap max-sm:[&>[aria-haspopup=menu]]:size-11 max-sm:[&>[aria-haspopup=menu]]:flex-none">
            <Button
              onClick={() => editingEmail.setOpen(true)}
              ref={editEmailButton}
              variant="secondary"
            >
              {t("actionEditEmail")}
            </Button>
            {hasSubscriptions && hasLists ? (
              <Button
                icon={PlusIcon}
                onClick={() => openAddToList(headerAddToListButton.current)}
                ref={headerAddToListButton}
                variant="primary"
              >
                {t("actionAddToList")}
              </Button>
            ) : null}
            <DropdownMenu>
              <DropdownMenu.Trigger
                className="mq-press inline-flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-lg bg-kumo-base text-kumo-strong shadow-xs ring ring-kumo-line hover:bg-kumo-tint focus-visible:outline-2 focus-visible:outline-kumo-focus data-popup-open:bg-kumo-tint max-sm:flex-none"
                ref={moreActionsButton}
                render={
                  <button
                    aria-label={t("contactsMoreActionsAria")}
                    type="button"
                  />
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
                  {t("actionExportDataJson")}
                </DropdownMenu.Item>
                <DropdownMenu.Separator />
                <DropdownMenu.Item
                  icon={TrashIcon}
                  onClick={() => deleting.setOpen(true)}
                  variant="danger"
                >
                  {t("actionDeleteContact")}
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
                description={t("contactDetailOptedOutBannerDesc")}
                title={t("contactDetailOptedOutBannerTitle", {
                  date: formatDay(contact.optedOutAt, locale),
                })}
                variant="alert"
              />
            )}
            {isContactSnoozed(contact, now) && contact.snoozedUntil !== null ? (
              <Banner
                description={t("contactDetailSnoozedBannerDesc")}
                title={t("contactDetailSnoozedBannerTitle", {
                  date: formatDay(contact.snoozedUntil, locale),
                })}
                variant="alert"
              />
            ) : null}
            {contact.suppression === null ? null : (
              <Banner
                description={
                  <>
                    {suppressionImpactSentence(contact.suppression.reason, t)}{" "}
                    {suppressionRemovableSentence(
                      contact.suppression.reason,
                      t
                    )}{" "}
                    <Link
                      className="font-medium underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-kumo-focus"
                      search={{ search: contact.email }}
                      to="/suppressions"
                    >
                      {t("contactDetailViewInSuppressions")}
                    </Link>
                  </>
                }
                title={suppressionBannerTitle(contact.suppression, t, locale)}
                variant="error"
              />
            )}
          </div>
        ) : null}

        <dl className="mq-meta-row mb-5">
          <div className="mq-meta-item">
            <dt className="text-sm text-kumo-subtle">
              {t("contactDetailDeliverability")}
            </dt>
            <dd className="flex items-start gap-2 text-base font-semibold text-kumo-strong tabular-nums">
              <span className="flex h-lh shrink-0 items-center">
                <QuiltStatusBlock tone={deliverabilityTone(contact, now)} />
              </span>
              <span>{deliverabilityValue(contact, now, t, locale)}</span>
            </dd>
            {deliverabilityNote === null ? null : (
              <dd className="text-sm text-kumo-subtle tabular-nums">
                {deliverabilityNote}
              </dd>
            )}
          </div>
          <div className="mq-meta-item">
            <dt className="text-sm text-kumo-subtle">
              {t("contactDetailSubscriptions")}
            </dt>
            <dd className="text-base font-semibold text-kumo-strong tabular-nums">
              {subscriptionsSummary(contact.subscriptions, now, t, locale)}
            </dd>
          </div>
          <div className="mq-meta-item">
            <dt className="text-sm text-kumo-subtle">
              {t("contactDetailEngagement")}
            </dt>
            <dd className="text-base font-semibold text-kumo-strong tabular-nums">
              {engagementSummary(contact, t, locale)}
            </dd>
            {engagementNote === null ? null : (
              <dd className="text-sm text-kumo-subtle tabular-nums">
                {engagementNote}
              </dd>
            )}
          </div>
          <div className="mq-meta-item">
            <dt className="text-sm text-kumo-subtle">
              {t("contactDetailSuppression")}
            </dt>
            <dd
              className={
                contact.suppression === null
                  ? "text-base font-semibold text-kumo-strong"
                  : "text-base font-semibold text-(--mq-danger-text)"
              }
            >
              {contact.suppression === null
                ? tCommon("none")
                : suppressionReasonLabel(t, contact.suppression.reason)}
            </dd>
            <dd className="text-sm text-kumo-subtle tabular-nums">
              {issuesSummary(contact, t, locale)}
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
  const t = useT("audience");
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
    return <PageAreaLoading label={t("contactDetailLoading")} />;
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
          title={t("contactDetailLoadFailed")}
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
              {t("actionBackToContacts")}
            </LinkButton>
          }
          description={t("contactDetailNotFoundDesc")}
          headingLevel="h1"
          icon="slot"
          title={t("contactDetailNotFoundTitle")}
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
          title={t("contactDetailDetailsLoadFailed")}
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
