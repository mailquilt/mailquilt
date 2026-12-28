import {
  Banner,
  Button,
  DropdownMenu,
  Input,
  LayerCard,
  Switch,
} from "@cloudflare/kumo";
import { MAX_INCOMING_WEBHOOK_SECRET_LENGTH, hasRole } from "@repo/domain";
import type {
  IncomingWebhook,
  Organization,
  OrganizationId,
} from "@repo/domain";
import { Link, useNavigate } from "@tanstack/react-router";
import { useId, useMemo, useRef, useState } from "react";

import { isApiErrorTag } from "../api-errors.ts";
import { failedWithoutRealData, loadingFirstTime } from "../api.ts";
import { useLists } from "../audience/audience-api.ts";
import { StatusBlock } from "../audience/subscription-status.tsx";
import { SquareChip } from "../brand/quilt-block.tsx";
import {
  DotsThreeIcon,
  EyeIcon,
  EyeSlashIcon,
  LockSimpleIcon,
  TrashIcon,
  WarningCircleIcon,
} from "../icons/icons.tsx";
import { ActionDialog, useDialog } from "../layout/action-dialog.tsx";
import { EmptyState, LoadFailed, PatchLoader } from "../layout/empty-state.tsx";
import { SearchablePicker } from "../layout/searchable-picker.tsx";
import type { SearchablePickerOption } from "../layout/searchable-picker.tsx";
import { TableRegion } from "../layout/table-region.tsx";
import { useConfirmationToast, useProblemToast } from "../layout/toast.tsx";
import {
  useCreateIncomingWebhook,
  useDeleteIncomingWebhook,
  useIncomingWebhooks,
  useRotateIncomingWebhookSecret,
  useUpdateIncomingWebhook,
} from "./incoming-webhooks-api.ts";
import {
  DEFAULT_WEBHOOK_PRESET_ID,
  defaultHeaderPlaceholder,
  describeWebhookMapping,
  findWebhookPreset,
  formatWebhookDateTime,
  incomingWebhookErrorMessage,
  supportsCustomAuthHeader,
  validateIncomingWebhookAuthHeader,
  validateIncomingWebhookName,
  WEBHOOK_AUTH_MODE_SHORT_LABELS,
  WEBHOOK_PRESET_CATALOG,
} from "./incoming-webhooks-shared.ts";

const WEBHOOK_PRESET_OPTIONS: readonly SearchablePickerOption[] =
  WEBHOOK_PRESET_CATALOG.map((preset) => ({
    detail: preset.detail,
    group: preset.group,
    id: preset.id,
    label: preset.label,
    searchText: preset.searchText,
  }));

interface CreateWebhookFormErrors {
  authHeader?: string;
  name?: string;
  secret?: string;
}

const validateSecretInput = (raw: string) => {
  const trimmed = raw.trim();

  if (trimmed.length === 0) {
    return "Enter a signing secret.";
  }

  if (trimmed.length > MAX_INCOMING_WEBHOOK_SECRET_LENGTH) {
    return `Use at most ${MAX_INCOMING_WEBHOOK_SECRET_LENGTH} characters.`;
  }

  if (trimmed.includes("\0")) {
    return "Signing secret cannot contain NUL characters.";
  }
};

/**
 * Write-only signing secret rotation dialog (`ActionDialog`), shared between
 * the Incoming webhooks settings tab and the webhook detail page.
 */
