import { Layer } from "effect";
import { FetchHttpClient } from "effect/http";

/**
 * Fresh `FetchHttpClient.layer` pinned to `redirect: "manual"` so outbound
 * requests never follow HTTP redirects and never leak `RequestInit` into
 * sibling HTTP clients in the same layer graph (ADR 0010, ADR 0019).
 */
export const noRedirectFetchHttpClientLayer = Layer.fresh(
  Layer.fresh(FetchHttpClient.layer).pipe(
    Layer.provide(
      Layer.succeed(FetchHttpClient.RequestInit, { redirect: "manual" })
    )
  )
);
