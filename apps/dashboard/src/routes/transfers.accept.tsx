import { createFileRoute, deepEqual, redirect } from "@tanstack/react-router";
import { Schema } from "effect";

import { AcceptTransferPage } from "../organizations/accept-transfer-page.tsx";
import { droppedIfInvalid } from "../search-in-url.ts";

const TransferSearch = Schema.Struct({
  token: Schema.optionalKey(droppedIfInvalid(Schema.NonEmptyString)),
});

const decodeTransferSearch = Schema.decodeUnknownSync(TransferSearch);

const TransferAcceptRoute = () => {
  const { token } = Route.useSearch();

  return <AcceptTransferPage token={token} />;
};

export const Route = createFileRoute("/transfers/accept")({
  // WARNING: the router keeps every key validateSearch leaves out, so an address with a part it drops is replaced with the cleaned one (ADR 0012).
  beforeLoad: ({ search }) => {
    const cleaned = decodeTransferSearch(search);

    if (!deepEqual(cleaned, search)) {
      throw redirect({ search: cleaned, to: "/transfers/accept" });
    }
  },
  component: TransferAcceptRoute,
  head: () => ({
    meta: [{ title: "Accept organization transfer – Mailquilt" }],
  }),
  validateSearch: decodeTransferSearch,
});
