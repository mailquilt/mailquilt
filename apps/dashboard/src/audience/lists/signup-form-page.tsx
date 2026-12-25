import { Banner, Button, LinkButton, Switch } from "@cloudflare/kumo";
import {
  SignupFormButtonLabel,
  SignupFormDescription,
  SignupFormHeading,
  SignupFormSlug,
  SignupFormSuccessMessage,
} from "@repo/domain";
import type { List, ListId, Organization, SignupForm } from "@repo/domain";
import { useForm } from "@tanstack/react-form";
import { Schema, SchemaTransformation } from "effect";
import { useEffect, useId, useMemo, useRef } from "react";

import { isApiErrorTag, matchApiError } from "../../api-errors.ts";
import { loadingFirstTime } from "../../api.ts";
import { FormField } from "../../forms/form-field.tsx";
import { submitForm } from "../../forms/submit-form.ts";
import { useSyncedDraft } from "../../forms/use-synced-draft.ts";
import { ArrowSquareOutIcon, CopyIcon } from "../../icons/icons.tsx";
import { BusyButton } from "../../layout/busy-button.tsx";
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
  useList,
  useSignupForm,
  useUpdateSignupForm,
} from "../audience-api.ts";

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

const SignupFormSchema = Schema.Struct({
  buttonLabel: SignupFormButtonLabel,
  description: OptionalDescription,
  heading: OptionalHeading,
  slug: OptionalSlug,
  successMessage: OptionalSuccessMessage,
});

