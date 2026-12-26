import { Banner, LinkButton } from "@cloudflare/kumo";
import {
  CampaignNotDraft,
  CampaignNotFound,
  ListNotFound,
  ProviderConnectionNotFound,
  SegmentNotFound,
  TrackingDomainRequired,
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
import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useCallback, useEffect, useRef, useState } from "react";

import { matchApiError } from "../api-errors.ts";
import {
  failedWithoutRealData,
  loadingFirstTime,
  updateQueryData,
} from "../api.ts";
import { useLists, useSegments } from "../audience/audience-api.ts";
import { useInstanceStatus } from "../instance/instance-api.ts";
import { useDialog } from "../layout/action-dialog.tsx";
import { EmptyState, LoadFailed } from "../layout/empty-state.tsx";
import { PageFrame } from "../layout/page-frame.tsx";
import { PageHeader } from "../layout/page-header.tsx";
import { PageAreaLoading } from "../layout/page-states.tsx";
import { TableRegion } from "../layout/table-region.tsx";
import { useConfirmationToast } from "../layout/toast.tsx";
import { useProviderConnections } from "../providers/providers-api.ts";
import { useTemplate } from "../templates/templates-api.ts";
import { CampaignForm } from "./campaign-form.tsx";
import { CampaignSetupNeeded, isReadyToWrite } from "./campaign-setup.tsx";
import {
  campaignKey,
  useCampaign,
  useCreateCampaign,
  useUpdateCampaign,
} from "./campaigns-api.ts";
import { SendTestCampaignDialog } from "./send-test-campaign-dialog.tsx";

interface Crumb {
  readonly href: string;
  readonly label: string;
}

const CAMPAIGNS: Crumb = { href: "/campaigns", label: "Campaigns" };

const UNDER_CAMPAIGNS = [CAMPAIGNS] as const;

const FormPage = ({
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
    {children}
  </PageFrame>
);

const InPlaceOfForm = ({ children }: { children: React.ReactNode }) => (
  <div className="mq-capped">
    <TableRegion label="Campaign">{children}</TableRegion>
  </div>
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
    connections.data !== undefined &&
    isReadyToWrite(lists.data, segments.data)
  ) {
    setFormWasReady(true);
  }

  const loading =
    !formWasReady && [lists, segments, connections].some(loadingFirstTime);

  const refetchDeleted = (failure: Error) => {
    if (failure instanceof ListNotFound) {
      lists.refetch();
    }

    if (failure instanceof SegmentNotFound) {
      segments.refetch();
    }

    if (failure instanceof ProviderConnectionNotFound) {
      connections.refetch();
    }
  };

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
        <InPlaceOfForm>
          <LoadFailed
            onRetry={() => {
              for (const query of [lists, segments, connections]) {
                if (query.isError) {
                  query.refetch();
                }
              }
            }}
            retrying={
              lists.isFetching || segments.isFetching || connections.isFetching
            }
            title="Your lists and connections didn’t load"
          />
        </InPlaceOfForm>
      );
    }

    if (!isReadyToWrite(lists.data, segments.data)) {
      return (
        <InPlaceOfForm>
          <CampaignSetupNeeded lists={lists.data} segments={segments.data} />
        </InPlaceOfForm>
      );
    }

    return null;
  };

  return {
    connections: connections.data ?? [],
    lists: lists.data ?? [],
    loading,
    refetchDeleted,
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
  <FormPage
    description="Write the email, choose who gets it, and save it as a draft."
    title="New campaign"
  >
    <InPlaceOfForm>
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
    </InPlaceOfForm>
  </FormPage>
);

const SegmentUnavailable = () => (
  <FormPage
    description="Write the email, choose who gets it, and save it as a draft."
    title="New campaign"
  >
    <InPlaceOfForm>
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
    </InPlaceOfForm>
  </FormPage>
);

