import { focusManager } from "@tanstack/react-query";
import { cleanup } from "@testing-library/react";
import { setupServer } from "msw/node";
import { cleanStores } from "nanostores";
import { afterAll, afterEach, beforeAll, expect } from "vitest";

import { authClient } from "./auth/auth-client.ts";

/**
 * Shared MSW server for dashboard tests. Individual tests register handlers
 * with `server.use(...)`; handlers are reset after every test.
 */
export const server = setupServer();

const unhandledRequests: string[] = [];

beforeAll(() => {
  server.listen({
    onUnhandledFrame({ defaults, frame }) {
      const request =
        frame.protocol === "http" &&
        frame.data instanceof Object &&
        "request" in frame.data &&
        frame.data.request instanceof Request
          ? frame.data.request
          : undefined;

      unhandledRequests.push(
        request ? `${request.method} ${request.url}` : frame.protocol
      );
      defaults.error();
    },
  });
});

afterEach(() => {
  cleanup();
  focusManager.setFocused(undefined);
  localStorage.clear();
  sessionStorage.clear();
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

  const unexpected = unhandledRequests.splice(0);

  expect(unexpected).toStrictEqual([]);
});

afterAll(() => {
  server.close();
});
