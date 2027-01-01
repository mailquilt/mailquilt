import {
  authenticateMcpBearerToken,
  callMcpTool,
  consumeRateLimit,
  exchangeMcpAuthorizationCode,
  listMcpResources,
  listMcpTools,
  PublicUrl,
  readMcpResource,
  refreshMcpOAuthToken,
  revokeMcpOAuthToken,
  scrubLogText,
} from "@repo/core";
import type { AuthenticatedMcpCaller } from "@repo/core";
import {
  MCP_MAX_REQUEST_BODY_BYTES,
  MCP_OAUTH_SCOPES,
  MCP_PROTOCOL_VERSION,
  MCP_SUPPORTED_PROTOCOL_VERSIONS,
} from "@repo/domain";
import {
  ByteSize,
  Cause,
  Duration,
  Effect,
  Layer,
  Option,
  Predicate,
  Schema,
} from "effect";
import {
  HttpIncomingMessage,
  HttpRouter,
  HttpServerRequest,
  HttpServerResponse,
} from "effect/http";

import { AuthConfig } from "../auth/config.ts";
import { clientIpFromHeaderOrPeer } from "../client-ip.ts";

const OAUTH_TOKEN_MAX_BODY_SIZE = ByteSize.kibibytes(16);
const MCP_MAX_BODY_SIZE = ByteSize.kibibytes(256);

const OAUTH_TOKEN_IP_LIMIT = {
  max: 30,
  window: Duration.minutes(1),
};

const MCP_IP_LIMIT = {
  max: 300,
  window: Duration.minutes(1),
};

const BEARER_PATTERN = /^bearer\s+(?<token>\S+)$/iu;

const SUPPORTED_VERSIONS: ReadonlySet<string> = new Set(
  MCP_SUPPORTED_PROTOCOL_VERSIONS
);

const NO_STORE_HEADERS = {
  "cache-control": "no-store",
  pragma: "no-cache",
} as const;

const METADATA_CACHE_HEADERS = {
  "cache-control": "public, max-age=300",
} as const;

const JsonRpcRequestSchema = Schema.Struct({
  id: Schema.optionalKey(
    Schema.NullOr(Schema.Union([Schema.String, Schema.Number]))
  ),
  jsonrpc: Schema.Literal("2.0"),
  method: Schema.String,
  params: Schema.optionalKey(Schema.Record(Schema.String, Schema.Json)),
});

const decodeJsonRpcRequest = Schema.decodeUnknownOption(JsonRpcRequestSchema);

const JsonObjectSchema = Schema.Record(Schema.String, Schema.Json);
const decodeJsonObject = Schema.decodeUnknownOption(JsonObjectSchema);

const jsonResponse = (
  body: Schema.Json,
  status: number,
  headers?: Readonly<Record<string, string>>
) =>
  HttpServerResponse.text(JSON.stringify(body), {
    contentType: "application/json",
    headers,
    status,
  });

const oauthErrorResponse = (
  error: string,
  description: string,
  status = 400,
  extraHeaders?: Readonly<Record<string, string>>
) =>
  jsonResponse(
    {
      error,
      error_description: description,
    },
    status,
    {
      ...NO_STORE_HEADERS,
      ...extraHeaders,
    }
  );

const jsonRpcError = (
  id: string | number | null,
  code: number,
  message: string,
  status = 200,
  protocolVersion = MCP_PROTOCOL_VERSION
) =>
  jsonResponse(
    {
      error: { code, message },
      id,
      jsonrpc: "2.0",
    },
    status,
    {
      ...NO_STORE_HEADERS,
      "mcp-protocol-version": protocolVersion,
    }
  );

const jsonRpcResult = (
  id: string | number | null,
  result: Schema.Json,
  protocolVersion = MCP_PROTOCOL_VERSION
) =>
  jsonResponse(
    {
      id,
      jsonrpc: "2.0",
      result,
    },
    200,
    {
      ...NO_STORE_HEADERS,
      "mcp-protocol-version": protocolVersion,
    }
  );

