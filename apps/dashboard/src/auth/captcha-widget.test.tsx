import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  CaptchaWidget,
  getOrCreateHCaptchaScript,
  HCAPTCHA_READY_TIMEOUT_MS,
  HCAPTCHA_SCRIPT_SRC,
  HCaptchaWidget,
  resolveAuthCaptcha,
} from "./captcha-widget.tsx";

const insertInFlightHCaptchaScript = () => {
  const script = document.createElement("script");
  script.id = "mailquilt-hcaptcha-script";
  script.dataset.state = "loading";
  document.head.append(script);

  return script;
};

describe(resolveAuthCaptcha, () => {
  it("selects hCaptcha, Turnstile, legacy Turnstile fallback, or null", () => {
    expect({
      hcaptcha: resolveAuthCaptcha({
        authCaptchaProvider: "hcaptcha",
        hcaptchaSiteKey: "hc-key",
        turnstileSiteKey: null,
      }),
      legacy: resolveAuthCaptcha({
        turnstileSiteKey: "legacy-ts-key",
      }),
      none: resolveAuthCaptcha({
        authCaptchaProvider: "none",
        hcaptchaSiteKey: "hc-key",
        turnstileSiteKey: "ts-key",
      }),
      turnstile: resolveAuthCaptcha({
        authCaptchaProvider: "turnstile",
        hcaptchaSiteKey: null,
        turnstileSiteKey: "ts-key",
      }),
    }).toStrictEqual({
      hcaptcha: { provider: "hcaptcha", siteKey: "hc-key" },
      legacy: { provider: "turnstile", siteKey: "legacy-ts-key" },
      none: null,
      turnstile: { provider: "turnstile", siteKey: "ts-key" },
    });
  });
});

