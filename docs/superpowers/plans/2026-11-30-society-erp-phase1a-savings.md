# Society ERP Phase 1A — Savings Accounts and Transactions Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add the first runnable slice of Phase 1 — savings schemes, member savings accounts, and audited deposit/withdrawal transactions that post balanced ledger entries atomically.

**Architecture:** Extend `apps/society` with new tables in a new ordered migration, service functions that re-authorize the actor from the DB, and a transaction-scoped posting seam in the Phase 0 ledger. Every money movement checks the branch-aware rules gate, posts a double-entry voucher, and updates the cached account balance in the same transaction. Later Phase 1 plans (term deposits, collections, passbooks) build on these interfaces.

**Tech Stack:** Next.js 16 App Router, TypeScript 5.9+, PostgreSQL 16+ via Drizzle, PGlite for tests, Zod 4, Tailwind 4, Vitest 3, Playwright 1. Reuse all Phase 0 patterns and components.

**Spec:** `docs/superpowers/specs/2026-11-28-society-erp-design.md` (Phase 1, §5.5). Foundation: `docs/superpowers/plans/2026-11-28-society-erp-phase0.md`.

**Scope note:** This plan covers **savings only**. FD/MIS, RD/DD, calculators, daily collections, passbooks and charges get their own plans afterwards.

## Global Constraints

- Money is integer `bigint` paise everywhere; floating point is never used.
- Every record is branch-scoped; users see only assigned branches. Admin has `["*"]`.
- Authorization is re-derived server-side on every service call; never trust browser-supplied identity.
- Every mutation writes an audit row with actor, branch, action, before/after, inside the same transaction.
- Financial records are append-only; corrections are reversals, never edits/deletes.
- No money movement without a verified rules gate: call `assertRulesVerifiedInTx(tx, branchId)`.
- New DDL goes ONLY in new ordered migration files (`0005_*.sql`); never edit applied files 0000–0004.
- Browser e2e specs skip explicitly when `DATABASE_URL` is unset; a skip is not a pass.
- English UI, responsive from 320px, WCAG 2.2 AA. No banking/RBI/deposit-insurance claims.
- Commit after each task; exact names and signatures below are binding.

## Review Focus

- **Fractional paise input** — `displayToPaise("1.005")` throws; money helpers already tested. New tests must use odd paise amounts end-to-end.
- **Partial writes / unbalanced postings** — deposit/withdraw must leave zero rows if gate, permission, or balance validation fails.
- **Negative balance** — withdrawal beyond balance must be refused with no voucher, no balance change, no audit row.
- **Gate bypass** — money movement must not be possible on a fresh DB or after a rules save.
- **Cross-branch leakage** — a collector scoped to KA must not open/see/transact on an MH account.

---

## File Structure

```
apps/society/
├─ src/db/migrations/0005_savings.sql
├─ src/db/schema/savings.ts
├─ src/lib/savings/{schema,service}.ts
├─ src/lib/ledger/service.ts                       # add postEntriesInTx seam
├─ src/lib/rbac/permissions.ts                     # add savings permissions
├─ src/db/seed.ts                                  # grants for new permissions
├─ src/app/(app)/savings/schemes/page.tsx
├─ src/app/(app)/savings/accounts/page.tsx
├─ src/app/(app)/savings/accounts/new/page.tsx
├─ src/app/(app)/savings/accounts/[id]/page.tsx
├─ src/components/shell/sidebar.tsx                # add savings links
├─ tests/integration/savings.test.ts
├─ tests/integration/ledger.test.ts                # seam tests
└─ e2e/savings.spec.ts
```

---

### Task 1: Savings permissions and seeded grants

**Files:**
- Modify: `apps/society/src/lib/rbac/permissions.ts`, `apps/society/src/db/seed.ts`
- Test: `apps/society/tests/unit/rbac.test.ts`, `apps/society/tests/integration/schema.test.ts`

**Interfaces:**
- Produces: `PERMISSIONS.SAVINGS_VIEW = 'savings.view'`, `SAVINGS_OPEN = 'savings.open'`, `SAVINGS_TRANSACT = 'savings.transact'`, `SAVINGS_REVERSE = 'savings.reverse'`; seeded grants: admin all, manager/accountant view+open+transact, collector view+transact, viewer view.

- [ ] **Step 1: Write failing tests** asserting the four keys exist and each seeded role has exactly the grants above; run to RED.
- [ ] **Step 2: Add the keys to the `PERMISSIONS` catalog and `DEFAULT_ROLE_PERMISSIONS`, and extend `seedPermissionMatrix`** so a fresh DB is fully configured; keep the admin-matrix protection intact. Also seed, for every seeded branch, two ledger accounts with exact codes `CASH` (asset) and `SAVINGS_LIABILITY` (liability); Task 6 resolves them by `(branchId, code)`.
- [ ] **Step 3: Run focused RBAC and schema tests — GREEN; run full `pnpm test`.**
- [ ] **Step 4: Commit** `feat: add savings permissions and seeded grants`.

