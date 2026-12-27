import { scrubLogText } from "@repo/core";
import { Effect } from "effect";
import { HttpServerResponse } from "effect/http";
import type { HttpServerRequest } from "effect/http";

const hasUnsupportedContentEncoding = (header: string | undefined) => {
  if (header === undefined) {
    return false;
  }

  const tokens = header
    .split(",")
    .map((part) => part.trim().toLowerCase())
    .filter((part) => part.length > 0);

  return tokens.some((encoding) => encoding !== "identity");
};

/**
 * Rejects webhook requests with any `Content-Encoding` other than `identity`
 * (returns `415 Unsupported Media Type`) before reading the raw body, because
 * Effect reads raw wire bytes without decompressing.
 */
export const rejectUnsupportedContentEncoding = (
  request: HttpServerRequest.HttpServerRequest,
  label: string,
  options?: { readonly strictHeaders?: boolean }
) =>
  Effect.gen(function* checkContentEncoding() {
    const contentEncoding = request.headers["content-encoding"];

    if (!hasUnsupportedContentEncoding(contentEncoding)) {
      return null;
    }

    yield* Effect.logWarning(
      `Refused a compressed ${label} webhook request`,
      scrubLogText(contentEncoding ?? "")
    );

    const responseOptions =
      options?.strictHeaders === true
        ? {
            headers: {
              "Cache-Control": "no-store",
              "Referrer-Policy": "no-referrer",
            },
            status: 415,
          }
        : { status: 415 };

    return yield* HttpServerResponse.json(
      {
        error: "UnsupportedMediaType",
        message: `Compressed request bodies are not supported for ${label} webhooks.`,
      },
      responseOptions
    ).pipe(Effect.orDie);
  });
