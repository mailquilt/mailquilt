import { Checkbox } from "@cloudflare/kumo";
import { MailgunRegionSchema, PostmarkStreamTypeSchema } from "@repo/domain";
import type {
  MailgunAccountInspection,
  OrganizationId,
  SendGridAccountInspection,
} from "@repo/domain";
import type { AnyFieldApi } from "@tanstack/react-form";
import { Schema } from "effect";

import { PasswordField } from "../../auth/password-field.tsx";
import { FormField } from "../../forms/form-field.tsx";
import { Radio, RadioGroup } from "../../layout/radio.tsx";
import type { DiscoveredSendingDomain } from "../provider-assistants.tsx";
import {
  LettermintVerifyAndDiscover,
  MailgunVerifyAndDiscover,
  PostmarkVerifyAndDiscover,
  SendGridVerifyAndDiscover,
} from "../provider-assistants.tsx";
import {
  OptionalBlock,
  Part,
  SavedSecretChoice,
  WebhookResetWarning,
  WebhookSetupPart,
} from "./shared-sections.tsx";
import {
  accessKeyIssue,
  CHECKS,
  FIELD,
  hasLettermintTargetChanged,
  hasPostmarkTargetChanged,
  isLettermint,
  isMailgun,
  isPostmark,
  isSendGrid,
  issue,
  LETTERMINT_CHANGED_MESSAGE,
  MAILGUN_CHANGED_MESSAGE,
  MAILGUN_REGION_OPTIONS,
  mailgunAccountAbout,
  mailgunDomainAbout,
  mailgunDomainChanged,
  optionalAccessKeyIssue,
  optionalLettermintRouteIssue,
  POSTMARK_CHANGED_MESSAGE,
  POSTMARK_STREAM_TYPE_OPTIONS,
  postmarkStreamCopy,
  senderEmailForIdentity,
  showWebhookResetWarning,
} from "./types-and-validation.ts";
import type {
  ConnectionFormApi,
  ConnectionFormValues,
  SavedConnection,
} from "./types-and-validation.ts";

const OptionalMailgunVerify = ({
  getValues,
  onInspectionChange,
  onPickDomain,
  onResetDiscovery,
  organizationId,
  resetKey,
}: Omit<Parameters<typeof MailgunVerifyAndDiscover>[0], "organizationId"> & {
  organizationId?: OrganizationId | undefined;
}) =>
  organizationId === undefined ? null : (
    <MailgunVerifyAndDiscover
      getValues={getValues}
      onInspectionChange={onInspectionChange}
      onPickDomain={onPickDomain}
      onResetDiscovery={onResetDiscovery}
      organizationId={organizationId}
      resetKey={resetKey}
    />
  );

const OptionalPostmarkVerify = ({
  getValues,
  onPickStream,
  organizationId,
  resetKey,
}: Omit<Parameters<typeof PostmarkVerifyAndDiscover>[0], "organizationId"> & {
  organizationId?: OrganizationId | undefined;
}) =>
  organizationId === undefined ? null : (
    <PostmarkVerifyAndDiscover
      getValues={getValues}
      onPickStream={onPickStream}
      organizationId={organizationId}
      resetKey={resetKey}
    />
  );

const OptionalSendGridVerify = ({
  getValues,
  onInspectionChange,
  onPickDomain,
  onResetDiscovery,
  organizationId,
  resetKey,
}: Omit<Parameters<typeof SendGridVerifyAndDiscover>[0], "organizationId"> & {
  organizationId?: OrganizationId | undefined;
}) =>
  organizationId === undefined ? null : (
    <SendGridVerifyAndDiscover
      getValues={getValues}
      onInspectionChange={onInspectionChange}
      onPickDomain={onPickDomain}
      onResetDiscovery={onResetDiscovery}
      organizationId={organizationId}
      resetKey={resetKey}
    />
  );

