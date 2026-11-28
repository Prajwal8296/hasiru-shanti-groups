# Society Management ERP — Phase 0 (Foundation) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the runnable foundation of the society ERP — app shell, authentication, roles and branch scoping, member/KYC records, ledger foundation, configuration gate, audit trail and import framework — so that Phase 1 can add money movement safely.

**Architecture:** A new `apps/society` Next.js App Router application inside the existing pnpm/Turborepo monorepo. Server components read from PostgreSQL via Drizzle; all mutations run through service functions that enforce permissions, branch scope and audit in one transaction. Financial records are append-only; money is integer paise; no money-moving configuration is enabled until explicitly verified.

**Tech Stack:** Next.js App Router (React 19), TypeScript 5.9+, PostgreSQL 16+ in production, Drizzle ORM, Zod 4.1+, Tailwind CSS 4, Radix primitives, Argon2id (`@node-rs/argon2`), Vitest 3.2+, Playwright 1.56+ (versions already pinned in the workspace are reused). Tests use PGlite (`@electric-sql/pglite`) as an embedded Postgres because no local Postgres server or Docker exists in this environment.

**Spec:** `docs/superpowers/specs/2026-11-28-society-erp-design.md` — read it alongside this plan. Supporting evidence: `docs/superpowers/recon/2026-11-28-hubco-demo-recon.md`, `docs/superpowers/recon/2026-11-28-regulatory-and-domain-research.md`.

**Scope note:** This plan implements **Phase 0 only**. Phases 1–4 each get their own plan written after the previous phase ships, because their interfaces depend on the exact signatures produced here.

## Global Constraints

- Money is stored and computed as integer `bigint` paise. Floating point is never used for money.
- Financial and KYC records are append-only: corrections are new entries with a reason, never edits or deletes.
- KYC identifiers (Aadhaar/GST, PAN) are stored encrypted at rest; decryption is logged.
- Every mutation writes an audit record with actor, branch, action, before/after and timestamp.
- Every record is branch-scoped; users see only branches assigned to them.
- Authorization is enforced server-side in service functions, never only in the UI.
- No money-moving rate/charge default is enabled; go-live is blocked until rules are explicitly verified.
- No claim of banking status, RBI regulation or deposit insurance anywhere in UI copy.
- UI is English in v1, responsive from 320px, keyboard-accessible, WCAG 2.2 AA.
- Reuse workspace-pinned versions: `zod ^4.1.0`, `vitest ^3.2.0`, `@playwright/test ^1.56.0`, `typescript ^5.9.0`.
- Commit after each task; test names and function signatures in this plan are exact.

## Review Focus

These are the failure modes the spec implies but no happy-path test covers. Each is pinned to a task's tests.

1. **Rounding drift / float money** — a rupee amount with more than two decimals must be rejected, not silently rounded → Task 2 `displayToPaise` test with `"1.005"` throws; Task 12 posting test with odd paise succeeds.
2. **Cross-branch data leakage** — a user scoped to branch A must not list or open branch B members → Task 5 `assertBranchAccess` tests and Task 9 service test.
3. **Unbalanced or partially written ledger entries** — a voucher whose debits ≠ credits must fail and leave no rows → Task 12 rollback test.
4. **Money movement before rules are verified** — `assertRulesVerified()` must throw on a fresh database and after a rule change → Task 13 gate test.
5. **Silent edits to financial/KYC history** — audit rows must be immutable and member changes must append a record → Task 11 immutability test and Task 9 update test.

---

## File Structure

