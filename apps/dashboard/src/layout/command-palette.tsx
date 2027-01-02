/* oxlint-disable jsx-a11y/prefer-tag-over-role, jsx-a11y/click-events-have-key-events -- WARNING: ARIA combobox + listbox command palette requires explicit combobox, listbox, group, and option roles with aria-activedescendant so keyboard focus and Enter/Arrow activation stay on the search input. */
import { Button } from "@cloudflare/kumo";
import { Dialog } from "@cloudflare/kumo/primitives/dialog";
import { Drawer } from "@cloudflare/kumo/primitives/drawer";
import {
  hasRole,
  MAX_CONTACT_SEARCH_LENGTH,
  OrganizationIdSchema,
} from "@repo/domain";
import type {
  CampaignId,
  CampaignSummary,
  Contact,
  ContactId,
  List,
  ListId,
  Organization,
  OrganizationId,
  TemplateId,
  TemplateSummary,
} from "@repo/domain";
import { useQuery } from "@tanstack/react-query";
import { useLocation, useNavigate } from "@tanstack/react-router";
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

import { callApi } from "../api.ts";
import { useLists } from "../audience/audience-api.ts";
import { formatCount } from "../audience/format.ts";
import { QuiltSlot } from "../brand/quilt-block.tsx";
import { CampaignStatusLabel } from "../campaigns/campaign-status.tsx";
import { useT } from "../i18n/i18n-context.tsx";
import type { NamespaceTranslator } from "../i18n/namespaces.ts";
import {
  CreditCardIcon,
  FileArrowUpIcon,
  FlowchartIcon,
  GearSixIcon,
  GlobeHemisphereWestIcon,
  HardDrivesIcon,
  HouseIcon,
  LayoutIcon,
  ListBulletsIcon,
  MagnifyingGlassIcon,
  MegaphoneIcon,
  PaperPlaneTiltIcon,
  PlusIcon,
  TagIcon,
  UsersIcon,
  XIcon,
} from "../icons/icons.tsx";
import { useInstanceStatus } from "../instance/instance-api.ts";
import { OrganizationPatch } from "../organizations/organization-patch.tsx";
import {
  parentRouteForOrganizationSwitch,
  useOrganizations,
} from "../organizations/organizations.tsx";
import {
  DESKTOP,
  isDesktopNow,
  isReachableFocusTarget,
} from "./dialog-helpers.ts";
import { PatchLoader } from "./empty-state.tsx";
import { requestLeaveWithUnsavedChanges } from "./leave-guard-registry.ts";

const SEARCH_DEBOUNCE_MS = 200;
const MAX_RESULTS_PER_GROUP = 5;
const LIVE_SEARCH_STALE_MS = 15_000;
const LISTS_STALE_MS = 30_000;
const SHEET_MOTION = "mq-sheet-motion";
const EMPTY_LISTS: readonly List[] = [];
const EMPTY_OPTIONS: readonly PaletteOption[] = [];

const FALLBACK_ORG_ID = OrganizationIdSchema.make(
  "org_00000000000000000000000000"
);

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

const sanitizeApiSearchQuery = (raw: string) =>
  raw.replaceAll("\0", "").trim().slice(0, MAX_CONTACT_SEARCH_LENGTH);

const Keycap = ({ value }: { readonly value: string }) => (
  <kbd className="inline-flex h-5.5 min-w-5.5 items-center justify-center rounded-md border border-kumo-line bg-kumo-base px-1.5 font-sans text-xs font-medium text-kumo-subtle shadow-2xs">
    {value}
  </kbd>
);

interface PaletteOption {
  readonly id: string;
  readonly icon: React.ReactNode;
  readonly keywords?: string;
  readonly label: string;
  readonly meta?: React.ReactNode;
  readonly onSelect: () => void;
  readonly shortcut?: readonly string[];
  readonly showEnterWhenActive?: boolean;
  readonly status?: React.ReactNode;
}

interface PaletteGroup {
  readonly id: string;
  readonly label: string;
  readonly options: readonly PaletteOption[];
}

const matchesLocalQuery = (
  item: { readonly keywords?: string; readonly label: string },
  normalizedQuery: string
) => {
  if (normalizedQuery === "") {
    return true;
  }

  const haystack = `${item.label} ${item.keywords ?? ""}`.toLowerCase();

  return haystack.includes(normalizedQuery);
};

const useDebouncedValue = (value: string, delayMs: number) => {
  const [debounced, setDebounced] = useState(value);

  if (value === "" && debounced !== "") {
    setDebounced("");
  }

  useEffect(() => {
    if (value === "") {
      return;
    }

    const timer = window.setTimeout(() => {
      setDebounced(value);
    }, delayMs);

    return () => window.clearTimeout(timer);
  }, [delayMs, value]);

  return value === "" ? "" : debounced;
};

const collectFailedResources = (
  runLive: boolean,
  states: {
    readonly campaignsError: boolean;
    readonly contactsError: boolean;
    readonly listsError: boolean;
    readonly templatesError: boolean;
  },
  t: NamespaceTranslator<"homeAuth">
) => {
  if (!runLive) {
    return [];
  }

  const failed: string[] = [];

  if (states.campaignsError) {
    failed.push(t("layoutCommandPaletteResourceCampaigns"));
  }

  if (states.contactsError) {
    failed.push(t("layoutCommandPaletteResourceContacts"));
  }

  if (states.listsError) {
    failed.push(t("layoutCommandPaletteResourceLists"));
  }

  if (states.templatesError) {
    failed.push(t("layoutCommandPaletteResourceTemplates"));
  }

  return failed;
};

interface LiveSearchResults {
  readonly campaigns: readonly CampaignSummary[];
  readonly contacts: readonly Contact[];
  readonly failedResources: readonly string[];
  readonly isLoading: boolean;
  readonly lists: readonly List[];
  readonly templates: readonly TemplateSummary[];
}

