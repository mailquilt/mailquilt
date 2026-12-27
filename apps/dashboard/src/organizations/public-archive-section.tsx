import { Banner, Button, Input, LinkButton, Switch } from "@cloudflare/kumo";
import {
  hasRole,
  PublicArchiveDescription,
  PublicArchiveSlug,
  PublicArchiveTitle,
} from "@repo/domain";
import type { Organization } from "@repo/domain";
import { Option, Schema } from "effect";
import { useId, useRef, useState } from "react";

import { matchApiError } from "../api-errors.ts";
import { useSyncedDraft } from "../forms/use-synced-draft.ts";
import { ArrowSquareOutIcon, CopyIcon } from "../icons/icons.tsx";
import { BusyButton } from "../layout/busy-button.tsx";
import { SettingsSection } from "../layout/settings-section.tsx";
import { useConfirmationToast, useProblemToast } from "../layout/toast.tsx";
import { useUpdatePublicArchiveSettings } from "./organizations.tsx";

const decodeSlug = Schema.decodeUnknownOption(PublicArchiveSlug);
const decodeTitle = Schema.decodeUnknownOption(PublicArchiveTitle);
const decodeDescription = Schema.decodeUnknownOption(PublicArchiveDescription);

const archiveErrorMessage = (error: Error) =>
  matchApiError(error, {
    fallback:
      "Mailquilt couldn’t save the public archive settings. Check your connection, then try again.",
    overrides: {
      ArchiveSlugRequired:
        "Choose a URL slug before enabling the public web archive.",
      ArchiveSlugTaken:
        "That archive slug is already in use by another organization. Try a different slug.",
      BillingAccountReadOnly:
        "Your billing account is read-only, so archive settings can’t be changed right now.",
      InsufficientRole:
        "Only an organization owner or admin can configure the public web archive.",
    },
  });

const stripTrailingSlashes = (value: string) => {
  let end = value.length;

  while (end > 0 && value[end - 1] === "/") {
    end -= 1;
  }

  return value.slice(0, end);
};

const normalizePublicOrigin = (
  publicPagesOrigin: string | null | undefined
) => {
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

const CopyableUrlRow = ({
  label,
  onCopied,
  onCopyFailed,
  openHref,
  url,
}: {
  readonly label: string;
  readonly onCopied: () => void;
  readonly onCopyFailed: () => void;
  readonly openHref?: string | undefined;
  readonly url: string;
}) => {
  const handleCopy = () => {
    void (async () => {
      if (navigator.clipboard === undefined) {
        onCopyFailed();

        return;
      }

      try {
        await navigator.clipboard.writeText(url);
        onCopied();
      } catch {
        onCopyFailed();
      }
    })();
  };

  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-xs font-medium text-kumo-subtle">{label}</span>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <code className="mq-inline-mono min-w-0 flex-1 truncate rounded-md border border-kumo-hairline bg-kumo-recessed px-3 py-2 text-xs text-kumo-strong">
          {url}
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
            Copy
          </Button>
          {openHref === undefined ? null : (
            <LinkButton
              className="max-sm:h-11 max-sm:flex-1 max-sm:text-base pointer-coarse:h-11 pointer-coarse:text-base"
              href={openHref}
              icon={<ArrowSquareOutIcon />}
              rel="noopener noreferrer"
              size="sm"
              target="_blank"
              variant="secondary"
            >
              Open
            </LinkButton>
          )}
        </div>
      </div>
    </div>
  );
};

interface PublicArchiveDraft {
  readonly description: string;
  readonly enabled: boolean;
  readonly slug: string;
  readonly title: string;
}

const isSameArchiveDraft = (
  left: PublicArchiveDraft,
  right: PublicArchiveDraft
) =>
  left.enabled === right.enabled &&
  left.slug === right.slug &&
  left.title === right.title &&
  left.description === right.description;

const draftFromOrganization = (organization: Organization) =>
  ({
    description: organization.publicArchiveDescription ?? "",
    enabled: organization.publicArchiveEnabled,
    slug: organization.publicArchiveSlug ?? "",
    title: organization.publicArchiveTitle ?? "",
  }) satisfies PublicArchiveDraft;

