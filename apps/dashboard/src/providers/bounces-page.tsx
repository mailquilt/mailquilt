import { Banner, Button, Collapsible, LinkButton } from "@cloudflare/kumo";
import {
  InsufficientRole,
  MAX_CREDENTIAL_LENGTH,
  normalizeSendGridWebhookPublicKey,
  ProviderConnectionNotFound,
  SendFailed,
  SendGridWebhookPublicKey,
  SignInRequired,
  hasRole,
} from "@repo/domain";
import type {
  LettermintConnection,
  MailgunConnection,
  MailgunWebhookSetupResult,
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
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";

import {
  isApiErrorTag,
  matchApiError,
  rateLimitedMessage,
  recentSignInMessage,
} from "../api-errors.ts";
import { loadingFirstTime } from "../api.ts";
import { formatDay } from "../audience/format.ts";
import { PasswordField } from "../auth/password-field.tsx";
import {
  RecentSignInDisclosure,
  RecentSignInErrorBanner,
} from "../auth/recent-sign-in-notice.tsx";
import {
  QuiltStatusBlock,
  SquareChip,
  StepBlock,
  StepSeam,
} from "../brand/quilt-block.tsx";
import { submitForm } from "../forms/submit-form.ts";
import {
  ArrowSquareOutIcon,
  CheckIcon,
  CopySimpleIcon,
  EyeIcon,
  EyeSlashIcon,
  WarningCircleIcon,
} from "../icons/icons.tsx";
import { ActionDialog, useDialog } from "../layout/action-dialog.tsx";
import { BusyButton } from "../layout/busy-button.tsx";
import { EmptyState, LoadFailed } from "../layout/empty-state.tsx";
import { PageFrame } from "../layout/page-frame.tsx";
import { PageHeader } from "../layout/page-header.tsx";
import { PageAreaLoading } from "../layout/page-states.tsx";
import { TableRegion } from "../layout/table-region.tsx";
import { useConfirmationToast } from "../layout/toast.tsx";
import { DoneLine } from "./provider-assistants.tsx";
import {
  useConfigureMailgunWebhooks,
  useConfigurePostmarkWebhooks,
  useConfigureSendGridWebhooks,
  useLettermintNotificationsUrl,
  useMailgunNotificationsUrl,
  usePostmarkNotificationsUrl,
  useProviderConnections,
  useRemoveLettermintWebhookSecret,
  useSaveLettermintWebhookSecret,
  useSaveMailgunSigningKey,
  useSavePostmarkWebhookSecret,
  useSaveSendGridPublicKey,
  useSendGridNotificationsUrl,
  useSesNotificationsUrl,
  useSmtpNotificationsUrl,
} from "./providers-api.ts";
import {
  SesBouncePreflightCard,
  SesHealthAlertBanner,
  SesProductionReadinessCard,
  useSesBouncePreflightTimedOut,
} from "./ses-readiness.tsx";
import { SES_REGIONS } from "./ses-regions.ts";
import {
  GenerateSecretAction,
  SmtpBouncesSection,
} from "./smtp-bounces-section.tsx";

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
    className="inline-flex min-h-6 w-fit items-center gap-1.5 rounded-sm text-sm font-medium text-kumo-strong underline decoration-kumo-line underline-offset-4 hover:decoration-current focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-kumo-focus"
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
        <BusyButton
          busy={retrying}
          busyLabel="Trying again…"
          onClick={onRetry}
          size="sm"
          type="button"
          variant="secondary"
        >
          Try again
        </BusyButton>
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

const WebhookActionErrorBanner = ({
  action,
  error,
  providerLabel,
}: {
  readonly action: string;
  readonly error: Error;
  readonly providerLabel: string;
}) => {
  const message = webhookActionError(error, action, providerLabel);

  return isApiErrorTag(error, "RecentSignInRequired") ? (
    <RecentSignInErrorBanner message={message} />
  ) : (
    <Banner role="alert" title={message} variant="error" />
  );
};

const COPY_ADDRESS_RESET_MS = 1500;

const MaskedCopyAddress = ({ text }: { readonly text: string }) => {
  const toasts = useConfirmationToast();
  const [revealed, setRevealed] = useState(false);
  const [copied, setCopied] = useState(false);
  const resetTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (resetTimer.current !== null) {
        clearTimeout(resetTimer.current);
      }
    },
    []
  );

  const handleCopy = async () => {
    // WARNING: a page served over plain http, as a self-hosted install reached by its LAN address can be, has no clipboard, so a copy can fail.
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);

      if (resetTimer.current !== null) {
        clearTimeout(resetTimer.current);
      }

      resetTimer.current = setTimeout(() => {
        resetTimer.current = null;
        setCopied(false);
      }, COPY_ADDRESS_RESET_MS);
      toasts.add({ title: "Copied the notifications address" });
    } catch {
      if (resetTimer.current !== null) {
        clearTimeout(resetTimer.current);
        resetTimer.current = null;
      }

      setCopied(false);
      toasts.add({
        description: "Show the address, select it, and copy it from there.",
        title: "Couldn’t copy the notifications address",
      });
    }
  };

  return (
    <div className="flex min-h-9 w-full min-w-0 items-stretch overflow-hidden rounded-lg bg-kumo-base ring ring-(--mq-control-border) max-sm:min-h-11 pointer-coarse:min-h-11">
      <span className="mq-inline-mono flex min-w-0 flex-1 items-center px-3 py-1.5 break-all text-kumo-strong">
        {revealed ? text : "••••••••"}
      </span>
      <button
        aria-label="Show the address"
        aria-pressed={revealed}
        className="flex shrink-0 cursor-pointer items-center justify-center border-l border-kumo-line px-3 text-kumo-strong hover:bg-kumo-tint focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-kumo-focus max-sm:min-w-11 pointer-coarse:min-w-11"
        onClick={() => setRevealed((shown) => !shown)}
        type="button"
      >
        {revealed ? (
          <EyeSlashIcon aria-hidden="true" className="size-4" />
        ) : (
          <EyeIcon aria-hidden="true" className="size-4" />
        )}
      </button>
      <button
        aria-label="Copy the address"
        className="flex shrink-0 cursor-pointer items-center justify-center border-l border-kumo-line px-3 text-kumo-strong hover:bg-kumo-tint focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-kumo-focus max-sm:min-w-11 pointer-coarse:min-w-11"
        data-copied={copied ? "" : undefined}
        onClick={handleCopy}
        type="button"
      >
        {copied ? (
          <CheckIcon
            aria-hidden="true"
            className="mq-copy-mark size-4"
            key="copied"
          />
        ) : (
          <CopySimpleIcon aria-hidden="true" className="size-4" key="copy" />
        )}
      </button>
      <span aria-live="polite" className="sr-only">
        {copied ? "Copied" : ""}
      </span>
    </div>
  );
};

