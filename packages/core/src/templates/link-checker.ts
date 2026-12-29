import {
  LINK_CHECK_RATE_LIMIT,
  LinkCheckResponse,
  MAX_LINK_CHECK_URLS,
} from "@repo/domain";
import type { LinkCheckItemResultValue } from "@repo/domain";
import { Context, Duration, Effect } from "effect";

import { CurrentUser } from "../account/current-user.ts";
import { consumeRateLimit } from "../security/rate-limiter.ts";

/** Port: server-side SSRF-safe HTTP link checker for Check Mode. */
export class EmailLinkChecker extends Context.Service<
  EmailLinkChecker,
  {
    readonly checkUrls: (
      urls: readonly string[]
    ) => Effect.Effect<readonly LinkCheckItemResultValue[]>;
  }
>()("@repo/core/EmailLinkChecker") {}

const LINK_CHECK_RULE = {
  max: LINK_CHECK_RATE_LIMIT.max,
  window: Duration.minutes(LINK_CHECK_RATE_LIMIT.minutes),
};

const deduplicateUrls = (urls: readonly string[]) => {
  const seen = new Set<string>();
  const unique: string[] = [];

  for (const url of urls) {
    if (seen.has(url)) {
      continue;
    }

    seen.add(url);
    unique.push(url);

    if (unique.length >= MAX_LINK_CHECK_URLS) {
      break;
    }
  }

  return unique;
};

/**
 * Verifies up to 25 email links server-side through the SSRF-safe
 * `EmailLinkChecker` port, rate-limited per signed-in user.
 */
export const checkEmailLinks = (urls: readonly string[]) =>
  Effect.gen(function* runCheckEmailLinks() {
    const user = yield* CurrentUser;
    const checker = yield* EmailLinkChecker;

    yield* consumeRateLimit(`link-check:user:${user.id}`, LINK_CHECK_RULE);

    const unique = deduplicateUrls(urls);
    const results = yield* checker.checkUrls(unique);

    return new LinkCheckResponse({ results });
  });
