import { Sidebar, useSidebar } from "@cloudflare/kumo";
import type { Organization } from "@repo/domain";
import { Link, useLocation, useRouter } from "@tanstack/react-router";
import { useEffect, useRef, useSyncExternalStore } from "react";

import { formatCappedCount } from "../audience/format.ts";
import { MailquiltLogo, MailquiltMark } from "../brand/logo.tsx";
import { useT } from "../i18n/i18n-context.tsx";
import type { PlainMessageKey } from "../i18n/namespaces.ts";
import {
  AnalyticsUpIcon,
  ArrowSquareOutIcon,
  EnvelopeBlockIcon,
  FlowchartIcon,
  GlobeHemisphereWestIcon,
  HardDrivesIcon,
  HouseIcon,
  LayoutIcon,
  LinkIcon,
  ListBulletsIcon,
  ListIcon,
  MagnifyingGlassIcon,
  MegaphoneIcon,
  PaperPlaneTiltIcon,
  PlusIcon,
  SidebarSimpleIcon,
  UsersIcon,
} from "../icons/icons.tsx";
import { OrganizationPatch } from "../organizations/organization-patch.tsx";
import { isMacPlatform } from "./keyboard-shortcuts.ts";
import { PageAreaLoading } from "./page-states.tsx";
import { MIN_LG_QUERY } from "./virtual-list.tsx";

const LG_BREAKPOINT_REM = 64;
const DEFAULT_ROOT_FONT_SIZE_PX = 16;
const DEFAULT_LG_BREAKPOINT_PX = LG_BREAKPOINT_REM * DEFAULT_ROOT_FONT_SIZE_PX;

const subscribeToLgBreakpoint = (onChange: () => void) => {
  const media = window.matchMedia(MIN_LG_QUERY);
  media.addEventListener("change", onChange);
  window.addEventListener("resize", onChange);

  return () => {
    media.removeEventListener("change", onChange);
    window.removeEventListener("resize", onChange);
  };
};

const readLgBreakpointPx = () => {
  const fontSize = getComputedStyle(document.documentElement).fontSize.trim();

  const parsed = fontSize.endsWith("px")
    ? Number(fontSize.slice(0, -"px".length))
    : Number.NaN;

  const rootFontSize =
    Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_ROOT_FONT_SIZE_PX;

  return Math.ceil(LG_BREAKPOINT_REM * rootFontSize);
};

const getServerLgBreakpointPx = () => DEFAULT_LG_BREAKPOINT_PX;

type CountedPage =
  | "automations"
  | "campaigns"
  | "contactFields"
  | "contacts"
  | "domains"
  | "lists"
  | "providers"
  | "segments"
  | "suppressions"
  | "tags"
  | "templates";

type ShellKey = PlainMessageKey<"shell">;

interface NavSubItem {
  readonly counted?: CountedPage;
  readonly href: string;
  readonly labelKey: ShellKey;
  readonly match: (pathname: string) => boolean;
}

interface NavItem {
  readonly children?: readonly NavSubItem[];
  readonly counted?: CountedPage;
  readonly framed?: boolean;
  readonly href?: string;
  readonly icon: typeof HouseIcon;
  readonly labelKey: ShellKey;
  readonly match?: (pathname: string) => boolean;
  readonly shortcut?: string;
}

const isAllContactsPath = (pathname: string) =>
  pathname === "/contacts" ||
  (pathname.startsWith("/contacts/") &&
    pathname !== "/contacts/fields" &&
    !pathname.startsWith("/contacts/fields/") &&
    pathname !== "/contacts/sunset" &&
    !pathname.startsWith("/contacts/sunset/"));

const isNewCampaignPath = (pathname: string) =>
  pathname === "/campaigns/new" || pathname.startsWith("/campaigns/new/");

const isCampaignsListOrDetailPath = (pathname: string) =>
  (pathname === "/campaigns" || pathname.startsWith("/campaigns/")) &&
  !isNewCampaignPath(pathname);

