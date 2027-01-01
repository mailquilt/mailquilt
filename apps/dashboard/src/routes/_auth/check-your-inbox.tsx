import {
  createFileRoute,
  useLocation,
  useNavigate,
} from "@tanstack/react-router";
import { useEffect, useState } from "react";

import { resolveAuthCaptcha } from "../../auth/captcha-widget.tsx";
import {
  CheckInbox,
  readVerificationEmail,
  rememberVerificationEmail,
} from "../../auth/check-inbox.tsx";
import { useInstanceStatusOfGate } from "../../instance/setup-gate.tsx";
import { SignedOutOnly } from "../../layout/session-gates.tsx";

const CheckYourInbox = () => {
  const { authCaptchaProvider, hcaptchaSiteKey, turnstileSiteKey } =
    useInstanceStatusOfGate();

  const authCaptcha = resolveAuthCaptcha({
    authCaptchaProvider,
    hcaptchaSiteKey,
    turnstileSiteKey,
  });

  const { state } = useLocation();
  const navigate = useNavigate();

  const [rememberedEmail, setRememberedEmail] = useState<string | undefined>(
    () => state.verificationEmail ?? readVerificationEmail()
  );

  const email = state.verificationEmail ?? rememberedEmail;

  useEffect(() => {
    if (state.verificationEmail !== undefined) {
      rememberVerificationEmail(state.verificationEmail);
    }
  }, [state.verificationEmail]);

  return (
    <SignedOutOnly>
      <CheckInbox
        captchaProvider={authCaptcha?.provider}
        email={email}
        onSent={(sentTo) => {
          rememberVerificationEmail(sentTo);
          setRememberedEmail(sentTo);

          return navigate({
            replace: true,
            state: { verificationEmail: sentTo },
            to: "/check-your-inbox",
          });
        }}
        turnstileSiteKey={authCaptcha?.siteKey ?? null}
      />
    </SignedOutOnly>
  );
};

export const Route = createFileRoute("/_auth/check-your-inbox")({
  component: CheckYourInbox,
  head: () => ({ meta: [{ title: "Check your inbox – Mailquilt" }] }),
});
