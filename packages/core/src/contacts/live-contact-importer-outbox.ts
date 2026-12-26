import type {
  InvalidCsvFile,
  LiveImportFailed,
  LiveImportPlatform,
} from "@repo/domain";
import { LiveImportSource } from "@repo/domain";
import { Context, Effect, Layer, Option, Ref } from "effect";

import { LiveContactImporter } from "./live-contact-importer.ts";
import type { LiveContactPullPayload } from "./live-contact-importer.ts";

/** Non-secret record of a live-import call made against the test fake. */
export interface RecordedLiveImportCall {
  readonly baseUrl?: string | undefined;
  readonly kind: "lists" | "pull";
  readonly platform: LiveImportPlatform;
  readonly sourceId?: string | undefined;
}

const DEFAULT_SOURCES: readonly LiveImportSource[] = [
  new LiveImportSource({
    id: "aud_test_1",
    kind: "audience",
    memberCount: 2,
    name: "Main Audience",
  }),
];

const DEFAULT_PULL_PAYLOAD: LiveContactPullPayload = {
  csvBytes: new TextEncoder().encode(
    'Email Address,status,FNAME,TAGS\nada@example.com,subscribed,Ada,"VIP"\nbye@example.com,unsubscribed,Bye,""\n'
  ),
  filename: "mailchimp-main-audience.csv",
};

/** Controls and inspects the recording `LiveContactImporter` test fake. */
export class LiveContactImporterOutbox extends Context.Service<
  LiveContactImporterOutbox,
  {
    readonly calls: Effect.Effect<readonly RecordedLiveImportCall[]>;
    readonly failNextList: (error: LiveImportFailed) => Effect.Effect<void>;
    readonly failNextPull: (
      error: LiveImportFailed | InvalidCsvFile
    ) => Effect.Effect<void>;
    readonly setPullPayload: (
      payload: LiveContactPullPayload
    ) => Effect.Effect<void>;
    readonly setSources: (
      sources: readonly LiveImportSource[]
    ) => Effect.Effect<void>;
  }
>()("@repo/core/testing/LiveContactImporterOutbox") {}

/** In-memory `LiveContactImporter` adapter for API tests. */
export const RecordingLiveContactImporterLive = Layer.effectContext(
  Effect.gen(function* recordingLiveContactImporter() {
    const calls = yield* Ref.make<readonly RecordedLiveImportCall[]>([]);

    const sources =
      yield* Ref.make<readonly LiveImportSource[]>(DEFAULT_SOURCES);

    const pullPayload =
      yield* Ref.make<LiveContactPullPayload>(DEFAULT_PULL_PAYLOAD);

    const nextListFailure = yield* Ref.make(Option.none<LiveImportFailed>());

    const nextPullFailure = yield* Ref.make(
      Option.none<LiveImportFailed | InvalidCsvFile>()
    );

    return Context.make(LiveContactImporter, {
      listSources: (input) =>
        Effect.gen(function* recordListSources() {
          yield* Ref.update(calls, (items) => [
            ...items,
            {
              baseUrl:
                input.platform === "listmonk" ? input.baseUrl : undefined,
              kind: "lists" as const,
              platform: input.platform,
            },
          ]);

          const failure = yield* Ref.getAndSet(nextListFailure, Option.none());

          if (Option.isSome(failure)) {
            return yield* failure.value;
          }

          return yield* Ref.get(sources);
        }),
      pullContacts: (input) =>
        Effect.gen(function* recordPullContacts() {
          yield* Ref.update(calls, (items) => [
            ...items,
            {
              baseUrl:
                input.platform === "listmonk" ? input.baseUrl : undefined,
              kind: "pull" as const,
              platform: input.platform,
              sourceId: input.sourceId,
            },
          ]);

          const failure = yield* Ref.getAndSet(nextPullFailure, Option.none());

          if (Option.isSome(failure)) {
            return yield* failure.value;
          }

          return yield* Ref.get(pullPayload);
        }),
    }).pipe(
      Context.add(LiveContactImporterOutbox, {
        calls: Ref.get(calls),
        failNextList: (error) => Ref.set(nextListFailure, Option.some(error)),
        failNextPull: (error) => Ref.set(nextPullFailure, Option.some(error)),
        setPullPayload: (payload) => Ref.set(pullPayload, payload),
        setSources: (next) => Ref.set(sources, next),
      })
    );
  })
);