const NotificationsAddress = ({
  address,
}: {
  address:
    | ReturnType<typeof useSesNotificationsUrl>
    | ReturnType<typeof useMailgunNotificationsUrl>
    | ReturnType<typeof usePostmarkNotificationsUrl>
    | ReturnType<typeof useSendGridNotificationsUrl>
    | ReturnType<typeof useLettermintNotificationsUrl>
    | ReturnType<typeof useSmtpNotificationsUrl>;
}) => {
  const slot = useRef<HTMLDivElement>(null);

  if (loadingFirstTime(address)) {
    return (
      <output className="block text-sm text-kumo-subtle">
        Loading notifications address…
      </output>
    );
  }

  return (
    <div
      className="flex min-w-0 flex-col gap-2 rounded-sm outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-kumo-focus"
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
          <MaskedCopyAddress text={address.data.url} />
          <p className="text-sm text-pretty text-kumo-subtle">
            Anyone who has this address can post to it, so keep it like a
            password.
          </p>
        </>
      )}
    </div>
  );
};

const ManualWebhookKeyDrawer = ({
  address,
  children,
  description,
  onOpenChange,
  summary,
}: {
  readonly address: Parameters<typeof NotificationsAddress>[0]["address"];
  readonly children: React.ReactNode;
  readonly description: React.ReactNode;
  readonly onOpenChange: (open: boolean) => void;
  readonly summary: string;
}) => (
  <Collapsible
    className="rounded-xl bg-kumo-base px-4 py-3 ring ring-kumo-hairline"
    onOpenChange={(open) => {
      onOpenChange(open);
    }}
  >
    <Collapsible.DefaultTrigger className="min-h-6 w-full justify-between rounded-sm text-sm font-medium text-kumo-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-kumo-focus">
      {summary}
    </Collapsible.DefaultTrigger>
    <Collapsible.DefaultPanel>
      <div className="flex flex-col gap-4 pt-2">
        <p className={`max-w-[42rem] ${BODY}`}>{description}</p>
        <NotificationsAddress address={address} />
        {children}
      </div>
    </Collapsible.DefaultPanel>
  </Collapsible>
);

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
    className={`relative grid grid-cols-[2.5rem_minmax(0,1fr)] gap-x-5 max-sm:grid-cols-1 max-sm:gap-y-3 ${last ? "" : "pb-9 max-sm:pb-8"}`}
  >
    {last ? null : (
      <span className="contents max-sm:hidden">
        <StepSeam />
      </span>
    )}
    <span className="contents max-sm:hidden">
      <StepBlock number={number} state="later" />
    </span>
    <div className="flex max-w-[42rem] min-w-0 flex-col gap-3 pt-1.5 max-sm:pt-0">
      <div className="flex items-start gap-3">
        <span className="hidden shrink-0 max-sm:inline-flex">
          <StepBlock number={number} state="later" />
        </span>
        <h2 className="font-display text-display-xs font-semibold text-kumo-strong">
          <span className="sr-only">Step {number}: </span>
          {title}
        </h2>
      </div>
      {children}
    </div>
  </li>
);

const SES_SNS_POLL_MS = 15_000;

const SES_PREFLIGHT_POLL_MS = 3000;

