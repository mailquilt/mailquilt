import { Banner, Button, LinkButton, Switch } from "@cloudflare/kumo";
import {
  SignupFormButtonLabel,
  SignupFormConsentText,
  SignupFormDescription,
  SignupFormFieldLabel,
  SignupFormFieldsSchema,
  SignupFormHeading,
  SignupFormRedirectUrl,
  SignupFormSlug,
  SignupFormSuccessMessage,
} from "@repo/domain";
import type {
  ContactField,
  List,
  ListId,
  Organization,
  SignupForm,
  SignupFormFieldConfig,
  SignupFormSpamProtection,
} from "@repo/domain";
import { useForm } from "@tanstack/react-form";
import { Option, Result, Schema, SchemaTransformation } from "effect";
import { useEffect, useId, useMemo, useRef, useState } from "react";

import { isApiErrorTag, matchApiError } from "../../api-errors.ts";
import { loadingFirstTime } from "../../api.ts";
import { FormField } from "../../forms/form-field.tsx";
import { submitForm } from "../../forms/submit-form.ts";
import { useSyncedDraft } from "../../forms/use-synced-draft.ts";
import { CopyIcon } from "../../icons/icons.tsx";
import { BusyButton } from "../../layout/busy-button.tsx";
import { CopyableUrlRow } from "../../layout/copyable-url-row.tsx";
import { EmptyState, LoadFailed } from "../../layout/empty-state.tsx";
import { PageFrame } from "../../layout/page-frame.tsx";
import { PageHeader } from "../../layout/page-header.tsx";
import { PageAreaLoading } from "../../layout/page-states.tsx";
import { SettingsSection } from "../../layout/settings-section.tsx";
import { useConfirmationToast } from "../../layout/toast.tsx";
import {
  UnsavedChangesDialog,
  useUnsavedChangesGuard,
} from "../../layout/unsaved-changes-guard.tsx";
import {
  useContactFields,
  useList,
  useLists,
  useSignupForm,
  useUpdateSignupForm,
} from "../audience-api.ts";
import {
  SignupFormAdditionalListsSection,
  SignupFormCustomFieldsSection,
  SignupFormSpamProtectionField,
} from "./signup-form-v2-fields.tsx";
import type { SectionLoadError } from "./signup-form-v2-fields.tsx";

const decodeSignupFormFields = Schema.decodeUnknownResult(
  SignupFormFieldsSchema
);

const decodeSignupFormFieldLabel =
  Schema.decodeUnknownResult(SignupFormFieldLabel);

const schemaErrorMessage = (error: Schema.SchemaError) =>
  error.message.split("\n")[0] ?? error.message;

const contactFieldsFailureMessage = (error: Error) =>
  matchApiError(error, {
    fallback: "Custom fields didn’t load.",
    overrides: {
      InsufficientScope: "You don’t have permission to view custom fields.",
      OrganizationNotFound: "This organization is no longer available.",
    },
  });

const listsFailureMessage = (error: Error) =>
  matchApiError(error, {
    fallback: "Additional lists didn’t load.",
    overrides: {
      InsufficientScope: "You don’t have permission to view lists.",
      OrganizationNotFound: "This organization is no longer available.",
    },
  });

const trimmedOptional = <S extends Schema.Codec<string, string>>(schema: S) =>
  Schema.String.pipe(
    Schema.decodeTo(
      Schema.Union([Schema.Literal(""), schema]),
      SchemaTransformation.transform({
        decode: (value) => value.trim(),
        encode: (value) => value,
      })
    )
  );

const OptionalSlug = trimmedOptional(SignupFormSlug);
const OptionalHeading = trimmedOptional(SignupFormHeading);
const OptionalDescription = trimmedOptional(SignupFormDescription);
const OptionalSuccessMessage = trimmedOptional(SignupFormSuccessMessage);
const OptionalRedirectUrl = trimmedOptional(SignupFormRedirectUrl);
const OptionalConsentText = trimmedOptional(SignupFormConsentText);

const SignupFormSchema = Schema.Struct({
  buttonLabel: SignupFormButtonLabel,
  consentText: OptionalConsentText,
  description: OptionalDescription,
  heading: OptionalHeading,
  redirectUrl: OptionalRedirectUrl,
  slug: OptionalSlug,
  successMessage: OptionalSuccessMessage,
});

const SignupFormCaptchaUnavailablePayload = Schema.Struct({
  provider: Schema.Literals(["hcaptcha", "turnstile"]),
});

const decodeCaptchaUnavailable = Schema.decodeUnknownOption(
  SignupFormCaptchaUnavailablePayload
);