---

### Task 2: Savings schema and ordered migration

**Files:**
- Create: `apps/society/src/db/schema/savings.ts`, `apps/society/src/db/migrations/0005_savings.sql`
- Modify: `apps/society/src/db/schema/index.ts`, `apps/society/tests/helpers/db.ts` (ensure it picks up the new file automatically via ordered runner)
- Test: `apps/society/tests/integration/schema.test.ts`

**Interfaces:**
- Produces tables: `savingSchemes` (`id`, `societyId`, `branchId`, `code`, `name`, `rateBps` integer, `isActive`, timestamps) with unique `(branchId, code)`; `savingAccounts` (`id`, `branchId`, `memberId`, `schemeId`, `accountNo`, `status`, `balancePaise bigint`, `openedOn`, timestamps) with unique `(branchId, accountNo)` and index `(memberId, branchId)`; `savingTransactions` (`id`, `branchId`, `accountId`, `voucherId`, `type` enum `'deposit'|'withdrawal'|'reversal'`, `paise bigint`, `actorId`, timestamps) with index `(accountId, createdAt)`.

- [ ] **Step 1: Write a failing PGlite test** applying all ordered migrations and asserting the three tables, bigint columns, unique indexes and FKs to `members`, `branches`, `vouchers`.
- [ ] **Step 2: Write `0005_savings.sql` and the Drizzle schema**, both consistent (no drift); export from the schema barrel.
- [ ] **Step 3: Run the test — GREEN; full `pnpm test`.**
- [ ] **Step 4: Commit** `feat: add savings schema and ordered migration`.

---

### Task 3: Scheme management

**Files:**
- Create: `apps/society/src/lib/savings/service.ts` (scheme functions), `apps/society/src/app/(app)/savings/schemes/page.tsx`
- Test: `apps/society/tests/integration/savings.test.ts`

**Interfaces:**
- Produces: `createScheme(input:{branchId:string; code:string; name:string; rateBps:number}, actorId:string): Promise<SavingScheme>`; `listSchemes(actorId:string): Promise<SavingScheme[]>`; Zod `schemeSchema` with integer `rateBps` in `0..10000`.

- [ ] **Step 1: Write failing tests**: non-admin create denied; duplicate code rejected; scoped actor sees only own branch schemes; audit row written on create.
- [ ] **Step 2: Implement services and the schemes page** with the shared `Table`/`FormField` primitives.
- [ ] **Step 3: Run focused and full suite — GREEN.**
- [ ] **Step 4: Commit** `feat: add savings scheme management`.

---

### Task 4: Account opening and listing

**Files:**
- Modify: `apps/society/src/lib/savings/service.ts`; Create: `apps/society/src/app/(app)/savings/accounts/page.tsx`, `apps/society/src/app/(app)/savings/accounts/new/page.tsx`
- Test: `apps/society/tests/integration/savings.test.ts`

**Interfaces:**
- Produces: `openAccount(input:{branchId:string; memberId:string; schemeId:string}, actorId:string): Promise<SavingAccount>`; `listAccounts(query:{memberId?:string; page:number}, actorId:string): Promise<{rows:SavingAccount[]; total:number}>`; `getAccount(id:string, actorId:string): Promise<SavingAccount>`. Account numbers use `formatMemberNo`-style branch-prefixed sequence with a DB unique constraint; opening balance is `0n`.

- [ ] **Step 1: Write failing tests**: unknown/out-of-scope member and scheme rejected without writes; account number generated per branch; scoped list hides other branches; audit row written; opening balance is `0n`.
- [ ] **Step 2: Implement services and the two pages**, re-authorizing the actor and checking `getMember` branch scope.
- [ ] **Step 3: Run focused and full suite — GREEN.**
- [ ] **Step 4: Commit** `feat: add savings account opening and listing`.

---

### Task 5: Transaction-scoped posting seam in the ledger

**Files:**
- Modify: `apps/society/src/lib/ledger/service.ts`
- Test: `apps/society/tests/integration/ledger.test.ts`

**Interfaces:**
- Produces: `postEntriesInTx(tx: Db, input:{branchId:string; memo:string; actorId:string; entries:Array<{accountId:string; direction:'debit'|'credit'; paise:bigint}>}): Promise<{voucherId:string}>` and `reverseVoucherInTx(tx: Db, voucherId:string, reason:string, actorId:string): Promise<{voucherId:string}>`. `postEntries` and `reverseVoucher` must delegate to them so behavior stays identical. The gate check stays with the caller (Tasks 6 and 7).

