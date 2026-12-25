import { UpdateCheck } from "@repo/domain";
import {
  Clock,
  Config,
  Context,
  Duration,
  Effect,
  Layer,
  Option,
  Ref,
  Schema,
  Semaphore,
  Stream,
} from "effect";
import { HttpClient, HttpClientRequest } from "effect/http";

import { readBoundedResponseText } from "../shared/bounded-response.ts";
import { catchNonInterruptCause } from "../shared/catch-non-interrupt.ts";
import { parseOptionalBooleanFlag } from "./env-flags.ts";
import type { InstanceAdmin } from "./instance-admin.ts";

/**
 * GitHub Releases endpoint polled when update checks are enabled. No version,
 * instance ID, or usage data is sent.
 */
export const UPDATE_CHECK_URL =
  "https://api.github.com/repos/mailquilt/mailquilt/releases/latest";

const RELEASE_URL_PREFIX = "https://github.com/mailquilt/mailquilt/releases/";

const UPDATE_CHECK_TIMEOUT = Duration.seconds(5);

/** How long a successful update check result is cached in memory. */
export const UPDATE_CHECK_CACHE_TTL = Duration.hours(24);

/** How long a failed update check is cached so offline installs don't retry every request. */
export const UPDATE_CHECK_ERROR_TTL = Duration.hours(1);

const SEMVER_PATTERN = /^v?(?<major>\d+)\.(?<minor>\d+)\.(?<patch>\d+)$/u;

const GitHubLatestRelease = Schema.Struct({
  html_url: Schema.String,
  tag_name: Schema.String,
});

const decodeGitHubRelease = Schema.decodeEffect(
  Schema.fromJsonString(GitHubLatestRelease)
);

/**
 * Parses a release version tag such as `"0.1.0"` or `"v0.1.0"`. Non-release
 * strings such as `"dev"`, `"latest"`, or prereleases return `None`.
 */
export const parseReleaseVersion = (raw: string | undefined) => {
  const trimmed = raw?.trim() ?? "";
  const match = SEMVER_PATTERN.exec(trimmed);

  if (match?.groups === undefined) {
    return Option.none<string>();
  }

  const { major, minor, patch } = match.groups;

  return Option.some(`${Number(major)}.${Number(minor)}.${Number(patch)}`);
};

const semverTuple = (version: string) => {
  const match = SEMVER_PATTERN.exec(version);

  if (match?.groups === undefined) {
    return [0, 0, 0] as const;
  }

  const { major, minor, patch } = match.groups;

  return [Number(major), Number(minor), Number(patch)] as const;
};

/** Returns `true` when `candidate` is strictly newer than `current`. */
export const isNewerVersion = (current: string, candidate: string) => {
  const [cMajor, cMinor, cPatch] = semverTuple(current);
  const [nMajor, nMinor, nPatch] = semverTuple(candidate);

  if (nMajor !== cMajor) {
    return nMajor > cMajor;
  }

  if (nMinor !== cMinor) {
    return nMinor > cMinor;
  }

  return nPatch > cPatch;
};

const noUpdate = (currentVersion: string | null) =>
  new UpdateCheck({
    currentVersion,
    latestVersion: null,
    releaseUrl: null,
    updateAvailable: false,
  });

/** Port: checks whether a newer Mailquilt release exists. */
export class UpdateChecker extends Context.Service<
  UpdateChecker,
  { readonly check: Effect.Effect<UpdateCheck> }
>()("@repo/core/UpdateChecker") {}

/**
 * Checks whether a newer Mailquilt release is available. Only the instance
 * admin can ask.
 */
export const checkForUpdate: Effect.Effect<
  UpdateCheck,
  never,
  UpdateChecker | InstanceAdmin
> = Effect.gen(function* checkForUpdate() {
  const checker = yield* UpdateChecker;

  return yield* checker.check;
});

/** An `UpdateChecker` that never calls home and always reports no update. */
export const updateCheckerDisabled = (currentVersion: string | null = null) =>
  Layer.succeed(UpdateChecker, {
    check: Effect.succeed(noUpdate(currentVersion)),
  });

interface CachedCheck {
  readonly expiresAtMs: number;
  readonly result: UpdateCheck;
}

/**
 * Builds an `UpdateChecker` that fetches the latest GitHub release at most
 * once every 24 hours, sending no usage telemetry (only `Accept` and a static
 * `User-Agent: Mailquilt`). When `disabled` is true or `currentVersion` is not
 * a release semver, it makes no outbound requests at all.
 */
