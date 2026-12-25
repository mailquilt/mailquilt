import { Banner, Button, Collapsible, Radio, Switch } from "@cloudflare/kumo";
import {
  DEFAULT_IMAP_FOLDER,
  MailAddress,
  MAX_CREDENTIAL_LENGTH,
  SendFailed,
  SmtpHost,
} from "@repo/domain";
import type {
  ImapSecurity,
  Organization,
  SmtpBounceMailbox,
  SmtpBounceMailboxInput,
  SmtpBounceMailboxVerifyInput,
  SmtpBouncePollResult,
  SmtpConnection,
} from "@repo/domain";
import { useForm, useStore } from "@tanstack/react-form";
import { Option, Redacted, Schema } from "effect";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";

import {
  isApiErrorTag,
  matchApiError,
  rateLimitedMessage,
  recentSignInMessage,
} from "../api-errors.ts";
import { formatCount, formatDateTime } from "../audience/format.ts";
import { PasswordField } from "../auth/password-field.tsx";
import {
  RecentSignInDisclosure,
  RecentSignInErrorBanner,
} from "../auth/recent-sign-in-notice.tsx";
import { SquareChip } from "../brand/quilt-block.tsx";
import { FormField } from "../forms/form-field.tsx";
import { submitForm } from "../forms/submit-form.ts";
import { ActionDialog, useDialog } from "../layout/action-dialog.tsx";
import { Breakable } from "../layout/breakable.tsx";
import { SettingsSection } from "../layout/settings-section.tsx";
import { useConfirmationToast } from "../layout/toast.tsx";
import { DoneLine } from "./provider-assistants.tsx";
import {
  usePollSmtpBounceMailbox,
  useRemoveSmtpBounceMailbox,
  useRemoveSmtpWebhookSecret,
  useSaveSmtpBounceMailbox,
  useSaveSmtpWebhookSecret,
  useVerifySmtpBounceMailbox,
} from "./providers-api.ts";

const MIN_SMTP_WEBHOOK_SECRET_LENGTH = 16;

const MAX_IMAP_FOLDER_LENGTH = 255;

const MAX_PORT = 65_535;

const WHOLE_NUMBER = /^\d+$/u;

const HEADER_SAFE_SECRET = /^[\u0020-\u007E]+$/u;

const FIELD =
  "w-full max-sm:h-11 max-sm:text-lg pointer-coarse:h-11 pointer-coarse:text-lg";

const USUAL_IMAP_PORT: Record<ImapSecurity, string> = {
  none: "143",
  starttls: "143",
  tls: "993",
};

const USUAL_IMAP_PORTS = new Set(Object.values(USUAL_IMAP_PORT));

const ENCRYPTION_OPTIONS = [
  {
    description: "Usually port 993. Your provider may call this SSL.",
    label: "TLS",
    value: "tls",
  },
  {
    description: "Usually port 143. Upgrades the connection before signing in.",
    label: "STARTTLS",
    value: "starttls",
  },
  {
    description: "Usually port 143. Only for a mailbox on your own network.",
    label: "None",
    value: "none",
  },
] as const satisfies readonly {
  description: string;
  label: string;
  value: ImapSecurity;
}[];

const ENCRYPTION_LABEL: Record<ImapSecurity, string> = {
  none: "Not encrypted",
  starttls: "STARTTLS",
  tls: "TLS",
};

const ImapSecurityValue = Schema.Literals(["tls", "starttls", "none"]);

const SignInChoiceSchema = Schema.Literals(["keep", "new"]);

const decodeSmtpHost = Schema.decodeUnknownOption(SmtpHost);

const decodeMailAddress = Schema.decodeUnknownOption(MailAddress);

const WEBHOOK_PAYLOAD_EXAMPLE = `{
  "events": [
    {
      "eventId": "evt_01h455vb4pex5vsknk084sn02r",
      "kind": "hard-bounce",
      "recipient": "alex@example.com",
      "messageId": "<abc123@mail.example.com>"
    }
  ]
}`;

const previewVerp = (returnPath: string) => {
  const trimmed = returnPath.trim();
  const at = trimmed.lastIndexOf("@");

  if (at <= 0 || at === trimmed.length - 1) {
    return trimmed;
  }

  const local = trimmed.slice(0, at);
  const plus = local.indexOf("+");
  const baseLocal = plus > 0 ? local.slice(0, plus) : local;
  const domain = trimmed.slice(at + 1);

  return `${baseLocal}+<token>@${domain}`;
};

const pollSummaryText = (result: typeof SmtpBouncePollResult.Type) => {
  const messagesLabel = result.processed === 1 ? "message" : "messages";
  const eventsLabel = result.recorded === 1 ? "event" : "events";

  const base =
    result.recorded === 0
      ? `No new bounces or complaints in ${formatCount(result.processed)} ${messagesLabel}.`
      : `Recorded ${formatCount(result.recorded)} ${eventsLabel} from ${formatCount(result.processed)} ${messagesLabel}.`;

  return result.hasMore ? `${base} More messages waiting.` : base;
};

const mailboxSubmitLabel = (pending: boolean, editing: boolean) => {
  if (pending) {
    return "Saving…";
  }

  return editing ? "Save changes" : "Save bounce mailbox";
};

const hostIssue = (value: string) =>
  Option.isNone(decodeSmtpHost(value))
    ? { message: "Enter a host name like imap.example.com, or an IP address." }
    : undefined;

