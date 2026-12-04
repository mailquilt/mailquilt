import { betterAuth } from "better-auth/minimal";
import { magicLink } from "better-auth/plugins/magic-link";
import { twoFactor } from "better-auth/plugins/two-factor";
import { Redacted } from "effect";

import { TEST_AUTH_SECRET } from "./harness.ts";

interface BetterAuthEndpoint {
  readonly method: string;
  readonly path: string;
}

/** Every endpoint the installed Better Auth serves, by method and path. */
export const betterAuthEndpoints = () => {
  const auth = betterAuth({
    baseURL: "http://better-auth.test",
    emailAndPassword: { enabled: true },
    plugins: [
      magicLink({
        sendMagicLink: async () => {
          await Promise.resolve();
        },
      }),
      twoFactor(),
    ],
    secret: Redacted.value(TEST_AUTH_SECRET),
    telemetry: { enabled: false },
  });

  return Object.values(auth.api).flatMap(({ options, path }) =>
    path === undefined
      ? []
      : [options.method]
          .flat()
          .map((method) => ({ method, path }) satisfies BetterAuthEndpoint)
  );
};
