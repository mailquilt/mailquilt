import { Button, Checkbox, Input } from "@cloudflare/kumo";
import { Drawer } from "@cloudflare/kumo/primitives/drawer";
import {
  MAX_TEMPLATE_REQUIRED_VARIABLES,
  TEMPLATE_VARIABLE_TYPES,
  TemplateVariableDescriptionInput,
  TemplateVariableKey,
} from "@repo/domain";
import type { TemplateVariableType, TemplateVariableValue } from "@repo/domain";
import { Result, Schema } from "effect";
import {
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

import { LabeledSelect } from "../audience/labeled-select.tsx";
import { PlusIcon, TrashIcon, XIcon } from "../icons/icons.tsx";
import {
  DESKTOP,
  isDesktopNow,
  isReachableFocusTarget,
} from "../layout/dialog-helpers.ts";

const TEMPLATE_VARIABLE_TYPE_LABELS: Readonly<
  Record<TemplateVariableType, string>
> = {
  array: "array",
  boolean: "boolean",
  number: "number",
  object: "object",
  string: "string",
};

const SHEET_MOTION = "mq-sheet-motion";

const subscribeToDesktop = (onChange: () => void) => {
  const query = window.matchMedia(DESKTOP);
  query.addEventListener("change", onChange);

  return () => query.removeEventListener("change", onChange);
};

const isFalseWhilePrerendering = () => false;

const resolveFinalFocus = (target: HTMLElement | null) =>
  isReachableFocusTarget(target)
    ? target
    : document.querySelector<HTMLElement>("#main");

/** Editable draft row for one declared Template variable. */
export interface EditableTemplateVariable {
  readonly description: string;
  readonly id: string;
  readonly key: string;
  readonly required: boolean;
  readonly type: TemplateVariableType;
}

const decodeVariableKey = Schema.decodeUnknownResult(TemplateVariableKey);

const decodeVariableDescription = Schema.decodeUnknownResult(
  TemplateVariableDescriptionInput
);

let nextVariableRowCounter = 0;

const nextVariableRowId = () => {
  nextVariableRowCounter += 1;

  return `tpl-var-${nextVariableRowCounter}`;
};

/** Converts stored `Template.requiredVariables` rows into editable form state. */
export const toEditableVariables = (
  variables: readonly TemplateVariableValue[] | undefined
) =>
  (variables ?? []).map(
    (variable, index) =>
      ({
        description: variable.description ?? "",
        id: `stored-${index}-${variable.key}`,
        key: variable.key,
        required: variable.required,
        type: variable.type,
      }) satisfies EditableTemplateVariable
  );

const createBlankEditableVariable = () =>
  ({
    description: "",
    id: nextVariableRowId(),
    key: "",
    required: true,
    type: "string",
  }) satisfies EditableTemplateVariable;

interface VariableRowValidation {
  readonly descriptionError?: string;
  readonly keyError?: string;
  readonly keyErrorKind?: "blank" | "duplicate" | "invalid";
}

const validateVariableRows = (rows: readonly EditableTemplateVariable[]) => {
  const details = new Map<string, VariableRowValidation>();
  const seenKeys = new Map<string, string>();

  for (const row of rows) {
    let keyError: string | undefined;
    let keyErrorKind: "blank" | "duplicate" | "invalid" | undefined;
    const trimmed = row.key.trim();

    if (trimmed === "") {
      keyError = "Enter a variable key or remove this row.";
      keyErrorKind = "blank";
    } else {
      const decoded = decodeVariableKey(trimmed);

      if (Result.isFailure(decoded)) {
        keyError =
          decoded.failure.message.split("\n")[0] ?? "Invalid variable key.";
        keyErrorKind = "invalid";
      } else {
        const normalized = decoded.success.toLowerCase();
        const existingRowId = seenKeys.get(normalized);

        if (existingRowId === undefined) {
          seenKeys.set(normalized, row.id);
        } else {
          keyError = `Duplicate variable key “${decoded.success}”.`;
          keyErrorKind = "duplicate";
        }
      }
    }

    let descriptionError: string | undefined;
    const decodedDescription = decodeVariableDescription(row.description);

    if (Result.isFailure(decodedDescription)) {
      descriptionError =
        decodedDescription.failure.message.split("\n")[0] ??
        "Use at most 200 characters for the description.";
    }

    if (keyError !== undefined || descriptionError !== undefined) {
      details.set(row.id, { descriptionError, keyError, keyErrorKind });
    }
  }

  return details;
};

/** Validates editable Template variable rows and returns per-row error messages. */
export const validateEditableVariables = (
  rows: readonly EditableTemplateVariable[]
) => {
  const errors = new Map<string, string>();

  for (const [id, detail] of validateVariableRows(rows)) {
    const message = detail.keyError ?? detail.descriptionError;

    if (message !== undefined) {
      errors.set(id, message);
    }
  }

  return errors;
};

type PendingFocusTarget =
  | { readonly kind: "add" }
  | {
      readonly field: "description" | "key";
      readonly id: string;
      readonly kind: "row";
      readonly scroll: boolean;
    };

const useVariableRowsController = ({
  onChange,
  showAllValidation,
  validationRevealEpoch,
  variables,
}: {
  readonly onChange: (next: readonly EditableTemplateVariable[]) => void;
  readonly showAllValidation: boolean;
  readonly validationRevealEpoch: number;
  readonly variables: readonly EditableTemplateVariable[];
}) => {
  const addButtonRef = useRef<HTMLButtonElement | null>(null);
  const rowContainerRefs = useRef(new Map<string, HTMLDivElement>());
  const keyInputRefs = useRef(new Map<string, HTMLInputElement>());
  const descInputRefs = useRef(new Map<string, HTMLInputElement>());
  const pendingFocusTargetRef = useRef<PendingFocusTarget | null>(null);

  const [touchedKeyIds, setTouchedKeyIds] = useState<ReadonlySet<string>>(
    () => new Set()
  );

  const [untouchedNewIds, setUntouchedNewIds] = useState<ReadonlySet<string>>(
    () => new Set()
  );

  const [seenRevealEpoch, setSeenRevealEpoch] = useState(validationRevealEpoch);

  if (validationRevealEpoch !== seenRevealEpoch) {
    setSeenRevealEpoch(validationRevealEpoch);
    setUntouchedNewIds(new Set());
    setTouchedKeyIds((current) => {
      const next = new Set(current);

      for (const row of variables) {
        next.add(row.id);
      }

      return next;
    });
  }

  const rowDetails = validateVariableRows(variables);
  const canAddMore = variables.length < MAX_TEMPLATE_REQUIRED_VARIABLES;

  useEffect(() => {
    const target = pendingFocusTargetRef.current;

    if (target === null) {
      return;
    }

    pendingFocusTargetRef.current = null;

    if (
      target.kind === "add" ||
      !variables.some((row) => row.id === target.id)
    ) {
      addButtonRef.current?.focus();

      return;
    }

    if (target.scroll) {
      rowContainerRefs.current
        .get(target.id)
        ?.scrollIntoView?.({ block: "nearest" });
    }

    const input =
      target.field === "description"
        ? descInputRefs.current.get(target.id)
        : keyInputRefs.current.get(target.id);

    input?.focus();
  }, [variables]);

  const handleAddVariable = () => {
    const nextRow = createBlankEditableVariable();

    setUntouchedNewIds((current) => {
      const next = new Set(current);
      next.add(nextRow.id);

      return next;
    });

    pendingFocusTargetRef.current = {
      field: "key",
      id: nextRow.id,
      kind: "row",
      scroll: true,
    };

    onChange([...variables, nextRow]);
  };

  const setRowContainerNode = (id: string, node: HTMLDivElement | null) => {
    if (node === null) {
      rowContainerRefs.current.delete(id);
    } else {
      rowContainerRefs.current.set(id, node);
    }
  };

  const setKeyInputNode = (id: string, node: HTMLInputElement | null) => {
    if (node === null) {
      keyInputRefs.current.delete(id);
    } else {
      keyInputRefs.current.set(id, node);
    }
  };

  const setDescInputNode = (id: string, node: HTMLInputElement | null) => {
    if (node === null) {
      descInputRefs.current.delete(id);
    } else {
      descInputRefs.current.set(id, node);
    }
  };

  const setAddButtonNode = (node: HTMLButtonElement | null) => {
    addButtonRef.current = node;
  };

  const blurKey = (id: string) => {
    setUntouchedNewIds((current) => {
      if (!current.has(id)) {
        return current;
      }

      const next = new Set(current);
      next.delete(id);

      return next;
    });

    setTouchedKeyIds((current) => {
      if (current.has(id)) {
        return current;
      }

      const next = new Set(current);
      next.add(id);

      return next;
    });
  };

  const updateRow = (
    id: string,
    patch: Partial<Omit<EditableTemplateVariable, "id">>
  ) => {
    onChange(
      variables.map((row) => (row.id === id ? { ...row, ...patch } : row))
    );
  };

  const removeRow = (id: string) => {
    const index = variables.findIndex((row) => row.id === id);
    const nextRows = variables.filter((row) => row.id !== id);

    setTouchedKeyIds((current) => {
      if (!current.has(id)) {
        return current;
      }

      const next = new Set(current);
      next.delete(id);

      return next;
    });

    setUntouchedNewIds((current) => {
      if (!current.has(id)) {
        return current;
      }

      const next = new Set(current);
      next.delete(id);

      return next;
    });

    if (nextRows.length === 0) {
      pendingFocusTargetRef.current = { kind: "add" };
    } else if (index !== -1 && index < nextRows.length) {
      const nextId = nextRows[index]?.id;

      pendingFocusTargetRef.current =
        nextId === undefined
          ? { kind: "add" }
          : { field: "key", id: nextId, kind: "row", scroll: false };
    } else {
      const fallbackId = nextRows.at(-1)?.id;

      pendingFocusTargetRef.current =
        fallbackId === undefined
          ? { kind: "add" }
          : { field: "key", id: fallbackId, kind: "row", scroll: false };
    }

    onChange(nextRows);
  };

  const revealAllCurrentRows = () => {
    setUntouchedNewIds(new Set());
    setTouchedKeyIds((current) => {
      const next = new Set(current);

      for (const row of variables) {
        next.add(row.id);
      }

      return next;
    });
  };

  const findFirstInvalidTarget = () => {
    for (const row of variables) {
      const detail = rowDetails.get(row.id);

      if (detail === undefined) {
        continue;
      }

      const container = rowContainerRefs.current.get(row.id) ?? null;

      const input =
        detail.keyError === undefined
          ? (descInputRefs.current.get(row.id) ?? null)
          : (keyInputRefs.current.get(row.id) ?? null);

      return { container, input };
    }

    return null;
  };

  const isKeyErrorVisible = (id: string, detail: VariableRowValidation) => {
    if (detail.keyError === undefined) {
      return false;
    }

    if (detail.keyErrorKind !== "blank") {
      return true;
    }

    return (
      !untouchedNewIds.has(id) && (touchedKeyIds.has(id) || showAllValidation)
    );
  };

  return {
    blurKey,
    canAddMore,
    findFirstInvalidTarget,
    handleAddVariable,
    isKeyErrorVisible,
    removeRow,
    revealAllCurrentRows,
    rowDetails,
    setAddButtonNode,
    setDescInputNode,
    setKeyInputNode,
    setRowContainerNode,
    updateRow,
  };
};

const VariableRowsList = ({
  containerClassName,
  headingId,
  isKeyErrorVisible,
  onBlurKey,
  onRemoveRow,
  onUpdateRow,
  rowClassName,
  rowDetails,
  setDescInputNode,
  setKeyInputNode,
  setRowContainerNode,
  variables,
}: {
  readonly containerClassName: string;
  readonly headingId: string;
  readonly isKeyErrorVisible: (
    id: string,
    detail: VariableRowValidation
  ) => boolean;
  readonly onBlurKey: (id: string) => void;
  readonly onRemoveRow: (id: string) => void;
  readonly onUpdateRow: (
    id: string,
    patch: Partial<Omit<EditableTemplateVariable, "id">>
  ) => void;
  readonly rowClassName: string;
  readonly rowDetails: ReadonlyMap<string, VariableRowValidation>;
  readonly setDescInputNode: (
    id: string,
    node: HTMLInputElement | null
  ) => void;
  readonly setKeyInputNode: (id: string, node: HTMLInputElement | null) => void;
  readonly setRowContainerNode: (
    id: string,
    node: HTMLDivElement | null
  ) => void;
  readonly variables: readonly EditableTemplateVariable[];
}) => (
  <div className={containerClassName}>
    {variables.map((row, index) => {
      const detail = rowDetails.get(row.id);

      const visibleKeyError =
        detail !== undefined && isKeyErrorVisible(row.id, detail)
          ? detail.keyError
          : undefined;

      const descriptionError = detail?.descriptionError;
      const rowLabel = row.key.trim() || `variable ${index + 1}`;
      const keyInputId = `${headingId}-key-${row.id}`;
      const descInputId = `${headingId}-desc-${row.id}`;
      const keyErrorId = `${headingId}-key-err-${row.id}`;
      const descErrorId = `${headingId}-desc-err-${row.id}`;

      return (
        <div
          className={rowClassName}
          key={row.id}
          ref={(node) => setRowContainerNode(row.id, node)}
        >
          <div className="grid grid-cols-[8rem_minmax(0,1fr)_auto] items-start gap-x-2 sm:grid-cols-[minmax(0,1fr)_7.5rem_auto]">
            <div className="col-start-1 col-end-3 row-start-1 min-w-0 sm:col-end-2">
              <label className="sr-only" htmlFor={keyInputId}>
                {`Variable ${index + 1} key`}
              </label>
              <Input
                aria-describedby={
                  visibleKeyError === undefined ? undefined : keyErrorId
                }
                aria-invalid={visibleKeyError === undefined ? undefined : true}
                aria-label={`Variable ${index + 1} key`}
                className={`h-9 w-full min-w-0 font-mono text-sm max-sm:h-11 max-sm:text-lg pointer-coarse:h-11 pointer-coarse:text-lg${visibleKeyError === undefined ? "" : " !ring-kumo-danger"}`}
                id={keyInputId}
                onBlur={() => onBlurKey(row.id)}
                onValueChange={(value) => onUpdateRow(row.id, { key: value })}
                placeholder="e.g. customer_id"
                ref={(node) => setKeyInputNode(row.id, node)}
                value={row.key}
              />
            </div>
            <div className="col-start-1 row-start-4 mt-2.5 min-w-0 sm:col-start-2 sm:row-start-1 sm:mt-0">
              <LabeledSelect
                aria-label={`Type for ${rowLabel}`}
                className="h-9 w-full"
                items={TEMPLATE_VARIABLE_TYPE_LABELS}
                onValueChange={(value) => {
                  const matched = TEMPLATE_VARIABLE_TYPES.find(
                    (option) => option === value
                  );

                  if (matched !== undefined) {
                    onUpdateRow(row.id, { type: matched });
                  }
                }}
                touchTall
                value={row.type}
              >
                {TEMPLATE_VARIABLE_TYPES.map((typeOption) => (
                  <LabeledSelect.Option key={typeOption} value={typeOption}>
                    {TEMPLATE_VARIABLE_TYPE_LABELS[typeOption]}
                  </LabeledSelect.Option>
                ))}
              </LabeledSelect>
            </div>
            <div className="col-start-3 row-start-1 flex justify-end">
              <Button
                aria-label={`Remove ${rowLabel}`}
                className="size-9.5 shrink-0 justify-center px-0 max-sm:size-11.5 pointer-coarse:size-11.5"
                onClick={() => onRemoveRow(row.id)}
                type="button"
                variant="ghost"
              >
                <TrashIcon aria-hidden="true" className="size-4" />
              </Button>
            </div>
            {visibleKeyError === undefined ? null : (
              <p
                className="col-span-full row-start-2 mt-1.5 text-xs text-kumo-danger"
                id={keyErrorId}
                role="alert"
              >
                {visibleKeyError}
              </p>
            )}
            <div className="col-span-full row-start-3 mt-2.5 min-w-0">
              <label className="sr-only" htmlFor={descInputId}>
                {`Description for ${rowLabel}`}
              </label>
              <Input
                aria-describedby={
                  descriptionError === undefined ? undefined : descErrorId
                }
                aria-invalid={descriptionError === undefined ? undefined : true}
                aria-label={`Description for ${rowLabel}`}
                className={`h-9 w-full min-w-0 max-sm:h-11 max-sm:text-lg pointer-coarse:h-11 pointer-coarse:text-lg${descriptionError === undefined ? "" : " !ring-kumo-danger"}`}
                id={descInputId}
                onValueChange={(value) =>
                  onUpdateRow(row.id, { description: value })
                }
                placeholder="Description (optional)"
                ref={(node) => setDescInputNode(row.id, node)}
                value={row.description}
              />
              {descriptionError === undefined ? null : (
                <p
                  className="mt-1.5 text-xs text-kumo-danger"
                  id={descErrorId}
                  role="alert"
                >
                  {descriptionError}
                </p>
              )}
            </div>
            <div className="col-start-2 col-end-4 row-start-4 mt-2.5 flex min-h-11 items-center pl-1 sm:col-start-1 sm:col-end-4 sm:min-h-6 sm:pl-0 [&_label]:max-sm:min-h-11 [&_label]:max-sm:items-center">
              <Checkbox
                aria-label={`Required on API send for ${rowLabel}`}
                checked={row.required}
                className="max-sm:mt-0"
                label="Required on API send"
                onCheckedChange={(checked) =>
                  onUpdateRow(row.id, { required: checked === true })
                }
              />
            </div>
          </div>
        </div>
      );
    })}
  </div>
);

/**
 * Editor for a Template's `requiredVariables` schema, validated synchronously
 * on Transactional Message sends. Pass `embedded` when rendered inside the
 * code workspace's `Variables` tab to avoid repeating the visible heading.
 */
export const TemplateVariablesPanel = ({
  embedded = false,
  onChange,
  showAllValidation = false,
  validationRevealEpoch = 0,
  variables,
}: {
  readonly embedded?: boolean;
  readonly onChange: (next: readonly EditableTemplateVariable[]) => void;
  readonly showAllValidation?: boolean;
  readonly validationRevealEpoch?: number;
  readonly variables: readonly EditableTemplateVariable[];
}) => {
  const headingId = useId();

  const {
    blurKey,
    canAddMore,
    handleAddVariable,
    isKeyErrorVisible,
    removeRow,
    rowDetails,
    setAddButtonNode,
    setDescInputNode,
    setKeyInputNode,
    setRowContainerNode,
    updateRow,
  } = useVariableRowsController({
    onChange,
    showAllValidation,
    validationRevealEpoch,
    variables,
  });

  const addButton = (
    <Button
      className={
        embedded
          ? "h-9 shrink-0 max-sm:h-11 max-sm:w-full max-sm:justify-center max-sm:text-base pointer-coarse:h-11 pointer-coarse:text-base"
          : "h-9 shrink-0 max-sm:h-11 max-sm:text-base pointer-coarse:h-11 pointer-coarse:text-base"
      }
      disabled={!canAddMore}
      icon={PlusIcon}
      onClick={handleAddVariable}
      ref={setAddButtonNode}
      type="button"
      variant="secondary"
    >
      Add variable
    </Button>
  );

  return (
    <section
      aria-labelledby={headingId}
      className={
        embedded
          ? "flex flex-1 flex-col gap-4 bg-kumo-base px-6 py-4 max-sm:px-4 max-sm:py-3.5"
          : "border-b border-kumo-hairline bg-kumo-base px-6 py-4 max-sm:px-4 max-sm:py-3.5"
      }
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2
            className={
              embedded ? "sr-only" : "text-sm font-semibold text-kumo-strong"
            }
            id={headingId}
          >
            Required variables
          </h2>
          <p className="text-xs leading-snug text-kumo-subtle">
            Checked on transactional sends before queueing. Changes apply on
            publish.
          </p>
        </div>
        {embedded ? null : addButton}
      </div>

      {variables.length === 0 ? (
        <p className="text-xs text-kumo-subtle">
          No variables declared yet. Add a variable to require keys or enforce
          JSON types on transactional sends.
        </p>
      ) : (
        <VariableRowsList
          containerClassName={
            embedded
              ? "divide-y divide-kumo-hairline border-y border-kumo-hairline"
              : "mt-3 divide-y divide-kumo-hairline rounded-lg border border-kumo-hairline bg-kumo-base"
          }
          headingId={headingId}
          isKeyErrorVisible={isKeyErrorVisible}
          onBlurKey={blurKey}
          onRemoveRow={removeRow}
          onUpdateRow={updateRow}
          rowClassName={embedded ? "py-3.5" : "p-3.5"}
          rowDetails={rowDetails}
          setDescInputNode={setDescInputNode}
          setKeyInputNode={setKeyInputNode}
          setRowContainerNode={setRowContainerNode}
          variables={variables}
        />
      )}

      {embedded ? <div className="flex">{addButton}</div> : null}
    </section>
  );
};

/**
 * Responsive modal sheet for editing a Visual Template's `requiredVariables`
 * without shifting the drag-and-drop canvas: flush-right side sheet on
 * `>= 40rem` desktop and bottom sheet on `< 40rem` phones.
 */
export const TemplateVariablesSheet = ({
  onChange,
  onOpenChange,
  open,
  showAllValidation = false,
  triggerRef,
  validationRevealEpoch = 0,
  variables,
}: {
  readonly onChange: (next: readonly EditableTemplateVariable[]) => void;
  readonly onOpenChange: (open: boolean) => void;
  readonly open: boolean;
  readonly showAllValidation?: boolean;
  readonly triggerRef: React.RefObject<HTMLElement | null>;
  readonly validationRevealEpoch?: number;
  readonly variables: readonly EditableTemplateVariable[];
}) => {
  const headingId = useId();
  const popupRef = useRef<HTMLDivElement>(null);
  const wasOpenRef = useRef(open);
  const lastFocusedRevealEpochRef = useRef(validationRevealEpoch);

  const isDesktopWidth = useSyncExternalStore(
    subscribeToDesktop,
    isDesktopNow,
    isFalseWhilePrerendering
  );

  const [openedOnDesktop, setOpenedOnDesktop] = useState<boolean | null>(null);

  if (open && openedOnDesktop === null) {
    setOpenedOnDesktop(isDesktopWidth);
  }

  const isDesktop = openedOnDesktop ?? isDesktopWidth;

  const {
    blurKey,
    canAddMore,
    findFirstInvalidTarget,
    handleAddVariable,
    isKeyErrorVisible,
    removeRow,
    revealAllCurrentRows,
    rowDetails,
    setAddButtonNode,
    setDescInputNode,
    setKeyInputNode,
    setRowContainerNode,
    updateRow,
  } = useVariableRowsController({
    onChange,
    showAllValidation,
    validationRevealEpoch,
    variables,
  });

  useEffect(() => {
    const previouslyOpen = wasOpenRef.current;
    wasOpenRef.current = open;

    if (
      !open ||
      !previouslyOpen ||
      validationRevealEpoch === lastFocusedRevealEpochRef.current
    ) {
      return;
    }

    lastFocusedRevealEpochRef.current = validationRevealEpoch;
    const target = findFirstInvalidTarget();

    if (target === null) {
      return;
    }

    target.container?.scrollIntoView?.({ block: "nearest" });
    target.input?.focus();
  }, [findFirstInvalidTarget, open, validationRevealEpoch]);

  const handleOpenChange = (
    nextOpen: boolean,
    details: {
      readonly cancel: () => void;
      readonly event?: { readonly defaultPrevented?: boolean };
      readonly reason: string;
    }
  ) => {
    if (
      !nextOpen &&
      details.reason === "escape-key" &&
      details.event?.defaultPrevented === true
    ) {
      details.cancel();

      return;
    }

    onOpenChange(nextOpen);
  };

  const handleDone = () => {
    if (rowDetails.size > 0) {
      revealAllCurrentRows();
      const target = findFirstInvalidTarget();

      if (target !== null) {
        target.container?.scrollIntoView?.({ block: "nearest" });
        target.input?.focus();
      }

      return;
    }

    onOpenChange(false);
  };

  const getInitialFocus = () => {
    if (showAllValidation && rowDetails.size > 0) {
      lastFocusedRevealEpochRef.current = validationRevealEpoch;
      const target = findFirstInvalidTarget();

      if (target?.input !== null && target?.input !== undefined) {
        target.container?.scrollIntoView?.({ block: "nearest" });

        return target.input;
      }
    }

    return isDesktop ? true : popupRef.current;
  };

  return (
    <Drawer.Root
      onOpenChange={handleOpenChange}
      onOpenChangeComplete={(isOpen) => {
        if (!isOpen) {
          setOpenedOnDesktop(null);
        }
      }}
      open={open}
      swipeDirection={isDesktop ? "right" : "down"}
    >
      <Drawer.Portal>
        <Drawer.Backdrop
          className={`fixed inset-0 z-60 bg-(--mq-scrim) transition-opacity data-[ending-style]:opacity-0 data-[starting-style]:opacity-0 ${SHEET_MOTION}`}
        />
        <Drawer.Viewport
          className={
            isDesktop
              ? "fixed inset-0 z-61 flex justify-end"
              : "fixed inset-0 z-61 flex items-end"
          }
        >
          <Drawer.Popup
            className={
              isDesktop
                ? `mq-sheet-popup fixed inset-y-0 right-0 flex w-[min(440px,100vw)] [transform:translate3d(var(--drawer-swipe-movement-x,0px),0,0)] flex-col border-l border-kumo-line bg-kumo-base shadow-sheet outline-none data-[ending-style]:[transform:translate3d(100%,0,0)] data-[starting-style]:[transform:translate3d(100%,0,0)] ${SHEET_MOTION}`
                : `mq-sheet-popup flex max-h-[86dvh] w-full [transform:translate3d(0,var(--drawer-swipe-movement-y,0px),0)] flex-col overflow-hidden rounded-t-2xl bg-kumo-base shadow-sheet outline-none data-[ending-style]:[transform:translate3d(0,100%,0)] data-[starting-style]:[transform:translate3d(0,100%,0)] ${SHEET_MOTION}`
            }
            finalFocus={() => resolveFinalFocus(triggerRef.current)}
            initialFocus={getInitialFocus}
            ref={popupRef}
          >
            {isDesktop ? null : (
              <span
                aria-hidden="true"
                className="mx-auto mt-2 block h-1 w-9 shrink-0 rounded-full bg-kumo-line"
              />
            )}
            <div className="flex shrink-0 items-start justify-between gap-3 border-b border-kumo-hairline bg-kumo-base px-5 py-4 max-sm:px-4 max-sm:pt-3 max-sm:pb-3.5">
              <div className="min-w-0 flex-1">
                <Drawer.Title className="font-display text-display-xs font-semibold text-kumo-strong">
                  Required variables
                </Drawer.Title>
                <Drawer.Description className="mt-0.5 text-xs leading-snug text-kumo-subtle">
                  Checked on transactional sends before queueing. Changes apply
                  on publish.
                </Drawer.Description>
              </div>
              <Drawer.Close
                aria-label="Close"
                className="mq-press -mt-0.5 -mr-1 flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-lg text-kumo-subtle hover:bg-kumo-tint hover:text-kumo-strong focus-visible:outline-2 focus-visible:outline-kumo-focus max-sm:size-10 pointer-coarse:size-10"
              >
                <XIcon aria-hidden="true" className="size-4" />
              </Drawer.Close>
            </div>
            <Drawer.Content className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain px-5 pt-4 pb-6 max-sm:px-4 max-sm:pt-3.5 max-sm:pb-6">
              {variables.length === 0 ? (
                <p className="text-sm leading-relaxed text-kumo-subtle">
                  No variables declared yet. Add a variable to require keys or
                  enforce JSON types on transactional sends.
                </p>
              ) : (
                <VariableRowsList
                  containerClassName="divide-y divide-kumo-hairline"
                  headingId={headingId}
                  isKeyErrorVisible={isKeyErrorVisible}
                  onBlurKey={blurKey}
                  onRemoveRow={removeRow}
                  onUpdateRow={updateRow}
                  rowClassName="scroll-my-4 py-3.5 first:pt-0 last:pb-0"
                  rowDetails={rowDetails}
                  setDescInputNode={setDescInputNode}
                  setKeyInputNode={setKeyInputNode}
                  setRowContainerNode={setRowContainerNode}
                  variables={variables}
                />
              )}
            </Drawer.Content>
            <div className="flex shrink-0 items-center justify-between gap-2 border-t border-kumo-hairline bg-kumo-base px-5 py-3 max-sm:px-4 max-sm:pt-3 max-sm:pb-sheet-bottom">
              <Button
                className="h-9 shrink-0 max-sm:h-11 max-sm:flex-1 max-sm:justify-center max-sm:text-base pointer-coarse:h-11 pointer-coarse:text-base"
                disabled={!canAddMore}
                icon={PlusIcon}
                onClick={handleAddVariable}
                ref={setAddButtonNode}
                type="button"
                variant="secondary"
              >
                Add variable
              </Button>
              <Button
                className="h-9 shrink-0 max-sm:h-11 max-sm:flex-1 max-sm:justify-center max-sm:text-base pointer-coarse:h-11 pointer-coarse:text-base"
                onClick={handleDone}
                type="button"
                variant="primary"
              >
                Done
              </Button>
            </div>
          </Drawer.Popup>
        </Drawer.Viewport>
      </Drawer.Portal>
    </Drawer.Root>
  );
};
