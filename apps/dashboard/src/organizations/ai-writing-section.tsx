import { Banner, Button, Input, Switch } from "@cloudflare/kumo";
import {
  AI_WRITING_PROVIDER_INFO,
  AI_WRITING_PROVIDERS,
  AiWritingBaseUrl,
  AiWritingModelId,
  AiWritingProviderSchema,
  hasRole,
  MAX_CREDENTIAL_LENGTH,
} from "@repo/domain";
import type {
  AiWritingIntegrationStatus,
  AiWritingProvider,
  Organization,
} from "@repo/domain";
import { DateTime, Schema } from "effect";
import { useEffect, useId, useRef, useState } from "react";

import { isApiErrorTag, matchApiError } from "../api-errors.ts";
import { failedWithoutRealData, loadingFirstTime } from "../api.ts";
import { LabeledSelect } from "../audience/labeled-select.tsx";
import { QuiltStatusBlock, SquareChip } from "../brand/quilt-block.tsx";
import { useSyncedDraft } from "../forms/use-synced-draft.ts";
import {
  CaretDownIcon,
  CaretRightIcon,
  EyeIcon,
  EyeSlashIcon,
  WarningCircleIcon,
} from "../icons/icons.tsx";
import { ActionDialog, useDialog } from "../layout/action-dialog.tsx";
import { BusyButton } from "../layout/busy-button.tsx";
import { LoadFailed, PatchLoader } from "../layout/empty-state.tsx";
import { SettingsSection } from "../layout/settings-section.tsx";
import { TableRegion } from "../layout/table-region.tsx";
import { useConfirmationToast, useProblemToast } from "../layout/toast.tsx";
import {
  useAiWritingIntegration,
  useRemoveAiWritingIntegration,
  useSaveAiWritingIntegration,
  useTestAiWritingIntegration,
} from "./ai-writing-api.ts";

const HEADER_SAFE_API_KEY = /^[\u0020-\u007E]+$/u;

const PROVIDER_SELECT_ITEMS: Readonly<Record<AiWritingProvider, string>> = {
  anthropic: AI_WRITING_PROVIDER_INFO.anthropic.label,
  gemini: AI_WRITING_PROVIDER_INFO.gemini.label,
  openai: AI_WRITING_PROVIDER_INFO.openai.label,
  "openai-compatible": AI_WRITING_PROVIDER_INFO["openai-compatible"].label,
  openrouter: `${AI_WRITING_PROVIDER_INFO.openrouter.label} (Recommended)`,
};

const validateApiKeyInput = (raw: string, providerLabel: string) => {
  const trimmed = raw.trim();

  if (trimmed.length === 0) {
    return `Enter your ${providerLabel} API key.`;
  }

  if (trimmed.length > MAX_CREDENTIAL_LENGTH) {
    return `API keys must be at most ${MAX_CREDENTIAL_LENGTH} characters.`;
  }

  if (!HEADER_SAFE_API_KEY.test(trimmed)) {
    return "API keys can contain only printable ASCII characters without line breaks.";
  }
};

const validateModelInput = (raw: string) => {
  const decoded = Schema.decodeUnknownOption(AiWritingModelId)(raw);

  if (decoded._tag === "None") {
    return raw.trim() === ""
      ? "Enter a model ID."
      : "Use printable ASCII characters without spaces (up to 128 characters).";
  }
};

const validateBaseUrlInput = (raw: string, required: boolean) => {
  const trimmed = raw.trim();

  if (trimmed === "") {
    if (required) {
      return "Enter a base URL for OpenAI-compatible or AI Gateway providers.";
    }

    return;
  }

  const decoded = Schema.decodeUnknownOption(AiWritingBaseUrl)(trimmed);

  if (decoded._tag === "None") {
    return "Enter a valid https:// (or local http://) base URL without credentials, query string, or fragment.";
  }
};

const aiErrorBannerCopy = (
  error: Error,
  providerLabel: string,
  action: "connect" | "save" | "test" | "remove"
) => {
  if (isApiErrorTag(error, "InvalidIntegrationApiKey")) {
    return {
      description:
        action === "connect"
          ? `Check that the key is active in your ${providerLabel} dashboard and has access to the selected model. Nothing was saved.`
          : `Check that the key is active in your ${providerLabel} dashboard and has access to the selected model.`,
      title: `${providerLabel} rejected that API key`,
    };
  }

  if (isApiErrorTag(error, "AiWritingUrlBlocked")) {
    return {
      description: matchApiError(error, {
        fallback: "Enter a valid provider base URL.",
      }),
      title: "Provider base URL was refused",
    };
  }

  if (isApiErrorTag(error, "CredentialsRequired")) {
    return {
      description:
        "Enter a new API key whenever you change the provider or base URL. Mailquilt never sends a stored key to a different endpoint.",
      title: "API key required for new endpoint",
    };
  }

  if (isApiErrorTag(error, "AiWritingUnavailable")) {
    return {
      description: matchApiError(error, {
        fallback: `Mailquilt couldn’t reach ${providerLabel} right now. Check the model ID and try again.`,
      }),
      title: `Couldn’t reach ${providerLabel}`,
    };
  }

  if (isApiErrorTag(error, "AiWritingNotConfigured")) {
    return {
      description:
        "This integration was removed in another session. Refresh the page to reconnect.",
      title: "AI writing is no longer configured",
    };
  }

  const fallback =
    action === "remove"
      ? "Mailquilt couldn’t remove the AI writing key. Check your connection, then try again."
      : `Mailquilt couldn’t reach ${providerLabel}. Check your connection, then try again.`;

  return {
    description: matchApiError(error, {
      fallback,
      overrides: {
        BillingAccountReadOnly:
          "This organization is currently read-only due to billing status.",
        InsufficientRole:
          "Only an organization owner or admin can manage AI writing settings.",
        RateLimited:
          "Too many connection attempts. Wait a moment and try again.",
      },
    }),
    title:
      action === "remove"
        ? "Couldn’t remove key"
        : `Couldn’t connect ${providerLabel}`,
  };
};

