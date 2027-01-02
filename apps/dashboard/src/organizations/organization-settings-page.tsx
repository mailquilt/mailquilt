import { Banner, Button, Input, LinkButton } from "@cloudflare/kumo";
import {
  GERMAN_IMPRESSUM_TEMPLATE,
  hasRole,
  MAX_TRANSACTIONAL_BODY_RETENTION_DAYS,
  MIN_TRANSACTIONAL_BODY_RETENTION_DAYS,
  OptionalGrievanceOfficerContact,
  OptionalLegalFooter,
  OptionalPrivacyNoticeUrl,
  OrganizationName,
  PostalAddress,
  RECENT_SIGN_IN_WINDOW_MINUTES,
  RECIPIENT_LOCALE_CATALOG,
  RECIPIENT_LOCALE_INFO,
  RecipientLocaleSchema,
  TransactionalBodyRetentionDays,
} from "@repo/domain";
import type {
  CampaignId,
  McpApprovalRequestId,
  Organization,
  RecipientLocale,
  SecurityEventId,
} from "@repo/domain";
import { useForm, useStore } from "@tanstack/react-form";
import { Schema } from "effect";
import { useEffect, useId, useRef, useState } from "react";

import {
  isApiErrorTag,
  matchApiError,
  recentSignInMessage,
} from "../api-errors.ts";
import { sentenceEnd } from "../audience/format.ts";
import {
  RecentSignInDisclosure,
  RecentSignInErrorBanner,
} from "../auth/recent-sign-in-notice.tsx";
import { QuiltStatusBlock, SquareChip } from "../brand/quilt-block.tsx";
import { FormField } from "../forms/form-field.tsx";
import { submitForm } from "../forms/submit-form.ts";
import { useSyncedDraft } from "../forms/use-synced-draft.ts";
import { CheckIcon, WarningCircleIcon } from "../icons/icons.tsx";
import { ActionDialog, useDialog } from "../layout/action-dialog.tsx";
import { Breakable } from "../layout/breakable.tsx";
import { BusyButton } from "../layout/busy-button.tsx";
import type { PageCursor } from "../layout/cursor-pager.tsx";
import { PageFrame } from "../layout/page-frame.tsx";
import { PageHeader } from "../layout/page-header.tsx";
import { SearchablePicker } from "../layout/searchable-picker.tsx";
import type { SearchablePickerOption } from "../layout/searchable-picker.tsx";
import { SettingsSection } from "../layout/settings-section.tsx";
import { UnderlineTabs } from "../layout/tabs.tsx";
import { useConfirmationToast } from "../layout/toast.tsx";
import { AddressChecksTab } from "./address-checks-tab.tsx";
import { AiWritingSection } from "./ai-writing-section.tsx";
import { BrandKitTab } from "./brand-kit-tab.tsx";
import { IncomingWebhooksTab } from "./incoming-webhooks-tab.tsx";
import { McpSettingsTab } from "./mcp-settings-tab.tsx";
import { OrganizationSecurityTab } from "./organization-security-tab.tsx";
import { ApiKeysTab, MembersTab } from "./organization-settings-tabs.tsx";
import {
  useDeleteOrganization,
  useUpdateOrganizationName,
  useUpdatePostalAddress,
  useUpdateRecipientSettings,
  useUpdateTransactionalSettings,
} from "./organizations.tsx";
import { OutboundWebhooksTab } from "./outbound-webhooks-tab.tsx";
import type { OutboundWebhooksSubView } from "./outbound-webhooks-tab.tsx";
import {
  PostalAddressFooterPreview,
  postalAddressErrorMessage,
} from "./postal-address-dialog.tsx";
import { PreferenceCenterSection } from "./preference-center-section.tsx";
import { PublicArchiveSection } from "./public-archive-section.tsx";
import type { SecurityEventsFilter } from "./security-events-api.ts";
import { TrackedLinkPreview } from "./tracked-link-preview.tsx";
import { verifiedHttpsCopy } from "./tracking-domain-copy.ts";
import { TransferOwnershipSection } from "./transfer-ownership-section.tsx";

export type OrganizationSettingsTab =
  | "address-checks"
  | "api-keys"
  | "brand-kit"
  | "general"
  | "incoming-webhooks"
  | "mcp-approvals"
  | "members"
  | "outbound-webhooks"
  | "security";

const BASE_SETTINGS_TABS: readonly {
  readonly id: OrganizationSettingsTab;
  readonly label: string;
  readonly minRole?: "admin" | "owner";
}[] = [
  { id: "general", label: "General" },
  { id: "brand-kit", label: "Brand kit" },
  { id: "members", label: "Members" },
  { id: "api-keys", label: "API keys", minRole: "admin" },
  { id: "mcp-approvals", label: "AI & agents" },
  { id: "incoming-webhooks", label: "Incoming webhooks", minRole: "admin" },
  { id: "outbound-webhooks", label: "Outbound webhooks", minRole: "admin" },
  { id: "address-checks", label: "Address checks" },
  { id: "security", label: "Security" },
];

const isOrganizationSettingsTab = (
  value: string,
  tabs: readonly { readonly id: OrganizationSettingsTab }[]
): value is OrganizationSettingsTab => tabs.some((tab) => tab.id === value);

const NameForm = Schema.Struct({ name: OrganizationName });

const organizationNameErrorMessage = (error: Error) =>
  matchApiError(error, {
    fallback:
      "Mailquilt couldn’t save the organization name. Check your connection, then try again.",
    overrides: {
      InsufficientRole:
        "Only an organization owner or admin can rename this organization.",
    },
  });