const useLiveCommandSearch = ({
  enabled,
  organizationId,
  searchQuery,
  t,
}: {
  readonly enabled: boolean;
  readonly organizationId: OrganizationId | null;
  readonly searchQuery: string;
  readonly t: NamespaceTranslator<"homeAuth">;
}) => {
  const runLive = enabled && organizationId !== null && searchQuery !== "";
  const activeQuery = runLive ? searchQuery : "";

  const campaigns = useQuery({
    enabled: runLive,
    queryFn: ({ signal }) => {
      if (organizationId === null) {
        return Promise.resolve<readonly CampaignSummary[]>([]);
      }

      return callApi(
        (client) =>
          client.campaigns.list({
            params: { organizationId },
            query: { search: activeQuery },
          }),
        signal
      ).then((page) => page.campaigns.slice(0, MAX_RESULTS_PER_GROUP));
    },
    queryKey: ["command-palette", organizationId, "campaigns", activeQuery],
    retry: false,
    staleTime: LIVE_SEARCH_STALE_MS,
  });

  const contacts = useQuery({
    enabled: runLive,
    queryFn: ({ signal }) => {
      if (organizationId === null) {
        return Promise.resolve<readonly Contact[]>([]);
      }

      return callApi(
        (client) =>
          client.contacts.list({
            params: { organizationId },
            query: { search: activeQuery },
          }),
        signal
      ).then((page) => page.contacts.slice(0, MAX_RESULTS_PER_GROUP));
    },
    queryKey: ["command-palette", organizationId, "contacts", activeQuery],
    retry: false,
    staleTime: LIVE_SEARCH_STALE_MS,
  });

  const templates = useQuery({
    enabled: runLive,
    queryFn: ({ signal }) => {
      if (organizationId === null) {
        return Promise.resolve<readonly TemplateSummary[]>([]);
      }

      return callApi(
        (client) =>
          client.templates.list({
            params: { organizationId },
            query: { search: activeQuery },
          }),
        signal
      ).then((page) => page.templates.slice(0, MAX_RESULTS_PER_GROUP));
    },
    queryKey: ["command-palette", organizationId, "templates", activeQuery],
    retry: false,
    staleTime: LIVE_SEARCH_STALE_MS,
  });

  const lists = useLists(organizationId ?? FALLBACK_ORG_ID, {
    enabled: runLive,
    refetchOnWindowFocus: false,
    retryWhenFailed: false,
    staleTime: LISTS_STALE_MS,
  });

  const normalized = activeQuery.toLowerCase();

  const matchedLists = useMemo(() => {
    if (!runLive || lists.data === undefined) {
      return EMPTY_LISTS;
    }

    return lists.data
      .filter((list) => list.name.toLowerCase().includes(normalized))
      .slice(0, MAX_RESULTS_PER_GROUP);
  }, [lists.data, normalized, runLive]);

  const failedResources = collectFailedResources(
    runLive,
    {
      campaignsError: campaigns.isError,
      contactsError: contacts.isError,
      listsError: lists.isError,
      templatesError: templates.isError,
    },
    t
  );

  const isLoading =
    runLive &&
    (campaigns.isPending ||
      contacts.isPending ||
      templates.isPending ||
      lists.isPending);

  return {
    campaigns: runLive ? (campaigns.data ?? []) : [],
    contacts: runLive ? (contacts.data ?? []) : [],
    failedResources,
    isLoading,
    lists: matchedLists,
    templates: runLive ? (templates.data ?? []) : [],
  } satisfies LiveSearchResults;
};

const formatFailedResourcesNote = (
  failed: readonly string[],
  t: NamespaceTranslator<"homeAuth">
) => {
  if (failed.length === 0) {
    return null;
  }

  if (failed.length === 1) {
    return t("layoutCommandPaletteFailedOne", { resource: failed[0] ?? "" });
  }

  const leading = failed.slice(0, -1).join(", ");
  const trailing = failed.at(-1) ?? "";

  return t("layoutCommandPaletteFailedMany", { leading, trailing });
};

const formatLiveAnnouncement = ({
  isSearching,
  optionCount,
  t,
  trimmedQuery,
}: {
  readonly isSearching: boolean;
  readonly optionCount: number;
  readonly t: NamespaceTranslator<"homeAuth">;
  readonly trimmedQuery: string;
}) => {
  if (trimmedQuery === "") {
    return t("layoutCommandPaletteAnnounceAvailable", { count: optionCount });
  }

  if (optionCount === 0 && isSearching) {
    return t("layoutCommandPaletteAnnounceSearching");
  }

  if (optionCount === 0) {
    return t("layoutCommandPaletteAnnounceNoMatches", { query: trimmedQuery });
  }

  return optionCount === 1
    ? t("layoutCommandPaletteAnnounceResultOne", {
        count: optionCount,
        query: trimmedQuery,
      })
    : t("layoutCommandPaletteAnnounceResultMany", {
        count: optionCount,
        query: trimmedQuery,
      });
};

interface PaletteNavigationCallbacks {
  readonly openCampaign: (campaignId: CampaignId) => void;
  readonly openContact: (contactId: ContactId) => void;
  readonly openList: (listId: ListId) => void;
  readonly openNewAutomation: () => void;
  readonly openRoute: (
    to:
      | "/"
      | "/automations"
      | "/billing"
      | "/campaigns"
      | "/campaigns/new"
      | "/contacts"
      | "/contacts/import"
      | "/domains"
      | "/lists"
      | "/providers"
      | "/segments"
      | "/settings"
      | "/templates"
      | "/templates/new"
      | "/transactional"
  ) => void;
  readonly openTemplate: (templateId: TemplateId) => void;
  readonly switchOrganization: (organizationId: string) => void;
}

