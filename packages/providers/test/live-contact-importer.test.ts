import { assert, it } from "@effect/vitest";
import { LiveContactImporter, outboundGuardLayer } from "@repo/core";
import {
  buildPlatformDispositionIndex,
  createCsvStreamParser,
  parseListmonkAttributesCell,
  parsePlatformTagsCell,
  resolvePlatformRowDisposition,
} from "@repo/domain";
import { Effect, Layer, Redacted, Result } from "effect";
import { HttpClient, HttpClientResponse } from "effect/http";
import { Dns, NetAddress } from "effect/net";
import { describe } from "vitest";

import { liveContactImporterLayer } from "../src/live-contact-importer.ts";
import { MAX_LIVE_IMPORT_PAGES } from "../src/live-import-http.ts";
import type {
  PinnedHttpsRequest,
  PinnedHttpsRequestInput,
  PinnedHttpsResponse,
} from "../src/live-import-http.ts";
import { FakeHttp, makeFakeHttpLayer } from "./fake-http.ts";

const parseCsvRows = (bytes: Uint8Array) => {
  const parser = createCsvStreamParser();
  const pushed = parser.push(new TextDecoder("utf-8").decode(bytes));
  const finished = parser.finish();

  if (!pushed.ok || !finished.ok) {
    throw new Error("Expected valid CSV output");
  }

  return [...pushed.rows, ...finished.rows];
};

const makeScriptedPinnedHttps = (
  responses: readonly PinnedHttpsResponse[],
  recorded: PinnedHttpsRequestInput[]
) => {
  let index = 0;

  return ((input) =>
    Effect.sync(() => {
      recorded.push(input);
      const next = responses[index];
      index += 1;

      return next ?? { body: "{}", status: 200 };
    })) satisfies PinnedHttpsRequest;
};