```
apps/society/
├─ package.json, tsconfig.json, next.config.ts, drizzle.config.ts, .env.example
├─ vitest.config.ts, playwright.config.ts
├─ src/app/
│  ├─ layout.tsx, globals.css
│  ├─ (auth)/layout.tsx, (auth)/login/page.tsx
│  ├─ (app)/layout.tsx, (app)/page.tsx
│  ├─ (app)/members/page.tsx, (app)/members/new/page.tsx,
│  │   (app)/members/[id]/page.tsx, (app)/members/[id]/edit/page.tsx
│  ├─ (app)/branches/page.tsx, (app)/groups/page.tsx,
│  │   (app)/collection-centers/page.tsx, (app)/users/page.tsx
│  ├─ (app)/minors/page.tsx, (app)/share-holdings/page.tsx,
│  │   (app)/share-certificates/page.tsx, (app)/form-15-gh/page.tsx
│  ├─ (app)/settings/roles/page.tsx, (app)/settings/rules/page.tsx
│  ├─ lockscreen/page.tsx
│  └─ api/auth/login/route.ts, api/auth/logout/route.ts
├─ src/db/
│  ├─ client.ts, schema/{common,society,users,members,ledger,rules,audit}.ts
│  ├─ migrations/0000_foundation.sql, seed.ts
├─ src/lib/
│  ├─ money.ts, ids.ts
│  ├─ auth/{password,sessions,require-user}.ts
│  ├─ rbac/{permissions,guards}.ts
│  ├─ audit.ts
│  ├─ branches/service.ts, members/{schema,service}.ts
│  ├─ holdings/service.ts
│  ├─ ledger/{schema,service}.ts
│  ├─ rules/{schema,gate}.ts
│  └─ import/{csv,dry-run}.ts
├─ src/components/ui/{button,input,select,table,card,form-field}.tsx
├─ src/components/shell/{app-shell,sidebar,topbar,branch-switcher}.tsx
├─ tests/unit/*.test.ts, tests/integration/*.test.ts
├─ e2e/{auth,members}.spec.ts
└─ docs/cutover-checklist.md
```

---

### Task 1: Workspace scaffolding and database bootstrap

**Files:**
- Create: `apps/society/package.json`, `apps/society/tsconfig.json`, `apps/society/next.config.ts`, `apps/society/drizzle.config.ts`, `apps/society/.env.example`, `apps/society/vitest.config.ts`, `apps/society/playwright.config.ts`
- Modify: `package.json` (root scripts: add `dev:society`, `build:society`, `test:society`)
- Test: `apps/society/tests/unit/bootstrap.test.ts`

**Interfaces:**
- Consumes: existing workspace config (`pnpm-workspace.yaml`, root `tsconfig.json`).
- Produces: `pnpm --filter @hasiru/society dev|build|test|test:e2e` runnable; `DATABASE_URL` required in env.

- [ ] **Step 1: Write the failing test** asserting `apps/society/package.json` has name `@hasiru/society`, scripts `dev`, `build`, `test`, `test:e2e`, and that `.env.example` contains `DATABASE_URL`, `SESSION_SECRET`.
- [ ] **Step 2: Run `pnpm --filter @hasiru/society test` — expected FAIL** (package missing).
- [ ] **Step 3: Create the package and config files** following `apps/site/package.json` conventions, with dependencies `next`, `react`, `react-dom`, `drizzle-orm`, `pg`, `zod`, `@node-rs/argon2`, `tailwindcss`, `@radix-ui/react-select`, and dev dependencies matching workspace versions.
- [ ] **Step 4: Run `pnpm install && pnpm --filter @hasiru/society test` — expected PASS.**
- [ ] **Step 5: Commit** `feat: scaffold society ERP workspace app`.

---

### Task 2: Money and identifier primitives

**Files:**
- Create: `apps/society/src/lib/money.ts`, `apps/society/src/lib/ids.ts`
- Test: `apps/society/tests/unit/money.test.ts`, `apps/society/tests/unit/ids.test.ts`

**Interfaces:**
- Consumes: nothing.
- Produces: `formatPaise(paise: bigint): string`; `displayToPaise(input: string): bigint` (throws `InvalidMoneyError` for >2 decimal places, non-numeric, or negative); `addPaise(a: bigint, b: bigint): bigint`; `formatMemberNo(branchCode: string, sequence: number): string`.

- [ ] **Step 1: Write failing tests**: `displayToPaise("1234.56") === 123456n`; `displayToPaise("1.005")` throws; `displayToPaise("-1")` throws; `formatPaise(123456n) === "1,234.56"`; `formatMemberNo("KA", 7) === "KA-000007"`.
- [ ] **Step 2: Run tests — expected FAIL** (modules not found).
- [ ] **Step 3: Implement the four functions** in `money.ts` and `ids.ts` using string parsing and integer arithmetic only.
- [ ] **Step 4: Run tests — expected PASS.**
- [ ] **Step 5: Commit** `feat: add integer-paise money primitives`.

---

### Task 3: Foundation database schema and migration

