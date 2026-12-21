import {
  createFileRoute,
  deepEqual,
  redirect,
  useNavigate,
} from "@tanstack/react-router";
import { Effect, Schema } from "effect";
import { useEffect } from "react";

import {
  clearVerificationEmail,
  rememberVerificationEmail,
} from "../../auth/check-inbox.tsx";
import { LinkExpired } from "../../auth/link-expired.tsx";
import { Redirect } from "../../layout/redirect.tsx";

const decodeVerifiedSearch = Schema.decodeUnknownSync(
  Schema.Struct({
    error: Schema.optionalKey(
      Schema.String.pipe(Schema.catchDecoding(() => Effect.succeedNone))
    ),
  })
);

const VERIFIED_SIGN_IN_SEARCH = { verified: 1 } as const;

const IntoTheAppOrLinkExpired = () => {
  const { error } = Route.useSearch();
  const navigate = useNavigate();

  useEffect(() => {
    if (!error) {
      clearVerificationEmail();
    }
  }, [error]);

  if (!error) {
    return <Redirect replace search={VERIFIED_SIGN_IN_SEARCH} to="/sign-in" />;
  }

  return (
    <LinkExpired
      error={error}
      onSent={(email) => {
        rememberVerificationEmail(email);

        return navigate({
          state: { verificationEmail: email },
          to: "/check-your-inbox",
        });
      }}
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
