import { createFileRoute } from "@tanstack/react-router";

import { ForgotPasswordPage } from "../../auth/forgot-password-page.tsx";

export const Route = createFileRoute("/_auth/forgot-password")({
  component: ForgotPasswordPage,
  head: () => ({ meta: [{ title: "Reset your password – Mailquilt" }] }),
});
