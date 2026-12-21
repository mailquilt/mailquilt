import {
  Badge,
  Banner,
  Button,
  Input,
  LayerCard,
  Radio,
  Switch,
} from "@cloudflare/kumo";
import {
  AddressVerificationVendorSchema,
  MAX_CREDENTIAL_LENGTH,
} from "@repo/domain";
import type {
  AddressVerificationCatchAllAction,
  AddressVerificationIntegration,
  AddressVerificationInvalidAction,
  AddressVerificationSettings,
  AddressVerificationVendor,
  Organization,
} from "@repo/domain";
import { Schema } from "effect";
import { useEffect, useId, useRef, useState } from "react";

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
import {
  ADDRESS_VERIFICATION_VENDOR_ORDER,
  addressVerificationVendorInfo,
} from "./address-verification-vendors.ts";
import type { AddressVerificationVendorInfo } from "./address-verification-vendors.ts";
import { hasOrgRole } from "./roles.ts";

const connectErrorCopy = (
  error: Error,
  vendor: AddressVerificationVendorInfo
) => {
  if (isApiErrorTag(error, "InvalidIntegrationApiKey")) {
    return {
      description: `Check the key in your ${vendor.name} dashboard and try again. Nothing was saved.`,
      title: `${vendor.name} rejected that API key`,
    };
  }

  return {
    description: matchApiError(error, {
      fallback: `Mailquilt couldn’t reach ${vendor.name} to validate that key. Check your connection, then try again.`,
      overrides: {
        AddressVerificationUnavailable: `Mailquilt couldn’t reach ${vendor.name} right now. Try again in a moment.`,
        InsufficientRole: `Only an organization admin or owner can configure ${vendor.name}.`,
        RateLimited:
          "Too many key verification attempts. Wait a moment and try again.",
      },
    }),
    title: `Couldn’t connect ${vendor.name}`,
  };
};

const updateErrorMessage = (
  error: Error,
  vendor: AddressVerificationVendorInfo
) =>
  matchApiError(error, {
    fallback: `Mailquilt couldn’t save ${vendor.name} settings. Check your connection, then try again.`,
    overrides: {
      AddressVerificationUnavailable: `Mailquilt couldn’t reach ${vendor.name} to validate the new key. Try again in a moment.`,
      InsufficientRole: `Only an organization admin or owner can configure ${vendor.name}.`,
      IntegrationNotFound: `${vendor.name} was disconnected in another session. Reload the page to reconnect.`,
      InvalidIntegrationApiKey: `${vendor.name} rejected that API key. Check the key in your ${vendor.name} dashboard and try again.`,
      RateLimited:
        "Too many key verification attempts. Wait a moment and try again.",
    },
  });

const disconnectErrorMessage = (
  error: Error,
  vendor: AddressVerificationVendorInfo
) =>
  matchApiError(error, {
    fallback: `Mailquilt couldn’t disconnect ${vendor.name}. Check your connection, then try again.`,
    overrides: {
      InsufficientRole: `Only an organization admin or owner can disconnect ${vendor.name}.`,
      IntegrationNotFound: `${vendor.name} is already disconnected.`,
    },
  });

const HEADER_SAFE_API_KEY = /^[\u0020-\u007E]+$/u;