const formatVerifiedAt = (value: DateTime.Utc | null) => {
  if (value === null) {
    return null;
  }

  return `Verified ${new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(DateTime.toDateUtc(value))}`;
};

const providerHostCopy = (
  provider: AiWritingProvider,
  baseUrl: string | null
) => {
  const info = AI_WRITING_PROVIDER_INFO[provider];

  if (baseUrl !== null) {
    const parsed = URL.parse(baseUrl);

    return parsed === null ? info.label : `${info.label} (${parsed.host})`;
  }

  return info.displayHost === null
    ? info.label
    : `${info.label} (${info.displayHost})`;
};

const AiModelIdField = ({
  disabled,
  error,
  helperText,
  inputRef,
  onChange,
  placeholder,
  value,
}: {
  readonly disabled: boolean;
  readonly error?: string | undefined;
  readonly helperText: string;
  readonly inputRef: React.RefObject<HTMLInputElement | null>;
  readonly onChange: (next: string) => void;
  readonly placeholder: string;
  readonly value: string;
}) => {
  const inputId = useId();
  const helperId = `${inputId}-helper`;
  const errorId = `${inputId}-error`;

  return (
    <div className="flex flex-col gap-1.5">
      <label
        className="text-sm font-medium text-kumo-strong"
        htmlFor={inputId}
        id={`${inputId}-label`}
      >
        Model ID
      </label>
      <Input
        aria-describedby={
          error === undefined ? helperId : `${errorId} ${helperId}`
        }
        aria-invalid={error === undefined ? undefined : true}
        aria-labelledby={`${inputId}-label`}
        autoComplete="off"
        className="w-full max-sm:h-11 max-sm:text-lg pointer-coarse:h-11 pointer-coarse:text-lg"
        disabled={disabled}
        id={inputId}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        ref={inputRef}
        type="text"
        value={value}
      />
      {error === undefined ? null : (
        <p className="text-sm text-kumo-danger" id={errorId} role="alert">
          {error}
        </p>
      )}
      <p className="text-sm text-kumo-subtle" id={helperId}>
        {helperText}
      </p>
    </div>
  );
};

const AiBaseUrlField = ({
  disabled,
  error,
  helperText,
  inputRef,
  invalid,
  label,
  onChange,
  placeholder,
  value,
}: {
  readonly disabled: boolean;
  readonly error?: string | undefined;
  readonly helperText: string;
  readonly inputRef: React.RefObject<HTMLInputElement | null>;
  readonly invalid: boolean;
  readonly label: string;
  readonly onChange: (next: string) => void;
  readonly placeholder: string;
  readonly value: string;
}) => {
  const inputId = useId();
  const helperId = `${inputId}-helper`;
  const errorId = `${inputId}-error`;

  return (
    <div className="flex flex-col gap-1.5">
      <label
        className="text-sm font-medium text-kumo-strong"
        htmlFor={inputId}
        id={`${inputId}-label`}
      >
        {label}
      </label>
      <Input
        aria-describedby={
          error === undefined ? helperId : `${errorId} ${helperId}`
        }
        aria-invalid={invalid ? true : undefined}
        aria-labelledby={`${inputId}-label`}
        autoComplete="off"
        className="w-full max-sm:h-11 max-sm:text-lg pointer-coarse:h-11 pointer-coarse:text-lg"
        disabled={disabled}
        id={inputId}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        ref={inputRef}
        type="url"
        value={value}
      />
      {error === undefined ? null : (
        <p className="text-sm text-kumo-danger" id={errorId} role="alert">
          {error}
        </p>
      )}
      <p className="text-sm text-kumo-subtle" id={helperId}>
        {helperText}
      </p>
    </div>
  );
};

const AiApiKeyField = ({
  disabled,
  error,
  helperText,
  inputRef,
  invalid,
  label,
  onChange,
  placeholder,
  value,
}: {
  readonly disabled: boolean;
  readonly error?: string | undefined;
  readonly helperText?: string | undefined;
  readonly inputRef: React.RefObject<HTMLInputElement | null>;
  readonly invalid: boolean;
  readonly label: string;
  readonly onChange: (next: string) => void;
  readonly placeholder: string;
  readonly value: string;
}) => {
  const inputId = useId();
  const helperId = `${inputId}-helper`;
  const errorId = `${inputId}-error`;
  const [showKey, setShowKey] = useState(false);

  const describedByParts: string[] = [];

  if (error !== undefined) {
    describedByParts.push(errorId);
  }

  if (helperText !== undefined) {
    describedByParts.push(helperId);
  }

  const describedBy =
    describedByParts.length === 0 ? undefined : describedByParts.join(" ");

  return (
    <div className="flex flex-col gap-1.5">
      <label
        className="text-sm font-medium text-kumo-strong"
        htmlFor={inputId}
        id={`${inputId}-label`}
      >
        {label}
      </label>
      <div className="flex items-center gap-2">
        <Input
          aria-describedby={describedBy}
          aria-invalid={invalid ? true : undefined}
          aria-labelledby={`${inputId}-label`}
          autoComplete="off"
          className="min-w-0 flex-1 max-sm:h-11 max-sm:text-lg pointer-coarse:h-11 pointer-coarse:text-lg"
          disabled={disabled}
          id={inputId}
          onChange={(event) => onChange(event.target.value)}
          placeholder={placeholder}
          ref={inputRef}
          type={showKey ? "text" : "password"}
          value={value}
        />
        <Button
          aria-label={showKey ? "Hide API key" : "Show API key"}
          aria-pressed={showKey}
          className="shrink-0 max-sm:h-11 max-sm:w-11 pointer-coarse:h-11 pointer-coarse:w-11"
          disabled={disabled}
          icon={showKey ? <EyeSlashIcon /> : <EyeIcon />}
          onClick={() => setShowKey((prev) => !prev)}
          type="button"
          variant="secondary"
        />
      </div>
      {error === undefined ? null : (
        <p className="text-sm text-kumo-danger" id={errorId} role="alert">
          {error}
        </p>
      )}
      {helperText === undefined ? null : (
        <p className="text-sm text-kumo-subtle" id={helperId}>
          {helperText}
        </p>
      )}
    </div>
  );
};

