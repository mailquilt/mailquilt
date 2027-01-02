import { Banner, Button, Checkbox, Switch } from "@cloudflare/kumo";
import {
  ContactFieldName,
  ContactFieldTypeSchema,
  NewContactFieldKey,
} from "@repo/domain";
import type {
  AddressVerificationVendor,
  ContactField,
  ContactImport,
  Organization,
} from "@repo/domain";
import { useForm } from "@tanstack/react-form";
import { Schema } from "effect";
import { useId, useRef, useState } from "react";

import { isApiErrorTag } from "../../../api-errors.ts";
import { FormField } from "../../../forms/form-field.tsx";
import { submitForm } from "../../../forms/submit-form.ts";
import { PlusIcon } from "../../../icons/icons.tsx";
import { ActionDialog } from "../../../layout/action-dialog.tsx";
import { BusyButton } from "../../../layout/busy-button.tsx";
import { PatchLoader } from "../../../layout/empty-state.tsx";
import { SearchablePicker } from "../../../layout/searchable-picker.tsx";
import type { SearchablePickerOption } from "../../../layout/searchable-picker.tsx";
import { SettingsSection } from "../../../layout/settings-section.tsx";
import { useConfirmationToast } from "../../../layout/toast.tsx";
import { addressVerificationVendorInfo } from "../../../organizations/address-verification-vendors.ts";
import { useCreateContactField } from "../../audience-api.ts";
import type { useContactImportVerificationEstimate } from "../../audience-api.ts";
import { formatCount, formatRows } from "../../format.ts";
import { LabeledSelect } from "../../labeled-select.tsx";
import {
  createInlineFieldErrorMessage,
  ImportSection,
  mailchimpFileRowCopy,
  platformOptionFor,
  StatusChip,
  subscribedCopyFor,
  suggestInlineFieldKey,
  unsubscribedCopyFor,
} from "./shared.tsx";

const NewInlineFieldSchema = Schema.Struct({
  key: NewContactFieldKey,
  name: ContactFieldName,
  type: ContactFieldTypeSchema,
});

const INLINE_FIELD_TYPE_OPTIONS = [
  { label: "Text", value: "text" },
  { label: "Number", value: "number" },
  { label: "Date", value: "date" },
  { label: "Boolean", value: "boolean" },
] as const;

export const ColumnMappingRow = ({
  currentTarget,
  header,
  helperText,
  index,
  isEmailSample,
  mappingOptions,
  onSelect,
  triggerLabel,
  triggerRef,
}: {
  readonly currentTarget: string;
  readonly header: string;
  readonly helperText: string;
  readonly index: number;
  readonly isEmailSample: boolean;
  readonly mappingOptions: readonly SearchablePickerOption[];
  readonly onSelect: (next: string) => void;
  readonly triggerLabel: string;
  readonly triggerRef: React.Ref<HTMLButtonElement>;
}) => {
  const pickerId = useId();
  const columnLabel = header || `Column ${index + 1}`;

  return (
    <div className="flex flex-col gap-1.5">
      <label
        className="mq-inline-mono text-sm font-medium text-kumo-strong"
        htmlFor={pickerId}
      >
        {columnLabel}
      </label>
      <SearchablePicker
        align="start"
        emptyMessage="No matching fields"
        id={pickerId}
        itemPlural="fields"
        itemSingular="field"
        label={`Map ${columnLabel}`}
        mode="single"
        onSelect={onSelect}
        options={mappingOptions}
        searchPlaceholder="Search fields"
        triggerClassName="w-full max-sm:h-11 pointer-coarse:h-11"
        triggerRef={triggerRef}
        triggerValue={triggerLabel}
        value={currentTarget}
      />
      <p className="truncate text-xs text-kumo-subtle">
        {isEmailSample ? (
          <span className="mq-inline-mono">{helperText}</span>
        ) : (
          helperText
        )}
      </p>
    </div>
  );
};

