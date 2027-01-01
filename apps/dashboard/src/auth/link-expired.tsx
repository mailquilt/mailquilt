import { Link } from "@cloudflare/kumo";

import { AuthHeading } from "../layout/auth-layout.tsx";
import { SendLinkForm } from "./send-link-form.tsx";

/**
 * Where a verification link that no longer works lands: say why, and send a
 * fresh link to the address the person types.
 */
export const LinkExpired = ({
  captchaProvider,
  error,
  onSent,
  turnstileSiteKey,
}: {
  readonly captchaProvider?: "turnstile" | "hcaptcha" | undefined;
  readonly error: string;
  readonly onSent: (email: string) => void;
  readonly turnstileSiteKey?: string | null | undefined;
}) => {
  const expired = error === "TOKEN_EXPIRED";

  return (
    <>
      <AuthHeading
        description={`${expired ? "Verification links work for one hour." : "It may have been copied only in part."} Enter your email and we’ll send a fresh link.`}
      >
        {expired ? "This link has expired" : "This link doesn’t work"}
      </AuthHeading>
      <SendLinkForm
        captchaProvider={captchaProvider}
        onSent={onSent}
        turnstileSiteKey={turnstileSiteKey}
      />
      <p className="mt-6 text-center text-base text-kumo-subtle">
        Already verified?{" "}
        <Link
          className="inline-flex min-h-6 items-center font-medium"
          href="/sign-in"
        >
          Sign in
        </Link>
      </p>
    </>
  );
};