export const makeUpdateCheckerLayer = (options: {
  readonly currentVersion: string | undefined;
  readonly disabled: boolean;
}) =>
  Layer.effect(
    UpdateChecker,
    Effect.gen(function* makeUpdateChecker() {
      const currentVersion = Option.getOrNull(
        parseReleaseVersion(options.currentVersion)
      );

      if (options.disabled || currentVersion === null) {
        return { check: Effect.succeed(noUpdate(currentVersion)) };
      }

      const http = yield* HttpClient.HttpClient;
      const cache = yield* Ref.make<Option.Option<CachedCheck>>(Option.none());
      const refreshLock = Semaphore.makeUnsafe(1);

      const fetchLatest = Effect.gen(function* fetchLatestRelease() {
        const request = HttpClientRequest.get(UPDATE_CHECK_URL).pipe(
          HttpClientRequest.setHeader("Accept", "application/vnd.github+json"),
          HttpClientRequest.setHeader("User-Agent", "Mailquilt")
        );

        const response = yield* http.execute(request);

        if (response.status < 200 || response.status >= 300) {
          yield* response.stream.pipe(
            Stream.take(1),
            Stream.runDrain,
            Effect.ignore
          );

          return yield* Effect.fail(
            new Error(`Update check returned HTTP ${response.status}`)
          );
        }

        const text = yield* readBoundedResponseText(response, "Update check");
        const release = yield* decodeGitHubRelease(text);

        const latestVersion = Option.getOrNull(
          parseReleaseVersion(release.tag_name)
        );

        if (latestVersion === null) {
          return noUpdate(currentVersion);
        }

        const releaseUrl = release.html_url.startsWith(RELEASE_URL_PREFIX)
          ? release.html_url
          : null;

        return new UpdateCheck({
          currentVersion,
          latestVersion,
          releaseUrl,
          updateAvailable: isNewerVersion(currentVersion, latestVersion),
        });
      });

      return {
        check: Effect.gen(function* check() {
          const now = yield* Clock.currentTimeMillis;
          const cached = yield* Ref.get(cache);

          if (Option.isSome(cached) && now < cached.value.expiresAtMs) {
            return cached.value.result;
          }

          return yield* refreshLock.withPermits(1)(
            Effect.gen(function* refreshCache() {
              const lockedNow = yield* Clock.currentTimeMillis;
              const rechecked = yield* Ref.get(cache);

              if (
                Option.isSome(rechecked) &&
                lockedNow < rechecked.value.expiresAtMs
              ) {
                return rechecked.value.result;
              }

              const outcome = yield* fetchLatest.pipe(
                Effect.timeout(UPDATE_CHECK_TIMEOUT),
                Effect.map((result) => ({ ok: true as const, result })),
                catchNonInterruptCause(() =>
                  Effect.logWarning("Update check failed").pipe(
                    Effect.as({
                      ok: false as const,
                      result: noUpdate(currentVersion),
                    })
                  )
                )
              );

              const ttlMs = Duration.toMillis(
                outcome.ok ? UPDATE_CHECK_CACHE_TTL : UPDATE_CHECK_ERROR_TTL
              );

              yield* Ref.set(
                cache,
                Option.some({
                  expiresAtMs: lockedNow + ttlMs,
                  result: outcome.result,
                })
              );

              return outcome.result;
            })
          );
        }),
      };
    })
  );

/**
 * Reads `DISABLE_UPDATE_CHECK` (`"true"` or `"1"` disables all outbound update
 * checks) and `MAILQUILT_VERSION` from the environment.
 */
export const UpdateCheckerFromEnv = Layer.unwrap(
  Effect.gen(function* updateCheckerFromEnv() {
    const rawDisabled = yield* Config.option(
      Config.String("DISABLE_UPDATE_CHECK")
    ).pipe(Effect.orDie);

    const rawVersion = yield* Config.option(
      Config.String("MAILQUILT_VERSION")
    ).pipe(Effect.orDie);

    const disabled = yield* parseOptionalBooleanFlag(
      "DISABLE_UPDATE_CHECK",
      Option.getOrUndefined(rawDisabled)
    );

    return makeUpdateCheckerLayer({
      currentVersion: Option.getOrUndefined(rawVersion),
      disabled,
    });
  })
);
