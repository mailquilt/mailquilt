import { Button, Input } from "@cloudflare/kumo";
import { TemplateVersionNote } from "@repo/domain";
import type {
  Organization,
  Template,
  TemplateVersionId,
  TemplateVersionSummary,
} from "@repo/domain";
import { DateTime, Result, Schema } from "effect";
import { useId, useRef, useState } from "react";

import { matchApiError } from "../api-errors.ts";
import { SquareChip } from "../brand/quilt-block.tsx";
import { ActionDialog } from "../layout/action-dialog.tsx";
import { LoadFailed, PatchLoader } from "../layout/empty-state.tsx";
import {
  BANNER_SINGLE_ACTION_CLASS,
  NoticeBanner,
} from "../layout/notice-banner.tsx";
import { CardRadioGroup, Radio } from "../layout/radio.tsx";
import {
  useRollbackTemplateVersion,
  useTemplateVersions,
} from "./templates-api.ts";

const decodeNote = Schema.decodeUnknownResult(TemplateVersionNote);

const formatVersionTimestamp = (dt: DateTime.Utc) =>
  new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(DateTime.toDateUtc(dt));

/** Whether an API failure is a `409 TemplateRevisionConflict`. */
export const isTemplateRevisionConflict = (error: Error | null) =>
  error !== null &&
  "_tag" in error &&
  error._tag === "TemplateRevisionConflict";

const revisionConflictMessage = (error: Error) => {
  const current =
    "currentRevision" in error ? Number(error.currentRevision) : undefined;

  return current === undefined || Number.isNaN(current)
    ? "Someone else updated this template. Reload to review their changes before trying again."
    : `Someone else updated this template (now at revision ${current}). Reload to review their changes before trying again.`;
};

const publishErrorMessage = (error: Error | null) => {
  if (error === null) {
    return null;
  }

  return matchApiError(error, {
    fallback:
      "Mailquilt couldn’t publish this template. Check your connection, then try again.",
    overrides: {
      InvalidTemplateContent: (failure) => {
        const detail = "detail" in failure ? String(failure.detail) : "";

        return detail === "" ? "The template content isn’t valid." : detail;
      },
      TemplateNotFound: "This template was deleted, so it can’t be published.",
      TemplateRevisionConflict: revisionConflictMessage,
    },
  });
};

const rollbackErrorMessage = (error: Error | null) => {
  if (error === null) {
    return null;
  }

  return matchApiError(error, {
    fallback:
      "Mailquilt couldn’t restore that version. Check your connection, then try again.",
    overrides: {
      LockedRegionModificationNotAllowed: (failure) => {
        const detail = "detail" in failure ? String(failure.detail) : "";

        return detail === ""
          ? "Only organization admins and owners can restore a version that modifies locked brand regions."
          : detail;
      },
      TemplateNotFound: "This template was deleted, so it can’t be restored.",
      TemplateRevisionConflict: revisionConflictMessage,
      TemplateVersionNotFound: "That template version is no longer available.",
    },
  });
};

/** Outcome of `PublishTemplateDialog`'s `onPublish` callback. */
export type PublishTemplateResult =
  | { readonly ok: true }
  | { readonly message: string; readonly ok: false };

/**
 * Confirmation dialog for freezing the current Template draft into a new
 * immutable published version (`vN`) used by live Transactional Messages.
 */
