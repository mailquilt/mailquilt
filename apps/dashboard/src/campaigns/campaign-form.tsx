import {
  Banner,
  Button,
  LinkButton,
  Switch,
  Tabs,
  Textarea,
} from "@cloudflare/kumo";
import {
  CampaignHtml,
  CampaignListIds,
  CampaignSubject,
  ExcludedListIds,
  ListIdSchema,
  MailAddress,
  campaignHtmlBytes,
  MAX_CAMPAIGN_HTML_BYTES,
  ProviderConnectionIdSchema,
  SenderNameInput,
} from "@repo/domain";
import type {
  Campaign,
  CampaignDraft,
  List,
  Organization,
  ProviderConnection,
  Template,
} from "@repo/domain";
import { useForm, useStore } from "@tanstack/react-form";
import type { AnyFieldApi } from "@tanstack/react-form";
import { Link } from "@tanstack/react-router";
import { Schema } from "effect";
import type { Types } from "effect";
import { useEffect, useId, useMemo, useState } from "react";
import { flushSync } from "react-dom";

import { formatCount } from "../audience/format.ts";
import { useFieldError } from "../forms/field-error.tsx";
import { FormField } from "../forms/form-field.tsx";
import { submitForm } from "../forms/submit-form.ts";
import { SearchablePicker } from "../layout/searchable-picker.tsx";
import type { SearchablePickerOption } from "../layout/searchable-picker.tsx";
import { SettingsSection } from "../layout/settings-section.tsx";
import { hasOrgRole } from "../organizations/roles.ts";
import { CampaignPreviewFrame } from "./campaign-preview.tsx";
import { ListChecklists, ReachLine } from "./list-choice.tsx";

const KIB = 1024;

const FIELD =
  "w-full max-sm:h-11 max-sm:text-lg pointer-coarse:h-11 pointer-coarse:text-lg";

const CampaignFormValues = Schema.Struct({
  excludedListIds: Schema.Array(ListIdSchema),
  fromEmail: MailAddress,
  fromName: SenderNameInput,
  html: CampaignHtml,
  listIds: Schema.Array(ListIdSchema),
  providerConnectionId: ProviderConnectionIdSchema,
  replyTo: Schema.Trim,
  subject: CampaignSubject,
  trackClicks: Schema.Boolean,
  trackOpens: Schema.Boolean,
});

const decodeValues = Schema.decodeSync(CampaignFormValues);

const mailAddress = Schema.toStandardSchemaV1(MailAddress)["~standard"];

const issue = (message: string) => ({ message });

const optionalAddressIssue = (value: string) => {
  if (value.trim() === "") {
    return;
  }

  const result = mailAddress.validate(value);

  return result instanceof Promise ? undefined : result.issues?.at(0);
};

// WARNING: every rule is a field validator; TanStack skips form-level validators while any field has an error, so their errors would arrive a round later.
const CHECKS = {
  excludedListIds: { onSubmit: Schema.toStandardSchemaV1(ExcludedListIds) },
  fromEmail: { onSubmit: Schema.toStandardSchemaV1(MailAddress) },
  fromName: { onSubmit: Schema.toStandardSchemaV1(SenderNameInput) },
  html: { onSubmit: Schema.toStandardSchemaV1(CampaignHtml) },
  listIds: { onSubmit: Schema.toStandardSchemaV1(CampaignListIds) },
  providerConnectionId: {
    onSubmit: ({ value }: { value: string }) =>
      value === "" ? issue("Choose a provider connection.") : undefined,
  },
  replyTo: {
    onSubmit: ({ value }: { value: string }) => optionalAddressIssue(value),
  },
  subject: { onSubmit: Schema.toStandardSchemaV1(CampaignSubject) },
};

type Tab = "html" | "preview";

const only = <T,>(items: readonly T[]) =>
  items.length === 1 ? items.at(0) : undefined;

