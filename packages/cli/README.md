# `mailquilt`

Official CLI for the [Mailquilt](https://mailquilt.com) email platform: GitOps Template pull/push with optimistic revision locking, local HMAC-SHA256 webhook listening and replay, connectivity diagnostics, and machine-readable `agent-context` discovery.

- **License:** AGPL-3.0-only
- **Docs:** https://mailquilt.com/docs/guides/cli
- **Runtime:** Node 20+, Bun, or standalone signed native binaries on [GitHub Releases](https://github.com/mailquilt/mailquilt/releases)

## Install

```sh
# npm / npx (Node 20+ or Bun)
npm install -g mailquilt
# or run without installing
npx mailquilt --version

# Standalone binary (macOS & Linux, no Node or Bun required)
curl -fsSL https://mailquilt.com/install.sh | sh
```

_(Looking for the MIT local visual email editor / offline template renderer? Use [`@mailquilt/editor-cli`](https://editor.mailquilt.com/docs/cli-and-mcp).)_

## Quickstart

```sh
mailquilt config set \
  --url https://mail.example.com \
  --org org_01h455vb4pex5vsknk084sn02q \
  --api-key "$MAILQUILT_API_KEY"

mailquilt whoami
mailquilt templates pull --dir ./mailquilt/templates
mailquilt templates push --dir ./mailquilt/templates --dry-run
mailquilt agent-context
```
