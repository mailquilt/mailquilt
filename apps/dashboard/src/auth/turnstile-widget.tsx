import { Button } from "@cloudflare/kumo";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";

/** Inline validation message shown when a Turnstile verification token is required. */
export const TURNSTILE_REQUIRED_MESSAGE =
  "Complete the verification challenge and try again.";

const TURNSTILE_SCRIPT_ID = "mailquilt-turnstile-script";

const TURNSTILE_SCRIPT_SRC =
  "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";

const readTurnstileTheme = () => {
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

const useTurnstileTheme = () =>
  useSyncExternalStore(
    subscribeToThemeMode,
    readTurnstileTheme,
    () => "light" as const
  );

interface TurnstileApi {
  readonly render: (
    container: HTMLElement,
    options: {
      readonly sitekey: string;
      readonly callback: (token: string) => void;
      readonly "expired-callback": () => void;
      readonly "error-callback": () => void;
      readonly theme?: "auto" | "light" | "dark";
    }
  ) => string | null | undefined;
  readonly reset: (widgetId: string) => void;
  readonly remove: (widgetId: string) => void;
}

const normalizeWidgetId = (widgetId: string | null | undefined) => {
  if (!widgetId) {
    return null;
  }

  return widgetId.trim().length > 0 ? widgetId : null;
};

const removeTurnstileWidget = (widgetId: string | null) => {
  if (widgetId === null || !window.turnstile) {
    return;
  }

  try {
    window.turnstile.remove(widgetId);
  } catch {
    // WARNING: Cloudflare's script can throw synchronously during teardown; swallow so unmounting never crashes auth pages.
  }
};

const resetTurnstileWidget = (widgetId: string | null) => {
  if (widgetId === null || !window.turnstile) {
    return;
  }

  try {
    window.turnstile.reset(widgetId);
  } catch {
    // WARNING: Cloudflare's script can throw synchronously on reset; swallow because the token is already cleared.
  }
};

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

const getOrCreateTurnstileScript = () => {
  const existing = document.querySelector<HTMLScriptElement>(
    `#${TURNSTILE_SCRIPT_ID}`
  );

  if (existing) {
    const failed = existing.dataset.state === "error";

    const loadedWithoutApi =
      existing.dataset.state === "loaded" && !window.turnstile;

    if (!failed && !loadedWithoutApi) {
      return { isNew: false, script: existing };
    }

    existing.remove();
  }

  const script = document.createElement("script");
  script.id = TURNSTILE_SCRIPT_ID;
  script.src = TURNSTILE_SCRIPT_SRC;
  script.async = true;
  script.defer = true;
  script.dataset.state = "loading";

  // WARNING: permanent once-listeners ensure a script that fails after unmount still removes itself instead of stranding future mounts on a dead tag.
  script.addEventListener(
    "load",
    () => {
      script.dataset.state = "loaded";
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

/**
 * Cloudflare Turnstile widget for hosted auth forms (#38). Renders nothing
 * when `siteKey` is absent so self-hosted installs are unaffected and make
 * no external requests.
 */
export const TurnstileWidget = ({
  error,
  onToken,
  resetSignal,
  siteKey,
}: {
  readonly siteKey: string | null | undefined;
  readonly resetSignal: number;
  readonly onToken: (token: string | null) => void;
  readonly error?: string | null;
}) => {
  const fieldsetRef = useRef<HTMLFieldSetElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const widgetIdRef = useRef<string | null>(null);
  const onTokenRef = useRef(onToken);
  const focusContainerOnRetryRef = useRef(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const theme = useTurnstileTheme();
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
      removeTurnstileWidget(widgetId);
    };

    const mountWidget = () => {
      if (cancelled || !containerRef.current || !window.turnstile) {
        return;
      }

      if (widgetIdRef.current !== null) {
        return;
      }

      let renderedWidgetId: string | null = null;

      try {
        renderedWidgetId = normalizeWidgetId(
          window.turnstile.render(containerRef.current, {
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

    if (window.turnstile) {
      mountWidget();
    } else {
      const { isNew, script } = getOrCreateTurnstileScript();

      const handleLoad = () => {
        if (cancelled) {
          return;
        }

        if (!window.turnstile) {
          script.remove();
          onTokenRef.current(null);
          setLoadFailed(true);

          return;
        }

        mountWidget();
      };

      const handleError = () => {
        script.remove();

        if (cancelled) {
          return;
        }

        onTokenRef.current(null);
        setLoadFailed(true);
      };

      script.addEventListener("load", handleLoad);
      script.addEventListener("error", handleError);

      if (isNew) {
        document.head.append(script);
      }

      return () => {
        cancelled = true;
        script.removeEventListener("load", handleLoad);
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
    resetTurnstileWidget(widgetIdRef.current);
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
          <span>Human verification failed to load.</span>
          <Button
            onClick={() => {
              focusContainerOnRetryRef.current = true;
              setLoadFailed(false);
            }}
            size="sm"
            type="button"
            variant="secondary"
          >
            Try again
          </Button>
        </div>
      ) : (
        <fieldset
          aria-invalid={error ? true : undefined}
          aria-label="Human verification"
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
