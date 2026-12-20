# Smoke test

One Playwright test that proves a deployment's pieces work together end to end: it sets up a fresh install, makes an Organization, connects Mailpit as an SMTP Provider Connection, adds `acme.example` as a Sending Domain, imports a Kit switcher export preserving Subscriptions, Tags, Opt-outs, and bounce/complaint Suppressions, builds a Segment targeting imported Contacts and sends a Campaign to it, publishes and triggers a Welcome Automation plus a click-triggered follow-up Automation via real click tracking, sends Transactional Messages through a scoped API key, and verifies every Contact's Mailpit inbox obeys consent, Opt-out, and Suppression rules. `acme.example` has no real DNS, so the app reads its records from `DEV_DNS_RECORDS` in `e2e/smoke.env`, a setting for development only. It holds no rules; those are tested in the packages (`docs/agents/testing.md`).

It runs against the Docker image in CI's `smoke` job.

## Docker

To run it locally, with Docker running:

```sh
docker compose -p mailquilt-smoke --env-file e2e/smoke.env -f compose.yaml -f compose.test.yaml down -v
docker compose -p mailquilt-smoke --env-file e2e/smoke.env -f compose.yaml -f compose.test.yaml up -d --build --wait
pnpm --filter e2e exec playwright install chromium
pnpm --filter e2e smoke
docker compose -p mailquilt-smoke --env-file e2e/smoke.env -f compose.yaml -f compose.test.yaml down -v
```

The test sets up the install, so it needs a fresh one each run: `down -v` drops the database, before the run as well as after, in case an earlier run stopped before cleaning up. `-p mailquilt-smoke` keeps that apart from any install you run from this checkout, whose database `down -v` would otherwise delete. The app is on http://localhost:3300 and Mailpit's inbox on http://localhost:8325 (`e2e/smoke.env`); set `MAILQUILT_URL` and `MAILPIT_URL` to point the test elsewhere.
