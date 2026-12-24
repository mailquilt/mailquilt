# Campaigns dispatch in a bounded sliding window across priority queues

In P1, starting or resuming a Campaign inserted one `pg-boss` job upfront for every 100-recipient batch into a single queue processed sequentially (ADR 0014, ADR 0022). That works on a single-tenant self-host, but on multi-tenant Mailquilt Cloud—where Pro (1M/mo), Scale (10M/mo with priority send throughput), and Agency (10M/mo combined) share workers alongside Transactional Messages and Automations—a single 500,000-Contact Campaign inserts 5,000 FIFO jobs upfront and starves every smaller Organization and time-sensitive send behind it.

We replace upfront full-Campaign batch enqueueing with priority queues and sliding-window dispatch on Postgres + `pg-boss`:

1. **Four dedicated `pg-boss` queues with independent worker concurrency:**
   - `send-transactional` — highest priority (Transactional Messages and double opt-in confirmations)
   - `send-automation` — high priority (Automation Run advancement and Send Steps)
   - `send-campaign-scale` — priority Campaign lane (hosted Scale Plans)
   - `send-campaign` — standard Campaign lane (hosted Pro/Agency Plans and self-hosted installs)
2. **Bounded sliding-window Campaign dispatch.** `campaigns` tracks a `next_dispatch_batch` cursor (initialized when recipient batches are snapshotted). Starting or resuming a Campaign enqueues at most **4 in-flight batch jobs** on the standard lane (`send-campaign`) and **12 in-flight batch jobs** on the hosted Scale priority lane (`send-campaign-scale`) at once. When a batch finishes (and the Campaign is still `sending`), the worker atomically advances `next_dispatch_batch` and enqueues the next pending batch until all batches are dispatched.
3. **Pause, resume, and cancel semantics preserved.** Pausing stops in-flight batches before their next email (as in P1) and halts further window refills; resuming resets/scans remaining batches with queued or claimed recipients and refills up to the lane's dispatch window (`4` standard / `12` Scale) in-flight jobs; cancelling stops dispatch and leaves remaining recipients unsent.

## Considered Options

- **Keep upfront full-Campaign enqueueing and add Redis/BullMQ fair queues:** strong multi-tenant fairness at massive scale, but introduces Redis into Docker Compose and Coolify, violating ADR 0022 before measured Cloud load justifies it.
- **One `pg-boss` queue per Organization:** isolates tenants natively, but creates thousands of queues for `pg-boss` to poll and maintain, hurting Postgres throughput as tenant count grows.
- **Keep upfront enqueueing with only separate Scale vs. Pro queues:** isolates Scale from Pro, but one large Pro Campaign still starves every other Pro Organization and floods `pg-boss` with thousands of rows on Campaign start.

## Consequences

- Every active Organization on the same lane interleaves fairly (at most 4 queued batches per standard Campaign and 12 per Scale Campaign at any instant), eliminating noisy-neighbor starvation and upfront queue-insert spikes on 100k–1M+ Contact sends.
- Transactional Messages and Automations never wait behind bulk Campaigns.
- `campaigns` gains an expand-only `next_dispatch_batch` integer column, and the existing ADR 0014 rule (each batch acts under `asQueuedFor`, claims recipients at-most-once, and respects ADR 0018 `send_slots`) remains unchanged.
- Redis, batch-claim rewrites, and Organization-level Postgres sharding stay deferred until measured Cloud throughput requires them (see `docs/pricing-research.md`).
