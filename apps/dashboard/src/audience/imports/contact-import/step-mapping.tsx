import { Banner, Button } from "@cloudflare/kumo";
import { MAX_CONTACT_FIELDS, MAX_CSV_IMPORT_LISTS } from "@repo/domain";
import type {
  ContactField,
  ContactImport,
  ContactImportId,
  ContactImportSourcePlatform,
  List,
  ListId,
  Organization,
} from "@repo/domain";
import { useEffect, useMemo, useRef, useState } from "react";

import { useI18n, useT } from "../../../i18n/i18n-context.tsx";
import { PlusIcon } from "../../../icons/icons.tsx";
import { useDialog } from "../../../layout/action-dialog.tsx";
import { BusyButton } from "../../../layout/busy-button.tsx";
import { SearchablePickerList } from "../../../layout/searchable-picker.tsx";
import type { SearchablePickerOption } from "../../../layout/searchable-picker.tsx";
import {
  useContactImportVerificationEstimate,
  useStartContactImport,
  useTags,
} from "../../audience-api.ts";
import { formatCount, formatRows } from "../../format.ts";
import {
  importDoubleOptInSummary,
  listPickerDetail,
} from "../../lists/list-copy.ts";
import {
  ColumnMappingRow,
  InlineCreateFieldDialog,
  MappingWarnings,
  PlatformFidelityCard,
  VerificationEstimateSection,
} from "./mapping-sections.tsx";
import {
  ATTRIBUTES_TARGET,
  collectUnmappedListmonkKeys,
  CONSENT_EXPIRES_AT_TARGET,
  CREATE_FIELD_TARGET,
  DiscardImportDialog,
  EMAIL_TARGET,
  LEGAL_BASIS_TARGET,
  LOCALE_TARGET,
  FIELD_TYPE_LABELS,
  formatTagPreview,
  ImportSection,
  initialMappingFor,
  normalizeAttrKey,
  sampleValuesFor,
  SKIP_COLUMN,
  startImportErrorMessage,
  statusColumnIndicesFor,
  tagCapWarningFor,
  TAGS_TARGET,
} from "./shared.tsx";

interface MutableMappingDraft {
  attributesColumn?: number;
  consentExpiresAtColumn?: number;
  emailColumn: number;
  fields: Record<string, number>;
  legalBasisColumn?: number;
  localeColumn?: number;
  tagsColumn?: number;
}

interface StartImportMutationDraft {
  importId: ContactImportId;
  listIds: readonly ListId[];
  mapping: MutableMappingDraft;
  optOutUnsubscribed?: boolean;
  skipAddressVerification?: boolean;
}

type SpecialColumnField =
  | "attributesColumn"
  | "consentExpiresAtColumn"
  | "emailColumn"
  | "legalBasisColumn"
  | "localeColumn"
  | "tagsColumn";

const SPECIAL_COLUMN_MAP = new Map<
  string,
  { readonly field: SpecialColumnField; readonly label: string }
>([
  [ATTRIBUTES_TARGET, { field: "attributesColumn", label: "JSON attributes" }],
  [
    CONSENT_EXPIRES_AT_TARGET,
    { field: "consentExpiresAtColumn", label: "Consent expires at" },
  ],
  [EMAIL_TARGET, { field: "emailColumn", label: "Email" }],
  [LEGAL_BASIS_TARGET, { field: "legalBasisColumn", label: "Legal basis" }],
  [LOCALE_TARGET, { field: "localeColumn", label: "Preferred language" }],
  [TAGS_TARGET, { field: "tagsColumn", label: "Tags" }],
]);

