import { Sidebar } from "@cloudflare/kumo";
import { hasRole, OrganizationIdSchema } from "@repo/domain";
import type { Organization, OrganizationId } from "@repo/domain";
import { useQueryClient } from "@tanstack/react-query";
import { useLocation, useNavigate } from "@tanstack/react-router";
import { Option, Predicate, Schema } from "effect";
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";

import { isApiErrorTag } from "../api-errors.ts";
import { updateQueryData } from "../api.ts";
import { sentenceEnd } from "../audience/format.ts";
import { AccountMenu } from "../auth/account-menu.tsx";
import { authClient, refreshSession } from "../auth/auth-client.ts";
import {
  useBillingOrganizationsHealth,
  useOrganizationBilling,
} from "../billing/billing-api.ts";
import { daysRemainingUntil } from "../billing/billing-plans.ts";
import { GlobalBillingBanner } from "../billing/global-billing-banner.tsx";
import { countHealthBuckets } from "../billing/organizations-health.ts";
import { useT } from "../i18n/i18n-context.tsx";
import { CreditCardIcon, GearSixIcon } from "../icons/icons.tsx";
import { useInstanceStatus } from "../instance/instance-api.ts";
import { OrganizationSwitcher } from "../organizations/organization-switcher.tsx";
import { OrganizationTwoFactorGate } from "../organizations/organization-two-factor-gate.tsx";
import { OrganizationsUnavailable } from "../organizations/organizations-unavailable.tsx";
import {
  organizationsQueryKey,
  parentRouteForOrganizationSwitch,
  useOrganizationFallback,
  useOrganizations,
  useOrganizationsStatus,
} from "../organizations/organizations.tsx";
import { useSidebarCounts } from "../organizations/sidebar-counts-api.ts";
import { CrashPlaceContext } from "./crash-place.ts";
import { Frame, Navigation } from "./frame.tsx";
import { useGlobalKeyboardShortcuts } from "./keyboard-shortcuts.ts";
import type { ShortcutRoute } from "./keyboard-shortcuts.ts";
import { requestLeaveWithUnsavedChanges } from "./leave-guard-registry.ts";
import { ShellBanner } from "./notice-banner.tsx";
import { useAccount } from "./session-gates.tsx";
import { useConfirmationToast } from "./toast.tsx";

const CommandPalette = lazy(() => import("./command-palette.tsx"));

const KeyboardShortcutsDialog = lazy(
  () => import("./keyboard-shortcuts-dialog.tsx")
);

const isNonOrganizationRoute = (pathname: string) =>
  pathname === "/account" ||
  pathname.startsWith("/account/") ||
  pathname === "/instance" ||
  pathname.startsWith("/instance/");

const OrganizationNavigation = ({
  onOpenCommandPalette,
  organizationId,
  queriesEnabled,
}: {
  readonly onOpenCommandPalette: () => void;
  readonly organizationId: OrganizationId;
  readonly queriesEnabled: boolean;
}) => {
  const { data } = useSidebarCounts(organizationId, {
    enabled: queriesEnabled,
  });

  return (
    <Navigation
      capped={{
        campaigns: data?.campaignsCapped,
        contacts: data?.contactsCapped,
        suppressions: data?.suppressionsCapped,
        templates: data?.templatesCapped,
      }}
      counts={{
        automations: data?.automations,
        campaigns: data?.campaigns,
        contactFields: data?.contactFields,
        contacts: data?.contacts,
        domains: data?.domains,
        lists: data?.lists,
        providers: data?.providers,
        segments: data?.segments,
        suppressions: data?.suppressions,
        tags: data?.tags,
        templates: data?.templates,
      }}
      onOpenCommandPalette={onOpenCommandPalette}
    />
  );
};

const isOrganizationSettingsPath = (pathname: string) =>
  pathname === "/settings" ||
  pathname === "/settings/" ||
  pathname.startsWith("/settings/webhooks/");

const BILLING_NAV_QUERY_OPTIONS = {
  refetchOnWindowFocus: false,
  staleTime: 30_000,
} as const;

