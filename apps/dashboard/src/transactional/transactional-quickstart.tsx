import { Banner, Button, Input, LinkButton } from "@cloudflare/kumo";
import { MailAddress } from "@repo/domain";
import type {
  OrganizationId,
  ProviderConnection,
  SendingDomain,
  TransactionalMessageAccepted,
  TransactionalMessageId,
} from "@repo/domain";
import { Link } from "@tanstack/react-router";
import { Option, Predicate, Schema } from "effect";
import { useEffect, useId, useRef, useState } from "react";

import { matchApiError } from "../api-errors.ts";
import { QuiltStatusBlock } from "../brand/quilt-block.tsx";
import {
  domainLiveCheckAdvisory,
  sendingDomainPreflight,
} from "../domains/dns-records.ts";
import {
  CheckIcon,
  CopyIcon,
  PaperPlaneTiltIcon,
  WarningCircleIcon,
  WarningIcon,
} from "../icons/icons.tsx";
import { ActionDialog } from "../layout/action-dialog.tsx";
import { BusyButton } from "../layout/busy-button.tsx";
import { useOptionalAccount } from "../layout/session-gates.tsx";
import { useConfirmationToast } from "../layout/toast.tsx";
import { useSendTransactionalTest } from "./transactional-api.ts";

const COPY_RESET_MS = 2000;
const FALLBACK_FROM_EMAIL = "orders@yourdomain.com";
const SANDBOX_FROM_EMAIL = "sandbox@mailquilt.invalid";
const DEFAULT_TEST_SUBJECT = "Test transactional email from Mailquilt";
const MAX_TEST_SUBJECT_LENGTH = 200;

const decodeMailAddress = Schema.decodeUnknownOption(MailAddress);

/** Confirmation details for a test transactional message sent from the quickstart card. */
export interface SentTransactionalTest {
  readonly id: TransactionalMessageId;
  readonly to: string;
}

const buildTestEmailHtml = (subject: string) => {
  const escaped = subject
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

  return `<!doctype html><html><body style="font-family:system-ui,-apple-system,sans-serif;line-height:1.5;color:#111113;padding:24px;"><p style="margin:0 0 12px;font-weight:600;">${escaped}</p><p style="margin:0;color:#52525b;">This test email was sent from Mailquilt to confirm your transactional provider and sending domain are working.</p></body></html>`;
};

const domainOf = (email: string) => {
  const atIndex = email.lastIndexOf("@");

  if (atIndex === -1) {
    return "";
  }

  return email
    .slice(atIndex + 1)
    .trim()
    .toLowerCase();
};

const detailOfError = (error: Error) => {
  if (
    Predicate.hasProperty(error, "detail") &&
    Predicate.isString(error.detail) &&
    error.detail.trim() !== ""
  ) {
    return error.detail.trim();
  }

  return null;
};

const suppressionReasonLabel = (error: Error) => {
  if (
    Predicate.hasProperty(error, "reason") &&
    Predicate.isString(error.reason)
  ) {
    if (error.reason === "hard-bounce") {
      return "a prior hard bounce";
    }

    if (error.reason === "soft-bounce") {
      return "repeated soft bounces";
    }

    if (error.reason === "complaint") {
      return "a spam complaint";
    }
  }

  return null;
};

const transactionalTestErrorMessage = (
  error: Error,
  toEmail: string,
  fromEmail: string
) =>
  matchApiError(error, {
    fallback: (err) =>
      detailOfError(err) ??
      "Mailquilt couldn’t send the test email. Check your provider settings, then try again.",
    overrides: {
      BillingAccountReadOnly:
        "This organization is read-only. Go to Billing to choose a plan or extend your trial.",
      DnsLookupFailed:
        "Mailquilt couldn’t verify your sending domain DNS records right now. Try again shortly.",
      InsufficientScope:
        "You don’t have permission to send transactional emails in this organization.",
      InvalidTemplateContent: (err) =>
        detailOfError(err) ?? "The test email content couldn’t be rendered.",
      PlanVolumeLimitReached:
        "Your monthly send limit has been reached. Review Billing to upgrade or add capacity.",
      ProviderConnectionNotFound:
        "Your default transactional provider connection couldn’t be found. Check Provider connections.",
      RecipientSuppressed: (err) => {
        const reason = suppressionReasonLabel(err);

        if (reason !== null) {
          return `${toEmail} is suppressed because of ${reason}. View Suppressions or try another address.`;
        }

        return (
          detailOfError(err) ??
          `${toEmail} is on your suppression list. Remove it or try another address.`
        );
      },
      SendingDomainNotReady: `${domainOf(fromEmail)} hasn’t passed its DKIM and DMARC checks yet. Check Sending domains.`,
      SendingDomainRequired: `Add and verify ${domainOf(fromEmail)} as a sending domain before sending.`,
    },
  });

