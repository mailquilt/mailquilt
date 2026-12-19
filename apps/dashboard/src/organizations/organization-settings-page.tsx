import { Banner, Button, Tabs } from "@cloudflare/kumo";
import {
  DomainName,
  PostalAddress,
  postalAddressLine,
  RECENT_SIGN_IN_WINDOW_MINUTES,
} from "@repo/domain";
import type { Organization, SecurityEventId } from "@repo/domain";
import { useForm, useStore } from "@tanstack/react-form";
import { Schema } from "effect";
import { useId, useRef, useState } from "react";

import { matchApiError, recentSignInMessage } from "../api-errors.ts";
import { FormField } from "../forms/form-field.tsx";
import { submitForm } from "../forms/submit-form.ts";
import { WarningCircleIcon } from "../icons/icons.tsx";
import { ActionDialog, useDialog } from "../layout/action-dialog.tsx";
import { BusyButton } from "../layout/busy-button.tsx";
import type { PageCursor } from "../layout/cursor-pager.tsx";
import { PageFrame } from "../layout/page-frame.tsx";
import { PageHeader } from "../layout/page-header.tsx";
import { SettingsSection } from "../layout/settings-section.tsx";
import { useConfirmationToast } from "../layout/toast.tsx";
import { AddressChecksTab } from "./address-checks-tab.tsx";
import {
  ApiKeysTab,
  MembersTab,
  SecurityLogTab,
} from "./organization-settings-tabs.tsx";
import {
  useDeleteOrganization,
  useUpdatePostalAddress,
  useUpdateTrackingDomain,
} from "./organizations.tsx";
import { hasOrgRole } from "./roles.ts";
import type { SecurityEventsFilter } from "./security-events-api.ts";

export type OrganizationSettingsTab =
  | "address-checks"
  | "api-keys"
  | "general"
  | "members"
  | "security";

const SETTINGS_TABS: readonly {
  readonly id: OrganizationSettingsTab;
  readonly label: string;
}[] = [
  { id: "general", label: "General" },
  { id: "members", label: "Members" },
  { id: "api-keys", label: "API keys" },
  { id: "address-checks", label: "Address checks" },
  { id: "security", label: "Security log" },
];

const isOrganizationSettingsTab = (
  value: string
): value is OrganizationSettingsTab =>
  SETTINGS_TABS.some((tab) => tab.id === value);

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
    <figcaption className="text-xs font-medium text-kumo-subtle">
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

const postalAddressErrorMessage = (error: Error) =>
  matchApiError(error, {
    fallback:
      "Mailquilt couldn’t save the postal address. Check your connection, then try again.",
    overrides: {
      InsufficientRole:
        "Only an organization owner or admin can change the postal address.",
    },
  });

const PostalAddressSection = ({
  organization,
}: {
  organization: Organization;
}) => {
  const canManage = hasOrgRole(organization.role, "admin");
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

  if (!canManage) {
    return (
      <SettingsSection
        about="Anti-spam laws ask every marketing email to say where you can be reached by post, so each campaign ends with it."
        title="Postal address"
      >
        <div className="flex flex-col gap-5">
          {organization.postalAddress === null ? (
            <p className="text-sm text-kumo-subtle">
              No postal address set yet.
            </p>
          ) : (
            <p className="text-sm whitespace-pre-line text-kumo-strong">
              {organization.postalAddress}
            </p>
          )}
          <FooterAsTyped
            name={organization.name}
            postalAddress={organization.postalAddress ?? ""}
          />
          <p className="text-sm text-kumo-subtle">
            Only an organization owner or admin can change the postal address.
          </p>
        </div>
      </SettingsSection>
    );
  }

  return (
    <SettingsSection
      about="Anti-spam laws ask every marketing email to say where you can be reached by post, so each campaign ends with it."
      footer={
        <BusyButton
          busy={update.isPending}
          busyLabel="Saving…"
          form={formId}
          type="submit"
          variant="primary"
        >
          Save changes
        </BusyButton>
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
            title={postalAddressErrorMessage(update.error)}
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

const trackingDomainErrorMessage = (error: Error, action: "clear" | "save") =>
  matchApiError(error, {
    fallback:
      action === "clear"
        ? "Mailquilt couldn’t clear the tracking domain. Check your connection, then try again."
        : "Mailquilt couldn’t save the tracking domain. Check your connection, then try again.",
    overrides: {
      InsufficientRole:
        "Only an organization owner or admin can change the tracking domain.",
      TrackingDomainUnavailable:
        "That tracking domain isn’t available. Choose a different domain.",
    },
  });

const TrackingDomainSection = ({
  organization,
}: {
  organization: Organization;
}) => {
  const canManage = hasOrgRole(organization.role, "admin");
  const update = useUpdateTrackingDomain(organization.id);
  const toasts = useConfirmationToast();
  const formId = useId();
  const [action, setAction] = useState<"clear" | "save">("save");
  const trackingInputRef = useRef<HTMLInputElement>(null);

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
        trackingInputRef.current?.focus();
        toasts.add({ title: "Cleared the tracking domain" });
      },
    });
  };

  if (!canManage) {
    return (
      <SettingsSection
        about="Tracked links and open pixels use this domain instead of the app’s own address. Required on hosted installs to enable tracking."
        title="Tracking domain"
      >
        <div className="flex flex-col gap-4">
          {organization.trackingDomain === null ? (
            <p className="text-sm text-kumo-subtle">
              No tracking domain configured.
            </p>
          ) : (
            <p className="font-mono text-sm text-kumo-strong">
              {organization.trackingDomain}
            </p>
          )}
          <TrackedLinkPreview
            trackingDomain={organization.trackingDomain ?? ""}
          />
          <p className="text-sm text-kumo-subtle">
            Only an organization owner or admin can change the tracking domain.
          </p>
        </div>
      </SettingsSection>
    );
  }

  return (
    <SettingsSection
      about="Tracked links and open pixels use this domain instead of the app’s own address. Required on hosted installs to enable tracking."
      footer={
        <>
          {organization.trackingDomain === null ? null : (
            <BusyButton
              busy={clearing}
              busyLabel="Clearing…"
              onClick={clearDomain}
              type="button"
              variant="secondary"
            >
              Clear domain
            </BusyButton>
          )}
          <BusyButton
            busy={saving}
            busyLabel="Saving…"
            form={formId}
            type="submit"
            variant="primary"
          >
            Save changes
          </BusyButton>
        </>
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
              ref={trackingInputRef}
              size="base"
              spellCheck={false}
            />
          )}
        </form.Field>
        <TrackedLinkPreview trackingDomain={typed} />
        {update.isError ? (
          <Banner
            role="alert"
            title={trackingDomainErrorMessage(update.error, action)}
            variant="error"
          />
        ) : null}
      </form>
    </SettingsSection>
  );
};