const imapFolderIssue = (value: string) => {
  const trimmed = value.trim();

  if (trimmed === "") {
    return { message: "Enter an IMAP folder name." };
  }

  if (trimmed.length > MAX_IMAP_FOLDER_LENGTH) {
    return { message: `Use at most ${MAX_IMAP_FOLDER_LENGTH} characters.` };
  }

  if (
    trimmed.includes("\r") ||
    trimmed.includes("\n") ||
    trimmed.includes("\0")
  ) {
    return {
      message: "Folder names cannot contain line breaks or NUL characters.",
    };
  }
};

const portIssue = (value: string) => {
  const trimmed = value.trim();

  if (trimmed === "" || !WHOLE_NUMBER.test(trimmed)) {
    return { message: `Enter a port from 1 to ${MAX_PORT}.` };
  }

  const parsed = Number(trimmed);

  return parsed >= 1 && parsed <= MAX_PORT
    ? undefined
    : { message: `Enter a port from 1 to ${MAX_PORT}.` };
};

const credentialIssue = (value: string, missing: string, trim: boolean) => {
  const checked = trim ? value.trim() : value;

  if (checked.trim() === "") {
    return { message: missing };
  }

  return checked.length > MAX_CREDENTIAL_LENGTH
    ? { message: `Use at most ${MAX_CREDENTIAL_LENGTH} characters.` }
    : undefined;
};

const smtpWebhookSecretIssue = (value: string) => {
  const trimmed = value.trim();

  if (trimmed === "") {
    return { message: "Enter a signing secret." };
  }

  if (trimmed.length < MIN_SMTP_WEBHOOK_SECRET_LENGTH) {
    return {
      message: `Use at least ${MIN_SMTP_WEBHOOK_SECRET_LENGTH} characters.`,
    };
  }

  if (trimmed.length > MAX_CREDENTIAL_LENGTH) {
    return { message: `Use at most ${MAX_CREDENTIAL_LENGTH} characters.` };
  }

  return HEADER_SAFE_SECRET.test(trimmed)
    ? undefined
    : { message: "Use only printable ASCII characters without line breaks." };
};

const imapErrorText = (error: Error, action: string) => {
  if (error instanceof SendFailed) {
    return error.detail;
  }

  return matchApiError(error, {
    fallback:
      "Mailquilt couldn’t reach its server. Check your connection, then try again.",
    overrides: {
      BillingAccountReadOnly:
        "This organization is read-only. Pick a plan in Billing to manage the bounce mailbox.",
      CredentialsRequired:
        "Changing the host, port, or encryption requires entering the username and password again.",
      InsufficientRole:
        "Only an organization owner or admin can manage the bounce mailbox.",
      ProviderConnectionNotFound:
        "This connection no longer exists. Someone may have deleted it.",
      RateLimited: (failure) => rateLimitedMessage(failure),
      RecentSignInRequired: recentSignInMessage(action),
    },
  });
};

const webhookErrorText = (error: Error, action: string) =>
  matchApiError(error, {
    fallback:
      "Mailquilt couldn’t reach its server. Check your connection, then try again.",
    overrides: {
      BillingAccountReadOnly:
        "This organization is read-only. Pick a plan in Billing to manage the feedback webhook.",
      InsufficientRole:
        "Only an organization owner or admin can manage the feedback webhook.",
      ProviderConnectionNotFound:
        "This connection no longer exists. Someone may have deleted it.",
      RateLimited: (failure) => rateLimitedMessage(failure),
      RecentSignInRequired: recentSignInMessage(action),
    },
  });

const SmtpBounceErrorBanner = ({
  error,
  message,
}: {
  readonly error: Error;
  readonly message: string;
}) =>
  isApiErrorTag(error, "RecentSignInRequired") ? (
    <RecentSignInErrorBanner message={message} />
  ) : (
    <Banner role="alert" title={message} variant="error" />
  );

interface BounceMailboxFormValues {
  readonly folder: string;
  readonly host: string;
  readonly password: string;
  readonly port: string;
  readonly returnPath: string;
  readonly security: ImapSecurity;
  readonly signIn: "keep" | "new";
  readonly useVerp: boolean;
  readonly username: string;
}

const hasServerChanged = (
  mailbox: SmtpBounceMailbox | null,
  values: Pick<BounceMailboxFormValues, "host" | "port" | "security">
) => {
  if (mailbox === null) {
    return false;
  }

  return (
    values.host.trim() !== mailbox.host ||
    Number(values.port.trim()) !== mailbox.port ||
    values.security !== mailbox.security
  );
};

const buildVerifyPayload = (values: BounceMailboxFormValues) => {
  const host = decodeSmtpHost(values.host);

  if (Option.isNone(host)) {
    return { error: "Enter a valid IMAP host name first." } as const;
  }

  if (portIssue(values.port) !== undefined) {
    return { error: "Enter a valid IMAP port first." } as const;
  }

  const username = values.username.trim();

  if (username === "" || values.password.trim() === "") {
    return { error: "Enter your username and password first." } as const;
  }

  if (username.length > MAX_CREDENTIAL_LENGTH) {
    return {
      error: `Use at most ${MAX_CREDENTIAL_LENGTH} characters for the username.`,
    } as const;
  }

  if (values.password.length > MAX_CREDENTIAL_LENGTH) {
    return {
      error: `Use at most ${MAX_CREDENTIAL_LENGTH} characters for the password.`,
    } as const;
  }

  if (imapFolderIssue(values.folder) !== undefined) {
    return { error: "Enter a valid IMAP folder name first." } as const;
  }

  const payload = {
    credentials: {
      password: Redacted.make(values.password),
      username: Redacted.make(username),
    },
    folder: values.folder.trim(),
    host: host.value,
    port: Number(values.port.trim()),
    security: values.security,
  } satisfies typeof SmtpBounceMailboxVerifyInput.Type;

  return { payload } as const;
};

