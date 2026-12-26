-- Up Migration
-- Durable operator attribution for security_events.
--
-- Operator containment previously recorded only the target account in
-- security_events; the operator id and revoked-session count existed
-- solely in a transient application log line. These nullable columns
-- make that attribution part of the append-only audit row:
--   actor_user_id  account that performed the action, when it differs
--                  from the subject in user_id
--   event_count    aggregate count for the action (sessions revoked)
-- Ordinary self-account events leave both NULL. No foreign keys, for
-- the same reason user_id has none: audit evidence must neither block
-- nor be deleted by account deletion. The deletion trigger below
-- strips either identifier when its account is deleted, while kind,
-- timestamp, and aggregate count remain until retention purge.
--
-- No GRANT statements by repo convention. The runtime role's existing
-- table-level SELECT, INSERT on security_events covers the new
-- columns; it still has no UPDATE or DELETE.
ALTER TABLE security_events
    ADD COLUMN actor_user_id INTEGER
        CHECK (actor_user_id IS NULL OR actor_user_id > 0),
    ADD COLUMN event_count INTEGER
        CHECK (event_count IS NULL OR event_count >= 0);

CREATE INDEX security_events_actor_created_idx
    ON security_events (actor_user_id, created_at)
    WHERE actor_user_id IS NOT NULL;

-- Replace the account-deletion anonymization trigger function from
-- 20261218000000 so deleting either the subject or the actor strips
-- that account's identifier from the row in the same transaction.
-- Still trigger-only: EXECUTE remains revoked from PUBLIC and no
-- runtime grant is added, so the app role cannot anonymize arbitrary
-- ids.
CREATE OR REPLACE FUNCTION anonymize_deleted_user_security_events()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    UPDATE security_events
    SET user_id = CASE WHEN user_id = OLD.id THEN NULL ELSE user_id END,
        actor_user_id = CASE
            WHEN actor_user_id = OLD.id THEN NULL
            ELSE actor_user_id
        END
    WHERE user_id = OLD.id OR actor_user_id = OLD.id;
    RETURN OLD;
END;
$$;
REVOKE ALL ON FUNCTION anonymize_deleted_user_security_events() FROM PUBLIC;
-- Down Migration
-- Restore the subject-only anonymization function, then drop the
-- attribution columns. Rolling back discards actor/count values
-- recorded since the Up migration; export them first if they must be
-- preserved as incident evidence.
CREATE OR REPLACE FUNCTION anonymize_deleted_user_security_events()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    UPDATE security_events SET user_id = NULL WHERE user_id = OLD.id;
    RETURN OLD;
END;
$$;
REVOKE ALL ON FUNCTION anonymize_deleted_user_security_events() FROM PUBLIC;
DROP INDEX security_events_actor_created_idx;
ALTER TABLE security_events
    DROP COLUMN event_count,
    DROP COLUMN actor_user_id;