const OptOutUnsubscribedRow = ({
  checked,
  disabled,
  hasLists,
  onChange,
  selectedListCount,
  unsubscribedCount,
}: {
  readonly checked: boolean;
  readonly disabled: boolean;
  readonly hasLists: boolean;
  readonly onChange: (next: boolean) => void;
  readonly selectedListCount: number;
  readonly unsubscribedCount: number;
}) => {
  const switchId = useId();
  const labelId = useId();
  const descId = useId();

  const needsListWarning = selectedListCount === 0 && !checked;
  const usingOptOutFallback = selectedListCount === 0 && checked;

  const warningDescription = hasLists
    ? "Without a target list, unsubscribed rows are imported as regular contacts unless you turn organization-wide opt-out on or select a target list below."
    : "Without a target list, unsubscribed rows are imported as regular contacts unless you turn organization-wide opt-out on.";

  const fallbackDescription = hasLists
    ? "No target list is selected, so unsubscribed rows will be recorded as organization-wide opt-outs. Select a list below to also record list-level unsubscribes (you can then turn organization-wide opt-out off)."
    : "No target list is available yet, so unsubscribed rows will be recorded as organization-wide opt-outs.";

  return (
    <div className="flex flex-col gap-3 py-3.5 last:pb-0">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
        <div className="min-w-48 flex-1">
          <label
            className="block text-sm font-semibold text-kumo-strong"
            htmlFor={switchId}
            id={labelId}
          >
            Also mark unsubscribed rows as organization-wide opt-out
          </label>
          <p className="mt-0.5 text-sm text-kumo-subtle" id={descId}>
            Prevents these {formatCount(unsubscribedCount)}{" "}
            {unsubscribedCount === 1 ? "address" : "addresses"} from receiving
            any marketing campaign across all lists.
          </p>
        </div>
        <Switch
          aria-describedby={descId}
          aria-labelledby={labelId}
          checked={checked}
          disabled={disabled}
          id={switchId}
          onCheckedChange={onChange}
        />
      </div>

      {needsListWarning ? (
        <Banner
          description={warningDescription}
          role="alert"
          title="Unsubscribed rows won’t be recorded"
          variant="alert"
        />
      ) : null}

      {usingOptOutFallback ? (
        <Banner
          description={fallbackDescription}
          title="Preserving unsubscribed rows via opt-out"
        />
      ) : null}
    </div>
  );
};

