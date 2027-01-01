import {
  createFileRoute,
  deepEqual,
  redirect,
  useNavigate,
} from "@tanstack/react-router";
import { Effect, Schema } from "effect";

import { resolveAuthCaptcha } from "../../auth/captcha-widget.tsx";
import { rememberVerificationEmail } from "../../auth/check-inbox.tsx";
import { LinkExpired } from "../../auth/link-expired.tsx";
import { useInstanceStatusOfGate } from "../../instance/setup-gate.tsx";
import { Redirect } from "../../layout/redirect.tsx";
import { SignedOutOnly } from "../../layout/session-gates.tsx";

const decodeVerifiedSearch = Schema.decodeUnknownSync(
  Schema.Struct({
    error: Schema.optionalKey(
      Schema.String.pipe(Schema.catchDecoding(() => Effect.succeedNone))
    ),
  })
);

const VERIFIED_SIGN_IN_SEARCH = { verified: 1 } as const;

const IntoTheAppOrLinkExpired = () => {
  const { authCaptchaProvider, hcaptchaSiteKey, turnstileSiteKey } =
    useInstanceStatusOfGate();

  const authCaptcha = resolveAuthCaptcha({
    authCaptchaProvider,
    hcaptchaSiteKey,
    turnstileSiteKey,
  });

  const { error } = Route.useSearch();
  const navigate = useNavigate();

  if (!error) {
    return (
      <SignedOutOnly redirectTo="/">
        <Redirect replace search={VERIFIED_SIGN_IN_SEARCH} to="/sign-in" />
      </SignedOutOnly>
    );
  }

  return (
    <LinkExpired
      captchaProvider={authCaptcha?.provider}
      error={error}
      onSent={(email) => {
        rememberVerificationEmail(email);

        return navigate({
          state: { verificationEmail: email },
          to: "/check-your-inbox",
        });
      }}
      turnstileSiteKey={authCaptcha?.siteKey ?? null}
    />
  );
};

export const Route = createFileRoute("/_auth/email-verified")({
  // WARNING: the router keeps every key validateSearch leaves out, so an address with a part it drops is replaced with the cleaned one (ADR 0012).
  beforeLoad: ({ search }) => {
    const cleaned = decodeVerifiedSearch(search);

    if (!deepEqual(cleaned, search)) {
      throw redirect({ search: cleaned, to: "/email-verified" });
    }
  },
  component: IntoTheAppOrLinkExpired,
  head: () => ({ meta: [{ title: "Verify your email – Mailquilt" }] }),
  validateSearch: decodeVerifiedSearch,
});
