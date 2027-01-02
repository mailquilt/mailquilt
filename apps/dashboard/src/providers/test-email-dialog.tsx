import { ClipboardText, Collapsible, LinkButton } from "@cloudflare/kumo";
import {
  MailAddress,
  SendFailed,
  TEST_EMAIL_LIMIT,
  TEST_EMAIL_SUBJECT,
} from "@repo/domain";
import type {
  Organization,
  ProviderConnection,
  SendFailureReason,
  TestEmailSent,
} from "@repo/domain";
import { useForm } from "@tanstack/react-form";
import { Predicate, Schema } from "effect";
import { useId, useRef, useState } from "react";

import { isApiErrorTag, matchApiError } from "../api-errors.ts";
import { QuiltSlot } from "../brand/quilt-block.tsx";
import { FormField } from "../forms/form-field.tsx";
import { submitForm } from "../forms/submit-form.ts";
import { useT } from "../i18n/i18n-context.tsx";
import type { NamespaceTranslator } from "../i18n/namespaces.ts";
import { ActionDialog } from "../layout/action-dialog.tsx";
import { Breakable } from "../layout/breakable.tsx";
import { useSendTestEmail } from "./providers-api.ts";

const TestEmail = Schema.Struct({ to: MailAddress });

const SECONDS_PER_MINUTE = 60;

const revealOnMount = (element: HTMLElement | null) => {
  element?.focus({ preventScroll: true });
  element?.scrollIntoView({
    behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches
      ? "auto"
      : "smooth",
    block: "nearest",
  });
};

interface Failure {
  readonly title: string;
  readonly fix?: string;
  readonly detail?: string;
  readonly detailLabel?: string;
  readonly canEdit: boolean;
}

const whereItSends = (connection: ProviderConnection) => {
  if (connection.provider === "ses") {
    return {
      host: `email.${connection.ses.region}.amazonaws.com`,
      server: `Amazon SES in ${connection.ses.region}`,
    };
  }

  if (connection.provider === "mailgun") {
    return {
      host:
        connection.mailgun.region === "eu"
          ? "api.eu.mailgun.net"
          : "api.mailgun.net",
      server: `Mailgun ${connection.mailgun.region.toUpperCase()} (${connection.mailgun.domain})`,
    };
  }

  if (connection.provider === "postmark") {
    return {
      host: "api.postmarkapp.com",
      server: `Postmark (${connection.postmark.messageStream})`,
    };
  }

  if (connection.provider === "sendgrid") {
    return {
      host: "api.sendgrid.com",
      server: "SendGrid (api.sendgrid.com)",
    };
  }

  if (connection.provider === "lettermint") {
    return {
      host: "api.lettermint.co",
      server: `Lettermint EU (${connection.lettermint.transactionalRoute})`,
    };
  }

  return {
    host: connection.smtp.host,
    server: `${connection.smtp.host}:${connection.smtp.port}`,
  };
};

