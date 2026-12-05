import { assert, describe, it } from "@effect/vitest";
import { ConfigProvider, Effect, Exit } from "effect";
import { Dns } from "effect/net";

import { DnsFromEnv } from "../src/dns.ts";

const buildDns = (env: Record<string, string>) =>
  Effect.gen(function* getDns() {
    return yield* Dns.Dns;
  }).pipe(
    Effect.provide(DnsFromEnv),
    Effect.provide(ConfigProvider.layer(ConfigProvider.fromEnv({ env })))
  );

describe("DnsFromEnv validation", () => {
  it.effect(
    "accepts unset, blank, and valid DNS_SERVERS and rejects invalid server addresses",
    () =>
      Effect.gen(function* testDnsServers() {
        const defaultExit = yield* Effect.exit(buildDns({}));
        const blankExit = yield* Effect.exit(buildDns({ DNS_SERVERS: "" }));

        const validExit = yield* Effect.exit(
          buildDns({ DNS_SERVERS: " 1.1.1.1 , 8.8.8.8 " })
        );

        const invalidExit = yield* Effect.exit(
          buildDns({ DNS_SERVERS: "not-an-ip-address" })
        );

        assert.isTrue(Exit.isSuccess(defaultExit));
        assert.isTrue(Exit.isSuccess(blankExit));
        assert.isTrue(Exit.isSuccess(validExit));
        assert.isTrue(Exit.isFailure(invalidExit));
      })
  );

  it.effect(
    "serves static records when DEV_DNS_RECORDS is valid JSON and fails when malformed",
    () =>
      Effect.gen(function* testDevDnsRecords() {
        const records = yield* Effect.gen(function* resolveDev() {
          const dns = yield* Dns.Dns;

          return yield* dns.resolve("_dmarc.acme.example", "TXT");
        }).pipe(
          Effect.provide(DnsFromEnv),
          Effect.provide(
            ConfigProvider.layer(
              ConfigProvider.fromEnv({
                env: {
                  DEV_DNS_RECORDS: JSON.stringify({
                    "_dmarc.acme.example": {
                      txt: ["v=DMARC1; p=reject"],
                    },
                  }),
                },
              })
            )
          )
        );

        assert.strictEqual(records.length, 1);

        const malformed = yield* Effect.exit(
          buildDns({ DEV_DNS_RECORDS: "not-json{" })
        );

        assert.isTrue(Exit.isFailure(malformed));
      })
  );
});