export const PublishTemplateDialog = ({
  finalFocus,
  hasUnsavedDraftChanges,
  onExited,
  onOpenChange,
  onPublish,
  onReload,
  open,
  organization,
  template,
}: {
  readonly finalFocus: React.RefObject<HTMLElement | null>;
  readonly hasUnsavedDraftChanges: boolean;
  readonly onExited: () => void;
  readonly onOpenChange: (open: boolean) => void;
  readonly onPublish: (note: string | null) => Promise<PublishTemplateResult>;
  readonly onReload?: () => void;
  readonly open: boolean;
  readonly organization: Organization;
  readonly template: Template;
}) => {
  const formId = useId();
  const noteInputRef = useRef<HTMLInputElement | null>(null);
  const [note, setNote] = useState("");
  const [noteError, setNoteError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const [submitError, setSubmitError] = useState<{
    readonly isConflict: boolean;
    readonly message: string;
  } | null>(null);

  const nextVersionNumber = (template.publishedVersionNumber ?? 0) + 1;

  const handleSubmit = async () => {
    if (submitting) {
      return;
    }

    const trimmed = note.trim();
    let parsedNote: string | null = null;

    if (trimmed !== "") {
      const decoded = decodeNote(trimmed);

      if (Result.isFailure(decoded)) {
        setNoteError(
          decoded.failure.message.split("\n")[0] ?? "Enter a shorter note."
        );

        return;
      }

      parsedNote = decoded.success;
    }

    setNoteError(null);
    setSubmitError(null);
    setSubmitting(true);

    try {
      const result = await onPublish(parsedNote);

      if (!result.ok) {
        setSubmitting(false);
        setSubmitError({ isConflict: false, message: result.message });

        return;
      }

      setSubmitting(false);
      onOpenChange(false);
    } catch (error) {
      setSubmitting(false);
      const err = error instanceof Error ? error : null;

      setSubmitError({
        isConflict: isTemplateRevisionConflict(err),
        message:
          publishErrorMessage(err) ??
          "Mailquilt couldn’t publish this template. Check your connection, then try again.",
      });
    }
  };

  return (
    <ActionDialog
      actionLabel={
        hasUnsavedDraftChanges
          ? `Save and publish v${nextVersionNumber}`
          : `Publish v${nextVersionNumber}`
      }
      busy={submitting}
      description={`Freezes an immutable v${nextVersionNumber} snapshot for ${organization.name}. Live transactional sends will immediately use v${nextVersionNumber}, while future draft edits stay isolated until you publish again.`}
      dismissLabel="Cancel"
      finalFocus={finalFocus}
      formId={formId}
      initialFocus={noteInputRef}
      onExited={onExited}
      onOpenChange={onOpenChange}
      open={open}
      title={`Publish version ${nextVersionNumber}`}
    >
      <form
        className="flex flex-col gap-4"
        id={formId}
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          void handleSubmit();
        }}
      >
        <Input
          aria-invalid={noteError !== null}
          className="max-sm:h-11 max-sm:text-lg pointer-coarse:h-11 pointer-coarse:text-lg"
          description="Optional summary shown in version history."
          error={noteError ?? undefined}
          label="Version note (optional)"
          name="note"
          onValueChange={(value) => {
            setNote(value);

            if (noteError !== null) {
              setNoteError(null);
            }
          }}
          placeholder="Updated CTA copy and footer link"
          ref={noteInputRef}
          value={note}
        />
        {submitError === null ? null : (
          <NoticeBanner
            actions={
              submitError.isConflict && onReload !== undefined ? (
                <Button
                  className={BANNER_SINGLE_ACTION_CLASS}
                  disabled={submitting}
                  onClick={() => {
                    onOpenChange(false);
                    onReload();
                  }}
                  size="sm"
                  type="button"
                  variant="secondary"
                >
                  Reload template
                </Button>
              ) : undefined
            }
            role="alert"
            title={submitError.message}
            variant="error"
          />
        )}
      </form>
    </ActionDialog>
  );
};

type RollbackMode = "draft" | "publish";

/**
 * Confirmation dialog for rolling a Template back to a historical immutable
 * version, either copying into the draft or immediately publishing a new version.
 */