const buildSavePayload = (
  mailbox: SmtpBounceMailbox | null,
  values: BounceMailboxFormValues
) => {
  const trimmedReturnPath = values.returnPath.trim();

  const needsCredentials =
    mailbox === null ||
    hasServerChanged(mailbox, values) ||
    values.signIn === "new";

  const base = {
    folder: values.folder.trim(),
    host: values.host.trim(),
    port: Number(values.port.trim()),
    returnPath: trimmedReturnPath === "" ? null : trimmedReturnPath,
    security: values.security,
    useVerp: trimmedReturnPath !== "" && values.useVerp,
  };

  if (needsCredentials) {
    return {
      ...base,
      credentials: {
        password: Redacted.make(values.password),
        username: Redacted.make(values.username.trim()),
      },
    } satisfies typeof SmtpBounceMailboxInput.Type;
  }

  return base satisfies typeof SmtpBounceMailboxInput.Type;
};

const DashedSlot = ({ danger = false }: { danger?: boolean }) => (
  <span aria-hidden="true" className="flex h-lh shrink-0 items-center">
    <span
      className={`size-4 rounded-xs border border-dashed ${
        danger ? "border-kumo-danger" : "border-(--mq-logo-slot)"
      }`}
    />
  </span>
);

const VerpSwitchRow = ({
  checked,
  onCheckedChange,
  returnPath,
}: {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  returnPath: string;
}) => {
  const verpSwitchId = useId();
  const verpLabelId = useId();
  const verpDescId = useId();
  const trimmedReturnPath = returnPath.trim();
  const hasReturnPath = trimmedReturnPath !== "";

  return (
    <div className="rounded-xl bg-kumo-base px-4 ring ring-kumo-hairline">
      <div className="flex items-start justify-between gap-4 py-3.5">
        <div className="min-w-0 flex-1">
          <label
            className="block text-sm font-medium text-kumo-strong"
            htmlFor={verpSwitchId}
            id={verpLabelId}
          >
            Unique bounce address per email (VERP)
          </label>
          <p
            className="mt-1 text-sm text-pretty text-kumo-subtle"
            id={verpDescId}
          >
            {hasReturnPath ? (
              <>
                Sends each email with a tagged return path like{" "}
                <span className="mq-inline-mono text-kumo-strong">
                  {previewVerp(trimmedReturnPath)}
                </span>{" "}
                so bounces still match if a server rewrites headers. Requires
                plus-addressing on your mailbox.
              </>
            ) : (
              "Enter a return path above to enable per-email VERP addresses. Requires plus-addressing on your mailbox."
            )}
          </p>
        </div>
        <div className="shrink-0 pt-0.5">
          <Switch
            aria-describedby={verpDescId}
            aria-labelledby={verpLabelId}
            checked={hasReturnPath && checked}
            disabled={!hasReturnPath}
            id={verpSwitchId}
            onCheckedChange={onCheckedChange}
          />
        </div>
      </div>
    </div>
  );
};

const MailboxVerifyAction = ({
  connection,
  organization,
  values,
}: {
  connection: SmtpConnection;
  organization: Organization;
  values: BounceMailboxFormValues;
}) => {
  const verify = useVerifySmtpBounceMailbox(organization.id, connection.id);
  const [verifyError, setVerifyError] = useState<string>();
  const [verifiedSummary, setVerifiedSummary] = useState<string>();

  const verifyResetKey = JSON.stringify([
    values.host,
    values.port,
    values.security,
    values.folder,
    values.username,
    values.password,
  ]);

  const currentResetKey = useRef(verifyResetKey);
  const lastResetKey = useRef(verifyResetKey);
  const requestSequence = useRef(0);
  const { isPending: verifyPending, reset: resetVerify } = verify;

  useLayoutEffect(() => {
    currentResetKey.current = verifyResetKey;
  }, [verifyResetKey]);

  useEffect(() => {
    if (lastResetKey.current !== verifyResetKey) {
      lastResetKey.current = verifyResetKey;
      requestSequence.current += 1;
      setVerifyError(undefined);
      setVerifiedSummary(undefined);

      if (!verifyPending) {
        resetVerify();
      }
    }
  }, [resetVerify, verifyPending, verifyResetKey]);

  const handleVerify = () => {
    if (verify.isPending) {
      return;
    }

    const prepared = buildVerifyPayload(values);

    if ("error" in prepared) {
      setVerifyError(prepared.error);
      setVerifiedSummary(undefined);

      return;
    }

    setVerifyError(undefined);
    setVerifiedSummary(undefined);

    const startedResetKey = verifyResetKey;
    const startedSequence = requestSequence.current + 1;
    requestSequence.current = startedSequence;

    verify.mutate(prepared.payload, {
      onError: (error) => {
        if (
          startedSequence !== requestSequence.current ||
          startedResetKey !== currentResetKey.current
        ) {
          return;
        }

        setVerifyError(imapErrorText(error, "Checking the bounce mailbox"));
      },
      onSuccess: (inspection) => {
        if (
          startedSequence !== requestSequence.current ||
          startedResetKey !== currentResetKey.current
        ) {
          return;
        }

        const messageLabel =
          inspection.messageCount === 1 ? "message" : "messages";

        setVerifiedSummary(
          `Connected to ${inspection.folder} (${formatCount(inspection.messageCount)} ${messageLabel})`
        );
      },
    });
  };

  return (
    <div className="flex flex-col items-start gap-2.5">
      <Button
        aria-disabled={verify.isPending || undefined}
        onClick={handleVerify}
        size="sm"
        type="button"
        variant="secondary"
      >
        {verify.isPending ? "Checking mailbox…" : "Verify mailbox"}
      </Button>
      {verifiedSummary === undefined ? null : (
        <DoneLine>{verifiedSummary}</DoneLine>
      )}
      {verifyError === undefined ? null : (
        <Banner
          className="w-full"
          description={verifyError}
          role="alert"
          title="IMAP check failed"
          variant="error"
        />
      )}
    </div>
  );
};

