import { Banner, LinkButton, Switch } from "@cloudflare/kumo";
import {
  ConfirmationEmailBody,
  ConfirmationEmailButtonLabel,
  ConfirmationEmailSubject,
  normalizeLegalFooter,
  RECIPIENT_CONFIRMATION_EMAIL_COPY,
  resolveConfirmationEmailCopy,
  textDirectionOf,
} from "@repo/domain";
import type {
  List,
  ListId,
  Organization,
  ProviderConnectionId,
} from "@repo/domain";
import { useForm } from "@tanstack/react-form";
import { Schema } from "effect";
import { useCallback, useEffect, useId, useMemo, useRef } from "react";

import { matchApiError } from "../../api-errors.ts";
import { loadingFirstTime } from "../../api.ts";
import { FormField } from "../../forms/form-field.tsx";
import { submitForm } from "../../forms/submit-form.ts";
import { useSyncedDraft } from "../../forms/use-synced-draft.ts";
import { BusyButton } from "../../layout/busy-button.tsx";
import {
  EmptyState,
  LoadFailed,
  PatchLoader,
} from "../../layout/empty-state.tsx";
import { PageFrame } from "../../layout/page-frame.tsx";
import { PageHeader } from "../../layout/page-header.tsx";
import { PageAreaLoading } from "../../layout/page-states.tsx";
import { SearchablePicker } from "../../layout/searchable-picker.tsx";
import type { SearchablePickerOption } from "../../layout/searchable-picker.tsx";
import { SettingsSection } from "../../layout/settings-section.tsx";
import { useConfirmationToast } from "../../layout/toast.tsx";
import {
  UnsavedChangesDialog,
  useUnsavedChangesGuard,
} from "../../layout/unsaved-changes-guard.tsx";
import { useProviderConnections } from "../../providers/providers-api.ts";
import { useList, useUpdateList } from "../audience-api.ts";
import { formatCount } from "../format.ts";
import { ListPublicTopicSection } from "./list-public-topic-section.tsx";

const DoubleOptInFormSchema = Schema.Struct({
  body: ConfirmationEmailBody,
  buttonLabel: ConfirmationEmailButtonLabel,
  subject: ConfirmationEmailSubject,
});

const connectionsFailureMessage = (error: Error) =>
  matchApiError(error, {
    fallback: "Provider connections didn’t load.",
    overrides: {
      InsufficientScope:
        "You don’t have permission to view provider connections.",
      OrganizationNotFound: "This organization is no longer available.",
    },
  });

const updateListFailureMessage = (error: Error) =>
  matchApiError(error, {
    fallback:
      "Mailquilt couldn’t save these list settings. Check your connection, then try again.",
    overrides: {
      InsufficientScope: "You don’t have permission to update list settings.",
      ListNotFound:
        "This list no longer exists. Reload the page, then try again.",
      OrganizationNotFound: "This organization is no longer available.",
      ProviderConnectionNotFound:
        "That provider connection no longer exists. Choose another connection and try again.",
    },
  });

