import {
  Badge,
  Banner,
  Button,
  ClipboardText,
  LinkButton,
} from "@cloudflare/kumo";
import {
  InsufficientRole,
  MAX_CREDENTIAL_LENGTH,
  normalizeSendGridWebhookPublicKey,
  ProviderConnectionNotFound,
  SendFailed,
  SendGridWebhookPublicKey,
  SignInRequired,
} from "@repo/domain";
import type {
  MailgunConnection,
  MailgunWebhookSetupResult,
  MailtrapConnection,
  MailtrapWebhookSetupResult,
  Organization,
  PostmarkConnection,
  PostmarkWebhookSetupResult,
  ProviderConnection,
  ProviderConnectionId,
  SendGridConnection,
  SendGridWebhookSetupResult,
  SesConnection,
} from "@repo/domain";
import { useForm } from "@tanstack/react-form";
import { Option, Redacted, Schema } from "effect";
import { useLayoutEffect, useRef, useState } from "react";

import {
  matchApiError,
  rateLimitedMessage,
  recentSignInMessage,
} from "../api-errors.ts";
import { loadingFirstTime } from "../api.ts";
import { PasswordField } from "../auth/password-field.tsx";
import { StepBlock, StepSeam } from "../brand/quilt-block.tsx";
import { submitForm } from "../forms/submit-form.ts";
import { ArrowSquareOutIcon, WarningCircleIcon } from "../icons/icons.tsx";
import { EmptyState, LoadFailed } from "../layout/empty-state.tsx";
import { PageFrame } from "../layout/page-frame.tsx";
import { PageHeader } from "../layout/page-header.tsx";
import { PageAreaLoading } from "../layout/page-states.tsx";
import { TableRegion } from "../layout/table-region.tsx";
import { useConfirmationToast } from "../layout/toast.tsx";
import { hasOrgRole } from "../organizations/roles.ts";
import { DoneLine } from "./provider-assistants.tsx";
import {
  useConfigureMailgunWebhooks,
  useConfigureMailtrapWebhooks,
  useConfigurePostmarkWebhooks,
  useConfigureSendGridWebhooks,
  useMailgunNotificationsUrl,
  useMailtrapNotificationsUrl,
  usePostmarkNotificationsUrl,
  useProviderConnections,
  useSaveMailgunSigningKey,
  useSaveMailtrapSigningSecret,
  useSavePostmarkWebhookSecret,
  useSaveSendGridPublicKey,
  useSendGridNotificationsUrl,
  useSesNotificationsUrl,
} from "./providers-api.ts";
import { SES_REGIONS } from "./ses-regions.ts";

const BODY = "text-base text-pretty text-(--mq-body)";

// WARNING: SES can publish to a topic only once its access policy allows `ses.amazonaws.com` to; the console doesn't add it, and without it no bounce or complaint ever arrives.
const SES_TOPIC_POLICY_GUIDE =
  "https://docs.aws.amazon.com/ses/latest/dg/configure-sns-notifications.html";

const regionName = (code: string) =>
  SES_REGIONS.find((region) => region.code === code)?.name ?? code;

// WARNING: GovCloud's console is on its own domain; a Region subdomain of console.aws.amazon.com doesn't exist for it.
const consoleUrl = (region: string, path: string) => {
  const host = region.startsWith("us-gov-")
    ? "console.amazonaws-us-gov.com"
    : `${region}.console.aws.amazon.com`;

  return `https://${host}/${path.replace("{region}", region)}`;
};

const ConsoleLink = ({
  children,
  href,
}: {
  children: React.ReactNode;
  href: string;
}) => (
  <a
    className="hover:decoration-kumo-strong inline-flex w-fit items-center gap-1.5 rounded-sm text-sm font-medium text-kumo-strong underline decoration-kumo-hairline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-kumo-focus"
    href={href}
    rel="noopener noreferrer"
    target="_blank"
  >
    {children}
    <ArrowSquareOutIcon aria-hidden="true" className="size-3.5 shrink-0" />
    <span className="sr-only"> (opens in a new tab)</span>
  </a>
);

const addressFailureOf = (error: Error | null) => {
  if (error === null) {
    return {
      canRetry: true,
      message:
        "The address didn’t load. Check your connection, then try again.",
    };
  }

  const canRetry = !(
    error instanceof InsufficientRole ||
    error instanceof ProviderConnectionNotFound ||
    error instanceof SignInRequired
  );

  const message = matchApiError(error, {
    fallback: "The address didn’t load. Check your connection, then try again.",
    overrides: {
      InsufficientRole:
        "Only an organization owner or admin can view this notifications address.",
      ProviderConnectionNotFound:
        "This connection no longer exists. Someone may have deleted it.",
    },
  });

  return { canRetry, message };
};

const AddressFailed = ({
  error,
  onRetry,
  retrying,
  slot,
}: {
  error: Error | null;
  onRetry: () => void;
  retrying: boolean;
  slot: React.RefObject<HTMLDivElement | null>;
}) => {
  const row = useRef<HTMLDivElement>(null);
  const failure = addressFailureOf(error);

  // WARNING: this runs while Try again is still in the page; once the address replaces it, the browser has already dropped its focus to the body.
  useLayoutEffect(() => {
    const node = row.current;
    const target = slot.current;

    return () => {
      if (node?.contains(document.activeElement)) {
        target?.focus();
      }
    };
  }, [slot]);

  return (
    <div
      className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 rounded-lg px-3 py-2 ring ring-kumo-hairline"
      ref={row}
      role="alert"
    >
      <span className="flex items-start gap-2 text-sm text-kumo-default">
        <span className="flex h-lh items-center">
          <WarningCircleIcon
            aria-hidden="true"
            className="size-4 shrink-0 text-kumo-danger"
          />
        </span>
        {failure.message}
      </span>
      {failure.canRetry ? (
        <Button
          aria-disabled={retrying || undefined}
          onClick={() => {
            if (!retrying) {
              onRetry();
            }
          }}
          size="sm"
          variant="secondary"
        >
          {retrying ? "Trying again…" : "Try again"}
        </Button>
      ) : null}
    </div>
  );
};