const OrganizationNameSection = ({
  organization,
}: {
  readonly organization: Organization;
}) => {
  const canManage = hasRole(organization.role, "admin");
  const update = useUpdateOrganizationName(organization.id);
  const toasts = useConfirmationToast();
  const formId = useId();

  const synced = useSyncedDraft(organization.name, {
    resetKey: organization.id,
  });

  const form = useForm({
    defaultValues: { name: synced.draft },
    onSubmit: ({ value }) => {
      if (update.isPending) {
        return;
      }

      const { name } = Schema.decodeSync(NameForm)(value);

      update.mutate(name, {
        onSuccess: (saved) => {
          synced.markSaved(saved.name);
          form.reset({ name: saved.name });
          toasts.add({ title: "Saved organization name" });
        },
      });
    },
    validators: { onSubmit: Schema.toStandardSchemaV1(NameForm) },
  });

  const isDirty = useStore(form.store, (state) => state.isDirty);

  useEffect(() => {
    if (isDirty || update.isPending) {
      return;
    }

    if (form.state.values.name !== synced.draft) {
      form.reset({ name: synced.draft });
    }
  }, [form, isDirty, synced.draft, update.isPending]);

  if (!canManage) {
    return (
      <SettingsSection
        about="Shown in the sidebar switcher, email footers, and team invitations."
        title="Organization name"
      >
        <div className="flex flex-col gap-2">
          <p className="text-sm font-medium break-words text-kumo-strong">
            {organization.name}
          </p>
          <p className="text-sm text-kumo-subtle">
            Only an organization owner or admin can rename this organization.
          </p>
        </div>
      </SettingsSection>
    );
  }

  return (
    <SettingsSection
      about="Shown in the sidebar switcher, email footers, and team invitations."
      footer={
        <BusyButton
          busy={update.isPending}
          busyLabel="Saving…"
          form={formId}
          type="submit"
          variant="primary"
        >
          Save changes
        </BusyButton>
      }
      title="Organization name"
    >
      <form
        className="flex flex-col gap-5"
        id={formId}
        noValidate
        onSubmit={(event) => submitForm(event, form)}
      >
        <form.Field
          listeners={{
            onChange: () => {
              if (update.isError) {
                update.reset();
              }
            },
          }}
          name="name"
        >
          {(field) => (
            <FormField field={field} label="Organization name" required />
          )}
        </form.Field>
        {update.isError ? (
          <Banner
            role="alert"
            title={organizationNameErrorMessage(update.error)}
            variant="error"
          />
        ) : null}
      </form>
    </SettingsSection>
  );
};

const AddressForm = Schema.Struct({ postalAddress: PostalAddress });

const PostalAddressSection = ({
  organization,
}: {
  organization: Organization;
}) => {
  const canManage = hasRole(organization.role, "admin");
  const update = useUpdatePostalAddress(organization.id);
  const toasts = useConfirmationToast();
  const formId = useId();

  const synced = useSyncedDraft(organization.postalAddress ?? "", {
    resetKey: organization.id,
  });

  const form = useForm({
    defaultValues: { postalAddress: synced.draft },
    onSubmit: ({ value }) => {
      if (update.isPending) {
        return;
      }

      const { postalAddress } = Schema.decodeSync(AddressForm)(value);

      update.mutate(postalAddress, {
        onSuccess: (saved) => {
          const nextAddress = saved.postalAddress ?? "";
          synced.markSaved(nextAddress);
          form.reset({ postalAddress: nextAddress });
          toasts.add({ title: "Saved the postal address" });
        },
      });
    },
    validators: { onSubmit: Schema.toStandardSchemaV1(AddressForm) },
  });

  const isDirty = useStore(form.store, (state) => state.isDirty);

  useEffect(() => {
    if (isDirty || update.isPending) {
      return;
    }

    if (form.state.values.postalAddress !== synced.draft) {
      form.reset({ postalAddress: synced.draft });
    }
  }, [form, isDirty, synced.draft, update.isPending]);

  if (!canManage) {
    return (
      <SettingsSection
        about="Anti-spam laws ask every marketing email to say where you can be reached by post, so each campaign ends with it."
        title="Postal address"
      >
        <div className="flex flex-col gap-2">
          {organization.postalAddress === null ? (
            <p className="text-sm text-kumo-subtle">
              No postal address set yet.
            </p>
          ) : (
            <p className="text-sm whitespace-pre-line text-kumo-strong">
              {organization.postalAddress}
            </p>
          )}
          <p className="text-sm text-kumo-subtle">
            Only an organization owner or admin can change the postal address.
          </p>
        </div>
      </SettingsSection>
    );
  }

  return (
    <SettingsSection
      about="Anti-spam laws ask every marketing email to say where you can be reached by post, so each campaign ends with it."
      footer={
        <BusyButton
          busy={update.isPending}
          busyLabel="Saving…"
          form={formId}
          type="submit"
          variant="primary"
        >
          Save changes
        </BusyButton>
      }
      title="Postal address"
    >
      <form
        className="flex flex-col gap-5"
        id={formId}
        noValidate
        onSubmit={(event) => submitForm(event, form)}
      >
        <form.Field
          listeners={{
            onChange: () => {
              if (update.isError) {
                update.reset();
              }
            },
          }}
          name="postalAddress"
        >
          {(field) => (
            <FormField
              description="A street address, PO box or registered mailbox. Line breaks become commas in the email."
              field={field}
              label="Postal address"
              rows={4}
            />
          )}
        </form.Field>
        {update.isError ? (
          <Banner
            role="alert"
            title={postalAddressErrorMessage(update.error)}
            variant="error"
          />
        ) : null}
      </form>
    </SettingsSection>
  );
};

const formatLocaleLabel = (locale: RecipientLocale) => {
  const info = RECIPIENT_LOCALE_INFO[locale];

  return info.nativeName === info.englishName
    ? info.nativeName
    : `${info.nativeName} (${info.englishName})`;
};

const RECIPIENT_LOCALE_OPTIONS: readonly SearchablePickerOption[] =
  RECIPIENT_LOCALE_CATALOG.map((entry) => ({
    detail: entry.dir === "rtl" ? "RTL" : entry.code,
    id: entry.code,
    label: formatLocaleLabel(entry.code),
    searchText: `${entry.nativeName} ${entry.englishName} ${entry.code}${entry.dir === "rtl" ? " rtl right-to-left" : ""}`,
  }));

const RecipientSettingsForm = Schema.Struct({
  grievanceOfficerContact: OptionalGrievanceOfficerContact,
  legalFooter: OptionalLegalFooter,
  privacyNoticeUrl: OptionalPrivacyNoticeUrl,
  recipientLocale: RecipientLocaleSchema,
});

const recipientSettingsErrorMessage = (error: Error) =>
  matchApiError(error, {
    fallback:
      "Mailquilt couldn’t save the recipient settings. Check your connection, then try again.",
    overrides: {
      InsufficientRole:
        "Only an organization owner or admin can change recipient language and legal footer settings.",
    },
  });

