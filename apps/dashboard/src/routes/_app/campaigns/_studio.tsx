import type {
  CampaignId,
  Organization,
  OrganizationId,
  SegmentId,
  TemplateId,
} from "@repo/domain";
import { createFileRoute, Outlet, useMatch } from "@tanstack/react-router";
import { useCallback, useLayoutEffect, useRef, useState } from "react";

import { NeedsOrganization } from "../../../audience/needs-organization.tsx";
import { NewCampaignPage } from "../../../campaigns/campaign-form-pages.tsx";
import { CAMPAIGNS_NEED_AN_ORGANIZATION } from "../../../campaigns/campaign-search.ts";
import type { readNewCampaignSegmentSearch } from "../../../campaigns/campaign-search.ts";
import { useOrganizations } from "../../../organizations/organizations.tsx";
import { useOrganizationScopedSearch } from "../../../organizations/use-organization-scoped-search.ts";
import type { readNewCampaignSearch } from "../../../templates/template-search.ts";

type NewCampaignSearch = ReturnType<typeof readNewCampaignSearch> &
  ReturnType<typeof readNewCampaignSegmentSearch>;

const EMPTY_SEARCH: NewCampaignSearch = {};
const clearSearch = () => EMPTY_SEARCH;

interface AdoptedDraft {
  readonly campaignId: CampaignId;
  readonly enteredEdit: boolean;
  readonly key: string;
  readonly organizationId: OrganizationId;
  readonly segmentId: SegmentId | undefined;
  readonly starter: boolean;
  readonly templateId: TemplateId | undefined;
}

const matchesAdoptedDraft = ({
  active,
  adopted,
  editCampaignId,
  isNewRoute,
}: {
  readonly active: Organization | null;
  readonly adopted: AdoptedDraft | null;
  readonly editCampaignId: string | undefined;
  readonly isNewRoute: boolean;
}) =>
  !isNewRoute &&
  active !== null &&
  adopted !== null &&
  editCampaignId === adopted.campaignId &&
  active.id === adopted.organizationId;

const adoptedDraftTransition = ({
  adopted,
  isAdoptedEdit,
  isNewRoute,
}: {
  readonly adopted: AdoptedDraft | null;
  readonly isAdoptedEdit: boolean;
  readonly isNewRoute: boolean;
}) => {
  if (adopted === null) {
    return "none" as const;
  }

  if (isAdoptedEdit && !adopted.enteredEdit) {
    return "mark-entered" as const;
  }

  if (isNewRoute && adopted.enteredEdit) {
    return "reset-new" as const;
  }

  if (!isNewRoute && !isAdoptedEdit) {
    return "clear" as const;
  }

  return "none" as const;
};

const buildNewPageKey = (
  newSession: number,
  organizationId: OrganizationId | undefined,
  search: NewCampaignSearch
) =>
  organizationId === undefined
    ? ""
    : `${newSession}:${organizationId}:${search.templateId ?? ""}:${search.segmentId ?? ""}:${search.starter ?? ""}`;

const CampaignStudioLayout = () => {
  const { active } = useOrganizations();
  const navigate = Route.useNavigate();

  const newMatch = useMatch({
    from: "/_app/campaigns/_studio/new",
    shouldThrow: false,
  });

  const editMatch = useMatch({
    from: "/_app/campaigns/_studio/$campaignId/edit",
    shouldThrow: false,
  });

  const isNewRoute = newMatch !== undefined;
  const rawNewSearch = newMatch?.search ?? EMPTY_SEARCH;

  const navigateNew = useCallback(
    (options: { replace: true; search: NewCampaignSearch }) =>
      navigate({ ...options, to: "/campaigns/new" }),
    [navigate]
  );

  // WARNING: templateId and segmentId belong to one Organization; switching clears them synchronously so the new Organization never queries them.
  const search = useOrganizationScopedSearch({
    navigate: navigateNew,
    organizationId: active?.id,
    sanitize: clearSearch,
    search: rawNewSearch,
  });

  const [adopted, setAdopted] = useState<AdoptedDraft | null>(null);
  const [newSession, setNewSession] = useState(0);

  const isAdoptedEdit = matchesAdoptedDraft({
    active,
    adopted,
    editCampaignId: editMatch?.params.campaignId,
    isNewRoute,
  });

  const transition = adoptedDraftTransition({
    adopted,
    isAdoptedEdit,
    isNewRoute,
  });

  if (transition === "mark-entered" && adopted !== null) {
    setAdopted({ ...adopted, enteredEdit: true });
  } else if (transition === "reset-new") {
    setAdopted(null);
    setNewSession((current) => current + 1);
  } else if (transition === "clear") {
    setAdopted(null);
  }

  const newPageKey = buildNewPageKey(newSession, active?.id, search);

  const activeContextRef = useRef({
    isNewRoute,
    newPageKey,
    organizationId: active?.id,
  });

  useLayoutEffect(() => {
    activeContextRef.current = {
      isNewRoute,
      newPageKey,
      organizationId: active?.id,
    };
  }, [active?.id, isNewRoute, newPageKey]);

  const handleDraftCreated = useCallback(
    (campaignId: CampaignId) => {
      if (active === null || !isNewRoute) {
        return;
      }

      const { current } = activeContextRef;

      if (
        !current.isNewRoute ||
        current.organizationId !== active.id ||
        current.newPageKey !== newPageKey
      ) {
        return;
      }

      setAdopted({
        campaignId,
        enteredEdit: false,
        key: newPageKey,
        organizationId: active.id,
        segmentId: search.segmentId,
        starter: search.starter !== undefined,
        templateId: search.templateId,
      });
    },
    [
      active,
      isNewRoute,
      newPageKey,
      search.segmentId,
      search.starter,
      search.templateId,
    ]
  );

  if (isNewRoute) {
    if (!active) {
      return (
        <NeedsOrganization
          description={CAMPAIGNS_NEED_AN_ORGANIZATION}
          title="New campaign"
        />
      );
    }

    return (
      <NewCampaignPage
        key={newPageKey}
        onDraftCreated={handleDraftCreated}
        organization={active}
        segmentId={search.segmentId}
        starter={search.starter !== undefined}
        templateId={search.templateId}
      />
    );
  }

  if (isAdoptedEdit && adopted !== null && active !== null) {
    return (
      <NewCampaignPage
        key={adopted.key}
        onDraftCreated={handleDraftCreated}
        organization={active}
        segmentId={adopted.segmentId}
        starter={adopted.starter}
        templateId={adopted.templateId}
      />
    );
  }

  return <Outlet />;
};

export const Route = createFileRoute("/_app/campaigns/_studio")({
  component: CampaignStudioLayout,
});