const isRecipientError = (error: Error) =>
  Predicate.hasProperty(error, "_tag") &&
  (error._tag === "RecipientSuppressed" || error._tag === "SendFailed");

interface DomainAdvisory {
  readonly domain: string;
  readonly domainId: SendingDomain["id"];
  readonly status: "blocked" | "unchecked";
}

type TestSendPrerequisite =
  | { readonly kind: "error" }
  | { readonly kind: "loading" }
  | { readonly kind: "sandbox" }
  | {
      readonly domainAdvisory?: DomainAdvisory;
      readonly kind: "ready";
      readonly provider: ProviderConnection;
    }
  | {
      readonly actionHref: string;
      readonly actionLabel: string;
      readonly description: string;
      readonly kind: "blocked";
      readonly secondaryHref?: string;
      readonly secondaryLabel?: string;
    };

const resolveTestSendPrerequisite = (input: {
  readonly defaultProvider: ProviderConnection | undefined;
  readonly domains: readonly SendingDomain[] | undefined;
  readonly domainsFailed: boolean;
  readonly domainsLoaded: boolean;
  readonly domainsPending: boolean;
  readonly providersFailed: boolean;
  readonly providersPending: boolean;
}) => {
  const {
    defaultProvider,
    domains,
    domainsFailed,
    domainsLoaded,
    domainsPending,
    providersFailed,
    providersPending,
  } = input;

  if (providersFailed || domainsFailed) {
    return { kind: "error" } satisfies TestSendPrerequisite;
  }

  if (providersPending || domainsPending) {
    return { kind: "loading" } satisfies TestSendPrerequisite;
  }

  if (defaultProvider === undefined) {
    return { kind: "sandbox" } satisfies TestSendPrerequisite;
  }

  if (domainsLoaded && domains !== undefined) {
    const preflight = sendingDomainPreflight(
      defaultProvider.from.email,
      domains
    );

    if (preflight.kind === "missing") {
      return {
        actionHref: "/domains",
        actionLabel: "Verify a sending domain",
        description: `Add and verify ${preflight.domain} as a sending domain before sending a test message.`,
        kind: "blocked",
      } satisfies TestSendPrerequisite;
    }

    if (preflight.kind === "needs-live-check") {
      return {
        domainAdvisory: {
          domain: preflight.domain,
          domainId: preflight.domainId,
          status: preflight.advisory,
        },
        kind: "ready",
        provider: defaultProvider,
      } satisfies TestSendPrerequisite;
    }
  }

  return {
    kind: "ready",
    provider: defaultProvider,
  } satisfies TestSendPrerequisite;
};

const buildTransactionalCurl = (
  organizationId: OrganizationId,
  fromEmail: string | undefined
) => {
  const origin = typeof window === "undefined" ? "" : window.location.origin;

  const payload =
    fromEmail === undefined
      ? {
          html: "<p>Your order #1042 is confirmed.</p>",
          sandbox: true,
          subject: "Order confirmed",
          to: "ada@example.com",
        }
      : {
          fromEmail: fromEmail || FALLBACK_FROM_EMAIL,
          html: "<p>Your order #1042 is confirmed.</p>",
          subject: "Order confirmed",
          to: "ada@example.com",
        };

  const body = JSON.stringify(payload, null, 2).replaceAll("'", "'\\''");

  return [
    `curl -X POST "${origin}/api/organizations/${organizationId}/transactional/send" \\`,
    '  -H "Authorization: Bearer mq_..." \\',
    '  -H "Content-Type: application/json" \\',
    '  -H "Idempotency-Key: order-1042-confirmation" \\',
    `  -d '${body}'`,
  ].join("\n");
};

