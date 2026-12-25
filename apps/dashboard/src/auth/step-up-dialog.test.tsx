import { Toasty } from "@cloudflare/kumo";
import { Organization } from "@repo/domain";
import { QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
  useLocation,
} from "@tanstack/react-router";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { Schema } from "effect";
import { http, HttpResponse } from "msw";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";

import { AccountContext, SignedOutOnly } from "../layout/session-gates.tsx";
import type { Account } from "../layout/session-gates.tsx";
import { OrganizationsContext } from "../organizations/organizations.tsx";
import { ACME, BOLT } from "../organizations/test-organizations.tsx";
import { createTestQueryClient } from "../test-query-client.ts";
import { server } from "../test-setup.ts";
import { authClient } from "./auth-client.ts";
import { peekSignInReturnPath } from "./next-path.ts";
import { StepUpReauthDialog } from "./step-up-dialog.tsx";

const INSTANCE_STATUS = {
  hosted: false,
  imageUploadsEnabled: false,
  magicLinkEnabled: true,
  setUp: true,
  signUp: "invite-only",
  socialProviders: { github: false, google: true },
  publicPagesOrigin: null,
  telemetryEnvDisabled: false,
  trackingCnameTarget: null,
  turnstileSiteKey: null,
} as const;

const ACTIVE_SESSION = {
  session: {
    createdAt: "2026-12-22T08:00:00.000Z",
    expiresAt: "2026-12-29T08:00:00.000Z",
    id: "s1",
    userId: "u1",
  },
  user: {
    email: "ada@example.com",
    emailVerified: true,
    id: "u1",
    instanceAdmin: false,
    name: "Ada",
  },
};

const BOLT_ORG = Schema.decodeUnknownSync(Organization)(BOLT);
const ACME_ORG = Schema.decodeUnknownSync(Organization)(ACME);

const DEFAULT_ACCOUNT: Account = {
  email: "ada@example.com",
  id: "u1",
  instanceAdmin: false,
  name: "Ada",
  signedInAt: new Date(Date.now() - 15 * 60_000),
};

const SignInTarget = () => {
  const { href } = useLocation();

  return (
    <SignedOutOnly redirectTo="/">
      <div>Sign in landed: {href}</div>
    </SignedOutOnly>
  );
};

const DialogHarness = ({
  action = "Creating an API key",
  onConfirmed,
  onOpenChangeSpy,
  onOuterSubmit,
}: {
  readonly action?: string;
  readonly onConfirmed?: () => void;
  readonly onOpenChangeSpy?: (open: boolean) => void;
  readonly onOuterSubmit?: () => void;
}) => {
  const [open, setOpen] = useState(true);

  const dialog = (
    <>
      <div>Dialog state: {open ? "open" : "closed"}</div>
      <StepUpReauthDialog
        action={action}
        onConfirmed={onConfirmed}
        onOpenChange={(nextOpen) => {
          onOpenChangeSpy?.(nextOpen);
          setOpen(nextOpen);
        }}
        open={open}
      />
    </>
  );

  if (onOuterSubmit === undefined) {
    return dialog;
  }

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        onOuterSubmit();
      }}
    >
      {dialog}
    </form>
  );
};

const renderStepUpDialog = ({
  action,
  activeOrg = BOLT_ORG,
  initialEntry = "/settings?tab=api-keys",
  onConfirmed,
  onOpenChangeSpy,
  onOuterSubmit,
}: {
  readonly action?: string;
  readonly activeOrg?: Organization | null;
  readonly initialEntry?: string;
  readonly onConfirmed?: () => void;
  readonly onOpenChangeSpy?: (open: boolean) => void;
  readonly onOuterSubmit?: () => void;
} = {}) => {
  const root = createRootRoute({ component: Outlet });

  const orgContextValue =
    activeOrg === null
      ? null
      : {
          acknowledgeFallback: () => {},
          active: activeOrg,
          choose: () => {},
          clearChoice: () => {},
          fallbackNotice: null,
          organizations: [ACME_ORG, activeOrg],
          retry: () => {},
          retrying: false,
          status: "ready" as const,
          suppressFallback: () => {},
        };

  const router = createRouter({
    history: createMemoryHistory({ initialEntries: [initialEntry] }),
    routeTree: root.addChildren([
      createRoute({
        component: () => (
          <AccountContext value={DEFAULT_ACCOUNT}>
            <OrganizationsContext value={orgContextValue}>
              <DialogHarness
                action={action}
                onConfirmed={onConfirmed}
                onOpenChangeSpy={onOpenChangeSpy}
                onOuterSubmit={onOuterSubmit}
              />
            </OrganizationsContext>
          </AccountContext>
        ),
        getParentRoute: () => root,
        path: "/settings",
      }),
      createRoute({
        component: SignInTarget,
        getParentRoute: () => root,
        path: "/sign-in",
      }),
    ]),
  });

  return render(
    <QueryClientProvider client={createTestQueryClient()}>
      <Toasty>
        <RouterProvider router={router} />
      </Toasty>
    </QueryClientProvider>
  );
};