const NAV: readonly {
  readonly labelKey?: ShellKey;
  readonly items: readonly NavItem[];
}[] = [
  { items: [{ href: "/", icon: HouseIcon, labelKey: "navHome" }] },
  {
    items: [
      {
        children: [
          {
            href: "/contacts",
            labelKey: "navAllContacts",
            match: isAllContactsPath,
          },
          {
            counted: "segments",
            href: "/segments",
            labelKey: "navSegments",
            match: (pathname) =>
              pathname === "/segments" || pathname.startsWith("/segments/"),
          },
          {
            counted: "tags",
            href: "/tags",
            labelKey: "navTags",
            match: (pathname) =>
              pathname === "/tags" || pathname.startsWith("/tags/"),
          },
          {
            counted: "contactFields",
            href: "/contacts/fields",
            labelKey: "navCustomFields",
            match: (pathname) =>
              pathname === "/contacts/fields" ||
              pathname.startsWith("/contacts/fields/"),
          },
          {
            href: "/contacts/sunset",
            labelKey: "navAutomatedSunset",
            match: (pathname) =>
              pathname === "/contacts/sunset" ||
              pathname.startsWith("/contacts/sunset/"),
          },
        ],
        counted: "contacts",
        href: "/contacts",
        icon: UsersIcon,
        labelKey: "navContacts",
      },
      {
        counted: "lists",
        href: "/lists",
        icon: ListBulletsIcon,
        labelKey: "navLists",
      },
      {
        counted: "suppressions",
        href: "/suppressions",
        icon: EnvelopeBlockIcon,
        labelKey: "navSuppressions",
      },
      {
        href: "/growth",
        icon: AnalyticsUpIcon,
        labelKey: "navGrowth",
      },
    ],
    labelKey: "sectionAudience",
  },
  {
    items: [
      {
        framed: true,
        href: "/campaigns/new",
        icon: PlusIcon,
        labelKey: "navNewCampaign",
        match: isNewCampaignPath,
        shortcut: "C",
      },
      {
        counted: "campaigns",
        href: "/campaigns",
        icon: MegaphoneIcon,
        labelKey: "navCampaigns",
        match: isCampaignsListOrDetailPath,
      },
      {
        counted: "automations",
        href: "/automations",
        icon: FlowchartIcon,
        labelKey: "navAutomations",
      },
      {
        counted: "templates",
        href: "/templates",
        icon: LayoutIcon,
        labelKey: "navTemplates",
      },
      {
        href: "/transactional",
        icon: PaperPlaneTiltIcon,
        labelKey: "navTransactional",
      },
    ],
    labelKey: "sectionSend",
  },
  {
    items: [
      {
        counted: "providers",
        href: "/providers",
        icon: HardDrivesIcon,
        labelKey: "navProviders",
      },
      {
        counted: "domains",
        href: "/domains",
        icon: GlobeHemisphereWestIcon,
        labelKey: "navDomains",
      },
      {
        href: "/settings/tracking-domain",
        icon: LinkIcon,
        labelKey: "navTrackingDomain",
      },
      {
        href: "/settings/public-pages-domain",
        icon: ArrowSquareOutIcon,
        labelKey: "navPublicPagesDomain",
      },
    ],
    labelKey: "sectionDeliverability",
  },
];

type NavCounts = Partial<Record<CountedPage, number>>;

type NavCappedCounts = Partial<Record<CountedPage, boolean>>;

const EMPTY_CAPPED_COUNTS: NavCappedCounts = {};

const isCurrent = (pathname: string, href: string) =>
  href === "/" ? pathname === "/" : pathname.startsWith(href);

const isNavItemCurrent = (item: NavItem, pathname: string) => {
  if (item.match !== undefined) {
    return item.match(pathname);
  }

  if (item.href === undefined) {
    return false;
  }

  if (item.children === undefined) {
    return isCurrent(pathname, item.href);
  }

  return (
    item.children.some((child) => child.match(pathname)) ||
    isCurrent(pathname, item.href)
  );
};