const OptionalLettermintVerify = ({
  getValues,
  onPickDomain,
  onPickRoute,
  onResetDiscovery,
  organizationId,
  resetKey,
}: Omit<Parameters<typeof LettermintVerifyAndDiscover>[0], "organizationId"> & {
  organizationId?: OrganizationId | undefined;
}) =>
  organizationId === undefined ? null : (
    <LettermintVerifyAndDiscover
      getValues={getValues}
      onPickDomain={onPickDomain}
      onPickRoute={onPickRoute}
      onResetDiscovery={onResetDiscovery}
      organizationId={organizationId}
      resetKey={resetKey}
    />
  );

const PostmarkStreamTypeField = ({
  field,
  onSelectBroadcast,
}: {
  field: AnyFieldApi;
  onSelectBroadcast: () => void;
}) => {
  const streamType = Schema.decodeUnknownSync(PostmarkStreamTypeSchema)(
    field.state.value
  );

  return (
    <RadioGroup
      appearance="segmented"
      legend="Stream type"
      name={field.name}
      onValueChange={(value) => {
        const nextStreamType = Schema.decodeUnknownSync(
          PostmarkStreamTypeSchema
        )(value);

        field.handleChange(nextStreamType);

        if (nextStreamType === "broadcast") {
          onSelectBroadcast();
        }
      }}
      value={streamType}
    >
      {POSTMARK_STREAM_TYPE_OPTIONS.map((option) => (
        <Radio.Item
          key={option.value}
          label={option.label}
          value={option.value}
        />
      ))}
    </RadioGroup>
  );
};

const MailgunWebhookSection = ({
  field,
  inspection,
}: {
  field: AnyFieldApi;
  inspection: typeof MailgunAccountInspection.Type | undefined;
}) => (
  <div className="rounded-xl bg-kumo-elevated px-4 py-3 ring ring-kumo-hairline">
    {inspection !== undefined && !inspection.canConfigureWebhooks ? (
      <div>
        <p className="text-sm font-medium text-kumo-strong">
          Manual webhook setup after connecting
        </p>
        <p className="mt-1 text-sm text-pretty text-kumo-subtle">
          This API key cannot configure account webhooks automatically. You can
          connect and send now, then add your Mailgun webhook URL and HTTP
          signing key from Bounces and complaints.
        </p>
      </div>
    ) : (
      <div className="flex flex-col gap-1.5">
        <Checkbox
          checked={Boolean(field.state.value)}
          label="Configure bounce and complaint webhooks automatically when connecting"
          onCheckedChange={(checked) => field.handleChange(Boolean(checked))}
        />
        <p className="text-sm text-pretty text-kumo-subtle">
          Mailquilt adds permanent failure, temporary failure, and complaint
          webhooks without overwriting existing URLs, and seals your HTTP
          webhook signing key for HMAC-SHA256 verification.
        </p>
      </div>
    )}
  </div>
);

const PostmarkWebhookCheckbox = ({ field }: { field: AnyFieldApi }) => (
  <div className="rounded-xl bg-kumo-elevated px-4 py-3 ring ring-kumo-hairline">
    <div className="flex flex-col gap-1.5">
      <Checkbox
        checked={Boolean(field.state.value)}
        label="Configure bounce and spam complaint webhook automatically when connecting"
        onCheckedChange={(checked) => field.handleChange(Boolean(checked))}
      />
      <p className="text-sm text-pretty text-kumo-subtle">
        Mailquilt registers a Postmark webhook for Bounce and SpamComplaint
        events on this stream with a random secret header.
      </p>
    </div>
  </div>
);

