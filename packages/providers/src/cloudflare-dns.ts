import { CloudflareDns } from "@repo/core";
import type {
  CloudflareDnsZone,
  ExistingCloudflareDnsRecord,
} from "@repo/core";
import { SendFailed } from "@repo/domain";
import { Duration, Effect, Layer, Option, Redacted, Schema } from "effect";
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";
import type { HttpClientResponse } from "effect/http";

import { formatFailureDetail } from "./failure-detail.ts";
import {
  boundedBodyText,
  drainResponse,
  makeCachedHostCheck,
} from "./provider-http.ts";
import { unanswered } from "./unanswered.ts";

const REQUEST_TIMEOUT = Duration.seconds(30);

const PROVIDER = "Cloudflare DNS";

const CLOUDFLARE_HOST = "api.cloudflare.com";

const HTTPS_PORT = 443;

const BASE_URL = `https://${CLOUDFLARE_HOST}/client/v4`;

const HEADER_SAFE_TOKEN = /^[\u0020-\u007E]+$/u;

const INVALID_TOKEN = new SendFailed({
  detail: "Cloudflare API token contains invalid characters.",
  reason: "auth",
});

const TIMED_OUT = new SendFailed({
  detail: `${PROVIDER} didn't answer within ${Duration.format(REQUEST_TIMEOUT)}.`,
  reason: "failed",
});

const Refusal = Schema.Struct({
  errors: Schema.Array(
    Schema.Struct({ code: Schema.Number, message: Schema.String })
  ),
});

const ZonesResponse = Schema.Struct({
  result: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      name: Schema.String,
    })
  ),
});

const DnsRecordsResponse = Schema.Struct({
  result: Schema.Array(
    Schema.Struct({
      content: Schema.String,
      id: Schema.String,
      name: Schema.String,
      priority: Schema.optionalKey(Schema.NullOr(Schema.Number)),
      type: Schema.String,
    })
  ),
});

const decodeRefusal = Schema.decodeUnknownOption(
  Schema.fromJsonString(Refusal)
);

const decodeZones = Schema.decodeUnknownOption(
  Schema.fromJsonString(ZonesResponse)
);

const decodeDnsRecords = Schema.decodeUnknownOption(
  Schema.fromJsonString(DnsRecordsResponse)
);

const refusal = (response: HttpClientResponse.HttpClientResponse) =>
  Effect.gen(function* readRefusal() {
    const text = yield* boundedBodyText(response, PROVIDER).pipe(
      Effect.orElseSucceed(() => "")
    );

    const errors = Option.match(decodeRefusal(text), {
      onNone: () => [],
      onSome: (body) => body.errors,
    });

    const fallback = `${PROVIDER} answered ${response.status}.`;

    const rawDetail =
      errors.length === 0
        ? fallback
        : errors
            .map(({ code, message }) => {
              const trimmed = message.trim();

              return trimmed === "" ? String(code) : `${code}: ${trimmed}`;
            })
            .join("; ");

    const detail = formatFailureDetail(rawDetail, fallback);

    const reason =
      response.status === 401 || response.status === 403
        ? ("auth" as const)
        : ("failed" as const);

    return new SendFailed({ detail, reason });
  });

const zoneCandidatesOf = (domain: string) => {
  const labels = domain.toLowerCase().split(".");

  return Array.from({ length: Math.max(labels.length - 1, 1) }, (_, index) =>
    labels.slice(index).join(".")
  );
};

const toSendFailedOnly = (
  error: SendFailed | { readonly failed: SendFailed }
) => ("failed" in error ? error.failed : error);

interface CloudflareCreateRecordBody {
  readonly content: string;
  readonly name: string;
  priority?: number;
  readonly proxied: false;
  readonly ttl: 1;
  readonly type: string;
}

/**
 * Ephemeral Cloudflare DNS adapter calling `api.cloudflare.com/client/v4/zones`
 * with a per-request `Redacted` API token (ADR 0023). Always writes records
 * with `proxied: false` and `ttl: 1` (automatic).
 */
