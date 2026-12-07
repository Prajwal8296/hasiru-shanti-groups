-- Ordered migration 0010: a share purchase is posted to the ledger; the
-- holding stores the voucher it created so registers and books reconcile.
ALTER TABLE share_holdings ADD COLUMN voucher_id uuid REFERENCES vouchers(id) ON DELETE RESTRICT;