const RecipientSettingsSection = ({
  organization,
}: {
  readonly organization: Organization;
}) => {
  const canManage = hasRole(organization.role, "admin");
  const update = useUpdateRecipientSettings(organization.id);
  const toasts = useConfirmationToast();
  const formId = useId();
  const localeLabelId = useId();
  const localeDescriptionId = useId();
  const legalAreaRef = useRef<HTMLTextAreaElement>(null);

  const synced = useSyncedDraft(
    {
      grievanceOfficerContact: organization.grievanceOfficerContact ?? "",
      legalFooter: organization.legalFooter ?? "",
      privacyNoticeUrl: organization.privacyNoticeUrl ?? "",
      recipientLocale: organization.recipientLocale,
    },
    {
      isEqual: (a, b) =>
        a.recipientLocale === b.recipientLocale &&
        a.legalFooter === b.legalFooter &&
        a.privacyNoticeUrl === b.privacyNoticeUrl &&
        a.grievanceOfficerContact === b.grievanceOfficerContact,
      resetKey: organization.id,
    }
  );

  const form = useForm({
    defaultValues: synced.draft,
    onSubmit: ({ value }) => {
      if (update.isPending) {
        return;
      }

      const decoded = Schema.decodeSync(RecipientSettingsForm)(value);

      const normalizedLegalFooter =
        decoded.legalFooter === "" ? null : decoded.legalFooter;

      const normalizedPrivacyNoticeUrl =
        decoded.privacyNoticeUrl === "" ? null : decoded.privacyNoticeUrl;

      const normalizedGrievanceOfficerContact =
        decoded.grievanceOfficerContact === ""
          ? null
          : decoded.grievanceOfficerContact;

      update.mutate(
        {
          grievanceOfficerContact: normalizedGrievanceOfficerContact,
          legalFooter: normalizedLegalFooter,
          privacyNoticeUrl: normalizedPrivacyNoticeUrl,
          recipientLocale: decoded.recipientLocale,
        },
        {
          onSuccess: (saved) => {
            const next = {
              grievanceOfficerContact: saved.grievanceOfficerContact ?? "",
              legalFooter: saved.legalFooter ?? "",
              privacyNoticeUrl: saved.privacyNoticeUrl ?? "",
              recipientLocale: saved.recipientLocale,
            };

            synced.markSaved(next);
            form.reset(next);
            toasts.add({ title: "Saved recipient language and legal footer" });
          },
        }
      );
    },
    validators: { onSubmit: Schema.toStandardSchemaV1(RecipientSettingsForm) },
  });

  const isDirty = useStore(form.store, (state) => state.isDirty);

  useEffect(() => {
    if (isDirty || update.isPending) {
      return;
    }

    if (
      form.state.values.recipientLocale !== synced.draft.recipientLocale ||
      form.state.values.legalFooter !== synced.draft.legalFooter ||
      form.state.values.privacyNoticeUrl !== synced.draft.privacyNoticeUrl ||
      form.state.values.grievanceOfficerContact !==
        synced.draft.grievanceOfficerContact
    ) {
      form.reset(synced.draft);
    }
  }, [form, isDirty, synced.draft, update.isPending]);

  const selectedLocale = useStore(
    form.store,
    (state) => state.values.recipientLocale
  );

  const typedLegalFooter = useStore(
    form.store,
    (state) => state.values.legalFooter
  );

  const selectedInfo = RECIPIENT_LOCALE_INFO[selectedLocale];

  if (!canManage) {
    const currentInfo = RECIPIENT_LOCALE_INFO[organization.recipientLocale];

    return (
      <SettingsSection
        about="Sets the language and writing direction for email footers, confirmation emails, and public unsubscribe, preference, confirmation, and signup pages. Add optional regional disclosures such as a German § 5 DDG Impressum."
        title="Recipient language & legal footer"
      >
        <div className="flex flex-col gap-5">
          <div className="flex flex-col gap-1">
            <p className="text-xs font-medium text-kumo-subtle">
              Recipient language
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-sm font-medium text-kumo-strong">
                {formatLocaleLabel(organization.recipientLocale)}
              </p>
              {currentInfo.dir === "rtl" ? <SquareChip>RTL</SquareChip> : null}
            </div>
          </div>
          <div className="flex flex-col gap-1">
            <p className="text-xs font-medium text-kumo-subtle">
              Legal footer / Impressum
            </p>
            {organization.legalFooter === null ? (
              <p className="text-sm text-kumo-subtle">No legal footer set.</p>
            ) : (
              <p
                className="text-sm whitespace-pre-line text-kumo-strong"
                dir={currentInfo.dir}
              >
                {organization.legalFooter}
              </p>
            )}
          </div>
          <div className="flex flex-col gap-3 border-t border-kumo-hairline pt-4">
            <div className="flex flex-col gap-1">
              <p className="text-xs font-medium text-kumo-subtle">
                Privacy notice URL
              </p>
              <p className="text-sm break-all text-kumo-strong">
                {organization.privacyNoticeUrl ?? "Not set"}
              </p>
            </div>
            <div className="flex flex-col gap-1">
              <p className="text-xs font-medium text-kumo-subtle">
                Grievance officer contact or URL
              </p>
              <p className="text-sm break-all text-kumo-strong">
                {organization.grievanceOfficerContact ?? "Not set"}
              </p>
            </div>
          </div>
          <PostalAddressFooterPreview
            caption="Localized campaign footer preview"
            legalFooter={organization.legalFooter}
            locale={organization.recipientLocale}
            name={organization.name}
            postalAddress={organization.postalAddress ?? ""}
          />
          <p className="text-sm text-kumo-subtle">
            Only an organization owner or admin can change recipient language
            and legal footer settings.
          </p>
        </div>
      </SettingsSection>
    );
  }

  return (
    <SettingsSection
      about="Sets the language and writing direction for email footers, confirmation emails, and public unsubscribe, preference, confirmation, and signup pages. Add optional regional disclosures such as a German § 5 DDG Impressum."
      footer={
        <BusyButton
          busy={update.isPending}
          busyLabel="Saving…"
          form={formId}
          type="submit"
          variant="primary"
        >
          Save changes
        </BusyButton>
      }
      title="Recipient language & legal footer"
    >
      <form
        className="flex flex-col gap-5"
        id={formId}
        noValidate
        onSubmit={(event) => submitForm(event, form)}
      >
        <div className="flex flex-col gap-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <span
              className="text-base font-medium text-kumo-default"
              id={localeLabelId}
            >
              Recipient language
            </span>
            {selectedInfo.dir === "rtl" ? <SquareChip>RTL</SquareChip> : null}
          </div>
          <p className="text-sm text-kumo-subtle" id={localeDescriptionId}>
            {selectedInfo.dir === "rtl"
              ? "Right-to-left layout is enabled for email footers, confirmation emails, and public pages."
              : "Applies to recipient-facing emails and public pages. Does not change the dashboard language."}
          </p>
          <form.Field
            listeners={{
              onChange: () => {
                if (update.isError) {
                  update.reset();
                }
              },
            }}
            name="recipientLocale"
          >
            {(field) => (
              <SearchablePicker
                aria-describedby={localeDescriptionId}
                aria-labelledby={localeLabelId}
                contentClassName="w-[min(22rem,calc(100vw-2rem))]"
                disabled={update.isPending}
                emptyMessage="No matching languages"
                itemPlural="languages"
                itemSingular="language"
                label="Recipient language"
                mode="single"
                name="recipientLocale"
                onSelect={(nextId) => {
                  const decoded = Schema.decodeUnknownSync(
                    RecipientLocaleSchema
                  )(nextId);

                  field.handleChange(decoded);
                }}
                options={RECIPIENT_LOCALE_OPTIONS}
                searchPlaceholder="Search 50 languages"
                triggerClassName="w-full max-sm:h-11 pointer-coarse:h-11"
                triggerValue={formatLocaleLabel(field.state.value)}
                value={field.state.value}
              />
            )}
          </form.Field>
        </div>

        <div className="flex flex-col gap-2.5">
          <form.Field
            listeners={{
              onChange: () => {
                if (update.isError) {
                  update.reset();
                }
              },
            }}
            name="legalFooter"
          >
            {(field) => (
              <FormField
                areaRef={legalAreaRef}
                description="Optional statutory disclosures appended beneath your postal address in marketing and confirmation emails (up to 2,000 characters). Leave empty to omit."
                dir={selectedInfo.dir}
                disabled={update.isPending}
                field={field}
                label="Legal footer / Impressum"
                rows={5}
              />
            )}
          </form.Field>
          <div>
            <Button
              className="max-sm:h-11 max-sm:w-full max-sm:justify-center max-sm:text-base pointer-coarse:h-11 pointer-coarse:text-base"
              disabled={update.isPending}
              onClick={() => {
                if (update.isError) {
                  update.reset();
                }

                form.setFieldValue("legalFooter", GERMAN_IMPRESSUM_TEMPLATE);
                legalAreaRef.current?.focus();
              }}
              size="sm"
              type="button"
              variant="secondary"
            >
              Insert § 5 DDG Impressum template
            </Button>
          </div>
        </div>

        <div className="flex flex-col gap-5 border-t border-kumo-hairline pt-4">
          <form.Field
            listeners={{
              onChange: () => {
                if (update.isError) {
                  update.reset();
                }
              },
            }}
            name="privacyNoticeUrl"
          >
            {(field) => (
              <FormField
                description="Shown on signup forms, confirmation emails, the preference center, and GDPR/DPDPA exports."
                disabled={update.isPending}
                field={field}
                label="Privacy notice URL (optional)"
                placeholder="https://example.com/privacy"
                type="url"
              />
            )}
          </form.Field>
          <form.Field
            listeners={{
              onChange: () => {
                if (update.isError) {
                  update.reset();
                }
              },
            }}
            name="grievanceOfficerContact"
          >
            {(field) => (
              <FormField
                description="Optional https:// portal URL, mailto: address, or contact details for privacy complaints and DPDPA Rule 3 notices."
                disabled={update.isPending}
                field={field}
                label="Grievance officer contact or URL (optional)"
                placeholder="grievance@example.com or https://example.com/grievance"
              />
            )}
          </form.Field>
        </div>

        <PostalAddressFooterPreview
          caption="Localized campaign footer preview"
          legalFooter={typedLegalFooter}
          locale={selectedLocale}
          name={organization.name}
          postalAddress={organization.postalAddress ?? ""}
        />
        {update.isError ? (
          <Banner
            role="alert"
            title={recipientSettingsErrorMessage(update.error)}
            variant="error"
          />
        ) : null}
      </form>
    </SettingsSection>
  );
};