const RotateAiKeyDialog = ({
  baseUrl,
  finalFocus,
  model,
  onExited,
  onOpenChange,
  onRotated,
  open,
  organization,
  provider,
}: {
  readonly baseUrl: string | null;
  readonly finalFocus: React.RefObject<HTMLElement | null>;
  readonly model: string;
  readonly onExited?: () => void;
  readonly onOpenChange: (open: boolean) => void;
  readonly onRotated?: () => void;
  readonly open: boolean;
  readonly organization: Organization;
  readonly provider: AiWritingProvider;
}) => {
  const save = useSaveAiWritingIntegration(organization.id);
  const toasts = useConfirmationToast();
  const formId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [apiKey, setApiKey] = useState("");
  const [clientError, setClientError] = useState<string | undefined>();

  const providerInfo = AI_WRITING_PROVIDER_INFO[provider];

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();

    if (save.isPending) {
      return;
    }

    const validationError = validateApiKeyInput(apiKey, providerInfo.label);

    if (validationError !== undefined) {
      setClientError(validationError);
      inputRef.current?.focus();

      return;
    }

    setClientError(undefined);
    save.mutate(
      {
        apiKey: apiKey.trim(),
        baseUrl,
        model,
        provider,
        verify: true,
      },
      {
        onSuccess: () => {
          onRotated?.();
          onOpenChange(false);
          toasts.add({ title: `Updated ${providerInfo.label} API key` });
        },
      }
    );
  };

  const apiError = save.isError
    ? aiErrorBannerCopy(save.error, providerInfo.label, "save")
    : null;

  return (
    <ActionDialog
      actionLabel="Test & save key"
      busy={save.isPending}
      description={`Enter a new ${providerInfo.label} API key. Mailquilt verifies it against ${model} before replacing the saved key and never reveals it again.`}
      finalFocus={finalFocus}
      formId={formId}
      initialFocus={inputRef}
      onExited={onExited}
      onOpenChange={onOpenChange}
      open={open}
      title={`Rotate ${providerInfo.label} API key`}
    >
      <form
        className="flex flex-col gap-3"
        id={formId}
        noValidate
        onSubmit={handleSubmit}
      >
        {apiError === null ? null : (
          <Banner
            description={apiError.description}
            icon={<WarningCircleIcon />}
            role="alert"
            title={apiError.title}
            variant="error"
          />
        )}
        <AiApiKeyField
          disabled={save.isPending}
          error={clientError}
          inputRef={inputRef}
          invalid={clientError !== undefined}
          label={`New ${providerInfo.label} API key`}
          onChange={(next) => {
            setApiKey(next);

            if (clientError !== undefined) {
              setClientError(undefined);
            }

            if (save.isError) {
              save.reset();
            }
          }}
          placeholder={providerInfo.keyPlaceholder}
          value={apiKey}
        />
      </form>
    </ActionDialog>
  );
};

const RemoveAiKeyDialog = ({
  finalFocus,
  onExited,
  onOpenChange,
  onRemoved,
  open,
  organization,
  providerLabel,
}: {
  readonly finalFocus: React.RefObject<HTMLElement | null>;
  readonly onExited?: () => void;
  readonly onOpenChange: (open: boolean) => void;
  readonly onRemoved: () => void;
  readonly open: boolean;
  readonly organization: Organization;
  readonly providerLabel: string;
}) => {
  const remove = useRemoveAiWritingIntegration(organization.id);
  const toasts = useConfirmationToast();
  const formId = useId();

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();

    if (remove.isPending) {
      return;
    }

    remove.mutate(undefined, {
      onSuccess: () => {
        onOpenChange(false);
        onRemoved();
        toasts.add({ title: "Removed AI writing key" });
      },
    });
  };

  const apiError = remove.isError
    ? aiErrorBannerCopy(remove.error, providerLabel, "remove")
    : null;

  return (
    <ActionDialog
      actionLabel="Remove key"
      busy={remove.isPending}
      description={`Mailquilt will delete your sealed ${providerLabel} API key and immediately hide all AI controls across visual editors.`}
      destructive
      finalFocus={finalFocus}
      formId={formId}
      onExited={onExited}
      onOpenChange={onOpenChange}
      open={open}
      title="Remove AI writing key?"
    >
      <form id={formId} noValidate onSubmit={handleSubmit}>
        {apiError === null ? null : (
          <Banner
            description={apiError.description}
            icon={<WarningCircleIcon />}
            role="alert"
            title={apiError.title}
            variant="error"
          />
        )}
      </form>
    </ActionDialog>
  );
};

