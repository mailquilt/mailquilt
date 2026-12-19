import {
  Badge,
  Banner,
  Button,
  Input,
  LayerCard,
  Switch,
} from "@cloudflare/kumo";
import type {
  AddressVerificationCatchAllAction,
  AddressVerificationIntegration,
  AddressVerificationInvalidAction,
  AddressVerificationSettings,
  Organization,
} from "@repo/domain";
import { useId, useRef, useState } from "react";

import { isApiErrorTag, matchApiError } from "../api-errors.ts";
import { failedWithoutRealData, loadingFirstTime } from "../api.ts";
import { WarningCircleIcon } from "../icons/icons.tsx";
import { ActionDialog, useDialog } from "../layout/action-dialog.tsx";
import { BusyButton } from "../layout/busy-button.tsx";
import { LoadFailed, PatchLoader } from "../layout/empty-state.tsx";
import { TableRegion } from "../layout/table-region.tsx";
import { useConfirmationToast } from "../layout/toast.tsx";
import {
  useAddressVerificationIntegration,
  useConnectAddressVerification,
  useDisconnectAddressVerification,
  useUpdateAddressVerification,
} from "./address-checks-api.ts";
import { hasOrgRole } from "./roles.ts";

const connectErrorCopy = (error: Error) => {
  if (isApiErrorTag(error, "InvalidIntegrationApiKey")) {
    return {
      description:
        "Check the key in your ZeroBounce dashboard and try again. Nothing was saved.",
      title: "ZeroBounce rejected that API key",
    };
  }

  return {
    description: matchApiError(error, {
      fallback:
        "Mailquilt couldn’t reach ZeroBounce to validate that key. Check your connection, then try again.",
      overrides: {
        AddressVerificationUnavailable:
          "Mailquilt couldn’t reach ZeroBounce right now. Try again in a moment.",
        InsufficientRole:
          "Only an organization admin or owner can configure ZeroBounce.",
        RateLimited:
          "Too many key verification attempts. Wait a moment and try again.",
      },
    }),
    title: "Couldn’t connect ZeroBounce",
  };
};

const updateErrorMessage = (error: Error) =>
  matchApiError(error, {
    fallback:
      "Mailquilt couldn’t save ZeroBounce settings. Check your connection, then try again.",
    overrides: {
      AddressVerificationUnavailable:
        "Mailquilt couldn’t reach ZeroBounce to validate the new key. Try again in a moment.",
      InsufficientRole:
        "Only an organization admin or owner can configure ZeroBounce.",
      IntegrationNotFound:
        "ZeroBounce was disconnected in another session. Reload the page to reconnect.",
      InvalidIntegrationApiKey:
        "ZeroBounce rejected that API key. Check the key in your ZeroBounce dashboard and try again.",
      RateLimited:
        "Too many key verification attempts. Wait a moment and try again.",
    },
  });

const disconnectErrorMessage = (error: Error) =>
  matchApiError(error, {
    fallback:
      "Mailquilt couldn’t disconnect ZeroBounce. Check your connection, then try again.",
    overrides: {
      InsufficientRole:
        "Only an organization admin or owner can disconnect ZeroBounce.",
      IntegrationNotFound: "ZeroBounce is already disconnected.",
    },
  });

interface SegmentedOption<T extends string> {
  readonly label: string;
  readonly tone?: "danger" | "warn";
  readonly value: T;
}

