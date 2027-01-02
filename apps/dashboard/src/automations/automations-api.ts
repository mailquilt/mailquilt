import type {
  Automation,
  AutomationDraft,
  AutomationId,
  AutomationRunId,
  AutomationRunStatus,
  AutomationSummary,
  AutomationTestSendRequest,
  AutomationVersionId,
  ContactId,
  EventPropertiesRecord,
  OrganizationId,
  StepId,
} from "@repo/domain";
import {
  keepPreviousData,
  queryOptions,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { Effect, Predicate } from "effect";

import { matchApiError } from "../api-errors.ts";
import { callApi, updateQueryData } from "../api.ts";
import { invalidateSidebarCounts } from "../organizations/sidebar-counts-api.ts";

const automationsKey = (organizationId: OrganizationId) =>
  ["organizations", organizationId, "automations"] as const;

const listKey = (organizationId: OrganizationId) =>
  [...automationsKey(organizationId), "list"] as const;

const automationKey = (
  organizationId: OrganizationId,
  automationId: AutomationId
) => [...automationsKey(organizationId), "one", automationId] as const;

const stepCountsKey = (
  organizationId: OrganizationId,
  automationId: AutomationId,
  versionId: AutomationVersionId | undefined
) =>
  [
    ...automationsKey(organizationId),
    "step-counts",
    automationId,
    versionId ?? "live",
  ] as const;

const runsKey = (organizationId: OrganizationId, automationId: AutomationId) =>
  [...automationsKey(organizationId), "runs", automationId] as const;

const runStepsKey = (
  organizationId: OrganizationId,
  automationId: AutomationId,
  runId: AutomationRunId
) =>
  [
    ...automationsKey(organizationId),
    "run-steps",
    automationId,
    runId,
  ] as const;

const messageFromError = (error: Error, fallback: string) => {
  if (
    Predicate.hasProperty(error, "message") &&
    Predicate.isString(error.message) &&
    error.message.trim() !== ""
  ) {
    return error.message;
  }

  return fallback;
};

/** Maps Automation API errors to plain-English UI messages. */
export const automationErrorMessage = (error: Error, fallback: string) =>
  matchApiError(error, {
    fallback,
    overrides: {
      AutomationArchived:
        "This automation is archived and read-only. Duplicate it to make changes.",
      AutomationInvalidDefinition: (err) =>
        messageFromError(
          err,
          "This automation flow has an invalid step setup."
        ),
      AutomationNotActive: "Only an active automation can be paused.",
      AutomationNotDraft:
        "Only a draft automation that has never been published can be deleted. Archive it instead.",
      AutomationNotFound:
        "This automation no longer exists. Someone may have already deleted it.",
      AutomationNotPaused: "Only a paused automation can be resumed.",
      AutomationNotPublishable: (err) =>
        messageFromError(
          err,
          "Add at least one step before publishing this automation."
        ),
      AutomationRunNotFound: "This automation run could not be found.",
      AutomationVersionNotFound: "That automation version could not be found.",
      ContactFieldNotFound:
        "One of the referenced contact fields no longer exists.",
      ContactNotFound: "This contact no longer exists.",
      DnsLookupFailed:
        "Mailquilt could not verify your sending domain DNS records right now. Try again shortly.",
      InsufficientScope:
        "You don’t have permission to change automations in this organization.",
      ListNotFound: "The referenced list no longer exists.",
      OrganizationNotFound: "This organization is no longer available.",
      PostalAddressRequired:
        "Add a postal address in Organization settings before publishing an automation that sends email.",
      ProviderConnectionNotFound:
        "The selected provider connection no longer exists. Pick another connection or use the organization default.",
      SendingDomainNotReady:
        "A sending domain used by a Send email step cannot send yet. Check its DNS records under Domains.",
      SendingDomainRequired:
        "Add and verify the sending domain for each Send email step under Domains before publishing.",
      TagNotFound: "One of the referenced tags no longer exists.",
    },
  });

/** Lists every Automation in the Organization. */
export const useAutomations = (
  organizationId: OrganizationId,
  options?: {
    readonly enabled?: boolean;
    readonly refetchOnWindowFocus?: boolean;
    readonly retryWhenFailed?: boolean;
    readonly staleTime?: number;
  }
) => {
  const baseOptions = {
    enabled: options?.enabled ?? true,
    queryFn: ({ signal }: { readonly signal: AbortSignal }) =>
      callApi(
        (client) => client.automations.list({ params: { organizationId } }),
        signal
      ),
    queryKey: listKey(organizationId),
    refetchOnWindowFocus: options?.refetchOnWindowFocus ?? true,
    staleTime: options?.staleTime,
  };

  return useQuery(
    options?.retryWhenFailed === false
      ? { ...baseOptions, retry: false }
      : baseOptions
  );
};

/** Shared query options for one Automation with its draft and latest published version, or `null` when missing. */
export const automationQueryOptions = (
  organizationId: OrganizationId,
  automationId: AutomationId
) =>
  queryOptions({
    queryFn: ({ signal }) =>
      callApi(
        (client) =>
          client.automations
            .get({ params: { automationId, organizationId } })
            .pipe(
              Effect.catchTag("AutomationNotFound", () => Effect.succeed(null))
            ),
        signal
      ),
    queryKey: automationKey(organizationId, automationId),
  });

/** Fetches one Automation with its editable draft and latest published version, or `null` when missing. */
export const useAutomation = (
  organizationId: OrganizationId,
  automationId: AutomationId
) => useQuery(automationQueryOptions(organizationId, automationId));

const summaryFromAutomation = (automation: Automation) => {
  const effectiveTrigger =
    automation.status === "active" && automation.publishedVersion !== null
      ? automation.publishedVersion.trigger
      : automation.draftDefinition.trigger;

  return {
    createdAt: automation.createdAt,
    id: automation.id,
    name: automation.name,
    providerConnectionId: automation.providerConnectionId,
    publishedVersionId: automation.publishedVersionId,
    publishedVersionNumber: automation.publishedVersion?.versionNumber ?? null,
    status: automation.status,
    triggerKind: automation.draftDefinition.trigger.kind,
    triggerUrl:
      effectiveTrigger.kind === "link_clicked" ? effectiveTrigger.url : null,
    updatedAt: automation.updatedAt,
  } satisfies AutomationSummary;
};

const syncAutomationCache = async (
  queryClient: ReturnType<typeof useQueryClient>,
  organizationId: OrganizationId,
  automation: Automation
) => {
  await updateQueryData<Automation | null>(
    queryClient,
    automationKey(organizationId, automation.id),
    automation
  );

  await updateQueryData<readonly AutomationSummary[]>(
    queryClient,
    listKey(organizationId),
    (cached) => {
      if (cached === undefined) {
        return cached;
      }

      const nextSummary = summaryFromAutomation(automation);
      const exists = cached.some((item) => item.id === automation.id);

      return exists
        ? cached.map((item) => (item.id === automation.id ? nextSummary : item))
        : [nextSummary, ...cached];
    }
  );

  void queryClient.invalidateQueries({ queryKey: listKey(organizationId) });
  queryClient.removeQueries({
    queryKey: [...automationsKey(organizationId), "simulate", automation.id],
  });
};

/** Creates a new draft Automation in the Organization. */
export const useCreateAutomation = (organizationId: OrganizationId) => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (payload: AutomationDraft) =>
      callApi((client) =>
        client.automations.create({ params: { organizationId }, payload })
      ),
    onSuccess: async (created) => {
      await syncAutomationCache(queryClient, organizationId, created);
      invalidateSidebarCounts(queryClient, organizationId);
    },
  });
};