const MemberAiWritingSection = ({
  status,
}: {
  readonly status: AiWritingIntegrationStatus;
}) => {
  if (!status.configured || status.provider === null || status.model === null) {
    return (
      <SettingsSection
        about="Optional writing help inside visual editors using your organization’s own API key."
        title="AI writing assistant"
      >
        <div className="flex flex-col gap-2">
          <span className="inline-flex items-center gap-2 text-sm font-medium text-kumo-strong">
            <QuiltStatusBlock tone="grey" />
            <span>Not configured</span>
          </span>
          <p className="text-sm text-kumo-subtle">
            Only organization owners and admins can connect or manage an AI
            writing provider.
          </p>
        </div>
      </SettingsSection>
    );
  }

  const info = AI_WRITING_PROVIDER_INFO[status.provider];

  return (
    <SettingsSection
      about="Optional writing help inside visual editors using your organization’s own API key."
      title="AI writing assistant"
    >
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="inline-flex items-center gap-2 text-sm font-medium text-kumo-strong">
            <QuiltStatusBlock tone={status.enabled ? "ok" : "slot-warn"} />
            <span>{status.enabled ? "Connected" : "Paused"}</span>
          </span>
          <SquareChip>{info.label}</SquareChip>
        </div>
        <div className="flex flex-col gap-0.5">
          <p className="text-xs font-medium text-kumo-subtle">Model ID</p>
          <p className="font-mono text-sm break-all text-kumo-strong">
            {status.model}
          </p>
        </div>
        <p className="text-sm text-kumo-subtle">
          Only organization owners and admins can change the AI provider, model,
          or API key.
        </p>
      </div>
    </SettingsSection>
  );
};

const UnconfiguredAiWritingSection = ({
  headingRef,
  onConnectError,
  onConnectStart,
  organization,
}: {
  readonly headingRef: React.RefObject<HTMLHeadingElement | null>;
  readonly onConnectError: () => void;
  readonly onConnectStart: () => void;
  readonly organization: Organization;
}) => {
  const save = useSaveAiWritingIntegration(organization.id);
  const toasts = useConfirmationToast();
  const formId = useId();
  const providerId = useId();

  const baseUrlRef = useRef<HTMLInputElement>(null);
  const modelRef = useRef<HTMLInputElement>(null);
  const apiKeyRef = useRef<HTMLInputElement>(null);

  const [provider, setProvider] = useState<AiWritingProvider>("openrouter");
  const [baseUrl, setBaseUrl] = useState("");
  const [showOptionalBaseUrl, setShowOptionalBaseUrl] = useState(false);
  const [model, setModel] = useState("");
  const [apiKey, setApiKey] = useState("");

  const [fieldErrors, setFieldErrors] = useState<{
    readonly apiKey?: string | undefined;
    readonly baseUrl?: string | undefined;
    readonly model?: string | undefined;
  }>({});

  const providerInfo = AI_WRITING_PROVIDER_INFO[provider];
  const needsBaseUrl = providerInfo.requiresBaseUrl;

  const clearApiError = () => {
    if (save.isError) {
      save.reset();
    }
  };

  const handleProviderChange = (nextProvider: AiWritingProvider) => {
    if (nextProvider === provider) {
      return;
    }

    setProvider(nextProvider);
    setBaseUrl("");
    setShowOptionalBaseUrl(false);
    setFieldErrors({});
    clearApiError();
  };

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();

    if (save.isPending) {
      return;
    }

    const effectiveBaseUrl = needsBaseUrl || showOptionalBaseUrl ? baseUrl : "";

    const baseUrlError = validateBaseUrlInput(effectiveBaseUrl, needsBaseUrl);
    const modelError = validateModelInput(model);
    const apiKeyError = validateApiKeyInput(apiKey, providerInfo.label);

    if (
      baseUrlError !== undefined ||
      modelError !== undefined ||
      apiKeyError !== undefined
    ) {
      setFieldErrors({
        apiKey: apiKeyError,
        baseUrl: baseUrlError,
        model: modelError,
      });

      if (baseUrlError !== undefined) {
        baseUrlRef.current?.focus();
      } else if (modelError === undefined) {
        apiKeyRef.current?.focus();
      } else {
        modelRef.current?.focus();
      }

      return;
    }

    const decodedModel = Schema.decodeSync(AiWritingModelId)(model);
    const trimmedBaseUrl = effectiveBaseUrl.trim();

    const decodedBaseUrl =
      trimmedBaseUrl === ""
        ? null
        : Schema.decodeSync(AiWritingBaseUrl)(trimmedBaseUrl);

    setFieldErrors({});
    onConnectStart();
    save.mutate(
      {
        apiKey: apiKey.trim(),
        baseUrl: decodedBaseUrl,
        enabled: true,
        model: decodedModel,
        provider,
        verify: true,
      },
      {
        onError: () => {
          onConnectError();
        },
        onSuccess: () => {
          setApiKey("");
          toasts.add({ title: `Connected ${providerInfo.label}` });
        },
      }
    );
  };

  const apiError = save.isError
    ? aiErrorBannerCopy(save.error, providerInfo.label, "connect")
    : null;

  const apiKeyInvalid =
    fieldErrors.apiKey !== undefined ||
    (save.isError && isApiErrorTag(save.error, "InvalidIntegrationApiKey"));

  const baseUrlInvalid =
    fieldErrors.baseUrl !== undefined ||
    (save.isError && isApiErrorTag(save.error, "AiWritingUrlBlocked"));

  return (
    <SettingsSection
      about="Connect an OpenRouter, OpenAI, Anthropic, Gemini, or OpenAI-compatible API key for optional writing help in visual editors. Without a key, no AI controls appear anywhere."
      footer={
        <BusyButton
          busy={save.isPending}
          busyLabel="Testing and saving…"
          form={formId}
          type="submit"
          variant="primary"
        >
          Test &amp; save
        </BusyButton>
      }
      headingRef={headingRef}
      title="AI writing assistant"
    >
      <form
        className="flex flex-col gap-5"
        id={formId}
        noValidate
        onSubmit={handleSubmit}
      >
        {apiError === null ? null : (
          <Banner
            description={apiError.description}
            icon={<WarningCircleIcon />}
            role="alert"
            title={apiError.title}
            variant="error"
          />
        )}

        <div className="flex flex-col gap-1.5">
          <label
            className="text-sm font-medium text-kumo-strong"
            htmlFor={providerId}
          >
            Provider
          </label>
          <LabeledSelect
            className="w-full"
            disabled={save.isPending}
            id={providerId}
            items={PROVIDER_SELECT_ITEMS}
            onValueChange={(value) => {
              const decoded = Schema.decodeUnknownOption(
                AiWritingProviderSchema
              )(value);

              if (decoded._tag === "Some") {
                handleProviderChange(decoded.value);
              }
            }}
            touchTall
            value={provider}
          >
            {AI_WRITING_PROVIDERS.map((entry) => (
              <LabeledSelect.Option key={entry} value={entry}>
                {PROVIDER_SELECT_ITEMS[entry]}
              </LabeledSelect.Option>
            ))}
          </LabeledSelect>
        </div>

        {needsBaseUrl ? (
          <AiBaseUrlField
            disabled={save.isPending}
            error={fieldErrors.baseUrl}
            helperText="OpenAI-compatible endpoint (Cloudflare AI Gateway, Vercel AI Gateway, LiteLLM, Groq, Fireworks, DeepSeek, or local Ollama)."
            inputRef={baseUrlRef}
            invalid={baseUrlInvalid}
            label="Base URL"
            onChange={(next) => {
              setBaseUrl(next);
              setFieldErrors((prev) => ({ ...prev, baseUrl: undefined }));
              clearApiError();
            }}
            placeholder="https://gateway.ai.cloudflare.com/v1/..."
            value={baseUrl}
          />
        ) : null}

        <AiModelIdField
          disabled={save.isPending}
          error={fieldErrors.model}
          helperText={`Enter the exact model identifier accepted by ${providerInfo.label}.`}
          inputRef={modelRef}
          onChange={(next) => {
            setModel(next);
            setFieldErrors((prev) => ({ ...prev, model: undefined }));
            clearApiError();
          }}
          placeholder={providerInfo.modelPlaceholder}
          value={model}
        />

        <AiApiKeyField
          disabled={save.isPending}
          error={fieldErrors.apiKey}
          helperText="Encrypted at rest and write-only. Drafts are sent directly to your chosen provider only when someone invokes the assistant."
          inputRef={apiKeyRef}
          invalid={apiKeyInvalid}
          label="API key"
          onChange={(next) => {
            setApiKey(next);
            setFieldErrors((prev) => ({ ...prev, apiKey: undefined }));
            clearApiError();
          }}
          placeholder={providerInfo.keyPlaceholder}
          value={apiKey}
        />

        {needsBaseUrl ? null : (
          <div className="border-t border-kumo-hairline pt-4">
            <button
              aria-expanded={showOptionalBaseUrl}
              className="inline-flex items-center gap-1.5 text-sm font-medium text-kumo-strong hover:text-kumo-default"
              onClick={() => {
                if (showOptionalBaseUrl) {
                  setShowOptionalBaseUrl(false);
                  setBaseUrl("");
                  setFieldErrors((prev) => ({ ...prev, baseUrl: undefined }));
                } else {
                  setShowOptionalBaseUrl(true);
                }
              }}
              type="button"
            >
              {showOptionalBaseUrl ? (
                <CaretDownIcon size={14} />
              ) : (
                <CaretRightIcon size={14} />
              )}
              <span>Custom base URL (optional)</span>
            </button>
            {showOptionalBaseUrl ? (
              <div className="mt-3">
                <AiBaseUrlField
                  disabled={save.isPending}
                  error={fieldErrors.baseUrl}
                  helperText={`Leave empty to use ${providerInfo.displayHost}, or enter an AI Gateway URL.`}
                  inputRef={baseUrlRef}
                  invalid={baseUrlInvalid}
                  label="Base URL"
                  onChange={(next) => {
                    setBaseUrl(next);
                    setFieldErrors((prev) => ({ ...prev, baseUrl: undefined }));
                    clearApiError();
                  }}
                  placeholder={providerInfo.defaultBaseUrl ?? ""}
                  value={baseUrl}
                />
              </div>
            ) : null}
          </div>
        )}
      </form>
    </SettingsSection>
  );
};

