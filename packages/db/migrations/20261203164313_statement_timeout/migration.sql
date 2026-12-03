-- Hand-written: Drizzle can't declare role settings. Scoped to this database
-- so other databases on the same Postgres server keep theirs. Setting it on
-- the role means every pool connecting as it — Node, pg-boss and Hyperdrive —
-- enforces the timeout without startup parameters, which transaction poolers
-- don't reliably pass through.
DO $$
BEGIN
	EXECUTE format(
		'ALTER ROLE %I IN DATABASE %I SET statement_timeout = %L',
		current_user,
		current_database(),
		'30s'
	);
END
$$;
