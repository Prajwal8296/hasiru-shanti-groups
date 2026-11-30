-- Ordered migration 0005: savings schemes, member savings accounts and their
-- posted transactions. Money is integer paise (bigint); scheme rates are
-- integer basis points. Every row is branch-scoped; a correction is a new
-- reversal transaction, never an edit of the original row.

CREATE TYPE saving_transaction_type AS ENUM ('deposit', 'withdrawal', 'reversal');

CREATE TABLE saving_schemes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  society_id uuid NOT NULL REFERENCES society(id) ON DELETE RESTRICT,
  branch_id uuid NOT NULL REFERENCES branches(id) ON DELETE RESTRICT,
  code text NOT NULL,
  name text NOT NULL,
  rate_bps integer NOT NULL,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE saving_accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  branch_id uuid NOT NULL REFERENCES branches(id) ON DELETE RESTRICT,
  member_id uuid NOT NULL REFERENCES members(id) ON DELETE RESTRICT,
  scheme_id uuid NOT NULL REFERENCES saving_schemes(id) ON DELETE RESTRICT,
  account_no text NOT NULL,
  status text NOT NULL DEFAULT 'active',
  balance_paise bigint NOT NULL DEFAULT 0,
  opened_on date NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE saving_transactions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  branch_id uuid NOT NULL REFERENCES branches(id) ON DELETE RESTRICT,
  account_id uuid NOT NULL REFERENCES saving_accounts(id) ON DELETE RESTRICT,
  voucher_id uuid NOT NULL REFERENCES vouchers(id) ON DELETE RESTRICT,
  type saving_transaction_type NOT NULL,
  paise bigint NOT NULL,
  actor_id uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX saving_schemes_branch_code_unique ON saving_schemes (branch_id, code);
CREATE UNIQUE INDEX saving_accounts_branch_account_no_unique
  ON saving_accounts (branch_id, account_no);
CREATE INDEX saving_accounts_member_id_branch_id_idx
  ON saving_accounts (member_id, branch_id);
CREATE INDEX saving_transactions_account_id_created_at_idx
  ON saving_transactions (account_id, created_at);
