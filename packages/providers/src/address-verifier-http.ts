import { OutboundGuard } from "@repo/core";
import {
  AddressVerificationUnavailable,
  InvalidIntegrationApiKey,
} from "@repo/domain";
import { Duration, Effect, Stream } from "effect";
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";

import { boundedBodyText } from "./provider-http.ts";

const HTTPS_PORT = 443;

const HEADER_SAFE_KEY = /^[\u0020-\u007E]+$/u;

const NON_NEGATIVE_INTEGER = /^\d+$/u;

/** Strict per-request timeout shared by third-party address verification adapters. */
export const ADDRESS_VERIFICATION_TIMEOUT = Duration.seconds(10);

/** Checks whether an API key contains only HTTP-header-safe printable ASCII characters. */
export const isHeaderSafeApiKey = (value: string) =>
  HEADER_SAFE_KEY.test(value);

/** Checks whether a credits field parses as a non-negative integer. */
export const isNonNegativeCreditCount = (
  value: string | number | null | undefined
) => {
  if (value === undefined || value === null) {
    return false;
  }

  return NON_NEGATIVE_INTEGER.test(String(value).trim());
};

/**
 * Builds an outbound-guarded HTTPS GET requester for a fixed address
 * verification vendor host. Enforces `OutboundGuard` (ADR 0010), refuses
 * redirects (`redirect: "manual"`), caps response bodies at 64 KiB, enforces a
 * strict timeout, and never includes raw `HttpClientError` messages or URLs in
 * returned errors so API keys can never leak.
 */
export const makeAddressVerifierRequester = (config: {
  readonly host: string;
  readonly timeout?: Duration.Duration;
  readonly vendorLabel: string;
}) =>
  Effect.gen(function* buildRequester() {
    const http = yield* HttpClient.HttpClient;
    const guard = yield* OutboundGuard;
    const timeout = config.timeout ?? ADDRESS_VERIFICATION_TIMEOUT;

    // WARNING: never include raw `HttpClientError` messages in returned errors, as they can contain the request URL with query-parameter API keys.
    return (input: {
      readonly headers?: Readonly<Record<string, string>>;
      readonly url: string;
    }) =>
      Effect.gen(function* callVendor() {
        yield* guard.check(config.host, HTTPS_PORT).pipe(
          Effect.catchTags({
            HostLookupFailed: () =>
              Effect.fail(
                new AddressVerificationUnavailable({
                  detail: `Couldn't look up ${config.vendorLabel} host.`,
                })
              ),
            HostNotFound: () =>
              Effect.fail(
                new AddressVerificationUnavailable({
                  detail: `${config.vendorLabel} host has no address.`,
                })
              ),
            OutboundBlocked: () =>
              Effect.fail(
                new AddressVerificationUnavailable({
                  detail: `${config.vendorLabel} host was refused by the outbound guard.`,
                })
              ),
          })
        );

        let request = HttpClientRequest.get(input.url).pipe(
          HttpClientRequest.setHeader("accept", "application/json")
        );

        if (input.headers !== undefined) {
          for (const [name, value] of Object.entries(input.headers)) {
            request = HttpClientRequest.setHeader(request, name, value);
          }
        }

        const response = yield* http.execute(request).pipe(
          Effect.provideService(FetchHttpClient.RequestInit, {
            redirect: "manual",
          }),
          Effect.mapError(
            () =>
              new AddressVerificationUnavailable({
                detail: `${config.vendorLabel} could not be reached.`,
              })
          )
        );

        if (response.status === 401 || response.status === 403) {
          yield* response.stream.pipe(
            Stream.take(1),
            Stream.runDrain,
            Effect.ignore
          );

          return yield* new InvalidIntegrationApiKey({
            detail: `${config.vendorLabel} rejected that API key.`,
          });
        }

        if (response.status === 402) {
          yield* response.stream.pipe(
            Stream.take(1),
            Stream.runDrain,
            Effect.ignore
          );

          return yield* new AddressVerificationUnavailable({
            detail: `${config.vendorLabel} has no verification credits remaining.`,
          });
        }

        if (response.status < 200 || response.status >= 300) {
          yield* response.stream.pipe(
            Stream.take(1),
            Stream.runDrain,
            Effect.ignore
          );

          return yield* new AddressVerificationUnavailable({
            detail: `${config.vendorLabel} answered with HTTP ${response.status}.`,
          });
        }

        return yield* boundedBodyText(response, config.vendorLabel).pipe(
          Effect.mapError(
            (failure) =>
              new AddressVerificationUnavailable({ detail: failure.detail })
          )
        );
      }).pipe(
        Effect.timeout(timeout),
        Effect.catchTag("TimeoutError", () =>
          Effect.fail(
            new AddressVerificationUnavailable({
              detail: `${config.vendorLabel} didn't answer within ${Duration.format(timeout)}.`,
            })
          )
        )
      );
  });
