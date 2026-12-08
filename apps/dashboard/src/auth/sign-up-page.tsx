import { Link } from "@cloudflare/kumo";
import { useNavigate } from "@tanstack/react-router";

import { useInstanceStatusOfGate } from "../instance/setup-gate.tsx";
import { AuthHeading } from "../layout/auth-layout.tsx";
import { SignedOutOnly } from "../layout/session-gates.tsx";
import { SignUpForm } from "./sign-up-form.tsx";

const SignUpClosed = () => (
  <SignedOutOnly>
    <AuthHeading description="This Mailquilt is invite-only. Ask the person who runs it to give you access.">
      Sign-up is closed
    </AuthHeading>
    <p className="text-base text-kumo-subtle">
      Already have an account?{" "}
      <Link className="font-medium" href="/sign-in">
        Sign in
      </Link>
    </p>
  </SignedOutOnly>
);

/**
 * Sign-up while the install lets anyone make an account, or when an invited
 * visitor arrives from an invitation link on an invite-only install; otherwise
 * a page that says sign-up is closed and points to sign-in instead.
 */
export const SignUpPage = ({
  invited = false,
}: {
  readonly invited?: boolean;
}) => {
  const navigate = useNavigate();
  const { signUp, turnstileSiteKey } = useInstanceStatusOfGate();
  const invitedSignUp = signUp === "invite-only" && invited;

  if (signUp !== "open" && !invitedSignUp) {
    return <SignUpClosed />;
  }

  const description = invitedSignUp
    ? "Use the email address your invitation was sent to."
    : "It takes a minute. You’ll confirm your email address to finish.";

  return (
    <SignedOutOnly>
      <AuthHeading description={description}>Create your account</AuthHeading>
      <SignUpForm
        onSignedUp={(email) =>
          navigate({
            state: {
              verificationEmail: email,
              verificationInvited: invitedSignUp,
            },
            to: "/check-your-inbox",
          })
        }
        turnstileSiteKey={turnstileSiteKey}
      />
      <p className="mt-6 text-center text-sm text-kumo-subtle">
        Already have an account?{" "}
        <Link className="font-medium" href="/sign-in">
          Sign in
        </Link>
      </p>
    </SignedOutOnly>
  );
};