const validatePublicArchiveDraft = (draft: PublicArchiveDraft) => {
  const trimmedSlug = draft.slug.trim().toLowerCase();
  const trimmedTitle = draft.title.trim();
  const trimmedDescription = draft.description.trim();

  if (draft.enabled && trimmedSlug.length === 0) {
    return {
      error: {
        field: "slug" as const,
        message: "Enter a URL slug before enabling the public archive.",
      },
      value: null,
    };
  }

  let validatedSlug: string | null = null;

  if (trimmedSlug.length > 0) {
    const slugResult = decodeSlug(trimmedSlug);

    if (Option.isNone(slugResult)) {
      return {
        error: {
          field: "slug" as const,
          message:
            "Use 3 to 63 lowercase letters, numbers, or hyphens (not a reserved route name).",
        },
        value: null,
      };
    }

    validatedSlug = slugResult.value;
  }

  let validatedTitle: string | null = null;

  if (trimmedTitle.length > 0) {
    const titleResult = decodeTitle(trimmedTitle);

    if (Option.isNone(titleResult)) {
      return {
        error: {
          field: "title" as const,
          message: "Archive title must be at most 120 characters.",
        },
        value: null,
      };
    }

    validatedTitle = titleResult.value;
  }

  let validatedDescription: string | null = null;

  if (trimmedDescription.length > 0) {
    const descResult = decodeDescription(trimmedDescription);

    if (Option.isNone(descResult)) {
      return {
        error: {
          field: "description" as const,
          message: "Archive description must be at most 300 characters.",
        },
        value: null,
      };
    }

    validatedDescription = descResult.value;
  }

  return {
    error: null,
    value: {
      description: validatedDescription,
      enabled: draft.enabled,
      slug: validatedSlug,
      title: validatedTitle,
    },
  };
};

const ArchiveMemberSummary = ({
  onCopied,
  onCopyFailed,
  organization,
  origin,
}: {
  readonly onCopied: (title: string) => void;
  readonly onCopyFailed: () => void;
  readonly organization: Organization;
  readonly origin: string;
}) => (
  <SettingsSection
    about="Publish selected sent campaigns to a server-rendered web archive with an RSS feed. Off by default."
    title="Public web archive"
  >
    <div className="flex flex-col gap-3">
      <p className="text-sm text-kumo-strong">
        {organization.publicArchiveEnabled
          ? `Enabled at /archive/${organization.publicArchiveSlug ?? ""}`
          : "Public web archive is turned off."}
      </p>
      {organization.publicArchiveEnabled &&
      organization.publicArchiveSlug !== null ? (
        <div className="flex flex-col gap-3">
          <CopyableUrlRow
            label="Public archive URL"
            onCopied={() => onCopied("Copied public archive URL")}
            onCopyFailed={onCopyFailed}
            openHref={`${origin}/archive/${organization.publicArchiveSlug}`}
            url={`${origin}/archive/${organization.publicArchiveSlug}`}
          />
          <CopyableUrlRow
            label="RSS 2.0 feed URL"
            onCopied={() => onCopied("Copied RSS feed URL")}
            onCopyFailed={onCopyFailed}
            url={`${origin}/archive/${organization.publicArchiveSlug}/rss.xml`}
          />
        </div>
      ) : null}
      <p className="text-sm text-kumo-subtle">
        Only an organization owner or admin can change public archive settings.
      </p>
    </div>
  </SettingsSection>
);

const ArchiveSlugPreviewCard = ({
  archiveUrl,
  onCopied,
  onCopyFailed,
  openHref,
  rssUrl,
}: {
  readonly archiveUrl: string | null;
  readonly onCopied: (title: string) => void;
  readonly onCopyFailed: () => void;
  readonly openHref: string | undefined;
  readonly rssUrl: string | null;
}) => {
  if (archiveUrl === null || rssUrl === null) {
    return null;
  }

  return (
    <div className="flex flex-col gap-3 rounded-lg border border-kumo-hairline bg-kumo-elevated p-4">
      <CopyableUrlRow
        label="Public archive URL"
        onCopied={() => onCopied("Copied public archive URL")}
        onCopyFailed={onCopyFailed}
        openHref={openHref}
        url={archiveUrl}
      />
      <CopyableUrlRow
        label="RSS 2.0 feed URL"
        onCopied={() => onCopied("Copied RSS feed URL")}
        onCopyFailed={onCopyFailed}
        url={rssUrl}
      />
    </div>
  );
};

const ArchiveFieldNote = ({
  error,
  errorId,
  helperId,
  helperText,
}: {
  readonly error: string | null;
  readonly errorId: string;
  readonly helperId?: string;
  readonly helperText?: React.ReactNode;
}) => {
  if (error !== null) {
    return (
      <p
        className="text-xs font-medium text-kumo-danger"
        id={errorId}
        role="alert"
      >
        {error}
      </p>
    );
  }

  if (helperText === undefined || helperId === undefined) {
    return null;
  }

  return (
    <p className="text-xs text-kumo-subtle" id={helperId}>
      {helperText}
    </p>
  );
};