const buildLiveSearchGroups = (
  liveSearch: LiveSearchResults,
  callbacks: PaletteNavigationCallbacks,
  tShell: NamespaceTranslator<"shell">,
  t: NamespaceTranslator<"homeAuth">
) => {
  const groups: PaletteGroup[] = [];

  if (liveSearch.campaigns.length > 0) {
    groups.push({
      id: "campaigns",
      label: tShell("navCampaigns"),
      options: liveSearch.campaigns.map((campaign) => ({
        icon: <MegaphoneIcon className="size-4" />,
        id: `campaign:${campaign.id}`,
        label: campaign.subject,
        onSelect: () => callbacks.openCampaign(campaign.id),
        showEnterWhenActive: true,
        status: <CampaignStatusLabel status={campaign.status} />,
      })),
    });
  }

  if (liveSearch.contacts.length > 0) {
    groups.push({
      id: "contacts",
      label: tShell("navContacts"),
      options: liveSearch.contacts.map((contact) => ({
        icon: <UsersIcon className="size-4" />,
        id: `contact:${contact.id}`,
        label: contact.email,
        meta: contact.subscriptions.find((sub) => sub.status === "subscribed")
          ?.listName,
        onSelect: () => callbacks.openContact(contact.id),
        showEnterWhenActive: true,
      })),
    });
  }

  if (liveSearch.lists.length > 0) {
    groups.push({
      id: "lists",
      label: tShell("navLists"),
      options: liveSearch.lists.map((list) => ({
        icon: <ListBulletsIcon className="size-4" />,
        id: `list:${list.id}`,
        label: list.name,
        meta: t("layoutCommandPaletteListSubscribed", {
          count: formatCount(list.subscriptions.subscribed),
        }),
        onSelect: () => callbacks.openList(list.id),
        showEnterWhenActive: true,
      })),
    });
  }

  if (liveSearch.templates.length > 0) {
    groups.push({
      id: "templates",
      label: tShell("navTemplates"),
      options: liveSearch.templates.map((template) => ({
        icon: <LayoutIcon className="size-4" />,
        id: `template:${template.id}`,
        label: template.name,
        meta:
          template.subject !== null && template.subject !== template.name
            ? template.subject
            : undefined,
        onSelect: () => callbacks.openTemplate(template.id),
        showEnterWhenActive: true,
      })),
    });
  }

  return groups;
};

const buildQuickActionOptions = (
  canCreate: boolean,
  callbacks: PaletteNavigationCallbacks,
  tShell: NamespaceTranslator<"shell">,
  t: NamespaceTranslator<"homeAuth">
) => {
  if (!canCreate) {
    return EMPTY_OPTIONS;
  }

  return [
    {
      icon: <PlusIcon className="size-4" />,
      id: "action:new-campaign",
      keywords: "new campaign create draft email compose send",
      label: tShell("navNewCampaign"),
      onSelect: () => callbacks.openRoute("/campaigns/new"),
      shortcut: ["C"],
    },
    {
      icon: <LayoutIcon className="size-4" />,
      id: "action:new-template",
      keywords: "new template create design email layout",
      label: t("layoutCommandPaletteNewTemplate"),
      onSelect: () => callbacks.openRoute("/templates/new"),
    },
    {
      icon: <FlowchartIcon className="size-4" />,
      id: "action:new-automation",
      keywords: "new automation create workflow sequence drip trigger",
      label: t("layoutCommandPaletteNewAutomation"),
      onSelect: callbacks.openNewAutomation,
    },
    {
      icon: <FileArrowUpIcon className="size-4" />,
      id: "action:import-contacts",
      keywords: "import contacts csv upload subscribers audience",
      label: t("layoutCommandPaletteImportContacts"),
      onSelect: () => callbacks.openRoute("/contacts/import"),
    },
  ] satisfies readonly PaletteOption[];
};

const buildNavigationOptions = ({
  callbacks,
  hasOrganization,
  isHosted,
  tCommon,
  tShell,
}: {
  readonly callbacks: PaletteNavigationCallbacks;
  readonly hasOrganization: boolean;
  readonly isHosted: boolean;
  readonly tCommon: NamespaceTranslator<"common">;
  readonly tShell: NamespaceTranslator<"shell">;
}) => {
  const items: PaletteOption[] = [
    {
      icon: <HouseIcon className="size-4" />,
      id: "nav:home",
      keywords: "home dashboard overview start",
      label: tShell("navHome"),
      onSelect: () => callbacks.openRoute("/"),
      shortcut: ["G", "H"],
    },
  ];

  if (!hasOrganization) {
    return items;
  }

  items.push(
    {
      icon: <MegaphoneIcon className="size-4" />,
      id: "nav:campaigns",
      keywords: "campaigns broadcasts newsletters",
      label: tShell("navCampaigns"),
      onSelect: () => callbacks.openRoute("/campaigns"),
      shortcut: ["G", "C"],
    },
    {
      icon: <FlowchartIcon className="size-4" />,
      id: "nav:automations",
      keywords: "automations workflows sequences drips",
      label: tShell("navAutomations"),
      onSelect: () => callbacks.openRoute("/automations"),
      shortcut: ["G", "A"],
    },
    {
      icon: <PaperPlaneTiltIcon className="size-4" />,
      id: "nav:transactional",
      keywords: "transactional api emails messages logs",
      label: tShell("navTransactional"),
      onSelect: () => callbacks.openRoute("/transactional"),
    },
    {
      icon: <UsersIcon className="size-4" />,
      id: "nav:contacts",
      keywords: "contacts subscribers audience people",
      label: tShell("navContacts"),
      onSelect: () => callbacks.openRoute("/contacts"),
      shortcut: ["G", "O"],
    },
    {
      icon: <ListBulletsIcon className="size-4" />,
      id: "nav:lists",
      keywords: "lists audience subscriptions",
      label: tShell("navLists"),
      onSelect: () => callbacks.openRoute("/lists"),
      shortcut: ["G", "L"],
    },
    {
      icon: <TagIcon className="size-4" />,
      id: "nav:segments",
      keywords: "segments filters audience rules",
      label: tShell("navSegments"),
      onSelect: () => callbacks.openRoute("/segments"),
    },
    {
      icon: <LayoutIcon className="size-4" />,
      id: "nav:templates",
      keywords: "templates layouts designs",
      label: tShell("navTemplates"),
      onSelect: () => callbacks.openRoute("/templates"),
      shortcut: ["G", "T"],
    },
    {
      icon: <HardDrivesIcon className="size-4" />,
      id: "nav:providers",
      keywords: "providers smtp ses mailgun postmark sendgrid lettermint",
      label: tShell("navProviders"),
      onSelect: () => callbacks.openRoute("/providers"),
    },
    {
      icon: <GlobeHemisphereWestIcon className="size-4" />,
      id: "nav:domains",
      keywords: "domains dns dkim dmarc sending",
      label: tShell("navDomains"),
      onSelect: () => callbacks.openRoute("/domains"),
    }
  );

  if (isHosted) {
    items.push({
      icon: <CreditCardIcon className="size-4" />,
      id: "nav:billing",
      keywords: "billing plan subscription usage invoices",
      label: tCommon("billing"),
      onSelect: () => callbacks.openRoute("/billing"),
    });
  }

  items.push({
    icon: <GearSixIcon className="size-4" />,
    id: "nav:settings",
    keywords: "settings organization preferences members api keys webhooks",
    label: tCommon("settings"),
    onSelect: () => callbacks.openRoute("/settings"),
    shortcut: ["G", "S"],
  });

  return items;
};