const HEADER_SAFE_CREDENTIAL = /^[\u0020-\u007E]+$/u;

const decodeSendGridWebhookPublicKey = Schema.decodeUnknownOption(
  SendGridWebhookPublicKey
);

const SIGNING_KEY_FIELD =
  "w-full max-sm:h-11 max-sm:text-lg pointer-coarse:h-11 pointer-coarse:text-lg";

const mailgunWebhooksConsoleUrl = (domain: string) =>
  `https://app.mailgun.com/mg/sending/${encodeURIComponent(domain)}/webhooks`;

const MAILTRAP_WEBHOOKS_CONSOLE_URL = "https://mailtrap.io/sending/webhooks";

const POSTMARK_SERVERS_URL = "https://account.postmarkapp.com/servers";

const SENDGRID_EVENT_WEBHOOKS_URL =
  "https://app.sendgrid.com/settings/mail_settings";

const sendGridPublicKeyIssue = (value: string) => {
  const normalized = normalizeSendGridWebhookPublicKey(value);

  if (normalized === "") {
    return { message: "Enter the SendGrid Event Webhook verification key." };
  }

  if (normalized.length > MAX_CREDENTIAL_LENGTH) {
    return { message: `Use at most ${MAX_CREDENTIAL_LENGTH} characters.` };
  }

  return Option.isSome(decodeSendGridWebhookPublicKey(value))
    ? undefined
    : {
        message:
          "Enter a valid base64 or PEM-encoded SendGrid ECDSA public key.",
      };
};

const signingSecretIssue = (value: string, label: string) => {
  const trimmed = value.trim();

  if (trimmed === "") {
    return { message: `Enter the ${label}.` };
  }

  if (trimmed.length > MAX_CREDENTIAL_LENGTH) {
    return { message: `Use at most ${MAX_CREDENTIAL_LENGTH} characters.` };
  }

  return HEADER_SAFE_CREDENTIAL.test(trimmed)
    ? undefined
    : { message: "Use only printable ASCII characters without line breaks." };
};

const webhookActionError = (
  error: Error,
  action: string,
  providerLabel: string
) => {
  if (error instanceof SendFailed) {
    return error.detail;
  }

  return matchApiError(error, {
    fallback:
      "Mailquilt couldn’t reach its server. Check your connection, then try again.",
    overrides: {
      InsufficientRole: `Only an organization owner or admin can manage ${providerLabel} webhooks.`,
      ProviderConnectionNotFound:
        "This connection no longer exists. Someone may have deleted it.",
      RateLimited: (failure) => rateLimitedMessage(failure),
      RecentSignInRequired: recentSignInMessage(action),
    },
  });
};

const NotificationsAddress = ({
  address,
}: {
  address:
    | ReturnType<typeof useSesNotificationsUrl>
    | ReturnType<typeof useMailgunNotificationsUrl>
    | ReturnType<typeof useMailtrapNotificationsUrl>
    | ReturnType<typeof usePostmarkNotificationsUrl>
    | ReturnType<typeof useSendGridNotificationsUrl>;
}) => {
  const slot = useRef<HTMLDivElement>(null);

  return (
    <div
      className="flex min-w-0 flex-col gap-2 outline-none"
      ref={slot}
      tabIndex={-1}
    >
      {address.data === undefined ? (
        <AddressFailed
          error={address.error}
          onRetry={() => address.refetch()}
          retrying={address.isFetching}
          slot={slot}
        />
      ) : (
        <>
          <span className="sr-only">The notifications address</span>
          <ClipboardText
            className="w-full min-w-0"
            labels={{
              copyAction: "Copy the address",
              hideAction: "Hide the address",
              revealAction: "Show the address",
            }}
            masked
            text={address.data.url}
            tooltip={{ copiedText: "Copied", text: "Copy" }}
          />
          <p className="text-sm text-pretty text-kumo-subtle">
            Anyone who has this address can post to it, so keep it like a
            password.
          </p>
        </>
      )}
    </div>
  );
};

const Step = ({
  children,
  last = false,
  number,
  title,
}: {
  children: React.ReactNode;
  last?: boolean;
  number: number;
  title: React.ReactNode;
}) => (
  <li
    className={`relative grid grid-cols-[2.5rem_minmax(0,1fr)] gap-x-5 max-sm:grid-cols-[2rem_minmax(0,1fr)] max-sm:gap-x-4 ${last ? "" : "pb-9"}`}
  >
    {last ? null : <StepSeam />}
    <StepBlock number={number} state="later" />
    <div className="flex max-w-[42rem] min-w-0 flex-col gap-3 pt-1.5 max-sm:pt-0.5">
      <h2 className="font-display text-display-xs font-semibold text-kumo-strong">
        <span className="sr-only">Step {number}: </span>
        {title}
      </h2>
      {children}
    </div>
  </li>
);

