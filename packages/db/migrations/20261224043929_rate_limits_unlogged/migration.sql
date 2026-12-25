-- No-op: rate_limits stays LOGGED so upgrades never rewrite the live table
-- under an ACCESS EXCLUSIVE lock.
SELECT 1;
