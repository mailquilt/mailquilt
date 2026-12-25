import {
  createFileRoute,
  useLocation,
  useNavigate,
} from "@tanstack/react-router";
import { useEffect, useState } from "react";

import {
  CheckInbox,
  readVerificationEmail,
  rememberVerificationEmail,
} from "../../auth/check-inbox.tsx";
import { useInstanceStatusOfGate } from "../../instance/setup-gate.tsx";
import { SignedOutOnly } from "../../layout/session-gates.tsx";

const CheckYourInbox = () => {
  const { turnstileSiteKey } = useInstanceStatusOfGate();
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
        turnstileSiteKey={turnstileSiteKey}
      />
    </SignedOutOnly>
  );
};

export const Route = createFileRoute("/_auth/check-your-inbox")({
  component: CheckYourInbox,
  head: () => ({ meta: [{ title: "Check your inbox – Mailquilt" }] }),
});