export const RotateSecretDialog = ({
  finalFocus,
  onExited,
  onOpenChange,
  open,
  organization,
  webhook,
}: {
  readonly finalFocus: React.RefObject<HTMLElement | null>;
  readonly onExited: () => void;
  readonly onOpenChange: (open: boolean) => void;
  readonly open: boolean;
  readonly organization: Organization;
  readonly webhook: IncomingWebhook | null;
}) => {
  const rotate = useRotateIncomingWebhookSecret(organization.id);
  const toasts = useConfirmationToast();
  const formId = useId();
  const inputId = useId();
  const labelId = useId();
  const errorId = useId();
  const secretRef = useRef<HTMLInputElement>(null);
  const [secret, setSecret] = useState("");
  const [revealed, setRevealed] = useState(false);
  const [fieldError, setFieldError] = useState<string | undefined>();

  const presetLabel = webhook
    ? WEBHOOK_AUTH_MODE_SHORT_LABELS[webhook.authMode]
    : "your provider";

  return (
    <ActionDialog
      actionLabel="Rotate secret"
      busy={rotate.isPending}
      description={
        webhook
          ? `Enter the new signing secret for ${webhook.name}. Requests signed with the previous secret will fail as soon as you save.`
          : ""
      }
      finalFocus={finalFocus}
      formId={formId}
      initialFocus={secretRef}
      onExited={onExited}
      onOpenChange={onOpenChange}
      open={open}
      title="Rotate signing secret"
    >
      <form
        className="flex flex-col gap-4"
        id={formId}
        noValidate
        onSubmit={(event) => {
          event.preventDefault();

          if (!webhook || rotate.isPending) {
            return;
          }

          const validationError = validateSecretInput(secret);

          if (validationError !== undefined) {
            setFieldError(validationError);
            secretRef.current?.focus();

            return;
          }

          rotate.mutate(
            { secret: secret.trim(), webhookId: webhook.id },
            {
              onSuccess: () => {
                toasts.add({
                  title: `Rotated signing secret for ${webhook.name}`,
                });
                onOpenChange(false);
              },
            }
          );
        }}
      >
        <div className="flex flex-col gap-1.5">
          <label
            className="text-sm font-medium text-kumo-strong"
            htmlFor={inputId}
            id={labelId}
          >
            New signing secret
          </label>
          <div className="flex items-stretch gap-2">
            <Input
              aria-describedby={fieldError ? errorId : undefined}
              aria-invalid={fieldError ? true : undefined}
              aria-labelledby={labelId}
              autoComplete="off"
              className={`min-w-0 flex-1 font-mono max-sm:h-11 max-sm:text-lg pointer-coarse:h-11 pointer-coarse:text-lg ${fieldError ? "!ring-kumo-danger" : ""}`}
              id={inputId}
              onChange={(event) => {
                setSecret(event.target.value);

                if (fieldError !== undefined) {
                  setFieldError(undefined);
                }

                if (rotate.isError) {
                  rotate.reset();
                }
              }}
              placeholder="Paste signing secret"
              ref={secretRef}
              spellCheck={false}
              type={revealed ? "text" : "password"}
              value={secret}
            />
            <Button
              aria-label={revealed ? "Hide secret" : "Show secret"}
              className="shrink-0 max-sm:h-11 pointer-coarse:h-11"
              onClick={() => setRevealed((prev) => !prev)}
              type="button"
              variant="secondary"
            >
              {revealed ? (
                <EyeSlashIcon aria-hidden="true" className="size-4" />
              ) : (
                <EyeIcon aria-hidden="true" className="size-4" />
              )}
              <span>{revealed ? "Hide" : "Show"}</span>
            </Button>
          </div>
          {fieldError ? (
            <p className="text-sm text-kumo-danger" id={errorId} role="alert">
              {fieldError}
            </p>
          ) : (
            <p className="text-sm text-kumo-subtle">
              Paste the secret from {presetLabel}. Mailquilt stores it encrypted
              and never shows it again after you save.
            </p>
          )}
        </div>
        {rotate.isError ? (
          <Banner
            icon={<WarningCircleIcon />}
            role="alert"
            title={incomingWebhookErrorMessage(
              rotate.error,
              "Mailquilt couldn’t rotate the signing secret. Check your connection, then try again."
            )}
            variant="error"
          />
        ) : null}
      </form>
    </ActionDialog>
  );
};