const updateSignupFormFailureMessage = (error: Error) =>
  matchApiError(error, {
    fallback:
      "Mailquilt couldn’t save the signup form. Check your connection, then try again.",
    overrides: {
      InsufficientScope:
        "You don’t have permission to update this signup form.",
      SignupFormCaptchaRequired:
        "Hosted installs require bot protection. Choose ALTCHA, hCaptcha, or Cloudflare Turnstile.",
      SignupFormCaptchaUnavailable: (failure) => {
        const parsed = decodeCaptchaUnavailable(failure);

        if (Option.isSome(parsed)) {
          const provider =
            parsed.value.provider === "hcaptcha"
              ? "hCaptcha"
              : "Cloudflare Turnstile";

          return `${provider} isn’t configured on this server.`;
        }

        return "That spam protection provider isn’t configured on this server.";
      },
      ListNotFound:
        "This list no longer exists. Reload the page, then try again.",
      OrganizationNotFound: "This organization is no longer available.",
    },
  });

const copyToClipboard = async (
  text: string,
  label: string,
  toasts: ReturnType<typeof useConfirmationToast>
) => {
  try {
    await navigator.clipboard.writeText(text);
    toasts.add({ title: `Copied ${label}` });
  } catch {
    toasts.add({
      description: "Your browser blocked clipboard access.",
      title: `Couldn’t copy ${label}`,
      tone: "warning",
    });
  }
};

const signupStatusNote = (
  savedEnabled: boolean,
  draftEnabled: boolean,
  kind: "form" | "page"
) => {
  if (savedEnabled && !draftEnabled) {
    return `Save your changes above to turn this signup ${kind} off.`;
  }

  if (!savedEnabled && draftEnabled) {
    return kind === "page"
      ? "Save your changes above to turn this signup page on before sharing this link."
      : "Save your changes above to turn this signup form on before embedding it on your site.";
  }

  if (!savedEnabled && !draftEnabled) {
    return kind === "page"
      ? "This signup page is currently turned off. Enable and save the form above before sharing this link."
      : "This signup form is currently turned off. Enable and save the form above before embedding it on your site.";
  }
};

interface SignupFormDraft {
  readonly additionalListIds: readonly ListId[];
  readonly buttonLabel: string;
  readonly captureUtm: boolean;
  readonly consentText: string;
  readonly description: string;
  readonly enabled: boolean;
  readonly fields: readonly SignupFormFieldConfig[];
  readonly heading: string;
  readonly redirectUrl: string;
  readonly showTrackingOptIn: boolean;
  readonly slug: string;
  readonly spamProtection: SignupFormSpamProtection;
  readonly successMessage: string;
}

const fieldsEqual = (
  left: readonly SignupFormFieldConfig[],
  right: readonly SignupFormFieldConfig[]
) =>
  left.length === right.length &&
  left.every((item, index) => {
    const other = right[index];

    return (
      other !== undefined &&
      item.fieldKey === other.fieldKey &&
      item.label === other.label &&
      item.required === other.required
    );
  });

const listIdsEqual = (left: readonly ListId[], right: readonly ListId[]) =>
  left.length === right.length &&
  left.every((id, index) => id === right[index]);

const signupFormsEqual = (left: SignupFormDraft, right: SignupFormDraft) =>
  left.enabled === right.enabled &&
  left.slug === right.slug &&
  left.heading === right.heading &&
  left.description === right.description &&
  left.buttonLabel === right.buttonLabel &&
  left.successMessage === right.successMessage &&
  left.redirectUrl === right.redirectUrl &&
  left.consentText === right.consentText &&
  left.captureUtm === right.captureUtm &&
  left.showTrackingOptIn === right.showTrackingOptIn &&
  left.spamProtection === right.spamProtection &&
  fieldsEqual(left.fields, right.fields) &&
  listIdsEqual(left.additionalListIds, right.additionalListIds);

const normalizeDraftFields = (fields: readonly SignupFormFieldConfig[]) =>
  fields.map((field) => {
    const trimmedLabel = field.label?.trim() ?? "";

    return {
      fieldKey: field.fieldKey,
      label: trimmedLabel === "" ? null : trimmedLabel,
      required: field.required,
    };
  });

