import { createFileRoute, deepEqual, redirect } from "@tanstack/react-router";
import { Schema } from "effect";

import { SignUpPage } from "../../auth/sign-up-page.tsx";
import { droppedIfInvalid } from "../../search-in-url.ts";

const SignUpSearch = Schema.Struct({
  invited: Schema.optionalKey(droppedIfInvalid(Schema.Literals(["1", 1]))),
});

const decodeSignUpSearch = Schema.decodeUnknownSync(SignUpSearch);

const SignUpRoute = () => {
  const { invited } = Route.useSearch();

  return <SignUpPage invited={invited === 1 || invited === "1"} />;
};

export const Route = createFileRoute("/_auth/sign-up")({
  // WARNING: the router keeps every key validateSearch leaves out, so an address with a part it drops is replaced with the cleaned one (ADR 0012).
  beforeLoad: ({ search }) => {
    const cleaned = decodeSignUpSearch(search);

    if (!deepEqual(cleaned, search)) {
      throw redirect({ search: cleaned, to: "/sign-up" });
    }
  },
  component: SignUpRoute,
  head: () => ({ meta: [{ title: "Create your account – Mailquilt" }] }),
  validateSearch: decodeSignUpSearch,
});
