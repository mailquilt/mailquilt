import { createFileRoute } from "@tanstack/react-router";
import { Schema } from "effect";

import { AccountSecurityPage } from "../../auth/account-security-page.tsx";
import { droppedIfInvalid } from "../../search-in-url.ts";

const AccountSearch = Schema.Struct({
  tab: Schema.optionalKey(
    droppedIfInvalid(Schema.Literals(["two-factor", "sessions"]))
  ),
});

const decodeAccountSearch = Schema.decodeUnknownSync(AccountSearch);

const AccountRoute = () => {
  const { tab } = Route.useSearch();

  return <AccountSecurityPage activeTab={tab ?? "two-factor"} />;
};

export const Route = createFileRoute("/_app/account")({
  component: AccountRoute,
  head: () => ({ meta: [{ title: "Account security – Mailquilt" }] }),
  validateSearch: (search) => decodeAccountSearch(search),
});
