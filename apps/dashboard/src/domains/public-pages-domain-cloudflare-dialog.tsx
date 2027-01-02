import { Banner, Button } from "@cloudflare/kumo";
import type { CloudflareDnsPreview, Organization } from "@repo/domain";
import { SendFailed } from "@repo/domain";
import { useId, useRef, useState } from "react";

import { matchApiError, rateLimitedMessage } from "../api-errors.ts";
import { SquareChip } from "../brand/quilt-block.tsx";
import { ActionDialog } from "../layout/action-dialog.tsx";
import { Breakable } from "../layout/breakable.tsx";
import { useConfirmationToast } from "../layout/toast.tsx";
import { usePublishPublicPagesDomainCloudflareDns } from "../organizations/organizations.tsx";
import { verifiedHttpsCopy } from "../organizations/tracking-domain-copy.ts";
import {
  CLOUDFLARE_ACTION_BADGE,
  CloudflareTokenField,
  validateCloudflareApiToken,
} from "../providers/cloudflare-token-field.tsx";

const errorDetailOf = (error: Error) => {
  if (error instanceof SendFailed) {
    return error.detail;
  }

  return matchApiError(error, {
    fallback:
      "Mailquilt couldn’t reach Cloudflare DNS. Check the token and try again.",
    overrides: {
      InsufficientRole:
        "Only an organization owner or admin can update Cloudflare DNS.",
      PublicPagesDomainRequired:
        "Save a public pages domain first, then try again.",
      RateLimited: (failure) => rateLimitedMessage(failure),
    },
  });
};

/**
 * Ephemeral two-step Cloudflare CNAME publisher for an Organization's Public
 * Pages Domain (ADR 0023): previews the non-destructive record diff, creates a
 * DNS-only CNAME record without overwriting conflicts, verifies DNS, and
 * discards the one-time token immediately.
 */