const submitSignupFormValues = (
  values: {
    readonly buttonLabel: string;
    readonly consentText: string;
    readonly description: string;
    readonly heading: string;
    readonly redirectUrl: string;
    readonly slug: string;
    readonly successMessage: string;
  },
  draft: SignupFormDraft,
  callbacks: {
    readonly onAdditionalListError: (message: string) => void;
    readonly onFieldError: (message: string) => void;
    readonly onFieldLabelErrors: (
      errors: Readonly<Record<string, string>>
    ) => void;
    readonly onSaved: (saved: SignupFormDraft) => void;
    readonly onSlugRequired: () => void;
    readonly onSlugTaken: () => void;
  },
  update: ReturnType<typeof useUpdateSignupForm>,
  toasts: ReturnType<typeof useConfirmationToast>
) => {
  if (update.isPending) {
    return;
  }

  const decoded = Schema.decodeSync(SignupFormSchema)(values);

  if (draft.enabled && decoded.slug === "") {
    callbacks.onSlugRequired();

    return;
  }

  const normalizedFields = normalizeDraftFields(draft.fields);
  const labelErrors: Record<string, string> = {};

  for (const field of normalizedFields) {
    if (field.label === null) {
      continue;
    }

    const decodedLabel = decodeSignupFormFieldLabel(field.label);

    if (Result.isFailure(decodedLabel)) {
      labelErrors[field.fieldKey] = schemaErrorMessage(decodedLabel.failure);
    }
  }

  const decodedFields = decodeSignupFormFields(normalizedFields);

  if (Result.isFailure(decodedFields)) {
    if (Object.keys(labelErrors).length > 0) {
      callbacks.onFieldLabelErrors(labelErrors);
    } else {
      callbacks.onFieldError(schemaErrorMessage(decodedFields.failure));
    }

    return;
  }

  update.mutate(
    {
      additionalListIds: [...draft.additionalListIds],
      buttonLabel: decoded.buttonLabel,
      captureUtm: draft.captureUtm,
      consentText: decoded.consentText === "" ? null : decoded.consentText,
      description: decoded.description === "" ? null : decoded.description,
      enabled: draft.enabled,
      fields: decodedFields.success,
      heading: decoded.heading === "" ? null : decoded.heading,
      redirectUrl: decoded.redirectUrl === "" ? null : decoded.redirectUrl,
      showTrackingOptIn: draft.showTrackingOptIn,
      slug: decoded.slug === "" ? null : decoded.slug,
      spamProtection: draft.spamProtection,
      successMessage:
        decoded.successMessage === "" ? null : decoded.successMessage,
    },
    {
      onError: (error) => {
        if (isApiErrorTag(error, "SignupFormSlugRequired")) {
          callbacks.onSlugRequired();
        } else if (isApiErrorTag(error, "SignupFormSlugTaken")) {
          callbacks.onSlugTaken();
        } else if (isApiErrorTag(error, "SignupFormInvalidField")) {
          callbacks.onFieldError(
            "One or more selected custom fields no longer exist. Remove them and try again."
          );
        } else if (isApiErrorTag(error, "SignupFormInvalidAdditionalList")) {
          callbacks.onAdditionalListError(
            "One or more selected additional lists are unavailable. Remove them and try again."
          );
        }
      },
      onSuccess: (updated) => {
        callbacks.onSaved({
          additionalListIds: updated.additionalListIds,
          buttonLabel: updated.buttonLabel,
          captureUtm: updated.captureUtm,
          consentText: updated.consentText ?? "",
          description: updated.description ?? "",
          enabled: updated.enabled,
          fields: updated.fields,
          heading: updated.heading ?? "",
          redirectUrl: updated.redirectUrl ?? "",
          showTrackingOptIn: updated.showTrackingOptIn,
          slug: updated.slug ?? "",
          spamProtection: updated.spamProtection,
          successMessage: updated.successMessage ?? "",
        });
        toasts.add({ title: "Saved signup form" });
      },
    }
  );
};

const HostedSignupUrlCard = ({
  hostedStatusNote,
  hostedUrl,
  isLive,
  toasts,
}: {
  hostedStatusNote: string | undefined;
  hostedUrl: string;
  isLive: boolean;
  toasts: ReturnType<typeof useConfirmationToast>;
}) => (
  <>
    <CopyableUrlRow
      copyLabel="Copy URL"
      onCopied={() => toasts.add({ title: "Copied signup URL" })}
      onCopyFailed={() =>
        toasts.add({
          description: "Your browser blocked clipboard access.",
          title: "Couldn’t copy signup URL",
          tone: "warning",
        })
      }
      openHref={isLive ? hostedUrl : undefined}
      openLabel="Open hosted page"
      url={hostedUrl}
    />
    {hostedStatusNote === undefined ? null : (
      <p className="text-sm text-kumo-subtle">{hostedStatusNote}</p>
    )}
  </>
);

const embedAboutFor = (captchaMode: SignupForm["captchaMode"]) => {
  if (captchaMode === "altcha") {
    return "HTML form snippet with self-hosted ALTCHA proof-of-work. Served from your Mailquilt domain with zero third-party scripts and zero cookies.";
  }

  if (captchaMode === "hcaptcha") {
    return "HTML form snippet that posts directly to your Mailquilt endpoint. Includes hCaptcha for bot protection.";
  }

  if (captchaMode === "turnstile") {
    return "HTML form snippet that posts directly to your Mailquilt endpoint. Includes Cloudflare Turnstile for bot protection.";
  }

  return "Plain HTML form with no tracking scripts required. Posts directly to your Mailquilt endpoint.";
};