interface ConfiguredDraft {
  readonly baseUrl: string;
  readonly model: string;
}

const resolveActiveConfiguredError = (
  testError: Error | null,
  saveError: Error | null,
  toggling: boolean,
  providerLabel: string
) => {
  if (saveError !== null && !toggling) {
    return aiErrorBannerCopy(saveError, providerLabel, "save");
  }

  if (testError !== null) {
    return aiErrorBannerCopy(testError, providerLabel, "test");
  }

  return null;
};

const isEndpointApiKeyError = (
  fieldError: string | undefined,
  saveError: Error | null
) =>
  fieldError !== undefined ||
  (saveError !== null &&
    (isApiErrorTag(saveError, "InvalidIntegrationApiKey") ||
      isApiErrorTag(saveError, "CredentialsRequired")));

const ConfiguredApiKeyRow = ({
  keyHint,
  onOpenRotate,
  onTest,
  rotateButtonRef,
  testing,
  verifiedText,
}: {
  readonly keyHint: string | null;
  readonly onOpenRotate: () => void;
  readonly onTest: () => void;
  readonly rotateButtonRef: React.RefObject<HTMLButtonElement | null>;
  readonly testing: boolean;
  readonly verifiedText: string | null;
}) => (
  <div className="flex flex-col gap-2 border-b border-kumo-hairline pb-5">
    <div className="flex flex-wrap items-baseline justify-between gap-2">
      <span className="text-sm font-medium text-kumo-strong">API key</span>
      {verifiedText === null ? null : (
        <span className="text-xs text-kumo-subtle">{verifiedText}</span>
      )}
    </div>
    <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
      <div
        aria-label="Stored API key hint"
        className="flex h-9 min-w-0 items-center rounded-lg border border-kumo-line bg-kumo-recessed px-3 font-mono text-sm text-kumo-subtle select-none max-sm:h-11 sm:flex-1"
      >
        <span className="truncate">{keyHint ?? "••••••••"}</span>
      </div>
      <Button
        className="shrink-0 max-sm:h-11 max-sm:w-full max-sm:justify-center pointer-coarse:h-11"
        onClick={onOpenRotate}
        ref={rotateButtonRef}
        type="button"
        variant="secondary"
      >
        Rotate API key
      </Button>
      <BusyButton
        busy={testing}
        busyLabel="Testing…"
        className="shrink-0 max-sm:h-11 max-sm:w-full max-sm:justify-center pointer-coarse:h-11"
        onClick={onTest}
        type="button"
        variant="secondary"
      >
        Test connection
      </BusyButton>
    </div>
    <p className="text-sm text-kumo-subtle">
      Your key is sealed and write-only. Mailquilt never reveals a stored key
      after saving.
    </p>
  </div>
);

