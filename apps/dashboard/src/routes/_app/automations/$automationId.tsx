import { AutomationIdSchema } from "@repo/domain";
import { createFileRoute, deepEqual, redirect } from "@tanstack/react-router";
import { Schema } from "effect";

import { NeedsOrganization } from "../../../audience/needs-organization.tsx";
import { AutomationDetailPage } from "../../../automations/automation-detail-page.tsx";
import {
  AUTOMATIONS_NEED_AN_ORGANIZATION,
  readAutomationDetailSearch,
} from "../../../automations/automation-search.ts";
import type { AutomationDetailSearch } from "../../../automations/automation-search.ts";
import { automationQueryOptions } from "../../../automations/automations-api.ts";
import { Redirect } from "../../../layout/redirect.tsx";
import {
  resolveCachedActiveOrganizationId,
  useOrganizations,
} from "../../../organizations/organizations.tsx";

const isAutomationId = Schema.is(AutomationIdSchema);

const AutomationDetail = () => {
  const { active } = useOrganizations();
  const { automationId } = Route.useParams();
  const search = Route.useSearch();
  const navigate = Route.useNavigate();

  if (!isAutomationId(automationId)) {
    return <Redirect replace to="/automations" />;
  }

  if (!active) {
    return (
      <NeedsOrganization
        description={AUTOMATIONS_NEED_AN_ORGANIZATION}
        title="Automation"
      />
    );
  }

  return (
    <AutomationDetailPage
      automationId={automationId}
      key={`${active.id}/${automationId}`}
      onSearchChange={(next: AutomationDetailSearch) => {
        navigate({ search: next });
      }}
      organization={active}
      search={search}
    />
  );
};

export const Route = createFileRoute("/_app/automations/$automationId")({
  beforeLoad: ({ params, search }) => {
    const cleaned = readAutomationDetailSearch(search);

    if (!deepEqual(cleaned, search)) {
      throw redirect({
        params: { automationId: params.automationId },
        search: cleaned,
        to: "/automations/$automationId",
      });
    }
  },
  component: AutomationDetail,
  head: () => ({ meta: [{ title: "Automation – Mailquilt" }] }),
  loader: ({ context, params }) => {
    const queryClient = context?.queryClient;

    if (queryClient === undefined || !isAutomationId(params.automationId)) {
      return;
    }

    const organizationId = resolveCachedActiveOrganizationId(queryClient);

    if (organizationId === null) {
      return;
    }

    void queryClient
      .ensureQueryData(
        automationQueryOptions(organizationId, params.automationId)
      )
      .catch(() => null);
  },
  validateSearch: readAutomationDetailSearch,
});
