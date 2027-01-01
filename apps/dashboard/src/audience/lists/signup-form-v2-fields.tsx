import { Banner, Button, Checkbox, Input, LinkButton } from "@cloudflare/kumo";
import type {
  ContactField,
  List,
  ListId,
  SignupFormFieldConfig,
  SignupFormSpamProtection,
} from "@repo/domain";
import {
  MAX_SIGNUP_FORM_ADDITIONAL_LISTS,
  MAX_SIGNUP_FORM_FIELD_LABEL_LENGTH,
  MAX_SIGNUP_FORM_FIELDS,
} from "@repo/domain";
import { useId, useMemo } from "react";

import { SquareChip } from "../../brand/quilt-block.tsx";
import { CaretDownIcon, CaretUpIcon, XIcon } from "../../icons/icons.tsx";
import { BusyButton } from "../../layout/busy-button.tsx";
import { CardRadioGroup, Radio } from "../../layout/radio.tsx";
import { SearchablePicker } from "../../layout/searchable-picker.tsx";
import type { SearchablePickerOption } from "../../layout/searchable-picker.tsx";

/** Error and retry handler shown when an auxiliary section list fails to load. */
export interface SectionLoadError {
  readonly onRetry: () => void;
  readonly retrying: boolean;
  readonly title: string;
}

const EMPTY_CONTACT_FIELDS: readonly ContactField[] = [];
const EMPTY_LISTS: readonly List[] = [];

const SectionLoadFailedBanner = ({
  loadError,
}: {
  readonly loadError: SectionLoadError;
}) => (
  <Banner
    action={
      <BusyButton
        busy={loadError.retrying}
        busyLabel="Retrying…"
        onClick={() => {
          loadError.onRetry();
        }}
        size="sm"
        type="button"
        variant="secondary"
      >
        Try again
      </BusyButton>
    }
    className="[&>div]:flex-wrap"
    role="alert"
    title={loadError.title}
    variant="error"
  />
);

const FIELD_TYPE_LABELS: Readonly<Record<ContactField["type"], string>> = {
  boolean: "Checkbox",
  date: "Date",
  number: "Number",
  text: "Text",
};

/**
 * Configures which Organization custom fields appear on a List's hosted signup
 * page, their order, optional display label override, and required flag.
 */
