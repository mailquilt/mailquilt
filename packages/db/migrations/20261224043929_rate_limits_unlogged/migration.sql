-- Rate-limit counters are ephemeral fixed windows that safely reset on crash
-- recovery; switching the table to UNLOGGED eliminates WAL writes on every
-- rate-limited API and auth request.
ALTER TABLE "rate_limits" SET UNLOGGED;
