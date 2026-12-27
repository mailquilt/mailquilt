import {
  Banner,
  Button,
  DropdownMenu,
  Input,
  LayerCard,
  Switch,
} from "@cloudflare/kumo";
import {
  INCOMING_WEBHOOK_AUTH_MODES,
  IncomingWebhookAuthModeSchema,
  MAX_INCOMING_WEBHOOK_SECRET_LENGTH,
  hasRole,
} from "@repo/domain";
import type {
  IncomingWebhook,
  IncomingWebhookAuthMode,
  Organization,
  OrganizationId,
} from "@repo/domain";
import { Link, useNavigate } from "@tanstack/react-router";
import { Predicate, Schema } from "effect";
import { useId, useMemo, useRef, useState } from "react";

import { isApiErrorTag } from "../api-errors.ts";
import { failedWithoutRealData, loadingFirstTime } from "../api.ts";
import { useLists } from "../audience/audience-api.ts";
import { LabeledSelect } from "../audience/labeled-select.tsx";
import { StatusBlock } from "../audience/subscription-status.tsx";
import { SquareChip } from "../brand/quilt-block.tsx";
import {
  DotsThreeIcon,
  EyeIcon,
  EyeSlashIcon,
  LockSimpleIcon,
  PencilSimpleIcon,
  TrashIcon,
  WarningCircleIcon,
} from "../icons/icons.tsx";
import { ActionDialog, useDialog } from "../layout/action-dialog.tsx";
import { EmptyState, LoadFailed, PatchLoader } from "../layout/empty-state.tsx";
import { TableRegion } from "../layout/table-region.tsx";
import { useConfirmationToast } from "../layout/toast.tsx";
import {
  useCreateIncomingWebhook,
  useDeleteIncomingWebhook,
  useIncomingWebhooks,
  useRotateIncomingWebhookSecret,
  useUpdateIncomingWebhook,
} from "./incoming-webhooks-api.ts";
import {
  defaultHeaderPlaceholder,
  describeWebhookMapping,
  formatWebhookDateTime,
  incomingWebhookErrorMessage,
  supportsCustomAuthHeader,
  validateIncomingWebhookAuthHeader,
  validateIncomingWebhookName,
  WEBHOOK_AUTH_MODE_SELECT_ITEMS,
  WEBHOOK_AUTH_MODE_SHORT_LABELS,
} from "./incoming-webhooks-shared.ts";

