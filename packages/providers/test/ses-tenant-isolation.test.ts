import { assert, describe, it } from "@effect/vitest";
import { OutboundGuard, SesProvider } from "@repo/core";
import type { OutgoingEmail, SesSettings } from "@repo/core";
import { DateTime, Effect, Layer, Option, Redacted, Ref, Schema } from "effect";
import { HttpClient, HttpClientResponse } from "effect/http";
import type { HttpClientRequest } from "effect/http";
import { NetAddress } from "effect/net";

import { sesProviderLayer } from "../src/ses.ts";

const AllowAllGuardLive = Layer.succeed(OutboundGuard, {
  check: (_host, port) =>
    Effect.succeed(
      NetAddress.inetAddressFromIpStringUnsafe("54.239.28.85", port)
    ),
});

interface RecordedRequest {
  readonly authorization: string | undefined;
  readonly body: string;
  readonly method: string;
  readonly url: string;
}

const SendPayloadSchema = Schema.fromJsonString(
  Schema.Struct({
    Content: Schema.optionalKey(
      Schema.Struct({
        Raw: Schema.optionalKey(
          Schema.Struct({
            Data: Schema.String,
          })
        ),
      })
    ),
    TenantName: Schema.optionalKey(Schema.String),
  })
);

const GetTenantRequestSchema = Schema.fromJsonString(
  Schema.Struct({
    TenantName: Schema.optionalKey(Schema.String),
  })
);

const decodeSendPayload = Schema.decodeUnknownSync(SendPayloadSchema);

const decodeGetTenantRequest = Schema.decodeUnknownSync(GetTenantRequestSchema);

const makeSettings = (tenantName: string | null) =>
  ({
    account: {
      authMode: "access-key",
      configurationSetName: "mailquilt-events",
      region: "us-east-1",
      roleArn: null,
      tenantName,
    },
    credentials: {
      accessKeyId: Redacted.make("AKIAIOSFODNN7EXAMPLE"),
      secretAccessKey: Redacted.make(
        "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY"
      ),
    },
  }) satisfies SesSettings;

const SIMPLE_EMAIL: OutgoingEmail = {
  from: { email: "news@acme.example", name: "Acme" },
  html: "<p>Hello</p>",
  subject: "Welcome",
  text: "Hello",
  to: "ada@example.com",
};

const RAW_EMAIL: OutgoingEmail = {
  ...SIMPLE_EMAIL,
  attachments: [
    {
      contentBase64: Buffer.from("invoice-body").toString("base64"),
      contentType: "text/plain",
      disposition: "attachment",
      filename: "invoice.txt",
    },
  ],
  headers: {
    "X-Custom-Header": "custom-val",
  },
};

const bodyTextOf = (request: HttpClientRequest.HttpClientRequest) => {
  if (request.body._tag === "Uint8Array") {
    return new TextDecoder().decode(request.body.body);
  }

  return "";
};

const makeHarness = (
  handler: (
    request: HttpClientRequest.HttpClientRequest,
    body: string
  ) => Response
) =>
  Effect.gen(function* buildHarness() {
    const requests = yield* Ref.make<readonly RecordedRequest[]>([]);

    const http = HttpClient.make((request) =>
      Effect.gen(function* handleRequest() {
        const body = bodyTextOf(request);

        yield* Ref.update(requests, (existing) => [
          ...existing,
          {
            authorization: request.headers.authorization,
            body,
            method: request.method,
            url: request.url,
          },
        ]);

        return HttpClientResponse.fromWeb(request, handler(request, body));
      })
    );

    const layer = sesProviderLayer.pipe(
      Layer.provide(Layer.succeed(HttpClient.HttpClient, http)),
      Layer.provide(AllowAllGuardLive)
    );

    return { layer, requests };
  });

