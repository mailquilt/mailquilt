import { assert, describe, it } from "@effect/vitest";
import { Option } from "effect";
import { Headers, HttpServerRequest } from "effect/http";

import {
  clientIpFromHeaderOrPeer,
  consentProofFromRequest,
} from "./client-ip.ts";

const makeRequest = (options?: {
  readonly headers?: Record<string, string>;
  readonly remoteAddress?: string | undefined;
}) => {
  const base = HttpServerRequest.fromWeb(
    new Request("https://app.example/confirm?token=abc")
  );

  const withHeaders =
    options?.headers === undefined
      ? base
      : base.modify({
          headers: Headers.fromInput(options.headers),
        });

  if (options?.remoteAddress === undefined) {
    return withHeaders;
  }

  Object.defineProperty(withHeaders, "remoteAddress", {
    configurable: true,
    value: Option.some(options.remoteAddress),
  });

  return withHeaders;
};

describe("client-ip", () => {
  it("reads the configured trusted header when present", () => {
    const request = makeRequest({
      headers: { "cf-connecting-ip": "203.0.113.42" },
      remoteAddress: "198.51.100.7",
    });

    assert.deepStrictEqual(
      clientIpFromHeaderOrPeer(request, Option.some("cf-connecting-ip")),
      Option.some("203.0.113.42")
    );
  });

  it("returns Option.none() when the configured trusted header is absent instead of falling back to peer", () => {
    const request = makeRequest({
      headers: { "x-forwarded-for": "203.0.113.99" },
      remoteAddress: "198.51.100.7",
    });

    assert.deepStrictEqual(
      clientIpFromHeaderOrPeer(request, Option.some("cf-connecting-ip")),
      Option.none()
    );
  });

  it("falls back to request.remoteAddress when no trusted header is configured", () => {
    const withPeer = makeRequest({
      headers: { "cf-connecting-ip": "203.0.113.42" },
      remoteAddress: "198.51.100.7",
    });

    const withoutPeer = makeRequest({
      headers: { "cf-connecting-ip": "203.0.113.42" },
    });

    assert.deepStrictEqual(
      clientIpFromHeaderOrPeer(withPeer, Option.none()),
      Option.some("198.51.100.7")
    );
    assert.deepStrictEqual(
      clientIpFromHeaderOrPeer(withoutPeer, Option.none()),
      Option.none()
    );
  });

  it("builds normalized IP and scrubbed User-Agent consent proof", () => {
    const request = makeRequest({
      headers: {
        "cf-connecting-ip": "  203.0.113.10  ",
        "user-agent": "Mozilla/5.0\r\nX-Injected: bad",
      },
      remoteAddress: "198.51.100.7",
    });

    const fromHeader = consentProofFromRequest(
      request,
      Option.some("cf-connecting-ip")
    );

    assert.strictEqual(fromHeader.ipAddress, "203.0.113.10");
    assert.isNotNull(fromHeader.userAgent);
    assert.isFalse((fromHeader.userAgent ?? "").includes("\r"));
    assert.isFalse((fromHeader.userAgent ?? "").includes("\n"));

    const fromPeer = consentProofFromRequest(request, Option.none());

    assert.strictEqual(fromPeer.ipAddress, "198.51.100.7");

    const missingIp = consentProofFromRequest(
      makeRequest({}),
      Option.some("cf-connecting-ip")
    );

    assert.isNull(missingIp.ipAddress);
    assert.isNull(missingIp.userAgent);
  });
});