const EmbedChallengeBanner = ({
  captchaMode,
  unavailableProvider,
}: {
  captchaMode: SignupForm["captchaMode"];
  unavailableProvider: "hcaptcha" | "turnstile" | null;
}) => {
  if (unavailableProvider !== null) {
    const label =
      unavailableProvider === "hcaptcha" ? "hCaptcha" : "Cloudflare Turnstile";

    const envVars =
      unavailableProvider === "hcaptcha"
        ? "HCAPTCHA_SITE_KEY and HCAPTCHA_SECRET_KEY"
        : "TURNSTILE_SITE_KEY and TURNSTILE_SECRET_KEY";

    return (
      <Banner
        description={`This form is set to ${label}, which is not configured on this server. Set ${envVars} or switch to another option above before embedding.`}
        role="alert"
        title={`${label} isn’t configured`}
        variant="error"
      />
    );
  }

  if (captchaMode === "hcaptcha") {
    return (
      <Banner
        description="This snippet loads hCaptcha’s script (js.hcaptcha.com/1/api.js) and requires the verification widget before submitting. If your site uses a Content Security Policy, allow hcaptcha.com, js.hcaptcha.com, and *.hcaptcha.com for scripts, frames, styles, and connections."
        title="Includes hCaptcha"
        variant="secondary"
      />
    );
  }

  if (captchaMode === "turnstile") {
    return (
      <Banner
        description="This snippet loads Cloudflare’s Turnstile script (challenges.cloudflare.com/turnstile/v0/api.js) and requires the verification widget before submitting. If your site uses a Content Security Policy, allow challenges.cloudflare.com for scripts and frames."
        title="Includes Cloudflare Turnstile"
        variant="secondary"
      />
    );
  }

  if (captchaMode === "altcha") {
    return (
      <Banner
        description="This snippet loads Mailquilt’s self-hosted ALTCHA solver script directly from your Mailquilt origin with zero cookies and zero third-party network requests."
        title="Includes self-hosted ALTCHA proof-of-work"
        variant="secondary"
      />
    );
  }

  return null;
};

const EmbedSignupSection = ({
  captchaMode,
  embedHtml,
  embedStatusNote,
  toasts,
  unavailableProvider,
}: {
  captchaMode: SignupForm["captchaMode"];
  embedHtml: string | null;
  embedStatusNote: string | undefined;
  toasts: ReturnType<typeof useConfirmationToast>;
  unavailableProvider: "hcaptcha" | "turnstile" | null;
}) => {
  let body: React.ReactNode;

  if (unavailableProvider !== null) {
    body = (
      <EmbedChallengeBanner
        captchaMode={captchaMode}
        unavailableProvider={unavailableProvider}
      />
    );
  } else if (embedHtml === null) {
    body = (
      <p className="rounded-lg border border-dashed border-(--mq-logo-slot) px-4 py-5 text-sm text-kumo-subtle">
        Set a page address and save the form above to generate an embeddable
        HTML snippet.
      </p>
    );
  } else {
    body = (
      <div className="flex min-w-0 flex-col gap-3">
        <EmbedChallengeBanner
          captchaMode={captchaMode}
          unavailableProvider={null}
        />
        {embedStatusNote === undefined ? null : (
          <p className="text-sm text-kumo-subtle">{embedStatusNote}</p>
        )}
        <pre className="mq-inline-mono max-w-full min-w-0 overflow-x-auto rounded-lg border border-kumo-hairline bg-kumo-recessed px-4 py-3 text-xs whitespace-pre text-kumo-strong">
          {embedHtml}
        </pre>
        <div className="flex justify-end">
          <Button
            className="max-sm:h-11 max-sm:text-base pointer-coarse:h-11 pointer-coarse:text-base"
            icon={CopyIcon}
            onClick={() => copyToClipboard(embedHtml, "embed snippet", toasts)}
            size="sm"
            type="button"
            variant="secondary"
          >
            Copy snippet
          </Button>
        </div>
      </div>
    );
  }

  return (
    <SettingsSection
      about={
        unavailableProvider === null
          ? embedAboutFor(captchaMode)
          : "Embed snippet is paused until the selected spam protection provider is configured or changed."
      }
      title="Embed on your site"
    >
      {body}
    </SettingsSection>
  );
};

const botProtectionNoteFor = (captchaMode: SignupForm["captchaMode"]) => {
  if (captchaMode === "altcha") {
    return "Protected by rate limits and self-hosted ALTCHA proof-of-work.";
  }

  if (captchaMode === "hcaptcha") {
    return "Protected by rate limits and hCaptcha.";
  }

  if (captchaMode === "turnstile") {
    return "Protected by rate limits and Cloudflare Turnstile.";
  }

  return "Protected by rate limits and a hidden honeypot field.";
};

const captchaModeLabel = (captchaMode: SignupForm["captchaMode"]) => {
  if (captchaMode === "altcha") {
    return "self-hosted ALTCHA";
  }

  if (captchaMode === "hcaptcha") {
    return "hCaptcha";
  }

  if (captchaMode === "turnstile") {
    return "Cloudflare Turnstile";
  }

  return "honeypot only";
};

const effectiveCaptchaModeFor = (
  spamProtection: SignupFormSpamProtection,
  defaultCaptchaMode: SignupForm["defaultCaptchaMode"]
) => {
  if (spamProtection === "altcha") {
    return "altcha" as const;
  }

  if (spamProtection === "hcaptcha") {
    return "hcaptcha" as const;
  }

  if (spamProtection === "turnstile") {
    return "turnstile" as const;
  }

  if (spamProtection === "honeypot") {
    return "honeypot" as const;
  }

  return defaultCaptchaMode;
};

