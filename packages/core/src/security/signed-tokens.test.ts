import { assert, describe, it } from "@effect/vitest";
import { DateTime, Effect, Exit, Redacted } from "effect";
import { Base64 } from "effect/encoding";
import { TestClock } from "effect/testing";

import {
  InvalidToken,
  SignedTokens,
  signedTokensLayer,
} from "./signed-tokens.ts";
import type { TokenPurpose } from "./signed-tokens.ts";

const ALL_PURPOSE_MAP = {
  "altcha-challenge": true,
  "campaign-live-report": true,
  "client-proofing": true,
  confirmation: true,
  "domain-connect": true,
  "incoming-webhook": true,
  invitation: true,
  "lead-magnet-download": true,
  "lettermint-notifications": true,
  "mailgun-notifications": true,
  "onboarding-unsubscribe": true,
  "organization-transfer": true,
  "postmark-notifications": true,
  preferences: true,
  reconfirmation: true,
  "sendgrid-notifications": true,
  "ses-notifications": true,
  "smtp-bounce": true,
  "smtp-notifications": true,
  "smtp-verp": true,
  "track-click": true,
  "track-open": true,
  unsubscribe: true,
} as const satisfies Record<TokenPurpose, true>;

// SAFETY: ALL_PURPOSE_MAP satisfies Record<TokenPurpose, true>, so its keys are all TokenPurpose values.
const ALL_PURPOSES = Object.keys(ALL_PURPOSE_MAP) as readonly TokenPurpose[];

const KEY_1 = `1:${Base64.encode(new Uint8Array(32).fill(1))}`;

const KEY_2 = `2:${Base64.encode(new Uint8Array(32).fill(2))}`;

const ANOTHER_INSTALLS_KEY_1 = `1:${Base64.encode(new Uint8Array(32).fill(9))}`;

const REFUSED = Exit.fail(new InvalidToken());

const PAYLOAD = "org_01h455vb4pex5vsknk084sn02q.cnt_01h455vb4pex5vsknk084sn02q";

const tokensWith = (keys: string) => signedTokensLayer(Redacted.make(keys));

const sign = (options?: { readonly expiresAt?: DateTime.Utc }) =>
  Effect.gen(function* signPayload() {
    const tokens = yield* SignedTokens;

    return yield* tokens.sign("unsubscribe", PAYLOAD, options);
  });

const verify = (token: string) =>
  Effect.gen(function* verifyToken() {
    const tokens = yield* SignedTokens;

    return yield* tokens.verify("unsubscribe", token).pipe(Effect.exit);
  });

const swapCharacter = (text: string, index: number) =>
  `${text.slice(0, index)}${text[index] === "A" ? "B" : "A"}${text.slice(index + 1)}`;

