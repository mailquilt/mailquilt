import { SecurityEventIdSchema } from "@repo/domain";
import {
  createFileRoute,
  deepEqual,
  redirect,
  useNavigate,
} from "@tanstack/react-router";
import { Schema } from "effect";

import { NeedsOrganization } from "../../audience/needs-organization.tsx";
import { OrganizationSettingsPage } from "../../organizations/organization-settings-page.tsx";
import type { OrganizationSettingsTab } from "../../organizations/organization-settings-page.tsx";
import { useOrganizations } from "../../organizations/organizations.tsx";
import { droppedIfInvalid, oneCursor } from "../../search-in-url.ts";

const SettingsTabSchema = Schema.Literals([
  "general",
  "members",
  "api-keys",
  "security",
]);

const SettingsSearch = Schema.Struct({
  after: Schema.optionalKey(droppedIfInvalid(SecurityEventIdSchema)),
  before: Schema.optionalKey(droppedIfInvalid(SecurityEventIdSchema)),
  tab: Schema.optionalKey(droppedIfInvalid(SettingsTabSchema)),
});

const decodeSettingsSearch = Schema.decodeUnknownSync(SettingsSearch);

const Settings = () => {
  const { active } = useOrganizations();
  const navigate = useNavigate();
  const search = Route.useSearch();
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
        navigate({ to: "/" });
      }}
      onSecurityPage={(cursor) => {
        navigate({
          search: { tab: "security", ...oneCursor(cursor) },
          to: "/settings",
        });
      }}
      onTabChange={(tab) => {
        navigate({
          search: tab === "general" ? {} : { tab },
          to: "/settings",
        });
      }}
      organization={active}
      securityFilter={oneCursor(search)}
    />
  );
};

export const Route = createFileRoute("/_app/settings")({
  // WARNING: the router keeps every key validateSearch leaves out, so an address with a part it drops is replaced with the cleaned one (ADR 0012).
  beforeLoad: ({ search }) => {
    const cleaned = decodeSettingsSearch(search);

    if (!deepEqual(cleaned, search)) {
      throw redirect({ search: cleaned, to: "/settings" });
    }
  },
  component: Settings,
  head: () => ({ meta: [{ title: "Settings – Mailquilt" }] }),
  validateSearch: decodeSettingsSearch,
});
