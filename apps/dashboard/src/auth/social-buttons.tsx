import { Banner } from "@cloudflare/kumo";
import { useMutation } from "@tanstack/react-query";
import { useEffect } from "react";

import { useT } from "../i18n/i18n-context.tsx";
import { WarningCircleIcon } from "../icons/icons.tsx";
import { BusyButton } from "../layout/busy-button.tsx";
import {
  authClient,
  authErrorMessage,
  turnstileFetchOptions,
} from "./auth-client.ts";

export interface SocialProvidersCapability {
  readonly github: boolean;
  readonly google: boolean;
}

const GoogleMark = () => (
  <svg
    aria-hidden="true"
    className="size-4.5 shrink-0"
    fill="none"
    viewBox="0 0 24 24"
  >
    <path
      d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.1Z"
      fill="var(--mq-google-blue)"
    />
    <path
      d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23Z"
      fill="var(--mq-google-green)"
    />
    <path
      d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62Z"
      fill="var(--mq-google-yellow)"
    />
    <path
      d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53Z"
      fill="var(--mq-google-red)"
    />
  </svg>
);

const GitHubMark = () => (
  <svg
    aria-hidden="true"
    className="size-4.5 shrink-0"
    fill="currentColor"
    viewBox="0 0 24 24"
  >
    <path d="M12 1.5C6.2 1.5 1.5 6.2 1.5 12c0 4.64 3.01 8.58 7.18 9.97.53.1.72-.23.72-.5 0-.25-.01-1.07-.01-1.94-2.92.63-3.54-1.24-3.54-1.24-.48-1.22-1.17-1.54-1.17-1.54-.95-.65.07-.64.07-.64 1.06.07 1.61 1.09 1.61 1.09.94 1.61 2.46 1.14 3.06.87.1-.68.37-1.14.67-1.41-2.33-.26-4.78-1.17-4.78-5.19 0-1.15.41-2.08 1.08-2.82-.11-.26-.47-1.33.1-2.78 0 0 .88-.28 2.89 1.08a10.03 10.03 0 0 1 5.26 0c2-1.36 2.89-1.08 2.89-1.08.57 1.45.21 2.52.1 2.78.67.74 1.08 1.67 1.08 2.82 0 4.03-2.46 4.92-4.8 5.18.38.33.71.97.71 1.95 0 1.41-.01 2.55-.01 2.9 0 .28.19.61.72.5A10.5 10.5 0 0 0 22.5 12c0-5.8-4.7-10.5-10.5-10.5Z" />
  </svg>
);

const SocialProviderButton = ({
  activeProvider,
  compact,
  disabled = false,
  label,
  mark,
  onSelect,
  provider,
}: {
  readonly activeProvider: "github" | "google" | null;
  readonly compact: boolean;
  readonly disabled?: boolean;
  readonly label: string;
  readonly mark: React.ReactNode;
  readonly onSelect: (provider: "github" | "google") => void;
  readonly provider: "github" | "google";
}) => {
  const t = useT("homeAuth");
  const continueWith = t("authSocialContinueWith", { provider: label });

  return (
    <BusyButton
      aria-disabled={
        disabled || (activeProvider !== null && activeProvider !== provider)
      }
      aria-label={compact ? continueWith : undefined}
      busy={activeProvider === provider}
      busyLabel={t("authSocialContinuingBusy")}
      className="w-full justify-center gap-2.5 max-sm:h-11 pointer-coarse:h-11"
      onClick={() => onSelect(provider)}
      type="button"
      variant="secondary"
    >
      {mark}
      {compact ? label : continueWith}
    </BusyButton>
  );
};

/**
 * Shared Google and GitHub OAuth sign-in buttons, used on Sign in, Sign up,
 * and Invitation acceptance.
 */
export const SocialButtons = ({
  callbackURL = "/",
  compact = false,
  disabled = false,
  dividerLabel,
  errorCallbackURL = "/sign-in",
  onPendingChange,
  onRequireTurnstile,
  onResetTurnstile,
  onStart,
  providers,
  turnstileSiteKey,
  turnstileToken,
}: {
  readonly callbackURL?: string;
  readonly compact?: boolean;
  readonly disabled?: boolean;
  readonly dividerLabel?: string;
  readonly errorCallbackURL?: string;
  readonly onPendingChange?: ((pending: boolean) => void) | undefined;
  readonly onRequireTurnstile: () => void;
  readonly onResetTurnstile: () => void;
  readonly onStart: () => void;
  readonly providers: SocialProvidersCapability;
  readonly turnstileSiteKey: string | null | undefined;
  readonly turnstileToken: string | null;
}) => {
  const t = useT("homeAuth");
  const resolvedDividerLabel = dividerLabel ?? t("authSocialDivider");

  const social = useMutation({
    mutationFn: (input: {
      readonly provider: "github" | "google";
      readonly token: string | null;
    }) =>
      authClient.signIn.social({
        callbackURL,
        errorCallbackURL,
        fetchOptions: turnstileFetchOptions(input.token),
        provider: input.provider,
      }),
    onError: () => {
      if (turnstileSiteKey) {
        onResetTurnstile();
      }
    },
    onSuccess: (result) => {
      if (result.error && turnstileSiteKey) {
        onResetTurnstile();
      }
    },
  });

  useEffect(() => {
    onPendingChange?.(social.isPending);
  }, [onPendingChange, social.isPending]);

  const startSocial = (provider: "github" | "google") => {
    if (social.isPending || disabled) {
      return;
    }

    if (turnstileSiteKey && !turnstileToken) {
      onRequireTurnstile();

      return;
    }

    const token = turnstileToken;
    onStart();
    social.mutate({ provider, token });
  };

  const activeProvider = social.isPending ? social.variables.provider : null;
  const sideBySide = compact && providers.google && providers.github;

  return (
    <div className={`flex flex-col ${compact ? "gap-3" : "gap-4"}`}>
      {social.data?.error ? (
        <Banner
          icon={<WarningCircleIcon />}
          role="alert"
          title={authErrorMessage(social.data.error, t)}
          variant="error"
        />
      ) : null}
      {social.isError ? (
        <Banner
          icon={<WarningCircleIcon />}
          role="alert"
          title={t("authErrorUnreachable")}
          variant="error"
        />
      ) : null}
      <div
        className={
          sideBySide ? "grid grid-cols-2 gap-2.5" : "flex flex-col gap-2.5"
        }
      >
        {providers.google ? (
          <SocialProviderButton
            activeProvider={activeProvider}
            compact={compact}
            disabled={disabled}
            label="Google"
            mark={<GoogleMark />}
            onSelect={startSocial}
            provider="google"
          />
        ) : null}
        {providers.github ? (
          <SocialProviderButton
            activeProvider={activeProvider}
            compact={compact}
            disabled={disabled}
            label="GitHub"
            mark={<GitHubMark />}
            onSelect={startSocial}
            provider="github"
          />
        ) : null}
      </div>
      <div className="flex items-center gap-3 text-xs text-kumo-subtle">
        <span className="h-px flex-1 bg-kumo-line" />
        <span>{resolvedDividerLabel}</span>
        <span className="h-px flex-1 bg-kumo-line" />
      </div>
    </div>
  );
};