const BinaryPolicyControl = <T extends string>({
  disabled,
  label,
  onChange,
  options,
  value,
}: {
  readonly disabled: boolean;
  readonly label: string;
  readonly onChange: (next: T) => void;
  readonly options: readonly SegmentedOption<T>[];
  readonly value: T;
}) => {
  const groupName = useId();

  return (
    <fieldset
      className="m-0 inline-flex shrink-0 items-center gap-0.5 rounded-lg border border-kumo-hairline bg-kumo-recessed p-0.5"
      disabled={disabled}
    >
      <legend className="sr-only">{label}</legend>
      {options.map((option) => {
        const selected = value === option.value;
        let toneClass = "text-kumo-strong";

        if (option.tone === "danger") {
          toneClass = "text-(--mq-danger-button)";
        } else if (option.tone === "warn") {
          toneClass = "text-(--mq-warn)";
        }

        return (
          <label
            className={
              selected
                ? `inline-flex min-h-8 cursor-pointer items-center justify-center rounded-md bg-kumo-base px-3 text-sm font-medium shadow-xs focus-within:outline-2 focus-within:outline-offset-1 focus-within:outline-kumo-focus max-sm:min-h-9 ${toneClass}`
                : "inline-flex min-h-8 cursor-pointer items-center justify-center rounded-md bg-transparent px-3 text-sm font-medium text-kumo-subtle focus-within:outline-2 focus-within:outline-offset-1 focus-within:outline-kumo-focus hover:text-kumo-strong max-sm:min-h-9"
            }
            key={option.value}
          >
            <input
              checked={selected}
              className="sr-only"
              disabled={disabled}
              name={groupName}
              onChange={() => {
                if (!selected) {
                  onChange(option.value);
                }
              }}
              type="radio"
              value={option.value}
            />
            {option.label}
          </label>
        );
      })}
    </fieldset>
  );
};

const INVALID_ACTION_OPTIONS: readonly SegmentedOption<AddressVerificationInvalidAction>[] =
  [
    { label: "Block", tone: "danger", value: "block" },
    { label: "Flag", tone: "warn", value: "flag" },
  ];

const CATCH_ALL_ACTION_OPTIONS: readonly SegmentedOption<AddressVerificationCatchAllAction>[] =
  [
    { label: "Flag", tone: "warn", value: "flag" },
    { label: "Allow", value: "allow" },
  ];

const RotateApiKeyDialog = ({
  finalFocus,
  onExited,
  onOpenChange,
  open,
  organization,
}: {
  readonly finalFocus: React.RefObject<HTMLElement | null>;
  readonly onExited?: () => void;
  readonly onOpenChange: (open: boolean) => void;
  readonly open: boolean;
  readonly organization: Organization;
}) => {
  const update = useUpdateAddressVerification(organization.id);
  const toasts = useConfirmationToast();
  const formId = useId();
  const inputId = useId();
  const errorId = `${inputId}-error`;
  const inputRef = useRef<HTMLInputElement>(null);
  const [apiKey, setApiKey] = useState("");
  const [clientError, setClientError] = useState<string | undefined>();

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();

    if (update.isPending) {
      return;
    }

    const trimmed = apiKey.trim();

    if (trimmed.length === 0) {
      setClientError("Enter a ZeroBounce API key.");
      inputRef.current?.focus();

      return;
    }

    setClientError(undefined);
    update.mutate(
      { apiKey: trimmed },
      {
        onSuccess: () => {
          onOpenChange(false);
          toasts.add({ title: "Updated ZeroBounce API key" });
        },
      }
    );
  };

  return (
    <ActionDialog
      actionLabel={update.isPending ? "Saving…" : "Save new key"}
      busy={update.isPending}
      description="Enter a new ZeroBounce API key. It replaces the saved key immediately after validation and is never shown again."
      finalFocus={finalFocus}
      formId={formId}
      initialFocus={inputRef}
      onExited={onExited}
      onOpenChange={onOpenChange}
      open={open}
      title="Rotate ZeroBounce API key"
    >
      <form
        className="flex flex-col gap-3"
        id={formId}
        noValidate
        onSubmit={handleSubmit}
      >
        {update.isError ? (
          <Banner
            icon={<WarningCircleIcon />}
            role="alert"
            title={updateErrorMessage(update.error)}
            variant="error"
          />
        ) : null}
        <div className="flex flex-col gap-1.5">
          <label
            className="text-sm font-medium text-kumo-strong"
            htmlFor={inputId}
            id={`${inputId}-label`}
          >
            New ZeroBounce API key
          </label>
          <Input
            aria-describedby={clientError === undefined ? undefined : errorId}
            aria-invalid={clientError === undefined ? undefined : true}
            aria-labelledby={`${inputId}-label`}
            autoComplete="off"
            className="w-full max-sm:text-lg pointer-coarse:text-lg"
            id={inputId}
            onChange={(event) => {
              setApiKey(event.target.value);

              if (clientError !== undefined) {
                setClientError(undefined);
              }

              if (update.isError) {
                update.reset();
              }
            }}
            placeholder="Paste new ZeroBounce API key"
            ref={inputRef}
            type="password"
            value={apiKey}
          />
          {clientError === undefined ? null : (
            <p
              className="text-sm text-(--mq-danger-button)"
              id={errorId}
              role="alert"
            >
              {clientError}
            </p>
          )}
        </div>
      </form>
    </ActionDialog>
  );
};