const deleteOrgErrorMessage = (error: Error) =>
  matchApiError(error, {
    fallback:
      "Mailquilt couldn’t delete the organization. Check your connection, then try again.",
    overrides: {
      InsufficientRole:
        "Only an organization owner can delete this organization.",
      RecentSignInRequired: recentSignInMessage("Deleting an organization"),
    },
  });

const confirmOrganizationNameSchema = (name: string) =>
  Schema.Struct({
    confirmation: Schema.Trim.check(
      Schema.makeFilter((value) => value === name, {
        message: `Type “${name}” to confirm deletion.`,
      })
    ),
  });

const TRAILING_PERIOD = /\.+$/u;
const sentenceEnd = (name: string) => `${name.replace(TRAILING_PERIOD, "")}.`;

const EMPTY_SECURITY_FILTER: SecurityEventsFilter = {};

const DeleteOrganizationDialog = ({
  finalFocus,
  onDeleted,
  onExited,
  onOpenChange,
  open,
  organization,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onExited: () => void;
  readonly finalFocus: React.RefObject<HTMLButtonElement | null>;
  readonly organization: Organization;
  readonly onDeleted?: () => void;
}) => {
  const remove = useDeleteOrganization(organization.id);
  const toasts = useConfirmationToast();
  const formId = useId();
  const confirmRef = useRef<HTMLInputElement>(null);

  const form = useForm({
    defaultValues: { confirmation: "" },
    onSubmit: () => {
      if (remove.isPending) {
        return;
      }

      remove.mutate(undefined, {
        onSuccess: () => {
          toasts.add({ title: `Deleted ${organization.name}` });
          onOpenChange(false);
          onDeleted?.();
        },
      });
    },
    validators: {
      onSubmit: Schema.toStandardSchemaV1(
        confirmOrganizationNameSchema(organization.name)
      ),
    },
  });

  return (
    <ActionDialog
      actionLabel="Delete organization"
      busy={remove.isPending}
      description={`This permanently deletes ${organization.name}, its contacts, lists, campaigns, API keys, and provider connections. This cannot be undone.`}
      destructive
      finalFocus={finalFocus}
      formId={formId}
      initialFocus={confirmRef}
      onExited={onExited}
      onOpenChange={onOpenChange}
      open={open}
      title="Delete organization"
    >
      <form
        className="flex flex-col gap-4"
        id={formId}
        noValidate
        onSubmit={(event) => submitForm(event, form)}
      >
        <form.Field name="confirmation">
          {(field) => (
            <FormField
              autoComplete="off"
              description={`Type “${organization.name}” to confirm.`}
              field={field}
              label="Organization name"
              placeholder={organization.name}
              ref={confirmRef}
              required
            />
          )}
        </form.Field>
        {remove.isError ? (
          <Banner
            icon={<WarningCircleIcon />}
            role="alert"
            title={deleteOrgErrorMessage(remove.error)}
            variant="error"
          />
        ) : null}
      </form>
    </ActionDialog>
  );
};