export const PlatformFidelityCard = ({
  disabled,
  hasLists,
  headingRef,
  job,
  onOptOutChange,
  optOutUnsubscribed,
  selectedListCount,
}: {
  readonly disabled: boolean;
  readonly hasLists: boolean;
  readonly headingRef: React.Ref<HTMLHeadingElement>;
  readonly job: ContactImport;
  readonly onOptOutChange: (next: boolean) => void;
  readonly optOutUnsubscribed: boolean;
  readonly selectedListCount: number;
}) => {
  const platform = platformOptionFor(job.sourcePlatform);
  const summary = job.previewSummary;
  const suppressedTotal = summary.hardBounce + summary.complaint;

  const subscribedCopy = subscribedCopyFor(
    summary.subscribed,
    selectedListCount
  );

  const unsubscribedCopy = unsubscribedCopyFor(
    summary.unsubscribed,
    selectedListCount,
    optOutUnsubscribed
  );

  if (job.sourcePlatform === "mailchimp" && job.sourceFiles.length > 0) {
    return (
      <ImportSection
        about="Existing unsubscribes and opt-outs are never overwritten."
        headingRef={headingRef}
        title="Detected Mailchimp files"
      >
        <div className="divide-y divide-kumo-hairline">
          {job.sourceFiles.map((file) => {
            const rowCopy = mailchimpFileRowCopy(
              file.disposition,
              file.rowCount,
              summary.detectedTagCount,
              selectedListCount,
              optOutUnsubscribed
            );

            return (
              <div
                className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3 first:pt-0 last:pb-0"
                key={file.name}
              >
                <div className="min-w-48 flex-1">
                  <p className="mq-inline-mono font-semibold text-kumo-strong">
                    {file.name}
                  </p>
                  <p className="mt-0.5 text-sm text-kumo-subtle">
                    {rowCopy.description}
                  </p>
                </div>
                <StatusChip
                  label={rowCopy.chip.label}
                  tone={rowCopy.chip.tone}
                />
              </div>
            );
          })}

          {summary.unsubscribed > 0 ? (
            <OptOutUnsubscribedRow
              checked={optOutUnsubscribed}
              disabled={disabled}
              hasLists={hasLists}
              onChange={onOptOutChange}
              selectedListCount={selectedListCount}
              unsubscribedCount={summary.unsubscribed}
            />
          ) : null}
        </div>
      </ImportSection>
    );
  }

  return (
    <ImportSection
      about="Detected automatically from export columns."
      headingRef={headingRef}
      title={`${platform.name} status & consent mapping`}
    >
      <div className="divide-y divide-kumo-hairline">
        {summary.subscribed > 0 ? (
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3 first:pt-0 last:pb-0">
            <div className="min-w-48 flex-1">
              <p className="text-sm font-semibold text-kumo-strong">
                Active subscribers
              </p>
              <p className="mt-0.5 text-sm text-kumo-subtle">
                {subscribedCopy.description}
              </p>
            </div>
            <StatusChip
              label={subscribedCopy.chip.label}
              tone={subscribedCopy.chip.tone}
            />
          </div>
        ) : null}

        {summary.unsubscribed > 0 ? (
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3 first:pt-0 last:pb-0">
            <div className="min-w-48 flex-1">
              <p className="text-sm font-semibold text-kumo-strong">
                Unsubscribed or disabled rows
              </p>
              <p className="mt-0.5 text-sm text-kumo-subtle">
                {unsubscribedCopy.description}
              </p>
            </div>
            <StatusChip
              label={unsubscribedCopy.chip.label}
              tone={unsubscribedCopy.chip.tone}
            />
          </div>
        ) : null}

        {summary.optedOut > 0 ? (
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3 first:pt-0 last:pb-0">
            <div className="min-w-48 flex-1">
              <p className="text-sm font-semibold text-kumo-strong">
                {job.sourcePlatform === "listmonk" ||
                job.sourcePlatform === "brevo"
                  ? "Blocklisted rows"
                  : "Suppressed or opted-out rows"}
              </p>
              <p className="mt-0.5 text-sm text-kumo-subtle">
                {formatRows(summary.optedOut)} will be recorded with an
                organization-wide opt-out.
              </p>
            </div>
            <StatusChip label="Opted out" tone="muted" />
          </div>
        ) : null}

        {suppressedTotal > 0 ? (
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3 first:pt-0 last:pb-0">
            <div className="min-w-48 flex-1">
              <p className="text-sm font-semibold text-kumo-strong">
                Bounced &amp; complained rows
              </p>
              <p className="mt-0.5 text-sm text-kumo-subtle">
                {formatCount(suppressedTotal)}{" "}
                {suppressedTotal === 1 ? "address" : "addresses"} will be added
                as permanent bounce or complaint suppressions.
              </p>
            </div>
            <StatusChip label="Suppressed" tone="danger" />
          </div>
        ) : null}

        {summary.nonSubscribed > 0 ? (
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3 first:pt-0 last:pb-0">
            <div className="min-w-48 flex-1">
              <p className="text-sm font-semibold text-kumo-strong">
                Non-subscribed rows
              </p>
              <p className="mt-0.5 text-sm text-kumo-subtle">
                {formatRows(summary.nonSubscribed)} will be imported as contacts
                without subscribing to marketing lists.
              </p>
            </div>
            <StatusChip label="Non-subscribed" tone="muted" />
          </div>
        ) : null}

        {summary.unsubscribed > 0 ? (
          <OptOutUnsubscribedRow
            checked={optOutUnsubscribed}
            disabled={disabled}
            hasLists={hasLists}
            onChange={onOptOutChange}
            selectedListCount={selectedListCount}
            unsubscribedCount={summary.unsubscribed}
          />
        ) : null}
      </div>
    </ImportSection>
  );
};

