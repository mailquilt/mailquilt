import { describe, expect, it } from "vitest";

import {
  isValidPkceCodeChallenge,
  mapApiKeyScopesToMcpScopes,
  parseRequestedMcpScopes,
  validateCimdClientId,
  validateCimdMetadataDocument,
  validateMcpResourceUri,
  validateOAuthRedirectUri,
} from "./mcp.ts";

describe("MCP CIMD OAuth domain validators", () => {
  it("accepts strict https:// CIMD client_id URLs and rejects unsafe URLs", () => {
    const ok = validateCimdClientId(
      "https://client.example.com/oauth/mcp-client.json"
    );

    expect(ok).toMatchObject({ host: "client.example.com", ok: true });

    const badCases = [
      "",
      "http://client.example.com/oauth/client.json",
      "https://client.example.com",
      "https://client.example.com/",
      "https://client.example.com/oauth/client.json?foo=bar",
      "https://client.example.com/oauth/client.json#frag",
      "https://user:pass@client.example.com/oauth/client.json",
      "https://client.example.com/oauth/../secret.json",
      "https://client.example.com/oauth/%2e%2e/secret.json",
      "https://client.example.com:8443/oauth/client.json",
    ];

    expect(badCases.map((bad) => validateCimdClientId(bad).ok)).toStrictEqual(
      badCases.map(() => false)
    );
  });

  it("enforces RFC 8252 https:// or loopback http:// redirect_uris", () => {
    const allowed = [
      "https://claude.ai/api/mcp/auth_callback",
      "http://127.0.0.1:8765/callback",
      "http://localhost:3001/oauth/cb",
      "http://[::1]:4321/cb",
    ];

    const rejected = [
      "http://evil.example/cb",
      "http://localhost.evil.com/cb",
      ["javascript", "alert(1)"].join(":"),
      "https://claude.ai/cb#fragment",
      "https://user:pass@claude.ai/cb",
      "ftp://evil.example/cb",
    ];

    expect(allowed.map((u) => validateOAuthRedirectUri(u).ok)).toStrictEqual(
      allowed.map(() => true)
    );
    expect(rejected.map((u) => validateOAuthRedirectUri(u).ok)).toStrictEqual(
      rejected.map(() => false)
    );
  });

  it("validates CIMD metadata documents against client_id and redirect_uris", () => {
    const clientId = "https://client.example.com/oauth/mcp.json";

    const ok = validateCimdMetadataDocument(clientId, {
      client_id: clientId,
      client_name: "Example Agent",
      client_uri: "https://client.example.com",
      redirect_uris: ["https://client.example.com/callback"],
      token_endpoint_auth_method: "none",
    });

    const invalidCases = [
      validateCimdMetadataDocument(clientId, {
        client_id: "https://other.example.com/oauth/mcp.json",
        client_name: "Other",
        redirect_uris: ["https://client.example.com/callback"],
      }),
      validateCimdMetadataDocument(clientId, {
        client_id: clientId,
        client_name: "Example Agent",
        redirect_uris: ["http://remote.example.com/callback"],
      }),
      validateCimdMetadataDocument(clientId, {
        client_id: clientId,
        client_name: "Example Agent",
        redirect_uris: ["https://client.example.com/callback"],
        token_endpoint_auth_method: "client_secret_basic",
      }),
    ];

    expect(ok.ok).toBeTruthy();
    expect(invalidCases.map((c) => c.ok)).toStrictEqual([false, false, false]);
  });

  it("defaults omitted scope to mcp:read and rejects mcp:approve or unknown scopes", () => {
    expect(parseRequestedMcpScopes(undefined)).toStrictEqual({
      ok: true,
      scopes: ["mcp:read"],
    });
    expect(parseRequestedMcpScopes("  ")).toStrictEqual({
      ok: true,
      scopes: ["mcp:read"],
    });
    expect(parseRequestedMcpScopes("mcp:write mcp:read")).toStrictEqual({
      ok: true,
      scopes: ["mcp:read", "mcp:write"],
    });
    expect(parseRequestedMcpScopes("mcp:read mcp:approve").ok).toBeFalsy();
    expect(parseRequestedMcpScopes("admin:all").ok).toBeFalsy();
  });

  it("maps Mailquilt API key scopes to mcp:read / mcp:write conservatively", () => {
    expect(mapApiKeyScopesToMcpScopes(["contacts:read"])).toStrictEqual([
      "mcp:read",
    ]);
    expect(mapApiKeyScopesToMcpScopes(["campaigns:write"])).toStrictEqual([
      "mcp:read",
      "mcp:write",
    ]);
    expect(mapApiKeyScopesToMcpScopes(["transactional:send"])).toStrictEqual(
      []
    );
  });

  it("enforces exact 43-char S256 PKCE challenges and RFC 8707 resource matching", () => {
    expect({
      challenge42: isValidPkceCodeChallenge("a".repeat(42)),
      challenge43: isValidPkceCodeChallenge("a".repeat(43)),
      challenge44: isValidPkceCodeChallenge("a".repeat(44)),
      resourceMatch: validateMcpResourceUri(
        "https://app.mailquilt.example/mcp",
        "https://app.mailquilt.example"
      ).ok,
      resourceMismatch: validateMcpResourceUri(
        "https://other.example/mcp",
        "https://app.mailquilt.example"
      ).ok,
      resourceOmitted: validateMcpResourceUri(
        undefined,
        "https://app.mailquilt.example"
      ).ok,
    }).toStrictEqual({
      challenge42: false,
      challenge43: true,
      challenge44: false,
      resourceMatch: true,
      resourceMismatch: false,
      resourceOmitted: true,
    });
  });
});