const RETENTION_DAYS_PATTERN = /^\d+$/u;

const RetentionDaysInputSchema = Schema.Trim.check(
  Schema.isPattern(RETENTION_DAYS_PATTERN, {
    message: `Enter a whole number from ${MIN_TRANSACTIONAL_BODY_RETENTION_DAYS} to ${MAX_TRANSACTIONAL_BODY_RETENTION_DAYS}.`,
  }),
  Schema.makeFilter(
    (raw) => Schema.is(TransactionalBodyRetentionDays)(Number(raw)),
    {
      message: `Enter a whole number from ${MIN_TRANSACTIONAL_BODY_RETENTION_DAYS} to ${MAX_TRANSACTIONAL_BODY_RETENTION_DAYS}.`,
    }
  )
);

const TransactionalSettingsForm = Schema.Struct({
  bodyRetentionDays: RetentionDaysInputSchema,
});

const transactionalSettingsErrorMessage = (error: Error) =>
  matchApiError(error, {
    fallback:
      "Mailquilt couldn’t save transactional body retention. Check your connection, then try again.",
    overrides: {
      InsufficientRole:
        "Only an organization owner or admin can change transactional body retention.",
    },
  });

const TransactionalSettingsSection = ({
  organization,
}: {
  readonly organization: Organization;
}) => {
  const canManage = hasRole(organization.role, "admin");
  const update = useUpdateTransactionalSettings(organization.id);
  const toasts = useConfirmationToast();
  const formId = useId();
  const inputId = useId();
  const labelId = useId();
  const descriptionId = useId();
  const errorId = useId();

  const synced = useSyncedDraft(
    {
      bodyRetentionDays: String(organization.transactionalBodyRetentionDays),
    },
    {
      isEqual: (a, b) => a.bodyRetentionDays === b.bodyRetentionDays,
      resetKey: organization.id,
    }
  );

  const form = useForm({
    defaultValues: synced.draft,
    onSubmit: ({ value }) => {
      if (update.isPending) {
        return;
      }

      const decoded = Schema.decodeSync(TransactionalSettingsForm)(value);
      const bodyRetentionDays = Number(decoded.bodyRetentionDays);

      update.mutate(
        { bodyRetentionDays },
        {
          onSuccess: (saved) => {
            const next = {
              bodyRetentionDays: String(saved.transactionalBodyRetentionDays),
            };

            synced.markSaved(next);
            form.reset(next);
            toasts.add({ title: "Saved transactional body retention" });
          },
        }
      );
    },
    validators: {
      onSubmit: Schema.toStandardSchemaV1(TransactionalSettingsForm),
    },
  });

  const isDirty = useStore(form.store, (state) => state.isDirty);

  useEffect(() => {
    if (isDirty || update.isPending) {
      return;
    }

    if (
      form.state.values.bodyRetentionDays !== synced.draft.bodyRetentionDays
    ) {
      form.reset(synced.draft);
    }
  }, [form, isDirty, synced.draft, update.isPending]);

  const typedDays = useStore(
    form.store,
    (state) => state.values.bodyRetentionDays
  );

  const isZeroDays = typedDays.trim() === "0";

  if (!canManage) {
    const days = organization.transactionalBodyRetentionDays;

    return (
      <SettingsSection
        about="Choose how long Mailquilt keeps rendered HTML, plain text, and attachments after delivery so failed messages can be replayed. Delivery metadata and bounce tracking are always kept."
        title="Transactional messages"
      >
        <div className="flex flex-col gap-3">
          <div className="flex flex-col gap-1">
            <p className="text-xs font-medium text-kumo-subtle">
              Body retention
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-sm font-medium text-kumo-strong tabular-nums">
                {days} {days === 1 ? "day" : "days"}
              </p>
              {days === 0 ? (
                <SquareChip tone="strong">
                  Immediate redact-on-delivery
                </SquareChip>
              ) : null}
            </div>
          </div>
          <p className="text-sm text-kumo-subtle">
            Only an organization owner or admin can change transactional body
            retention.
          </p>
        </div>
      </SettingsSection>
    );
  }

  return (
    <SettingsSection
      about="Choose how long Mailquilt keeps rendered HTML, plain text, and attachments after delivery so failed messages can be replayed. Delivery metadata and bounce tracking are always kept."
      footer={
        <BusyButton
          busy={update.isPending}
          busyLabel="Saving…"
          form={formId}
          type="submit"
          variant="primary"
        >
          Save changes
        </BusyButton>
      }
      title="Transactional messages"
    >
      <form
        className="flex flex-col gap-4"
        id={formId}
        noValidate
        onSubmit={(event) => submitForm(event, form)}
      >
        <form.Field
          listeners={{
            onChange: () => {
              if (update.isError) {
                update.reset();
              }
            },
          }}
          name="bodyRetentionDays"
        >
          {(field) => {
            const [firstError] = field.state.meta.errors;

            let errorMessage: string | undefined;

            if (firstError !== undefined) {
              errorMessage = Schema.is(Schema.String)(firstError)
                ? firstError
                : firstError.message;
            }

            return (
              <div className="flex flex-col gap-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <label
                    className="text-base font-medium text-kumo-default"
                    htmlFor={inputId}
                    id={labelId}
                  >
                    Body retention (0–365 days)
                  </label>
                  {isZeroDays ? (
                    <SquareChip tone="strong">
                      Immediate redact-on-delivery
                    </SquareChip>
                  ) : null}
                </div>
                <p className="text-sm text-kumo-subtle" id={descriptionId}>
                  Set to 0 days to immediately redact message bodies and
                  attachments on delivery for OTPs, password resets, or
                  sensitive health data (disables 1-click replay). Individual
                  API requests can override this window.
                </p>
                <div className="mt-0.5 flex flex-wrap items-center gap-2.5">
                  <Input
                    aria-describedby={
                      errorMessage === undefined
                        ? descriptionId
                        : `${descriptionId} ${errorId}`
                    }
                    aria-invalid={errorMessage !== undefined || undefined}
                    aria-labelledby={labelId}
                    className="w-32 max-sm:h-11 max-sm:text-lg pointer-coarse:h-11 pointer-coarse:text-lg"
                    disabled={update.isPending}
                    id={inputId}
                    inputMode="numeric"
                    max={MAX_TRANSACTIONAL_BODY_RETENTION_DAYS}
                    min={MIN_TRANSACTIONAL_BODY_RETENTION_DAYS}
                    name={field.name}
                    onBlur={field.handleBlur}
                    onChange={(event) => field.handleChange(event.target.value)}
                    step={1}
                    type="number"
                    value={field.state.value}
                  />
                  <span className="text-sm text-kumo-subtle">days</span>
                </div>
                {errorMessage === undefined ? null : (
                  <p
                    className="text-sm text-kumo-danger"
                    id={errorId}
                    role="alert"
                  >
                    {errorMessage}
                  </p>
                )}
              </div>
            );
          }}
        </form.Field>
        {update.isError ? (
          <Banner
            role="alert"
            title={transactionalSettingsErrorMessage(update.error)}
            variant="error"
          />
        ) : null}
      </form>
    </SettingsSection>
  );
};

