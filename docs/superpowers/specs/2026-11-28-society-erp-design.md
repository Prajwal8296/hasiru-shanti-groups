# Society Management ERP — Design

**Status:** Draft for approval · **Date:** 2026-11-28
**Working directory:** `/Users/prajwalh/Desktop/Website` (existing pnpm/Turborepo monorepo, currently the Hasiru Shanti Groups public website)
**Target system studied:** `https://society.hubco.in` — "SOCIETY DEMO" v6.1, a commercial Ruby-on-Rails cooperative-society ERP. Demo credentials were supplied and used for reconnaissance.
**Evidence:** full route inventory and screenshot are in `docs/superpowers/recon/2026-11-28-hubco-demo-recon.md` (with `hubco-dashboard.jpeg`). Web research resolving the open questions is in `docs/superpowers/recon/2026-11-28-regulatory-and-domain-research.md`. No server source, schema or business-rule constants were obtainable.

---

## 1. Intent and why

Build a **full-fledged, self-owned society management system** that the society can actually run its operations on, replacing dependence on the Hubco demo/product. The system must cover the breadth of the Hubco feature set, but with a **modern, user-friendly UI/UX** rather than a copy of its 2018-era AdminLTE interface.

This is **not a visual clone**. Hubco is proprietary; there is no public git repository or client-side source to reuse. Its behavior was mapped by logging into the demo and inventorying ~250 routes. The design below re-derives the *workflows and domain model* from those observations and rebuilds them cleanly.

The reason for building it: the society needs reliable day-to-day operations (members, deposits, loans, accounting, statutory reporting) with full control over its own data, and a UI its staff can use without extensive training.

---

## 2. Goals

- Cover the full Hubco module set in phases, ending with a system the society can run in production.
- Modern, accessible, mobile-friendly staff UI: clear information hierarchy, consistent tables/forms, actionable dashboard, minimal training.
- Financial correctness: integer minor-unit money, double-entry ledger, transactional mutations, append-only audit trail.
- Multi-branch, multi-role operation with approvals and branch scoping.
- Self-hosted data with exports, backups, and no dependency on a vendor's SaaS.
- Structurally ready for member self-service and integrations later.

## Non-goals (v1)

- Pixel-perfect reproduction of Hubco's look, branding or code.
- Real-time payments/UPI, e-NACH, BBPS, CKYC, credit bureau, e-signing, insurance or SMS gateways **unless** the society already has vendor accounts and API keys (see open questions). These modules will be designed for, but gated on real credentials.
- A member-facing mobile app or public member portal in v1.
- Any claim of being a bank or of deposit insurance.

## Anti-goals (what would make this a failure)

- Money stored as floating point, silent rounding, or unreversible edits to financial records.
- One shared login / no role separation between collector, accountant and manager.
- Branch data leaking across branches without explicit scope.
- A "modern" UI that hides critical actions behind hidden menus or unreadable low-contrast tables.
- Building all 40 modules shallowly and none of them reliably enough to run the society on.

---

## 3. Constraints

- **Scale:** Hubco exposes ~250 routes across 40+ modules. v1 target is the full set, delivered in runnable phases.
- **Domain:** Indian cooperative credit society — savings, FD/MIS, RD/DD, share capital, four loan products (business, loan-against-deposit, property/mortgage, gold), commission/associate network, and statutory reports (NDH-3/4, CRAR, NPA, GST, Form G, IND-AS amortisation).
- **Team/repo:** existing monorepo is TypeScript (Astro site, Sanity Studio, pnpm + Turborepo). No Ruby in the repo today.
- **Data:** unknown whether live society data exists in Hubco and can be exported (open question).
- **Trust:** this handles real member money and KYC; security and audit are correctness requirements, not features.

---

## 4. Approaches considered

| Approach | Trade-off | Verdict |
|---|---|---|
| **1. Greenfield modern rebuild** — Next.js + TypeScript + PostgreSQL/Drizzle, React/Tailwind, phased delivery | One language end-to-end, clean modern UX, full ownership, phased path to every module. Large effort; business rules must be re-derived and confirmed with the society. | **Chosen by the user.** |
| **2. Extend an open-source SACCO base** (e.g. `open-sacco`, Django + React) | Faster first runnable version for generic members/savings/loans, but its model does not fit Indian co-op specifics (FD/MIS/RD/DD, shares, NDH reports) and adds a second language. | Rejected. |
| **3. Rails + Hotwire replica** | Closest to Hubco's architecture and proven for ledger apps, but introduces Ruby to a TS workspace and still needs a separate modern-UI effort. | Rejected. |

---

## 5. Decided design

### 5.1 Platform and repository

