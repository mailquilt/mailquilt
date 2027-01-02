import { Button } from "@cloudflare/kumo";
import type { AuthCaptchaProvider } from "@repo/domain";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";

import { useT } from "../i18n/i18n-context.tsx";
import { TurnstileWidget } from "./turnstile-widget.tsx";

/** Inline validation message shown when a captcha verification token is required. */
export const CAPTCHA_REQUIRED_MESSAGE =
  "Complete the verification challenge and try again.";

const HCAPTCHA_SCRIPT_ID = "mailquilt-hcaptcha-script";

const HCAPTCHA_ONLOAD_NAME = "__mailquiltHCaptchaOnLoad";

/** Time to wait after DOM script load for hCaptcha's onload callback before showing Retry. */
export const HCAPTCHA_READY_TIMEOUT_MS = 5000;

export const HCAPTCHA_SCRIPT_SRC = `https://js.hcaptcha.com/1/api.js?render=explicit&onload=${HCAPTCHA_ONLOAD_NAME}`;

const hcaptchaReadySubscribers = new Set<() => void>();

const ensureHCaptchaOnLoadCallback = () => {
  window[HCAPTCHA_ONLOAD_NAME] = () => {
    const existing = document.querySelector<HTMLScriptElement>(
      `#${HCAPTCHA_SCRIPT_ID}`
    );

    if (existing) {
      existing.dataset.state = "loaded";
    }

    for (const subscriber of hcaptchaReadySubscribers) {
      subscriber();
    }
  };
};

const readCaptchaTheme = () => {
  if (typeof document === "undefined") {
    return "light" as const;
  }

  return document.documentElement.dataset.mode === "dark"
    ? ("dark" as const)
    : ("light" as const);
};

const subscribeToThemeMode = (onChange: () => void) => {
  const observer =
    typeof document === "undefined" ? null : new MutationObserver(onChange);

  if (observer !== null) {
    observer.observe(document.documentElement, {
      attributeFilter: ["data-mode"],
      attributes: true,
    });
  }

  return () => observer?.disconnect();
};

const useCaptchaTheme = () =>
  useSyncExternalStore(
    subscribeToThemeMode,
    readCaptchaTheme,
    () => "light" as const
  );

interface HCaptchaApi {
  readonly remove: (widgetId: string) => void;
  readonly render: (
    container: HTMLElement,
    options: {
      readonly callback: (token: string) => void;
      readonly "error-callback": () => void;
      readonly "expired-callback": () => void;
      readonly sitekey: string;
      readonly theme?: "light" | "dark";
    }
  ) => string | number | null | undefined;
  readonly reset: (widgetId: string) => void;
}

const normalizeHCaptchaWidgetId = (
  widgetId: string | number | null | undefined
) => {
  if (widgetId === null || widgetId === undefined) {
    return null;
  }

  const str = String(widgetId).trim();

  return str.length > 0 ? str : null;
};

const removeHCaptchaWidget = (widgetId: string | null) => {
  if (widgetId === null || !window.hcaptcha) {
    return;
  }

  try {
    window.hcaptcha.remove(widgetId);
  } catch {
    // WARNING: hCaptcha's script can throw synchronously during teardown; swallow so unmounting never crashes auth pages.
  }
};

const resetHCaptchaWidget = (widgetId: string | null) => {
  if (widgetId === null || !window.hcaptcha) {
    return;
  }

  try {
    window.hcaptcha.reset(widgetId);
  } catch {
    // WARNING: hCaptcha's script can throw synchronously on reset; swallow because the token is already cleared.
  }
};

declare global {
  interface Window {
    __mailquiltHCaptchaOnLoad?: () => void;
    hcaptcha?: HCaptchaApi;
  }
}

/** Returns the shared hCaptcha script element, creating it once if absent or replacing a failed tag. */
export const getOrCreateHCaptchaScript = () => {
  const existing = document.querySelector<HTMLScriptElement>(
    `#${HCAPTCHA_SCRIPT_ID}`
  );

  if (existing) {
    const failed = existing.dataset.state === "error";

    const loadedWithoutApi =
      existing.dataset.state === "loaded" && !window.hcaptcha;

    if (!failed && !loadedWithoutApi) {
      return { isNew: false, script: existing };
    }

    existing.remove();
  }

  const script = document.createElement("script");
  script.id = HCAPTCHA_SCRIPT_ID;
  script.src = HCAPTCHA_SCRIPT_SRC;
  script.async = true;
  script.defer = true;
  script.dataset.state = "loading";

  // WARNING: permanent once-listeners ensure a script that fails after unmount still removes itself instead of stranding future mounts on a dead tag, and distinguish DOM load from hCaptcha's async onload callback so remounts do not duplicate the in-flight tag.
  script.addEventListener(
    "load",
    () => {
      if (script.dataset.state === "loading") {
        script.dataset.state = "script-loaded";
      }
    },
    { once: true }
  );

  script.addEventListener(
    "error",
    () => {
      script.dataset.state = "error";
      script.remove();
    },
    { once: true }
  );

  return { isNew: true, script };
};

