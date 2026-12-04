import { createFileRoute, deepEqual, redirect } from "@tanstack/react-router";
import { Schema } from "effect";

import { SignInPage } from "../../auth/sign-in-page.tsx";
import { droppedIfInvalid } from "../../search-in-url.ts";

const SignInSearch = Schema.Struct({
  twoFactorRedirect: Schema.optionalKey(
    droppedIfInvalid(Schema.Literals(["true", true]))
  ),
});

const decodeSignInSearch = Schema.decodeUnknownSync(SignInSearch);

const SignInRoute = () => {
  const { twoFactorRedirect } = Route.useSearch();

  return (
    <SignInPage
      twoFactorRedirect={
        twoFactorRedirect === true || twoFactorRedirect === "true"
      }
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
