-- Society ERP foundation schema. Applied verbatim by production migrations and
-- by tests/helpers/db.ts against PGlite. Money is integer paise (bigint); rates
-- are integer basis points; KYC identifiers are stored only as encrypted text.

CREATE TABLE society (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  short_name text,
  address text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE branches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  society_id uuid NOT NULL REFERENCES society(id) ON DELETE RESTRICT,
  code text NOT NULL,
  name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE "groups" (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  branch_id uuid NOT NULL REFERENCES branches(id) ON DELETE RESTRICT,
  code text,
  name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE collection_centers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  branch_id uuid NOT NULL REFERENCES branches(id) ON DELETE RESTRICT,
  code text,
  name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE roles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  description text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE permissions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  key text NOT NULL,
  description text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL,
  password_hash text NOT NULL,
  name text NOT NULL,
  role_id uuid NOT NULL REFERENCES roles(id) ON DELETE RESTRICT,
  is_active boolean NOT NULL DEFAULT true,
  last_login_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE role_permissions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  role_id uuid NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
  permission_id uuid NOT NULL REFERENCES permissions(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE user_branches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  branch_id uuid NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  token text NOT NULL,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE members (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  branch_id uuid NOT NULL REFERENCES branches(id) ON DELETE RESTRICT,
  member_no text NOT NULL,
  group_id uuid REFERENCES "groups"(id) ON DELETE SET NULL,
  name text NOT NULL,
  guardian_name text,
  senior_citizen boolean NOT NULL DEFAULT false,
  enroll_date date NOT NULL,
  aadhaar_or_gst text,
  pan text,
  kyc_status text NOT NULL DEFAULT 'pending',
  mobile text NOT NULL,
  status text NOT NULL DEFAULT 'active',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE minors (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  branch_id uuid NOT NULL REFERENCES branches(id) ON DELETE RESTRICT,
  member_id uuid NOT NULL REFERENCES members(id) ON DELETE RESTRICT,
  name text NOT NULL,
  date_of_birth date,
  relation text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE share_holdings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  branch_id uuid NOT NULL REFERENCES branches(id) ON DELETE RESTRICT,
  member_id uuid NOT NULL REFERENCES members(id) ON DELETE RESTRICT,
  shares integer NOT NULL,
  face_value_paise bigint NOT NULL,
  amount_paise bigint NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE share_certificates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  branch_id uuid NOT NULL REFERENCES branches(id) ON DELETE RESTRICT,
  member_id uuid NOT NULL REFERENCES members(id) ON DELETE RESTRICT,
  certificate_no text NOT NULL,
  shares integer NOT NULL,
  issued_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE share_transfers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  branch_id uuid NOT NULL REFERENCES branches(id) ON DELETE RESTRICT,
  from_member_id uuid NOT NULL REFERENCES members(id) ON DELETE RESTRICT,
  to_member_id uuid NOT NULL REFERENCES members(id) ON DELETE RESTRICT,
  shares integer NOT NULL,
  reason text,
  transferred_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE form15_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  branch_id uuid NOT NULL REFERENCES branches(id) ON DELETE RESTRICT,
  member_id uuid NOT NULL REFERENCES members(id) ON DELETE RESTRICT,
  financial_year text NOT NULL,
  form_type text NOT NULL,
  declared_amount_paise bigint,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE import_batches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  branch_id uuid NOT NULL REFERENCES branches(id) ON DELETE RESTRICT,
  file_name text,
  row_count integer NOT NULL DEFAULT 0,
  imported_count integer NOT NULL DEFAULT 0,
  error_count integer NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'completed',
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE ledger_accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  branch_id uuid NOT NULL REFERENCES branches(id) ON DELETE RESTRICT,
  code text NOT NULL,
  name text NOT NULL,
  type text NOT NULL,
  parent_id uuid REFERENCES ledger_accounts(id) ON DELETE SET NULL,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE vouchers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  branch_id uuid NOT NULL REFERENCES branches(id) ON DELETE RESTRICT,
  voucher_no text,
  memo text,
  actor_id uuid REFERENCES users(id) ON DELETE SET NULL,
  reversal_of uuid REFERENCES vouchers(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE ledger_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  branch_id uuid NOT NULL REFERENCES branches(id) ON DELETE RESTRICT,
  voucher_id uuid NOT NULL REFERENCES vouchers(id) ON DELETE RESTRICT,
  account_id uuid NOT NULL REFERENCES ledger_accounts(id) ON DELETE RESTRICT,
  direction text NOT NULL,
  paise bigint NOT NULL,
  memo text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE rule_configs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  branch_id uuid NOT NULL REFERENCES branches(id) ON DELETE RESTRICT,
  savings_rate_bps integer,
  fd_rates_bps jsonb,
  rd_rate_bps integer,
  penalty_bps integer,
  charge_schedule jsonb,
  emi_method text,
  verified_at timestamptz,
  verified_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  -- jsonb rate/charge amounts are decimal-digit strings, never JS numbers.
  CONSTRAINT rule_configs_fd_rates_bps_check CHECK (
    fd_rates_bps IS NULL
    OR (jsonb_typeof(fd_rates_bps) = 'array' AND NOT jsonb_path_exists(
      fd_rates_bps,
      '$[*] ? (@.tenorMonths.type() != "string" || !(@.tenorMonths like_regex "^[0-9]+$") || @.rateBps.type() != "string" || !(@.rateBps like_regex "^[0-9]+$"))'
    ))
  ),
  CONSTRAINT rule_configs_charge_schedule_check CHECK (
    charge_schedule IS NULL
    OR (jsonb_typeof(charge_schedule) = 'array' AND NOT jsonb_path_exists(
      charge_schedule,
      '$[*] ? (@.code.type() != "string" || @.paise.type() != "string" || !(@.paise like_regex "^[0-9]+$"))'
    ))
  )
);

CREATE TABLE rule_verifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  config_id uuid NOT NULL REFERENCES rule_configs(id) ON DELETE RESTRICT,
  branch_id uuid NOT NULL REFERENCES branches(id) ON DELETE RESTRICT,
  verified_by uuid REFERENCES users(id) ON DELETE SET NULL,
  verified_at timestamptz NOT NULL DEFAULT now(),
  notes text
);

CREATE TABLE audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  branch_id uuid NOT NULL REFERENCES branches(id) ON DELETE RESTRICT,
  actor_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  action text NOT NULL,
  entity_type text NOT NULL,
  entity_id text NOT NULL,
  before jsonb,
  after jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX roles_name_unique ON roles (name);
CREATE UNIQUE INDEX permissions_key_unique ON permissions (key);
CREATE UNIQUE INDEX users_email_unique ON users (email);
CREATE UNIQUE INDEX sessions_token_unique ON sessions (token);
CREATE UNIQUE INDEX branches_code_unique ON branches (code);
CREATE UNIQUE INDEX role_permissions_role_permission_idx ON role_permissions (role_id, permission_id);
CREATE UNIQUE INDEX user_branches_user_branch_idx ON user_branches (user_id, branch_id);
CREATE INDEX user_branches_branch_id_idx ON user_branches (branch_id);
CREATE UNIQUE INDEX members_branch_id_member_no_idx ON members (branch_id, member_no);
CREATE INDEX members_branch_id_idx ON members (branch_id);
CREATE INDEX ledger_accounts_branch_id_idx ON ledger_accounts (branch_id);
CREATE INDEX vouchers_branch_id_idx ON vouchers (branch_id);
CREATE INDEX ledger_entries_branch_voucher_idx ON ledger_entries (branch_id, voucher_id);
CREATE INDEX audit_logs_branch_created_idx ON audit_logs (branch_id, created_at);

-- Member subsidiaries, share records and declarations are append-only. Inserts
-- are allowed; rewriting or removing history is refused at the database level.
CREATE FUNCTION reject_append_only_mutation() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'append-only table % does not allow %', TG_TABLE_NAME, TG_OP;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER minors_append_only BEFORE UPDATE OR DELETE ON minors
  FOR EACH STATEMENT EXECUTE FUNCTION reject_append_only_mutation();
CREATE TRIGGER share_holdings_append_only BEFORE UPDATE OR DELETE ON share_holdings
  FOR EACH STATEMENT EXECUTE FUNCTION reject_append_only_mutation();
CREATE TRIGGER share_certificates_append_only BEFORE UPDATE OR DELETE ON share_certificates
  FOR EACH STATEMENT EXECUTE FUNCTION reject_append_only_mutation();
CREATE TRIGGER share_transfers_append_only BEFORE UPDATE OR DELETE ON share_transfers
  FOR EACH STATEMENT EXECUTE FUNCTION reject_append_only_mutation();
CREATE TRIGGER form15_records_append_only BEFORE UPDATE OR DELETE ON form15_records
  FOR EACH STATEMENT EXECUTE FUNCTION reject_append_only_mutation();
