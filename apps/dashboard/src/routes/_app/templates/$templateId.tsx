import { TemplateIdSchema } from "@repo/domain";
import { createFileRoute } from "@tanstack/react-router";
import { Option, Schema } from "effect";

import { NeedsOrganization } from "../../../audience/needs-organization.tsx";
import { Redirect } from "../../../layout/redirect.tsx";
import {
  resolveCachedActiveOrganizationId,
  useOrganizations,
} from "../../../organizations/organizations.tsx";
import { EditTemplatePage } from "../../../templates/template-editor-page.tsx";
import { TEMPLATES_NEED_AN_ORGANIZATION } from "../../../templates/template-search.ts";
import { templateQueryOptions } from "../../../templates/templates-api.ts";

const decodeTemplateId = Schema.decodeUnknownOption(TemplateIdSchema);

const EditTemplate = () => {
  const { active } = useOrganizations();
  const { templateId } = Route.useParams();
  const parsedId = decodeTemplateId(templateId);

  if (Option.isNone(parsedId)) {
    return <Redirect replace to="/templates" />;
  }

  if (!active) {
    return (
      <NeedsOrganization
        description={TEMPLATES_NEED_AN_ORGANIZATION}
        title="Template"
      />
    );
  }

  return (
    <EditTemplatePage
      key={`${active.id}:${parsedId.value}`}
      organization={active}
      templateId={parsedId.value}
    />
  );
};

export const Route = createFileRoute("/_app/templates/$templateId")({
  component: EditTemplate,
  head: () => ({ meta: [{ title: "Template – Mailquilt" }] }),
  loader: ({ context, params }) => {
    const queryClient = context?.queryClient;

    if (queryClient === undefined) {
      return;
    }

    const parsedId = decodeTemplateId(params.templateId);

    if (Option.isNone(parsedId)) {
      return;
    }

    const organizationId = resolveCachedActiveOrganizationId(queryClient);

    if (organizationId === null) {
      return;
    }

    void queryClient
      .ensureQueryData(templateQueryOptions(organizationId, parsedId.value))
      .catch(() => null);
  },
});