const ConfiguredStatusRow = ({
  enabled,
  onToggle,
  providerLabel,
  toggling,
  disabled,
}: {
  readonly disabled: boolean;
  readonly enabled: boolean;
  readonly onToggle: (checked: boolean) => void;
  readonly providerLabel: string;
  readonly toggling: boolean;
}) => {
  const switchId = useId();
  const labelId = `${switchId}-label`;

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-kumo-hairline pb-4">
      <div className="flex flex-wrap items-center gap-2.5">
        <span className="inline-flex items-center gap-2 text-sm font-medium text-kumo-strong">
          <QuiltStatusBlock tone={enabled ? "ok" : "slot-warn"} />
          <span>{enabled ? "Connected" : "Paused"}</span>
        </span>
        <SquareChip>{providerLabel}</SquareChip>
      </div>
      <div className="inline-flex items-center gap-2.5">
        <label
          className="text-sm text-kumo-subtle"
          htmlFor={switchId}
          id={labelId}
        >
          Enabled
        </label>
        <Switch
          aria-disabled={disabled || undefined}
          aria-labelledby={labelId}
          checked={enabled}
          id={switchId}
          onCheckedChange={onToggle}
          transitioning={toggling}
        />
      </div>
    </div>
  );
};

const ConfiguredAiWritingSection = ({
  headingRef,
  onOpenRemove,
  organization,
  removeButtonRef,
  status,
}: {
  readonly headingRef: React.RefObject<HTMLHeadingElement | null>;
  readonly onOpenRemove: () => void;
  readonly organization: Organization;
  readonly removeButtonRef: React.RefObject<HTMLButtonElement | null>;
  readonly status: AiWritingIntegrationStatus & {
    readonly model: string;
    readonly provider: AiWritingProvider;
  };
}) => {
  const save = useSaveAiWritingIntegration(organization.id);
  const testMutation = useTestAiWritingIntegration(organization.id);
  const toasts = useConfirmationToast();

  const problemToast = useProblemToast(
    "ai-writing-toggle",
    `${organization.id}:${status.enabled}`
  );

  const rotateDialog = useDialog();
  const rotateButtonRef = useRef<HTMLButtonElement>(null);
  const modelRef = useRef<HTMLInputElement>(null);
  const baseUrlRef = useRef<HTMLInputElement>(null);
  const newEndpointKeyRef = useRef<HTMLInputElement>(null);

  const formId = useId();

  const [toggling, setToggling] = useState(false);
  const [newEndpointApiKey, setNewEndpointApiKey] = useState("");

  const synced = useSyncedDraft<ConfiguredDraft>(
    {
      baseUrl: status.baseUrl ?? "",
      model: status.model,
    },
    {
      isEqual: (a, b) => a.model === b.model && a.baseUrl === b.baseUrl,
      resetKey: `${organization.id}:${status.provider}`,
    }
  );

  const [showOptionalBaseUrl, setShowOptionalBaseUrl] = useState(
    status.baseUrl !== null
  );

  const [fieldErrors, setFieldErrors] = useState<{
    readonly apiKey?: string | undefined;
    readonly baseUrl?: string | undefined;
    readonly model?: string | undefined;
  }>({});

  const providerInfo = AI_WRITING_PROVIDER_INFO[status.provider];
  const needsBaseUrl = providerInfo.requiresBaseUrl;

  const showBaseUrlField =
    needsBaseUrl || status.baseUrl !== null || showOptionalBaseUrl;

  const baseUrlChanged = synced.draft.baseUrl.trim() !== (status.baseUrl ?? "");

  const isDirty = synced.draft.model.trim() !== status.model || baseUrlChanged;

  const verifiedText = formatVerifiedAt(status.lastVerifiedAt);

  const resetFormErrors = () => {
    if (save.isError) {
      save.reset();
    }

    if (testMutation.isError) {
      testMutation.reset();
    }
  };

  const handleToggleEnabled = (checked: boolean) => {
    if (toggling || save.isPending) {
      return;
    }

    setToggling(true);
    save.mutate(
      {
        baseUrl: status.baseUrl,
        enabled: checked,
        model: status.model,
        provider: status.provider,
        verify: false,
      },
      {
        onError: (error) => {
          const copy = aiErrorBannerCopy(error, providerInfo.label, "save");

          save.reset();
          problemToast.show({
            description: copy.description,
            title: copy.title,
          });
        },
        onSettled: () => {
          setToggling(false);
        },
        onSuccess: (saved) => {
          toasts.add({
            title: saved.enabled
              ? "Enabled AI writing assistant"
              : "Paused AI writing assistant",
          });
        },
      }
    );
  };

  const handleTestConnection = () => {
    if (testMutation.isPending) {
      return;
    }

    if (save.isError) {
      save.reset();
    }

    testMutation.mutate(
      {},
      {
        onSuccess: () => {
          toasts.add({
            title: `Verified ${providerInfo.label} connection`,
          });
        },
      }
    );
  };

  const handleSaveChanges = (event: React.FormEvent) => {
    event.preventDefault();

    if (!isDirty || save.isPending) {
      return;
    }

    const modelError = validateModelInput(synced.draft.model);

    const baseUrlError = validateBaseUrlInput(
      synced.draft.baseUrl,
      needsBaseUrl
    );

    const apiKeyError = baseUrlChanged
      ? validateApiKeyInput(newEndpointApiKey, providerInfo.label)
      : undefined;

    if (
      modelError !== undefined ||
      baseUrlError !== undefined ||
      apiKeyError !== undefined
    ) {
      setFieldErrors({
        apiKey: apiKeyError,
        baseUrl: baseUrlError,
        model: modelError,
      });

      if (modelError !== undefined) {
        modelRef.current?.focus();
      } else if (baseUrlError === undefined) {
        newEndpointKeyRef.current?.focus();
      } else {
        baseUrlRef.current?.focus();
      }

      return;
    }

    const decodedModel = Schema.decodeSync(AiWritingModelId)(
      synced.draft.model
    );

    const trimmedBaseUrl = synced.draft.baseUrl.trim();

    const decodedBaseUrl =
      trimmedBaseUrl === ""
        ? null
        : Schema.decodeSync(AiWritingBaseUrl)(trimmedBaseUrl);

    setFieldErrors({});

    if (testMutation.isError) {
      testMutation.reset();
    }

    save.mutate(
      {
        apiKey: baseUrlChanged ? newEndpointApiKey.trim() : undefined,
        baseUrl: decodedBaseUrl,
        enabled: status.enabled,
        model: decodedModel,
        provider: status.provider,
        verify: baseUrlChanged,
      },
      {
        onSuccess: (saved) => {
          setNewEndpointApiKey("");
          synced.markSaved({
            baseUrl: saved.baseUrl ?? "",
            model: saved.model ?? decodedModel,
          });
          toasts.add({ title: "Saved AI writing settings" });
        },
      }
    );
  };

  const activeError = resolveActiveConfiguredError(
    testMutation.isError ? testMutation.error : null,
    save.isError ? save.error : null,
    toggling,
    providerInfo.label
  );

  return (
    <>
      <SettingsSection
        about="Use your own API key to enable optional writing help inside visual editors."
        footer={
          <>
            <Button
              className="text-kumo-danger max-sm:h-11 max-sm:w-full max-sm:justify-center max-sm:text-base sm:mr-auto pointer-coarse:h-11 pointer-coarse:text-base"
              onClick={onOpenRemove}
              ref={removeButtonRef}
              type="button"
              variant="secondary"
            >
              Remove key
            </Button>
            <BusyButton
              busy={save.isPending && !toggling}
              busyLabel="Saving…"
              disabled={!isDirty || toggling}
              form={formId}
              type="submit"
              variant="primary"
            >
              Save changes
            </BusyButton>
          </>
        }
        headingRef={headingRef}
        title="AI writing assistant"
      >
        <div className="flex flex-col gap-5">
          {activeError === null ? null : (
            <Banner
              description={activeError.description}
              icon={<WarningCircleIcon />}
              role="alert"
              title={activeError.title}
              variant="error"
            />
          )}

          <ConfiguredStatusRow
            disabled={toggling || save.isPending}
            enabled={status.enabled}
            onToggle={handleToggleEnabled}
            providerLabel={providerInfo.label}
            toggling={toggling}
          />

          <ConfiguredApiKeyRow
            keyHint={status.keyHint}
            onOpenRotate={() => rotateDialog.setOpen(true)}
            onTest={handleTestConnection}
            rotateButtonRef={rotateButtonRef}
            testing={testMutation.isPending}
            verifiedText={verifiedText}
          />

          <form
            className="flex flex-col gap-4"
            id={formId}
            noValidate
            onSubmit={handleSaveChanges}
          >
            <AiModelIdField
              disabled={save.isPending}
              error={fieldErrors.model}
              helperText="Used for inline copy rewrites, draft edits, and auto-fixes across Campaign Studio and Templates."
              inputRef={modelRef}
              onChange={(next) => {
                synced.setDraft((prev) => ({ ...prev, model: next }));
                setFieldErrors((prev) => ({ ...prev, model: undefined }));
                resetFormErrors();
              }}
              placeholder={providerInfo.modelPlaceholder}
              value={synced.draft.model}
            />

            {showBaseUrlField ? (
              <AiBaseUrlField
                disabled={save.isPending}
                error={fieldErrors.baseUrl}
                helperText={
                  needsBaseUrl
                    ? "OpenAI-compatible endpoint URL for your gateway or local runner."
                    : `Leave empty to use ${providerInfo.displayHost}, or enter an AI Gateway URL.`
                }
                inputRef={baseUrlRef}
                invalid={fieldErrors.baseUrl !== undefined}
                label={needsBaseUrl ? "Base URL" : "Base URL (optional)"}
                onChange={(next) => {
                  synced.setDraft((prev) => ({ ...prev, baseUrl: next }));
                  setFieldErrors((prev) => ({
                    ...prev,
                    apiKey: undefined,
                    baseUrl: undefined,
                  }));
                  resetFormErrors();
                }}
                placeholder={
                  providerInfo.defaultBaseUrl ??
                  "https://gateway.ai.cloudflare.com/v1/..."
                }
                value={synced.draft.baseUrl}
              />
            ) : (
              <div>
                <button
                  aria-expanded={false}
                  className="inline-flex items-center gap-1.5 text-sm font-medium text-kumo-strong hover:text-kumo-default"
                  onClick={() => setShowOptionalBaseUrl(true)}
                  type="button"
                >
                  <CaretRightIcon size={14} />
                  <span>Custom base URL (optional)</span>
                </button>
              </div>
            )}

            {baseUrlChanged ? (
              <AiApiKeyField
                disabled={save.isPending}
                error={fieldErrors.apiKey}
                helperText="Changing the base URL requires entering an API key. Mailquilt verifies it before saving and never sends a stored key to a different endpoint."
                inputRef={newEndpointKeyRef}
                invalid={isEndpointApiKeyError(
                  fieldErrors.apiKey,
                  save.isError ? save.error : null
                )}
                label="API key for new base URL"
                onChange={(next) => {
                  setNewEndpointApiKey(next);
                  setFieldErrors((prev) => ({ ...prev, apiKey: undefined }));
                  resetFormErrors();
                }}
                placeholder={providerInfo.keyPlaceholder}
                value={newEndpointApiKey}
              />
            ) : null}
          </form>

          <p className="text-sm text-pretty text-kumo-subtle">
            Prompts and selected email blocks go directly to{" "}
            {providerHostCopy(status.provider, status.baseUrl)} under your own
            account. Remove the key to hide all AI controls immediately.
          </p>
        </div>
      </SettingsSection>

      <RotateAiKeyDialog
        baseUrl={status.baseUrl}
        finalFocus={rotateButtonRef}
        key={rotateDialog.key}
        model={status.model}
        onExited={rotateDialog.handleExited}
        onOpenChange={rotateDialog.handleOpenChange}
        onRotated={resetFormErrors}
        open={rotateDialog.open}
        organization={organization}
        provider={status.provider}
      />
    </>
  );
};