const countBadge = (
  count: number | undefined,
  isCapped: boolean | undefined
) =>
  count === undefined || count === 0
    ? undefined
    : formatCappedCount(count, isCapped);

export const Navigation = ({
  capped = EMPTY_CAPPED_COUNTS,
  counts,
  hasOrganization = true,
  onOpenCommandPalette,
  showEmptyOrganizationHint = true,
}: {
  capped?: NavCappedCounts;
  counts: NavCounts;
  hasOrganization?: boolean;
  onOpenCommandPalette?: () => void;
  showEmptyOrganizationHint?: boolean;
}) => {
  const { pathname } = useLocation();
  const { isMobile, setOpenMobile, state } = useSidebar();
  const tShell = useT("shell");
  const tCommon = useT("common");
  const collapsed = !isMobile && state === "collapsed";
  const groups = hasOrganization ? NAV : NAV.slice(0, 1);
  const isMac = isMacPlatform();

  return (
    <nav aria-label={tShell("mainNavLabel")}>
      {groups.map((group, index) => (
        <Sidebar.Group key={group.labelKey ?? index}>
          {group.labelKey === undefined ? null : (
            <Sidebar.GroupLabel>{tShell(group.labelKey)}</Sidebar.GroupLabel>
          )}
          <Sidebar.Menu>
            {index === 0 && onOpenCommandPalette !== undefined ? (
              <Sidebar.MenuButton
                aria-keyshortcuts={isMac ? "Meta+K" : "Control+K"}
                aria-label={
                  isMac ? tShell("searchAriaMac") : tShell("searchAriaOther")
                }
                icon={<MagnifyingGlassIcon className="mq-nav-icon" />}
                onClick={() => {
                  if (isMobile) {
                    setOpenMobile(false);
                  }

                  onOpenCommandPalette();
                }}
                tooltip={
                  isMac
                    ? tShell("searchTooltipMac")
                    : tShell("searchTooltipOther")
                }
              >
                <span className="flex flex-1 items-center justify-between gap-2">
                  <span>{tShell("searchButton")}</span>
                  <span
                    aria-hidden="true"
                    className="text-xs text-kumo-subtle max-lg:hidden"
                  >
                    {isMac ? "⌘K" : "Ctrl K"}
                  </span>
                </span>
              </Sidebar.MenuButton>
            ) : null}
            {group.items.map((item) => {
              const itemLabel = tShell(item.labelKey);

              if (item.href === undefined) {
                return (
                  <Sidebar.MenuButton
                    className="mq-nav-soon"
                    disabled
                    icon={<item.icon className="mq-nav-icon" />}
                    key={item.labelKey}
                    tooltip={tShell("itemSoonTooltip", { label: itemLabel })}
                  >
                    <span className="flex flex-1 items-center justify-between gap-2">
                      {itemLabel}
                      <Sidebar.MenuBadge>{tCommon("soon")}</Sidebar.MenuBadge>
                    </span>
                  </Sidebar.MenuButton>
                );
              }

              const shownCount = countBadge(
                item.counted === undefined ? undefined : counts[item.counted],
                item.counted === undefined ? undefined : capped[item.counted]
              );

              if (item.children !== undefined && !collapsed) {
                const anyChildActive = item.children.some((child) =>
                  child.match(pathname)
                );

                return (
                  <Sidebar.MenuItem key={item.labelKey}>
                    <Sidebar.Collapsible defaultOpen>
                      <Sidebar.CollapsibleTrigger
                        render={
                          <Sidebar.MenuButton
                            active={
                              !anyChildActive && isCurrent(pathname, item.href)
                            }
                            aria-label={
                              shownCount === undefined
                                ? undefined
                                : tShell("itemWithCountAria", {
                                    count: shownCount,
                                    label: itemLabel,
                                  })
                            }
                            icon={<item.icon className="mq-nav-icon" />}
                            tooltip={itemLabel}
                          >
                            <span className="flex flex-1 items-center justify-between gap-2">
                              <span>{itemLabel}</span>
                              {shownCount === undefined ? null : (
                                <span className="mq-fade-in text-xs text-kumo-subtle tabular-nums">
                                  {shownCount}
                                </span>
                              )}
                            </span>
                            <Sidebar.MenuChevron />
                          </Sidebar.MenuButton>
                        }
                      />
                      <Sidebar.CollapsibleContent>
                        <Sidebar.MenuSub>
                          {item.children.map((child) => {
                            const childLabel = tShell(child.labelKey);

                            const childCount = countBadge(
                              child.counted === undefined
                                ? undefined
                                : counts[child.counted],
                              child.counted === undefined
                                ? undefined
                                : capped[child.counted]
                            );

                            return (
                              <Sidebar.MenuSubButton
                                active={child.match(pathname)}
                                aria-label={
                                  childCount === undefined
                                    ? undefined
                                    : tShell("itemWithCountAria", {
                                        count: childCount,
                                        label: childLabel,
                                      })
                                }
                                href={child.href}
                                key={child.href}
                              >
                                {childCount === undefined ? (
                                  childLabel
                                ) : (
                                  <span className="flex flex-1 items-center justify-between gap-2">
                                    <span>{childLabel}</span>
                                    <span className="mq-fade-in text-xs text-kumo-subtle tabular-nums">
                                      {childCount}
                                    </span>
                                  </span>
                                )}
                              </Sidebar.MenuSubButton>
                            );
                          })}
                        </Sidebar.MenuSub>
                      </Sidebar.CollapsibleContent>
                    </Sidebar.Collapsible>
                  </Sidebar.MenuItem>
                );
              }

              const current = isNavItemCurrent(item, pathname);

              let trailing: React.ReactNode = null;

              if (item.shortcut !== undefined) {
                trailing = (
                  <span
                    aria-hidden="true"
                    className="text-xs text-kumo-subtle max-lg:hidden"
                  >
                    {item.shortcut}
                  </span>
                );
              } else if (shownCount !== undefined) {
                trailing = (
                  <span className="mq-fade-in text-xs text-kumo-subtle tabular-nums">
                    {shownCount}
                  </span>
                );
              }

              const tooltip =
                item.shortcut === undefined
                  ? itemLabel
                  : tShell("itemWithShortcutTooltip", {
                      label: itemLabel,
                      shortcut: item.shortcut,
                    });

              return (
                <Sidebar.MenuButton
                  active={current}
                  aria-keyshortcuts={item.shortcut}
                  aria-label={
                    shownCount === undefined
                      ? undefined
                      : tShell("itemWithCountAria", {
                          count: shownCount,
                          label: itemLabel,
                        })
                  }
                  className={
                    item.framed
                      ? "mb-1 rounded-lg ring-1 ring-(--mq-frame-line) ring-inset"
                      : undefined
                  }
                  href={item.href}
                  icon={<item.icon className="mq-nav-icon" />}
                  key={item.labelKey}
                  tooltip={tooltip}
                >
                  {trailing === null ? (
                    itemLabel
                  ) : (
                    <span className="flex flex-1 items-center justify-between gap-2">
                      <span>{itemLabel}</span>
                      {trailing}
                    </span>
                  )}
                </Sidebar.MenuButton>
              );
            })}
          </Sidebar.Menu>
        </Sidebar.Group>
      ))}
      {!hasOrganization && !collapsed && showEmptyOrganizationHint ? (
        <p className="px-3 pt-2 text-xs leading-relaxed text-pretty text-kumo-subtle">
          {tShell("emptyOrganizationHint")}
        </p>
      ) : null}
    </nav>
  );
};