const validateCreateWebhookForm = (input: {
  readonly authHeader: string;
  readonly name: string;
  readonly secret: string;
  readonly showHeaderField: boolean;
}) => {
  const nextErrors: CreateWebhookFormErrors = {};
  const nameResult = validateIncomingWebhookName(input.name);

  if (!nameResult.ok) {
    nextErrors.name = nameResult.error;
  }

  let parsedHeader: string | null = null;

  if (input.showHeaderField && input.authHeader.trim().length > 0) {
    const checkedHeader = validateIncomingWebhookAuthHeader(input.authHeader);

    if (checkedHeader.ok) {
      parsedHeader = checkedHeader.value;
    } else {
      nextErrors.authHeader = checkedHeader.error;
    }
  }

  const secretErr = validateSecretInput(input.secret);

  if (secretErr !== undefined) {
    nextErrors.secret = secretErr;
  }

  const hasErrors =
    nextErrors.name !== undefined ||
    nextErrors.authHeader !== undefined ||
    nextErrors.secret !== undefined;

  if (hasErrors || !nameResult.ok) {
    return { errors: nextErrors, ok: false as const };
  }

  return {
    authHeader: parsedHeader,
    name: nameResult.value,
    ok: true as const,
    secret: input.secret.trim(),
  };
};

const CreateWebhookSecretField = ({
  error,
  helpText,
  inputRef,
  onChange,
  onToggleReveal,
  revealed,
  value,
}: {
  readonly error: string | undefined;
  readonly helpText: string;
  readonly inputRef: React.RefObject<HTMLInputElement | null>;
  readonly onChange: (value: string) => void;
  readonly onToggleReveal: () => void;
  readonly revealed: boolean;
  readonly value: string;
}) => {
  const secretId = useId();
  const secretErrorId = useId();

  return (
    <div className="flex flex-col gap-1.5">
      <label
        className="text-sm font-medium text-kumo-strong"
        htmlFor={secretId}
        id={`${secretId}-label`}
      >
        Signing secret
      </label>
      <div className="relative">
        <LockSimpleIcon
          aria-hidden="true"
          className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-kumo-subtle"
        />
        <Input
          aria-describedby={error ? secretErrorId : undefined}
          aria-invalid={error ? true : undefined}
          aria-labelledby={`${secretId}-label`}
          autoComplete="off"
          className={`w-full pr-10 pl-9 font-mono max-sm:h-11 max-sm:text-lg pointer-coarse:h-11 pointer-coarse:text-lg ${error ? "!ring-kumo-danger" : ""}`}
          id={secretId}
          onChange={(event) => onChange(event.target.value)}
          placeholder="Paste signing secret"
          ref={inputRef}
          spellCheck={false}
          type={revealed ? "text" : "password"}
          value={value}
        />
        <button
          aria-label={revealed ? "Hide secret" : "Show secret"}
          className="mq-press absolute top-1/2 right-1 flex size-7.5 -translate-y-1/2 cursor-pointer items-center justify-center rounded-md text-kumo-subtle hover:bg-kumo-tint hover:text-kumo-strong focus-visible:outline-2 focus-visible:outline-kumo-focus max-sm:size-9 pointer-coarse:size-9"
          onClick={onToggleReveal}
          type="button"
        >
          {revealed ? (
            <EyeSlashIcon aria-hidden="true" className="size-4" />
          ) : (
            <EyeIcon aria-hidden="true" className="size-4" />
          )}
        </button>
      </div>
      {error ? (
        <p className="text-sm text-kumo-danger" id={secretErrorId} role="alert">
          {error}
        </p>
      ) : (
        <p className="text-sm text-kumo-subtle">{helpText}</p>
      )}
    </div>
  );
};

