import { LinkButton } from "@cloudflare/kumo";
import {
  ListNotFound,
  ProviderConnectionNotFound,
  SegmentNotFound,
} from "@repo/domain";
import type {
  Campaign,
  CampaignId,
  Organization,
  Segment,
  SegmentId,
  Template,
  TemplateId,
} from "@repo/domain";
import { useCallback, useEffect, useState } from "react";

import { matchApiError } from "../api-errors.ts";
import { failedWithoutRealData, loadingFirstTime } from "../api.ts";
import { useLists, useSegments } from "../audience/audience-api.ts";
import { useInstanceStatus } from "../instance/instance-api.ts";
import { EmptyState, LoadFailed } from "../layout/empty-state.tsx";
import { PageFrame } from "../layout/page-frame.tsx";
import { PageHeader } from "../layout/page-header.tsx";
import { PageAreaLoading } from "../layout/page-states.tsx";
import { TableRegion } from "../layout/table-region.tsx";
import { useProviderConnections } from "../providers/providers-api.ts";
import { loadBrandedWelcomeStarter } from "../templates/mailquilt-editor-host.tsx";
import { useTemplate } from "../templates/templates-api.ts";
import type { StarterCampaignDraft } from "./campaign-studio-state.ts";
import { CampaignStudio } from "./campaign-studio.tsx";
import { useCampaign } from "./campaigns-api.ts";

interface Crumb {
  readonly href: string;
  readonly label: string;
}

const CAMPAIGNS: Crumb = { href: "/campaigns", label: "Campaigns" };

const UNDER_CAMPAIGNS = [CAMPAIGNS] as const;

const FallbackPage = ({
  children,
  crumbs = UNDER_CAMPAIGNS,
  description,
  title,
}: {
  children: React.ReactNode;
  crumbs?: readonly Crumb[];
  description: string;
  title: string;
}) => (
  <PageFrame>
    <div className="mq-capped">
      <PageHeader crumbs={crumbs} description={description} title={title} />
    </div>
    <div className="mq-capped">
      <TableRegion label="Campaign">{children}</TableRegion>
    </div>
  </PageFrame>
);

/** Maps campaign create/update failures to plain-English copy. */
export const saveFailureMessage = (failure: Error | null, saving: string) => {
  if (failure === null) {
    return;
  }

  return matchApiError(failure, {
    fallback: `Mailquilt couldn’t save ${saving}. Check your connection, then try again.`,
    overrides: {
      CampaignNotDraft:
        "This campaign was scheduled or has started sending, so it can’t be changed now.",
      CampaignNotFound: "This campaign was deleted, so it can’t be saved.",
      CampaignRevisionConflict:
        "This draft was updated in another tab. Reload the latest version or keep your draft.",
      ListNotFound: "A list you chose was deleted. Choose another.",
      ProviderConnectionNotFound:
        "The provider connection you chose was deleted. Choose another.",
      SegmentNotFound: "A segment you chose was deleted. Choose another.",
      TrackingDomainRequired:
        "Hosted installs require a verified tracking domain before open or click tracking can be turned on.",
    },
  });
};

const useChoices = (organization: Organization) => {
  const lists = useLists(organization.id);
  const segments = useSegments(organization.id);
  const connections = useProviderConnections(organization.id);
  const [formWasReady, setFormWasReady] = useState(false);

  if (
    !formWasReady &&
    lists.data !== undefined &&
    segments.data !== undefined &&
    connections.data !== undefined
  ) {
    setFormWasReady(true);
  }

  const loading =
    !formWasReady && [lists, segments, connections].some(loadingFirstTime);

  const handleRefetchDeleted = useCallback(
    (failure: Error) => {
      if (failure instanceof ListNotFound) {
        void lists.refetch();
      }

      if (failure instanceof SegmentNotFound) {
        void segments.refetch();
      }

      if (failure instanceof ProviderConnectionNotFound) {
        void connections.refetch();
      }
    },
    [connections, lists, segments]
  );

  const unavailable = () => {
    if (formWasReady) {
      return null;
    }

    if (
      lists.data === undefined ||
      segments.data === undefined ||
      connections.data === undefined
    ) {
      return (
        <LoadFailed
          onRetry={() => {
            for (const query of [lists, segments, connections]) {
              if (query.isError) {
                void query.refetch();
              }
            }
          }}
          retrying={
            lists.isFetching || segments.isFetching || connections.isFetching
          }
          title="Your lists and connections didn’t load"
        />
      );
    }

    return null;
  };

  return {
    connections: connections.data ?? [],
    handleRefetchDeleted,
    lists: lists.data ?? [],
    loading,
    segments: segments.data ?? [],
    unavailable,
  };
};

