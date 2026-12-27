import {
  Banner,
  Button,
  Input,
  Link,
  LinkButton,
  Switch,
} from "@cloudflare/kumo";
import { CampaignArchiveSlug, hasRole } from "@repo/domain";
import type { Campaign, Organization } from "@repo/domain";
import { Option, Schema } from "effect";
import { useId, useState } from "react";

import { matchApiError } from "../api-errors.ts";
import { useSyncedDraft } from "../forms/use-synced-draft.ts";
import { ArrowSquareOutIcon, CopyIcon } from "../icons/icons.tsx";
import { BusyButton } from "../layout/busy-button.tsx";
import { SettingsSection } from "../layout/settings-section.tsx";
import { useConfirmationToast } from "../layout/toast.tsx";
import { useUpdateCampaignArchive } from "./campaigns-api.ts";

const decodeIssueSlug = Schema.decodeUnknownOption(CampaignArchiveSlug);

const campaignArchiveErrorMessage = (error: Error) =>
  matchApiError(error, {
    fallback:
      "Mailquilt couldn’t update the archive status for this campaign. Try again.",
    overrides: {
      ArchiveSlugTaken:
        "Another campaign in this organization already uses that issue slug. Pick a different slug.",
      BillingAccountReadOnly:
        "Your billing account is read-only, so campaign archive settings can’t be changed right now.",
    },
  });

const stripTrailingSlashes = (value: string) => {
  let end = value.length;

  while (end > 0 && value[end - 1] === "/") {
    end -= 1;
  }

  return value.slice(0, end);
};

const normalizeOrigin = (publicPagesOrigin: string | null | undefined) => {
  if (
    publicPagesOrigin !== undefined &&
    publicPagesOrigin !== null &&
    publicPagesOrigin.length > 0
  ) {
    return stripTrailingSlashes(publicPagesOrigin);
  }

  if (typeof window !== "undefined" && window.location.origin.length > 0) {
    return stripTrailingSlashes(window.location.origin);
  }

  return "";
};

interface CampaignArchiveDraft {
  readonly published: boolean;
  readonly slug: string;
}

const isSameCampaignArchiveDraft = (
  left: CampaignArchiveDraft,
  right: CampaignArchiveDraft
) => left.published === right.published && left.slug === right.slug;

const draftFromCampaign = (campaign: Campaign) =>
  ({
    published: campaign.publishedToArchive,
    slug: campaign.archiveSlug ?? "",
  }) satisfies CampaignArchiveDraft;

/**
 * Campaign detail section toggling public web archive visibility and optional
 * custom issue slug, with a copyable live issue URL once published and sent.
 */
