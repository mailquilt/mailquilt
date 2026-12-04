import { createFileRoute, Outlet } from "@tanstack/react-router";

import { AppShell } from "../layout/app-shell.tsx";
import { SignedInApp } from "../layout/signed-in-app.tsx";

const SignedInPages = () => (
  <SignedInApp>
    <AppShell>
      <Outlet />
    </AppShell>
  </SignedInApp>
);

export const Route = createFileRoute("/_app")({ component: SignedInPages });
