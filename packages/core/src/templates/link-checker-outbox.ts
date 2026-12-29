import type { LinkCheckItemResultValue } from "@repo/domain";
import { Context, Effect, Layer, Ref } from "effect";

import { EmailLinkChecker } from "./link-checker.ts";

/** Test fixture store controlling deterministic `EmailLinkChecker` responses. */
export class EmailLinkCheckerFixtures extends Context.Service<
  EmailLinkCheckerFixtures,
  {
    readonly checkedUrls: Effect.Effect<readonly string[]>;
    readonly clear: Effect.Effect<void>;
    readonly register: (
      url: string,
      result: Omit<LinkCheckItemResultValue, "url">
    ) => Effect.Effect<void>;
  }
>()("@repo/core/testing/EmailLinkCheckerFixtures") {}

const isBlockedTestUrl = (rawUrl: string) => {
  let parsed: URL;

  try {
    parsed = new URL(rawUrl);
  } catch {
    return "Invalid link URL.";
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return "Only http:// and https:// links can be checked.";
  }

  const host = parsed.hostname.toLowerCase();

  if (
    host === "localhost" ||
    host === "127.0.0.1" ||
    host === "::1" ||
    host === "[::1]" ||
    host === "169.254.169.254" ||
    host.startsWith("10.") ||
    host.startsWith("192.168.")
  ) {
    return "Blocked private or unsafe destination.";
  }

  return null;
};

/** Deterministic in-memory `EmailLinkChecker` for core and API tests. */
export const RecordingEmailLinkCheckerLive = Layer.effectContext(
  Effect.gen(function* makeRecordingEmailLinkChecker() {
    const fixtures = yield* Ref.make<
      ReadonlyMap<string, Omit<LinkCheckItemResultValue, "url">>
    >(new Map());

    const checked = yield* Ref.make<readonly string[]>([]);

    return Context.make(EmailLinkChecker, {
      checkUrls: (urls) =>
        Effect.gen(function* runFixtureChecks() {
          yield* Ref.update(checked, (list) => [...list, ...urls]);
          const map = yield* Ref.get(fixtures);

          return urls.map((url) => {
            const blockedReason = isBlockedTestUrl(url);

            if (blockedReason !== null) {
              return {
                ok: false,
                reason: blockedReason,
                url,
              } satisfies LinkCheckItemResultValue;
            }

            const preset = map.get(url);

            if (preset !== undefined) {
              return { ...preset, url } satisfies LinkCheckItemResultValue;
            }

            return {
              ok: true,
              status: 200,
              url,
            } satisfies LinkCheckItemResultValue;
          });
        }),
    }).pipe(
      Context.add(EmailLinkCheckerFixtures, {
        checkedUrls: Ref.get(checked),
        clear: Ref.set(fixtures, new Map()).pipe(
          Effect.andThen(Ref.set(checked, []))
        ),
        register: (url, result) =>
          Ref.update(fixtures, (current) => {
            const next = new Map(current);
            next.set(url, result);

            return next;
          }),
      })
    );
  })
);