const buildPaletteGroups = ({
  active,
  callbacks,
  canCreate,
  isHosted,
  liveSearch,
  normalizedQuery,
  organizations,
  t,
  tCommon,
  tShell,
  trimmedQuery,
}: {
  readonly active: Organization | null;
  readonly callbacks: PaletteNavigationCallbacks;
  readonly canCreate: boolean;
  readonly isHosted: boolean;
  readonly liveSearch: LiveSearchResults;
  readonly normalizedQuery: string;
  readonly organizations: readonly Organization[];
  readonly t: NamespaceTranslator<"homeAuth">;
  readonly tCommon: NamespaceTranslator<"common">;
  readonly tShell: NamespaceTranslator<"shell">;
  readonly trimmedQuery: string;
}) => {
  const result: PaletteGroup[] = [];

  if (trimmedQuery !== "" && active !== null) {
    result.push(...buildLiveSearchGroups(liveSearch, callbacks, tShell, t));
  }

  const matchedActions = buildQuickActionOptions(
    canCreate,
    callbacks,
    tShell,
    t
  ).filter((item) => matchesLocalQuery(item, normalizedQuery));

  if (matchedActions.length > 0) {
    result.push({
      id: "quick-actions",
      label: t("layoutCommandPaletteGroupQuickActions"),
      options: matchedActions,
    });
  }

  const matchedNavigation = buildNavigationOptions({
    callbacks,
    hasOrganization: active !== null,
    isHosted,
    tCommon,
    tShell,
  }).filter((item) => matchesLocalQuery(item, normalizedQuery));

  if (matchedNavigation.length > 0) {
    result.push({
      id: "navigate",
      label: t("layoutCommandPaletteGroupNavigate"),
      options: matchedNavigation,
    });
  }

  if (organizations.length > 1) {
    const orgOptions: PaletteOption[] = organizations
      .filter((organization) =>
        matchesLocalQuery(
          {
            keywords: "switch organization workspace",
            label: organization.name,
          },
          normalizedQuery
        )
      )
      .map((organization) => {
        const isCurrent = active !== null && organization.id === active.id;

        return {
          icon: (
            <OrganizationPatch
              className="size-4"
              organizationId={organization.id}
            />
          ),
          id: `org:${organization.id}`,
          label: organization.name,
          meta: isCurrent ? t("layoutCommandPaletteCurrent") : undefined,
          onSelect: () => callbacks.switchOrganization(organization.id),
          showEnterWhenActive: !isCurrent,
        };
      });

    if (orgOptions.length > 0) {
      result.push({
        id: "organizations",
        label: t("layoutCommandPaletteGroupSwitchOrg"),
        options: orgOptions,
      });
    }
  }

  return result;
};

const CommandPaletteOptionRow = ({
  domId,
  isActive,
  onHover,
  option,
}: {
  readonly domId: string;
  readonly isActive: boolean;
  readonly onHover: () => void;
  readonly option: PaletteOption;
}) => {
  const handleSelect = () => {
    option.onSelect();
  };

  return (
    <div
      aria-selected={isActive}
      className={`mx-2 flex min-h-10 cursor-pointer items-center justify-between gap-3 rounded-lg px-2.5 py-2 text-sm select-none ${
        isActive
          ? "bg-kumo-tint font-medium text-kumo-strong ring-1 ring-kumo-line ring-inset"
          : "text-kumo-default hover:bg-kumo-fill-hover"
      }`}
      id={domId}
      onClick={handleSelect}
      onMouseDown={(event) => {
        event.preventDefault();
      }}
      onMouseMove={onHover}
      role="option"
      tabIndex={-1}
    >
      <span className="flex min-w-0 flex-1 items-center gap-2.5">
        <span
          aria-hidden="true"
          className="flex size-4 shrink-0 items-center justify-center text-kumo-subtle"
        >
          {option.icon}
        </span>
        <span className="truncate">{option.label}</span>
      </span>
      <span className="flex shrink-0 items-center gap-2">
        {option.meta === undefined ? null : (
          <span className="max-w-44 truncate text-xs text-kumo-subtle max-sm:hidden">
            {option.meta}
          </span>
        )}
        {option.status}
        {option.shortcut !== undefined && option.shortcut.length > 0 ? (
          <span
            aria-hidden="true"
            className="flex items-center gap-1 max-sm:hidden"
          >
            {option.shortcut.map((key) => (
              <Keycap key={`${option.id}-${key}`} value={key} />
            ))}
          </span>
        ) : null}
        {isActive && option.showEnterWhenActive === true ? (
          <span aria-hidden="true" className="max-sm:hidden">
            <Keycap value="↵" />
          </span>
        ) : null}
      </span>
    </div>
  );
};