export const CampaignArchiveSection = ({
  campaign,
  organization,
  publicPagesOrigin,
}: {
  readonly campaign: Campaign;
  readonly organization: Organization;
  readonly publicPagesOrigin?: string | null | undefined;
}) => {
  const update = useUpdateCampaignArchive(organization.id, campaign.id);
  const toasts = useConfirmationToast();
  const formId = useId();
  const publishSwitchId = useId();
  const publishSwitchLabelId = useId();
  const slugId = useId();
  const slugLabelId = useId();
  const slugErrorId = useId();
  const canManageOrg = hasRole(organization.role, "admin");

  const synced = useSyncedDraft(draftFromCampaign(campaign), {
    isEqual: isSameCampaignArchiveDraft,
    resetKey: campaign.id,
  });

  const { published, slug } = synced.draft;
  const [validationError, setValidationError] = useState<string | null>(null);

  const origin = normalizeOrigin(publicPagesOrigin);

  const orgArchiveReady =
    organization.publicArchiveEnabled &&
    organization.publicArchiveSlug !== null;

  const liveIssueUrl =
    orgArchiveReady &&
    campaign.status === "sent" &&
    campaign.publishedToArchive &&
    campaign.archiveSlug !== null
      ? `${origin}/archive/${organization.publicArchiveSlug}/${campaign.archiveSlug}`
      : null;

  const handleCopy = () => {
    if (liveIssueUrl === null) {
      return;
    }

    void (async () => {
      if (navigator.clipboard === undefined) {
        toasts.add({
          description: "Your browser blocked clipboard access.",
          title: "Couldn’t copy public issue URL",
        });

        return;
      }

      try {
        await navigator.clipboard.writeText(liveIssueUrl);
        toasts.add({ title: "Copied public issue URL" });
      } catch {
        toasts.add({
          description: "Your browser blocked clipboard access.",
          title: "Couldn’t copy public issue URL",
        });
      }
    })();
  };

  const handleSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    if (update.isPending) {
      return;
    }

    setValidationError(null);
    update.reset();

    const trimmedSlug = slug.trim().toLowerCase();
    let validatedSlug: string | null | undefined;

    if (trimmedSlug.length > 0) {
      const parsed = decodeIssueSlug(trimmedSlug);

      if (Option.isNone(parsed)) {
        setValidationError(
          "Issue slug must be 3 to 63 lowercase letters, numbers, or hyphens."
        );

        return;
      }

      validatedSlug = parsed.value;
    } else if (campaign.archiveSlug !== null) {
      validatedSlug = null;
    }

    update.mutate(
      validatedSlug === undefined
        ? { publishedToArchive: published }
        : { archiveSlug: validatedSlug, publishedToArchive: published },
      {
        onSuccess: (saved) => {
          synced.markSaved(draftFromCampaign(saved));
          toasts.add({
            title: saved.publishedToArchive
              ? "Published campaign to public web archive"
              : "Removed campaign from public web archive",
          });
        },
      }
    );
  };

  const about =
    campaign.status === "sent"
      ? "Share this sent campaign on your organization’s public archive page and RSS feed."
      : "Turn this on to publish the issue automatically to your public archive once it finishes sending.";

  return (
    <SettingsSection
      about={about}
      footer={
        <BusyButton
          busy={update.isPending}
          busyLabel="Saving…"
          form={formId}
          type="submit"
          variant="secondary"
        >
          Save archive setting
        </BusyButton>
      }
      title="Public web archive"
    >
      <form
        className="flex flex-col gap-4"
        id={formId}
        noValidate
        onSubmit={handleSubmit}
      >
        {orgArchiveReady ? null : (
          <p className="text-sm text-kumo-subtle">
            Your organization’s public web archive is currently off.{" "}
            {canManageOrg ? (
              <Link className="font-medium underline" href="/settings">
                Enable it in Organization settings
              </Link>
            ) : (
              "Ask an organization admin or owner to enable it in Settings."
            )}
          </p>
        )}

        <div className="flex items-start justify-between gap-4">
          <label
            className="text-sm font-medium text-kumo-strong"
            htmlFor={publishSwitchId}
            id={publishSwitchLabelId}
          >
            {campaign.status === "sent"
              ? "Publish this issue to the public web archive"
              : "Publish automatically to the public web archive after sending"}
          </label>
          <div className="pt-0.5">
            <Switch
              aria-labelledby={publishSwitchLabelId}
              checked={published}
              id={publishSwitchId}
              onCheckedChange={(next) => {
                synced.setDraft((current) => ({
                  ...current,
                  published: Boolean(next),
                }));
                setValidationError(null);
              }}
            />
          </div>
        </div>

        <div className="flex flex-col gap-1.5">
          <label
            className="text-sm font-medium text-kumo-strong"
            htmlFor={slugId}
            id={slugLabelId}
          >
            Issue slug (optional)
          </label>
          <Input
            aria-describedby={
              validationError === null ? undefined : slugErrorId
            }
            aria-errormessage={
              validationError === null ? undefined : slugErrorId
            }
            aria-invalid={validationError === null ? undefined : true}
            aria-labelledby={slugLabelId}
            autoCapitalize="none"
            autoComplete="off"
            autoCorrect="off"
            className="max-sm:h-11 max-sm:text-lg pointer-coarse:h-11 pointer-coarse:text-lg"
            id={slugId}
            onChange={(event) => {
              const nextValue = event.target.value;

              synced.setDraft((current) => ({
                ...current,
                slug: nextValue,
              }));
              setValidationError(null);
            }}
            placeholder="Auto-generated from subject when blank"
            spellCheck={false}
            value={slug}
          />
        </div>

        {liveIssueUrl === null ? null : (
          <div className="flex flex-col gap-2 rounded-lg border border-kumo-hairline bg-kumo-elevated p-3.5">
            <span className="text-xs font-medium text-kumo-subtle">
              Public issue URL
            </span>
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <code className="mq-inline-mono min-w-0 flex-1 truncate rounded-md border border-kumo-hairline bg-kumo-recessed px-3 py-2 text-xs text-kumo-strong">
                {liveIssueUrl}
              </code>
              <div className="flex items-center gap-2">
                <Button
                  className="max-sm:h-11 max-sm:flex-1 max-sm:text-base pointer-coarse:h-11 pointer-coarse:text-base"
                  icon={<CopyIcon />}
                  onClick={handleCopy}
                  size="sm"
                  type="button"
                  variant="secondary"
                >
                  Copy URL
                </Button>
                <LinkButton
                  className="max-sm:h-11 max-sm:flex-1 max-sm:text-base pointer-coarse:h-11 pointer-coarse:text-base"
                  href={liveIssueUrl}
                  icon={<ArrowSquareOutIcon />}
                  rel="noopener noreferrer"
                  size="sm"
                  target="_blank"
                  variant="secondary"
                >
                  Open
                </LinkButton>
              </div>
            </div>
          </div>
        )}

        {validationError === null ? null : (
          <div id={slugErrorId}>
            <Banner role="alert" title={validationError} variant="error" />
          </div>
        )}

        {update.isError ? (
          <Banner
            role="alert"
            title={campaignArchiveErrorMessage(update.error)}
            variant="error"
          />
        ) : null}
      </form>
    </SettingsSection>
  );
};
