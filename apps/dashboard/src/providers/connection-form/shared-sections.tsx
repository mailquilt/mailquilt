import { Banner, Checkbox, LinkButton } from "@cloudflare/kumo";
import type { AnyFieldApi } from "@tanstack/react-form";
import { Schema } from "effect";
import { useEffect, useId, useRef } from "react";

import { isApiErrorTag } from "../../api-errors.ts";
import { LabeledSelect } from "../../audience/labeled-select.tsx";
import { RecentSignInErrorBanner } from "../../auth/recent-sign-in-notice.tsx";
import { useFieldError } from "../../forms/field-error.tsx";
import { CardRadioGroup, Radio } from "../../layout/radio.tsx";
import { SettingsSection } from "../../layout/settings-section.tsx";
import type { DiscoveredSendingDomain } from "../provider-assistants.tsx";
import { SES_REGIONS, sesRegionLabel } from "../ses-regions.ts";
import {
  ACCOUNT_EMAIL_PROVIDER_NAME,
  AccessKeySchema,
  FIELD,
  PROVIDERS,
  ProviderSchema,
  regionDescription,
  SignInSchema,
} from "./types-and-validation.ts";
import type { Provider } from "./types-and-validation.ts";

export const Part = ({
  about,
  children,
  nested,
  title,
}: {
  about: string;
  children: React.ReactNode;
  nested: boolean;
  title: string;
}) =>
  nested ? (
    <div className="flex flex-col gap-5">{children}</div>
  ) : (
    <SettingsSection about={about} title={title}>
      {children}
    </SettingsSection>
  );

export const SignInChoice = ({
  field,
  saved,
}: {
  field: AnyFieldApi;
  saved: boolean;
}) => {
  const { message, submissions } = useFieldError(field);
  const errorId = useId();

  if (!saved) {
    return (
      <Checkbox
        checked={field.state.value === "none"}
        label="This server doesn’t need a sign-in"
        onCheckedChange={(checked) =>
          field.handleChange(checked ? "none" : "new")
        }
      />
    );
  }

  return (
    <fieldset
      aria-describedby={message === undefined ? undefined : errorId}
      className="m-0 flex min-w-0 flex-col gap-2 border-0 p-0"
    >
      <Radio.Group
        legend="Username and password"
        name={field.name}
        onValueChange={(value) =>
          field.handleChange(Schema.decodeUnknownSync(SignInSchema)(value))
        }
        value={field.state.value}
      >
        <Radio.Item label="Keep the saved ones" value="keep" />
        <Radio.Item label="Enter new ones" value="new" />
        <Radio.Item label="This server doesn’t need a sign-in" value="none" />
      </Radio.Group>
      {message === undefined ? null : (
        <p
          className="text-sm text-kumo-danger"
          id={errorId}
          key={submissions}
          role="alert"
        >
          {message}
        </p>
      )}
    </fieldset>
  );
};

export const SavedSecretChoice = ({
  field,
  legend,
}: {
  field: AnyFieldApi;
  legend: string;
}) => {
  const { message, submissions } = useFieldError(field);
  const errorId = useId();

  return (
    <fieldset
      aria-describedby={message === undefined ? undefined : errorId}
      className="m-0 flex min-w-0 flex-col gap-2 border-0 p-0"
    >
      <Radio.Group
        legend={legend}
        name={field.name}
        onValueChange={(value) =>
          field.handleChange(Schema.decodeUnknownSync(AccessKeySchema)(value))
        }
        value={field.state.value}
      >
        <Radio.Item label="Keep the saved one" value="keep" />
        <Radio.Item label="Enter a new one" value="new" />
      </Radio.Group>
      {message === undefined ? null : (
        <p
          className="text-sm text-kumo-danger"
          id={errorId}
          key={submissions}
          role="alert"
        >
          {message}
        </p>
      )}
    </fieldset>
  );
};

export const RegionField = ({
  disabled = false,
  field,
}: {
  disabled?: boolean;
  field: AnyFieldApi;
}) => {
  const { error } = useFieldError(field);
  const region = String(field.state.value);

  return (
    <LabeledSelect
      className={FIELD}
      description={
        error === undefined ? regionDescription(disabled) : undefined
      }
      disabled={disabled}
      error={error}
      label="Region"
      name={field.name}
      onValueChange={(value) => {
        if (!disabled) {
          field.handleChange(String(value ?? ""));
        }
      }}
      placeholder="Choose a Region"
      renderValue={() =>
        region === "" ? "Choose a Region" : sesRegionLabel(region)
      }
      value={region === "" ? null : region}
    >
      {SES_REGIONS.map((option) => (
        <LabeledSelect.Option key={option.code} value={option.code}>
          {option.name}, {option.code}
        </LabeledSelect.Option>
      ))}
    </LabeledSelect>
  );
};

export const AutoAddDomainOption = ({
  checked,
  discoveredDomain,
  fromEmail,
  onCheckedChange,
}: {
  checked: boolean;
  discoveredDomain?: DiscoveredSendingDomain | undefined;
  fromEmail: string;
  onCheckedChange?: ((checked: boolean) => void) | undefined;
}) => {
  if (discoveredDomain === undefined || onCheckedChange === undefined) {
    return null;
  }

  const email = fromEmail.trim().toLowerCase();
  const atIndex = email.lastIndexOf("@");

  if (atIndex === -1 || email.slice(atIndex + 1) !== discoveredDomain.domain) {
    return null;
  }

  return (
    <div className="rounded-xl bg-kumo-elevated px-4 py-3 ring ring-kumo-hairline">
      <Checkbox
        checked={checked}
        label={`Also add ${discoveredDomain.domain} to Domains with its ${discoveredDomain.dkimSelectors.length} discovered DKIM ${discoveredDomain.dkimSelectors.length === 1 ? "selector" : "selectors"}`}
        onCheckedChange={(value) => onCheckedChange(Boolean(value))}
      />
    </div>
  );
};