interface PaletteContentProps {
  readonly active: Organization | null;
  readonly inputRef: React.RefObject<HTMLInputElement | null>;
  readonly liveSearchEnabled: boolean;
  readonly onClose: () => void;
  readonly onCloseForSelection: () => void;
  readonly onOpenShortcuts: () => void;
  readonly open: boolean;
}

const CommandPaletteFooter = ({
  onOpenShortcuts,
}: {
  readonly onOpenShortcuts: () => void;
}) => {
  const t = useT("homeAuth");

  return (
    <div className="flex shrink-0 items-center justify-between gap-4 border-t border-kumo-hairline bg-kumo-elevated px-4 py-2.5 text-xs text-kumo-subtle max-sm:hidden">
      <div className="flex items-center gap-4">
        <span className="inline-flex items-center gap-1.5">
          <Keycap value="↑" />
          <Keycap value="↓" />
          <span>{t("layoutCommandPaletteFooterNavigate")}</span>
        </span>
        <span className="inline-flex items-center gap-1.5">
          <Keycap value="↵" />
          <span>{t("layoutCommandPaletteFooterOpen")}</span>
        </span>
      </div>
      <button
        className="inline-flex cursor-pointer items-center gap-1.5 rounded-md text-xs text-kumo-subtle hover:text-kumo-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-kumo-focus"
        onClick={onOpenShortcuts}
        type="button"
      >
        <Keycap value="?" />
        <span>{t("layoutCommandPaletteFooterShortcuts")}</span>
      </button>
    </div>
  );
};

const handleOptionNavigationKey = ({
  activeOption,
  event,
  optionCount,
  setActiveIndex,
}: {
  readonly activeOption: PaletteOption | undefined;
  readonly event: React.KeyboardEvent<HTMLInputElement>;
  readonly optionCount: number;
  readonly setActiveIndex: React.Dispatch<React.SetStateAction<number>>;
}) => {
  if (optionCount === 0) {
    return;
  }

  if (event.key === "ArrowDown") {
    event.preventDefault();
    setActiveIndex((current) => (current + 1) % optionCount);
  } else if (event.key === "ArrowUp") {
    event.preventDefault();
    setActiveIndex((current) => (current - 1 + optionCount) % optionCount);
  } else if (event.key === "Home") {
    event.preventDefault();
    setActiveIndex(0);
  } else if (event.key === "End") {
    event.preventDefault();
    setActiveIndex(optionCount - 1);
  } else if (event.key === "Enter" && activeOption !== undefined) {
    event.preventDefault();
    activeOption.onSelect();
  }
};

const CommandPaletteResultsBody = ({
  clampedActiveIndex,
  errorNote,
  groupPrefixId,
  groups,
  hasMountedListbox,
  isLiveSearching,
  listboxId,
  listboxRef,
  onClearSearch,
  onHoverIndex,
  optionIndexById,
  optionPrefixId,
  showCenteredLoading,
  showNoMatches,
  trimmedQuery,
}: {
  readonly clampedActiveIndex: number;
  readonly errorNote: string | null;
  readonly groupPrefixId: string;
  readonly groups: readonly PaletteGroup[];
  readonly hasMountedListbox: boolean;
  readonly isLiveSearching: boolean;
  readonly listboxId: string;
  readonly listboxRef: React.RefObject<HTMLDivElement | null>;
  readonly onClearSearch: () => void;
  readonly onHoverIndex: (index: number) => void;
  readonly optionIndexById: ReadonlyMap<string, number>;
  readonly optionPrefixId: string;
  readonly showCenteredLoading: boolean;
  readonly showNoMatches: boolean;
  readonly trimmedQuery: string;
}) => {
  const t = useT("homeAuth");

  if (showCenteredLoading) {
    return (
      <div className="flex min-h-52 flex-1 flex-col items-center justify-center gap-3.5 px-6 py-10 text-center">
        <PatchLoader immediate />
        <p className="text-sm text-kumo-subtle">
          {t("layoutCommandPaletteSearching")}
        </p>
      </div>
    );
  }

  if (showNoMatches) {
    return (
      <div className="flex min-h-56 flex-1 flex-col items-center justify-center gap-3 px-6 py-10 text-center">
        <QuiltSlot className="size-9" />
        <div className="space-y-1">
          <p className="text-sm font-semibold text-kumo-strong">
            {t("layoutCommandPaletteNoMatchesTitle", { query: trimmedQuery })}
          </p>
          <p className="max-w-80 text-xs leading-relaxed text-kumo-subtle">
            {t("layoutCommandPaletteNoMatchesHint")}
          </p>
        </div>
        <Button
          className="mt-1 max-sm:h-11 max-sm:text-base pointer-coarse:h-11"
          onClick={onClearSearch}
          size="sm"
          type="button"
          variant="secondary"
        >
          {t("layoutCommandPaletteClearSearch")}
        </Button>
        {errorNote === null ? null : (
          <p className="text-xs text-kumo-subtle" role="status">
            {errorNote}
          </p>
        )}
      </div>
    );
  }

  if (!hasMountedListbox) {
    return null;
  }

  return (
    <>
      <div
        aria-label={t("layoutCommandPaletteResultsAria")}
        className="min-h-0 flex-1 divide-y divide-kumo-hairline overflow-y-auto overscroll-contain pb-2"
        id={listboxId}
        ref={listboxRef}
        role="listbox"
      >
        {groups.map((group) => {
          const labelId = `${groupPrefixId}-${group.id}`;

          return (
            <div
              aria-labelledby={labelId}
              className="py-2"
              key={group.id}
              role="group"
            >
              <div
                className="px-4 pt-1 pb-1.5 text-xs font-medium text-kumo-subtle"
                id={labelId}
                role="presentation"
              >
                {group.label}
              </div>
              {group.options.map((option) => {
                const flatIndex = optionIndexById.get(option.id) ?? -1;
                const domId = `${optionPrefixId}-${flatIndex}`;

                return (
                  <CommandPaletteOptionRow
                    domId={domId}
                    isActive={flatIndex === clampedActiveIndex}
                    key={option.id}
                    onHover={() => onHoverIndex(flatIndex)}
                    option={option}
                  />
                );
              })}
            </div>
          );
        })}
      </div>

      {isLiveSearching || errorNote !== null ? (
        <div className="flex shrink-0 items-center justify-between gap-3 border-t border-kumo-hairline px-4 py-2 text-xs text-kumo-subtle">
          {isLiveSearching ? (
            <span className="inline-flex items-center gap-2">
              <PatchLoader size="sm" />
              <span>{t("layoutCommandPaletteSearching")}</span>
            </span>
          ) : (
            <span />
          )}
          {errorNote === null ? null : <span role="status">{errorNote}</span>}
        </div>
      ) : null}
    </>
  );
};

