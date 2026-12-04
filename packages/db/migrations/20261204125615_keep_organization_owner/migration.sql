-- Hand-written: Drizzle can't declare triggers. Keeps every existing
-- Organization with at least one owner on every delete or update of `members`,
-- including `ON DELETE CASCADE` from `users`. Locking the `organizations` row
-- serializes concurrent deletions or demotions of the last two owners, and
-- `NOT FOUND` lets `DELETE FROM organizations` cascade cleanly.
CREATE FUNCTION ensure_organization_has_owner()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
	IF TG_OP = 'UPDATE'
		AND NEW.role = 'owner'
		AND NEW.organization_id = OLD.organization_id
	THEN
		RETURN NULL;
	END IF;

	PERFORM 1
	FROM organizations
	WHERE id = OLD.organization_id
	FOR UPDATE;

	IF NOT FOUND THEN
		RETURN NULL;
	END IF;

	IF NOT EXISTS (
		SELECT 1
		FROM members
		WHERE organization_id = OLD.organization_id
			AND role = 'owner'
	) THEN
		RAISE EXCEPTION 'Organization % must keep at least one owner', OLD.organization_id
			USING ERRCODE = 'check_violation',
				CONSTRAINT = 'members_last_owner_required';
	END IF;

	RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER members_ensure_organization_has_owner
AFTER DELETE OR UPDATE OF role, organization_id ON members
FOR EACH ROW
WHEN (OLD.role = 'owner')
EXECUTE FUNCTION ensure_organization_has_owner();