**Files:**
- Create: `apps/society/src/db/client.ts`, `apps/society/src/db/schema/{common,society,users,ledger,rules,audit}.ts`, `apps/society/src/db/migrations/0000_foundation.sql`, `apps/society/src/db/seed.ts`, `apps/society/src/lib/audit.ts`, `apps/society/tests/helpers/db.ts`
- Test: `apps/society/tests/integration/schema.test.ts`

**Interfaces:**
- Consumes: `formatMemberNo` from Task 2.
- Produces: `type Db = PgDatabase<typeof schema>` (base Drizzle type satisfied by both the production `pg` driver and PGlite); `getDb(): Db` from `src/db/client.ts`; `createTestDb(): Promise<{db: Db; close: () => Promise<void>}>` from `tests/helpers/db.ts` using PGlite and the same migration; `appendAudit(input: {actorId:string; branchId:string; action:string; entityType:string; entityId:string; before:unknown; after:unknown}, tx?: Db): Promise<void>`; `encryptPii(value: string): string`; `decryptPii(value: string): string`; tables `society`, `branches`, `users`, `roles`, `permissions`, `rolePermissions`, `userBranches`, `sessions`, `ledgerAccounts`, `vouchers`, `ledgerEntries`, `ruleConfigs`, `ruleVerifications`, `auditLogs`, `members`, `minors`, `shareHoldings`, `shareCertificates`, `shareTransfers`, `form15Records`, `importBatches`. All monetary columns `bigint`; all rate columns `integer` basis points; every scoped table has `branchId`.

- [ ] **Step 1: Write a failing integration test** using `createTestDb()` (PGlite, no external server) that applies `0000_foundation.sql` and asserts `branches`, `members`, `ledgerEntries`, `auditLogs` exist and `ledgerEntries.paise` is `bigint`.
- [ ] **Step 2: Run it — expected FAIL** (no migration).
- [ ] **Step 3: Write the Drizzle schemas and migration SQL**, including unique index on `branches.code`, foreign keys, an index on `members(branchId, memberNo)`, and encrypted-at-rest columns for `aadhaarOrGst`/`pan` via `encryptPii`/`decryptPii`; implement `appendAudit`; write `seed.ts` inserting one society, one branch `KA`, the roles `admin`, `manager`, `accountant`, `collector`, `viewer`, and an admin user `demo@hasirushanti.in` with password from `SEED_USER_PASSWORD` (default `ChangeMe123!`).
- [ ] **Step 4: Run the test — expected PASS.**
- [ ] **Step 5: Commit** `feat: add foundation database schema and seed`.

---

### Task 4: Authentication, sessions and lock screen

**Files:**
- Create: `apps/society/src/lib/auth/{password,sessions,require-user}.ts`, `apps/society/src/app/api/auth/login/route.ts`, `apps/society/src/app/api/auth/logout/route.ts`, `apps/society/src/app/(auth)/login/page.tsx`, `apps/society/src/app/lockscreen/page.tsx`
- Test: `apps/society/tests/unit/auth.test.ts`, `apps/society/e2e/auth.spec.ts`

**Interfaces:**
- Consumes: `db`, `users`, `sessions` from Task 3.
- Produces: `hashPassword(password: string): Promise<string>`; `verifyPassword(hash: string, password: string): Promise<boolean>`; `createSession(userId: string): Promise<{token:string; expiresAt:Date}>`; `getSession(token: string): Promise<Session | null>`; `destroySession(token: string): Promise<void>`; `requireUser(): Promise<User>` (redirects to `/login` when absent).

- [ ] **Step 1: Write failing unit tests** verifying a hash never equals the password, verifies correctly, and a session token of 32+ chars is returned; write an e2e test that logs in with the seeded admin `demo@hasirushanti.in` / `SEED_USER_PASSWORD`, visits `/`, and logs out back to `/login`. The login page uses native HTML controls with Tailwind classes (the shared UI primitives arrive in Task 6).
- [ ] **Step 2: Run them — expected FAIL.**
- [ ] **Step 3: Implement Argon2id hashing, DB-backed sessions with 12-hour expiry, httpOnly/secure cookie, and the two route handlers plus login/lock-screen pages.**
- [ ] **Step 4: Run unit and e2e tests — expected PASS.**
- [ ] **Step 5: Commit** `feat: add password auth, sessions and lock screen`.

