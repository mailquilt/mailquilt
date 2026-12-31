import { createFileRoute, deepEqual, redirect } from "@tanstack/react-router";
import { Schema } from "effect";

import { SignInCallbackErrorSchema } from "../../auth/auth-client.ts";
import { SafeNextPath } from "../../auth/next-path.ts";
import { SignInPage } from "../../auth/sign-in-page.tsx";
import { coercedString, droppedIfInvalid } from "../../search-in-url.ts";

const SignInSearch = Schema.Struct({
  error: Schema.optionalKey(droppedIfInvalid(SignInCallbackErrorSchema)),
  mq_lp: Schema.optionalKey(droppedIfInvalid(coercedString(Schema.String))),
  mq_ref: Schema.optionalKey(droppedIfInvalid(coercedString(Schema.String))),
  next: Schema.optionalKey(droppedIfInvalid(SafeNextPath)),
  twoFactorRedirect: Schema.optionalKey(
    droppedIfInvalid(Schema.Literals(["true", true]))
  ),
  utm_campaign: Schema.optionalKey(
    droppedIfInvalid(coercedString(Schema.String))
  ),
  utm_medium: Schema.optionalKey(
    droppedIfInvalid(coercedString(Schema.String))
  ),
  utm_source: Schema.optionalKey(
    droppedIfInvalid(coercedString(Schema.String))
  ),
  verified: Schema.optionalKey(droppedIfInvalid(Schema.Literals(["1", 1]))),
});

const decodeSignInSearch = Schema.decodeUnknownSync(SignInSearch);

const SignInRoute = () => {
  const { error, next, twoFactorRedirect, verified } = Route.useSearch();

  return (
    <SignInPage
      callbackError={error}
      next={next}
      twoFactorRedirect={
        twoFactorRedirect === true || twoFactorRedirect === "true"
      }
      verified={verified === 1 || verified === "1"}
    />
  );
};

export const Route = createFileRoute("/_auth/sign-in")({
  // WARNING: the router keeps every key validateSearch leaves out, so an address with a part it drops is replaced with the cleaned one (ADR 0012).
  beforeLoad: ({ search }) => {
    const cleaned = decodeSignInSearch(search);

    if (!deepEqual(cleaned, search)) {
      throw redirect({ search: cleaned, to: "/sign-in" });
    }
  },
  component: SignInRoute,
  head: () => ({ meta: [{ title: "Sign in – Mailquilt" }] }),
  validateSearch: decodeSignInSearch,
});