const ProviderConnectionField = ({
  connectionsQuery,
  fallbackFocusRef,
  onChange,
  value,
}: {
  connectionsQuery: ReturnType<typeof useProviderConnections>;
  fallbackFocusRef: React.RefObject<HTMLElement | null>;
  onChange: (next: ProviderConnectionId | null) => void;
  value: ProviderConnectionId | null;
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const retriedRef = useRef(false);
  const labelId = useId();
  const triggerId = useId();
  const loadedConnections = connectionsQuery.data;

  const connectionOptions = useMemo<readonly SearchablePickerOption[]>(
    () =>
      (loadedConnections ?? []).map((connection) => ({
        detail: connection.from.email,
        id: connection.id,
        label: connection.name,
        searchText: `${connection.name} ${connection.from.email}`,
      })),
    [loadedConnections]
  );

  useEffect(() => {
    if (!retriedRef.current || connectionsQuery.data === undefined) {
      return;
    }

    retriedRef.current = false;

    if (connectionsQuery.data.length > 0) {
      containerRef.current?.querySelector<HTMLElement>("button")?.focus();
    } else {
      fallbackFocusRef.current?.focus();
    }
  }, [connectionsQuery.data, fallbackFocusRef]);

  if (loadingFirstTime(connectionsQuery)) {
    return (
      <div className="flex flex-col gap-1">
        <span className="text-base font-medium text-kumo-strong">
          Send confirmation through
        </span>
        <output className="flex items-center py-2">
          <PatchLoader />
          <span className="sr-only">Loading provider connections…</span>
        </output>
      </div>
    );
  }

  if (connectionsQuery.data === undefined) {
    return (
      <div className="flex flex-col gap-2">
        <span className="text-base font-medium text-kumo-strong">
          Send confirmation through
        </span>
        <Banner
          action={
            <BusyButton
              busy={connectionsQuery.isFetching}
              busyLabel="Retrying…"
              onClick={() => {
                retriedRef.current = true;
                connectionsQuery.refetch();
              }}
              size="sm"
              type="button"
              variant="secondary"
            >
              Try again
            </BusyButton>
          }
          className="[&>div]:flex-wrap"
          role="alert"
          title={
            connectionsQuery.isError
              ? connectionsFailureMessage(connectionsQuery.error)
              : "Provider connections didn’t load."
          }
          variant="error"
        />
      </div>
    );
  }

  if (connectionsQuery.data.length === 0) {
    return null;
  }

  const connections = connectionsQuery.data;

  const defaultConnection =
    connections.find((connection) => connection.defaultForCampaigns) ??
    connections[0];

  const defaultLabel =
    defaultConnection === undefined
      ? "Default for new campaigns"
      : `Default for new campaigns (${defaultConnection.name})`;

  const selectedConnection =
    value === null
      ? undefined
      : connections.find((connection) => connection.id === value);

  return (
    <div className="flex flex-col gap-1" ref={containerRef}>
      <label
        className="text-base font-medium text-kumo-strong"
        htmlFor={triggerId}
        id={labelId}
      >
        Send confirmation through
      </label>
      <SearchablePicker
        aria-labelledby={labelId}
        clearOption={
          defaultConnection === undefined
            ? { label: defaultLabel }
            : { detail: defaultConnection.from.email, label: defaultLabel }
        }
        emptyMessage="No matching connections"
        id={triggerId}
        itemPlural="connections"
        itemSingular="connection"
        label="Send confirmation through"
        mode="single"
        onClear={() => onChange(null)}
        onSelect={(next) => {
          const found = connections.find((item) => item.id === next);
          onChange(found?.id ?? null);
        }}
        options={connectionOptions}
        searchPlaceholder="Search connections"
        triggerClassName="w-full max-sm:h-11 max-sm:text-lg pointer-coarse:h-11 pointer-coarse:text-lg"
        triggerValue={selectedConnection?.name ?? defaultLabel}
        value={selectedConnection?.id}
      />
    </div>
  );
};

const previewSenderOf = (
  connectionsQuery: ReturnType<typeof useProviderConnections>,
  connection:
    | {
        readonly from: { readonly email: string; readonly name: string | null };
      }
    | undefined
) => {
  if (loadingFirstTime(connectionsQuery)) {
    return "Loading…";
  }

  if (connectionsQuery.data === undefined) {
    return "Unavailable (provider connections didn’t load)";
  }

  if (connection === undefined) {
    return "No provider connection configured";
  }

  return connection.from.name === null || connection.from.name === ""
    ? connection.from.email
    : `${connection.from.name} <${connection.from.email}>`;
};

const pendingDoubleOptInNote = (doubleOptIn: boolean, list: List) => {
  if (doubleOptIn) {
    return;
  }

  if (list.subscriptions.pending > 0) {
    return `${formatCount(list.subscriptions.pending)} existing pending ${list.subscriptions.pending === 1 ? "contact stays" : "contacts stay"} pending until they confirm. Only new contacts subscribe immediately.`;
  }

  if (list.doubleOptIn) {
    return "Existing pending contacts stay pending until they confirm. Only new contacts subscribe immediately.";
  }
};

interface DoubleOptInDraft {
  readonly body: string;
  readonly buttonLabel: string;
  readonly doubleOptIn: boolean;
  readonly providerConnectionId: ProviderConnectionId | null;
  readonly subject: string;
}

const normalizeConnectionId = (
  rawConnId: ProviderConnectionId | null,
  connections: readonly { readonly id: ProviderConnectionId }[] | undefined
) =>
  rawConnId !== null &&
  connections !== undefined &&
  !connections.some((item) => item.id === rawConnId)
    ? null
    : rawConnId;

const listSettingsEqual = (left: DoubleOptInDraft, right: DoubleOptInDraft) =>
  left.doubleOptIn === right.doubleOptIn &&
  left.subject === right.subject &&
  left.body === right.body &&
  left.buttonLabel === right.buttonLabel &&
  left.providerConnectionId === right.providerConnectionId;

const DoubleOptInSection = ({
  connectionsQuery,
  list,
  organization,
}: {
  connectionsQuery: ReturnType<typeof useProviderConnections>;
  list: List;
  organization: Organization;
}) => {
  const update = useUpdateList(organization.id, list.id);
  const toasts = useConfirmationToast();
  const formId = useId();
  const saveButtonRef = useRef<HTMLButtonElement>(null);
  const doubleOptInId = useId();
  const doubleOptInLabelId = useId();
  const doubleOptInDescId = useId();

  const sourceDraft = useMemo<DoubleOptInDraft>(
    () => ({
      body: list.confirmationEmail.body,
      buttonLabel: list.confirmationEmail.buttonLabel,
      doubleOptIn: list.doubleOptIn,
      providerConnectionId: normalizeConnectionId(
        list.confirmationEmail.providerConnectionId,
        connectionsQuery.data
      ),
      subject: list.confirmationEmail.subject,
    }),
    [
      connectionsQuery.data,
      list.confirmationEmail.body,
      list.confirmationEmail.buttonLabel,
      list.confirmationEmail.providerConnectionId,
      list.confirmationEmail.subject,
      list.doubleOptIn,
    ]
  );

  const isEqual = useCallback(
    (left: DoubleOptInDraft, right: DoubleOptInDraft) =>
      listSettingsEqual(
        {
          ...left,
          providerConnectionId: normalizeConnectionId(
            left.providerConnectionId,
            connectionsQuery.data
          ),
        },
        {
          ...right,
          providerConnectionId: normalizeConnectionId(
            right.providerConnectionId,
            connectionsQuery.data
          ),
        }
      ),
    [connectionsQuery.data]
  );

  const synced = useSyncedDraft(sourceDraft, {
    isEqual,
    resetKey: list.id,
  });

  const { doubleOptIn, providerConnectionId } = synced.draft;

  const clearUpdateError = () => {
    if (update.isError) {
      update.reset();
    }
  };

  const effectiveProviderConnectionId = normalizeConnectionId(
    providerConnectionId,
    connectionsQuery.data
  );

  const defaultConnection =
    connectionsQuery.data?.find(
      (connection) => connection.defaultForCampaigns
    ) ?? connectionsQuery.data?.[0];

  const previewConnection =
    effectiveProviderConnectionId === null
      ? defaultConnection
      : connectionsQuery.data?.find(
          (connection) => connection.id === effectiveProviderConnectionId
        );

  const previewSender = previewSenderOf(connectionsQuery, previewConnection);
  const pendingNote = pendingDoubleOptInNote(doubleOptIn, list);

  const form = useForm({
    defaultValues: {
      body: synced.draft.body,
      buttonLabel: synced.draft.buttonLabel,
      subject: synced.draft.subject,
    },
    onSubmit: ({ value }) => {
      if (update.isPending) {
        return;
      }

      const decoded = Schema.decodeSync(DoubleOptInFormSchema)(value);

      update.mutate(
        {
          confirmationEmail: {
            body: decoded.body,
            buttonLabel: decoded.buttonLabel,
            providerConnectionId: effectiveProviderConnectionId,
            subject: decoded.subject,
          },
          doubleOptIn,
          name: list.name,
        },
        {
          onSuccess: (updated) => {
            const savedDraft: DoubleOptInDraft = {
              body: updated.confirmationEmail.body,
              buttonLabel: updated.confirmationEmail.buttonLabel,
              doubleOptIn: updated.doubleOptIn,
              providerConnectionId: normalizeConnectionId(
                updated.confirmationEmail.providerConnectionId,
                connectionsQuery.data
              ),
              subject: updated.confirmationEmail.subject,
            };

            synced.markSaved(savedDraft);
            form.reset({
              body: savedDraft.body,
              buttonLabel: savedDraft.buttonLabel,
              subject: savedDraft.subject,
            });
            toasts.add({
              title: updated.doubleOptIn
                ? `Saved double opt-in for ${list.name}`
                : `Saved settings for ${list.name}`,
            });
          },
        }
      );
    },
    validators: { onSubmit: Schema.toStandardSchemaV1(DoubleOptInFormSchema) },
  });

  useEffect(() => {
    if (synced.isDirty) {
      return;
    }

    const current = form.state.values;

    if (
      current.body !== synced.draft.body ||
      current.buttonLabel !== synced.draft.buttonLabel ||
      current.subject !== synced.draft.subject
    ) {
      form.reset({
        body: synced.draft.body,
        buttonLabel: synced.draft.buttonLabel,
        subject: synced.draft.subject,
      });
    }
  }, [form, synced.draft, synced.isDirty]);

  const guard = useUnsavedChangesGuard(synced.isDirty);

  return (
    <SettingsSection
      about="When double opt-in is on, any new contact added to this list (via signup forms, CSV imports, the dashboard, or the API) stays Pending until they click their 7-day confirmation link."
      footer={
        <BusyButton
          busy={update.isPending}
          busyLabel="Saving…"
          form={formId}
          ref={saveButtonRef}
          type="submit"
          variant="primary"
        >
          Save changes
        </BusyButton>
      }
      title="Double opt-in"
    >
      <form
        className="flex flex-col gap-5"
        id={formId}
        noValidate
        onSubmit={(event) => submitForm(event, form)}
      >
        <div className="flex flex-col gap-3 border-b border-kumo-hairline pb-4">
          <div className="flex items-start justify-between gap-6">
            <div className="flex flex-col gap-1">
              <label
                className="text-base font-medium text-kumo-strong"
                htmlFor={doubleOptInId}
                id={doubleOptInLabelId}
              >
                Require email confirmation
              </label>
              <span className="text-sm text-kumo-subtle" id={doubleOptInDescId}>
                Recommended for public signup forms to prevent spam traps and
                typos.
              </span>
            </div>
            <div className="pt-0.5">
              <Switch
                aria-describedby={doubleOptInDescId}
                aria-labelledby={doubleOptInLabelId}
                checked={doubleOptIn}
                id={doubleOptInId}
                onCheckedChange={(checked) => {
                  synced.setDraft((current) => ({
                    ...current,
                    doubleOptIn: checked,
                  }));

                  if (update.isError) {
                    update.reset();
                  }
                }}
              />
            </div>
          </div>
          {pendingNote === undefined ? null : (
            <Banner title={pendingNote} variant="secondary" />
          )}
        </div>

        <form.Field
          listeners={{
            onChange: ({ value }) => {
              synced.setDraft((current) => ({ ...current, subject: value }));
              clearUpdateError();
            },
          }}
          name="subject"
        >
          {(field) => (
            <FormField
              className="w-full"
              field={field}
              label="Confirmation subject"
            />
          )}
        </form.Field>

        <form.Field
          listeners={{
            onChange: ({ value }) => {
              synced.setDraft((current) => ({ ...current, body: value }));
              clearUpdateError();
            },
          }}
          name="body"
        >
          {(field) => (
            <FormField
              className="w-full"
              field={field}
              label="Confirmation message"
              rows={4}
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
            <FormField className="w-full" field={field} label="Button label" />
          )}
        </form.Field>

        <ProviderConnectionField
          connectionsQuery={connectionsQuery}
          fallbackFocusRef={saveButtonRef}
          onChange={(next) => {
            synced.setDraft((current) => ({
              ...current,
              providerConnectionId: next,
            }));
            clearUpdateError();
          }}
          value={effectiveProviderConnectionId}
        />

        <form.Subscribe selector={(state) => state.values}>
          {(values) => {
            const locale = organization.recipientLocale;
            const dir = textDirectionOf(locale);

            const localized = resolveConfirmationEmailCopy(
              {
                body: values.body,
                buttonLabel: values.buttonLabel,
                subject: values.subject,
              },
              locale
            );

            const legalLines = normalizeLegalFooter(organization.legalFooter);

            return (
              <section
                aria-label="Confirmation email preview"
                className="flex flex-col gap-3 rounded-lg border border-kumo-hairline bg-kumo-recessed px-4 py-3"
              >
                <div className="flex flex-col gap-1 border-b border-kumo-hairline pb-3 text-sm">
                  <p className="text-xs font-medium text-kumo-subtle">
                    Preview
                  </p>
                  <p className="wrap-anywhere text-kumo-subtle">
                    From:{" "}
                    <span className="text-kumo-strong">{previewSender}</span>
                  </p>
                  <p className="break-words text-kumo-subtle">
                    Subject:{" "}
                    <span
                      className="font-medium text-kumo-strong"
                      dir={dir}
                      lang={locale}
                    >
                      {localized.subject.trim() === ""
                        ? "(No subject)"
                        : localized.subject}
                    </span>
                  </p>
                </div>
                <div className="flex flex-col gap-3" dir={dir} lang={locale}>
                  <p className="text-sm break-words whitespace-pre-wrap text-kumo-default">
                    {localized.body.trim() === ""
                      ? "(Empty message)"
                      : localized.body}
                  </p>
                  <div>
                    <span className="inline-flex rounded-lg bg-(--mq-block-ink) px-4 py-2 text-sm font-medium text-kumo-inverse">
                      {localized.buttonLabel.trim() === ""
                        ? RECIPIENT_CONFIRMATION_EMAIL_COPY[locale].buttonLabel
                        : localized.buttonLabel}
                    </span>
                  </div>
                  {legalLines === null ? null : (
                    <p className="border-t border-kumo-hairline pt-2.5 text-xs whitespace-pre-line text-kumo-subtle">
                      {legalLines.join("\n")}
                    </p>
                  )}
                </div>
              </section>
            );
          }}
        </form.Subscribe>

        {update.isError ? (
          <Banner
            role="alert"
            title={updateListFailureMessage(update.error)}
            variant="error"
          />
        ) : null}
      </form>
      <UnsavedChangesDialog guard={guard} />
    </SettingsSection>
  );
};

/**
 * Configures a List's double opt-in toggle and confirmation email (subject,
 * message, button label, and optional Provider Connection override).
 */
export const ListSettingsPage = ({
  listId,
  organization,
}: {
  listId: ListId;
  organization: Organization;
}) => {
  const listQuery = useList(organization.id, listId);

  const connectionsQuery = useProviderConnections(organization.id, {
    retryWhenFailed: false,
  });

  if (loadingFirstTime(listQuery) || loadingFirstTime(connectionsQuery)) {
    return <PageAreaLoading label="Loading list settings" />;
  }

  if (listQuery.data === null) {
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

  if (listQuery.data === undefined) {
    return (
      <PageFrame>
        <div className="mq-capped">
          <LoadFailed
            headingLevel="h1"
            onRetry={() => listQuery.refetch()}
            retrying={listQuery.isFetching}
            title="This list didn’t load"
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
              href={`/lists/${list.id}/signup-form`}
              variant="secondary"
            >
              Signup form
            </LinkButton>
          }
          crumbs={[
            { href: "/lists", label: "Lists" },
            { href: `/lists/${list.id}`, label: list.name },
          ]}
          description={`Configure how new contacts confirm their subscription to ${list.name}.`}
          title="Double opt-in"
        />
        <DoubleOptInSection
          connectionsQuery={connectionsQuery}
          key={list.id}
          list={list}
          organization={organization}
        />
        <ListPublicTopicSection
          key={`public-topic-${list.id}`}
          list={list}
          organization={organization}
        />
      </div>
    </PageFrame>
  );
};