const QuickstartLinks = () => (
  <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-base">
    <Link
      className="inline-flex min-h-7 items-center font-medium text-kumo-strong underline underline-offset-2 focus-visible:rounded focus-visible:outline-2 focus-visible:outline-kumo-focus"
      search={{ tab: "api-keys" }}
      to="/settings"
    >
      Manage API keys
    </Link>
    <Link
      className="inline-flex min-h-7 items-center font-medium text-kumo-strong underline underline-offset-2 focus-visible:rounded focus-visible:outline-2 focus-visible:outline-kumo-focus"
      to="/providers"
    >
      Provider connections
    </Link>
  </div>
);

const TransactionalCurlBlock = ({
  defaultFromEmail,
  organizationId,
}: {
  readonly defaultFromEmail: string | undefined;
  readonly organizationId: OrganizationId;
}) => {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const toasts = useConfirmationToast();
  const curl = buildTransactionalCurl(organizationId, defaultFromEmail);

  useEffect(
    () => () => {
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
      }
    },
    []
  );

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(curl);
      setCopied(true);

      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
      }

      timerRef.current = setTimeout(() => {
        timerRef.current = null;
        setCopied(false);
      }, COPY_RESET_MS);
      toasts.add({ title: "Copied cURL" });
    } catch {
      setCopied(false);
      toasts.add({
        description: "Select it and copy it from there.",
        title: "Couldn’t copy cURL",
      });
    }
  };

  return (
    <div className="flex min-w-0 flex-col gap-3">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-kumo-subtle">cURL</span>
        <div className="flex items-center gap-2">
          <output className="sr-only">{copied ? "cURL copied" : ""}</output>
          <Button
            icon={
              copied ? (
                <CheckIcon
                  aria-hidden="true"
                  className="mq-copy-mark size-4"
                  key="copied"
                />
              ) : (
                <CopyIcon aria-hidden="true" className="size-4" key="copy" />
              )
            }
            onClick={() => {
              void handleCopy();
            }}
            size="sm"
            type="button"
            variant="secondary"
          >
            {copied ? "Copied" : "Copy cURL"}
          </Button>
        </div>
      </div>

      <pre className="max-w-full min-w-0 overflow-x-auto rounded-lg border border-kumo-hairline bg-kumo-recessed px-4 py-3 font-mono text-xs leading-relaxed whitespace-pre text-kumo-strong">
        <code>{curl}</code>
      </pre>

      <p className="text-base text-kumo-subtle">
        Using a template? Pass{" "}
        <code className="mq-inline-mono rounded bg-kumo-tint px-1 py-0.5 text-kumo-strong">
          templateId
        </code>{" "}
        and{" "}
        <code className="mq-inline-mono rounded bg-kumo-tint px-1 py-0.5 text-kumo-strong">
          variables
        </code>{" "}
        instead of{" "}
        <code className="mq-inline-mono rounded bg-kumo-tint px-1 py-0.5 text-kumo-strong">
          html
        </code>
        .
      </p>
    </div>
  );
};