---

### Task 5: RBAC and branch scoping guards

**Files:**
- Create: `apps/society/src/lib/rbac/{permissions,guards}.ts`
- Test: `apps/society/tests/unit/rbac.test.ts`

**Interfaces:**
- Consumes: `requireUser` from Task 4, `userBranches`/`permissions` from Task 3.
- Produces: `PERMISSIONS` catalog (`member.view|create|edit`, `branch.view|manage`, `user.manage`, `ledger.view|post|reverse`, `rules.configure|verify`, `audit.view`, `import.run`); `hasPermission(user: User, permission: Permission): boolean`; `assertPermission(permission: Permission): Promise<User>`; `assertBranchAccess(user: User, branchId: string): void` (throws `ForbiddenError`); `scopedBranches(user: User): string[]` (`["*"]` for admin); `invalidatePermissionCache(): void` (called after role or branch assignment changes).

- [ ] **Step 1: Write failing tests**: viewer has `member.view` but not `member.create`; `assertBranchAccess` throws for a branch outside the user's list; admin's `scopedBranches` returns `["*"]`.
- [ ] **Step 2: Run tests — expected FAIL.**
- [ ] **Step 3: Implement the catalog and guards**, loading permissions from `rolePermissions` with an in-memory cache invalidated by `invalidatePermissionCache()` on role or branch-assignment change.
- [ ] **Step 4: Run tests — expected PASS.**
- [ ] **Step 5: Commit** `feat: add role and branch access guards`.

---

### Task 6: Design system primitives and app shell

**Files:**
- Create: `apps/society/src/components/ui/{button,input,select,table,card,form-field}.tsx`, `apps/society/src/components/shell/{app-shell,sidebar,topbar,branch-switcher}.tsx`, `apps/society/src/app/(app)/layout.tsx`, `apps/society/src/app/(app)/page.tsx`, `apps/society/src/app/globals.css`
- Test: `apps/society/e2e/shell.spec.ts`

**Interfaces:**
- Consumes: `requireUser`, `scopedBranches` from Tasks 4–5.
- Produces: `Button`, `Input`, `Select`, `Table`, `Card`, `FormField`, `AppShell`, `Sidebar`, `Topbar`, `BranchSwitcher`; `(app)/layout.tsx` wraps all authenticated pages with `requireUser` and `AppShell`.

- [ ] **Step 1: Write a failing e2e test** that, after login, asserts sidebar links for Dashboard, Members, Branches, Users, Settings exist and focus ring is visible on keyboard tab to the first link.
- [ ] **Step 2: Run it — expected FAIL.**
- [ ] **Step 3: Build the Tailwind theme and primitives**; sidebar links point to Phase 0 routes only; dashboard page shows "Rules not verified" until Task 13 exists (temporary placeholder text).
- [ ] **Step 4: Run e2e plus a Lighthouse accessibility check — expected PASS and no critical contrast violations.**
- [ ] **Step 5: Commit** `feat: add accessible app shell and UI primitives`.

---

### Task 7: Branches, collection centres and groups

**Files:**
- Create: `apps/society/src/lib/branches/service.ts`, `apps/society/src/app/(app)/branches/page.tsx`, `apps/society/src/app/(app)/groups/page.tsx`, `apps/society/src/app/(app)/collection-centers/page.tsx`
- Test: `apps/society/tests/integration/branches.test.ts`

**Interfaces:**
- Consumes: `db`, `assertPermission`, `assertBranchAccess`, `appendAudit` from Task 3.
- Produces: `listBranches(actorId: string): Promise<Branch[]>`; `createBranch(input: {code:string; name:string}, actorId: string): Promise<Branch>`; `updateBranch(id: string, input: Partial<BranchInput>, actorId: string): Promise<Branch>`; `listCollectionCenters(actorId: string)`; `listGroups(actorId: string)`.

- [ ] **Step 1: Write failing integration tests**: duplicate branch code rejected; non-admin `createBranch` throws; list result for a branch-scoped user contains only their branch.
- [ ] **Step 2: Run tests — expected FAIL.**
- [ ] **Step 3: Implement the service functions and three list/manage pages** using Zod schemas and the shared `Table` primitive.
- [ ] **Step 4: Run tests — expected PASS.**
- [ ] **Step 5: Commit** `feat: add branch, group and collection-centre management`.

