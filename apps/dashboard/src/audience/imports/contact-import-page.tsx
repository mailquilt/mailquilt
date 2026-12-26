import { Button, LinkButton } from "@cloudflare/kumo";
import { isLiveImportPlatform } from "@repo/domain";
import type {
  ContactImport,
  ContactImportId,
  ContactImportSourcePlatform,
  List,
  Organization,
} from "@repo/domain";
import { useEffect, useRef, useState } from "react";

import { isApiErrorTag } from "../../api-errors.ts";
import { loadingFirstTime } from "../../api.ts";
import { EmptyState, LoadFailed } from "../../layout/empty-state.tsx";
import { PageFrame } from "../../layout/page-frame.tsx";
import { PageHeader } from "../../layout/page-header.tsx";
import { PageAreaLoading } from "../../layout/page-states.tsx";
import {
  useContactFields,
  useContactImport,
  useLists,
  useSuppressionPage,
} from "../audience-api.ts";
import { formatCount, formatRows } from "../format.ts";
import {
  dismissSuppressionsReminder,
  EMPTY_SUPPRESSION_SEARCH,
  isSuppressionsReminderDismissed,
  platformOptionFor,
  SUPPRESSIONS_BANNER_QUERY_OPTIONS,
  SuppressionsFirstCallout,
} from "./contact-import/shared.tsx";
import { StepMapping } from "./contact-import/step-mapping.tsx";
import { StepProgress } from "./contact-import/step-progress.tsx";
import {
  RecentImportsCard,
  StepUpload,
} from "./contact-import/step-upload.tsx";

const shouldSubscribeImport = (
  activeImportId: ContactImportId | undefined,
  localJob: ContactImport | undefined
) =>
  activeImportId !== undefined &&
  (localJob?.id !== activeImportId ||
    localJob.status === "queued" ||
    localJob.status === "processing");

const resolveImportJob = (
  activeImportId: ContactImportId | undefined,
  queriedJob: ContactImport | undefined,
  localJob: ContactImport | undefined
) => {
  if (activeImportId === undefined) {
    return;
  }

  return queriedJob ?? (localJob?.id === activeImportId ? localJob : undefined);
};

const findSingleTargetList = (
  job: ContactImport | undefined,
  lists: readonly List[] | undefined
) =>
  job !== undefined && job.listIds.length === 1
    ? lists?.find((item) => item.id === job.listIds[0])
    : undefined;

const resolveImportStep = (
  activeImportId: ContactImportId | undefined,
  job: ContactImport | undefined
) => {
  if (activeImportId === undefined) {
    return "upload" as const;
  }

  if (job === undefined) {
    return "loading" as const;
  }

  if (job.status === "pending_mapping") {
    return "mapping" as const;
  }

  return "progress" as const;
};

const resolveVisibleImportStep = (
  currentStep: ReturnType<typeof resolveImportStep>,
  mappingReady: boolean
) => {
  if (currentStep === "upload") {
    return "upload" as const;
  }

  if (currentStep === "mapping") {
    return mappingReady ? ("mapping" as const) : undefined;
  }

  if (currentStep === "progress") {
    return "progress" as const;
  }
};

const useFocusHeadingOnStepChange = (
  visibleStep: ReturnType<typeof resolveVisibleImportStep>,
  headingRef: React.RefObject<HTMLHeadingElement | null>
) => {
  const previousStepRef = useRef<{
    value: ReturnType<typeof resolveVisibleImportStep>;
  }>({ value: undefined });

  useEffect(() => {
    if (visibleStep === undefined) {
      return;
    }

    const previous = previousStepRef.current.value;

    if (previous !== undefined && previous !== visibleStep) {
      headingRef.current?.focus();
    }

    previousStepRef.current.value = visibleStep;
  }, [headingRef, visibleStep]);
};

/**
 * Stepped 3-step guided platform contact importer (Design Pack C):
 * 1. Choose export source (Mailchimp, Klaviyo, Beehiiv, Brevo, Kit, Substack, Sendy, listmonk, Standard CSV) & upload file
 * 2. Review detected files/statuses, map columns & custom fields, pick target Lists, and toggle opt-out
 * 3. Watch background batch progress and inspect flush hairline summary counts + paginated skipped rows
 */
