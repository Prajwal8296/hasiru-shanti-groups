# Hasiru Shanti Groups Website — Phase 1 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the public information website for the Hasiru Shanti Groups umbrella — one brand, three clearly separated legal entities — in Astro + Sanity, Kannada-first, compliant and accessible, with no member data collected.

**Architecture:** Static-first Astro site (SSG) reading content from Sanity at build time, plus a Sanity Studio app, in one pnpm/Turborepo monorepo with a shared `ui` package holding design tokens and components. Cloudflare Pages serves the built HTML; GitHub Actions runs tests, SAST and preview deploys. The four client-supplied legal facts are represented as explicitly marked placeholder values in one config file and must be replaced before launch via a `verify:content` gate.

**Tech Stack:** Astro 5, Sanity 4 (managed), TypeScript, pnpm + Turborepo, Vitest, Playwright, Pagefind, Drizzle only in Phase 2 (not now), Cloudflare Pages, GitHub Actions + CodeQL + Dependabot, Resend for contact email.

**Spec:** `docs/superpowers/specs/2026-11-27-hasiru-shanti-groups-design.md`
**Design tokens source:** `design-system/hasiru-shanti-groups/MASTER.md` and `tokens.json`

## Global Constraints

- Entity slugs are exactly `cooperative`, `trust`, `company`. Unprefixed routes are Kannada; `/en/` and `/hi/` are the other locales. No IP-based redirect.
- Kannada is the source of truth; English translation required at launch for every public page and notice; Hindi staged. Missing translation renders a labelled stub and omits that `hreflang`.
- Shared legal pages live once (`/privacy/`, `/terms/`, `/accessibility/`, `/cookie-policy/`), never duplicated under `/<entity>/`.
- CMS is managed Sanity with one dataset; roles: one publisher per entity, one site administrator for shared pages. No shared accounts.
- Contact form: no database, no member data; per-entity inbox routing; consent recorded in the email body; rate limited.
- **No "bank", "RBI-regulated" or deposit-insurance claim** unless a config flag `verifiedDepositInsurance` is explicitly true. All four client facts use `TODO_CLIENT:` prefixed values until supplied.
- Design: IBM Plex Sans for UI, self-hosted Noto Sans Kannada for Indic; body ≥16px; line-height ≥1.5; touch targets ≥48×48px; WCAG 2.1 AA; 320px-safe with no horizontal scroll; reduced-motion honoured.
- Palette: re-tune generated trust-blue/orange tokens toward a **green-forward** primary derived from "Hasiru" (green) while keeping ≥4.5:1 contrast on primary and CTA; keep semantic token names from `tokens.json`.
- Performance: prerender all public routes; LCP ≤2.5s, INP ≤200ms, CLS ≤0.1 at p75; AVIF/WebP responsive images with required alt text.
- Security: HTTPS/HSTS, CSP + secure headers, Cloudflare WAF, CodeQL, Dependabot, secret scanning, pinned action SHAs, `security.txt`, CERT-In runbook template with `TODO_CLIENT` Point of Contact.
- No product code, content file or dependency may be added before its task's test exists and fails. Commit after each task.

## Review Focus

1. **Entity confusion** — a visitor cannot tell which legal entity they are in, or a form is routed to the wrong entity. Test: `entity identity block on every entity page` (Task 5) and `contact routing maps slug to inbox` (Task 7).
2. **Regulatory overclaim** — the site says "bank", "RBI regulated" or "deposit insured" for a Souharda society. Test: `no overclaim strings in built HTML` (Task 9).
3. **Duplicate language/entity URLs** — canonical and hreflang missing or pointing at the wrong locale, causing SEO duplication. Test: `canonical and hreflang on every route` (Task 5).
4. **Unconsented or mis-stored contact data** — consent checkbox absent or contact data persisted to a database. Test: `contact API rejects missing consent` and `contact API rate limit` (Task 7).
5. **Low-bandwidth/assistive-tech failure** — horizontal scroll at 320px or serious axe violations. Test: `320px no horizontal scroll` and `axe zero serious violations` (Task 10).

---

## File Structure