const sendFailure = (
  connection: ProviderConnection,
  reason: SendFailureReason,
  detail: string,
  t: NamespaceTranslator<"settings">
) => {
  if (reason === "failed" && detail.includes("credentials couldn't be read")) {
    return {
      canEdit: true,
      detail,
      detailLabel: t("providersTestDetailWentWrong"),
      fix: t("providersTestCredsUnreadableFix"),
      title: t("providersTestCredsUnreadableTitle"),
    } satisfies Failure;
  }

  const { host, server } = whereItSends(connection);
  const serverSaid = t("providersTestDetailServerSaid");
  const wentWrong = t("providersTestDetailWentWrong");

  const byReason: Record<SendFailureReason, Omit<Failure, "detail">> = {
    auth: {
      canEdit: true,
      detailLabel: serverSaid,
      fix: "Copy them again from your provider’s SMTP settings, then edit this connection.",
      title: "The server refused the username or password",
    },
    blocked: {
      canEdit: true,
      fix: "Mailquilt doesn’t connect to internal addresses, such as a cloud server’s own metadata service. Use your provider’s public host name.",
      title: `${host} resolves to an address Mailquilt won’t connect to`,
    },
    failed: {
      canEdit: true,
      detailLabel: serverSaid,
      title: "The server didn’t accept the email",
    },
    "host-not-found": {
      canEdit: true,
      fix: "Check the host name for typos.",
      title: `${host} doesn’t exist`,
    },
    rejected: {
      canEdit: true,
      detailLabel: serverSaid,
      fix: "Often the sender address isn’t one your provider lets you send from. Check it’s verified there.",
      title: "The server refused the email",
    },
    tls: {
      canEdit: true,
      detailLabel: wentWrong,
      fix: "Check the encryption matches the port: STARTTLS is usually on 587, TLS on 465.",
      title: "The connection couldn’t be encrypted",
    },
    unavailable: {
      canEdit: false,
      title: "This install can’t send through SMTP yet",
    },
    unreachable: {
      canEdit: true,
      detailLabel: wentWrong,
      fix: "Check the host and port, and that the server accepts connections from this Mailquilt server.",
      title: `Mailquilt couldn’t reach ${server}`,
    },
  };

  if (connection.provider === "smtp") {
    return { ...byReason[reason], detail } satisfies Failure;
  }

  const tlsFailureFor = (label: string) => ({
    ...byReason.tls,
    canEdit: false,
    fix: `Mailquilt couldn’t establish a TLS connection to ${label}. Check your server’s outbound network, proxy, and TLS certificates, then try again.`,
  });

  if (connection.provider === "mailgun") {
    const mailgunByReason: typeof byReason = {
      ...byReason,
      auth: {
        ...byReason.auth,
        fix: "Check the Mailgun API key, region (US or EU), and that the key has permission to send for this domain.",
        title: "Mailgun refused the API key or domain",
      },
      blocked: {
        ...byReason.blocked,
        fix: `Mailquilt doesn’t connect to internal addresses. Check your server’s DNS resolver for ${host}.`,
      },
      failed: {
        ...byReason.failed,
        detailLabel: wentWrong,
        fix: "It may still arrive. Check the inbox before you send again.",
        title: "Mailgun didn’t confirm it sent the email",
      },
      "host-not-found": {
        ...byReason["host-not-found"],
        fix: `Check your server’s DNS resolver and that it can reach ${host}.`,
      },
      rejected: {
        ...byReason.rejected,
        fix: "Check that the sending domain is active in Mailgun and matches the sender address.",
        title: "Mailgun refused the email",
      },
      tls: tlsFailureFor("Mailgun"),
      unavailable: {
        canEdit: false,
        detailLabel: wentWrong,
        fix: "Mailgun is temporarily unavailable or rate limiting requests. Try again shortly.",
        title: "Mailgun couldn’t accept the email right now",
      },
      unreachable: {
        ...byReason.unreachable,
        fix: "Check the selected Mailgun region and that this Mailquilt server can reach Mailgun.",
      },
    };

    return { ...mailgunByReason[reason], detail } satisfies Failure;
  }

  if (connection.provider === "postmark") {
    const postmarkByReason: typeof byReason = {
      ...byReason,
      auth: {
        ...byReason.auth,
        fix: "Check the Postmark Server API token and verify it belongs to the server that owns this Message Stream.",
        title: "Postmark refused the Server API token",
      },
      blocked: {
        ...byReason.blocked,
        canEdit: false,
        fix: `Mailquilt doesn’t connect to internal addresses. Check your server’s DNS resolver for ${host}.`,
      },
      failed: {
        ...byReason.failed,
        detailLabel: wentWrong,
        fix: "It may still arrive. Check the inbox before you send again.",
        title: "Postmark didn’t confirm it sent the email",
      },
      "host-not-found": {
        ...byReason["host-not-found"],
        canEdit: false,
        fix: `Check your server’s DNS resolver and that it can reach ${host}.`,
      },
      rejected: {
        ...byReason.rejected,
        fix: "Check that the sender signature is verified in Postmark, the Message Stream ID exists, and the recipient isn’t suppressed in Postmark.",
        title: "Postmark refused the email",
      },
      tls: tlsFailureFor("Postmark"),
      unavailable: {
        canEdit: false,
        detailLabel: wentWrong,
        fix: "Postmark is temporarily unavailable or rate limiting requests. Try again shortly.",
        title: "Postmark couldn’t accept the email right now",
      },
      unreachable: {
        ...byReason.unreachable,
        fix: "Check that this Mailquilt server can reach api.postmarkapp.com.",
      },
    };

    return { ...postmarkByReason[reason], detail } satisfies Failure;
  }

  if (connection.provider === "lettermint") {
    const lettermintByReason: typeof byReason = {
      ...byReason,
      auth: {
        ...byReason.auth,
        fix: "Check the Lettermint API token and verify it belongs to the project that owns this route.",
        title: "Lettermint refused the API token",
      },
      blocked: {
        ...byReason.blocked,
        canEdit: false,
        fix: `Mailquilt doesn’t connect to internal addresses. Check your server’s DNS resolver for ${host}.`,
      },
      failed: {
        ...byReason.failed,
        detailLabel: wentWrong,
        fix: "It may still arrive. Check the inbox before you send again.",
        title: "Lettermint didn’t confirm it sent the email",
      },
      "host-not-found": {
        ...byReason["host-not-found"],
        canEdit: false,
        fix: `Check your server’s DNS resolver and that it can reach ${host}.`,
      },
      rejected: {
        ...byReason.rejected,
        fix: "Check that your sending domain is verified in Lettermint and that the configured route slug exists in your project.",
        title: "Lettermint refused the email",
      },
      tls: tlsFailureFor("Lettermint"),
      unavailable: {
        canEdit: false,
        detailLabel: wentWrong,
        fix: "Lettermint is temporarily unavailable or rate limiting requests. Try again shortly.",
        title: "Lettermint couldn’t accept the email right now",
      },
      unreachable: {
        ...byReason.unreachable,
        fix: "Check that this Mailquilt server can reach api.lettermint.co.",
      },
    };

    return { ...lettermintByReason[reason], detail } satisfies Failure;
  }

  if (connection.provider === "sendgrid") {
    const sendGridByReason: typeof byReason = {
      ...byReason,
      auth: {
        ...byReason.auth,
        fix: "Check the SendGrid API key and confirm it has the Mail Send (mail.send) permission.",
        title: "SendGrid refused the API key",
      },
      blocked: {
        ...byReason.blocked,
        canEdit: false,
        fix: `Mailquilt doesn’t connect to internal addresses. Check your server’s DNS resolver for ${host}.`,
      },
      failed: {
        ...byReason.failed,
        detailLabel: wentWrong,
        fix: "It may still arrive. Check the inbox before you send again.",
        title: "SendGrid didn’t confirm it sent the email",
      },
      "host-not-found": {
        ...byReason["host-not-found"],
        canEdit: false,
        fix: `Check your server’s DNS resolver and that it can reach ${host}.`,
      },
      rejected: {
        ...byReason.rejected,
        fix: "Check that the sender address uses an authenticated domain or verified single sender in SendGrid.",
        title: "SendGrid refused the email",
      },
      tls: tlsFailureFor("SendGrid"),
      unavailable: {
        canEdit: false,
        detailLabel: wentWrong,
        fix: "SendGrid is temporarily unavailable or rate limiting requests. Try again shortly.",
        title: "SendGrid couldn’t accept the email right now",
      },
      unreachable: {
        ...byReason.unreachable,
        fix: "Check that this Mailquilt server can reach api.sendgrid.com.",
      },
    };

    return { ...sendGridByReason[reason], detail } satisfies Failure;
  }

  const isSesIamRole =
    connection.provider === "ses" && connection.ses.authMode === "iam-role";

  const sesByReason: typeof byReason = {
    ...byReason,
    auth: isSesIamRole
      ? {
          canEdit: false,
          detailLabel: serverSaid,
          fix: "Check that the IAM role trust policy and permissions allow sending through SES, and that sending isn’t paused in the SES console.",
          title: "SES refused to send for this IAM role",
        }
      : {
          ...byReason.auth,
          fix: "Check the access key ID and secret access key in AWS IAM, that the key may send email through SES, and that sending isn’t paused in the SES console.",
          title: "SES refused to send for this account",
        },
    blocked: {
      ...byReason.blocked,
      fix: `Mailquilt doesn’t connect to internal addresses. Check the connection’s Region and your server’s DNS resolver for ${host}.`,
    },
    failed: {
      ...byReason.failed,
      detailLabel: wentWrong,
      fix: "It may still arrive. Check the inbox before you send again.",
      title: "SES didn’t confirm it sent the email",
    },
    "host-not-found": {
      ...byReason["host-not-found"],
      fix: `Check the connection’s Region and that your server’s DNS resolver can reach ${host}.`,
    },
    rejected: {
      ...byReason.rejected,
      fix: "Check that the sender address or domain is verified in Amazon SES, and that the recipient is verified if your account is still in the SES sandbox.",
      title: "SES refused the email",
    },
    tls: tlsFailureFor("Amazon SES"),
    unavailable: {
      canEdit: false,
      detailLabel: wentWrong,
      fix: "Amazon SES is temporarily unavailable or throttling requests. Try again shortly.",
      title: "Amazon SES couldn’t accept the email right now",
    },
    unreachable: {
      ...byReason.unreachable,
      fix: "Check the connection’s Region, and that this Mailquilt server can reach AWS.",
    },
  };

  return { ...sesByReason[reason], detail } satisfies Failure;
};