const TestSendPrerequisiteStatus = ({
  onRetryPrerequisites,
  prerequisite,
  retryingPrerequisites,
}: {
  readonly onRetryPrerequisites: () => void;
  readonly prerequisite: Exclude<
    TestSendPrerequisite,
    { readonly kind: "ready" } | { readonly kind: "sandbox" }
  >;
  readonly retryingPrerequisites: boolean;
}) => {
  if (prerequisite.kind === "error") {
    return (
      <section
        aria-label="Send a test email"
        className="mb-6 border-b border-kumo-hairline pb-6"
      >
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex min-w-0 flex-col gap-1">
            <h2 className="font-display text-display-xs font-semibold text-kumo-strong">
              Send a test email
            </h2>
            <p className="text-base text-kumo-subtle">
              Couldn’t load your provider or sending domain settings.
            </p>
          </div>
          <BusyButton
            busy={retryingPrerequisites}
            busyLabel="Retrying…"
            className="shrink-0 max-sm:h-11 max-sm:w-full max-sm:justify-center max-sm:text-base"
            onClick={onRetryPrerequisites}
            size="sm"
            type="button"
            variant="secondary"
          >
            Try again
          </BusyButton>
        </div>
      </section>
    );
  }

  if (prerequisite.kind === "loading") {
    return (
      <section
        aria-label="Send a test email"
        className="mb-6 border-b border-kumo-hairline pb-6"
      >
        <h2 className="font-display text-display-xs font-semibold text-kumo-strong">
          Send a test email
        </h2>
        <p className="mt-1 text-base text-kumo-subtle">
          Checking your default provider and sending domain…
        </p>
      </section>
    );
  }

  return (
    <section
      aria-label="Send a test email"
      className="mb-6 border-b border-kumo-hairline pb-6"
    >
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 items-start gap-2.5">
          <span className="flex h-lh shrink-0 items-center text-(--mq-warn)">
            <WarningIcon aria-hidden="true" className="size-4.5" />
          </span>
          <div className="flex min-w-0 flex-col gap-1">
            <h2 className="font-display text-display-xs font-semibold text-kumo-strong">
              Send a test email
            </h2>
            <p className="text-base leading-relaxed text-pretty text-kumo-subtle">
              {prerequisite.description}
            </p>
          </div>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-3 max-sm:w-full max-sm:flex-col max-sm:items-stretch">
          <LinkButton
            className="shrink-0 max-sm:h-11 max-sm:w-full max-sm:justify-center"
            href={prerequisite.actionHref}
            variant="primary"
          >
            {prerequisite.actionLabel}
          </LinkButton>
          {prerequisite.secondaryHref !== undefined &&
          prerequisite.secondaryLabel !== undefined ? (
            <Link
              className="inline-flex min-h-7 items-center justify-center text-sm font-medium text-kumo-strong underline underline-offset-2 focus-visible:rounded focus-visible:outline-2 focus-visible:outline-kumo-focus"
              to={prerequisite.secondaryHref}
            >
              {prerequisite.secondaryLabel}
            </Link>
          ) : null}
        </div>
      </div>
    </section>
  );
};

const SentTestConfirmation = ({
  isSandbox,
  onSendAnother,
  onViewInLog,
  provider,
  sectionHeading,
  sentOutputRef,
  sentTest,
}: {
  readonly isSandbox: boolean;
  readonly onSendAnother: () => void;
  readonly onViewInLog: (messageId: TransactionalMessageId) => void;
  readonly provider: ProviderConnection | undefined;
  readonly sectionHeading: string;
  readonly sentOutputRef: React.RefObject<HTMLOutputElement | null>;
  readonly sentTest: SentTransactionalTest;
}) => (
  <section
    aria-label={sectionHeading}
    className="mb-6 border-b border-kumo-hairline pb-6"
  >
    <div className="flex flex-col gap-1">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="font-display text-display-xs font-semibold text-kumo-strong">
          {sectionHeading}
        </h2>
        {isSandbox ? (
          <span className="text-xs font-medium text-kumo-subtle">
            Sandbox accepted
          </span>
        ) : null}
      </div>
      <p className="text-sm text-kumo-subtle">
        {provider === undefined
          ? `Sandbox mode (${SANDBOX_FROM_EMAIL})`
          : `From ${provider.from.email} via ${provider.name}`}
      </p>
    </div>

    <output
      aria-live="polite"
      className="mt-4 flex flex-col gap-3 rounded-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-kumo-focus sm:flex-row sm:items-center sm:justify-between"
      ref={sentOutputRef}
      tabIndex={-1}
    >
      <div className="flex min-w-0 items-start gap-2.5">
        <span className="flex h-lh shrink-0 items-center">
          <QuiltStatusBlock tone="ink" />
        </span>
        <div className="flex min-w-0 flex-col gap-0.5">
          <p className="text-sm leading-snug text-kumo-strong">
            Sent to{" "}
            <span className="font-semibold break-all">{sentTest.to}</span>
          </p>
          <p className="text-sm leading-snug text-kumo-subtle">
            Message ID{" "}
            <code className="mq-inline-mono break-all text-kumo-strong">
              {sentTest.id}
            </code>
          </p>
        </div>
      </div>

      <div className="flex shrink-0 flex-wrap items-center gap-4 pl-5.5 sm:pl-0">
        <button
          className="inline-flex min-h-7 cursor-pointer items-center text-sm font-medium text-kumo-strong underline underline-offset-2 focus-visible:rounded focus-visible:outline-2 focus-visible:outline-kumo-focus"
          onClick={() => onViewInLog(sentTest.id)}
          type="button"
        >
          View in log
        </button>
        <button
          className="inline-flex min-h-7 cursor-pointer items-center text-sm font-medium text-kumo-subtle underline underline-offset-2 hover:text-kumo-strong focus-visible:rounded focus-visible:outline-2 focus-visible:outline-kumo-focus"
          onClick={onSendAnother}
          type="button"
        >
          Send another
        </button>
      </div>
    </output>
  </section>
);