/** Updates an Automation's editable draft without affecting live Runs. */
export const useUpdateAutomation = (
  organizationId: OrganizationId,
  automationId: AutomationId
) => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (payload: AutomationDraft) =>
      callApi((client) =>
        client.automations.update({
          params: { automationId, organizationId },
          payload,
        })
      ),
    onSuccess: (updated) =>
      syncAutomationCache(queryClient, organizationId, updated),
  });
};

/** Publishes an Automation's current draft as a new immutable version. */
export const usePublishAutomation = (
  organizationId: OrganizationId,
  automationId: AutomationId
) => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: () =>
      callApi((client) =>
        client.automations.publish({
          params: { automationId, organizationId },
        })
      ),
    onSuccess: async (published) => {
      await syncAutomationCache(queryClient, organizationId, published);
      void queryClient.invalidateQueries({
        queryKey: [
          ...automationsKey(organizationId),
          "step-counts",
          automationId,
        ],
      });
    },
  });
};

/** Pauses an active Automation. */
export const usePauseAutomation = (organizationId: OrganizationId) => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (automationId: AutomationId) =>
      callApi((client) =>
        client.automations.pause({ params: { automationId, organizationId } })
      ),
    onSuccess: async (paused) => {
      await syncAutomationCache(queryClient, organizationId, paused);
      void queryClient.invalidateQueries({
        queryKey: runsKey(organizationId, paused.id),
      });
    },
  });
};

