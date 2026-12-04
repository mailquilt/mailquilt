import { cleanup } from "@testing-library/react";
import { setupServer } from "msw/node";
import { cleanStores } from "nanostores";
import { afterAll, afterEach, beforeAll } from "vitest";

import { authClient } from "./auth/auth-client.ts";

/**
 * Shared MSW server for dashboard tests. Individual tests register handlers
 * with `server.use(...)`; handlers are reset after every test.
 */
export const server = setupServer();

beforeAll(() => {
  server.listen({ onUnhandledFrame: "error" });
});

afterEach(() => {
  cleanup();
  const { session } = authClient.$store.atoms;

  // WARNING: the session store runs Better Auth's cleanup on a real one-second timer after its last listener leaves, which can land after the test window is gone; run it after every test and reset the cached value so session state never leaks across tests.
  if (session) {
    cleanStores(session);
    session.set({
      ...session.value,
      data: null,
      error: null,
      isPending: true,
      isRefetching: false,
    });
  }

  server.resetHandlers();
});

afterAll(() => {
  server.close();
});