```
hasiru-shanti/                         # repo root = /Users/prajwalh/Desktop/Website
├─ package.json, pnpm-workspace.yaml, turbo.json, tsconfig.json
├─ .gitignore, README.md
├─ apps/site/
│  ├─ astro.config.mjs
│  ├─ src/
│  │  ├─ config/entities.ts            # single source of truth, TODO_CLIENT values
│  │  ├─ content.config.ts             # Zod schemas for CMS payloads
│  │  ├─ i18n/{kn,en,hi}.ts            # UI strings
│  │  ├─ lib/{sanity.ts,contact-routing.ts,calculators.ts,notices.ts}
│  │  ├─ layouts/BaseLayout.astro
│  │  ├─ components/{Header,Footer,EntityNav,EntityIdentity,NoticeCard,ContactForm,Calculator}.astro
│  │  └─ pages/
│  │     ├─ index.astro
│  │     ├─ [entity]/[...slug].astro
│  │     ├─ notices/index.astro
│  │     ├─ documents/index.astro
│  │     ├─ contact.astro, grievance.astro, verify.astro
│  │     ├─ privacy.astro, terms.astro, accessibility.astro, cookie-policy.astro
│  │     └─ api/contact.ts
│  ├─ scripts/verify-content.mjs
│  └─ tests/{scaffold,entities,pages,routing,api,calculators}.test.*
├─ apps/studio/
│  ├─ sanity.config.ts, schemaTypes/*.ts
│  └─ tests/schemas.test.ts
├─ packages/ui/src/{tokens.css,components/*}
├─ packages/config/{eslint,tsconfig}
├─ .github/workflows/{ci.yml,codeql.yml,dependabot.yml}
└─ docs/superpowers/{specs,plans}/
```

---

### Task 1: Monorepo scaffold and green build

**Files:**
- Create: `package.json`, `pnpm-workspace.yaml`, `turbo.json`, `tsconfig.json`, `.gitignore`
- Create: `apps/site/package.json`, `apps/site/astro.config.mjs`, `apps/site/tsconfig.json`
- Create: `apps/studio/package.json`, `apps/studio/tsconfig.json`
- Create: `packages/ui/package.json`, `packages/config/package.json`
- Create: `tests/scaffold.test.mjs`, `vitest.config.ts`
- Modify: (init git repo at root)

**Interfaces:**
- Produces: workspace scripts `pnpm dev`, `pnpm build`, `pnpm test`, `pnpm verify:content`; package names `@hasiru/site`, `@hasiru/studio`, `@hasiru/ui`, `@hasiru/config`.

- [ ] **Step 1: Write the failing test** `tests/scaffold.test.mjs` asserting `apps/site/package.json`, `apps/studio/package.json`, `packages/ui/package.json`, `turbo.json` exist and that `pnpm --filter @hasiru/site build` exits 0 producing `apps/site/dist/index.html`.
- [ ] **Step 2:** Run `pnpm exec vitest run tests/scaffold.test.mjs` → FAIL (files absent).
- [ ] **Step 3:** `git init`; write workspace manifests, Astro config with `output: 'static'`, `@astrojs/sitemap`, `i18n: { defaultLocale: 'kn', locales: ['kn','en','hi'] }`, minimal `apps/site/src/pages/index.astro` rendering `<h1>Hasiru Shanti Groups</h1>`, and workspace scripts.
- [ ] **Step 4:** `pnpm install` then re-run the test → PASS.
- [ ] **Step 5:** Commit `feat: scaffold pnpm/turborepo monorepo with Astro site and Sanity studio app`.

### Task 2: Entity config and content contracts

**Files:**
- Create: `apps/site/src/config/entities.ts`, `apps/site/src/content.config.ts`, `apps/site/tests/entities.test.ts`
- Create: `apps/site/src/lib/sanity.ts` (typed fetch wrappers)

**Interfaces:**
- Consumes: package `@hasiru/site` from Task 1.
- Produces: `entities` array of `{ slug, legalName, registrationNo, registrationAuthority, regulator, registeredAddress, phone, grievanceOfficer, accentColour, nav, disclaimer }`; `Entity` type; `getEntity(slug: string): Entity | undefined`; Zod schemas `pageSchema`, `noticeSchema`, `documentSchema`, `personSchema`, `productSchema`, `entitySchema`.