const TemplateUnavailable = ({
  isFetching,
  onRetry,
  state,
}: {
  readonly isFetching: boolean;
  readonly onRetry: () => void;
  readonly state: "failed" | "missing";
}) => (
  <FallbackPage
    description="Write the email, choose who gets it, and save it as a draft."
    title="New campaign"
  >
    {state === "failed" ? (
      <LoadFailed
        onRetry={onRetry}
        retrying={isFetching}
        title="The template didn’t load"
      />
    ) : (
      <EmptyState
        actions={
          <div className="flex flex-wrap justify-center gap-2">
            <LinkButton href="/templates" variant="primary">
              Choose a template
            </LinkButton>
            <LinkButton href="/campaigns/new" variant="secondary">
              Start blank campaign
            </LinkButton>
          </div>
        }
        description="This template may have been deleted. Choose another template or start a blank campaign."
        title="Template not found"
      />
    )}
  </FallbackPage>
);

const SegmentUnavailable = () => (
  <FallbackPage
    description="Write the email, choose who gets it, and save it as a draft."
    title="New campaign"
  >
    <EmptyState
      actions={
        <div className="flex flex-wrap justify-center gap-2">
          <LinkButton href="/segments" variant="primary">
            Go to Segments
          </LinkButton>
          <LinkButton href="/campaigns/new" variant="secondary">
            Start blank campaign
          </LinkButton>
        </div>
      }
      description="This segment may have been deleted. Choose another segment or start a blank campaign."
      title="Segment not found"
    />
  </FallbackPage>
);

const templateUnavailableState = (
  templateId: TemplateId | undefined,
  copiedTemplate: Template | null,
  template: ReturnType<typeof useTemplate>
) => {
  if (templateId === undefined || copiedTemplate !== null) {
    return;
  }

  if (failedWithoutRealData(template)) {
    return "failed" as const;
  }

  if (template.data === null) {
    return "missing" as const;
  }
};

const resolveLockedSegment = (
  segmentId: SegmentId | undefined,
  lockedSegment: Segment | null,
  segments: readonly Segment[]
) => {
  if (segmentId === undefined) {
    return { segmentToLock: undefined, selectedSegment: null };
  }

  if (lockedSegment?.id === segmentId) {
    return { segmentToLock: undefined, selectedSegment: lockedSegment };
  }

  const matched = segments.find((candidate) => candidate.id === segmentId);

  return { segmentToLock: matched, selectedSegment: matched ?? null };
};

const shouldLockTemplate = (
  templateId: TemplateId | undefined,
  lockedTemplate: Template | null,
  data: Template | null | undefined
): data is Template =>
  templateId !== undefined &&
  lockedTemplate === null &&
  data !== undefined &&
  data !== null;

const useStarterDraft = (organization: Organization, enabled: boolean) => {
  const [state, setState] = useState<{
    readonly draft: StarterCampaignDraft | null;
    readonly loadedFor: Organization["id"] | null;
  }>({ draft: null, loadedFor: null });

  const alreadyLoaded = state.loadedFor === organization.id;

  useEffect(() => {
    if (!enabled || alreadyLoaded) {
      return;
    }

    let cancelled = false;

    const load = async () => {
      try {
        const loaded = await loadBrandedWelcomeStarter(organization);

        if (!cancelled) {
          setState({ draft: loaded, loadedFor: organization.id });
        }
      } catch {
        if (!cancelled) {
          setState({ draft: null, loadedFor: organization.id });
        }
      }
    };

    void load();

    return () => {
      cancelled = true;
    };
  }, [alreadyLoaded, enabled, organization]);

  if (!enabled) {
    return { draft: null, ready: true };
  }

  return alreadyLoaded
    ? { draft: state.draft, ready: true }
    : { draft: null, ready: false };
};

