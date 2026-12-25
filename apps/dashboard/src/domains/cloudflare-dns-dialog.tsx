import { Banner, Button, InputGroup, Radio } from "@cloudflare/kumo";
import type {
  CloudflareDnsPreview,
  Organization,
  SendingDomain,
} from "@repo/domain";
import { CloudflareDnsApiToken, SendFailed } from "@repo/domain";
import { Schema } from "effect";
import { useId, useRef, useState } from "react";

import { matchApiError, rateLimitedMessage } from "../api-errors.ts";
import { SquareChip } from "../brand/quilt-block.tsx";
import type { SquareChipTone } from "../brand/quilt-block.tsx";
import { ArrowSquareOutIcon, EyeIcon, EyeSlashIcon } from "../icons/icons.tsx";
import { ActionDialog } from "../layout/action-dialog.tsx";
import { Breakable } from "../layout/breakable.tsx";
import { useConfirmationToast } from "../layout/toast.tsx";
import { cloudflareDnsTokenTemplateUrl } from "../providers/cloudflare-links.ts";
import type { DmarcPolicy } from "./dns-records.ts";
import { usePublishCloudflareDns } from "./domains-api.ts";

const ACTION_BADGE = {
  "already-present": { label: "Already set", tone: "default" },
  create: { label: "Create (DNS only)", tone: "strong" },
  "skip-existing-conflict": { label: "Skip", tone: "warn" },
} as const satisfies Record<
  string,
  { readonly label: string; readonly tone: SquareChipTone }
>;

const validateCloudflareToken = Schema.toStandardSchemaV1(
  CloudflareDnsApiToken
)["~standard"].validate;

const errorDetailOf = (error: Error) => {
  if (error instanceof SendFailed) {
    return error.detail;
  }

  return matchApiError(error, {
    fallback:
      "Mailquilt couldn’t reach Cloudflare DNS. Check the token and try again.",
    overrides: {
      RateLimited: (failure) => rateLimitedMessage(failure),
      SendingDomainNotFound: "This domain no longer exists.",
    },
  });
};

/**
 * Ephemeral two-step Cloudflare DNS publisher (ADR 0023): previews the exact
 * non-destructive record diff (including values and MX priority), applies only
 * missing records with `proxied: false`, and discards the API token immediately
 * without ever storing it.
 */
