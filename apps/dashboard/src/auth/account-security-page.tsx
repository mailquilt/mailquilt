import { Banner, Button, LayerCard, LinkButton } from "@cloudflare/kumo";
import {
  Password,
  RECENT_SIGN_IN_REQUIRED,
  SignInRequired,
} from "@repo/domain";
import { useForm } from "@tanstack/react-form";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { Schema } from "effect";
import { useEffect, useId, useMemo, useRef, useState } from "react";

import { failedWithoutRealData, loadingFirstTime } from "../api.ts";
import { SquareChip } from "../brand/quilt-block.tsx";
import { FormField } from "../forms/form-field.tsx";
import { submitForm } from "../forms/submit-form.ts";
import { useT } from "../i18n/i18n-context.tsx";
import { CopyIcon, WarningCircleIcon } from "../icons/icons.tsx";
import { useInstanceStatus } from "../instance/instance-api.ts";
import { ActionDialog, useDialog } from "../layout/action-dialog.tsx";
import { BusyButton } from "../layout/busy-button.tsx";
import { EmptyState, LoadFailed, PatchLoader } from "../layout/empty-state.tsx";
import { PageFrame } from "../layout/page-frame.tsx";
import { PageHeader } from "../layout/page-header.tsx";
import { PageAreaLoading } from "../layout/page-states.tsx";
import { useAccount } from "../layout/session-gates.tsx";
import { SettingsSection } from "../layout/settings-section.tsx";
import { TableRegion } from "../layout/table-region.tsx";
import { UnderlineTabs } from "../layout/tabs.tsx";
import { useConfirmationToast, useProblemToast } from "../layout/toast.tsx";
import {
  authClient,
  authErrorMessage,
  isAuthSessionExpired,
  notifySignInRequired,
  refreshSession,
  UNREACHABLE_MESSAGE,
} from "./auth-client.ts";
import { InterfaceLanguageSection } from "./interface-language-section.tsx";
import { safeNextPath } from "./next-path.ts";
import { OnboardingEmailsSection } from "./onboarding-emails-section.tsx";
import { PasswordField } from "./password-field.tsx";
import { encodeQrMatrix } from "./qr-code.ts";
import {
  RecentSignInDisclosure,
  RecentSignInErrorBanner,
} from "./recent-sign-in-notice.tsx";

class SessionActionError extends Error {
  readonly authError: {
    readonly code?: string | undefined;
    readonly status?: number | undefined;
  };

  constructor(
    message: string,
    authError: {
      readonly code?: string | undefined;
      readonly status?: number | undefined;
    }
  ) {
    super(message);
    this.name = "SessionActionError";
    this.authError = authError;
  }
}

const sessionRevokeErrorMessage = (error: Error | null) => {
  if (error instanceof SessionActionError) {
    const mapped = authErrorMessage(error.authError);

    if (mapped !== "Something went wrong. Try again.") {
      return mapped;
    }
  }

  return "Mailquilt couldn’t revoke that session. Check your connection, then try again.";
};

export type AccountSecurityTab = "emails" | "sessions" | "two-factor";

const SESSIONS_QUERY_KEY = ["account", "sessions"] as const;

const PasswordOnly = Schema.Struct({ password: Password });

const TotpVerifyInput = Schema.Struct({
  code: Schema.Trim.check(
    Schema.isNonEmpty({ message: "Enter the 6-digit code from your app." }),
    Schema.makeFilter(
      (value) => /^\d{6}$/u.test(value.replaceAll(/\s+/gu, "")),
      { message: "Enter a 6-digit verification code." }
    )
  ),
});

interface SessionRecord {
  readonly id: string;
  readonly token: string;
  readonly ipAddress?: string | null | undefined;
  readonly userAgent?: string | null | undefined;
  readonly createdAt: Date | string;
  readonly updatedAt: Date | string;
}

const extractSecret = (totpURI: string) => {
  const parsed = URL.parse(totpURI);
  const raw = parsed?.searchParams.get("secret") ?? "";

  return raw.replaceAll(/(?<chunk>.{4})/gu, "$<chunk> ").trim();
};

const copyText = async (
  text: string,
  onSuccess: () => void,
  onError: () => void
) => {
  try {
    await navigator.clipboard.writeText(text);
    onSuccess();
  } catch {
    onError();
  }
};

const downloadBackupCodes = (codes: readonly string[]) => {
  const blob = new Blob(
    [
      `Mailquilt two-factor backup codes\nStore these somewhere safe. Each code can be used once.\n\n${codes.join("\n")}\n`,
    ],
    { type: "text/plain;charset=utf-8" }
  );

  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = "mailquilt-backup-codes.txt";
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};

const describeUserAgent = (userAgent: string | null | undefined) => {
  if (!userAgent) {
    return "Unknown device";
  }

  let os = "Unknown OS";

  if (/iPhone|iPad|iPod/u.test(userAgent)) {
    os = "iOS";
  } else if (/Android/u.test(userAgent)) {
    os = "Android";
  } else if (/Mac OS X|Macintosh/u.test(userAgent)) {
    os = "macOS";
  } else if (/Windows/u.test(userAgent)) {
    os = "Windows";
  } else if (/Linux/u.test(userAgent)) {
    os = "Linux";
  }

  let browser = "Browser";

  if (/Edg\//u.test(userAgent)) {
    browser = "Edge";
  } else if (/Firefox\//u.test(userAgent)) {
    browser = "Firefox";
  } else if (/Chrome\//u.test(userAgent)) {
    browser = "Chrome";
  } else if (/Safari\//u.test(userAgent)) {
    browser = /Mobile/u.test(userAgent) ? "Mobile Safari" : "Safari";
  }

  return `${os}, ${browser}`;
};

