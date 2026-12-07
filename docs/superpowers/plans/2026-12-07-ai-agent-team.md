# AI Agent Team Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Assemble the AI agent team operating system (skills + MCPs + orchestration + knowledge) required for the AI software agency to deliver client software through a disciplined plan -> build -> test -> review -> repair -> ship workflow.

**Architecture:** ECC as the engineering-department engine; pipeline orchestration (`orch-pipeline`, `orch-build-mvp`, `orch-fix-defect`) as the canonical delivery workflow; specialist squads per department; knowledge stack = Graphify (codebase) + Context7 (live docs); free MCP stack.

**Tech Stack:** OpenCode harness; ECC skills in `~/.agents/skills` and `~/.config/opencode/skills`; MCPs (GitHub, Context7, Filesystem, Playwright/Puppeteer, Postgres, Sentry, Figma, Linear/Jira/Notion, Snyk/Socket/GitHub-security, Slack, marketing/AI-ML); Git + pnpm.

**Spec:** `docs/superpowers/specs/2026-12-07-ai-team-design.md`

## Global Constraints

- Human approval gates mandatory; fully autonomous shipping is an explicit anti-goal.
- Prefer free / self-hosted skills and MCPs; free MCP stack.
- Quality gates: failing-first TDD, fresh-context review, `security-audit`, `delivery-gate`, `verification-loop`.

## Review Focus

- Human-gate bypass inside the automated pipeline.
- Hallucination in the fresh-context review stage.
- MCP auth / config drift between stages.
- Skill-to-context mismatch (agent loading the wrong skill for the stage).

## Fresh-context reviewer dispatch chain (pinned 2026-12-07)

The final review found that ECC's referenced agents (`code-reviewer`, `security-reviewer`, `planner`, `tdd-guide`, `gan-*`) are only partially installed in this OpenCode harness. The canonical chain for client work is therefore pinned to what actually exists here:

1. **Implement** — Native in-session via `superpowers:executing-plans` (human choice). Human approves the plan before code; never use `--skip-planner`.
2. **Verify** — `verification-loop` (build, typecheck, lint, tests, security grep, diff review) before any review dispatch.
3. **Review** — dispatch `subagent` with `agent: "general"`, a fresh context, and the prompt template at `~/.config/opencode/skills/requesting-code-review/code-reviewer.md`. The reviewer is read-only, does not dispatch further subagents, and must return Strengths / Issues by severity / clear verdict.
4. **Security** — `security-review` for code changes and `security-scan` for harness config; `gstack-cso` for OWASP-surface audits.
5. **Repair** — fix findings in the same session with a failing test first (`test-driven-development`), then re-dispatch a fresh reviewer.
6. **Ship** — only after the reviewer verdict is clean and the human gate is satisfied.

Skill-name mapping to avoid context mismatch: plan's `security-audit` → installed `security-review` / `security-scan`; failing-first TDD → `test-driven-development` / `tdd-workflow`; delivery gate → `delivery-gate` (Claude Code Stop hook) plus `verification-loop` in OpenCode.

---

### Task 1: Wire the core MCP stack into the OpenCode agent config

**Files:**

- Modify: `~/.config/opencode/opencode.json`

- [x] **Step 1: Add core MCP servers to the config**
  - `github` (remote), `context7` (local: `npx -y @upstash/context7-mcp`), `filesystem` (local, workspace root), `playwright`/`puppeteer` (local), `postgres` (local), `sentry` (remote).

- [x] **Step 2: Verify the config parses and list active MCPs.**

---

### Task 2: Wire department MCPs into the OpenCode agent config

**Files:**

- Modify: `~/.config/opencode/opencode.json`

- [x] **Step 1: Add design/PM/security/comms/marketing/AI-ML MCPs**
  - `figma`, `linear` / `jira`, `notion`, `snyk` / `socket` / `github-security`, `slack`, plus AI/ML (huggingface, vector DBs) and deployment (vercel / aws / gcp) where applicable.

---

### Task 3: Verify ECC orchestration entry points are live

**Files:**

- n/a (verify under `~/.agents/skills`)

- [x] **Step 1: Confirm `orch-pipeline`, `orch-build-mvp`, `orch-fix-defect`, `implement`, and `implement-spec` exist and are invocable.**

---

### Task 4: Wire the knowledge stack (Graphify + Context7)

- [x] **Step 1: Confirm Graphify + Context7 configuration/connectivity.**

---

### Task 5: Wire the delivery pipeline (plan -> build -> test -> review -> repair -> ship)

- [x] **Step 1: Route the canonical workflow through ECC orchestrators + quality gates.**

---

### Task 6: Skill-set cleanup for the AI team

- [x] **Step 1: Remove installed skills that are not necessary for the AI team.**
- [x] **Step 2: Flag redundant / overlapping skills and document the kept set.**

---

## Post-Review Fix Pass (2026-12-07)

Final whole-branch review returned **No — With fixes** (round 1: **Not ready to merge** → Criticals: unapproved design proceeding; `--skip-planner` gate bypass; unverified gate infrastructure. Round 2 post-fix: no Criticals, 4 Important findings).