const BounceMailboxForm = ({
  connection,
  mailbox,
  onCancel,
  onSaved,
  organization,
}: {
  connection: SmtpConnection;
  mailbox: SmtpBounceMailbox | null;
  onCancel: () => void;
  onSaved: () => void;
  organization: Organization;
}) => {
  const editing = mailbox !== null;
  const save = useSaveSmtpBounceMailbox(organization.id, connection.id);
  const confirmations = useConfirmationToast();
  const hostInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    hostInputRef.current?.focus();
  }, []);

  const defaultValues: BounceMailboxFormValues = {
    folder: mailbox?.folder ?? DEFAULT_IMAP_FOLDER,
    host: mailbox?.host ?? "",
    password: "",
    port: mailbox === null ? USUAL_IMAP_PORT.tls : String(mailbox.port),
    returnPath: mailbox?.returnPath ?? "",
    security: mailbox?.security ?? "tls",
    signIn: editing ? "keep" : "new",
    useVerp: mailbox?.useVerp ?? false,
    username: "",
  };

  const form = useForm({
    defaultValues,
    onSubmit: ({ value }) => {
      if (save.isPending) {
        return;
      }

      save.mutate(buildSavePayload(mailbox, value), {
        onSuccess: () => {
          confirmations.add({
            title: editing
              ? "Saved bounce mailbox settings"
              : "Bounce mailbox configured",
          });
          onSaved();
        },
      });
    },
  });

  const watched = useStore(form.store, (state) => state.values);
  const serverChanged = hasServerChanged(mailbox, watched);
  const effectiveSignIn = !editing || serverChanged ? "new" : watched.signIn;

  return (
    <form
      className="flex flex-col gap-5 rounded-xl bg-kumo-elevated px-4 py-3.5 ring ring-kumo-hairline"
      noValidate
      onSubmit={(event) => submitForm(event, form)}
    >
      <div className="grid grid-cols-[minmax(0,1fr)_6.5rem] gap-3">
        <form.Field
          name="host"
          validators={{ onSubmit: ({ value }) => hostIssue(value) }}
        >
          {(field) => (
            <FormField
              autoComplete="off"
              className={FIELD}
              field={field}
              label="Host"
              placeholder="imap.example.com"
              ref={hostInputRef}
              required
              size="base"
            />
          )}
        </form.Field>
        <form.Field
          name="port"
          validators={{ onSubmit: ({ value }) => portIssue(value) }}
        >
          {(field) => (
            <FormField
              autoComplete="off"
              className={FIELD}
              field={field}
              inputMode="numeric"
              label="Port"
              required
              size="base"
            />
          )}
        </form.Field>
      </div>

      <form.Field name="security">
        {(field) => (
          <Radio.Group
            appearance="card"
            controlPosition="start"
            legend="Encryption"
            name={field.name}
            onValueChange={(nextValue) => {
              const nextSecurity =
                Schema.decodeUnknownSync(ImapSecurityValue)(nextValue);

              field.handleChange(nextSecurity);

              const currentPort = form.getFieldValue("port").trim();

              if (currentPort === "" || USUAL_IMAP_PORTS.has(currentPort)) {
                form.setFieldValue("port", USUAL_IMAP_PORT[nextSecurity]);
              }
            }}
            value={field.state.value}
          >
            {ENCRYPTION_OPTIONS.map((option) => (
              <Radio.Item
                description={option.description}
                key={option.value}
                label={option.label}
                value={option.value}
              />
            ))}
          </Radio.Group>
        )}
      </form.Field>

      {editing ? (
        <form.Field name="signIn">
          {(field) => (
            <Radio.Group
              appearance="card"
              controlPosition="start"
              legend="Sign-in"
              name={field.name}
              onValueChange={(nextValue) => {
                if (serverChanged) {
                  return;
                }

                field.handleChange(
                  Schema.decodeUnknownSync(SignInChoiceSchema)(nextValue)
                );
              }}
              value={effectiveSignIn}
            >
              <Radio.Item
                description="Changing the host, port, or encryption requires entering them again."
                disabled={serverChanged}
                label="Keep the saved username and password"
                value="keep"
              />
              <Radio.Item
                description="Updates sign-in without losing your mailbox position."
                label="Enter a new username and password"
                value="new"
              />
            </Radio.Group>
          )}
        </form.Field>
      ) : null}

      {effectiveSignIn === "new" ? (
        <>
          <form.Field
            name="username"
            validators={{
              onSubmit: ({ value }) =>
                effectiveSignIn === "new"
                  ? credentialIssue(value, "Enter the username.", true)
                  : undefined,
            }}
          >
            {(field) => (
              <FormField
                autoComplete="username"
                className={FIELD}
                field={field}
                label="Username"
                placeholder="bounces@example.com"
                required
                size="base"
              />
            )}
          </form.Field>
          <form.Field
            name="password"
            validators={{
              onSubmit: ({ value }) =>
                effectiveSignIn === "new"
                  ? credentialIssue(value, "Enter the password.", false)
                  : undefined,
            }}
          >
            {(field) => (
              <PasswordField
                autoComplete="new-password"
                className={FIELD}
                description="Stored encrypted. Mailquilt never shows it again, not even to you."
                field={field}
                label="Password"
                size="base"
              />
            )}
          </form.Field>
        </>
      ) : null}

      <form.Field
        name="folder"
        validators={{ onSubmit: ({ value }) => imapFolderIssue(value) }}
      >
        {(field) => (
          <FormField
            autoComplete="off"
            className={FIELD}
            description={
              editing
                ? "Changing the folder starts checking from the latest message in that folder."
                : undefined
            }
            field={field}
            label="Folder"
            required
            size="base"
          />
        )}
      </form.Field>

      <form.Field
        name="returnPath"
        validators={{
          onSubmit: ({ value }) =>
            value.trim() !== "" && Option.isNone(decodeMailAddress(value))
              ? { message: "Enter an email address like bounces@example.com." }
              : undefined,
        }}
      >
        {(field) => (
          <FormField
            autoComplete="email"
            className={FIELD}
            description="Sets the envelope sender so bounces route into this mailbox."
            field={field}
            label="Return path (optional)"
            placeholder="bounces@example.com"
            size="base"
          />
        )}
      </form.Field>

      <form.Field name="useVerp">
        {(field) => (
          <VerpSwitchRow
            checked={field.state.value}
            onCheckedChange={(checked) => field.handleChange(checked)}
            returnPath={watched.returnPath}
          />
        )}
      </form.Field>

      {effectiveSignIn === "new" ? (
        <MailboxVerifyAction
          connection={connection}
          organization={organization}
          values={watched}
        />
      ) : null}

      <RecentSignInDisclosure action="Saving the bounce mailbox" />

      {save.isError ? (
        <SmtpBounceErrorBanner
          error={save.error}
          message={imapErrorText(save.error, "Saving the bounce mailbox")}
        />
      ) : null}

      <div className="mq-form-end">
        <Button onClick={onCancel} type="button" variant="secondary">
          Cancel
        </Button>
        <Button aria-busy={save.isPending} type="submit" variant="primary">
          {mailboxSubmitLabel(save.isPending, editing)}
        </Button>
      </div>
    </form>
  );
};

