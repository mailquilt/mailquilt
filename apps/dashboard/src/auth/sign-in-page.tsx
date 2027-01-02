import { Banner, Link } from "@cloudflare/kumo";
import { useLocation, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";

import { useT } from "../i18n/i18n-context.tsx";
import type { NamespaceTranslator } from "../i18n/namespaces.ts";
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
  t,
  verified,
}: {
  readonly forInvitation: boolean;
  readonly justSetUp: boolean;
  readonly t: NamespaceTranslator<"homeAuth">;
  readonly verified: boolean;
}) => {
  if (justSetUp) {
    return t("authSignInDescriptionJustSetUp");
  }

  if (verified) {
    return t("authSignInDescriptionVerified");
  }

  if (forInvitation) {
    return t("authSignInDescriptionInvitation");
  }

  return t("authSignInDescriptionDefault");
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
  const t = useT("homeAuth");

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
            ? t("authSignInDescriptionTwoFactor")
            : signInDescription({
                forInvitation: next === "/invitations/accept",
                justSetUp: state.justSetUp === true,
                t,
                verified,
              })
        }
      >
        {twoFactorActive
          ? t("authSignInTwoFactorHeading")
          : t("authSignInHeading")}
      </AuthHeading>
      {verified && !twoFactorActive ? (
        <div className="mb-5">
          <Banner
            description={t("authEmailVerifiedDescription")}
            icon={<CheckIcon />}
            title={t("authEmailVerifiedTitle")}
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
          {t("authNewToMailquilt")}{" "}
          <Link
            className="inline-flex min-h-6 items-center font-medium"
            href="/sign-up"
          >
            {t("authCreateAccountLink")}
          </Link>
        </p>
      ) : null}
    </SignedOutOnly>
  );
};