const normalizedSpamProtection = (
  spamProtection: SignupFormSpamProtection,
  defaultCaptchaMode: SignupForm["defaultCaptchaMode"]
) => (spamProtection === "none" ? defaultCaptchaMode : spamProtection);

const unavailableProviderFor = (
  spamProtection: SignupFormSpamProtection,
  available: SignupForm["availableCaptchaProviders"]
) => {
  if (spamProtection === "hcaptcha" && !available.hcaptcha) {
    return "hcaptcha" as const;
  }

  if (spamProtection === "turnstile" && !available.turnstile) {
    return "turnstile" as const;
  }

  return null;
};

const SignupFormEditor = ({
  availableFields,
  availableLists,
  fieldsLoadError,
  list,
  listsLoadError,
  organization,
  signupForm,
}: {
  availableFields: readonly ContactField[] | undefined;
  availableLists: readonly List[] | undefined;
  fieldsLoadError?: SectionLoadError | undefined;
  list: List;
  listsLoadError?: SectionLoadError | undefined;
  organization: Organization;
  signupForm: SignupForm;
}) => {
  const update = useUpdateSignupForm(organization.id, list.id);
  const toasts = useConfirmationToast();
  const formId = useId();
  const slugInput = useRef<HTMLInputElement>(null);
  const enableSwitchId = useId();
  const enableSwitchLabelId = useId();
  const enableSwitchDescId = useId();
  const utmSwitchId = useId();
  const utmSwitchLabelId = useId();
  const utmSwitchDescId = useId();
  const trackingOptInSwitchId = useId();
  const trackingOptInSwitchLabelId = useId();
  const trackingOptInSwitchDescId = useId();
  const [fieldError, setFieldError] = useState<string | undefined>();

  const [fieldLabelErrors, setFieldLabelErrors] = useState<
    Readonly<Record<string, string>>
  >({});

  const [additionalListError, setAdditionalListError] = useState<
    string | undefined
  >();

  const sourceDraft = useMemo<SignupFormDraft>(
    () => ({
      additionalListIds: signupForm.additionalListIds,
      buttonLabel: signupForm.buttonLabel,
      captureUtm: signupForm.captureUtm,
      consentText: signupForm.consentText ?? "",
      description: signupForm.description ?? "",
      enabled: signupForm.enabled,
      fields: signupForm.fields,
      heading: signupForm.heading ?? "",
      redirectUrl: signupForm.redirectUrl ?? "",
      showTrackingOptIn: signupForm.showTrackingOptIn,
      slug: signupForm.slug ?? "",
      spamProtection: signupForm.spamProtection,
      successMessage: signupForm.successMessage ?? "",
    }),
    [
      signupForm.additionalListIds,
      signupForm.buttonLabel,
      signupForm.captureUtm,
      signupForm.consentText,
      signupForm.description,
      signupForm.enabled,
      signupForm.fields,
      signupForm.heading,
      signupForm.redirectUrl,
      signupForm.showTrackingOptIn,
      signupForm.slug,
      signupForm.spamProtection,
      signupForm.successMessage,
    ]
  );

  const synced = useSyncedDraft(sourceDraft, {
    isEqual: signupFormsEqual,
    resetKey: list.id,
  });

  const {
    additionalListIds,
    captureUtm,
    enabled,
    fields: selectedFields,
    showTrackingOptIn,
    spamProtection,
  } = synced.draft;

  const clearUpdateError = () => {
    if (update.isError) {
      update.reset();
    }

    setFieldError(undefined);
    setFieldLabelErrors({});
    setAdditionalListError(undefined);
  };

  const setSlugError = (message: string) => {
    form.setFieldMeta("slug", (meta) => ({
      ...meta,
      errorMap: {
        ...meta.errorMap,
        onSubmit: { message },
      },
    }));
    slugInput.current?.focus();
  };

  const clearSlugSubmitError = () => {
    form.setFieldMeta("slug", (meta) => ({
      ...meta,
      errorMap: {
        ...meta.errorMap,
        onSubmit: undefined,
      },
    }));
  };

  const form = useForm({
    defaultValues: {
      buttonLabel: synced.draft.buttonLabel,
      consentText: synced.draft.consentText,
      description: synced.draft.description,
      heading: synced.draft.heading,
      redirectUrl: synced.draft.redirectUrl,
      slug: synced.draft.slug,
      successMessage: synced.draft.successMessage,
    },
    onSubmit: ({ value }) => {
      submitSignupFormValues(
        value,
        synced.draft,
        {
          onAdditionalListError: setAdditionalListError,
          onFieldError: setFieldError,
          onFieldLabelErrors: setFieldLabelErrors,
          onSaved: (savedDraft) => {
            synced.markSaved(savedDraft);
            form.reset({
              buttonLabel: savedDraft.buttonLabel,
              consentText: savedDraft.consentText,
              description: savedDraft.description,
              heading: savedDraft.heading,
              redirectUrl: savedDraft.redirectUrl,
              slug: savedDraft.slug,
              successMessage: savedDraft.successMessage,
            });
          },
          onSlugRequired: () =>
            setSlugError(
              "Enter a page address before enabling the signup form."
            ),
          onSlugTaken: () =>
            setSlugError(
              "That page address is already in use. Choose another."
            ),
        },
        update,
        toasts
      );
    },
    validators: { onSubmit: Schema.toStandardSchemaV1(SignupFormSchema) },
  });

  useEffect(() => {
    if (synced.isDirty) {
      return;
    }

    const current = form.state.values;

    if (
      current.buttonLabel !== synced.draft.buttonLabel ||
      current.consentText !== synced.draft.consentText ||
      current.description !== synced.draft.description ||
      current.heading !== synced.draft.heading ||
      current.redirectUrl !== synced.draft.redirectUrl ||
      current.slug !== synced.draft.slug ||
      current.successMessage !== synced.draft.successMessage
    ) {
      form.reset({
        buttonLabel: synced.draft.buttonLabel,
        consentText: synced.draft.consentText,
        description: synced.draft.description,
        heading: synced.draft.heading,
        redirectUrl: synced.draft.redirectUrl,
        slug: synced.draft.slug,
        successMessage: synced.draft.successMessage,
      });
    }
  }, [form, synced.draft, synced.isDirty]);

  const guard = useUnsavedChangesGuard(synced.isDirty);

  const failedOtherwise =
    update.isError &&
    !isApiErrorTag(update.error, "SignupFormSlugRequired") &&
    !isApiErrorTag(update.error, "SignupFormSlugTaken") &&
    !isApiErrorTag(update.error, "SignupFormInvalidField") &&
    !isApiErrorTag(update.error, "SignupFormInvalidAdditionalList");

  const selectedCaptchaMode = effectiveCaptchaModeFor(
    spamProtection,
    signupForm.defaultCaptchaMode
  );

  const selectedRadioValue = normalizedSpamProtection(
    spamProtection,
    signupForm.defaultCaptchaMode
  );

  const unavailableProvider = unavailableProviderFor(
    selectedCaptchaMode,
    signupForm.availableCaptchaProviders
  );

  const botProtectionNote = botProtectionNoteFor(selectedCaptchaMode);

  const hostedStatusNote = signupStatusNote(
    signupForm.enabled,
    enabled,
    "page"
  );

  const spamProtectionChanged = spamProtection !== signupForm.spamProtection;

  const embedStatusNote = spamProtectionChanged
    ? `Save the form above to update this snippet for ${captchaModeLabel(selectedCaptchaMode)}.`
    : signupStatusNote(signupForm.enabled, enabled, "form");

  return (
    <div className="flex flex-col">
      <SettingsSection
        about={
          signupForm.enabled
            ? `Anyone with this link can subscribe. ${botProtectionNote}`
            : `Turn on the signup form to accept subscriptions at this link. ${botProtectionNote}`
        }
        footer={
          <BusyButton
            busy={update.isPending}
            busyLabel="Saving…"
            form={formId}
            type="submit"
            variant="primary"
          >
            Save form
          </BusyButton>
        }
        title="Hosted signup page"
      >
        <form
          className="flex flex-col gap-5"
          id={formId}
          noValidate
          onSubmit={(event) => {
            clearSlugSubmitError();
            setFieldError(undefined);
            setFieldLabelErrors({});
            setAdditionalListError(undefined);
            submitForm(event, form);
          }}
        >
          <div className="flex items-start justify-between gap-6 border-b border-kumo-hairline pb-4">
            <div className="flex flex-col gap-1">
              <label
                className="text-base font-medium text-kumo-strong"
                htmlFor={enableSwitchId}
                id={enableSwitchLabelId}
              >
                Enable signup form
              </label>
              <span
                className="text-sm text-kumo-subtle"
                id={enableSwitchDescId}
              >
                {list.doubleOptIn
                  ? "New signups will receive a double opt-in confirmation email."
                  : "New signups are subscribed immediately."}
              </span>
            </div>
            <div className="pt-0.5">
              <Switch
                aria-describedby={enableSwitchDescId}
                aria-labelledby={enableSwitchLabelId}
                checked={enabled}
                id={enableSwitchId}
                onCheckedChange={(checked) => {
                  synced.setDraft((current) => ({
                    ...current,
                    enabled: checked,
                  }));

                  if (!checked) {
                    clearSlugSubmitError();
                  }

                  clearUpdateError();
                }}
              />
            </div>
          </div>

          <div className="flex flex-col gap-2">
            <form.Field
              listeners={{
                onChange: ({ value }) => {
                  synced.setDraft((current) => ({ ...current, slug: value }));
                  clearUpdateError();
                },
              }}
              name="slug"
            >
              {(field) => (
                <FormField
                  autoComplete="off"
                  className="w-full font-mono"
                  description="Lowercase letters, numbers, and hyphens."
                  field={field}
                  label="Page address"
                  placeholder="weekly-newsletter"
                  ref={slugInput}
                />
              )}
            </form.Field>
            {signupForm.hostedUrl === null ? null : (
              <HostedSignupUrlCard
                hostedStatusNote={hostedStatusNote}
                hostedUrl={signupForm.hostedUrl}
                isLive={signupForm.enabled}
                toasts={toasts}
              />
            )}
          </div>

          <form.Field
            listeners={{
              onChange: ({ value }) => {
                synced.setDraft((current) => ({ ...current, heading: value }));
                clearUpdateError();
              },
            }}
            name="heading"
          >
            {(field) => (
              <FormField
                className="w-full"
                field={field}
                label="Heading"
                placeholder={list.name}
              />
            )}
          </form.Field>

          <form.Field
            listeners={{
              onChange: ({ value }) => {
                synced.setDraft((current) => ({
                  ...current,
                  description: value,
                }));
                clearUpdateError();
              },
            }}
            name="description"
          >
            {(field) => (
              <FormField
                className="w-full"
                field={field}
                label="Description"
                placeholder="Optional short note shown under the heading."
                rows={3}
              />
            )}
          </form.Field>

          <form.Field
            listeners={{
              onChange: ({ value }) => {
                synced.setDraft((current) => ({
                  ...current,
                  buttonLabel: value,
                }));
                clearUpdateError();
              },
            }}
            name="buttonLabel"
          >
            {(field) => (
              <FormField
                className="w-full"
                field={field}
                label="Button label"
              />
            )}
          </form.Field>

          <form.Field
            listeners={{
              onChange: ({ value }) => {
                synced.setDraft((current) => ({
                  ...current,
                  successMessage: value,
                }));
                clearUpdateError();
              },
            }}
            name="successMessage"
          >
            {(field) => (
              <FormField
                className="w-full"
                field={field}
                label="Confirmation message"
                placeholder={
                  list.doubleOptIn
                    ? "Check your email to confirm your subscription."
                    : "You’re subscribed."
                }
                rows={2}
              />
            )}
          </form.Field>

          <SignupFormCustomFieldsSection
            availableFields={availableFields}
            error={fieldError}
            fieldLabelErrors={fieldLabelErrors}
            fields={selectedFields}
            loadError={fieldsLoadError}
            onChange={(next) => {
              synced.setDraft((current) => ({ ...current, fields: next }));
              clearUpdateError();
            }}
          />

          <SignupFormAdditionalListsSection
            availableLists={availableLists}
            currentListId={list.id}
            error={additionalListError}
            loadError={listsLoadError}
            onChange={(next) => {
              synced.setDraft((current) => ({
                ...current,
                additionalListIds: next,
              }));
              clearUpdateError();
            }}
            selectedListIds={additionalListIds}
          />

          <div className="flex flex-col gap-5 border-t border-kumo-hairline pt-5">
            <form.Field
              listeners={{
                onChange: ({ value }) => {
                  synced.setDraft((current) => ({
                    ...current,
                    redirectUrl: value,
                  }));
                  clearUpdateError();
                },
              }}
              name="redirectUrl"
            >
              {(field) => (
                <FormField
                  autoComplete="off"
                  className="w-full"
                  description="Optional HTTPS URL to redirect visitors to after submitting instead of showing the confirmation page."
                  field={field}
                  label="Post-signup redirect URL"
                  placeholder="https://example.com/thank-you"
                  type="url"
                />
              )}
            </form.Field>

            <form.Field
              listeners={{
                onChange: ({ value }) => {
                  synced.setDraft((current) => ({
                    ...current,
                    consentText: value,
                  }));
                  clearUpdateError();
                },
              }}
              name="consentText"
            >
              {(field) => (
                <FormField
                  className="w-full"
                  description="Shown above the submit button and frozen as an immutable SHA-256 consent artifact on every signup."
                  field={field}
                  label="Consent wording"
                  placeholder="I agree to receive email updates and understand I can unsubscribe at any time."
                  rows={3}
                />
              )}
            </form.Field>

            <div className="flex items-start justify-between gap-6">
              <div className="flex flex-col gap-1">
                <label
                  className="text-base font-medium text-kumo-strong"
                  htmlFor={utmSwitchId}
                  id={utmSwitchLabelId}
                >
                  Capture UTM parameters
                </label>
                <span className="text-sm text-kumo-subtle" id={utmSwitchDescId}>
                  Record utm_source, utm_medium, utm_campaign, utm_term,
                  utm_content, and referrer on signup consent events.
                </span>
              </div>
              <div className="pt-0.5">
                <Switch
                  aria-describedby={utmSwitchDescId}
                  aria-labelledby={utmSwitchLabelId}
                  checked={captureUtm}
                  id={utmSwitchId}
                  onCheckedChange={(checked) => {
                    synced.setDraft((current) => ({
                      ...current,
                      captureUtm: checked,
                    }));
                    clearUpdateError();
                  }}
                />
              </div>
            </div>

            <div className="flex items-start justify-between gap-6 border-t border-kumo-hairline pt-5">
              <div className="flex flex-col gap-1">
                <label
                  className="text-base font-medium text-kumo-strong"
                  htmlFor={trackingOptInSwitchId}
                  id={trackingOptInSwitchLabelId}
                >
                  Show optional tracking opt-in checkbox
                </label>
                <span
                  className="text-sm text-kumo-subtle"
                  id={trackingOptInSwitchDescId}
                >
                  Add an unchecked checkbox letting subscribers opt in to open
                  and link click measurement. Recorded in immutable consent
                  artifacts.
                </span>
              </div>
              <div className="pt-0.5">
                <Switch
                  aria-describedby={trackingOptInSwitchDescId}
                  aria-label="Show optional tracking opt-in checkbox"
                  checked={showTrackingOptIn}
                  id={trackingOptInSwitchId}
                  onCheckedChange={(checked) => {
                    synced.setDraft((current) => ({
                      ...current,
                      showTrackingOptIn: checked,
                    }));
                    clearUpdateError();
                  }}
                />
              </div>
            </div>
          </div>

          <SignupFormSpamProtectionField
            availableCaptchaProviders={signupForm.availableCaptchaProviders}
            hosted={signupForm.hosted}
            onChange={(next) => {
              synced.setDraft((current) => ({
                ...current,
                spamProtection: next,
              }));
              clearUpdateError();
            }}
            value={selectedRadioValue}
          />

          {failedOtherwise ? (
            <Banner
              role="alert"
              title={updateSignupFormFailureMessage(update.error)}
              variant="error"
            />
          ) : null}
        </form>
      </SettingsSection>

      <EmbedSignupSection
        captchaMode={selectedCaptchaMode}
        embedHtml={signupForm.embedHtml}
        embedStatusNote={embedStatusNote}
        toasts={toasts}
        unavailableProvider={unavailableProvider}
      />
      <UnsavedChangesDialog guard={guard} />
    </div>
  );
};

