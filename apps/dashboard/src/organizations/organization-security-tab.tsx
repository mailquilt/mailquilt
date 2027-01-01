import { Banner, LinkButton, Switch } from "@cloudflare/kumo";
import { hasRole } from "@repo/domain";
import type { Organization, SecurityEventId } from "@repo/domain";
import { useId } from "react";

import {
  isApiErrorTag,
  matchApiError,
  recentSignInMessage,
} from "../api-errors.ts";
import { failedWithoutRealData, loadingFirstTime } from "../api.ts";
import { RecentSignInErrorBanner } from "../auth/recent-sign-in-notice.tsx";
import { SquareChip } from "../brand/quilt-block.tsx";
import { WarningCircleIcon } from "../icons/icons.tsx";
import type { PageCursor } from "../layout/cursor-pager.tsx";
import { LoadFailed, PatchLoader } from "../layout/empty-state.tsx";
import { useAccount } from "../layout/session-gates.tsx";
import { SettingsSection } from "../layout/settings-section.tsx";
import { useConfirmationToast } from "../layout/toast.tsx";
import { SecurityLogTab } from "./organization-settings-tabs.tsx";
import type { SecurityEventsFilter } from "./security-events-api.ts";
import {
  useOrganizationTwoFactorPolicy,
  useUpdateOrganizationTwoFactorPolicy,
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
      TwoFactorEnrollmentRequired:
        "Enable two-factor authentication on your own account before requiring it for everyone.",
    },
  });

const TwoFactorMemberView = ({
  organization,
  ownTwoFactorEnabled,
}: {
  readonly organization: Organization;
  readonly ownTwoFactorEnabled: boolean;
}) => (
  <SettingsSection
    about="Require authenticator app two-factor authentication for browser sessions and MCP OAuth grants in this organization."
    title="Two-factor authentication"
  >
    <div className="flex flex-col gap-4">
      <dl className="divide-y divide-kumo-hairline border-y border-kumo-hairline text-sm">
        <div className="flex flex-wrap items-center justify-between gap-2 py-3">
          <dt className="text-kumo-subtle">Organization policy</dt>
          <dd>
            <SquareChip>
              {organization.requireTwoFactor ? "Enforced" : "Optional"}
            </SquareChip>
          </dd>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 py-3">
          <dt className="text-kumo-subtle">Your account 2FA</dt>
          <dd className="flex items-center gap-2">
            <SquareChip>
              {ownTwoFactorEnabled ? "Enabled" : "Not enrolled"}
            </SquareChip>
            {ownTwoFactorEnabled ? null : (
              <LinkButton
                href={accountTwoFactorHref()}
                size="sm"
                variant="secondary"
              >
                Set up 2FA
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
      about="Require authenticator app two-factor authentication for browser sessions and MCP OAuth grants in this organization."
      title="Two-factor authentication"
    >
      <div className="flex flex-col gap-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <label
            className="text-sm font-medium text-kumo-strong"
            htmlFor={switchId}
          >
            Require two-factor authentication for all members
          </label>
          <div className="flex items-center gap-2.5 sm:shrink-0">
            <SquareChip>{required ? "Enforced" : "Optional"}</SquareChip>
            <Switch
              aria-label="Require two-factor authentication for all members"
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
                  className="shrink-0 max-sm:h-11 max-sm:w-full max-sm:justify-center pointer-coarse:h-11"
                  href={accountTwoFactorHref()}
                  size="sm"
                  variant="secondary"
                >
                  Set up 2FA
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

/**
 * Organization Security tab: two-factor authentication policy for all roles
 * (read-only for members, toggle for admins/owners) plus the owner-only
 * 90-day Security event log directly underneath.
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

  return (
    <div className="flex flex-col gap-8">
      <OrganizationTwoFactorSection organization={organization} />
      {isOwner ? (
        <div className="flex flex-col gap-4 border-t border-kumo-hairline pt-8">
          <h2 className="font-display text-display-xs font-semibold text-kumo-strong">
            Security log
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
