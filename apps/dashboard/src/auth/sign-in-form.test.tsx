import { QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { Schema } from "effect";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import { createTestQueryClient } from "../test-query-client.ts";
import { server } from "../test-setup.ts";
import { SignInCallbackErrorSchema } from "./auth-client.ts";
import { SignInForm } from "./sign-in-form.tsx";

const renderSignInForm = () =>
  render(
    <QueryClientProvider client={createTestQueryClient()}>
      <SignInForm />
    </QueryClientProvider>
  );

const submit = () => {
  fireEvent.change(screen.getByLabelText("Email"), {
    target: { value: "ada@example.com" },
  });
  fireEvent.change(screen.getByLabelText("Password"), {
    target: { value: "correct horse battery staple" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
};

interface SignInReply {
  readonly code?: string;
  readonly message?: string;
  readonly token?: string;
}

const answerSignIn = (status: number, body: SignInReply) =>
  server.use(
    http.post("*/api/auth/sign-in/email", () =>
      HttpResponse.json(body, { status })
    )
  );

describe("sign-in form", () => {
  it("offers to send the verification link again when the email isn't verified", async () => {
    answerSignIn(403, {
      code: "EMAIL_NOT_VERIFIED",
      message: "Email not verified",
    });
    let resentTo: unknown;
    server.use(
      http.post("*/api/auth/send-verification-email", async ({ request }) => {
        // SAFETY: the sign-in form sends the address it was given as JSON.
        resentTo = ((await request.json()) as { email: string }).email;

        return HttpResponse.json({ status: true });
      })
    );

    renderSignInForm();
    submit();
    fireEvent.click(
      await screen.findByRole("button", { name: "Send a new link" })
    );

    await expect(
      screen.findByText("We sent a new link to ada@example.com.")
    ).resolves.toBeDefined();
    expect(resentTo).toBe("ada@example.com");
  });

  it("asks for a whole email address instead of signing in", async () => {
    let requested = false;
    server.use(
      http.post("*/api/auth/sign-in/email", () => {
        requested = true;

        return HttpResponse.json({ token: "t" });
      })
    );

    renderSignInForm();
    fireEvent.change(screen.getByLabelText("Email"), {
      target: { value: "ada" },
    });
    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "correct horse battery staple" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));

    await expect(
      screen.findByText("Enter an email address like name@example.com.")
    ).resolves.toBeDefined();
    expect(screen.getByLabelText("Email").getAttribute("aria-invalid")).toBe(
      "true"
    );
    expect(requested).toBeFalsy();
  });

  it("says the email or password is wrong without saying which", async () => {
    answerSignIn(401, {
      code: "INVALID_EMAIL_OR_PASSWORD",
      message: "Invalid email or password",
    });

    renderSignInForm();
    submit();

    await expect(
      screen.findByText("The email or password is incorrect.")
    ).resolves.toBeDefined();
  });

  it("asks the person to wait after too many attempts", async () => {
    answerSignIn(429, { message: "Too many requests." });

    renderSignInForm();
    submit();

    await expect(
      screen.findByText("Too many attempts. Try again later.")
    ).resolves.toBeDefined();
  });

  it("says Mailquilt couldn't be reached when the request never arrives", async () => {
    server.use(
      http.post("*/api/auth/sign-in/email", () => HttpResponse.error())
    );

    renderSignInForm();
    submit();

    await expect(
      screen.findByText(
        "Mailquilt couldn’t be reached. Check your connection, then try again."
      )
    ).resolves.toBeDefined();
  });

  it("supports magic link sign-in when enabled", async () => {
    let sentEmail: unknown;
    server.use(
      http.post("*/api/auth/sign-in/magic-link", async ({ request }) => {
        // SAFETY: the magic-link form sends the address it was given as JSON.
        sentEmail = ((await request.json()) as { email: string }).email;

        return HttpResponse.json({ status: true });
      })
    );

    render(
      <QueryClientProvider client={createTestQueryClient()}>
        <SignInForm magicLinkEnabled />
      </QueryClientProvider>
    );

    fireEvent.click(
      screen.getByRole("button", { name: "Email me a sign-in link instead" })
    );
    fireEvent.change(screen.getByLabelText("Email"), {
      target: { value: "priya@fernhillcoffee.com" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send sign-in link" }));

    await expect(
      screen.findByText("We sent a sign-in link to priya@fernhillcoffee.com.")
    ).resolves.toBeDefined();
    expect(sentEmail).toBe("priya@fernhillcoffee.com");
  });

  it("renders OAuth buttons only for enabled social providers", async () => {
    let providerCalled: unknown;
    server.use(
      http.post("*/api/auth/sign-in/social", async ({ request }) => {
        // SAFETY: the social sign-in button sends the provider name as JSON.
        providerCalled = ((await request.json()) as { provider: string })
          .provider;

        return HttpResponse.json({ redirect: false, url: "/oauth" });
      })
    );

    render(
      <QueryClientProvider client={createTestQueryClient()}>
        <SignInForm socialProviders={{ github: true, google: false }} />
      </QueryClientProvider>
    );

    expect(
      screen.queryByRole("button", { name: "Continue with Google" })
    ).toBeNull();
    fireEvent.click(
      screen.getByRole("button", { name: "Continue with GitHub" })
    );

    await expect.poll(() => providerCalled).toBe("github");
  });

  it("enforces Turnstile token, sends x-turnstile-token header, and resets on error", async () => {
    let capturedHeader: string | null = null;
    let requestCount = 0;
    let resetCalls = 0;
    let widgetCallback: ((token: string) => void) | undefined;

    window.turnstile = {
      remove: () => {},
      render: (_container, options) => {
        widgetCallback = options.callback;

        return "widget-1";
      },
      reset: () => {
        resetCalls += 1;
      },
    };

    server.use(
      http.post("*/api/auth/sign-in/email", ({ request }) => {
        requestCount += 1;
        capturedHeader = request.headers.get("x-turnstile-token");

        return HttpResponse.json(
          { code: "INVALID_EMAIL_OR_PASSWORD", message: "Invalid" },
          { status: 401 }
        );
      })
    );

    try {
      render(
        <QueryClientProvider client={createTestQueryClient()}>
          <SignInForm turnstileSiteKey="0x4HOSTEDSITEKEY" />
        </QueryClientProvider>
      );

      submit();

      await expect(
        screen.findByText("Complete the verification challenge and try again.")
      ).resolves.toBeDefined();
      expect({ capturedHeader, requestCount }).toStrictEqual({
        capturedHeader: null,
        requestCount: 0,
      });

      widgetCallback?.("valid-turnstile-token");
      fireEvent.click(screen.getByRole("button", { name: "Sign in" }));

      await expect(
        screen.findByText("The email or password is incorrect.")
      ).resolves.toBeDefined();
      expect({ capturedHeader, requestCount, resetCalls }).toStrictEqual({
        capturedHeader: "valid-turnstile-token",
        requestCount: 1,
        resetCalls: 1,
      });
    } finally {
      delete window.turnstile;
    }
  });

  it("handles two-factor TOTP and backup code verification during sign-in", async () => {
    let backupSubmitted: unknown;
    server.use(
      http.post("*/api/auth/sign-in/email", () =>
        HttpResponse.json({ twoFactorRedirect: true })
      ),
      http.post("*/api/auth/two-factor/verify-totp", () =>
        HttpResponse.json(
          { code: "INVALID_CODE", message: "Invalid code" },
          { status: 400 }
        )
      ),
      http.post(
        "*/api/auth/two-factor/verify-backup-code",
        async ({ request }) => {
          // SAFETY: the backup-code form sends the entered code as JSON.
          backupSubmitted = ((await request.json()) as { code: string }).code;

          return HttpResponse.json({ token: "session-token" });
        }
      ),
      http.get("*/api/auth/get-session", () => HttpResponse.json(null))
    );

    renderSignInForm();
    submit();

    const codeField = await screen.findByLabelText("Verification code");
    fireEvent.change(codeField, { target: { value: "123456" } });
    fireEvent.click(screen.getByRole("button", { name: "Verify" }));

    await expect(
      screen.findByText(
        "That verification code didn’t match. Check it and try again."
      )
    ).resolves.toBeDefined();

    fireEvent.click(
      screen.getByRole("button", { name: "Use a backup code instead" })
    );
    fireEvent.change(screen.getByLabelText("Backup code"), {
      target: { value: "a84k-9m2p" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Verify" }));

    await expect.poll(() => backupSubmitted).toBe("a84k-9m2p");
  });

  it("requires Turnstile on hosted social sign-in, sends errorCallbackURL and x-turnstile-token, and resets on error", async () => {
    let capturedHeader: string | null = null;
    let capturedBody: unknown;
    let requestCount = 0;
    let resetCalls = 0;
    let widgetCallback: ((token: string) => void) | undefined;

    window.turnstile = {
      remove: () => {},
      render: (_container, options) => {
        widgetCallback = options.callback;

        return "social-widget-1";
      },
      reset: () => {
        resetCalls += 1;
      },
    };

    server.use(
      http.post("*/api/auth/sign-in/social", async ({ request }) => {
        requestCount += 1;
        capturedHeader = request.headers.get("x-turnstile-token");
        capturedBody = await request.json();

        return HttpResponse.json(
          { code: "CAPTCHA_FAILED", message: "Captcha failed" },
          { status: 403 }
        );
      })
    );

    try {
      render(
        <QueryClientProvider client={createTestQueryClient()}>
          <SignInForm
            socialProviders={{ github: true, google: true }}
            turnstileSiteKey="0x4HOSTEDSITEKEY"
          />
        </QueryClientProvider>
      );

      fireEvent.click(
        screen.getByRole("button", { name: "Continue with Google" })
      );

      await expect(
        screen.findByText("Complete the verification challenge and try again.")
      ).resolves.toBeDefined();
      expect(requestCount).toBe(0);

      act(() => {
        widgetCallback?.("social-turnstile-token");
      });
      fireEvent.click(
        screen.getByRole("button", { name: "Continue with Google" })
      );

      await expect.poll(() => requestCount).toBe(1);
      expect(capturedHeader).toBe("social-turnstile-token");
      expect(capturedBody).toMatchObject({
        callbackURL: "/",
        errorCallbackURL: "/sign-in",
        provider: "google",
      });
      await expect.poll(() => resetCalls).toBe(1);
    } finally {
      delete window.turnstile;
    }
  });

  it("requires Turnstile on hosted magic-link sign-in, sends errorCallbackURL and x-turnstile-token, and resets on error", async () => {
    let capturedHeader: string | null = null;
    let capturedBody: unknown;
    let requestCount = 0;
    let resetCalls = 0;
    let widgetCallback: ((token: string) => void) | undefined;

    window.turnstile = {
      remove: () => {},
      render: (_container, options) => {
        widgetCallback = options.callback;

        return "magic-widget-1";
      },
      reset: () => {
        resetCalls += 1;
      },
    };

    server.use(
      http.post("*/api/auth/sign-in/magic-link", async ({ request }) => {
        requestCount += 1;
        capturedHeader = request.headers.get("x-turnstile-token");
        capturedBody = await request.json();

        return HttpResponse.json(
          { code: "CAPTCHA_FAILED", message: "Captcha failed" },
          { status: 403 }
        );
      })
    );

    try {
      render(
        <QueryClientProvider client={createTestQueryClient()}>
          <SignInForm magicLinkEnabled turnstileSiteKey="0x4HOSTEDSITEKEY" />
        </QueryClientProvider>
      );

      fireEvent.click(
        screen.getByRole("button", { name: "Email me a sign-in link instead" })
      );
      fireEvent.change(screen.getByLabelText("Email"), {
        target: { value: "priya@fernhillcoffee.com" },
      });
      fireEvent.click(
        screen.getByRole("button", { name: "Send sign-in link" })
      );

      await expect(
        screen.findByText("Complete the verification challenge and try again.")
      ).resolves.toBeDefined();
      expect(requestCount).toBe(0);

      act(() => {
        widgetCallback?.("magic-turnstile-token");
      });
      fireEvent.click(
        screen.getByRole("button", { name: "Send sign-in link" })
      );

      await expect.poll(() => requestCount).toBe(1);
      expect(capturedHeader).toBe("magic-turnstile-token");
      expect(capturedBody).toMatchObject({
        callbackURL: "/",
        email: "priya@fernhillcoffee.com",
        errorCallbackURL: "/sign-in",
      });
      await expect.poll(() => resetCalls).toBe(1);
    } finally {
      delete window.turnstile;
    }
  });

  it("displays an allow-listed callback error banner and clears it when signing in again", async () => {
    answerSignIn(401, {
      code: "INVALID_EMAIL_OR_PASSWORD",
      message: "Invalid",
    });

    render(
      <QueryClientProvider client={createTestQueryClient()}>
        <SignInForm initialError="INVALID_TOKEN" />
      </QueryClientProvider>
    );

    expect(
      screen.getByText(
        "That sign-in link is invalid or has already been used. Request a new link to sign in."
      )
    ).toBeDefined();

    submit();

    await expect(
      screen.findByText("The email or password is incorrect.")
    ).resolves.toBeDefined();
    expect(
      screen.queryByText(
        "That sign-in link is invalid or has already been used. Request a new link to sign in."
      )
    ).toBeNull();
  });

  it.each([
    [
      "account_not_linked",
      "Mailquilt couldn’t link that social account. Verify your email address or sign in with email first.",
    ],
    ["unable_to_create_user", "Sign-in couldn’t be completed. Try again."],
    ["unable_to_create_session", "Sign-in couldn’t be completed. Try again."],
    ["unable_to_update_account", "Sign-in couldn’t be completed. Try again."],
    ["state_invalid", "Your sign-in session expired. Try signing in again."],
    [
      "internal_server_error",
      "Something went wrong during sign-in. Try again.",
    ],
  ] as const)(
    "decodes and renders OAuth callback error %s on the sign-in form",
    (rawCode, expectedMessage) => {
      const decoded = Schema.decodeUnknownSync(SignInCallbackErrorSchema)(
        rawCode
      );

      render(
        <QueryClientProvider client={createTestQueryClient()}>
          <SignInForm initialError={decoded} />
        </QueryClientProvider>
      );

      expect(screen.getByRole("alert").textContent).toContain(expectedMessage);
    }
  );

  it("surfaces a session refresh error after two-factor verification and guards switch/back buttons while pending", async () => {
    const { promise: verifyPending, resolve: releaseVerify } =
      Promise.withResolvers<undefined>();

    server.use(
      http.post("*/api/auth/two-factor/verify-totp", async () => {
        await verifyPending;

        return HttpResponse.json({ token: "session-token" });
      }),
      http.get("*/api/auth/get-session", () =>
        HttpResponse.json({ message: "Unavailable" }, { status: 503 })
      )
    );

    render(
      <QueryClientProvider client={createTestQueryClient()}>
        <SignInForm initialTwoFactor />
      </QueryClientProvider>
    );

    fireEvent.change(screen.getByLabelText("Verification code"), {
      target: { value: "482910" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Verify" }));

    const backButton = await screen.findByRole("button", {
      name: "Back to sign in",
    });

    const backupButton = screen.getByRole("button", {
      name: "Use a backup code instead",
    });

    await expect
      .poll(() => backButton.getAttribute("aria-disabled"))
      .toBe("true");
    fireEvent.click(backupButton);
    fireEvent.click(backButton);
    expect(screen.getByLabelText("Verification code")).toBeDefined();

    releaseVerify(undefined);

    await expect(
      screen.findByText(
        "Mailquilt couldn’t be reached. Check your connection, then try again."
      )
    ).resolves.toBeDefined();
  });

  it("shows Forgot password? in password mode only when a System Mailer is configured", () => {
    const { unmount } = renderSignInForm();

    expect(screen.queryByRole("link", { name: "Forgot password?" })).toBeNull();
    unmount();

    render(
      <QueryClientProvider client={createTestQueryClient()}>
        <SignInForm magicLinkEnabled />
      </QueryClientProvider>
    );

    const forgotLink = screen.getByRole("link", { name: "Forgot password?" });

    expect(forgotLink.getAttribute("href")).toBe("/forgot-password");

    fireEvent.click(
      screen.getByRole("button", { name: "Email me a sign-in link instead" })
    );

    expect(screen.queryByRole("link", { name: "Forgot password?" })).toBeNull();
  });

  it("renders a separate Turnstile widget in VerifyFirst and sends its fresh token on hosted resend", async () => {
    const widgetCallbacks = new Map<string, (token: string) => void>();
    const resetCalls: string[] = [];
    let nextWidgetNumber = 1;
    let verifyHeader: string | null = null;
    let verifyRequests = 0;

    window.turnstile = {
      remove: () => {},
      render: (_container, options) => {
        const id = `sign-in-widget-${nextWidgetNumber}`;
        nextWidgetNumber += 1;
        widgetCallbacks.set(id, options.callback);

        return id;
      },
      reset: (widgetId) => {
        resetCalls.push(widgetId);
      },
    };

    server.use(
      http.post("*/api/auth/sign-in/email", () =>
        HttpResponse.json(
          { code: "EMAIL_NOT_VERIFIED", message: "Email not verified" },
          { status: 403 }
        )
      ),
      http.post("*/api/auth/send-verification-email", ({ request }) => {
        verifyRequests += 1;
        verifyHeader = request.headers.get("x-turnstile-token");

        if (verifyRequests === 1) {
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
          <SignInForm turnstileSiteKey="0x4HOSTEDSITEKEY" />
        </QueryClientProvider>
      );

      act(() => {
        widgetCallbacks.get("sign-in-widget-1")?.("sign-in-token");
      });
      submit();

      const resendButton = await screen.findByRole("button", {
        name: "Send a new link",
      });

      expect({
        hasSecondWidget: widgetCallbacks.has("sign-in-widget-2"),
        resetCalls,
      }).toStrictEqual({
        hasSecondWidget: true,
        resetCalls: ["sign-in-widget-1"],
      });

      fireEvent.click(resendButton);

      await screen.findByText(
        "Complete the verification challenge and try again."
      );
      expect(verifyRequests).toBe(0);

      act(() => {
        widgetCallbacks.get("sign-in-widget-2")?.("verify-fresh-token-1");
      });
      fireEvent.click(resendButton);

      await screen.findByText(
        "The link couldn’t be sent. Wait a minute, then try again."
      );

      const firstResetState = {
        resetCalls: [...resetCalls],
        verifyHeader,
      };

      act(() => {
        widgetCallbacks.get("sign-in-widget-2")?.("verify-fresh-token-2");
      });
      fireEvent.click(resendButton);

      await screen.findByText("We sent a new link to ada@example.com.");
      expect({
        firstResetState,
        secondVerifyHeader: verifyHeader,
      }).toStrictEqual({
        firstResetState: {
          resetCalls: ["sign-in-widget-1", "sign-in-widget-2"],
          verifyHeader: "verify-fresh-token-1",
        },
        secondVerifyHeader: "verify-fresh-token-2",
      });
    } finally {
      delete window.turnstile;
    }
  });

  it("syncs step mode when initialTwoFactor changes after mount", () => {
    const queryClient = createTestQueryClient();

    const { rerender } = render(
      <QueryClientProvider client={queryClient}>
        <SignInForm initialTwoFactor={false} />
      </QueryClientProvider>
    );

    expect(screen.getByLabelText("Email")).toBeDefined();

    rerender(
      <QueryClientProvider client={queryClient}>
        <SignInForm initialTwoFactor />
      </QueryClientProvider>
    );

    expect(screen.getByLabelText("Verification code")).toBeDefined();

    rerender(
      <QueryClientProvider client={queryClient}>
        <SignInForm initialTwoFactor={false} />
      </QueryClientProvider>
    );

    expect(screen.getByLabelText("Email")).toBeDefined();
  });

  it("shows an error if session refresh returns no active session after sign-in", async () => {
    server.use(
      http.post("*/api/auth/sign-in/email", () =>
        HttpResponse.json({
          token: "test-token",
          user: { email: "ada@example.com", id: "u1", name: "Ada" },
        })
      ),
      http.get("*/api/auth/get-session", () => HttpResponse.json(null))
    );

    render(
      <QueryClientProvider client={createTestQueryClient()}>
        <SignInForm />
      </QueryClientProvider>
    );

    submit();

    await expect(
      screen.findByText(
        "Mailquilt couldn’t be reached. Check your connection, then try again."
      )
    ).resolves.toBeDefined();
  });

  it("clears validation error and aria-invalid when switching between authenticator and backup code", async () => {
    render(
      <QueryClientProvider client={createTestQueryClient()}>
        <SignInForm initialTwoFactor />
      </QueryClientProvider>
    );

    fireEvent.click(screen.getByRole("button", { name: "Verify" }));

    await screen.findByText("Enter the 6-digit code from your app.");
    expect(
      screen.getByLabelText("Verification code").getAttribute("aria-invalid")
    ).toBe("true");

    fireEvent.click(
      screen.getByRole("button", { name: "Use a backup code instead" })
    );

    const backupInput = await screen.findByLabelText("Backup code");

    expect(
      screen.queryByText("Enter the 6-digit code from your app.")
    ).toBeNull();
    expect(backupInput.getAttribute("aria-invalid")).not.toBe("true");
  });
});
