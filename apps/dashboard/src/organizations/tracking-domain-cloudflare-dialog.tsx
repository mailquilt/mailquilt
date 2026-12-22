import { Badge, Banner, Button } from "@cloudflare/kumo";
import type { CloudflareDnsPreview, Organization } from "@repo/domain";
import { SendFailed } from "@repo/domain";
import { Redacted } from "effect";
import { useId, useRef, useState } from "react";

import { matchApiError, rateLimitedMessage } from "../api-errors.ts";
import { ArrowSquareOutIcon, EyeIcon, EyeSlashIcon } from "../icons/icons.tsx";
import { ActionDialog } from "../layout/action-dialog.tsx";
import { Breakable } from "../layout/breakable.tsx";
import { useConfirmationToast } from "../layout/toast.tsx";
import { cloudflareDnsTokenTemplateUrl } from "../providers/cloudflare-links.ts";
import { usePublishTrackingDomainCloudflareDns } from "./organizations.tsx";
import { verifiedHttpsCopy } from "./tracking-domain-copy.ts";

const ACTION_BADGE = {
  "already-present": { label: "Already set", variant: "outline" as const },
  create: { label: "Create, DNS only", variant: "primary" as const },
  "skip-existing-conflict": { label: "Skip", variant: "secondary" as const },
} as const;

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
      RateLimited: (failure) => rateLimitedMessage(failure),
      TrackingDomainRequired: "Save a tracking domain first, then try again.",
    },
  });
};

/**
 * Ephemeral two-step Cloudflare CNAME publisher for an Organization's Tracking
 * Domain (ADR 0023): previews the exact non-destructive record diff, creates a
 * DNS-only CNAME record without overwriting conflicts, verifies DNS, and
 * discards the one-time token immediately.
 */
export const TrackingDomainCloudflareDialog = ({
  finalFocus,
  hosted = false,
  onExited,
  onOpenChange,
  open,
  organization,
  trackingDomain,
}: {
  readonly finalFocus: React.RefObject<HTMLElement | null>;
  readonly hosted?: boolean;
  readonly onExited?: () => void;
  readonly onOpenChange: (open: boolean) => void;
  readonly open: boolean;
  readonly organization: Organization;
  readonly trackingDomain: string;
}) => {
  const publish = usePublishTrackingDomainCloudflareDns(organization.id);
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

    const trimmed = token.trim();

    if (trimmed === "") {
      setTokenError("Paste a one-time Cloudflare API token.");
      setSubmitCount((count) => count + 1);
      tokenInput.current?.focus();

      return;
    }

    setTokenError(undefined);

    if (preview === undefined) {
      publish.mutate(
        {
          apiToken: Redacted.make(trimmed),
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
        apiToken: Redacted.make(trimmed),
        mode: "apply",
      },
      {
        onSuccess: (result) => {
          if (result.mode === "apply") {
            setToken("");
            setTokenVisible(false);
            setPreview(undefined);
            onOpenChange(false);

            if (result.organization.trackingDomainVerifiedAt !== null) {
              toasts.add({
                description: verifiedHttpsCopy(hosted),
                title: "Tracking domain verified",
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
      description={`Add the CNAME record for ${trackingDomain} with a one-time token. Mailquilt never saves this token, sets the record to DNS only, and never overwrites an existing conflicting record.`}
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
        <div className="flex flex-col gap-2">
          <a
            className="inline-flex w-fit items-center gap-1.5 rounded-sm text-sm font-medium text-kumo-strong underline decoration-kumo-line underline-offset-4 hover:decoration-current focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-kumo-focus"
            href={cloudflareDnsTokenTemplateUrl(trackingDomain)}
            rel="noopener noreferrer"
            target="_blank"
          >
            Create one-time token in Cloudflare
            <ArrowSquareOutIcon
              aria-hidden="true"
              className="size-3.5 shrink-0"
            />
            <span className="sr-only"> (opens in a new tab)</span>
          </a>
          <p className="text-sm text-pretty text-kumo-subtle">
            Pre-selects Zone Read and DNS Edit. You can revoke it in Cloudflare
            right after this step.
          </p>
        </div>

        <div className="flex flex-col gap-1.5">
          <label
            className="text-sm font-medium text-kumo-strong"
            htmlFor={`${formId}-token`}
          >
            One-time Cloudflare API token
          </label>
          <div className="flex items-center gap-2">
            <input
              aria-describedby={
                tokenError === undefined ? undefined : `${formId}-token-error`
              }
              aria-invalid={tokenError !== undefined}
              autoComplete="off"
              className={`h-9 min-w-0 flex-1 rounded-lg bg-kumo-control px-3 text-sm text-kumo-strong ring ring-(--mq-control-border) max-sm:h-11 max-sm:text-lg pointer-coarse:h-11 pointer-coarse:text-lg ${tokenError === undefined ? "" : "!ring-kumo-danger"}`}
              id={`${formId}-token`}
              onChange={(event) => {
                setToken(event.target.value);
                setTokenError(undefined);

                if (!publish.isPending && publish.error !== null) {
                  publish.reset();
                }

                if (preview !== undefined) {
                  setPreview(undefined);
                }
              }}
              placeholder="Paste token"
              ref={tokenInput}
              type={tokenVisible ? "text" : "password"}
              value={token}
            />
            <Button
              aria-label={tokenVisible ? "Hide token" : "Show token"}
              className="shrink-0 max-sm:h-11 pointer-coarse:h-11"
              onClick={() => setTokenVisible((shown) => !shown)}
              type="button"
              variant="secondary"
            >
              {tokenVisible ? (
                <EyeSlashIcon aria-hidden="true" className="size-4" />
              ) : (
                <EyeIcon aria-hidden="true" className="size-4" />
              )}
              <span>{tokenVisible ? "Hide" : "Show"}</span>
            </Button>
          </div>
          {tokenError === undefined ? null : (
            <p
              className="text-sm text-kumo-danger"
              id={`${formId}-token-error`}
              key={submitCount}
              role="alert"
            >
              {tokenError}
            </p>
          )}
        </div>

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
                aria-disabled={publish.isPending || undefined}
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
                const badge = ACTION_BADGE[item.action];

                return (
                  <li
                    className="flex flex-col gap-1.5 rounded-lg bg-kumo-base px-3.5 py-2.5 text-sm ring ring-kumo-hairline"
                    key={`${item.type}:${item.name}:${item.content}`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="mq-inline-mono min-w-0 text-kumo-strong">
                        {item.type} <Breakable value={item.name} />
                      </span>
                      <Badge variant={badge.variant}>{badge.label}</Badge>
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