const defaultsFor = (
  lists: readonly List[],
  connections: readonly ProviderConnection[],
  campaign?: Campaign,
  template?: Template | null
) => {
  if (campaign !== undefined) {
    const known = (ids: readonly string[]) =>
      ids.filter((id) => lists.some((list) => list.id === id));

    const values: typeof CampaignFormValues.Encoded = {
      excludedListIds: known(campaign.excludedListIds),
      fromEmail: campaign.from.email,
      fromName: campaign.from.name ?? "",
      html: campaign.html,
      listIds: known(campaign.listIds),
      providerConnectionId: connections.some(
        (connection) => connection.id === campaign.providerConnectionId
      )
        ? (campaign.providerConnectionId ?? "")
        : "",
      replyTo: campaign.replyTo ?? "",
      subject: campaign.subject,
      trackClicks: campaign.trackClicks,
      trackOpens: campaign.trackOpens,
    };

    return values;
  }

  const connection =
    connections.find((candidate) => candidate.defaultForCampaigns) ??
    only(connections);

  const list = only(lists);

  const values: typeof CampaignFormValues.Encoded = {
    excludedListIds: [],
    fromEmail: connection?.from.email ?? "",
    fromName: connection?.from.name ?? "",
    html: template?.html ?? "",
    listIds: list === undefined ? [] : [list.id],
    providerConnectionId: connection?.id ?? "",
    replyTo: "",
    subject: template?.subject ?? "",
    trackClicks: false,
    trackOpens: false,
  };

  return values;
};

const draftFrom = (
  value: typeof CampaignFormValues.Type,
  campaign?: Campaign
) => {
  const draft: Types.Mutable<typeof CampaignDraft.Type> = {
    from: { email: value.fromEmail, name: value.fromName },
    excludedListIds: value.excludedListIds,
    html: value.html,
    listIds: value.listIds,
    providerConnectionId: value.providerConnectionId,
    subject: value.subject,
  };

  if (value.replyTo !== "") {
    draft.replyTo = value.replyTo;
  }

  if (value.trackOpens || campaign?.trackOpens === true) {
    draft.trackOpens = value.trackOpens;
  }

  if (value.trackClicks || campaign?.trackClicks === true) {
    draft.trackClicks = value.trackClicks;
  }

  return draft satisfies typeof CampaignDraft.Type;
};

const ConnectionField = ({
  description,
  field,
  label,
  options,
  placeholder,
  valueLabel,
}: {
  description?: string;
  field: AnyFieldApi;
  label: string;
  options: readonly SearchablePickerOption[];
  placeholder: string;
  valueLabel: string | undefined;
}) => {
  const { message, submissions } = useFieldError(field);
  const labelId = useId();
  const triggerId = useId();
  const hintId = useId();
  const invalid = message !== undefined;

  let hint: React.ReactNode = null;

  if (invalid) {
    hint = (
      <p
        className="text-sm text-kumo-danger"
        id={hintId}
        key={submissions}
        role="alert"
      >
        {message}
      </p>
    );
  } else if (description !== undefined) {
    hint = (
      <p className="text-sm wrap-anywhere text-kumo-subtle" id={hintId}>
        {description}
      </p>
    );
  }

  return (
    <div className="flex flex-col gap-1">
      <label
        className="text-base font-medium text-kumo-default"
        htmlFor={triggerId}
        id={labelId}
      >
        {label}
      </label>
      <SearchablePicker
        aria-describedby={
          invalid || description !== undefined ? hintId : undefined
        }
        aria-labelledby={labelId}
        emptyMessage="No matching connections"
        id={triggerId}
        invalid={invalid}
        itemPlural="connections"
        itemSingular="connection"
        label={label}
        mode="single"
        onSelect={(value) => field.handleChange(value)}
        options={options}
        searchPlaceholder="Search connections"
        triggerClassName={`${FIELD} min-w-0`}
        triggerDataEmpty={valueLabel === undefined}
        triggerValue={valueLabel ?? placeholder}
        value={field.state.value === "" ? undefined : String(field.state.value)}
      />
      {hint}
    </div>
  );
};