describe("signed tokens", () => {
  it.effect("gives back the payload a token was signed with", () =>
    Effect.gen(function* roundTrip() {
      const token = yield* sign();

      assert.deepStrictEqual(yield* verify(token), Exit.succeed(PAYLOAD));
    }).pipe(Effect.provide(tokensWith(KEY_1)))
  );

  it.effect("refuses a token with any part changed", () =>
    Effect.gen(function* tampered() {
      const token = yield* sign();
      const [version = "", body = "", tag = ""] = token.split(".");

      const changed = [
        `${version === "1" ? "2" : "1"}.${body}.${tag}`,
        `${version}.${swapCharacter(body, 4)}.${tag}`,
        `${version}.${body}.${swapCharacter(tag, 4)}`,
        `${version}.${body}`,
        `${token}.extra`,
        "",
      ];

      for (const candidate of changed) {
        const result = yield* verify(candidate);

        assert.deepStrictEqual(result, REFUSED, candidate);
      }
    }).pipe(Effect.provide(tokensWith(`${KEY_1},${KEY_2}`)))
  );

  it.effect(
    "refuses every cross-purpose pair across all TokenPurpose values",
    () =>
      Effect.gen(function* wrongPurposeMatrix() {
        const tokens = yield* SignedTokens;

        assert.strictEqual(ALL_PURPOSES.length, 23);

        for (const signPurpose of ALL_PURPOSES) {
          const token = yield* tokens.sign(signPurpose, PAYLOAD);

          for (const verifyPurpose of ALL_PURPOSES) {
            const result = yield* tokens
              .verify(verifyPurpose, token)
              .pipe(Effect.exit);

            if (signPurpose === verifyPurpose) {
              assert.deepStrictEqual(
                result,
                Exit.succeed(PAYLOAD),
                `${signPurpose} -> ${verifyPurpose}`
              );
            } else {
              assert.deepStrictEqual(
                result,
                REFUSED,
                `${signPurpose} -> ${verifyPurpose}`
              );
            }
          }
        }
      }).pipe(Effect.provide(tokensWith(KEY_1)))
  );

  it.effect("refuses a token signed by another install's keys", () =>
    Effect.gen(function* otherKeys() {
      const token = yield* sign().pipe(
        Effect.provide(tokensWith(ANOTHER_INSTALLS_KEY_1))
      );

      const result = yield* verify(token).pipe(
        Effect.provide(tokensWith(KEY_1))
      );

      assert.deepStrictEqual(result, REFUSED);
    })
  );

  it.effect("refuses a token once its expiry has passed", () =>
    Effect.gen(function* expiry() {
      const now = yield* DateTime.now;
      const token = yield* sign({ expiresAt: DateTime.add(now, { hours: 1 }) });

      yield* TestClock.adjust("59 minutes");
      assert.deepStrictEqual(yield* verify(token), Exit.succeed(PAYLOAD));

      yield* TestClock.adjust("1 minute");
      assert.deepStrictEqual(yield* verify(token), REFUSED);
    }).pipe(Effect.provide(tokensWith(KEY_1)))
  );

  it.effect(
    "signs with the newest key and still accepts tokens signed with an older one until it's removed",
    () =>
      Effect.gen(function* rotation() {
        const before = yield* sign().pipe(Effect.provide(tokensWith(KEY_1)));

        const after = yield* Effect.gen(function* rotated() {
          assert.deepStrictEqual(yield* verify(before), Exit.succeed(PAYLOAD));

          return yield* sign();
        }).pipe(Effect.provide(tokensWith(`${KEY_1},${KEY_2}`)));

        assert.isTrue(after.startsWith("2."));

        const removed = yield* verify(before).pipe(
          Effect.provide(tokensWith(KEY_2))
        );

        assert.deepStrictEqual(removed, REFUSED);
      })
  );

  it.effect("round-trips compact tokens case-insensitively", () =>
    Effect.gen(function* compactRoundTrip() {
      const tokens = yield* SignedTokens;

      const compactPayload =
        "c.01h455vb4pex5vsknk084sn02q.01h455vb4pex5vsknk084sn02q";

      const token = yield* tokens.signCompact("smtp-verp", compactPayload);

      assert.match(
        token,
        /^\d+-c\.[0-9a-hjkmnp-tv-z]{26}\.[0-9a-hjkmnp-tv-z]{26}-[0-9a-hjkmnp-tv-z]{16}$/u
      );

      assert.deepStrictEqual(
        yield* tokens.verifyCompact("smtp-verp", token).pipe(Effect.exit),
        Exit.succeed(compactPayload)
      );

      assert.deepStrictEqual(
        yield* tokens
          .verifyCompact("smtp-verp", token.toUpperCase())
          .pipe(Effect.exit),
        Exit.succeed(compactPayload)
      );
    }).pipe(Effect.provide(tokensWith(KEY_1)))
  );

  it.effect(
    "refuses tampered, malformed, and cross-purpose compact tokens",
    () =>
      Effect.gen(function* compactRefusals() {
        const tokens = yield* SignedTokens;
        const compactPayload = "t.01h455vb4pex5vsknk084sn02q";
        const token = yield* tokens.signCompact("smtp-verp", compactPayload);
        const firstDash = token.indexOf("-");
        const lastDash = token.lastIndexOf("-");
        const version = token.slice(0, firstDash);
        const body = token.slice(firstDash + 1, lastDash);
        const tag = token.slice(lastDash + 1);
        const flippedTag = `${tag[0] === "0" ? "1" : "0"}${tag.slice(1)}`;
        const flippedBody = `${body[0] === "t" ? "c" : "t"}${body.slice(1)}`;

        const invalid = [
          `${version === "1" ? "2" : "1"}-${body}-${tag}`,
          `${version}-${flippedBody}-${tag}`,
          `${version}-${body}-${flippedTag}`,
          `${version}-${body}-${tag.slice(0, 15)}`,
          `${version}-${body}-${tag}0`,
          `${version}-${body}-iiiiiiiiiiiiiiii`,
          `${version}--${tag}`,
          token.replaceAll("-", "."),
          "",
        ];

        for (const candidate of invalid) {
          assert.deepStrictEqual(
            yield* tokens
              .verifyCompact("smtp-verp", candidate)
              .pipe(Effect.exit),
            REFUSED,
            candidate
          );
        }

        assert.deepStrictEqual(
          yield* tokens.verifyCompact("smtp-bounce", token).pipe(Effect.exit),
          REFUSED
        );
      }).pipe(Effect.provide(tokensWith(`${KEY_1},${KEY_2}`)))
  );

  it.effect("rotates compact token signing keys cleanly", () =>
    Effect.gen(function* compactRotation() {
      const compactPayload = "f.01h455vb4pex5vsknk084sn02q";

      const before = yield* Effect.gen(function* signBefore() {
        const tokens = yield* SignedTokens;

        return yield* tokens.signCompact("smtp-verp", compactPayload);
      }).pipe(Effect.provide(tokensWith(KEY_1)));

      const after = yield* Effect.gen(function* verifyAndSignAfter() {
        const tokens = yield* SignedTokens;

        assert.deepStrictEqual(
          yield* tokens.verifyCompact("smtp-verp", before).pipe(Effect.exit),
          Exit.succeed(compactPayload)
        );

        return yield* tokens.signCompact("smtp-verp", compactPayload);
      }).pipe(Effect.provide(tokensWith(`${KEY_1},${KEY_2}`)));

      assert.isTrue(after.startsWith("2-"));

      const removed = yield* Effect.gen(function* verifyAfterRemoval() {
        const tokens = yield* SignedTokens;

        return yield* tokens
          .verifyCompact("smtp-verp", before)
          .pipe(Effect.exit);
      }).pipe(Effect.provide(tokensWith(KEY_2)));

      assert.deepStrictEqual(removed, REFUSED);
    })
  );
});
