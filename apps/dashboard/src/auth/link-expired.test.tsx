import { QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import { createTestQueryClient } from "../test-query-client.ts";
import { server } from "../test-setup.ts";
import { LinkExpired } from "./link-expired.tsx";

describe("expired verification link", () => {
  it("sends a fresh link to the address the person enters", async () => {
    let sentTo: unknown;
    let sentFor: unknown;
    server.use(
      http.post("*/api/auth/send-verification-email", async ({ request }) => {
        // SAFETY: the form sends Better Auth a JSON body.
        sentTo = ((await request.json()) as { email: string }).email;

        return HttpResponse.json({ status: true });
      })
    );

    render(
      <QueryClientProvider client={createTestQueryClient()}>
        <LinkExpired
          error="TOKEN_EXPIRED"
          onSent={(email) => {
            sentFor = email;
          }}
        />
      </QueryClientProvider>
    );
    expect(
      screen.getByRole("heading", { name: "This link has expired" })
    ).toBeDefined();
    fireEvent.change(screen.getByLabelText("Email"), {
      target: { value: "ada@example.com" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send a new link" }));

    await expect.poll(() => sentFor).toBe("ada@example.com");
    expect(sentTo).toBe("ada@example.com");
  });

  it("asks for the address instead of sending a link to nobody", async () => {
    let requested = false;
    server.use(
      http.post("*/api/auth/send-verification-email", () => {
        requested = true;

        return HttpResponse.json({ status: true });
      })
    );

    render(
      <QueryClientProvider client={createTestQueryClient()}>
        <LinkExpired error="TOKEN_EXPIRED" onSent={() => {}} />
      </QueryClientProvider>
    );
    fireEvent.click(screen.getByRole("button", { name: "Send a new link" }));

    await expect(
      screen.findByText("Enter your email address.")
    ).resolves.toBeDefined();
    expect(screen.getByLabelText("Email").getAttribute("aria-invalid")).toBe(
      "true"
    );
    expect(requested).toBeFalsy();
  });

  it("says the link couldn't be sent when Better Auth refuses", async () => {
    server.use(
      http.post("*/api/auth/send-verification-email", () =>
        HttpResponse.json({ message: "Too many requests." }, { status: 429 })
      )
    );

    render(
      <QueryClientProvider client={createTestQueryClient()}>
        <LinkExpired error="INVALID_TOKEN" onSent={() => {}} />
      </QueryClientProvider>
    );
    fireEvent.change(screen.getByLabelText("Email"), {
      target: { value: "ada@example.com" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send a new link" }));

    await expect(
      screen.findByText(
        "The link couldn’t be sent. Wait a minute, then try again."
      )
    ).resolves.toBeDefined();
  });

  it("gates hosted expired-link resends behind Turnstile, sends x-turnstile-token, and resets on error", async () => {
    let capturedHeader: string | null = null;
    let requestCount = 0;
    let resetCalls = 0;
    let sentFor: unknown;
    let widgetCallback: ((token: string) => void) | undefined;

    window.turnstile = {
      remove: () => {},
      render: (_container, options) => {
        widgetCallback = options.callback;

        return "expired-widget-1";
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
      render(
        <QueryClientProvider client={createTestQueryClient()}>
          <LinkExpired
            error="TOKEN_EXPIRED"
            onSent={(email) => {
              sentFor = email;
            }}
            turnstileSiteKey="0x4HOSTEDSITEKEY"
          />
        </QueryClientProvider>
      );

      fireEvent.change(screen.getByLabelText("Email"), {
        target: { value: "ada@example.com" },
      });
      fireEvent.click(screen.getByRole("button", { name: "Send a new link" }));

      await expect(
        screen.findByText("Complete the verification challenge and try again.")
      ).resolves.toBeDefined();
      expect(requestCount).toBe(0);

      act(() => {
        widgetCallback?.("expired-token-1");
      });
      fireEvent.click(screen.getByRole("button", { name: "Send a new link" }));

      await expect.poll(() => resetCalls).toBe(1);
      expect(capturedHeader).toBe("expired-token-1");

      act(() => {
        widgetCallback?.("expired-token-2");
      });
      fireEvent.click(screen.getByRole("button", { name: "Send a new link" }));

      await expect.poll(() => sentFor).toBe("ada@example.com");
      expect(capturedHeader).toBe("expired-token-2");
      expect(resetCalls).toBe(2);
    } finally {
      delete window.turnstile;
    }
  });
});
