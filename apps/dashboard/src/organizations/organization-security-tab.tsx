import { Banner, LinkButton, Switch } from "@cloudflare/kumo";
import { hasRole } from "@repo/domain";
import type {
  Organization,
  SecurityEventId,
  TrackingPrivacyProfile,
} from "@repo/domain";
import { useId } from "react";

import {
  isApiErrorTag,
  matchApiError,
  recentSignInMessage,
} from "../api-errors.ts";
import { failedWithoutRealData, loadingFirstTime } from "../api.ts";
import { RecentSignInErrorBanner } from "../auth/recent-sign-in-notice.tsx";
import { SquareChip } from "../brand/quilt-block.tsx";
import { useSyncedDraft } from "../forms/use-synced-draft.ts";
import { useT } from "../i18n/i18n-context.tsx";
import { WarningCircleIcon } from "../icons/icons.tsx";
import { BusyButton } from "../layout/busy-button.tsx";
import type { PageCursor } from "../layout/cursor-pager.tsx";
import { LoadFailed, PatchLoader } from "../layout/empty-state.tsx";
import { CardRadioGroup, Radio } from "../layout/radio.tsx";
import { useAccount } from "../layout/session-gates.tsx";
import { SettingsSection } from "../layout/settings-section.tsx";
import { useConfirmationToast } from "../layout/toast.tsx";
import { ConsentWithdrawalSection } from "./consent-withdrawal-section.tsx";
import { SecurityLogTab } from "./organization-settings-tabs.tsx";
import type { SecurityEventsFilter } from "./security-events-api.ts";
import {
  useOrganizationTwoFactorPolicy,
  useUpdateOrganizationTwoFactorPolicy,
  useUpdateTrackingPrivacyProfile,
} from "./two-factor-policy-api.ts";

const accountTwoFactorHref = (returnPath = "/settings?tab=security") =>
  `/account?tab=two-factor&next=${encodeURIComponent(returnPath)}`;

const formatEnrollmentCounts = (enrolled: number, total: number) => {
  const memberWord = total === 1 ? "member" : "members";
  const unenrolled = Math.max(0, total - enrolled);
  const unenrolledWord = unenrolled === 1 ? "member" : "members";

  const enrolledLine = `${enrolled.toLocaleString("en")} of ${total.toLocaleString("en")} ${memberWord} currently ${total === 1 ? "has" : "have"} two-factor authentication enabled.`;

  if (unenrolled === 0) {
    return { enrolledLine, promptLine: null };
  }

  return {
    enrolledLine,
    promptLine: `${unenrolled.toLocaleString("en")} ${unenrolledWord} will be prompted to enroll.`,
  };
};

const twoFactorPolicyErrorMessage = (error: Error) =>
  matchApiError(error, {
    fallback:
      "Mailquilt couldn’t update the two-factor policy. Check your connection, then try again.",
    overrides: {
      InsufficientRole:
        "Only an organization owner or admin can change the two-factor authentication policy.",
    },
  });

const TwoFactorMemberView = ({
  organization,
  ownTwoFactorEnabled,
}: {
  readonly organization: Organization;
  readonly ownTwoFactorEnabled: boolean;
}) => {
  const t = useT("settings");
  const tCommon = useT("common");

  return (
    <SettingsSection
      about={t("securityTwoFactorAbout")}
      title={t("securityTwoFactorTitle")}
    >
      <div className="flex flex-col gap-4">
        <dl className="divide-y divide-kumo-hairline border-y border-kumo-hairline text-sm">
          <div className="flex flex-wrap items-center justify-between gap-2 py-3">
            <dt className="text-kumo-subtle">{t("securityOrgPolicyLabel")}</dt>
            <dd>
              <SquareChip>
                {organization.requireTwoFactor
                  ? t("securityEnforced")
                  : t("securityOptional")}
              </SquareChip>
            </dd>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 py-3">
            <dt className="text-kumo-subtle">
              {t("securityYourTwoFactorLabel")}
            </dt>
            <dd className="flex items-center gap-2">
              <SquareChip>
                {ownTwoFactorEnabled
                  ? tCommon("enabled")
                  : t("securityNotEnrolled")}
              </SquareChip>
              {ownTwoFactorEnabled ? null : (
                <LinkButton
                  href={accountTwoFactorHref()}
                  size="sm"
                  variant="secondary"
                >
                  {t("securitySetUp2fa")}
                </LinkButton>
              )}
            </dd>
          </div>
        </dl>
        <p className="text-sm text-kumo-subtle">
          Only organization owners and admins can change this policy.
        </p>
      </div>
    </SettingsSection>
  );
};