const parseJsonSafely = (raw: string) => {
  try {
    return Option.some(JSON.parse(raw));
  } catch {
    return Option.none();
  }
};

const readOAuthParams = (request: HttpServerRequest.HttpServerRequest) =>
  Effect.gen(function* parseOAuthBody() {
    const rawBody = yield* request.text.pipe(
      Effect.provideService(
        HttpIncomingMessage.MaxBodySize,
        OAUTH_TOKEN_MAX_BODY_SIZE
      ),
      Effect.mapError(() => "body_too_large" as const)
    );

    const contentType = (request.headers["content-type"] ?? "").toLowerCase();

    if (contentType.includes("application/json")) {
      const parsed = Option.flatMap(parseJsonSafely(rawBody), decodeJsonObject);

      if (Option.isNone(parsed)) {
        return yield* Effect.fail("invalid_body" as const);
      }

      const out = new Map<string, string>();

      for (const [key, value] of Object.entries(parsed.value)) {
        if (Predicate.isString(value)) {
          out.set(key, value);
        }
      }

      return out;
    }

    const form = new URLSearchParams(rawBody);
    const out = new Map<string, string>();

    for (const [key, value] of form.entries()) {
      out.set(key, value);
    }

    return out;
  });

const resolveClientIp = Effect.gen(function* getClientIp() {
  const request = yield* HttpServerRequest.HttpServerRequest;
  const authConfig = yield* Effect.serviceOption(AuthConfig);

  const header = Option.isSome(authConfig)
    ? authConfig.value.clientIpHeader
    : Option.none<string>();

  return Option.getOrElse(
    clientIpFromHeaderOrPeer(request, header),
    () => "unknown"
  );
});

const protectedResourceMetadata = Effect.gen(
  function* buildProtectedResource() {
    const publicUrl = yield* PublicUrl;

    return jsonResponse(
      {
        authorization_servers: [publicUrl.origin],
        bearer_methods_supported: ["header"],
        resource: `${publicUrl.origin}/mcp`,
        scopes_supported: [...MCP_OAUTH_SCOPES],
      },
      200,
      METADATA_CACHE_HEADERS
    );
  }
);

const authorizationServerMetadata = Effect.gen(
  function* buildAuthServerMetadata() {
    const publicUrl = yield* PublicUrl;

    return jsonResponse(
      {
        authorization_endpoint: `${publicUrl.origin}/oauth/authorize`,
        client_id_metadata_document_supported: true,
        code_challenge_methods_supported: ["S256"],
        grant_types_supported: ["authorization_code", "refresh_token"],
        issuer: publicUrl.origin,
        response_types_supported: ["code"],
        revocation_endpoint: `${publicUrl.origin}/api/oauth/revoke`,
        scopes_supported: [...MCP_OAUTH_SCOPES],
        token_endpoint: `${publicUrl.origin}/api/oauth/token`,
        token_endpoint_auth_methods_supported: ["none"],
      },
      200,
      METADATA_CACHE_HEADERS
    );
  }
);

const handleAuthorizationCodeGrant = (params: ReadonlyMap<string, string>) =>
  Effect.gen(function* exchangeAuthCode() {
    const clientId = params.get("client_id") ?? "";
    const code = params.get("code") ?? "";
    const redirectUri = params.get("redirect_uri") ?? "";
    const codeVerifier = params.get("code_verifier") ?? "";
    const resource = params.get("resource");

    if (
      clientId === "" ||
      code === "" ||
      redirectUri === "" ||
      codeVerifier === ""
    ) {
      return oauthErrorResponse(
        "invalid_request",
        "grant_type=authorization_code requires client_id, code, redirect_uri, and code_verifier."
      );
    }

    const exchanged = yield* Effect.result(
      exchangeMcpAuthorizationCode({
        clientId,
        code,
        codeVerifier,
        redirectUri,
        resource,
      })
    );

    if (exchanged._tag === "Failure") {
      const err = exchanged.failure;
      let oauthErr = "invalid_grant";

      if (err._tag === "McpOAuthInvalidClient") {
        oauthErr = "invalid_client";
      } else if (err._tag === "McpOAuthInvalidRequest") {
        oauthErr = "invalid_target";
      }

      return oauthErrorResponse(oauthErr, err.detail);
    }

    return jsonResponse({ ...exchanged.success }, 200, NO_STORE_HEADERS);
  });