const SEND_FAILURE_COPY_KEYS = new Map<
  string,
  {
    readonly fix:
      | "providersTestNotFoundFix"
      | "providersTestReadOnlyFix"
      | "providersTestRoleFix"
      | "providersTestSignedOutFix"
      | "providersTestSuspendedFix";
    readonly title:
      | "providersTestNotFoundTitle"
      | "providersTestReadOnlyTitle"
      | "providersTestRoleTitle"
      | "providersTestSignedOutTitle"
      | "providersTestSuspendedTitle";
  }
>([
  [
    "BillingAccountReadOnly",
    {
      fix: "providersTestReadOnlyFix",
      title: "providersTestReadOnlyTitle",
    },
  ],
  [
    "InsufficientRole",
    {
      fix: "providersTestRoleFix",
      title: "providersTestRoleTitle",
    },
  ],
  [
    "OrganizationSuspended",
    {
      fix: "providersTestSuspendedFix",
      title: "providersTestSuspendedTitle",
    },
  ],
  [
    "ProviderConnectionNotFound",
    {
      fix: "providersTestNotFoundFix",
      title: "providersTestNotFoundTitle",
    },
  ],
  [
    "SignInRequired",
    {
      fix: "providersTestSignedOutFix",
      title: "providersTestSignedOutTitle",
    },
  ],
]);