/** Validates column targets and builds the import mapping payload. */
export const buildMappingDraft = (
  headers: readonly string[],
  columnTargets: Readonly<Record<number, string>>,
  customFields: readonly ContactField[]
) => {
  const specials = new Map<SpecialColumnField, number>();
  const fields: Record<string, number> = {};

  for (const [index] of headers.entries()) {
    const target = columnTargets[index] ?? SKIP_COLUMN;

    if (target === SKIP_COLUMN) {
      continue;
    }

    const spec = SPECIAL_COLUMN_MAP.get(target);

    if (spec !== undefined) {
      if (specials.has(spec.field)) {
        return {
          error: `Map only one column to ${spec.label}.`,
          ok: false as const,
        };
      }

      specials.set(spec.field, index);
      continue;
    }

    if (Object.hasOwn(fields, target)) {
      const name = customFields.find((f) => f.key === target)?.name ?? target;

      return {
        error: `Map only one column to ${name}.`,
        ok: false as const,
      };
    }

    fields[target] = index;
  }

  const emailColumn = specials.get("emailColumn");

  if (emailColumn === undefined) {
    return {
      error: "Choose which column holds the Email address.",
      ok: false as const,
    };
  }

  if (
    specials.has("consentExpiresAtColumn") &&
    !specials.has("legalBasisColumn")
  ) {
    return {
      error:
        "Map a Legal basis column alongside Consent expires at, or skip Consent expires at.",
      ok: false as const,
    };
  }

  const mapping: MutableMappingDraft = {
    emailColumn,
    fields,
  };

  for (const field of [
    "attributesColumn",
    "consentExpiresAtColumn",
    "legalBasisColumn",
    "localeColumn",
    "tagsColumn",
  ] as const) {
    const columnIndex = specials.get(field);

    if (columnIndex !== undefined) {
      mapping[field] = columnIndex;
    }
  }

  return { mapping, ok: true as const };
};

const OPT_OUT_DEFAULT_PLATFORMS = new Set<ContactImportSourcePlatform>([
  "mailchimp",
  "klaviyo",
  "beehiiv",
  "brevo",
]);

const isVerificationBlocking = (
  mappedEmailColumn: number | undefined,
  estimate: { readonly isError: boolean; readonly isPending: boolean }
) =>
  mappedEmailColumn !== undefined && (estimate.isPending || estimate.isError);