export const InlineCreateFieldDialog = ({
  finalFocus,
  initialName,
  mappedForColumn,
  onCreated,
  onExited,
  onOpenChange,
  open,
  organization,
}: {
  readonly finalFocus: React.RefObject<HTMLElement | null>;
  readonly initialName: string;
  readonly mappedForColumn: boolean;
  readonly onCreated: (field: ContactField) => void;
  readonly onExited?: () => void;
  readonly onOpenChange: (open: boolean) => void;
  readonly open: boolean;
  readonly organization: Organization;
}) => {
  const create = useCreateContactField(organization.id);
  const toasts = useConfirmationToast();
  const formId = useId();
  const nameInput = useRef<HTMLInputElement>(null);
  const keyInput = useRef<HTMLInputElement>(null);
  const [keyEdited, setKeyEdited] = useState(false);

  const clearCreateError = () => {
    if (create.isError) {
      create.reset();
    }
  };

  const defaultValues: typeof NewInlineFieldSchema.Encoded = {
    key: suggestInlineFieldKey(initialName),
    name: initialName,
    type: "text",
  };

  const form = useForm({
    defaultValues,
    onSubmit: ({ value }) => {
      if (create.isPending) {
        return;
      }

      const decoded = Schema.decodeSync(NewInlineFieldSchema)(value);

      create.mutate(decoded, {
        onError: (error) => {
          if (isApiErrorTag(error, "ContactFieldAlreadyExists")) {
            form.setFieldMeta("key", (meta) => ({
              ...meta,
              errorMap: {
                ...meta.errorMap,
                onSubmit: {
                  message: `${organization.name} already has a custom field with this key.`,
                },
              },
            }));
            keyInput.current?.focus();
          }
        },
        onSuccess: (created) => {
          onOpenChange(false);
          onCreated(created);

          if (mappedForColumn) {
            toasts.add({
              description: "Mapped for this import.",
              title: `Added ${created.name}`,
            });
          } else {
            toasts.add({
              title: `Created custom field “${created.name}”.`,
            });
          }
        },
      });
    },
    validators: { onSubmit: Schema.toStandardSchemaV1(NewInlineFieldSchema) },
  });

  const problem =
    create.isError && !isApiErrorTag(create.error, "ContactFieldAlreadyExists")
      ? createInlineFieldErrorMessage(create.error)
      : undefined;

  return (
    <ActionDialog
      actionLabel="Add field"
      busy={create.isPending}
      description="Key and type are fixed once created. You can rename the display name anytime."
      finalFocus={finalFocus}
      formId={formId}
      initialFocus={nameInput}
      onExited={onExited}
      onOpenChange={onOpenChange}
      open={open}
      title="Add custom field"
    >
      <form
        className="flex flex-col gap-4"
        id={formId}
        noValidate
        onSubmit={(event) => submitForm(event, form)}
      >
        {problem === undefined ? null : (
          <Banner role="alert" title={problem} variant="error" />
        )}
        <form.Field
          listeners={{
            onChange: ({ value }) => {
              clearCreateError();

              if (!keyEdited) {
                form.setFieldValue("key", suggestInlineFieldKey(value), {
                  dontRunListeners: true,
                });
              }
            },
          }}
          name="name"
        >
          {(field) => (
            <FormField
              autoComplete="off"
              className="w-full"
              field={field}
              label="Field name"
              placeholder="First name"
              ref={nameInput}
            />
          )}
        </form.Field>
        <form.Field
          listeners={{
            onChange: () => {
              clearCreateError();
              setKeyEdited(true);
            },
          }}
          name="key"
        >
          {(field) => (
            <FormField
              autoCapitalize="none"
              autoComplete="off"
              autoCorrect="off"
              className="w-full font-mono"
              description="Lowercase letters, numbers, and underscores."
              field={field}
              label="Field key"
              placeholder="first_name"
              ref={keyInput}
              spellCheck={false}
            />
          )}
        </form.Field>
        <form.Field name="type">
          {(field) => (
            <LabeledSelect
              className="w-full max-sm:h-11 max-sm:text-lg pointer-coarse:h-11 pointer-coarse:text-lg"
              items={INLINE_FIELD_TYPE_OPTIONS}
              label="Field type"
              onValueChange={(next) => {
                const parsed = Schema.decodeUnknownOption(
                  ContactFieldTypeSchema
                )(next);

                if (parsed._tag === "Some") {
                  field.handleChange(parsed.value);
                }
              }}
              value={field.state.value}
            />
          )}
        </form.Field>
      </form>
    </ActionDialog>
  );
};

const VerificationEstimateCard = ({
  estimate,
  onSkipChange,
  skipAddressVerification,
}: {
  readonly estimate: {
    readonly alreadyMailedCount: number;
    readonly billableCount: number;
    readonly cachedCount: number;
    readonly onlyUnmailed: boolean;
    readonly totalUniqueCount: number;
    readonly vendor: AddressVerificationVendor | null;
  };
  readonly onSkipChange: (skip: boolean) => void;
  readonly skipAddressVerification: boolean;
}) => {
  const vendor = addressVerificationVendorInfo(estimate.vendor ?? "zerobounce");

  return (
    <SettingsSection
      about="Third-party verification connected."
      title={`${vendor.name} verification estimate`}
    >
      <div className="flex flex-col gap-3">
        <div className="min-w-0">
          <p className="text-sm font-semibold text-kumo-strong tabular-nums">
            {skipAddressVerification
              ? `0 addresses will be sent to ${vendor.name} (skipped for this import)`
              : `${formatCount(estimate.billableCount)} of ${formatCount(estimate.totalUniqueCount)} unique addresses will be sent to ${vendor.name}`}
          </p>
          <p className="mt-0.5 text-sm text-kumo-subtle tabular-nums">
            {estimate.onlyUnmailed
              ? `${formatCount(estimate.cachedCount)} skipped (verified within 90 days), ${formatCount(estimate.alreadyMailedCount)} skipped (already received a campaign).`
              : `${formatCount(estimate.cachedCount)} skipped (verified within 90 days).`}
          </p>
        </div>
        <div>
          <Checkbox
            checked={skipAddressVerification}
            label={`Skip ${vendor.name} for this import`}
            onCheckedChange={(checked) => onSkipChange(checked === true)}
          />
        </div>
      </div>
    </SettingsSection>
  );
};