/**
 * Configures a List's hosted signup page (custom fields, multi-list opt-in,
 * HTTPS redirect, UTMs, consent wording, self-hosted ALTCHA) and provides the
 * copyable HTML embed snippet.
 */
export const SignupFormPage = ({
  listId,
  organization,
}: {
  listId: ListId;
  organization: Organization;
}) => {
  const listQuery = useList(organization.id, listId);
  const formQuery = useSignupForm(organization.id, listId);

  const fieldsQuery = useContactFields(organization.id, {
    retryWhenFailed: false,
  });

  const listsQuery = useLists(organization.id, { retryWhenFailed: false });

  if (
    loadingFirstTime(listQuery) ||
    loadingFirstTime(formQuery) ||
    loadingFirstTime(fieldsQuery) ||
    loadingFirstTime(listsQuery)
  ) {
    return <PageAreaLoading label="Loading signup form" />;
  }

  if (listQuery.data === null || formQuery.data === null) {
    return (
      <PageFrame>
        <div className="mq-capped">
          <EmptyState
            actions={
              <LinkButton href="/lists" variant="secondary">
                Back to lists
              </LinkButton>
            }
            description="It may belong to another organization, or the link is out of date."
            headingLevel="h1"
            title={`That list isn’t in ${organization.name}`}
          />
        </div>
      </PageFrame>
    );
  }

  if (listQuery.data === undefined || formQuery.data === undefined) {
    return (
      <PageFrame>
        <div className="mq-capped">
          <LoadFailed
            headingLevel="h1"
            onRetry={() => {
              listQuery.refetch();
              formQuery.refetch();
            }}
            retrying={listQuery.isFetching || formQuery.isFetching}
            title="This signup form didn’t load"
          />
        </div>
      </PageFrame>
    );
  }

  const list = listQuery.data;

  const fieldsLoadError: SectionLoadError | undefined =
    fieldsQuery.data === undefined
      ? {
          onRetry: () => {
            void fieldsQuery.refetch();
          },
          retrying: fieldsQuery.isFetching,
          title: fieldsQuery.isError
            ? contactFieldsFailureMessage(fieldsQuery.error)
            : "Custom fields didn’t load.",
        }
      : undefined;

  const listsLoadError: SectionLoadError | undefined =
    listsQuery.data === undefined
      ? {
          onRetry: () => {
            void listsQuery.refetch();
          },
          retrying: listsQuery.isFetching,
          title: listsQuery.isError
            ? listsFailureMessage(listsQuery.error)
            : "Additional lists didn’t load.",
        }
      : undefined;

  return (
    <PageFrame>
      <div className="mq-capped">
        <PageHeader
          actions={
            <LinkButton
              href={`/lists/${list.id}/double-opt-in`}
              variant="secondary"
            >
              Double opt-in
            </LinkButton>
          }
          crumbs={[
            { href: "/lists", label: "Lists" },
            { href: `/lists/${list.id}`, label: list.name },
          ]}
          description="Share a hosted signup page or paste the form into your own website."
          title="Signup form"
        />
        <SignupFormEditor
          availableFields={fieldsQuery.data}
          availableLists={listsQuery.data}
          fieldsLoadError={fieldsLoadError}
          key={list.id}
          list={list}
          listsLoadError={listsLoadError}
          organization={organization}
          signupForm={formQuery.data}
        />
      </div>
    </PageFrame>
  );
};