const handleRefreshTokenGrant = (params: ReadonlyMap<string, string>) =>
  Effect.gen(function* exchangeRefreshToken() {
    const clientId = params.get("client_id") ?? "";
    const refreshToken = params.get("refresh_token") ?? "";
    const resource = params.get("resource");

    if (clientId === "" || refreshToken === "") {
      return oauthErrorResponse(
        "invalid_request",
        "grant_type=refresh_token requires client_id and refresh_token."
      );
    }

    const refreshed = yield* Effect.result(
      refreshMcpOAuthToken({ clientId, refreshToken, resource })
    );

    if (refreshed._tag === "Failure") {
      const err = refreshed.failure;
      let oauthErr = "invalid_grant";

      if (err._tag === "McpOAuthInvalidClient") {
        oauthErr = "invalid_client";
      } else if (err._tag === "McpOAuthInvalidRequest") {
        oauthErr = "invalid_target";
      }

      return oauthErrorResponse(oauthErr, err.detail);
    }

    return jsonResponse({ ...refreshed.success }, 200, NO_STORE_HEADERS);
  });

const handleTokenEndpoint = Effect.gen(function* tokenEndpoint() {
  const request = yield* HttpServerRequest.HttpServerRequest;
  const ip = yield* resolveClientIp;

  const limitOutcome = yield* Effect.result(
    consumeRateLimit(`mcp-oauth-token:${ip}`, OAUTH_TOKEN_IP_LIMIT)
  );

  if (limitOutcome._tag === "Failure") {
    return oauthErrorResponse(
      "temporarily_unavailable",
      "Too many token requests. Try again shortly.",
      429,
      { "retry-after": String(limitOutcome.failure.retryAfterSeconds) }
    );
  }

  const paramsOutcome = yield* Effect.result(readOAuthParams(request));

  if (paramsOutcome._tag === "Failure") {
    return paramsOutcome.failure === "body_too_large"
      ? oauthErrorResponse("invalid_request", "Request body is too large.", 413)
      : oauthErrorResponse(
          "invalid_request",
          "Request body must be form-encoded or a JSON object.",
          400
        );
  }

  const params = paramsOutcome.success;
  const grantType = params.get("grant_type") ?? "";

  if (grantType === "authorization_code") {
    return yield* handleAuthorizationCodeGrant(params);
  }

  if (grantType === "refresh_token") {
    return yield* handleRefreshTokenGrant(params);
  }

  return oauthErrorResponse(
    "unsupported_grant_type",
    "Supported grant_type values are authorization_code and refresh_token."
  );
});

const handleRevokeEndpoint = Effect.gen(function* revokeEndpoint() {
  const request = yield* HttpServerRequest.HttpServerRequest;
  const ip = yield* resolveClientIp;

  const limitOutcome = yield* Effect.result(
    consumeRateLimit(`mcp-oauth-revoke:${ip}`, OAUTH_TOKEN_IP_LIMIT)
  );

  if (limitOutcome._tag === "Failure") {
    return oauthErrorResponse(
      "temporarily_unavailable",
      "Too many revocation requests. Try again shortly.",
      429,
      { "retry-after": String(limitOutcome.failure.retryAfterSeconds) }
    );
  }

  const paramsOutcome = yield* Effect.result(readOAuthParams(request));

  if (paramsOutcome._tag === "Failure") {
    return paramsOutcome.failure === "body_too_large"
      ? oauthErrorResponse("invalid_request", "Request body is too large.", 413)
      : oauthErrorResponse(
          "invalid_request",
          "Request body must be form-encoded or a JSON object.",
          400
        );
  }

  const token = paramsOutcome.success.get("token") ?? "";
  const clientId = paramsOutcome.success.get("client_id");

  if (token !== "") {
    yield* revokeMcpOAuthToken(token, clientId);
  }

  return HttpServerResponse.empty({
    headers: NO_STORE_HEADERS,
    status: 200,
  });
});