const CommandPaletteBody = ({
  active,
  inputRef,
  liveSearchEnabled,
  onClose,
  onCloseForSelection,
  onOpenShortcuts,
  open,
}: PaletteContentProps) => {
  const tCommon = useT("common");
  const tShell = useT("shell");
  const t = useT("homeAuth");
  const { organizations, switchTo } = useOrganizations();
  const instanceStatus = useInstanceStatus();
  const isHosted = instanceStatus.data?.hosted === true;
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const listboxId = useId();
  const groupPrefixId = useId();
  const optionPrefixId = useId();
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const listboxRef = useRef<HTMLDivElement>(null);

  const trimmedQuery = sanitizeApiSearchQuery(query);
  const debouncedQuery = useDebouncedValue(trimmedQuery, SEARCH_DEBOUNCE_MS);
  const normalizedQuery = trimmedQuery.toLowerCase();
  const isDebouncing = trimmedQuery !== "" && debouncedQuery !== trimmedQuery;

  const liveSearch = useLiveCommandSearch({
    enabled: open && liveSearchEnabled,
    organizationId: active?.id ?? null,
    searchQuery: debouncedQuery,
    t,
  });

  const isLiveSearching =
    liveSearchEnabled &&
    trimmedQuery !== "" &&
    active !== null &&
    (isDebouncing || liveSearch.isLoading);

  const runNavigation = useCallback(
    (targetPathname: string, action: () => void) => {
      if (pathname === targetPathname) {
        onClose();

        return;
      }

      onCloseForSelection();
      requestLeaveWithUnsavedChanges(action);
    },
    [onClose, onCloseForSelection, pathname]
  );

  const callbacks = useMemo<PaletteNavigationCallbacks>(
    () => ({
      openCampaign: (campaignId) =>
        runNavigation(`/campaigns/${campaignId}`, () => {
          void navigate({
            params: { campaignId },
            to: "/campaigns/$campaignId",
          });
        }),
      openContact: (contactId) =>
        runNavigation(`/contacts/${contactId}`, () => {
          void navigate({
            params: { contactId },
            to: "/contacts/$contactId",
          });
        }),
      openList: (listId) =>
        runNavigation(`/lists/${listId}`, () => {
          void navigate({ params: { listId }, to: "/lists/$listId" });
        }),
      openNewAutomation: () => {
        onCloseForSelection();

        if (pathname === "/automations") {
          void navigate({ search: { new: "1" }, to: "/automations" });

          return;
        }

        requestLeaveWithUnsavedChanges(() => {
          void navigate({ search: { new: "1" }, to: "/automations" });
        });
      },
      openRoute: (to) =>
        runNavigation(to, () => {
          void navigate({ to });
        }),
      openTemplate: (templateId) =>
        runNavigation(`/templates/${templateId}`, () => {
          void navigate({
            params: { templateId },
            to: "/templates/$templateId",
          });
        }),
      switchOrganization: (organizationId) => {
        if (active !== null && organizationId === active.id) {
          onClose();

          return;
        }

        onCloseForSelection();

        const redirectTarget = parentRouteForOrganizationSwitch(pathname);

        requestLeaveWithUnsavedChanges(() => {
          switchTo(organizationId);

          if (redirectTarget !== null) {
            void navigate(redirectTarget);
          }
        });
      },
    }),
    [
      active,
      navigate,
      onClose,
      onCloseForSelection,
      pathname,
      runNavigation,
      switchTo,
    ]
  );

  const canCreate = active !== null && hasRole(active.role, "member");

  const groups = useMemo(
    () =>
      buildPaletteGroups({
        active,
        callbacks,
        canCreate,
        isHosted,
        liveSearch,
        normalizedQuery,
        organizations,
        t,
        tCommon,
        tShell,
        trimmedQuery,
      }),
    [
      active,
      callbacks,
      canCreate,
      isHosted,
      liveSearch,
      normalizedQuery,
      organizations,
      t,
      tCommon,
      tShell,
      trimmedQuery,
    ]
  );

  const flatOptions = useMemo(() => {
    const items: {
      readonly domId: string;
      readonly option: PaletteOption;
    }[] = [];

    for (const group of groups) {
      for (const option of group.options) {
        items.push({
          domId: `${optionPrefixId}-${items.length}`,
          option,
        });
      }
    }

    return items;
  }, [groups, optionPrefixId]);

  const optionIndexById = useMemo(() => {
    const map = new Map<string, number>();

    for (const [index, entry] of flatOptions.entries()) {
      map.set(entry.option.id, index);
    }

    return map;
  }, [flatOptions]);

  const clampedActiveIndex =
    flatOptions.length === 0
      ? -1
      : Math.min(Math.max(activeIndex, 0), flatOptions.length - 1);

  const activeEntry =
    clampedActiveIndex >= 0 ? flatOptions[clampedActiveIndex] : undefined;

  const hasMountedListbox = flatOptions.length > 0;
  const showCenteredLoading = !hasMountedListbox && isLiveSearching;

  const showNoMatches =
    !hasMountedListbox && !isLiveSearching && trimmedQuery !== "";

  useEffect(() => {
    if (activeEntry === undefined || listboxRef.current === null) {
      return;
    }

    const activeElement = listboxRef.current.querySelector<HTMLElement>(
      `#${CSS.escape(activeEntry.domId)}`
    );

    activeElement?.scrollIntoView?.({ block: "nearest" });
  }, [activeEntry]);

  const handleInputKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing || event.key === "Process") {
      return;
    }

    if (event.key === "Escape") {
      event.preventDefault();
      onClose();

      return;
    }

    handleOptionNavigationKey({
      activeOption: activeEntry?.option,
      event,
      optionCount: flatOptions.length,
      setActiveIndex,
    });
  };

  const handleClearSearch = () => {
    setQuery("");
    setActiveIndex(0);
    inputRef.current?.focus();
  };

  const handleHoverIndex = (index: number) => {
    if (index >= 0 && index !== clampedActiveIndex) {
      setActiveIndex(index);
    }
  };

  const errorNote = formatFailedResourcesNote(liveSearch.failedResources, t);

  const announcement = formatLiveAnnouncement({
    isSearching: isLiveSearching,
    optionCount: flatOptions.length,
    t,
    trimmedQuery,
  });

  return (
    <>
      <div className="flex shrink-0 items-center gap-2.5 border-b border-kumo-hairline px-4 py-3">
        <MagnifyingGlassIcon
          aria-hidden="true"
          className="size-4.5 shrink-0 text-kumo-subtle"
        />
        <input
          aria-activedescendant={
            hasMountedListbox ? activeEntry?.domId : undefined
          }
          aria-autocomplete="list"
          aria-controls={hasMountedListbox ? listboxId : undefined}
          aria-expanded={hasMountedListbox}
          aria-label={t("layoutCommandPaletteInputAria")}
          autoComplete="off"
          className="mq-command-input min-w-0 flex-1 border-0 bg-transparent text-base text-kumo-strong outline-none placeholder:text-kumo-placeholder max-sm:text-lg pointer-coarse:text-lg"
          onChange={(event) => {
            setQuery(event.target.value);
            setActiveIndex(0);
          }}
          onKeyDown={handleInputKeyDown}
          placeholder={t("layoutCommandPaletteInputPlaceholder")}
          ref={inputRef}
          role="combobox"
          spellCheck={false}
          type="text"
          value={query}
        />
        <button
          aria-label={t("layoutCommandPaletteCloseDesktopAria")}
          className="mq-press inline-flex h-6.5 shrink-0 cursor-pointer items-center justify-center rounded-md border border-kumo-line bg-kumo-base px-2 text-xs font-medium text-kumo-subtle hover:bg-kumo-tint hover:text-kumo-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-kumo-focus max-sm:hidden"
          onClick={onClose}
          type="button"
        >
          Esc
        </button>
        <button
          aria-label={t("layoutCommandPaletteCloseMobileAria")}
          className="mq-press flex size-10 shrink-0 cursor-pointer items-center justify-center rounded-lg border border-kumo-line text-kumo-subtle hover:bg-kumo-tint hover:text-kumo-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-kumo-focus sm:hidden"
          onClick={onClose}
          type="button"
        >
          <XIcon aria-hidden="true" className="size-4.5" />
        </button>
      </div>

      <div aria-live="polite" className="sr-only">
        {announcement}
      </div>

      <CommandPaletteResultsBody
        clampedActiveIndex={clampedActiveIndex}
        errorNote={errorNote}
        groupPrefixId={groupPrefixId}
        groups={groups}
        hasMountedListbox={hasMountedListbox}
        isLiveSearching={isLiveSearching}
        listboxId={listboxId}
        listboxRef={listboxRef}
        onClearSearch={handleClearSearch}
        onHoverIndex={handleHoverIndex}
        optionIndexById={optionIndexById}
        optionPrefixId={optionPrefixId}
        showCenteredLoading={showCenteredLoading}
        showNoMatches={showNoMatches}
        trimmedQuery={trimmedQuery}
      />

      <CommandPaletteFooter onOpenShortcuts={onOpenShortcuts} />
    </>
  );
};

