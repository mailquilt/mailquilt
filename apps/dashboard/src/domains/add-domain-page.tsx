import { Banner, Button, LinkButton } from "@cloudflare/kumo";
import {
  hasRole,
  DkimSelector,
  DomainName,
  MAX_DKIM_SELECTORS,
  SendingDomainAlreadyExists,
} from "@repo/domain";
import type { CampaignId, Organization } from "@repo/domain";
import { useForm } from "@tanstack/react-form";
import { useNavigate } from "@tanstack/react-router";
import { Schema } from "effect";
import { useEffect, useRef } from "react";
import { flushSync } from "react-dom";

import { matchApiError } from "../api-errors.ts";
import { FormField } from "../forms/form-field.tsx";
import { submitForm } from "../forms/submit-form.ts";
import { useT } from "../i18n/i18n-context.tsx";
import { PlusIcon, TrashIcon } from "../icons/icons.tsx";
import { BusyButton } from "../layout/busy-button.tsx";
import { EmptyState } from "../layout/empty-state.tsx";
import { PageFrame } from "../layout/page-frame.tsx";
import { PageHeader } from "../layout/page-header.tsx";
import { SettingsSection } from "../layout/settings-section.tsx";
import { TableRegion } from "../layout/table-region.tsx";
import { DKIM_SELECTOR_EXAMPLES } from "./dns-records.ts";
import { ICON_BUTTON } from "./domain-status.tsx";
import { useAddSendingDomain } from "./domains-api.ts";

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

const domainIssue = (value: string) => {
  const issue = firstIssue(DOMAIN_CHECK, value);

  if (issue !== undefined) {
    return issue;
  }

  if (`_dmarc.${value.trim()}`.length > MAX_DNS_NAME_LENGTH) {
    return { message: TOO_LONG_FOR_DNS };
  }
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

  const trimmedDomain = domain.trim();

  if (
    trimmedDomain !== "" &&
    `${value.trim()}._domainkey.${trimmedDomain}`.length > MAX_DNS_NAME_LENGTH
  ) {
    return { message: TOO_LONG_FOR_DNS };
  }
};

const failureOf = (failure: Error | null, domain: string) => {
  if (failure === null) {
    return;
  }

  if (failure instanceof SendingDomainAlreadyExists) {
    return `${domain} is already added. Open it from Domains to see its records.`;
  }

  return matchApiError(failure, {
    fallback:
      "Mailquilt couldn’t add the domain. Check your connection, then try again.",
    overrides: {
      InsufficientRole: "Only an organization owner or admin can add a domain.",
      SignInRequired: "You’ve been signed out. Sign in again, then add it.",
    },
  });
};

/**
 * Adds a Sending Domain, with the DKIM selectors its Provider gave and an
 * optional return path, then opens its page, which checks it. `domain`
 * starts it filled in, from a draft's page.
 */
