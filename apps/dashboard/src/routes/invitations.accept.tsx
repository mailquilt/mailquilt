import { createFileRoute } from "@tanstack/react-router";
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
  component: InvitationAcceptRoute,
  head: () => ({ meta: [{ title: "Accept invitation – Mailquilt" }] }),
  validateSearch: (search) => decodeInvitationSearch(search),
});