describe(HCaptchaWidget, () => {
  beforeEach(() => {
    document.head.innerHTML = "";
    document.documentElement.dataset.mode = "light";
    delete window.hcaptcha;
    delete window.__mailquiltHCaptchaOnLoad;
  });

  afterEach(() => {
    vi.useRealTimers();
    document.head.innerHTML = "";
    delete window.hcaptcha;
    delete window.__mailquiltHCaptchaOnLoad;
    vi.restoreAllMocks();
  });

  it("renders nothing when siteKey is null or empty", () => {
    const { container } = render(
      <CaptchaWidget
        onToken={() => {}}
        provider="hcaptcha"
        resetSignal={0}
        siteKey={null}
      />
    );

    expect({
      hasChild: container.firstChild !== null,
      hasScript: document.querySelector("#mailquilt-hcaptcha-script") !== null,
    }).toStrictEqual({ hasChild: false, hasScript: false });
  });

  it("uses the explicit-render hCaptcha script URL with the onload callback parameter", () => {
    const parsedScriptSrc = new URL(HCAPTCHA_SCRIPT_SRC);

    expect({
      hostname: parsedScriptSrc.hostname,
      onloadParam: parsedScriptSrc.searchParams.get("onload"),
      pathname: parsedScriptSrc.pathname,
      renderParam: parsedScriptSrc.searchParams.get("render"),
    }).toStrictEqual({
      hostname: "js.hcaptcha.com",
      onloadParam: "__mailquiltHCaptchaOnLoad",
      pathname: "/1/api.js",
      renderParam: "explicit",
    });
  });

  it("renders explicitly on the onload callback, passes tokens, resets, and cleans up", () => {
    const tokenCalls: (string | null)[] = [];
    const resetCalls: string[] = [];
    const removeCalls: string[] = [];
    const renderOptions: { sitekey: string; theme?: "light" | "dark" }[] = [];
    let capturedCallback: ((token: string) => void) | undefined;
    insertInFlightHCaptchaScript();

    const { rerender, unmount } = render(
      <CaptchaWidget
        onToken={(token) => {
          tokenCalls.push(token);
        }}
        provider="hcaptcha"
        resetSignal={0}
        siteKey="hc-site-key"
      />
    );

    window.hcaptcha = {
      remove: (widgetId) => {
        removeCalls.push(widgetId);
      },
      render: (_el, options) => {
        renderOptions.push({ sitekey: options.sitekey, theme: options.theme });
        capturedCallback = options.callback;

        return 42;
      },
      reset: (widgetId) => {
        resetCalls.push(widgetId);
      },
    };

    act(() => {
      window.__mailquiltHCaptchaOnLoad?.();
    });

    act(() => {
      capturedCallback?.("hc-token-123");
    });

    rerender(
      <CaptchaWidget
        onToken={(token) => {
          tokenCalls.push(token);
        }}
        provider="hcaptcha"
        resetSignal={1}
        siteKey="hc-site-key"
      />
    );

    unmount();

    expect({
      removeCalls,
      renderOptions,
      resetCalls,
      tokenCalls,
    }).toStrictEqual({
      removeCalls: ["42"],
      renderOptions: [{ sitekey: "hc-site-key", theme: "light" }],
      resetCalls: ["42"],
      tokenCalls: ["hc-token-123", null],
    });
  });

  it("shows retry state when script load fails and mounts cleanly on retry", async () => {
    const script = insertInFlightHCaptchaScript();

    render(
      <CaptchaWidget
        onToken={() => {}}
        provider="hcaptcha"
        resetSignal={0}
        siteKey="hc-site-key"
      />
    );

    act(() => {
      script.dispatchEvent(new Event("error"));
    });

    const alertText = screen.getByRole("alert").textContent;

    window.hcaptcha = {
      remove: () => {},
      render: () => "retry-widget-1",
      reset: () => {},
    };

    fireEvent.click(screen.getByRole("button", { name: "Try again" }));

    const group = await screen.findByRole("group", {
      name: "Human verification",
    });

    expect({
      alertText,
      retriedGroupVisible: group !== null,
    }).toStrictEqual({
      alertText: expect.stringContaining("Human verification failed to load."),
      retriedGroupVisible: true,
    });
  });

  it("marks DOM load as script-loaded without duplicating the in-flight tag on remount", () => {
    const created = getOrCreateHCaptchaScript();
    created.script.removeAttribute("src");
    document.head.append(created.script);

    const first = render(
      <CaptchaWidget
        onToken={() => {}}
        provider="hcaptcha"
        resetSignal={0}
        siteKey="hc-site-key"
      />
    );

    act(() => {
      created.script.dispatchEvent(new Event("load"));
    });

    const stateAfterDomLoad = created.script.dataset.state;
    const reused = getOrCreateHCaptchaScript();
    first.unmount();

    const second = render(
      <CaptchaWidget
        onToken={() => {}}
        provider="hcaptcha"
        resetSignal={0}
        siteKey="hc-site-key"
      />
    );

    const scriptsAfterRemount = document.querySelectorAll<HTMLScriptElement>(
      "#mailquilt-hcaptcha-script"
    );

    let renderedSiteKey: string | null = null;

    window.hcaptcha = {
      remove: () => {},
      render: (_el, options) => {
        renderedSiteKey = options.sitekey;

        return "widget-remounted";
      },
      reset: () => {},
    };

    act(() => {
      window.__mailquiltHCaptchaOnLoad?.();
    });

    const stateAfterOnLoad = created.script.dataset.state;
    second.unmount();

    expect({
      isNewInitial: created.isNew,
      isNewReused: reused.isNew,
      renderedSiteKey,
      sameScriptElement:
        reused.script === created.script &&
        scriptsAfterRemount[0] === created.script,
      scriptCount: scriptsAfterRemount.length,
      stateAfterDomLoad,
      stateAfterOnLoad,
    }).toStrictEqual({
      isNewInitial: true,
      isNewReused: false,
      renderedSiteKey: "hc-site-key",
      sameScriptElement: true,
      scriptCount: 1,
      stateAfterDomLoad: "script-loaded",
      stateAfterOnLoad: "loaded",
    });
  });

  it("recovers into retry state when api.js loads without invoking onload and mounts on retry", () => {
    vi.useFakeTimers();
    const blockedScript = insertInFlightHCaptchaScript();

    render(
      <CaptchaWidget
        onToken={() => {}}
        provider="hcaptcha"
        resetSignal={0}
        siteKey="hc-site-key"
      />
    );

    act(() => {
      blockedScript.dispatchEvent(new Event("load"));
    });

    act(() => {
      vi.advanceTimersByTime(HCAPTCHA_READY_TIMEOUT_MS);
    });

    const alertText = screen.getByRole("alert").textContent;

    const scriptRemovedAfterTimeout =
      document.querySelector("#mailquilt-hcaptcha-script") === null;

    const retryScript = insertInFlightHCaptchaScript();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));

    let retriedRenderCount = 0;

    window.hcaptcha = {
      remove: () => {},
      render: () => {
        retriedRenderCount += 1;

        return "widget-after-timeout";
      },
      reset: () => {},
    };

    act(() => {
      window.__mailquiltHCaptchaOnLoad?.();
    });

    expect({
      alertText,
      retriedRenderCount,
      retryScriptState: retryScript.dataset.state,
      scriptRemovedAfterTimeout,
    }).toStrictEqual({
      alertText: expect.stringContaining("Human verification failed to load."),
      retriedRenderCount: 1,
      retryScriptState: "loaded",
      scriptRemovedAfterTimeout: true,
    });
  });
});