/** Opens Campaign Studio directly for a new Campaign (even with 0 lists or 0 providers). */
export const NewCampaignPage = ({
  onDraftCreated,
  organization,
  segmentId,
  starter = false,
  templateId,
}: {
  onDraftCreated?: (campaignId: CampaignId) => void;
  organization: Organization;
  segmentId?: SegmentId | undefined;
  starter?: boolean;
  templateId?: TemplateId | undefined;
}) => {
  const choices = useChoices(organization);
  const instanceStatus = useInstanceStatus();
  const template = useTemplate(organization.id, templateId);

  const starterState = useStarterDraft(
    organization,
    starter && templateId === undefined
  );

  const [lockedTemplate, setLockedTemplate] = useState<Template | null>(null);
  const [lockedSegment, setLockedSegment] = useState<Segment | null>(null);

  if (shouldLockTemplate(templateId, lockedTemplate, template.data)) {
    setLockedTemplate(template.data);
  }

  const copiedTemplate = templateId === undefined ? null : lockedTemplate;

  const isLoading =
    choices.loading ||
    loadingFirstTime(instanceStatus) ||
    !starterState.ready ||
    (templateId !== undefined &&
      copiedTemplate === null &&
      loadingFirstTime(template));

  if (isLoading) {
    return <PageAreaLoading label="Loading campaign studio" />;
  }

  const unavailable = choices.unavailable();

  if (unavailable !== null) {
    return (
      <FallbackPage
        description="Write the email, choose who gets it, and save it as a draft."
        title="New campaign"
      >
        {unavailable}
      </FallbackPage>
    );
  }

  const missingTemplate = templateUnavailableState(
    templateId,
    copiedTemplate,
    template
  );

  if (missingTemplate !== undefined) {
    return (
      <TemplateUnavailable
        isFetching={template.isFetching}
        onRetry={() => {
          void template.refetch();
        }}
        state={missingTemplate}
      />
    );
  }

  const { segmentToLock, selectedSegment } = resolveLockedSegment(
    segmentId,
    lockedSegment,
    choices.segments
  );

  if (segmentToLock !== undefined) {
    setLockedSegment(segmentToLock);
  }

  if (segmentId !== undefined && selectedSegment === null) {
    return <SegmentUnavailable />;
  }

  return (
    <CampaignStudio
      connections={choices.connections}
      initialSegmentId={selectedSegment?.id}
      key={`${templateId ?? (starter ? "starter" : "blank")}:${segmentId ?? ""}`}
      lists={choices.lists}
      onDraftCreated={onDraftCreated}
      onRefetchDeleted={choices.handleRefetchDeleted}
      organization={organization}
      segments={choices.segments}
      starterDraft={starterState.draft}
      template={copiedTemplate}
    />
  );
};

const resolveEditDraft = (
  data: Campaign | null | undefined,
  currentLastKnown: Campaign | null,
  isDirty: boolean
) => {
  const shouldKeepLastKnown =
    isDirty &&
    currentLastKnown !== null &&
    (data === null || data === undefined || data.status !== "draft");

  return shouldKeepLastKnown ? currentLastKnown : data;
};

const shouldClearLastKnown = (
  data: Campaign | null | undefined,
  currentLastKnown: Campaign | null,
  isDirty: boolean
) =>
  !isDirty &&
  currentLastKnown !== null &&
  (data === null || (data !== undefined && data.status !== "draft"));