- **Next.js (App Router) + TypeScript**, React server components for data-heavy screens, client components only for interactive widgets.
- **PostgreSQL 16+** with **Drizzle ORM** and Zod validation. All schema/migrations in-repo.
- **Tailwind CSS + Radix/shadcn-style components** for a consistent, accessible design system.
- **Auth:** email/password with a strong password hash (Argon2id), server-side sessions in Postgres, role-based access control, lock-screen and activity logging. TOTP second factor is designed for but enabled after launch.
- **Monorepo:** add `apps/society` to the existing pnpm/Turborepo workspace; keep `apps/site` and `apps/studio` untouched. Shared config from `packages/config`. **Call:** same repo, separate deploy — one team, one toolchain.
- **Call — member portal boundary:** the public-site design reserves a future member portal (Phase 2 there) with its own Postgres/Better Auth/RLS. The ERP stays a single-society, internal-staff system with its own user store. Integration later is via explicit read-only member APIs, not a shared user database. This avoids coupling two auth models now.
- **Testing:** Vitest for domain/unit logic, Playwright for critical workflows (auth, money movement, approvals), migration tests against a real Postgres.

### 5.2 Financial correctness rules (non-negotiable)

- All money stored as **integer paise** (`bigint`); display formatting is presentation-only. Conflict-free updates via DB transactions and row-level locks.
- Interest rates stored as exact decimals; all calculations (FD/MIS/RD maturity, loan EMI, accrual) live in a single tested domain module, never in UI code.
- Ledger is **double-entry**; every money movement posts balanced debit/credit entries in the same transaction.
- Financial records are **append-only**: corrections are reversal entries with reason and actor, never edits/deletes. Every mutation writes an audit record (who, when, before/after, branch, IP).
- Back-date entry rules and per-role transaction limits are configurable in settings and enforced server-side.

### 5.3 Core domain model

`Society` (single tenant) → `Branch`, `User`, `Role`, `Permission`, `Member`, `Minor`, `Group`, `CollectionCenter`, `Associate/Agent`.
`Member` has `KYCRecord`, `ShareHolding`, `ShareCertificate`, `ShareTransfer`, `Nomination`, `Form15GH`.
Products: `SavingScheme`/`SavingAccount`, `DepositScheme`/`DepositAccount` (FD/MIS), `RecurringScheme`/`RecurringAccount` (RD/DD/MDS), `LoanScheme`/`LoanApplication`/`LoanAccount` for four loan types, plus `GoldItem`, `LienProperty`.
Money: `Transaction` (deposit, withdrawal, transfer, EMI, interest posting, charge), `LedgerAccount`, `LedgerEntry`, `Voucher`, `Payment`, `ApprovalRequest`.
Support: `Notice`, `Appointment`, `DocumentRecord`, `PrintTemplate`, `AuditLog`, `ActivityLog`, `ConsentRecord`, `SmsLog`, `MailLog`, `GoldRate`, `Event/Holiday`.

### 5.4 Roles and scope

- Roles mirror real work: **MD/Administrator**, **Manager**, **Accountant**, **Collector/Associate**, **Viewer/Auditor**. Permission sets are per module and per action (view/create/edit/approve/reverse/export).
- Every record is branch-scoped; users see only their allowed branches. Branch selector is part of the app shell, like the demo.
- Approval workflows: accounting vouchers, loan applications/disbursements, account opening/closure, pending/reversed transactions, share transfer/surrender, within-bank transfer, re-schedule/extension, print requests.

### 5.5 Module inventory (target = full demo) and phases

**Phase 0 — Foundation (must be runnable before any money is entered)**
App shell, login/lock-screen, roles/permissions/users, branches, collection centers/groups, member CRUD + search + KYC, minors, share holdings/certificates/transfers, form 15G/15H, audit/activity logs, design system, settings skeleton. **Pulled forward from Phase 3:** a minimal chart of accounts and the posting rules needed for deposits/loans, so every money movement from Phase 1 can post balanced ledger entries immediately. **Call:** the full voucher/ledger UI still lands in Phase 3; only the foundation and posting engine are early.

**Phase 1 — Deposits and daily money**
Savings schemes/accounts; FD/MIS schemes, calculator, accounts; RD/DD schemes, calculator, accounts; daily collections (cash/multi/group/associate), single deposit/withdraw, transactions, passbooks, account charges, low-balance alerts. Every transaction posts to the Phase 0 ledger in the same DB transaction.

**Phase 2 — Loans**
Four loan products (business, against deposit, property/mortgage, gold): schemes, calculators, applications, approvals, disbursements, accounts, EMI schedule, closures/extensions, gold ornaments inventory, lien property report; associate ranks, commission charts, payouts.

**Phase 3 — Accounting and reporting**
Vouchers/entries, vendors, ledger tree/groups/accounts, day book, trial balance, P&L, income statement, balance sheet; all member/account/transaction/loan reports; **statutory package for a Souharda cooperative** — annual financial statements (receipts & payments / income & expenditure, P&L, balance sheet + schedules) in the Souharda Federal audit-report format, audit observations/action-taken report, member/share/loan/deposit schedules and overdue/debt reports; NDH-3/4, CRAR, NPA, Form G and GST retained as optional export templates only (they are Nidhi/banking filings, not core Souharda requirements); print documents and templates; printer settings.