const TestSendHeader = ({
  isSandbox,
  provider,
  sectionHeading,
}: {
  readonly isSandbox: boolean;
  readonly provider: ProviderConnection | undefined;
  readonly sectionHeading: string;
}) => (
  <div className="flex flex-col gap-1">
    <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
      <h2 className="font-display text-display-xs font-semibold text-kumo-strong">
        {sectionHeading}
      </h2>
      {isSandbox ? (
        <span className="text-xs font-medium text-kumo-subtle">
          No provider or DNS needed yet
        </span>
      ) : null}
    </div>
    <p className="text-sm text-kumo-subtle">
      {provider === undefined ? (
        "Validates Liquid rendering, checks suppressions, and logs a test message below without sending live mail."
      ) : (
        <>
          Try transactional delivery from your browser using{" "}
          <span className="font-medium text-kumo-strong">{provider.name}</span>{" "}
          (from{" "}
          <span className="font-medium text-kumo-strong">
            {provider.from.email}
          </span>
          ).
        </>
      )}
    </p>
  </div>
);

const buildTestSendPayload = (
  prerequisite:
    | { readonly kind: "sandbox" }
    | { readonly kind: "ready"; readonly provider: ProviderConnection },
  to: typeof MailAddress.Type,
  subject: string
) =>
  prerequisite.kind === "sandbox"
    ? {
        html: buildTestEmailHtml(subject),
        sandbox: true,
        subject,
        to,
      }
    : {
        fromEmail: prerequisite.provider.from.email,
        html: buildTestEmailHtml(subject),
        providerConnectionId: prerequisite.provider.id,
        subject,
        to,
      };

const TestSendSandboxNote = () => (
  <p className="text-sm text-pretty text-kumo-subtle">
    Sends from{" "}
    <code className="mq-inline-mono rounded bg-kumo-tint px-1 py-0.5 text-kumo-strong">
      {SANDBOX_FROM_EMAIL}
    </code>{" "}
    in sandbox mode. Ready for live delivery?{" "}
    <Link
      className="font-medium text-kumo-strong underline underline-offset-2 focus-visible:rounded focus-visible:outline-2 focus-visible:outline-kumo-focus"
      to="/providers/new"
    >
      Connect a provider
    </Link>
    .
  </p>
);

const TestSendApiError = ({
  isSandbox,
  message,
}: {
  readonly isSandbox: boolean;
  readonly message: string;
}) => (
  <div
    className="flex items-start gap-2.5 rounded-lg border border-(--mq-danger-border) bg-(--mq-danger-bg) px-4 py-3 text-(--mq-danger-text)"
    role="alert"
  >
    <span className="flex h-lh shrink-0 items-center">
      <WarningCircleIcon aria-hidden="true" className="size-4" />
    </span>
    <div className="flex min-w-0 flex-col gap-0.5 text-sm">
      <p className="font-semibold">
        {isSandbox ? "Couldn’t send sandbox test" : "Couldn’t send test email"}
      </p>
      <p className="leading-snug text-pretty">{message}</p>
    </div>
  </div>
);

