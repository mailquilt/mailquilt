import { Link } from "@cloudflare/kumo";
import { useNavigate } from "@tanstack/react-router";
import { useEffect } from "react";

import { useInstanceStatusOfGate } from "../instance/setup-gate.tsx";
import { AuthHeading } from "../layout/auth-layout.tsx";
import { SignedOutOnly } from "../layout/session-gates.tsx";
import { captureFirstTouchAttribution } from "./attribution.ts";
import { resolveAuthCaptcha } from "./captcha-widget.tsx";
import { rememberVerificationEmail } from "./check-inbox.tsx";
import { SignUpForm } from "./sign-up-form.tsx";

const SignUpClosed = () => (
  <SignedOutOnly>
    <AuthHeading description="This Mailquilt is invite-only. Ask the person who runs it to give you access.">
      Sign-up is closed
    </AuthHeading>
    <p className="text-base text-kumo-subtle">
      Already have an account?{" "}
      <Link
        className="inline-flex min-h-6 items-center font-medium"
        href="/sign-in"
      >
        Sign in
      </Link>
    </p>
  </SignedOutOnly>
);

/**
 * Sign-up while the install lets anyone make an account; otherwise a page
 * that says sign-up is closed and points to sign-in instead. Invited visitors
 * create their account directly on the invitation acceptance page.
 */
export const SignUpPage = () => {
  const navigate = useNavigate();

  const {
    authCaptchaProvider,
    hcaptchaSiteKey,
    hosted,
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

  if (signUp !== "open") {
    return <SignUpClosed />;
  }

  return (
    <SignedOutOnly>
      <AuthHeading
        compact
        description={
          hosted
            ? "Start your 14-day free trial. No credit card required, up to 10,000 emails and 2 organizations."
            : "It takes a minute. You’ll confirm your email address to finish."
        }
      >
        Create your account
      </AuthHeading>
      <SignUpForm
        captchaProvider={authCaptcha?.provider}
        hosted={hosted}
        onSignedUp={(email) => {
          rememberVerificationEmail(email);

          return navigate({
            state: { verificationEmail: email },
            to: "/check-your-inbox",
          });
        }}
        socialProviders={socialProviders}
        turnstileSiteKey={authCaptcha?.siteKey ?? null}
      />
      <p className="mt-4 text-center text-base text-kumo-subtle">
        Already have an account?{" "}
        <Link
          className="inline-flex min-h-6 items-center font-medium"
          href="/sign-in"
        >
          Sign in
        </Link>
      </p>
    </SignedOutOnly>
  );
};