/** Opens Campaign Studio for editing an existing draft Campaign. */
export const EditCampaignPage = ({
  campaignId,
  organization,
}: {
  campaignId: CampaignId;
  organization: Organization;
}) => {
  const campaign = useCampaign(organization.id, campaignId);
  const choices = useChoices(organization);
  const instanceStatus = useInstanceStatus();
  const targetKey = `${organization.id}:${campaignId}`;
  const [dirtyKey, setDirtyKey] = useState<string | null>(null);
  const isDirty = dirtyKey === targetKey;

  const [lastKnown, setLastKnown] = useState<{
    readonly campaign: Campaign;
    readonly key: string;
  } | null>(null);

  const handleDirtyChange = useCallback(
    (dirty: boolean) => {
      setDirtyKey((current) => {
        if (dirty) {
          return targetKey;
        }

        return current === targetKey ? null : current;
      });
    },
    [targetKey]
  );

  const currentLastKnown =
    lastKnown?.key === targetKey ? lastKnown.campaign : null;

  if (
    campaign.data !== undefined &&
    campaign.data !== null &&
    campaign.data.status === "draft" &&
    currentLastKnown !== campaign.data
  ) {
    setLastKnown({ campaign: campaign.data, key: targetKey });
  } else if (shouldClearLastKnown(campaign.data, currentLastKnown, isDirty)) {
    setLastKnown(null);
  }

  const draft = resolveEditDraft(campaign.data, currentLastKnown, isDirty);

  if (
    choices.loading ||
    loadingFirstTime(instanceStatus) ||
    (draft === undefined && loadingFirstTime(campaign))
  ) {
    return <PageAreaLoading label="Loading the draft" />;
  }

  const ownPage = `/campaigns/${campaignId}`;

  const crumbs =
    draft === undefined || draft === null
      ? UNDER_CAMPAIGNS
      : [CAMPAIGNS, { href: ownPage, label: draft.subject }];

  if (draft === undefined) {
    return (
      <FallbackPage
        crumbs={crumbs}
        description="Change what goes out, then review and send it."
        title="Edit draft"
      >
        <LoadFailed
          onRetry={() => {
            void campaign.refetch();
          }}
          retrying={campaign.isFetching}
          title="This draft didn’t load"
        />
      </FallbackPage>
    );
  }

  if (draft === null) {
    return (
      <FallbackPage
        crumbs={crumbs}
        description="Change what goes out, then review and send it."
        title="Edit draft"
      >
        <EmptyState
          actions={
            <LinkButton href="/campaigns" variant="primary">
              Go to Campaigns
            </LinkButton>
          }
          description={`${organization.name} has no such campaign. It may belong to another organization, or the link is out of date.`}
          title="This campaign isn’t here"
        />
      </FallbackPage>
    );
  }

  if (draft.status !== "draft") {
    return (
      <FallbackPage
        crumbs={crumbs}
        description="Change what goes out, then review and send it."
        title="Edit draft"
      >
        <EmptyState
          actions={
            <LinkButton href={ownPage} variant="primary">
              Go to the campaign
            </LinkButton>
          }
          description={
            draft.status === "scheduled"
              ? "It’s scheduled. Cancel its schedule on its page to change it."
              : "A campaign can be changed only while it’s a draft. Once it starts sending, it stays as it went out."
          }
          title={
            draft.status === "scheduled"
              ? "This campaign is scheduled"
              : "This campaign can’t be changed"
          }
        />
      </FallbackPage>
    );
  }

  const unavailable = choices.unavailable();

  if (unavailable !== null) {
    return (
      <FallbackPage
        crumbs={crumbs}
        description="Change what goes out, then review and send it."
        title="Edit draft"
      >
        {unavailable}
      </FallbackPage>
    );
  }

  return (
    <CampaignStudio
      connections={choices.connections}
      initialCampaign={draft}
      key={targetKey}
      lists={choices.lists}
      onDirtyChange={handleDirtyChange}
      onRefetchDeleted={choices.handleRefetchDeleted}
      organization={organization}
      segments={choices.segments}
    />
  );
};