const Steps = ({
  address,
  connection,
  onRefresh,
  organization,
  preflightTimedOut,
  refreshing,
}: {
  address: ReturnType<typeof useSesNotificationsUrl>;
  connection: SesConnection;
  onRefresh: () => void;
  organization: Organization;
  preflightTimedOut: boolean;
  refreshing: boolean;
}) => {
  const { configurationSetName, region, snsConfirmedAt } = connection.ses;

  const hasConfigurationSet =
    configurationSetName !== undefined &&
    configurationSetName !== null &&
    configurationSetName !== "";

  const manualSteps = (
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
          . Then let SES publish to it: edit the topic, and under Access policy
          allow the service{" "}
          <span className="font-medium text-kumo-default">
            ses.amazonaws.com
          </span>{" "}
          to <span className="font-medium text-kumo-default">sns:Publish</span>,
          as AWS’s example policy shows. Without it, SES can’t send anything to
          the topic.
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
          address as its endpoint, and leave raw message delivery off. Mailquilt
          confirms it by itself. It can’t see your AWS account, though, so check
          that SNS shows the subscription as Confirmed.
        </p>
        <NotificationsAddress address={address} />
      </Step>
      <Step number={3} title="Send SES’s bounces and complaints to it">
        <p className={BODY}>
          In SES, open each verified identity you send from, such as{" "}
          {connection.from.email.split("@")[1] ?? connection.from.email}. Under
          Notifications, set Bounce feedback and Complaint feedback to the
          topic.
        </p>
        <ConsoleLink
          href={consoleUrl(region, "ses/home?region={region}#/identities")}
        >
          Open SES identities in {region}
        </ConsoleLink>
      </Step>
      <Step
        last
        number={4}
        title="Optional: forward SES tenant status from EventBridge"
      >
        <p className={BODY}>
          If you use SES tenants, create an Amazon EventBridge rule in{" "}
          {regionName(region)} matching source{" "}
          <span className="mq-inline-mono text-kumo-strong">aws.ses</span> and
          detail types{" "}
          <span className="mq-inline-mono text-kumo-strong">
            Sending Status Disabled
          </span>{" "}
          and{" "}
          <span className="mq-inline-mono text-kumo-strong">
            Sending Status Enabled
          </span>
          , targeting the same SNS topic above.
          {connection.ses.tenantName === null ? (
            " Set an SES Tenant name on this connection so Mailquilt updates tenant health, alerts owners, and pauses active campaigns automatically if AWS disables sending."
          ) : (
            <>
              {" "}
              Mailquilt filters incoming tenant status events strictly to{" "}
              <span className="mq-inline-mono text-kumo-strong">
                {connection.ses.tenantName}
              </span>
              , ignoring other tenants on the same AWS account.
            </>
          )}
        </p>
        <ConsoleLink
          href={consoleUrl(region, "events/home?region={region}#/rules")}
        >
          Open EventBridge rules in {region}
        </ConsoleLink>
      </Step>
    </ol>
  );

  const preflightAndReadiness = (
    <div className="flex flex-col gap-6">
      <SesBouncePreflightCard
        connection={connection}
        onRefresh={onRefresh}
        organization={organization}
        refreshing={refreshing}
        timedOut={preflightTimedOut}
      />
      <SesProductionReadinessCard
        connection={connection}
        organization={organization}
        preflightTimedOut={preflightTimedOut}
      />
    </div>
  );

  if (snsConfirmedAt !== null) {
    return (
      <div className="flex flex-col gap-6">
        <SesHealthAlertBanner connections={[connection]} />
        <section
          aria-labelledby="bounces-sns-confirmed"
          className="flex flex-col gap-2 rounded-xl bg-kumo-elevated px-4 py-3.5 ring ring-kumo-hairline"
        >
          <h2 className="sr-only" id="bounces-sns-confirmed">
            SNS subscription confirmed
          </h2>
          <p className="flex items-start gap-2.5 text-sm font-medium text-kumo-strong">
            <span className="flex h-lh shrink-0 items-center">
              <QuiltStatusBlock tone="ok" />
            </span>
            <span className="min-w-0">
              SNS bounce and complaint routing confirmed on{" "}
              {formatDay(snsConfirmedAt)}
            </span>
          </p>
          <p className="max-w-[42rem] text-sm text-pretty text-(--mq-body)">
            {hasConfigurationSet ? (
              <>
                Mailquilt confirmed this connection’s SNS subscription and
                attaches configuration set{" "}
                <span className="mq-inline-mono text-kumo-strong">
                  {configurationSetName}
                </span>{" "}
                to emails sent through this connection.
              </>
            ) : (
              "Mailquilt confirmed this connection’s SNS subscription. Bounces and complaints sent to your topic suppress matching addresses automatically."
            )}
          </p>
        </section>
        {preflightAndReadiness}
        <Collapsible className="rounded-xl bg-kumo-base px-4 py-3 ring ring-kumo-hairline">
          <Collapsible.DefaultTrigger className="min-h-6 w-full justify-between rounded-sm text-sm font-medium text-kumo-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-kumo-focus">
            Manual setup steps
          </Collapsible.DefaultTrigger>
          <Collapsible.DefaultPanel>
            <div className="pt-3">{manualSteps}</div>
          </Collapsible.DefaultPanel>
        </Collapsible>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-8">
      <SesHealthAlertBanner connections={[connection]} />
      <section
        aria-labelledby="bounces-sns-pending"
        className="flex flex-col gap-3 rounded-xl bg-kumo-elevated px-4 py-3.5 ring ring-kumo-hairline"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2
            className="font-display text-display-xs font-semibold text-kumo-strong"
            id="bounces-sns-pending"
          >
            Waiting for SNS confirmation
          </h2>
          <BusyButton
            busy={refreshing}
            busyLabel="Checking…"
            onClick={onRefresh}
            size="sm"
            type="button"
            variant="secondary"
          >
            Check status
          </BusyButton>
        </div>
        <p className="max-w-[42rem] text-sm text-pretty text-(--mq-body)">
          {hasConfigurationSet ? (
            <>
              Mailquilt attaches configuration set{" "}
              <span className="mq-inline-mono text-kumo-strong">
                {configurationSetName}
              </span>{" "}
              to emails sent through this connection, but hasn’t recorded an SNS
              subscription confirmation yet. Bounces and complaints won’t
              suppress addresses until SNS confirms the subscription below (or
              if your SNS topic was confirmed on an earlier version of
              Mailquilt).
            </>
          ) : (
            "Mailquilt hasn’t recorded an SNS subscription confirmation for this connection yet. Follow the three steps below so bounces and complaints suppress matching addresses automatically."
          )}
        </p>
      </section>
      {manualSteps}
      {preflightAndReadiness}
    </div>
  );
};

const WEBHOOK_FOCUS_CONTAINER =
  "rounded-sm outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-kumo-focus";

const useWebhookFocusRef = (webhookConfigured: boolean) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const previousRef = useRef(webhookConfigured);

  useEffect(() => {
    if (previousRef.current !== webhookConfigured) {
      previousRef.current = webhookConfigured;
      containerRef.current?.focus();
    }
  }, [webhookConfigured]);

  return containerRef;
};