const TestSendDomainAdvisory = ({
  advisory,
}: {
  readonly advisory: DomainAdvisory;
}) => (
  <Banner
    description={
      <>
        {domainLiveCheckAdvisory(advisory.domain, advisory.status)}{" "}
        <Link
          className="font-medium underline underline-offset-2 focus-visible:rounded focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-kumo-focus"
          params={{ sendingDomainId: advisory.domainId }}
          to="/domains/$sendingDomainId"
        >
          See its DNS records
        </Link>
      </>
    }
    title="Sending domain DNS will be checked on send"
    variant="alert"
  />
);

const TestSendInputField = ({
  autoComplete,
  disabled,
  error,
  invalid,
  label,
  maxLength,
  onChange,
  placeholder,
  ref,
  type,
  value,
}: {
  readonly autoComplete?: string;
  readonly disabled: boolean;
  readonly error: string | null;
  readonly invalid: boolean;
  readonly label: string;
  readonly maxLength?: number;
  readonly onChange: (value: string) => void;
  readonly placeholder: string;
  readonly ref: React.RefObject<HTMLInputElement | null>;
  readonly type: "email" | "text";
  readonly value: string;
}) => {
  const inputId = useId();
  const labelId = useId();
  const errorId = useId();

  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <label
        className="text-sm leading-5 font-medium text-kumo-strong"
        htmlFor={inputId}
        id={labelId}
      >
        {label}
      </label>
      <Input
        aria-describedby={error === null ? undefined : errorId}
        aria-invalid={invalid || undefined}
        aria-labelledby={labelId}
        autoComplete={autoComplete}
        className={`h-9 w-full max-sm:h-11 max-sm:text-lg pointer-coarse:h-11 pointer-coarse:text-lg ${
          invalid
            ? "border-kumo-danger ring-kumo-danger focus:ring-kumo-danger"
            : ""
        }`}
        disabled={disabled}
        id={inputId}
        maxLength={maxLength}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        ref={ref}
        type={type}
        value={value}
      />
      {error === null ? null : (
        <p
          className="text-sm font-medium text-(--mq-danger-text)"
          id={errorId}
          role="alert"
        >
          {error}
        </p>
      )}
    </div>
  );
};