const BillingSidebarTrail = ({
  attentionCount,
  isTrialEndingSoon,
  trialText,
}: {
  readonly attentionCount: number;
  readonly isTrialEndingSoon: boolean;
  readonly trialText: string | null;
}) => {
  const tShell = useT("shell");

  if (trialText !== null) {
    return (
      <span
        className={`inline-flex shrink-0 items-center gap-1.5 text-xs whitespace-nowrap tabular-nums ${
          isTrialEndingSoon
            ? "font-medium text-(--mq-warning-text)"
            : "text-kumo-subtle"
        }`}
      >
        {isTrialEndingSoon ? (
          <span
            aria-hidden="true"
            className="size-1.5 shrink-0 rounded-xs bg-(--mq-warn)"
          />
        ) : null}
        {trialText}
      </span>
    );
  }

  if (attentionCount > 0) {
    return (
      <span className="inline-flex shrink-0 items-center gap-1.5 text-xs font-medium whitespace-nowrap text-(--mq-warning-text) tabular-nums">
        <span
          aria-hidden="true"
          className="size-1.5 shrink-0 rounded-xs bg-(--mq-warn)"
        />
        {attentionCount === 1
          ? tShell("footerAlertOne")
          : tShell("footerAlertMany", { count: attentionCount })}
      </span>
    );
  }

  return (
    <span className="text-xs text-kumo-subtle">
      {tShell("footerBillingAccount")}
    </span>
  );
};

const BillingSidebarItem = ({
  active,
  organizationId,
  queriesEnabled,
  role,
}: {
  readonly active: boolean;
  readonly organizationId: OrganizationId;
  readonly queriesEnabled: boolean;
  readonly role: Organization["role"];
}) => {
  const tShell = useT("shell");

  const billing = useOrganizationBilling(organizationId, {
    ...BILLING_NAV_QUERY_OPTIONS,
    enabled: queriesEnabled,
  });

  const account = billing.data?.hosted ? billing.data.billingAccount : null;

  const isBillingOwner =
    role === "owner" && account?.isBillingAccountOwner === true;

  const health = useBillingOrganizationsHealth(organizationId, {
    ...BILLING_NAV_QUERY_OPTIONS,
    enabled: queriesEnabled && isBillingOwner && account.status !== "trialing",
  });

  const attentionCount =
    health.data === undefined
      ? 0
      : countHealthBuckets(health.data.organizations).attention;

  const trialDaysLeft =
    account?.status === "trialing" && account.trialEndsAt !== null
      ? daysRemainingUntil(account.trialEndsAt)
      : null;

  const isTrialEndingSoon = trialDaysLeft !== null && trialDaysLeft <= 3;

  let trialText: string | null = null;

  if (trialDaysLeft !== null) {
    trialText =
      trialDaysLeft <= 0
        ? tShell("footerTrialEndsToday")
        : tShell("footerTrialDaysLeft", { days: trialDaysLeft });
  }

  let alertText: string | null = null;

  if (trialText === null && attentionCount > 0) {
    alertText =
      attentionCount === 1
        ? tShell("footerAlertOne")
        : tShell("footerAlertMany", { count: attentionCount });
  }

  let label = tShell("footerBillingLabel");

  if (trialText !== null) {
    label = tShell("footerBillingLabelWithDetail", { detail: trialText });
  } else if (alertText !== null) {
    label = tShell("footerBillingLabelWithDetail", { detail: alertText });
  }

  return (
    <Sidebar.MenuButton
      active={active}
      aria-label={label}
      href="/billing"
      icon={<CreditCardIcon className="mq-nav-icon" />}
      tooltip={label}
    >
      <span className="flex flex-1 items-center justify-between gap-2">
        <span>{tShell("footerBilling")}</span>
        <BillingSidebarTrail
          attentionCount={attentionCount}
          isTrialEndingSoon={isTrialEndingSoon}
          trialText={trialText}
        />
      </span>
    </Sidebar.MenuButton>
  );
};

const SidebarFooterNav = ({
  organizationId,
  queriesEnabled,
  role,
}: {
  readonly organizationId: OrganizationId;
  readonly queriesEnabled: boolean;
  readonly role: Organization["role"];
}) => {
  const { pathname } = useLocation();
  const instanceStatus = useInstanceStatus();
  const tShell = useT("shell");

  const showBilling = instanceStatus.data?.hosted === true;

  const billingActive =
    showBilling && (pathname === "/billing" || pathname === "/billing/");

  const settingsActive = isOrganizationSettingsPath(pathname);

  return (
    <nav
      aria-label={tShell("organizationNavLabel")}
      className="group-data-[state=collapsed]/sidebar:px-0.75"
    >
      <Sidebar.Menu>
        <Sidebar.MenuButton
          active={settingsActive}
          href="/settings"
          icon={<GearSixIcon className="mq-nav-icon" />}
          tooltip={tShell("footerSettings")}
        >
          {tShell("footerSettings")}
        </Sidebar.MenuButton>
        {showBilling ? (
          <BillingSidebarItem
            active={billingActive}
            organizationId={organizationId}
            queriesEnabled={queriesEnabled}
            role={role}
          />
        ) : null}
      </Sidebar.Menu>
    </nav>
  );
};