const BounceMailboxSection = ({
  connection,
  organization,
}: {
  connection: SmtpConnection;
  organization: Organization;
}) => {
  const mailbox = connection.bounceMailbox;
  const [mode, setMode] = useState<"view" | "setup" | "edit">("view");

  const [removeTarget, setRemoveTarget] = useState<{
    readonly folder: string;
    readonly host: string;
  } | null>(null);

  const mailboxSectionRef = useRef<HTMLDivElement>(null);
  const removeButtonRef = useRef<HTMLButtonElement>(null);
  const dialogFinalFocusRef = useRef<HTMLElement | null>(null);
  const removingMailbox = useDialog();
  const removeFormId = useId();
  const poll = usePollSmtpBounceMailbox(organization.id, connection.id);
  const remove = useRemoveSmtpBounceMailbox(organization.id, connection.id);
  const confirmations = useConfirmationToast();

  const returnFocus = () => {
    mailboxSectionRef.current?.focus();
  };

  const handlePoll = () => {
    if (poll.isPending || mailbox === null) {
      return;
    }

    poll.mutate(undefined, {
      onSuccess: (result) => {
        confirmations.add({
          description: pollSummaryText(result),
          title: `Checked ${mailbox.folder}`,
        });
      },
    });
  };

  const handleRemove = async () => {
    if (remove.isPending) {
      return;
    }

    const removed = await remove
      .mutateAsync()
      .then(() => true)
      .catch(() => false);

    if (removed) {
      poll.reset();
      dialogFinalFocusRef.current = mailboxSectionRef.current;
      removingMailbox.setOpen(false);
      setMode("view");
      confirmations.add({ title: "Removed bounce mailbox" });
    }
  };

  const dialogFolder = mailbox?.folder ?? removeTarget?.folder ?? "this folder";
  const dialogHost = mailbox?.host ?? removeTarget?.host ?? "this server";

  const content = () => {
    if (mode === "setup" || mode === "edit") {
      return (
        <BounceMailboxForm
          connection={connection}
          key={`${mode}-${mailbox === null ? "new" : "existing"}`}
          mailbox={mode === "edit" ? mailbox : null}
          onCancel={() => {
            setMode("view");
            returnFocus();
          }}
          onSaved={() => {
            poll.reset();
            setMode("view");
            returnFocus();
          }}
          organization={organization}
        />
      );
    }

    if (mailbox === null) {
      return (
        <div className="flex flex-col items-start gap-3 rounded-xl border border-dashed border-(--mq-logo-slot) px-4 py-3.5">
          <div className="flex flex-col gap-1">
            <span className="flex items-start gap-2 text-sm font-medium text-kumo-strong">
              <DashedSlot />
              <span>No bounce mailbox configured</span>
            </span>
            <p className="text-sm text-pretty text-kumo-subtle">
              Add your IMAP server and folder to start collecting bounces and
              complaint reports.
            </p>
          </div>
          <Button
            onClick={() => setMode("setup")}
            size="sm"
            type="button"
            variant="secondary"
          >
            Set up bounce mailbox
          </Button>
        </div>
      );
    }

    const failing = mailbox.consecutiveFailures > 0;
    const failureLabel = mailbox.consecutiveFailures === 1 ? "check" : "checks";

    return (
      <div className="flex flex-col gap-3.5 rounded-xl bg-kumo-elevated px-4 py-3.5 ring ring-kumo-hairline">
        <div className="flex flex-wrap items-center justify-between gap-2">
          {failing ? (
            <span className="flex items-start gap-2 text-sm font-medium text-kumo-strong">
              <DashedSlot danger />
              <span>Bounce mailbox needs attention</span>
            </span>
          ) : (
            <DoneLine>
              Polling <Breakable value={mailbox.folder} /> on{" "}
              <Breakable value={mailbox.host} />
            </DoneLine>
          )}
          {failing ? (
            <SquareChip tone="danger">
              {formatCount(mailbox.consecutiveFailures)} failed {failureLabel}
            </SquareChip>
          ) : null}
        </div>

        {failing && mailbox.lastError !== null ? (
          <Banner
            description="Use Edit settings to update credentials without losing your mailbox position."
            role="alert"
            title={mailbox.lastError}
            variant="error"
          />
        ) : null}

        <dl className="grid grid-cols-[7rem_minmax(0,1fr)] gap-x-4 gap-y-2 border-t border-kumo-hairline pt-3 text-sm max-sm:grid-cols-1 max-sm:gap-y-0.5">
          <dt className="text-kumo-subtle">Server</dt>
          <dd className="text-kumo-strong max-sm:mb-2.5 max-sm:last:mb-0">
            <Breakable value={`${mailbox.host}:${mailbox.port}`} />,{" "}
            {ENCRYPTION_LABEL[mailbox.security]}
          </dd>
          <dt className="text-kumo-subtle">Folder</dt>
          <dd className="text-kumo-strong max-sm:mb-2.5 max-sm:last:mb-0">
            <Breakable value={mailbox.folder} />
          </dd>
          <dt className="text-kumo-subtle">Return path</dt>
          <dd className="text-kumo-strong max-sm:mb-2.5 max-sm:last:mb-0">
            {mailbox.returnPath === null ? (
              "Connection from address"
            ) : (
              <>
                <Breakable value={mailbox.returnPath} />
                {mailbox.useVerp ? " (VERP on)" : ""}
              </>
            )}
          </dd>
          <dt className="text-kumo-subtle">Last checked</dt>
          <dd className="text-kumo-strong max-sm:mb-2.5 max-sm:last:mb-0">
            {mailbox.lastPolledAt === null
              ? "Not checked yet"
              : formatDateTime(mailbox.lastPolledAt)}
          </dd>
        </dl>

        {poll.isError ? (
          <SmtpBounceErrorBanner
            error={poll.error}
            message={imapErrorText(poll.error, "Checking the bounce mailbox")}
          />
        ) : null}

        <div className="flex flex-wrap items-center gap-2 pt-1">
          <Button
            aria-disabled={poll.isPending || undefined}
            onClick={handlePoll}
            size="sm"
            type="button"
            variant="secondary"
          >
            {poll.isPending ? "Checking…" : "Check now"}
          </Button>
          <Button
            onClick={() => {
              poll.reset();
              setMode("edit");
            }}
            size="sm"
            type="button"
            variant="secondary"
          >
            Edit settings
          </Button>
          <Button
            className="sm:ml-auto"
            onClick={() => {
              dialogFinalFocusRef.current = removeButtonRef.current;
              setRemoveTarget({ folder: mailbox.folder, host: mailbox.host });
              removingMailbox.setOpen(true);
            }}
            ref={removeButtonRef}
            size="sm"
            type="button"
            variant="secondary-destructive"
          >
            Remove<span className="sr-only"> bounce mailbox</span>
          </Button>
        </div>
      </div>
    );
  };

  return (
    <SettingsSection
      about="Checks a dedicated IMAP folder every 2 minutes for bounce messages and spam complaint reports. Best for self-hosted mail servers where you control the return path; hosted SMTP relays work better through their native provider."
      title="Bounce mailbox"
    >
      <div
        className="rounded-sm outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-kumo-focus"
        ref={mailboxSectionRef}
        tabIndex={-1}
      >
        {content()}
      </div>
      <ActionDialog
        actionLabel="Remove mailbox"
        busy={remove.isPending}
        description={`Mailquilt will stop polling ${dialogFolder} on ${dialogHost} and delete its saved IMAP credentials. Existing bounce counts and Suppressions stay intact.`}
        destructive
        finalFocus={dialogFinalFocusRef}
        formId={removeFormId}
        key={removingMailbox.key}
        onExited={() => {
          remove.reset();
          removingMailbox.handleExited();
        }}
        onOpenChange={removingMailbox.handleOpenChange}
        open={removingMailbox.open}
        title="Remove bounce mailbox?"
      >
        <form
          className="flex flex-col gap-3"
          id={removeFormId}
          onSubmit={(event) => {
            event.preventDefault();
            handleRemove();
          }}
        >
          <RecentSignInDisclosure action="Removing the bounce mailbox" />
          {remove.isError ? (
            <SmtpBounceErrorBanner
              error={remove.error}
              message={imapErrorText(
                remove.error,
                "Removing the bounce mailbox"
              )}
            />
          ) : null}
        </form>
      </ActionDialog>
    </SettingsSection>
  );
};

