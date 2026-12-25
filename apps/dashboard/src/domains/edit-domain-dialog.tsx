import { Banner, Button } from "@cloudflare/kumo";
import type { Organization, SendingDomain } from "@repo/domain";
import { DkimSelector, DomainName, MAX_DKIM_SELECTORS } from "@repo/domain";
import { useForm } from "@tanstack/react-form";
import { Schema } from "effect";
import { useId, useRef, useState } from "react";
import { flushSync } from "react-dom";

import { matchApiError, rateLimitedMessage } from "../api-errors.ts";
import { FormField } from "../forms/form-field.tsx";
import { submitForm } from "../forms/submit-form.ts";
import { PlusIcon, TrashIcon } from "../icons/icons.tsx";
import { ActionDialog } from "../layout/action-dialog.tsx";
import { useConfirmationToast } from "../layout/toast.tsx";
import { DKIM_SELECTOR_EXAMPLES } from "./dns-records.ts";
import { ICON_BUTTON } from "./domain-status.tsx";
import {
  useCheckSendingDomain,
  useUpdateSendingDomain,
} from "./domains-api.ts";

const FIELD = "w-full max-sm:h-11 pointer-coarse:h-11";
const MAX_DNS_NAME_LENGTH = 253;

const TOO_LONG_FOR_DNS =
  "This domain and its selectors are too long for DNS to look up.";

const DOMAIN_CHECK = Schema.toStandardSchemaV1(DomainName);
const SELECTOR_CHECK = Schema.toStandardSchemaV1(DkimSelector);
const decodeDomain = Schema.decodeSync(DomainName);
const decodeSelector = Schema.decodeSync(DkimSelector);

const firstIssue = (
  check: typeof DOMAIN_CHECK | typeof SELECTOR_CHECK,
  value: string
) => {
  const result = check["~standard"].validate(value);

  if (result instanceof Promise || result.issues === undefined) {
    return;
  }

  return result.issues.at(0);
};

const selectorIssue = (
  value: string,
  selectors: readonly string[],
  domain: string
) => {
  const issue = firstIssue(SELECTOR_CHECK, value);

  if (issue !== undefined) {
    return issue;
  }

  const same = selectors.filter(
    (other) => other.trim().toLowerCase() === value.trim().toLowerCase()
  );

  if (same.length > 1) {
    return { message: "Enter each selector once." };
  }

  if (`${value.trim()}._domainkey.${domain}`.length > MAX_DNS_NAME_LENGTH) {
    return { message: TOO_LONG_FOR_DNS };
  }
};

const updateDomainError = (error: Error, domain: string) =>
  matchApiError(error, {
    fallback: `Mailquilt couldn’t update ${domain}. Check your connection, then try again.`,
    overrides: {
      InsufficientRole:
        "Only an organization owner or admin can edit a domain.",
      RateLimited: (failure) => rateLimitedMessage(failure),
      SendingDomainNameTooLong: TOO_LONG_FOR_DNS,
      SendingDomainNotFound: `${domain} no longer exists. Someone may have removed it.`,
    },
  });

/**
 * Dialog for editing a Sending Domain's DKIM selectors and optional return
 * path (`sendingDomains.update`), triggering a DNS recheck on save.
 */