const SendGridWebhookSection = ({
  field,
  inspection,
}: {
  field: AnyFieldApi;
  inspection: typeof SendGridAccountInspection.Type | undefined;
}) => (
  <div className="rounded-xl bg-kumo-elevated px-4 py-3 ring ring-kumo-hairline">
    {inspection !== undefined && !inspection.canConfigureWebhooks ? (
      <div>
        <p className="text-sm font-medium text-kumo-strong">
          Manual webhook setup after connecting
        </p>
        <p className="mt-1 text-sm text-pretty text-kumo-subtle">
          This API key cannot configure Event Webhooks automatically. You can
          connect and send now, then add your signed webhook URL and ECDSA
          verification key from Bounces and complaints.
        </p>
      </div>
    ) : (
      <div className="flex flex-col gap-1.5">
        <Checkbox
          checked={Boolean(field.state.value)}
          label="Set up a signed Event Webhook automatically when connecting"
          onCheckedChange={(checked) => field.handleChange(Boolean(checked))}
        />
        <p className="text-sm text-pretty text-kumo-subtle">
          Mailquilt creates a dedicated Event Webhook without overwriting
          existing webhooks, enables ECDSA signing, and seals your verification
          key.
        </p>
      </div>
    )}
  </div>
);

export const MailgunSections = ({
  assistantOrgId,
  chooseProvider,
  clearDiscoveredDomain,
  connection,
  form,
  mailgunInspection,
  mailgunTargetChanged,
  named,
  nested,
  onDiscoveredDomain,
  requireNewMailgunKeyIfTargetChanged,
  setMailgunInspection,
  showWebhooks,
}: {
  readonly assistantOrgId: OrganizationId | undefined;
  readonly chooseProvider: boolean;
  readonly clearDiscoveredDomain: () => void;
  readonly connection: SavedConnection | undefined;
  readonly form: ConnectionFormApi;
  readonly mailgunInspection: typeof MailgunAccountInspection.Type | undefined;
  readonly mailgunTargetChanged: (
    values: typeof ConnectionFormValues.Encoded
  ) => boolean;
  readonly named: boolean;
  readonly nested: boolean;
  readonly onDiscoveredDomain:
    | ((domain: DiscoveredSendingDomain | undefined) => void)
    | undefined;
  readonly requireNewMailgunKeyIfTargetChanged: () => void;
  readonly setMailgunInspection: React.Dispatch<
    React.SetStateAction<typeof MailgunAccountInspection.Type | undefined>
  >;
  readonly showWebhooks: boolean;
}) => {
  const mailgunDomainField = (
    <>
      <form.Field
        listeners={{
          onChange: () => {
            requireNewMailgunKeyIfTargetChanged();
          },
        }}
        name="mailgunDomain"
        validators={CHECKS.mailgunDomain}
      >
        {(field) => (
          <FormField
            autoCapitalize="none"
            autoComplete="off"
            className={FIELD}
            description="Must match a verified sending domain in your Mailgun account."
            field={field}
            label="Sending domain"
            placeholder="mg.example.com"
            size="base"
            spellCheck={false}
          />
        )}
      </form.Field>
      {showWebhookResetWarning(named, connection, "mailgun") ? (
        <form.Subscribe
          selector={(state) => ({
            domain: state.values.mailgunDomain,
            region: state.values.mailgunRegion,
          })}
        >
          {({ domain, region }) =>
            mailgunDomainChanged(connection, region, domain) ? (
              <WebhookResetWarning secretLabel="webhook signing key" />
            ) : null
          }
        </form.Subscribe>
      ) : null}
    </>
  );

  return (
    <>
      <Part
        about={mailgunAccountAbout(chooseProvider)}
        nested={nested}
        title="Account"
      >
        <form.Field
          listeners={{
            onChange: () => {
              requireNewMailgunKeyIfTargetChanged();
              setMailgunInspection(undefined);
              clearDiscoveredDomain();
            },
          }}
          name="mailgunRegion"
        >
          {(field) => {
            const region = Schema.decodeUnknownSync(MailgunRegionSchema)(
              field.state.value
            );

            return (
              <div className="flex flex-col gap-1.5">
                <RadioGroup
                  appearance="segmented"
                  legend="Region"
                  name={field.name}
                  onValueChange={(value) =>
                    field.handleChange(
                      Schema.decodeUnknownSync(MailgunRegionSchema)(value)
                    )
                  }
                  value={region}
                >
                  {MAILGUN_REGION_OPTIONS.map((option) => (
                    <Radio.Item
                      key={option.value}
                      label={option.label}
                      value={option.value}
                    />
                  ))}
                </RadioGroup>
                <p className="text-sm text-kumo-subtle">
                  {region === "eu"
                    ? "Sends through api.eu.mailgun.net."
                    : "Sends through api.mailgun.net."}
                </p>
              </div>
            );
          }}
        </form.Field>
        <OptionalBlock when={!chooseProvider}>
          {mailgunDomainField}
        </OptionalBlock>
      </Part>
      <Part
        about="Stored encrypted. Mailquilt never shows it again, not even to you."
        nested={nested}
        title="API key"
      >
        <OptionalBlock when={isMailgun(connection)}>
          <form.Field
            name="mailgunApiKeyChoice"
            validators={{
              onSubmit: ({ fieldApi, value }) =>
                value === "keep" &&
                mailgunTargetChanged(fieldApi.form.state.values)
                  ? issue(MAILGUN_CHANGED_MESSAGE)
                  : undefined,
            }}
          >
            {(field) => (
              <SavedSecretChoice field={field} legend="Saved API key" />
            )}
          </form.Field>
        </OptionalBlock>
        <form.Subscribe selector={(state) => state.values.mailgunApiKeyChoice}>
          {(choice) =>
            choice === "new" ? (
              <>
                <form.Field
                  listeners={{
                    onChange: () => {
                      setMailgunInspection(undefined);
                      clearDiscoveredDomain();
                    },
                  }}
                  name="mailgunApiKey"
                  validators={{
                    onSubmit: ({ value }) =>
                      accessKeyIssue(value, "Enter the Mailgun API key."),
                  }}
                >
                  {(field) => (
                    <PasswordField
                      autoComplete="new-password"
                      className={FIELD}
                      field={field}
                      label="Mailgun API key"
                      size="base"
                    />
                  )}
                </form.Field>
                <form.Subscribe
                  selector={(state) =>
                    `${state.values.mailgunRegion}|${state.values.mailgunApiKey}`
                  }
                >
                  {(mailgunKey) => (
                    <OptionalMailgunVerify
                      getValues={() => ({
                        apiKey: form.getFieldValue("mailgunApiKey"),
                        domain: form.getFieldValue("mailgunDomain"),
                        region: form.getFieldValue("mailgunRegion"),
                      })}
                      onInspectionChange={(inspection) => {
                        setMailgunInspection(inspection);
                      }}
                      onPickDomain={(picked, discovered) => {
                        form.setFieldValue("mailgunDomain", picked.domain);
                        form.setFieldValue(
                          "fromEmail",
                          senderEmailForIdentity(
                            form.getFieldValue("fromEmail"),
                            { identity: picked.domain, type: "DOMAIN" }
                          )
                        );
                        onDiscoveredDomain?.(discovered);
                      }}
                      onResetDiscovery={clearDiscoveredDomain}
                      organizationId={assistantOrgId}
                      resetKey={mailgunKey}
                    />
                  )}
                </form.Subscribe>
              </>
            ) : null
          }
        </form.Subscribe>
      </Part>
      <OptionalBlock when={chooseProvider}>
        <Part
          about={mailgunDomainAbout(assistantOrgId)}
          nested={nested}
          title="Domain"
        >
          {mailgunDomainField}
        </Part>
      </OptionalBlock>
      <WebhookSetupPart nested={nested} show={showWebhooks}>
        <form.Field name="autoConfigureWebhook">
          {(field) => (
            <MailgunWebhookSection
              field={field}
              inspection={mailgunInspection}
            />
          )}
        </form.Field>
      </WebhookSetupPart>
    </>
  );
};