const Steps = ({
  address,
  connection,
}: {
  address: ReturnType<typeof useSesNotificationsUrl>;
  connection: SesConnection;
}) => {
  const { configurationSetName, region } = connection.ses;

  return (
    <div className="flex flex-col gap-8">
      {configurationSetName === undefined ||
      configurationSetName === null ||
      configurationSetName === "" ? null : (
        <section
          aria-labelledby="bounces-config-set"
          className="flex flex-col gap-1.5 rounded-xl bg-kumo-elevated px-4 py-3 ring ring-kumo-hairline"
        >
          <h2
            className="font-display text-display-xs font-semibold text-kumo-strong"
            id="bounces-config-set"
          >
            Configuration set active
          </h2>
          <p className="max-w-[42rem] text-sm text-pretty text-(--mq-body)">
            Mailquilt attaches configuration set{" "}
            <span className="font-mono text-kumo-strong">
              {configurationSetName}
            </span>{" "}
            to emails sent through this connection. If you used 1-click AWS
            CloudFormation setup when connecting, bounces and complaints already
            route to Mailquilt automatically. Otherwise, follow the three steps
            below.
          </p>
        </section>
      )}
      <ol className="flex flex-col">
        <Step
          number={1}
          title={
            <>
              Create an SNS topic in{" "}
              <span className="whitespace-nowrap">{region}</span>
            </>
          }
        >
          <p className={BODY}>
            In Amazon SNS, create a Standard topic in {regionName(region)}, the
            Region {connection.name} sends from. Any name will do, such as{" "}
            <span className="font-medium text-kumo-default">
              mailquilt-feedback
            </span>
            . Then let SES publish to it: edit the topic, and under Access
            policy allow the service{" "}
            <span className="font-medium text-kumo-default">
              ses.amazonaws.com
            </span>{" "}
            to{" "}
            <span className="font-medium text-kumo-default">sns:Publish</span>,
            as AWS’s example policy shows. Without it, SES can’t send anything
            to the topic.
          </p>
          <span className="flex flex-wrap gap-x-5 gap-y-2">
            <ConsoleLink
              href={consoleUrl(region, "sns/v3/home?region={region}#/topics")}
            >
              Open SNS in {region}
            </ConsoleLink>
            <ConsoleLink href={SES_TOPIC_POLICY_GUIDE}>
              AWS’s example policy
            </ConsoleLink>
          </span>
        </Step>
        <Step number={2} title="Subscribe Mailquilt to the topic">
          <p className={BODY}>
            On the topic, create a subscription with the HTTPS protocol and this
            address as its endpoint, and leave raw message delivery off.
            Mailquilt confirms it by itself. It can’t see your AWS account,
            though, so check that SNS shows the subscription as Confirmed.
          </p>
          <NotificationsAddress address={address} />
        </Step>
        <Step last number={3} title="Send SES’s bounces and complaints to it">
          <p className={BODY}>
            In SES, open each verified identity you send from, such as{" "}
            {connection.from.email.split("@")[1] ?? connection.from.email}.
            Under Notifications, set Bounce feedback and Complaint feedback to
            the topic.
          </p>
          <ConsoleLink
            href={consoleUrl(region, "ses/home?region={region}#/identities")}
          >
            Open SES identities in {region}
          </ConsoleLink>
        </Step>
      </ol>
    </div>
  );
};

const MailgunBounces = ({
  address,
  connection,
  organization,
}: {
  address: ReturnType<typeof useMailgunNotificationsUrl>;
  connection: MailgunConnection;
  organization: Organization;
}) => {
  const configure = useConfigureMailgunWebhooks(organization.id, connection.id);
  const saveKey = useSaveMailgunSigningKey(organization.id, connection.id);
  const confirmations = useConfirmationToast();

  const [setupOutcome, setSetupOutcome] =
    useState<typeof MailgunWebhookSetupResult.Type>();

  const form = useForm({
    defaultValues: { httpSigningKey: "" },
    onSubmit: ({ formApi, value }) => {
      if (saveKey.isPending) {
        return;
      }

      setSetupOutcome(undefined);
      saveKey.mutate(Redacted.make(value.httpSigningKey.trim()), {
        onSuccess: () => {
          formApi.reset();
          confirmations.add({
            title: "Saved Mailgun HTTP webhook signing key",
          });
        },
      });
    },
  });

  const consoleHref = mailgunWebhooksConsoleUrl(connection.mailgun.domain);

  const handleAutoSetup = () => {
    if (configure.isPending) {
      return;
    }

    setSetupOutcome(undefined);
    configure.mutate(undefined, {
      onSuccess: (result) => {
        setSetupOutcome(result);

        if (result.webhookConfigured) {
          confirmations.add({
            title: `Mailgun webhooks configured on ${connection.mailgun.domain}`,
          });
        }
      },
    });
  };

  if (connection.mailgun.webhookConfigured) {
    return (
      <section
        aria-labelledby="mailgun-webhook-status"
        className="flex flex-col gap-3 rounded-xl bg-kumo-elevated px-4 py-4 ring ring-kumo-hairline"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="sr-only" id="mailgun-webhook-status">
            Mailgun webhook status
          </h2>
          <DoneLine>
            Webhook configured on {connection.mailgun.domain} (
            {connection.mailgun.region.toUpperCase()})
          </DoneLine>
          <Badge variant="outline">HMAC-SHA256 verified</Badge>
        </div>
        <p className={`max-w-[42rem] ${BODY}`}>
          Mailgun sends permanent failure, temporary failure, and spam complaint
          events to this connection’s signed webhook URL. Mailquilt checks every
          payload’s HMAC-SHA256 signature and timestamp before recording it.
        </p>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 pt-1">
          <Button
            aria-disabled={configure.isPending || undefined}
            onClick={handleAutoSetup}
            size="sm"
            type="button"
            variant="secondary"
          >
            {configure.isPending
              ? "Checking webhooks…"
              : "Re-check or repair webhooks"}
          </Button>
          <ConsoleLink href={consoleHref}>Open Mailgun webhooks</ConsoleLink>
        </div>
        {configure.isError ? (
          <Banner
            role="alert"
            title={webhookActionError(
              configure.error,
              "Configuring Mailgun webhooks",
              "Mailgun"
            )}
            variant="error"
          />
        ) : null}
        {setupOutcome !== undefined &&
        !setupOutcome.webhookConfigured &&
        setupOutcome.reason !== null ? (
          <Banner
            description={setupOutcome.reason}
            role="alert"
            title="Automatic repair couldn’t finish"
            variant="alert"
          />
        ) : null}
      </section>
    );
  }

  return (
    <section
      aria-labelledby="mailgun-manual-setup"
      className="flex flex-col gap-4 rounded-xl bg-kumo-elevated px-4 py-4 ring ring-kumo-hairline"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2
          className="font-display text-display-xs font-semibold text-kumo-strong"
          id="mailgun-manual-setup"
        >
          Manual webhook setup
        </h2>
        <Badge variant="outline">Send-only key</Badge>
      </div>
      <p className={`max-w-[42rem] ${BODY}`}>
        In Mailgun, add this URL to Permanent failure, Temporary failure, and
        Spam complaints webhooks for{" "}
        <span className="font-medium text-kumo-strong">
          {connection.mailgun.domain}
        </span>
        , then paste your account HTTP webhook signing key below.
      </p>
      <NotificationsAddress address={address} />
      <form
        className="flex flex-col gap-3 pt-1"
        noValidate
        onSubmit={(event) => submitForm(event, form)}
      >
        <form.Field
          name="httpSigningKey"
          validators={{
            onSubmit: ({ value }) =>
              signingSecretIssue(value, "Mailgun HTTP webhook signing key"),
          }}
        >
          {(field) => (
            <PasswordField
              autoComplete="new-password"
              className={SIGNING_KEY_FIELD}
              field={field}
              label="Mailgun HTTP webhook signing key"
              size="base"
            />
          )}
        </form.Field>
        {saveKey.isError ? (
          <Banner
            role="alert"
            title={webhookActionError(
              saveKey.error,
              "Saving the Mailgun webhook signing key",
              "Mailgun"
            )}
            variant="error"
          />
        ) : null}
        {configure.isError ? (
          <Banner
            role="alert"
            title={webhookActionError(
              configure.error,
              "Configuring Mailgun webhooks",
              "Mailgun"
            )}
            variant="error"
          />
        ) : null}
        {setupOutcome !== undefined &&
        !setupOutcome.webhookConfigured &&
        setupOutcome.reason !== null ? (
          <Banner
            description={setupOutcome.reason}
            role="alert"
            title="Automatic setup couldn’t finish"
            variant="alert"
          />
        ) : null}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <Button aria-busy={saveKey.isPending} type="submit" variant="primary">
            {saveKey.isPending ? "Saving…" : "Save signing key"}
          </Button>
          <Button
            aria-disabled={configure.isPending || undefined}
            onClick={handleAutoSetup}
            type="button"
            variant="secondary"
          >
            {configure.isPending
              ? "Setting up webhooks…"
              : "Try automatic setup"}
          </Button>
          <ConsoleLink href={consoleHref}>Open Mailgun webhooks</ConsoleLink>
        </div>
      </form>
    </section>
  );
};

