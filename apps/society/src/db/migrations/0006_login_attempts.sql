-- Ordered migration 0006: database-backed sign-in throttling. Every failed
-- password attempt is recorded by normalized email and source IP so a locked
-- account or a shared address cannot be guessed at without limit. Rows are
-- pruned after 24 hours; the login window itself is 15 minutes.

CREATE TABLE login_attempts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL,
  ip text,
  failed_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX login_attempts_email_failed_at_idx ON login_attempts (email, failed_at);
CREATE INDEX login_attempts_ip_failed_at_idx ON login_attempts (ip, failed_at) WHERE ip IS NOT NULL;