const OrganizationTwoFactorSection = ({
  organization,
}: {
  readonly organization: Organization;
}) => {
  const account = useAccount();
  const canManage = hasRole(organization.role, "admin");
  const ownTwoFactorEnabled = account.twoFactorEnabled === true;
  const switchId = useId();
  const toasts = useConfirmationToast();
  const t = useT("settings");

  const policyQuery = useOrganizationTwoFactorPolicy(
    organization.id,
    canManage
  );

  const update = useUpdateOrganizationTwoFactorPolicy(organization.id);

  if (!canManage) {
    return (
      <TwoFactorMemberView
        organization={organization}
        ownTwoFactorEnabled={ownTwoFactorEnabled}
      />
    );
  }

  const required =
    policyQuery.data?.requireTwoFactor ?? organization.requireTwoFactor;

  const needsSelfEnrollment = !ownTwoFactorEnabled && !required;

  const counts =
    policyQuery.data === undefined
      ? null
      : formatEnrollmentCounts(
          policyQuery.data.enrolledMemberCount,
          policyQuery.data.totalMemberCount
        );

  const handleToggle = (nextChecked: boolean) => {
    if (update.isPending) {
      return;
    }

    update.reset();
    update.mutate(nextChecked, {
      onSuccess: (saved) => {
        toasts.add({
          title: saved.requireTwoFactor
            ? "Required two-factor authentication for all members"
            : "Made two-factor authentication optional",
        });
      },
    });
  };

  let statusContent: React.ReactNode = null;

  if (loadingFirstTime(policyQuery)) {
    statusContent = (
      <div className="flex items-center gap-2 text-sm text-kumo-subtle">
        <output aria-label="Loading two-factor enrollment status">
          <PatchLoader />
        </output>
        <span>Loading member enrollment status…</span>
      </div>
    );
  } else if (failedWithoutRealData(policyQuery)) {
    statusContent = (
      <LoadFailed
        onRetry={() => {
          void policyQuery.refetch();
        }}
        retrying={policyQuery.isFetching}
        title="Member enrollment status didn’t load"
      />
    );
  } else if (counts !== null) {
    statusContent = (
      <p className="text-sm text-kumo-subtle tabular-nums">
        {counts.enrolledLine}
        {counts.promptLine === null ? null : ` ${counts.promptLine}`}
      </p>
    );
  }

  const recentSignInBlocked = isApiErrorTag(
    update.error,
    "RecentSignInRequired"
  );

  return (
    <SettingsSection
      about={t("securityTwoFactorAbout")}
      title={t("securityTwoFactorTitle")}
    >
      <div className="flex flex-col gap-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <label
            className="text-sm font-medium text-kumo-strong"
            htmlFor={switchId}
          >
            {t("securityRequire2faLabel")}
          </label>
          <div className="flex items-center gap-2.5 sm:shrink-0">
            <SquareChip>
              {required ? t("securityEnforced") : t("securityOptional")}
            </SquareChip>
            <Switch
              aria-label={t("securityRequire2faLabel")}
              checked={required}
              disabled={needsSelfEnrollment || update.isPending}
              id={switchId}
              onCheckedChange={handleToggle}
            />
          </div>
        </div>
        <p className="text-sm text-kumo-subtle">
          API keys continue working normally. Browser sessions and MCP OAuth
          grants require enrolled 2FA.
        </p>
        {statusContent}
        {needsSelfEnrollment ? (
          <Banner
            description={
              <div className="flex w-full flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <span className="min-w-0">
                  Enable two-factor authentication on your own account before
                  requiring it for everyone.
                </span>
                <LinkButton
                  className="shrink-0 max-sm:h-11 max-sm:w-full max-sm:justify-center max-sm:text-base pointer-coarse:h-11 pointer-coarse:text-base"
                  href={accountTwoFactorHref()}
                  size="sm"
                  variant="secondary"
                >
                  {t("securitySetUp2fa")}
                </LinkButton>
              </div>
            }
            icon={<WarningCircleIcon aria-hidden="true" className="size-4" />}
            variant="alert"
          />
        ) : null}
        {update.isError && recentSignInBlocked ? (
          <RecentSignInErrorBanner
            message={recentSignInMessage("Changing the two-factor policy")}
          />
        ) : null}
        {update.isError && !recentSignInBlocked ? (
          <Banner
            role="alert"
            title={twoFactorPolicyErrorMessage(update.error)}
            variant="error"
          />
        ) : null}
      </div>
    </SettingsSection>
  );
};

const trackingPrivacyErrorMessage = (error: Error) =>
  matchApiError(error, {
    fallback:
      "Mailquilt couldn’t update the tracking privacy profile. Check your connection, then try again.",
    overrides: {
      InsufficientRole:
        "Only an organization owner or admin can change the tracking privacy profile.",
    },
  });