export const StepMapping = ({
  customFields,
  headingRef,
  job,
  lists,
  onCancel,
  onStarted,
  onStartingChange,
  organization,
}: {
  readonly customFields: readonly ContactField[];
  readonly headingRef: React.Ref<HTMLHeadingElement>;
  readonly job: ContactImport;
  readonly lists: readonly List[];
  readonly onCancel: () => void;
  readonly onStarted: (started: ContactImport) => void;
  readonly onStartingChange: (starting: boolean) => void;
  readonly organization: Organization;
}) => {
  const t = useT("audience");
  const { locale } = useI18n();
  const start = useStartContactImport(organization.id);

  useEffect(() => {
    onStartingChange(start.isPending);

    return () => {
      onStartingChange(false);
    };
  }, [onStartingChange, start.isPending]);
  const tagsQuery = useTags(organization.id);
  const createFieldDialog = useDialog();
  const discardDialog = useDialog();
  const createFieldButtonRef = useRef<HTMLButtonElement>(null);
  const discardButtonRef = useRef<HTMLButtonElement>(null);
  const listSearchInputRef = useRef<HTMLInputElement>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const columnPickerRefs = useRef(new Map<number, HTMLButtonElement | null>());

  const [createFieldTarget, setCreateFieldTarget] = useState<{
    readonly columnIndex: number | undefined;
    readonly initialName: string;
  }>({ columnIndex: undefined, initialName: "" });

  const [createdFields, setCreatedFields] = useState<readonly ContactField[]>(
    []
  );

  const allCustomFields = useMemo(() => {
    const merged = [...customFields];
    const existingKeys = new Set(customFields.map((field) => field.key));

    for (const field of createdFields) {
      if (!existingKeys.has(field.key)) {
        merged.push(field);
        existingKeys.add(field.key);
      }
    }

    return merged;
  }, [createdFields, customFields]);

  const [columnTargets, setColumnTargets] = useState<Record<number, string>>(
    () => initialMappingFor(job.sourcePlatform, job.headers, customFields)
  );

  const [selectedLists, setSelectedLists] = useState<readonly ListId[]>([]);

  const [optOutUnsubscribed, setOptOutUnsubscribed] = useState(
    () =>
      job.previewSummary.unsubscribed > 0 &&
      (lists.length === 0 || OPT_OUT_DEFAULT_PLATFORMS.has(job.sourcePlatform))
  );

  const [skipAddressVerification, setSkipAddressVerification] = useState(false);
  const [validationError, setValidationError] = useState<string | undefined>();

  const hasPlatformFidelityCard = job.sourcePlatform !== "csv";
  const hasLists = lists.length > 0;
  const statusColumns = useMemo(() => statusColumnIndicesFor(job), [job]);

  const matchedColumnCount = useMemo(
    () =>
      job.headers.filter(
        (_, index) =>
          (columnTargets[index] ?? SKIP_COLUMN) !== SKIP_COLUMN ||
          statusColumns.has(index)
      ).length,
    [columnTargets, job.headers, statusColumns]
  );

  const mappedEmailColumn = useMemo(() => {
    let found: number | undefined;

    for (const [index] of job.headers.entries()) {
      if ((columnTargets[index] ?? SKIP_COLUMN) === EMAIL_TARGET) {
        if (found !== undefined) {
          return;
        }

        found = index;
      }
    }

    return found;
  }, [columnTargets, job.headers]);

  const verificationEstimate = useContactImportVerificationEstimate(
    organization.id,
    job.id,
    mappedEmailColumn
  );

  const verificationBlocked = isVerificationBlocking(
    mappedEmailColumn,
    verificationEstimate
  );

  const handleStart = (event: React.FormEvent) => {
    event.preventDefault();

    if (start.isPending) {
      return;
    }

    if (verificationBlocked) {
      setValidationError(
        verificationEstimate.isError
          ? "Retry loading the address verification estimate before starting this import."
          : undefined
      );

      return;
    }

    const mappingResult = buildMappingDraft(
      job.headers,
      columnTargets,
      allCustomFields
    );

    if (!mappingResult.ok) {
      setValidationError(mappingResult.error);

      return;
    }

    if (selectedLists.length > MAX_CSV_IMPORT_LISTS) {
      setValidationError(
        `Choose up to ${formatCount(MAX_CSV_IMPORT_LISTS)} lists per import.`
      );

      return;
    }

    setValidationError(undefined);

    const mutationInput: StartImportMutationDraft = {
      importId: job.id,
      listIds: selectedLists,
      mapping: mappingResult.mapping,
    };

    if (optOutUnsubscribed) {
      mutationInput.optOutUnsubscribed = true;
    }

    if (verificationEstimate.data?.enabled) {
      mutationInput.skipAddressVerification = skipAddressVerification;
    }

    start.mutate(mutationInput, {
      onSuccess: (started) => {
        onStarted(started);
      },
    });
  };

  const clearStartError = () => {
    setValidationError(undefined);

    if (start.isError) {
      start.reset();
    }
  };

  const error =
    validationError ??
    (start.isError ? startImportErrorMessage(start.error) : undefined);

  const atFieldLimit = allCustomFields.length >= MAX_CONTACT_FIELDS;

  const mappingOptions = useMemo<readonly SearchablePickerOption[]>(() => {
    const specialOptions: SearchablePickerOption[] = [
      {
        detail: "Required",
        id: EMAIL_TARGET,
        label: t("importsColEmailRequired"),
        searchText: "email required",
      },
      {
        detail: "BCP-47",
        id: LOCALE_TARGET,
        label: t("importsColPreferredLanguage"),
        searchText: "locale language lang preferred bcp-47",
      },
      {
        detail: "CASL / GDPR",
        id: LEGAL_BASIS_TARGET,
        label: t("importsColLegalBasis"),
        searchText: "legal basis casl consent express implied purchase inquiry",
      },
      {
        detail: "ISO date",
        id: CONSENT_EXPIRES_AT_TARGET,
        label: t("importsColConsentExpires"),
        searchText: "consent expires expiry date casl implied",
      },
    ];

    if (
      job.sourcePlatform === "mailchimp" ||
      job.sourcePlatform === "kit" ||
      job.sourcePlatform === "klaviyo" ||
      job.sourcePlatform === "beehiiv" ||
      job.sourcePlatform === "brevo" ||
      job.previewSummary.detectedTagCount > 0
    ) {
      specialOptions.push({
        detail: "Organization tags",
        id: TAGS_TARGET,
        label: t("importsColTags"),
        searchText: "tags labels lists mailchimp kit klaviyo beehiiv brevo",
      });
    }

    if (job.sourcePlatform === "listmonk") {
      specialOptions.push({
        detail: "JSON object",
        id: ATTRIBUTES_TARGET,
        label: t("importsColMapAttributes"),
        searchText: "attributes json listmonk custom fields",
      });
    }

    const createOption: readonly SearchablePickerOption[] = atFieldLimit
      ? []
      : [
          {
            detail: "New field",
            id: CREATE_FIELD_TARGET,
            label: t("importsColCreateField"),
            searchText: "create add new custom field",
          },
        ];

    return [
      ...specialOptions,
      ...allCustomFields.map((field) => ({
        detail: FIELD_TYPE_LABELS[field.type],
        id: field.key,
        label: field.name,
        searchText: `${field.name} ${field.key} ${FIELD_TYPE_LABELS[field.type]}`,
      })),
      ...createOption,
      {
        id: SKIP_COLUMN,
        label: t("importsColSkip"),
        searchText: "skip ignore none",
      },
    ];
  }, [
    allCustomFields,
    atFieldLimit,
    job.previewSummary.detectedTagCount,
    job.sourcePlatform,
    t,
  ]);

  const statusMappingOptions = useMemo<readonly SearchablePickerOption[]>(
    () =>
      mappingOptions.map((option) =>
        option.id === SKIP_COLUMN
          ? {
              detail: "Auto-detected",
              id: SKIP_COLUMN,
              label: t("importsColMappedAsStatus"),
              searchText: "mapped status auto detected skip ignore none",
            }
          : option
      ),
    [mappingOptions, t]
  );

  const targetLabels = useMemo(
    () =>
      new Map<string, string>(
        mappingOptions.map((option) => [option.id, option.label])
      ),
    [mappingOptions]
  );

  const selectedListSet = useMemo(
    () => new Set<string>(selectedLists),
    [selectedLists]
  );

  const listOptions = useMemo<readonly SearchablePickerOption[]>(() => {
    const atListLimit = selectedListSet.size >= MAX_CSV_IMPORT_LISTS;

    return lists.map((list) => {
      const checked = selectedListSet.has(list.id);

      return {
        detail: listPickerDetail(list),
        disabled: !checked && atListLimit,
        id: list.id,
        label: list.name,
      };
    });
  }, [lists, selectedListSet]);

  const toggleList = (id: string) => {
    const matched = lists.find((item) => item.id === id);

    if (matched === undefined) {
      return;
    }

    clearStartError();
    setSelectedLists((current) => {
      if (current.includes(matched.id)) {
        return current.filter((item) => item !== matched.id);
      }

      if (current.length >= MAX_CSV_IMPORT_LISTS) {
        return current;
      }

      return [...current, matched.id];
    });
  };

  const openCreateField = (
    columnIndex: number | undefined,
    initialName: string,
    triggerElement?: HTMLElement | null
  ) => {
    returnFocusRef.current =
      triggerElement ??
      (columnIndex === undefined
        ? createFieldButtonRef.current
        : (columnPickerRefs.current.get(columnIndex) ??
          createFieldButtonRef.current));
    setCreateFieldTarget({ columnIndex, initialName });
    createFieldDialog.setOpen(true);
  };

  const tagsColumnMapped = Object.values(columnTargets).includes(TAGS_TARGET);

  const { detectedTagCount } = job.previewSummary;

  const tagCapWarning = tagCapWarningFor(
    tagsColumnMapped,
    detectedTagCount,
    tagsQuery.data?.length
  );

  const mappedAttributesEntry = Object.entries(columnTargets).find(
    ([, target]) => target === ATTRIBUTES_TARGET
  );

  const unmappedListmonkKeys = useMemo(() => {
    if (
      job.sourcePlatform !== "listmonk" ||
      mappedAttributesEntry === undefined
    ) {
      return [];
    }

    return collectUnmappedListmonkKeys(
      job.sampleRows,
      Number(mappedAttributesEntry[0]),
      allCustomFields
    );
  }, [
    allCustomFields,
    job.sampleRows,
    job.sourcePlatform,
    mappedAttributesEntry,
  ]);

  const skippedListmonkAttributesColumn = useMemo(() => {
    if (job.sourcePlatform !== "listmonk") {
      return;
    }

    const index = job.headers.findIndex(
      (header) => normalizeAttrKey(header) === "attributes"
    );

    if (index === -1) {
      return;
    }

    const target = columnTargets[index] ?? SKIP_COLUMN;

    return target === SKIP_COLUMN
      ? job.headers[index] || "attributes"
      : undefined;
  }, [columnTargets, job.headers, job.sourcePlatform]);

  const selectedListItems = useMemo(
    () => lists.filter((list) => selectedListSet.has(list.id)),
    [lists, selectedListSet]
  );

  const doubleOptInNote = importDoubleOptInSummary(selectedListItems);

  const hasMappingAlerts =
    error !== undefined ||
    tagCapWarning !== undefined ||
    skippedListmonkAttributesColumn !== undefined ||
    unmappedListmonkKeys.length > 0;

  const listSectionAbout =
    lists.length > MAX_CSV_IMPORT_LISTS
      ? t("importsListsAboutLimit", {
          max: formatCount(MAX_CSV_IMPORT_LISTS, locale),
        })
      : t("importsListsAbout");

  return (
    <>
      <form className="flex flex-col" noValidate onSubmit={handleStart}>
        {hasMappingAlerts ? (
          <div className="mb-5 flex flex-col gap-3">
            {error === undefined ? null : (
              <Banner role="alert" title={error} variant="error" />
            )}

            <MappingWarnings
              atFieldLimit={atFieldLimit}
              disabled={start.isPending}
              onCreateField={(initialName, triggerElement) =>
                openCreateField(undefined, initialName, triggerElement)
              }
              skippedListmonkAttributesColumn={skippedListmonkAttributesColumn}
              tagCapWarning={tagCapWarning}
              unmappedListmonkKeys={unmappedListmonkKeys}
            />
          </div>
        ) : null}

        {hasPlatformFidelityCard ? (
          <PlatformFidelityCard
            disabled={start.isPending}
            hasLists={hasLists}
            headingRef={headingRef}
            job={job}
            onOptOutChange={(next) => {
              clearStartError();
              setOptOutUnsubscribed(next);
            }}
            optOutUnsubscribed={optOutUnsubscribed}
            selectedListCount={selectedLists.length}
          />
        ) : null}

        <ImportSection
          about={t("importsColumnsAbout")}
          headingRef={hasPlatformFidelityCard ? undefined : headingRef}
          meta={
            <p className="mt-2 text-sm text-kumo-subtle tabular-nums">
              {t("importsColumnsMappedCount", {
                mapped: formatCount(matchedColumnCount, locale),
                total: formatCount(job.headers.length, locale),
              })}
            </p>
          }
          title={t("importsColumnsTitle")}
        >
          <div className="flex flex-col gap-4">
            {job.headers.map((header, index) => {
              const currentTarget = columnTargets[index] ?? SKIP_COLUMN;

              let helperText: string;

              if (currentTarget === TAGS_TARGET) {
                helperText = formatTagPreview(
                  job.previewSummary.detectedTagCount,
                  job.previewSummary.sampleTags
                );
              } else if (currentTarget === ATTRIBUTES_TARGET) {
                helperText = t("importsColAttrHelper");
              } else {
                helperText = sampleValuesFor(job.sampleRows, index);
              }

              const isStatusColumn = statusColumns.has(index);

              const emptyTargetLabel = isStatusColumn
                ? t("importsColMappedAsStatus")
                : t("importsColSkip");

              const triggerLabel =
                currentTarget === SKIP_COLUMN
                  ? emptyTargetLabel
                  : (targetLabels.get(currentTarget) ?? emptyTargetLabel);

              return (
                <ColumnMappingRow
                  currentTarget={currentTarget}
                  header={header}
                  helperText={helperText}
                  index={index}
                  isEmailSample={
                    currentTarget === EMAIL_TARGET && helperText !== "—"
                  }
                  key={`${index}-${header}`}
                  mappingOptions={
                    isStatusColumn ? statusMappingOptions : mappingOptions
                  }
                  onSelect={(next) => {
                    if (next === CREATE_FIELD_TARGET) {
                      openCreateField(index, header);

                      return;
                    }

                    setColumnTargets((current) => ({
                      ...current,
                      [index]: next,
                    }));
                    clearStartError();
                  }}
                  triggerLabel={triggerLabel}
                  triggerRef={(node) => {
                    if (node === null) {
                      columnPickerRefs.current.delete(index);
                    } else {
                      columnPickerRefs.current.set(index, node);
                    }
                  }}
                />
              );
            })}
          </div>

          <div className="flex flex-col items-start gap-2">
            {allCustomFields.length === 0 ? (
              <p className="text-sm text-kumo-subtle">
                {t("importsColumnsNoFieldsHint")}
              </p>
            ) : null}
            <Button
              disabled={start.isPending || atFieldLimit}
              icon={PlusIcon}
              onClick={(event) =>
                openCreateField(undefined, "", event.currentTarget)
              }
              ref={createFieldButtonRef}
              type="button"
              variant="secondary"
            >
              {t("actionAddCustomField")}
            </Button>
          </div>
        </ImportSection>

        <ImportSection
          about={listSectionAbout}
          meta={
            selectedLists.length > 0 ? (
              <p className="mt-2 text-sm text-kumo-subtle tabular-nums">
                {t("importsListsSelectedCount", {
                  count: formatCount(selectedLists.length, locale),
                })}
              </p>
            ) : null
          }
          title={t("importsListsTitle")}
        >
          {lists.length === 0 ? (
            <p className="text-sm text-kumo-subtle">{t("importsListsEmpty")}</p>
          ) : (
            <div className="mq-pick">
              <div className="p-3">
                <SearchablePickerList
                  emptyMessage={t("contactsFilterListNoMatches")}
                  inputRef={listSearchInputRef}
                  itemPlural="lists"
                  itemSingular="list"
                  label={t("listsTitle")}
                  maxHeight={220}
                  mode="multiple"
                  onSelect={toggleList}
                  options={listOptions}
                  searchPlaceholder={t("listsSearchPlaceholder")}
                  values={selectedLists}
                />
              </div>
              {selectedLists.length === 0 ? null : (
                <div className="flex items-center justify-between border-t border-kumo-hairline px-3 py-2 text-xs text-kumo-subtle">
                  <span className="tabular-nums">
                    {selectedLists.length === 1
                      ? t("importsListsSelectedOne", {
                          count: formatCount(selectedLists.length, locale),
                        })
                      : t("importsListsSelectedMany", {
                          count: formatCount(selectedLists.length, locale),
                        })}
                  </span>
                  <button
                    className="inline-flex min-h-6 cursor-pointer items-center rounded px-1.5 font-medium text-kumo-strong hover:underline focus-visible:outline-2 focus-visible:outline-kumo-focus"
                    onClick={() => {
                      clearStartError();
                      setSelectedLists([]);
                      listSearchInputRef.current?.focus();
                    }}
                    type="button"
                  >
                    {t("actionClearSelection")}
                  </button>
                </div>
              )}
            </div>
          )}

          {doubleOptInNote === null ? null : (
            <Banner description={doubleOptInNote} variant="secondary" />
          )}
        </ImportSection>

        <VerificationEstimateSection
          mappedEmailColumn={mappedEmailColumn}
          onSkipChange={(skip) => {
            setSkipAddressVerification(skip);
            clearStartError();
          }}
          skipAddressVerification={skipAddressVerification}
          verificationEstimate={verificationEstimate}
        />

        <div className="mx-auto grid w-full max-w-(--mq-form-width) grid-cols-1 gap-x-12 gap-y-2 pb-2 lg:grid-cols-[16rem_minmax(0,35rem)]">
          <div aria-hidden="true" className="hidden lg:block" />
          <div className="flex min-w-0 flex-col gap-3">
            <p className="text-sm text-kumo-subtle">{t("importsBgNote")}</p>
            <div className="mq-form-end">
              <Button
                className="mr-auto text-kumo-danger max-sm:mr-0"
                disabled={start.isPending}
                onClick={() => {
                  if (!start.isPending) {
                    discardDialog.setOpen(true);
                  }
                }}
                ref={discardButtonRef}
                type="button"
                variant="ghost"
              >
                {t("actionDiscardImport")}
              </Button>
              <Button
                disabled={start.isPending}
                onClick={() => {
                  if (!start.isPending) {
                    onCancel();
                  }
                }}
                type="button"
                variant="secondary"
              >
                {t("actionFinishLater")}
              </Button>
              <BusyButton
                busy={start.isPending}
                busyLabel={t("importsStartingImport")}
                disabled={verificationBlocked}
                type="submit"
                variant="primary"
              >
                {t("importsStartImport", {
                  rows: formatRows(job.totalRows, locale),
                })}
              </BusyButton>
            </div>
          </div>
        </div>
      </form>

      <DiscardImportDialog
        finalFocus={discardButtonRef}
        importId={job.id}
        key={discardDialog.key}
        onDiscarded={onCancel}
        onExited={discardDialog.handleExited}
        onOpenChange={discardDialog.handleOpenChange}
        open={discardDialog.open}
        organization={organization}
      />

      <InlineCreateFieldDialog
        finalFocus={returnFocusRef}
        initialName={createFieldTarget.initialName}
        key={createFieldDialog.key}
        mappedForColumn={createFieldTarget.columnIndex !== undefined}
        onCreated={(created) => {
          setCreatedFields((current) => [...current, created]);

          if (createFieldTarget.columnIndex !== undefined) {
            const targetIndex = createFieldTarget.columnIndex;
            setColumnTargets((current) => ({
              ...current,
              [targetIndex]: created.key,
            }));
          }

          clearStartError();
        }}
        onExited={createFieldDialog.handleExited}
        onOpenChange={createFieldDialog.handleOpenChange}
        open={createFieldDialog.open}
        organization={organization}
      />
    </>
  );
};