const OrganizationSuspendedBanner = ({
  organization,
}: {
  readonly organization: Organization;
}) => {
  if (organization.suspendedAt === null) {
    return null;
  }

  const reason = organization.suspendedReason?.trim() ?? "";

  const description =
    reason === ""
      ? "Sending and team invitations are paused until an instance administrator lifts the suspension."
      : `Reason: ${sentenceEnd(reason)} Sending and team invitations are paused until an instance administrator lifts the suspension.`;

  return (
    <ShellBanner
      description={description}
      role="alert"
      title="This organization is suspended"
      variant="error"
    />
  );
};

const OrganizationFallbackNotifier = () => {
  const { acknowledgeFallback, fallbackNotice } = useOrganizationFallback();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const toasts = useConfirmationToast();
  const toastedKeyRef = useRef<string | null>(null);

  useEffect(() => {
    if (fallbackNotice === null) {
      toastedKeyRef.current = null;

      return;
    }

    const noticeKey = `${fallbackNotice.previousId}:${fallbackNotice.nextName}`;

    if (toastedKeyRef.current !== noticeKey) {
      toastedKeyRef.current = noticeKey;
      toasts.add({
        description:
          fallbackNotice.previousName === null
            ? "Your previous organization is no longer available."
            : `${fallbackNotice.previousName} is no longer available.`,
        title: `Switched to ${fallbackNotice.nextName}`,
      });

      const redirectTarget = parentRouteForOrganizationSwitch(pathname);

      if (redirectTarget !== null) {
        void navigate({ ...redirectTarget, replace: true });
      }
    }

    acknowledgeFallback();
  }, [acknowledgeFallback, fallbackNotice, navigate, pathname, toasts]);

  return null;
};

const decodeOrganizationIdOption =
  Schema.decodeUnknownOption(OrganizationIdSchema);

const readTwoFactorErrorOrganizationId = (
  error: Error,
  fallbackId: OrganizationId | undefined
) => {
  if (Predicate.hasProperty(error, "organizationId")) {
    const parsed = decodeOrganizationIdOption(error.organizationId);

    if (Option.isSome(parsed)) {
      return parsed.value;
    }
  }

  return fallbackId ?? null;
};

const useTwoFactorBlockedOrgId = (
  accountId: string,
  activeId: OrganizationId | undefined,
  twoFactorEnabled: boolean
) => {
  const queryClient = useQueryClient();

  const [blockedTwoFactorOrgId, setBlockedTwoFactorOrgId] =
    useState<OrganizationId | null>(null);

  const activeIdRef = useRef(activeId);
  const previousTwoFactorRef = useRef(twoFactorEnabled);

  useEffect(() => {
    activeIdRef.current = activeId;
  }, [activeId]);

  useEffect(() => {
    if (!previousTwoFactorRef.current && twoFactorEnabled) {
      setBlockedTwoFactorOrgId(null);
      void queryClient.invalidateQueries({
        predicate: (query) =>
          isApiErrorTag(query.state.error, "OrganizationTwoFactorRequired"),
      });
    }

    previousTwoFactorRef.current = twoFactorEnabled;
  }, [queryClient, twoFactorEnabled]);

  useEffect(() => {
    let active = true;

    const handleTwoFactorError = (error: Error) => {
      if (!isApiErrorTag(error, "OrganizationTwoFactorRequired")) {
        return;
      }

      const targetOrgId = readTwoFactorErrorOrganizationId(
        error,
        activeIdRef.current
      );

      if (targetOrgId === null || targetOrgId !== activeIdRef.current) {
        return;
      }

      const syncOrganizationsPolicy = async () => {
        const orgKey = organizationsQueryKey(accountId);

        await updateQueryData<readonly Organization[]>(
          queryClient,
          orgKey,
          (organizations) =>
            organizations?.map((org) =>
              org.id === targetOrgId ? { ...org, requireTwoFactor: true } : org
            )
        );

        if (active) {
          void queryClient.invalidateQueries({ queryKey: orgKey });
        }
      };

      const recheckSession = async () => {
        const result = await refreshSession();

        if (!active || !result.ok || !result.hasSession) {
          return;
        }

        const refreshedTwoFactor =
          authClient.$store.atoms.session?.get().data?.user.twoFactorEnabled ===
          true;

        if (refreshedTwoFactor) {
          setBlockedTwoFactorOrgId((current) =>
            current === targetOrgId ? null : current
          );
          void queryClient.invalidateQueries({
            predicate: (query) =>
              isApiErrorTag(query.state.error, "OrganizationTwoFactorRequired"),
          });
        }
      };

      setBlockedTwoFactorOrgId(targetOrgId);
      void syncOrganizationsPolicy();
      void recheckSession();
    };

    const unsubscribeQuery = queryClient.getQueryCache().subscribe((event) => {
      if (event.type !== "updated" || event.action.type !== "error") {
        return;
      }

      handleTwoFactorError(event.action.error);
    });

    const unsubscribeMutation = queryClient
      .getMutationCache()
      .subscribe((event) => {
        if (event.type !== "updated" || event.action.type !== "error") {
          return;
        }

        if (event.action.error instanceof Error) {
          handleTwoFactorError(event.action.error);
        }
      });

    return () => {
      active = false;
      unsubscribeQuery();
      unsubscribeMutation();
    };
  }, [accountId, queryClient]);

  return {
    blockedTwoFactorOrgId,
    clearBlockedTwoFactor: () => {
      setBlockedTwoFactorOrgId(null);
    },
  };
};