const DisconnectZeroBounceDialog = ({
  finalFocus,
  onExited,
  onOpenChange,
  open,
  organization,
}: {
  readonly finalFocus: React.RefObject<HTMLElement | null>;
  readonly onExited?: () => void;
  readonly onOpenChange: (open: boolean) => void;
  readonly open: boolean;
  readonly organization: Organization;
}) => {
  const disconnect = useDisconnectAddressVerification(organization.id);
  const toasts = useConfirmationToast();
  const formId = useId();

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();

    if (disconnect.isPending) {
      return;
    }

    disconnect.mutate(undefined, {
      onSuccess: () => {
        onOpenChange(false);
        toasts.add({ title: "Disconnected ZeroBounce" });
      },
    });
  };

  return (
    <ActionDialog
      actionLabel={disconnect.isPending ? "Disconnecting…" : "Disconnect"}
      busy={disconnect.isPending}
      description="Mailquilt will delete your sealed ZeroBounce API key and stop sending new addresses to ZeroBounce. Existing verification flags and 90-day timestamps on Contacts stay intact."
      destructive
      finalFocus={finalFocus}
      formId={formId}
      onExited={onExited}
      onOpenChange={onOpenChange}
      open={open}
      title="Disconnect ZeroBounce?"
    >
      <form id={formId} noValidate onSubmit={handleSubmit}>
        {disconnect.isError ? (
          <Banner
            icon={<WarningCircleIcon />}
            role="alert"
            title={disconnectErrorMessage(disconnect.error)}
            variant="error"
          />
        ) : null}
      </form>
    </ActionDialog>
  );
};

const DisconnectedZeroBounceBody = ({
  canManage,
  organization,
}: {
  readonly canManage: boolean;
  readonly organization: Organization;
}) => {
  const connect = useConnectAddressVerification(organization.id);
  const toasts = useConfirmationToast();
  const inputId = useId();
  const helperId = `${inputId}-helper`;
  const errorId = `${inputId}-error`;
  const inputRef = useRef<HTMLInputElement>(null);
  const [apiKey, setApiKey] = useState("");
  const [clientError, setClientError] = useState<string | undefined>();

  const handleConnect = (event: React.FormEvent) => {
    event.preventDefault();

    if (connect.isPending) {
      return;
    }

    const trimmed = apiKey.trim();

    if (trimmed.length === 0) {
      setClientError("Enter your ZeroBounce API key.");
      inputRef.current?.focus();

      return;
    }

    setClientError(undefined);
    connect.mutate(
      { apiKey: trimmed, vendor: "zerobounce" },
      {
        onSuccess: () => {
          setApiKey("");
          toasts.add({ title: "Connected ZeroBounce integration" });
        },
      }
    );
  };

  const apiError = connect.isError ? connectErrorCopy(connect.error) : null;

  return (
    <LayerCard.Primary className="gap-0 overflow-hidden p-0">
      <div className="flex flex-col gap-3 px-4 py-4">
        {apiError === null ? null : (
          <Banner
            description={apiError.description}
            icon={<WarningCircleIcon />}
            role="alert"
            title={apiError.title}
            variant="error"
          />
        )}
        <Banner
          description="Bring your own ZeroBounce API key and pay ZeroBounce directly. When enabled, Mailquilt sends email addresses to api.zerobounce.net under your own ZeroBounce agreement. Mailquilt never resells verification credits."
          title="Direct customer-owned subprocessor"
          variant="default"
        />
        {canManage ? (
          <form
            className="flex flex-col gap-1.5"
            noValidate
            onSubmit={handleConnect}
          >
            <label
              className="text-sm font-medium text-kumo-strong"
              htmlFor={inputId}
              id={`${inputId}-label`}
            >
              ZeroBounce API key
            </label>
            <div className="flex flex-wrap items-center gap-2">
              <Input
                aria-describedby={
                  clientError === undefined
                    ? helperId
                    : `${errorId} ${helperId}`
                }
                aria-invalid={clientError === undefined ? undefined : true}
                aria-labelledby={`${inputId}-label`}
                autoComplete="off"
                className="max-w-[26rem] min-w-52 flex-1 max-sm:text-lg pointer-coarse:text-lg"
                id={inputId}
                onChange={(event) => {
                  setApiKey(event.target.value);

                  if (clientError !== undefined) {
                    setClientError(undefined);
                  }

                  if (connect.isError) {
                    connect.reset();
                  }
                }}
                placeholder="Paste your ZeroBounce API key"
                ref={inputRef}
                type="password"
                value={apiKey}
              />
              <BusyButton
                busy={connect.isPending}
                busyLabel="Connecting…"
                className="shrink-0"
                type="submit"
                variant="primary"
              >
                Connect ZeroBounce
              </BusyButton>
            </div>
            {clientError === undefined ? null : (
              <p
                className="text-sm text-(--mq-danger-button)"
                id={errorId}
                role="alert"
              >
                {clientError}
              </p>
            )}
            <p className="text-sm text-kumo-subtle" id={helperId}>
              Encrypted at rest and write-only. Never shown again or logged.
            </p>
          </form>
        ) : (
          <p className="text-sm text-kumo-subtle">
            Only an organization admin or owner can connect ZeroBounce.
          </p>
        )}
      </div>
      <div className="border-t border-kumo-hairline bg-kumo-canvas px-4 py-3 text-sm text-kumo-subtle">
        90-day result reuse is built in to avoid paying twice for the same
        address.
      </div>
    </LayerCard.Primary>
  );
};

