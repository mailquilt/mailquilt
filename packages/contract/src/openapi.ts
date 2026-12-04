import { OpenApi } from "effect/http-api";

import { MailquiltApi } from "./api.ts";

/**
 * Generates the OpenAPI 3.1 document for `MailquiltApi`, including the
 * `bearerAuth` HTTP security scheme for `mq_…` API keys.
 */
export const mailquiltOpenApiDocument = () => {
  const spec = OpenApi.fromApi(MailquiltApi);

  return {
    ...spec,
    components: {
      ...spec.components,
      securitySchemes: {
        ...spec.components.securitySchemes,
        bearerAuth: {
          bearerFormat: "mq_...",
          description:
            "Organization-scoped API key prefixed with `mq_`. Server-to-server only (no CORS); rate-limited to 600 requests per minute per key.",
          scheme: "bearer",
          type: "http",
        },
      },
    },
  };
};
