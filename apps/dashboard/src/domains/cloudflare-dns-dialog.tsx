import { Banner, Button } from "@cloudflare/kumo";
import type {
  CloudflareDnsPreview,
  Organization,
  SendingDomain,
} from "@repo/domain";
import { SendFailed } from "@repo/domain";
import { useId, useRef, useState } from "react";

import { matchApiError, rateLimitedMessage } from "../api-errors.ts";
import { SquareChip } from "../brand/quilt-block.tsx";
import { useT } from "../i18n/i18n-context.tsx";
import type { NamespaceTranslator } from "../i18n/namespaces.ts";
import { ActionDialog } from "../layout/action-dialog.tsx";
import { Breakable } from "../layout/breakable.tsx";
import { CardRadioGroup, Radio } from "../layout/radio.tsx";
import { useConfirmationToast } from "../layout/toast.tsx";
import {
  CLOUDFLARE_ACTION_BADGE,
  CloudflareTokenField,
  validateCloudflareApiToken,
} from "../providers/cloudflare-token-field.tsx";
import type { DmarcPolicy } from "./dns-records.ts";
import { usePublishCloudflareDns } from "./domains-api.ts";

const errorDetailOf = (error: Error, t: NamespaceTranslator<"settings">) => {
  if (error instanceof SendFailed) {
    return error.detail;
  }

  return matchApiError(error, {
    fallback: t("cloudflareErrorFallback"),
    overrides: {
      RateLimited: (failure) => rateLimitedMessage(failure),
      SendingDomainNotFound: t("cloudflareDnsDomainNotFound"),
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
  onApplied,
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
  onApplied?: () => void;
  onDmarcPolicyChange?: (policy: DmarcPolicy) => void;
  onExited?: () => void;
  onOpenChange: (open: boolean) => void;
  open: boolean;
  organization: Organization;
}) => {
  const t = useT("settings");
  const tCommon = useT("common");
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

    const validated = validateCloudflareApiToken(
      token,
      t("cloudflareTokenRequiredError")
    );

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
            onApplied?.();
            onOpenChange(false);

            if (result.appliedCount === 0) {
              toasts.add({
                description: t("cloudflareDnsNoChangesToastDesc", {
                  zone: result.zoneName,
                }),
                title: t("cloudflareDnsNoChangesToastTitle"),
              });
            } else {
              toasts.add({
                description:
                  result.appliedCount === 1
                    ? t("cloudflareDnsUpdatedToastDescOne", {
                        domain: domain.domain,
                        zone: result.zoneName,
                      })
                    : t("cloudflareDnsUpdatedToastDescMany", {
                        count: result.appliedCount,
                        domain: domain.domain,
                        zone: result.zoneName,
                      }),
                title: t("cloudflareDnsUpdatedToastTitle"),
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

  let actionLabel = t("cloudflarePreviewChangesAction");

  if (preview !== undefined) {
    if (creatableCount === 0) {
      actionLabel = t("cloudflareDnsRecheckAction");
    } else if (creatableCount === 1) {
      actionLabel = t("cloudflareDnsAddRecordOne");
    } else {
      actionLabel = t("cloudflareDnsAddRecordMany", { count: creatableCount });
    }
  }

  const description = isSes
    ? t("cloudflareDnsDialogDescSes", { domain: domain.domain })
    : t("cloudflareDnsDialogDescNonSes", { domain: domain.domain });

  return (
    <ActionDialog
      actionLabel={actionLabel}
      busy={publish.isPending}
      description={description}
      dismissLabel={tCommon("cancel")}
      finalFocus={finalFocus}
      formId={formId}
      initialFocus={tokenInput}
      onExited={onExited}
      onOpenChange={handleOpenChange}
      open={open}
      title={t("cloudflareDnsDialogTitle")}
    >
      <form
        className="flex flex-col gap-4"
        id={formId}
        noValidate
        onSubmit={handleSubmit}
      >
        <CardRadioGroup
          disabled={publish.isPending}
          legend={t("cloudflareDnsDmarcLegend")}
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
            description={t("cloudflareDnsDmarcNoneDesc")}
            label={t("cloudflareDnsDmarcNoneLabel")}
            value="none"
          />
          <Radio.Item
            description={t("cloudflareDnsDmarcQuarantineDesc")}
            label={t("cloudflareDnsDmarcQuarantineLabel")}
            value="quarantine"
          />
        </CardRadioGroup>

        <CloudflareTokenField
          disabled={publish.isPending}
          domain={domain.domain}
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
            description={errorDetailOf(publish.error, t)}
            role="alert"
            title={t("cloudflareRequestFailedTitle")}
            variant="error"
          />
        )}

        {preview === undefined ? null : (
          <div className="flex flex-col gap-2.5 rounded-xl bg-kumo-elevated px-4 py-3 ring ring-kumo-hairline">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm font-medium text-kumo-strong">
                {t("cloudflareDnsPlannedChangesZone", {
                  zone: preview.zoneName,
                })}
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
                {t("cloudflareClearPreviewAction")}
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
                      <SquareChip tone={badge.tone}>
                        {t(badge.labelKey)}
                      </SquareChip>
                    </div>
                    <p className="text-sm text-kumo-default">
                      {item.priority === null ? null : (
                        <span className="mr-2 text-kumo-subtle">
                          {t("cloudflareDnsPriority", {
                            priority: item.priority,
                          })}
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
