import { Banner, Button } from "@cloudflare/kumo";
import { DomainName, PostalAddress, postalAddressLine } from "@repo/domain";
import type { Organization } from "@repo/domain";
import { useForm, useStore } from "@tanstack/react-form";
import { Predicate, Schema } from "effect";
import { useId, useState } from "react";

import { FormField } from "../forms/form-field.tsx";
import { submitForm } from "../forms/submit-form.ts";
import { PageFrame } from "../layout/page-frame.tsx";
import { PageHeader } from "../layout/page-header.tsx";
import { SettingsSection } from "../layout/settings-section.tsx";
import { useConfirmationToast } from "../layout/toast.tsx";
import {
  useUpdatePostalAddress,
  useUpdateTrackingDomain,
} from "./organizations.tsx";

const AddressForm = Schema.Struct({ postalAddress: PostalAddress });
const TrackingDomainForm = Schema.Struct({ trackingDomain: DomainName });

const FooterAsTyped = ({
  name,
  postalAddress,
}: {
  name: string;
  postalAddress: string;
}) => (
  <figure className="m-0 flex flex-col gap-2">
    <figcaption className="text-sm font-medium text-kumo-subtle">
      How it ends every campaign
    </figcaption>
    <div className="flex flex-col items-center gap-1.5 rounded-xl bg-kumo-recessed px-4 py-5 text-center text-sm text-pretty break-words text-kumo-subtle">
      <p>
        Don’t want these emails? <span className="underline">Unsubscribe</span>{" "}
        or <span className="underline">manage your preferences</span>
      </p>
      {postalAddress.trim() === "" ? (
        <p className="rounded-md border border-dashed border-(--mq-logo-slot) px-2.5 py-0.5">
          Your postal address goes here
        </p>
      ) : (
        <p className="max-w-full">{postalAddressLine(name, postalAddress)}</p>
      )}
    </div>
  </figure>
);

const PostalAddressSection = ({
  organization,
}: {
  organization: Organization;
}) => {
  const update = useUpdatePostalAddress(organization.id);
  const toasts = useConfirmationToast();
  const formId = useId();

  const form = useForm({
    defaultValues: { postalAddress: organization.postalAddress ?? "" },
    onSubmit: ({ value }) => {
      if (update.isPending) {
        return;
      }

      const { postalAddress } = Schema.decodeSync(AddressForm)(value);

      update.mutate(postalAddress, {
        onSuccess: () => toasts.add({ title: "Saved the postal address" }),
      });
    },
    validators: { onSubmit: Schema.toStandardSchemaV1(AddressForm) },
  });

  const typed = useStore(form.store, (state) => state.values.postalAddress);

  return (
    <SettingsSection
      about="Anti-spam laws ask every marketing email to say where you can be reached by post, so each campaign ends with it."
      footer={
        <Button
          aria-busy={update.isPending}
          form={formId}
          type="submit"
          variant="primary"
        >
          {update.isPending ? "Saving…" : "Save changes"}
        </Button>
      }
      title="Postal address"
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
              description="A street address, PO box or registered mailbox. Line breaks become commas in the email."
              field={field}
              label="Postal address"
              rows={4}
            />
          )}
        </form.Field>
        <FooterAsTyped name={organization.name} postalAddress={typed} />
        {update.isError ? (
          <Banner
            role="alert"
            title="Mailquilt couldn’t save the postal address. Check your connection, then try again."
            variant="error"
          />
        ) : null}
      </form>
    </SettingsSection>
  );
};

const TrackedLinkPreview = ({ trackingDomain }: { trackingDomain: string }) => {
  const cleaned = trackingDomain.trim().toLowerCase();

  return (
    <figure className="m-0 flex flex-col gap-1.5">
      <figcaption className="text-xs font-medium text-kumo-subtle">
        How tracked links read
      </figcaption>
      {cleaned === "" ? (
        <div className="flex justify-center rounded-lg bg-kumo-recessed px-3.5 py-2.5 text-sm text-kumo-subtle">
          <span className="rounded-md border border-dashed border-(--mq-logo-slot) px-2.5 py-0.5">
            Your tracking domain goes here
          </span>
        </div>
      ) : (
        <div className="rounded-lg bg-kumo-recessed px-3.5 py-2.5 font-mono text-xs break-all text-kumo-strong">
          https://{cleaned}/t/c?token=…
        </div>
      )}
    </figure>
  );
};