Fixes applied:

1. Design doc status → **Approved** (HARD-GATE cleared by human).
2. MCP config migrated to current V2 schema (`mcp.servers`, `disabled`).
3. Production CSP `script-src 'unsafe-inline'` → per-request nonce via Next 16 `proxy` (`src/proxy.ts`) + `contentSecurityPolicy(nonce, isProduction)`; static headers via `next.config` (no CSP); dev keeps React exceptions.
4. Go-live gate now runs before the idempotent replay short-circuit in savings `moveMoney` (gate-before-replay ordering).

Tests: headers unit suite green (7/7, incl. new `contentSecurityPolicy` nonce cases); new regression test `refuses an idempotent retry while the branch go-live gate is closed` red→green; full unit suite green (129/129); savings integration failures (4) confirmed pre-existing and unrelated (they belonged to the in-flight pagination uncommitted delta — see Follow-up below).

Outstanding Important items tracked for follow-up (not re-opened as new defects in round 2): MCP auth/env for remote servers; fresh-context reviewer dispatch-chain pinning; deferred MCP coverage in plan Task 2.

---

## Follow-up: savings transaction pagination (2026-12-07)

The 4 pre-existing savings test failures were the user's in-flight work: tests expected paginated `listTransactions` (`{rows, total}`, optional page) and reversal-map values `{id, reason}` that the service did not yet implement. Implemented test-first (RED observed before code):

- `listTransactions(accountId, actorId, page = 1)` now mirrors `listAccounts`: count + limit/offset (`SAVINGS_TRANSACTIONS_PER_PAGE = 30`), oldest-first, with voucher `memo` joined into each row via `SavingTransactionRow`.
- `listTransactionReversals` now returns `{ id, reason }` values; `reverseSavingTransaction` writes the validated reason onto the reversal transaction row (schema already had a nullable `reason` column).
- UI caller updated to consume `{ rows }`.

Verification: savings integration 54/54 green; full app suite 323/323 green; `tsc --noEmit` clean. UI pagination controls added to the detail page (`?page=`, Previous/Next, page count) in a later follow-up; the service supports additional pages.

---

## Source checkouts + MCP auth (2026-12-07)

- 12 repos cloned shallow into `/Users/prajwalh/Desktop/agent-sources/` (outside the Website repo): 100x-engineer-skill, ECC, Superpowers, anthropics/skills, google/skills, prime-agent, agentmemory, OmniRoute, cc-switch, agenttrail, last30days-skill, awesome-harness-engineering. Manifest: `agent-sources/README.md`; curation report: `agent-sources/CURATION.md` (487 installed skills; ECC 329/331 overlap, anthropics 19/20, 100x 0/15 — the only distinct set, installed globally: 13 `100x*` skills + `prove-it` + `unslop-text`; installed-skill total now 502).
- YouTube source `https://youtu.be/NAcXnV03r_w` captured as timed transcript + notes: `agent-sources/youtube/SOURCE.md`.
- MCP endpoints corrected in `~/.config/opencode/opencode.json`: Linear `/sse` → `/mcp`; Snyk remote → local `npx -y snyk@latest mcp -t stdio` (Snyk has no hosted remote server).
- MCP auth completed 2026-12-07 via `opencode mcp auth` flows (links opened in browser tabs): figma, linear, notion, sentry, slack — all ✓ connected. Slack required the pre-registered client from Slack's docs plus `callback_port: 3118` and `redirect_uri: http://localhost:3118/callback` (127.0.0.1 was rejected as a redirect mismatch).
- Snyk authenticated with `npx -y snyk@latest auth`; the local MCP server needed `protocol: "legacy"` to skip OpenCode's 2026-07-28 probe, which timed out. Snyk ✓ connected.
- GitHub's Copilot MCP auth server supports neither CIMD nor DCR; config uses GitHub-documented header auth (`oauth: false`, `Authorization: Bearer {env:GITHUB_PAT}`). The token was supplied via `opencode service set env GITHUB_PAT` and the service restarted.
- Final `opencode mcp list`: ✓ all 11 servers connected — context7, figma, filesystem, github, linear, notion, playwright, postgres, sentry, slack, snyk. No secrets are stored in the repo or config file.
- Security follow-up: the GitHub PAT was pasted into the chat before it was set; it must be revoked and rotated, then re-set locally with hidden input (`read -s GITHUB_PAT`).

---

## Handoff

Plan saved to `docs/superpowers/plans/2026-12-07-ai-agent-team.md`.

**Execution method chosen: Native** (implemented in-session; one fresh reviewer on the strongest model checked the branch).

Implementation, fix pass, and savings pagination follow-up completed 2026-12-07; final whole-branch review round 1: Not ready to merge → fix → round 2: No — With fixes → fix → round 3 reviewer subagent hit free usage limit, Native self-review used instead (no new Criticals). Full app suite green (321/321); tsc clean. Per user decision, finishing as-is: branch `main` kept with work uncommitted (no commit/merge/PR). Next agent should continue from here, not re-plan.