export const PostmarkSections = ({
  assistantOrgId,
  connection,
  form,
  named,
  nested,
  postmarkTargetChanged,
  requireNewPostmarkTokenIfTargetChanged,
  setAlsoUseForAccountEmails,
  showWebhooks,
}: {
  readonly assistantOrgId: OrganizationId | undefined;
  readonly connection: SavedConnection | undefined;
  readonly form: ConnectionFormApi;
  readonly named: boolean;
  readonly nested: boolean;
  readonly postmarkTargetChanged: (
    values: typeof ConnectionFormValues.Encoded
  ) => boolean;
  readonly requireNewPostmarkTokenIfTargetChanged: () => void;
  readonly setAlsoUseForAccountEmails: React.Dispatch<
    React.SetStateAction<boolean>
  >;
  readonly showWebhooks: boolean;
}) => (
  <>
    <Part
      about="Stored encrypted. Mailquilt never shows it again, not even to you."
      nested={nested}
      title="Server API token"
    >
      <OptionalBlock when={isPostmark(connection)}>
        <form.Field
          name="postmarkTokenChoice"
          validators={{
            onSubmit: ({ fieldApi, value }) =>
              value === "keep" &&
              postmarkTargetChanged(fieldApi.form.state.values)
                ? issue(POSTMARK_CHANGED_MESSAGE)
                : undefined,
          }}
        >
          {(field) => (
            <SavedSecretChoice field={field} legend="Saved Server API token" />
          )}
        </form.Field>
      </OptionalBlock>
      <form.Subscribe selector={(state) => state.values.postmarkTokenChoice}>
        {(choice) =>
          choice === "new" ? (
            <>
              <form.Field
                name="postmarkServerToken"
                validators={{
                  onSubmit: ({ value }) =>
                    accessKeyIssue(
                      value,
                      "Enter the Postmark Server API token."
                    ),
                }}
              >
                {(field) => (
                  <PasswordField
                    autoComplete="new-password"
                    className={FIELD}
                    field={field}
                    label="Server API token"
                    size="base"
                  />
                )}
              </form.Field>
              <form.Subscribe
                selector={(state) => state.values.postmarkServerToken}
              >
                {(tokenKey) => (
                  <OptionalPostmarkVerify
                    getValues={() => ({
                      messageStream: form.getFieldValue(
                        "postmarkMessageStream"
                      ),
                      serverToken: form.getFieldValue("postmarkServerToken"),
                    })}
                    onPickStream={(stream) => {
                      form.setFieldValue("postmarkMessageStream", stream.id);
                      form.setFieldValue(
                        "postmarkStreamType",
                        stream.streamType
                      );

                      if (stream.streamType === "broadcast") {
                        setAlsoUseForAccountEmails(false);
                      }

                      requireNewPostmarkTokenIfTargetChanged();
                    }}
                    organizationId={assistantOrgId}
                    resetKey={tokenKey}
                  />
                )}
              </form.Subscribe>
            </>
          ) : null
        }
      </form.Subscribe>
    </Part>
    <Part
      about="The Postmark Message Stream Mailquilt sends through."
      nested={nested}
      title="Message stream"
    >
      <form.Field
        listeners={{
          onChange: () => {
            requireNewPostmarkTokenIfTargetChanged();
          },
        }}
        name="postmarkMessageStream"
        validators={CHECKS.postmarkMessageStream}
      >
        {(field) => (
          <FormField
            autoCapitalize="none"
            autoComplete="off"
            className={FIELD}
            {...postmarkStreamCopy(named)}
            field={field}
            label="Message stream ID"
            size="base"
            spellCheck={false}
          />
        )}
      </form.Field>
      {showWebhookResetWarning(named, connection, "postmark") ? (
        <form.Subscribe
          selector={(state) => state.values.postmarkMessageStream}
        >
          {(messageStream) =>
            hasPostmarkTargetChanged(connection, messageStream) ? (
              <WebhookResetWarning secretLabel="webhook secret" />
            ) : null
          }
        </form.Subscribe>
      ) : null}
      <OptionalBlock when={named}>
        <form.Field name="postmarkStreamType">
          {(field) => (
            <PostmarkStreamTypeField
              field={field}
              onSelectBroadcast={() => setAlsoUseForAccountEmails(false)}
            />
          )}
        </form.Field>
      </OptionalBlock>
    </Part>
    <WebhookSetupPart nested={nested} show={showWebhooks}>
      <form.Field name="autoConfigureWebhook">
        {(field) => <PostmarkWebhookCheckbox field={field} />}
      </form.Field>
    </WebhookSetupPart>
  </>
);

