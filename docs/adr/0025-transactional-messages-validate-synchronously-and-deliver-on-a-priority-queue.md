# Transactional Messages validate synchronously and deliver on a high-priority queue with cached Sending Domain checks

Mailquilt's public Transactional Messages API (`POST /api/organizations/:organizationId/transactional/send`) serves application-triggered single-recipient emails—password resets, receipts, alerts—that expect fast API responses and reliable delivery through the Organization's own Provider Connection. Delivering synchronously inside the HTTP handler would couple caller latency and availability to slow SMTP handshakes, Provider rate-limit slots (ADR 0018), and transient 429/503 retries; meanwhile running a live DNS lookup on every request (as ADR 0020 does once per Campaign) would hammer DNS resolvers at high transactional throughput.

We split Transactional Messages into synchronous validation and asynchronous high-priority delivery under five rules:

1. **Synchronous validation, `202 Accepted` queue handoff.** The API validates the request schema, checks any optional `Idempotency-Key` (scoped per Organization for 24 hours), resolves the Template and merge variables, verifies the Organization is active and not suspended, checks `hard-bounce`, `soft-bounce`, and `complaint` Suppressions, verifies the Sending Domain, records the `transactional_messages` row (`trx_…`), and enqueues a job onto the dedicated high-priority `send-transactional` `pg-boss` queue in one transaction before returning `202 Accepted` with the `trx_…` ID. Callers inspect final delivery status via `GET /api/organizations/:organizationId/transactional/:messageId` and browse history via `GET /api/organizations/:organizationId/transactional` (ADR 0008 newest-first cursor-paged listing with `search`, `status`, and `templateId` filters).
2. **Cached Sending Domain DNS checks (15-minute TTL).** Rather than running live DNS queries on every single Transactional Message (ADR 0020 stays live per Campaign start/schedule), Transactional Messages check the Sending Domain's latest verified DNS check when it is younger than 15 minutes, falling back to a live `Dns` lookup (and updating `sending_domains.last_check`) on cache miss or expiry. DKIM and DMARC remain mandatory before acceptance.
3. **Dedicated default Provider Connection.** `provider_connections` gains `default_for_transactional` (at most one per Organization, matching `default_for_campaigns`), with an optional per-request `providerConnectionId` override. Delivery goes through `sendThrough` (ADR 0015) and honors `send_slots` throttling (ADR 0018).
4. **Transactional consent boundary.** Transactional Messages accept any valid `to` email address without creating a marketing Contact, ignore List Subscriptions, Opt-outs, and `manual`/`unsubscribed` Suppressions, omit `List-Unsubscribe` headers and marketing footers, and block only `hard-bounce`, `soft-bounce`, and `complaint` Suppressions.
5. **Feedback loop.** Each accepted send stores `provider_message_id` on `transactional_messages` so SES SNS bounce and complaint webhooks (ADR 0019) match Transactional Messages and apply the same Suppression rules without touching Campaign totals.

## Considered Options

- **Send synchronously inside the HTTP handler (`200 OK` with `providerMessageId`):** familiar from Resend and Postmark, which operate their own pooled sending APIs, but unsafe when customers bring arbitrary SMTP relays or rate-limited SES accounts—a slow relay or `send_slots` wait stalls HTTP workers, times out callers, and leaves no clean retry path for transient 429/503 responses.
- **Run live DNS checks on every Transactional Message (literal ADR 0020):** guarantees zero stale-DNS window, but generates redundant DNS lookups per email under bursts and turns brief resolver hiccups into API failures for auth/receipt traffic.
- **Skip Sending Domain checks for Transactional Messages:** avoids DNS latency, but allows misconfigured or unauthenticated domains to damage sender reputation silently.

## Consequences

- Public API callers receive `202 Accepted` with `trx_…` and poll (or use future P2b outbound webhooks) for terminal delivery status rather than receiving `providerMessageId` synchronously.
- Sending Domain DNS revocations take up to 15 minutes to block new Transactional Messages, whereas Campaigns still verify DNS live at send and schedule time (ADR 0020).
- `transactional_messages` participates in SES bounce/complaint feedback matching alongside `campaign_recipients` and `confirmation_deliveries`.
