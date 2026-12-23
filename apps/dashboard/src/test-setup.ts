import { createRequire } from "node:module";

import { focusManager } from "@tanstack/react-query";
import { cleanup, configure } from "@testing-library/react";
import { defineNetwork, InterceptorSource } from "msw/experimental";
import { AsyncHandlersController } from "msw/node";
import { cleanStores } from "nanostores";
import { afterAll, afterEach, beforeAll, expect } from "vitest";

import { authClient } from "./auth/auth-client.ts";

const localRequire = createRequire(import.meta.url);
const mswRequire = createRequire(localRequire.resolve("msw/package.json"));

// SAFETY: `@mswjs/interceptors/fetch/web` is a direct dependency of `msw` and exposes the web `FetchInterceptor`, avoiding Node-internal `_wrapHandle` / `ClientRequestInterceptor` hooks that fail under Bun.
const { FetchInterceptor } = mswRequire("@mswjs/interceptors/fetch/web") as {
  readonly FetchInterceptor: new () => ConstructorParameters<
    typeof InterceptorSource
  >[0]["interceptors"][number];
};

/**
 * Shared MSW network for dashboard tests. Uses only `FetchInterceptor` so
 * `ClientRequestInterceptor` is not registered under Bun, where it throws on
 * Node-internal `handle.onhandshakedone`. Individual tests register handlers
 * with `server.use(...)`; handlers are reset after every test.
 */
export const server = defineNetwork({
  context: { quiet: true },
  handlers: new AsyncHandlersController([]),
  sources: [new InterceptorSource({ interceptors: [new FetchInterceptor()] })],
});

// WARNING: on 2-vCPU CI runners running 100+ happy-dom suites in parallel, Testing Library's default 1,000ms `asyncUtilTimeout` causes spurious `findBy*` timeouts in `contact-import-page` and dialog-unmount tests.
configure({ asyncUtilTimeout: 3000 });

const unhandledRequests: string[] = [];

beforeAll(() => {
  server.configure({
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
  server.enable();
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
  server.disable();
});