const TrackingDomainSection = ({
  hosted,
  organization,
  trackingCnameTarget,
}: {
  readonly hosted: boolean;
  readonly organization: Organization;
  readonly trackingCnameTarget?: string | null;
}) => {
  const canManage = hasRole(organization.role, "admin");
  const { trackingDomain } = organization;

  const verified =
    trackingDomain !== null && organization.trackingDomainVerifiedAt !== null;

  const lastCheck = organization.trackingDomainLastCheck;
  const isWrongTarget = lastCheck?.problem === "wrong-target";
  const cnameTarget = lastCheck?.cnameTarget ?? trackingCnameTarget ?? null;

  let actionLabel = "Manage";
  let actionVariant: "primary" | "secondary" = "secondary";

  if (trackingDomain === null) {
    actionLabel = "Set up tracking domain";
    actionVariant = "primary";
  } else if (!verified) {
    actionLabel = "Verify DNS";
    actionVariant = "primary";
  }

  let statusSummary: React.ReactNode;

  if (trackingDomain === null) {
    statusSummary = (
      <>
        <p className="text-sm font-medium text-kumo-strong">Not configured</p>
        <p className="text-sm text-pretty text-kumo-subtle">
          {canManage
            ? "Add a subdomain such as track.yourdomain.com to use your own domain for tracked links."
            : "Only an organization owner or admin can set up a tracking domain."}
        </p>
      </>
    );
  } else if (verified) {
    statusSummary = (
      <>
        <div className="flex flex-wrap items-center gap-2">
          <span className="mq-inline-mono min-w-0 font-medium text-kumo-strong">
            <Breakable value={trackingDomain} />
          </span>
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-kumo-strong">
            <span
              aria-hidden="true"
              className="flex size-4 items-center justify-center rounded-quilt bg-(--mq-block-ink) text-kumo-inverse"
            >
              <CheckIcon className="size-2.5" weight="bold" />
            </span>
            <span>Verified</span>
          </span>
        </div>
        <p className="text-sm text-pretty text-kumo-subtle">
          {verifiedHttpsCopy(hosted)}
        </p>
      </>
    );
  } else {
    const unverifiedSuffix = hosted
      ? "to finish setup. HTTPS certificates issue on first request after verification."
      : "to finish setup, then configure TLS in your reverse proxy for HTTPS.";

    statusSummary = (
      <>
        <div className="flex flex-wrap items-center gap-2">
          <span className="mq-inline-mono min-w-0 font-medium text-kumo-strong">
            <Breakable value={trackingDomain} />
          </span>
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-kumo-default">
            <QuiltStatusBlock
              tone={isWrongTarget ? "slot-danger" : "slot-warn"}
            />
            <span>{isWrongTarget ? "DNS mismatch" : "Awaiting CNAME"}</span>
          </span>
        </div>
        <p className="text-sm text-pretty text-kumo-subtle">
          {cnameTarget === null ? (
            `Point a CNAME record ${unverifiedSuffix}`
          ) : (
            <>
              Point a CNAME record to{" "}
              <span className="mq-inline-mono">
                <Breakable value={cnameTarget} />
              </span>{" "}
              {unverifiedSuffix}
            </>
          )}
        </p>
      </>
    );
  }

  let actionControl: React.ReactNode = null;

  if (canManage) {
    actionControl = (
      <LinkButton
        className="shrink-0 max-sm:h-11 max-sm:w-full max-sm:justify-center max-sm:text-base"
        href="/settings/tracking-domain"
        size="sm"
        variant={actionVariant}
      >
        {actionLabel}
      </LinkButton>
    );
  } else if (trackingDomain !== null) {
    actionControl = (
      <LinkButton
        className="shrink-0 max-sm:h-11 max-sm:w-full max-sm:justify-center max-sm:text-base"
        href="/settings/tracking-domain"
        size="sm"
        variant="secondary"
      >
        View details
      </LinkButton>
    );
  }

  return (
    <SettingsSection
      about="Tracked links and open pixels use this domain instead of the app’s own address. Required on hosted installs to enable tracking."
      title="Tracking domain"
    >
      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl bg-kumo-base px-4 py-3.5 ring ring-kumo-hairline">
          <div className="flex min-w-0 flex-col gap-1">{statusSummary}</div>
          {actionControl}
        </div>

        {trackingDomain === null ? null : (
          <TrackedLinkPreview trackingDomain={trackingDomain} />
        )}
      </div>
    </SettingsSection>
  );
};