const MailtrapBounces = ({
  address,
  connection,
  organization,
}: {
  address: ReturnType<typeof useMailtrapNotificationsUrl>;
  connection: MailtrapConnection;
  organization: Organization;
}) => {
  const configure = useConfigureMailtrapWebhooks(
    organization.id,
    connection.id
  );

  const saveSecret = useSaveMailtrapSigningSecret(
    organization.id,
    connection.id
  );

  const confirmations = useConfirmationToast();

  const [setupOutcome, setSetupOutcome] =
    useState<typeof MailtrapWebhookSetupResult.Type>();

  const form = useForm({
    defaultValues: { webhookSigningSecret: "" },
    onSubmit: ({ formApi, value }) => {
      if (saveSecret.isPending) {
        return;
      }

      setSetupOutcome(undefined);
      saveSecret.mutate(Redacted.make(value.webhookSigningSecret.trim()), {
        onSuccess: () => {
          formApi.reset();
          confirmations.add({
            title: "Saved Mailtrap webhook signing secret",
          });
        },
      });
    },
  });

  const streamLabel =
    connection.mailtrap.stream === "bulk" ? "Bulk" : "Transactional";

  const handleAutoSetup = () => {
    if (configure.isPending) {
      return;
    }

    setSetupOutcome(undefined);
    configure.mutate(undefined, {
      onSuccess: (result) => {
        setSetupOutcome(result);

        if (result.webhookConfigured) {
          confirmations.add({
            title: `Mailtrap webhooks configured (${streamLabel} stream)`,
          });
        }
      },
    });
  };

  if (connection.mailtrap.webhookConfigured) {
    return (
      <section
        aria-labelledby="mailtrap-webhook-status"
        className="flex flex-col gap-3 rounded-xl bg-kumo-elevated px-4 py-4 ring ring-kumo-hairline"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="sr-only" id="mailtrap-webhook-status">
            Mailtrap webhook status
          </h2>
          <DoneLine>Webhook configured ({streamLabel} stream)</DoneLine>
          <Badge variant="outline">HMAC-SHA256 verified</Badge>
        </div>
        <p className={`max-w-[42rem] ${BODY}`}>
          Mailtrap sends bounce, soft bounce, and spam complaint events to this
          connection’s signed webhook URL. Mailquilt checks every payload’s{" "}
          <span className="font-mono text-kumo-strong">Mailtrap-Signature</span>{" "}
          HMAC-SHA256 header before recording it.
        </p>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 pt-1">
          <Button
            aria-disabled={configure.isPending || undefined}
            onClick={handleAutoSetup}
            size="sm"
            type="button"
            variant="secondary"
          >
            {configure.isPending ? "Setting up webhooks…" : "Re-create webhook"}
          </Button>
          <ConsoleLink href={MAILTRAP_WEBHOOKS_CONSOLE_URL}>
            Open Mailtrap webhooks
          </ConsoleLink>
        </div>
        {configure.isError ? (
          <Banner
            role="alert"
            title={webhookActionError(
              configure.error,
              "Configuring Mailtrap webhooks",
              "Mailtrap"
            )}
            variant="error"
          />
        ) : null}
        {setupOutcome !== undefined &&
        !setupOutcome.webhookConfigured &&
        setupOutcome.reason !== null ? (
          <Banner
            description={setupOutcome.reason}
            role="alert"
            title="Automatic setup couldn’t finish"
            variant="alert"
          />
        ) : null}
      </section>
    );
  }

  return (
    <section
      aria-labelledby="mailtrap-manual-setup"
      className="flex flex-col gap-4 rounded-xl bg-kumo-elevated px-4 py-4 ring ring-kumo-hairline"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2
          className="font-display text-display-xs font-semibold text-kumo-strong"
          id="mailtrap-manual-setup"
        >
          Manual webhook setup
        </h2>
        <Badge variant="outline">Send-only token</Badge>
      </div>
      <p className={`max-w-[42rem] ${BODY}`}>
        In Mailtrap, create a webhook on the{" "}
        <span className="font-medium text-kumo-strong">
          {streamLabel} stream
        </span>{" "}
        pointing to this URL for Bounce, Soft Bounce, and Spam Complaint events,
        then paste the webhook’s signing secret below.
      </p>
      <NotificationsAddress address={address} />
      <form
        className="flex flex-col gap-3 pt-1"
        noValidate
        onSubmit={(event) => submitForm(event, form)}
      >
        <form.Field
          name="webhookSigningSecret"
          validators={{
            onSubmit: ({ value }) =>
              signingSecretIssue(value, "Mailtrap webhook signing secret"),
          }}
        >
          {(field) => (
            <PasswordField
              autoComplete="new-password"
              className={SIGNING_KEY_FIELD}
              field={field}
              label="Mailtrap webhook signing secret"
              size="base"
            />
          )}
        </form.Field>
        {saveSecret.isError ? (
          <Banner
            role="alert"
            title={webhookActionError(
              saveSecret.error,
              "Saving the Mailtrap webhook signing secret",
              "Mailtrap"
            )}
            variant="error"
          />
        ) : null}
        {configure.isError ? (
          <Banner
            role="alert"
            title={webhookActionError(
              configure.error,
              "Configuring Mailtrap webhooks",
              "Mailtrap"
            )}
            variant="error"
          />
        ) : null}
        {setupOutcome !== undefined &&
        !setupOutcome.webhookConfigured &&
        setupOutcome.reason !== null ? (
          <Banner
            description={setupOutcome.reason}
            role="alert"
            title="Automatic setup couldn’t finish"
            variant="alert"
          />
        ) : null}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <Button
            aria-busy={saveSecret.isPending}
            type="submit"
            variant="primary"
          >
            {saveSecret.isPending ? "Saving…" : "Save signing secret"}
          </Button>
          <Button
            aria-disabled={configure.isPending || undefined}
            onClick={handleAutoSetup}
            type="button"
            variant="secondary"
          >
            {configure.isPending
              ? "Setting up webhooks…"
              : "Try automatic setup"}
          </Button>
          <ConsoleLink href={MAILTRAP_WEBHOOKS_CONSOLE_URL}>
            Open Mailtrap webhooks
          </ConsoleLink>
        </div>
      </form>
    </section>
  );
};

