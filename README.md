# Mailquilt

Mailquilt is an open-source email platform for newsletters, automations and transactional email. It provides the interface and logic; every email is delivered through a sending service you connect yourself, such as your own SMTP server.

It runs fully on Cloudflare or anywhere Docker runs, from the same code.

## Status

Mailquilt isn't released yet. P1, the first release, is being built; [ROADMAP.md](ROADMAP.md) lists what it includes.

What works today, on Docker and on Cloudflare:

- First-run setup, which creates the instance admin. Sign-up is invite-only by default.
- Sign-up and sign-in with email and password, with email verification. On Cloudflare, account emails aren't sent yet, so only the instance admin, verified at setup, can sign in there.
- Organizations, each with its own Contacts, Lists, Provider Connections and Campaigns.
- Adding Contacts and Lists.
- SMTP Provider Connections, with a test email.
- Sending a Campaign to several Lists, leaving out others, in the background.

Unsubscribe links, Suppressions, scheduling, templates, imports and the other P1 features are still to come, so don't send to real audiences yet.

## Deploy to Cloudflare

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/mailquilt/mailquilt)

The button clones the repository into your GitHub account and reads [wrangler.jsonc](wrangler.jsonc) to provision the Worker (with static dashboard assets), Cloudflare Queue (`mailquilt`), R2 bucket (`mailquilt-storage`), Cron Triggers (`* * * * *` and `0 3 * * *`), and Hyperdrive (`HYPERDRIVE`) against your Postgres database (such as Neon or Supabase).

During setup:

1. Enter your Postgres connection string for **HYPERDRIVE**, set the Workers Builds **Deploy command** to `pnpm run deploy`, and add the same direct Postgres connection string as a `DATABASE_URL` build secret under Workers Builds (**Settings → Build → Build variables and secrets**) so `pnpm run deploy` applies migrations before deploying the Worker. If your external Postgres role lacks `CREATE` on the database, have a database owner or superuser run `CREATE EXTENSION IF NOT EXISTS pg_trgm;` once before the first deploy (an already-installed extension is left unchanged).
2. Set `APP_URL` to your Worker's `https://` URL, and enter `AUTH_SECRET` (`openssl rand -base64 32`) and `ENCRYPTION_KEYS` (`echo "1:$(openssl rand -base64 32)"`) when prompted.
3. Turn off Hyperdrive's query cache (`wrangler hyperdrive update <id> --caching-disabled`) so sends and sign-outs never read cached rows.

## Run it with Docker

You need Docker with Compose. [compose.yaml](compose.yaml) runs the published multi-arch (`linux/amd64`, `linux/arm64`) non-root image from GHCR alongside Postgres.

Download [compose.yaml](compose.yaml) and create a `.env` file next to it:

```sh
# Pin a release tag such as 0.1.0 in production (defaults to latest)
MAILQUILT_VERSION=latest
# At least 32 random characters: openssl rand -base64 32
AUTH_SECRET=
# A key number and 32 random bytes in base64: echo "1:$(openssl rand -base64 32)"
ENCRYPTION_KEYS=
# Letters and digits only: openssl rand -hex 32
POSTGRES_PASSWORD=
# Where you'll open Mailquilt: http://localhost:3000 to try it on your own machine.
APP_URL=http://localhost:3000
```

On a server, set `APP_URL` to an `https` address instead, such as `https://mail.example.com`, and put a reverse proxy in front that serves it over HTTPS and forwards to the app's port (3000, or `PORT`). Compose doesn't provide one; Coolify does. Browsers drop the sign-in cookie over plain http anywhere but localhost.

Then start it:

```sh
docker compose up -d
```

Open `APP_URL` and follow the first-run setup. The header of [compose.yaml](compose.yaml) explains every setting, including the optional ones.

### Deploy with Coolify

Use [compose.coolify.yaml](compose.coolify.yaml) in Coolify (paste it into a **Docker Compose Empty** resource, or connect this repository with `compose.coolify.yaml` as the compose file path). Before the first deploy, assign a custom `https://` domain to the `mailquilt` service in Coolify so `APP_URL` is HTTPS — without a configured wildcard domain, Coolify generates an `http://…sslip.io` URL and browsers drop Mailquilt's Secure sign-in cookies over plain HTTP. Coolify's magic variables route your domain to port 3000 and generate `AUTH_SECRET`, `ENCRYPTION_KEYS` (32 random bytes in base64), and the Postgres password on first deploy.

Set `CLIENT_IP_HEADER` to `X-Real-IP` behind Coolify's Traefik proxy, or `CF-Connecting-IP` if Cloudflare proxies in front of it.

### Verify a release

Each tagged release publishes multi-arch images to `ghcr.io/mailquilt/mailquilt` with BuildKit OCI SBOM/provenance attestations, keyless [Cosign](https://docs.sigstore.dev/cosign/system_config/installation/) signatures, and per-architecture SPDX SBOMs (`mailquilt-<tag>-linux-{amd64,arm64}.spdx.json` with `.sigstore.json` bundles and `SHA256SUMS`) on the GitHub Release.

Verify an image digest:

```sh
cosign verify \
  --certificate-identity-regexp='^https://github\.com/mailquilt/mailquilt/\.github/workflows/release\.yml@refs/tags/v' \
  --certificate-oidc-issuer='https://token.actions.githubusercontent.com' \
  ghcr.io/mailquilt/mailquilt@sha256:<digest>
```

Verify a platform image's signed SPDX SBOM attestation:

```sh
cosign verify-attestation \
  --type spdxjson \
  --certificate-identity-regexp='^https://github\.com/mailquilt/mailquilt/\.github/workflows/release\.yml@refs/tags/v' \
  --certificate-oidc-issuer='https://token.actions.githubusercontent.com' \
  ghcr.io/mailquilt/mailquilt@sha256:<platform-digest>
```

## Learn more

- [GLOSSARY.md](GLOSSARY.md): the terms Mailquilt uses, such as Organization, Contact and Provider Connection
- [docs/architecture.md](docs/architecture.md): how it's built
- [docs/security.md](docs/security.md): the threat model and its controls
- [CONTRIBUTING.md](CONTRIBUTING.md): setting up the repo and opening a pull request
- [SECURITY.md](SECURITY.md): reporting a vulnerability privately

## License

Mailquilt's core is licensed under the [GNU Affero General Public License v3.0](LICENSE). Contributors sign a [Contributor License Agreement](CLA.md).