export const AddDomainPage = ({
  domain,
  organization,
  returnToCampaign,
}: {
  domain?: string;
  organization: Organization;
  returnToCampaign?: CampaignId;
}) => {
  const t = useT("settings");
  const add = useAddSendingDomain(organization.id);
  const navigate = useNavigate();
  const selectorList = useRef<HTMLFieldSetElement>(null);

  // WARNING: adding the last selector allowed takes away Add another selector, and removing one takes its own button, so focus moves to the selector added or the one before it, once it's drawn.
  const focusSelector = (index: number) => {
    const inputs =
      selectorList.current?.querySelectorAll<HTMLInputElement>("input");

    inputs?.[index]?.focus();
  };

  const form = useForm({
    defaultValues: {
      domain: domain ?? "",
      returnPath: "",
      selectors: [""],
    },
    onSubmit: ({ value }) => {
      if (add.isPending) {
        return;
      }

      const returnPath = value.returnPath.trim();

      const toAdd = {
        dkimSelectors: [
          decodeSelector(value.selectors[0] ?? ""),
          ...value.selectors
            .slice(1)
            .map((selector) => decodeSelector(selector)),
        ] as const,
        domain: decodeDomain(value.domain),
      };

      add.mutate(
        returnPath === ""
          ? toAdd
          : { ...toAdd, returnPath: decodeDomain(returnPath) },
        {
          onSuccess: (added) =>
            navigate({
              params: { sendingDomainId: added.id },
              search:
                returnToCampaign === undefined ? {} : { returnToCampaign },
              to: "/domains/$sendingDomainId",
            }),
        }
      );
    },
  });

  const previousDomain = useRef(domain);

  useEffect(() => {
    if (previousDomain.current !== domain) {
      previousDomain.current = domain;
      form.setFieldValue("domain", domain ?? "");
    }
  }, [domain, form]);

  if (!hasRole(organization.role, "admin")) {
    return (
      <PageFrame>
        <div className="mq-capped">
          <PageHeader
            crumbs={[{ href: "/domains", label: t("domainsPageTitle") }]}
            description="Only an organization owner or admin can add a sending domain."
            title={t("domainsAddPageTitle")}
          />
          <TableRegion label={t("domainsAddPageTitle")}>
            <EmptyState
              actions={
                <LinkButton href="/domains" variant="primary">
                  {t("domainsGoToDomains")}
                </LinkButton>
              }
              description="Ask an organization admin or owner to add a sending domain for this organization."
              title={t("domainsAdminRequiredTitle")}
            />
          </TableRegion>
        </div>
      </PageFrame>
    );
  }

  return (
    <PageFrame>
      <div className="mq-capped">
        <PageHeader
          actions={
            returnToCampaign === undefined ? undefined : (
              <LinkButton
                href={`/campaigns/${returnToCampaign}`}
                variant="secondary"
              >
                {t("orgBackToCampaign")}
              </LinkButton>
            )
          }
          crumbs={[{ href: "/domains", label: t("domainsPageTitle") }]}
          description={
            domain === undefined
              ? t("domainsAddPageDescription")
              : `Your draft is from an address at ${domain}. Add it, and Mailquilt shows the DNS records it needs and checks them.`
          }
          title={t("domainsAddPageTitle")}
        />
      </div>
      <form
        className="flex flex-col"
        noValidate
        onSubmit={(event) => submitForm(event, form)}
      >
        <SettingsSection
          about="The part after @ in the address your Campaigns are sent from."
          title={t("domainsAddSectionDomainTitle")}
        >
          <form.Field
            name="domain"
            validators={{
              onChange: () => {
                if (add.error !== null) {
                  add.reset();
                }
              },
              onSubmit: ({ value }) => domainIssue(value),
            }}
          >
            {(field) => (
              <FormField
                autoCapitalize="none"
                autoComplete="off"
                className={FIELD}
                description="Such as example.com, or news.example.com for a subdomain."
                field={field}
                inputMode="url"
                label={t("domainsAddSectionDomainTitle")}
                placeholder="example.com"
                size="base"
                spellCheck={false}
              />
            )}
          </form.Field>
        </SettingsSection>
        <SettingsSection
          about="Your provider signs your email with keys it publishes in your DNS, each under a selector. Amazon SES shows three on the domain’s identity, under DomainKeys Identified Mail; most others show one."
          title={t("domainsAddSectionDkimTitle")}
        >
          <form.Field mode="array" name="selectors">
            {(selectors) => (
              <fieldset
                className="flex min-w-0 flex-col gap-3"
                ref={selectorList}
              >
                <legend className="sr-only">DKIM selectors</legend>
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
                          onChange: () => {
                            if (add.error !== null) {
                              add.reset();
                            }
                          },
                          onSubmit: ({ fieldApi, value }) =>
                            selectorIssue(
                              value,
                              fieldApi.form.state.values.selectors,
                              fieldApi.form.state.values.domain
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
                    icon={PlusIcon}
                    onClick={() => {
                      const added = selectors.state.value.length;

                      flushSync(() => selectors.pushValue(""));
                      focusSelector(added);
                    }}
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
        </SettingsSection>
        <SettingsSection
          about="Where your provider sends bounces back to, which Amazon SES calls a custom MAIL FROM domain. With one under this domain, SPF counts toward DMARC too. Leave it empty if your provider hasn’t given you one."
          title="Return path"
        >
          <form.Field
            name="returnPath"
            validators={{
              onChange: () => {
                if (add.error !== null) {
                  add.reset();
                }
              },
              onSubmit: ({ value }) =>
                value.trim() === ""
                  ? undefined
                  : firstIssue(DOMAIN_CHECK, value),
            }}
          >
            {(field) => (
              <FormField
                autoCapitalize="none"
                autoComplete="off"
                className={FIELD}
                description="Such as mail.example.com."
                field={field}
                inputMode="url"
                label="Return path domain (optional)"
                placeholder="mail.example.com"
                size="base"
                spellCheck={false}
              />
            )}
          </form.Field>
          {add.error === null ? null : (
            <Banner
              role="alert"
              title={failureOf(
                add.error,
                add.variables?.domain ?? form.state.values.domain.trim()
              )}
              variant="error"
            />
          )}
          <div className="mq-form-end">
            <form.Subscribe
              selector={(state) =>
                Object.values(state.fieldMeta).filter(
                  (meta) => (meta?.errors.length ?? 0) > 0
                ).length
              }
            >
              {(errors) =>
                errors === 0 ? null : (
                  <p className="mr-auto text-sm text-kumo-danger">
                    Fix {errors} {errors === 1 ? "field" : "fields"} to add the
                    domain.
                  </p>
                )
              }
            </form.Subscribe>
            <LinkButton href="/domains" variant="secondary">
              Cancel
            </LinkButton>
            <BusyButton
              busy={add.isPending}
              busyLabel="Adding…"
              type="submit"
              variant="primary"
            >
              Add domain
            </BusyButton>
          </div>
        </SettingsSection>
      </form>
    </PageFrame>
  );
};
