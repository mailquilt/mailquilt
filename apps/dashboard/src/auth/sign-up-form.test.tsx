import { QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import { createTestQueryClient } from "../test-query-client.ts";
import { server } from "../test-setup.ts";
import { SignUpForm } from "./sign-up-form.tsx";
import { installMockTurnstile } from "./test-turnstile.ts";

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
    const turnstile = installMockTurnstile("signup-widget");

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

      turnstile.complete("signup-turnstile-token");
      fireEvent.click(screen.getByRole("button", { name: "Create account" }));

      await expect.poll(() => requestCount).toBe(1);
      expect(capturedHeader).toBe("signup-turnstile-token");
      await expect.poll(() => turnstile.resetCount()).toBe(1);
    } finally {
      turnstile.restore();
    }
  });
});
