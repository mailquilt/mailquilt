import { Banner, InputGroup } from "@cloudflare/kumo";
import {
  KitApiKeyInput,
  ListmonkApiTokenInput,
  ListmonkBaseUrl,
  ListmonkUsername,
  MailchimpApiKeyInput,
  normalizeLiveImportSourceName,
} from "@repo/domain";
import type {
  ContactImport,
  LiveImportListsRequest,
  LiveImportPlatform,
  LiveImportPullRequest,
  LiveImportSource,
  Organization,
} from "@repo/domain";
import { useForm } from "@tanstack/react-form";
import { Redacted, Schema } from "effect";
import { useEffect, useId, useMemo, useRef, useState } from "react";

import { FormField } from "../../../forms/form-field.tsx";
import { submitForm } from "../../../forms/submit-form.ts";
import { EyeIcon, EyeSlashIcon } from "../../../icons/icons.tsx";
import { BusyButton } from "../../../layout/busy-button.tsx";
import { SearchablePicker } from "../../../layout/searchable-picker.tsx";
import type { SearchablePickerOption } from "../../../layout/searchable-picker.tsx";
import { formatCount } from "../../format.ts";
import {
  useListLiveImportSources,
  usePullLiveContactImport,
} from "../contact-imports-api.ts";
import { liveImportErrorMessage } from "./shared.tsx";

const validateMailchimpKey = Schema.toStandardSchemaV1(MailchimpApiKeyInput);
const validateKitKey = Schema.toStandardSchemaV1(KitApiKeyInput);
const validateListmonkUrl = Schema.toStandardSchemaV1(ListmonkBaseUrl);
const validateListmonkUser = Schema.toStandardSchemaV1(ListmonkUsername);
const validateListmonkToken = Schema.toStandardSchemaV1(ListmonkApiTokenInput);

interface CredentialValues {
  readonly apiKey: string;
  readonly apiToken: string;
  readonly baseUrl: string;
  readonly username: string;
}

const sourceGroupFor = (
  platform: LiveImportPlatform,
  kind: LiveImportSource["kind"]
) => {
  if (platform !== "kit") {
    return;
  }

  if (kind === "form") {
    return "Forms";
  }

  if (kind === "tag") {
    return "Tags";
  }

  return "All";
};

const sourceDetailFor = (source: LiveImportSource) => {
  if (source.memberCount !== null) {
    return `${formatCount(source.memberCount)} ${source.memberCount === 1 ? "contact" : "contacts"}`;
  }

  if (source.kind === "form") {
    return "Form";
  }

  if (source.kind === "tag") {
    return "Tag";
  }

  if (source.kind === "all") {
    return "Every subscriber status";
  }
};

const sourceFieldLabelFor = (platform: LiveImportPlatform) => {
  if (platform === "mailchimp") {
    return "Audience to pull";
  }

  if (platform === "kit") {
    return "Subscribers to pull";
  }

  return "List to pull";
};

const buildListsRequest = (
  platform: LiveImportPlatform,
  values: CredentialValues
) => {
  if (platform === "mailchimp") {
    return {
      apiKey: Redacted.make(values.apiKey.trim()),
      platform: "mailchimp" as const,
    } satisfies LiveImportListsRequest;
  }

  if (platform === "kit") {
    return {
      apiKey: Redacted.make(values.apiKey.trim()),
      platform: "kit" as const,
    } satisfies LiveImportListsRequest;
  }

  return {
    apiToken: Redacted.make(values.apiToken.trim()),
    baseUrl: values.baseUrl.trim(),
    platform: "listmonk" as const,
    username: values.username.trim(),
  } satisfies LiveImportListsRequest;
};

const buildPullRequest = (
  platform: LiveImportPlatform,
  values: CredentialValues,
  source: LiveImportSource
) => {
  const normalizedName = normalizeLiveImportSourceName(source.name);
  const sourceName = normalizedName === "" ? undefined : normalizedName;

  if (platform === "mailchimp") {
    return (
      sourceName === undefined
        ? {
            apiKey: Redacted.make(values.apiKey.trim()),
            platform: "mailchimp" as const,
            sourceId: source.id,
          }
        : {
            apiKey: Redacted.make(values.apiKey.trim()),
            platform: "mailchimp" as const,
            sourceId: source.id,
            sourceName,
          }
    ) satisfies LiveImportPullRequest;
  }

  if (platform === "kit") {
    return (
      sourceName === undefined
        ? {
            apiKey: Redacted.make(values.apiKey.trim()),
            platform: "kit" as const,
            sourceId: source.id,
          }
        : {
            apiKey: Redacted.make(values.apiKey.trim()),
            platform: "kit" as const,
            sourceId: source.id,
            sourceName,
          }
    ) satisfies LiveImportPullRequest;
  }

  return (
    sourceName === undefined
      ? {
          apiToken: Redacted.make(values.apiToken.trim()),
          baseUrl: values.baseUrl.trim(),
          platform: "listmonk" as const,
          sourceId: source.id,
          username: values.username.trim(),
        }
      : {
          apiToken: Redacted.make(values.apiToken.trim()),
          baseUrl: values.baseUrl.trim(),
          platform: "listmonk" as const,
          sourceId: source.id,
          sourceName,
          username: values.username.trim(),
        }
  ) satisfies LiveImportPullRequest;
};

