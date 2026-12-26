---
name: mailquilt-mcp
description: Use when connecting an AI client (Claude, Cursor, VS Code, or headless agent) to Mailquilt's stateless Streamable HTTP MCP Server at /mcp over OAuth 2.1 CIMD or API key fallback, diagnosing deliverability, preflighting campaigns, inspecting automations, drafting content, or requesting non-bypassable human approval gates.
---

# Mailquilt Remote MCP Server (`/mcp`)

Use this skill when interacting with Mailquilt through its built-in stateless Streamable HTTP Model Context Protocol (MCP) server at `${APP_URL}/mcp`.

## Connection and Auth

- **Transport:** Stateless Streamable HTTP JSON-RPC 2.0 at `POST /mcp` (`256 KiB` body cap).
- **OAuth 2.1 CIMD Discovery:**
  - `GET /.well-known/oauth-protected-resource`
  - `GET /.well-known/oauth-authorization-server`
  - Interactive consent: `GET /oauth/authorize` (PKCE `S256` required)
  - Token & revocation: `POST /api/oauth/token`, `POST /api/oauth/revoke`
- **Scopes:**
  - `mcp:read` (**default** when scope is omitted) — read-only discovery, diagnostics, preflight, automation inspection, and approval status checks.
  - `mcp:write` (explicit opt-in) — draft-only Template/Campaign edits and creating pending human approval requests.
  - `mcp:approve` is **permanently refused** (`invalid_scope`); OAuth tokens and API keys can never approve or reject approval requests (`403 McpHumanApprovalRequired`).
- **Headless fallback:** Non-browser scripts may send `Authorization: Bearer $MAILQUILT_API_KEY` (with no `Origin` header). Tool visibility follows the API key's granted scopes, and non-bypassable human approval gates still apply identically.

## Composite Tools (9)

### Read-Only Tools (`mcp:read`)

1. `discover_capabilities` — compact workspace overview of connected providers, sending domains, available composite tools, and REST/CLI pointers. Call this first when entering a workspace.
2. `inspect_workspace_health` — composite health snapshot across Sending Domains, Provider Connections, active/paused Campaigns, recent failed Transactional sends, and Suppressions.
3. `diagnose_delivery` — cross-correlates Contact status, Suppression records, recent Transactional sends (`trx_...`), Campaign delivery issues (`cmp_...`), and domain/provider health into one root-cause report.
4. `preflight_campaign` — validates DKIM/DMARC/SPF domain readiness, provider feedback/Broadcast readiness, postal address, recipient count, Liquid syntax, Gmail `102 KiB` clip size, and Apple Intelligence opening lint.
5. `inspect_automation_run` — inspects an Automation (`aut_...`), its step graph, recent runs (`aur_...`), failure reasons, wait timers, and optional Contact eligibility.
6. `get_approval_status` — checks whether a human approval request (`mpa_...`) is `pending`, `approved`, `rejected`, or `expired`.

### Draft & Approval-Request Tools (`mcp:write`)

7. `draft_campaign_or_template` — creates or updates a **draft** Template (`tpl_...`) or **draft** Campaign (`cmp_...`). Never sends bulk email or publishes live Template versions.
8. `request_campaign_start_approval` — runs full preflight validation and creates a 24-hour pending Human Approval Request (`mpa_...`) for starting or scheduling a Campaign.
9. `request_automation_activation_approval` — validates an Automation draft and creates a 24-hour pending Human Approval Request (`mpa_...`) for activating a live Automation.

## Read-Only Resources (2)

- `mailquilt://workspace/capabilities`
- `mailquilt://workspace/health`

## Non-Bypassable Human Approval Gate Workflow

Bulk Campaign sends and live Automation activations can never execute directly over `/mcp`:

1. Run `preflight_campaign` (or `inspect_automation_run`) and fix any blockers or warnings in draft mode via `draft_campaign_or_template`.
2. Call `request_campaign_start_approval` or `request_automation_activation_approval`.
3. Mailquilt persists a 24-hour approval request (`mpa_...`) bound to a SHA-256 `snapshotDigest` and returns the Dashboard review link (`/settings?tab=mcp-approvals&approvalId=mpa_…`).
4. Share that link with an Organization **Owner** or **Admin** so they can review the recipient count and preflight summary and click **Approve & execute** (or **Reject**). Do not edit the draft after requesting approval, or execution will refuse with `409 McpApprovalTargetModified`.
5. Poll `get_approval_status` with the `approvalId` to confirm the human decision.