/** Resumes a paused Automation. */
export const useResumeAutomation = (organizationId: OrganizationId) => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (automationId: AutomationId) =>
      callApi((client) =>
        client.automations.resume({ params: { automationId, organizationId } })
      ),
    onSuccess: async (resumed) => {
      await syncAutomationCache(queryClient, organizationId, resumed);
      void queryClient.invalidateQueries({
        queryKey: runsKey(organizationId, resumed.id),
      });
    },
  });
};

/** Permanently archives an Automation and exits waiting Runs. */
export const useArchiveAutomation = (organizationId: OrganizationId) => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (automationId: AutomationId) =>
      callApi((client) =>
        client.automations.archive({ params: { automationId, organizationId } })
      ),
    onSuccess: async (archived) => {
      await syncAutomationCache(queryClient, organizationId, archived);
      void queryClient.invalidateQueries({
        queryKey: runsKey(organizationId, archived.id),
      });
      void queryClient.invalidateQueries({
        queryKey: [
          ...automationsKey(organizationId),
          "step-counts",
          archived.id,
        ],
      });
      void queryClient.invalidateQueries({
        queryKey: [...automationsKey(organizationId), "run-steps", archived.id],
      });
    },
  });
};

/** Deletes a draft Automation that has never been published. */
export const useDeleteAutomation = (organizationId: OrganizationId) => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (automationId: AutomationId) =>
      callApi((client) =>
        client.automations
          .remove({ params: { automationId, organizationId } })
          .pipe(Effect.catchTag("AutomationNotFound", () => Effect.void))
      ),
    onSuccess: async (_data, deletedId) => {
      queryClient.removeQueries({
        queryKey: automationKey(organizationId, deletedId),
      });
      await updateQueryData<readonly AutomationSummary[]>(
        queryClient,
        listKey(organizationId),
        (cached) =>
          cached === undefined
            ? cached
            : cached.filter((item) => item.id !== deletedId)
      );
      void queryClient.invalidateQueries({ queryKey: listKey(organizationId) });
      invalidateSidebarCounts(queryClient, organizationId);
    },
  });
};

/** Live per-step aggregate counts for a published Automation version. */
export const useAutomationStepCounts = (
  organizationId: OrganizationId,
  automationId: AutomationId,
  versionId: AutomationVersionId | undefined,
  enabled: boolean
) =>
  useQuery({
    enabled,
    queryFn: ({ signal }) =>
      callApi(
        (client) =>
          client.automations.getStepCounts({
            params: { automationId, organizationId },
            query: versionId === undefined ? {} : { versionId },
          }),
        signal
      ),
    queryKey: stepCountsKey(organizationId, automationId, versionId),
  });

interface RunsQueryInput {
  readonly after?: AutomationRunId;
  readonly before?: AutomationRunId;
  readonly email?: string;
  readonly status?: AutomationRunStatus;
  readonly stepId?: StepId;
  readonly versionId?: AutomationVersionId;
}

interface CompactRunsQuery {
  after?: AutomationRunId;
  before?: AutomationRunId;
  email?: string;
  status?: AutomationRunStatus;
  stepId?: StepId;
  versionId?: AutomationVersionId;
}

const compactRunsQuery = (query: RunsQueryInput) => {
  const cleaned: CompactRunsQuery = {};

  if (query.after !== undefined) {
    cleaned.after = query.after;
  }

  if (query.before !== undefined) {
    cleaned.before = query.before;
  }

  if (query.email !== undefined) {
    cleaned.email = query.email;
  }

  if (query.status !== undefined) {
    cleaned.status = query.status;
  }

  if (query.stepId !== undefined) {
    cleaned.stepId = query.stepId;
  }

  if (query.versionId !== undefined) {
    cleaned.versionId = query.versionId;
  }

  return cleaned;
};

/** Cursor-paged Runs for an Automation, newest first. */
export const useAutomationRuns = (
  organizationId: OrganizationId,
  automationId: AutomationId,
  query: RunsQueryInput,
  enabled: boolean
) => {
  const cleaned = compactRunsQuery(query);

  return useQuery({
    enabled,
    placeholderData: keepPreviousData,
    queryFn: ({ signal }) =>
      callApi(
        (client) =>
          client.automations.listRuns({
            params: { automationId, organizationId },
            query: cleaned,
          }),
        signal
      ),
    queryKey: [...runsKey(organizationId, automationId), cleaned],
  });
};