const CreateIncomingWebhookDialog = ({
  finalFocus,
  onCreated,
  onExited,
  onOpenChange,
  open,
  organization,
}: {
  readonly finalFocus: React.RefObject<HTMLButtonElement | null>;
  readonly onCreated: (webhook: IncomingWebhook) => void;
  readonly onExited: () => void;
  readonly onOpenChange: (open: boolean) => void;
  readonly open: boolean;
  readonly organization: Organization;
}) => {
  const create = useCreateIncomingWebhook(organization.id);
  const toasts = useConfirmationToast();
  const formId = useId();
  const nameId = useId();
  const nameErrorId = useId();
  const presetId = useId();
  const presetLabelId = `${presetId}-label`;
  const headerId = useId();
  const headerErrorId = useId();
  const nameRef = useRef<HTMLInputElement>(null);
  const headerRef = useRef<HTMLInputElement>(null);
  const secretRef = useRef<HTMLInputElement>(null);

  const [name, setName] = useState("");

  const [selectedPresetId, setSelectedPresetId] = useState(
    DEFAULT_WEBHOOK_PRESET_ID
  );

  const selectedPreset = findWebhookPreset(selectedPresetId);
  const authMode = selectedPreset?.authMode ?? "standard-webhooks";

  const [authHeader, setAuthHeader] = useState(
    () => selectedPreset?.authHeader ?? ""
  );

  const [secret, setSecret] = useState("");
  const [revealed, setRevealed] = useState(false);

  const [errors, setErrors] = useState<Readonly<CreateWebhookFormErrors>>({});

  const showHeaderField = supportsCustomAuthHeader(authMode);

  const clearCreateError = () => {
    if (create.isError) {
      create.reset();
    }
  };

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();

    if (create.isPending) {
      return;
    }

    const validated = validateCreateWebhookForm({
      authHeader,
      name,
      secret,
      showHeaderField,
    });

    if (!validated.ok) {
      setErrors(validated.errors);

      const focusTarget =
        (validated.errors.name === undefined ? null : nameRef.current) ??
        (validated.errors.authHeader === undefined
          ? null
          : headerRef.current) ??
        secretRef.current;

      focusTarget?.focus();

      return;
    }

    create.mutate(
      {
        authHeader: validated.authHeader,
        authMode,
        captureMode: true,
        enabled: false,
        mapping: selectedPreset?.mapping,
        name: validated.name,
        secret: validated.secret,
      },
      {
        onSuccess: (created) => {
          toasts.add({ title: `Created ${created.name}` });
          onOpenChange(false);
          onCreated(created);
        },
      }
    );
  };

  return (
    <ActionDialog
      actionLabel="Create webhook"
      busy={create.isPending}
      description="Connect any tool that sends HTTP webhooks. Pick a signature standard or provider preset."
      finalFocus={finalFocus}
      formId={formId}
      initialFocus={nameRef}
      onExited={onExited}
      onOpenChange={onOpenChange}
      open={open}
      title="Add incoming webhook"
    >
      <form
        className="flex flex-col gap-4"
        id={formId}
        noValidate
        onSubmit={handleSubmit}
      >
        <div className="flex flex-col gap-1.5">
          <label
            className="text-sm font-medium text-kumo-strong"
            htmlFor={nameId}
            id={`${nameId}-label`}
          >
            Webhook name
          </label>
          <Input
            aria-describedby={errors.name ? nameErrorId : undefined}
            aria-invalid={errors.name ? true : undefined}
            aria-labelledby={`${nameId}-label`}
            autoComplete="off"
            className={`w-full max-sm:h-11 max-sm:text-lg pointer-coarse:h-11 pointer-coarse:text-lg ${errors.name ? "!ring-kumo-danger" : ""}`}
            id={nameId}
            onChange={(event) => {
              setName(event.target.value);
              setErrors((prev) => ({ ...prev, name: undefined }));
              clearCreateError();
            }}
            placeholder="Product & billing events"
            ref={nameRef}
            value={name}
          />
          {errors.name ? (
            <p
              className="text-sm text-kumo-danger"
              id={nameErrorId}
              role="alert"
            >
              {errors.name}
            </p>
          ) : null}
        </div>

        <div className="flex flex-col gap-1.5">
          <label
            className="text-sm font-medium text-kumo-strong"
            htmlFor={presetId}
            id={presetLabelId}
          >
            Source / preset
          </label>
          <SearchablePicker
            aria-labelledby={presetLabelId}
            contentClassName="w-[var(--anchor-width)]"
            emptyMessage="No matching standards or providers"
            id={presetId}
            itemPlural="presets"
            itemSingular="preset"
            label="Source / preset"
            mode="single"
            onSelect={(nextPresetId) => {
              const nextPreset = findWebhookPreset(nextPresetId);
              setSelectedPresetId(nextPresetId);
              setAuthHeader(nextPreset?.authHeader ?? "");
              setErrors((prev) => ({ ...prev, authHeader: undefined }));
              clearCreateError();
            }}
            options={WEBHOOK_PRESET_OPTIONS}
            searchPlaceholder="Search standards or providers..."
            triggerClassName="w-full max-sm:h-11 pointer-coarse:h-11"
            triggerValue={selectedPreset?.label ?? "Standard Webhooks (Svix)"}
            value={selectedPresetId}
          />
        </div>

        {showHeaderField ? (
          <div className="flex flex-col gap-1.5">
            <div className="flex items-baseline justify-between gap-2">
              <label
                className="text-sm font-medium text-kumo-strong"
                htmlFor={headerId}
                id={`${headerId}-label`}
              >
                Header name
              </label>
              <span className="text-xs text-kumo-subtle">Optional</span>
            </div>
            <Input
              aria-describedby={errors.authHeader ? headerErrorId : undefined}
              aria-invalid={errors.authHeader ? true : undefined}
              aria-labelledby={`${headerId}-label`}
              autoComplete="off"
              className={`w-full font-mono max-sm:h-11 max-sm:text-lg pointer-coarse:h-11 pointer-coarse:text-lg ${errors.authHeader ? "!ring-kumo-danger" : ""}`}
              id={headerId}
              onChange={(event) => {
                setAuthHeader(event.target.value);
                setErrors((prev) => ({ ...prev, authHeader: undefined }));
                clearCreateError();
              }}
              placeholder={defaultHeaderPlaceholder(authMode)}
              ref={headerRef}
              spellCheck={false}
              value={authHeader}
            />
            {errors.authHeader ? (
              <p
                className="text-sm text-kumo-danger"
                id={headerErrorId}
                role="alert"
              >
                {errors.authHeader}
              </p>
            ) : (
              <p className="text-sm text-kumo-subtle">
                Leave blank to use {defaultHeaderPlaceholder(authMode)}.
              </p>
            )}
          </div>
        ) : null}

        <CreateWebhookSecretField
          error={errors.secret}
          helpText={
            selectedPreset?.secretHelp ??
            "Stored encrypted and never shown again after you save."
          }
          inputRef={secretRef}
          onChange={(value) => {
            setSecret(value);
            setErrors((prev) => ({ ...prev, secret: undefined }));
            clearCreateError();
          }}
          onToggleReveal={() => setRevealed((prev) => !prev)}
          revealed={revealed}
          value={secret}
        />

        {create.isError ? (
          <Banner
            icon={<WarningCircleIcon />}
            role="alert"
            title={incomingWebhookErrorMessage(
              create.error,
              "Mailquilt couldn’t create that incoming webhook. Check your connection, then try again."
            )}
            variant="error"
          />
        ) : null}
      </form>
    </ActionDialog>
  );
};

