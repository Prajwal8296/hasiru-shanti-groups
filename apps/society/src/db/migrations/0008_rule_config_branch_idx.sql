-- Ordered migration 0008: index the branch-scoped latest-config lookup used by the per-branch rules gate.

CREATE INDEX rule_configs_branch_updated_idx ON rule_configs (branch_id, updated_at DESC, created_at DESC, id DESC);
