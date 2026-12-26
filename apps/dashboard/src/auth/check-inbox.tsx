import { Link, LinkButton } from "@cloudflare/kumo";
import { VERIFICATION_EMAIL_SUBJECT } from "@repo/domain";
import { useCallback, useEffect, useRef, useState } from "react";

import { AuthHeading } from "../layout/auth-layout.tsx";
import { BusyButton } from "../layout/busy-button.tsx";
import { SendLinkForm } from "./send-link-form.tsx";
import {
  LINK_NOT_SENT_MESSAGE,
  LINK_SENT_MESSAGE,
  SEND_LINK_LABEL,
  useSendVerificationLink,
} from "./send-verification-link.ts";
import {
  TURNSTILE_REQUIRED_MESSAGE,
  TurnstileWidget,
} from "./turnstile-widget.tsx";

/** Better Auth allows 3 verification emails a minute per IP; one a minute keeps well inside it. */
export const RESEND_COOLDOWN_SECONDS = 60;

const VERIFICATION_EMAIL_STORAGE_KEY = "mailquilt.verificationEmail";

/** Reads the remembered verification email from sessionStorage, if available. */
export const readVerificationEmail = () => {
  try {
    const value = sessionStorage.getItem(VERIFICATION_EMAIL_STORAGE_KEY);

    return value && value.length > 0 ? value : undefined;
  } catch {
    void 0;
  }
};

/** Stores the email awaiting verification in sessionStorage so refreshes keep it. */
export const rememberVerificationEmail = (email: string) => {
  try {
    sessionStorage.setItem(VERIFICATION_EMAIL_STORAGE_KEY, email);
  } catch {
    void 0;
  }
};

/** Clears the remembered verification email after verification or leaving the flow. */
export const clearVerificationEmail = () => {
  try {
    sessionStorage.removeItem(VERIFICATION_EMAIL_STORAGE_KEY);
  } catch {
    void 0;
  }
};

const INBOX_BUTTONS_FOR_COMMON_PROVIDERS = [
  {
    domains: ["gmail.com", "googlemail.com"],
    name: "Gmail",
    url: (email: string, subject?: string) => {
      const base = `https://mail.google.com/mail/u/${encodeURIComponent(email)}/`;

      if (subject === undefined) {
        return base;
      }

      const search = encodeURIComponent(`subject:"${subject}" in:anywhere`);

      return `${base}#search/${search}`;
    },
  },
  {
    domains: ["outlook.com", "hotmail.com", "live.com", "msn.com"],
    name: "Outlook",
    url: () => "https://outlook.live.com/mail/0/",
  },
  {
    domains: ["yahoo.com", "ymail.com"],
    name: "Yahoo Mail",
    url: () => "https://mail.yahoo.com/",
  },
  {
    domains: ["icloud.com", "me.com", "mac.com"],
    name: "iCloud Mail",
    url: () => "https://www.icloud.com/mail/",
  },
] as const;

/** Finds a direct webmail link for common email providers, with optional Gmail subject search. */
export const inboxFor = (email: string, subject?: string) => {
  const domain = email.slice(email.lastIndexOf("@") + 1).toLowerCase();

  const provider = INBOX_BUTTONS_FOR_COMMON_PROVIDERS.find((inbox) =>
    inbox.domains.some((known) => known === domain)
  );

  if (!provider) {
    return;
  }

  return {
    name: provider.name,
    url: provider.url(email, subject),
  };
};

const MS_PER_SECOND = 1000;

/** Counts down from `seconds` to 0, restarting only when `restart()` is called. */
export const useCountdown = (seconds: number) => {
  const [deadline, setDeadline] = useState(
    () => Date.now() + seconds * MS_PER_SECOND
  );

  const [now, setNow] = useState(Date.now);
  const remaining = Math.max(0, Math.ceil((deadline - now) / MS_PER_SECOND));

  const counting = remaining > 0;

  useEffect(() => {
    if (!counting) {
      return;
    }

    const timer = setInterval(() => setNow(Date.now()), MS_PER_SECOND);

    return () => clearInterval(timer);
  }, [counting]);

  const restart = () => {
    const restartedAt = Date.now();
    setDeadline(restartedAt + seconds * MS_PER_SECOND);
    setNow(restartedAt);
  };

  return { remaining, restart };
};