const DeleteWebhookDialog = ({
  finalFocus,
  onDeleted,
  onExited,
  onOpenChange,
  open,
  organization,
  webhook,
}: {
  readonly finalFocus: React.RefObject<HTMLElement | null>;
  readonly onDeleted?: () => void;
  readonly onExited: () => void;
  readonly onOpenChange: (open: boolean) => void;
  readonly open: boolean;
  readonly organization: Organization;
  readonly webhook: IncomingWebhook | null;
}) => {
  const remove = useDeleteIncomingWebhook(organization.id);
  const toasts = useConfirmationToast();
  const formId = useId();

  return (
    <ActionDialog
      actionLabel="Delete webhook"
      busy={remove.isPending}
      description={
        webhook
          ? `Delete “${webhook.name}” and its captured samples? Requests sent to its URL will immediately return 404.`
          : ""
      }
      destructive
      finalFocus={finalFocus}
      formId={formId}
      onExited={onExited}
      onOpenChange={onOpenChange}
      open={open}
      title="Delete incoming webhook"
    >
      <form
        className="flex flex-col gap-3"
        id={formId}
        onSubmit={(event) => {
          event.preventDefault();

          if (!webhook || remove.isPending) {
            return;
          }

          remove.mutate(webhook.id, {
            onSuccess: () => {
              onDeleted?.();
              toasts.add({ title: `Deleted ${webhook.name}` });
              onOpenChange(false);
            },
          });
        }}
      >
        {remove.isError ? (
          <Banner
            icon={<WarningCircleIcon />}
            role="alert"
            title={incomingWebhookErrorMessage(
              remove.error,
              "Mailquilt couldn’t delete that incoming webhook. Check your connection, then try again."
            )}
            variant="error"
          />
        ) : null}
      </form>
    </ActionDialog>
  );
};