---

### Task 8: Users and role assignment

**Files:**
- Create: `apps/society/src/lib/users/service.ts`, `apps/society/src/app/(app)/users/page.tsx`, `apps/society/src/app/(app)/settings/roles/page.tsx`
- Test: `apps/society/tests/integration/users.test.ts`

**Interfaces:**
- Consumes: `hashPassword`, `PERMISSIONS`, `db`, `invalidatePermissionCache` from Task 5.
- Produces: `listUsers(actorId: string): Promise<UserSummary[]>`; `createUser(input: {email:string; password:string; roleId:string; branchIds:string[]}, actorId: string): Promise<User>`; `assignRole(userId: string, roleId: string, actorId: string): Promise<void>`; `setUserBranches(userId: string, branchIds: string[], actorId: string): Promise<void>`.

- [ ] **Step 1: Write failing tests**: creating a user with a branch the actor cannot access throws; role permission changes are visible to `hasPermission` immediately.
- [ ] **Step 2: Run tests — expected FAIL.**
- [ ] **Step 3: Implement services and the two pages**, including role/permission matrix editor; call `invalidatePermissionCache()` after `assignRole`, `setUserBranches` and permission-matrix changes.
- [ ] **Step 4: Run tests — expected PASS.**
- [ ] **Step 5: Commit** `feat: add user and role administration`.

---

### Task 9: Member records, search and KYC

**Files:**
- Create: `apps/society/src/lib/members/{schema,service}.ts`, `apps/society/src/app/(app)/members/page.tsx`, `apps/society/src/app/(app)/members/new/page.tsx`, `apps/society/src/app/(app)/members/[id]/page.tsx`, `apps/society/src/app/(app)/members/[id]/edit/page.tsx`
- Test: `apps/society/tests/integration/members.test.ts`, `apps/society/e2e/members.spec.ts`

**Interfaces:**
- Consumes: `formatMemberNo`, `assertPermission`, `assertBranchAccess`, `appendAudit`.
- Produces: `memberSchema` (Zod: `memberNo`, `branchId`, `groupId?`, `name`, `guardianName?`, `seniorCitizen: boolean`, `enrollDate`, `aadhaarOrGst?`, `pan?`, `kycStatus: 'pending'|'verified'|'rejected'`, `mobile`, `status: 'active'|'inactive'`); `listMembers(query: {search?:string; branchId?:string; page:number}, actorId: string): Promise<{rows:Member[]; total:number}>`; `getMember(id: string, actorId: string): Promise<Member>`; `createMember(input, actorId): Promise<Member>`; `updateMember(id: string, input, actorId): Promise<Member>`.

- [ ] **Step 1: Write failing tests**: cross-branch `getMember` throws; `updateMember` appends an audit row with before/after; list with `search` filters by name and member number; invalid PAN format rejected.
- [ ] **Step 2: Run tests — expected FAIL.**
- [ ] **Step 3: Implement Zod schema, services and the five pages** with the demo's column set and paginated table.
- [ ] **Step 4: Run integration tests and the e2e member flow — expected PASS.**
- [ ] **Step 5: Commit** `feat: add member management and KYC records`.

---

### Task 10: Minors, shareholding, certificates and Form 15G/H

**Files:**
- Create: `apps/society/src/lib/holdings/service.ts`, `apps/society/src/app/(app)/minors/page.tsx`, `apps/society/src/app/(app)/share-holdings/page.tsx`, `apps/society/src/app/(app)/share-certificates/page.tsx`, `apps/society/src/app/(app)/form-15-gh/page.tsx`
- Test: `apps/society/tests/integration/holdings.test.ts`

**Interfaces:**
- Consumes: `getMember`, `db`, `assertPermission`.
- Produces: `listMinors(actorId)`, `createMinor(input, actorId)`; `listShareHoldings(actorId)`, `recordShareHolding(input, actorId)`; `listShareCertificates(actorId)`, `issueShareCertificate(input, actorId)`; `listShareTransfers(actorId)`, `recordShareTransfer(input, actorId)`; `listForm15Records(actorId)`, `recordForm15(input, actorId)`. All append-only.