const trackingDomainErrorMessage = (error: Error) =>
  Predicate.isTagged(error, "InsufficientRole")
    ? "Only an organization owner or admin can change the tracking domain."
    : "Mailquilt couldn’t save the tracking domain. Check your connection, then try again.";

const TrackingDomainSection = ({
  organization,
}: {
  organization: Organization;
}) => {
  const update = useUpdateTrackingDomain(organization.id);
  const toasts = useConfirmationToast();
  const formId = useId();
  const [action, setAction] = useState<"clear" | "save">("save");

  const form = useForm({
    defaultValues: { trackingDomain: organization.trackingDomain ?? "" },
    onSubmit: ({ value }) => {
      if (update.isPending) {
        return;
      }

      const { trackingDomain } = Schema.decodeSync(TrackingDomainForm)(value);
      setAction("save");

      update.mutate(trackingDomain, {
        onSuccess: () => toasts.add({ title: "Saved the tracking domain" }),
      });
    },
    validators: { onSubmit: Schema.toStandardSchemaV1(TrackingDomainForm) },
  });

  const typed = useStore(form.store, (state) => state.values.trackingDomain);
  const saving = update.isPending && action === "save";
  const clearing = update.isPending && action === "clear";

  const clearDomain = () => {
    if (update.isPending) {
      return;
    }

    setAction("clear");
    update.mutate(null, {
      onSuccess: () => {
        form.setFieldValue("trackingDomain", "");
        toasts.add({ title: "Cleared the tracking domain" });
      },
    });
  };

  return (
    <SettingsSection
      about="Tracked links and open pixels use this domain instead of the app’s own address. Required on hosted installs to enable tracking."
      footer={
        <div className="flex items-center gap-2">
          {organization.trackingDomain === null ? null : (
            <Button
              aria-busy={clearing}
              onClick={clearDomain}
              type="button"
              variant="secondary"
            >
              {clearing ? "Clearing…" : "Clear domain"}
            </Button>
          )}
          <Button
            aria-busy={saving}
            form={formId}
            type="submit"
            variant="primary"
          >
            {saving ? "Saving…" : "Save changes"}
          </Button>
        </div>
      }
      title="Tracking domain"
    >
      <form
        className="flex flex-col gap-4"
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
          name="trackingDomain"
        >
          {(field) => (
            <FormField
              autoCapitalize="none"
              autoComplete="off"
              className="w-full max-sm:h-11 pointer-coarse:h-11"
              description="Point a CNAME record from this host to your Mailquilt endpoint with HTTPS enabled."
              field={field}
              label="Tracking domain"
              placeholder="track.yourdomain.com"
              size="base"
              spellCheck={false}
            />
          )}
        </form.Field>
        <TrackedLinkPreview trackingDomain={typed} />
        {update.isError ? (
          <Banner
            role="alert"
            title={trackingDomainErrorMessage(update.error)}
            variant="error"
          />
        ) : null}
      </form>
    </SettingsSection>
  );
};

/**
 * The settings of the Organization this tab works in, for its members:
 * the postal address every Campaign ends with, and the optional custom
 * tracking domain for open and click tracking links.
 */
export const OrganizationSettingsPage = ({
  organization,
}: {
  organization: Organization;
}) => (
  <PageFrame>
    <div className="mq-capped">
      <PageHeader
        description={`These apply to everyone in ${organization.name}.`}
        title="Settings"
        titleDetail={organization.name}
      />
      <div>
        <PostalAddressSection organization={organization} />
        <TrackingDomainSection organization={organization} />
      </div>
    </div>
  </PageFrame>
);