export const CloudflareDnsDialog = ({
  dmarcPolicy: controlledDmarcPolicy,
  domain,
  finalFocus,
  isSes = true,
  onDmarcPolicyChange,
  onExited,
  onOpenChange,
  open,
  organization,
}: {
  dmarcPolicy?: DmarcPolicy;
  domain: SendingDomain;
  finalFocus: React.RefObject<HTMLElement | null>;
  isSes?: boolean;
  onDmarcPolicyChange?: (policy: DmarcPolicy) => void;
  onExited?: () => void;
  onOpenChange: (open: boolean) => void;
  open: boolean;
  organization: Organization;
}) => {
  const publish = usePublishCloudflareDns(organization.id, domain.id);
  const toasts = useConfirmationToast();
  const formId = useId();
  const tokenInput = useRef<HTMLInputElement>(null);
  const [token, setToken] = useState("");
  const [tokenVisible, setTokenVisible] = useState(false);
  const [tokenError, setTokenError] = useState<string>();
  const [submitCount, setSubmitCount] = useState(0);
  const [preview, setPreview] = useState<typeof CloudflareDnsPreview.Type>();
  const [localDmarcPolicy, setLocalDmarcPolicy] = useState<DmarcPolicy>("none");
  const dmarcPolicy = controlledDmarcPolicy ?? localDmarcPolicy;

  const setDmarcPolicy = (next: DmarcPolicy) => {
    setLocalDmarcPolicy(next);
    onDmarcPolicyChange?.(next);
    setPreview(undefined);

    if (!publish.isPending && publish.error !== null) {
      publish.reset();
    }
  };

  const creatableCount =
    preview?.actions.filter((item) => item.action === "create").length ?? 0;

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();

    if (publish.isPending) {
      return;
    }

    if (token.trim() === "") {
      setTokenError("Paste a one-time Cloudflare API token.");
      setSubmitCount((count) => count + 1);
      tokenInput.current?.focus();

      return;
    }

    const validated = validateCloudflareToken(token);

    if (!("value" in validated)) {
      const message =
        "issues" in validated
          ? (validated.issues?.[0]?.message ??
            "Paste a one-time Cloudflare API token.")
          : "Paste a one-time Cloudflare API token.";

      setTokenError(message);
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
          dmarcPolicy,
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
        dmarcPolicy,
        mode: "apply",
      },
      {
        onSuccess: (result) => {
          if (result.mode === "apply") {
            setToken("");
            setTokenVisible(false);
            setPreview(undefined);
            onOpenChange(false);
            toasts.add(
              result.appliedCount === 0
                ? {
                    description: `No new records were needed in ${result.zoneName}.`,
                    title: "No DNS changes needed",
                  }
                : {
                    description: `Added ${result.appliedCount} DNS ${result.appliedCount === 1 ? "record" : "records"} to ${result.zoneName} and re-checked ${domain.domain}.`,
                    title: "Cloudflare DNS updated",
                  }
            );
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
    actionLabel =
      creatableCount === 0
        ? "Re-check DNS"
        : `Add ${creatableCount} ${creatableCount === 1 ? "record" : "records"}`;
  }

  const description = isSes
    ? `Add missing DNS records for ${domain.domain} to Cloudflare with a one-time token. Mailquilt never saves this token, sets every record to DNS only, and never overwrites existing DMARC, SPF, or apex MX records.`
    : `Add Mailquilt’s DMARC record for ${domain.domain} to Cloudflare with a one-time token. Mailquilt never saves this token, sets every record to DNS only, and never overwrites existing records; copy your provider’s DKIM keys separately.`;

  return (
    <ActionDialog
      actionLabel={actionLabel}
      busy={publish.isPending}
      description={description}
      dismissLabel="Cancel"
      finalFocus={finalFocus}
      formId={formId}
      initialFocus={tokenInput}
      onExited={onExited}
      onOpenChange={handleOpenChange}
      open={open}
      title="Add records to Cloudflare"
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
            href={cloudflareDnsTokenTemplateUrl(domain.domain)}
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

        <Radio.Group
          appearance="card"
          disabled={publish.isPending}
          legend="DMARC policy (when creating a new record)"
          name={`${formId}-dmarc-policy`}
          onValueChange={(value) => {
            if (publish.isPending) {
              return;
            }

            setDmarcPolicy(value === "quarantine" ? "quarantine" : "none");
          }}
          value={dmarcPolicy}
        >
          <Radio.Item
            description="v=DMARC1; p=none. Safe start that won’t quarantine existing office mail."
            label="Monitor only (recommended safe start)"
            value="none"
          />
          <Radio.Item
            description="v=DMARC1; p=quarantine. Asks inboxes to send failing mail to spam."
            label="Quarantine failing mail"
            value="quarantine"
          />
        </Radio.Group>

        <InputGroup
          className="w-full max-sm:h-11 pointer-coarse:h-11"
          disabled={publish.isPending}
          error={
            tokenError === undefined
              ? undefined
              : {
                  match: true,
                  message: (
                    <span key={submitCount} role="alert">
                      {tokenError}
                    </span>
                  ),
                }
          }
          label="One-time Cloudflare API token"
          size="base"
        >
          <InputGroup.Input
            autoComplete="off"
            className="max-sm:text-lg pointer-coarse:text-lg"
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
          <InputGroup.Addon align="end">
            <InputGroup.Button
              aria-label="Show token"
              aria-pressed={tokenVisible}
              disabled={publish.isPending}
              onClick={() => setTokenVisible((shown) => !shown)}
              variant="ghost"
            >
              {tokenVisible ? (
                <EyeSlashIcon aria-hidden="true" className="size-4" />
              ) : (
                <EyeIcon aria-hidden="true" className="size-4" />
              )}
            </InputGroup.Button>
          </InputGroup.Addon>
        </InputGroup>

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
                Planned changes for zone {preview.zoneName}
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
                      <SquareChip tone={badge.tone}>{badge.label}</SquareChip>
                    </div>
                    <p className="text-sm text-kumo-default">
                      {item.priority === null ? null : (
                        <span className="mr-2 text-kumo-subtle">
                          Priority {item.priority}
                        </span>
                      )}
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