// WARNING: plain <pre> avoids bundling Shiki syntax highlighting for a small static webhook example.
const WebhookPayloadCollapsible = () => (
  <Collapsible>
    <Collapsible.DefaultTrigger>
      Payload and signature format
    </Collapsible.DefaultTrigger>
    <Collapsible.DefaultPanel>
      <div className="flex flex-col gap-2.5 pt-2 text-sm text-kumo-subtle">
        <p className="text-pretty">
          Send a <span className="mq-inline-mono text-kumo-strong">POST</span>{" "}
          request with{" "}
          <span className="mq-inline-mono text-kumo-strong">
            x-mailquilt-timestamp
          </span>{" "}
          (Unix seconds, within 15 minutes) and{" "}
          <span className="mq-inline-mono text-kumo-strong">
            x-mailquilt-signature
          </span>{" "}
          (<span className="mq-inline-mono text-kumo-strong">v1=</span> followed
          by the HMAC-SHA256 hex digest of{" "}
          <span className="mq-inline-mono text-kumo-strong">
            {"<timestamp>.<rawBody>"}
          </span>
          ).
        </p>
        <pre className="overflow-x-auto rounded-lg bg-kumo-base px-3.5 py-3 font-mono text-xs text-kumo-strong ring ring-kumo-hairline">
          {WEBHOOK_PAYLOAD_EXAMPLE}
        </pre>
      </div>
    </Collapsible.DefaultPanel>
  </Collapsible>
);

