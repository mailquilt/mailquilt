import { createFileRoute, deepEqual, redirect } from "@tanstack/react-router";

import { NeedsOrganization } from "../../../audience/needs-organization.tsx";
import {
  AUTOMATIONS_NEED_AN_ORGANIZATION,
  readAutomationsIndexSearch,
} from "../../../automations/automation-search.ts";
import { AutomationsPage } from "../../../automations/automations-page.tsx";
import { useOrganizations } from "../../../organizations/organizations.tsx";
import { useOrganizationScopedSearch } from "../../../organizations/use-organization-scoped-search.ts";

type AutomationsIndexSearch = ReturnType<typeof readAutomationsIndexSearch>;

const EMPTY_SEARCH: AutomationsIndexSearch = {};
const clearSearch = () => EMPTY_SEARCH;

const Automations = () => {
  const { active } = useOrganizations();
  const navigate = Route.useNavigate();

  // WARNING: event and new belong to one Organization; switching clears them synchronously so the new Organization never opens pre-filled with the previous Organization's event name.
  const search = useOrganizationScopedSearch({
    navigate,
    organizationId: active?.id,
    sanitize: clearSearch,
    search: Route.useSearch(),
  });

  if (!active) {
    return (
      <NeedsOrganization
        description={AUTOMATIONS_NEED_AN_ORGANIZATION}
        title="Automations"
      />
    );
  }

  return (
    <AutomationsPage
      initialEventName={search.event}
      key={active.id}
      openNew={search.new !== undefined}
      organization={active}
    />
  );
};

export const Route = createFileRoute("/_app/automations/")({
  // WARNING: the router keeps every key validateSearch leaves out, so an address with a part it drops is replaced with the cleaned one (ADR 0012).
  beforeLoad: ({ search }) => {
    const cleaned = readAutomationsIndexSearch(search);

    if (!deepEqual(cleaned, search)) {
      throw redirect({ search: cleaned, to: "/automations" });
    }
  },
  component: Automations,
  head: () => ({ meta: [{ title: "Automations – Mailquilt" }] }),
  validateSearch: readAutomationsIndexSearch,
});
