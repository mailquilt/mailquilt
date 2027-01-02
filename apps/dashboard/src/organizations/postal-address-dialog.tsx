import { Banner } from "@cloudflare/kumo";
import {
  DEFAULT_RECIPIENT_LOCALE,
  normalizeLegalFooter,
  PostalAddress,
  postalAddressLine,
  RECIPIENT_EMAIL_FOOTER_COPY,
  textDirectionOf,
} from "@repo/domain";
import type { Organization, RecipientLocale } from "@repo/domain";
import { useForm, useStore } from "@tanstack/react-form";
import { Schema } from "effect";
import { Fragment, useId, useRef } from "react";

import { matchApiError } from "../api-errors.ts";
import { FormField } from "../forms/form-field.tsx";
import { submitForm } from "../forms/submit-form.ts";
import { useT } from "../i18n/i18n-context.tsx";
import type { NamespaceTranslator } from "../i18n/namespaces.ts";
import { ActionDialog } from "../layout/action-dialog.tsx";
import { useConfirmationToast } from "../layout/toast.tsx";
import { useUpdatePostalAddress } from "./organizations.tsx";

const AddressForm = Schema.Struct({ postalAddress: PostalAddress });

/** Maps API errors from saving an Organization's postal address to user-facing copy. */
export const postalAddressErrorMessage = (
  error: Error,
  t?: NamespaceTranslator<"settings">
) =>
  matchApiError(error, {
    fallback: t
      ? t("orgPostalSaveErrorFallback")
      : "Mailquilt couldn’t save the postal address. Check your connection, then try again.",
    overrides: {
      InsufficientRole: t
        ? t("orgPostalReadOnlyNote")
        : "Only an organization owner or admin can change the postal address.",
    },
  });

const FOOTER_LINK_TOKENS = /(?<token>\{unsubscribe\}|\{preferences\})/gu;

const renderFooterPreviewLine = (locale: RecipientLocale) => {
  const copy = RECIPIENT_EMAIL_FOOTER_COPY[locale];
  const segments = copy.htmlLine.split(FOOTER_LINK_TOKENS);

  return segments.map((segment, index) => {
    if (segment === "{unsubscribe}") {
      return (
        <span className="underline" key={`unsub-${index}`}>
          {copy.unsubscribeLink}
        </span>
      );
    }

    if (segment === "{preferences}") {
      return (
        <span className="underline" key={`prefs-${index}`}>
          {copy.preferencesLink}
        </span>
      );
    }

    return <Fragment key={`text-${index}`}>{segment}</Fragment>;
  });
};

/** Live preview of the campaign footer showing the selected locale, direction, postal address, and optional legal footer. */
export const PostalAddressFooterPreview = ({
  caption,
  legalFooter,
  locale = DEFAULT_RECIPIENT_LOCALE,
  name,
  postalAddress,
}: {
  readonly caption?: string | undefined;
  readonly legalFooter?: string | null | undefined;
  readonly locale?: RecipientLocale | undefined;
  readonly name: string;
  readonly postalAddress: string;
}) => {
  const t = useT("settings");
  const dir = textDirectionOf(locale);
  const legalLines = normalizeLegalFooter(legalFooter);

  return (
    <figure className="m-0 flex flex-col gap-2">
      <figcaption className="text-xs font-medium text-kumo-subtle">
        {caption ?? t("orgPostalPreviewCaption")}
      </figcaption>
      <div
        className="flex flex-col items-center gap-1.5 rounded-xl bg-kumo-recessed px-4 py-5 text-center text-sm text-pretty break-words text-kumo-subtle"
        dir={dir}
        lang={locale}
      >
        <p>{renderFooterPreviewLine(locale)}</p>
        {postalAddress.trim() === "" ? (
          <p
            className="rounded-md border border-dashed border-(--mq-logo-slot) px-2.5 py-0.5"
            dir="ltr"
          >
            {t("orgPostalPreviewPlaceholder")}
          </p>
        ) : (
          <p className="max-w-full">{postalAddressLine(name, postalAddress)}</p>
        )}
        {legalLines === null ? null : (
          <p className="mt-1 max-w-full whitespace-pre-line">
            {legalLines.join("\n")}
          </p>
        )}
      </div>
    </figure>
  );
};

/**
 * Shared dialog (bottom sheet on phones `< 640px`) for adding or updating an
 * Organization's postal address in place without navigating away to Settings.
 */
export const PostalAddressDialog = ({
  finalFocus,
  onExited,
  onOpenChange,
  onSaved,
  open,
  organization,
}: {
  readonly finalFocus: React.RefObject<HTMLElement | null>;
  readonly onExited?: () => void;
  readonly onOpenChange: (open: boolean) => void;
  readonly onSaved?: (saved: Organization) => void;
  readonly open: boolean;
  readonly organization: Organization;
}) => {
  const t = useT("settings");
  const tCommon = useT("common");
  const update = useUpdatePostalAddress(organization.id);
  const toasts = useConfirmationToast();
  const formId = useId();
  const areaRef = useRef<HTMLTextAreaElement>(null);

  const form = useForm({
    defaultValues: { postalAddress: organization.postalAddress ?? "" },
    onSubmit: ({ value }) => {
      if (update.isPending) {
        return;
      }

      const { postalAddress } = Schema.decodeSync(AddressForm)(value);

      update.mutate(postalAddress, {
        onSuccess: (saved) => {
          toasts.add({ title: t("orgPostalSavedToast") });
          onSaved?.(saved);
          onOpenChange(false);
        },
      });
    },
    validators: { onSubmit: Schema.toStandardSchemaV1(AddressForm) },
  });

  const typed = useStore(form.store, (state) => state.values.postalAddress);

  return (
    <ActionDialog
      actionLabel={t("orgPostalDialogSaveAction")}
      busy={update.isPending}
      description={t("orgPostalDialogDescription")}
      dismissLabel={tCommon("cancel")}
      finalFocus={finalFocus}
      formId={formId}
      initialFocus={areaRef}
      onExited={onExited}
      onOpenChange={onOpenChange}
      open={open}
      title={t("orgPostalDialogTitle")}
    >
      <form
        className="flex flex-col gap-5"
        id={formId}
        noValidate
        onSubmit={(event) => submitForm(event, form)}
      >
        <form.Field
          listeners={{
            onChange: () => {
              if (update.isError) {
                update.reset();
              }
            },
          }}
          name="postalAddress"
        >
          {(field) => (
            <FormField
              areaRef={areaRef}
              className="resize-none"
              description={t("orgPostalDialogFieldHelp")}
              field={field}
              label={t("orgPostalFieldLabel")}
              rows={3}
            />
          )}
        </form.Field>
        <PostalAddressFooterPreview
          legalFooter={organization.legalFooter}
          locale={organization.recipientLocale}
          name={organization.name}
          postalAddress={typed}
        />
        {update.isError ? (
          <Banner
            role="alert"
            title={postalAddressErrorMessage(update.error, t)}
            variant="error"
          />
        ) : null}
      </form>
    </ActionDialog>
  );
};
