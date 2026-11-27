# Launch checklist

`pnpm verify:content` must pass before any deployment. It fails while any `TODO_CLIENT:` value remains.

## Client facts required (launch blockers)

1. **legal publisher / data fiduciary** — which entity is accountable for site-wide collection (privacy notice, Grievance Officer, domain owner, JSON-LD Organization).
2. **Legal sign-off owner** — who approves statutory claims, and the fact-specific **RTI** public-authority determination.
3. **CERT-In Point of Contact** — named and registered before launch; the incident runbook is a template until then.
4. **document corpus** — born-digital vs scanned Kannada PDFs, volume/size, and any old domain or social pages needing redirects.
5. **CMS preference** — managed Sanity (current call) or self-hosted Directus under the Open Innovation Grant.

Also required: exact legal names, registration numbers, regulators and addresses for all three entities; whether the society holds an RBI banking licence (the site currently states it does not); trust 12A/80G/NGO Darpan/FCRA details; company CIN and whether CSR/POSH apply; domain, logo, real photographs, notices/reports and working contact channels.

## Technical gates

- [ ] `pnpm test` green (unit + build + security gates)
- [ ] `pnpm --filter @hasiru/site test:e2e` green (19 Playwright checks)
- [ ] `pnpm verify:content` green
- [ ] Swap `@astrojs/node` for `@astrojs/cloudflare` and verify `/api/contact`
- [ ] Set `SITE_URL` to the production domain and regenerate sitemap
- [ ] Configure Resend and per-entity inboxes in `entities.ts`
- [ ] Pin GitHub Actions to full commit SHAs
- [ ] Register CERT-In PoC; publish `security.txt` contact and accessibility feedback contact
- [ ] Legal review of all compliance pages in all published languages
- [ ] Final backup/restore check and incident tabletop exercise
