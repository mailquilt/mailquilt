# Mailquilt on PikaPods

[PikaPods](https://www.pikapods.com) runs open-source web applications as a single Docker container paired with a managed PostgreSQL database and persistent pod storage—an exact match for Mailquilt's single-container architecture ([ADR 0022](../../../docs/adr/0022-mailquilt-runs-on-docker-and-postgres-only.md), [ADR 0031](../../../docs/adr/0031-local-disk-image-storage-for-single-node-self-hosting.md)).

## Pod specification (`manifest.json`)

- **Image:** `ghcr.io/mailquilt/mailquilt` (default Bun 1.5 JIT, or `-aot` tags for 512 MB pods)
- **HTTP port:** `3000` with `GET /health` liveness/readiness probe
- **Non-root user:** uid `1000` / gid `1000` (`bun` in JIT, `mailquilt` in AOT)
- **Database:** PostgreSQL 18 via `DATABASE_URL` (automatic boot migrations behind an advisory lock)
- **Persistent storage:** Single volume mounted at `/var/lib/mailquilt/storage` (writable by uid `1000`); Mailquilt auto-detects the mountpoint and stores uploaded Template images there unless `S3_*` is configured
- **Graceful stop:** `90s` shutdown grace period for queue workers and buffered flushers

## Required pod environment variables

| Variable | Value |
| --- | --- |
| `APP_URL` | Your pod's exact `https://` origin |
| `AUTH_SECRET` | At least 32 random characters (`openssl rand -base64 32`) |
| `ENCRYPTION_KEYS` | `1:<32 random bytes in base64>` (`echo "1:$(openssl rand -base64 32)"`) |
| `DATABASE_URL` | PostgreSQL connection URL provided by the managed database |

See [`manifest.json`](manifest.json) for all optional environment variables (`CLIENT_IP_HEADER`, `S3_*`, OAuth, Turnstile, `DNS_SERVERS`, `EVENT_RETENTION_MONTHS`, `DISABLE_TELEMETRY`).

## Local parity check

To test the exact PikaPods container contract locally before deploying or submitting catalog updates:

```bash
cat <<EOF > .env
MAILQUILT_VERSION=0.10.0
APP_URL=http://localhost:3000
AUTH_SECRET=$(openssl rand -base64 32)
ENCRYPTION_KEYS=1:$(openssl rand -base64 32)
POSTGRES_PASSWORD=$(openssl rand -hex 32)
EOF
chmod 600 .env
docker compose --env-file .env -f infra/paas/pikapods/docker-compose.yml up -d
```

Full setup and operational notes live at [mailquilt.com/docs/self-hosting/pikapods](https://mailquilt.com/docs/self-hosting/pikapods).