describe(LiveContactImporter, () => {
  it.effect(
    "discovers Mailchimp audiences and pulls members across statuses, merge fields, and tags",
    () => {
      const secretKey = "mc-00000000-us14";

      const layer = liveContactImporterLayer().pipe(
        Layer.provideMerge(makeFakeHttpLayer({ leakedSecret: secretKey }))
      );

      return Effect.gen(function* testMailchimp() {
        const fake = yield* FakeHttp;
        const importer = yield* LiveContactImporter;

        yield* fake.enqueue(
          {
            body: JSON.stringify({
              lists: [
                {
                  id: "aud_1",
                  name: "Newsletter",
                  stats: {
                    cleaned_count: 2,
                    member_count: 10,
                    unsubscribe_count: 3,
                  },
                },
              ],
              total_items: 1,
            }),
            status: 200,
          },
          {
            body: JSON.stringify({
              members: [
                {
                  email_address: "ada@example.com",
                  merge_fields: {
                    ADDRESS: { addr1: "1 Main St", city: "London" },
                    FNAME: "Ada",
                  },
                  status: "subscribed",
                  tags: [{ name: "VIP" }, { name: "Press, UK" }],
                },
                {
                  email_address: "bye@example.com",
                  merge_fields: { FNAME: "Bye" },
                  status: "unsubscribed",
                  tags: [],
                },
                {
                  email_address: "bounce@example.com",
                  merge_fields: {},
                  status: "cleaned",
                  tags: [],
                },
                {
                  email_address: "pending@example.com",
                  merge_fields: {},
                  status: "pending",
                  tags: [],
                },
                {
                  email_address: "tx@example.com",
                  merge_fields: {},
                  status: "transactional",
                  tags: [],
                },
              ],
              total_items: 5,
            }),
            status: 200,
          }
        );

        const lists = yield* importer.listSources({
          apiKey: Redacted.make(secretKey),
          platform: "mailchimp",
        });

        assert.strictEqual(lists.length, 1);
        assert.strictEqual(lists[0]?.id, "aud_1");
        assert.strictEqual(lists[0]?.memberCount, 15);
        assert.strictEqual(lists[0]?.kind, "audience");

        const pulled = yield* importer.pullContacts({
          apiKey: Redacted.make(secretKey),
          platform: "mailchimp",
          sourceId: "aud_1",
          sourceName: "Newsletter",
        });

        assert.strictEqual(pulled.filename, "mailchimp-newsletter.csv");

        const [headers, ...rows] = parseCsvRows(pulled.csvBytes);
        assert.isDefined(headers);

        if (headers === undefined) {
          return;
        }

        assert.deepStrictEqual(headers, [
          "Email Address",
          "status",
          "ADDRESS",
          "FNAME",
          "TAGS",
        ]);

        const index = buildPlatformDispositionIndex(headers);

        const dispositions = rows.map((row) =>
          resolvePlatformRowDisposition(
            "mailchimp",
            index,
            row,
            null,
            pulled.filename
          )
        );

        assert.deepStrictEqual(dispositions, [
          "subscribed",
          "unsubscribed",
          "hard_bounce",
          "non_subscribed",
          "non_subscribed",
        ]);

        assert.strictEqual(rows[0]?.[2], "1 Main St, London");
        assert.deepStrictEqual(parsePlatformTagsCell(rows[0]?.[4] ?? ""), [
          "VIP",
          "Press, UK",
        ]);

        const requests = yield* fake.requests;
        assert.strictEqual(requests.length, 2);
        assert.strictEqual(requests[0]?.redirect, "manual");
        assert.include(
          requests[0]?.url ?? "",
          "https://us14.api.mailchimp.com/3.0/lists"
        );
        assert.strictEqual(
          (yield* fake.checkedHosts).every(
            (h) => h === "us14.api.mailchimp.com"
          ),
          true
        );
      }).pipe(Effect.provide(layer));
    }
  );

  it.effect(
    "never leaks Mailchimp credentials on auth or transport errors and refuses redirects",
    () => {
      const secretKey = "mc-00000000-us9";

      const layer = liveContactImporterLayer().pipe(
        Layer.provideMerge(makeFakeHttpLayer({ leakedSecret: secretKey }))
      );

      return Effect.gen(function* testMailchimpErrors() {
        const fake = yield* FakeHttp;
        const importer = yield* LiveContactImporter;

        yield* fake.enqueue(
          { body: `Invalid key ${secretKey}`, status: 401 },
          {
            body: "",
            headers: { location: "https://evil.example" },
            status: 302,
          },
          "connect-error"
        );

        const authFailure = yield* Effect.flip(
          importer.listSources({
            apiKey: Redacted.make(secretKey),
            platform: "mailchimp",
          })
        );

        assert.strictEqual(authFailure.reason, "auth");
        assert.notInclude(authFailure.detail, secretKey);

        const redirectFailure = yield* Effect.flip(
          importer.listSources({
            apiKey: Redacted.make(secretKey),
            platform: "mailchimp",
          })
        );

        assert.strictEqual(redirectFailure.reason, "failed");
        assert.include(redirectFailure.detail, "redirect");

        const connectFailure = yield* Effect.flip(
          importer.listSources({
            apiKey: Redacted.make(secretKey),
            platform: "mailchimp",
          })
        );

        assert.strictEqual(connectFailure.reason, "unreachable");
        assert.notInclude(connectFailure.detail, secretKey);
      }).pipe(Effect.provide(layer));
    }
  );

  it.effect(
    "discovers Kit v4 forms & tags and pulls cursor-paginated subscribers across all statuses",
    () => {
      const kitKey = "kit-00000000";

      const layer = liveContactImporterLayer().pipe(
        Layer.provideMerge(makeFakeHttpLayer({ leakedSecret: kitKey }))
      );

      return Effect.gen(function* testKit() {
        const fake = yield* FakeHttp;
        const importer = yield* LiveContactImporter;

        yield* fake.enqueue(
          {
            body: JSON.stringify({
              forms: [{ id: 101, name: "Signup Form" }],
              pagination: { end_cursor: null, has_next_page: false },
            }),
            status: 200,
          },
          {
            body: JSON.stringify({
              pagination: { end_cursor: null, has_next_page: false },
              tags: [{ id: 202, name: "Founders" }],
            }),
            status: 200,
          },
          {
            body: JSON.stringify({
              pagination: { end_cursor: "cur_2", has_next_page: true },
              subscribers: [
                {
                  email_address: "active@example.com",
                  fields: { company: "Acme" },
                  first_name: "Ada",
                  state: "active",
                  tags: [{ name: "Beta" }],
                },
                {
                  email_address: "cancelled@example.com",
                  fields: {},
                  first_name: "Bea",
                  state: "cancelled",
                },
              ],
            }),
            status: 200,
          },
          {
            body: JSON.stringify({
              pagination: { end_cursor: "cur_2", has_next_page: false },
              subscribers: [
                {
                  email_address: "bounced@example.com",
                  fields: { company: "BounceCo" },
                  first_name: "Cal",
                  state: "bounced",
                },
                {
                  email_address: "spam@example.com",
                  fields: {},
                  first_name: "Dee",
                  state: "complained",
                },
              ],
            }),
            status: 200,
          }
        );

        const lists = yield* importer.listSources({
          apiKey: Redacted.make(kitKey),
          platform: "kit",
        });

        assert.deepStrictEqual(
          lists.map((item) => ({
            id: item.id,
            kind: item.kind,
            name: item.name,
          })),
          [
            { id: "all", kind: "all", name: "All subscribers" },
            { id: "form:101", kind: "form", name: "Signup Form" },
            { id: "tag:202", kind: "tag", name: "Founders" },
          ]
        );

        const pulled = yield* importer.pullContacts({
          apiKey: Redacted.make(kitKey),
          platform: "kit",
          sourceId: "tag:202",
          sourceName: "Founders",
        });

        assert.strictEqual(pulled.filename, "kit-founders.csv");

        const [headers, ...rows] = parseCsvRows(pulled.csvBytes);
        assert.isDefined(headers);

        if (headers === undefined) {
          return;
        }

        assert.deepStrictEqual(headers, [
          "email",
          "first_name",
          "status",
          "company",
          "tags",
        ]);

        const index = buildPlatformDispositionIndex(headers);

        const dispositions = rows.map((row) =>
          resolvePlatformRowDisposition(
            "kit",
            index,
            row,
            null,
            pulled.filename
          )
        );

        assert.deepStrictEqual(dispositions, [
          "subscribed",
          "unsubscribed",
          "hard_bounce",
          "complaint",
        ]);

        assert.deepStrictEqual(parsePlatformTagsCell(rows[0]?.[4] ?? ""), [
          "Beta",
          "Founders",
        ]);

        const requests = yield* fake.requests;
        assert.strictEqual(requests[2]?.headers["x-kit-api-key"], kitKey);
        assert.include(
          requests[2]?.url ?? "",
          "https://api.kit.com/v4/tags/202/subscribers?status=all"
        );
        assert.include(requests[3]?.url ?? "", "after=cur_2");
      }).pipe(Effect.provide(layer));
    }
  );

  it.effect(
    "pins listmonk HTTPS connections to OutboundGuard-checked IP and preserves blocklisted, per-list unsubscribed, and JSON attribs",
    () => {
      const recorded: PinnedHttpsRequestInput[] = [];

      const pinnedHttps = makeScriptedPinnedHttps(
        [
          {
            body: JSON.stringify({
              data: {
                results: [{ id: 5, name: "Customers", subscriber_count: 42 }],
                total: 1,
              },
            }),
            status: 200,
          },
          {
            body: JSON.stringify({
              data: {
                results: [
                  {
                    attribs: { plan: "pro", seats: 10 },
                    email: "ok@example.com",
                    lists: [{ id: 5, subscription_status: "confirmed" }],
                    name: "Ada",
                    status: "enabled",
                  },
                  {
                    attribs: {},
                    email: "blocked@example.com",
                    lists: [{ id: 5, subscription_status: "confirmed" }],
                    name: "Blocked",
                    status: "blocklisted",
                  },
                  {
                    attribs: null,
                    email: "left@example.com",
                    lists: [{ id: 5, subscription_status: "unsubscribed" }],
                    name: "Left",
                    status: "enabled",
                  },
                ],
                total: 3,
              },
            }),
            status: 200,
          },
        ],
        recorded
      );

      const layer = liveContactImporterLayer({ pinnedHttps }).pipe(
        Layer.provideMerge(makeFakeHttpLayer({ ip: "198.51.100.77" }))
      );

      return Effect.gen(function* testListmonk() {
        const fake = yield* FakeHttp;
        const importer = yield* LiveContactImporter;

        const lists = yield* importer.listSources({
          apiToken: Redacted.make("lm-00000000"),
          baseUrl: "https://lists.example.com:8443/subpath/",
          platform: "listmonk",
          username: "api-user",
        });

        assert.deepStrictEqual(
          lists.map((item) => ({
            id: item.id,
            kind: item.kind,
            memberCount: item.memberCount,
            name: item.name,
          })),
          [
            {
              id: "all",
              kind: "all",
              memberCount: null,
              name: "All subscribers",
            },
            { id: "5", kind: "list", memberCount: 42, name: "Customers" },
          ]
        );

        const pulled = yield* importer.pullContacts({
          apiToken: Redacted.make("lm-00000000"),
          baseUrl: "https://lists.example.com:8443/subpath/",
          platform: "listmonk",
          sourceId: "5",
          sourceName: "Customers",
          username: "api-user",
        });

        assert.strictEqual(pulled.filename, "listmonk-customers.csv");
        assert.strictEqual(recorded.length, 2);
        assert.strictEqual(recorded[0]?.checkedIp, "198.51.100.77");
        assert.strictEqual(recorded[0]?.hostname, "lists.example.com");
        assert.strictEqual(recorded[0]?.port, 8443);
        assert.strictEqual(
          recorded[0]?.path,
          "/subpath/api/lists?per_page=100&page=1"
        );
        assert.strictEqual(
          recorded[1]?.path,
          "/subpath/api/subscribers?per_page=500&page=1&list_id=5"
        );
        assert.strictEqual((yield* fake.checkedHosts).length, 2);

        const [headers, ...rows] = parseCsvRows(pulled.csvBytes);
        assert.isDefined(headers);

        if (headers === undefined) {
          return;
        }

        const index = buildPlatformDispositionIndex(headers);

        const dispositions = rows.map((row) =>
          resolvePlatformRowDisposition(
            "listmonk",
            index,
            row,
            null,
            pulled.filename
          )
        );

        assert.deepStrictEqual(dispositions, [
          "subscribed",
          "opted_out",
          "unsubscribed",
        ]);

        const parsedAttribs = parseListmonkAttributesCell(
          rows[0]?.[3] ?? "",
          new Map([
            ["plan", "text"],
            ["seats", "number"],
          ])
        );

        assert.strictEqual(parsedAttribs.ok, true);

        if (parsedAttribs.ok) {
          assert.deepStrictEqual(parsedAttribs.fields.get("plan"), {
            type: "text",
            value: "pro",
          });
          assert.deepStrictEqual(parsedAttribs.fields.get("seats"), {
            type: "number",
            value: 10,
          });
        }
      }).pipe(Effect.provide(layer));
    }
  );

  it.effect(
    "blocks listmonk private, loopback, and cloud metadata targets through OutboundGuard before opening any connection",
    () => {
      const recorded: PinnedHttpsRequestInput[] = [];
      const pinnedHttps = makeScriptedPinnedHttps([], recorded);

      const dnsMap = new Map<string, readonly NetAddress.IpAddress[]>([
        [
          "internal.listmonk.test",
          [Result.getOrThrow(NetAddress.ipv4FromString("10.0.0.15"))],
        ],
        [
          "loopback.listmonk.test",
          [Result.getOrThrow(NetAddress.ipv4FromString("127.0.0.1"))],
        ],
        [
          "metadata.listmonk.test",
          [Result.getOrThrow(NetAddress.ipv4FromString("169.254.169.254"))],
        ],
      ]);

      const dnsLayer = Layer.succeed(
        Dns.Dns,
        Dns.make({
          lookup: (host) => {
            const addresses = dnsMap.get(host.toLowerCase());

            if (addresses === undefined) {
              return Effect.fail(
                new Dns.DnsError({
                  hostname: host,
                  method: "lookup",
                  reason: "NotFound",
                })
              );
            }

            return Effect.succeed(addresses);
          },
          resolve: () => Effect.succeed([]),
        })
      );

      const dummyHttp = Layer.succeed(
        HttpClient.HttpClient,
        HttpClient.make((request) =>
          Effect.succeed(
            HttpClientResponse.fromWeb(request, new Response("{}"))
          )
        )
      );

      const layer = liveContactImporterLayer({ pinnedHttps }).pipe(
        Layer.provide(
          outboundGuardLayer({ blockPrivateNetworks: true }).pipe(
            Layer.provide(dnsLayer)
          )
        ),
        Layer.provide(dummyHttp)
      );

      return Effect.gen(function* testSsrfBlocking() {
        const importer = yield* LiveContactImporter;

        for (const baseUrl of [
          "https://internal.listmonk.test",
          "https://loopback.listmonk.test",
          "https://metadata.listmonk.test",
          "https://192.168.1.50",
          "https://127.0.0.1",
          "https://169.254.169.254",
        ]) {
          const failure = yield* Effect.flip(
            importer.listSources({
              apiToken: Redacted.make("lm-11111111"),
              baseUrl,
              platform: "listmonk",
              username: "api",
            })
          );

          assert.strictEqual(failure.reason, "blocked", baseUrl);
          assert.notInclude(failure.detail, "lm-11111111");
        }

        assert.strictEqual(recorded.length, 0);
      }).pipe(Effect.provide(layer));
    }
  );

  it.effect(
    "fails with InvalidCsvFile when a remote source has zero contacts",
    () => {
      const layer = liveContactImporterLayer().pipe(
        Layer.provideMerge(makeFakeHttpLayer())
      );

      return Effect.gen(function* testEmptyPull() {
        const fake = yield* FakeHttp;
        const importer = yield* LiveContactImporter;

        yield* fake.enqueue({
          body: JSON.stringify({
            pagination: { end_cursor: null, has_next_page: false },
            subscribers: [],
          }),
          status: 200,
        });

        const failure = yield* Effect.flip(
          importer.pullContacts({
            apiKey: Redacted.make("kit-11111111"),
            platform: "kit",
            sourceId: "all",
          })
        );

        assert.strictEqual(failure._tag, "InvalidCsvFile");
      }).pipe(Effect.provide(layer));
    }
  );

  it.effect(
    "fails closed on listmonk unconfirmed, missing, and unknown statuses across single-list and all-subscriber pulls",
    () => {
      const recorded: PinnedHttpsRequestInput[] = [];

      const pinnedHttps = makeScriptedPinnedHttps(
        [
          {
            body: JSON.stringify({
              data: {
                results: [
                  {
                    email: "confirmed@example.com",
                    lists: [{ id: 5, subscription_status: "confirmed" }],
                    name: "Confirmed",
                    status: "enabled",
                  },
                  {
                    email: "unconfirmed@example.com",
                    lists: [{ id: 5, subscription_status: "unconfirmed" }],
                    name: "Pending",
                    status: "enabled",
                  },
                  {
                    email: "unsub@example.com",
                    lists: [{ id: 5, subscription_status: "unsubscribed" }],
                    name: "Left",
                    status: "enabled",
                  },
                  {
                    email: "missing-list@example.com",
                    lists: [{ id: 9, subscription_status: "confirmed" }],
                    name: "Other",
                    status: "enabled",
                  },
                  {
                    email: "unknown-global@example.com",
                    lists: [{ id: 5, subscription_status: "confirmed" }],
                    name: "Mystery",
                    status: "pending",
                  },
                ],
                total: 5,
              },
            }),
            status: 200,
          },
          {
            body: JSON.stringify({
              data: {
                results: [
                  {
                    email: "all-confirmed@example.com",
                    lists: [
                      { id: 1, subscription_status: "unconfirmed" },
                      { id: 2, subscription_status: "confirmed" },
                    ],
                    name: "Has Confirmed",
                    status: "enabled",
                  },
                  {
                    email: "all-unconfirmed@example.com",
                    lists: [
                      { id: 1, subscription_status: "unconfirmed" },
                      { id: 2, subscription_status: "unconfirmed" },
                    ],
                    name: "Only Unconfirmed",
                    status: "enabled",
                  },
                  {
                    email: "all-mixed-unsub@example.com",
                    lists: [
                      { id: 1, subscription_status: "unconfirmed" },
                      { id: 2, subscription_status: "unsubscribed" },
                    ],
                    name: "Unconfirmed And Unsub",
                    status: "enabled",
                  },
                  {
                    email: "all-null-global@example.com",
                    lists: [{ id: 1, subscription_status: "confirmed" }],
                    name: "Null Global",
                    status: null,
                  },
                  {
                    email: "all-empty-lists@example.com",
                    lists: [],
                    name: "Empty Lists",
                    status: "enabled",
                  },
                  {
                    email: "all-null-lists@example.com",
                    lists: null,
                    name: "Null Lists",
                    status: "enabled",
                  },
                  {
                    email: "all-omitted-lists@example.com",
                    name: "Omitted Lists",
                    status: "enabled",
                  },
                ],
                total: 7,
              },
            }),
            status: 200,
          },
        ],
        recorded
      );

      const layer = liveContactImporterLayer({ pinnedHttps }).pipe(
        Layer.provideMerge(makeFakeHttpLayer({ ip: "198.51.100.88" }))
      );

      return Effect.gen(function* testListmonkFailClosed() {
        const importer = yield* LiveContactImporter;

        const singlePull = yield* importer.pullContacts({
          apiToken: Redacted.make("lm-00000000"),
          baseUrl: "https://lists.example.com",
          platform: "listmonk",
          sourceId: "5",
          sourceName: "Weekly",
          username: "api-user",
        });

        const [singleHeaders, ...singleRows] = parseCsvRows(
          singlePull.csvBytes
        );

        assert.isDefined(singleHeaders);

        if (singleHeaders === undefined) {
          return;
        }

        const singleIdx = buildPlatformDispositionIndex(singleHeaders);

        assert.deepStrictEqual(
          singleRows.map((row) =>
            resolvePlatformRowDisposition(
              "listmonk",
              singleIdx,
              row,
              null,
              singlePull.filename
            )
          ),
          [
            "subscribed",
            "non_subscribed",
            "unsubscribed",
            "non_subscribed",
            "non_subscribed",
          ]
        );

        const allPull = yield* importer.pullContacts({
          apiToken: Redacted.make("lm-00000000"),
          baseUrl: "https://lists.example.com",
          platform: "listmonk",
          sourceId: "all",
          sourceName: "All subscribers",
          username: "api-user",
        });

        const [allHeaders, ...allRows] = parseCsvRows(allPull.csvBytes);
        assert.isDefined(allHeaders);

        if (allHeaders === undefined) {
          return;
        }

        const allIdx = buildPlatformDispositionIndex(allHeaders);

        assert.deepStrictEqual(
          allRows.map((row) =>
            resolvePlatformRowDisposition(
              "listmonk",
              allIdx,
              row,
              null,
              allPull.filename
            )
          ),
          [
            "subscribed",
            "non_subscribed",
            "unsubscribed",
            "non_subscribed",
            "non_subscribed",
            "non_subscribed",
            "non_subscribed",
          ]
        );
      }).pipe(Effect.provide(layer));
    }
  );

  it.effect(
    "fails closed on unknown, null, missing, and unconfirmed Kit v4 subscriber states",
    () => {
      const layer = liveContactImporterLayer().pipe(
        Layer.provideMerge(makeFakeHttpLayer())
      );

      return Effect.gen(function* testKitFailClosed() {
        const fake = yield* FakeHttp;
        const importer = yield* LiveContactImporter;

        yield* fake.enqueue({
          body: JSON.stringify({
            pagination: { end_cursor: null, has_next_page: false },
            subscribers: [
              { email_address: "active@example.com", state: "active" },
              { email_address: "sub@example.com", state: "subscribed" },
              { email_address: "cancel@example.com", state: "canceled" },
              { email_address: "hb@example.com", state: "hard-bounce" },
              { email_address: "spam@example.com", state: "spam" },
              { email_address: "unconf@example.com", state: "unconfirmed" },
              { email_address: "nullstate@example.com", state: null },
              { email_address: "missingstate@example.com" },
              { email_address: "unknown@example.com", state: "cold_lead" },
            ],
          }),
          status: 200,
        });

        const pulled = yield* importer.pullContacts({
          apiKey: Redacted.make("kit-22222222"),
          platform: "kit",
          sourceId: "all",
        });

        const [headers, ...rows] = parseCsvRows(pulled.csvBytes);
        assert.isDefined(headers);

        if (headers === undefined) {
          return;
        }

        const index = buildPlatformDispositionIndex(headers);

        assert.deepStrictEqual(
          rows.map((row) =>
            resolvePlatformRowDisposition(
              "kit",
              index,
              row,
              null,
              pulled.filename
            )
          ),
          [
            "subscribed",
            "subscribed",
            "unsubscribed",
            "hard_bounce",
            "complaint",
            "non_subscribed",
            "non_subscribed",
            "non_subscribed",
            "non_subscribed",
          ]
        );
      }).pipe(Effect.provide(layer));
    }
  );

  it.effect(
    "fails loudly with InvalidCsvFile when pagination reaches MAX_LIVE_IMPORT_PAGES with remaining records",
    () => {
      const layer = liveContactImporterLayer().pipe(
        Layer.provideMerge(makeFakeHttpLayer())
      );

      return Effect.gen(function* testPaginationCap() {
        const fake = yield* FakeHttp;
        const importer = yield* LiveContactImporter;

        const pages = Array.from(
          { length: MAX_LIVE_IMPORT_PAGES },
          (_, idx) => ({
            body: JSON.stringify({
              pagination: {
                end_cursor: `cur_${idx + 1}`,
                has_next_page: true,
              },
              subscribers: [
                {
                  email_address: `user${idx}@example.com`,
                  state: "active",
                },
              ],
            }),
            status: 200,
          })
        );

        yield* fake.enqueue(...pages);

        const failure = yield* Effect.flip(
          importer.pullContacts({
            apiKey: Redacted.make("kit-33333333"),
            platform: "kit",
            sourceId: "all",
          })
        );

        assert.strictEqual(failure._tag, "InvalidCsvFile");
        assert.include(failure.detail, "CSV export");
      }).pipe(Effect.provide(layer));
    }
  );

  it.effect(
    "handles prototype-named remote custom fields (toString, constructor, valueOf) and skips Mailchimp TAG merge fields without crashing",
    () => {
      const layer = liveContactImporterLayer().pipe(
        Layer.provideMerge(makeFakeHttpLayer())
      );

      return Effect.gen(function* testPrototypeKeys() {
        const fake = yield* FakeHttp;
        const importer = yield* LiveContactImporter;

        const overlongListName = `  ${"Long List ".repeat(25)}\0Trailing  `;

        yield* fake.enqueue(
          {
            body: JSON.stringify({
              lists: [{ id: "aud_proto", name: overlongListName }],
              total_items: 1,
            }),
            status: 200,
          },
          {
            body: JSON.stringify({
              members: [
                {
                  email_address: "first@example.com",
                  merge_fields: {
                    FNAME: "Ada",
                    TAG: "should-skip",
                    constructor: "ignored",
                    toString: "custom-to-string",
                    valueOf: "custom-value-of",
                  },
                  status: "subscribed",
                  tags: [{ name: "VIP" }],
                },
                {
                  email_address: "second@example.com",
                  merge_fields: {
                    FNAME: "Bea",
                  },
                  status: "subscribed",
                  tags: [],
                },
              ],
              total_items: 2,
            }),
            status: 200,
          }
        );

        const lists = yield* importer.listSources({
          apiKey: Redacted.make("mc-11111111-us14"),
          platform: "mailchimp",
        });

        assert.strictEqual(lists.length, 1);
        assert.isAtMost(lists[0]?.name.length ?? 999, 200);
        assert.strictEqual(lists[0]?.name.includes("\0"), false);

        const pulled = yield* importer.pullContacts({
          apiKey: Redacted.make("mc-11111111-us14"),
          platform: "mailchimp",
          sourceId: "aud_proto",
          sourceName: lists[0]?.name ?? "aud_proto",
        });

        const [headers, firstRow, secondRow] = parseCsvRows(pulled.csvBytes);

        assert.deepStrictEqual(headers, [
          "Email Address",
          "status",
          "FNAME",
          "toString",
          "valueOf",
          "TAGS",
        ]);
        assert.deepStrictEqual(firstRow, [
          "first@example.com",
          "subscribed",
          "Ada",
          "custom-to-string",
          "custom-value-of",
          '"VIP"',
        ]);
        assert.deepStrictEqual(secondRow, [
          "second@example.com",
          "subscribed",
          "Bea",
          "",
          "",
          "",
        ]);
      }).pipe(Effect.provide(layer));
    }
  );

  it.effect(
    "fails Kit pull with InvalidCsvFile when has_next_page is true and end_cursor repeats",
    () => {
      const layer = liveContactImporterLayer().pipe(
        Layer.provideMerge(makeFakeHttpLayer())
      );

      return Effect.gen(function* repeatedKitCursorFails() {
        const fake = yield* FakeHttp;
        const importer = yield* LiveContactImporter;

        yield* fake.enqueue(
          {
            body: JSON.stringify({
              pagination: { end_cursor: "cur_1", has_next_page: true },
              subscribers: [
                {
                  email_address: "one@example.com",
                  fields: {},
                  first_name: "One",
                  state: "active",
                },
              ],
            }),
            status: 200,
          },
          {
            body: JSON.stringify({
              pagination: { end_cursor: "cur_1", has_next_page: true },
              subscribers: [
                {
                  email_address: "two@example.com",
                  fields: {},
                  first_name: "Two",
                  state: "active",
                },
              ],
            }),
            status: 200,
          }
        );

        const failure = yield* importer
          .pullContacts({
            apiKey: Redacted.make("kit-00000000"),
            platform: "kit",
            sourceId: "all",
            sourceName: "All subscribers",
          })
          .pipe(Effect.flip);

        assert.strictEqual(failure._tag, "InvalidCsvFile");
        assert.include(failure.detail, "same pagination cursor twice");

        yield* fake.enqueue({
          body: JSON.stringify({
            pagination: { end_cursor: null, has_next_page: true },
            subscribers: [
              {
                email_address: "three@example.com",
                fields: {},
                first_name: "Three",
                state: "active",
              },
            ],
          }),
          status: 200,
        });

        const missingFailure = yield* importer
          .pullContacts({
            apiKey: Redacted.make("kit-00000000"),
            platform: "kit",
            sourceId: "all",
            sourceName: "All subscribers",
          })
          .pipe(Effect.flip);

        assert.strictEqual(missingFailure._tag, "InvalidCsvFile");
        assert.include(
          missingFailure.detail,
          "without providing a pagination cursor"
        );
      }).pipe(Effect.provide(layer));
    }
  );
});
