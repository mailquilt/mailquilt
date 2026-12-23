import { LinkProvider } from "@cloudflare/kumo";
import { QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it, vi } from "vitest";

import { RouterLink } from "../layout/router-link.tsx";
import { SignedOutPages } from "../layout/signed-out-pages.tsx";
import { createTestQueryClient } from "../test-query-client.ts";
import { server } from "../test-setup.ts";
import { authClient, UNREACHABLE_MESSAGE } from "./auth-client.ts";
import { ForgotPasswordPage } from "./forgot-password-page.tsx";

const renderForgotPassword = ({
  magicLinkEnabled = true,
  signedIn = false,
  turnstileSiteKey = null,
}: {
  readonly magicLinkEnabled?: boolean;
  readonly signedIn?: boolean;
  readonly turnstileSiteKey?: string | null;
} = {}) => {
  server.use(
    http.get("*/api/instance", () =>
      HttpResponse.json({
        hosted: turnstileSiteKey !== null,
        imageUploadsEnabled: false,
        magicLinkEnabled,
        setUp: true,
        signUp: "invite-only",
        socialProviders: { github: false, google: false },
        publicPagesOrigin: null,
        telemetryEnvDisabled: false,
        trackingCnameTarget: null,
        turnstileSiteKey,
      })
    ),
    http.get("*/api/auth/get-session", () =>
      HttpResponse.json(
        signedIn
          ? {
              session: { id: "ses_1", userId: "usr_1" },
              user: {
                email: "ada@example.com",
                id: "usr_1",
                instanceAdmin: false,
                name: "Ada",
              },
            }
          : null
      )
    )
  );

  const root = createRootRoute({ component: Outlet });

  const signedOut = createRoute({
    component: () => (
      <SignedOutPages>
        <Outlet />
      </SignedOutPages>
    ),
    getParentRoute: () => root,
    id: "signed-out",
  });

  const router = createRouter({
    history: createMemoryHistory({ initialEntries: ["/forgot-password"] }),
    routeTree: root.addChildren([
      createRoute({
        component: () => <p>Signed in home</p>,
        getParentRoute: () => root,
        path: "/",
      }),
      signedOut.addChildren([
        createRoute({
          component: ForgotPasswordPage,
          getParentRoute: () => signedOut,
          path: "/forgot-password",
        }),
        createRoute({
          component: () => <p>Sign in screen</p>,
          getParentRoute: () => signedOut,
          path: "/sign-in",
        }),
      ]),
    ]),
  });

  render(
    <QueryClientProvider client={createTestQueryClient()}>
      <LinkProvider component={RouterLink}>
        <RouterProvider router={router} />
      </LinkProvider>
    </QueryClientProvider>
  );
  // WARNING: the auth client keeps one session store per module; refetch it so each test starts from its own answer.
  act(() => authClient.$store.notify("$sessionSignal"));
};

