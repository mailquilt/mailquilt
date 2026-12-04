import { Banner, Button, LinkButton, Select, Switch } from "@cloudflare/kumo";
import {
  ConfirmationEmailBody,
  ConfirmationEmailButtonLabel,
  ConfirmationEmailSubject,
} from "@repo/domain";
import type {
  List,
  ListId,
  Organization,
  ProviderConnection,
  ProviderConnectionId,
} from "@repo/domain";
import { useForm } from "@tanstack/react-form";
import { Schema } from "effect";
import { useId, useState } from "react";

import { loadingFirstTime } from "../api.ts";
import { FormField } from "../forms/form-field.tsx";
import { submitForm } from "../forms/submit-form.ts";
import { EmptyState, LoadFailed } from "../layout/empty-state.tsx";
import { PageFrame } from "../layout/page-frame.tsx";
import { PageHeader } from "../layout/page-header.tsx";
import { PageAreaLoading } from "../layout/page-states.tsx";
import { SettingsSection } from "../layout/settings-section.tsx";
import { useConfirmationToast } from "../layout/toast.tsx";
import { useProviderConnections } from "../providers/providers-api.ts";
import { useList, useUpdateList } from "./audience-api.ts";

const DEFAULT_CONNECTION = "__default__";

const DoubleOptInFormSchema = Schema.Struct({
  body: ConfirmationEmailBody,
  buttonLabel: ConfirmationEmailButtonLabel,
  subject: ConfirmationEmailSubject,
});

const DoubleOptInSection = ({
  connections,
  list,
  organization,
}: {
  connections: readonly ProviderConnection[];
  list: List;
  organization: Organization;
}) => {
  const update = useUpdateList(organization.id, list.id);
  const toasts = useConfirmationToast();
  const formId = useId();
  const [doubleOptIn, setDoubleOptIn] = useState(list.doubleOptIn);

  const [providerConnectionId, setProviderConnectionId] =
    useState<ProviderConnectionId | null>(
      list.confirmationEmail.providerConnectionId
    );

  const form = useForm({
    defaultValues: {
      body: list.confirmationEmail.body,
      buttonLabel: list.confirmationEmail.buttonLabel,
      subject: list.confirmationEmail.subject,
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
            providerConnectionId,
            subject: decoded.subject,
          },
          doubleOptIn,
          name: list.name,
        },
        {
          onSuccess: () => {
            toasts.add({
              title: doubleOptIn
                ? `Saved double opt-in for ${list.name}`
                : `Saved settings for ${list.name}`,
            });
          },
        }
      );
    },
    validators: { onSubmit: Schema.toStandardSchemaV1(DoubleOptInFormSchema) },
  });

  return (
    <SettingsSection
      about="When double opt-in is on, contacts added through signup forms stay Pending until they click a 7-day signed confirmation link."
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
      title="Double opt-in"
    >
      <form
        className="flex flex-col gap-5"
        id={formId}
        noValidate
        onSubmit={(event) => submitForm(event, form)}
      >
        <div className="flex items-start justify-between gap-6 border-b border-kumo-hairline pb-4">
          <div className="flex flex-col gap-1">
            <span className="text-sm font-medium text-kumo-strong">
              Require email confirmation
            </span>
            <span className="text-sm text-kumo-subtle">
              Recommended for public signup forms to prevent spam traps and
              typos.
            </span>
          </div>
          <div className="pt-0.5">
            <Switch
              aria-label="Require email confirmation"
              checked={doubleOptIn}
              onCheckedChange={(checked) => {
                setDoubleOptIn(checked);

                if (update.isError) {
                  update.reset();
                }
              }}
            />
          </div>
        </div>

        <form.Field name="subject">
          {(field) => (
            <FormField
              className="w-full"
              field={field}
              label="Confirmation subject"
            />
          )}
        </form.Field>

        <form.Field name="body">
          {(field) => (
            <FormField
              className="w-full"
              field={field}
              label="Confirmation message"
              rows={4}
            />
          )}
        </form.Field>

        <form.Field name="buttonLabel">
          {(field) => (
            <FormField className="w-full" field={field} label="Button label" />
          )}
        </form.Field>

        {connections.length === 0 ? null : (
          <div className="flex flex-col gap-1">
            <span className="text-sm font-medium text-kumo-strong">
              Send confirmation through
            </span>
            <Select
              aria-label="Send confirmation through"
              className="w-full"
              onValueChange={(next) => {
                if (next === DEFAULT_CONNECTION) {
                  setProviderConnectionId(null);

                  return;
                }

                const found = connections.find((item) => item.id === next);
                setProviderConnectionId(found?.id ?? null);
              }}
              value={providerConnectionId ?? DEFAULT_CONNECTION}
            >
              <Select.Option value={DEFAULT_CONNECTION}>
                Default for new campaigns
              </Select.Option>
              {connections.map((connection) => (
                <Select.Option key={connection.id} value={connection.id}>
                  {connection.name}
                </Select.Option>
              ))}
            </Select>
          </div>
        )}

        {update.isError ? (
          <Banner
            role="alert"
            title="Mailquilt couldn’t save these list settings. Check your connection, then try again."
            variant="error"
          />
        ) : null}
      </form>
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
  const connectionsQuery = useProviderConnections(organization.id);

  if (loadingFirstTime(listQuery)) {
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
          crumbs={[{ href: "/lists", label: "Lists" }]}
          description={`Configure how new contacts confirm their subscription to ${list.name}.`}
          title={list.name}
        />
        <DoubleOptInSection
          connections={connectionsQuery.data ?? []}
          key={`${list.id}-${list.doubleOptIn}-${list.confirmationEmail.subject}`}
          list={list}
          organization={organization}
        />
      </div>
    </PageFrame>
  );
};