const failureOf = (
  connection: ProviderConnection,
  error: Error,
  t: NamespaceTranslator<"settings">
) => {
  if (error instanceof SendFailed) {
    return sendFailure(connection, error.reason, error.detail, t);
  }

  if (isApiErrorTag(error, "RateLimited")) {
    const retryAfterSeconds =
      Predicate.hasProperty(error, "retryAfterSeconds") &&
      Predicate.isNumber(error.retryAfterSeconds)
        ? error.retryAfterSeconds
        : SECONDS_PER_MINUTE;

    const minutes = Math.max(
      1,
      Math.ceil(retryAfterSeconds / SECONDS_PER_MINUTE)
    );

    return {
      canEdit: false,
      fix:
        minutes === 1
          ? t("providersTestRateLimitedFixOne")
          : t("providersTestRateLimitedFixMany", { minutes }),
      title: t("providersTestRateLimitedTitle", {
        max: TEST_EMAIL_LIMIT.max,
        minutes: TEST_EMAIL_LIMIT.minutes,
      }),
    } satisfies Failure;
  }

  const matched = matchApiError(error, {
    fallback: "",
    overrides: {
      BillingAccountReadOnly: "BillingAccountReadOnly",
      InsufficientRole: "InsufficientRole",
      OrganizationSuspended: "OrganizationSuspended",
      ProviderConnectionNotFound: "ProviderConnectionNotFound",
      SignInRequired: "SignInRequired",
    },
  });

  if (matched === "") {
    return {
      canEdit: false,
      fix: t("providersTestServerUnreachableFix"),
      title: t("providersTestServerUnreachableTitle"),
    } satisfies Failure;
  }

  const copyKeys = SEND_FAILURE_COPY_KEYS.get(matched);

  if (copyKeys !== undefined) {
    return {
      canEdit: false,
      fix: t(copyKeys.fix),
      title: t(copyKeys.title),
    } satisfies Failure;
  }

  return {
    canEdit: false,
    title: matched,
  } satisfies Failure;
};

