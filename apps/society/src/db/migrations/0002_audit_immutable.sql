-- Ordered migration 0002: the audit trail is append-only at the storage layer.
-- Services never update audit rows; this statement-level trigger rejects any
-- UPDATE/DELETE, including statements that would match zero rows. It mirrors
-- the guard in 0001_append_only.sql and is re-created here so a database that
-- already had the trigger before the migration ledger catches up cleanly.
DROP TRIGGER IF EXISTS audit_logs_append_only ON audit_logs;
CREATE TRIGGER audit_logs_append_only BEFORE UPDATE OR DELETE ON audit_logs
  FOR EACH STATEMENT EXECUTE FUNCTION reject_append_only_mutation();

-- The application connects with the DATABASE_URL role that runs migrations.
-- That role needs only to write and read audit rows: no UPDATE/DELETE grant.
-- The trigger remains authoritative for a table owner, whose implicit rights
-- cannot be revoked.
DO $$
BEGIN
  EXECUTE format('GRANT SELECT, INSERT ON audit_logs TO %I', current_user);
  EXECUTE format('REVOKE UPDATE, DELETE ON audit_logs FROM %I', current_user);
END
$$;