const unauthorizedMcpResponse = (origin: string) =>
  jsonResponse(
    {
      error: "unauthorized",
      error_description:
        "Valid Bearer OAuth access token (mqt_…) or scoped Mailquilt API key (mq_…) required.",
    },
    401,
    {
      ...NO_STORE_HEADERS,
      "www-authenticate": `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource"`,
    }
  );

const authenticateMcpRequest = (
  request: HttpServerRequest.HttpServerRequest,
  appOrigin: string
) =>
  Effect.gen(function* checkMcpRequestAuth() {
    const { authorization } = request.headers;

    const bearerMatch =
      authorization === undefined
        ? null
        : BEARER_PATTERN.exec(authorization.trim());

    const rawToken = bearerMatch?.groups?.token;

    if (rawToken === undefined) {
      return {
        ok: false,
        response: unauthorizedMcpResponse(appOrigin),
      } as const;
    }

    const authOutcome = yield* Effect.result(
      authenticateMcpBearerToken(rawToken)
    );

    if (authOutcome._tag === "Failure") {
      if (authOutcome.failure._tag === "OrganizationTwoFactorRequired") {
        const body =
          authOutcome.failure.organizationName === undefined
            ? {
                error: "organization_two_factor_required",
                error_description: authOutcome.failure.detail,
                organizationId: authOutcome.failure.organizationId,
              }
            : {
                error: "organization_two_factor_required",
                error_description: authOutcome.failure.detail,
                organizationId: authOutcome.failure.organizationId,
                organizationName: authOutcome.failure.organizationName,
              };

        return {
          ok: false,
          response: jsonResponse(body, 403, NO_STORE_HEADERS),
        } as const;
      }

      if (authOutcome.failure._tag === "RateLimited") {
        return {
          ok: false,
          response: jsonResponse(
            {
              error: "rate_limited",
              error_description:
                "Token rate limit exceeded. Try again shortly.",
            },
            429,
            {
              ...NO_STORE_HEADERS,
              "retry-after": String(authOutcome.failure.retryAfterSeconds),
            }
          ),
        } as const;
      }

      return {
        ok: false,
        response: unauthorizedMcpResponse(appOrigin),
      } as const;
    }

    return { caller: authOutcome.success, ok: true } as const;
  });