export const SendGridSections = ({
  assistantOrgId,
  clearDiscoveredDomain,
  connection,
  form,
  nested,
  onDiscoveredDomain,
  sendGridInspection,
  setSendGridInspection,
  showWebhooks,
}: {
  readonly assistantOrgId: OrganizationId | undefined;
  readonly clearDiscoveredDomain: () => void;
  readonly connection: SavedConnection | undefined;
  readonly form: ConnectionFormApi;
  readonly nested: boolean;
  readonly onDiscoveredDomain:
    | ((domain: DiscoveredSendingDomain | undefined) => void)
    | undefined;
  readonly sendGridInspection:
    | typeof SendGridAccountInspection.Type
    | undefined;
  readonly setSendGridInspection: React.Dispatch<
    React.SetStateAction<typeof SendGridAccountInspection.Type | undefined>
  >;
  readonly showWebhooks: boolean;
}) => (
  <>
    <Part
      about="Stored encrypted. Mailquilt never shows it again, not even to you."
      nested={nested}
      title="API key"
    >
      <OptionalBlock when={isSendGrid(connection)}>
        <form.Field name="sendGridApiKeyChoice">
          {(field) => (
            <SavedSecretChoice field={field} legend="Saved API key" />
          )}
        </form.Field>
      </OptionalBlock>
      <form.Subscribe selector={(state) => state.values.sendGridApiKeyChoice}>
        {(choice) =>
          choice === "new" ? (
            <>
              <form.Field
                listeners={{
                  onChange: () => {
                    setSendGridInspection(undefined);
                    clearDiscoveredDomain();
                  },
                }}
                name="sendGridApiKey"
                validators={{
                  onSubmit: ({ value }) =>
                    accessKeyIssue(value, "Enter the SendGrid API key."),
                }}
              >
                {(field) => (
                  <PasswordField
                    autoComplete="new-password"
                    className={FIELD}
                    field={field}
                    label="SendGrid API key"
                    size="base"
                  />
                )}
              </form.Field>
              <form.Subscribe selector={(state) => state.values.sendGridApiKey}>
                {(sendGridKey) => (
                  <OptionalSendGridVerify
                    getValues={() => ({
                      apiKey: form.getFieldValue("sendGridApiKey"),
                    })}
                    onInspectionChange={(inspection) => {
                      setSendGridInspection(inspection);
                    }}
                    onPickDomain={(picked, discovered) => {
                      form.setFieldValue(
                        "fromEmail",
                        senderEmailForIdentity(
                          form.getFieldValue("fromEmail"),
                          { identity: picked.domain, type: "DOMAIN" }
                        )
                      );
                      onDiscoveredDomain?.(discovered);
                    }}
                    onResetDiscovery={clearDiscoveredDomain}
                    organizationId={assistantOrgId}
                    resetKey={sendGridKey}
                  />
                )}
              </form.Subscribe>
            </>
          ) : null
        }
      </form.Subscribe>
    </Part>
    <WebhookSetupPart nested={nested} show={showWebhooks}>
      <form.Field name="autoConfigureWebhook">
        {(field) => (
          <SendGridWebhookSection
            field={field}
            inspection={sendGridInspection}
          />
        )}
      </form.Field>
    </WebhookSetupPart>
  </>
);