const PostmarkBounces = ({
  address,
  connection,
  organization,
}: {
  address: ReturnType<typeof usePostmarkNotificationsUrl>;
  connection: PostmarkConnection;
  organization: Organization;
}) => {
  const configure = useConfigurePostmarkWebhooks(
    organization.id,
    connection.id
  );

  const saveSecret = useSavePostmarkWebhookSecret(
    organization.id,
    connection.id
  );

  const confirmations = useConfirmationToast();

  const [setupOutcome, setSetupOutcome] =
    useState<typeof PostmarkWebhookSetupResult.Type>();

  const form = useForm({
    defaultValues: { webhookSecret: "" },
    onSubmit: ({ formApi, value }) => {
      if (saveSecret.isPending) {
        return;
      }

      setSetupOutcome(undefined);
      saveSecret.mutate(Redacted.make(value.webhookSecret.trim()), {
        onSuccess: () => {
          formApi.reset();
          confirmations.add({
            title: "Saved Postmark webhook secret",
          });
        },
      });
    },
  });

  const handleAutoSetup = () => {
    if (configure.isPending) {
      return;
    }

    setSetupOutcome(undefined);
    configure.mutate(undefined, {
      onSuccess: (result) => {
        setSetupOutcome(result);

        if (result.webhookConfigured) {
          confirmations.add({
            title: `Postmark webhook configured on ${connection.postmark.messageStream}`,
          });
        }
      },
    });
  };

  if (connection.postmark.webhookConfigured) {
    return (
      <section
        aria-labelledby="postmark-webhook-status"
        className="flex flex-col gap-3 rounded-xl bg-kumo-elevated px-4 py-4 ring ring-kumo-hairline"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="sr-only" id="postmark-webhook-status">
            Postmark webhook status
          </h2>
          <DoneLine>
            Webhook configured on {connection.postmark.messageStream} (
            {connection.postmark.streamType})
          </DoneLine>
          <Badge variant="outline">Secret header verified</Badge>
        </div>
        <p className={`max-w-[42rem] ${BODY}`}>
          Postmark sends Bounce and SpamComplaint events to this connection’s
          signed webhook URL. Mailquilt checks the{" "}
          <span className="font-mono text-kumo-strong">
            X-Mailquilt-Webhook-Secret
          </span>{" "}
          header in constant time before recording any event.
        </p>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 pt-1">
          <Button
            aria-disabled={configure.isPending || undefined}
            onClick={handleAutoSetup}
            size="sm"
            type="button"
            variant="secondary"
          >
            {configure.isPending
              ? "Checking webhook…"
              : "Re-check or repair webhook"}
          </Button>
          <ConsoleLink href={POSTMARK_SERVERS_URL}>
            Open Postmark Servers
          </ConsoleLink>
        </div>
        {configure.isError ? (
          <Banner
            role="alert"
            title={webhookActionError(
              configure.error,
              "Configuring Postmark webhooks",
              "Postmark"
            )}
            variant="error"
          />
        ) : null}
        {setupOutcome !== undefined &&
        !setupOutcome.webhookConfigured &&
        setupOutcome.reason !== null ? (
          <Banner
            description={setupOutcome.reason}
            role="alert"
            title="Automatic repair couldn’t finish"
            variant="alert"
          />
        ) : null}
      </section>
    );
  }

  return (
    <section
      aria-labelledby="postmark-manual-setup"
      className="flex flex-col gap-4 rounded-xl bg-kumo-elevated px-4 py-4 ring ring-kumo-hairline"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2
          className="font-display text-display-xs font-semibold text-kumo-strong"
          id="postmark-manual-setup"
        >
          Manual webhook setup
        </h2>
        <Badge variant="outline">Not configured</Badge>
      </div>
      <p className={`max-w-[42rem] ${BODY}`}>
        In Postmark, open stream{" "}
        <span className="font-medium text-kumo-strong">
          {connection.postmark.messageStream}
        </span>
        , add a webhook for Bounce and Spam complaint events using this URL and
        a custom HTTP header named{" "}
        <span className="font-mono text-kumo-strong">
          X-Mailquilt-Webhook-Secret
        </span>
        , then paste the same secret below.
      </p>
      <NotificationsAddress address={address} />
      <form
        className="flex flex-col gap-3 pt-1"
        noValidate
        onSubmit={(event) => submitForm(event, form)}
      >
        <form.Field
          name="webhookSecret"
          validators={{
            onSubmit: ({ value }) =>
              signingSecretIssue(value, "Postmark webhook secret"),
          }}
        >
          {(field) => (
            <PasswordField
              autoComplete="new-password"
              className={SIGNING_KEY_FIELD}
              field={field}
              label="Postmark webhook secret"
              size="base"
            />
          )}
        </form.Field>
        {saveSecret.isError ? (
          <Banner
            role="alert"
            title={webhookActionError(
              saveSecret.error,
              "Saving the Postmark webhook secret",
              "Postmark"
            )}
            variant="error"
          />
        ) : null}
        {configure.isError ? (
          <Banner
            role="alert"
            title={webhookActionError(
              configure.error,
              "Configuring Postmark webhooks",
              "Postmark"
            )}
            variant="error"
          />
        ) : null}
        {setupOutcome !== undefined &&
        !setupOutcome.webhookConfigured &&
        setupOutcome.reason !== null ? (
          <Banner
            description={setupOutcome.reason}
            role="alert"
            title="Automatic setup couldn’t finish"
            variant="alert"
          />
        ) : null}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <Button
            aria-busy={saveSecret.isPending}
            type="submit"
            variant="primary"
          >
            {saveSecret.isPending ? "Saving…" : "Save webhook secret"}
          </Button>
          <Button
            aria-disabled={configure.isPending || undefined}
            onClick={handleAutoSetup}
            type="button"
            variant="secondary"
          >
            {configure.isPending
              ? "Setting up webhook…"
              : "Try automatic setup"}
          </Button>
          <ConsoleLink href={POSTMARK_SERVERS_URL}>
            Open Postmark Servers
          </ConsoleLink>
        </div>
      </form>
    </section>
  );
};