const formatTimestamp = (value: Date | string) => {
  const date = value instanceof Date ? value : new Date(value);

  if (Number.isNaN(date.getTime())) {
    return "";
  }

  return new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);
};

const QrCodeSvg = ({ value }: { readonly value: string }) => {
  const matrix = useMemo(() => encodeQrMatrix(value), [value]);

  if (matrix === null) {
    return null;
  }

  const quiet = 2;
  const total = matrix.size + quiet * 2;
  const rects: React.ReactNode[] = [];

  for (let row = 0; row < matrix.size; row += 1) {
    for (let col = 0; col < matrix.size; col += 1) {
      if (matrix.modules[row * matrix.size + col]) {
        rects.push(
          <rect
            height={1}
            key={`${row}-${col}`}
            width={1}
            x={col + quiet}
            y={row + quiet}
          />
        );
      }
    }
  }

  return (
    <div className="flex size-36 shrink-0 items-center justify-center rounded-xl border border-kumo-line bg-white p-2">
      <svg
        aria-label="Authenticator app QR code"
        className="size-full text-black"
        fill="currentColor"
        // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- inline vector QR code requires role="img" on <svg> so screen readers announce it with its aria-label.
        role="img"
        viewBox={`0 0 ${total} ${total}`}
      >
        {rects}
      </svg>
    </div>
  );
};

const BackupCodesPanel = ({
  codes,
  headingRef,
  onDone,
}: {
  readonly codes: readonly string[];
  readonly headingRef?: React.RefObject<HTMLHeadingElement | null>;
  readonly onDone?: () => void;
}) => {
  const toasts = useConfirmationToast();

  return (
    <div className="flex flex-col gap-3 rounded-xl bg-kumo-elevated px-4 py-3.5 ring ring-kumo-hairline">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2
          className="text-base font-semibold text-kumo-strong outline-none"
          ref={headingRef}
          tabIndex={-1}
        >
          Backup codes. Save these now, they won’t be shown again.
        </h2>
        <div className="flex items-center gap-2">
          <Button
            icon={CopyIcon}
            onClick={() => {
              copyText(
                codes.join("\n"),
                () => toasts.add({ title: "Copied backup codes" }),
                () =>
                  toasts.add({
                    description: "Copy the codes by hand instead.",
                    title: "Couldn’t reach the clipboard",
                  })
              );
            }}
            size="sm"
            type="button"
            variant="secondary"
          >
            Copy codes
          </Button>
          <Button
            onClick={() => downloadBackupCodes(codes)}
            size="sm"
            type="button"
            variant="secondary"
          >
            Download
          </Button>
        </div>
      </div>
      <div className="grid grid-cols-2 gap-x-6 gap-y-1.5 rounded-lg bg-kumo-recessed px-3.5 py-3 font-mono text-sm text-kumo-strong sm:grid-cols-4">
        {codes.map((code) => (
          <span key={code}>{code}</span>
        ))}
      </div>
      {onDone ? (
        <div className="flex justify-end">
          <Button onClick={onDone} size="sm" type="button" variant="primary">
            I’ve saved these codes
          </Button>
        </div>
      ) : null}
    </div>
  );
};

