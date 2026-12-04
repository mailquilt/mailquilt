import { createFileRoute } from "@tanstack/react-router";
import { Schema } from "effect";

import { SignInPage } from "../../auth/sign-in-page.tsx";
import { droppedIfInvalid } from "../../search-in-url.ts";

const SignInSearch = Schema.Struct({
  twoFactorRedirect: Schema.optionalKey(
    droppedIfInvalid(Schema.Literals(["true", true]))
  ),
});

const decodeSignInSearch = Schema.decodeUnknownSync(SignInSearch);

export const Route = createFileRoute("/_auth/sign-in")({
  component: SignInPage,
  head: () => ({ meta: [{ title: "Sign in – Mailquilt" }] }),
  validateSearch: (search) => decodeSignInSearch(search),
});