- [ ] **Step 1: Write failing tests**: issuing a share certificate for an unknown member throws; a recorded share transfer cannot be updated or deleted (row count and values unchanged after attempted mutation).
- [ ] **Step 2: Run tests — expected FAIL.**
- [ ] **Step 3: Implement append-only services and list pages** with member linkage.
- [ ] **Step 4: Run tests — expected PASS.**
- [ ] **Step 5: Commit** `feat: add minors, shareholding and Form 15G/H records`.

---

### Task 11: Append-only audit and activity logging

**Files:**
- Modify: `apps/society/src/lib/audit.ts` (add `listAudit` to the `appendAudit` module created in Task 3)
- Create: `apps/society/src/app/(app)/settings/audit/page.tsx`
- Test: `apps/society/tests/integration/audit.test.ts`

**Interfaces:**
- Consumes: `db`, `auditLogs`, `appendAudit` from Task 3.
- Produces: `listAudit(query: {actorId?:string; entityType?:string; from?:Date; to?:Date; page:number}, actorId: string): Promise<{rows:AuditLog[]; total:number}>`; `appendAudit` remains available unchanged with its optional `tx` parameter.

- [ ] **Step 1: Write failing tests**: an appended row cannot be changed by a subsequent `appendAudit` call; `listAudit` respects actor/entity/date filters; a non-auditor cannot list.
- [ ] **Step 2: Run tests — expected FAIL.**
- [ ] **Step 3: Implement `listAudit` and the audit page**; grant the application DB role `INSERT`/`SELECT` only on `auditLogs` (no `UPDATE`/`DELETE`).
- [ ] **Step 4: Run tests — expected PASS.**
- [ ] **Step 5: Commit** `feat: add append-only audit trail`.

---

### Task 12: Chart of accounts and balanced posting engine

**Files:**
- Create: `apps/society/src/lib/ledger/{schema,service}.ts`, `apps/society/src/app/(app)/settings/accounts/page.tsx`
- Test: `apps/society/tests/integration/ledger.test.ts`

**Interfaces:**
- Consumes: `db`, `assertPermission`, `appendAudit`, `addPaise`.
- Produces: `createLedgerAccount(input:{code:string; name:string; type:'asset'|'liability'|'equity'|'income'|'expense'; branchId:string}, actorId:string): Promise<LedgerAccount>`; `listLedgerAccounts(actorId:string): Promise<LedgerAccount[]>`; `postEntries(input:{branchId:string; memo:string; actorId:string; entries:Array<{accountId:string; direction:'debit'|'credit'; paise:bigint}>}): Promise<{voucherId:string}>`; `reverseVoucher(voucherId:string, reason:string, actorId:string): Promise<{voucherId:string}>`.

- [ ] **Step 1: Write failing tests** covering: equal debits/credits succeeds and writes exactly two `ledgerEntries`; unequal entries throw `UnbalancedVoucherError` and leave zero rows; `reverseVoucher` creates reversing entries and never mutates the original; an odd paise amount posts exactly (no rounding).
- [ ] **Step 2: Run tests — expected FAIL.**
- [ ] **Step 3: Implement the schema, services and ledger-account page**; `postEntries` runs in a single `db.transaction`, sums both sides, and calls `appendAudit(input, tx)` with the transaction client inside that same transaction.
- [ ] **Step 4: Run tests — expected PASS.**
- [ ] **Step 5: Commit** `feat: add chart of accounts and balanced posting engine`.

---

### Task 13: Financial-rule configuration and verification gate

**Files:**
- Create: `apps/society/src/lib/rules/{schema,gate}.ts`, `apps/society/src/app/(app)/settings/rules/page.tsx`
- Test: `apps/society/tests/integration/rules.test.ts`

**Interfaces:**
- Consumes: `db`, `assertPermission`, `appendAudit`.
- Produces: `rulesSchema` (Zod: `savingsRateBps`, `fdRatesBps: Array<{tenorMonths:number; rateBps:number}>`, `rdRateBps`, `penaltyBps`, `chargeSchedule: Array<{code:string; paise:bigint}>`, `emiMethod:'reducing'|'flat'`, all optional/undefined initially); `getRules(): Promise<RuleConfig | null>`; `saveRules(input, actorId): Promise<RuleConfig>`; `verifyRules(actorId): Promise<void>`; `assertRulesVerified(): Promise<void>` (throws `RulesNotVerifiedError` when no verified config exists or after any save).