const WEBHOOK_SECRET_BYTE_LENGTH = 24;

const generateWebhookSecret = () => {
  const bytes = new Uint8Array(WEBHOOK_SECRET_BYTE_LENGTH);

  crypto.getRandomValues(bytes);

  return [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
};

const COPY_SECRET_RESET_MS = 2000;

/**
 * Action row below user-supplied webhook signing secret fields (SMTP and
 * Postmark) that generates a 48-character random hex secret and offers a
 * one-click copy so it can be pasted into the sending service.
 */
export const GenerateSecretAction = ({
  onGenerate,
  value,
}: {
  readonly onGenerate: (secret: string) => void;
  readonly value: string;
}) => {
  const toasts = useConfirmationToast();
  const [copied, setCopied] = useState(false);
  const resetTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearResetTimer = () => {
    if (resetTimer.current !== null) {
      clearTimeout(resetTimer.current);
      resetTimer.current = null;
    }
  };

  useEffect(
    () => () => {
      if (resetTimer.current !== null) {
        clearTimeout(resetTimer.current);
        resetTimer.current = null;
      }
    },
    []
  );

  const handleCopy = async () => {
    const trimmed = value.trim();

    if (trimmed === "") {
      return;
    }

    // WARNING: a page served over plain http, as a self-hosted install reached by its LAN address can be, has no clipboard, so a copy can fail.
    try {
      await navigator.clipboard.writeText(trimmed);
      setCopied(true);
      clearResetTimer();
      resetTimer.current = setTimeout(() => {
        resetTimer.current = null;
        setCopied(false);
      }, COPY_SECRET_RESET_MS);
      toasts.add({ title: "Copied the webhook signing secret" });
    } catch {
      clearResetTimer();
      setCopied(false);
      toasts.add({
        description: "Reveal the secret, select it, and copy it from there.",
        title: "Couldn’t copy the webhook signing secret",
      });
    }
  };

  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button
        className="min-h-7"
        onClick={() => {
          clearResetTimer();
          setCopied(false);
          onGenerate(generateWebhookSecret());
        }}
        size="sm"
        type="button"
        variant="secondary"
      >
        Generate secret
      </Button>
      {value.trim() === "" ? null : (
        <Button
          className="min-h-7"
          onClick={handleCopy}
          size="sm"
          type="button"
          variant="secondary"
        >
          {copied ? "Copied" : "Copy secret"}
        </Button>
      )}
    </div>
  );
};

const WebhookSecretForm = ({
  connection,
  onCancel,
  onSaved,
  organization,
  rotating,
}: {
  connection: SmtpConnection;
  onCancel: () => void;
  onSaved: () => void;
  organization: Organization;
  rotating: boolean;
}) => {
  const saveSecret = useSaveSmtpWebhookSecret(organization.id, connection.id);
  const confirmations = useConfirmationToast();
  const secretInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    secretInputRef.current?.focus();
  }, []);

  const form = useForm({
    defaultValues: { signingSecret: "" },
    onSubmit: ({ formApi, value }) => {
      if (saveSecret.isPending) {
        return;
      }

      saveSecret.mutate(Redacted.make(value.signingSecret.trim()), {
        onSuccess: () => {
          formApi.reset();
          confirmations.add({
            title: rotating
              ? "Rotated webhook signing secret"
              : "Saved webhook signing secret",
          });
          onSaved();
        },
      });
    },
  });

  const submitLabel = rotating ? "Save new secret" : "Save signing secret";

  return (
    <form
      className="flex flex-col gap-3"
      noValidate
      onSubmit={(event) => submitForm(event, form)}
    >
      <form.Field
        name="signingSecret"
        validators={{
          onSubmit: ({ value }) => smtpWebhookSecretIssue(value),
        }}
      >
        {(field) => (
          <div className="flex flex-col gap-2">
            <PasswordField
              autoComplete="new-password"
              className={FIELD}
              description={
                rotating
                  ? "At least 16 printable ASCII characters. The current secret stops working as soon as you save a new one."
                  : "At least 16 printable ASCII characters. Mailquilt verifies every request’s HMAC-SHA256 signature and 15-minute timestamp window."
              }
              field={field}
              label={rotating ? "New signing secret" : "Signing secret"}
              ref={secretInputRef}
              size="base"
            />
            <GenerateSecretAction
              onGenerate={(secret) => field.handleChange(secret)}
              value={String(field.state.value ?? "")}
            />
          </div>
        )}
      </form.Field>
      <RecentSignInDisclosure action="Saving the webhook signing secret" />
      {saveSecret.isError ? (
        <SmtpBounceErrorBanner
          error={saveSecret.error}
          message={webhookErrorText(
            saveSecret.error,
            "Saving the webhook signing secret"
          )}
        />
      ) : null}
      <div className="mq-form-end">
        <Button onClick={onCancel} type="button" variant="secondary">
          Cancel
        </Button>
        <Button
          aria-busy={saveSecret.isPending}
          type="submit"
          variant="primary"
        >
          {saveSecret.isPending ? "Saving…" : submitLabel}
        </Button>
      </div>
    </form>
  );
};