const WebhookStatusIndicator = ({
  webhook,
}: {
  readonly webhook: IncomingWebhook;
}) => {
  if (webhook.mapping.emailPath === null) {
    return (
      <span className="inline-flex items-center gap-1.5 text-sm text-kumo-subtle">
        <StatusBlock status="pending" />
        Needs mapping
      </span>
    );
  }

  if (webhook.enabled) {
    return (
      <span className="inline-flex items-center gap-1.5 text-sm text-kumo-strong">
        <StatusBlock status="subscribed" />
        Enabled
      </span>
    );
  }

  return (
    <span className="inline-flex items-center gap-1.5 text-sm text-kumo-subtle">
      <StatusBlock status="unsubscribed" />
      Disabled
    </span>
  );
};

const IncomingWebhookRow = ({
  listNamesById,
  onClearToggleError,
  onDelete,
  onEdit,
  onRotate,
  onToggleError,
  organizationId,
  webhook,
}: {
  readonly listNamesById: ReadonlyMap<string, string>;
  readonly onClearToggleError: (webhookId: string) => void;
  readonly onDelete: (
    webhook: IncomingWebhook,
    trigger: HTMLButtonElement | null
  ) => void;
  readonly onEdit: (webhook: IncomingWebhook) => void;
  readonly onRotate: (
    webhook: IncomingWebhook,
    trigger: HTMLButtonElement | null
  ) => void;
  readonly onToggleError: (webhookId: string, message: string) => void;
  readonly organizationId: OrganizationId;
  readonly webhook: IncomingWebhook;
}) => {
  const updateWebhook = useUpdateIncomingWebhook(organizationId);
  const toasts = useConfirmationToast();
  const isToggling = updateWebhook.isPending;
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const needsMapping = webhook.mapping.emailPath === null;
  const detailParams = { webhookId: webhook.id };

  return (
    <div className="grid grid-cols-1 gap-3 px-4 py-3.5 sm:grid-cols-[minmax(0,1fr)_2.75rem_9.5rem] sm:items-center sm:gap-4">
      <div className="flex min-w-0 flex-col gap-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <Link
            className="inline-flex min-h-6 items-center text-sm font-medium break-words text-kumo-strong hover:underline focus-visible:rounded focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-kumo-focus"
            params={detailParams}
            to="/settings/webhooks/$webhookId"
          >
            {webhook.name}
          </Link>
          <SquareChip>
            {WEBHOOK_AUTH_MODE_SHORT_LABELS[webhook.authMode]}
          </SquareChip>
          <WebhookStatusIndicator webhook={webhook} />
        </div>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-sm text-kumo-subtle">
          <span className="break-words">
            {describeWebhookMapping(webhook, listNamesById)}
          </span>
          <span className="whitespace-nowrap">
            {webhook.lastReceivedAt
              ? `Last received ${formatWebhookDateTime(webhook.lastReceivedAt)}`
              : "No requests yet"}
          </span>
        </div>
      </div>

      <div className="flex items-center justify-between sm:contents">
        <div className="flex w-11 shrink-0 items-center sm:justify-center">
          <Switch
            aria-disabled={isToggling || undefined}
            aria-label={`Enable ${webhook.name}`}
            checked={webhook.enabled}
            disabled={needsMapping}
            onCheckedChange={(checked) => {
              if (isToggling) {
                return;
              }

              onClearToggleError(webhook.id);
              updateWebhook.mutate(
                { enabled: checked, webhookId: webhook.id },
                {
                  onError: (error) => {
                    onToggleError(
                      webhook.id,
                      incomingWebhookErrorMessage(
                        error,
                        "Mailquilt couldn’t update that webhook. Try again."
                      )
                    );
                  },
                  onSuccess: (updated) => {
                    toasts.add({
                      title: updated.enabled
                        ? `Enabled ${updated.name}`
                        : `Disabled ${updated.name}`,
                    });
                  },
                }
              );
            }}
            transitioning={isToggling}
          />
        </div>

        <div className="flex items-center justify-end gap-1.5">
          <Button
            className="h-8 max-sm:h-9"
            onClick={() => onEdit(webhook)}
            size="sm"
            type="button"
            variant="secondary"
          >
            {needsMapping ? "Map fields" : "Edit"}
          </Button>

          <DropdownMenu>
            <DropdownMenu.Trigger
              className="mq-press inline-flex size-8.5 cursor-pointer items-center justify-center rounded-lg text-kumo-subtle hover:bg-kumo-tint hover:text-kumo-strong focus-visible:outline-2 focus-visible:outline-kumo-focus data-popup-open:bg-kumo-tint max-sm:size-9.5"
              ref={menuButtonRef}
              render={
                <button
                  aria-label={`More actions for ${webhook.name}`}
                  type="button"
                />
              }
            >
              <DotsThreeIcon
                aria-hidden="true"
                className="size-5"
                weight="bold"
              />
            </DropdownMenu.Trigger>
            <DropdownMenu.Content align="end" className="min-w-48 rounded-xl">
              <DropdownMenu.Item
                icon={LockSimpleIcon}
                onClick={() => onRotate(webhook, menuButtonRef.current)}
              >
                Rotate signing secret
              </DropdownMenu.Item>
              <DropdownMenu.Separator />
              <DropdownMenu.Item
                icon={TrashIcon}
                onClick={() => onDelete(webhook, menuButtonRef.current)}
                variant="danger"
              >
                Delete webhook
              </DropdownMenu.Item>
            </DropdownMenu.Content>
          </DropdownMenu>
        </div>
      </div>
    </div>
  );
};