const RESULT =
  "mq-fade-in flex gap-3 rounded-lg bg-kumo-elevated px-3.5 py-3 ring ring-kumo-hairline outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-kumo-focus";

const Sent = ({
  connection,
  sent,
  to,
}: {
  connection: ProviderConnection;
  sent: TestEmailSent;
  to: string;
}) => {
  const t = useT("settings");

  return (
    <div className={RESULT} ref={revealOnMount} tabIndex={-1}>
      <span aria-hidden="true" className="mq-done-block" />
      <div className="min-w-0 flex-1">
        <output className="flex flex-col gap-0.5 text-base">
          <strong className="font-medium text-kumo-strong">
            {t("providersTestAcceptedTitle", { name: connection.name })}
          </strong>
          <span className="text-pretty text-kumo-subtle">
            {t("providersTestAcceptedPrefix")}
            <Breakable value={to} />
            {t("providersTestAcceptedSuffix", { subject: TEST_EMAIL_SUBJECT })}
          </span>
        </output>
        <Collapsible className="mt-1">
          <Collapsible.DefaultTrigger>
            {t("providersTestMessageIdTrigger")}
          </Collapsible.DefaultTrigger>
          <Collapsible.DefaultPanel>
            <div className="w-0 min-w-full">
              <ClipboardText
                className="w-full"
                labels={{ copyAction: t("providersTestCopyMessageId") }}
                text={sent.messageId}
              />
            </div>
          </Collapsible.DefaultPanel>
        </Collapsible>
      </div>
    </div>
  );
};

const NotSent = ({
  connection,
  failure,
}: {
  connection: ProviderConnection;
  failure: Failure;
}) => {
  const t = useT("settings");

  return (
    <div className={RESULT} ref={revealOnMount} role="alert" tabIndex={-1}>
      <QuiltSlot className="mt-0.5 size-4.5 shrink-0" />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <h3 className="text-base font-semibold text-kumo-strong">
          {failure.title}
        </h3>
        {failure.fix === undefined ? null : (
          <p className="text-base text-(--mq-body)">{failure.fix}</p>
        )}
        {failure.detail === undefined ||
        failure.detailLabel === undefined ? null : (
          <>
            <p className="mt-2 text-sm text-kumo-subtle">
              {failure.detailLabel}
            </p>
            <p className="mq-inline-mono rounded-lg bg-kumo-recessed px-3 py-2 text-kumo-strong">
              {failure.detail}
            </p>
          </>
        )}
        {failure.canEdit ? (
          <LinkButton
            className="mt-3 w-fit max-sm:w-full max-sm:justify-center"
            href={`/providers/${connection.id}/edit`}
            variant="secondary"
          >
            {t("providersEditPageTitle")}
          </LinkButton>
        ) : null}
      </div>
    </div>
  );
};

