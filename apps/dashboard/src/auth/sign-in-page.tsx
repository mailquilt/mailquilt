import { Banner, Link } from "@cloudflare/kumo";
import { useLocation, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";

import { CheckIcon } from "../icons/icons.tsx";
import { useInstanceStatusOfGate } from "../instance/setup-gate.tsx";
import { AuthHeading } from "../layout/auth-layout.tsx";
import { SignedOutOnly } from "../layout/session-gates.tsx";
import { captureFirstTouchAttribution } from "./attribution.ts";
import type { SignInCallbackError } from "./auth-client.ts";
import { resolveAuthCaptcha } from "./captcha-widget.tsx";
import { readVerificationEmail } from "./check-inbox.tsx";
import { SignInForm } from "./sign-in-form.tsx";

const twoFactorSearch = (next: string | undefined, active: boolean) => {
  if (next !== undefined && active) {
    return { next, twoFactorRedirect: true } as const;
  }

  if (next !== undefined) {
    return { next } as const;
  }

  if (active) {
    return { twoFactorRedirect: true } as const;
  }

  return {};
};

const signInDescription = ({
  forInvitation,
  justSetUp,
  verified,
}: {
  readonly forInvitation: boolean;
  readonly justSetUp: boolean;
  readonly verified: boolean;
}) => {
  if (justSetUp) {
    return "Your admin account is ready. Sign in with it to continue.";
  }

  if (verified) {
    return "Sign in to set up your organization and start sending.";
  }

  if (forInvitation) {
    return "Sign in with the email address your invitation was sent to.";
  }

  return "Pick up your campaigns where you left them.";
};

/**
 * Sign-in. It offers to make an account only while the install lets anyone
 * sign up. Arriving from first-run setup, whose own sign-in didn't work, it
 * says the admin account is ready. Arriving from email verification, it shows
 * confirmation; arriving from an invitation, it returns there after sign-in.
 */
export const SignInPage = ({
  callbackError,
  next,
  twoFactorRedirect = false,
  verified = false,
}: {
  readonly callbackError?: SignInCallbackError | undefined;
  readonly next?: string | undefined;
  readonly twoFactorRedirect?: boolean;
  readonly verified?: boolean;
}) => {
  const {
    authCaptchaProvider,
    hcaptchaSiteKey,
    hosted,
    magicLinkEnabled,
    signUp,
    socialProviders,
    turnstileSiteKey,
  } = useInstanceStatusOfGate();

  const authCaptcha = resolveAuthCaptcha({
    authCaptchaProvider,
    hcaptchaSiteKey,
    turnstileSiteKey,
  });

  useEffect(() => {
    if (hosted) {
      captureFirstTouchAttribution();
    }
  }, [hosted]);

  const { state } = useLocation();
  const navigate = useNavigate();
  const destination = next ?? "/";
  const [twoFactorActive, setTwoFactorActive] = useState(twoFactorRedirect);

  const [seenTwoFactorRedirect, setSeenTwoFactorRedirect] =
    useState(twoFactorRedirect);

  if (twoFactorRedirect !== seenTwoFactorRedirect) {
    setSeenTwoFactorRedirect(twoFactorRedirect);
    setTwoFactorActive(twoFactorRedirect);
  }

  const initialEmail = verified ? readVerificationEmail() : undefined;

  return (
    <SignedOutOnly redirectTo={destination}>
      <AuthHeading
        description={
          twoFactorActive
            ? "Confirm it’s you to finish signing in."
            : signInDescription({
                forInvitation: next === "/invitations/accept",
                justSetUp: state.justSetUp === true,
                verified,
              })
        }
      >
        {twoFactorActive ? "Two-factor verification" : "Sign in"}
      </AuthHeading>
      {verified && !twoFactorActive ? (
        <div className="mb-5">
          <Banner
            description="Your email address is confirmed."
            icon={<CheckIcon />}
            title="Email verified"
          />
        </div>
      ) : null}
      <SignInForm
        callbackURL={destination}
        captchaProvider={authCaptcha?.provider}
        initialEmail={initialEmail}
        initialError={callbackError}
        initialTwoFactor={twoFactorRedirect}
        magicLinkEnabled={magicLinkEnabled}
        onTwoFactorChange={(active) => {
          setTwoFactorActive(active);
          void navigate({
            replace: true,
            search: twoFactorSearch(next, active),
            to: "/sign-in",
          });
        }}
        socialProviders={socialProviders}
        turnstileSiteKey={authCaptcha?.siteKey ?? null}
      />
      {signUp === "open" && !twoFactorActive && !verified ? (
        <p className="mt-6 text-center text-base text-kumo-subtle">
          New to Mailquilt?{" "}
          <Link
            className="inline-flex min-h-6 items-center font-medium"
            href="/sign-up"
          >
            Create an account
          </Link>
        </p>
      ) : null}
    </SignedOutOnly>
  );
};