interface CommandPaletteProps {
  readonly active: Organization | null;
  readonly finalFocus: React.RefObject<HTMLElement | null>;
  readonly liveSearchEnabled?: boolean;
  readonly onExited?: () => void;
  readonly onOpenChange: (open: boolean) => void;
  readonly onOpenShortcuts: () => void;
  readonly open: boolean;
  readonly skipRestoreFocusRef?: React.RefObject<boolean>;
}

/**
 * Global Command Palette (`Cmd/Ctrl+K`) for navigating Mailquilt, running quick
 * actions, switching Organizations, and live-searching Campaigns, Contacts,
 * Lists, and Templates in the active Organization. Renders as a centered dialog
 * on desktop (`>=40rem`) and a flat edge-to-edge bottom sheet on phones.
 */
const CommandPalette = ({
  active,
  finalFocus,
  liveSearchEnabled = true,
  onExited,
  onOpenChange,
  onOpenShortcuts,
  open,
  skipRestoreFocusRef,
}: CommandPaletteProps) => {
  const t = useT("homeAuth");

  const isDesktopWidth = useSyncExternalStore(
    subscribeToDesktop,
    isDesktopNow,
    isFalseWhilePrerendering
  );

  const [openedOnDesktop, setOpenedOnDesktop] = useState<boolean | null>(null);

  if (open && openedOnDesktop === null) {
    setOpenedOnDesktop(isDesktopWidth);
  }

  const isDesktop = openedOnDesktop ?? isDesktopWidth;
  const inputRef = useRef<HTMLInputElement>(null);
  const closedBySelectionRef = useRef(false);

  const handleClose = useCallback(() => {
    closedBySelectionRef.current = false;
    onOpenChange(false);
  }, [onOpenChange]);

  const handleCloseForSelection = useCallback(() => {
    closedBySelectionRef.current = true;
    onOpenChange(false);
  }, [onOpenChange]);

  const resolvePostSelectionFocus = () => {
    const current = document.activeElement;

    if (
      current !== null &&
      current !== document.body &&
      current !== document.documentElement &&
      current !== inputRef.current
    ) {
      return null;
    }

    return document.querySelector<HTMLElement>("#main");
  };

  const finishClosing = () => {
    closedBySelectionRef.current = false;
    setOpenedOnDesktop(null);
    onExited?.();
  };

  if (isDesktop) {
    return (
      <Dialog.Root
        onOpenChange={onOpenChange}
        onOpenChangeComplete={(isOpen) => {
          if (!isOpen) {
            if (skipRestoreFocusRef?.current !== true) {
              const nextTarget = closedBySelectionRef.current
                ? resolvePostSelectionFocus()
                : resolveFinalFocus(finalFocus.current);

              nextTarget?.focus({ preventScroll: true });
            }

            finishClosing();
          }
        }}
        open={open}
      >
        <Dialog.Portal>
          <Dialog.Backdrop className="fixed inset-0 z-60 bg-(--mq-scrim) transition-opacity duration-150 data-[ending-style]:opacity-0 data-[starting-style]:opacity-0" />
          <div className="fixed inset-0 z-61 flex items-start justify-center px-4 pt-24 pb-6">
            <Dialog.Popup
              className="flex max-h-[min(72vh,560px)] w-full max-w-[580px] flex-col overflow-hidden rounded-xl border border-kumo-line bg-kumo-base shadow-sheet transition duration-150 outline-none data-[ending-style]:scale-[0.98] data-[ending-style]:opacity-0 data-[starting-style]:scale-[0.98] data-[starting-style]:opacity-0"
              initialFocus={inputRef}
            >
              <Dialog.Title className="sr-only">
                {t("layoutCommandPaletteTitle")}
              </Dialog.Title>
              <Dialog.Description className="sr-only">
                {t("layoutCommandPaletteDescription")}
              </Dialog.Description>
              <CommandPaletteBody
                active={active}
                inputRef={inputRef}
                liveSearchEnabled={liveSearchEnabled}
                onClose={handleClose}
                onCloseForSelection={handleCloseForSelection}
                onOpenShortcuts={onOpenShortcuts}
                open={open}
              />
            </Dialog.Popup>
          </div>
        </Dialog.Portal>
      </Dialog.Root>
    );
  }

  return (
    <Drawer.Root
      onOpenChange={onOpenChange}
      onOpenChangeComplete={(isOpen) => {
        if (!isOpen) {
          finishClosing();
        }
      }}
      open={open}
    >
      <Drawer.Portal>
        <Drawer.Backdrop
          className={`fixed inset-0 z-60 bg-(--mq-scrim) transition-opacity data-[ending-style]:opacity-0 data-[starting-style]:opacity-0 ${SHEET_MOTION}`}
        />
        <Drawer.Viewport className="fixed inset-0 z-61 flex items-end">
          <Drawer.Popup
            className={`mq-sheet-popup flex max-h-[86dvh] w-full [transform:translate3d(0,var(--drawer-swipe-movement-y,0px),0)] flex-col overflow-hidden rounded-t-2xl bg-kumo-base shadow-sheet outline-none data-[ending-style]:[transform:translate3d(0,100%,0)] data-[starting-style]:[transform:translate3d(0,100%,0)] ${SHEET_MOTION}`}
            finalFocus={() => {
              if (skipRestoreFocusRef?.current === true) {
                return false;
              }

              if (closedBySelectionRef.current) {
                return resolvePostSelectionFocus() ?? false;
              }

              return resolveFinalFocus(finalFocus.current);
            }}
            initialFocus={inputRef}
          >
            <span
              aria-hidden="true"
              className="mx-auto mt-2.5 block h-1 w-9 shrink-0 rounded-full bg-kumo-line"
            />
            <Drawer.Title className="sr-only">
              {t("layoutCommandPaletteTitle")}
            </Drawer.Title>
            <Drawer.Description className="sr-only">
              {t("layoutCommandPaletteDescription")}
            </Drawer.Description>
            <CommandPaletteBody
              active={active}
              inputRef={inputRef}
              liveSearchEnabled={liveSearchEnabled}
              onClose={handleClose}
              onCloseForSelection={handleCloseForSelection}
              onOpenShortcuts={onOpenShortcuts}
              open={open}
            />
          </Drawer.Popup>
        </Drawer.Viewport>
      </Drawer.Portal>
    </Drawer.Root>
  );
};

export default CommandPalette;