const MailgunBounces = ({
  address,
  connection,
  onManualOpenChange,
  organization,
}: {
  address: ReturnType<typeof useMailgunNotificationsUrl>;
  connection: MailgunConnection;
  onManualOpenChange: (open: boolean) => void;
  organization: Organization;
}) => {
  const configure = useConfigureMailgunWebhooks(organization.id, connection.id);
  const saveKey = useSaveMailgunSigningKey(organization.id, connection.id);
  const confirmations = useConfirmationToast();
  const containerRef = useWebhookFocusRef(connection.mailgun.webhookConfigured);
  const anyPending = saveKey.isPending || configure.isPending;

  const [setupOutcome, setSetupOutcome] =
    useState<typeof MailgunWebhookSetupResult.Type>();

  const form = useForm({
    defaultValues: { httpSigningKey: "" },
    onSubmit: ({ formApi, value }) => {
      if (anyPending) {
        return;
      }

      setSetupOutcome(undefined);
      configure.reset();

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
    if (anyPending) {
      return;
    }

    setSetupOutcome(undefined);
    saveKey.reset();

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

  const renderKeyForm = (mode: "initial" | "rotate") => (
    <form
      className="flex flex-col gap-3 pt-1"
      noValidate
      onSubmit={(event) => submitForm(event, form)}
    >
      <form.Field
        listeners={{
          onChange: () => {
            if (saveKey.isError) {
              saveKey.reset();
            }
          },
        }}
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
      <RecentSignInDisclosure action="Saving webhook settings" />
      {saveKey.isError ? (
        <WebhookActionErrorBanner
          action="Saving the Mailgun webhook signing key"
          error={saveKey.error}
          providerLabel="Mailgun"
        />
      ) : null}
      {mode === "initial" && configure.isError ? (
        <WebhookActionErrorBanner
          action="Configuring Mailgun webhooks"
          error={configure.error}
          providerLabel="Mailgun"
        />
      ) : null}
      {mode === "initial" &&
      setupOutcome !== undefined &&
      !setupOutcome.webhookConfigured &&
      setupOutcome.reason !== null ? (
        <Banner
          description={setupOutcome.reason}
          role="alert"
          title="Automatic setup couldn’t finish"
          variant="alert"
        />
      ) : null}
      <div className="mq-form-end">
        {mode === "initial" ? (
          <>
            <p className="mr-auto">
              <ConsoleLink href={consoleHref}>
                Open Mailgun webhooks
              </ConsoleLink>
            </p>
            <BusyButton
              aria-disabled={(anyPending && !configure.isPending) || undefined}
              busy={configure.isPending}
              busyLabel="Setting up webhooks…"
              onClick={handleAutoSetup}
              type="button"
              variant="secondary"
            >
              Try automatic setup
            </BusyButton>
          </>
        ) : null}
        <BusyButton
          aria-disabled={(anyPending && !saveKey.isPending) || undefined}
          busy={saveKey.isPending}
          busyLabel="Saving…"
          type="submit"
          variant="primary"
        >
          {mode === "rotate" ? "Update signing key" : "Save signing key"}
        </BusyButton>
      </div>
    </form>
  );

  if (connection.mailgun.webhookConfigured) {
    return (
      <div
        className={`flex flex-col gap-6 ${WEBHOOK_FOCUS_CONTAINER}`}
        ref={containerRef}
        tabIndex={-1}
      >
        <section
          aria-labelledby="mailgun-webhook-status"
          className="flex flex-col gap-3 rounded-xl bg-kumo-elevated px-4 py-3.5 ring ring-kumo-hairline"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="sr-only" id="mailgun-webhook-status">
              Mailgun webhook status
            </h2>
            <DoneLine>
              Webhook configured on {connection.mailgun.domain} (
              {connection.mailgun.region.toUpperCase()})
            </DoneLine>
            <SquareChip>HMAC-SHA256 verified</SquareChip>
          </div>
          <p className={`max-w-[42rem] ${BODY}`}>
            Mailgun sends permanent failure, temporary failure, and spam
            complaint events to this connection’s signed webhook URL. Mailquilt
            checks every payload’s HMAC-SHA256 signature and timestamp before
            recording it.
          </p>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 pt-1">
            <BusyButton
              aria-disabled={(anyPending && !configure.isPending) || undefined}
              busy={configure.isPending}
              busyLabel="Checking webhooks…"
              onClick={handleAutoSetup}
              size="sm"
              type="button"
              variant="secondary"
            >
              Re-check or repair webhooks
            </BusyButton>
            <ConsoleLink href={consoleHref}>Open Mailgun webhooks</ConsoleLink>
          </div>
          <RecentSignInDisclosure action="Repairing Mailgun webhooks" />
          {configure.isError ? (
            <WebhookActionErrorBanner
              action="Configuring Mailgun webhooks"
              error={configure.error}
              providerLabel="Mailgun"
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
        <ManualWebhookKeyDrawer
          address={address}
          description="Rotated your Mailgun HTTP webhook signing key, or using a send-only API key? Paste the replacement key below to update verification without waiting for automatic repair."
          onOpenChange={onManualOpenChange}
          summary="Update signing key manually"
        >
          {renderKeyForm("rotate")}
        </ManualWebhookKeyDrawer>
      </div>
    );
  }

  return (
    <div className={WEBHOOK_FOCUS_CONTAINER} ref={containerRef} tabIndex={-1}>
      <section
        aria-labelledby="mailgun-manual-setup"
        className="flex flex-col gap-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2
            className="font-display text-display-xs font-semibold text-kumo-strong"
            id="mailgun-manual-setup"
          >
            Manual webhook setup
          </h2>
          <SquareChip>Send-only key</SquareChip>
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
        {renderKeyForm("initial")}
      </section>
    </div>
  );
};

const PostmarkBounces = ({
  address,
  connection,
  onManualOpenChange,
  organization,
}: {
  address: ReturnType<typeof usePostmarkNotificationsUrl>;
  connection: PostmarkConnection;
  onManualOpenChange: (open: boolean) => void;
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

  const containerRef = useWebhookFocusRef(
    connection.postmark.webhookConfigured
  );

  const anyPending = saveSecret.isPending || configure.isPending;

  const [setupOutcome, setSetupOutcome] =
    useState<typeof PostmarkWebhookSetupResult.Type>();

  const form = useForm({
    defaultValues: { webhookSecret: "" },
    onSubmit: ({ formApi, value }) => {
      if (anyPending) {
        return;
      }

      setSetupOutcome(undefined);
      configure.reset();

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
    if (anyPending) {
      return;
    }

    setSetupOutcome(undefined);
    saveSecret.reset();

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

  const renderSecretForm = (mode: "initial" | "rotate") => (
    <form
      className="flex flex-col gap-3 pt-1"
      noValidate
      onSubmit={(event) => submitForm(event, form)}
    >
      <form.Field
        listeners={{
          onChange: () => {
            if (saveSecret.isError) {
              saveSecret.reset();
            }
          },
        }}
        name="webhookSecret"
        validators={{
          onSubmit: ({ value }) =>
            signingSecretIssue(value, "Postmark webhook secret"),
        }}
      >
        {(field) => (
          <div className="flex flex-col gap-2">
            <PasswordField
              autoComplete="new-password"
              className={SIGNING_KEY_FIELD}
              field={field}
              label="Postmark webhook secret"
              size="base"
            />
            <GenerateSecretAction
              onGenerate={(secret) => field.handleChange(secret)}
              value={String(field.state.value ?? "")}
            />
          </div>
        )}
      </form.Field>
      <RecentSignInDisclosure action="Saving webhook settings" />
      {saveSecret.isError ? (
        <WebhookActionErrorBanner
          action="Saving the Postmark webhook secret"
          error={saveSecret.error}
          providerLabel="Postmark"
        />
      ) : null}
      {mode === "initial" && configure.isError ? (
        <WebhookActionErrorBanner
          action="Configuring Postmark webhooks"
          error={configure.error}
          providerLabel="Postmark"
        />
      ) : null}
      {mode === "initial" &&
      setupOutcome !== undefined &&
      !setupOutcome.webhookConfigured &&
      setupOutcome.reason !== null ? (
        <Banner
          description={setupOutcome.reason}
          role="alert"
          title="Automatic setup couldn’t finish"
          variant="alert"
        />
      ) : null}
      <div className="mq-form-end">
        {mode === "initial" ? (
          <>
            <p className="mr-auto">
              <ConsoleLink href={POSTMARK_SERVERS_URL}>
                Open Postmark Servers
              </ConsoleLink>
            </p>
            <BusyButton
              aria-disabled={(anyPending && !configure.isPending) || undefined}
              busy={configure.isPending}
              busyLabel="Setting up webhook…"
              onClick={handleAutoSetup}
              type="button"
              variant="secondary"
            >
              Try automatic setup
            </BusyButton>
          </>
        ) : null}
        <BusyButton
          aria-disabled={(anyPending && !saveSecret.isPending) || undefined}
          busy={saveSecret.isPending}
          busyLabel="Saving…"
          type="submit"
          variant="primary"
        >
          {mode === "rotate" ? "Update webhook secret" : "Save webhook secret"}
        </BusyButton>
      </div>
    </form>
  );

  if (connection.postmark.webhookConfigured) {
    return (
      <div
        className={`flex flex-col gap-6 ${WEBHOOK_FOCUS_CONTAINER}`}
        ref={containerRef}
        tabIndex={-1}
      >
        <section
          aria-labelledby="postmark-webhook-status"
          className="flex flex-col gap-3 rounded-xl bg-kumo-elevated px-4 py-3.5 ring ring-kumo-hairline"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="sr-only" id="postmark-webhook-status">
              Postmark webhook status
            </h2>
            <DoneLine>
              Webhook configured on {connection.postmark.messageStream} (
              {connection.postmark.streamType})
            </DoneLine>
            <SquareChip>Secret header verified</SquareChip>
          </div>
          <p className={`max-w-[42rem] ${BODY}`}>
            Postmark sends Bounce, SpamComplaint, and SubscriptionChange events
            to this connection’s signed webhook URL. Mailquilt checks the{" "}
            <span className="mq-inline-mono text-kumo-strong">
              X-Mailquilt-Webhook-Secret
            </span>{" "}
            header in constant time before recording any event.
          </p>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 pt-1">
            <BusyButton
              aria-disabled={(anyPending && !configure.isPending) || undefined}
              busy={configure.isPending}
              busyLabel="Checking webhook…"
              onClick={handleAutoSetup}
              size="sm"
              type="button"
              variant="secondary"
            >
              Re-check or repair webhook
            </BusyButton>
            <ConsoleLink href={POSTMARK_SERVERS_URL}>
              Open Postmark Servers
            </ConsoleLink>
          </div>
          <RecentSignInDisclosure action="Repairing Postmark webhooks" />
          {configure.isError ? (
            <WebhookActionErrorBanner
              action="Configuring Postmark webhooks"
              error={configure.error}
              providerLabel="Postmark"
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
        <ManualWebhookKeyDrawer
          address={address}
          description={
            <>
              Rotated your{" "}
              <span className="mq-inline-mono text-kumo-strong">
                X-Mailquilt-Webhook-Secret
              </span>{" "}
              header in Postmark? Save the matching secret below to update
              verification right away.
            </>
          }
          onOpenChange={onManualOpenChange}
          summary="Update webhook secret manually"
        >
          {renderSecretForm("rotate")}
        </ManualWebhookKeyDrawer>
      </div>
    );
  }

  return (
    <div className={WEBHOOK_FOCUS_CONTAINER} ref={containerRef} tabIndex={-1}>
      <section
        aria-labelledby="postmark-manual-setup"
        className="flex flex-col gap-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2
            className="font-display text-display-xs font-semibold text-kumo-strong"
            id="postmark-manual-setup"
          >
            Manual webhook setup
          </h2>
          <SquareChip>Not configured</SquareChip>
        </div>
        <p className={`max-w-[42rem] ${BODY}`}>
          In Postmark, open stream{" "}
          <span className="font-medium text-kumo-strong">
            {connection.postmark.messageStream}
          </span>
          , add a webhook for Bounce, Spam complaint, and Subscription change
          events using this URL and a custom HTTP header named{" "}
          <span className="mq-inline-mono text-kumo-strong">
            X-Mailquilt-Webhook-Secret
          </span>
          , then paste the same secret below.
        </p>
        <NotificationsAddress address={address} />
        {renderSecretForm("initial")}
      </section>
    </div>
  );
};

const SendGridBounces = ({
  address,
  connection,
  onManualOpenChange,
  organization,
}: {
  address: ReturnType<typeof useSendGridNotificationsUrl>;
  connection: SendGridConnection;
  onManualOpenChange: (open: boolean) => void;
  organization: Organization;
}) => {
  const configure = useConfigureSendGridWebhooks(
    organization.id,
    connection.id
  );

  const saveKey = useSaveSendGridPublicKey(organization.id, connection.id);
  const confirmations = useConfirmationToast();

  const containerRef = useWebhookFocusRef(
    connection.sendgrid.webhookConfigured
  );

  const anyPending = saveKey.isPending || configure.isPending;

  const [setupOutcome, setSetupOutcome] =
    useState<typeof SendGridWebhookSetupResult.Type>();

  const form = useForm({
    defaultValues: { webhookPublicKey: "" },
    onSubmit: ({ formApi, value }) => {
      if (anyPending) {
        return;
      }

      setSetupOutcome(undefined);
      configure.reset();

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
    if (anyPending) {
      return;
    }

    setSetupOutcome(undefined);
    saveKey.reset();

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

  const renderKeyForm = (mode: "initial" | "rotate") => (
    <form
      className="flex flex-col gap-3 pt-1"
      noValidate
      onSubmit={(event) => submitForm(event, form)}
    >
      <form.Field
        listeners={{
          onChange: () => {
            if (saveKey.isError) {
              saveKey.reset();
            }
          },
        }}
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
      <RecentSignInDisclosure action="Saving webhook settings" />
      {saveKey.isError ? (
        <WebhookActionErrorBanner
          action="Saving the SendGrid webhook verification key"
          error={saveKey.error}
          providerLabel="SendGrid"
        />
      ) : null}
      {mode === "initial" && configure.isError ? (
        <WebhookActionErrorBanner
          action="Configuring SendGrid webhooks"
          error={configure.error}
          providerLabel="SendGrid"
        />
      ) : null}
      {mode === "initial" &&
      setupOutcome !== undefined &&
      !setupOutcome.webhookConfigured &&
      setupOutcome.reason !== null ? (
        <Banner
          description={setupOutcome.reason}
          role="alert"
          title="Automatic setup couldn’t finish"
          variant="alert"
        />
      ) : null}
      <div className="mq-form-end">
        {mode === "initial" ? (
          <>
            <p className="mr-auto">
              <ConsoleLink href={SENDGRID_EVENT_WEBHOOKS_URL}>
                Open SendGrid Event Webhooks
              </ConsoleLink>
            </p>
            <BusyButton
              aria-disabled={(anyPending && !configure.isPending) || undefined}
              busy={configure.isPending}
              busyLabel="Setting up webhook…"
              onClick={handleAutoSetup}
              type="button"
              variant="secondary"
            >
              Try automatic setup
            </BusyButton>
          </>
        ) : null}
        <BusyButton
          aria-disabled={(anyPending && !saveKey.isPending) || undefined}
          busy={saveKey.isPending}
          busyLabel="Saving…"
          type="submit"
          variant="primary"
        >
          {mode === "rotate"
            ? "Update verification key"
            : "Save verification key"}
        </BusyButton>
      </div>
    </form>
  );

  if (connection.sendgrid.webhookConfigured) {
    return (
      <div
        className={`flex flex-col gap-6 ${WEBHOOK_FOCUS_CONTAINER}`}
        ref={containerRef}
        tabIndex={-1}
      >
        <section
          aria-labelledby="sendgrid-webhook-status"
          className="flex flex-col gap-3 rounded-xl bg-kumo-elevated px-4 py-3.5 ring ring-kumo-hairline"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="sr-only" id="sendgrid-webhook-status">
              SendGrid Event Webhook status
            </h2>
            <DoneLine>Signed Event Webhook configured</DoneLine>
            <SquareChip>ECDSA verified</SquareChip>
          </div>
          <p className={`max-w-[42rem] ${BODY}`}>
            SendGrid sends bounce, dropped, and spam report events to this
            connection’s signed webhook URL. Mailquilt checks every payload’s
            ECDSA P-256 signature and timestamp before recording it.
          </p>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 pt-1">
            <BusyButton
              aria-disabled={(anyPending && !configure.isPending) || undefined}
              busy={configure.isPending}
              busyLabel="Checking webhook…"
              onClick={handleAutoSetup}
              size="sm"
              type="button"
              variant="secondary"
            >
              Re-check or repair webhook
            </BusyButton>
            <ConsoleLink href={SENDGRID_EVENT_WEBHOOKS_URL}>
              Open SendGrid Event Webhooks
            </ConsoleLink>
          </div>
          <RecentSignInDisclosure action="Repairing SendGrid webhooks" />
          {configure.isError ? (
            <WebhookActionErrorBanner
              action="Configuring SendGrid webhooks"
              error={configure.error}
              providerLabel="SendGrid"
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
        <ManualWebhookKeyDrawer
          address={address}
          description="Rotated your SendGrid Signed Event Webhook key, or using a restricted API key? Paste the replacement ECDSA public key below."
          onOpenChange={onManualOpenChange}
          summary="Update verification key manually"
        >
          {renderKeyForm("rotate")}
        </ManualWebhookKeyDrawer>
      </div>
    );
  }

  return (
    <div className={WEBHOOK_FOCUS_CONTAINER} ref={containerRef} tabIndex={-1}>
      <section
        aria-labelledby="sendgrid-manual-setup"
        className="flex flex-col gap-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2
            className="font-display text-display-xs font-semibold text-kumo-strong"
            id="sendgrid-manual-setup"
          >
            Manual webhook setup
          </h2>
          <SquareChip tone="warn">ECDSA key needed</SquareChip>
        </div>
        <p className={`max-w-[42rem] ${BODY}`}>
          In SendGrid, open Mail Settings, then Event Webhook, and set the HTTP
          Post URL below, enable Bounced, Dropped, and Spam Reports, turn on
          Signed Event Webhook Requests, then paste the ECDSA verification key
          here.
        </p>
        <NotificationsAddress address={address} />
        {renderKeyForm("initial")}
      </section>
    </div>
  );
};

const LETTERMINT_DASHBOARD_URL = "https://dash.lettermint.co";

const LettermintBounces = ({
  address,
  connection,
  onManualOpenChange,
  organization,
}: {
  address: ReturnType<typeof useLettermintNotificationsUrl>;
  connection: LettermintConnection;
  onManualOpenChange: (open: boolean) => void;
  organization: Organization;
}) => {
  const saveSecret = useSaveLettermintWebhookSecret(
    organization.id,
    connection.id
  );

  const removeSecret = useRemoveLettermintWebhookSecret(
    organization.id,
    connection.id
  );

  const confirmations = useConfirmationToast();

  const containerRef = useWebhookFocusRef(
    connection.lettermint.webhookConfigured
  );

  const removingSecret = useDialog();
  const removeButtonRef = useRef<HTMLButtonElement>(null);
  const dialogFinalFocusRef = useRef<HTMLElement | null>(null);
  const removeFormId = useId();
  const anyPending = saveSecret.isPending || removeSecret.isPending;

  const form = useForm({
    defaultValues: { webhookSecret: "" },
    onSubmit: ({ formApi, value }) => {
      if (anyPending) {
        return;
      }

      removeSecret.reset();

      saveSecret.mutate(Redacted.make(value.webhookSecret.trim()), {
        onSuccess: () => {
          formApi.reset();
          confirmations.add({
            title: "Saved Lettermint webhook signing secret",
          });
        },
      });
    },
  });

  const handleRemoveSecret = () => {
    if (anyPending) {
      return;
    }

    saveSecret.reset();

    removeSecret.mutate(undefined, {
      onSuccess: () => {
        dialogFinalFocusRef.current = containerRef.current;
        removingSecret.setOpen(false);
        confirmations.add({
          title: "Removed Lettermint webhook signing secret",
        });
      },
    });
  };

  const renderSecretForm = (mode: "initial" | "rotate") => (
    <form
      className="flex flex-col gap-3 pt-1"
      noValidate
      onSubmit={(event) => submitForm(event, form)}
    >
      <form.Field
        listeners={{
          onChange: () => {
            if (saveSecret.isError) {
              saveSecret.reset();
            }
          },
        }}
        name="webhookSecret"
        validators={{
          onSubmit: ({ value }) =>
            signingSecretIssue(value, "Lettermint webhook signing secret"),
        }}
      >
        {(field) => (
          <PasswordField
            autoComplete="new-password"
            className={SIGNING_KEY_FIELD}
            field={field}
            label="Lettermint webhook signing secret"
            size="base"
          />
        )}
      </form.Field>
      <RecentSignInDisclosure action="Saving a Lettermint webhook signing secret" />
      {saveSecret.error === null ? null : (
        <WebhookActionErrorBanner
          action="Saving a Lettermint webhook signing secret"
          error={saveSecret.error}
          providerLabel="Lettermint"
        />
      )}
      <div className="mq-form-end">
        <p className="mr-auto">
          <ConsoleLink href={LETTERMINT_DASHBOARD_URL}>
            Open Lettermint dashboard
          </ConsoleLink>
        </p>
        {mode === "rotate" ? (
          <Button
            aria-disabled={anyPending || undefined}
            onClick={() => {
              if (!anyPending) {
                dialogFinalFocusRef.current = removeButtonRef.current;
                removeSecret.reset();
                removingSecret.setOpen(true);
              }
            }}
            ref={removeButtonRef}
            type="button"
            variant="secondary-destructive"
          >
            Remove signing secret
          </Button>
        ) : null}
        <BusyButton
          aria-disabled={(anyPending && !saveSecret.isPending) || undefined}
          busy={saveSecret.isPending}
          busyLabel="Saving…"
          type="submit"
          variant={mode === "initial" ? "primary" : "secondary"}
        >
          {mode === "rotate" ? "Rotate signing secret" : "Save signing secret"}
        </BusyButton>
      </div>
    </form>
  );

  const removeDialog = (
    <ActionDialog
      actionLabel="Remove secret"
      busy={removeSecret.isPending}
      description="Incoming Lettermint bounce and spam complaint webhooks will stop verifying, and Sample-first sending will turn off until you save a new signing secret. Existing bounce counts and Suppressions stay intact."
      destructive
      finalFocus={dialogFinalFocusRef}
      formId={removeFormId}
      key={removingSecret.key}
      onExited={() => {
        removeSecret.reset();
        removingSecret.handleExited();
      }}
      onOpenChange={removingSecret.handleOpenChange}
      open={removingSecret.open}
      title="Remove webhook signing secret?"
    >
      <form
        className="flex flex-col gap-3"
        id={removeFormId}
        onSubmit={(event) => {
          event.preventDefault();
          handleRemoveSecret();
        }}
      >
        <RecentSignInDisclosure action="Removing a Lettermint webhook signing secret" />
        {removeSecret.error === null ? null : (
          <WebhookActionErrorBanner
            action="Removing a Lettermint webhook signing secret"
            error={removeSecret.error}
            providerLabel="Lettermint"
          />
        )}
      </form>
    </ActionDialog>
  );

  const routeSummary =
    connection.lettermint.broadcastRoute === null
      ? `Transactional route ${connection.lettermint.transactionalRoute} (no Broadcast route)`
      : `Transactional route ${connection.lettermint.transactionalRoute}, Broadcast route ${connection.lettermint.broadcastRoute}`;

  return (
    <div
      className={
        connection.lettermint.webhookConfigured
          ? `flex flex-col gap-6 ${WEBHOOK_FOCUS_CONTAINER}`
          : WEBHOOK_FOCUS_CONTAINER
      }
      ref={containerRef}
      tabIndex={-1}
    >
      {connection.lettermint.webhookConfigured ? (
        <>
          <section
            aria-labelledby="lettermint-webhook-configured"
            className="flex flex-col gap-3 rounded-xl bg-kumo-elevated px-4 py-3.5 ring ring-kumo-hairline"
          >
            <h2 className="sr-only" id="lettermint-webhook-configured">
              Lettermint webhook configured
            </h2>
            <DoneLine>
              Lettermint HMAC-SHA256 webhook signing secret saved (
              {routeSummary})
            </DoneLine>
            <p className="max-w-[42rem] text-sm text-pretty text-(--mq-body)">
              Mailquilt verifies{" "}
              <code className="mq-inline-mono">X-Lettermint-Signature</code>{" "}
              over each incoming hard bounce, soft bounce, and spam complaint
              within a 5-minute replay window, and enables Sample-first sending
              for Campaigns.
            </p>
            <ConsoleLink href={LETTERMINT_DASHBOARD_URL}>
              Open Lettermint dashboard
            </ConsoleLink>
          </section>
          <ManualWebhookKeyDrawer
            address={address}
            description="View your permanent signed webhook URL, rotate the Lettermint signing secret, or remove webhook verification."
            onOpenChange={onManualOpenChange}
            summary="Webhook URL and signing secret"
          >
            {renderSecretForm("rotate")}
          </ManualWebhookKeyDrawer>
        </>
      ) : (
        <section
          aria-labelledby="lettermint-manual-setup"
          className="flex flex-col gap-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2
              className="font-display text-display-xs font-semibold text-kumo-strong"
              id="lettermint-manual-setup"
            >
              Connect Lettermint webhooks
            </h2>
            <SquareChip tone="warn">Signing secret needed</SquareChip>
          </div>
          <p className={`max-w-[42rem] ${BODY}`}>
            In your Lettermint project ({routeSummary}), add a webhook pointing
            to the URL below and subscribe to{" "}
            <code className="mq-inline-mono">message.hard_bounced</code>,{" "}
            <code className="mq-inline-mono">message.soft_bounced</code>, and{" "}
            <code className="mq-inline-mono">message.spam_complaint</code>. Then
            paste Lettermint’s webhook signing secret here so Mailquilt can
            verify{" "}
            <code className="mq-inline-mono">X-Lettermint-Signature</code>.
          </p>
          <NotificationsAddress address={address} />
          {renderSecretForm("initial")}
        </section>
      )}
      {removeDialog}
    </div>
  );
};

const BOUNCES_HEADER_DESCRIPTION: Record<
  ProviderConnection["provider"],
  string
> = {
  lettermint:
    "Mailquilt verifies Lettermint bounce and spam complaint webhooks with HMAC-SHA256 (X-Lettermint-Signature) so addresses that bounce or complain stop getting Campaigns.",
  mailgun:
    "Mailquilt verifies Mailgun bounce and complaint webhooks with HMAC-SHA256 so addresses that bounce or complain stop getting Campaigns.",
  postmark:
    "Mailquilt verifies Postmark bounce, spam complaint, and subscription change webhooks with a secret header so addresses that bounce, complain, or unsubscribe stop getting Campaigns.",
  sendgrid:
    "Mailquilt verifies SendGrid Event Webhooks with ECDSA P-256 so addresses that bounce or complain stop getting Campaigns.",
  ses: "Have SES report them to Mailquilt through Amazon SNS, so addresses that bounce or complain stop getting Campaigns. It takes a few minutes in the AWS console.",
  smtp: "Immediate SMTP rejections are already recorded. Add a bounce mailbox or feedback webhook so delayed bounces and spam complaints suppress addresses and enable sample-first sending.",
};

const PROVIDER_DOCS_SLUGS: Record<ProviderConnection["provider"], string> = {
  lettermint: "lettermint",
  mailgun: "mailgun",
  postmark: "postmark",
  sendgrid: "sendgrid",
  ses: "amazon-ses",
  smtp: "smtp",
};

const bouncesDocsUrl = (connection: ProviderConnection | undefined) =>
  connection === undefined
    ? "https://mailquilt.com/docs/deliverability/consent-and-suppressions"
    : `https://mailquilt.com/docs/providers/${PROVIDER_DOCS_SLUGS[connection.provider]}`;

const bouncesHeaderDescription = (
  connection: ProviderConnection | undefined,
  canManage: boolean
) => {
  if (connection === undefined || !canManage) {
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
  lettermintAddress,
  mailgunAddress,
  onManualOpenChange,
  organization,
  postmarkAddress,
  preflightTimedOut,
  sendGridAddress,
  sesAddress,
  smtpAddress,
}: {
  canManage: boolean;
  connection: ProviderConnection | undefined;
  connections: ReturnType<typeof useProviderConnections>;
  lettermintAddress: ReturnType<typeof useLettermintNotificationsUrl>;
  mailgunAddress: ReturnType<typeof useMailgunNotificationsUrl>;
  onManualOpenChange: (open: boolean) => void;
  organization: Organization;
  postmarkAddress: ReturnType<typeof usePostmarkNotificationsUrl>;
  preflightTimedOut: boolean;
  sendGridAddress: ReturnType<typeof useSendGridNotificationsUrl>;
  sesAddress: ReturnType<typeof useSesNotificationsUrl>;
  smtpAddress: ReturnType<typeof useSmtpNotificationsUrl>;
}) => {
  if (!canManage) {
    return (
      <NotHere
        description="Only an organization owner or admin can view the notifications address and manage bounce and complaint notifications."
        title="Admin access required"
      />
    );
  }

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

  const providerBounces = () => {
    if (connection.provider === "smtp") {
      return (
        <SmtpBouncesSection
          address={<NotificationsAddress address={smtpAddress} />}
          connection={connection}
          key={connection.id}
          organization={organization}
        />
      );
    }

    if (connection.provider === "ses") {
      return (
        <Steps
          address={sesAddress}
          connection={connection}
          key={connection.id}
          onRefresh={() => {
            void connections.refetch();
          }}
          organization={organization}
          preflightTimedOut={preflightTimedOut}
          refreshing={connections.isFetching}
        />
      );
    }

    if (connection.provider === "mailgun") {
      return (
        <MailgunBounces
          address={mailgunAddress}
          connection={connection}
          key={connection.id}
          onManualOpenChange={onManualOpenChange}
          organization={organization}
        />
      );
    }

    if (connection.provider === "postmark") {
      return (
        <PostmarkBounces
          address={postmarkAddress}
          connection={connection}
          key={connection.id}
          onManualOpenChange={onManualOpenChange}
          organization={organization}
        />
      );
    }

    if (connection.provider === "lettermint") {
      return (
        <LettermintBounces
          address={lettermintAddress}
          connection={connection}
          key={connection.id}
          onManualOpenChange={onManualOpenChange}
          organization={organization}
        />
      );
    }

    return (
      <SendGridBounces
        address={sendGridAddress}
        connection={connection}
        key={connection.id}
        onManualOpenChange={onManualOpenChange}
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
  canManage: boolean,
  manualDrawerOpen = false
) => {
  if (connection === undefined || !canManage) {
    return {
      lettermint: false,
      mailgun: false,
      postmark: false,
      sendgrid: false,
      ses: false,
      smtp: false,
    };
  }

  return {
    lettermint:
      connection.provider === "lettermint" &&
      (!connection.lettermint.webhookConfigured || manualDrawerOpen),
    mailgun:
      connection.provider === "mailgun" &&
      (!connection.mailgun.webhookConfigured || manualDrawerOpen),
    postmark:
      connection.provider === "postmark" &&
      (!connection.postmark.webhookConfigured || manualDrawerOpen),
    sendgrid:
      connection.provider === "sendgrid" &&
      (!connection.sendgrid.webhookConfigured || manualDrawerOpen),
    ses: connection.provider === "ses",
    smtp: connection.provider === "smtp",
  };
};

const isAnyNotificationsUrlLoading = (
  queries: readonly (readonly [
    boolean,
    Parameters<typeof loadingFirstTime>[0],
  ])[]
) => queries.some(([needed, query]) => needed && loadingFirstTime(query));

/**
 * How to have an Amazon SES, Mailgun, Postmark, SendGrid, or SMTP
 * connection's bounces and complaints reach Mailquilt. Waits for the
 * connection and any needed notifications address, and draws once.
 */
export const BouncesPage = ({
  organization,
  providerConnectionId,
}: {
  organization: Organization;
  providerConnectionId: ProviderConnectionId;
}) => {
  const canManage = hasRole(organization.role, "admin");
  const [pollIntervalMs, setPollIntervalMs] = useState<number | false>(false);

  const [manualDrawerConnectionId, setManualDrawerConnectionId] =
    useState<ProviderConnectionId | null>(null);

  const manualDrawerOpen = manualDrawerConnectionId === providerConnectionId;

  const connections = useProviderConnections(organization.id, {
    enabled: canManage,
    pollIntervalMs: canManage ? pollIntervalMs : false,
  });

  const connection = connections.data?.find(
    (candidate) => candidate.id === providerConnectionId
  );

  const preflightTimedOut = useSesBouncePreflightTimedOut(
    connection?.provider === "ses" ? connection.ses.bouncePreflight : null
  );

  let nextPollIntervalMs: number | false = false;

  if (canManage && connection?.provider === "ses") {
    if (
      connection.ses.bouncePreflight?.status === "pending" &&
      !preflightTimedOut
    ) {
      nextPollIntervalMs = SES_PREFLIGHT_POLL_MS;
    } else if (connection.ses.snsConfirmedAt === null) {
      nextPollIntervalMs = SES_SNS_POLL_MS;
    }
  }

  if (pollIntervalMs !== nextPollIntervalMs) {
    setPollIntervalMs(nextPollIntervalMs);
  }

  const initialNeeded = neededNotificationsUrls(connection, canManage, false);

  const needed = neededNotificationsUrls(
    connection,
    canManage,
    manualDrawerOpen
  );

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

  const lettermintAddress = useLettermintNotificationsUrl(
    organization.id,
    providerConnectionId,
    { enabled: needed.lettermint }
  );

  const smtpAddress = useSmtpNotificationsUrl(
    organization.id,
    providerConnectionId,
    { enabled: needed.smtp }
  );

  const addressLoading = isAnyNotificationsUrlLoading([
    [initialNeeded.ses, sesAddress],
    [initialNeeded.mailgun, mailgunAddress],
    [initialNeeded.postmark, postmarkAddress],
    [initialNeeded.sendgrid, sendGridAddress],
    [initialNeeded.lettermint, lettermintAddress],
    [initialNeeded.smtp, smtpAddress],
  ]);

  if (canManage && (loadingFirstTime(connections) || addressLoading)) {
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
          description={
            <>
              {description}{" "}
              <a
                className="inline-flex min-h-6 items-center gap-1 font-medium text-kumo-strong underline underline-offset-2 hover:text-kumo-default focus-visible:rounded focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-kumo-focus"
                href={bouncesDocsUrl(connection)}
                rel="noopener noreferrer"
                target="_blank"
              >
                Read the guide
                <ArrowSquareOutIcon
                  aria-hidden="true"
                  className="size-3.5 shrink-0"
                />
                <span className="sr-only"> (opens in a new tab)</span>
              </a>
            </>
          }
          title="Bounces and complaints"
        />
        <BouncesBody
          canManage={canManage}
          connection={connection}
          connections={connections}
          lettermintAddress={lettermintAddress}
          mailgunAddress={mailgunAddress}
          onManualOpenChange={(open) => {
            setManualDrawerConnectionId(open ? providerConnectionId : null);
          }}
          organization={organization}
          postmarkAddress={postmarkAddress}
          preflightTimedOut={preflightTimedOut}
          sendGridAddress={sendGridAddress}
          sesAddress={sesAddress}
          smtpAddress={smtpAddress}
        />
      </div>
    </PageFrame>
  );
};