/** Organization Settings → Incoming webhooks tab (`admin`+ role, session-only). */
export const IncomingWebhooksTab = ({
  organization,
}: {
  readonly organization: Organization;
}) => {
  const canManage = hasRole(organization.role, "admin");
  const navigate = useNavigate();
  const webhooksQuery = useIncomingWebhooks(organization.id, canManage);
  const listsQuery = useLists(organization.id, { enabled: canManage });

  const [selectedWebhook, setSelectedWebhook] =
    useState<IncomingWebhook | null>(null);

  const [deletedSelected, setDeletedSelected] = useState(false);

  const toggleProblemToast = useProblemToast(
    `incoming-webhook-toggle-${organization.id}`,
    organization.id
  );

  const failedToggleWebhookIdRef = useRef<string | null>(null);

  const createDialog = useDialog();
  const rotateDialog = useDialog();
  const deleteDialog = useDialog();

  const createButtonRef = useRef<HTMLButtonElement>(null);
  const actionTriggerRef = useRef<HTMLElement | null>(null);

  const listNamesById = useMemo(
    () => new Map((listsQuery.data ?? []).map((list) => [list.id, list.name])),
    [listsQuery.data]
  );

  const notAllowed =
    !canManage || isApiErrorTag(webhooksQuery.error, "InsufficientRole");

  const webhooks = webhooksQuery.data ?? [];

  let content: React.ReactNode;

  if (notAllowed) {
    content = (
      <TableRegion label="Incoming webhooks">
        <EmptyState
          description="Only organization owners and admins can view or manage incoming webhooks."
          icon="slot"
          title="Incoming webhooks are restricted"
        />
      </TableRegion>
    );
  } else if (loadingFirstTime(webhooksQuery) || loadingFirstTime(listsQuery)) {
    content = (
      <div className="mt-8 flex justify-center py-12">
        <output aria-label="Loading incoming webhooks">
          <PatchLoader />
        </output>
      </div>
    );
  } else if (
    failedWithoutRealData(webhooksQuery) ||
    webhooksQuery.data === undefined
  ) {
    content = (
      <TableRegion label="Incoming webhooks">
        <LoadFailed
          onRetry={() => {
            void webhooksQuery.refetch();
          }}
          retrying={webhooksQuery.isFetching}
          title="Incoming webhooks didn’t load"
        />
      </TableRegion>
    );
  } else if (webhooks.length === 0) {
    content = (
      <TableRegion label="Incoming webhooks">
        <EmptyState
          actions={
            <Button
              onClick={() => createDialog.setOpen(true)}
              ref={createButtonRef}
              type="button"
              variant="primary"
            >
              Add incoming webhook
            </Button>
          }
          description="Connect Typeform, Tally, Cal.com, Calendly, or any app that sends signed JSON to add contacts, subscribe them to lists, and record events."
          title="No incoming webhooks yet"
        />
      </TableRegion>
    );
  } else {
    content = (
      <div className="flex flex-col gap-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="max-w-[54ch] text-sm text-kumo-subtle">
            Receive signed JSON webhooks to add contacts, subscribe them to
            lists, apply tags, or record events.
          </p>
          <Button
            onClick={() => createDialog.setOpen(true)}
            ref={createButtonRef}
            type="button"
            variant="primary"
          >
            Add incoming webhook
          </Button>
        </div>

        <LayerCard className="overflow-hidden">
          <div className="divide-y divide-kumo-hairline">
            {webhooks.map((webhook) => (
              <IncomingWebhookRow
                key={webhook.id}
                listNamesById={listNamesById}
                onClearToggleError={(webhookId) => {
                  if (failedToggleWebhookIdRef.current === webhookId) {
                    failedToggleWebhookIdRef.current = null;
                    toggleProblemToast.clear();
                  }
                }}
                onDelete={(item, trigger) => {
                  actionTriggerRef.current = trigger;
                  setDeletedSelected(false);
                  setSelectedWebhook(item);
                  deleteDialog.setOpen(true);
                }}
                onEdit={(item) => {
                  void navigate({
                    params: { webhookId: item.id },
                    to: "/settings/webhooks/$webhookId",
                  });
                }}
                onRotate={(item, trigger) => {
                  actionTriggerRef.current = trigger;
                  setSelectedWebhook(item);
                  rotateDialog.setOpen(true);
                }}
                onToggleError={(webhookId, message) => {
                  failedToggleWebhookIdRef.current = webhookId;
                  toggleProblemToast.show({ title: message });
                }}
                organizationId={organization.id}
                webhook={webhook}
              />
            ))}
          </div>
        </LayerCard>
      </div>
    );
  }

  return (
    <>
      {content}
      <CreateIncomingWebhookDialog
        finalFocus={createButtonRef}
        key={createDialog.key}
        onCreated={(created) => {
          void navigate({
            params: { webhookId: created.id },
            to: "/settings/webhooks/$webhookId",
          });
        }}
        onExited={createDialog.handleExited}
        onOpenChange={createDialog.handleOpenChange}
        open={createDialog.open}
        organization={organization}
      />
      <RotateSecretDialog
        finalFocus={actionTriggerRef}
        key={rotateDialog.key}
        onExited={() => {
          setSelectedWebhook(null);
          rotateDialog.handleExited();
        }}
        onOpenChange={rotateDialog.handleOpenChange}
        open={rotateDialog.open}
        organization={organization}
        webhook={selectedWebhook}
      />
      <DeleteWebhookDialog
        finalFocus={deletedSelected ? createButtonRef : actionTriggerRef}
        key={deleteDialog.key}
        onDeleted={() => {
          if (
            selectedWebhook !== null &&
            failedToggleWebhookIdRef.current === selectedWebhook.id
          ) {
            failedToggleWebhookIdRef.current = null;
            toggleProblemToast.clear();
          }

          setDeletedSelected(true);
        }}
        onExited={() => {
          setSelectedWebhook(null);
          setDeletedSelected(false);
          deleteDialog.handleExited();
        }}
        onOpenChange={deleteDialog.handleOpenChange}
        open={deleteDialog.open}
        organization={organization}
        webhook={selectedWebhook}
      />
    </>
  );
};