describe("step-up re-authentication dialog", () => {
  it("renders unboxed account context, password field, forgot link, and Confirm sign-in when account has a password", async () => {
    server.use(
      http.get("*/api/account/step-up", () =>
        HttpResponse.json({
          hasPassword: true,
          socialProviders: [],
          twoFactorEnabled: false,
        })
      )
    );

    renderStepUpDialog();

    await expect(
      screen.findByRole("heading", { name: "Confirm your password" })
    ).resolves.toBeDefined();
    expect({
      confirmButton: Boolean(
        screen.getByRole("button", { name: "Confirm sign-in" })
      ),
      description: Boolean(
        screen.getByText(
          "Creating an API key requires a sign-in within the last 10 minutes."
        )
      ),
      email: Boolean(screen.getByText("ada@example.com")),
      forgotButton: Boolean(
        screen.getByRole("button", { name: "Forgot? Sign in another way" })
      ),
      org: Boolean(screen.getByText(`in ${BOLT_ORG.name}`)),
      passwordInput: Boolean(screen.getByLabelText(/Password/u)),
    }).toStrictEqual({
      confirmButton: true,
      description: true,
      email: true,
      forgotButton: true,
      org: true,
      passwordInput: true,
    });
  });

  it("sends untrimmed password, refreshes session, closes dialog, shows toast, and calls onConfirmed on success", async () => {
    let submittedPassword: string | undefined;
    let sessionChecks = 0;
    const onConfirmed = vi.fn<() => void>();
    const onOpenChangeSpy = vi.fn<(open: boolean) => void>();

    server.use(
      http.get("*/api/account/step-up", () =>
        HttpResponse.json({
          hasPassword: true,
          socialProviders: [],
          twoFactorEnabled: false,
        })
      ),
      http.post("*/api/account/step-up", async ({ request }) => {
        const body = Schema.decodeUnknownSync(
          Schema.Struct({ password: Schema.String })
        )(await request.json());

        submittedPassword = body.password;

        return HttpResponse.json({
          signedInAt: "2026-12-22T08:20:00.000Z",
        });
      }),
      http.get("*/api/auth/get-session", () => {
        sessionChecks += 1;

        return HttpResponse.json({
          ...ACTIVE_SESSION,
          session: {
            ...ACTIVE_SESSION.session,
            createdAt: "2026-12-22T08:20:00.000Z",
          },
        });
      })
    );

    renderStepUpDialog({ onConfirmed, onOpenChangeSpy });

    const input = await screen.findByLabelText(/Password/u);
    fireEvent.change(input, { target: { value: "  secret with spaces  " } });
    fireEvent.click(screen.getByRole("button", { name: "Confirm sign-in" }));

    await waitFor(() => {
      expect(onConfirmed).toHaveBeenCalledOnce();
    });

    expect(submittedPassword).toBe("  secret with spaces  ");
    expect(sessionChecks).toBeGreaterThanOrEqual(1);
    expect(onOpenChangeSpy).toHaveBeenCalledWith(false);
    expect(screen.getByText("Dialog state: closed")).toBeDefined();
    await expect(screen.findByText("Sign-in confirmed")).resolves.toBeDefined();
  });

  it("shows validation error without calling API when password is empty", async () => {
    let confirmCalls = 0;

    server.use(
      http.get("*/api/account/step-up", () =>
        HttpResponse.json({
          hasPassword: true,
          socialProviders: [],
          twoFactorEnabled: false,
        })
      ),
      http.post("*/api/account/step-up", () => {
        confirmCalls += 1;

        return HttpResponse.json({
          signedInAt: "2026-12-22T08:20:00.000Z",
        });
      })
    );

    renderStepUpDialog();

    await screen.findByLabelText(/Password/u);
    fireEvent.click(screen.getByRole("button", { name: "Confirm sign-in" }));

    await expect(
      screen.findByText("Enter your password.")
    ).resolves.toBeDefined();
    expect(confirmCalls).toBe(0);
  });

  it("shows inline alert and keeps dialog open on InvalidPassword (403)", async () => {
    server.use(
      http.get("*/api/account/step-up", () =>
        HttpResponse.json({
          hasPassword: true,
          socialProviders: [],
          twoFactorEnabled: false,
        })
      ),
      http.post("*/api/account/step-up", () =>
        HttpResponse.json({ _tag: "InvalidPassword" }, { status: 403 })
      )
    );

    renderStepUpDialog();

    fireEvent.change(await screen.findByLabelText(/Password/u), {
      target: { value: "wrong-password" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Confirm sign-in" }));

    await expect(
      screen.findByText("Incorrect password. Try again or sign in another way.")
    ).resolves.toBeDefined();
    expect(screen.getByText("Dialog state: open")).toBeDefined();
    expect(screen.getByRole("alert")).toBeDefined();
  });

  it("shows rate limit alert on RateLimited (429)", async () => {
    server.use(
      http.get("*/api/account/step-up", () =>
        HttpResponse.json({
          hasPassword: true,
          socialProviders: [],
          twoFactorEnabled: false,
        })
      ),
      http.post("*/api/account/step-up", () =>
        HttpResponse.json(
          { _tag: "RateLimited", retryAfterSeconds: 60 },
          { status: 429 }
        )
      )
    );

    renderStepUpDialog();

    fireEvent.change(await screen.findByLabelText(/Password/u), {
      target: { value: "some-password" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Confirm sign-in" }));

    await expect(
      screen.findByText(
        "Too many attempts. Try again later or sign in another way."
      )
    ).resolves.toBeDefined();
  });

  it("switches to passwordless fallback if confirm returns PasswordNotSet (400)", async () => {
    server.use(
      http.get("*/api/account/step-up", () =>
        HttpResponse.json({
          hasPassword: true,
          socialProviders: ["google"],
          twoFactorEnabled: false,
        })
      ),
      http.post("*/api/account/step-up", () =>
        HttpResponse.json({ _tag: "PasswordNotSet" }, { status: 400 })
      )
    );

    renderStepUpDialog();

    fireEvent.change(await screen.findByLabelText(/Password/u), {
      target: { value: "anything" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Confirm sign-in" }));

    await expect(
      screen.findByRole("heading", { name: "Confirm your sign-in" })
    ).resolves.toBeDefined();
    expect(
      screen.getByText(
        `Your account signs in with Google. Sign out and sign back in to return straight to ${BOLT_ORG.name}.`
      )
    ).toBeDefined();
    expect(
      screen.getByRole("button", { name: "Sign out & return here" })
    ).toBeDefined();
  });

  it("disables Cancel and shows Confirming… while request is in flight", async () => {
    const gate = Promise.withResolvers<undefined>();

    server.use(
      http.get("*/api/account/step-up", () =>
        HttpResponse.json({
          hasPassword: true,
          socialProviders: [],
          twoFactorEnabled: false,
        })
      ),
      http.post("*/api/account/step-up", async () => {
        await gate.promise;

        return HttpResponse.json({
          signedInAt: "2026-12-22T08:20:00.000Z",
        });
      }),
      http.get("*/api/auth/get-session", () =>
        HttpResponse.json(ACTIVE_SESSION)
      )
    );

    renderStepUpDialog();

    fireEvent.change(await screen.findByLabelText(/Password/u), {
      target: { value: "correct-password" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Confirm sign-in" }));

    const confirmingButton = await screen.findByRole("button", {
      name: /Confirming…/u,
    });

    expect(confirmingButton.matches(":disabled")).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Cancel" }).matches(":disabled")
    ).toBeTruthy();

    gate.resolve(undefined);
    await expect(
      screen.findByText("Dialog state: closed")
    ).resolves.toBeDefined();
  });

  it("renders Google OAuth fallback copy and signs out preserving return path and org", async () => {
    let signedIn = true;

    server.use(
      http.get("*/api/instance", () => HttpResponse.json(INSTANCE_STATUS)),
      http.get("*/api/auth/get-session", () =>
        HttpResponse.json(signedIn ? ACTIVE_SESSION : null)
      ),
      http.get("*/api/account/step-up", () =>
        HttpResponse.json({
          hasPassword: false,
          socialProviders: ["google"],
          twoFactorEnabled: false,
        })
      ),
      http.post("*/api/auth/sign-out", () => {
        signedIn = false;

        return HttpResponse.json({ success: true });
      })
    );

    await authClient.$store.atoms.session?.get().refetch();
    renderStepUpDialog();

    await expect(
      screen.findByText(
        `Your account signs in with Google. Sign out and sign back in to return straight to ${BOLT_ORG.name}.`
      )
    ).resolves.toBeDefined();

    fireEvent.click(
      screen.getByRole("button", { name: "Sign out & return here" })
    );

    await expect(
      screen.findByText(
        "Sign in landed: /sign-in?next=%2Fsettings%3Ftab%3Dapi-keys"
      )
    ).resolves.toBeDefined();
    expect(sessionStorage.getItem("mailquilt.reauth-organization")).toBe(
      JSON.stringify({ organizationId: BOLT_ORG.id, userId: "u1" })
    );
    expect(peekSignInReturnPath()).toBeNull();
  });

  it("renders magic-link fallback copy when no social providers are linked", async () => {
    server.use(
      http.get("*/api/account/step-up", () =>
        HttpResponse.json({
          hasPassword: false,
          socialProviders: [],
          twoFactorEnabled: false,
        })
      )
    );

    renderStepUpDialog({ activeOrg: null });

    await expect(
      screen.findByText(
        "Your account signs in without a password. Sign out and sign back in to return straight to this page."
      )
    ).resolves.toBeDefined();
  });

  it("triggers sign-out-and-return-here from Forgot? Sign in another way", async () => {
    let signedIn = true;

    server.use(
      http.get("*/api/instance", () => HttpResponse.json(INSTANCE_STATUS)),
      http.get("*/api/auth/get-session", () =>
        HttpResponse.json(signedIn ? ACTIVE_SESSION : null)
      ),
      http.get("*/api/account/step-up", () =>
        HttpResponse.json({
          hasPassword: true,
          socialProviders: [],
          twoFactorEnabled: false,
        })
      ),
      http.post("*/api/auth/sign-out", () => {
        signedIn = false;

        return HttpResponse.json({ success: true });
      })
    );

    await authClient.$store.atoms.session?.get().refetch();
    renderStepUpDialog();

    fireEvent.click(
      await screen.findByRole("button", { name: "Forgot? Sign in another way" })
    );

    await expect(
      screen.findByText(
        "Sign in landed: /sign-in?next=%2Fsettings%3Ftab%3Dapi-keys"
      )
    ).resolves.toBeDefined();
    expect(sessionStorage.getItem("mailquilt.reauth-organization")).toBe(
      JSON.stringify({ organizationId: BOLT_ORG.id, userId: "u1" })
    );
  });

  it("renders Retry and Sign out & return here fallback when GET /api/account/step-up fails", async () => {
    let statusCalls = 0;

    server.use(
      http.get("*/api/account/step-up", () => {
        statusCalls += 1;

        if (statusCalls === 1) {
          return HttpResponse.json({ _tag: "BadRequest" }, { status: 400 });
        }

        return HttpResponse.json({
          hasPassword: true,
          socialProviders: [],
          twoFactorEnabled: false,
        });
      })
    );

    renderStepUpDialog();

    await expect(
      screen.findByText(
        "Couldn’t check your sign-in methods. Try again or sign out and return here."
      )
    ).resolves.toBeDefined();
    expect(
      screen.getByRole("button", { name: "Sign out & return here" })
    ).toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));

    await expect(
      screen.findByRole("heading", { name: "Confirm your password" })
    ).resolves.toBeDefined();
    expect(statusCalls).toBe(2);
  });

  it("does not bubble form submission to an enclosing form in password or passwordless mode", async () => {
    const outerSubmitPassword = vi.fn<() => void>();

    server.use(
      http.get("*/api/auth/get-session", () =>
        HttpResponse.json(ACTIVE_SESSION)
      ),
      http.get("*/api/account/step-up", () =>
        HttpResponse.json({
          hasPassword: true,
          socialProviders: [],
          twoFactorEnabled: false,
        })
      ),
      http.post("*/api/account/step-up", () =>
        HttpResponse.json({ signedInAt: new Date().toISOString() })
      )
    );

    const first = renderStepUpDialog({ onOuterSubmit: outerSubmitPassword });

    fireEvent.change(await screen.findByLabelText(/Password/u), {
      target: { value: "correct-password" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Confirm sign-in" }));

    await expect(
      screen.findByText("Dialog state: closed")
    ).resolves.toBeDefined();
    expect(outerSubmitPassword).not.toHaveBeenCalled();

    first.unmount();

    const outerSubmitPasswordless = vi.fn<() => void>();
    let signedIn = true;

    server.use(
      http.get("*/api/instance", () => HttpResponse.json(INSTANCE_STATUS)),
      http.get("*/api/auth/get-session", () =>
        HttpResponse.json(signedIn ? ACTIVE_SESSION : null)
      ),
      http.get("*/api/account/step-up", () =>
        HttpResponse.json({
          hasPassword: false,
          socialProviders: ["google"],
          twoFactorEnabled: false,
        })
      ),
      http.post("*/api/auth/sign-out", () => {
        signedIn = false;

        return HttpResponse.json({ success: true });
      })
    );

    await authClient.$store.atoms.session?.get().refetch();
    renderStepUpDialog({ onOuterSubmit: outerSubmitPasswordless });

    fireEvent.click(
      await screen.findByRole("button", { name: "Sign out & return here" })
    );

    await expect(
      screen.findByText(
        "Sign in landed: /sign-in?next=%2Fsettings%3Ftab%3Dapi-keys"
      )
    ).resolves.toBeDefined();
    expect(outerSubmitPasswordless).not.toHaveBeenCalled();
  });

  it("shows sign-out-and-return-here flow when two-factor authentication is enabled", async () => {
    server.use(
      http.get("*/api/account/step-up", () =>
        HttpResponse.json({
          hasPassword: true,
          socialProviders: [],
          twoFactorEnabled: true,
        })
      )
    );

    renderStepUpDialog();

    await expect(
      screen.findByText(
        `Your account uses two-factor authentication. Sign out and sign back in with your authenticator app to return straight to ${BOLT_ORG.name}.`
      )
    ).resolves.toBeDefined();
    expect(
      screen.getByRole("heading", { name: "Confirm your sign-in" })
    ).toBeDefined();
    expect(
      screen.getByRole("button", { name: "Sign out & return here" })
    ).toBeDefined();
    expect(screen.queryByLabelText(/Password/u)).toBeNull();
  });

  it("switches to the 2FA fallback if confirm returns TwoFactorSignInRequired (403)", async () => {
    server.use(
      http.get("*/api/account/step-up", () =>
        HttpResponse.json({
          hasPassword: true,
          socialProviders: [],
          twoFactorEnabled: false,
        })
      ),
      http.post("*/api/account/step-up", () =>
        HttpResponse.json({ _tag: "TwoFactorSignInRequired" }, { status: 403 })
      )
    );

    renderStepUpDialog();

    fireEvent.change(await screen.findByLabelText(/Password/u), {
      target: { value: "correct-password" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Confirm sign-in" }));

    await expect(
      screen.findByText(
        `Your account uses two-factor authentication. Sign out and sign back in with your authenticator app to return straight to ${BOLT_ORG.name}.`
      )
    ).resolves.toBeDefined();
    expect(
      screen.getByRole("heading", { name: "Confirm your sign-in" })
    ).toBeDefined();
  });
});