export const useFocusOnRequest = (
  request: number,
  containerRef: React.RefObject<HTMLDivElement | null>
) => {
  const handled = useRef(0);

  useEffect(() => {
    if (request === handled.current) {
      return;
    }

    handled.current = request;

    const target = containerRef.current?.querySelector<HTMLElement>(
      '[role="combobox"], input[type="radio"]:checked, button'
    );

    target?.focus();
  }, [containerRef, request]);
};

export const CancelAction = ({
  href,
  onClick,
}: {
  href?: string | undefined;
  onClick?: (() => void) | undefined;
}) =>
  href === undefined ? null : (
    <LinkButton href={href} onClick={onClick} variant="secondary">
      Cancel
    </LinkButton>
  );

export const FailureBanner = ({
  error,
  message,
}: {
  error?: Error | null | undefined;
  message: string | undefined;
}) => {
  if (message === undefined) {
    return null;
  }

  return isApiErrorTag(error, "RecentSignInRequired") ? (
    <RecentSignInErrorBanner message={message} />
  ) : (
    <Banner className="w-full" role="alert" title={message} variant="error" />
  );
};

export const WebhookResetWarning = ({
  secretLabel,
}: {
  secretLabel: string;
}) => (
  <output className="block">
    <Banner
      description={`Saving this change resets webhook registration and clears any saved ${secretLabel}. Re-verify setup in Bounces and complaints after saving so bounces and spam complaints keep being tracked.`}
      title="Webhook registration will reset"
      variant="alert"
    />
  </output>
);

export const WebhookSetupPart = ({
  children,
  nested,
  show,
}: {
  children: React.ReactNode;
  nested: boolean;
  show: boolean;
}) =>
  show ? (
    <Part
      about="Keep your sender reputation clean by suppressing addresses that bounce or complain."
      nested={nested}
      title="Bounces and complaints"
    >
      {children}
    </Part>
  ) : null;

export const OptionalBlock = ({
  children,
  when,
}: {
  children: React.ReactNode;
  when: boolean;
}) => (when ? children : null);

export const ProviderPickerControl = ({
  field,
  named,
  onSelect,
}: {
  field: AnyFieldApi;
  named: boolean;
  onSelect: (value: string | null | undefined) => void;
}) => {
  const currentProvider = Schema.decodeUnknownSync(ProviderSchema)(
    field.state.value
  );

  if (named) {
    return (
      <div className="flex flex-col gap-3">
        <CardRadioGroup onValueChange={onSelect} value={currentProvider}>
          <Radio.Legend className="sr-only">Provider</Radio.Legend>
          {PROVIDERS.map((option) => (
            <Radio.Item
              description={option.description}
              key={option.value}
              label={
                option.quietCue === null ? (
                  <span className="font-medium text-kumo-strong">
                    {option.label}
                  </span>
                ) : (
                  <span className="flex w-full flex-wrap items-center justify-between gap-2">
                    <span className="font-medium text-kumo-strong">
                      {option.label}
                    </span>
                    <span className="text-xs font-medium text-kumo-subtle">
                      {option.quietCue}
                    </span>
                  </span>
                )
              }
              value={option.value}
            />
          ))}
        </CardRadioGroup>
        {currentProvider === "ses" ? (
          <p className="text-sm text-pretty text-kumo-subtle">
            <strong className="font-medium text-kumo-strong">
              Still in AWS SES sandbox?
            </strong>{" "}
            Connect now to send test emails to your own verified address. Need
            to test in 60 seconds without AWS? Pick Lettermint (EU) or Postmark
            and switch later.
          </p>
        ) : null}
      </div>
    );
  }

  return (
    <CardRadioGroup onValueChange={onSelect} value={currentProvider}>
      <Radio.Legend className="sr-only">Provider</Radio.Legend>
      {PROVIDERS.map((option) => (
        <Radio.Item
          description={option.systemMailerDescription}
          key={option.value}
          label={option.label}
          value={option.value}
        />
      ))}
    </CardRadioGroup>
  );
};

export const AccountEmailsShortcutSection = ({
  checked,
  children,
  fromEmailField,
  onCheckedChange,
  provider,
}: {
  readonly checked: boolean;
  readonly children: React.ReactNode;
  readonly fromEmailField: React.ReactNode;
  readonly onCheckedChange: (checked: boolean) => void;
  readonly provider: Provider;
}) => {
  const hintId = useId();

  return (
    <SettingsSection
      about="Applies to this entire Mailquilt instance. Account emails aren’t configured yet."
      title="Account emails"
    >
      <div className="flex flex-col gap-1.5">
        <Checkbox
          aria-describedby={hintId}
          checked={checked}
          label="Also use these credentials for Account emails"
          onCheckedChange={(next) => onCheckedChange(Boolean(next))}
        />
        <p
          className="pl-6 text-sm leading-5 text-pretty text-kumo-subtle"
          id={hintId}
        >
          Also saves this {ACCOUNT_EMAIL_PROVIDER_NAME[provider]} connection for
          Account emails (password resets, campaign pause alerts, and team
          invitations). Change anytime in Instance settings.
        </p>
        {checked ? fromEmailField : null}
      </div>
      {children}
    </SettingsSection>
  );
};