interface AuthCaptchaConfig {
  readonly provider: "turnstile" | "hcaptcha";
  readonly siteKey: string;
}

/** Resolves the active captcha provider and site key from `InstanceStatus`. */
export const resolveAuthCaptcha = (status: {
  readonly authCaptchaProvider?: AuthCaptchaProvider | undefined;
  readonly hcaptchaSiteKey?: string | null | undefined;
  readonly turnstileSiteKey?: string | null | undefined;
}) => {
  if (status.authCaptchaProvider === "hcaptcha" && status.hcaptchaSiteKey) {
    return {
      provider: "hcaptcha",
      siteKey: status.hcaptchaSiteKey,
    } satisfies AuthCaptchaConfig;
  }

  if (status.authCaptchaProvider === "turnstile" && status.turnstileSiteKey) {
    return {
      provider: "turnstile",
      siteKey: status.turnstileSiteKey,
    } satisfies AuthCaptchaConfig;
  }

  if (status.authCaptchaProvider === undefined && status.turnstileSiteKey) {
    return {
      provider: "turnstile",
      siteKey: status.turnstileSiteKey,
    } satisfies AuthCaptchaConfig;
  }

  return null;
};

/**
 * hCaptcha widget for hosted auth forms. Renders nothing when `siteKey` is
 * absent so installs using Turnstile or self-hosted honeypot make zero
 * requests to hCaptcha.
 */