const HomeLink = ({ className }: { className: string }) => {
  const tShell = useT("shell");

  return (
    <Link
      aria-label={tShell("mailquiltHome")}
      className="inline-flex min-h-6 min-w-6 items-center rounded-md"
      to="/"
    >
      <MailquiltLogo className={className} />
    </Link>
  );
};

const FrameHeader = () => {
  const { isMobile, state } = useSidebar();

  if (isMobile) {
    return (
      <>
        <HomeLink className="h-5 w-auto" />
        <Sidebar.Close className="mq-frame-close ml-auto" />
      </>
    );
  }

  const collapsed = state === "collapsed";

  return (
    <>
      {collapsed ? null : <HomeLink className="h-[22px] w-auto" />}
      <Sidebar.Trigger
        className={collapsed ? "group/expand size-9" : "ml-auto"}
      >
        {collapsed ? (
          <MailquiltMark className="size-6 group-hover/expand:hidden group-focus-visible/expand:hidden" />
        ) : null}
        <SidebarSimpleIcon
          aria-hidden="true"
          className={
            collapsed
              ? "hidden size-5 group-hover/expand:block group-focus-visible/expand:block"
              : "size-5"
          }
        />
      </Sidebar.Trigger>
    </>
  );
};

const FrameBar = ({
  loading,
  mobileSwitcher,
  onOpenCommandPalette,
  organization,
}: {
  loading: boolean;
  mobileSwitcher: React.ReactNode;
  onOpenCommandPalette?: () => void;
  organization: Organization | null;
}) => {
  const { isMobile, openMobile, toggleSidebar } = useSidebar();
  const tShell = useT("shell");
  const menuButton = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(false);

  // WARNING: the closed navigation is inert, so its Close button (or anything else in it) can't keep focus; when focus is lost as it closes, it goes back to the button that opened it, as Escape does.
  useEffect(() => {
    if (openMobile) {
      wasOpen.current = true;

      return;
    }

    if (!wasOpen.current) {
      return;
    }

    wasOpen.current = false;

    const frame = requestAnimationFrame(() => {
      const focus = document.activeElement;

      if (
        focus === null ||
        focus === document.body ||
        focus.closest('[data-sidebar="sidebar"][data-mobile]')
      ) {
        menuButton.current?.focus();
      }
    });

    return () => cancelAnimationFrame(frame);
  }, [openMobile]);

  if (!isMobile) {
    return null;
  }

  let switcherNode: React.ReactNode = null;

  if (mobileSwitcher !== null) {
    switcherNode = mobileSwitcher;
  } else if (organization !== null) {
    switcherNode = (
      <p className="ml-auto flex min-w-0 items-center gap-2 text-sm font-medium text-kumo-strong">
        <OrganizationPatch
          className="size-4.5"
          organizationId={organization.id}
        />
        <span className="truncate">{organization.name}</span>
      </p>
    );
  }

  return (
    <div className="mq-frame-bar" inert={loading}>
      <HomeLink className="h-5 w-auto" />
      {switcherNode}
      {onOpenCommandPalette === undefined ? null : (
        <button
          aria-label={tShell("searchButton")}
          className={
            switcherNode
              ? "mq-frame-icon-button shrink-0"
              : "mq-frame-icon-button ml-auto shrink-0"
          }
          onClick={onOpenCommandPalette}
          type="button"
        >
          <MagnifyingGlassIcon aria-hidden="true" className="size-5" />
        </button>
      )}
      <button
        aria-expanded={openMobile}
        aria-label={tShell("openNavigation")}
        className={
          switcherNode || onOpenCommandPalette !== undefined
            ? "mq-frame-icon-button shrink-0"
            : "mq-frame-icon-button ml-auto shrink-0"
        }
        onClick={toggleSidebar}
        ref={menuButton}
        type="button"
      >
        <ListIcon aria-hidden="true" className="size-5" />
      </button>
    </div>
  );
};

