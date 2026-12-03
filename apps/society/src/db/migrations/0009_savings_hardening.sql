-- Ordered migration 0009: request tokens make posting retries idempotent and
-- store the reason for an appended correction. Appended rows stay immutable.
ALTER TABLE saving_transactions ADD COLUMN request_id text;
ALTER TABLE saving_transactions ADD COLUMN reason text;
CREATE UNIQUE INDEX saving_transactions_account_request_unique
  ON saving_transactions (account_id, request_id)
  WHERE request_id IS NOT NULL;