export const ContactImportPage = ({
  importId: routeImportId,
  onImportIdChange,
  organization,
}: {
  readonly importId?: ContactImportId;
  readonly onImportIdChange?: (importId: ContactImportId | undefined) => void;
  readonly organization: Organization;
}) => {
  const listsQuery = useLists(organization.id);
  const customFieldsQuery = useContactFields(organization.id);

  const [selectedPlatform, setSelectedPlatform] =
    useState<ContactImportSourcePlatform>("mailchimp");

  const [importMode, setImportMode] = useState<"file" | "api">("file");

  const [localImportId, setLocalImportId] = useState<
    ContactImportId | undefined
  >(routeImportId);

  const [localJob, setLocalJob] = useState<ContactImport | undefined>();
  const [startingImport, setStartingImport] = useState(false);

  const [reminderDismissedFor, setReminderDismissedFor] = useState<
    ReadonlySet<string>
  >(() =>
    isSuppressionsReminderDismissed(organization.id)
      ? new Set([organization.id])
      : new Set()
  );

  const stepHeadingRef = useRef<HTMLHeadingElement>(null);

  const activeImportId =
    onImportIdChange === undefined ? localImportId : routeImportId;

  const suppressionsQuery = useSuppressionPage(
    organization.id,
    EMPTY_SUPPRESSION_SEARCH,
    {
      enabled: activeImportId === undefined,
      ...SUPPRESSIONS_BANNER_QUERY_OPTIONS,
    }
  );

  const shouldSubscribeToImport = shouldSubscribeImport(
    activeImportId,
    localJob
  );

  const activeImportQuery = useContactImport(
    organization.id,
    shouldSubscribeToImport ? activeImportId : undefined
  );

  const setActiveImportId = (next: ContactImportId | undefined) => {
    setLocalImportId(next);
    onImportIdChange?.(next);
  };

  const handleUploaded = (job: ContactImport) => {
    setLocalJob(job);
    setActiveImportId(job.id);
  };

  const handleStarted = (started: ContactImport) => {
    setLocalJob(started);
    setActiveImportId(started.id);
  };

  const clearImport = () => {
    setLocalJob(undefined);
    setActiveImportId(undefined);
  };

  const job = resolveImportJob(
    activeImportId,
    activeImportQuery.data,
    localJob
  );

  const currentStep = resolveImportStep(activeImportId, job);

  const mappingReady =
    listsQuery.data !== undefined && customFieldsQuery.data !== undefined;

  const visibleStep = resolveVisibleImportStep(currentStep, mappingReady);

  useFocusHeadingOnStepChange(visibleStep, stepHeadingRef);

  const activePlatform = platformOptionFor(
    job?.sourcePlatform ?? selectedPlatform
  );

  const singleTargetList = findSingleTargetList(job, listsQuery.data);

  const titleFor = () => {
    if (currentStep === "mapping" && job !== undefined) {
      return job.sourcePlatform === "csv"
        ? "Review CSV import"
        : `Review ${activePlatform.name} import`;
    }

    if (currentStep === "progress" && job !== undefined) {
      if (job.status === "completed") {
        return job.sourcePlatform === "csv"
          ? "Import complete"
          : `${activePlatform.name} import complete`;
      }

      if (job.status === "failed") {
        return "Import failed";
      }

      return job.sourcePlatform === "csv"
        ? "Importing contacts"
        : `Importing ${activePlatform.name} contacts`;
    }

    return "Import contacts";
  };

  const descriptionFor = () => {
    if (currentStep === "upload") {
      return "Bring contacts from another email platform or upload a standard CSV.";
    }

    if (currentStep === "mapping" && job !== undefined) {
      const name = job.filename ?? "Uploaded file";

      if (job.sourceFiles.length > 0) {
        const fileWord = job.sourceFiles.length === 1 ? "file" : "files";

        return `${name} (${formatRows(job.totalRows)} across ${formatCount(job.sourceFiles.length)} matched ${fileWord})`;
      }

      return `${name} (${formatRows(job.totalRows)} detected)`;
    }

    if (job?.status === "completed") {
      if (singleTargetList !== undefined) {
        return `Imported into ${singleTargetList.name}.`;
      }

      if (job.listIds.length > 1) {
        return `Imported into ${formatCount(job.listIds.length)} lists.`;
      }

      return `Finished importing ${job.filename ?? "uploaded file"}.`;
    }

    if (job?.status === "failed") {
      return `Import stopped before finishing ${job.filename ?? "uploaded file"}.`;
    }

    return "Processing rows in background batches of 2,000. You can leave this page safely.";
  };

  const headerActions = () => {
    if (currentStep === "mapping" && job !== undefined) {
      return (
        <Button
          disabled={startingImport}
          onClick={clearImport}
          type="button"
          variant="secondary"
        >
          Change file
        </Button>
      );
    }

    if (
      currentStep === "progress" &&
      job !== undefined &&
      (job.status === "completed" || job.status === "failed")
    ) {
      return (
        <>
          <Button onClick={clearImport} type="button" variant="secondary">
            Import another file
          </Button>
          <LinkButton
            className="max-w-full min-w-0"
            href={
              singleTargetList === undefined
                ? "/contacts"
                : `/lists/${singleTargetList.id}`
            }
            variant="primary"
          >
            <span className="truncate">
              {singleTargetList === undefined
                ? "View contacts"
                : `View ${singleTargetList.name}`}
            </span>
          </LinkButton>
        </>
      );
    }
  };

  const retryMappingDependencies = () => {
    if (listsQuery.isError) {
      listsQuery.refetch();
    }

    if (customFieldsQuery.isError) {
      customFieldsQuery.refetch();
    }
  };

  const handleOpenRecentImport = (importId: ContactImportId) => {
    setLocalJob(undefined);
    setActiveImportId(importId);
  };

  const body = () => {
    if (activeImportId === undefined) {
      return (
        <div className="flex flex-col">
          <StepUpload
            headingRef={stepHeadingRef}
            importMode={importMode}
            onImportModeChange={setImportMode}
            onSelectPlatform={setSelectedPlatform}
            onUploaded={handleUploaded}
            organization={organization}
            selectedPlatform={selectedPlatform}
          />
          <RecentImportsCard
            onOpenImport={handleOpenRecentImport}
            organization={organization}
          />
        </div>
      );
    }

    if (job === undefined) {
      if (
        activeImportQuery.isError &&
        isApiErrorTag(activeImportQuery.error, "ContactImportNotFound")
      ) {
        return (
          <EmptyState
            actions={
              <Button onClick={clearImport} variant="secondary">
                Start a new import
              </Button>
            }
            description="It may have expired or belong to another organization."
            title="That import wasn’t found"
          />
        );
      }

      return (
        <LoadFailed
          onRetry={() => activeImportQuery.refetch()}
          retrying={activeImportQuery.isFetching}
          title="This import didn’t load"
        />
      );
    }

    if (job.status === "pending_mapping") {
      if (loadingFirstTime(listsQuery) || loadingFirstTime(customFieldsQuery)) {
        return <PageAreaLoading label="Loading import options" />;
      }

      if (
        listsQuery.data === undefined ||
        customFieldsQuery.data === undefined
      ) {
        return (
          <LoadFailed
            onRetry={retryMappingDependencies}
            retrying={listsQuery.isFetching || customFieldsQuery.isFetching}
            title="Import options didn’t load"
          />
        );
      }

      return (
        <StepMapping
          customFields={customFieldsQuery.data}
          headingRef={stepHeadingRef}
          job={job}
          key={job.id}
          lists={listsQuery.data}
          onCancel={clearImport}
          onStarted={handleStarted}
          onStartingChange={setStartingImport}
          organization={organization}
        />
      );
    }

    return (
      <StepProgress
        headingRef={stepHeadingRef}
        importId={job.id}
        initialJob={job}
        key={job.id}
        organization={organization}
      />
    );
  };

  if (
    activeImportId !== undefined &&
    job === undefined &&
    loadingFirstTime(activeImportQuery)
  ) {
    return <PageAreaLoading label="Loading import" />;
  }

  const effectiveImportMode = isLiveImportPlatform(selectedPlatform)
    ? importMode
    : "file";

  const showSuppressionsCallout =
    currentStep === "upload" &&
    selectedPlatform !== "mailchimp" &&
    effectiveImportMode !== "api" &&
    suppressionsQuery.data !== undefined &&
    suppressionsQuery.data.total === 0 &&
    !reminderDismissedFor.has(organization.id) &&
    !isSuppressionsReminderDismissed(organization.id);

  const handleDismissSuppressionsReminder = () => {
    dismissSuppressionsReminder(organization.id);
    setReminderDismissedFor((current) => {
      const next = new Set(current);
      next.add(organization.id);

      return next;
    });
    stepHeadingRef.current?.focus();
  };

  return (
    <PageFrame>
      <div className="mq-capped">
        <PageHeader
          actions={headerActions()}
          crumbs={[{ href: "/contacts", label: "Contacts" }]}
          description={descriptionFor()}
          title={titleFor()}
          titleRunsToActions
        />
        {showSuppressionsCallout ? (
          <SuppressionsFirstCallout
            onDismiss={handleDismissSuppressionsReminder}
          />
        ) : null}
        <div className="mq-step-enter" key={visibleStep ?? "loading"}>
          {body()}
        </div>
      </div>
    </PageFrame>
  );
};