/**
 * Settings -> AI & agents -> AI writing assistant section (#922).
 * Allows admins/owners to connect, test, toggle, rotate, or remove an
 * optional AI writing provider key; members see a calm read-only status summary.
 */
export const AiWritingSection = ({
  organization,
}: {
  readonly organization: Organization;
}) => {
  const canManage = hasRole(organization.role, "admin");
  const statusQuery = useAiWritingIntegration(organization.id);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const removeButtonRef = useRef<HTMLButtonElement>(null);
  const pendingConnectFocusRef = useRef(false);
  const removeDialog = useDialog();

  const [lastRemoveProviderLabel, setLastRemoveProviderLabel] = useState(
    AI_WRITING_PROVIDER_INFO.openrouter.label
  );

  const isConfigured =
    statusQuery.data !== undefined &&
    statusQuery.data.configured &&
    statusQuery.data.provider !== null &&
    statusQuery.data.model !== null;

  useEffect(() => {
    if (!pendingConnectFocusRef.current || !isConfigured) {
      return;
    }

    pendingConnectFocusRef.current = false;
    headingRef.current?.focus();
  }, [isConfigured]);

  if (loadingFirstTime(statusQuery)) {
    return (
      <SettingsSection
        about="Connect an OpenRouter, OpenAI, Anthropic, Gemini, or OpenAI-compatible API key for optional writing help in visual editors."
        title="AI writing assistant"
      >
        <div className="flex justify-center py-6">
          <output aria-label="Loading AI writing settings">
            <PatchLoader />
          </output>
        </div>
      </SettingsSection>
    );
  }

  if (failedWithoutRealData(statusQuery) || statusQuery.data === undefined) {
    return (
      <SettingsSection
        about="Connect an OpenRouter, OpenAI, Anthropic, Gemini, or OpenAI-compatible API key for optional writing help in visual editors."
        title="AI writing assistant"
      >
        <TableRegion label="AI writing assistant">
          <LoadFailed
            onRetry={() => {
              void statusQuery.refetch();
            }}
            retrying={statusQuery.isFetching}
            title="AI writing settings didn’t load"
          />
        </TableRegion>
      </SettingsSection>
    );
  }

  const status = statusQuery.data;

  if (!canManage) {
    return <MemberAiWritingSection status={status} />;
  }

  const configured =
    status.configured && status.provider !== null && status.model !== null;

  const removeProviderLabel = configured
    ? AI_WRITING_PROVIDER_INFO[status.provider].label
    : lastRemoveProviderLabel;

  return (
    <>
      {configured ? (
        <ConfiguredAiWritingSection
          headingRef={headingRef}
          onOpenRemove={() => {
            setLastRemoveProviderLabel(removeProviderLabel);
            removeDialog.setOpen(true);
          }}
          organization={organization}
          removeButtonRef={removeButtonRef}
          status={{
            ...status,
            model: status.model,
            provider: status.provider,
          }}
        />
      ) : (
        <UnconfiguredAiWritingSection
          headingRef={headingRef}
          onConnectError={() => {
            pendingConnectFocusRef.current = false;
          }}
          onConnectStart={() => {
            pendingConnectFocusRef.current = true;
          }}
          organization={organization}
        />
      )}

      <RemoveAiKeyDialog
        finalFocus={removeButtonRef}
        key={removeDialog.key}
        onExited={() => {
          removeDialog.handleExited();

          if (removeButtonRef.current?.isConnected !== true) {
            headingRef.current?.focus();
          }
        }}
        onOpenChange={removeDialog.handleOpenChange}
        onRemoved={() => {
          pendingConnectFocusRef.current = false;
        }}
        open={removeDialog.open}
        organization={organization}
        providerLabel={removeProviderLabel}
      />
    </>
  );
};