const ZeroBounceSwitchRow = ({
  canManage,
  checked,
  description,
  disabled,
  label,
  onCheckedChange,
  readOnlyValue,
}: {
  readonly canManage: boolean;
  readonly checked: boolean;
  readonly description: string;
  readonly disabled: boolean;
  readonly label: string;
  readonly onCheckedChange: (checked: boolean) => void;
  readonly readOnlyValue: boolean;
}) => {
  const switchId = useId();
  const labelId = `${switchId}-label`;
  const descId = `${switchId}-desc`;

  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 px-4 py-3.5">
      <div className="min-w-48 flex-1">
        <label
          className="text-sm font-semibold text-kumo-strong"
          htmlFor={switchId}
          id={labelId}
        >
          {label}
        </label>
        <p className="mt-0.5 text-sm text-kumo-subtle" id={descId}>
          {description}
        </p>
      </div>
      {canManage ? (
        <Switch
          aria-describedby={descId}
          aria-labelledby={labelId}
          checked={checked}
          disabled={disabled}
          id={switchId}
          onCheckedChange={onCheckedChange}
        />
      ) : (
        <Badge variant="outline">{readOnlyValue ? "On" : "Off"}</Badge>
      )}
    </div>
  );
};

const connectedFooterMessage = ({
  canManage,
  draftEnabled,
  isDirty,
}: {
  readonly canManage: boolean;
  readonly draftEnabled: boolean;
  readonly isDirty: boolean;
}) => {
  if (!canManage) {
    return "Only an organization admin or owner can configure ZeroBounce.";
  }

  if (!draftEnabled) {
    return isDirty
      ? "Paused: save changes to stop sending addresses to ZeroBounce."
      : "Paused: no addresses are sent to ZeroBounce while paused.";
  }

  if (isDirty) {
    return "You have unsaved ZeroBounce settings.";
  }

  return "90-day result cache active across imports and signups.";
};