export const PublicPagesDomainCloudflareDialog = ({
  finalFocus,
  hosted = false,
  onApplied,
  onExited,
  onOpenChange,
  open,
  organization,
  publicPagesDomain,
}: {
  readonly finalFocus: React.RefObject<HTMLElement | null>;
  readonly hosted?: boolean;
  readonly onApplied?: () => void;
  readonly onExited?: () => void;
  readonly onOpenChange: (open: boolean) => void;
  readonly open: boolean;
  readonly organization: Organization;
  readonly publicPagesDomain: string;
}) => {
  const publish = usePublishPublicPagesDomainCloudflareDns(organization.id);
  const toasts = useConfirmationToast();
  const formId = useId();
  const tokenInput = useRef<HTMLInputElement>(null);
  const [token, setToken] = useState("");
  const [tokenVisible, setTokenVisible] = useState(false);
  const [tokenError, setTokenError] = useState<string>();
  const [submitCount, setSubmitCount] = useState(0);
  const [preview, setPreview] = useState<typeof CloudflareDnsPreview.Type>();

  const creatableCount =
    preview?.actions.filter((item) => item.action === "create").length ?? 0;

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();

    if (publish.isPending) {
      return;
    }

    const validated = validateCloudflareApiToken(token);

    if (!validated.ok) {
      setTokenError(validated.message);
      setSubmitCount((count) => count + 1);
      tokenInput.current?.focus();

      return;
    }

    const apiToken = validated.value;

    setTokenError(undefined);

    if (preview === undefined) {
      publish.mutate(
        {
          apiToken,
          mode: "preview",
        },
        {
          onSuccess: (result) => {
            if (result.mode === "preview") {
              setPreview(result);
            }
          },
        }
      );

      return;
    }

    publish.mutate(
      {
        apiToken,
        mode: "apply",
      },
      {
        onSuccess: (result) => {
          if (result.mode === "apply") {
            setToken("");
            setTokenVisible(false);
            setPreview(undefined);
            onApplied?.();
            onOpenChange(false);

            if (result.organization.publicPagesDomainVerifiedAt !== null) {
              toasts.add({
                description: verifiedHttpsCopy(hosted),
                title: "Public pages domain verified",
              });
            } else if (result.appliedCount === 0) {
              toasts.add({
                description: `No new records were added in ${result.zoneName}.`,
                title: "No DNS changes made",
              });
            } else {
              toasts.add({
                description: `Added CNAME in ${result.zoneName}. Mailquilt will check DNS again automatically.`,
                title: "CNAME added to Cloudflare",
              });
            }
          }
        },
      }
    );
  };

  const handleOpenChange = (nextOpen: boolean) => {
    if (!nextOpen) {
      setTokenVisible(false);
    }

    onOpenChange(nextOpen);
  };

  let actionLabel = "Preview changes";

  if (preview !== undefined) {
    actionLabel = creatableCount === 0 ? "Check DNS now" : "Add CNAME & verify";
  }

  return (
    <ActionDialog
      actionLabel={actionLabel}
      busy={publish.isPending}
      description={`Add the CNAME record for ${publicPagesDomain} with a one-time token. Mailquilt never saves this token, sets the record to DNS only, and never overwrites an existing conflicting record.`}
      dismissLabel="Cancel"
      finalFocus={finalFocus}
      formId={formId}
      initialFocus={tokenInput}
      onExited={onExited}
      onOpenChange={handleOpenChange}
      open={open}
      title="Add CNAME to Cloudflare"
    >
      <form
        className="flex flex-col gap-4"
        id={formId}
        noValidate
        onSubmit={handleSubmit}
      >
        <CloudflareTokenField
          disabled={publish.isPending}
          domain={publicPagesDomain}
          error={tokenError}
          id={`${formId}-token`}
          inputRef={tokenInput}
          onChange={(nextToken) => {
            setToken(nextToken);
            setTokenError(undefined);

            if (!publish.isPending && publish.error !== null) {
              publish.reset();
            }

            if (preview !== undefined) {
              setPreview(undefined);
            }
          }}
          onToggleVisible={() => setTokenVisible((shown) => !shown)}
          submitCount={submitCount}
          value={token}
          visible={tokenVisible}
        />

        {publish.error === null ? null : (
          <Banner
            description={errorDetailOf(publish.error)}
            role="alert"
            title="Cloudflare DNS request failed"
            variant="error"
          />
        )}

        {preview === undefined ? null : (
          <div className="flex flex-col gap-2.5 rounded-xl bg-kumo-elevated px-4 py-3 ring ring-kumo-hairline">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm font-medium text-kumo-strong">
                Planned change for zone {preview.zoneName}
              </p>
              <Button
                disabled={publish.isPending}
                onClick={() => {
                  if (publish.isPending) {
                    return;
                  }

                  setPreview(undefined);
                  publish.reset();
                  tokenInput.current?.focus();
                }}
                size="sm"
                type="button"
                variant="ghost"
              >
                Clear preview
              </Button>
            </div>
            <ul className="flex flex-col gap-2">
              {preview.actions.map((item) => {
                const badge = CLOUDFLARE_ACTION_BADGE[item.action];

                return (
                  <li
                    className="flex flex-col gap-1.5 rounded-lg bg-kumo-base px-3.5 py-2.5 text-sm ring ring-kumo-hairline"
                    key={`${item.type}:${item.name}:${item.content}`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="mq-inline-mono min-w-0 text-kumo-strong">
                        {item.type} <Breakable value={item.name} />
                      </span>
                      <SquareChip tone={badge.tone}>{badge.label}</SquareChip>
                    </div>
                    <p className="text-sm text-kumo-default">
                      Target:{" "}
                      <span className="mq-inline-mono">
                        <Breakable value={item.content} />
                      </span>
                    </p>
                    <p className="text-sm text-pretty text-kumo-subtle">
                      {item.reason}
                    </p>
                  </li>
                );
              })}
            </ul>
          </div>
        )}
      </form>
    </ActionDialog>
  );
};
