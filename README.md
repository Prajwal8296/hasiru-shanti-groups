# Hasiru Shanti Groups — website

One umbrella website for three legally distinct organisations: a credit co-operative society, a trust, and a company. Phase 1 is a public information site; there is no member login, application submission or payment in this release.

See the [approved design](docs/superpowers/specs/2026-11-27-hasiru-shanti-groups-design.md) and the [implementation plan](docs/superpowers/plans/2026-11-27-hasiru-shanti-groups-site.md) for decisions and scope.

## Commands

```bash
pnpm install
pnpm dev              # Astro site + Sanity Studio
pnpm dev:society      # society ERP at http://localhost:3000 (no DATABASE_URL ⇒ seeded in-memory demo DB)
pnpm build            # build all workspaces
pnpm test             # unit tests and build checks
pnpm --filter @hasiru/site test:e2e   # Playwright: routing, a11y, vitals, API
pnpm verify:content   # fails while TODO_CLIENT placeholders remain
```

## Layout

- `apps/site` — Astro site. Public pages are prerendered; `/api/contact` is server-rendered.
- `apps/studio` — Sanity Studio with one dataset and entity-scoped desks.
- `packages/ui` — design tokens (green-forward, WCAG 2.1 AA).
- `docs/superpowers` — design, plan and working ledger.

## Society ERP local preview

With no `DATABASE_URL`, `pnpm dev:society` seeds an embedded PGlite database on startup. Sign in at `http://localhost:3000/login` with `demo@hasirushanti.in` / `ChangeMe123!`. Data is in memory and resets when the dev server restarts; set `DATABASE_URL` and use `pnpm db:migrate && pnpm db:seed` for persistent data and real deployments.

## Before launch

`pnpm verify:content` must pass. That requires replacing every `TODO_CLIENT:` value with verified client data. See [the launch checklist](docs/launch-checklist.md).

## Deployment

The approved target is Cloudflare Pages with a server function for `/api/contact`. The local preview uses `@astrojs/node`; swap to `@astrojs/cloudflare` before deploying. Set `SITE_URL`, `SANITY_PROJECT_ID`, `SANITY_DATASET`, `RESEND_API_KEY` and `CONTACT_FROM_EMAIL` in the production environment.
