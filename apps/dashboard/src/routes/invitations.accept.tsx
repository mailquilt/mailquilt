import { createFileRoute, deepEqual, redirect } from "@tanstack/react-router";
import { Schema } from "effect";

import { AcceptInvitationPage } from "../organizations/accept-invitation-page.tsx";
import { droppedIfInvalid } from "../search-in-url.ts";

const InvitationSearch = Schema.Struct({
  token: Schema.optionalKey(droppedIfInvalid(Schema.NonEmptyString)),
});

const decodeInvitationSearch = Schema.decodeUnknownSync(InvitationSearch);

const InvitationAcceptRoute = () => {
  const { token } = Route.useSearch();

  return <AcceptInvitationPage token={token} />;
};

export const Route = createFileRoute("/invitations/accept")({
  // WARNING: the router keeps every key validateSearch leaves out, so an address with a part it drops is replaced with the cleaned one (ADR 0012).
  beforeLoad: ({ search }) => {
    const cleaned = decodeInvitationSearch(search);

    if (!deepEqual(cleaned, search)) {
      throw redirect({ search: cleaned, to: "/invitations/accept" });
    }
  },
  component: InvitationAcceptRoute,
  head: () => ({ meta: [{ title: "Accept invitation – Mailquilt" }] }),
  validateSearch: decodeInvitationSearch,
});