const dispatchMcpMethod = (
  caller: AuthenticatedMcpCaller,
  id: string | number | null,
  method: string,
  params: Schema.JsonObject,
  negotiatedVersion: string
) =>
  Effect.gen(function* runMcpMethod() {
    switch (method) {
      case "initialize": {
        const requestedVersion = Predicate.isString(params.protocolVersion)
          ? params.protocolVersion
          : undefined;

        const selectedVersion =
          requestedVersion !== undefined &&
          SUPPORTED_VERSIONS.has(requestedVersion)
            ? requestedVersion
            : MCP_PROTOCOL_VERSION;

        return jsonRpcResult(
          id,
          {
            capabilities: {
              resources: { listChanged: false, subscribe: false },
              tools: { listChanged: false },
            },
            instructions:
              "Mailquilt composite MCP server. Start with discover_capabilities to inspect providers, domains, and tools. Starting/scheduling bulk Campaigns and activating live Automations require human approval in the Mailquilt dashboard.",
            protocolVersion: selectedVersion,
            serverInfo: {
              name: "mailquilt",
              version: "1.0.0",
            },
          },
          selectedVersion
        );
      }

      case "ping": {
        return jsonRpcResult(id, {}, negotiatedVersion);
      }

      case "tools/list": {
        return jsonRpcResult(id, { tools: listMcpTools() }, negotiatedVersion);
      }

      case "tools/call": {
        const toolName = params.name;

        if (!Predicate.isString(toolName) || toolName.trim() === "") {
          return jsonRpcError(
            id,
            -32_602,
            "tools/call requires a non-empty string params.name.",
            200,
            negotiatedVersion
          );
        }

        const result = yield* callMcpTool(caller, toolName, params.arguments);

        const content = result.content.map((item) => ({
          text: item.text,
          type: item.type,
        }));

        if ("isError" in result && result.isError) {
          return jsonRpcResult(
            id,
            { content, isError: true },
            negotiatedVersion
          );
        }

        if ("structuredContent" in result) {
          return jsonRpcResult(
            id,
            { content, structuredContent: result.structuredContent },
            negotiatedVersion
          );
        }

        return jsonRpcResult(id, { content }, negotiatedVersion);
      }

      case "resources/list": {
        return jsonRpcResult(
          id,
          {
            resources: listMcpResources().map((res) => ({
              description: res.description,
              mimeType: res.mimeType,
              name: res.name,
              uri: res.uri,
            })),
          },
          negotiatedVersion
        );
      }

      case "resources/read": {
        const { uri } = params;

        if (!Predicate.isString(uri) || uri.trim() === "") {
          return jsonRpcError(
            id,
            -32_602,
            "resources/read requires a non-empty string params.uri.",
            200,
            negotiatedVersion
          );
        }

        const content = yield* readMcpResource(caller, uri);

        if (Option.isNone(content)) {
          return jsonRpcError(
            id,
            -32_002,
            `Resource not found: ${uri}`,
            200,
            negotiatedVersion
          );
        }

        return jsonRpcResult(
          id,
          { contents: [{ ...content.value }] },
          negotiatedVersion
        );
      }

      default: {
        return jsonRpcError(
          id,
          -32_601,
          `Method not found: ${method}`,
          200,
          negotiatedVersion
        );
      }
    }
  });

const validateMcpTransportHeaders = (
  request: HttpServerRequest.HttpServerRequest,
  appOrigin: string
) => {
  const { origin } = request.headers;

  if (origin !== undefined && origin !== appOrigin) {
    return jsonResponse(
      {
        error: "forbidden_origin",
        error_description: "Cross-origin requests to /mcp are not permitted.",
      },
      403,
      NO_STORE_HEADERS
    );
  }

  const headerProtocolVersion = request.headers["mcp-protocol-version"];

  if (
    headerProtocolVersion !== undefined &&
    !SUPPORTED_VERSIONS.has(headerProtocolVersion)
  ) {
    return jsonRpcError(
      null,
      -32_600,
      `Unsupported MCP-Protocol-Version '${headerProtocolVersion}'. Supported: ${MCP_SUPPORTED_PROTOCOL_VERSIONS.join(", ")}.`,
      400
    );
  }

  return null;
};