export const RollbackTemplateDialog = ({
  expectedRevision,
  finalFocus,
  hasUnsavedDraftChanges,
  onExited,
  onOpenChange,
  onReload,
  onRolledBack,
  open,
  organization,
  template,
  version,
}: {
  readonly expectedRevision?: number;
  readonly finalFocus: React.RefObject<HTMLElement | null>;
  readonly hasUnsavedDraftChanges: boolean;
  readonly onExited: () => void;
  readonly onOpenChange: (open: boolean) => void;
  readonly onReload?: () => void;
  readonly onRolledBack: (updated: Template, published: boolean) => void;
  readonly open: boolean;
  readonly organization: Organization;
  readonly template: Template;
  readonly version: TemplateVersionSummary | null;
}) => {
  const formId = useId();
  const [mode, setMode] = useState<RollbackMode>("draft");
  const rollback = useRollbackTemplateVersion(organization.id, template.id);
  const nextVersionNumber = (template.publishedVersionNumber ?? 0) + 1;

  const handleSubmit = () => {
    if (version === null || rollback.isPending) {
      return;
    }

    const publish = mode === "publish";

    rollback.mutate(
      {
        payload: {
          expectedRevision: expectedRevision ?? template.revision,
          publish,
        },
        versionId: version.id,
      },
      {
        onSuccess: (updated) => {
          onOpenChange(false);
          onRolledBack(updated, publish);
        },
      }
    );
  };

  const problem = rollbackErrorMessage(rollback.error);
  const isConflict = isTemplateRevisionConflict(rollback.error);

  return (
    <ActionDialog
      actionLabel={
        mode === "publish"
          ? `Restore and publish v${nextVersionNumber}`
          : "Restore to draft"
      }
      busy={rollback.isPending}
      description={
        version === null
          ? "Copy a historical published version back into this template."
          : `Restoring v${version.versionNumber} (${formatVersionTimestamp(version.createdAt)}) never modifies or deletes past versions.`
      }
      dismissLabel="Cancel"
      finalFocus={finalFocus}
      formId={formId}
      onExited={onExited}
      onOpenChange={onOpenChange}
      open={open}
      title={
        version === null
          ? "Restore version"
          : `Restore version ${version.versionNumber}?`
      }
    >
      <form
        className="flex flex-col gap-4"
        id={formId}
        onSubmit={(event) => {
          event.preventDefault();
          handleSubmit();
        }}
      >
        {hasUnsavedDraftChanges ? (
          <NoticeBanner
            description="Restoring this version will replace your unsaved edits in the editor."
            title="Unsaved draft edits will be replaced"
            variant="alert"
          />
        ) : null}
        <CardRadioGroup
          legend="How should this version be restored?"
          onValueChange={(value) => {
            if (value === "draft" || value === "publish") {
              setMode(value);
            }
          }}
          value={mode}
        >
          <Radio.Item
            description="Copies this version into the editor draft. Live transactional sends stay on the current published version."
            label="Restore to draft"
            value="draft"
          />
          <Radio.Item
            description={`Copies this version into the draft and immediately publishes v${nextVersionNumber} for live transactional sends.`}
            label={`Restore and publish v${nextVersionNumber}`}
            value="publish"
          />
        </CardRadioGroup>
        {problem === null ? null : (
          <NoticeBanner
            actions={
              isConflict && onReload !== undefined ? (
                <Button
                  className={BANNER_SINGLE_ACTION_CLASS}
                  disabled={rollback.isPending}
                  onClick={() => {
                    onOpenChange(false);
                    onReload();
                  }}
                  size="sm"
                  type="button"
                  variant="secondary"
                >
                  Reload template
                </Button>
              ) : undefined
            }
            role="alert"
            title={problem}
            variant="error"
          />
        )}
      </form>
    </ActionDialog>
  );
};

/**
 * Version history modal/sheet listing immutable published Template versions
 * newest first with timestamps, notes, variable counts, and 1-click Restore.
 */
