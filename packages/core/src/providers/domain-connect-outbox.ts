import { Context, Effect, Layer, Option, Ref } from "effect";

import { normalizeDnsHostname } from "../delivery/tracking-domain-config.ts";
import { DomainConnect } from "./domain-connect.ts";
import type { DomainConnectSettings } from "./domain-connect.ts";

/** Programmable test double for `DomainConnect` discovery. */
export class DomainConnectOutbox extends Context.Service<
  DomainConnectOutbox,
  {
    readonly discovered: Effect.Effect<readonly string[]>;
    readonly reset: Effect.Effect<void>;
    readonly setDiscovery: (
      domain: string,
      settings: DomainConnectSettings | null
    ) => Effect.Effect<void>;
  }
>()("@repo/core/testing/DomainConnectOutbox") {}

/** In-memory recording `DomainConnect` layer for unit and API tests. */
export const RecordingDomainConnectLive = Layer.effectContext(
  Effect.gen(function* recordingDomainConnect() {
    const discoveredRef = yield* Ref.make<readonly string[]>([]);

    const fixturesRef = yield* Ref.make<
      ReadonlyMap<string, DomainConnectSettings>
    >(new Map());

    return Context.make(DomainConnect, {
      discover: (domain) =>
        Effect.gen(function* discoverRecorded() {
          const normalized = normalizeDnsHostname(domain);

          yield* Ref.update(discoveredRef, (entries) => [
            ...entries,
            normalized,
          ]);

          const fixtures = yield* Ref.get(fixturesRef);
          const direct = fixtures.get(normalized);

          if (direct !== undefined) {
            return Option.some(direct);
          }

          for (const [zone, settings] of fixtures.entries()) {
            if (normalized.endsWith(`.${zone}`)) {
              return Option.some(settings);
            }
          }

          return Option.none();
        }),
    }).pipe(
      Context.add(DomainConnectOutbox, {
        discovered: Ref.get(discoveredRef),
        reset: Effect.all([
          Ref.set(discoveredRef, []),
          Ref.set(fixturesRef, new Map()),
        ]).pipe(Effect.asVoid),
        setDiscovery: (domain, settings) =>
          Ref.update(fixturesRef, (current) => {
            const next = new Map(current);
            const key = normalizeDnsHostname(domain);

            if (settings === null) {
              next.delete(key);
            } else {
              next.set(key, settings);
            }

            return next;
          }),
      })
    );
  })
);
