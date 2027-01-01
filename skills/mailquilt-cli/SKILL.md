---
name: mailquilt-cli
description: Use when running the official mailquilt Platform CLI (npm package `mailquilt` or standalone binary via `https://mailquilt.com/install.sh`) for GitOps Template pull and push across visual, mjml, html, and markdown formats with optimistic revision locking, local HMAC-SHA256 webhook listening and synthetic triggers, CLI configuration, connectivity checks, or agent-context JSON discovery.
---

# Mailquilt CLI (`mailquilt`)

Use this skill when automating or debugging a Mailquilt server from a terminal with the `mailquilt` CLI.

> **Installation:** Install via `npm install -g mailquilt` (or `npx mailquilt`), `curl -fsSL https://mailquilt.com/install.sh | sh`, or signed standalone binaries from `https://github.com/mailquilt/mailquilt/releases`. (For offline visual-editor rendering, use the separate `@mailquilt/editor-cli` package.)

## Discovery First

Run `mailquilt agent-context` first to inspect the live machine-readable JSON manifest of commands, flags, exit codes, scopes, and safety rules. Always pass `--json` on every other command when parsing output programmatically.

## Configuration and Auth Precedence

Settings resolve in strict order:

1. **CLI flags:** `--url <url>`, `--api-key <key>`, `--org <org_...>`
2. **Environment variables:** `MAILQUILT_URL`, `MAILQUILT_API_KEY`, `MAILQUILT_ORG_ID`, `MAILQUILT_CONFIG_PATH`
3. **Local config file:** `~/.config/mailquilt/config.json` (`0600` permissions)

Commands:

- `mailquilt config show --json` — print resolved settings with API keys always redacted.
- `mailquilt config set --url <url> --org <org_...> --api-key "$MAILQUILT_API_KEY"` — save credentials locally.
- `mailquilt config unset <url|api-key|org>` — remove a stored setting.
- `mailquilt status --json` — check `/health` and optional API key access.
- `mailquilt whoami --json` — verify API key + Organization access and report Template/List counts.

## GitOps Template Sync (All 4 Formats)

Mailquilt Templates support four authoring formats: **`visual`**, **`mjml`**, **`html`**, and **`markdown`**, including multilingual `defaultLocale` and `localeVariants` sync.

Required scopes: `templates:read` (or `campaigns:read`) for list/pull; `templates:write` (or `campaigns:write`) for push/publish.

- `mailquilt templates list --json` — list Templates with format (`visual`, `mjml`, `html`, `markdown`), revision, and published version state.
- `mailquilt templates pull --dir ./mailquilt/templates --json` — pull Templates into Git-diffable folders plus `mailquilt-templates.lock.json` (pass `--id tpl_...` to refresh one Template).
- `mailquilt templates push --dir ./mailquilt/templates --dry-run --json` — preview creates, updates, and publishes without mutating remote state.
- `mailquilt templates push --dir ./mailquilt/templates --publish --note "Release copy" --json` — push edits with optimistic `expectedRevision` locking and optionally freeze a new immutable published version.

### Safety Rules for `templates push`

1. Always run `mailquilt templates push --dry-run --json` before mutating remote Templates.
2. Existing Templates always send `expectedRevision` by default. If `templates push` exits with **code `3`** (`409 TemplateRevisionConflict`), run `mailquilt templates pull` to reconcile remote edits instead of overwriting them.
3. Never pass `--force` to `templates push` without explicit human approval.

## Local Webhook Testing

- `mailquilt webhooks listen --port 4040 --host 127.0.0.1 --forward http://localhost:3001/webhooks --secret "$WEBHOOK_SECRET" --replay --json` Starts a local HTTP forwarder that verifies HMAC-SHA256 signatures, redacts sensitive headers in logs, and optionally exposes `POST /__mailquilt/replay`.
- `mailquilt webhooks trigger <event-type> --forward http://localhost:4040/webhooks --secret "$WEBHOOK_SECRET" --recipient test@example.com --json` Sends a signed synthetic test webhook event (`hard-bounce`, `soft-bounce`, `complaint`, or custom event type; pass `--payload <json>` to override the body).

## Exit Codes

| Code | Meaning                                                       |
| ---- | ------------------------------------------------------------- |
| `0`  | Success                                                       |
| `1`  | Runtime, network, auth, or API error                          |
| `2`  | Usage or validation error                                     |
| `3`  | Optimistic revision conflict (`409 TemplateRevisionConflict`) |
