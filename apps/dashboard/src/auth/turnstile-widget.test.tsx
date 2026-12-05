import { render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { authErrorMessage } from "./auth-client.ts";
import { TurnstileWidget } from "./turnstile-widget.tsx";

const SCRIPT_ID = "mailquilt-turnstile-script";

describe("authErrorMessage and TurnstileWidget", () => {
  afterEach(() => {
    document.querySelector(`#${SCRIPT_ID}`)?.remove();
    delete window.turnstile;
  });

  it("maps Better Auth TOO_MANY_ATTEMPTS_REQUEST_NEW_CODE to a clear message", () => {
    expect(
      authErrorMessage({ code: "TOO_MANY_ATTEMPTS_REQUEST_NEW_CODE" })
    ).toBe("Too many incorrect codes. Sign in again to request a new one.");
  });

  it("replaces a failed Turnstile script tag and does not leave a dead script element behind after error", () => {
    const staleScript = document.createElement("script");
    staleScript.id = SCRIPT_ID;
    staleScript.dataset.state = "error";
    document.head.append(staleScript);

    const appendSpy = vi.spyOn(document.head, "append");

    const mounted = render(
      <TurnstileWidget
        onToken={vi.fn<(token: string | null) => void>()}
        resetSignal={0}
        siteKey="0x4AAAAAA_test_site_key"
      />
    );

    expect(staleScript.isConnected).toBeFalsy();
    expect(appendSpy).toHaveBeenCalledOnce();

    mounted.unmount();

    expect(document.querySelector(`#${SCRIPT_ID}`)).toBeNull();
    appendSpy.mockRestore();
  });
});
