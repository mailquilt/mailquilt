# Databases, migrations, data pipelines, and ML

Use `Find` to trigger investigation and `Clear` to avoid false alarms. Flag broad legacy-table schema redesigns only when they cause concrete correctness, performance, or migration failures.

## Queries, ORM & indexing

- **Missing FK / composite index & wrong column order:** *Find:* frequent `WHERE`/`JOIN`/`ORDER BY` or foreign-key columns without an index matching the leading equality-then-range prefix. *Clear:* small lookup table (<1k rows) or intentional sequential batch scan.
- **Non-sargable predicates:** *Find:* functions/casts on indexed columns (`WHERE LOWER(email) = ...`, `YEAR(created_at) = ...`, string-vs-int implicit casts) defeating B-tree indexes. *Clear:* matching expression/functional index exists in schema.
- **N+1 queries & fat `SELECT *`:** *Find:* ORM lazy-load or DB query inside a loop over query results; `SELECT *` loading large JSONB/TEXT/BLOB columns in list endpoints. *Clear:* eager `JOIN`/preload, batched `IN (...)` / `DataLoader`, or explicit column projection.
- **Unbounded pagination & unstable ordering:** *Find:* deep `OFFSET` pagination on growing tables, `SELECT` without `LIMIT` on user-facing endpoints, or `LIMIT` without a deterministic `ORDER BY` tie-breaker (`id`). *Clear:* keyset/cursor pagination or capped internal query.
- **SQL `NULL` traps (`UNIQUE` & `NOT IN`):** *Find:* nullable columns in `UNIQUE` constraints assuming only one `NULL` is allowed (`NULL != NULL` in SQL unless `NULLS NOT DISTINCT`/partial index); `NOT IN (SELECT nullable_col ...)` silently returning 0 rows if any row is `NULL`. *Clear:* `NOT NULL` constraint, `NOT EXISTS`, or `NULLS NOT DISTINCT`.
- **Joins & aggregation fan-out:** *Find:* multi-table `JOIN` multiplying rows before `SUM`/`COUNT` without deduplication; `INNER JOIN` silently dropping optional rows; `AVG`/`COUNT(col)` skewed by `NULL`. *Clear:* pre-aggregated subquery/CTE or verified 1:1 key.

## Concurrency, transactions & connections

- **Check-then-act, write-skew & lost update:** *Find:* app-level `SELECT` check followed by `INSERT`/`UPDATE` without a DB `UNIQUE` constraint + `ON CONFLICT`, `SELECT ... FOR UPDATE`, or optimistic `version` check; cross-row invariants (e.g., quota/balance/slot limits) relying on `READ COMMITTED` snapshots without `SERIALIZABLE` or advisory/parent-row locks. *Clear:* enforced by DB constraint, row/parent lock, or single-writer serialized worker.
- **RLS session bleed & soft-delete uniqueness:** *Find:* Postgres RLS using `SET app.tenant_id` (session-scoped) instead of `SET LOCAL` (transaction-scoped) over PgBouncer/pooled connections, leaking tenant context across requests; soft-delete tables putting `UNIQUE(email)` without `WHERE deleted_at IS NULL` (blocking re-creation) or omitting `deleted_at IS NULL` on sibling queries. *Clear:* `SET LOCAL` inside transaction and partial unique index matching active-row predicates.
- **Locks held across external I/O:** *Find:* open DB transaction wrapping outbound HTTP, webhook, queue, or LLM calls (exhausts pool and holds row locks). *Clear:* transactional outbox pattern or external call moved outside the transaction.
- **Connection pool & missing timeouts:** *Find:* per-request client creation instead of shared pool, or missing statement/lock/idle-in-transaction timeouts on web paths. *Clear:* pooled client with explicit timeouts configured.
- **Unsafe bulk writes:** *Find:* unbounded `DELETE`/`UPDATE` locking huge tables in one transaction, or multi-tenant `UPDATE`/`DELETE` omitting `tenant_id` in `WHERE`. *Clear:* batched chunked writes with explicit tenant predicate.

## Migrations, money, time & pipelines

- **Lock-blocking DDL & deploy order:** *Find:* `CREATE INDEX` without `CONCURRENTLY`, `ADD CONSTRAINT` without `NOT VALID`, `ALTER COLUMN TYPE`, missing `lock_timeout` on hot-table migrations, or non-null column without default breaking zero-downtime rolling deploys (old code vs. new schema). *Clear:* empty/new table, offline maintenance window, or expand-and-contract migration with `lock_timeout`.
- **Non-idempotent backfills & pipelines:** *Find:* backfill/ETL jobs that corrupt or duplicate data on rerun, fail on late/out-of-order events, or silently drop columns on upstream schema drift. *Clear:* idempotent upsert with checkpointing and schema validation.
- **Money & time representation:** *Find:* binary `FLOAT`/`DOUBLE` storing currency/money; naive timestamps (`TIMESTAMP` without TZ) mixed across timezones or DST boundaries. *Clear:* integer minor units / `NUMERIC`/`DECIMAL` and UTC `TIMESTAMPTZ`.
- **ML leakage & split mismatch:** *Find:* scalers/encoders/imputers fit on full dataset before train/test split, random splits on time-series/per-user data, or training-vs-serving preprocessing drift. *Clear:* pipeline fit strictly on training fold with matched serving transform.