const deleteOrgErrorMessage = (error: Error) =>
  matchApiError(error, {
    fallback:
      "Mailquilt couldn’t delete the organization. Check your connection, then try again.",
    overrides: {
      InsufficientRole:
        "Only an organization owner can delete this organization.",
      RecentSignInRequired: recentSignInMessage("Deleting an organization"),
    },
  });

const confirmOrganizationNameSchema = (name: string) =>
  Schema.Struct({
    confirmation: Schema.Trim.check(
      Schema.makeFilter((value) => value === name, {
        message: `Type “${name}” to confirm deletion.`,
      })
    ),
  });

const EMPTY_SECURITY_FILTER: SecurityEventsFilter = {};

const buildSecurityFilter = (
  cursor: PageCursor<SecurityEventId>,
  kind: SecurityEventsFilter["kind"]
) => {
  if (kind === undefined) {
    return { ...cursor } satisfies SecurityEventsFilter;
  }

  return { ...cursor, kind } satisfies SecurityEventsFilter;
};

const visibleSettingsTabs = (role: Organization["role"]) =>
  BASE_SETTINGS_TABS.filter(
    (tab) => tab.minRole === undefined || hasRole(role, tab.minRole)
  );

const DeleteOrganizationDialog = ({
  finalFocus,
  onDeleted,
  onExited,
  onOpenChange,
  open,
  organization,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onExited: () => void;
  readonly finalFocus: React.RefObject<HTMLButtonElement | null>;
  readonly organization: Organization;
  readonly onDeleted?: () => void;
}) => {
  const remove = useDeleteOrganization(organization.id);
  const toasts = useConfirmationToast();
  const formId = useId();
  const confirmRef = useRef<HTMLInputElement>(null);

  const form = useForm({
    defaultValues: { confirmation: "" },
    onSubmit: () => {
      if (remove.isPending) {
        return;
      }

      remove.mutate(undefined, {
        onSuccess: () => {
          toasts.add({ title: `Deleted ${organization.name}` });
          onOpenChange(false);
          onDeleted?.();
        },
      });
    },
    validators: {
      onSubmit: Schema.toStandardSchemaV1(
        confirmOrganizationNameSchema(organization.name)
      ),
    },
  });

  const deleteErrorBanner = (() => {
    if (!remove.isError) {
      return null;
    }

    const message = deleteOrgErrorMessage(remove.error);

    return isApiErrorTag(remove.error, "RecentSignInRequired") ? (
      <RecentSignInErrorBanner message={message} />
    ) : (
      <Banner
        icon={<WarningCircleIcon />}
        role="alert"
        title={message}
        variant="error"
      />
    );
  })();

  return (
    <ActionDialog
      actionLabel="Delete organization"
      busy={remove.isPending}
      description={`This permanently deletes ${organization.name}, its contacts, lists, campaigns, API keys, and provider connections. This cannot be undone.`}
      destructive
      finalFocus={finalFocus}
      formId={formId}
      initialFocus={confirmRef}
      onExited={onExited}
      onOpenChange={onOpenChange}
      open={open}
      title="Delete organization"
    >
      <form
        className="flex flex-col gap-4"
        id={formId}
        noValidate
        onSubmit={(event) => submitForm(event, form)}
      >
        <form.Field name="confirmation">
          {(field) => (
            <FormField
              autoComplete="off"
              description={`Type “${organization.name}” to confirm.`}
              field={field}
              label="Organization name"
              placeholder={organization.name}
              ref={confirmRef}
              required
            />
          )}
        </form.Field>
        <RecentSignInDisclosure action="Deleting an organization" />
        {deleteErrorBanner}
      </form>
    </ActionDialog>
  );
};

