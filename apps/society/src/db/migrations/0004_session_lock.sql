-- Ordered migration 0004: a locked session stays authenticated, but every
-- application route must bounce back to the lock screen until that same
-- session is unlocked with the current user's password. The flag lives on the
-- session rather than the user so a second device stays signed in.

ALTER TABLE sessions ADD COLUMN locked_at timestamptz;
ALTER TABLE sessions ADD COLUMN locked_by uuid REFERENCES users(id) ON DELETE SET NULL;

CREATE INDEX sessions_locked_user_idx ON sessions (user_id) WHERE locked_at IS NOT NULL;
