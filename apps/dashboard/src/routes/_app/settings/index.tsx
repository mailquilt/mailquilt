import { SecurityEventIdSchema } from "@repo/domain";
import { createFileRoute, deepEqual, redirect } from "@tanstack/react-router";
import { flow, Schema } from "effect";

import { NeedsOrganization } from "../../../audience/needs-organization.tsx";
import { useInstanceStatus } from "../../../instance/instance-api.ts";
import { OrganizationSettingsPage } from "../../../organizations/organization-settings-page.tsx";
import type { OrganizationSettingsTab } from "../../../organizations/organization-settings-page.tsx";
import { useOrganizations } from "../../../organizations/organizations.tsx";
import { useOrganizationScopedSearch } from "../../../organizations/use-organization-scoped-search.ts";
import { droppedIfInvalid, oneCursor } from "../../../search-in-url.ts";

const SettingsTabSchema = Schema.Literals([
  "general",
  "members",
  "api-keys",
  "incoming-webhooks",
  "address-checks",
  "security",
]);

const SettingsSearch = Schema.Struct({
  after: Schema.optionalKey(droppedIfInvalid(SecurityEventIdSchema)),
  before: Schema.optionalKey(droppedIfInvalid(SecurityEventIdSchema)),
  tab: Schema.optionalKey(droppedIfInvalid(SettingsTabSchema)),
});

type SettingsSearchValue = typeof SettingsSearch.Type;

const decodeSettingsSearch = Schema.decodeUnknownSync(SettingsSearch);

const normalizeSettingsSearch = (decoded: SettingsSearchValue) => {
  if (decoded.tab !== "security") {
    return (
      decoded.tab === undefined ? {} : { tab: decoded.tab }
    ) satisfies SettingsSearchValue;
  }

  return {
    tab: "security",
    ...oneCursor(decoded),
  } satisfies SettingsSearchValue;
};

const readSettingsSearch = flow(decodeSettingsSearch, normalizeSettingsSearch);

const clearOrganizationCursors = (search: SettingsSearchValue) => {
  const cleared: SettingsSearchValue =
    search.tab === undefined ? {} : { tab: search.tab };

  return cleared;
};

const Settings = () => {
  const { active } = useOrganizations();
  const instanceStatus = useInstanceStatus();
  const navigate = Route.useNavigate();
  const rawSearch = Route.useSearch();

  // WARNING: security-log cursors belong to one Organization; switching keeps the tab, clears cursors in the URL, and holds them back until the URL catches up.
  const search = useOrganizationScopedSearch({
    navigate,
    organizationId: active?.id,
    sanitize: clearOrganizationCursors,
    search: rawSearch,
  });

  const activeTab: OrganizationSettingsTab = search.tab ?? "general";

  if (!active) {
    return (
      <NeedsOrganization
        description="Settings belong to an organization. Name yours on Home first."
        title="Settings"
      />
    );
  }

  return (
    <OrganizationSettingsPage
      activeTab={activeTab}
      key={active.id}
      onDeleted={() => {
        void navigate({ to: "/" });
      }}
      onSecurityPage={(cursor) => {
        void navigate({
          search: { tab: "security", ...oneCursor(cursor) },
          to: "/settings",
        });
      }}
      onTabChange={(tab) => {
        void navigate({
          search: tab === "general" ? {} : { tab },
          to: "/settings",
        });
      }}
      organization={active}
      securityFilter={search.tab === "security" ? oneCursor(search) : {}}
      trackingCnameTarget={instanceStatus.data?.trackingCnameTarget}
    />
  );
};

export const Route = createFileRoute("/_app/settings/")({
  // WARNING: the router keeps every key validateSearch leaves out, so an address with a part it drops is replaced with the cleaned one (ADR 0012).
  beforeLoad: ({ search }) => {
    const cleaned = readSettingsSearch(search);

    if (!deepEqual(cleaned, search)) {
      throw redirect({ search: cleaned, to: "/settings" });
    }
  },
  component: Settings,
  head: () => ({ meta: [{ title: "Settings – Mailquilt" }] }),
  validateSearch: readSettingsSearch,
});