const EnableTwoFactorSection = ({
  onEnabled,
  passwordInputRef,
}: {
  readonly onEnabled: (backupCodes: readonly string[]) => void;
  readonly passwordInputRef?: React.RefObject<HTMLInputElement | null>;
}) => {
  const toasts = useConfirmationToast();

  const [setup, setSetup] = useState<{
    readonly backupCodes: readonly string[];
    readonly totpURI: string;
  } | null>(null);

  const startFormId = useId();
  const verifyFormId = useId();
  const fallbackPasswordRef = useRef<HTMLInputElement>(null);
  const startPasswordRef = passwordInputRef ?? fallbackPasswordRef;
  const verifyCodeRef = useRef<HTMLInputElement>(null);
  const previousSetupRef = useRef(setup);

  useEffect(() => {
    if (previousSetupRef.current === null && setup !== null) {
      verifyCodeRef.current?.focus();
    } else if (previousSetupRef.current !== null && setup === null) {
      startPasswordRef.current?.focus();
    }

    previousSetupRef.current = setup;
  }, [setup, startPasswordRef]);

  const verify = useMutation({
    mutationFn: (code: string) =>
      authClient.twoFactor.verifyTotp({
        code: code.replaceAll(/\s+/gu, ""),
      }),
    onSuccess: (result) => {
      if (result.error && isAuthSessionExpired(result.error)) {
        notifySignInRequired();

        return;
      }

      if (!result.error && setup) {
        toasts.add({ title: "Enabled two-factor authentication" });
        onEnabled(setup.backupCodes);
      }
    },
  });

  const verifyForm = useForm({
    defaultValues: { code: "" },
    onSubmit: ({ value }) => {
      if (!verify.isPending) {
        verify.mutate(value.code);
      }
    },
    validators: { onSubmit: Schema.toStandardSchemaV1(TotpVerifyInput) },
  });

  const start = useMutation({
    mutationFn: (password: string) => authClient.twoFactor.enable({ password }),
    onSuccess: (result) => {
      if (result.error && isAuthSessionExpired(result.error)) {
        notifySignInRequired();

        return;
      }

      if (
        !result.error &&
        result.data &&
        "totpURI" in result.data &&
        "backupCodes" in result.data
      ) {
        if (!verify.isPending) {
          verify.reset();
        }

        verifyForm.reset();
        setSetup({
          backupCodes: result.data.backupCodes,
          totpURI: result.data.totpURI,
        });
      }
    },
  });

  const startForm = useForm({
    defaultValues: { password: "" },
    onSubmit: ({ value }) => {
      if (!start.isPending) {
        start.mutate(value.password);
      }
    },
    validators: { onSubmit: Schema.toStandardSchemaV1(PasswordOnly) },
  });

  if (setup === null) {
    const startError = start.data?.error;

    return (
      <SettingsSection
        about="Protect your account with an authenticator app such as 1Password, Apple Passwords, or Google Authenticator."
        footer={
          <BusyButton
            busy={start.isPending}
            busyLabel="Starting setup…"
            form={startFormId}
            type="submit"
            variant="primary"
          >
            Set up authenticator app
          </BusyButton>
        }
        title="Two-factor authentication"
      >
        <form
          className="flex flex-col gap-4"
          id={startFormId}
          noValidate
          onSubmit={(event) => submitForm(event, startForm)}
        >
          <p className="text-base text-kumo-subtle">
            Confirm your current password to generate a QR code and backup
            codes. Setting up two-factor authentication requires an account
            password, so it isn’t available for accounts created only with
            Google, GitHub, or a magic link.
          </p>
          <startForm.Field name="password">
            {(field) => (
              <PasswordField
                autoComplete="current-password"
                field={field}
                label="Current password"
                ref={startPasswordRef}
              />
            )}
          </startForm.Field>
          {startError ? (
            <Banner
              icon={<WarningCircleIcon />}
              role="alert"
              title={authErrorMessage(startError)}
              variant="error"
            />
          ) : null}
          {start.isError ? (
            <Banner
              icon={<WarningCircleIcon />}
              role="alert"
              title={UNREACHABLE_MESSAGE}
              variant="error"
            />
          ) : null}
        </form>
      </SettingsSection>
    );
  }

  const secret = extractSecret(setup.totpURI);
  const verifyError = verify.data?.error;

  return (
    <SettingsSection
      about="Scan the QR code with your authenticator app, then enter the 6-digit code to confirm setup."
      footer={
        <>
          <Button
            aria-disabled={verify.isPending || undefined}
            onClick={() => {
              if (verify.isPending) {
                return;
              }

              setSetup(null);

              if (!start.isPending) {
                start.reset();
              }

              verify.reset();
              verifyForm.reset();
            }}
            type="button"
            variant="secondary"
          >
            Cancel
          </Button>
          <BusyButton
            busy={verify.isPending}
            busyLabel="Verifying…"
            form={verifyFormId}
            type="submit"
            variant="primary"
          >
            Verify and enable
          </BusyButton>
        </>
      }
      title="Authenticator app"
    >
      <form
        className="flex flex-col gap-5"
        id={verifyFormId}
        noValidate
        onSubmit={(event) => submitForm(event, verifyForm)}
      >
        <div className="flex flex-wrap items-center gap-5 max-sm:flex-col max-sm:items-start">
          <QrCodeSvg value={setup.totpURI} />
          <div className="flex min-w-[13rem] flex-1 flex-col gap-2 max-sm:w-full max-sm:min-w-0">
            <span className="text-xs font-medium text-kumo-subtle">
              Manual setup key
            </span>
            <div className="flex flex-wrap items-center gap-2">
              <code className="min-w-0 rounded-lg bg-kumo-recessed px-3 py-2 font-mono text-sm break-all text-kumo-strong">
                {secret}
              </code>
              <Button
                icon={CopyIcon}
                onClick={() => {
                  copyText(
                    secret.replaceAll(/\s+/gu, ""),
                    () => toasts.add({ title: "Copied setup key" }),
                    () =>
                      toasts.add({
                        description: "Copy the key by hand instead.",
                        title: "Couldn’t reach the clipboard",
                      })
                  );
                }}
                size="sm"
                type="button"
                variant="secondary"
              >
                Copy
              </Button>
            </div>
          </div>
        </div>
        <verifyForm.Field name="code">
          {(field) => (
            <FormField
              autoComplete="one-time-code"
              className="max-w-44 font-mono"
              field={field}
              inputMode="numeric"
              label="Verification code"
              placeholder="000000"
              ref={verifyCodeRef}
              required
            />
          )}
        </verifyForm.Field>
        {verifyError ? (
          <Banner
            icon={<WarningCircleIcon />}
            role="alert"
            title={authErrorMessage(verifyError)}
            variant="error"
          />
        ) : null}
        {verify.isError ? (
          <Banner
            icon={<WarningCircleIcon />}
            role="alert"
            title={UNREACHABLE_MESSAGE}
            variant="error"
          />
        ) : null}
      </form>
    </SettingsSection>
  );
};