- [ ] **Step 1:** Write failing test `apps/site/tests/entities.test.ts` asserting exactly 3 entities with unique slugs `['cooperative','trust','company']`, each has non-empty `legalName`, `registrationNo`, `grievanceOfficer`, and that `entitySchema.safeParse({slug:'x'})` fails.
- [ ] **Step 2:** Run `pnpm --filter @hasiru/site test` → FAIL.
- [ ] **Step 3:** Implement `entities.ts` with the three records using `TODO_CLIENT:` placeholder values for every client fact, and `content.config.ts` with Zod schemas requiring the pinned fields. Implement `getEntity`.
- [ ] **Step 4:** Re-run → PASS.
- [ ] **Step 5:** Commit `feat: add entity config and validated CMS content contracts`.

### Task 3: Sanity schemas and studio

**Files:**
- Create: `apps/studio/sanity.config.ts`, `apps/studio/schemaTypes/{entity,page,notice,document,person,product,siteSettings}.ts`, `apps/studio/tests/schemas.test.ts`

**Interfaces:**
- Consumes: field names from Task 2 schemas.
- Produces: Sanity document types with matching field names; `structure` desk filters by entity and shared scope.

- [ ] **Step 1:** Write failing test asserting `entity` type has fields `slug, legalName, registrationNo, registrationAuthority, regulator, registeredAddress, phone, grievanceOfficer, accentColour, nav` and that `page` has `entity` as optional reference and `locale` restricted to `['kn','en','hi']`.
- [ ] **Step 2:** Run studio test → FAIL.
- [ ] **Step 3:** Implement schema files and `sanity.config.ts` with `structure` filtering per entity; one dataset; document-level publish roles documented in `apps/studio/README.md`.
- [ ] **Step 4:** Re-run → PASS; run `pnpm --filter @hasiru/studio build` → PASS.
- [ ] **Step 5:** Commit `feat: add Sanity schemas for three entities and shared content`.

### Task 4: Design system tokens + shared layout/components

**Files:**
- Create: `packages/ui/src/tokens.css`, `packages/ui/src/index.ts`
- Create: `apps/site/src/layouts/BaseLayout.astro`, `apps/site/src/components/{Header,Footer,EntityNav,EntityIdentity,NoticeCard}.astro`
- Create: `apps/site/tests/components.test.ts` (Playwright against `astro preview`)

**Interfaces:**
- Consumes: `entities` and `getEntity` from Task 2; token values from `design-system/hasiru-shanti-groups/tokens.json`.
- Produces: `<BaseLayout entity={Entity} locale="kn"|"en"|"hi" title={string}>`; `<EntityIdentity entity={Entity}/>`; `<Header/>`, `<Footer/>`, `<EntityNav/>`, `<NoticeCard notice={Notice}/>`.

- [ ] **Step 1:** Write failing Playwright tests: `entity identity block on every entity page` asserts each of `/cooperative/`, `/trust/`, `/company/` renders its `legalName`, `registrationNo` and regulator; `header has language toggle and notice link`; `no stock-photo placeholders`.
- [ ] **Step 2:** Run `pnpm --filter @hasiru/site test:e2e` → FAIL.
- [ ] **Step 3:** Translate generated tokens into `packages/ui/src/tokens.css`: green-forward primary with contrast ≥4.5:1, IBM Plex Sans + Noto Sans Kannada stack, 16px body, 1.5 line-height, 48px touch targets, reduced-motion block. Implement `BaseLayout` with skip link, utility bar, entity prop, and components; use tokens only, no raw hex in components.
- [ ] **Step 4:** Re-run E2E → PASS.
- [ ] **Step 5:** Commit `feat: add green-forward design tokens and shared entity-aware layout`.

### Task 5: Routing, i18n, canonical/hreflang and sitemap

**Files:**
- Create: `apps/site/src/pages/index.astro`, `apps/site/src/pages/[entity]/[...slug].astro`, `apps/site/src/pages/{notices/index,documents/index,contact,grievance,verify,privacy,terms,accessibility,cookie-policy}.astro`
- Create: `apps/site/src/i18n/{kn,en,hi}.ts`, `apps/site/src/lib/notices.ts`
- Create: `apps/site/tests/pages.test.ts` (Playwright)

