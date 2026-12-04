import { createFileRoute, deepEqual, redirect } from "@tanstack/react-router";
import { useEffect, useRef } from "react";

import { NeedsOrganization } from "../../../audience/needs-organization.tsx";
import { useOrganizations } from "../../../organizations/organizations.tsx";
import {
  readTemplateSearch,
  TEMPLATES_NEED_AN_ORGANIZATION,
} from "../../../templates/template-search.ts";
import type { TemplateSearch } from "../../../templates/template-search.ts";
import { TemplatesPage } from "../../../templates/templates-page.tsx";

const Templates = () => {
  const { active } = useOrganizations();
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const shownFor = useRef(active?.id);

  // WARNING: cursors belong to one Organization; switching keeps the page but must drop them.
  useEffect(() => {
    if (shownFor.current !== active?.id) {
      shownFor.current = active?.id;
      navigate({ replace: true, search: {} });
    }
  }, [active?.id, navigate]);

  if (!active) {
    return (
      <NeedsOrganization
        description={TEMPLATES_NEED_AN_ORGANIZATION}
        title="Templates"
      />
    );
  }

  return (
    <TemplatesPage
      key={active.id}
      onSearch={(next: TemplateSearch) => navigate({ search: next })}
      organization={active}
      search={search}
    />
  );
};

export const Route = createFileRoute("/_app/templates/")({
  // WARNING: the router keeps every key validateSearch leaves out, so an address with a part it drops is replaced with the cleaned one (ADR 0012).
  beforeLoad: ({ search }) => {
    const cleaned = readTemplateSearch(search);

    if (!deepEqual(cleaned, search)) {
      throw redirect({ search: cleaned, to: "/templates" });
    }
  },
  component: Templates,
  head: () => ({ meta: [{ title: "Templates – Mailquilt" }] }),
  validateSearch: readTemplateSearch,
});