const RegenerateCodesDialog = ({
  finalFocus,
  onGenerated,
  onOpenChange,
  open,
  onExited,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onExited: () => void;
  readonly finalFocus: React.RefObject<HTMLElement | null>;
  readonly onGenerated: (codes: readonly string[]) => void;
}) => {
  const formId = useId();
  const passwordRef = useRef<HTMLInputElement>(null);

  const regenerate = useMutation({
    mutationFn: (password: string) =>
      authClient.twoFactor.generateBackupCodes({ password }),
    onSuccess: (result) => {
      if (result.error && isAuthSessionExpired(result.error)) {
        notifySignInRequired();

        return;
      }

      if (!result.error && result.data) {
        onGenerated(result.data.backupCodes);
        onOpenChange(false);
      }
    },
  });

  const form = useForm({
    defaultValues: { password: "" },
    onSubmit: ({ value }) => {
      if (!regenerate.isPending) {
        regenerate.mutate(value.password);
      }
    },
    validators: { onSubmit: Schema.toStandardSchemaV1(PasswordOnly) },
  });

  const error = regenerate.data?.error;

  return (
    <ActionDialog
      actionLabel="Generate new codes"
      busy={regenerate.isPending}
      description="Generating new backup codes invalidates all previous unused codes."
      finalFocus={finalFocus}
      formId={formId}
      initialFocus={passwordRef}
      onExited={onExited}
      onOpenChange={onOpenChange}
      open={open}
      title="Regenerate backup codes"
    >
      <form
        className="flex flex-col gap-4"
        id={formId}
        noValidate
        onSubmit={(event) => submitForm(event, form)}
      >
        <form.Field name="password">
          {(field) => (
            <PasswordField
              autoComplete="current-password"
              field={field}
              label="Current password"
              ref={passwordRef}
            />
          )}
        </form.Field>
        <RecentSignInDisclosure action="Regenerating backup codes" />
        {error && error.code === RECENT_SIGN_IN_REQUIRED ? (
          <RecentSignInErrorBanner message={authErrorMessage(error)} />
        ) : null}
        {error && error.code !== RECENT_SIGN_IN_REQUIRED ? (
          <Banner
            icon={<WarningCircleIcon />}
            role="alert"
            title={authErrorMessage(error)}
            variant="error"
          />
        ) : null}
        {regenerate.isError ? (
          <Banner
            icon={<WarningCircleIcon />}
            role="alert"
            title={UNREACHABLE_MESSAGE}
            variant="error"
          />
        ) : null}
      </form>
    </ActionDialog>
  );
};

const DisableTwoFactorDialog = ({
  finalFocus,
  onDisabled,
  onExited,
  onOpenChange,
  open,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onExited: () => void;
  readonly finalFocus: React.RefObject<HTMLElement | null>;
  readonly onDisabled: () => void;
}) => {
  const formId = useId();
  const passwordRef = useRef<HTMLInputElement>(null);

  const disable = useMutation({
    mutationFn: async (password: string) => {
      const result = await authClient.twoFactor.disable({ password });

      if (!result.error) {
        await refreshSession();
      }

      return result;
    },
    onSuccess: (result) => {
      if (result.error && isAuthSessionExpired(result.error)) {
        notifySignInRequired();

        return;
      }

      if (!result.error) {
        onDisabled();
        onOpenChange(false);
      }
    },
  });

  const form = useForm({
    defaultValues: { password: "" },
    onSubmit: ({ value }) => {
      if (!disable.isPending) {
        disable.mutate(value.password);
      }
    },
    validators: { onSubmit: Schema.toStandardSchemaV1(PasswordOnly) },
  });

  const error = disable.data?.error;

  return (
    <ActionDialog
      actionLabel="Disable two-factor"
      busy={disable.isPending}
      description="Your account will only require a password or magic link to sign in. Organization owners are notified when two-factor is turned off."
      destructive
      finalFocus={finalFocus}
      formId={formId}
      initialFocus={passwordRef}
      onExited={onExited}
      onOpenChange={onOpenChange}
      open={open}
      title="Disable two-factor authentication"
    >
      <form
        className="flex flex-col gap-4"
        id={formId}
        noValidate
        onSubmit={(event) => submitForm(event, form)}
      >
        <form.Field name="password">
          {(field) => (
            <PasswordField
              autoComplete="current-password"
              field={field}
              label="Current password"
              ref={passwordRef}
            />
          )}
        </form.Field>
        <RecentSignInDisclosure action="Disabling two-factor authentication" />
        {error && error.code === RECENT_SIGN_IN_REQUIRED ? (
          <RecentSignInErrorBanner message={authErrorMessage(error)} />
        ) : null}
        {error && error.code !== RECENT_SIGN_IN_REQUIRED ? (
          <Banner
            icon={<WarningCircleIcon />}
            role="alert"
            title={authErrorMessage(error)}
            variant="error"
          />
        ) : null}
        {disable.isError ? (
          <Banner
            icon={<WarningCircleIcon />}
            role="alert"
            title={UNREACHABLE_MESSAGE}
            variant="error"
          />
        ) : null}
      </form>
    </ActionDialog>
  );
};