type Outcome =
  | {
      readonly attempt: number;
      readonly kind: "sent";
      readonly sent: TestEmailSent;
      readonly to: string;
    }
  | {
      readonly attempt: number;
      readonly kind: "failed";
      readonly error: Error;
    };

/**
 * Sends a test email through one connection, to the signed-in person's
 * address unless they change it, and says what happened: the Provider
 * accepted it, or why not in the server's own words, with what to fix.
 * `intro` replaces the description when it opens by itself, right after the
 * connection was made or saved. While it sends again, the last result stays,
 * dimmed, so nothing jumps. Give it `useDialog`'s `key` and `handleExited`, so
 * each opening starts without the last result.
 */
export const TestEmailDialog = ({
  connection,
  defaultTo,
  finalFocus,
  intro,
  onExited,
  onOpenChange,
  open,
  organization,
}: {
  connection: ProviderConnection;
  defaultTo: string;
  finalFocus: React.RefObject<HTMLElement | null>;
  intro?: string;
  /** `useDialog`'s `handleExited`, so it starts fresh after each close. */
  onExited?: () => void;
  onOpenChange: (open: boolean) => void;
  open: boolean;
  organization: Organization;
}) => {
  const t = useT("settings");
  const tCommon = useT("common");
  const send = useSendTestEmail(organization.id, connection.id);
  const formId = useId();
  const sendTo = useRef<HTMLInputElement>(null);
  const [outcome, setOutcome] = useState<Outcome>();
  const done = outcome !== undefined;

  const form = useForm({
    defaultValues: { to: defaultTo },
    onSubmit: ({ value }) => {
      if (send.isPending) {
        return;
      }

      const { to } = Schema.decodeSync(TestEmail)(value);
      const attempt = (outcome?.attempt ?? 0) + 1;

      send.mutate(to, {
        onError: (error) => setOutcome({ attempt, error, kind: "failed" }),
        onSuccess: (sent) => setOutcome({ attempt, kind: "sent", sent, to }),
      });
    },
    validators: { onSubmit: Schema.toStandardSchemaV1(TestEmail) },
  });

  return (
    <ActionDialog
      actionLabel={
        done ? t("providersTestSendAgainAction") : t("providersTestSendAction")
      }
      busy={send.isPending}
      description={
        intro ??
        t("providersTestDescription", {
          email: connection.from.email,
          name: connection.name,
        })
      }
      dismissLabel={done ? tCommon("close") : tCommon("cancel")}
      finalFocus={finalFocus}
      formId={formId}
      initialFocus={sendTo}
      onExited={onExited}
      onOpenChange={onOpenChange}
      open={open}
      title={t("providersTestTitle")}
    >
      <div className="flex flex-col gap-4">
        <form
          id={formId}
          noValidate
          onSubmit={(event) => submitForm(event, form)}
        >
          <form.Field name="to">
            {(field) => (
              <FormField
                autoComplete="email"
                className="w-full max-sm:h-11 pointer-coarse:h-11"
                field={field}
                inputMode="email"
                label={t("providersTestSendToLabel")}
                ref={sendTo}
                size="base"
                type="email"
              />
            )}
          </form.Field>
        </form>
        <div
          className={`min-w-0 transition-opacity duration-150 ease-out-strong empty:hidden motion-reduce:transition-none ${send.isPending ? "opacity-50" : ""}`}
        >
          {outcome?.kind === "sent" ? (
            <Sent
              connection={connection}
              key={outcome.attempt}
              sent={outcome.sent}
              to={outcome.to}
            />
          ) : null}
          {outcome?.kind === "failed" ? (
            <NotSent
              connection={connection}
              failure={failureOf(connection, outcome.error, t)}
              key={outcome.attempt}
            />
          ) : null}
        </div>
      </div>
    </ActionDialog>
  );
};