const TransactionalTestSendSection = ({
  defaultProvider,
  domains,
  domainsFailed,
  domainsLoaded,
  domainsPending,
  onClearSent,
  onRetryPrerequisites,
  onSent,
  onViewInLog,
  organizationId,
  providersFailed,
  providersPending,
  retryingPrerequisites,
  sentTest,
}: {
  readonly defaultProvider: ProviderConnection | undefined;
  readonly domains: readonly SendingDomain[] | undefined;
  readonly domainsFailed: boolean;
  readonly domainsLoaded: boolean;
  readonly domainsPending: boolean;
  readonly onClearSent: () => void;
  readonly onRetryPrerequisites: () => void;
  readonly onSent: (sent: SentTransactionalTest) => void;
  readonly onViewInLog: (messageId: TransactionalMessageId) => void;
  readonly organizationId: OrganizationId;
  readonly providersFailed: boolean;
  readonly providersPending: boolean;
  readonly retryingPrerequisites: boolean;
  readonly sentTest: SentTransactionalTest | null;
}) => {
  const account = useOptionalAccount();
  const sendTest = useSendTransactionalTest(organizationId);
  const toInputRef = useRef<HTMLInputElement>(null);
  const subjectInputRef = useRef<HTMLInputElement>(null);
  const sentOutputRef = useRef<HTMLOutputElement>(null);
  const focusToAfterClearRef = useRef(false);

  const [toEmail, setToEmail] = useState(account?.email ?? "");
  const [subject, setSubject] = useState(DEFAULT_TEST_SUBJECT);
  const [toError, setToError] = useState<string | null>(null);
  const [subjectError, setSubjectError] = useState<string | null>(null);

  useEffect(() => {
    if (sentTest !== null) {
      sentOutputRef.current?.focus({ preventScroll: true });

      return;
    }

    if (focusToAfterClearRef.current) {
      focusToAfterClearRef.current = false;
      toInputRef.current?.focus({ preventScroll: true });
    }
  }, [sentTest]);

  const prerequisite = resolveTestSendPrerequisite({
    defaultProvider,
    domains,
    domainsFailed,
    domainsLoaded,
    domainsPending,
    providersFailed,
    providersPending,
  });

  if (prerequisite.kind !== "ready" && prerequisite.kind !== "sandbox") {
    return (
      <TestSendPrerequisiteStatus
        onRetryPrerequisites={onRetryPrerequisites}
        prerequisite={prerequisite}
        retryingPrerequisites={retryingPrerequisites}
      />
    );
  }

  const isSandbox = prerequisite.kind === "sandbox";

  const domainAdvisory =
    prerequisite.kind === "ready" ? prerequisite.domainAdvisory : undefined;

  const provider =
    prerequisite.kind === "ready" ? prerequisite.provider : undefined;

  const senderFromEmail =
    provider === undefined ? SANDBOX_FROM_EMAIL : provider.from.email;

  const sectionHeading = isSandbox
    ? "Send a sandbox test"
    : "Send a test email";

  const handleSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    if (sendTest.isPending) {
      return;
    }

    const parsedTo = decodeMailAddress(toEmail.trim());
    const trimmedSubject = subject.trim();

    if (Option.isNone(parsedTo)) {
      setToError("Enter a valid email address.");
      toInputRef.current?.focus();

      return;
    }

    if (trimmedSubject === "") {
      setSubjectError("Enter a subject line.");
      subjectInputRef.current?.focus();

      return;
    }

    setToError(null);
    setSubjectError(null);
    sendTest.reset();

    sendTest.mutate(
      buildTestSendPayload(prerequisite, parsedTo.value, trimmedSubject),
      {
        onSuccess: (accepted: TransactionalMessageAccepted) => {
          onSent({ id: accepted.id, to: parsedTo.value });
        },
      }
    );
  };

  if (sentTest !== null) {
    return (
      <SentTestConfirmation
        isSandbox={isSandbox}
        onSendAnother={() => {
          focusToAfterClearRef.current = true;
          sendTest.reset();
          onClearSent();
        }}
        onViewInLog={onViewInLog}
        provider={provider}
        sectionHeading={sectionHeading}
        sentOutputRef={sentOutputRef}
        sentTest={sentTest}
      />
    );
  }

  const apiErrorMessage = sendTest.isError
    ? transactionalTestErrorMessage(
        sendTest.error,
        toEmail.trim(),
        senderFromEmail
      )
    : null;

  const toInvalid =
    toError !== null || (sendTest.isError && isRecipientError(sendTest.error));

  return (
    <section
      aria-label={sectionHeading}
      className="mb-6 border-b border-kumo-hairline pb-6"
    >
      <TestSendHeader
        isSandbox={isSandbox}
        provider={provider}
        sectionHeading={sectionHeading}
      />

      <form
        className="mt-4 flex flex-col gap-3"
        noValidate
        onSubmit={handleSubmit}
      >
        {domainAdvisory === undefined ? null : (
          <TestSendDomainAdvisory advisory={domainAdvisory} />
        )}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)_auto] sm:items-start">
          <TestSendInputField
            autoComplete="email"
            disabled={sendTest.isPending}
            error={toError}
            invalid={toInvalid}
            label="To email"
            onChange={(value) => {
              setToEmail(value);
              setToError(null);
              sendTest.reset();
            }}
            placeholder="you@example.com"
            ref={toInputRef}
            type="email"
            value={toEmail}
          />
          <TestSendInputField
            disabled={sendTest.isPending}
            error={subjectError}
            invalid={subjectError !== null}
            label="Subject"
            maxLength={MAX_TEST_SUBJECT_LENGTH}
            onChange={(value) => {
              setSubject(value);
              setSubjectError(null);
              sendTest.reset();
            }}
            placeholder={DEFAULT_TEST_SUBJECT}
            ref={subjectInputRef}
            type="text"
            value={subject}
          />
          <BusyButton
            busy={sendTest.isPending}
            busyLabel="Sending…"
            className="h-9 shrink-0 max-sm:h-11 max-sm:w-full max-sm:justify-center sm:mt-[1.625rem] pointer-coarse:h-11"
            type="submit"
            variant="primary"
          >
            <PaperPlaneTiltIcon aria-hidden="true" className="size-4" />
            {isSandbox ? "Send sandbox test" : "Send test email"}
          </BusyButton>
        </div>

        {isSandbox ? <TestSendSandboxNote /> : null}

        {apiErrorMessage === null ? null : (
          <TestSendApiError isSandbox={isSandbox} message={apiErrorMessage} />
        )}
      </form>
    </section>
  );
};

