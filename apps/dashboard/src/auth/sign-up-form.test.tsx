import { QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import { createTestQueryClient } from "../test-query-client.ts";
import { server } from "../test-setup.ts";
import { SignUpForm } from "./sign-up-form.tsx";

const fillAndSubmit = () => {
  fireEvent.change(screen.getByLabelText("Your name"), {
    target: { value: "Ada" },
  });
  fireEvent.change(screen.getByLabelText("Email"), {
    target: { value: "ada@example.com" },
  });
  fireEvent.change(screen.getByLabelText("Password"), {
    target: { value: "correct horse battery staple" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Create account" }));
};

describe("sign-up form", () => {
  it("hands over to the inbox step once the account exists", async () => {
    let callbackURL: unknown;
    let signedUpAs: unknown;
    server.use(
      http.post("*/api/auth/sign-up/email", async ({ request }) => {
        // SAFETY: the sign-up form sends Better Auth a JSON body.
        ({ callbackURL } = (await request.json()) as {
          callbackURL: string;
        });

        return HttpResponse.json({ token: null, user: {} });
      })
    );

    render(
      <QueryClientProvider client={createTestQueryClient()}>
        <SignUpForm
          onSignedUp={(email) => {
            signedUpAs = email;
          }}
        />
      </QueryClientProvider>
    );
    fillAndSubmit();

    await expect.poll(() => signedUpAs).toBe("ada@example.com");
    expect(callbackURL).toBe("/email-verified");
  });

  it("trims leading and trailing whitespace in the name before sending the sign-up request", async () => {
    let submittedName: unknown;
    server.use(
      http.post("*/api/auth/sign-up/email", async ({ request }) => {
        // SAFETY: the sign-up form sends Better Auth a JSON body.
        ({ name: submittedName } = (await request.json()) as {
          name: string;
        });

        return HttpResponse.json({ token: null, user: {} });
      })
    );

    render(
      <QueryClientProvider client={createTestQueryClient()}>
        <SignUpForm onSignedUp={() => {}} />
      </QueryClientProvider>
    );
    fireEvent.change(screen.getByLabelText("Your name"), {
      target: { value: "  Ada Lovelace  " },
    });
    fireEvent.change(screen.getByLabelText("Email"), {
      target: { value: "ada@example.com" },
    });
    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "correct horse battery staple" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Create account" }));

    await expect.poll(() => submittedName).toBe("Ada Lovelace");
  });

  it("asks for a longer password instead of creating the account", async () => {
    let requested = false;
    server.use(
      http.post("*/api/auth/sign-up/email", () => {
        requested = true;

        return HttpResponse.json({ token: null, user: {} });
      })
    );

    render(
      <QueryClientProvider client={createTestQueryClient()}>
        <SignUpForm onSignedUp={() => {}} />
      </QueryClientProvider>
    );
    fireEvent.change(screen.getByLabelText("Your name"), {
      target: { value: "Ada" },
    });
    fireEvent.change(screen.getByLabelText("Email"), {
      target: { value: "ada@example.com" },
    });
    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "short" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Create account" }));

    await expect(
      screen.findByText("Use a password of at least 8 characters.")
    ).resolves.toBeDefined();
    expect(screen.getByLabelText("Password").getAttribute("aria-invalid")).toBe(
      "true"
    );
    expect(requested).toBeFalsy();
  });

  it("says Mailquilt couldn't be reached when the request never arrives", async () => {
    server.use(
      http.post("*/api/auth/sign-up/email", () => HttpResponse.error())
    );

    render(
      <QueryClientProvider client={createTestQueryClient()}>
        <SignUpForm onSignedUp={() => {}} />
      </QueryClientProvider>
    );
    fillAndSubmit();

    await expect(
      screen.findByText(
        "Mailquilt couldn’t be reached. Check your connection, then try again."
      )
    ).resolves.toBeDefined();
  });

  it("tells the person when sign-up has closed", async () => {
    let signedUp = false;
    server.use(
      http.post("*/api/auth/sign-up/email", () =>
        HttpResponse.json(
          {
            code: "SIGN_UP_CLOSED",
            message: "Sign-up is invite-only on this Mailquilt.",
          },
          { status: 403 }
        )
      )
    );

    render(
      <QueryClientProvider client={createTestQueryClient()}>
        <SignUpForm
          onSignedUp={() => {
            signedUp = true;
          }}
        />
      </QueryClientProvider>
    );
    fillAndSubmit();

    await expect(
      screen.findByText(
        "Sign-up has just closed on this Mailquilt. Ask the person who runs it to give you access."
      )
    ).resolves.toBeDefined();
    expect(signedUp).toBeFalsy();
  });

  it("enforces Turnstile on hosted sign-up, sends x-turnstile-token, and resets on error", async () => {
    let capturedHeader: string | null = null;
    let requestCount = 0;
    let resetCalls = 0;
    let widgetCallback: ((token: string) => void) | undefined;

    window.turnstile = {
      remove: () => {},
      render: (_container, options) => {
        widgetCallback = options.callback;

        return "signup-widget-1";
      },
      reset: () => {
        resetCalls += 1;
      },
    };

    server.use(
      http.post("*/api/auth/sign-up/email", ({ request }) => {
        requestCount += 1;
        capturedHeader = request.headers.get("x-turnstile-token");

        return HttpResponse.json(
          { code: "CAPTCHA_FAILED", message: "Captcha failed" },
          { status: 403 }
        );
      })
    );

    try {
      render(
        <QueryClientProvider client={createTestQueryClient()}>
          <SignUpForm
            onSignedUp={() => {}}
            turnstileSiteKey="0x4HOSTEDSITEKEY"
          />
        </QueryClientProvider>
      );

      fillAndSubmit();

      await expect(
        screen.findByText("Complete the verification challenge and try again.")
      ).resolves.toBeDefined();
      expect(
        screen
          .getByRole("group", { name: "Human verification" })
          .getAttribute("aria-invalid")
      ).toBe("true");
      expect(requestCount).toBe(0);

      widgetCallback?.("signup-turnstile-token");
      fireEvent.click(screen.getByRole("button", { name: "Create account" }));

      await expect.poll(() => requestCount).toBe(1);
      expect(capturedHeader).toBe("signup-turnstile-token");
      await expect.poll(() => resetCalls).toBe(1);
    } finally {
      delete window.turnstile;
    }
  });

  it("shares Turnstile state between social buttons and email submit on hosted sign-up", async () => {
    let socialTurnstileHeader: string | null = null;

    let socialBody: {
      readonly callbackURL?: string;
      readonly errorCallbackURL?: string;
      readonly provider?: string;
    } | null = null;

    let socialRequests = 0;
    let resetCalls = 0;
    let widgetCallback: ((token: string) => void) | undefined;

    window.turnstile = {
      remove: () => {},
      render: (_container, options) => {
        widgetCallback = options.callback;

        return "signup-social-widget";
      },
      reset: () => {
        resetCalls += 1;
      },
    };

    server.use(
      http.post("*/api/auth/sign-in/social", async ({ request }) => {
        socialRequests += 1;
        socialTurnstileHeader = request.headers.get("x-turnstile-token");
        // SAFETY: Better Auth's social sign-in client sends a JSON object body.
        socialBody = (await request.json()) as {
          readonly callbackURL?: string;
          readonly errorCallbackURL?: string;
          readonly provider?: string;
        };

        return HttpResponse.json(
          { code: "CAPTCHA_FAILED", message: "Captcha failed" },
          { status: 403 }
        );
      })
    );

    try {
      render(
        <QueryClientProvider client={createTestQueryClient()}>
          <SignUpForm
            hosted
            onSignedUp={() => {}}
            socialProviders={{ github: true, google: true }}
            turnstileSiteKey="0x4HOSTEDSITEKEY"
          />
        </QueryClientProvider>
      );

      expect({
        divider: screen.getByText("or with email").textContent,
        githubText: screen.getByRole("button", {
          name: "Continue with GitHub",
        }).textContent,
        googleText: screen.getByRole("button", {
          name: "Continue with Google",
        }).textContent,
        submitLabel: screen.getByRole("button", {
          name: "Start 14-day free trial",
        }).textContent,
      }).toStrictEqual({
        divider: "or with email",
        githubText: "GitHub",
        googleText: "Google",
        submitLabel: "Start 14-day free trial",
      });

      fireEvent.click(
        screen.getByRole("button", { name: "Continue with Google" })
      );

      await expect(
        screen.findByText("Complete the verification challenge and try again.")
      ).resolves.toBeDefined();
      expect(socialRequests).toBe(0);

      act(() => {
        widgetCallback?.("shared-turnstile-token");
      });
      fireEvent.click(
        screen.getByRole("button", { name: "Continue with GitHub" })
      );

      await expect.poll(() => socialRequests).toBe(1);
      expect({
        socialBody,
        socialTurnstileHeader,
      }).toMatchObject({
        socialBody: {
          callbackURL: "/",
          errorCallbackURL: "/sign-in",
          provider: "github",
        },
        socialTurnstileHeader: "shared-turnstile-token",
      });
      await expect.poll(() => resetCalls).toBe(1);
    } finally {
      delete window.turnstile;
    }
  });
});