const ConnectedZeroBounceBody = ({
  canManage,
  draftEnabled,
  draftSettings,
  integration,
  isDirty,
  onSave,
  onSettingsChange,
  organization,
  saving,
  updateError,
}: {
  readonly canManage: boolean;
  readonly draftEnabled: boolean;
  readonly draftSettings: AddressVerificationSettings;
  readonly integration: AddressVerificationIntegration;
  readonly isDirty: boolean;
  readonly onSave: () => void;
  readonly onSettingsChange: (
    patch: Partial<AddressVerificationSettings>
  ) => void;
  readonly organization: Organization;
  readonly saving: boolean;
  readonly updateError: Error | null;
}) => {
  const rotateDialog = useDialog();
  const disconnectDialog = useDialog();
  const rotateButtonRef = useRef<HTMLButtonElement>(null);
  const disconnectButtonRef = useRef<HTMLButtonElement>(null);

  const subControlsDisabled = !draftEnabled || saving;

  const footerMessage = connectedFooterMessage({
    canManage,
    draftEnabled,
    isDirty,
  });

  return (
    <>
      <LayerCard.Primary className="gap-0 overflow-hidden p-0">
        {updateError === null ? null : (
          <div className="border-b border-kumo-hairline px-4 py-3">
            <Banner
              icon={<WarningCircleIcon />}
              role="alert"
              title={updateErrorMessage(updateError)}
              variant="error"
            />
          </div>
        )}
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 border-b border-kumo-hairline bg-kumo-canvas px-4 py-3.5">
          <div className="min-w-48 flex-1">
            <p className="text-sm font-semibold text-kumo-strong">
              Subprocessor disclosure
            </p>
            <p className="mt-0.5 text-sm text-kumo-subtle">
              Email addresses are sent directly to ZeroBounce
              (api.zerobounce.net) under your own ZeroBounce account. Stored API
              key is sealed and write-only.
            </p>
          </div>
          {canManage ? (
            <div className="flex flex-wrap items-center gap-2">
              <Button
                onClick={() => rotateDialog.setOpen(true)}
                ref={rotateButtonRef}
                size="sm"
                type="button"
                variant="secondary"
              >
                Rotate API key
              </Button>
              <Button
                className="text-(--mq-danger-button)"
                onClick={() => disconnectDialog.setOpen(true)}
                ref={disconnectButtonRef}
                size="sm"
                type="button"
                variant="ghost"
              >
                Disconnect
              </Button>
            </div>
          ) : null}
        </div>

        <div
          className={
            draftEnabled
              ? "divide-y divide-kumo-hairline"
              : "divide-y divide-kumo-hairline opacity-55"
          }
          data-paused={draftEnabled ? undefined : ""}
        >
          <ZeroBounceSwitchRow
            canManage={canManage}
            checked={draftSettings.runOnImports}
            description="Shows an exact billable address estimate before every import starts."
            disabled={subControlsDisabled}
            label="Verify during Contact imports"
            onCheckedChange={(checked) =>
              onSettingsChange({ runOnImports: checked })
            }
            readOnlyValue={integration.settings.runOnImports}
          />
          <ZeroBounceSwitchRow
            canManage={canManage}
            checked={draftSettings.runOnSignups}
            description="Runs in the background after accepting signup so slow or failed ZeroBounce responses never break your signup form."
            disabled={subControlsDisabled}
            label="Verify public signup forms asynchronously"
            onCheckedChange={(checked) =>
              onSettingsChange({ runOnSignups: checked })
            }
            readOnlyValue={integration.settings.runOnSignups}
          />
          <ZeroBounceSwitchRow
            canManage={canManage}
            checked={draftSettings.onlyUnmailed}
            description="Saves credits by verifying only unmailed addresses. 90-day cache reuse is always active."
            disabled={subControlsDisabled}
            label="Skip previously mailed contacts"
            onCheckedChange={(checked) =>
              onSettingsChange({ onlyUnmailed: checked })
            }
            readOnlyValue={integration.settings.onlyUnmailed}
          />

          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 px-4 py-3.5">
            <div className="min-w-48 flex-1">
              <p className="text-sm font-semibold text-kumo-strong">
                Invalid addresses
              </p>
              <p className="mt-0.5 text-sm text-kumo-subtle">
                Block skips invalid rows on import; Flag imports them with
                vendor-invalid.
              </p>
            </div>
            {canManage ? (
              <BinaryPolicyControl
                disabled={subControlsDisabled}
                label="Invalid addresses"
                onChange={(next) => onSettingsChange({ actionOnInvalid: next })}
                options={INVALID_ACTION_OPTIONS}
                value={draftSettings.actionOnInvalid}
              />
            ) : (
              <Badge variant="outline">
                {integration.settings.actionOnInvalid === "block"
                  ? "Block"
                  : "Flag"}
              </Badge>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 px-4 py-3.5">
            <div className="min-w-48 flex-1">
              <p className="text-sm font-semibold text-kumo-strong">
                Catch-all addresses
              </p>
              <p className="mt-0.5 text-sm text-kumo-subtle">
                Flag attaches vendor-catch-all so Segments can filter them
                before sending.
              </p>
            </div>
            {canManage ? (
              <BinaryPolicyControl
                disabled={subControlsDisabled}
                label="Catch-all addresses"
                onChange={(next) =>
                  onSettingsChange({ actionOnCatchAll: next })
                }
                options={CATCH_ALL_ACTION_OPTIONS}
                value={draftSettings.actionOnCatchAll}
              />
            ) : (
              <Badge variant="outline">
                {integration.settings.actionOnCatchAll === "flag"
                  ? "Flag"
                  : "Allow"}
              </Badge>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-kumo-hairline bg-kumo-canvas px-4 py-3">
          <span className="text-sm text-kumo-subtle">{footerMessage}</span>
          {canManage ? (
            <BusyButton
              busy={saving}
              busyLabel="Saving…"
              disabled={!isDirty}
              onClick={onSave}
              size="sm"
              type="button"
              variant="primary"
            >
              Save changes
            </BusyButton>
          ) : null}
        </div>
      </LayerCard.Primary>

      {canManage ? (
        <>
          <RotateApiKeyDialog
            finalFocus={rotateButtonRef}
            key={rotateDialog.key}
            onExited={rotateDialog.handleExited}
            onOpenChange={rotateDialog.handleOpenChange}
            open={rotateDialog.open}
            organization={organization}
          />
          <DisconnectZeroBounceDialog
            finalFocus={disconnectButtonRef}
            key={disconnectDialog.key}
            onExited={disconnectDialog.handleExited}
            onOpenChange={disconnectDialog.handleOpenChange}
            open={disconnectDialog.open}
            organization={organization}
          />
        </>
      ) : null}
    </>
  );
};

const resolveDraftSettings = (
  saved: AddressVerificationSettings,
  draft: Partial<AddressVerificationSettings>
) =>
  ({
    actionOnCatchAll: draft.actionOnCatchAll ?? saved.actionOnCatchAll,
    actionOnInvalid: draft.actionOnInvalid ?? saved.actionOnInvalid,
    onlyUnmailed: draft.onlyUnmailed ?? saved.onlyUnmailed,
    runOnImports: draft.runOnImports ?? saved.runOnImports,
    runOnSignups: draft.runOnSignups ?? saved.runOnSignups,
  }) satisfies AddressVerificationSettings;

const hasIntegrationChanges = (
  saved: AddressVerificationIntegration,
  currentEnabled: boolean,
  currentSettings: AddressVerificationSettings
) =>
  currentEnabled !== saved.enabled ||
  currentSettings.runOnImports !== saved.settings.runOnImports ||
  currentSettings.runOnSignups !== saved.settings.runOnSignups ||
  currentSettings.onlyUnmailed !== saved.settings.onlyUnmailed ||
  currentSettings.actionOnInvalid !== saved.settings.actionOnInvalid ||
  currentSettings.actionOnCatchAll !== saved.settings.actionOnCatchAll;

const ZeroBounceHeaderControl = ({
  canManage,
  currentEnabled,
  integration,
  masterSwitchId,
  onToggleEnabled,
  saving,
}: {
  readonly canManage: boolean;
  readonly currentEnabled: boolean;
  readonly integration: AddressVerificationIntegration | null;
  readonly masterSwitchId: string;
  readonly onToggleEnabled: (checked: boolean) => void;
  readonly saving: boolean;
}) => {
  if (integration === null) {
    return (
      <span className="text-sm font-normal text-kumo-subtle">
        Optional BYO integration
      </span>
    );
  }

  if (!canManage) {
    return (
      <span className="text-sm font-normal text-kumo-subtle">
        {integration.enabled ? "Enabled" : "Paused"}
      </span>
    );
  }

  return (
    <div className="flex items-center gap-2">
      <label
        className="text-sm font-normal text-kumo-subtle"
        htmlFor={masterSwitchId}
      >
        {currentEnabled ? "Enabled" : "Paused"}
      </label>
      <Switch
        aria-label="Enable ZeroBounce"
        checked={currentEnabled}
        disabled={saving}
        id={masterSwitchId}
        onCheckedChange={onToggleEnabled}
      />
    </div>
  );
};

/**
 * Third-party address verification (ZeroBounce) settings card rendered below
 * Built-in address checks on Organization Settings → Address checks (#509).
 */
export const ZeroBounceIntegrationCard = ({
  organization,
}: {
  readonly organization: Organization;
}) => {
  const canManage = hasOrgRole(organization.role, "admin");
  const integrationQuery = useAddressVerificationIntegration(organization.id);
  const update = useUpdateAddressVerification(organization.id);
  const toasts = useConfirmationToast();
  const masterSwitchId = useId();

  const [draftEnabled, setDraftEnabled] = useState<boolean | undefined>();

  const [draftSettings, setDraftSettings] = useState<
    Partial<AddressVerificationSettings>
  >({});

  if (loadingFirstTime(integrationQuery)) {
    return (
      <div className="flex justify-center py-8">
        <output aria-label="Loading ZeroBounce integration">
          <PatchLoader />
        </output>
      </div>
    );
  }

  if (
    failedWithoutRealData(integrationQuery) ||
    integrationQuery.data === undefined
  ) {
    return (
      <TableRegion label="Third-party address verification — ZeroBounce">
        <LoadFailed
          onRetry={() => {
            void integrationQuery.refetch();
          }}
          retrying={integrationQuery.isFetching}
          title="ZeroBounce integration didn’t load"
        />
      </TableRegion>
    );
  }

  const integration = integrationQuery.data;

  const currentEnabled =
    integration === null ? false : (draftEnabled ?? integration.enabled);

  const currentSettings =
    integration === null
      ? null
      : resolveDraftSettings(integration.settings, draftSettings);

  const isDirty =
    integration !== null &&
    currentSettings !== null &&
    hasIntegrationChanges(integration, currentEnabled, currentSettings);

  const handleSave = () => {
    if (!isDirty || update.isPending || currentSettings === null) {
      return;
    }

    update.mutate(
      { enabled: currentEnabled, settings: currentSettings },
      {
        onSuccess: () => {
          setDraftEnabled(undefined);
          setDraftSettings({});
          toasts.add({ title: "Saved ZeroBounce settings" });
        },
      }
    );
  };

  const statusDotClass = currentEnabled ? "bg-(--mq-ok)" : "bg-(--mq-warn)";

  return (
    <LayerCard>
      <LayerCard.Secondary className="flex-wrap justify-between gap-2">
        <span className="inline-flex items-center gap-2 text-sm font-semibold text-kumo-strong">
          {integration === null ? null : (
            <span
              aria-hidden="true"
              className={`inline-block size-2 shrink-0 rounded-xs ${statusDotClass}`}
            />
          )}
          <span>Third-party address verification — ZeroBounce</span>
        </span>
        <ZeroBounceHeaderControl
          canManage={canManage}
          currentEnabled={currentEnabled}
          integration={integration}
          masterSwitchId={masterSwitchId}
          onToggleEnabled={(checked) => {
            if (update.isError) {
              update.reset();
            }

            setDraftEnabled(checked);
          }}
          saving={update.isPending}
        />
      </LayerCard.Secondary>

      {integration === null || currentSettings === null ? (
        <DisconnectedZeroBounceBody
          canManage={canManage}
          organization={organization}
        />
      ) : (
        <ConnectedZeroBounceBody
          canManage={canManage}
          draftEnabled={currentEnabled}
          draftSettings={currentSettings}
          integration={integration}
          isDirty={isDirty}
          onSave={handleSave}
          onSettingsChange={(patch) => {
            if (update.isError) {
              update.reset();
            }

            setDraftSettings((previous) => ({ ...previous, ...patch }));
          }}
          organization={organization}
          saving={update.isPending}
          updateError={update.isError ? update.error : null}
        />
      )}
    </LayerCard>
  );
};
