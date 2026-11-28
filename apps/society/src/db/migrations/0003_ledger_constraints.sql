-- Ordered migration 0003: ledger identifiers are unique and posted history is
-- append-only. Corrections are reversals, never edits or deletions of a
-- voucher or one of its entries. The service maps unique violations to a
-- friendly duplicate error; the index closes the check-then-insert race.
CREATE UNIQUE INDEX IF NOT EXISTS vouchers_voucher_no_unique
  ON vouchers (voucher_no);
CREATE UNIQUE INDEX IF NOT EXISTS ledger_accounts_branch_code_unique
  ON ledger_accounts (branch_id, code);
-- One original voucher may have at most one reversal, even under concurrency.
-- This partial index also serves the lookup by reversal_of.
CREATE UNIQUE INDEX IF NOT EXISTS vouchers_reversal_of_unique
  ON vouchers (reversal_of) WHERE reversal_of IS NOT NULL;

-- Statement-level triggers reject UPDATE/DELETE, including statements that
-- match zero rows. They share the guard installed by 0001_append_only.sql.
DROP TRIGGER IF EXISTS vouchers_append_only ON vouchers;
CREATE TRIGGER vouchers_append_only BEFORE UPDATE OR DELETE ON vouchers
  FOR EACH STATEMENT EXECUTE FUNCTION reject_append_only_mutation();
DROP TRIGGER IF EXISTS ledger_entries_append_only ON ledger_entries;
CREATE TRIGGER ledger_entries_append_only BEFORE UPDATE OR DELETE ON ledger_entries
  FOR EACH STATEMENT EXECUTE FUNCTION reject_append_only_mutation();
