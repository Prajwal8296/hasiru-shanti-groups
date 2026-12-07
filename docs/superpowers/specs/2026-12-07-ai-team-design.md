# Design Doc: AI Software Agency — AI Agent Team

Date: 2026-12-07
Status: **Approved** (human approved 2026-12-07; HARD-GATE cleared)

## Intent and the why

The human partner is launching a software agency that delivers client software using an **AI agent team** rather than a traditional human team.

The why: agent skills + orchestration can encode repeatable delivery workflows (plan → build → test → review → repair → ship) that scale across clients, while keeping quality and cost controlled. The AI team exists so the agency can deliver software that is disciplined, tested, reviewed, secure, and measured — with minimal hallucination risk.

## Goals

1. Assemble an AI dev team with specialized coverage: planning, architecture, coding, testing, security, code review, build repair, shipping.
2. Enforce a canonical delivery pipeline: **plan → build → test → review → repair → ship**.
3. Quality anti-hallucination posture: failing-first TDD, fresh-context review, live docs (Context7), codebase maps (Graphify), MCP tooling.
4. Agency-wide consistency: one delivery workflow and one quality bar across clients.

## Non-goals

1. Building the agency's own end-user product (yet).
2. Packaging a marketplace of 286 skills.
3. Fully autonomous shipping without human gates.

## Anti-goals

1. Single mega-prompt attempting all roles at once.
2. Vibe-coding without quality gates.

## Constraints

1. Solo/small-founder operator; prefers free-tier or self-hosted tooling.
2. Harness: OpenCode (primary) + superpowers plugin; ECC as engineering-department engine; skills in `~/.agents/skills` and `~/.config/opencode/skills`.
3. Budget: prefer free / self-hosted MCPs and skills.

## Approaches considered

- **A. Specialist squad** — dedicated skill families per department. (Modular, high control; chosen as target org structure.)
- **B. Mega-skill** — single ECC-style engine with subagents. (Chosen as dev team engine.)
- **C. Full pipeline orchestration** — plan → build → test → review → repair → ship. (Chosen as canonical delivery workflow; implemented by ECC orchestrators such as `orch-pipeline`, `orch-build-mvp`, `orch-fix-defect`.)

## The how (decisions made)

- Delivery workflow: **plan → build → test → review → repair → ship**.
- Build: TDD, failing test first, via `implement` / `implement-spec`; efficiency via Ponytail.
- Review: fresh-context reviewer (not influenced by original implementation).
- Repair: build-repair / `orch-fix-defect`.
- Quality gates: `verification-loop`, `security-audit`, accessibility, `delivery-gate`.
- Knowledge: Graphify + Context7; MCP stack (GitHub, Context7, Filesystem, Playwright/Puppeteer, Postgres, Sentry, Figma, Linear/Notion, Snyk/Socket/GitHub-security, Slack, marketing, AI/ML).
- Cost posture: free MCP stack + free/self-hosted skills.

## What's left

- Invoke `superpowers:writing-plans` and no other skill. → **DONE** (plan written, approved, executed via Native).

- **HARD-GATE cleared** by human approval (2026-12-07); design status updated to Approved.
