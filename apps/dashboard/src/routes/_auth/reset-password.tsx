import {
  createFileRoute,
  deepEqual,
  redirect,
  useNavigate,
} from "@tanstack/react-router";
import { Schema } from "effect";

import { ResetPasswordPage } from "../../auth/reset-password-page.tsx";
import { droppedIfInvalid } from "../../search-in-url.ts";

const ResetPasswordErrorSchema = Schema.Literals([
  "EXPIRED_TOKEN",
  "INVALID_TOKEN",
]);

const ResetPasswordSearch = Schema.Struct({
  error: Schema.optionalKey(droppedIfInvalid(ResetPasswordErrorSchema)),
  token: Schema.optionalKey(droppedIfInvalid(Schema.NonEmptyString)),
});

const decodeResetPasswordSearch = Schema.decodeUnknownSync(ResetPasswordSearch);

const ResetPasswordRoute = () => {
  const { error, token } = Route.useSearch();
  const navigate = useNavigate();

  return (
    <ResetPasswordPage
      error={error}
      onTokenCaptured={() => {
        void navigate({
          replace: true,
          search: error ? { error } : {},
          to: "/reset-password",
        });
      }}
      token={token}
    />
  );
};

export const Route = createFileRoute("/_auth/reset-password")({
  // WARNING: the router keeps every key validateSearch leaves out, so an address with a part it drops is replaced with the cleaned one (ADR 0012).
  beforeLoad: ({ search }) => {
    const cleaned = decodeResetPasswordSearch(search);

    if (!deepEqual(cleaned, search)) {
      throw redirect({ search: cleaned, to: "/reset-password" });
    }
  },
  component: ResetPasswordRoute,
  head: () => ({ meta: [{ title: "Choose a new password – Mailquilt" }] }),
  validateSearch: decodeResetPasswordSearch,
});
