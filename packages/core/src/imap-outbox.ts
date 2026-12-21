import type { SendFailed } from "@repo/domain";
import { Context, Effect, Layer, Option, Ref } from "effect";

import { ImapClient } from "./imap-client.ts";
import type { ImapConnectionSettings, ImapFetchInput } from "./imap-client.ts";

interface StoredImapMessage {
  readonly uid: number;
  readonly raw: Uint8Array;
  readonly oversized: boolean;
}

interface OutboxState {
  readonly uidValidity: number;
  readonly nextUid: number;
  readonly messages: readonly StoredImapMessage[];
}

/**
 * Test control surface for `RecordingImapClientLive`, letting tests push raw
 * DSN/ARF messages, rotate `uidValidity`, and inject inspect/fetch failures.
 */
export class ImapOutbox extends Context.Service<
  ImapOutbox,
  {
    readonly pushMessage: (
      raw: Uint8Array,
      options?: { readonly oversized?: boolean }
    ) => Effect.Effect<number>;
    readonly setUidValidity: (uidValidity: number) => Effect.Effect<void>;
    readonly setNextUid: (nextUid: number) => Effect.Effect<void>;
    readonly clear: Effect.Effect<void>;
    readonly failNextInspect: (error: SendFailed) => Effect.Effect<void>;
    readonly failNextFetch: (error: SendFailed) => Effect.Effect<void>;
    readonly inspected: Effect.Effect<readonly ImapConnectionSettings[]>;
    readonly fetched: Effect.Effect<readonly ImapFetchInput[]>;
  }
>()("@repo/core/testing/ImapOutbox") {}

/** An in-memory `ImapClient` for tests that simulates read-only UID polling. */
export const RecordingImapClientLive = Layer.effectContext(
  Effect.gen(function* recordingImapClient() {
    const state = yield* Ref.make<OutboxState>({
      messages: [],
      nextUid: 1,
      uidValidity: 1,
    });

    const nextInspectFailure = yield* Ref.make(Option.none<SendFailed>());
    const nextFetchFailure = yield* Ref.make(Option.none<SendFailed>());
    const inspected = yield* Ref.make<readonly ImapConnectionSettings[]>([]);
    const fetched = yield* Ref.make<readonly ImapFetchInput[]>([]);

    return Context.make(ImapClient, {
      fetchNew: (input) =>
        Effect.gen(function* fetchNew() {
          yield* Ref.update(fetched, (calls) => [...calls, input]);

          const failure = yield* Ref.getAndSet(nextFetchFailure, Option.none());

          if (Option.isSome(failure)) {
            return yield* failure.value;
          }

          const current = yield* Ref.get(state);

          const effectiveLastUid =
            input.uidValidity !== null &&
            input.uidValidity !== current.uidValidity
              ? 0
              : input.lastUid;

          const unseen = current.messages.filter(
            (message) => message.uid > effectiveLastUid
          );

          const slice = unseen.slice(0, input.maxMessages);
          const hasMore = unseen.length > slice.length;

          const highestSeenUid =
            slice.length === 0
              ? effectiveLastUid
              : (slice.at(-1)?.uid ?? effectiveLastUid);

          return {
            hasMore,
            highestSeenUid,
            messages: slice.map((message) => ({
              oversized:
                message.oversized ||
                message.raw.byteLength > input.maxMessageBytes,
              raw: message.raw,
              uid: message.uid,
            })),
            uidValidity: current.uidValidity,
          };
        }),
      inspect: (settings) =>
        Effect.gen(function* inspect() {
          yield* Ref.update(inspected, (calls) => [...calls, settings]);

          const failure = yield* Ref.getAndSet(
            nextInspectFailure,
            Option.none()
          );

          if (Option.isSome(failure)) {
            return yield* failure.value;
          }

          const current = yield* Ref.get(state);

          return {
            messageCount: current.messages.length,
            uidNext: current.nextUid,
            uidValidity: current.uidValidity,
          };
        }),
    }).pipe(
      Context.add(ImapOutbox, {
        clear: Ref.update(state, (current) => ({
          ...current,
          messages: [],
        })),
        failNextFetch: (error) => Ref.set(nextFetchFailure, Option.some(error)),
        failNextInspect: (error) =>
          Ref.set(nextInspectFailure, Option.some(error)),
        fetched: Ref.get(fetched),
        inspected: Ref.get(inspected),
        pushMessage: (raw, options = {}) =>
          Ref.modify(state, (current) => {
            const uid = current.nextUid;

            return [
              uid,
              {
                ...current,
                messages: [
                  ...current.messages,
                  {
                    oversized: options.oversized ?? false,
                    raw,
                    uid,
                  },
                ],
                nextUid: uid + 1,
              },
            ];
          }),
        setNextUid: (nextUid) =>
          Ref.update(state, (current) => ({ ...current, nextUid })),
        setUidValidity: (uidValidity) =>
          Ref.update(state, (current) => ({ ...current, uidValidity })),
      })
    );
  })
);