const validateApiKeyInput = (raw: string, emptyMessage: string) => {
  const trimmed = raw.trim();

  if (trimmed.length === 0) {
    return emptyMessage;
  }

  if (trimmed.length > MAX_CREDENTIAL_LENGTH) {
    return `API keys must be at most ${MAX_CREDENTIAL_LENGTH} characters.`;
  }

  if (!HEADER_SAFE_API_KEY.test(trimmed)) {
    return "API keys can contain only printable ASCII characters without line breaks.";
  }
};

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
          toneClass = "text-kumo-danger";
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
  vendor,
}: {
  readonly finalFocus: React.RefObject<HTMLElement | null>;
  readonly onExited?: () => void;
  readonly onOpenChange: (open: boolean) => void;
  readonly open: boolean;
  readonly organization: Organization;
  readonly vendor: AddressVerificationVendorInfo;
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

    const validationError = validateApiKeyInput(
      apiKey,
      `Enter a ${vendor.name} API key.`
    );

    if (validationError !== undefined) {
      setClientError(validationError);
      inputRef.current?.focus();

      return;
    }

    const trimmed = apiKey.trim();

    setClientError(undefined);
    update.mutate(
      { apiKey: trimmed },
      {
        onSuccess: () => {
          onOpenChange(false);
          toasts.add({ title: `Updated ${vendor.name} API key` });
        },
      }
    );
  };

  return (
    <ActionDialog
      actionLabel={update.isPending ? "Saving…" : "Save new key"}
      busy={update.isPending}
      description={`Enter a new ${vendor.name} API key. It replaces the saved key immediately after validation and is never shown again.`}
      finalFocus={finalFocus}
      formId={formId}
      initialFocus={inputRef}
      onExited={onExited}
      onOpenChange={onOpenChange}
      open={open}
      title={`Rotate ${vendor.name} API key`}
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
            title={updateErrorMessage(update.error, vendor)}
            variant="error"
          />
        ) : null}
        <div className="flex flex-col gap-1.5">
          <label
            className="text-sm font-medium text-kumo-strong"
            htmlFor={inputId}
            id={`${inputId}-label`}
          >
            New {vendor.name} API key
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
            placeholder={`Paste new ${vendor.name} API key`}
            ref={inputRef}
            type="password"
            value={apiKey}
          />
          {clientError === undefined ? null : (
            <p className="text-sm text-kumo-danger" id={errorId} role="alert">
              {clientError}
            </p>
          )}
        </div>
      </form>
    </ActionDialog>
  );
};

const DisconnectAddressVerificationDialog = ({
  finalFocus,
  onDisconnected,
  onExited,
  onOpenChange,
  open,
  organization,
  vendor,
}: {
  readonly finalFocus: React.RefObject<HTMLElement | null>;
  readonly onDisconnected: () => void;
  readonly onExited?: () => void;
  readonly onOpenChange: (open: boolean) => void;
  readonly open: boolean;
  readonly organization: Organization;
  readonly vendor: AddressVerificationVendorInfo;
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
        onDisconnected();
        toasts.add({ title: `Disconnected ${vendor.name}` });
      },
    });
  };

  return (
    <ActionDialog
      actionLabel={disconnect.isPending ? "Disconnecting…" : "Disconnect"}
      busy={disconnect.isPending}
      description={`Mailquilt will delete your sealed ${vendor.name} API key and stop sending new addresses to ${vendor.name}. Existing verification flags and 90-day timestamps on Contacts stay intact.`}
      destructive
      finalFocus={finalFocus}
      formId={formId}
      onExited={onExited}
      onOpenChange={onOpenChange}
      open={open}
      title={`Disconnect ${vendor.name}?`}
    >
      <form id={formId} noValidate onSubmit={handleSubmit}>
        {disconnect.isError ? (
          <Banner
            icon={<WarningCircleIcon />}
            role="alert"
            title={disconnectErrorMessage(disconnect.error, vendor)}
            variant="error"
          />
        ) : null}
      </form>
    </ActionDialog>
  );
};