const PageWrap = ({ children }: { children: React.ReactNode }) => {
  const { isMobile, openMobile, setOpenMobile } = useSidebar();
  const router = useRouter();

  // WARNING: with the full-screen navigation there is no backdrop left to tap, so going to any page has to close it, and focus moves to the page (once it's no longer inert), since the link that had it is gone.
  useEffect(
    () =>
      router.subscribe("onResolved", () => {
        const fromNavigation = document.activeElement?.closest(
          '[data-sidebar="sidebar"][data-mobile]'
        );

        setOpenMobile(false);

        if (fromNavigation) {
          requestAnimationFrame(() =>
            document
              .querySelector<HTMLElement>("#main")
              ?.focus({ preventScroll: true })
          );
        }
      }),
    [router, setOpenMobile]
  );

  return (
    <div className="mq-page-wrap" inert={isMobile && openMobile}>
      {children}
    </div>
  );
};

const SkipLink = ({ loading }: { loading: boolean }) => {
  const { isMobile, openMobile } = useSidebar();
  const tShell = useT("shell");

  // WARNING: the skip link sits outside the page it skips to, so it has to go inert with the page while the full-screen navigation covers it, or Tab from the account menu wraps to it and leaves focus nowhere.
  return (
    <a
      className="mq-skip"
      href="#main"
      inert={loading || (isMobile && openMobile)}
    >
      {tShell("skipToContent")}
    </a>
  );
};