/** Executed Step history for a single Automation Run. */
export const useAutomationRunSteps = (
  organizationId: OrganizationId,
  automationId: AutomationId,
  runId: AutomationRunId | undefined
) =>
  useQuery({
    enabled: runId !== undefined,
    queryFn: ({ signal }) => {
      if (runId === undefined) {
        return Promise.resolve([]);
      }

      return callApi(
        (client) =>
          client.automations.getRunSteps({
            params: { automationId, organizationId, runId },
          }),
        signal
      );
    },
    queryKey:
      runId === undefined
        ? [...automationsKey(organizationId), "run-steps", automationId, "none"]
        : runStepsKey(organizationId, automationId, runId),
  });

/** Sends a test copy of one Automation `send` step (with optional unsaved overrides). */
export const useTestSendAutomationStep = (
  organizationId: OrganizationId,
  automationId: AutomationId
) =>
  useMutation({
    mutationFn: (payload: typeof AutomationTestSendRequest.Type) =>
      callApi((client) =>
        client.automations.testSend({
          params: { automationId, organizationId },
          payload,
        })
      ),
  });

interface SimulateAutomationPayload {
  contactId: ContactId;
  eventProperties?: EventPropertiesRecord;
  goalEventMet?: boolean;
  version: "draft" | "live";
  waitForEventOutcome?: "matched" | "timeout";
}

/** Runs a read-only dry-run simulation of an Automation for one Contact. */
export const useSimulateAutomation = (
  organizationId: OrganizationId,
  automationId: AutomationId,
  contactId: ContactId | undefined,
  version: "draft" | "live",
  enabled: boolean,
  options?: {
    readonly eventProperties?: EventPropertiesRecord | undefined;
    readonly goalEventMet?: boolean | undefined;
    readonly waitForEventOutcome?: "matched" | "timeout" | undefined;
  }
) => {
  const eventPropertiesKey =
    options?.eventProperties === undefined
      ? ""
      : JSON.stringify(options.eventProperties);

  const goalEventMet = options?.goalEventMet ?? false;
  const waitForEventOutcome = options?.waitForEventOutcome ?? "timeout";

  return useQuery({
    enabled: enabled && contactId !== undefined,
    gcTime: 0,
    queryFn: ({ signal }) => {
      if (contactId === undefined) {
        return Promise.reject(new Error("Missing contact ID"));
      }

      const payload: SimulateAutomationPayload = { contactId, version };

      if (options?.eventProperties !== undefined) {
        payload.eventProperties = options.eventProperties;
      }

      if (goalEventMet) {
        payload.goalEventMet = true;
      }

      if (waitForEventOutcome === "matched") {
        payload.waitForEventOutcome = "matched";
      }

      return callApi(
        (client) =>
          client.automations.simulate({
            params: { automationId, organizationId },
            payload,
          }),
        signal
      );
    },
    queryKey: [
      ...automationsKey(organizationId),
      "simulate",
      automationId,
      contactId ?? "",
      version,
      eventPropertiesKey,
      goalEventMet,
      waitForEventOutcome,
    ],
    staleTime: 0,
  });
};

/** Distinct Contact Event names and top-level property keys observed in the Organization. */
export const useEventNames = (organizationId: OrganizationId, enabled = true) =>
  useQuery({
    enabled,
    queryFn: ({ signal }) =>
      callApi(
        (client) => client.events.listNames({ params: { organizationId } }),
        signal
      ),
    queryKey: ["organizations", organizationId, "events", "names"] as const,
  });

/** Clones an Automation into another Organization and invalidates the destination cache. */
export const useCloneAutomation = (organizationId: OrganizationId) => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({
      automationId,
      targetOrganizationId,
    }: {
      readonly automationId: AutomationId;
      readonly targetOrganizationId: OrganizationId;
    }) =>
      callApi((client) =>
        client.automations.clone({
          params: { automationId, organizationId },
          payload: { targetOrganizationId },
        })
      ),
    onSuccess: (result) => {
      void queryClient.invalidateQueries({
        queryKey: listKey(result.targetOrganizationId),
      });
      invalidateSidebarCounts(queryClient, result.targetOrganizationId);
    },
  });
};