const decodeAuthMode = Schema.decodeUnknownSync(IncomingWebhookAuthModeSchema);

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
  const headerId = useId();
  const headerErrorId = useId();
  const secretId = useId();
  const secretErrorId = useId();
  const nameRef = useRef<HTMLInputElement>(null);
  const headerRef = useRef<HTMLInputElement>(null);
  const secretRef = useRef<HTMLInputElement>(null);

  const [name, setName] = useState("");

  const [authMode, setAuthMode] =
    useState<IncomingWebhookAuthMode>("hmac-typeform");

  const [authHeader, setAuthHeader] = useState("");
  const [secret, setSecret] = useState("");
  const [revealed, setRevealed] = useState(false);

  const [errors, setErrors] = useState<Readonly<CreateWebhookFormErrors>>({});

  const showHeaderField = supportsCustomAuthHeader(authMode);

  return (
    <ActionDialog
      actionLabel="Add webhook"
      busy={create.isPending}
      description="Choose a verification preset and paste your provider’s signing secret. You’ll map its JSON fields next."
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
        onSubmit={(event) => {
          event.preventDefault();

          if (create.isPending) {
            return;
          }

          const nextErrors: CreateWebhookFormErrors = {};

          const nameResult = validateIncomingWebhookName(name);

          if (!nameResult.ok) {
            nextErrors.name = nameResult.error;
          }

          let parsedHeader: string | null = null;

          if (showHeaderField && authHeader.trim().length > 0) {
            const checkedHeader = validateIncomingWebhookAuthHeader(authHeader);

            if (checkedHeader.ok) {
              parsedHeader = checkedHeader.value;
            } else {
              nextErrors.authHeader = checkedHeader.error;
            }
          }

          const secretErr = validateSecretInput(secret);

          if (secretErr !== undefined) {
            nextErrors.secret = secretErr;
          }

          if (
            nextErrors.name !== undefined ||
            nextErrors.authHeader !== undefined ||
            nextErrors.secret !== undefined
          ) {
            setErrors(nextErrors);

            if (nextErrors.name !== undefined) {
              nameRef.current?.focus();
            } else if (nextErrors.authHeader === undefined) {
              secretRef.current?.focus();
            } else {
              headerRef.current?.focus();
            }

            return;
          }

          if (!nameResult.ok) {
            return;
          }

          create.mutate(
            {
              authHeader: parsedHeader,
              authMode,
              name: nameResult.value,
              secret: secret.trim(),
            },
            {
              onSuccess: (created) => {
                toasts.add({ title: `Created ${created.name}` });
                onOpenChange(false);
                onCreated(created);
              },
            }
          );
        }}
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

              if (errors.name !== undefined) {
                setErrors((prev) => ({ ...prev, name: undefined }));
              }

              if (create.isError) {
                create.reset();
              }
            }}
            placeholder="Typeform waitlist signup"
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
          <LabeledSelect
            className="w-full"
            items={WEBHOOK_AUTH_MODE_SELECT_ITEMS}
            label="Signature verification"
            onValueChange={(value) => {
              if (Predicate.isString(value)) {
                const nextMode = decodeAuthMode(value);
                setAuthMode(nextMode);

                if (
                  !supportsCustomAuthHeader(nextMode) &&
                  errors.authHeader !== undefined
                ) {
                  setErrors((prev) => ({ ...prev, authHeader: undefined }));
                }

                if (create.isError) {
                  create.reset();
                }
              }
            }}
            value={authMode}
          >
            {INCOMING_WEBHOOK_AUTH_MODES.map((mode) => (
              <LabeledSelect.Option key={mode} value={mode}>
                {WEBHOOK_AUTH_MODE_SELECT_ITEMS[mode]}
              </LabeledSelect.Option>
            ))}
          </LabeledSelect>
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

                if (errors.authHeader !== undefined) {
                  setErrors((prev) => ({ ...prev, authHeader: undefined }));
                }

                if (create.isError) {
                  create.reset();
                }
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

        <div className="flex flex-col gap-1.5">
          <label
            className="text-sm font-medium text-kumo-strong"
            htmlFor={secretId}
            id={`${secretId}-label`}
          >
            Signing secret
          </label>
          <div className="flex items-stretch gap-2">
            <Input
              aria-describedby={errors.secret ? secretErrorId : undefined}
              aria-invalid={errors.secret ? true : undefined}
              aria-labelledby={`${secretId}-label`}
              autoComplete="off"
              className={`min-w-0 flex-1 font-mono max-sm:h-11 max-sm:text-lg pointer-coarse:h-11 pointer-coarse:text-lg ${errors.secret ? "!ring-kumo-danger" : ""}`}
              id={secretId}
              onChange={(event) => {
                setSecret(event.target.value);

                if (errors.secret !== undefined) {
                  setErrors((prev) => ({ ...prev, secret: undefined }));
                }

                if (create.isError) {
                  create.reset();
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
          {errors.secret ? (
            <p
              className="text-sm text-kumo-danger"
              id={secretErrorId}
              role="alert"
            >
              {errors.secret}
            </p>
          ) : (
            <p className="text-sm text-kumo-subtle">
              Stored encrypted and never shown again after you save.
            </p>
          )}
        </div>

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
            className="text-sm font-medium break-words text-kumo-strong hover:underline focus-visible:rounded focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-kumo-focus"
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
              className="mq-press inline-flex size-8 cursor-pointer items-center justify-center rounded-lg text-kumo-subtle hover:bg-kumo-tint hover:text-kumo-strong focus-visible:outline-2 focus-visible:outline-kumo-focus data-popup-open:bg-kumo-tint max-sm:size-9"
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
                icon={PencilSimpleIcon}
                onClick={() => onEdit(webhook)}
              >
                Edit and map fields
              </DropdownMenu.Item>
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

  const [toggleErrors, setToggleErrors] = useState(
    () => new Map<string, string>()
  );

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

        {[...toggleErrors.entries()].map(([webhookId, message]) => (
          <Banner
            icon={<WarningCircleIcon />}
            key={webhookId}
            role="alert"
            title={message}
            variant="error"
          />
        ))}

        <LayerCard className="overflow-hidden">
          <div className="divide-y divide-kumo-hairline">
            {webhooks.map((webhook) => (
              <IncomingWebhookRow
                key={webhook.id}
                listNamesById={listNamesById}
                onClearToggleError={(webhookId) => {
                  setToggleErrors((current) => {
                    if (!current.has(webhookId)) {
                      return current;
                    }

                    const next = new Map(current);
                    next.delete(webhookId);

                    return next;
                  });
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
                  setToggleErrors((current) => {
                    const next = new Map(current);
                    next.set(webhookId, message);

                    return next;
                  });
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
          if (selectedWebhook !== null) {
            const deletedId = selectedWebhook.id;

            setToggleErrors((current) => {
              if (!current.has(deletedId)) {
                return current;
              }

              const next = new Map(current);
              next.delete(deletedId);

              return next;
            });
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
