import type { CloudflareDnsRecordType, SendFailed } from "@repo/domain";
import { Context, Effect, Layer, Option, Ref } from "effect";

import { CloudflareDns } from "./cloudflare-dns.ts";
import type { ExistingCloudflareDnsRecord } from "./cloudflare-dns.ts";

/** One DNS record the recording Cloudflare DNS adapter was asked to create. */
export interface RecordedCloudflareDnsWrite {
  readonly content: string;
  readonly name: string;
  readonly priority?: number | undefined;
  readonly type: CloudflareDnsRecordType;
  readonly zoneId: string;
}

/** What the recording Cloudflare DNS adapter created, and how tests script existing zone records. */
export class CloudflareDnsOutbox extends Context.Service<
  CloudflareDnsOutbox,
  {
    readonly created: Effect.Effect<readonly RecordedCloudflareDnsWrite[]>;
    readonly failNext: (error: SendFailed) => Effect.Effect<void>;
    readonly setExisting: (
      name: string,
      records: readonly ExistingCloudflareDnsRecord[]
    ) => Effect.Effect<void>;
    readonly setZoneName: (zoneName: string) => Effect.Effect<void>;
  }
>()("@repo/core/testing/CloudflareDnsOutbox") {}

/** In-memory Cloudflare DNS adapter for API tests. */
export const RecordingCloudflareDnsLive = Layer.effectContext(
  Effect.gen(function* recordingCloudflareDns() {
    const created = yield* Ref.make<readonly RecordedCloudflareDnsWrite[]>([]);
    const nextFailure = yield* Ref.make(Option.none<SendFailed>());

    const existing = yield* Ref.make(
      new Map<string, readonly ExistingCloudflareDnsRecord[]>()
    );

    const zoneName = yield* Ref.make(Option.none<string>());

    return Context.make(CloudflareDns, {
      createRecord: (_token, zoneId, record) =>
        Effect.gen(function* recordCreate() {
          const failure = yield* Ref.getAndSet(nextFailure, Option.none());

          if (Option.isSome(failure)) {
            return yield* failure.value;
          }

          yield* Ref.update(created, (items) => [
            ...items,
            { ...record, zoneId },
          ]);
        }),
      findZone: (_token, domain) =>
        Effect.gen(function* findFakeZone() {
          const failure = yield* Ref.getAndSet(nextFailure, Option.none());

          if (Option.isSome(failure)) {
            return yield* failure.value;
          }

          const configured = yield* Ref.get(zoneName);

          return {
            id: "zone-test-1",
            name: Option.getOrElse(configured, () => domain),
          };
        }),
      listRecords: (_token, _zoneId, name) =>
        Ref.get(existing).pipe(
          Effect.map((records) => records.get(name.toLowerCase()) ?? [])
        ),
    }).pipe(
      Context.add(CloudflareDnsOutbox, {
        created: Ref.get(created),
        failNext: (error) => Ref.set(nextFailure, Option.some(error)),
        setExisting: (name, records) =>
          Ref.update(existing, (map) =>
            new Map(map).set(name.toLowerCase(), records)
          ),
        setZoneName: (name) => Ref.set(zoneName, Option.some(name)),
      })
    );
  })
);