const SendGridBounces = ({
  address,
  connection,
  organization,
}: {
  address: ReturnType<typeof useSendGridNotificationsUrl>;
  connection: SendGridConnection;
  organization: Organization;
}) => {
  const configure = useConfigureSendGridWebhooks(
    organization.id,
    connection.id
  );

  const saveKey = useSaveSendGridPublicKey(organization.id, connection.id);
  const confirmations = useConfirmationToast();

  const [setupOutcome, setSetupOutcome] =
    useState<typeof SendGridWebhookSetupResult.Type>();

  const form = useForm({
    defaultValues: { webhookPublicKey: "" },
    onSubmit: ({ formApi, value }) => {
      if (saveKey.isPending) {
        return;
      }

      setSetupOutcome(undefined);
      saveKey.mutate(
        Redacted.make(
          normalizeSendGridWebhookPublicKey(value.webhookPublicKey)
        ),
        {
          onSuccess: () => {
            formApi.reset();
            confirmations.add({
              title: "Saved SendGrid ECDSA verification key",
            });
          },
        }
      );
    },
  });

  const handleAutoSetup = () => {
    if (configure.isPending) {
      return;
    }

    setSetupOutcome(undefined);
    configure.mutate(undefined, {
      onSuccess: (result) => {
        setSetupOutcome(result);

        if (result.webhookConfigured) {
          confirmations.add({
            title: "SendGrid Event Webhook configured",
          });
        }
      },
    });
  };

  if (connection.sendgrid.webhookConfigured) {
    return (
      <section
        aria-labelledby="sendgrid-webhook-status"
        className="flex flex-col gap-3 rounded-xl bg-kumo-elevated px-4 py-4 ring ring-kumo-hairline"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="sr-only" id="sendgrid-webhook-status">
            SendGrid Event Webhook status
          </h2>
          <DoneLine>Signed Event Webhook configured</DoneLine>
          <Badge variant="outline">ECDSA verified</Badge>
        </div>
        <p className={`max-w-[42rem] ${BODY}`}>
          SendGrid sends bounce, dropped, and spam report events to this
          connection’s signed webhook URL. Mailquilt checks every payload’s
          ECDSA P-256 signature and timestamp before recording it.
        </p>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 pt-1">
          <Button
            aria-disabled={configure.isPending || undefined}
            onClick={handleAutoSetup}
            size="sm"
            type="button"
            variant="secondary"
          >
            {configure.isPending
              ? "Checking webhook…"
              : "Re-check or repair webhook"}
          </Button>
          <ConsoleLink href={SENDGRID_EVENT_WEBHOOKS_URL}>
            Open SendGrid Event Webhooks
          </ConsoleLink>
        </div>
        {configure.isError ? (
          <Banner
            role="alert"
            title={webhookActionError(
              configure.error,
              "Configuring SendGrid webhooks",
              "SendGrid"
            )}
            variant="error"
          />
        ) : null}
        {setupOutcome !== undefined &&
        !setupOutcome.webhookConfigured &&
        setupOutcome.reason !== null ? (
          <Banner
            description={setupOutcome.reason}
            role="alert"
            title="Automatic repair couldn’t finish"
            variant="alert"
          />
        ) : null}
      </section>
    );
  }

  return (
    <section
      aria-labelledby="sendgrid-manual-setup"
      className="flex flex-col gap-4 rounded-xl bg-kumo-elevated px-4 py-4 ring ring-kumo-hairline"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2
          className="font-display text-display-xs font-semibold text-kumo-strong"
          id="sendgrid-manual-setup"
        >
          Manual webhook setup
        </h2>
        <Badge variant="outline">ECDSA key needed</Badge>
      </div>
      <p className={`max-w-[42rem] ${BODY}`}>
        In SendGrid Mail Settings → Event Webhook, set the HTTP Post URL below,
        enable Bounced, Dropped, and Spam Reports, turn on Signed Event Webhook
        Requests, then paste the ECDSA verification key here.
      </p>
      <NotificationsAddress address={address} />
      <form
        className="flex flex-col gap-3 pt-1"
        noValidate
        onSubmit={(event) => submitForm(event, form)}
      >
        <form.Field
          name="webhookPublicKey"
          validators={{
            onSubmit: ({ value }) => sendGridPublicKeyIssue(value),
          }}
        >
          {(field) => (
            <PasswordField
              autoComplete="new-password"
              className={SIGNING_KEY_FIELD}
              field={field}
              label="SendGrid ECDSA verification key"
              size="base"
            />
          )}
        </form.Field>
        {saveKey.isError ? (
          <Banner
            role="alert"
            title={webhookActionError(
              saveKey.error,
              "Saving the SendGrid webhook verification key",
              "SendGrid"
            )}
            variant="error"
          />
        ) : null}
        {configure.isError ? (
          <Banner
            role="alert"
            title={webhookActionError(
              configure.error,
              "Configuring SendGrid webhooks",
              "SendGrid"
            )}
            variant="error"
          />
        ) : null}
        {setupOutcome !== undefined &&
        !setupOutcome.webhookConfigured &&
        setupOutcome.reason !== null ? (
          <Banner
            description={setupOutcome.reason}
            role="alert"
            title="Automatic setup couldn’t finish"
            variant="alert"
          />
        ) : null}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <Button aria-busy={saveKey.isPending} type="submit" variant="primary">
            {saveKey.isPending ? "Saving…" : "Save verification key"}
          </Button>
          <Button
            aria-disabled={configure.isPending || undefined}
            onClick={handleAutoSetup}
            type="button"
            variant="secondary"
          >
            {configure.isPending
              ? "Setting up webhook…"
              : "Try automatic setup"}
          </Button>
          <ConsoleLink href={SENDGRID_EVENT_WEBHOOKS_URL}>
            Open SendGrid Event Webhooks
          </ConsoleLink>
        </div>
      </form>
    </section>
  );
};