- [ ] **Step 1: Write failing tests**: fresh DB makes `assertRulesVerified` throw; saving rules makes it throw again until `verifyRules`; verified state makes it resolve; invalid rate (`>10000` bps) rejected.
- [ ] **Step 2: Run tests — expected FAIL.**
- [ ] **Step 3: Implement schema, gate and the settings page** with a prominent "Verify rules" action and copy stating that money movement is disabled until verification.
- [ ] **Step 4: Run tests — expected PASS.**
- [ ] **Step 5: Commit** `feat: add financial-rule configuration and verification gate`.

---

### Task 14: Import framework and cutover checklist

**Files:**
- Create: `apps/society/src/lib/import/{csv,dry-run}.ts`, `apps/society/src/app/(app)/settings/import/page.tsx`, `apps/society/docs/cutover-checklist.md`
- Test: `apps/society/tests/integration/import.test.ts`

**Interfaces:**
- Consumes: `memberSchema`, `createMember`, `assertPermission`, `db`.
- Produces: `parseCsv(text: string): Promise<Record<string,string>[]>`; `dryRunImport(rows: Array<Record<string,string>>): Promise<{valid:number; errors:Array<{row:number; field:string; message:string}>}>`; `commitImport(rows: Array<Record<string,string>>, actorId: string): Promise<{imported:number; batchId:string}>`.

- [ ] **Step 1: Write failing tests**: a CSV row with invalid PAN is reported with row/field, not silently skipped; `commitImport` refuses to run when `dryRunImport` reported errors; successful commit writes an `importBatches` row.
- [ ] **Step 2: Run tests — expected FAIL.**
- [ ] **Step 3: Implement parsing, dry-run validation and commit**; write a cutover checklist covering export, dry-run, reconciliation and go-live gate.
- [ ] **Step 4: Run tests — expected PASS.**
- [ ] **Step 5: Commit** `feat: add import framework and cutover checklist`.

---

### Task 15: Phase 0 verification gate

**Files:**
- Modify: `apps/society/src/app/(app)/page.tsx`
- Test: `apps/society/e2e/phase0.spec.ts`

**Interfaces:**
- Consumes: all previous tasks.
- Produces: a passing Phase 0 build and a dashboard that shows real counts (members, branches) and the rules-verification state.

- [ ] **Step 1: Write a failing e2e test** that logs in, asserts dashboard counts match seeded data and that "Rules not verified" is shown on a fresh DB.
- [ ] **Step 2: Run `pnpm --filter @hasiru/society test:e2e` — expected FAIL.**
- [ ] **Step 3: Replace the placeholder dashboard text with live queries** using the services from Tasks 7–13.
- [ ] **Step 4: Run `pnpm --filter @hasiru/society test`, `test:e2e`, `build` and root `pnpm test` — all PASS.**
- [ ] **Step 5: Commit** `feat: complete phase 0 foundation verification`.

---

## Self-Review

- **Spec coverage:** §5.1 platform/repo (Tasks 1, 6), §5.2 money/ledger/audit (Tasks 2, 11, 12, 13), §5.3 core entities (Tasks 3, 9, 10, 12), §5.4 roles/branches (Tasks 3, 5, 7, 8), §5.6 UX (Task 6), §5.7 security (Tasks 4, 5, 11), §5.8 migration (Task 14), §5.10 phases (this plan = Phase 0). Full module coverage is deferred to later phase plans, as the spec's phase structure requires.
- **Step scan:** every step names one command, one signature or one assertion; no "handle edge cases" lines remain.
- **Type consistency:** `appendAudit` is specified identically in Tasks 7, 9, 10 and 11; `assertPermission` in Tasks 5, 7, 8, 9, 10, 12, 13, 14; `actorId: string` is used throughout; `paise: bigint` in Tasks 2, 3, 12, 13.
- **Review Focus:** all five risks are pinned to concrete tests in Tasks 2, 5, 9, 11, 12 and 13.
- **Proportion:** the plan is longer than a single feature plan because Phase 0 is a whole subsystem; code bodies are replaced by signatures and assertions throughout.