const updateSignupFormFailureMessage = (error: Error) =>
  matchApiError(error, {
    fallback:
      "Mailquilt couldn’t save the signup form. Check your connection, then try again.",
    overrides: {
      InsufficientScope:
        "You don’t have permission to update this signup form.",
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

const submitSignupFormValues = (
  values: {
    readonly buttonLabel: string;
    readonly description: string;
    readonly heading: string;
    readonly slug: string;
    readonly successMessage: string;
  },
  enabled: boolean,
  onSlugRequired: () => void,
  onSlugTaken: () => void,
  onSaved: (saved: SignupFormDraft) => void,
  update: ReturnType<typeof useUpdateSignupForm>,
  toasts: ReturnType<typeof useConfirmationToast>
) => {
  if (update.isPending) {
    return;
  }

  const decoded = Schema.decodeSync(SignupFormSchema)(values);

  if (enabled && decoded.slug === "") {
    onSlugRequired();

    return;
  }

  update.mutate(
    {
      buttonLabel: decoded.buttonLabel,
      description: decoded.description === "" ? null : decoded.description,
      enabled,
      heading: decoded.heading === "" ? null : decoded.heading,
      slug: decoded.slug === "" ? null : decoded.slug,
      successMessage:
        decoded.successMessage === "" ? null : decoded.successMessage,
    },
    {
      onError: (error) => {
        if (isApiErrorTag(error, "SignupFormSlugRequired")) {
          onSlugRequired();
        } else if (isApiErrorTag(error, "SignupFormSlugTaken")) {
          onSlugTaken();
        }
      },
      onSuccess: (updated) => {
        onSaved({
          buttonLabel: updated.buttonLabel,
          description: updated.description ?? "",
          enabled: updated.enabled,
          heading: updated.heading ?? "",
          slug: updated.slug ?? "",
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
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-kumo-hairline bg-kumo-recessed px-3 py-2">
      <span className="mq-inline-mono min-w-0 flex-1 overflow-x-auto text-xs whitespace-nowrap text-kumo-subtle">
        {hostedUrl}
      </span>
      <div className="flex flex-wrap items-center gap-2">
        {isLive ? (
          <LinkButton
            href={hostedUrl}
            icon={ArrowSquareOutIcon}
            rel="noopener noreferrer"
            size="sm"
            target="_blank"
            variant="secondary"
          >
            Open hosted page
            <span className="sr-only"> (opens in a new tab)</span>
          </LinkButton>
        ) : null}
        <Button
          icon={CopyIcon}
          onClick={() => copyToClipboard(hostedUrl, "signup URL", toasts)}
          size="sm"
          type="button"
          variant="secondary"
        >
          Copy URL
        </Button>
      </div>
    </div>
    {hostedStatusNote === undefined ? null : (
      <p className="text-sm text-kumo-subtle">{hostedStatusNote}</p>
    )}
  </>
);

const EmbedSignupSection = ({
  captchaMode,
  embedHtml,
  embedStatusNote,
  toasts,
}: {
  captchaMode: SignupForm["captchaMode"];
  embedHtml: string | null;
  embedStatusNote: string | undefined;
  toasts: ReturnType<typeof useConfirmationToast>;
}) => (
  <SettingsSection
    about={
      captchaMode === "turnstile"
        ? "HTML form snippet that posts directly to your Mailquilt endpoint. Includes Cloudflare Turnstile for bot protection."
        : "Plain HTML form with no tracking scripts required. Posts directly to your Mailquilt endpoint."
    }
    title="Embed on your site"
  >
    {embedHtml === null ? (
      <p className="rounded-lg border border-dashed border-(--mq-logo-slot) px-4 py-5 text-sm text-kumo-subtle">
        Set a page address and save the form above to generate an embeddable
        HTML snippet.
      </p>
    ) : (
      <div className="flex flex-col gap-3">
        {captchaMode === "turnstile" ? (
          <Banner
            description="This snippet loads Cloudflare’s Turnstile script (challenges.cloudflare.com/turnstile/v0/api.js) and requires the verification widget before submitting. If your site uses a Content Security Policy, allow challenges.cloudflare.com for scripts and frames."
            title="Includes Cloudflare Turnstile"
            variant="secondary"
          />
        ) : null}
        {embedStatusNote === undefined ? null : (
          <p className="text-sm text-kumo-subtle">{embedStatusNote}</p>
        )}
        <pre className="mq-inline-mono overflow-x-auto rounded-lg border border-kumo-hairline bg-kumo-recessed px-4 py-3 text-xs whitespace-pre text-kumo-strong">
          {embedHtml}
        </pre>
        <div className="flex justify-end">
          <Button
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
    )}
  </SettingsSection>
);

interface SignupFormDraft {
  readonly buttonLabel: string;
  readonly description: string;
  readonly enabled: boolean;
  readonly heading: string;
  readonly slug: string;
  readonly successMessage: string;
}

const signupFormsEqual = (left: SignupFormDraft, right: SignupFormDraft) =>
  left.enabled === right.enabled &&
  left.slug === right.slug &&
  left.heading === right.heading &&
  left.description === right.description &&
  left.buttonLabel === right.buttonLabel &&
  left.successMessage === right.successMessage;

const SignupFormEditor = ({
  list,
  organization,
  signupForm,
}: {
  list: List;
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

  const sourceDraft = useMemo<SignupFormDraft>(
    () => ({
      buttonLabel: signupForm.buttonLabel,
      description: signupForm.description ?? "",
      enabled: signupForm.enabled,
      heading: signupForm.heading ?? "",
      slug: signupForm.slug ?? "",
      successMessage: signupForm.successMessage ?? "",
    }),
    [
      signupForm.buttonLabel,
      signupForm.description,
      signupForm.enabled,
      signupForm.heading,
      signupForm.slug,
      signupForm.successMessage,
    ]
  );

  const synced = useSyncedDraft(sourceDraft, {
    isEqual: signupFormsEqual,
    resetKey: list.id,
  });

  const { enabled } = synced.draft;

  const clearUpdateError = () => {
    if (update.isError) {
      update.reset();
    }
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
      description: synced.draft.description,
      heading: synced.draft.heading,
      slug: synced.draft.slug,
      successMessage: synced.draft.successMessage,
    },
    onSubmit: ({ value }) => {
      submitSignupFormValues(
        value,
        enabled,
        () =>
          setSlugError("Enter a page address before enabling the signup form."),
        () =>
          setSlugError("That page address is already in use. Choose another."),
        (savedDraft) => {
          synced.markSaved(savedDraft);
          form.reset({
            buttonLabel: savedDraft.buttonLabel,
            description: savedDraft.description,
            heading: savedDraft.heading,
            slug: savedDraft.slug,
            successMessage: savedDraft.successMessage,
          });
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
      current.description !== synced.draft.description ||
      current.heading !== synced.draft.heading ||
      current.slug !== synced.draft.slug ||
      current.successMessage !== synced.draft.successMessage
    ) {
      form.reset({
        buttonLabel: synced.draft.buttonLabel,
        description: synced.draft.description,
        heading: synced.draft.heading,
        slug: synced.draft.slug,
        successMessage: synced.draft.successMessage,
      });
    }
  }, [form, synced.draft, synced.isDirty]);

  const guard = useUnsavedChangesGuard(synced.isDirty);

  const failedOtherwise =
    update.isError &&
    !isApiErrorTag(update.error, "SignupFormSlugRequired") &&
    !isApiErrorTag(update.error, "SignupFormSlugTaken");

  const botProtectionNote =
    signupForm.captchaMode === "turnstile"
      ? "Protected by rate limits and Cloudflare Turnstile."
      : "Protected by rate limits and a hidden honeypot field.";

  const hostedStatusNote = signupStatusNote(
    signupForm.enabled,
    enabled,
    "page"
  );

  const embedStatusNote = signupStatusNote(signupForm.enabled, enabled, "form");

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
        captchaMode={signupForm.captchaMode}
        embedHtml={signupForm.embedHtml}
        embedStatusNote={embedStatusNote}
        toasts={toasts}
      />
      <UnsavedChangesDialog guard={guard} />
    </div>
  );
};

/**
 * Configures a List's hosted signup page and provides the copyable plain-HTML
 * embed snippet.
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

  if (loadingFirstTime(listQuery) || loadingFirstTime(formQuery)) {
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
          key={list.id}
          list={list}
          organization={organization}
          signupForm={formQuery.data}
        />
      </div>
    </PageFrame>
  );
};