- [ ] **Step 1: Write failing tests**: two calls inside one outer transaction both commit; an error in the outer transaction rolls back both vouchers and their audit rows; unbalanced input throws with no rows.
- [ ] **Step 2: Extract the existing body into `postEntriesInTx` and have `postEntries` wrap it in `db.transaction`.**
- [ ] **Step 3: Run focused and full suite — GREEN; verify no Phase 0 ledger test regressed.**
- [ ] **Step 4: Commit** `feat: add transaction-scoped ledger posting seam`.

---

### Task 6: Deposit and withdrawal with gate, ledger and balance

**Files:**
- Modify: `apps/society/src/lib/savings/service.ts`
- Test: `apps/society/tests/integration/savings.test.ts`

**Interfaces:**
- Produces: `deposit(input:{accountId:string; paise:bigint; memo?:string}, actorId:string): Promise<{transactionId:string; balancePaise:bigint}>`; `withdraw(input:{accountId:string; paise:bigint; memo?:string}, actorId:string): Promise<{transactionId:string; balancePaise:bigint}>`; `InsufficientBalanceError`; `AccountClosedError`. Both must, inside ONE transaction: call `assertRulesVerifiedInTx(tx, account.branchId)`, check `savings.transact`, check positive paise, check account status active, for withdrawal check balance, call `postEntriesInTx` (cash/bank debit ↔ member savings credit, reversed for withdrawal), insert `savingTransactions`, update `balancePaise`, append audit.

- [ ] **Step 1: Write failing tests**: fresh DB deposit throws gate error with zero rows; verified rules allow deposit and balance increases; odd paise exact; withdrawal beyond balance throws `InsufficientBalanceError` with zero rows; cross-branch actor denied; audit row written; ledger voucher balances.
- [ ] **Step 2: Implement both services** using the Phase 0 ledger account codes seeded for cash and member savings liability (add those seed rows in Task 1 if missing).
- [ ] **Step 3: Run focused and full suite — GREEN.**
- [ ] **Step 4: Commit** `feat: add savings deposit and withdrawal transactions`.

---

### Task 7: Transaction listing, reversal and account detail UI

**Files:**
- Modify: `apps/society/src/lib/savings/service.ts`; Create: `apps/society/src/app/(app)/savings/accounts/[id]/page.tsx`, `apps/society/e2e/savings.spec.ts`
- Test: `apps/society/tests/integration/savings.test.ts`

**Interfaces:**
- Produces: `listTransactions(accountId:string, actorId:string): Promise<SavingTransaction[]>`; `reverseSavingTransaction(transactionId:string, reason:string, actorId:string): Promise<{transactionId:string}>`. It must use the Task 5 `reverseVoucherInTx` inside one outer transaction that also appends the reversal row and restores `balancePaise`; original rows are never mutated. Detail page shows balance, transaction table and deposit/withdraw forms.

- [ ] **Step 1: Write failing tests**: reversal restores balance, creates a reversal voucher, and does not mutate original rows; non-reverser denied; second reversal rejected.
- [ ] **Step 2: Implement services and the detail page**; add the e2e spec with an explicit `DATABASE_URL` skip guard.
- [ ] **Step 3: Run focused and full suite — GREEN; `pnpm build:society` clean.**
- [ ] **Step 4: Commit** `feat: add savings transaction history, reversal and detail page`.

---

### Task 8: Navigation and Phase 1A verification gate

**Files:**
- Modify: `apps/society/src/components/shell/sidebar.tsx`, `apps/society/src/app/(app)/page.tsx`
- Test: `apps/society/e2e/savings.spec.ts`, `apps/society/tests/integration/savings.test.ts`

**Interfaces:**
- Produces: sidebar links for Savings schemes and Savings accounts; dashboard shows savings account count derived from `listAccounts` with the session-derived actor.

- [ ] **Step 1: Write a failing reconciliation test**: for each account, `balancePaise` equals the sum of its voucher entries' signed paise (credits − debits for a liability account).
- [ ] **Step 2: Add the reconciliation assertion as a service helper used by the dashboard test only (no production auto-repair), add nav links and live count.**
- [ ] **Step 3: Run focused tests, e2e (honest skip), build and full `pnpm test` — report each result exactly.**
- [ ] **Step 4: Commit** `feat: complete phase 1A savings verification`.

---

## Self-Review

- **Spec coverage:** §5.5 Phase 1 savings schemes/accounts and transactions are covered by Tasks 1–8; term deposits, collections, passbooks and charges are explicitly deferred to later plans, as the phase structure requires.
- **Step scan:** each step names one command, one signature or one assertion; no open-ended directives.
- **Type consistency:** `Db` is the base Drizzle type from Phase 0; `assertRulesVerifiedInTx(tx, branchId)` from Phase 0; `postEntriesInTx(tx, input)` introduced in Task 5 and consumed in Task 6; `actorId: string` throughout; all amounts `bigint` paise.
- **Review Focus:** fractional paise, atomicity, negative balance, gate bypass and cross-branch access each have a task with tests (Tasks 2, 5, 6).
- **Proportion:** signatures and assertions dominate; no full function bodies are transcribed.