const DisconnectedAddressVerificationBody = ({
  canManage,
  onConnected,
  organization,
}: {
  readonly canManage: boolean;
  readonly onConnected: () => void;
  readonly organization: Organization;
}) => {
  const connect = useConnectAddressVerification(organization.id);
  const toasts = useConfirmationToast();
  const inputId = useId();
  const helperId = `${inputId}-helper`;
  const errorId = `${inputId}-error`;
  const inputRef = useRef<HTMLInputElement>(null);

  const [selectedVendor, setSelectedVendor] =
    useState<AddressVerificationVendor>("zerobounce");

  const [apiKey, setApiKey] = useState("");
  const [clientError, setClientError] = useState<string | undefined>();

  const vendor = addressVerificationVendorInfo(selectedVendor);

  const handleVendorChange = (value: string) => {
    if (connect.isPending) {
      return;
    }

    const nextVendor = Schema.decodeUnknownSync(
      AddressVerificationVendorSchema
    )(value);

    if (nextVendor === selectedVendor) {
      return;
    }

    setSelectedVendor(nextVendor);
    setApiKey("");

    if (clientError !== undefined) {
      setClientError(undefined);
    }

    if (connect.isError) {
      connect.reset();
    }
  };

  const handleConnect = (event: React.FormEvent) => {
    event.preventDefault();

    if (connect.isPending) {
      return;
    }

    const validationError = validateApiKeyInput(
      apiKey,
      `Enter your ${vendor.name} API key.`
    );

    if (validationError !== undefined) {
      setClientError(validationError);
      inputRef.current?.focus();

      return;
    }

    const trimmed = apiKey.trim();

    setClientError(undefined);
    connect.mutate(
      { apiKey: trimmed, vendor: selectedVendor },
      {
        onSuccess: () => {
          setApiKey("");
          onConnected();
          toasts.add({ title: `Connected ${vendor.name} integration` });
        },
      }
    );
  };

  const apiError = connect.isError
    ? connectErrorCopy(connect.error, vendor)
    : null;

  return (
    <LayerCard.Primary className="gap-0 overflow-hidden p-0">
      <div className="flex flex-col gap-4 px-4 py-4">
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
          description="Bring your own API key and pay your verification provider directly under your own agreement. Mailquilt never resells verification credits."
          title="Direct customer-owned subprocessor"
          variant="default"
        />
        {canManage ? (
          <form
            className="flex flex-col gap-4"
            noValidate
            onSubmit={handleConnect}
          >
            <Radio.Group
              appearance="card"
              controlPosition="start"
              disabled={connect.isPending}
              legend="Verification provider"
              onValueChange={handleVendorChange}
              value={selectedVendor}
            >
              {ADDRESS_VERIFICATION_VENDOR_ORDER.map((vendorId) => {
                const info = addressVerificationVendorInfo(vendorId);

                return (
                  <Radio.Item
                    description={info.radioDescription}
                    key={vendorId}
                    label={info.name}
                    value={vendorId}
                  />
                );
              })}
            </Radio.Group>
            <div className="flex flex-col gap-1.5">
              <label
                className="text-sm font-medium text-kumo-strong"
                htmlFor={inputId}
                id={`${inputId}-label`}
              >
                {vendor.name} API key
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
                  placeholder={`Paste your ${vendor.name} API key`}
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
                  Connect {vendor.name}
                </BusyButton>
              </div>
              {clientError === undefined ? null : (
                <p
                  className="text-sm text-kumo-danger"
                  id={errorId}
                  role="alert"
                >
                  {clientError}
                </p>
              )}
              <p className="text-sm text-kumo-subtle" id={helperId}>
                {vendor.keyHelper}
              </p>
            </div>
          </form>
        ) : (
          <p className="text-sm text-kumo-subtle">
            Only an organization admin or owner can connect an address
            verification provider.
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

const AddressVerificationSwitchRow = ({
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
  enabled,
  isDirty,
  vendor,
}: {
  readonly canManage: boolean;
  readonly enabled: boolean;
  readonly isDirty: boolean;
  readonly vendor: AddressVerificationVendorInfo;
}) => {
  if (!canManage) {
    return `Only an organization admin or owner can configure ${vendor.name}.`;
  }

  if (!enabled) {
    return isDirty
      ? `Paused: you have unsaved ${vendor.name} policy changes.`
      : `Paused: no addresses are sent to ${vendor.name} while paused.`;
  }

  if (isDirty) {
    return `You have unsaved ${vendor.name} settings.`;
  }

  return "90-day result cache active across imports and signups.";
};

const ConnectedAddressVerificationBody = ({
  canManage,
  disconnectButtonRef,
  draftSettings,
  integration,
  isDirty,
  onOpenDisconnect,
  onOpenRotate,
  onSave,
  onSettingsChange,
  rotateButtonRef,
  saving,
  toggling,
  updateError,
  vendor,
}: {
  readonly canManage: boolean;
  readonly disconnectButtonRef: React.RefObject<HTMLButtonElement | null>;
  readonly draftSettings: AddressVerificationSettings;
  readonly integration: AddressVerificationIntegration;
  readonly isDirty: boolean;
  readonly onOpenDisconnect: () => void;
  readonly onOpenRotate: () => void;
  readonly onSave: () => void;
  readonly onSettingsChange: (
    patch: Partial<AddressVerificationSettings>
  ) => void;
  readonly rotateButtonRef: React.RefObject<HTMLButtonElement | null>;
  readonly saving: boolean;
  readonly toggling: boolean;
  readonly updateError: Error | null;
  readonly vendor: AddressVerificationVendorInfo;
}) => {
  const subControlsDisabled = !integration.enabled || saving || toggling;

  const footerMessage = connectedFooterMessage({
    canManage,
    enabled: integration.enabled,
    isDirty,
    vendor,
  });

  return (
    <LayerCard.Primary className="gap-0 overflow-hidden p-0">
      {updateError === null ? null : (
        <div className="border-b border-kumo-hairline px-4 py-3">
          <Banner
            icon={<WarningCircleIcon />}
            role="alert"
            title={updateErrorMessage(updateError, vendor)}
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
            Email addresses go directly to {vendor.name} ({vendor.host}) under
            your own account. Your stored API key is sealed and write-only.
          </p>
        </div>
        {canManage ? (
          <div className="flex flex-wrap items-center gap-2">
            <Button
              onClick={onOpenRotate}
              ref={rotateButtonRef}
              size="sm"
              type="button"
              variant="secondary"
            >
              Rotate API key
            </Button>
            <Button
              className="text-kumo-danger"
              onClick={onOpenDisconnect}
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
          integration.enabled
            ? "divide-y divide-kumo-hairline"
            : "divide-y divide-kumo-hairline opacity-55"
        }
        data-paused={integration.enabled ? undefined : ""}
      >
        <AddressVerificationSwitchRow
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
        <AddressVerificationSwitchRow
          canManage={canManage}
          checked={draftSettings.runOnSignups}
          description={`Runs in the background after accepting signup so slow or failed ${vendor.name} responses never break your signup form.`}
          disabled={subControlsDisabled}
          label="Verify public signup forms asynchronously"
          onCheckedChange={(checked) =>
            onSettingsChange({ runOnSignups: checked })
          }
          readOnlyValue={integration.settings.runOnSignups}
        />
        <AddressVerificationSwitchRow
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
              Flag attaches vendor-catch-all so Segments can filter them before
              sending.
            </p>
          </div>
          {canManage ? (
            <BinaryPolicyControl
              disabled={subControlsDisabled}
              label="Catch-all addresses"
              onChange={(next) => onSettingsChange({ actionOnCatchAll: next })}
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

const hasSettingsChanges = (
  saved: AddressVerificationSettings,
  currentSettings: AddressVerificationSettings
) =>
  currentSettings.runOnImports !== saved.runOnImports ||
  currentSettings.runOnSignups !== saved.runOnSignups ||
  currentSettings.onlyUnmailed !== saved.onlyUnmailed ||
  currentSettings.actionOnInvalid !== saved.actionOnInvalid ||
  currentSettings.actionOnCatchAll !== saved.actionOnCatchAll;

const headerToggleLabel = (enabled: boolean, toggling: boolean) => {
  if (toggling) {
    return enabled ? "Pausing…" : "Resuming…";
  }

  return enabled ? "Enabled" : "Paused";
};

const AddressVerificationHeaderControl = ({
  canManage,
  integration,
  masterSwitchId,
  onToggleEnabled,
  saving,
  toggling,
  vendor,
}: {
  readonly canManage: boolean;
  readonly integration: AddressVerificationIntegration | null;
  readonly masterSwitchId: string;
  readonly onToggleEnabled: (checked: boolean) => void;
  readonly saving: boolean;
  readonly toggling: boolean;
  readonly vendor: AddressVerificationVendorInfo | null;
}) => {
  if (integration === null || vendor === null) {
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
        {headerToggleLabel(integration.enabled, toggling)}
      </label>
      <Switch
        aria-disabled={toggling || saving || undefined}
        aria-label={`Enable ${vendor.name}`}
        checked={integration.enabled}
        id={masterSwitchId}
        onCheckedChange={(checked) => {
          if (toggling || saving) {
            return;
          }

          onToggleEnabled(checked);
        }}
        transitioning={toggling}
      />
    </div>
  );
};

/**
 * Third-party BYO address verification settings card rendered below Built-in
 * address checks on Organization Settings -> Address checks.
 */
export const AddressVerificationIntegrationCard = ({
  organization,
}: {
  readonly organization: Organization;
}) => {
  const canManage = hasOrgRole(organization.role, "admin");
  const integrationQuery = useAddressVerificationIntegration(organization.id);
  const toggle = useUpdateAddressVerification(organization.id);
  const update = useUpdateAddressVerification(organization.id);
  const toasts = useConfirmationToast();
  const masterSwitchId = useId();
  const rotateDialog = useDialog();
  const disconnectDialog = useDialog();
  const rotateButtonRef = useRef<HTMLButtonElement>(null);
  const disconnectButtonRef = useRef<HTMLButtonElement>(null);
  const pendingConnectFocusRef = useRef(false);

  const [lastDialogVendor, setLastDialogVendor] =
    useState<AddressVerificationVendorInfo>(() =>
      addressVerificationVendorInfo("zerobounce")
    );

  const [draftSettings, setDraftSettings] = useState<
    Partial<AddressVerificationSettings>
  >({});

  const isConnected =
    integrationQuery.data !== undefined && integrationQuery.data !== null;

  useEffect(() => {
    if (!pendingConnectFocusRef.current || !isConnected) {
      return;
    }

    pendingConnectFocusRef.current = false;

    const target =
      document.querySelector<HTMLElement>(`#${CSS.escape(masterSwitchId)}`) ??
      document.querySelector<HTMLElement>("#main");

    target?.focus();
  }, [isConnected, masterSwitchId]);

  if (loadingFirstTime(integrationQuery)) {
    return (
      <div className="flex justify-center py-8">
        <output aria-label="Loading third-party address verification">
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
      <TableRegion label="Third-party address verification">
        <LoadFailed
          onRetry={() => {
            void integrationQuery.refetch();
          }}
          retrying={integrationQuery.isFetching}
          title="Third-party address verification didn’t load"
        />
      </TableRegion>
    );
  }

  const integration = integrationQuery.data;

  const connectedVendor =
    integration === null
      ? null
      : addressVerificationVendorInfo(integration.vendor);

  const dialogVendor = connectedVendor ?? lastDialogVendor;

  const currentSettings =
    integration === null
      ? null
      : resolveDraftSettings(integration.settings, draftSettings);

  const isDirty =
    integration !== null &&
    currentSettings !== null &&
    hasSettingsChanges(integration.settings, currentSettings);

  const handleToggleEnabled = (checked: boolean) => {
    if (toggle.isPending || update.isPending || connectedVendor === null) {
      return;
    }

    if (toggle.isError) {
      toggle.reset();
    }

    update.reset();

    toggle.mutate(
      { enabled: checked },
      {
        onSuccess: () => {
          toasts.add({
            title: checked
              ? `Resumed ${connectedVendor.name}`
              : `Paused ${connectedVendor.name}`,
          });
        },
      }
    );
  };

  const handleSave = () => {
    if (
      !isDirty ||
      update.isPending ||
      toggle.isPending ||
      currentSettings === null ||
      connectedVendor === null
    ) {
      return;
    }

    toggle.reset();

    update.mutate(
      { settings: currentSettings },
      {
        onSuccess: () => {
          setDraftSettings({});
          toasts.add({ title: `Saved ${connectedVendor.name} settings` });
        },
      }
    );
  };

  const handleDisconnected = () => {
    setDraftSettings({});

    if (toggle.isError) {
      toggle.reset();
    }

    if (update.isError) {
      update.reset();
    }
  };

  const handleOpenRotate = () => {
    if (connectedVendor !== null) {
      setLastDialogVendor(connectedVendor);
    }

    rotateDialog.setOpen(true);
  };

  const handleOpenDisconnect = () => {
    if (connectedVendor !== null) {
      setLastDialogVendor(connectedVendor);
    }

    disconnectDialog.setOpen(true);
  };

  const statusDotClass = integration?.enabled
    ? "bg-(--mq-ok)"
    : "bg-(--mq-warn)";

  let updateError: Error | null = null;

  if (toggle.isError) {
    updateError = toggle.error;
  } else if (update.isError) {
    updateError = update.error;
  }

  return (
    <>
      <LayerCard>
        <LayerCard.Secondary className="flex-wrap justify-between gap-2">
          <span className="inline-flex flex-wrap items-center gap-2 text-sm font-semibold text-kumo-strong">
            {integration === null ? null : (
              <span
                aria-hidden="true"
                className={`inline-block size-2 shrink-0 rounded-xs ${statusDotClass}`}
              />
            )}
            <span>Third-party address verification</span>
            {connectedVendor === null ? null : (
              <Badge variant="outline">{connectedVendor.name}</Badge>
            )}
          </span>
          <AddressVerificationHeaderControl
            canManage={canManage}
            integration={integration}
            masterSwitchId={masterSwitchId}
            onToggleEnabled={handleToggleEnabled}
            saving={update.isPending}
            toggling={toggle.isPending}
            vendor={connectedVendor}
          />
        </LayerCard.Secondary>

        {integration === null ||
        currentSettings === null ||
        connectedVendor === null ? (
          <DisconnectedAddressVerificationBody
            canManage={canManage}
            onConnected={() => {
              pendingConnectFocusRef.current = true;
            }}
            organization={organization}
          />
        ) : (
          <ConnectedAddressVerificationBody
            canManage={canManage}
            disconnectButtonRef={disconnectButtonRef}
            draftSettings={currentSettings}
            integration={integration}
            isDirty={isDirty}
            onOpenDisconnect={handleOpenDisconnect}
            onOpenRotate={handleOpenRotate}
            onSave={handleSave}
            onSettingsChange={(patch) => {
              if (update.isError) {
                update.reset();
              }

              setDraftSettings((previous) => ({ ...previous, ...patch }));
            }}
            rotateButtonRef={rotateButtonRef}
            saving={update.isPending}
            toggling={toggle.isPending}
            updateError={updateError}
            vendor={connectedVendor}
          />
        )}
      </LayerCard>

      {canManage ? (
        <>
          <RotateApiKeyDialog
            finalFocus={rotateButtonRef}
            key={rotateDialog.key}
            onExited={rotateDialog.handleExited}
            onOpenChange={rotateDialog.handleOpenChange}
            open={rotateDialog.open}
            organization={organization}
            vendor={dialogVendor}
          />
          <DisconnectAddressVerificationDialog
            finalFocus={disconnectButtonRef}
            key={disconnectDialog.key}
            onDisconnected={handleDisconnected}
            onExited={disconnectDialog.handleExited}
            onOpenChange={disconnectDialog.handleOpenChange}
            open={disconnectDialog.open}
            organization={organization}
            vendor={dialogVendor}
          />
        </>
      ) : null}
    </>
  );
};