const BOUNCES_HEADER_DESCRIPTION: Record<
  Exclude<ProviderConnection["provider"], "smtp">,
  string
> = {
  mailgun:
    "Mailquilt verifies Mailgun bounce and complaint webhooks with HMAC-SHA256 so addresses that bounce or complain stop getting Campaigns.",
  mailtrap:
    "Mailquilt verifies Mailtrap bounce and complaint webhooks with HMAC-SHA256 so addresses that bounce or complain stop getting Campaigns.",
  postmark:
    "Mailquilt verifies Postmark bounce and spam complaint webhooks with a secret header so addresses that bounce or complain stop getting Campaigns.",
  sendgrid:
    "Mailquilt verifies SendGrid Event Webhooks with ECDSA P-256 so addresses that bounce or complain stop getting Campaigns.",
  ses: "Have SES report them to Mailquilt through Amazon SNS, so addresses that bounce or complain stop getting Campaigns. It takes a few minutes in the AWS console.",
};

const bouncesHeaderDescription = (
  connection: ProviderConnection | undefined,
  canManage: boolean
) => {
  if (
    connection === undefined ||
    !canManage ||
    connection.provider === "smtp"
  ) {
    return "How bounce and complaint notifications reach Mailquilt.";
  }

  return BOUNCES_HEADER_DESCRIPTION[connection.provider];
};

const NotHere = ({
  description,
  title,
}: {
  description: string;
  title: string;
}) => (
  <TableRegion label="Connection">
    <EmptyState
      actions={
        <LinkButton href="/providers" variant="primary">
          Go to Providers
        </LinkButton>
      }
      description={description}
      title={title}
    />
  </TableRegion>
);

const bouncesCrumbs = (
  connection: ProviderConnection | undefined,
  canManage: boolean
) =>
  connection === undefined || !canManage
    ? [{ href: "/providers", label: "Providers" }]
    : [
        { href: "/providers", label: "Providers" },
        {
          href: `/providers/${connection.id}/edit`,
          label: connection.name,
        },
      ];