export const VersionHistoryDialog = ({
  finalFocus,
  onExited,
  onOpenChange,
  onSelectRollback,
  open,
  organization,
  template,
}: {
  readonly finalFocus: React.RefObject<HTMLElement | null>;
  readonly onExited: () => void;
  readonly onOpenChange: (open: boolean) => void;
  readonly onSelectRollback: (version: TemplateVersionSummary) => void;
  readonly open: boolean;
  readonly organization: Organization;
  readonly template: Template;
}) => {
  const [cursor, setCursor] = useState<{
    readonly after?: TemplateVersionId;
    readonly before?: TemplateVersionId;
  }>({});

  const versionsQuery = useTemplateVersions(
    organization.id,
    template.id,
    cursor,
    { enabled: open }
  );

  let body: React.ReactNode;

  if (versionsQuery.isPending) {
    body = (
      <output
        aria-label="Loading version history"
        className="flex flex-col items-center justify-center gap-2 py-8"
      >
        <PatchLoader />
        <span className="text-sm text-kumo-subtle">
          Loading version history…
        </span>
      </output>
    );
  } else if (versionsQuery.isError || versionsQuery.data === undefined) {
    body = (
      <LoadFailed
        onRetry={() => versionsQuery.refetch()}
        retrying={versionsQuery.isFetching}
        title="Version history didn’t load"
      />
    );
  } else if (versionsQuery.data.versions.length === 0) {
    body = (
      <p className="rounded-lg border border-kumo-hairline bg-kumo-recessed/50 px-4 py-5 text-sm text-kumo-subtle">
        No published versions yet. Publish this template to create v1 and
        isolate live transactional sends from future draft edits.
      </p>
    );
  } else {
    const { next, previous, versions } = versionsQuery.data;

    body = (
      <div className="flex flex-col gap-3">
        <ul className="divide-y divide-kumo-hairline rounded-lg border border-kumo-hairline bg-kumo-base">
          {versions.map((version) => {
            const isLive = version.id === template.publishedVersionId;
            const variableCount = version.requiredVariables.length;

            return (
              <li
                className="flex flex-col gap-2 px-3.5 py-3 sm:flex-row sm:items-center sm:justify-between"
                key={version.id}
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium text-kumo-strong tabular-nums">
                      {`v${version.versionNumber}`}
                    </span>
                    {isLive ? (
                      <SquareChip tone="strong">Live</SquareChip>
                    ) : null}
                    <span className="text-xs text-kumo-subtle tabular-nums">
                      {formatVersionTimestamp(version.createdAt)}
                    </span>
                  </div>
                  {version.note === null ? null : (
                    <p className="mt-1 text-sm wrap-anywhere text-kumo-default">
                      {version.note}
                    </p>
                  )}
                  <p className="mt-1 text-xs text-kumo-subtle">
                    {variableCount === 0
                      ? "No required variables"
                      : `${variableCount} declared ${variableCount === 1 ? "variable" : "variables"}`}
                  </p>
                </div>
                <Button
                  aria-label={`Restore version ${version.versionNumber}`}
                  className="h-8 shrink-0 max-sm:h-11 max-sm:w-full max-sm:justify-center max-sm:text-base pointer-coarse:h-11 pointer-coarse:text-base"
                  onClick={() => onSelectRollback(version)}
                  size="sm"
                  type="button"
                  variant="secondary"
                >
                  Restore
                </Button>
              </li>
            );
          })}
        </ul>
        {previous === null && next === null ? null : (
          <div className="flex items-center justify-between gap-2">
            <Button
              className="h-8 max-sm:h-11 max-sm:text-base pointer-coarse:h-11 pointer-coarse:text-base"
              disabled={previous === null || versionsQuery.isFetching}
              onClick={() => {
                if (previous !== null) {
                  setCursor({ before: previous });
                }
              }}
              size="sm"
              type="button"
              variant="secondary"
            >
              Newer
            </Button>
            <Button
              className="h-8 max-sm:h-11 max-sm:text-base pointer-coarse:h-11 pointer-coarse:text-base"
              disabled={next === null || versionsQuery.isFetching}
              onClick={() => {
                if (next !== null) {
                  setCursor({ after: next });
                }
              }}
              size="sm"
              type="button"
              variant="secondary"
            >
              Older
            </Button>
          </div>
        )}
      </div>
    );
  }

  return (
    <ActionDialog
      busy={false}
      description="Each published version is immutable. Live transactional sends stay pinned to the Live version while you edit the draft."
      dismissLabel="Close"
      finalFocus={finalFocus}
      onExited={onExited}
      onOpenChange={onOpenChange}
      open={open}
      title="Version history"
    >
      {body}
    </ActionDialog>
  );
};
