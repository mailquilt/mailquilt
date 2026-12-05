import { assert, describe, it } from "@effect/vitest";
import {
  Context,
  Deferred,
  Effect,
  Exit,
  Fiber,
  Layer,
  Logger,
  Ref,
  Scope,
} from "effect";
import { TestClock } from "effect/testing";

import {
  SYSTEM_MAILER_DRAIN_TIMEOUT,
  SystemMailer,
  SystemMailerAfterResponding,
} from "./system-mailer.ts";
import type { SystemEmail } from "./system-mailer.ts";

const EMAIL: SystemEmail = {
  subject: "Verify your email address for Mailquilt",
  text: "Open this link",
  to: "person@example.com",
};

describe("System Mailer after responding", () => {
  it.effect("answers before the email is sent, and sends it afterwards", () =>
    Effect.gen(function* afterResponding() {
      const serverAnswers = yield* Deferred.make<undefined>();
      const delivered = yield* Deferred.make<SystemEmail>();
      const sent = yield* Ref.make<readonly SystemEmail[]>([]);

      const slowServer = Layer.succeed(SystemMailer, {
        send: (email) =>
          Deferred.await(serverAnswers).pipe(
            Effect.andThen(Ref.update(sent, (emails) => [...emails, email])),
            Effect.andThen(Deferred.succeed(delivered, email)),
            Effect.asVoid
          ),
      });

      yield* Effect.gen(function* sendThroughMailer() {
        const mailer = yield* SystemMailer;

        yield* mailer.send(EMAIL);

        assert.deepStrictEqual(yield* Ref.get(sent), []);

        yield* Deferred.succeed(serverAnswers, undefined);

        assert.deepStrictEqual(yield* Deferred.await(delivered), EMAIL);
      }).pipe(
        Effect.provide(
          SystemMailerAfterResponding.pipe(Layer.provide(slowServer))
        )
      );
    })
  );

  it.effect("drains in-flight account emails when its scope closes", () =>
    Effect.gen(function* drainsOnShutdown() {
      const releaseSend = yield* Deferred.make<undefined>();
      const sent = yield* Ref.make<readonly SystemEmail[]>([]);

      const slowServer = Layer.succeed(SystemMailer, {
        send: (email) =>
          Deferred.await(releaseSend).pipe(
            Effect.andThen(Ref.update(sent, (emails) => [...emails, email])),
            Effect.asVoid
          ),
      });

      const scope = yield* Scope.make();

      const context = yield* Layer.buildWithScope(
        SystemMailerAfterResponding.pipe(Layer.provide(slowServer)),
        scope
      );

      const mailer = Context.get(context, SystemMailer);

      yield* mailer.send(EMAIL);

      const closeFiber = yield* Effect.forkChild(Scope.close(scope, Exit.void));
      yield* Effect.yieldNow;

      assert.deepStrictEqual(yield* Ref.get(sent), []);

      yield* Deferred.succeed(releaseSend, undefined);
      yield* Fiber.join(closeFiber);

      assert.deepStrictEqual(yield* Ref.get(sent), [EMAIL]);
    })
  );

  it.effect(
    "bounds shutdown and interrupts hung sends after the drain timeout",
    () =>
      Effect.gen(function* boundsHungSend() {
        const interrupted = yield* Ref.make(false);
        const warnings: string[] = [];

        const logger = Logger.formatJson.pipe(
          Logger.map((line) => warnings.push(line))
        );

        const hungServer = Layer.succeed(SystemMailer, {
          send: () =>
            Effect.never.pipe(
              Effect.onInterrupt(() => Ref.set(interrupted, true))
            ),
        });

        const scope = yield* Scope.make();

        const context = yield* Layer.buildWithScope(
          SystemMailerAfterResponding.pipe(Layer.provide(hungServer)),
          scope
        ).pipe(Effect.provide(Logger.layer([logger])));

        const mailer = Context.get(context, SystemMailer);

        yield* mailer.send(EMAIL);

        const closeFiber = yield* Effect.forkChild(
          Scope.close(scope, Exit.void)
        );

        yield* Effect.yieldNow;

        yield* TestClock.adjust(SYSTEM_MAILER_DRAIN_TIMEOUT);
        yield* Fiber.join(closeFiber);

        assert.isTrue(yield* Ref.get(interrupted));
        assert.isAtLeast(warnings.length, 1);
        assert.include(warnings[0] ?? "", "Timed out waiting");
      })
  );
});