const FeedbackWebhookSection = ({
  address,
  connection,
  organization,
}: {
  address: React.ReactNode;
  connection: SmtpConnection;
  organization: Organization;
}) => {
  const [mode, setMode] = useState<"view" | "setup" | "rotate">("view");
  const webhookSectionRef = useRef<HTMLDivElement>(null);
  const removeButtonRef = useRef<HTMLButtonElement>(null);
  const dialogFinalFocusRef = useRef<HTMLElement | null>(null);
  const removingWebhook = useDialog();
  const removeFormId = useId();
  const remove = useRemoveSmtpWebhookSecret(organization.id, connection.id);
  const confirmations = useConfirmationToast();

  const returnFocus = () => {
    webhookSectionRef.current?.focus();
  };

  const handleRemove = async () => {
    if (remove.isPending) {
      return;
    }

    const removed = await remove
      .mutateAsync()
      .then(() => true)
      .catch(() => false);

    if (removed) {
      dialogFinalFocusRef.current = webhookSectionRef.current;
      removingWebhook.setOpen(false);
      setMode("view");
      confirmations.add({ title: "Removed webhook signing secret" });
    }
  };

  const content = () => {
    if (!connection.webhookConfigured && mode === "view") {
      return (
        <div className="flex flex-col items-start gap-3 rounded-xl border border-dashed border-(--mq-logo-slot) px-4 py-3.5">
          <div className="flex flex-col gap-1">
            <span className="flex items-start gap-2 text-sm font-medium text-kumo-strong">
              <DashedSlot />
              <span>No feedback webhook configured</span>
            </span>
            <p className="text-sm text-pretty text-kumo-subtle">
              Reveal this connection’s notifications address and save a signing
              secret to accept signed posts.
            </p>
          </div>
          <Button
            onClick={() => setMode("setup")}
            size="sm"
            type="button"
            variant="secondary"
          >
            Set up webhook
          </Button>
        </div>
      );
    }

    if (!connection.webhookConfigured) {
      return (
        <div className="flex flex-col gap-4 rounded-xl bg-kumo-elevated px-4 py-3.5 ring ring-kumo-hairline">
          {address}
          <WebhookSecretForm
            connection={connection}
            key="setup"
            onCancel={() => {
              setMode("view");
              returnFocus();
            }}
            onSaved={() => {
              setMode("view");
              returnFocus();
            }}
            organization={organization}
            rotating={false}
          />
          <WebhookPayloadCollapsible />
        </div>
      );
    }

    return (
      <div className="flex flex-col gap-3.5 rounded-xl bg-kumo-elevated px-4 py-3.5 ring ring-kumo-hairline">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <DoneLine>Feedback webhook configured</DoneLine>
          <SquareChip>HMAC-SHA256 verified</SquareChip>
        </div>
        {address}
        {mode === "rotate" ? (
          <WebhookSecretForm
            connection={connection}
            key="rotate"
            onCancel={() => {
              setMode("view");
              returnFocus();
            }}
            onSaved={() => {
              setMode("view");
              returnFocus();
            }}
            organization={organization}
            rotating
          />
        ) : (
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <Button
              onClick={() => setMode("rotate")}
              size="sm"
              type="button"
              variant="secondary"
            >
              Rotate secret
            </Button>
            <Button
              className="sm:ml-auto"
              onClick={() => {
                dialogFinalFocusRef.current = removeButtonRef.current;
                removingWebhook.setOpen(true);
              }}
              ref={removeButtonRef}
              size="sm"
              type="button"
              variant="secondary-destructive"
            >
              Remove<span className="sr-only"> feedback webhook</span>
            </Button>
          </div>
        )}
        <WebhookPayloadCollapsible />
      </div>
    );
  };

  return (
    <SettingsSection
      about="For mail servers or relay scripts that post signed bounce and complaint JSON directly to Mailquilt."
      title="Feedback webhook"
    >
      <div
        className="rounded-sm outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-kumo-focus"
        ref={webhookSectionRef}
        tabIndex={-1}
      >
        {content()}
      </div>
      <ActionDialog
        actionLabel="Remove secret"
        busy={remove.isPending}
        description="Signed webhook posts for this SMTP connection will be rejected until you save a new signing secret. Existing bounce counts and Suppressions stay intact."
        destructive
        finalFocus={dialogFinalFocusRef}
        formId={removeFormId}
        key={removingWebhook.key}
        onExited={() => {
          remove.reset();
          removingWebhook.handleExited();
        }}
        onOpenChange={removingWebhook.handleOpenChange}
        open={removingWebhook.open}
        title="Remove webhook signing secret?"
      >
        <form
          className="flex flex-col gap-3"
          id={removeFormId}
          onSubmit={(event) => {
            event.preventDefault();
            handleRemove();
          }}
        >
          <RecentSignInDisclosure action="Removing the webhook signing secret" />
          {remove.isError ? (
            <SmtpBounceErrorBanner
              error={remove.error}
              message={webhookErrorText(
                remove.error,
                "Removing the webhook signing secret"
              )}
            />
          ) : null}
        </form>
      </ActionDialog>
    </SettingsSection>
  );
};

/**
 * Configures delayed bounce and spam complaint collection for an SMTP
 * connection: an IMAP bounce mailbox polled every 2 minutes and an optional
 * HMAC-SHA256 feedback webhook.
 */
export const SmtpBouncesSection = ({
  address,
  connection,
  organization,
}: {
  address: React.ReactNode;
  connection: SmtpConnection;
  organization: Organization;
}) => (
  <div className="flex flex-col">
    <BounceMailboxSection connection={connection} organization={organization} />
    <FeedbackWebhookSection
      address={address}
      connection={connection}
      organization={organization}
    />
  </div>
);