export const cloudflareDnsLayer = Layer.effect(
  CloudflareDns,
  Effect.gen(function* cloudflareDns() {
    const http = yield* HttpClient.HttpClient;
    const checkCachedHost = yield* makeCachedHostCheck(PROVIDER);

    const execute = <A>(
      token: Redacted.Redacted<string>,
      request: HttpClientRequest.HttpClientRequest,
      readResponse: (
        response: HttpClientResponse.HttpClientResponse
      ) => Effect.Effect<A, SendFailed>
    ) =>
      Effect.gen(function* executeRequest() {
        const apiToken = Redacted.value(token);

        if (!HEADER_SAFE_TOKEN.test(apiToken)) {
          return yield* INVALID_TOKEN;
        }

        yield* checkCachedHost(CLOUDFLARE_HOST, HTTPS_PORT).pipe(
          Effect.catchTag("SendDeferred", (deferred) =>
            Effect.fail(deferred.failed)
          )
        );

        const response = yield* http
          .execute(HttpClientRequest.bearerToken(request, apiToken))
          .pipe(
            Effect.provideService(FetchHttpClient.RequestInit, {
              redirect: "manual",
            }),
            Effect.catchTag("HttpClientError", (error) =>
              Effect.fail(toSendFailedOnly(unanswered(PROVIDER, error)))
            )
          );

        if (response.status < 200 || response.status > 299) {
          return yield* refusal(response).pipe(Effect.flatMap(Effect.fail));
        }

        return yield* readResponse(response);
      }).pipe(
        Effect.timeout(REQUEST_TIMEOUT),
        Effect.catchTag("TimeoutError", () => Effect.fail(TIMED_OUT))
      );

    return {
      createRecord: (apiToken, zoneId, record) =>
        Effect.gen(function* createDnsRecord() {
          const payload: CloudflareCreateRecordBody = {
            content: record.content,
            name: record.name,
            proxied: false,
            ttl: 1,
            type: record.type,
          };

          if (record.type === "MX") {
            payload.priority = record.priority ?? 10;
          }

          yield* execute(
            apiToken,
            HttpClientRequest.post(
              `${BASE_URL}/zones/${encodeURIComponent(zoneId)}/dns_records`
            ).pipe(
              HttpClientRequest.bodyText(
                JSON.stringify(payload),
                "application/json"
              )
            ),
            drainResponse
          );
        }),

      findZone: (apiToken, domain) =>
        Effect.gen(function* findMatchingZone() {
          for (const candidate of zoneCandidatesOf(domain)) {
            const parsed = yield* execute(
              apiToken,
              HttpClientRequest.get(
                `${BASE_URL}/zones?name=${encodeURIComponent(candidate)}&status=active`
              ),
              (response) =>
                boundedBodyText(response, PROVIDER).pipe(
                  Effect.map(decodeZones)
                )
            );

            if (Option.isNone(parsed)) {
              return yield* new SendFailed({
                detail: "Cloudflare DNS returned an unexpected zone list.",
                reason: "failed",
              });
            }

            const [first] = parsed.value.result;

            if (first !== undefined) {
              return {
                id: first.id,
                name: first.name,
              } satisfies CloudflareDnsZone;
            }
          }

          return yield* new SendFailed({
            detail: `No active Cloudflare DNS zone was found for ${domain}. Check that the token has Zone:Read access to this domain.`,
            reason: "rejected",
          });
        }),

      listRecords: (apiToken, zoneId, name) =>
        Effect.gen(function* listDnsRecords() {
          const parsed = yield* execute(
            apiToken,
            HttpClientRequest.get(
              `${BASE_URL}/zones/${encodeURIComponent(zoneId)}/dns_records?name=${encodeURIComponent(name)}&per_page=100`
            ),
            (response) =>
              boundedBodyText(response, PROVIDER).pipe(
                Effect.map(decodeDnsRecords)
              )
          );

          if (Option.isNone(parsed)) {
            return yield* new SendFailed({
              detail: "Cloudflare DNS returned an unexpected record list.",
              reason: "failed",
            });
          }

          return parsed.value.result.map(
            (record) =>
              ({
                content: record.content,
                id: record.id,
                name: record.name,
                priority: record.priority ?? undefined,
                type: record.type,
              }) satisfies ExistingCloudflareDnsRecord
          );
        }),
    };
  })
);