const ResendLink = ({
  email,
  turnstileSiteKey,
}: {
  readonly email: string;
  readonly turnstileSiteKey?: string | null | undefined;
}) => {
  const countdown = useCountdown(RESEND_COOLDOWN_SECONDS);
  const send = useSendVerificationLink();
  const [turnstileToken, setTurnstileToken] = useState<string | null>(null);
  const [turnstileError, setTurnstileError] = useState<string | null>(null);
  const [resetSignal, setResetSignal] = useState(0);
  const waiting = countdown.remaining > 0;
  const outputRef = useRef<HTMLOutputElement>(null);

  const handleToken = useCallback((token: string | null) => {
    setTurnstileToken(token);

    if (token !== null) {
      setTurnstileError(null);
    }
  }, []);

  const resetTurnstile = useCallback(() => {
    setTurnstileToken(null);
    setResetSignal((count) => count + 1);
  }, []);

  let status = "";

  if (send.isError) {
    status = LINK_NOT_SENT_MESSAGE;
  } else if (send.isSuccess) {
    status = LINK_SENT_MESSAGE(email);
  }

  return (
    <div className="flex flex-col gap-2">
      {turnstileSiteKey ? (
        <TurnstileWidget
          error={turnstileError}
          onToken={handleToken}
          resetSignal={resetSignal}
          siteKey={turnstileSiteKey}
        />
      ) : null}
      <BusyButton
        busy={send.isPending}
        busyLabel="Sending…"
        className="w-full justify-center max-sm:h-11 pointer-coarse:h-11"
        disabled={waiting}
        onClick={() => {
          if (send.isPending || waiting) {
            return;
          }

          if (turnstileSiteKey && !turnstileToken) {
            setTurnstileError(TURNSTILE_REQUIRED_MESSAGE);

            return;
          }

          send.mutate(
            { email, token: turnstileToken },
            {
              onError: (error) => {
                if (turnstileSiteKey) {
                  resetTurnstile();
                }

                outputRef.current?.focus();

                if (error instanceof Error && error.cause === 429) {
                  countdown.restart();
                }
              },
              onSuccess: () => {
                if (turnstileSiteKey) {
                  resetTurnstile();
                }

                outputRef.current?.focus();
                countdown.restart();
              },
            }
          );
        }}
        variant="secondary"
      >
        {waiting
          ? `${SEND_LINK_LABEL} in ${countdown.remaining}s`
          : SEND_LINK_LABEL}
      </BusyButton>
      <output
        className="block min-h-5 text-base wrap-anywhere text-kumo-subtle outline-none"
        ref={outputRef}
        tabIndex={-1}
      >
        {send.isPending ? "" : status}
      </output>
    </div>
  );
};

const Sent = ({
  email,
  turnstileSiteKey,
}: {
  readonly email: string;
  readonly turnstileSiteKey?: string | null | undefined;
}) => {
  const inbox = inboxFor(email, VERIFICATION_EMAIL_SUBJECT);

  return (
    <div className="flex flex-col gap-3">
      {inbox ? (
        <LinkButton
          className="w-full justify-center max-sm:h-11 pointer-coarse:h-11"
          href={inbox.url}
          rel="noopener noreferrer"
          target="_blank"
          variant="primary"
        >
          Open {inbox.name}
        </LinkButton>
      ) : null}
      <ResendLink email={email} turnstileSiteKey={turnstileSiteKey} />
    </div>
  );
};

/**
 * After sign-up: where the link went, how long it works, a way into the
 * inbox, a way to get another one, and a way back if the address was wrong.
 * Opened without an address (a new tab, a bookmark), it asks for one.
 */
export const CheckInbox = ({
  email,
  onSent,
  turnstileSiteKey,
}: {
  readonly email: string | undefined;
  readonly onSent: (email: string) => void;
  readonly turnstileSiteKey?: string | null | undefined;
}) => (
  <>
    <AuthHeading
      description={
        email ? (
          <>
            We sent a link to{" "}
            <strong className="font-semibold wrap-anywhere text-kumo-strong">
              {email}
            </strong>
            . Open it to finish creating your account. The link works for one
            hour.
          </>
        ) : (
          "Open the link we sent to finish creating your account. Didn’t get it? Enter your email for a new one."
        )
      }
    >
      Check your inbox
    </AuthHeading>
    {email ? (
      <Sent email={email} turnstileSiteKey={turnstileSiteKey} />
    ) : (
      <SendLinkForm onSent={onSent} turnstileSiteKey={turnstileSiteKey} />
    )}
    <p className="mt-8 border-t border-kumo-hairline pt-5 text-base text-kumo-subtle">
      Not there after a minute? Check your spam and promotions folders, or{" "}
      <Link
        className="inline-flex min-h-6 items-center font-medium"
        href="/sign-up"
        onClick={clearVerificationEmail}
      >
        use a different address
      </Link>
      .
    </p>
  </>
);