describe("SES Provider tenant isolation", () => {
  it.effect(
    "attaches TenantName on Simple and Raw SendEmail calls without duplicating X-SES-TENANT in Raw MIME",
    () =>
      Effect.gen(function* sendsWithTenantName() {
        const { layer, requests } = yield* makeHarness(() =>
          Response.json({ MessageId: "ses-tenant-msg-1" }, { status: 200 })
        );

        const settings = makeSettings("client-acme_01");

        yield* Effect.gen(function* sendBothModes() {
          const ses = yield* SesProvider;

          yield* ses.send(settings, SIMPLE_EMAIL);
          yield* ses.send(settings, RAW_EMAIL);
          yield* ses.send(makeSettings(null), SIMPLE_EMAIL);
        }).pipe(Effect.provide(layer));

        const recorded = yield* Ref.get(requests);

        assert.lengthOf(recorded, 3);

        const simplePayload = decodeSendPayload(recorded[0]?.body ?? "{}");
        const rawPayload = decodeSendPayload(recorded[1]?.body ?? "{}");
        const noTenantPayload = decodeSendPayload(recorded[2]?.body ?? "{}");

        assert.strictEqual(simplePayload.TenantName, "client-acme_01");
        assert.strictEqual(rawPayload.TenantName, "client-acme_01");
        assert.isUndefined(noTenantPayload.TenantName);

        const rawData = rawPayload.Content?.Raw?.Data ?? "";
        const decodedMime = Buffer.from(rawData, "base64").toString("utf-8");

        assert.notMatch(decodedMime, /^X-SES-TENANT:/imu);
        assert.match(decodedMime, /^X-Custom-Header: custom-val\r?$/imu);
      })
  );

  it.effect(
    "puts, deletes, and lists per-tenant SES suppressed destinations with TenantName scoping and RFC 3986 path encoding",
    () =>
      Effect.gen(function* managesPerTenantSuppressions() {
        const { layer, requests } = yield* makeHarness((request) => {
          if (
            request.method === "GET" &&
            request.url.includes("/v2/email/suppression/addresses")
          ) {
            return Response.json(
              {
                NextToken: "page-2",
                SuppressedDestinationSummaries: [
                  {
                    EmailAddress: "bounced@example.com",
                    LastUpdateTime: 1_767_000_000,
                    Reason: "BOUNCE",
                  },
                  {
                    EmailAddress: "complained@example.com",
                    LastUpdateTime: "2026-12-30T10:00:00.000Z",
                    Reason: "COMPLAINT",
                  },
                ],
              },
              { status: 200 }
            );
          }

          if (
            request.method === "DELETE" &&
            request.url.includes("missing%40example.com")
          ) {
            return Response.json(
              { message: "Email address not found" },
              {
                headers: { "x-amzn-errortype": "NotFoundException" },
                status: 404,
              }
            );
          }

          return new Response(null, { status: 200 });
        });

        const tenantSettings = makeSettings("tenant-alpha");
        const plainSettings = makeSettings(null);

        const page = yield* Effect.gen(function* runSuppressionCalls() {
          const ses = yield* SesProvider;

          if (
            ses.putSuppressedDestination === undefined ||
            ses.deleteSuppressedDestination === undefined ||
            ses.listSuppressedDestinations === undefined
          ) {
            return assert.fail("Expected SES suppression methods");
          }

          yield* ses.putSuppressedDestination(tenantSettings, {
            emailAddress: "bounced@example.com",
            reason: "BOUNCE",
          });

          yield* ses.putSuppressedDestination(plainSettings, {
            emailAddress: "plain@example.com",
            reason: "COMPLAINT",
          });

          yield* ses.deleteSuppressedDestination(
            tenantSettings,
            "bounced@example.com"
          );

          yield* ses.deleteSuppressedDestination(
            tenantSettings,
            "o'brien@example.com"
          );

          yield* ses.deleteSuppressedDestination(
            tenantSettings,
            "missing@example.com"
          );

          return yield* ses.listSuppressedDestinations(tenantSettings, {
            nextToken: "tok-1",
            pageSize: 50,
          });
        }).pipe(Effect.provide(layer));

        const recorded = yield* Ref.get(requests);

        assert.lengthOf(recorded, 6);

        assert.strictEqual(recorded[0]?.method, "PUT");
        assert.deepStrictEqual(JSON.parse(recorded[0]?.body ?? "{}"), {
          EmailAddress: "bounced@example.com",
          Reason: "BOUNCE",
          TenantName: "tenant-alpha",
        });

        assert.strictEqual(recorded[1]?.method, "PUT");
        assert.deepStrictEqual(JSON.parse(recorded[1]?.body ?? "{}"), {
          EmailAddress: "plain@example.com",
          Reason: "COMPLAINT",
        });

        assert.strictEqual(recorded[2]?.method, "DELETE");
        assert.strictEqual(
          recorded[2]?.url,
          "https://email.us-east-1.amazonaws.com/v2/email/suppression/addresses/bounced%40example.com?TenantName=tenant-alpha"
        );

        assert.strictEqual(recorded[3]?.method, "DELETE");
        assert.strictEqual(
          recorded[3]?.url,
          "https://email.us-east-1.amazonaws.com/v2/email/suppression/addresses/o%27brien%40example.com?TenantName=tenant-alpha"
        );
        assert.match(
          recorded[3]?.authorization ?? "",
          /^AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE\/\d{8}\/us-east-1\/ses\/aws4_request, SignedHeaders=host;x-amz-date, Signature=[0-9a-f]{64}$/u
        );

        assert.strictEqual(recorded[5]?.method, "GET");
        assert.strictEqual(
          recorded[5]?.url,
          "https://email.us-east-1.amazonaws.com/v2/email/suppression/addresses?TenantName=tenant-alpha&NextToken=tok-1&PageSize=50"
        );

        assert.strictEqual(page.nextToken, "page-2");
        assert.lengthOf(page.destinations, 2);
        assert.strictEqual(
          page.destinations[0]?.emailAddress,
          "bounced@example.com"
        );
        assert.strictEqual(page.destinations[0]?.reason, "BOUNCE");
        assert.strictEqual(
          page.destinations[1]?.emailAddress,
          "complained@example.com"
        );
        assert.strictEqual(page.destinations[1]?.reason, "COMPLAINT");
        assert.isNotNull(page.destinations[1]?.lastUpdateTime);
      })
  );

  it.effect(
    "reads tenant SendingStatusAggregate via GetTenant and GetReputationEntity and degrades gracefully on AccessDenied or NotFound",
    () =>
      Effect.gen(function* inspectsTenantHealth() {
        const tenantArn =
          "arn:aws:ses:us-east-1:123456789012:tenant/tenant-alpha/tn-123";

        const { layer, requests } = yield* makeHarness((request, body) => {
          if (request.url.endsWith("/v2/email/tenants/get")) {
            const parsed = decodeGetTenantRequest(body);

            if (parsed.TenantName === "tenant-alpha") {
              return Response.json(
                {
                  Tenant: {
                    SendingStatus: "DISABLED",
                    TenantArn: tenantArn,
                    TenantName: "tenant-alpha",
                  },
                },
                { status: 200 }
              );
            }

            if (parsed.TenantName === "tenant-denied") {
              return Response.json(
                { message: "Access denied" },
                {
                  headers: { "x-amzn-errortype": "AccessDeniedException" },
                  status: 403,
                }
              );
            }

            return Response.json(
              { message: "Not found" },
              {
                headers: { "x-amzn-errortype": "NotFoundException" },
                status: 404,
              }
            );
          }

          if (
            request.url.includes(
              `/v2/email/reputation/entities/RESOURCE/${encodeURIComponent(tenantArn)}`
            )
          ) {
            return Response.json(
              {
                ReputationEntity: {
                  AwsSesManagedStatus: {
                    Cause: "Bounce rate exceeded threshold",
                    LastUpdatedTimestamp: 1_767_100_000,
                    Status: "DISABLED",
                  },
                  CustomerManagedStatus: {
                    Status: "ENABLED",
                  },
                  SendingStatusAggregate: "DISABLED",
                },
              },
              { status: 200 }
            );
          }

          return new Response(null, { status: 404 });
        });

        const results = yield* Effect.gen(function* queryTenants() {
          const ses = yield* SesProvider;

          if (ses.tenantHealth === undefined) {
            return assert.fail("Expected ses.tenantHealth");
          }

          const disabled = yield* ses.tenantHealth(
            makeSettings("tenant-alpha")
          );

          const denied = yield* ses.tenantHealth(makeSettings("tenant-denied"));

          const missing = yield* ses.tenantHealth(
            makeSettings("tenant-missing")
          );

          const unconfigured = yield* ses.tenantHealth(makeSettings(null));

          return { denied, disabled, missing, unconfigured };
        }).pipe(Effect.provide(layer));

        assert.isTrue(Option.isSome(results.disabled));

        if (Option.isSome(results.disabled)) {
          assert.strictEqual(results.disabled.value.status, "DISABLED");
          assert.strictEqual(results.disabled.value.origin, "AWS_SES");
          assert.strictEqual(
            results.disabled.value.cause,
            "Bounce rate exceeded threshold"
          );
          assert.strictEqual(results.disabled.value.tenantName, "tenant-alpha");
          assert.deepStrictEqual(
            results.disabled.value.updatedAt,
            DateTime.makeUnsafe(1_767_100_000 * 1000)
          );
        }

        assert.isTrue(Option.isNone(results.denied));
        assert.isTrue(Option.isNone(results.missing));
        assert.isTrue(Option.isNone(results.unconfigured));

        const recorded = yield* Ref.get(requests);

        assert.lengthOf(recorded, 4);
      })
  );
});