export const HCaptchaWidget = ({
  error,
  onToken,
  resetSignal,
  siteKey,
}: {
  readonly error?: string | null;
  readonly onToken: (token: string | null) => void;
  readonly resetSignal: number;
  readonly siteKey: string | null | undefined;
}) => {
  const tCommon = useT("common");
  const t = useT("homeAuth");
  const fieldsetRef = useRef<HTMLFieldSetElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const widgetIdRef = useRef<string | null>(null);
  const onTokenRef = useRef(onToken);
  const focusContainerOnRetryRef = useRef(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const theme = useCaptchaTheme();
  const renderedThemeRef = useRef(theme);
  const lastResetSignalRef = useRef(resetSignal);

  useEffect(() => {
    onTokenRef.current = onToken;
  }, [onToken]);

  useEffect(() => {
    if (renderedThemeRef.current !== theme) {
      renderedThemeRef.current = theme;
      onTokenRef.current(null);
    }
  }, [theme]);

  useEffect(() => {
    if (!loadFailed && focusContainerOnRetryRef.current) {
      focusContainerOnRetryRef.current = false;
      fieldsetRef.current?.focus();
    }
  }, [loadFailed]);

  useEffect(() => {
    if (!siteKey || loadFailed) {
      return;
    }

    let cancelled = false;

    const cleanupWidget = () => {
      const widgetId = widgetIdRef.current;
      widgetIdRef.current = null;
      removeHCaptchaWidget(widgetId);
    };

    const mountWidget = () => {
      if (cancelled || !containerRef.current || !window.hcaptcha) {
        return;
      }

      if (widgetIdRef.current !== null) {
        return;
      }

      let renderedWidgetId: string | null = null;

      try {
        renderedWidgetId = normalizeHCaptchaWidgetId(
          window.hcaptcha.render(containerRef.current, {
            callback: (token) => onTokenRef.current(token),
            "error-callback": () => onTokenRef.current(null),
            "expired-callback": () => onTokenRef.current(null),
            sitekey: siteKey,
            theme,
          })
        );
      } catch {
        renderedWidgetId = null;
      }

      if (renderedWidgetId === null) {
        widgetIdRef.current = null;
        onTokenRef.current(null);
        setLoadFailed(true);

        return;
      }

      widgetIdRef.current = renderedWidgetId;
    };

    if (window.hcaptcha) {
      mountWidget();
    } else {
      ensureHCaptchaOnLoadCallback();
      const { isNew, script } = getOrCreateHCaptchaScript();
      let readyTimeoutId: number | undefined;

      const clearReadyTimeout = () => {
        if (readyTimeoutId !== undefined) {
          window.clearTimeout(readyTimeoutId);
          readyTimeoutId = undefined;
        }
      };

      const failLoad = () => {
        clearReadyTimeout();
        script.dataset.state = "error";
        script.remove();

        if (cancelled) {
          return;
        }

        onTokenRef.current(null);
        setLoadFailed(true);
      };

      const scheduleReadyTimeout = () => {
        if (readyTimeoutId !== undefined || cancelled) {
          return;
        }

        readyTimeoutId = window.setTimeout(() => {
          readyTimeoutId = undefined;

          if (cancelled) {
            return;
          }

          if (window.hcaptcha) {
            mountWidget();

            return;
          }

          failLoad();
        }, HCAPTCHA_READY_TIMEOUT_MS);
      };

      const handleReady = () => {
        clearReadyTimeout();

        if (cancelled) {
          return;
        }

        if (!window.hcaptcha) {
          failLoad();

          return;
        }

        mountWidget();
      };

      const handleScriptLoad = () => {
        if (cancelled) {
          return;
        }

        if (window.hcaptcha) {
          clearReadyTimeout();
          mountWidget();

          return;
        }

        scheduleReadyTimeout();
      };

      const handleError = () => {
        failLoad();
      };

      hcaptchaReadySubscribers.add(handleReady);
      script.addEventListener("load", handleScriptLoad);
      script.addEventListener("error", handleError);

      if (isNew) {
        document.head.append(script);
      } else if (script.dataset.state === "script-loaded") {
        scheduleReadyTimeout();
      }

      return () => {
        cancelled = true;
        clearReadyTimeout();
        hcaptchaReadySubscribers.delete(handleReady);
        script.removeEventListener("load", handleScriptLoad);
        script.removeEventListener("error", handleError);
        cleanupWidget();
      };
    }

    return () => {
      cancelled = true;
      cleanupWidget();
    };
  }, [loadFailed, siteKey, theme]);

  useEffect(() => {
    if (resetSignal === lastResetSignalRef.current) {
      return;
    }

    lastResetSignalRef.current = resetSignal;
    onTokenRef.current(null);
    resetHCaptchaWidget(widgetIdRef.current);
  }, [resetSignal]);

  if (!siteKey) {
    return null;
  }

  return (
    <div className="flex flex-col gap-1.5">
      {loadFailed ? (
        <div
          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-kumo-line bg-kumo-recessed px-3 py-2.5 text-sm text-kumo-danger"
          role="alert"
        >
          <span>{t("authCaptchaLoadFailed")}</span>
          <Button
            onClick={() => {
              focusContainerOnRetryRef.current = true;
              setLoadFailed(false);
            }}
            size="sm"
            type="button"
            variant="secondary"
          >
            {tCommon("tryAgain")}
          </Button>
        </div>
      ) : (
        <fieldset
          aria-invalid={error ? true : undefined}
          aria-label={t("authCaptchaLabel")}
          className={`min-h-16 outline-none ${
            error ? "rounded-lg border border-kumo-danger p-0" : "border-0 p-0"
          }`}
          ref={fieldsetRef}
          tabIndex={-1}
        >
          <div ref={containerRef} />
        </fieldset>
      )}
      {error && !loadFailed ? (
        <p className="text-sm text-kumo-danger" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
};

/**
 * Provider-aware auth captcha widget supporting Cloudflare Turnstile and
 * hCaptcha. Renders nothing when `siteKey` is absent.
 */
export const CaptchaWidget = ({
  error,
  onToken,
  provider = "turnstile",
  resetSignal,
  siteKey,
}: {
  readonly error?: string | null;
  readonly onToken: (token: string | null) => void;
  readonly provider?: "turnstile" | "hcaptcha" | undefined;
  readonly resetSignal: number;
  readonly siteKey: string | null | undefined;
}) => {
  if (!siteKey) {
    return null;
  }

  if (provider === "hcaptcha") {
    return (
      <HCaptchaWidget
        error={error}
        onToken={onToken}
        resetSignal={resetSignal}
        siteKey={siteKey}
      />
    );
  }

  return (
    <TurnstileWidget
      error={error}
      onToken={onToken}
      resetSignal={resetSignal}
      siteKey={siteKey}
    />
  );
};