const DeleteOrganizationSection = ({
  onDeleted,
  organization,
}: {
  readonly organization: Organization;
  readonly onDeleted?: () => void;
}) => {
  const dialog = useDialog();
  const buttonRef = useRef<HTMLButtonElement>(null);

  return (
    <>
      {organization.role === "owner" ? (
        <SettingsSection
          about={`Permanently deletes ${organization.name}, its contacts, lists, campaigns, and provider connections. Requires a sign-in within the last ${RECENT_SIGN_IN_WINDOW_MINUTES} minutes.`}
          title="Delete organization"
        >
          <div className="flex flex-col gap-4 rounded-xl border border-kumo-hairline bg-kumo-elevated px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-sm text-kumo-subtle">
              This cannot be undone. All owners are notified by email when an
              organization is deleted.
            </p>
            <Button
              className="shrink-0 max-sm:h-11 max-sm:w-full max-sm:justify-center"
              onClick={() => dialog.setOpen(true)}
              ref={buttonRef}
              type="button"
              variant="secondary-destructive"
            >
              Delete organization
            </Button>
          </div>
        </SettingsSection>
      ) : null}
      <DeleteOrganizationDialog
        finalFocus={buttonRef}
        key={dialog.key}
        onDeleted={onDeleted}
        onExited={dialog.handleExited}
        onOpenChange={dialog.handleOpenChange}
        open={dialog.open}
        organization={organization}
      />
    </>
  );
};

const ReturnToCampaignBanner = ({
  postalReady,
  returnToCampaign,
}: {
  readonly postalReady: boolean;
  readonly returnToCampaign: CampaignId;
}) => (
  <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-kumo-elevated px-4 py-3 ring ring-kumo-hairline">
    <p className="text-sm text-kumo-default">
      {postalReady
        ? "Postal address saved. You can return to your campaign."
        : "Add your organization’s postal address below, then return to your campaign."}
    </p>
    <LinkButton
      className="shrink-0 max-sm:h-11 max-sm:w-full max-sm:justify-center max-sm:text-base"
      href={`/campaigns/${returnToCampaign}`}
      size="sm"
      variant={postalReady ? "primary" : "secondary"}
    >
      Back to campaign
    </LinkButton>
  </div>
);

const SettingsTabPanel = ({
  currentFilter,
  currentTab,
  highlightedApprovalId,
  hosted,
  onDeleted,
  onOutboundWebhooksViewChange,
  onSecurityKindChange,
  onSecurityPage,
  organization,
  outboundWebhooksView,
  publicPagesOrigin,
  trackingCnameTarget,
}: {
  readonly currentFilter: SecurityEventsFilter;
  readonly currentTab: OrganizationSettingsTab;
  readonly highlightedApprovalId?: McpApprovalRequestId | undefined;
  readonly hosted: boolean;
  readonly onDeleted?: () => void;
  readonly onOutboundWebhooksViewChange?: (
    view: OutboundWebhooksSubView
  ) => void;
  readonly onSecurityKindChange: (kind: SecurityEventsFilter["kind"]) => void;
  readonly onSecurityPage: (cursor: PageCursor<SecurityEventId>) => void;
  readonly organization: Organization;
  readonly outboundWebhooksView?: OutboundWebhooksSubView;
  readonly publicPagesOrigin?: string | null | undefined;
  readonly trackingCnameTarget?: string | null;
}) => {
  if (currentTab === "general") {
    return (
      <div>
        <OrganizationNameSection
          key={organization.id}
          organization={organization}
        />
        <PostalAddressSection organization={organization} />
        <RecipientSettingsSection organization={organization} />
        <PreferenceCenterSection organization={organization} />
        <TransactionalSettingsSection organization={organization} />
        <TrackingDomainSection
          hosted={hosted}
          organization={organization}
          trackingCnameTarget={trackingCnameTarget}
        />
        <PublicArchiveSection
          key={`archive-${organization.id}`}
          organization={organization}
          publicPagesOrigin={publicPagesOrigin}
        />
        <TransferOwnershipSection
          hosted={hosted}
          key={`transfer-${organization.id}`}
          organization={organization}
        />
        <DeleteOrganizationSection
          onDeleted={onDeleted}
          organization={organization}
        />
      </div>
    );
  }

  if (currentTab === "brand-kit") {
    return <BrandKitTab organization={organization} />;
  }

  if (currentTab === "members") {
    return <MembersTab organization={organization} />;
  }

  if (currentTab === "api-keys") {
    return <ApiKeysTab organization={organization} />;
  }

  if (currentTab === "mcp-approvals") {
    return (
      <div>
        <AiWritingSection organization={organization} />
        {hasRole(organization.role, "admin") ? (
          <McpSettingsTab
            highlightedApprovalId={highlightedApprovalId}
            organization={organization}
          />
        ) : (
          <SettingsSection
            about="MCP clients and human approval queues for bulk sends and live automations."
            title="MCP & agents"
          >
            <p className="text-sm text-kumo-subtle">
              Only organization owners and admins can view or manage MCP clients
              and approval requests.
            </p>
          </SettingsSection>
        )}
      </div>
    );
  }

  if (currentTab === "incoming-webhooks") {
    return <IncomingWebhooksTab organization={organization} />;
  }

  if (currentTab === "outbound-webhooks") {
    return (
      <OutboundWebhooksTab
        initialView={outboundWebhooksView}
        onViewChange={onOutboundWebhooksViewChange}
        organization={organization}
        view={outboundWebhooksView}
      />
    );
  }

  if (currentTab === "address-checks") {
    return <AddressChecksTab organization={organization} />;
  }

  return (
    <OrganizationSecurityTab
      filter={currentFilter}
      onKindChange={onSecurityKindChange}
      onPage={onSecurityPage}
      organization={organization}
    />
  );
};

/**
 * Tabbed Organization settings (Direction A: General, Members, API keys,
 * Security log). Defaults to `general` so `/settings` immediately shows
 * Postal address and Tracking domain.
 */
