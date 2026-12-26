# Mailquilt MCP Connector Directory Manifests

Mailquilt exposes a stateless Streamable HTTP Model Context Protocol (MCP) server at `/mcp` secured by OAuth 2.1 + PKCE (`S256`) + Client ID Metadata Documents (CIMD), with `Authorization: Bearer mq_…` API key fallback for headless CLI and CI workflows.

## Manifests in this directory

- `claude-connector.json` — Remote connector metadata for Claude's connector directory and Claude Desktop custom connectors.
- `cursor-mcp.json` — Ready-to-copy `.cursor/mcp.json` configuration for Cursor (defaults to read-only `mcp:read`).
- `vscode-mcp.json` — Ready-to-copy `.vscode/mcp.json` configuration for VS Code MCP support.

## Discovery endpoints

Replace `https://YOUR_MAILQUILT_HOST` with your Mailquilt Cloud or self-hosted `APP_URL`:

- Protected Resource Metadata (RFC 9728): `GET /.well-known/oauth-protected-resource` (and `/.well-known/oauth-protected-resource/mcp`)
- Authorization Server Metadata (RFC 8414): `GET /.well-known/oauth-authorization-server`
- Streamable HTTP MCP Endpoint: `POST /mcp`

## Scopes and human approval gates

- `mcp:read` (default): Read-only diagnostics (`discover_capabilities`, `diagnose_delivery`, `preflight_campaign`, `inspect_automation_run`, `inspect_workspace_health`, `get_approval_status`) and read-only MCP resources.
- `mcp:write` (explicit opt-in): Safe draft writes (`draft_campaign_or_template`) and submitting pending human approval requests (`request_campaign_start_approval`, `request_automation_activation_approval`).
- Bulk Campaign sends, Campaign schedules, and live Automation activations can never be executed directly over MCP or API keys — an Organization owner or admin must review and approve each `mpa_…` request in **Settings → MCP & agents**.