const TrackingPrivacySection = ({
  organization,
}: {
  readonly organization: Organization;
}) => {
  const canManage = hasRole(organization.role, "admin");
  const toasts = useConfirmationToast();
  const update = useUpdateTrackingPrivacyProfile(organization.id);
  const t = useT("settings");
  const tCommon = useT("common");

  const synced = useSyncedDraft<TrackingPrivacyProfile>(
    organization.trackingPrivacyProfile,
    { resetKey: organization.id }
  );

  if (!canManage) {
    return (
      <SettingsSection
        about={t("securityTrackingPrivacyAboutShort")}
        title={t("securityTrackingPrivacyTitle")}
      >
        <div className="flex flex-col gap-4">
          <dl className="divide-y divide-kumo-hairline border-y border-kumo-hairline text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2 py-3">
              <dt className="text-kumo-subtle">Tracking privacy profile</dt>
              <dd className="font-medium text-kumo-strong">
                {organization.trackingPrivacyProfile === "strict_default_off"
                  ? t("securityTrackingPrivacyStrict")
                  : t("securityTrackingPrivacyStandard")}
              </dd>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 py-3">
              <dt className="text-kumo-subtle">Consent Manager webhook</dt>
              <dd>
                <SquareChip>Admin managed</SquareChip>
              </dd>
            </div>
          </dl>
          <p className="text-sm text-kumo-subtle">
            Only organization owners and admins can change tracking privacy or
            view and rotate the Consent Manager signing secret.
          </p>
        </div>
      </SettingsSection>
    );
  }

  const handleSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    if (update.isPending || !synced.isDirty) {
      return;
    }

    update.reset();
    update.mutate(synced.draft, {
      onSuccess: (saved) => {
        synced.markSaved(saved.trackingPrivacyProfile);
        toasts.add({
          title:
            saved.trackingPrivacyProfile === "strict_default_off"
              ? "Set tracking privacy to strict default-off"
              : "Set tracking privacy to standard",
        });
      },
    });
  };

  return (
    <SettingsSection
      about={t("securityTrackingPrivacyAbout")}
      title={t("securityTrackingPrivacyTitle")}
    >
      <div className="flex flex-col gap-6">
        <form className="flex flex-col gap-4" onSubmit={handleSubmit}>
          <CardRadioGroup<TrackingPrivacyProfile>
            legend={t("securityTrackingPrivacyLegend")}
            onValueChange={(next) => {
              if (next === "standard" || next === "strict_default_off") {
                synced.setDraft(next);

                if (update.isError) {
                  update.reset();
                }
              }
            }}
            orientation="vertical"
            value={synced.draft}
          >
            <Radio.Item
              description="Open pixels and click links follow each campaign’s tracking settings unless a contact opts out."
              label={t("securityTrackingPrivacyStandard")}
              value="standard"
            />
            <Radio.Item
              description="Open pixels and personalized click redirects stay off by default unless a contact explicitly opts in. Unsubscribe and preference links always work."
              label={
                <span className="flex flex-wrap items-center gap-2">
                  <span>{t("securityTrackingPrivacyStrict")}</span>
                  <SquareChip>Quebec Law 25 / CNIL</SquareChip>
                </span>
              }
              value="strict_default_off"
            />
          </CardRadioGroup>
          {update.isError ? (
            <Banner
              role="alert"
              title={trackingPrivacyErrorMessage(update.error)}
              variant="error"
            />
          ) : null}
          <div className="mq-form-end">
            <BusyButton
              busy={update.isPending}
              busyLabel="Saving changes…"
              disabled={!synced.isDirty}
              type="submit"
              variant="primary"
            >
              {tCommon("saveChanges")}
            </BusyButton>
          </div>
        </form>
        <div className="border-t border-kumo-hairline pt-5">
          <ConsentWithdrawalSection organization={organization} />
        </div>
      </div>
    </SettingsSection>
  );
};

/**
 * Organization Security tab: two-factor authentication policy, tracking
 * privacy profile & Consent Manager withdrawal controls for all roles
 * (read-only for members, editable for admins/owners), plus the owner-only
 * Security event log directly underneath.
 */
export const OrganizationSecurityTab = ({
  filter,
  onKindChange,
  onPage,
  organization,
}: {
  readonly organization: Organization;
  readonly filter: SecurityEventsFilter;
  readonly onKindChange?: (kind: SecurityEventsFilter["kind"]) => void;
  readonly onPage: (cursor: PageCursor<SecurityEventId>) => void;
}) => {
  const isOwner = hasRole(organization.role, "owner");
  const t = useT("settings");

  return (
    <div className="flex flex-col gap-8">
      <OrganizationTwoFactorSection organization={organization} />
      <div className="border-t border-kumo-hairline pt-8">
        <TrackingPrivacySection organization={organization} />
      </div>
      {isOwner ? (
        <div className="flex flex-col gap-4 border-t border-kumo-hairline pt-8">
          <h2 className="font-display text-display-xs font-semibold text-kumo-strong">
            {t("securityLogTitle")}
          </h2>
          <SecurityLogTab
            filter={filter}
            onKindChange={onKindChange}
            onPage={onPage}
            organization={organization}
          />
        </div>
      ) : null}
    </div>
  );
};
