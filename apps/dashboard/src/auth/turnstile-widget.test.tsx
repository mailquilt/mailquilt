import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { authErrorMessage } from "./auth-client.ts";
import { TurnstileWidget } from "./turnstile-widget.tsx";

const SCRIPT_ID = "mailquilt-turnstile-script";

const findTurnstileScript = () =>
  document.querySelector<HTMLScriptElement>(`#${SCRIPT_ID}`);

const insertInFlightTurnstileScript = () => {
  const script = document.createElement("script");
  script.id = SCRIPT_ID;
  script.dataset.state = "loading";
  document.head.append(script);

  return script;
};

describe("authErrorMessage and TurnstileWidget", () => {
  afterEach(() => {
    findTurnstileScript()?.remove();
    delete window.turnstile;
    vi.restoreAllMocks();
  });

  it("maps Better Auth error codes to clear messages", () => {
    expect({
      invalidCode: authErrorMessage({ code: "INVALID_CODE" }),
      passwordNotSet: authErrorMessage({ code: "PASSWORD_NOT_SET" }),
      tooManyAttempts: authErrorMessage({
        code: "TOO_MANY_ATTEMPTS_REQUEST_NEW_CODE",
      }),
    }).toStrictEqual({
      invalidCode:
        "That verification code didn’t match. Check it and try again.",
      passwordNotSet:
        "This account doesn’t have a password because it was created with a social provider or magic link. Two-factor authentication currently requires a password-based account.",
      tooManyAttempts:
        "Too many incorrect codes. Sign in again to request a new one.",
    });
  });

  it("renders nothing and appends no script when siteKey is absent", () => {
    const appendSpy = vi.spyOn(document.head, "append");

    const { container } = render(
      <TurnstileWidget onToken={() => {}} resetSignal={0} siteKey={null} />
    );

    expect(container.innerHTML).toBe("");
    expect(appendSpy).not.toHaveBeenCalled();
  });

  it("replaces a failed script, shows retry UI on error, and moves focus to the verification group on retry", async () => {
    const staleScript = document.createElement("script");
    staleScript.id = SCRIPT_ID;
    staleScript.dataset.state = "error";
    document.head.append(staleScript);

    const appendSpy = vi.spyOn(document.head, "append");
    const tokens: (string | null)[] = [];

    render(
      <TurnstileWidget
        onToken={(token) => tokens.push(token)}
        resetSignal={0}
        siteKey="0x4AAAAAA_test_site_key"
      />
    );

    await expect(
      screen.findByText("Human verification failed to load.")
    ).resolves.toBeDefined();

    expect({
      appendedCount: appendSpy.mock.calls.length,
      lastToken: tokens.at(-1),
      remainingScript: findTurnstileScript(),
      staleConnected: staleScript.isConnected,
    }).toStrictEqual({
      appendedCount: 1,
      lastToken: null,
      remainingScript: null,
      staleConnected: false,
    });

    const retryButton = screen.getByRole("button", { name: "Try again" });
    retryButton.focus();

    window.turnstile = {
      remove: () => {},
      render: () => "widget-retry",
      reset: () => {},
    };

    fireEvent.click(retryButton);

    const group = await screen.findByRole("group", {
      name: "Human verification",
    });

    expect(document.activeElement).toBe(group);
  });

  it("shows load failure when the script load event fires without initializing window.turnstile", () => {
    const script = insertInFlightTurnstileScript();
    const tokens: (string | null)[] = [];

    render(
      <TurnstileWidget
        onToken={(token) => tokens.push(token)}
        resetSignal={0}
        siteKey="0x4AAAAAA_test_site_key"
      />
    );

    act(() => {
      script.dispatchEvent(new Event("load"));
    });

    expect(
      screen.getByText("Human verification failed to load.")
    ).toBeDefined();
    expect({
      lastToken: tokens.at(-1),
      remainingScript: findTurnstileScript(),
    }).toStrictEqual({
      lastToken: null,
      remainingScript: null,
    });
  });

  it("mounts on script load, handles callbacks, resets on resetSignal, and removes widget on unmount", () => {
    const script = insertInFlightTurnstileScript();
    const tokens: (string | null)[] = [];
    const resetIds: string[] = [];
    const removedIds: string[] = [];
    let renderedSiteKey: string | undefined;

    let capturedCallbacks:
      | {
          readonly callback: (token: string) => void;
          readonly "expired-callback": () => void;
          readonly "error-callback": () => void;
        }
      | undefined;

    const { rerender, unmount } = render(
      <TurnstileWidget
        onToken={(token) => tokens.push(token)}
        resetSignal={0}
        siteKey="0x4AAAAAA_test_site_key"
      />
    );

    window.turnstile = {
      remove: (widgetId) => {
        removedIds.push(widgetId);
      },
      render: (_container, options) => {
        renderedSiteKey = options.sitekey;
        capturedCallbacks = options;

        return "widget-42";
      },
      reset: (widgetId) => {
        resetIds.push(widgetId);
      },
    };

    act(() => {
      script.dispatchEvent(new Event("load"));
    });

    act(() => {
      capturedCallbacks?.callback("tok-1");
      capturedCallbacks?.["expired-callback"]();
      capturedCallbacks?.callback("tok-2");
      capturedCallbacks?.["error-callback"]();
    });

    rerender(
      <TurnstileWidget
        onToken={(token) => tokens.push(token)}
        resetSignal={1}
        siteKey="0x4AAAAAA_test_site_key"
      />
    );

    unmount();

    expect({
      removedIds,
      renderedSiteKey,
      resetIds,
      tokens,
    }).toStrictEqual({
      removedIds: ["widget-42"],
      renderedSiteKey: "0x4AAAAAA_test_site_key",
      resetIds: ["widget-42"],
      tokens: ["tok-1", null, "tok-2", null, null],
    });
  });

  it("shows retry UI when render throws synchronously on initial mount and recovers on retry", async () => {
    const tokens: (string | null)[] = [];
    const removedIds: string[] = [];
    let renderAttempts = 0;

    window.turnstile = {
      remove: (widgetId) => {
        removedIds.push(widgetId);
      },
      render: (_container, options) => {
        renderAttempts += 1;

        if (renderAttempts === 1) {
          throw new Error("Turnstile render failed");
        }

        options.callback("tok-recovered");

        return "widget-recovered";
      },
      reset: () => {},
    };

    const { unmount } = render(
      <TurnstileWidget
        onToken={(token) => tokens.push(token)}
        resetSignal={0}
        siteKey="0x4AAAAAA_test_site_key"
      />
    );

    expect(
      screen.getByText("Human verification failed to load.")
    ).toBeDefined();
    expect({
      removedIds,
      renderAttempts,
      tokens,
    }).toStrictEqual({
      removedIds: [],
      renderAttempts: 1,
      tokens: [null],
    });

    const retryButton = screen.getByRole("button", { name: "Try again" });
    retryButton.focus();
    fireEvent.click(retryButton);

    const group = await screen.findByRole("group", {
      name: "Human verification",
    });

    expect(document.activeElement).toBe(group);
    expect(screen.queryByText("Human verification failed to load.")).toBeNull();

    unmount();

    expect({
      removedIds,
      renderAttempts,
      tokens,
    }).toStrictEqual({
      removedIds: ["widget-recovered"],
      renderAttempts: 2,
      tokens: [null, "tok-recovered"],
    });
  });

  it("shows retry UI when render throws synchronously after the Turnstile script loads", () => {
    const script = insertInFlightTurnstileScript();
    const tokens: (string | null)[] = [];

    render(
      <TurnstileWidget
        onToken={(token) => tokens.push(token)}
        resetSignal={0}
        siteKey="0x4AAAAAA_test_site_key"
      />
    );

    window.turnstile = {
      remove: () => {},
      render: () => {
        throw new Error("Turnstile script render failed");
      },
      reset: () => {},
    };

    act(() => {
      script.dispatchEvent(new Event("load"));
    });

    expect(
      screen.getByText("Human verification failed to load.")
    ).toBeDefined();
    expect(tokens).toStrictEqual([null]);
  });

  it.each([
    { label: "undefined", returnValue: undefined },
    { label: "an empty string", returnValue: "" },
  ])(
    "treats $label returned from render as a failure without storing an invalid widget ID",
    ({ returnValue }) => {
      const tokens: (string | null)[] = [];
      const resetIds: string[] = [];
      const removedIds: string[] = [];

      window.turnstile = {
        remove: (widgetId) => {
          removedIds.push(widgetId);
        },
        render: () => returnValue,
        reset: (widgetId) => {
          resetIds.push(widgetId);
        },
      };

      const { rerender, unmount } = render(
        <TurnstileWidget
          onToken={(token) => tokens.push(token)}
          resetSignal={0}
          siteKey="0x4AAAAAA_test_site_key"
        />
      );

      expect(
        screen.getByText("Human verification failed to load.")
      ).toBeDefined();

      rerender(
        <TurnstileWidget
          onToken={(token) => tokens.push(token)}
          resetSignal={1}
          siteKey="0x4AAAAAA_test_site_key"
        />
      );

      unmount();

      expect({
        removedIds,
        resetIds,
        tokens,
      }).toStrictEqual({
        removedIds: [],
        resetIds: [],
        tokens: [null, null],
      });
    }
  );

  it("tolerates synchronous throws from reset on resetSignal and remove on unmount", () => {
    const tokens: (string | null)[] = [];
    const resetIds: string[] = [];
    const removedIds: string[] = [];

    window.turnstile = {
      remove: (widgetId) => {
        removedIds.push(widgetId);
        throw new Error("Turnstile remove failed");
      },
      render: () => "widget-lifecycle",
      reset: (widgetId) => {
        resetIds.push(widgetId);
        throw new Error("Turnstile reset failed");
      },
    };

    const { rerender, unmount } = render(
      <TurnstileWidget
        onToken={(token) => tokens.push(token)}
        resetSignal={0}
        siteKey="0x4AAAAAA_test_site_key"
      />
    );

    expect(() => {
      rerender(
        <TurnstileWidget
          onToken={(token) => tokens.push(token)}
          resetSignal={1}
          siteKey="0x4AAAAAA_test_site_key"
        />
      );
    }).not.toThrow();

    expect(() => {
      unmount();
    }).not.toThrow();

    expect({
      removedIds,
      resetIds,
      tokens,
    }).toStrictEqual({
      removedIds: ["widget-lifecycle"],
      resetIds: ["widget-lifecycle"],
      tokens: [null],
    });
  });

  it("does not immediately reset when mounted with a non-zero resetSignal", () => {
    const tokens: (string | null)[] = [];
    const resetIds: string[] = [];

    window.turnstile = {
      remove: () => {},
      render: () => "widget-nonzero",
      reset: (widgetId) => {
        resetIds.push(widgetId);
      },
    };

    const { rerender } = render(
      <TurnstileWidget
        onToken={(token) => tokens.push(token)}
        resetSignal={2}
        siteKey="0x4AAAAAA_test_site_key"
      />
    );

    expect(resetIds).toStrictEqual([]);
    expect(tokens).toStrictEqual([]);

    rerender(
      <TurnstileWidget
        onToken={(token) => tokens.push(token)}
        resetSignal={3}
        siteKey="0x4AAAAAA_test_site_key"
      />
    );

    expect(resetIds).toStrictEqual(["widget-nonzero"]);
    expect(tokens).toStrictEqual([null]);
  });
});
