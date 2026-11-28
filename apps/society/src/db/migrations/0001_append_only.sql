-- Ordered migration 0001: append-only guards and certificate uniqueness.
-- Member subsidiaries, share records and declarations are append-only. Inserts
-- are allowed; rewriting or removing history is refused at the database level.
-- Statement-level triggers also reject mutations that match zero rows.
CREATE OR REPLACE FUNCTION reject_append_only_mutation() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'append-only table % does not allow %', TG_TABLE_NAME, TG_OP;
END;
$$ LANGUAGE plpgsql;

-- Idempotent DDL also lets a database that pre-dates the migration ledger
-- (and already has these triggers) catch up without a manual clean-up step.
DROP TRIGGER IF EXISTS minors_append_only ON minors;
CREATE TRIGGER minors_append_only BEFORE UPDATE OR DELETE ON minors
  FOR EACH STATEMENT EXECUTE FUNCTION reject_append_only_mutation();
DROP TRIGGER IF EXISTS share_holdings_append_only ON share_holdings;
CREATE TRIGGER share_holdings_append_only BEFORE UPDATE OR DELETE ON share_holdings
  FOR EACH STATEMENT EXECUTE FUNCTION reject_append_only_mutation();
DROP TRIGGER IF EXISTS share_certificates_append_only ON share_certificates;
CREATE TRIGGER share_certificates_append_only BEFORE UPDATE OR DELETE ON share_certificates
  FOR EACH STATEMENT EXECUTE FUNCTION reject_append_only_mutation();
DROP TRIGGER IF EXISTS share_transfers_append_only ON share_transfers;
CREATE TRIGGER share_transfers_append_only BEFORE UPDATE OR DELETE ON share_transfers
  FOR EACH STATEMENT EXECUTE FUNCTION reject_append_only_mutation();
DROP TRIGGER IF EXISTS form15_records_append_only ON form15_records;
CREATE TRIGGER form15_records_append_only BEFORE UPDATE OR DELETE ON form15_records
  FOR EACH STATEMENT EXECUTE FUNCTION reject_append_only_mutation();

-- The service checks for a friendly duplicate error; this index closes the
-- race between the check and the insert on an append-only table.
CREATE UNIQUE INDEX IF NOT EXISTS share_certificates_certificate_no_unique
  ON share_certificates (certificate_no);
