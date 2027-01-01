import { createFileRoute, deepEqual, redirect } from "@tanstack/react-router";
import { Schema } from "effect";

import { AccountSecurityPage } from "../../auth/account-security-page.tsx";
import { safeNextPath } from "../../auth/next-path.ts";
import { droppedIfInvalid } from "../../search-in-url.ts";

const SafeOptionalNext = Schema.String.check(
  Schema.makeFilter((value) => safeNextPath(value) !== null, {
    message: "Invalid return path",
  })
);

const AccountSearch = Schema.Struct({
  next: Schema.optionalKey(droppedIfInvalid(SafeOptionalNext)),
  tab: Schema.optionalKey(
    droppedIfInvalid(Schema.Literals(["two-factor", "sessions", "emails"]))
  ),
});

const decodeAccountSearch = Schema.decodeUnknownSync(AccountSearch);

const AccountRoute = () => {
  const { next, tab } = Route.useSearch();

  const returnTo =
    next === undefined ? undefined : (safeNextPath(next) ?? undefined);

  return (
    <AccountSecurityPage activeTab={tab ?? "two-factor"} returnTo={returnTo} />
  );
};

export const Route = createFileRoute("/_app/account")({
  // WARNING: the router keeps every key validateSearch leaves out, so an address with a part it drops is replaced with the cleaned one (ADR 0012).
  beforeLoad: ({ search }) => {
    const cleaned = decodeAccountSearch(search);

    if (!deepEqual(cleaned, search)) {
      throw redirect({ search: cleaned, to: "/account" });
    }
  },
  component: AccountRoute,
  head: () => ({ meta: [{ title: "Account security – Mailquilt" }] }),
  validateSearch: decodeAccountSearch,
});