/**
 * Everything a signed-in person sees: the page in the frame (`Frame`), with
 * their Organization, its navigation counts and their account. Pages own
 * their own layout.
 */
export const AppShell = ({ children }: { children: React.ReactNode }) => {
  const account = useAccount();
  const { active, organizations, switchTo } = useOrganizations();
  const { status } = useOrganizationsStatus();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const onNonOrganizationRoute = isNonOrganizationRoute(pathname);
  const blockedByOrganizations = status === "failed" && !onNonOrganizationRoute;

  const { blockedTwoFactorOrgId, clearBlockedTwoFactor } =
    useTwoFactorBlockedOrgId(
      account.id,
      active?.id,
      account.twoFactorEnabled === true
    );

  const redirectToParentIfDeepEntityRoute = () => {
    const redirectTarget = parentRouteForOrganizationSwitch(pathname);

    if (redirectTarget !== null) {
      void navigate({ ...redirectTarget, replace: true });
    }
  };

  const activeRequiresTwoFactorEnrollment =
    active !== null &&
    (blockedTwoFactorOrgId === active.id ||
      (account.twoFactorEnabled !== true && active.requireTwoFactor));

  const twoFactorBlocked =
    !onNonOrganizationRoute && activeRequiresTwoFactorEnrollment;

  if (twoFactorBlocked && active !== null) {
    return (
      <OrganizationTwoFactorGate
        account={account}
        onLeftOrganization={() => {
          clearBlockedTwoFactor();
          redirectToParentIfDeepEntityRoute();
        }}
        onSelectOrganization={(nextId) => {
          clearBlockedTwoFactor();
          switchTo(nextId);
          redirectToParentIfDeepEntityRoute();
        }}
        organization={active}
        organizations={organizations}
      />
    );
  }

  return (
    <AppShellFrame
      account={account}
      active={active}
      blockedByOrganizations={blockedByOrganizations}
      onNonOrganizationRoute={onNonOrganizationRoute}
      pathname={pathname}
      status={status}
      tenantQueriesEnabled={!activeRequiresTwoFactorEnrollment}
    >
      {children}
    </AppShellFrame>
  );
};