/**
 * Ephemeral live-API pull panel for Mailchimp, Kit v4, and listmonk.
 * Credentials stay in local component state only for the current request,
 * discover selectable remote lists, and pull contacts directly into Step 2's
 * staged `contact_imports` pipeline.
 */
export const LiveImportPanel = ({
  onBusyChange,
  onPulled,
  organization,
  platform,
}: {
  readonly onBusyChange?: (busy: boolean) => void;
  readonly onPulled: (job: ContactImport) => void;
  readonly organization: Organization;
  readonly platform: LiveImportPlatform;
}) => {
  const listSources = useListLiveImportSources(organization.id);
  const pullImport = usePullLiveContactImport(organization.id);
  const sourceLabelId = useId();
  const sourcePickerRef = useRef<HTMLButtonElement>(null);

  const [secretVisible, setSecretVisible] = useState(false);

  const [fetched, setFetched] = useState<
    | {
        readonly credentials: CredentialValues;
        readonly lists: readonly LiveImportSource[];
      }
    | undefined
  >();

  const [selectedSourceId, setSelectedSourceId] = useState<
    string | undefined
  >();

  const busy = listSources.isPending || pullImport.isPending;

  useEffect(() => {
    onBusyChange?.(busy);

    return () => {
      onBusyChange?.(false);
    };
  }, [busy, onBusyChange]);

  useEffect(() => {
    if (fetched !== undefined && fetched.lists.length > 0) {
      sourcePickerRef.current?.focus();
    }
  }, [fetched]);

  const form = useForm({
    defaultValues: {
      apiKey: "",
      apiToken: "",
      baseUrl: "",
      username: "",
    } satisfies CredentialValues,
    onSubmit: async ({ value }) => {
      if (busy) {
        return;
      }

      if (pullImport.isError) {
        pullImport.reset();
      }

      const payload = buildListsRequest(platform, value);

      try {
        const response = await listSources.mutateAsync(payload);

        setFetched({
          credentials: value,
          lists: response.lists,
        });
        setSelectedSourceId(response.lists[0]?.id);
      } catch {
        setFetched(undefined);
        setSelectedSourceId(undefined);
      }
    },
  });

  const invalidateFetched = () => {
    if (fetched !== undefined) {
      setFetched(undefined);
      setSelectedSourceId(undefined);
    }

    if (listSources.isError) {
      listSources.reset();
    }

    if (pullImport.isError) {
      pullImport.reset();
    }
  };

  const pickerOptions = useMemo<readonly SearchablePickerOption[]>(
    () =>
      (fetched?.lists ?? []).map((item) => ({
        detail: sourceDetailFor(item),
        group: sourceGroupFor(platform, item.kind),
        id: item.id,
        label: item.name,
      })),
    [fetched, platform]
  );

  const selectedSource = fetched?.lists.find(
    (item) => item.id === selectedSourceId
  );

  let serverError: string | undefined;

  if (listSources.isError) {
    serverError = liveImportErrorMessage(listSources.error, "lists");
  } else if (pullImport.isError) {
    serverError = liveImportErrorMessage(pullImport.error, "pull");
  }

  const handlePull = () => {
    if (busy || fetched === undefined || selectedSource === undefined) {
      return;
    }

    pullImport.mutate(
      buildPullRequest(platform, fetched.credentials, selectedSource),
      {
        onSuccess: (job) => {
          onPulled(job);
        },
      }
    );
  };

  const toggleButton = (
    <InputGroup.Button
      aria-label={platform === "listmonk" ? "Show API token" : "Show API key"}
      aria-pressed={secretVisible}
      disabled={busy}
      onClick={() => setSecretVisible((current) => !current)}
      variant="ghost"
    >
      {secretVisible ? (
        <EyeSlashIcon aria-hidden="true" className="size-4" />
      ) : (
        <EyeIcon aria-hidden="true" className="size-4" />
      )}
    </InputGroup.Button>
  );

  return (
    <div className="flex flex-col gap-5">
      {serverError === undefined ? null : (
        <Banner role="alert" title={serverError} variant="error" />
      )}

      <form
        className="flex flex-col gap-4"
        noValidate
        onChange={invalidateFetched}
        onSubmit={(event) => {
          submitForm(event, form);
        }}
      >
        {platform === "mailchimp" ? (
          <form.Field
            name="apiKey"
            validators={{ onSubmit: validateMailchimpKey }}
          >
            {(field) => (
              <FormField
                addon={toggleButton}
                autoComplete="off"
                description="Used once and never stored. Ends with your datacenter suffix, such as -us14."
                disabled={busy}
                field={field}
                label="Mailchimp API key"
                placeholder="xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx-us14"
                required
                type={secretVisible ? "text" : "password"}
              />
            )}
          </form.Field>
        ) : null}

        {platform === "kit" ? (
          <form.Field name="apiKey" validators={{ onSubmit: validateKitKey }}>
            {(field) => (
              <FormField
                addon={toggleButton}
                autoComplete="off"
                description="Used once and never stored. Create a v4 API key in Kit under Settings > Developer."
                disabled={busy}
                field={field}
                label="Kit v4 API key"
                placeholder="kit_…"
                required
                type={secretVisible ? "text" : "password"}
              />
            )}
          </form.Field>
        ) : null}

        {platform === "listmonk" ? (
          <>
            <form.Field
              name="baseUrl"
              validators={{ onSubmit: validateListmonkUrl }}
            >
              {(field) => (
                <FormField
                  autoComplete="off"
                  description="Must use https://. Private and local network addresses are blocked when restricted."
                  disabled={busy}
                  field={field}
                  label="listmonk HTTPS URL"
                  placeholder="https://lists.example.com"
                  required
                  type="url"
                />
              )}
            </form.Field>
            <form.Field
              name="username"
              validators={{ onSubmit: validateListmonkUser }}
            >
              {(field) => (
                <FormField
                  autoComplete="off"
                  description="API username with read access to lists and subscribers."
                  disabled={busy}
                  field={field}
                  label="API username"
                  placeholder="api-user"
                  required
                />
              )}
            </form.Field>
            <form.Field
              name="apiToken"
              validators={{ onSubmit: validateListmonkToken }}
            >
              {(field) => (
                <FormField
                  addon={toggleButton}
                  autoComplete="off"
                  description="Used once and never stored."
                  disabled={busy}
                  field={field}
                  label="API token"
                  placeholder="Paste API token"
                  required
                  type={secretVisible ? "text" : "password"}
                />
              )}
            </form.Field>
          </>
        ) : null}

        <div className="flex flex-wrap items-center gap-3">
          <BusyButton
            busy={listSources.isPending}
            busyLabel="Fetching lists…"
            className="max-sm:h-11 max-sm:w-full max-sm:justify-center pointer-coarse:h-11"
            disabled={pullImport.isPending}
            type="submit"
            variant={fetched === undefined ? "primary" : "secondary"}
          >
            {fetched === undefined ? "Fetch lists" : "Refresh lists"}
          </BusyButton>
        </div>
      </form>

      {fetched === undefined ? null : (
        <div className="flex flex-col gap-4 border-t border-kumo-hairline pt-5">
          {fetched.lists.length === 0 ? (
            <Banner
              title="No lists were found for this account."
              variant="alert"
            />
          ) : (
            <>
              <div className="flex flex-col gap-1.5">
                <span
                  className="text-sm font-medium text-kumo-strong"
                  id={sourceLabelId}
                >
                  {sourceFieldLabelFor(platform)}
                </span>
                <SearchablePicker
                  aria-labelledby={sourceLabelId}
                  contentClassName="w-[min(24rem,calc(100vw-2rem))]"
                  disabled={busy}
                  emptyMessage="No matching lists."
                  itemPlural="lists"
                  itemSingular="list"
                  label={sourceFieldLabelFor(platform)}
                  mode="single"
                  onSelect={(id) => {
                    setSelectedSourceId(id);

                    if (pullImport.isError) {
                      pullImport.reset();
                    }
                  }}
                  options={pickerOptions}
                  searchPlaceholder="Filter lists…"
                  triggerClassName="w-full max-sm:h-11 pointer-coarse:h-11"
                  triggerDataEmpty={selectedSource === undefined}
                  triggerRef={sourcePickerRef}
                  triggerValue={selectedSource?.name ?? "Choose a list"}
                  value={selectedSourceId}
                />
              </div>

              <div className="flex flex-col gap-2">
                <BusyButton
                  busy={pullImport.isPending}
                  busyLabel="Pulling contacts…"
                  className="w-fit max-sm:h-11 max-sm:w-full max-sm:justify-center pointer-coarse:h-11"
                  disabled={
                    listSources.isPending || selectedSource === undefined
                  }
                  onClick={handlePull}
                  type="button"
                  variant="primary"
                >
                  Pull into staged import
                </BusyButton>
                <p className="text-xs text-kumo-subtle">
                  Pulls up to 100,000 contacts (10 MB) into Step 2 for column
                  mapping and consent review before importing anything.
                </p>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
};