const DeleteOrganizationSection = ({
  onDeleted,
  organization,
}: {
  readonly organization: Organization;
  readonly onDeleted?: () => void;
}) => {
  const dialog = useDialog();
  const buttonRef = useRef<HTMLButtonElement>(null);

  return (
    <>
      {organization.role === "owner" ? (
        <SettingsSection
          about={`Permanently deletes ${organization.name}, its contacts, lists, campaigns, and provider connections. Requires a sign-in within the last ${RECENT_SIGN_IN_WINDOW_MINUTES} minutes.`}
          title="Delete organization"
        >
          <div className="flex flex-col gap-4 rounded-xl border border-kumo-hairline bg-kumo-elevated px-4 py-4 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-sm text-kumo-subtle">
              This cannot be undone. All owners are notified by email when an
              organization is deleted.
            </p>
            <Button
              className="shrink-0 max-sm:h-11 max-sm:w-full max-sm:justify-center"
              onClick={() => dialog.setOpen(true)}
              ref={buttonRef}
              type="button"
              variant="secondary-destructive"
            >
              Delete organization
            </Button>
          </div>
        </SettingsSection>
      ) : null}
      <DeleteOrganizationDialog
        finalFocus={buttonRef}
        key={dialog.key}
        onDeleted={onDeleted}
        onExited={dialog.handleExited}
        onOpenChange={dialog.handleOpenChange}
        open={dialog.open}
        organization={organization}
      />
    </>
  );
};

/**
 * Tabbed Organization settings (Direction A: General, Members, API keys,
 * Security log). Defaults to `general` so `/settings` immediately shows
 * Postal address and Tracking domain.
 */
export const OrganizationSettingsPage = ({
  activeTab,
  onDeleted,
  onSecurityPage,
  onTabChange,
  organization,
  securityFilter = EMPTY_SECURITY_FILTER,
}: {
  readonly organization: Organization;
  readonly activeTab?: OrganizationSettingsTab;
  readonly onTabChange?: (tab: OrganizationSettingsTab) => void;
  readonly securityFilter?: SecurityEventsFilter;
  readonly onSecurityPage?: (cursor: PageCursor<SecurityEventId>) => void;
  readonly onDeleted?: () => void;
}) => {
  const [localTab, setLocalTab] = useState<OrganizationSettingsTab>("general");
  const [localFilter, setLocalFilter] = useState<SecurityEventsFilter>({});
  const tabsId = useId();

  const currentTab = activeTab ?? localTab;
  const currentFilter = onSecurityPage ? securityFilter : localFilter;

  const selectTab = (tab: OrganizationSettingsTab) => {
    if (onTabChange) {
      onTabChange(tab);
    } else {
      setLocalTab(tab);
    }
  };

  const handleSecurityPage = (cursor: PageCursor<SecurityEventId>) => {
    if (onSecurityPage) {
      onSecurityPage(cursor);
    } else {
      setLocalFilter(cursor);
    }
  };

  return (
    <PageFrame>
      <div className="mq-capped">
        <PageHeader
          description={`These apply to everyone in ${sentenceEnd(organization.name)}`}
          title="Settings"
          titleDetail={organization.name}
        />
        <div className="mt-6">
          <Tabs
            indicatorClassName="mq-tabs-indicator"
            onValueChange={(value) => {
              if (isOrganizationSettingsTab(value)) {
                selectTab(value);
              }
            }}
            tabs={SETTINGS_TABS.map((tab) => ({
              label: tab.label,
              render: (props) => (
                <button
                  {...props}
                  aria-controls={
                    tab.id === currentTab
                      ? `${tabsId}-panel-${tab.id}`
                      : undefined
                  }
                  id={`${tabsId}-tab-${tab.id}`}
                  type="button"
                />
              ),
              value: tab.id,
            }))}
            value={currentTab}
            variant="underline"
          />
        </div>
        <div
          aria-labelledby={`${tabsId}-tab-${currentTab}`}
          className="mt-6"
          id={`${tabsId}-panel-${currentTab}`}
          role="tabpanel"
        >
          {currentTab === "general" ? (
            <div>
              <PostalAddressSection organization={organization} />
              <TrackingDomainSection organization={organization} />
              <DeleteOrganizationSection
                onDeleted={onDeleted}
                organization={organization}
              />
            </div>
          ) : null}
          {currentTab === "members" ? (
            <MembersTab organization={organization} />
          ) : null}
          {currentTab === "api-keys" ? (
            <ApiKeysTab organization={organization} />
          ) : null}
          {currentTab === "address-checks" ? (
            <AddressChecksTab organization={organization} />
          ) : null}
          {currentTab === "security" ? (
            <SecurityLogTab
              filter={currentFilter}
              onPage={handleSecurityPage}
              organization={organization}
            />
          ) : null}
        </div>
      </div>
    </PageFrame>
  );
};