const AppShellFrame = ({
  account,
  active,
  blockedByOrganizations,
  children,
  onNonOrganizationRoute,
  pathname,
  status,
  tenantQueriesEnabled,
}: {
  readonly account: ReturnType<typeof useAccount>;
  readonly active: Organization | null;
  readonly blockedByOrganizations: boolean;
  readonly children: React.ReactNode;
  readonly onNonOrganizationRoute: boolean;
  readonly pathname: string;
  readonly status: ReturnType<typeof useOrganizationsStatus>["status"];
  readonly tenantQueriesEnabled: boolean;
}) => {
  const navigate = useNavigate();

  const [paletteMounted, setPaletteMounted] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [paletteSession, setPaletteSession] = useState(0);
  const [shortcutsMounted, setShortcutsMounted] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [shortcutsSession, setShortcutsSession] = useState(0);
  const restoreFocusRef = useRef<HTMLElement | null>(null);
  const transferringToShortcutsRef = useRef(false);
  const transferringToPaletteRef = useRef(false);

  const captureFocusOrigin = useCallback(() => {
    const current = document.activeElement;

    restoreFocusRef.current = current instanceof HTMLElement ? current : null;
  }, []);

  const openCommandPalette = useCallback(() => {
    if (!paletteOpen && !shortcutsOpen) {
      captureFocusOrigin();
    }

    if (shortcutsOpen) {
      transferringToPaletteRef.current = true;
      setShortcutsOpen(false);
    }

    transferringToShortcutsRef.current = false;
    setPaletteMounted(true);
    setPaletteOpen(true);
  }, [captureFocusOrigin, paletteOpen, shortcutsOpen]);

  const toggleCommandPalette = useCallback(() => {
    if (paletteOpen) {
      setPaletteOpen(false);

      return;
    }

    openCommandPalette();
  }, [openCommandPalette, paletteOpen]);

  const toggleShortcuts = useCallback(() => {
    if (shortcutsOpen) {
      setShortcutsOpen(false);

      return;
    }

    if (!paletteOpen) {
      captureFocusOrigin();
    }

    transferringToPaletteRef.current = false;
    setPaletteOpen(false);
    setShortcutsMounted(true);
    setShortcutsOpen(true);
  }, [captureFocusOrigin, paletteOpen, shortcutsOpen]);

  const openShortcutsFromPalette = useCallback(() => {
    transferringToShortcutsRef.current = true;
    transferringToPaletteRef.current = false;
    setPaletteOpen(false);
    setShortcutsMounted(true);
    setShortcutsOpen(true);
  }, []);

  const handleShortcutNavigate = useCallback(
    (to: ShortcutRoute) => {
      if (pathname === to) {
        return;
      }

      requestLeaveWithUnsavedChanges(() => {
        void navigate({ to });
      });
    },
    [navigate, pathname]
  );

  const canCreateCampaign = active !== null && hasRole(active.role, "member");

  useGlobalKeyboardShortcuts({
    canCreateCampaign,
    hasOrganization: active !== null,
    isOverlayOpen: paletteOpen || shortcutsOpen,
    onNavigate: handleShortcutNavigate,
    onToggleCommandPalette: toggleCommandPalette,
    onToggleShortcuts: toggleShortcuts,
    pathname,
  });

  return (
    <Frame
      account={<AccountMenu account={account} />}
      footerNav={
        active === null ? null : (
          <SidebarFooterNav
            organizationId={active.id}
            queriesEnabled={tenantQueriesEnabled}
            role={active.role}
          />
        )
      }
      mobileSwitcher={
        active ? (
          <OrganizationSwitcher
            billingEnabled={tenantQueriesEnabled}
            variant="topbar"
          />
        ) : null
      }
      navigation={
        active ? (
          <OrganizationNavigation
            key={active.id}
            onOpenCommandPalette={openCommandPalette}
            organizationId={active.id}
            queriesEnabled={tenantQueriesEnabled}
          />
        ) : (
          <Navigation
            counts={{}}
            hasOrganization={false}
            onOpenCommandPalette={openCommandPalette}
            showEmptyOrganizationHint={status !== "failed"}
          />
        )
      }
      onOpenCommandPalette={openCommandPalette}
      organization={active}
      switcher={<OrganizationSwitcher billingEnabled={tenantQueriesEnabled} />}
    >
      <OrganizationFallbackNotifier />
      <CrashPlaceContext value="page">
        {active && !blockedByOrganizations && !onNonOrganizationRoute ? (
          <>
            <OrganizationSuspendedBanner organization={active} />
            <GlobalBillingBanner key={active.id} organization={active} />
          </>
        ) : null}
        {blockedByOrganizations ? <OrganizationsUnavailable /> : children}
      </CrashPlaceContext>
      {paletteMounted ? (
        <Suspense fallback={null}>
          <CommandPalette
            active={active}
            finalFocus={restoreFocusRef}
            key={paletteSession}
            liveSearchEnabled={tenantQueriesEnabled}
            onExited={() => {
              transferringToShortcutsRef.current = false;
              setPaletteSession((current) => current + 1);
              setPaletteMounted(false);
            }}
            onOpenChange={setPaletteOpen}
            onOpenShortcuts={openShortcutsFromPalette}
            open={paletteOpen}
            skipRestoreFocusRef={transferringToShortcutsRef}
          />
        </Suspense>
      ) : null}
      {shortcutsMounted ? (
        <Suspense fallback={null}>
          <KeyboardShortcutsDialog
            canCreateCampaign={canCreateCampaign}
            finalFocus={restoreFocusRef}
            hasOrganization={active !== null}
            key={shortcutsSession}
            onExited={() => {
              transferringToPaletteRef.current = false;
              setShortcutsSession((current) => current + 1);
              setShortcutsMounted(false);
            }}
            onOpenChange={setShortcutsOpen}
            open={shortcutsOpen}
            skipRestoreFocusRef={transferringToPaletteRef}
          />
        </Suspense>
      ) : null}
    </Frame>
  );
};