/**
 * Organization Settings section configuring the opt-in server-rendered public
 * web archive (`/archive/:orgSlug`) and RSS 2.0 feed (`/archive/:orgSlug/rss.xml`).
 */
export const PublicArchiveSection = ({
  organization,
  publicPagesOrigin,
}: {
  readonly organization: Organization;
  readonly publicPagesOrigin?: string | null | undefined;
}) => {
  const canManage = hasRole(organization.role, "admin");
  const update = useUpdatePublicArchiveSettings(organization.id);
  const toasts = useConfirmationToast();
  const problemToast = useProblemToast("public-archive-copy");
  const formId = useId();
  const enableSwitchId = useId();
  const enableSwitchLabelId = useId();
  const slugInputId = useId();
  const slugLabelId = useId();
  const slugHelperId = useId();
  const slugErrorId = useId();
  const titleInputId = useId();
  const titleLabelId = useId();
  const titleErrorId = useId();
  const descriptionInputId = useId();
  const descriptionHelperId = useId();
  const descriptionErrorId = useId();
  const slugInputRef = useRef<HTMLInputElement>(null);
  const titleInputRef = useRef<HTMLInputElement>(null);
  const descriptionInputRef = useRef<HTMLTextAreaElement>(null);

  const reportCopyFailure = () => {
    problemToast.show({
      description: "Copy the URL from the box instead.",
      title: "Couldn’t copy URL",
    });
  };

  const synced = useSyncedDraft(draftFromOrganization(organization), {
    isEqual: isSameArchiveDraft,
    resetKey: organization.id,
  });

  const { description, enabled, slug, title } = synced.draft;

  const [validationError, setValidationError] = useState<{
    readonly field: "slug" | "title" | "description";
    readonly message: string;
  } | null>(null);

  const origin = normalizePublicOrigin(publicPagesOrigin);
  const normalizedPreviewSlug = slug.trim().toLowerCase();

  const archiveUrl =
    normalizedPreviewSlug.length > 0
      ? `${origin}/archive/${normalizedPreviewSlug}`
      : null;

  const rssUrl =
    normalizedPreviewSlug.length > 0
      ? `${origin}/archive/${normalizedPreviewSlug}/rss.xml`
      : null;

  if (!canManage) {
    return (
      <ArchiveMemberSummary
        onCopied={(label) => toasts.add({ title: label })}
        onCopyFailed={reportCopyFailure}
        organization={organization}
        origin={origin}
      />
    );
  }

  const focusValidationField = (field: "slug" | "title" | "description") => {
    if (field === "slug") {
      slugInputRef.current?.focus();

      return;
    }

    if (field === "title") {
      titleInputRef.current?.focus();

      return;
    }

    descriptionInputRef.current?.focus();
  };

  const handleSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    if (update.isPending) {
      return;
    }

    setValidationError(null);
    update.reset();

    const validated = validatePublicArchiveDraft(synced.draft);

    if (validated.error !== null) {
      setValidationError(validated.error);
      focusValidationField(validated.error.field);

      return;
    }

    update.mutate(validated.value, {
      onSuccess: (saved) => {
        synced.markSaved(draftFromOrganization(saved));
        toasts.add({
          title: saved.publicArchiveEnabled
            ? "Saved public archive settings"
            : "Disabled public web archive",
        });
      },
    });
  };

  const slugError =
    validationError?.field === "slug" ? validationError.message : null;

  const titleError =
    validationError?.field === "title" ? validationError.message : null;

  const descriptionError =
    validationError?.field === "description" ? validationError.message : null;

  const openHref =
    archiveUrl !== null &&
    organization.publicArchiveEnabled &&
    organization.publicArchiveSlug === normalizedPreviewSlug
      ? archiveUrl
      : undefined;

  return (
    <SettingsSection
      about="Publish selected sent campaigns to a server-rendered web archive with an RSS feed. Off by default; archived email HTML is isolated with Content-Security-Policy: sandbox."
      footer={
        <BusyButton
          busy={update.isPending}
          busyLabel="Saving…"
          form={formId}
          type="submit"
          variant="primary"
        >
          Save archive settings
        </BusyButton>
      }
      title="Public web archive"
    >
      <form
        className="flex flex-col gap-5"
        id={formId}
        noValidate
        onSubmit={handleSubmit}
      >
        <div className="flex items-start justify-between gap-4">
          <div className="flex flex-col gap-0.5">
            <label
              className="text-sm font-medium text-kumo-strong"
              htmlFor={enableSwitchId}
              id={enableSwitchLabelId}
            >
              Enable public web archive and RSS feed
            </label>
            <p className="text-xs text-kumo-subtle">
              Only sent campaigns you explicitly publish appear publicly.
            </p>
          </div>
          <div className="pt-0.5">
            <Switch
              aria-labelledby={enableSwitchLabelId}
              checked={enabled}
              id={enableSwitchId}
              onCheckedChange={(next) => {
                synced.setDraft((current) => ({
                  ...current,
                  enabled: Boolean(next),
                }));
                setValidationError(null);
              }}
            />
          </div>
        </div>

        <div className="flex flex-col gap-1.5">
          <label
            className="text-sm font-medium text-kumo-strong"
            htmlFor={slugInputId}
            id={slugLabelId}
          >
            Archive slug
          </label>
          <Input
            aria-describedby={slugError === null ? slugHelperId : slugErrorId}
            aria-invalid={slugError === null ? undefined : true}
            aria-labelledby={slugLabelId}
            autoCapitalize="none"
            autoComplete="off"
            autoCorrect="off"
            className="max-sm:h-11 max-sm:text-lg pointer-coarse:h-11 pointer-coarse:text-lg"
            id={slugInputId}
            onChange={(event) => {
              const nextValue = event.target.value;

              synced.setDraft((current) => ({
                ...current,
                slug: nextValue,
              }));
              setValidationError(null);
            }}
            placeholder="acme-dispatch"
            ref={slugInputRef}
            spellCheck={false}
            value={slug}
          />
          <ArchiveFieldNote
            error={slugError}
            errorId={slugErrorId}
            helperId={slugHelperId}
            helperText={
              <>
                3 to 63 lowercase letters, numbers, and hyphens. Published at{" "}
                <span className="mq-inline-mono">/archive/&lt;slug&gt;</span>.
              </>
            }
          />
        </div>

        <ArchiveSlugPreviewCard
          archiveUrl={archiveUrl}
          onCopied={(label) => toasts.add({ title: label })}
          onCopyFailed={reportCopyFailure}
          openHref={openHref}
          rssUrl={rssUrl}
        />

        <div className="flex flex-col gap-1.5">
          <label
            className="text-sm font-medium text-kumo-strong"
            htmlFor={titleInputId}
            id={titleLabelId}
          >
            Archive title (optional)
          </label>
          <Input
            aria-describedby={titleError === null ? undefined : titleErrorId}
            aria-invalid={titleError === null ? undefined : true}
            aria-labelledby={titleLabelId}
            className="max-sm:h-11 max-sm:text-lg pointer-coarse:h-11 pointer-coarse:text-lg"
            id={titleInputId}
            maxLength={120}
            onChange={(event) => {
              const nextValue = event.target.value;

              synced.setDraft((current) => ({
                ...current,
                title: nextValue,
              }));
              setValidationError(null);
            }}
            placeholder={organization.name}
            ref={titleInputRef}
            value={title}
          />
          <ArchiveFieldNote error={titleError} errorId={titleErrorId} />
        </div>

        <div className="flex flex-col gap-1.5">
          <label
            className="text-sm font-medium text-kumo-strong"
            htmlFor={descriptionInputId}
          >
            Archive description (optional)
          </label>
          <textarea
            aria-describedby={
              descriptionError === null
                ? descriptionHelperId
                : descriptionErrorId
            }
            aria-invalid={descriptionError === null ? undefined : true}
            className="min-h-20 w-full rounded-lg border-0 bg-kumo-control px-3 py-2 text-base text-kumo-strong ring ring-kumo-line outline-none placeholder:text-kumo-placeholder focus:ring-kumo-focus max-sm:text-lg pointer-coarse:text-lg"
            id={descriptionInputId}
            maxLength={300}
            onChange={(event) => {
              const nextValue = event.target.value;

              synced.setDraft((current) => ({
                ...current,
                description: nextValue,
              }));
              setValidationError(null);
            }}
            placeholder="Weekly product updates and release notes."
            ref={descriptionInputRef}
            value={description}
          />
          <ArchiveFieldNote
            error={descriptionError}
            errorId={descriptionErrorId}
            helperId={descriptionHelperId}
            helperText="Shown on the archive index page and in your RSS 2.0 channel description (up to 300 characters)."
          />
        </div>

        {update.isError ? (
          <Banner
            role="alert"
            title={archiveErrorMessage(update.error)}
            variant="error"
          />
        ) : null}
      </form>
    </SettingsSection>
  );
};
