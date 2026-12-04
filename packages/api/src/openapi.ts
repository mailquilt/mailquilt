import { mailquiltOpenApiDocument } from "@repo/contract";
import { Effect } from "effect";
import { HttpRouter, HttpServerResponse } from "effect/http";

const OPENAPI_JSON = JSON.stringify(mailquiltOpenApiDocument(), null, 2);

/**
 * Publishes the OpenAPI 3.1 specification generated from `@repo/contract` at
 * `GET /api/openapi.json` (ADR 0004).
 */
export const OpenApiRoutes = HttpRouter.add(
  "GET",
  "/api/openapi.json",
  Effect.succeed(
    HttpServerResponse.text(OPENAPI_JSON, {
      contentType: "application/json; charset=utf-8",
      headers: {
        "cache-control": "public, max-age=300",
      },
    })
  )
);