export const OrganizationSettingsPage = ({
  activeTab,
  highlightedApprovalId,
  hosted = false,
  onDeleted,
  onOutboundWebhooksViewChange,
  onSecurityFilterChange,
  onSecurityPage,
  onTabChange,
  organization,
  outboundWebhooksView,
  publicPagesOrigin,
  returnToCampaign,
  securityFilter = EMPTY_SECURITY_FILTER,
  trackingCnameTarget,
}: {
  readonly organization: Organization;
  readonly activeTab?: OrganizationSettingsTab;
  readonly highlightedApprovalId?: McpApprovalRequestId | undefined;
  readonly hosted?: boolean;
  readonly onOutboundWebhooksViewChange?: (
    view: OutboundWebhooksSubView
  ) => void;
  readonly onTabChange?: (tab: OrganizationSettingsTab) => void;
  readonly outboundWebhooksView?: OutboundWebhooksSubView;
  readonly publicPagesOrigin?: string | null | undefined;
  readonly returnToCampaign?: CampaignId;
  readonly securityFilter?: SecurityEventsFilter;
  readonly onSecurityFilterChange?: (filter: SecurityEventsFilter) => void;
  readonly onSecurityPage?: (cursor: PageCursor<SecurityEventId>) => void;
  readonly onDeleted?: () => void;
  readonly trackingCnameTarget?: string | null;
}) => {
  const [localTab, setLocalTab] = useState<OrganizationSettingsTab>("general");
  const [localFilter, setLocalFilter] = useState<SecurityEventsFilter>({});

  const [scrollOverflow, setScrollOverflow] = useState({
    canScrollLeft: false,
    canScrollRight: false,
  });

  const tabsId = useId();
  const tabsContainerRef = useRef<HTMLDivElement>(null);

  const availableTabs = visibleSettingsTabs(organization.role);
  const currentTab = activeTab ?? localTab;

  const currentTabInList = availableTabs.some((tab) => tab.id === currentTab);

  useEffect(() => {
    const container = tabsContainerRef.current;

    if (container === null || availableTabs.length === 0) {
      return;
    }

    const tablist = container.querySelector<HTMLElement>('[role="tablist"]');

    const updateScrollFade = () => {
      if (tablist === null) {
        return;
      }

      const maxScroll = Math.max(0, tablist.scrollWidth - tablist.clientWidth);
      const nextLeft = tablist.scrollLeft > 1;
      const nextRight = maxScroll - tablist.scrollLeft > 1;

      setScrollOverflow((prev) =>
        prev.canScrollLeft === nextLeft && prev.canScrollRight === nextRight
          ? prev
          : { canScrollLeft: nextLeft, canScrollRight: nextRight }
      );
    };

    const scrollActiveTabIntoView = () => {
      const activeTabButton = container.querySelector<HTMLElement>(
        `#${CSS.escape(`${tabsId}-tab-${currentTab}`)}`
      );

      if (tablist !== null && activeTabButton !== null) {
        const maxScroll = Math.max(
          0,
          tablist.scrollWidth - tablist.clientWidth
        );

        if (maxScroll > 0) {
          const fadeClearance = 32;
          const listRect = tablist.getBoundingClientRect();
          const tabRect = activeTabButton.getBoundingClientRect();

          if (tabRect.right > listRect.right - fadeClearance) {
            tablist.scrollLeft = Math.min(
              maxScroll,
              tablist.scrollLeft +
                Math.ceil(tabRect.right - (listRect.right - fadeClearance))
            );
          } else if (tabRect.left < listRect.left + fadeClearance) {
            tablist.scrollLeft = Math.max(
              0,
              tablist.scrollLeft -
                Math.ceil(listRect.left + fadeClearance - tabRect.left)
            );
          }
        }
      }

      updateScrollFade();
    };

    scrollActiveTabIntoView();

    if (tablist !== null) {
      tablist.addEventListener("scroll", updateScrollFade, { passive: true });
    }

    const observer =
      "ResizeObserver" in globalThis
        ? new ResizeObserver(scrollActiveTabIntoView)
        : null;

    if (observer !== null) {
      observer.observe(container);

      if (tablist !== null) {
        observer.observe(tablist);
      }
    }

    return () => {
      if (tablist !== null) {
        tablist.removeEventListener("scroll", updateScrollFade);
      }

      observer?.disconnect();
    };
  }, [availableTabs.length, currentTab, tabsId]);

  const currentFilter =
    onSecurityFilterChange || onSecurityPage ? securityFilter : localFilter;

  const selectTab = (tab: OrganizationSettingsTab) => {
    if (onTabChange) {
      onTabChange(tab);
    } else {
      setLocalTab(tab);
    }
  };

  const handleSecurityPage = (cursor: PageCursor<SecurityEventId>) => {
    const nextFilter = buildSecurityFilter(cursor, currentFilter.kind);

    if (onSecurityFilterChange) {
      onSecurityFilterChange(nextFilter);
    } else if (onSecurityPage) {
      onSecurityPage(cursor);
    } else {
      setLocalFilter(nextFilter);
    }
  };

  const handleSecurityKindChange = (kind: SecurityEventsFilter["kind"]) => {
    const nextFilter: SecurityEventsFilter = kind === undefined ? {} : { kind };

    if (onSecurityFilterChange) {
      onSecurityFilterChange(nextFilter);
    } else {
      setLocalFilter(nextFilter);
    }
  };

  const showReturnBanner =
    currentTab === "general" && returnToCampaign !== undefined;

  return (
    <PageFrame>
      <div className="mq-capped">
        <PageHeader
          description={`These apply to everyone in ${sentenceEnd(organization.name)}`}
          title="Settings"
          titleDetail={organization.name}
        />
        {showReturnBanner ? (
          <ReturnToCampaignBanner
            postalReady={organization.postalAddress !== null}
            returnToCampaign={returnToCampaign}
          />
        ) : null}
        <UnderlineTabs
          containerRef={tabsContainerRef}
          onValueChange={(value) => {
            if (isOrganizationSettingsTab(value, availableTabs)) {
              selectTab(value);
            }
          }}
          scrollFade={scrollOverflow}
          tabs={availableTabs.map((tab) => ({
            label: tab.label,
            render: (props) => (
              <button
                {...props}
                aria-controls={
                  tab.id === currentTab
                    ? `${tabsId}-panel-${tab.id}`
                    : undefined
                }
                id={`${tabsId}-tab-${tab.id}`}
                type="button"
              />
            ),
            value: tab.id,
          }))}
          value={currentTabInList ? currentTab : ""}
          wrapperClassName="mt-6"
        />
        <div
          aria-labelledby={
            currentTabInList ? `${tabsId}-tab-${currentTab}` : undefined
          }
          className="mt-6"
          id={`${tabsId}-panel-${currentTab}`}
          role="tabpanel"
        >
          <SettingsTabPanel
            currentFilter={currentFilter}
            currentTab={currentTab}
            highlightedApprovalId={highlightedApprovalId}
            hosted={hosted}
            onDeleted={onDeleted}
            onOutboundWebhooksViewChange={onOutboundWebhooksViewChange}
            onSecurityKindChange={handleSecurityKindChange}
            onSecurityPage={handleSecurityPage}
            organization={organization}
            outboundWebhooksView={outboundWebhooksView}
            publicPagesOrigin={publicPagesOrigin}
            trackingCnameTarget={trackingCnameTarget}
          />
        </div>
      </div>
    </PageFrame>
  );
};
