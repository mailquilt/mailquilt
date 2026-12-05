import { Button } from "@cloudflare/kumo";
import { useEffect, useRef, useState } from "react";

const TURNSTILE_SCRIPT_ID = "mailquilt-turnstile-script";

const TURNSTILE_SCRIPT_SRC =
  "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";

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
  ) => string;
  readonly reset: (widgetId: string) => void;
  readonly remove: (widgetId: string) => void;
}

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

const loadTurnstileScript = () => {
  const existing = document.querySelector<HTMLScriptElement>(
    `#${TURNSTILE_SCRIPT_ID}`
  );

  if (existing) {
    const failed = existing.dataset.state === "error";

    const loadedWithoutApi =
      existing.dataset.state === "loaded" && !window.turnstile;

    if (!failed && !loadedWithoutApi) {
      return existing;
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

  document.head.append(script);

  return script;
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
  const containerRef = useRef<HTMLDivElement>(null);
  const widgetIdRef = useRef<string | null>(null);
  const onTokenRef = useRef(onToken);
  const [loadFailed, setLoadFailed] = useState(false);

  useEffect(() => {
    onTokenRef.current = onToken;
  }, [onToken]);

  useEffect(() => {
    if (!siteKey || loadFailed) {
      return;
    }

    let cancelled = false;

    const mountWidget = () => {
      if (cancelled || !containerRef.current || !window.turnstile) {
        return;
      }

      if (widgetIdRef.current !== null) {
        return;
      }

      widgetIdRef.current = window.turnstile.render(containerRef.current, {
        callback: (token) => onTokenRef.current(token),
        "error-callback": () => onTokenRef.current(null),
        "expired-callback": () => onTokenRef.current(null),
        sitekey: siteKey,
        theme: "auto",
      });
    };

    if (window.turnstile) {
      mountWidget();
    } else {
      const script = loadTurnstileScript();

      const handleError = () => {
        script.remove();

        if (cancelled) {
          return;
        }

        onTokenRef.current(null);
        setLoadFailed(true);
      };

      script.addEventListener("load", mountWidget);
      script.addEventListener("error", handleError);

      return () => {
        cancelled = true;
        script.removeEventListener("load", mountWidget);
        script.removeEventListener("error", handleError);

        if (widgetIdRef.current !== null && window.turnstile) {
          window.turnstile.remove(widgetIdRef.current);
          widgetIdRef.current = null;
        }
      };
    }

    return () => {
      cancelled = true;

      if (widgetIdRef.current !== null && window.turnstile) {
        window.turnstile.remove(widgetIdRef.current);
        widgetIdRef.current = null;
      }
    };
  }, [loadFailed, siteKey]);

  useEffect(() => {
    if (resetSignal === 0) {
      return;
    }

    onTokenRef.current(null);

    if (widgetIdRef.current !== null && window.turnstile) {
      window.turnstile.reset(widgetIdRef.current);
    }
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
            onClick={() => setLoadFailed(false)}
            size="sm"
            type="button"
            variant="secondary"
          >
            Try again
          </Button>
        </div>
      ) : (
        <div
          aria-label="Human verification"
          className="min-h-16"
          ref={containerRef}
        />
      )}
      {error && !loadFailed ? (
        <p className="text-sm text-kumo-danger" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
};