const handleMcpPost = Effect.gen(function* mcpPostHandler() {
  const request = yield* HttpServerRequest.HttpServerRequest;
  const publicUrl = yield* PublicUrl;

  const headerRejection = validateMcpTransportHeaders(
    request,
    publicUrl.origin
  );

  if (headerRejection !== null) {
    return headerRejection;
  }

  const ip = yield* resolveClientIp;

  const ipLimit = yield* Effect.result(
    consumeRateLimit(`mcp-ip:${ip}`, MCP_IP_LIMIT)
  );

  if (ipLimit._tag === "Failure") {
    return jsonResponse(
      {
        error: "rate_limited",
        error_description: "Too many MCP requests from this IP address.",
      },
      429,
      {
        ...NO_STORE_HEADERS,
        "retry-after": String(ipLimit.failure.retryAfterSeconds),
      }
    );
  }

  const auth = yield* authenticateMcpRequest(request, publicUrl.origin);

  if (!auth.ok) {
    return auth.response;
  }

  if (
    auth.caller.authKind === "api_key" &&
    request.headers.origin !== undefined
  ) {
    return jsonResponse(
      {
        error: "forbidden_origin",
        error_description:
          "Mailquilt API keys cannot be used from browser origins.",
      },
      403,
      NO_STORE_HEADERS
    );
  }

  const bodyOutcome = yield* Effect.result(
    request.text.pipe(
      Effect.provideService(HttpIncomingMessage.MaxBodySize, MCP_MAX_BODY_SIZE)
    )
  );

  if (
    bodyOutcome._tag === "Failure" ||
    Buffer.byteLength(bodyOutcome.success, "utf-8") > MCP_MAX_REQUEST_BODY_BYTES
  ) {
    return jsonRpcError(
      null,
      -32_600,
      "MCP request body exceeds 256 KiB limit.",
      413
    );
  }

  const parsedJson = parseJsonSafely(bodyOutcome.success);

  if (Option.isNone(parsedJson)) {
    return jsonRpcError(null, -32_700, "Parse error: invalid JSON.", 400);
  }

  const decoded = decodeJsonRpcRequest(parsedJson.value);

  if (Option.isNone(decoded)) {
    return jsonRpcError(
      null,
      -32_600,
      "Invalid Request: jsonrpc must be '2.0' and method must be a string.",
      400
    );
  }

  const rpc = decoded.value;

  const negotiatedVersion =
    request.headers["mcp-protocol-version"] ?? MCP_PROTOCOL_VERSION;

  const hasId = rpc.id !== undefined && rpc.id !== null;

  if (!hasId || rpc.method === "notifications/initialized") {
    return HttpServerResponse.empty({
      headers: {
        ...NO_STORE_HEADERS,
        "mcp-protocol-version": negotiatedVersion,
      },
      status: 202,
    });
  }

  const rpcOutcome = yield* dispatchMcpMethod(
    auth.caller,
    rpc.id ?? null,
    rpc.method,
    rpc.params ?? {},
    negotiatedVersion
  ).pipe(
    Effect.tapCause((cause) =>
      Effect.logError(
        "An MCP request failed",
        scrubLogText(Cause.pretty(cause))
      )
    ),
    Effect.result
  );

  if (rpcOutcome._tag === "Failure") {
    return jsonRpcError(
      rpc.id ?? null,
      -32_603,
      "Internal error while executing MCP request.",
      200,
      negotiatedVersion
    );
  }

  return rpcOutcome.success;
});

const methodNotAllowedMcp = Effect.succeed(
  HttpServerResponse.empty({
    headers: {
      allow: "POST",
      ...NO_STORE_HEADERS,
    },
    status: 405,
  })
);

/**
 * Discovery metadata (`/.well-known/oauth-protected-resource*`,
 * `/.well-known/oauth-authorization-server`), OAuth 2.1 token/revocation
 * endpoints (`/api/oauth/token`, `/api/oauth/revoke`), and stateless
 * Streamable HTTP MCP JSON-RPC endpoint (`/mcp`) (ADR 0044).
 */
export const McpRoutes = Layer.mergeAll(
  HttpRouter.add(
    "GET",
    "/.well-known/oauth-protected-resource",
    protectedResourceMetadata
  ),
  HttpRouter.add(
    "GET",
    "/.well-known/oauth-protected-resource/mcp",
    protectedResourceMetadata
  ),
  HttpRouter.add(
    "GET",
    "/.well-known/oauth-authorization-server",
    authorizationServerMetadata
  ),
  HttpRouter.add("POST", "/api/oauth/token", handleTokenEndpoint),
  HttpRouter.add("POST", "/api/oauth/revoke", handleRevokeEndpoint),
  HttpRouter.add("POST", "/mcp", handleMcpPost),
  HttpRouter.add("GET", "/mcp", methodNotAllowedMcp),
  HttpRouter.add("DELETE", "/mcp", methodNotAllowedMcp)
);