const TwoFactorTab = ({
  returnTo,
}: {
  readonly returnTo?: string | undefined;
}) => {
  const account = useAccount();
  const toasts = useConfirmationToast();

  const [revealedCodes, setRevealedCodes] = useState<readonly string[] | null>(
    null
  );

  const [localEnabled, setLocalEnabled] = useState<boolean | null>(null);

  const [prevAccountEnabled, setPrevAccountEnabled] = useState(
    account.twoFactorEnabled === true
  );

  const [syncFailed, setSyncFailed] = useState(false);

  const serverEnabled = account.twoFactorEnabled === true;

  if (prevAccountEnabled !== serverEnabled) {
    setPrevAccountEnabled(serverEnabled);
    setLocalEnabled(null);
    setSyncFailed(false);

    if (!serverEnabled) {
      setRevealedCodes(null);
    }
  }

  const regenDialog = useDialog();
  const disableDialog = useDialog();
  const regenButtonRef = useRef<HTMLButtonElement>(null);
  const disableButtonRef = useRef<HTMLButtonElement>(null);
  const enablePasswordRef = useRef<HTMLInputElement>(null);
  const backupCodesHeadingRef = useRef<HTMLHeadingElement>(null);
  const returnLinkRef = useRef<HTMLAnchorElement>(null);
  const retrySyncButtonRef = useRef<HTMLButtonElement>(null);

  const isEnabled = localEnabled ?? account.twoFactorEnabled === true;
  const previousEnabledRef = useRef(isEnabled);
  const previousServerEnabledRef = useRef(serverEnabled);
  const retryFocusedRef = useRef(false);

  const syncSession = useMutation({
    mutationFn: async () => {
      const result = await refreshSession();

      if (!result.ok) {
        throw new Error("Could not refresh session");
      }

      return {
        confirmed:
          authClient.$store.atoms.session?.get().data?.user.twoFactorEnabled ===
          true,
      };
    },
    onError: () => {
      setSyncFailed(true);
    },
    onSuccess: (data) => {
      setSyncFailed(returnTo !== undefined && !data.confirmed);
    },
  });

  useEffect(() => {
    if (!previousEnabledRef.current && isEnabled) {
      (backupCodesHeadingRef.current ?? regenButtonRef.current)?.focus();
    }

    previousEnabledRef.current = isEnabled;
  }, [isEnabled]);

  useEffect(() => {
    if (!previousServerEnabledRef.current && serverEnabled) {
      if (
        retryFocusedRef.current ||
        document.activeElement === null ||
        document.activeElement === document.body
      ) {
        (returnLinkRef.current ?? regenButtonRef.current)?.focus();
      }

      retryFocusedRef.current = false;
    }

    previousServerEnabledRef.current = serverEnabled;
  }, [serverEnabled]);

  const sessionSyncFailed = !serverEnabled && syncFailed;

  let returnToSection: React.ReactNode = null;

  if (returnTo !== undefined) {
    if (serverEnabled) {
      returnToSection = (
        <div className="flex flex-wrap items-center gap-2">
          <LinkButton
            className="max-sm:h-11 max-sm:w-full max-sm:justify-center pointer-coarse:h-11"
            href={returnTo}
            ref={returnLinkRef}
            variant="primary"
          >
            Return to organization
          </LinkButton>
        </div>
      );
    } else if (sessionSyncFailed) {
      returnToSection = (
        <div className="flex flex-col gap-3">
          <Banner
            icon={<WarningCircleIcon />}
            role="alert"
            title="Two-factor authentication is enabled, but Mailquilt couldn’t refresh your session."
            variant="error"
          />
          <div className="flex flex-wrap items-center gap-2 max-sm:flex-col max-sm:items-stretch">
            <BusyButton
              busy={syncSession.isPending}
              busyLabel="Refreshing session…"
              className="max-sm:h-11 max-sm:w-full max-sm:justify-center pointer-coarse:h-11"
              onBlur={() => {
                retryFocusedRef.current = false;
              }}
              onClick={() => {
                retryFocusedRef.current = true;
                syncSession.mutate();
              }}
              onFocus={() => {
                retryFocusedRef.current = true;
              }}
              ref={retrySyncButtonRef}
              type="button"
              variant="primary"
            >
              Retry session refresh
            </BusyButton>
            <Button
              className="max-sm:h-11 max-sm:w-full max-sm:justify-center pointer-coarse:h-11"
              onClick={() => {
                window.location.assign(safeNextPath(returnTo) ?? "/");
              }}
              type="button"
              variant="secondary"
            >
              Reload and return
            </Button>
          </div>
        </div>
      );
    } else {
      returnToSection = (
        <div className="flex flex-wrap items-center gap-2">
          <BusyButton
            busy
            busyLabel="Confirming session…"
            className="max-sm:h-11 max-sm:w-full max-sm:justify-center pointer-coarse:h-11"
            type="button"
            variant="primary"
          >
            Return to organization
          </BusyButton>
        </div>
      );
    }
  } else if (sessionSyncFailed) {
    returnToSection = (
      <div className="flex flex-col gap-3">
        <Banner
          icon={<WarningCircleIcon />}
          role="alert"
          title="Two-factor authentication is enabled, but Mailquilt couldn’t refresh your session."
          variant="error"
        />
        <div className="flex flex-wrap items-center gap-2">
          <BusyButton
            busy={syncSession.isPending}
            busyLabel="Refreshing session…"
            className="max-sm:h-11 max-sm:w-full max-sm:justify-center pointer-coarse:h-11"
            onBlur={() => {
              retryFocusedRef.current = false;
            }}
            onClick={() => {
              retryFocusedRef.current = true;
              syncSession.mutate();
            }}
            onFocus={() => {
              retryFocusedRef.current = true;
            }}
            ref={retrySyncButtonRef}
            type="button"
            variant="secondary"
          >
            Retry session refresh
          </BusyButton>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col">
      {isEnabled ? (
        <>
          {revealedCodes ? (
            <div className="mb-6">
              <BackupCodesPanel
                codes={revealedCodes}
                headingRef={backupCodesHeadingRef}
                onDone={() => {
                  regenButtonRef.current?.focus();
                  setRevealedCodes(null);
                }}
              />
            </div>
          ) : null}
          <SettingsSection
            about="Your account requires a 6-digit authenticator code or backup code whenever you sign in."
            title="Two-factor authentication"
          >
            <div className="flex flex-col gap-4">
              <div className="flex flex-wrap items-center gap-2">
                <SquareChip>Enabled</SquareChip>
                <span className="text-base font-medium text-kumo-strong">
                  Authenticator app active
                </span>
              </div>
              {returnToSection}
              <div className="flex flex-wrap items-center gap-2 border-t border-kumo-hairline pt-4 max-sm:flex-col max-sm:items-stretch">
                <Button
                  className="max-sm:h-11 max-sm:w-full max-sm:justify-center pointer-coarse:h-11"
                  onClick={() => regenDialog.setOpen(true)}
                  ref={regenButtonRef}
                  type="button"
                  variant="secondary"
                >
                  Regenerate backup codes
                </Button>
                <Button
                  className="max-sm:h-11 max-sm:w-full max-sm:justify-center pointer-coarse:h-11"
                  onClick={() => disableDialog.setOpen(true)}
                  ref={disableButtonRef}
                  type="button"
                  variant="secondary-destructive"
                >
                  Disable two-factor
                </Button>
              </div>
            </div>
          </SettingsSection>
        </>
      ) : (
        <EnableTwoFactorSection
          onEnabled={(codes) => {
            setLocalEnabled(true);
            setRevealedCodes(codes);
            syncSession.mutate();
          }}
          passwordInputRef={enablePasswordRef}
        />
      )}
      <InterfaceLanguageSection />
      <RegenerateCodesDialog
        finalFocus={isEnabled ? regenButtonRef : enablePasswordRef}
        key={regenDialog.key}
        onExited={regenDialog.handleExited}
        onGenerated={(codes) => {
          setRevealedCodes(codes);
          toasts.add({ title: "Generated new backup codes" });
        }}
        onOpenChange={regenDialog.handleOpenChange}
        open={regenDialog.open}
      />
      <DisableTwoFactorDialog
        finalFocus={isEnabled ? disableButtonRef : enablePasswordRef}
        key={disableDialog.key}
        onDisabled={() => {
          setLocalEnabled(false);
          setRevealedCodes(null);
          setSyncFailed(false);
          syncSession.reset();
          toasts.add({ title: "Disabled two-factor authentication" });
        }}
        onExited={disableDialog.handleExited}
        onOpenChange={disableDialog.handleOpenChange}
        open={disableDialog.open}
      />
    </div>
  );
};

const SessionsTab = () => {
  const account = useAccount();
  const toasts = useConfirmationToast();
  const queryClient = useQueryClient();
  const { data: currentSession } = authClient.useSession();
  const sessionsHeadingRef = useRef<HTMLHeadingElement>(null);
  const revokeOthersButtonRef = useRef<HTMLButtonElement>(null);
  const revokeOthersDialog = useDialog();
  const revokeOthersFormId = useId();
  const revokeOthersFinalFocusRef = useRef<HTMLElement | null>(null);

  const sessionsQuery = useQuery({
    queryFn: async () => {
      const result = await authClient.listSessions();

      if (result.error) {
        if (isAuthSessionExpired(result.error)) {
          notifySignInRequired();

          throw new SignInRequired();
        }

        throw new Error(result.error.message ?? "Could not load sessions");
      }

      // SAFETY: Better Auth's listSessions returns session records matching SessionRecord.
      return (result.data ?? []) as readonly SessionRecord[];
    },
    queryKey: SESSIONS_QUERY_KEY,
  });

  const revokeProblem = useProblemToast("account-session-revoke");
  const revokeOthersOpenRef = useRef(false);

  useEffect(() => {
    revokeOthersOpenRef.current = revokeOthersDialog.open;
  }, [revokeOthersDialog.open]);

  const revokeOne = useMutation({
    mutationFn: async (token: string) => {
      const result = await authClient.revokeSession({ token });

      if (result.error) {
        if (isAuthSessionExpired(result.error)) {
          notifySignInRequired();

          throw new SignInRequired();
        }

        throw new SessionActionError(
          result.error.message ?? "Could not revoke session",
          result.error
        );
      }
    },
    onError: (error) => {
      revokeProblem.show({ title: sessionRevokeErrorMessage(error) });
    },
    onSuccess: () => {
      revokeProblem.clear();
      toasts.add({ title: "Revoked session" });
      sessionsHeadingRef.current?.focus();
      void queryClient.invalidateQueries({ queryKey: SESSIONS_QUERY_KEY });
    },
  });

  const revokeOthers = useMutation({
    mutationFn: async () => {
      const result = await authClient.revokeOtherSessions();

      if (result.error) {
        if (isAuthSessionExpired(result.error)) {
          notifySignInRequired();

          throw new SignInRequired();
        }

        throw new SessionActionError(
          result.error.message ?? "Could not revoke other sessions",
          result.error
        );
      }
    },
    onError: (error) => {
      if (!revokeOthersOpenRef.current) {
        revokeProblem.show({ title: sessionRevokeErrorMessage(error) });
      }
    },
    onSuccess: () => {
      revokeProblem.clear();
      revokeOthersFinalFocusRef.current = sessionsHeadingRef.current;
      revokeOthersDialog.setOpen(false);
      toasts.add({ title: "Revoked all other sessions" });
      sessionsHeadingRef.current?.focus();
      void queryClient.invalidateQueries({ queryKey: SESSIONS_QUERY_KEY });
    },
  });

  const revokingAny = revokeOne.isPending || revokeOthers.isPending;

  const handleRevokeOne = (token: string) => {
    if (revokingAny) {
      return;
    }

    revokeProblem.clear();
    revokeOthers.reset();
    revokeOne.mutate(token, {
      onSuccess: () => {
        if (!revokeOthers.isPending) {
          revokeOthers.reset();
        }
      },
    });
  };

  const handleRevokeOthers = () => {
    if (revokingAny) {
      return;
    }

    revokeProblem.clear();
    revokeOne.reset();
    revokeOthers.mutate(undefined, {
      onSuccess: () => {
        if (!revokeOne.isPending) {
          revokeOne.reset();
        }
      },
    });
  };

  if (loadingFirstTime(sessionsQuery)) {
    return (
      <div className="flex justify-center py-10">
        <output aria-label="Loading active sessions">
          <PatchLoader />
        </output>
      </div>
    );
  }

  if (
    failedWithoutRealData(sessionsQuery) ||
    sessionsQuery.data === undefined
  ) {
    return (
      <TableRegion label="Active sessions">
        <LoadFailed
          onRetry={() => {
            void sessionsQuery.refetch();
          }}
          retrying={sessionsQuery.isFetching}
          title="Active sessions didn’t load"
        />
      </TableRegion>
    );
  }

  const sessions = sessionsQuery.data ?? [];
  const currentToken = currentSession?.session.token;

  const hasOtherSessions = sessions.some(
    (session) => session.token !== currentToken
  );

  if (sessions.length === 0) {
    return (
      <TableRegion label="Active sessions">
        <EmptyState
          description="No active sessions were found for your account."
          title="No active sessions"
        />
      </TableRegion>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <h2 className="sr-only" ref={sessionsHeadingRef} tabIndex={-1}>
        Active sessions
      </h2>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-kumo-subtle">
          Devices currently signed in to {account.email}.
        </p>
        {hasOtherSessions ? (
          <BusyButton
            aria-disabled={
              (revokingAny && !revokeOthers.isPending) || undefined
            }
            busy={revokeOthers.isPending}
            busyLabel="Revoking…"
            onClick={() => {
              if (revokingAny) {
                return;
              }

              revokeProblem.clear();
              revokeOne.reset();
              revokeOthers.reset();
              revokeOthersFinalFocusRef.current = revokeOthersButtonRef.current;
              revokeOthersDialog.setOpen(true);
            }}
            ref={revokeOthersButtonRef}
            type="button"
            variant="secondary"
          >
            Revoke other sessions
          </BusyButton>
        ) : null}
      </div>
      <LayerCard className="overflow-hidden">
        <div className="divide-y divide-kumo-hairline">
          {sessions.map((session) => {
            const isCurrent = session.token === currentToken;
            const lastActive = formatTimestamp(session.updatedAt);

            const revoking =
              revokeOne.isPending && revokeOne.variables === session.token;

            return (
              <div
                className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5"
                key={session.id}
              >
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="text-base font-medium break-words text-kumo-strong">
                    {describeUserAgent(session.userAgent)}
                  </span>
                  <span className="text-xs break-words text-kumo-subtle">
                    {[
                      session.ipAddress ?? "Unknown IP",
                      `Signed in ${formatTimestamp(session.createdAt)}`,
                      lastActive === "" ? null : `Last active ${lastActive}`,
                    ]
                      .filter(Boolean)
                      .join(", ")}
                  </span>
                </div>
                {isCurrent ? (
                  <span className="text-xs text-kumo-subtle">
                    Current session
                  </span>
                ) : (
                  <BusyButton
                    aria-disabled={(revokingAny && !revoking) || undefined}
                    aria-label={
                      revoking
                        ? `Revoking ${describeUserAgent(session.userAgent)}`
                        : `Revoke ${describeUserAgent(session.userAgent)}`
                    }
                    busy={revoking}
                    busyLabel="Revoking…"
                    className="max-sm:h-11 max-sm:px-3 max-sm:text-base pointer-coarse:h-11 pointer-coarse:px-3 pointer-coarse:text-base"
                    onClick={() => handleRevokeOne(session.token)}
                    size="sm"
                    type="button"
                    variant="secondary"
                  >
                    Revoke
                  </BusyButton>
                )}
              </div>
            );
          })}
        </div>
      </LayerCard>
      <ActionDialog
        actionLabel="Revoke other sessions"
        busy={revokeOthers.isPending}
        description={`Every other device signed in to ${account.email} will be signed out immediately. Your current session will stay active.`}
        destructive
        finalFocus={revokeOthersFinalFocusRef}
        formId={revokeOthersFormId}
        key={revokeOthersDialog.key}
        onExited={revokeOthersDialog.handleExited}
        onOpenChange={(nextOpen) => {
          if (!nextOpen && revokeOthers.isError) {
            revokeOthers.reset();
          }

          revokeOthersDialog.handleOpenChange(nextOpen);
        }}
        open={revokeOthersDialog.open}
        title="Revoke other sessions"
      >
        <form
          className="flex flex-col gap-3"
          id={revokeOthersFormId}
          onSubmit={(event) => {
            event.preventDefault();
            handleRevokeOthers();
          }}
        >
          {revokeOthers.isError ? (
            <Banner
              icon={<WarningCircleIcon />}
              role="alert"
              title={sessionRevokeErrorMessage(revokeOthers.error)}
              variant="error"
            />
          ) : null}
        </form>
      </ActionDialog>
    </div>
  );
};

const BASE_TABS: readonly {
  readonly id: AccountSecurityTab;
  readonly labelKey: "tabSessions" | "tabSignInTwoFactor";
}[] = [
  { id: "two-factor", labelKey: "tabSignInTwoFactor" },
  { id: "sessions", labelKey: "tabSessions" },
];

const HOSTED_TABS: readonly {
  readonly id: AccountSecurityTab;
  readonly labelKey: "tabEmails" | "tabSessions" | "tabSignInTwoFactor";
}[] = [...BASE_TABS, { id: "emails", labelKey: "tabEmails" }];

const isAccountSecurityTab = (
  value: string,
  tabs: readonly { readonly id: AccountSecurityTab }[]
): value is AccountSecurityTab => tabs.some((tab) => tab.id === value);

/**
 * Account security page (`/account`): two-factor authentication setup/management,
 * personal interface language preference (#870), active sessions list with single
 * and bulk revocation (#32, #33), and hosted onboarding email preferences when
 * `MAILQUILT_HOSTED=true`.
 */
export const AccountSecurityPage = ({
  activeTab = "two-factor",
  returnTo,
}: {
  readonly activeTab?: AccountSecurityTab;
  readonly returnTo?: string | undefined;
}) => {
  const navigate = useNavigate();
  const tabsId = useId();
  const instanceStatus = useInstanceStatus();
  const tAccount = useT("account");

  if (loadingFirstTime(instanceStatus)) {
    return <PageAreaLoading label={tAccount("loadingLabel")} />;
  }

  if (failedWithoutRealData(instanceStatus)) {
    return (
      <PageFrame>
        <div className="mq-capped">
          <PageHeader
            description={tAccount("pageDescription")}
            title={tAccount("pageTitle")}
          />
          <div className="mt-6">
            <TableRegion label={tAccount("pageTitle")}>
              <LoadFailed
                onRetry={() => {
                  void instanceStatus.refetch();
                }}
                retrying={instanceStatus.isFetching}
                title={tAccount("loadFailedTitle")}
              />
            </TableRegion>
          </div>
        </div>
      </PageFrame>
    );
  }

  const hosted = instanceStatus.data?.hosted === true;
  const tabs = hosted ? HOSTED_TABS : BASE_TABS;

  const resolvedTab: AccountSecurityTab =
    activeTab === "emails" && !hosted ? "two-factor" : activeTab;

  const activeTabVisible = tabs.some((tab) => tab.id === resolvedTab);

  let panel: React.ReactNode = <TwoFactorTab returnTo={returnTo} />;

  if (resolvedTab === "sessions") {
    panel = <SessionsTab />;
  } else if (resolvedTab === "emails") {
    panel = <OnboardingEmailsSection />;
  }

  return (
    <PageFrame>
      <div className="mq-capped">
        <PageHeader
          description={
            hosted
              ? tAccount("pageDescriptionHosted")
              : tAccount("pageDescription")
          }
          title={tAccount("pageTitle")}
        />
        <UnderlineTabs
          onValueChange={(value) => {
            if (!isAccountSecurityTab(value, tabs)) {
              return;
            }

            void navigate({
              search: value === "two-factor" ? {} : { tab: value },
              to: "/account",
            });
          }}
          tabs={tabs.map((tab) => ({
            label: tAccount(tab.labelKey),
            render: (props) => (
              <button
                {...props}
                aria-controls={
                  tab.id === resolvedTab
                    ? `${tabsId}-panel-${tab.id}`
                    : undefined
                }
                id={`${tabsId}-tab-${tab.id}`}
                type="button"
              />
            ),
            value: tab.id,
          }))}
          value={activeTabVisible ? resolvedTab : "two-factor"}
          wrapperClassName="mt-6"
        />
        <div
          aria-labelledby={
            activeTabVisible ? `${tabsId}-tab-${resolvedTab}` : undefined
          }
          className="mt-6"
          id={`${tabsId}-panel-${resolvedTab}`}
          role="tabpanel"
        >
          {panel}
        </div>
      </div>
    </PageFrame>
  );
};