const NewCampaignBanners = ({
  copiedTemplate,
  selectedSegment,
}: {
  readonly copiedTemplate: Template | null;
  readonly selectedSegment: Segment | null;
}) => (
  <>
    {copiedTemplate === null ? null : (
      <div className="mq-capped mb-5">
        <Banner
          description="Mailquilt copied this template’s rendered HTML into the draft below. Editing or deleting the template later won’t change this campaign."
          title={`Starting from “${copiedTemplate.name}”`}
          variant="default"
        />
      </div>
    )}
    {selectedSegment === null ? null : (
      <div className="mq-capped mb-5">
        <Banner
          description="This saved segment is preselected as your audience. You can add more lists or segments below."
          title={`Starting with segment “${selectedSegment.name}”`}
          variant="default"
        />
      </div>
    )}
  </>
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

/** Writes a new Campaign and saves it as a draft, then opens its page to check and send it. */
export const NewCampaignPage = ({
  organization,
  segmentId,
  templateId,
}: {
  organization: Organization;
  segmentId?: SegmentId | undefined;
  templateId?: TemplateId | undefined;
}) => {
  const choices = useChoices(organization);
  const instanceStatus = useInstanceStatus();
  const template = useTemplate(organization.id, templateId);
  const [lockedTemplate, setLockedTemplate] = useState<Template | null>(null);
  const [lockedSegment, setLockedSegment] = useState<Segment | null>(null);
  const create = useCreateCampaign(organization.id);
  const navigate = useNavigate();
  const toasts = useConfirmationToast();
  const [savingAction, setSavingAction] = useState<"save" | "test">("save");

  if (shouldLockTemplate(templateId, lockedTemplate, template.data)) {
    setLockedTemplate(template.data);
  }

  const copiedTemplate = templateId === undefined ? null : lockedTemplate;

  const isLoading =
    choices.loading ||
    loadingFirstTime(instanceStatus) ||
    (templateId !== undefined &&
      copiedTemplate === null &&
      loadingFirstTime(template));

  if (isLoading) {
    return <PageAreaLoading label="Loading the form" />;
  }

  const unavailable = choices.unavailable();

  if (unavailable !== null) {
    return (
      <FormPage
        description="Write the email, choose who gets it, and save it as a draft."
        title="New campaign"
      >
        {unavailable}
      </FormPage>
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
        onRetry={() => template.refetch()}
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

  const publicPagesOrigin = instanceStatus.data?.publicPagesOrigin;

  return (
    <FormPage
      description="Save it as a draft. You’ll check it and send it from the next page."
      title="New campaign"
    >
      <NewCampaignBanners
        copiedTemplate={copiedTemplate}
        selectedSegment={selectedSegment}
      />
      <CampaignForm
        busy={create.isPending}
        busyLabel="Saving draft…"
        cancelHref="/campaigns"
        connections={choices.connections}
        failureMessage={saveFailureMessage(create.error, "the draft")}
        initialSegmentId={selectedSegment?.id}
        key={`${templateId ?? "blank"}:${segmentId ?? ""}`}
        lists={choices.lists}
        onSaveAndTest={
          choices.connections.length === 0
            ? undefined
            : (draft, { allowNextNavigation }) => {
                setSavingAction("test");
                create.mutate(draft, {
                  onError: choices.refetchDeleted,
                  onSuccess: (campaign) => {
                    allowNextNavigation();
                    toasts.add({ title: "Draft saved" });
                    void navigate({
                      params: { campaignId: campaign.id },
                      search: { sendTest: 1 },
                      to: "/campaigns/$campaignId",
                    });
                  },
                });
              }
        }
        onSubmit={(draft, { allowNextNavigation }) => {
          setSavingAction("save");
          create.mutate(draft, {
            onError: choices.refetchDeleted,
            onSuccess: (campaign) => {
              allowNextNavigation();
              toasts.add({ title: "Draft saved" });
              void navigate({
                params: { campaignId: campaign.id },
                to: "/campaigns/$campaignId",
              });
            },
          });
        }}
        organization={organization}
        publicPagesOrigin={publicPagesOrigin}
        savingAction={savingAction}
        segments={choices.segments}
        submitLabel="Save draft"
        template={copiedTemplate}
        trackingDomainRequired={
          instanceStatus.data?.hosted === true ||
          create.error instanceof TrackingDomainRequired
        }
      />
    </FormPage>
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

/** Changes a draft, then goes back to its page. */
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
  const update = useUpdateCampaign(organization.id, campaignId);
  const navigate = useNavigate();
  const toasts = useConfirmationToast();
  const queryClient = useQueryClient();
  const [savingAction, setSavingAction] = useState<"save" | "test">("save");
  const testing = useDialog();
  const saveAndTestButton = useRef<HTMLButtonElement>(null);
  const staleDraft = useRef(false);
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

  useEffect(
    () => () => {
      if (staleDraft.current) {
        void queryClient.invalidateQueries({
          queryKey: ["organizations", organization.id, "campaigns"],
        });
      }
    },
    [organization.id, queryClient]
  );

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

  const body = () => {
    if (draft === undefined) {
      return (
        <InPlaceOfForm>
          <LoadFailed
            onRetry={() => campaign.refetch()}
            retrying={campaign.isFetching}
            title="This draft didn’t load"
          />
        </InPlaceOfForm>
      );
    }

    if (draft === null) {
      return (
        <InPlaceOfForm>
          <EmptyState
            actions={
              <LinkButton href="/campaigns" variant="primary">
                Go to Campaigns
              </LinkButton>
            }
            description={`${organization.name} has no such campaign. It may belong to another organization, or the link is out of date.`}
            title="This campaign isn’t here"
          />
        </InPlaceOfForm>
      );
    }

    if (draft.status !== "draft") {
      return (
        <InPlaceOfForm>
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
        </InPlaceOfForm>
      );
    }

    const unavailable = choices.unavailable();

    if (unavailable !== null) {
      return unavailable;
    }

    const testConnectionName =
      choices.connections.find(
        (candidate) => candidate.id === draft.providerConnectionId
      )?.name ?? "the provider";

    return (
      <>
        <CampaignForm
          busy={update.isPending}
          busyLabel="Saving changes…"
          campaign={draft}
          cancelHref={ownPage}
          connections={choices.connections}
          failureMessage={saveFailureMessage(update.error, "your changes")}
          key={targetKey}
          lists={choices.lists}
          onDirtyChange={handleDirtyChange}
          onSaveAndTest={
            choices.connections.length === 0
              ? undefined
              : (changed, { markSaved }) => {
                  setSavingAction("test");
                  update.mutate(changed, {
                    onError: (failure) => {
                      choices.refetchDeleted(failure);

                      if (
                        failure instanceof CampaignNotDraft ||
                        failure instanceof CampaignNotFound
                      ) {
                        staleDraft.current = true;
                      }
                    },
                    onSuccess: async (saved) => {
                      await updateQueryData(
                        queryClient,
                        campaignKey(organization.id, campaignId),
                        () => saved
                      );
                      markSaved();
                      toasts.add({ title: "Changes saved" });
                      testing.setOpen(true);
                    },
                  });
                }
          }
          onSubmit={(changed, { allowNextNavigation }) => {
            setSavingAction("save");
            update.mutate(changed, {
              onError: (failure) => {
                choices.refetchDeleted(failure);

                if (
                  failure instanceof CampaignNotDraft ||
                  failure instanceof CampaignNotFound
                ) {
                  staleDraft.current = true;
                }
              },
              onSuccess: () => {
                allowNextNavigation();
                toasts.add({ title: "Changes saved" });
                void navigate({
                  params: { campaignId },
                  to: "/campaigns/$campaignId",
                });
              },
            });
          }}
          organization={organization}
          publicPagesOrigin={instanceStatus.data?.publicPagesOrigin ?? null}
          saveAndTestButtonRef={saveAndTestButton}
          savingAction={savingAction}
          segments={choices.segments}
          submitLabel="Save changes"
          trackingDomainRequired={
            instanceStatus.data?.hosted === true ||
            update.error instanceof TrackingDomainRequired
          }
        />
        <SendTestCampaignDialog
          campaign={draft}
          connectionName={testConnectionName}
          finalFocus={saveAndTestButton}
          key={testing.key}
          onExited={testing.handleExited}
          onOpenChange={testing.handleOpenChange}
          open={testing.open}
          organization={organization}
        />
      </>
    );
  };

  return (
    <FormPage
      crumbs={crumbs}
      description="Change what goes out, then check it and send it from its page."
      title="Edit draft"
    >
      {body()}
    </FormPage>
  );
};
