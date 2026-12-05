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
import { Predicate, Schema, SchemaTransformation } from "effect";
import { useId, useRef, useState } from "react";

import { matchApiError } from "../api-errors.ts";
import { loadingFirstTime } from "../api.ts";
import { FormField } from "../forms/form-field.tsx";
import { submitForm } from "../forms/submit-form.ts";
import { CopyIcon } from "../icons/icons.tsx";
import { EmptyState, LoadFailed } from "../layout/empty-state.tsx";
import { PageFrame } from "../layout/page-frame.tsx";
import { PageHeader } from "../layout/page-header.tsx";
import { PageAreaLoading } from "../layout/page-states.tsx";
import { SettingsSection } from "../layout/settings-section.tsx";
import { useConfirmationToast } from "../layout/toast.tsx";
import { useList, useSignupForm, useUpdateSignupForm } from "./audience-api.ts";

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
  const [enabled, setEnabled] = useState(signupForm.enabled);

  const clearUpdateError = () => {
    if (update.isError) {
      update.reset();
    }
  };

  const form = useForm({
    defaultValues: {
      buttonLabel: signupForm.buttonLabel,
      description: signupForm.description ?? "",
      heading: signupForm.heading ?? "",
      slug: signupForm.slug ?? "",
      successMessage: signupForm.successMessage ?? "",
    },
    onSubmit: ({ value }) => {
      if (update.isPending) {
        return;
      }

      const decoded = Schema.decodeSync(SignupFormSchema)(value);

      if (enabled && decoded.slug === "") {
        form.setFieldMeta("slug", (meta) => ({
          ...meta,
          errorMap: {
            ...meta.errorMap,
            onSubmit: {
              message: "Enter a page address before enabling the signup form.",
            },
          },
        }));
        slugInput.current?.focus();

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
            if (Predicate.isTagged(error, "SignupFormSlugRequired")) {
              form.setFieldMeta("slug", (meta) => ({
                ...meta,
                errorMap: {
                  ...meta.errorMap,
                  onSubmit: {
                    message:
                      "Enter a page address before enabling the signup form.",
                  },
                },
              }));
              slugInput.current?.focus();
            } else if (Predicate.isTagged(error, "SignupFormSlugTaken")) {
              form.setFieldMeta("slug", (meta) => ({
                ...meta,
                errorMap: {
                  ...meta.errorMap,
                  onSubmit: {
                    message:
                      "That page address is already in use. Choose another.",
                  },
                },
              }));
              slugInput.current?.focus();
            }
          },
          onSuccess: () => {
            toasts.add({ title: "Saved signup form" });
          },
        }
      );
    },
    validators: { onSubmit: Schema.toStandardSchemaV1(SignupFormSchema) },
  });

  const failedOtherwise =
    update.isError &&
    !Predicate.isTagged(update.error, "SignupFormSlugRequired") &&
    !Predicate.isTagged(update.error, "SignupFormSlugTaken");

  const botProtectionNote =
    signupForm.captchaMode === "turnstile"
      ? "Protected by rate limits and Cloudflare Turnstile."
      : "Protected by rate limits and a hidden honeypot field.";

  return (
    <div className="flex flex-col divide-y divide-kumo-hairline">
      <div className="pb-10">
        <SettingsSection
          about={
            signupForm.enabled
              ? `Anyone with this link can subscribe. ${botProtectionNote}`
              : `Turn on the signup form to accept subscriptions at this link. ${botProtectionNote}`
          }
          footer={
            <Button
              aria-busy={update.isPending}
              form={formId}
              type="submit"
              variant="primary"
            >
              {update.isPending ? "Saving…" : "Save form"}
            </Button>
          }
          title="Hosted signup page"
        >
          <form
            className="flex flex-col gap-5"
            id={formId}
            noValidate
            onSubmit={(event) => submitForm(event, form)}
          >
            <div className="flex items-start justify-between gap-6 border-b border-kumo-hairline pb-4">
              <div className="flex flex-col gap-1">
                <label
                  className="text-sm font-medium text-kumo-strong"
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
                    setEnabled(checked);
                    clearUpdateError();
                  }}
                />
              </div>
            </div>

            <div className="flex flex-col gap-2">
              <form.Field
                listeners={{ onChange: clearUpdateError }}
                name="slug"
              >
                {(field) => (
                  <FormField
                    autoComplete="off"
                    className="w-full font-mono text-xs"
                    description="Lowercase letters, numbers, and hyphens."
                    field={field}
                    label="Page address"
                    placeholder="weekly-newsletter"
                    ref={slugInput}
                  />
                )}
              </form.Field>
              {signupForm.hostedUrl === null ? null : (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-kumo-recessed px-3 py-2">
                    <span className="font-mono text-xs break-all text-kumo-subtle">
                      {signupForm.hostedUrl}
                    </span>
                    <Button
                      icon={CopyIcon}
                      onClick={() =>
                        copyToClipboard(
                          signupForm.hostedUrl ?? "",
                          "signup URL",
                          toasts
                        )
                      }
                      size="sm"
                      type="button"
                      variant="secondary"
                    >
                      Copy URL
                    </Button>
                  </div>
                  {signupForm.enabled ? null : (
                    <p className="text-sm text-kumo-subtle">
                      This signup page is currently turned off. Enable and save
                      the form above before sharing this link.
                    </p>
                  )}
                </>
              )}
            </div>

            <form.Field
              listeners={{ onChange: clearUpdateError }}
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
              listeners={{ onChange: clearUpdateError }}
              name="description"
            >
              {(field) => (
                <FormField
                  className="w-full"
                  field={field}
                  label="Description"
                  placeholder="Optional short note shown under the heading."
                  rows={2}
                />
              )}
            </form.Field>

            <form.Field
              listeners={{ onChange: clearUpdateError }}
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
              listeners={{ onChange: clearUpdateError }}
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
      </div>

      <div className="pt-10">
        <SettingsSection
          about="Plain HTML form with no tracking scripts required. Posts directly to your Mailquilt endpoint."
          title="Embed on your site"
        >
          {signupForm.embedHtml === null ? (
            <p className="rounded-lg border border-dashed border-(--mq-logo-slot) px-4 py-5 text-sm text-kumo-subtle">
              Set a page address and save the form above to generate an
              embeddable HTML snippet.
            </p>
          ) : (
            <div className="flex flex-col gap-3">
              {signupForm.enabled ? null : (
                <p className="text-sm text-kumo-subtle">
                  This signup form is currently turned off. Enable and save the
                  form above before embedding it on your site.
                </p>
              )}
              <pre className="overflow-x-auto rounded-lg bg-kumo-recessed p-4 font-mono text-xs text-kumo-strong">
                {signupForm.embedHtml}
              </pre>
              <div className="flex justify-end">
                <Button
                  icon={CopyIcon}
                  onClick={() =>
                    copyToClipboard(
                      signupForm.embedHtml ?? "",
                      "embed snippet",
                      toasts
                    )
                  }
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
      </div>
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
          <h1 className="sr-only">Signup form</h1>
          <EmptyState
            actions={
              <LinkButton href="/lists" variant="secondary">
                Back to lists
              </LinkButton>
            }
            description="It may belong to another organization, or the link is out of date."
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
          <h1 className="sr-only">Signup form</h1>
          <LoadFailed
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