**Interfaces:**
- Consumes: `BaseLayout`, `EntityIdentity`, `NoticeCard`; Zod schemas; Sanity fetch wrappers.
- Produces: routes listed in Global Constraints; `localizedPath(path, locale)` helper; `canonical and hreflang on every route` test fixtures.

- [ ] **Step 1:** Write failing Playwright tests: `canonical and hreflang on every route` (assert every visited route has one canonical matching its locale and hreflang entries only for locales that exist); `missing translation shows labelled stub`; `shared legal pages are not duplicated under entity paths`; `homepage shows the which-entity chooser`.
- [ ] **Step 2:** Run E2E → FAIL.
- [ ] **Step 3:** Implement all routes with `getStaticPaths` over entities × locales × CMS pages, canonical/hreflang emission, Pagefind-safe HTML, stub behaviour for missing translations, and the chooser on `/`.
- [ ] **Step 4:** Re-run E2E → PASS; `sitemap.xml` contains all entity and locale URLs.
- [ ] **Step 5:** Commit `feat: add entity and locale routing with canonical, hreflang and sitemap`.

### Task 6: Compliance content scaffolding and seed data

**Files:**
- Create: `apps/studio/seed/seed.ts`, `apps/site/src/lib/seedContent.ts`
- Modify: `apps/site/src/pages/verify.astro`, `grievance.astro`, `privacy.astro`
- Create: `apps/site/tests/compliance.test.ts`

**Interfaces:**
- Consumes: Sanity schemas; entity config.
- Produces: seed documents for all three entities and shared legal pages, with content slots for every item in spec §5.5.

- [ ] **Step 1:** Write failing test asserting built site includes: bye-laws link, board/trustee/director listing, annual report + audited accounts links, AGM/election notice slot, trust tax IDs and NGO Darpan slot, company MGT-7/A slot, CSR/POSH conditional slots, grievance officer and cybercrime 1930 link, registration-verification links.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement seed documents and page sections with `TODO_CLIENT` placeholders for unavailable facts; never invent a registration number.
- [ ] **Step 4:** Re-run → PASS.
- [ ] **Step 5:** Commit `feat: seed compliance content structure for all three entities`.

### Task 7: Contact form, per-entity routing and consent

**Files:**
- Create: `apps/site/src/lib/contact-routing.ts`, `apps/site/src/pages/api/contact.ts`, `apps/site/src/components/ContactForm.astro`
- Create: `apps/site/tests/routing.test.ts`, `apps/site/tests/api.test.ts`

**Interfaces:**
- Consumes: `getEntity`; Resend client from env `RESEND_API_KEY`; inbox map in `entities.ts`.
- Produces: `routeEnquiry(slug: string): string`; `POST /api/contact` accepting `{ entity, name, email, message, consent }` and returning `{ ok: true }` or 400/429.

- [ ] **Step 1:** Write failing tests: `contact routing maps slug to inbox` (asserts each slug maps to its own `TODO_CLIENT` inbox and unknown slug throws); `contact API rejects missing consent` (400); `contact API validates email and entity` (400); `contact API rate limit` (429 after 5 requests/minute).
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement routing function, rate limiter keyed by IP+entity, and endpoint: validate with Zod, require `consent === true`, include purpose/timestamp/consent in email body, no persistence, generic errors.
- [ ] **Step 4:** Re-run → PASS.
- [ ] **Step 5:** Commit `feat: add entity-routed contact form with consent and rate limiting`.

### Task 8: Calculators, notice filtering and search

**Files:**
- Create: `apps/site/src/lib/calculators.ts`, `apps/site/src/components/Calculator.astro`, `apps/site/src/lib/notices.ts`
- Modify: `apps/site/src/pages/notices/index.astro`, `apps/site/src/pages/[entity]/[...slug].astro`
- Create: `apps/site/tests/calculators.test.ts`

**Interfaces:**
- Consumes: product/scheme content from Sanity; notice schema.
- Produces: `emi(principal: number, annualRate: number, months: number): number`; `fdMaturity(principal, rate, years): number`; `filterNotices(notices, entity, locale)`.