export const SignupFormCustomFieldsSection = ({
  availableFields,
  error,
  fieldLabelErrors,
  fields,
  loadError,
  onChange,
}: {
  availableFields: readonly ContactField[] | undefined;
  error?: string | undefined;
  fieldLabelErrors?: Readonly<Record<string, string>> | undefined;
  fields: readonly SignupFormFieldConfig[];
  loadError?: SectionLoadError | undefined;
  onChange: (next: readonly SignupFormFieldConfig[]) => void;
}) => {
  const pickerLabelId = useId();
  const pickerId = useId();
  const loadedFields = availableFields ?? EMPTY_CONTACT_FIELDS;

  const fieldByKey = useMemo(
    () => new Map(loadedFields.map((field) => [field.key, field])),
    [loadedFields]
  );

  const selectedKeys = useMemo(
    () => new Set(fields.map((field) => field.fieldKey)),
    [fields]
  );

  const remainingOptions = useMemo<readonly SearchablePickerOption[]>(
    () =>
      loadedFields
        .filter((field) => !selectedKeys.has(field.key))
        .map((field) => ({
          detail: FIELD_TYPE_LABELS[field.type],
          id: field.key,
          label: field.name,
          searchText: `${field.name} ${field.key} ${field.type}`,
        })),
    [loadedFields, selectedKeys]
  );

  const moveField = (index: number, delta: -1 | 1) => {
    const target = index + delta;

    if (target < 0 || target >= fields.length) {
      return;
    }

    const next = [...fields];
    const current = next[index];
    const swapped = next[target];

    if (current === undefined || swapped === undefined) {
      return;
    }

    next[index] = swapped;
    next[target] = current;
    onChange(next);
  };

  const updateField = (
    index: number,
    patch: Partial<Pick<SignupFormFieldConfig, "label" | "required">>
  ) => {
    const next = fields.map((item, idx) =>
      idx === index ? { ...item, ...patch } : item
    );

    onChange(next);
  };

  const removeField = (index: number) => {
    onChange(fields.filter((_, idx) => idx !== index));
  };

  const canAddMore =
    availableFields !== undefined &&
    fields.length < MAX_SIGNUP_FORM_FIELDS &&
    remainingOptions.length > 0;

  let pickerOrEmpty: React.ReactNode = null;

  if (loadError !== undefined) {
    pickerOrEmpty = <SectionLoadFailedBanner loadError={loadError} />;
  } else if (loadedFields.length === 0) {
    pickerOrEmpty = (
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-dashed border-(--mq-logo-slot) px-4 py-3 text-sm text-kumo-subtle">
        <span>No custom fields defined yet.</span>
        <LinkButton
          className="max-sm:h-11 max-sm:text-base pointer-coarse:h-11 pointer-coarse:text-base"
          href="/contacts/fields"
          size="sm"
          variant="secondary"
        >
          Manage custom fields
        </LinkButton>
      </div>
    );
  } else if (canAddMore) {
    pickerOrEmpty = (
      <SearchablePicker
        aria-labelledby={pickerLabelId}
        emptyMessage="No matching custom fields"
        id={pickerId}
        itemPlural="fields"
        itemSingular="field"
        label="Custom fields"
        mode="single"
        onSelect={(fieldKey) => {
          const definition = fieldByKey.get(fieldKey);

          if (definition === undefined) {
            return;
          }

          onChange([
            ...fields,
            {
              fieldKey: definition.key,
              label: null,
              required: false,
            },
          ]);
        }}
        options={remainingOptions}
        searchPlaceholder="Search custom fields"
        triggerClassName="w-full max-sm:h-11 max-sm:text-lg pointer-coarse:h-11 pointer-coarse:text-lg"
        triggerValue="Add a custom field"
      />
    );
  }

  return (
    <div className="flex flex-col gap-3 border-t border-kumo-hairline pt-5">
      <div className="flex flex-col gap-1">
        {canAddMore ? (
          <label
            className="text-base font-medium text-kumo-strong"
            htmlFor={pickerId}
            id={pickerLabelId}
          >
            Custom fields
          </label>
        ) : (
          <span
            className="text-base font-medium text-kumo-strong"
            id={pickerLabelId}
          >
            Custom fields
          </span>
        )}
        <p className="text-sm text-kumo-subtle">
          Collect Organization custom fields alongside email. Visitors can also
          pre-fill fields via URL query parameters.
        </p>
      </div>

      {pickerOrEmpty}

      {fields.length > 0 ? (
        <div className="divide-y divide-kumo-hairline rounded-lg border border-kumo-hairline bg-kumo-base">
          {fields.map((entry, index) => {
            const definition = fieldByKey.get(entry.fieldKey);
            const displayName = definition?.name ?? entry.fieldKey;

            const typeLabel =
              definition === undefined
                ? "Field"
                : FIELD_TYPE_LABELS[definition.type];

            const labelInputId = `${pickerId}-lbl-${entry.fieldKey}`;
            const labelError = fieldLabelErrors?.[entry.fieldKey];
            const labelErrorId = `${labelInputId}-err`;

            return (
              <div
                className="flex flex-col gap-3 px-3.5 py-3"
                key={entry.fieldKey}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <span className="text-sm font-medium text-kumo-strong">
                      {displayName}
                    </span>
                    <SquareChip>{typeLabel}</SquareChip>
                    <span className="mq-inline-mono text-xs text-kumo-subtle">
                      {entry.fieldKey}
                    </span>
                  </div>
                  <div className="flex items-center gap-1">
                    {fields.length > 1 ? (
                      <>
                        <Button
                          aria-label={`Move ${displayName} up`}
                          className="size-8 justify-center px-0 max-sm:size-10 pointer-coarse:size-10"
                          disabled={index === 0}
                          icon={CaretUpIcon}
                          onClick={() => moveField(index, -1)}
                          size="sm"
                          type="button"
                          variant="ghost"
                        />
                        <Button
                          aria-label={`Move ${displayName} down`}
                          className="size-8 justify-center px-0 max-sm:size-10 pointer-coarse:size-10"
                          disabled={index === fields.length - 1}
                          icon={CaretDownIcon}
                          onClick={() => moveField(index, 1)}
                          size="sm"
                          type="button"
                          variant="ghost"
                        />
                      </>
                    ) : null}
                    <Button
                      aria-label={`Remove ${displayName}`}
                      className="size-8 justify-center px-0 max-sm:size-10 pointer-coarse:size-10"
                      icon={XIcon}
                      onClick={() => removeField(index)}
                      size="sm"
                      type="button"
                      variant="ghost"
                    />
                  </div>
                </div>

                <div className="flex flex-col gap-2.5 sm:flex-row sm:items-start sm:gap-4">
                  <div className="min-w-0 flex-1">
                    <label className="sr-only" htmlFor={labelInputId}>
                      Display label for {displayName}
                    </label>
                    <Input
                      aria-describedby={
                        labelError === undefined ? undefined : labelErrorId
                      }
                      aria-invalid={labelError === undefined ? undefined : true}
                      aria-label={`Display label for ${displayName}`}
                      className="w-full max-sm:h-11 max-sm:text-lg pointer-coarse:h-11 pointer-coarse:text-lg"
                      id={labelInputId}
                      maxLength={MAX_SIGNUP_FORM_FIELD_LABEL_LENGTH}
                      onChange={(event) => {
                        const raw = event.target.value;

                        updateField(index, {
                          label: raw === "" ? null : raw,
                        });
                      }}
                      placeholder={`Label (defaults to "${displayName}")`}
                      size="sm"
                      value={entry.label ?? ""}
                    />
                    {labelError === undefined ? null : (
                      <p
                        className="mt-1 text-sm text-kumo-danger"
                        id={labelErrorId}
                        role="alert"
                      >
                        {labelError}
                      </p>
                    )}
                  </div>
                  <div className="inline-flex min-h-9 shrink-0 items-center max-sm:min-h-11 pointer-coarse:min-h-11">
                    <Checkbox
                      checked={entry.required}
                      label="Required"
                      onCheckedChange={(checked) => {
                        updateField(index, { required: checked });
                      }}
                    />
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      ) : null}

      {error === undefined ? null : (
        <p className="text-sm text-kumo-danger" role="alert">
          {error}
        </p>
      )}
    </div>
  );
};

/**
 * Configures optional multi-list opt-in checkboxes shown on a hosted signup
 * page, strictly excluding the primary List itself.
 */
export const SignupFormAdditionalListsSection = ({
  availableLists,
  currentListId,
  error,
  loadError,
  onChange,
  selectedListIds,
}: {
  availableLists: readonly List[] | undefined;
  currentListId: ListId;
  error?: string | undefined;
  loadError?: SectionLoadError | undefined;
  onChange: (next: readonly ListId[]) => void;
  selectedListIds: readonly ListId[];
}) => {
  const pickerLabelId = useId();
  const pickerId = useId();
  const loadedLists = availableLists ?? EMPTY_LISTS;

  const otherLists = useMemo(
    () => loadedLists.filter((item) => item.id !== currentListId),
    [loadedLists, currentListId]
  );

  const listById = useMemo(
    () => new Map(otherLists.map((item) => [item.id, item])),
    [otherLists]
  );

  const selectedSet = useMemo(
    () => new Set(selectedListIds),
    [selectedListIds]
  );

  const remainingOptions = useMemo<readonly SearchablePickerOption[]>(
    () =>
      otherLists
        .filter((item) => !selectedSet.has(item.id))
        .map((item) => ({
          detail: item.doubleOptIn ? "Double opt-in" : "Single opt-in",
          id: item.id,
          label: item.name,
          searchText: item.name,
        })),
    [otherLists, selectedSet]
  );

  const canAddMore =
    availableLists !== undefined &&
    selectedListIds.length < MAX_SIGNUP_FORM_ADDITIONAL_LISTS &&
    remainingOptions.length > 0;

  let pickerOrEmpty: React.ReactNode = null;

  if (loadError !== undefined) {
    pickerOrEmpty = <SectionLoadFailedBanner loadError={loadError} />;
  } else if (otherLists.length === 0) {
    pickerOrEmpty = (
      <p className="text-sm text-kumo-subtle">
        Create another list to offer multi-list opt-in checkboxes here.
      </p>
    );
  } else if (canAddMore) {
    pickerOrEmpty = (
      <SearchablePicker
        aria-labelledby={pickerLabelId}
        emptyMessage="No matching lists"
        id={pickerId}
        itemPlural="lists"
        itemSingular="list"
        label="Additional opt-in lists"
        mode="single"
        onSelect={(id) => {
          const matched = otherLists.find((item) => item.id === id);

          if (matched === undefined) {
            return;
          }

          onChange([...selectedListIds, matched.id]);
        }}
        options={remainingOptions}
        searchPlaceholder="Search lists"
        triggerClassName="w-full max-sm:h-11 max-sm:text-lg pointer-coarse:h-11 pointer-coarse:text-lg"
        triggerValue="Add an optional list"
      />
    );
  }

  return (
    <div className="flex flex-col gap-3 border-t border-kumo-hairline pt-5">
      <div className="flex flex-col gap-1">
        {canAddMore ? (
          <label
            className="text-base font-medium text-kumo-strong"
            htmlFor={pickerId}
            id={pickerLabelId}
          >
            Additional opt-in lists
          </label>
        ) : (
          <span
            className="text-base font-medium text-kumo-strong"
            id={pickerLabelId}
          >
            Additional opt-in lists
          </span>
        )}
        <p className="text-sm text-kumo-subtle">
          Let visitors optionally subscribe to other lists in this organization
          from the same form.
        </p>
      </div>

      {pickerOrEmpty}

      {selectedListIds.length > 0 ? (
        <div className="divide-y divide-kumo-hairline rounded-lg border border-kumo-hairline bg-kumo-base">
          {selectedListIds.map((listId) => {
            const item = listById.get(listId);
            const label = item?.name ?? listId;

            return (
              <div
                className="flex items-center justify-between gap-3 px-3.5 py-2.5"
                key={listId}
              >
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <span className="text-sm font-medium text-kumo-strong">
                    {label}
                  </span>
                  {item === undefined ? null : (
                    <SquareChip>
                      {item.doubleOptIn ? "Double opt-in" : "Single opt-in"}
                    </SquareChip>
                  )}
                </div>
                <Button
                  aria-label={`Remove ${label}`}
                  className="size-8 justify-center px-0 max-sm:size-10 pointer-coarse:size-10"
                  icon={XIcon}
                  onClick={() =>
                    onChange(selectedListIds.filter((id) => id !== listId))
                  }
                  size="sm"
                  type="button"
                  variant="ghost"
                />
              </div>
            );
          })}
        </div>
      ) : null}

      {error === undefined ? null : (
        <p className="text-sm text-kumo-danger" role="alert">
          {error}
        </p>
      )}
    </div>
  );
};

/**
 * Selects per-List spam protection across self-hosted ALTCHA, hCaptcha,
 * Cloudflare Turnstile, and (on self-hosted installs) honeypot-only fallback.
 */
export const SignupFormSpamProtectionField = ({
  availableCaptchaProviders,
  hosted,
  onChange,
  value,
}: {
  availableCaptchaProviders: {
    readonly hcaptcha: boolean;
    readonly turnstile: boolean;
  };
  hosted: boolean;
  onChange: (next: SignupFormSpamProtection) => void;
  value: Exclude<SignupFormSpamProtection, "none">;
}) => {
  const hcaptchaConfigured = availableCaptchaProviders.hcaptcha;
  const turnstileConfigured = availableCaptchaProviders.turnstile;

  return (
    <div className="flex flex-col gap-2 border-t border-kumo-hairline pt-5">
      <CardRadioGroup<Exclude<SignupFormSpamProtection, "none">>
        legend="Spam protection"
        onValueChange={(next) => {
          if (
            next === "altcha" ||
            (next === "hcaptcha" && hcaptchaConfigured) ||
            (next === "turnstile" && turnstileConfigured) ||
            (next === "honeypot" && !hosted)
          ) {
            onChange(next);
          }
        }}
        orientation="vertical"
        value={value}
      >
        <Radio.Item
          description="Zero cookies and zero third-party requests. Solved in the visitor’s browser using SHA-256 proof-of-work."
          label={
            <span className="flex flex-wrap items-center gap-2">
              <span>Self-hosted ALTCHA</span>
              <SquareChip>Zero third-party scripts</SquareChip>
            </span>
          }
          value="altcha"
        />
        <Radio.Item
          description={
            hcaptchaConfigured
              ? "Verifies signups with hCaptcha. Loads js.hcaptcha.com on hosted and embedded forms."
              : "Set HCAPTCHA_SITE_KEY and HCAPTCHA_SECRET_KEY on your server to enable hCaptcha."
          }
          disabled={!hcaptchaConfigured}
          label={
            <span className="flex flex-wrap items-center gap-2">
              <span>hCaptcha</span>
              <SquareChip tone={hcaptchaConfigured ? "strong" : "default"}>
                {hcaptchaConfigured ? "Configured" : "Not configured"}
              </SquareChip>
            </span>
          }
          value="hcaptcha"
        />
        <Radio.Item
          description={
            turnstileConfigured
              ? "Verifies signups with Cloudflare Turnstile. Loads challenges.cloudflare.com on hosted and embedded forms."
              : "Set TURNSTILE_SITE_KEY and TURNSTILE_SECRET_KEY on your server to enable Turnstile."
          }
          disabled={!turnstileConfigured}
          label={
            <span className="flex flex-wrap items-center gap-2">
              <span>Cloudflare Turnstile</span>
              <SquareChip tone={turnstileConfigured ? "strong" : "default"}>
                {turnstileConfigured ? "Configured" : "Not configured"}
              </SquareChip>
            </span>
          }
          value="turnstile"
        />
        {hosted ? null : (
          <Radio.Item
            description="Uses a hidden honeypot field and IP rate limits with zero scripts."
            label="None (honeypot only)"
            value="honeypot"
          />
        )}
      </CardRadioGroup>
    </div>
  );
};