export const EditDomainDialog = ({
  domain,
  finalFocus,
  onExited,
  onOpenChange,
  onRecheck,
  open,
  organization,
}: {
  readonly domain: SendingDomain;
  readonly finalFocus: React.RefObject<HTMLElement | null>;
  readonly onExited?: () => void;
  readonly onOpenChange: (open: boolean) => void;
  readonly onRecheck?: () => Promise<SendingDomain>;
  readonly open: boolean;
  readonly organization: Organization;
}) => {
  const update = useUpdateSendingDomain(organization.id, domain.id);
  const check = useCheckSendingDomain(organization.id, domain.id);
  const [rechecking, setRechecking] = useState(false);
  const toasts = useConfirmationToast();
  const formId = useId();
  const firstInput = useRef<HTMLInputElement>(null);
  const selectorList = useRef<HTMLFieldSetElement>(null);

  const focusSelector = (index: number) => {
    const inputs =
      selectorList.current?.querySelectorAll<HTMLInputElement>("input");

    inputs?.[index]?.focus();
  };

  const form = useForm({
    defaultValues: {
      returnPath: domain.returnPath ?? "",
      selectors: [...domain.dkimSelectors],
    },
    onSubmit: async ({ value }) => {
      if (update.isPending || check.isPending || rechecking) {
        return;
      }

      const trimmedReturnPath = value.returnPath.trim();

      const changes = {
        dkimSelectors: [
          decodeSelector(value.selectors[0] ?? ""),
          ...value.selectors
            .slice(1)
            .map((selector) => decodeSelector(selector)),
        ] as const,
        returnPath:
          trimmedReturnPath === "" ? null : decodeDomain(trimmedReturnPath),
      };

      try {
        await update.mutateAsync(changes);
      } catch {
        return;
      }

      setRechecking(true);

      const checked = await (
        onRecheck === undefined ? check.mutateAsync() : onRecheck()
      )
        .then(() => true)
        .catch(() => false);

      setRechecking(false);
      onOpenChange(false);
      toasts.add(
        checked
          ? {
              description: "DNS records were re-checked.",
              title: `Updated ${domain.domain}`,
            }
          : {
              description:
                "Saved changes. Open the domain to retry the DNS check.",
              title: `Updated ${domain.domain}`,
            }
      );
    },
  });

  const busy = update.isPending || check.isPending || rechecking;

  return (
    <ActionDialog
      actionLabel="Save changes"
      busy={busy}
      description={`Update the DKIM selectors or return path for ${domain.domain}. Saving clears the previous check and re-checks DNS.`}
      dismissLabel="Cancel"
      finalFocus={finalFocus}
      formId={formId}
      initialFocus={firstInput}
      onExited={onExited}
      onOpenChange={onOpenChange}
      open={open}
      title={`Edit ${domain.domain}`}
    >
      <form
        className="flex flex-col gap-5"
        id={formId}
        noValidate
        onSubmit={(event) => submitForm(event, form)}
      >
        <form.Field mode="array" name="selectors">
          {(selectors) => (
            <fieldset
              className="flex min-w-0 flex-col gap-3"
              ref={selectorList}
            >
              <legend className="mb-1 text-sm font-medium text-kumo-strong">
                DKIM selectors
              </legend>
              {selectors.state.value.map((_, index) => (
                <div
                  className="flex items-start gap-2"
                  // oxlint-disable-next-line no-array-index-key -- TanStack Form names array fields by position, so the position is the field's identity.
                  key={index}
                >
                  <div className="min-w-0 flex-1">
                    <form.Field
                      name={`selectors[${index}]`}
                      validators={{
                        onSubmit: ({ fieldApi, value }) =>
                          selectorIssue(
                            value,
                            fieldApi.form.state.values.selectors,
                            domain.domain
                          ),
                      }}
                    >
                      {(field) => (
                        <FormField
                          autoCapitalize="none"
                          autoComplete="off"
                          className={`${FIELD} font-mono`}
                          description={
                            index === 0
                              ? `Only the part before ._domainkey. ${DKIM_SELECTOR_EXAMPLES}`
                              : undefined
                          }
                          field={field}
                          label={`Selector ${index + 1}`}
                          ref={index === 0 ? firstInput : undefined}
                          size="base"
                          spellCheck={false}
                        />
                      )}
                    </form.Field>
                  </div>
                  {index === 0 ? null : (
                    <button
                      aria-label={`Remove selector ${index + 1}`}
                      className={`${ICON_BUTTON} mt-7 size-9 max-sm:size-11 pointer-coarse:size-11`}
                      disabled={busy}
                      onClick={() => {
                        flushSync(() => selectors.removeValue(index));
                        focusSelector(index - 1);
                      }}
                      type="button"
                    >
                      <TrashIcon aria-hidden="true" className="size-4" />
                    </button>
                  )}
                </div>
              ))}
              {selectors.state.value.length < MAX_DKIM_SELECTORS ? (
                <Button
                  className="w-fit"
                  disabled={busy}
                  icon={PlusIcon}
                  onClick={() => {
                    const added = selectors.state.value.length;

                    flushSync(() => selectors.pushValue(""));
                    focusSelector(added);
                  }}
                  type="button"
                  variant="secondary"
                >
                  Add another selector
                </Button>
              ) : (
                <p className="text-sm text-kumo-subtle">
                  A domain can have up to {MAX_DKIM_SELECTORS} selectors.
                </p>
              )}
            </fieldset>
          )}
        </form.Field>

        <form.Field
          name="returnPath"
          validators={{
            onSubmit: ({ value }) =>
              value.trim() === "" ? undefined : firstIssue(DOMAIN_CHECK, value),
          }}
        >
          {(field) => (
            <FormField
              autoCapitalize="none"
              autoComplete="off"
              className={FIELD}
              description="Leave empty to remove the return path."
              field={field}
              inputMode="url"
              label="Return path domain (optional)"
              placeholder="mail.example.com"
              size="base"
              spellCheck={false}
            />
          )}
        </form.Field>

        {update.isError ? (
          <Banner
            role="alert"
            title={updateDomainError(update.error, domain.domain)}
            variant="error"
          />
        ) : null}
      </form>
    </ActionDialog>
  );
};