**Phase 4 — Operations and advanced modules**
Approvals (full set), payments to collect/release, within-bank transfer, HR employees/attendance/salary, records (PDC/document/bank-account/witness), legal records, lenders, call settings, notices/appointments, software settings (SMS/mail/comment history, account series, form fields, gold rate calendar, event calendar, deleted-entry logs, login/location/activity history, consents, audit trail), and the Hubco "paid" modules (e-NACH, BBPS, document analyzer, verification suite, e-signing, credit report, CKYC, insurance policy, shop/banners) **gated on vendor credentials** — otherwise implemented as manual-record workflows with the same screens.

### 5.6 UX direction

- Dashboard answers "what needs my attention today": approvals, low balances, maturities, birthdays, cash position — not a wall of icons.
- One consistent list pattern: search, filters, sort, pagination, bulk actions, clear empty states.
- Forms: progressive disclosure, inline validation, plain-language help text, sensible defaults, confirmation for irreversible actions.
- Responsive from 320px upward; keyboard-accessible; WCAG 2.2 AA contrast and focus states.
- English-first staff UI with structure for Kannada strings later (the public site is Kannada-first). **Call:** English in v1.
- **Call — low-bandwidth fieldwork:** collectors' daily-entry screens are built as offline-tolerant drafts (local queue, sync with conflict detection when connectivity returns), because the society's public design documents rural/semi-urban, shared-phone, low-bandwidth conditions. This is designed into Phase 1, not retrofitted.

### 5.7 Security and compliance

- Least privilege by role/branch, server-side authorization on every action (never client-only).
- Session expiry, lock screen, login/location/activity logs, consent records, immutable audit trail.
- Secrets via environment variables; no credentials in the repo. Backups with point-in-time recovery and periodic restore drills.
- KYC/PII handled as sensitive data: access logged, exports restricted, retention policy configurable.
- This system is not a bank; no deposit-insurance or RBI claims anywhere in the UI.

### 5.8 Data migration

Design for an import pipeline (CSV/Excel → staging tables → validated import) for members, KYC, share holdings, accounts, opening balances and historical transactions, with dry-run reports and row-level error output. Actual source/format depends on the open question below; no live data has been supplied.

### 5.9 Deployment and operations

Separate from the static public website: a long-running Next.js server behind a reverse proxy, managed PostgreSQL, encrypted backups, staging + production environments, CI running type-check/unit/e2e tests and migration checks. **Call:** provider chosen later once hosting constraints are known; design does not depend on it.

### 5.10 Delivery order

Phase 0 → 1 → 2 → 3 → 4, each phase ending in something the society can run for its own work. Phase boundaries are "done" when the included workflows pass their tests and a real staff member can use them.

---

## 6. Resolved from research — calls made in this design

The society did not have answers to the earlier questions, so public research was used (see `docs/superpowers/recon/2026-11-28-regulatory-and-domain-research.md`). All entries below are **decisions made here**, not client approvals; the client can correct any of them.

1. **Statute and oversight — decided.** The society is a **Souharda** cooperative governed by the **Karnataka Souharda Sahakari Act, 1997**, overseen by the Registrar and the **KSSFC Ltd** apex federal body, with annual audit by a panel-approved auditor before 1 September. The statutory package is built around annual financial statements + the Souharda Federal audit format, not the demo's Nidhi/banking forms.
2. **Entity scope — decided.** This ERP is for the **credit co-operative society only**. Trust/company systems are not in scope; they would be separate products with their own tenancy and reporting.
3. **Data and cutover — decided.** No live data or export has been supplied, so the plan assumes a **clean start** with an import pipeline and a cutover checklist designed in Phase 0. No dual-entry workflow is built unless data arrives.
4. **Financial rules — decided as a configuration gate.** Rates, compounding, maturity, penalties, charges, EMI rules and posting rules are society-specific and not publicly available. They are implemented as **configuration with no money-moving defaults**; a explicit "rules verified" gate blocks go-live until the society's accountant enters and signs them off. An elicitation form/checklist is a Phase 0 deliverable.
5. **Roles, integrations, language, later portal** — as recorded in §5.1, §5.6 and §5.7: standard role set, integrations gated on credentials, English UI in v1, member portal later via APIs.

**Remaining unknowns (not blockers for planning):** exact current audit-format version, the society's actual rate card and branch list, and whether any historical data will be handed over. These are resolved during Phase 0, not by guessing in code.

---

## 7. Left to the builder

Library versions, folder layout inside `apps/society`, component API details, exact test fixtures, CI configuration, import script mechanics, and the implementation order within each phase are builder decisions. Shop/banner and third-party modules follow the screen patterns of the existing app but need no separate design pass.
