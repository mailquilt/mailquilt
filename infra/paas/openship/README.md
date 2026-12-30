# Mailquilt on Openship

[Openship](https://github.com/oblien/openship) installs multi-container open-source apps from a single JSON definition ([`mailquilt.json`](mailquilt.json)) conforming to `https://openship.io/app.schema.json`.

## What the template provisions

- **Mailquilt (`mailquilt`):** `ghcr.io/mailquilt/mailquilt:0.10.0` on port `3000` (default host port `8227`), `GET /health` probe, `90s` shutdown grace period, and persistent local disk image storage at `/var/lib/mailquilt/storage`.
- **PostgreSQL 18 (`mailquilt-db`):** pinned `postgres:18.7-alpine` digest with `max_connections=200`, `work_mem=16MB`, `pg_isready` health check, persistent volume at `/var/lib/postgresql`, and internal-only TCP access (`allowedModes: ["internal"]`).
- **Automatic secret generation:** Openship generates 32-byte hex secrets (`generate: "secret"`) for `POSTGRES_PASSWORD`, `AUTH_SECRET`, and `ENCRYPTION_KEY_HEX` and encrypts them via `secretEnv`. On boot, `mailquilt`'s `commandArgv` validates `ENCRYPTION_KEY_HEX` and derives `ENCRYPTION_KEYS=1:<32-byte-base64>` automatically (unless you set an explicit `ENCRYPTION_KEYS` override in Settings for key rotation), then `exec`s `bun apps/server/dist/main.mjs`.
- **Reverse proxy & HTTPS:** `APP_URL` resolves from `{{publicUrl:mailquilt}}` and `CLIENT_IP_HEADER` defaults to `X-Real-IP` to match Openship's OpenResty edge.

## Install as a custom app today

In your Openship dashboard, open **Apps → Add a custom app** and upload [`mailquilt.json`](mailquilt.json) — or upload it over the API:

```bash
curl -X POST https://your-openship-host/api/apps/custom \
  -H "Authorization: Bearer $OPENSHIP_TOKEN" \
  -H "Content-Type: application/json" \
  --data @infra/paas/openship/mailquilt.json
```

When installing, pick **Domain** routing (a custom HTTPS domain or an Openship `*.opsh.io` domain). Browsers drop Mailquilt's `Secure` sign-in cookie over plain HTTP off `localhost`.

## Upstream catalog submission (`oblien/openship`)

`mailquilt.json` matches Openship's curated catalog schema (`packages/core/src/apps/schema.ts`, `minEngine: "0.9.0"`, unused host port `8227`):

1. Copy `infra/paas/openship/mailquilt.json` to `packages/core/src/apps/catalog/mailquilt.json` in `oblien/openship`.
2. Add the Mailquilt SVG mark to `apps/dashboard/public/app-logos/mailquilt.svg` and `apps/web/public/app-logos/mailquilt.svg` and register `"mailquilt"` in `packages/ui`'s `BRAND_LOGO` map.
3. Run `cd packages/core && bun scripts/gen-catalog.ts && bunx vitest run src/apps/catalog.test.ts`.

Full deployment and operational notes live at [mailquilt.com/docs/self-hosting/openship](https://mailquilt.com/docs/self-hosting/openship).
