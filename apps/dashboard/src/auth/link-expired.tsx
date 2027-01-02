import { Link } from "@cloudflare/kumo";

import { useT } from "../i18n/i18n-context.tsx";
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
  const t = useT("homeAuth");
  const expired = error === "TOKEN_EXPIRED";

  return (
    <>
      <AuthHeading
        description={
          expired
            ? t("authLinkExpiredDescription")
            : t("authLinkDoesNotWorkDescription")
        }
      >
        {expired
          ? t("authLinkExpiredHeading")
          : t("authLinkDoesNotWorkHeading")}
      </AuthHeading>
      <SendLinkForm
        captchaProvider={captchaProvider}
        onSent={onSent}
        turnstileSiteKey={turnstileSiteKey}
      />
      <p className="mt-6 text-center text-base text-kumo-subtle">
        {t("authAlreadyVerified")}{" "}
        <Link
          className="inline-flex min-h-6 items-center font-medium"
          href="/sign-in"
        >
          {t("authSignInButton")}
        </Link>
      </p>
    </>
  );
};