export const LettermintSections = ({
  assistantOrgId,
  clearDiscoveredDomain,
  connection,
  form,
  lettermintTargetChanged,
  named,
  nested,
  onDiscoveredDomain,
  requireNewLettermintTokenIfTargetChanged,
  showWebhooks,
}: {
  readonly assistantOrgId: OrganizationId | undefined;
  readonly clearDiscoveredDomain: () => void;
  readonly connection: SavedConnection | undefined;
  readonly form: ConnectionFormApi;
  readonly lettermintTargetChanged: (
    values: typeof ConnectionFormValues.Encoded
  ) => boolean;
  readonly named: boolean;
  readonly nested: boolean;
  readonly onDiscoveredDomain:
    | ((domain: DiscoveredSendingDomain | undefined) => void)
    | undefined;
  readonly requireNewLettermintTokenIfTargetChanged: () => void;
  readonly showWebhooks: boolean;
}) => (
  <>
    <Part
      about="EU-sovereign API token (x-lettermint-token). Stored encrypted; Mailquilt never shows it again."
      nested={nested}
      title="API token"
    >
      <OptionalBlock when={isLettermint(connection)}>
        <form.Field
          name="lettermintTokenChoice"
          validators={{
            onSubmit: ({ fieldApi, value }) =>
              value === "keep" &&
              lettermintTargetChanged(fieldApi.form.state.values)
                ? issue(LETTERMINT_CHANGED_MESSAGE)
                : undefined,
          }}
        >
          {(field) => (
            <SavedSecretChoice field={field} legend="Saved API token" />
          )}
        </form.Field>
      </OptionalBlock>
      <form.Subscribe selector={(state) => state.values.lettermintTokenChoice}>
        {(choice) =>
          choice === "new" ? (
            <>
              <form.Field
                listeners={{ onChange: clearDiscoveredDomain }}
                name="lettermintApiToken"
                validators={{
                  onSubmit: ({ value }) =>
                    accessKeyIssue(value, "Enter the Lettermint API token."),
                }}
              >
                {(field) => (
                  <PasswordField
                    autoComplete="new-password"
                    className={FIELD}
                    field={field}
                    label="Lettermint API token"
                    size="base"
                  />
                )}
              </form.Field>
              <form.Subscribe
                selector={(state) => state.values.lettermintApiToken}
              >
                {(tokenKey) => (
                  <OptionalLettermintVerify
                    getValues={() => ({
                      apiToken: form.getFieldValue("lettermintApiToken"),
                      broadcastRoute: form.getFieldValue(
                        "lettermintBroadcastRoute"
                      ),
                      sandboxRoute: form.getFieldValue(
                        "lettermintSandboxRoute"
                      ),
                      transactionalRoute: form.getFieldValue(
                        "lettermintTransactionalRoute"
                      ),
                    })}
                    onPickDomain={(picked, discovered) => {
                      form.setFieldValue(
                        "fromEmail",
                        senderEmailForIdentity(
                          form.getFieldValue("fromEmail"),
                          { identity: picked.domain, type: "DOMAIN" }
                        )
                      );
                      onDiscoveredDomain?.(discovered);
                    }}
                    onPickRoute={(route) => {
                      if (route.routeType === "broadcast") {
                        form.setFieldValue(
                          "lettermintBroadcastRoute",
                          route.id
                        );
                      } else if (route.routeType === "sandbox") {
                        form.setFieldValue("lettermintSandboxRoute", route.id);
                      } else {
                        form.setFieldValue(
                          "lettermintTransactionalRoute",
                          route.id
                        );
                      }

                      requireNewLettermintTokenIfTargetChanged();
                    }}
                    onResetDiscovery={clearDiscoveredDomain}
                    organizationId={assistantOrgId}
                    resetKey={tokenKey}
                  />
                )}
              </form.Subscribe>
            </>
          ) : null
        }
      </form.Subscribe>
    </Part>
    <Part
      about={
        named
          ? "Isolated Lettermint route slugs: Transactional Messages send through your Transactional route, and Campaigns and Automations send through your Broadcast route."
          : "The Lettermint transactional route slug Mailquilt uses for account emails."
      }
      nested={nested}
      title="Routes"
    >
      <form.Field
        listeners={{
          onChange: () => {
            requireNewLettermintTokenIfTargetChanged();
          },
        }}
        name="lettermintTransactionalRoute"
        validators={CHECKS.lettermintTransactionalRoute}
      >
        {(field) => (
          <FormField
            autoCapitalize="none"
            autoComplete="off"
            className={FIELD}
            description={
              named
                ? "Used for Transactional Messages, test emails, and double opt-in confirmations."
                : "Defaults to default. Used for account emails."
            }
            field={field}
            label="Transactional route"
            placeholder="default"
            size="base"
            spellCheck={false}
          />
        )}
      </form.Field>
      <OptionalBlock when={named}>
        <form.Field
          listeners={{
            onChange: () => {
              requireNewLettermintTokenIfTargetChanged();
            },
          }}
          name="lettermintBroadcastRoute"
          validators={{
            onSubmit: ({ value }) => optionalLettermintRouteIssue(value),
          }}
        >
          {(field) => (
            <FormField
              autoCapitalize="none"
              autoComplete="off"
              className={FIELD}
              description="Required for marketing Campaigns and Automations. Leave empty if this connection sends transactional mail only."
              field={field}
              label="Broadcast route (optional)"
              placeholder="broadcast"
              size="base"
              spellCheck={false}
            />
          )}
        </form.Field>
        <form.Field
          listeners={{
            onChange: () => {
              requireNewLettermintTokenIfTargetChanged();
            },
          }}
          name="lettermintSandboxRoute"
          validators={{
            onSubmit: ({ value }) => optionalLettermintRouteIssue(value),
          }}
        >
          {(field) => (
            <FormField
              autoCapitalize="none"
              autoComplete="off"
              className={FIELD}
              description="Optional Lettermint sandbox/test route slug for safe staging checks."
              field={field}
              label="Sandbox route (optional)"
              placeholder="sandbox"
              size="base"
              spellCheck={false}
            />
          )}
        </form.Field>
      </OptionalBlock>
      {showWebhookResetWarning(named, connection, "lettermint") ? (
        <form.Subscribe
          selector={(state) => ({
            broadcastRoute: state.values.lettermintBroadcastRoute,
            sandboxRoute: state.values.lettermintSandboxRoute,
            transactionalRoute: state.values.lettermintTransactionalRoute,
          })}
        >
          {({ broadcastRoute, sandboxRoute, transactionalRoute }) =>
            hasLettermintTargetChanged(
              connection,
              transactionalRoute,
              broadcastRoute,
              sandboxRoute
            ) ? (
              <WebhookResetWarning secretLabel="webhook signing secret" />
            ) : null
          }
        </form.Subscribe>
      ) : null}
    </Part>
    <WebhookSetupPart nested={nested} show={showWebhooks}>
      <form.Field
        name="lettermintWebhookSecret"
        validators={{
          onSubmit: ({ value }) => optionalAccessKeyIssue(value),
        }}
      >
        {(field) => (
          <PasswordField
            autoComplete="new-password"
            className={FIELD}
            description="Optional. Paste your Lettermint webhook signing secret now to enable HMAC-SHA256 bounce and complaint verification immediately, or add it later from Bounces and complaints."
            field={field}
            label="Webhook signing secret (optional)"
            size="base"
          />
        )}
      </form.Field>
    </WebhookSetupPart>
  </>
);
