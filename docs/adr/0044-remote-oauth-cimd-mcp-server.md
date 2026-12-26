# 0044. Remote OAuth 2.1 (CIMD) Stateless MCP Server with Mandatory Human Approval Gates

Date: 2026-12-26 Status: Accepted

## Context

Mailquilt's public HTTP API exposes nearly two hundred tenant-scoped endpoints across Contacts, Lists, Segments, Templates, Campaigns, Automations, Sending Domains, Provider Connections, and Transactional Messages. Exposing every REST route as a 1:1 MCP tool wastes agent context windows, encourages uncoordinated multi-step mutations, and creates catastrophic blast-radius risk if a prompt-injected agent triggers a bulk Campaign send or activates a live Automation.

At the same time, modern remote MCP clients (Claude, Cursor, VS Code) standardize on Streamable HTTP (`/mcp`) with OAuth 2.1, PKCE `S256`, RFC 9728 Protected Resource Metadata, RFC 8414 Authorization Server Metadata, and Client ID Metadata Documents (CIMD) so clients do not require manual per-install OAuth app registration.

## Decision

1. **Stateless Streamable HTTP MCP Server (`/mcp`) with zero new runtime dependencies:**
   - Mount `POST /mcp` directly inside `ApiLive` using pure TypeScript JSON-RPC 2.0 (`initialize`, `notifications/initialized`, `ping`, `tools/list`, `tools/call`, `resources/list`, `resources/read`). `GET /mcp` and `DELETE /mcp` return `405 Method Not Allowed` cleanly for stateless mode.
   - Enforce strict `Origin` matching against `APP_URL` (DNS-rebinding protection), validate `MCP-Protocol-Version`, cap request bodies at `256 KiB`, and rate-limit both per IP (`300/min`) and per token/API key (`600/min`).
   - Return `401 Unauthorized` with `WWW-Authenticate: Bearer resource_metadata="${APP_URL}/.well-known/oauth-protected-resource"` on missing or invalid bearer tokens.

2. **OAuth 2.1 + PKCE `S256` + IP-pinned SSRF-safe CIMD:**
   - Advertise discovery metadata on `GET /.well-known/oauth-protected-resource`, `GET /.well-known/oauth-protected-resource/mcp`, and `GET /.well-known/oauth-authorization-server` with `client_id_metadata_document_supported: true` and `code_challenge_methods_supported: ["S256"]`.
   - Validate `client_id` as a strict `https://` URL on standard port `443` with non-empty path, no credentials, no query string, no fragment, and no dot-segments. Validate optional RFC 8707 `resource` indicators strictly against `${APP_URL}/mcp`. Fetch metadata documents through `McpCimdFetcher` (in `@repo/providers`, wired via `@repo/runtime-node`), reusing `OutboundGuard` + `classifyAddress === "public"` (even on self-hosted installs) + `nodePinnedHttpsRequest` (`redirect: "manual"`, 5-second timeout, 32 KiB cap, `application/json` Content-Type, 5-minute in-memory cache; ADR 0010).
   - Require exact `document.client_id === client_id`, RFC 8252 `redirect_uris` (`https://` or loopback `http://127.0.0.1` / `localhost` / `[::1]`), and exact byte-for-byte `redirect_uri` match.
   - Store only SHA-256 hex digests of single-use 5-minute authorization codes (`mqa_…` in `mcp_oauth_codes`), 1-hour access tokens (`mqt_…`), and 30-day rotating refresh tokens (`mqr_…` in `mcp_oauth_tokens`). Replaying an already-rotated refresh token (`previous_refresh_token_hash`) immediately revokes the grant, and removing a user from an Organization immediately invalidates their OAuth tokens.
   - Support `Authorization: Bearer mq_…` Mailquilt API keys as a non-browser fallback on `/mcp` (rejecting any `Origin` header) for headless CLI/CI workflows with strict per-tool API-key scope enforcement and identical approval guardrails.

3. **Progressive Discovery & Composite Tools (read-only default):**
   - Default omitted `scope` to `mcp:read`. Opt-in `mcp:write` allows only safe draft mutations (`draft_campaign_or_template`) and submitting pending approval requests (`request_campaign_start_approval`, `request_automation_activation_approval`).
   - Reject `mcp:approve` or any unknown scope during OAuth authorization (`invalid_scope`).
   - Expose 9 compact composite tools (`discover_capabilities`, `diagnose_delivery`, `preflight_campaign`, `inspect_automation_run`, `inspect_workspace_health`, `draft_campaign_or_template`, `request_campaign_start_approval`, `request_automation_activation_approval`, `get_approval_status`) and 2 read-only resources (`mailquilt://workspace/capabilities`, `mailquilt://workspace/health`).

4. **Mandatory Human Approval Gate (`mcp_approval_requests`):**
   - Starting or scheduling a bulk Campaign (`campaign_start`, `campaign_schedule`) and activating a live Automation (`automation_activate`) can never execute directly from `/mcp`.
   - Write tools run full preflight validation, persist a 24-hour `mpa_…` row in `mcp_approval_requests` bound to a SHA-256 `snapshotDigest` of the target Campaign or Automation, and return the dashboard review URL (`/settings?tab=mcp-approvals&approvalId=mpa_…`).
   - `POST /api/organizations/:organizationId/mcp/approvals/:approvalId/approve` and `/reject` are strictly human-session-only (`admin`+ role, `asWritableMemberOf` + `BillingAccountReadOnlyError`) and explicitly reject any `Authorization` header (both OAuth `mqt_…` tokens and `mq_…` API keys) with `403 McpHumanApprovalRequired`.
   - Approval claims the row atomically, verifies the live Campaign/Automation digest still matches `snapshotDigest` (refusing tampered targets with `409 McpApprovalTargetModified`), and invokes `sendCampaign`, `scheduleCampaign`, or `publishAutomation`, releasing the claim back to `pending` if any check or domain execution fails.

## Consequences

- Keeps `apps/server/dist/main.mjs` well within its `7.00 MiB` bundle ceiling with zero external MCP SDK dependencies.
- Prevents prompt-injected or misconfigured agents from sending bulk email or activating live automations without an explicit owner/admin click in the dashboard.
- Reuses Mailquilt's existing SSRF guardrails, Organization isolation, billing read-only enforcement, operational retention pruning, and Organization deletion cleanup across all three new Postgres tables.