/**
 * The page set as one light block into the plain ink frame. The frame holds
 * the logo, the Organization switcher, the navigation and the account; it
 * collapses to icons on desktop. Below 64rem (1024px at 16px) it becomes the
 * bar at the top, and the navigation opens full screen.
 *
 * While the person and their Organizations load, it is drawn without the
 * parts that depend on them, and can't be used yet: nothing in it is a guess
 * that changes, so the app fills in around what is already drawn.
 */
export const Frame = ({
  account = null,
  children,
  footerNav = null,
  loading = false,
  mobileSwitcher = null,
  navigation,
  onOpenCommandPalette,
  organization = null,
  switcher = null,
}: {
  account?: React.ReactNode;
  children: React.ReactNode;
  footerNav?: React.ReactNode;
  loading?: boolean;
  mobileSwitcher?: React.ReactNode;
  navigation: React.ReactNode;
  onOpenCommandPalette?: () => void;
  organization?: Organization | null;
  switcher?: React.ReactNode;
}) => {
  const mobileBreakpoint = useSyncExternalStore(
    subscribeToLgBreakpoint,
    readLgBreakpointPx,
    getServerLgBreakpointPx
  );

  return (
    <Sidebar.Provider
      className="mq-frame-wrapper"
      mobileBreakpoint={mobileBreakpoint}
      variant="inset"
    >
      <SkipLink loading={loading} />
      <Sidebar className="mq-frame" fullScreenOnMobile inert={loading}>
        <Sidebar.Header className="mq-frame-head">
          <FrameHeader />
        </Sidebar.Header>
        <Sidebar.Content>
          <div className="pb-3 empty:hidden">{switcher}</div>
          {navigation}
        </Sidebar.Content>
        <Sidebar.Footer className="mq-frame-foot">
          {footerNav}
          {account}
        </Sidebar.Footer>
      </Sidebar>
      <PageWrap>
        <FrameBar
          loading={loading}
          mobileSwitcher={mobileSwitcher}
          onOpenCommandPalette={onOpenCommandPalette}
          organization={organization}
        />
        <main className="mq-page" id="main" tabIndex={-1}>
          {children}
        </main>
      </PageWrap>
    </Sidebar.Provider>
  );
};

const SwitcherSpace = () => (
  <span aria-hidden="true" className="mq-frame-button invisible">
    <span className="size-6" />
    <span className="flex flex-col text-sm leading-4">
      <span>&nbsp;</span>
      <span className="text-xs">&nbsp;</span>
    </span>
  </span>
);

const noopCommandPalette = () => false;

/**
 * The signed-in frame while the session and the Organizations load: the
 * logo, the navigation and an empty page, with the page's loader. The
 * switcher's place is kept, because nearly everyone has an Organization;
 * someone with none yet sees the navigation move up into it.
 */
export const FrameLoading = () => {
  const tCommon = useT("common");

  return (
    <Frame
      loading
      navigation={
        <Navigation counts={{}} onOpenCommandPalette={noopCommandPalette} />
      }
      onOpenCommandPalette={noopCommandPalette}
      switcher={<SwitcherSpace />}
    >
      <PageAreaLoading label={tCommon("loading")} />
    </Frame>
  );
};
