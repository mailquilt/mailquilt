import { Banner, Switch } from "@cloudflare/kumo";
import { MAX_PUBLIC_TOPIC_DESCRIPTION_LENGTH } from "@repo/domain";
import type { List, Organization } from "@repo/domain";
import { useId, useLayoutEffect } from "react";

import { matchApiError } from "../../api-errors.ts";
import { useSyncedDraft } from "../../forms/use-synced-draft.ts";
import { useT } from "../../i18n/i18n-context.tsx";
import { BusyButton } from "../../layout/busy-button.tsx";
import { SettingsSection } from "../../layout/settings-section.tsx";
import { useConfirmationToast } from "../../layout/toast.tsx";
import { useUpdateList } from "../audience-api.ts";

interface PublicTopicDraft {
  readonly description: string;
  readonly enabled: boolean;
}

const draftsEqual = (left: PublicTopicDraft, right: PublicTopicDraft) =>
  left.enabled === right.enabled && left.description === right.description;

const saveTopicFailureMessage = (error: Error) =>
  matchApiError(error, {
    fallback:
      "Mailquilt couldn’t save public topic settings. Check your connection, then try again.",
    overrides: {
      InsufficientScope: "You don’t have permission to update list settings.",
      ListNotFound:
        "This list no longer exists. Reload the page, then try again.",
      OrganizationNotFound: "This organization is no longer available.",
    },
  });

/**
 * Configures whether a List is exposed as a public Topic on the recipient
 * Preference Center, together with an optional 300-character description.
 */
export const ListPublicTopicSection = ({
  list,
  onDirtyChange,
  organization,
}: {
  readonly list: List;
  readonly onDirtyChange?: (dirty: boolean) => void;
  readonly organization: Organization;
}) => {
  const t = useT("audience");
  const update = useUpdateList(organization.id, list.id);
  const toasts = useConfirmationToast();
  const formId = useId();
  const descriptionId = useId();
  const counterId = useId();

  const savedValue: PublicTopicDraft = {
    description: list.publicTopicDescription ?? "",
    enabled: list.publicTopicEnabled,
  };

  const synced = useSyncedDraft(savedValue, {
    isEqual: draftsEqual,
    resetKey: list.id,
  });

  useLayoutEffect(() => {
    onDirtyChange?.(synced.isDirty);
  }, [onDirtyChange, synced.isDirty]);

  useLayoutEffect(
    () => () => {
      onDirtyChange?.(false);
    },
    [onDirtyChange]
  );

  const handleSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    if (update.isPending) {
      return;
    }

    const trimmedDescription = synced.draft.description.trim();

    update.mutate(
      {
        publicTopicDescription:
          trimmedDescription.length === 0 ? null : trimmedDescription,
        publicTopicEnabled: synced.draft.enabled,
      },
      {
        onSuccess: (updated) => {
          synced.markSaved({
            description: updated.publicTopicDescription ?? "",
            enabled: updated.publicTopicEnabled,
          });
          toasts.add({ title: t("publicTopicSavedToast") });
        },
      }
    );
  };

  return (
    <SettingsSection
      about={t("publicTopicAbout")}
      footer={
        <BusyButton
          busy={update.isPending}
          busyLabel={t("publicTopicSavingButton")}
          form={formId}
          type="submit"
          variant="primary"
        >
          {t("publicTopicSaveButton")}
        </BusyButton>
      }
      title={t("publicTopicTitle")}
    >
      <form
        className="flex flex-col gap-5"
        id={formId}
        noValidate
        onSubmit={handleSubmit}
      >
        <Switch
          checked={synced.draft.enabled}
          label={t("publicTopicSwitchLabel")}
          onCheckedChange={(checked) => {
            if (update.isError) {
              update.reset();
            }

            synced.setDraft((current) => ({ ...current, enabled: checked }));
          }}
        />
        <div className="flex flex-col gap-1.5">
          <div className="flex items-baseline justify-between gap-2">
            <label
              className="text-base font-medium text-kumo-strong"
              htmlFor={descriptionId}
            >
              {t("publicTopicDescLabel")}
            </label>
            <span
              className="text-xs text-kumo-subtle tabular-nums"
              id={counterId}
            >
              {synced.draft.description.length} /{" "}
              {MAX_PUBLIC_TOPIC_DESCRIPTION_LENGTH}
            </span>
          </div>
          <textarea
            aria-describedby={counterId}
            className="min-h-22 w-full resize-y rounded-lg border border-kumo-line bg-kumo-control px-3 py-2 text-base text-kumo-strong placeholder:text-kumo-subtle focus-visible:outline-2 focus-visible:outline-kumo-focus max-sm:text-lg pointer-coarse:text-lg"
            id={descriptionId}
            maxLength={MAX_PUBLIC_TOPIC_DESCRIPTION_LENGTH}
            onChange={(event) => {
              if (update.isError) {
                update.reset();
              }

              const next = event.currentTarget.value.slice(
                0,
                MAX_PUBLIC_TOPIC_DESCRIPTION_LENGTH
              );

              synced.setDraft((current) => ({
                ...current,
                description: next,
              }));
            }}
            placeholder={t("publicTopicDescPlaceholder")}
            rows={3}
            value={synced.draft.description}
          />
          <p className="text-xs text-kumo-subtle">{t("publicTopicDescHelp")}</p>
        </div>
        {update.isError ? (
          <Banner
            role="alert"
            title={saveTopicFailureMessage(update.error)}
            variant="error"
          />
        ) : null}
      </form>
    </SettingsSection>
  );
};