- [ ] **Step 1:** Write failing tests with known values: `emi(100000, 12, 12)` ≈ 8884.88; `fdMaturity(100000, 10, 1)` = 110000; `filterNotices` excludes other entities and untranslated notices.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement functions and UI with "results are estimates, not an approval" disclosure and an Apply/Contact CTA; wire Pagefind build index with entity facet.
- [ ] **Step 4:** Re-run → PASS.
- [ ] **Step 5:** Commit `feat: add financial calculators, notice filtering and entity-scoped search`.

### Task 9: Security, CI/CD and no-overclaim gate

**Files:**
- Create: `.github/workflows/{ci.yml,codeql.yml,dependabot.yml}`, `apps/site/public/security.txt`, `apps/site/scripts/verify-content.mjs`
- Modify: `apps/site/astro.config.mjs` (secure headers)
- Create: `apps/site/tests/security.test.ts`

**Interfaces:**
- Consumes: workspace scripts; entity config `verifiedDepositInsurance` flag.
- Produces: `pnpm verify:content` exit 1 while any `TODO_CLIENT:` value remains; CI workflow with lint, typecheck, Vitest, Playwright, build, preview deploy, CodeQL, gitleaks, Dependabot; `security.txt` route.

- [ ] **Step 1:** Write failing tests: `no overclaim strings in built HTML` (assert built pages contain no "bank", "RBI regulated", "insured" unless flag true); `CI workflow includes CodeQL, gitleaks and required reviewers for production`; `security.txt is served`.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement workflows with pinned action SHAs and least-privilege token, security headers (CSP, HSTS, X-Frame-Options, Referrer-Policy, Permissions-Policy), `security.txt`, and `verify-content.mjs` scanning config/content for `TODO_CLIENT:`.
- [ ] **Step 4:** Re-run → PASS; intentionally insert a `TODO_CLIENT` value and confirm `verify:content` fails, then revert.
- [ ] **Step 5:** Commit `feat: add CI, SAST, security headers and content verification gate`.

### Task 10: Accessibility, performance and SEO gate

**Files:**
- Create: `apps/site/tests/quality.test.ts`, `lighthouserc.json`
- Modify: `apps/site/src/components/Header.astro`, `apps/site/src/layouts/BaseLayout.astro`

**Interfaces:**
- Consumes: built site; axe-core and Lighthouse CI.
- Produces: repeatable quality gate commands.

- [ ] **Step 1:** Write failing tests: `320px no horizontal scroll` on all representative routes; `axe zero serious violations`; `LCP <= 2.5s, INP <= 200ms, CLS <= 0.1`; `JSON-LD Organization has three subOrganization entries`.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Fix fonts/line-height/touch targets, add JSON-LD with `subOrganization`, image dimensions and `alt`, lazy loading except hero, and reduced-motion handling.
- [ ] **Step 4:** Re-run → PASS.
- [ ] **Step 5:** Commit `feat: add accessibility, Core Web Vitals and structured-data gates`.

### Task 11: Author documentation and launch checklist

**Files:**
- Create: `README.md`, `docs/content-authoring.md`, `docs/launch-checklist.md`
- Create: `apps/site/tests/docs.test.ts`

**Interfaces:**
- Consumes: all prior tasks.
- Produces: documented commands, content workflow, and the four client facts as launch blockers.

- [ ] **Step 1:** Write failing test asserting README contains `pnpm dev`, `pnpm build`, `pnpm test`, `pnpm verify:content` and launch checklist lists all four client facts and the CERT-In PoC registration.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Write docs with the exact commands and the placeholder-replacement procedure.
- [ ] **Step 4:** Re-run → PASS.
- [ ] **Step 5:** Commit `docs: add authoring guide and launch checklist`.

---

## Self-Review

- **Spec coverage:** §5.1–5.10 covered by Tasks 1–10; §7 client facts covered by Tasks 2, 6, 9, 11. Phase 2/3 intentionally out of scope.
- **Step scan:** each step writes one test or one implementation slice; no TBD steps.
- **Type consistency:** `Entity`, `getEntity`, `routeEnquiry`, `emi`, `fdMaturity`, `filterNotices`, `localizedPath` names used consistently.
- **Review Focus:** all five items pinned to named tests in Tasks 5, 7, 9, 10.
- **Proportion:** plan is shorter than the code it describes; no full bodies except exact test assertions.
