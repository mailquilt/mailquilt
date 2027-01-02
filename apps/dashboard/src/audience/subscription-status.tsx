import type {
  Contact,
  SubscriptionStatus,
  SuppressionReason,
} from "@repo/domain";

import { QuiltStatusBlock, SquareChip } from "../brand/quilt-block.tsx";
import type { QuiltStatusTone } from "../brand/quilt-block.tsx";
import { useI18n, useT } from "../i18n/i18n-context.tsx";
import type {
  NamespaceTranslator,
  PlainMessageKey,
} from "../i18n/namespaces.ts";
import { formatCount } from "./format.ts";

/** What each Subscription status is called, wherever it appears. */
export const STATUS_LABELS: Record<SubscriptionStatus, string> = {
  pending: "Pending",
  subscribed: "Subscribed",
  unsubscribed: "Unsubscribed",
};

const STATUS_LABEL_KEYS: Record<
  SubscriptionStatus,
  PlainMessageKey<"audience">
> = {
  pending: "statusPending",
  subscribed: "statusSubscribed",
  unsubscribed: "statusUnsubscribed",
};

/** Translates a Subscription status using the active dashboard UI locale. */
export const subscriptionStatusLabel = (
  t: NamespaceTranslator<"audience">,
  status: SubscriptionStatus
) => t(STATUS_LABEL_KEYS[status]);

/** What each Suppression reason is called, wherever it appears. */
export const SUPPRESSION_REASON_LABELS: Record<SuppressionReason, string> = {
  complaint: "Spam complaint",
  "hard-bounce": "Hard bounce",
  manual: "Added by hand",
  "soft-bounce": "Soft bounces",
  unsubscribed: "Unsubscribed",
};

const SUPPRESSION_REASON_KEYS: Record<
  SuppressionReason,
  PlainMessageKey<"audience">
> = {
  complaint: "reasonComplaint",
  "hard-bounce": "reasonHardBounce",
  manual: "reasonManual",
  "soft-bounce": "reasonSoftBounce",
  unsubscribed: "reasonUnsubscribed",
};

/** Translates a Suppression reason using the active dashboard UI locale. */
export const suppressionReasonLabel = (
  t: NamespaceTranslator<"audience">,
  reason: SuppressionReason
) => t(SUPPRESSION_REASON_KEYS[reason]);

const STATUS_TONE: Record<SubscriptionStatus, QuiltStatusTone> = {
  pending: "slot",
  subscribed: "ink",
  unsubscribed: "pale",
};

/**
 * Compact chips for delivery-blocking or hygiene states that qualify a
 * Contact's List Subscription status (`Suppressed`, `Opted out`, `Flagged`).
 * Renders nothing for active, clean Contacts.
 */
export const ContactStatusBadges = ({ contact }: { contact: Contact }) => {
  const t = useT("audience");
  const { locale } = useI18n();

  if (
    contact.optedOutAt === null &&
    contact.suppression === null &&
    contact.addressFlags.length === 0
  ) {
    return null;
  }

  const flagCount = contact.addressFlags.length;

  const flagTitle =
    flagCount === 1
      ? t("addressFlagBadgeOne", { flag: contact.addressFlags[0] ?? "" })
      : t("addressFlagBadgeMany", {
          count: formatCount(flagCount, locale),
          flags: contact.addressFlags.join(", "),
        });

  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      {contact.suppression === null ? null : (
        <span
          title={t("badgeSuppressedTitle", {
            reason: suppressionReasonLabel(t, contact.suppression.reason),
          })}
        >
          <SquareChip tone="danger">{t("badgeSuppressed")}</SquareChip>
        </span>
      )}
      {contact.optedOutAt === null ? null : (
        <SquareChip tone="warn">{t("badgeOptedOut")}</SquareChip>
      )}
      {flagCount === 0 ? null : (
        <span title={flagTitle}>
          <SquareChip>{t("badgeFlagged")}</SquareChip>
        </span>
      )}
    </span>
  );
};

/**
 * A Subscription's status as one of the logo's blocks: ink when subscribed,
 * the dashed slot of a piece not there yet when pending, pale when
 * unsubscribed. Decorative: the status is always written beside it.
 */
export const StatusBlock = ({ status }: { status: SubscriptionStatus }) => (
  <QuiltStatusBlock tone={STATUS_TONE[status]} />
);

/** A Subscription's status, as a block and its name. */
export const SubscriptionStatusLabel = ({
  status,
}: {
  status: SubscriptionStatus;
}) => {
  const t = useT("audience");

  return (
    <span
      className={`inline-flex items-center gap-2 text-sm ${status === "subscribed" ? "text-kumo-strong" : "text-kumo-subtle"}`}
    >
      <StatusBlock status={status} />
      {subscriptionStatusLabel(t, status)}
    </span>
  );
};

/**
 * A List a Contact is on, marked with their status on it. An unsubscribed
 * one has no fill, since they no longer get its Campaigns. Visual only: the
 * table says the same in words for screen readers.
 */
export const ListChip = ({
  name,
  status,
}: {
  name: string;
  status: SubscriptionStatus;
}) => (
  <span
    className={`inline-flex h-6 max-w-48 min-w-0 items-center gap-1.5 rounded-md px-2 text-sm ring ring-kumo-fill ring-inset ${status === "unsubscribed" ? "text-kumo-subtle" : "bg-kumo-elevated text-kumo-default"}`}
  >
    <StatusBlock status={status} />
    <span className="truncate">{name}</span>
  </span>
);