export const VerificationEstimateSection = ({
  mappedEmailColumn,
  onSkipChange,
  skipAddressVerification,
  verificationEstimate,
}: {
  readonly mappedEmailColumn: number | undefined;
  readonly onSkipChange: (skip: boolean) => void;
  readonly skipAddressVerification: boolean;
  readonly verificationEstimate: ReturnType<
    typeof useContactImportVerificationEstimate
  >;
}) => {
  if (mappedEmailColumn === undefined) {
    return null;
  }

  if (verificationEstimate.isError) {
    return (
      <SettingsSection
        about="Check whether verification credits will apply before starting."
        title="Address verification estimate"
      >
        <Banner
          action={
            <BusyButton
              busy={verificationEstimate.isFetching}
              busyLabel="Retrying…"
              onClick={() => {
                verificationEstimate.refetch();
              }}
              size="sm"
              type="button"
              variant="secondary"
            >
              Try again
            </BusyButton>
          }
          className="[&>div]:flex-wrap"
          description="Mailquilt couldn’t check whether an address verification integration will bill credits for this import. Retry before starting so you don’t spend credits unexpectedly."
          role="alert"
          title="Couldn’t load verification estimate"
          variant="error"
        />
      </SettingsSection>
    );
  }

  if (verificationEstimate.isPending) {
    return (
      <SettingsSection
        about="Checking whether verification credits will apply."
        title="Address verification estimate"
      >
        <output className="flex items-center py-2">
          <PatchLoader />
          <span className="sr-only">
            Checking address verification estimate…
          </span>
        </output>
      </SettingsSection>
    );
  }

  if (verificationEstimate.data?.enabled) {
    return (
      <VerificationEstimateCard
        estimate={verificationEstimate.data}
        onSkipChange={onSkipChange}
        skipAddressVerification={skipAddressVerification}
      />
    );
  }

  return null;
};

export const MappingWarnings = ({
  atFieldLimit,
  disabled = false,
  onCreateField,
  skippedListmonkAttributesColumn,
  tagCapWarning,
  unmappedListmonkKeys,
}: {
  readonly atFieldLimit: boolean;
  readonly disabled?: boolean;
  readonly onCreateField: (
    initialName: string,
    triggerElement: HTMLElement | null
  ) => void;
  readonly skippedListmonkAttributesColumn: string | undefined;
  readonly tagCapWarning: string | undefined;
  readonly unmappedListmonkKeys: readonly string[];
}) => (
  <>
    {tagCapWarning === undefined ? null : (
      <Banner
        description={tagCapWarning}
        role="alert"
        title="Tag limit may be reached"
        variant="alert"
      />
    )}

    {skippedListmonkAttributesColumn === undefined ? null : (
      <Banner
        description={`Your listmonk “${skippedListmonkAttributesColumn}” column is currently set to Skip column. Map it to “Map JSON attributes” to import matching custom fields.`}
        title="listmonk attributes are unmapped"
        variant="alert"
      />
    )}

    {unmappedListmonkKeys.length === 0 ? null : (
      <Banner
        description={
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>
              Sample rows contain JSON attributes without matching custom fields
              ({unmappedListmonkKeys.slice(0, 6).join(", ")}
              {unmappedListmonkKeys.length > 6
                ? `, and ${formatCount(unmappedListmonkKeys.length - 6)} more`
                : ""}
              ). Create matching custom fields before importing or those
              attributes will be skipped.
            </span>
            {atFieldLimit ? null : (
              <Button
                disabled={disabled}
                icon={PlusIcon}
                onClick={(event) =>
                  onCreateField(
                    unmappedListmonkKeys[0] ?? "",
                    event.currentTarget
                  )
                }
                size="sm"
                type="button"
                variant="secondary"
              >
                Add custom field
              </Button>
            )}
          </div>
        }
        title="Unmapped listmonk attributes detected"
        variant="alert"
      />
    )}
  </>
);