const ContentField = ({
  field,
  fromEmail,
  fromName,
  onTab,
  organization,
  subject,
  tab,
}: {
  field: AnyFieldApi;
  fromEmail: string;
  fromName: string | null;
  onTab: (tab: Tab) => void;
  organization: Organization;
  subject: string;
  tab: Tab;
}) => {
  const { message, submissions } = useFieldError(field);
  const id = useId();
  const hintId = useId();
  const html = String(field.state.value);
  const bytes = campaignHtmlBytes(html);
  const tooLong = bytes > MAX_CAMPAIGN_HTML_BYTES;
  const kilobytes = html === "" ? 0 : Math.ceil(bytes / KIB);
  const invalid = message !== undefined;

  const hint =
    tab === "html"
      ? "Paste the whole email from your editor. Mailquilt sends it exactly as it is."
      : "As the email arrives. Links in the preview don’t open.";

  let content = (
    <CampaignPreviewFrame
      className="h-[22rem] max-sm:h-[18rem]"
      from={{
        email: fromEmail,
        name:
          fromName === null || fromName.trim() === "" ? null : fromName.trim(),
      }}
      html={html}
      organization={organization}
      subject={subject}
    />
  );

  if (tab === "html") {
    content = (
      <Textarea
        aria-describedby={hintId}
        aria-invalid={invalid}
        className={`h-[22rem] w-full resize-y font-mono text-sm leading-5 max-sm:h-[18rem] max-sm:text-lg max-sm:leading-6 pointer-coarse:text-lg ${invalid ? "!ring-kumo-danger" : ""}`}
        id={id}
        name={field.name}
        onBlur={field.handleBlur}
        onChange={(event) => field.handleChange(event.target.value)}
        placeholder="<!doctype html>"
        spellCheck={false}
        value={html}
        variant={invalid ? "error" : "default"}
      />
    );
  } else if (html.trim() === "") {
    content = (
      <div className="flex h-[22rem] items-center justify-center rounded-xl bg-kumo-recessed p-6 text-center text-sm text-pretty text-kumo-subtle ring ring-kumo-hairline max-sm:h-[18rem]">
        Paste the email’s HTML on the HTML tab to see it here.
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-end justify-between gap-3">
        {tab === "html" ? (
          <label
            className="text-base font-medium text-kumo-default"
            htmlFor={id}
          >
            Content
          </label>
        ) : (
          <span className="text-base font-medium text-kumo-default">
            Content
          </span>
        )}
        <Tabs
          indicatorClassName="mq-tabs-indicator"
          onValueChange={(value) =>
            onTab(value === "preview" ? "preview" : "html")
          }
          size="sm"
          tabs={[
            { label: "HTML", value: "html" },
            { label: "Preview", value: "preview" },
          ]}
          value={tab}
          variant="segmented"
        />
      </div>
      {content}
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1">
        {invalid ? (
          <p
            className="min-w-[14rem] flex-1 text-sm leading-snug text-pretty text-kumo-danger"
            id={hintId}
            key={submissions}
            role="alert"
          >
            {message}
          </p>
        ) : (
          <p
            className="min-w-[14rem] flex-1 text-sm leading-snug text-pretty text-kumo-subtle"
            id={hintId}
          >
            {hint}
          </p>
        )}
        <p
          className={`shrink-0 text-sm leading-snug tabular-nums ${tooLong ? "text-kumo-danger" : "text-kumo-subtle"}`}
        >
          {formatCount(kilobytes)} KB of {MAX_CAMPAIGN_HTML_BYTES / KIB} KB
        </p>
      </div>
    </div>
  );
};

/**
 * A Campaign's draft: the Lists it goes to and leaves out, with how many
 * Contacts they reach now, the Provider Connection it goes through and who
 * it's from, its subject and its HTML, with a preview. A new draft starts
 * with the Organization's default connection for Campaigns, or the only
 * one, and the only List; choosing a connection fills in who it's from. Fields are checked with the same schemas the API uses.
 */
export const CampaignForm = ({
  busy,
  busyLabel,
  campaign,
  cancelHref,
  connections,
  failureMessage,
  lists,
  onSubmit,
  organization,
  submitLabel,
  template,
  trackingDomainRequired = false,
}: {
  busy: boolean;
  /** The submit button's label while saving, such as "Saving draft…". */
  busyLabel: string;
  /** The draft being edited; a new one without it. */
  campaign?: Campaign;
  cancelHref: string;
  connections: readonly ProviderConnection[];
  failureMessage: string | undefined;
  lists: readonly List[];
  onSubmit: (draft: typeof CampaignDraft.Type) => void;
  organization: Organization;
  submitLabel: string;
  /** Optional Template whose content is copied into a new draft Campaign. */
  template?: Template | null;
  /** True on hosted installs when the Organization has not set a tracking domain. */
  trackingDomainRequired?: boolean;
}) => {
  const [tab, setTab] = useState<Tab>("html");
  const trackOpensId = useId();
  const trackOpensLabelId = useId();
  const trackOpensDescId = useId();
  const trackClicksId = useId();
  const trackClicksLabelId = useId();
  const trackClicksDescId = useId();

  const canManage = hasOrgRole(organization.role, "admin");

  const hostedBlocked =
    trackingDomainRequired && organization.trackingDomain === null;

  const form = useForm({
    defaultValues: defaultsFor(lists, connections, campaign, template),
    onSubmit: ({ value }) => {
      if (!busy) {
        onSubmit(draftFrom(decodeValues(value), campaign));
      }
    },
    // WARNING: the HTML's error and its field show only on the HTML tab, and focus moves to the first field with an error once this returns, so the tab must be drawn before then.
    onSubmitInvalid: ({ formApi }) => {
      if ((formApi.getFieldMeta("html")?.errors.length ?? 0) > 0) {
        flushSync(() => setTab("html"));
      }
    },
  });

  const listIds = useStore(form.store, (state) => state.values.listIds);

  const excludedListIds = useStore(
    form.store,
    (state) => state.values.excludedListIds
  );

  const connectionId = useStore(
    form.store,
    (state) => state.values.providerConnectionId
  );

  const fromEmail = useStore(form.store, (state) => state.values.fromEmail);
  const fromName = useStore(form.store, (state) => state.values.fromName);
  const subject = useStore(form.store, (state) => state.values.subject);

  const connection = connections.find(
    (candidate) => candidate.id === connectionId
  );

  const connectionOptions = useMemo<readonly SearchablePickerOption[]>(
    () =>
      connections.map((candidate) => ({
        detail: candidate.from.email,
        id: candidate.id,
        label: candidate.name,
        searchText: `${candidate.name} ${candidate.from.email}`,
      })),
    [connections]
  );

  // WARNING: if a List or Provider Connection is deleted while the form is open (for example after `refetchDeleted`), prune its stale ID so the user isn't stuck resubmitting a deleted reference.
  useEffect(() => {
    const validListIds = new Set<string>(lists.map((list) => list.id));
    const currentListIds = form.getFieldValue("listIds");
    const nextListIds = currentListIds.filter((id) => validListIds.has(id));

    if (nextListIds.length !== currentListIds.length) {
      form.setFieldValue("listIds", nextListIds);
    }

    const currentExcluded = form.getFieldValue("excludedListIds");
    const nextExcluded = currentExcluded.filter((id) => validListIds.has(id));

    if (nextExcluded.length !== currentExcluded.length) {
      form.setFieldValue("excludedListIds", nextExcluded);
    }
  }, [form, lists]);

  useEffect(() => {
    const currentConnection = form.getFieldValue("providerConnectionId");

    if (
      currentConnection !== "" &&
      !connections.some((candidate) => candidate.id === currentConnection)
    ) {
      form.setFieldValue("providerConnectionId", "");
    }
  }, [connections, form]);

  return (
    <form
      className="flex flex-col"
      noValidate
      onSubmit={(event) => submitForm(event, form)}
    >
      <SettingsSection
        about="Everyone subscribed to the lists you send to at the moment you send, once each. It leaves out anyone who is or was on a list you leave out, and anyone who stopped all marketing email or whose address is suppressed."
        title="Who gets it"
      >
        <form.Field name="listIds" validators={CHECKS.listIds}>
          {(sendTo) => (
            <form.Field
              name="excludedListIds"
              validators={CHECKS.excludedListIds}
            >
              {(leaveOut) => (
                <ListChecklists
                  leaveOut={leaveOut}
                  lists={lists}
                  sendTo={sendTo}
                />
              )}
            </form.Field>
          )}
        </form.Field>
        <ReachLine
          excludedListIds={excludedListIds.map((id) => ListIdSchema.make(id))}
          listIds={listIds.map((id) => ListIdSchema.make(id))}
          lists={lists}
          organizationId={organization.id}
        />
      </SettingsSection>
      <SettingsSection
        about="The provider connection it goes out through, and who it says it’s from. Your provider must allow the from email."
        title="From"
      >
        <form.Field
          listeners={{
            onChange: ({ value }) => {
              const chosen = connections.find(
                (candidate) => candidate.id === value
              );

              if (chosen !== undefined) {
                form.setFieldValue("fromName", chosen.from.name ?? "");
                form.setFieldValue("fromEmail", chosen.from.email);
              }
            },
          }}
          name="providerConnectionId"
          validators={CHECKS.providerConnectionId}
        >
          {(field) => (
            <ConnectionField
              description={
                connection === undefined
                  ? undefined
                  : `It sends as ${connection.from.email} unless you change the from email below.`
              }
              field={field}
              label="Provider connection"
              options={connectionOptions}
              placeholder="Choose a connection"
              valueLabel={connection?.name}
            />
          )}
        </form.Field>
        <form.Field name="fromName" validators={CHECKS.fromName}>
          {(field) => (
            <FormField
              autoComplete="off"
              className={FIELD}
              field={field}
              label="From name (optional)"
              placeholder="Acme News"
              size="base"
            />
          )}
        </form.Field>
        <form.Field name="fromEmail" validators={CHECKS.fromEmail}>
          {(field) => (
            <FormField
              autoComplete="off"
              className={FIELD}
              description={
                connection === undefined ? (
                  "Filled in from the connection you choose."
                ) : (
                  <span className="wrap-anywhere">
                    Filled in from {connection.name}. A change here is for this
                    campaign only.
                  </span>
                )
              }
              field={field}
              inputMode="email"
              label="From email"
              placeholder="news@example.com"
              size="base"
              type="email"
            />
          )}
        </form.Field>
        <form.Field name="replyTo" validators={CHECKS.replyTo}>
          {(field) => (
            <FormField
              autoComplete="off"
              className={FIELD}
              description="Where replies go. Leave it empty and they go to the from email."
              field={field}
              inputMode="email"
              label="Reply-to email (optional)"
              placeholder="hello@example.com"
              size="base"
              type="email"
            />
          )}
        </form.Field>
      </SettingsSection>
      <SettingsSection
        about="Both toggles start off so emails stay plain unless you choose to measure engagement."
        title="Tracking"
      >
        <div className="flex flex-col gap-4">
          {hostedBlocked ? (
            <Banner
              description={
                <span>
                  Hosted installs require your organization’s own tracking
                  domain before open or click tracking can be turned on.{" "}
                  {canManage ? (
                    <Link
                      className="font-medium underline"
                      rel="noopener noreferrer"
                      target="_blank"
                      to="/settings"
                    >
                      Add a tracking domain
                    </Link>
                  ) : (
                    "Ask an organization admin or owner to add one in Organization settings."
                  )}
                </span>
              }
              title="Tracking domain required"
              variant="alert"
            />
          ) : null}

          <div className="divide-y divide-kumo-hairline rounded-xl border border-kumo-hairline bg-kumo-base px-4">
            <form.Field name="trackOpens">
              {(field) => (
                <div className="flex items-start justify-between gap-6 py-4">
                  <div className="flex flex-col gap-1">
                    <label
                      className="text-sm font-medium text-kumo-strong"
                      htmlFor={trackOpensId}
                      id={trackOpensLabelId}
                    >
                      Track opens
                    </label>
                    <span
                      className="text-sm text-kumo-subtle"
                      id={trackOpensDescId}
                    >
                      Adds a 1×1 tracking pixel. Open counts are inflated by
                      Apple Mail Privacy Protection pre-fetches.
                    </span>
                  </div>
                  <div className="pt-0.5">
                    <Switch
                      aria-describedby={trackOpensDescId}
                      aria-labelledby={trackOpensLabelId}
                      checked={field.state.value}
                      disabled={hostedBlocked && !field.state.value}
                      id={trackOpensId}
                      onCheckedChange={(checked) => field.handleChange(checked)}
                    />
                  </div>
                </div>
              )}
            </form.Field>

            <form.Field name="trackClicks">
              {(field) => (
                <div className="flex items-start justify-between gap-6 py-4">
                  <div className="flex flex-col gap-1">
                    <label
                      className="text-sm font-medium text-kumo-strong"
                      htmlFor={trackClicksId}
                      id={trackClicksLabelId}
                    >
                      Track clicks
                    </label>
                    <span
                      className="text-sm text-kumo-subtle"
                      id={trackClicksDescId}
                    >
                      Rewrites links through{" "}
                      {organization.trackingDomain === null ? (
                        "your tracking domain"
                      ) : (
                        <span className="mq-inline-mono">
                          {organization.trackingDomain}
                        </span>
                      )}{" "}
                      using signed tokens. Unsubscribe and preferences links
                      stay untouched.
                    </span>
                  </div>
                  <div className="pt-0.5">
                    <Switch
                      aria-describedby={trackClicksDescId}
                      aria-labelledby={trackClicksLabelId}
                      checked={field.state.value}
                      disabled={hostedBlocked && !field.state.value}
                      id={trackClicksId}
                      onCheckedChange={(checked) => field.handleChange(checked)}
                    />
                  </div>
                </div>
              )}
            </form.Field>
          </div>
        </div>
      </SettingsSection>
      <SettingsSection
        about="The subject line, and the HTML from the editor you design in."
        title="Email"
      >
        <form.Field name="subject" validators={CHECKS.subject}>
          {(field) => (
            <FormField
              autoComplete="off"
              className={FIELD}
              field={field}
              label="Subject"
              size="base"
            />
          )}
        </form.Field>
        <form.Field name="html" validators={CHECKS.html}>
          {(field) => (
            <ContentField
              field={field}
              fromEmail={fromEmail}
              fromName={fromName}
              onTab={setTab}
              organization={organization}
              subject={subject}
              tab={tab}
            />
          )}
        </form.Field>
        {failureMessage === undefined ? null : (
          <Banner role="alert" title={failureMessage} variant="error" />
        )}
        <div className="mq-form-end">
          <form.Subscribe
            selector={(state) =>
              Object.values(state.fieldMeta).filter(
                (meta) => (meta?.errors.length ?? 0) > 0
              ).length
            }
          >
            {(errors) =>
              errors === 0 ? null : (
                <p className="mr-auto text-sm text-kumo-danger">
                  Fix {errors} {errors === 1 ? "field" : "fields"} to{" "}
                  {submitLabel.toLowerCase()}.
                </p>
              )
            }
          </form.Subscribe>
          <LinkButton href={cancelHref} variant="secondary">
            Cancel
          </LinkButton>
          <Button aria-busy={busy} type="submit" variant="primary">
            {busy ? busyLabel : submitLabel}
          </Button>
        </div>
      </SettingsSection>
    </form>
  );
};
