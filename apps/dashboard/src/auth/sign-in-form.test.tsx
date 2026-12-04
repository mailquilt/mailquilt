import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import { SignInForm } from "./sign-in-form.tsx";

const api = setupServer();

const renderSignInForm = () =>
  render(
    <QueryClientProvider client={new QueryClient()}>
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
  api.use(
    http.post("*/api/auth/sign-in/email", () =>
      HttpResponse.json(body, { status })
    )
  );

describe("sign-in form", () => {
  beforeAll(() => api.listen({ onUnhandledFrame: "error" }));
  afterEach(() => {
    cleanup();
    api.resetHandlers();
  });

  afterAll(() => api.close());

  it("offers to send the verification link again when the email isn't verified", async () => {
    answerSignIn(403, {
      code: "EMAIL_NOT_VERIFIED",
      message: "Email not verified",
    });
    let resentTo: unknown;
    api.use(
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
    api.use(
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
    api.use(http.post("*/api/auth/sign-in/email", () => HttpResponse.error()));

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
    api.use(
      http.post("*/api/auth/sign-in/magic-link", async ({ request }) => {
        // SAFETY: the magic-link form sends the address it was given as JSON.
        sentEmail = ((await request.json()) as { email: string }).email;

        return HttpResponse.json({ status: true });
      })
    );

    render(
      <QueryClientProvider client={new QueryClient()}>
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
    api.use(
      http.post("*/api/auth/sign-in/social", async ({ request }) => {
        // SAFETY: the social sign-in button sends the provider name as JSON.
        providerCalled = ((await request.json()) as { provider: string })
          .provider;

        return HttpResponse.json({ redirect: false, url: "/oauth" });
      })
    );

    render(
      <QueryClientProvider client={new QueryClient()}>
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

    api.use(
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
        <QueryClientProvider client={new QueryClient()}>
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
    api.use(
      http.post("*/api/auth/sign-in/email", () =>
        HttpResponse.json({ twoFactorRedirect: true })
      ),
      http.post("*/api/auth/two-factor/verify-totp", () =>
        HttpResponse.json(
          { code: "INVALID_TOTP_CODE", message: "Invalid code" },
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
});