/**
 * Inline onboarding card shown when an Organization has not sent any
 * transactional emails yet (or immediately after sending a browser test email).
 */
export const TransactionalQuickstartCard = ({
  defaultProvider,
  domains,
  domainsFailed = false,
  domainsLoaded,
  domainsPending,
  onClearSent,
  onRetryPrerequisites,
  onSent,
  onViewInLog,
  organizationId,
  providersFailed,
  providersPending,
  retryingPrerequisites,
  sentTest,
}: {
  readonly defaultProvider: ProviderConnection | undefined;
  readonly domains: readonly SendingDomain[] | undefined;
  readonly domainsFailed?: boolean;
  readonly domainsLoaded: boolean;
  readonly domainsPending: boolean;
  readonly onClearSent: () => void;
  readonly onRetryPrerequisites: () => void;
  readonly onSent: (sent: SentTransactionalTest) => void;
  readonly onViewInLog: (messageId: TransactionalMessageId) => void;
  readonly organizationId: OrganizationId;
  readonly providersFailed: boolean;
  readonly providersPending: boolean;
  readonly retryingPrerequisites: boolean;
  readonly sentTest: SentTransactionalTest | null;
}) => (
  <div className="px-6 py-5 sm:px-8 sm:py-6">
    <TransactionalTestSendSection
      defaultProvider={defaultProvider}
      domains={domains}
      domainsFailed={domainsFailed}
      domainsLoaded={domainsLoaded}
      domainsPending={domainsPending}
      onClearSent={onClearSent}
      onRetryPrerequisites={onRetryPrerequisites}
      onSent={onSent}
      onViewInLog={onViewInLog}
      organizationId={organizationId}
      providersFailed={providersFailed}
      providersPending={providersPending}
      retryingPrerequisites={retryingPrerequisites}
      sentTest={sentTest}
    />

    <div className="flex min-w-0 flex-col gap-5">
      <div className="flex flex-col gap-1.5">
        <h2 className="font-display text-display-xs font-semibold text-kumo-strong">
          Send via HTTP API
        </h2>
        <p className="text-base leading-relaxed text-kumo-subtle">
          Send password resets, receipts, and account alerts directly over HTTP.
          Each message appears here with its delivery status and provider
          response.
        </p>
      </div>

      <TransactionalCurlBlock
        defaultFromEmail={defaultProvider?.from.email}
        organizationId={organizationId}
      />

      <div className="border-t border-kumo-hairline pt-4">
        <QuickstartLinks />
      </div>
    </div>
  </div>
);

/** Single-close dialog displaying the organization-scoped transactional API cURL quickstart. */
export const TransactionalQuickstartDialog = ({
  defaultFromEmail,
  finalFocus,
  onExited,
  onOpenChange,
  open,
  organizationId,
}: {
  readonly defaultFromEmail: string | undefined;
  readonly finalFocus: React.RefObject<HTMLElement | null>;
  readonly onExited: () => void;
  readonly onOpenChange: (open: boolean) => void;
  readonly open: boolean;
  readonly organizationId: OrganizationId;
}) => (
  <ActionDialog
    busy={false}
    description="Send one-to-one transactional emails from your backend with an API key."
    dismissLabel="Close"
    finalFocus={finalFocus}
    onExited={onExited}
    onOpenChange={onOpenChange}
    open={open}
    title="API quickstart"
  >
    <div className="flex min-w-0 flex-col gap-5">
      <TransactionalCurlBlock
        defaultFromEmail={defaultFromEmail}
        organizationId={organizationId}
      />
      <QuickstartLinks />
    </div>
  </ActionDialog>
);