const BouncesBody = ({
  canManage,
  connection,
  connections,
  mailgunAddress,
  mailtrapAddress,
  organization,
  postmarkAddress,
  sendGridAddress,
  sesAddress,
}: {
  canManage: boolean;
  connection: ProviderConnection | undefined;
  connections: ReturnType<typeof useProviderConnections>;
  mailgunAddress: ReturnType<typeof useMailgunNotificationsUrl>;
  mailtrapAddress: ReturnType<typeof useMailtrapNotificationsUrl>;
  organization: Organization;
  postmarkAddress: ReturnType<typeof usePostmarkNotificationsUrl>;
  sendGridAddress: ReturnType<typeof useSendGridNotificationsUrl>;
  sesAddress: ReturnType<typeof useSesNotificationsUrl>;
}) => {
  if (connections.data === undefined) {
    return (
      <TableRegion label="Connection">
        <LoadFailed
          onRetry={() => connections.refetch()}
          retrying={connections.isFetching}
          title="The connection didn’t load"
        />
      </TableRegion>
    );
  }

  if (connection === undefined) {
    return (
      <NotHere
        description={`${organization.name} has no such connection. Someone may have deleted it.`}
        title="This connection isn’t here"
      />
    );
  }

  if (connection.provider === "smtp") {
    return (
      <NotHere
        description={`${connection.name} is an SMTP server. SMTP servers don’t report bounces to Mailquilt yet; this page sets up bounce and complaint notifications for Amazon SES, Mailgun, Mailtrap, Postmark, and SendGrid.`}
        title="This page is for Amazon SES, Mailgun, Mailtrap, Postmark, and SendGrid connections"
      />
    );
  }

  if (!canManage) {
    return (
      <NotHere
        description="Only an organization owner or admin can view the notifications address and manage bounce and complaint notifications."
        title="Admin access required"
      />
    );
  }

  const providerBounces = () => {
    if (connection.provider === "ses") {
      return <Steps address={sesAddress} connection={connection} />;
    }

    if (connection.provider === "mailgun") {
      return (
        <MailgunBounces
          address={mailgunAddress}
          connection={connection}
          organization={organization}
        />
      );
    }

    if (connection.provider === "postmark") {
      return (
        <PostmarkBounces
          address={postmarkAddress}
          connection={connection}
          organization={organization}
        />
      );
    }

    if (connection.provider === "sendgrid") {
      return (
        <SendGridBounces
          address={sendGridAddress}
          connection={connection}
          organization={organization}
        />
      );
    }

    return (
      <MailtrapBounces
        address={mailtrapAddress}
        connection={connection}
        organization={organization}
      />
    );
  };

  return (
    <>
      {providerBounces()}
      <section
        aria-labelledby="bounces-after"
        className="mt-10 border-t border-kumo-hairline pt-6"
      >
        <h2
          className="font-display text-display-xs font-semibold text-kumo-strong"
          id="bounces-after"
        >
          What Mailquilt does with them
        </h2>
        <p className={`mt-2 max-w-[42rem] ${BODY}`}>
          A hard bounce or a spam complaint Suppresses the address at once, and
          so does a third soft bounce within 7 days. Each shows on Suppressions
          with its reason.
        </p>
        <LinkButton className="mt-4" href="/suppressions" variant="secondary">
          Go to Suppressions
        </LinkButton>
      </section>
    </>
  );
};

const neededNotificationsUrls = (
  connection: ProviderConnection | undefined,
  canManage: boolean
) => {
  if (connection === undefined || !canManage) {
    return {
      mailgun: false,
      mailtrap: false,
      postmark: false,
      sendgrid: false,
      ses: false,
    };
  }

  return {
    mailgun:
      connection.provider === "mailgun" &&
      !connection.mailgun.webhookConfigured,
    mailtrap:
      connection.provider === "mailtrap" &&
      !connection.mailtrap.webhookConfigured,
    postmark:
      connection.provider === "postmark" &&
      !connection.postmark.webhookConfigured,
    sendgrid:
      connection.provider === "sendgrid" &&
      !connection.sendgrid.webhookConfigured,
    ses: connection.provider === "ses",
  };
};

const isAnyNotificationsUrlLoading = (
  queries: readonly (readonly [
    boolean,
    Parameters<typeof loadingFirstTime>[0],
  ])[]
) => queries.some(([needed, query]) => needed && loadingFirstTime(query));

/**
 * How to have an SES, Mailgun, Mailtrap, Postmark, or SendGrid connection's
 * bounces and complaints reach Mailquilt. Waits for the connection and any
 * needed notifications address, and draws once.
 */
export const BouncesPage = ({
  organization,
  providerConnectionId,
}: {
  organization: Organization;
  providerConnectionId: ProviderConnectionId;
}) => {
  const connections = useProviderConnections(organization.id);

  const connection = connections.data?.find(
    (candidate) => candidate.id === providerConnectionId
  );

  const canManage = hasOrgRole(organization.role, "admin");
  const needed = neededNotificationsUrls(connection, canManage);

  const sesAddress = useSesNotificationsUrl(
    organization.id,
    providerConnectionId,
    { enabled: needed.ses }
  );

  const mailgunAddress = useMailgunNotificationsUrl(
    organization.id,
    providerConnectionId,
    { enabled: needed.mailgun }
  );

  const mailtrapAddress = useMailtrapNotificationsUrl(
    organization.id,
    providerConnectionId,
    { enabled: needed.mailtrap }
  );

  const postmarkAddress = usePostmarkNotificationsUrl(
    organization.id,
    providerConnectionId,
    { enabled: needed.postmark }
  );

  const sendGridAddress = useSendGridNotificationsUrl(
    organization.id,
    providerConnectionId,
    { enabled: needed.sendgrid }
  );

  const addressLoading = isAnyNotificationsUrlLoading([
    [needed.ses, sesAddress],
    [needed.mailgun, mailgunAddress],
    [needed.mailtrap, mailtrapAddress],
    [needed.postmark, postmarkAddress],
    [needed.sendgrid, sendGridAddress],
  ]);

  if (loadingFirstTime(connections) || addressLoading) {
    return <PageAreaLoading label="Loading the connection" />;
  }

  const crumbs = bouncesCrumbs(connection, canManage);

  const description =
    connections.data === undefined
      ? "How bounce and complaint notifications reach Mailquilt."
      : bouncesHeaderDescription(connection, canManage);

  return (
    <PageFrame>
      <div className="mq-capped">
        <PageHeader
          crumbs={crumbs}
          description={description}
          title="Bounces and complaints"
        />
        <BouncesBody
          canManage={canManage}
          connection={connection}
          connections={connections}
          mailgunAddress={mailgunAddress}
          mailtrapAddress={mailtrapAddress}
          organization={organization}
          postmarkAddress={postmarkAddress}
          sendGridAddress={sendGridAddress}
          sesAddress={sesAddress}
        />
      </div>
    </PageFrame>
  );
};