describe("forgot-password page", () => {
  it("explains that password reset isn't set up when Account emails aren't configured", async () => {
    renderForgotPassword({ magicLinkEnabled: false });

    await expect(
      screen.findByRole("heading", { name: "Password reset isn’t set up" })
    ).resolves.toBeDefined();
    expect(
      screen.getByText(
        "This Mailquilt doesn’t have Account emails configured yet, so it can’t send password reset emails. Ask your instance admin for help."
      )
    ).toBeDefined();
    expect(screen.queryByLabelText("Email")).toBeNull();
    expect(
      screen.getByRole("link", { name: "Sign in" }).getAttribute("href")
    ).toBe("/sign-in");
  });

  it("redirects signed-in visitors away from /forgot-password", async () => {
    renderForgotPassword({ magicLinkEnabled: true, signedIn: true });

    await expect(screen.findByText("Signed in home")).resolves.toBeDefined();
  });

  it("validates email before sending a reset request", async () => {
    let requestCount = 0;

    server.use(
      http.post("*/api/auth/request-password-reset", () => {
        requestCount += 1;

        return HttpResponse.json({ status: true });
      })
    );

    renderForgotPassword({ magicLinkEnabled: true });

    const emailInput = await screen.findByLabelText("Email");

    fireEvent.change(emailInput, { target: { value: "not-an-email" } });
    fireEvent.click(screen.getByRole("button", { name: "Send reset link" }));

    await expect(
      screen.findByText("Enter an email address like name@example.com.")
    ).resolves.toBeDefined();
    expect(requestCount).toBe(0);
  });

  it("sends requestPasswordReset with /reset-password redirectTo and shows neutral confirmation with focus", async () => {
    let capturedBody: unknown;

    server.use(
      http.post("*/api/auth/request-password-reset", async ({ request }) => {
        capturedBody = await request.json();

        return HttpResponse.json({
          message: "If this email exists in our system, check your email",
          status: true,
        });
      })
    );

    renderForgotPassword({ magicLinkEnabled: true });

    const emailInput = await screen.findByLabelText("Email");

    fireEvent.change(emailInput, { target: { value: "ada@example.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Send reset link" }));

    await expect(
      screen.findByRole("heading", { name: "Check your email" })
    ).resolves.toBeDefined();
    expect(capturedBody).toStrictEqual({
      email: "ada@example.com",
      redirectTo: `${window.location.origin}/reset-password`,
    });

    const [statusOutput] = screen.getAllByRole("status");

    expect(statusOutput?.textContent).toBe(
      "If an account exists for ada@example.com, we sent a link to reset your password. The link works for one hour."
    );
    expect(document.activeElement).toBe(statusOutput);
    expect({
      backHref: screen
        .getByRole("link", { name: "Back to sign in" })
        .getAttribute("href"),
      resendDisabled: screen
        .getByRole("button", { name: /^Resend reset link in \d+s$/u })
        .hasAttribute("disabled"),
    }).toStrictEqual({
      backHref: "/sign-in",
      resendDisabled: true,
    });
  });

  it("offers an inbox deep-link for known providers on confirmation", async () => {
    server.use(
      http.post("*/api/auth/request-password-reset", () =>
        HttpResponse.json({ status: true })
      )
    );

    renderForgotPassword({ magicLinkEnabled: true });

    fireEvent.change(await screen.findByLabelText("Email"), {
      target: { value: "ada@gmail.com" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send reset link" }));

    const inboxLink = await screen.findByRole("link", { name: "Open Gmail" });

    expect(inboxLink.getAttribute("href")).toBe(
      "https://mail.google.com/mail/u/ada%40gmail.com/"
    );
    expect(inboxLink.getAttribute("rel")).toBe("noopener noreferrer");
    expect(
      screen.getByRole("link", { name: "Back to sign in" }).getAttribute("href")
    ).toBe("/sign-in");
  });

  it("returns to the form and focuses Email when Try a different email is clicked", async () => {
    server.use(
      http.post("*/api/auth/request-password-reset", () =>
        HttpResponse.json({ status: true })
      )
    );

    renderForgotPassword({ magicLinkEnabled: true });

    fireEvent.change(await screen.findByLabelText("Email"), {
      target: { value: "ada@example.com" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send reset link" }));
    await screen.findByRole("heading", { name: "Check your email" });

    expect(
      screen.getByText(
        "Not there after a minute? Check your spam and promotions folders."
      )
    ).toBeDefined();

    fireEvent.click(
      screen.getByRole("button", { name: "Try a different email" })
    );

    const returnedEmail = await screen.findByLabelText("Email");

    expect(document.activeElement).toBe(returnedEmail);
  });

  it("enforces Turnstile on hosted installs, sends x-turnstile-token, and resets on error", async () => {
    let capturedHeader: string | null = null;
    let requestCount = 0;
    let resetCalls = 0;
    let widgetCallback: ((token: string) => void) | undefined;

    window.turnstile = {
      remove: () => {},
      render: (_container, options) => {
        widgetCallback = options.callback;

        return "reset-widget-1";
      },
      reset: () => {
        resetCalls += 1;
      },
    };

    server.use(
      http.post("*/api/auth/request-password-reset", ({ request }) => {
        requestCount += 1;
        capturedHeader = request.headers.get("x-turnstile-token");

        return HttpResponse.json(
          { code: "CAPTCHA_FAILED", message: "Captcha failed" },
          { status: 403 }
        );
      })
    );

    try {
      renderForgotPassword({
        magicLinkEnabled: true,
        turnstileSiteKey: "0x4HOSTEDSITEKEY",
      });

      const emailInput = await screen.findByLabelText("Email");

      fireEvent.change(emailInput, { target: { value: "ada@example.com" } });
      fireEvent.click(screen.getByRole("button", { name: "Send reset link" }));

      await expect(
        screen.findByText("Complete the verification challenge and try again.")
      ).resolves.toBeDefined();
      expect(requestCount).toBe(0);

      act(() => {
        widgetCallback?.("hosted-reset-token");
      });
      fireEvent.click(screen.getByRole("button", { name: "Send reset link" }));

      await expect.poll(() => resetCalls).toBe(1);
      expect(capturedHeader).toBe("hosted-reset-token");
      expect(screen.getByRole("alert").textContent).toContain(
        "Complete the verification challenge and try again."
      );
    } finally {
      delete window.turnstile;
    }
  });

  it("shows rate-limit and unreachable errors cleanly in an alert banner", async () => {
    server.use(
      http.post("*/api/auth/request-password-reset", () =>
        HttpResponse.json({ message: "Too many requests" }, { status: 429 })
      )
    );

    renderForgotPassword({ magicLinkEnabled: true });

    const emailInput = await screen.findByLabelText("Email");

    fireEvent.change(emailInput, { target: { value: "ada@example.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Send reset link" }));

    await expect(
      screen.findByText("Too many attempts. Try again later.")
    ).resolves.toBeDefined();

    server.use(
      http.post("*/api/auth/request-password-reset", () => HttpResponse.error())
    );

    fireEvent.click(screen.getByRole("button", { name: "Send reset link" }));

    await expect(screen.findByText(UNREACHABLE_MESSAGE)).resolves.toBeDefined();
  });

  it("keeps focus off document.body when resend succeeds or hits 429", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] });

    try {
      let attempt = 0;

      server.use(
        http.post("*/api/auth/request-password-reset", () => {
          attempt += 1;

          if (attempt === 3) {
            return HttpResponse.json(
              { message: "Too many requests" },
              { status: 429 }
            );
          }

          return HttpResponse.json({ status: true });
        })
      );

      renderForgotPassword({ magicLinkEnabled: true });

      fireEvent.change(await screen.findByLabelText("Email"), {
        target: { value: "ada@example.com" },
      });
      fireEvent.click(screen.getByRole("button", { name: "Send reset link" }));

      await screen.findByRole("heading", { name: "Check your email" });

      act(() => {
        vi.advanceTimersByTime(60_000);
      });

      const firstResend = await screen.findByRole("button", {
        name: "Resend reset link",
      });

      firstResend.focus();
      fireEvent.click(firstResend);

      await expect(
        screen.findByText(
          "We sent another link if an account exists for ada@example.com."
        )
      ).resolves.toBeDefined();
      expect({
        disabled: screen
          .getByRole("button", { name: /^Resend reset link in \d+s$/u })
          .hasAttribute("disabled"),
        movedFocus: document.activeElement !== document.body,
      }).toStrictEqual({ disabled: true, movedFocus: true });

      act(() => {
        vi.advanceTimersByTime(60_000);
      });

      const secondResend = await screen.findByRole("button", {
        name: "Resend reset link",
      });

      secondResend.focus();
      fireEvent.click(secondResend);

      await expect(
        screen.findByText("Too many attempts. Try again later.")
      ).resolves.toBeDefined();
      expect({
        disabled: screen
          .getByRole("button", { name: /^Resend reset link in \d+s$/u })
          .hasAttribute("disabled"),
        movedFocus: document.activeElement !== document.body,
      }).toStrictEqual({ disabled: true, movedFocus: true });
    } finally {
      vi.useRealTimers();
    }
  });
});
