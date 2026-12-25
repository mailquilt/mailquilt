import { QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createTestQueryClient } from "../test-query-client.ts";
import { server } from "../test-setup.ts";
import {
  CheckInbox,
  clearVerificationEmail,
  readVerificationEmail,
  rememberVerificationEmail,
  RESEND_COOLDOWN_SECONDS,
} from "./check-inbox.tsx";

let handedOver: unknown;

const renderCheckInbox = (
  email: string | undefined,
  turnstileSiteKey?: string | null
) =>
  render(
    <QueryClientProvider client={createTestQueryClient()}>
      <CheckInbox
        email={email}
        onSent={(sentTo) => {
          handedOver = sentTo;
        }}
        turnstileSiteKey={turnstileSiteKey}
      />
    </QueryClientProvider>
  );

describe("check your inbox", () => {
  afterEach(() => {
    vi.useRealTimers();
    handedOver = undefined;
    clearVerificationEmail();
  });

  it("offers no inbox button when the provider isn't known", () => {
    renderCheckInbox("ada@northwind.studio");

    expect(screen.queryByRole("link", { name: /^Open /u })).toBeNull();
  });

  it("opens Gmail on a search for the email, spam included", () => {
    renderCheckInbox("ada@gmail.com");

    const link = screen.getByRole("link", { name: "Open Gmail" });

    expect(link.getAttribute("href")).toContain("in%3Aanywhere");
  });

  it("lets the person send a new link only after the cooldown", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] });
    let sent = 0;
    server.use(
      http.post("*/api/auth/send-verification-email", () => {
        sent += 1;

        return HttpResponse.json({ status: true });
      })
    );

    renderCheckInbox("ada@northwind.studio");

    expect(
      screen
        .getByRole("button", {
          name: `Send a new link in ${RESEND_COOLDOWN_SECONDS}s`,
        })
        .hasAttribute("disabled")
    ).toBeTruthy();

    for (let second = 0; second < RESEND_COOLDOWN_SECONDS; second += 1) {
      act(() => {
        vi.advanceTimersByTime(1000);
      });
    }

    vi.useRealTimers();
    fireEvent.click(screen.getByRole("button", { name: "Send a new link" }));

    await expect(
      screen.findByText("We sent a new link to ada@northwind.studio.")
    ).resolves.toBeDefined();
    expect(sent).toBe(1);
  });

  it("unlocks a new link once the minute has passed, even after the tab slept", () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] });

    renderCheckInbox("ada@northwind.studio");
    act(() => {
      vi.setSystemTime(Date.now() + 2 * 60 * 1000);
      vi.advanceTimersByTime(1000);
    });

    expect(
      screen
        .getByRole("button", { name: "Send a new link" })
        .hasAttribute("disabled")
    ).toBeFalsy();
  });

  it("clears the not-sent message once the address is edited", async () => {
    server.use(
      http.post("*/api/auth/send-verification-email", () =>
        HttpResponse.json({ message: "Unavailable" }, { status: 503 })
      )
    );

    renderCheckInbox(undefined);
    fireEvent.change(screen.getByLabelText("Email"), {
      target: { value: "ada@northwind.studio" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send a new link" }));
    await expect(screen.findByRole("alert")).resolves.toBeDefined();

    fireEvent.change(screen.getByLabelText("Email"), {
      target: { value: "ada@northwind.org" },
    });

    await expect.poll(() => screen.queryByRole("alert")).toBeNull();
  });

  it("asks for the address when it was opened without one, then sends a link", async () => {
    server.use(
      http.post("*/api/auth/send-verification-email", () =>
        HttpResponse.json({ status: true })
      )
    );

    renderCheckInbox(undefined);
    fireEvent.change(screen.getByLabelText("Email"), {
      target: { value: "ada@northwind.studio" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send a new link" }));

    await expect.poll(() => handedOver).toBe("ada@northwind.studio");
  });

  it("does not restart the resend cooldown when resending fails with a non-rate-limit error", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] });
    server.use(
      http.post("*/api/auth/send-verification-email", () =>
        HttpResponse.json({ message: "Unavailable" }, { status: 503 })
      )
    );

    renderCheckInbox("ada@northwind.studio");

    act(() => {
      vi.setSystemTime(Date.now() + RESEND_COOLDOWN_SECONDS * 1000);
      vi.advanceTimersByTime(1000);
    });

    vi.useRealTimers();
    fireEvent.click(screen.getByRole("button", { name: "Send a new link" }));

    await expect(
      screen.findByText(
        "The link couldn’t be sent. Wait a minute, then try again."
      )
    ).resolves.toBeDefined();

    expect(
      screen
        .getByRole("button", { name: "Send a new link" })
        .hasAttribute("disabled")
    ).toBeFalsy();
  });

  it("restarts the resend cooldown when the server returns 429 rate limited", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] });
    server.use(
      http.post("*/api/auth/send-verification-email", () =>
        HttpResponse.json({ message: "Too many requests" }, { status: 429 })
      )
    );

    renderCheckInbox("ada@northwind.studio");

    act(() => {
      vi.setSystemTime(Date.now() + RESEND_COOLDOWN_SECONDS * 1000);
      vi.advanceTimersByTime(1000);
    });

    vi.useRealTimers();
    fireEvent.click(screen.getByRole("button", { name: "Send a new link" }));

    await expect(
      screen.findByText(
        "The link couldn’t be sent. Wait a minute, then try again."
      )
    ).resolves.toBeDefined();

    const cooldownButton = screen.getByRole("button", {
      name: /^Send a new link in \d+s$/u,
    });

    expect(cooldownButton.hasAttribute("disabled")).toBeTruthy();
  });

  it("persists and clears verificationEmail in sessionStorage", () => {
    expect(readVerificationEmail()).toBeUndefined();
    rememberVerificationEmail("ada@northwind.studio");
    expect(readVerificationEmail()).toBe("ada@northwind.studio");
    clearVerificationEmail();
    expect(readVerificationEmail()).toBeUndefined();
  });

  it("gates hosted resend behind Turnstile, sends x-turnstile-token, and resets on error and success", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] });
    let capturedHeader: string | null = null;
    let requestCount = 0;
    let resetCalls = 0;
    let widgetCallback: ((token: string) => void) | undefined;

    window.turnstile = {
      remove: () => {},
      render: (_container, options) => {
        widgetCallback = options.callback;

        return "resend-widget-1";
      },
      reset: () => {
        resetCalls += 1;
      },
    };

    server.use(
      http.post("*/api/auth/send-verification-email", ({ request }) => {
        requestCount += 1;
        capturedHeader = request.headers.get("x-turnstile-token");

        if (requestCount === 1) {
          return HttpResponse.json(
            { code: "CAPTCHA_FAILED", message: "Captcha failed" },
            { status: 403 }
          );
        }

        return HttpResponse.json({ status: true });
      })
    );

    try {
      renderCheckInbox("ada@northwind.studio", "0x4HOSTEDSITEKEY");

      act(() => {
        vi.setSystemTime(Date.now() + RESEND_COOLDOWN_SECONDS * 1000);
        vi.advanceTimersByTime(1000);
      });

      vi.useRealTimers();
      fireEvent.click(screen.getByRole("button", { name: "Send a new link" }));

      await screen.findByText(
        "Complete the verification challenge and try again."
      );
      expect(requestCount).toBe(0);

      act(() => {
        widgetCallback?.("hosted-resend-token-1");
      });
      fireEvent.click(screen.getByRole("button", { name: "Send a new link" }));

      await expect.poll(() => resetCalls).toBe(1);
      expect({
        capturedHeader,
        errorText: screen.getByText(
          "The link couldn’t be sent. Wait a minute, then try again."
        ).textContent,
      }).toStrictEqual({
        capturedHeader: "hosted-resend-token-1",
        errorText: "The link couldn’t be sent. Wait a minute, then try again.",
      });

      act(() => {
        widgetCallback?.("hosted-resend-token-2");
      });
      fireEvent.click(screen.getByRole("button", { name: "Send a new link" }));

      await screen.findByText("We sent a new link to ada@northwind.studio.");
      expect({ capturedHeader, resetCalls }).toStrictEqual({
        capturedHeader: "hosted-resend-token-2",
        resetCalls: 2,
      });
    } finally {
      delete window.turnstile;
    }
  });

  it("gates hosted SendLinkForm behind Turnstile when opened without an email", async () => {
    let capturedHeader: string | null = null;
    let requestCount = 0;
    let resetCalls = 0;
    let widgetCallback: ((token: string) => void) | undefined;

    window.turnstile = {
      remove: () => {},
      render: (_container, options) => {
        widgetCallback = options.callback;

        return "send-link-widget-1";
      },
      reset: () => {
        resetCalls += 1;
      },
    };

    server.use(
      http.post("*/api/auth/send-verification-email", ({ request }) => {
        requestCount += 1;
        capturedHeader = request.headers.get("x-turnstile-token");

        if (requestCount === 1) {
          return HttpResponse.json(
            { code: "CAPTCHA_FAILED", message: "Captcha failed" },
            { status: 403 }
          );
        }

        return HttpResponse.json({ status: true });
      })
    );

    try {
      renderCheckInbox(undefined, "0x4HOSTEDSITEKEY");

      fireEvent.change(screen.getByLabelText("Email"), {
        target: { value: "ada@northwind.studio" },
      });
      fireEvent.click(screen.getByRole("button", { name: "Send a new link" }));

      await expect(
        screen.findByText("Complete the verification challenge and try again.")
      ).resolves.toBeDefined();
      expect(requestCount).toBe(0);

      act(() => {
        widgetCallback?.("hosted-form-token-1");
      });
      fireEvent.click(screen.getByRole("button", { name: "Send a new link" }));

      await expect.poll(() => resetCalls).toBe(1);
      expect(capturedHeader).toBe("hosted-form-token-1");

      act(() => {
        widgetCallback?.("hosted-form-token-2");
      });
      fireEvent.click(screen.getByRole("button", { name: "Send a new link" }));

      await expect.poll(() => handedOver).toBe("ada@northwind.studio");
      expect(capturedHeader).toBe("hosted-form-token-2");
      expect(resetCalls).toBe(2);
    } finally {
      delete window.turnstile;
    }
  });
});
