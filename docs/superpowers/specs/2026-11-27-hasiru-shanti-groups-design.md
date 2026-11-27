# Hasiru Shanti Groups — Website Design (Phase 1)

**Status:** Draft for approval · **Date:** 2026-11-27
**Working directory:** `/Users/prajwalh/Desktop/Website` (greenfield, not yet a git repo)

---

## 1. Intent and why

Create one authoritative website for the umbrella brand **Hasiru Shanti Groups**, representing three legally distinct entities:

1. a credit co-operative society (public evidence suggests **Hasiru Shanti Souharda Credit Co-operative Society Limited**, registered under the Karnataka Souharda Sahakari Act, 1997 — *must be confirmed*),
2. a registered trust, and
3. a company (possibly in the Hasiru Group ecosystem — *must be confirmed*).

The site is the group's first authoritative web property: research found no existing umbrella site and only recruitment posts / an unrelated real-estate site. The primary reason to build it is **trust and clarity**: thin or ambiguous online presence in the financial/co-operative sector is read as a scam signal, and regulators increasingly expect disclosures online. Because the three entities serve different people and have different regulators, the site's defining job is to make clear *which entity does what, who regulates it, and which one a visitor should deal with*.

The first release is a **public information site only**. Member login, online applications and payments are explicitly later phases.

---

## 2. Goals

- One umbrella brand with three unmistakably labelled entity sections; no confusion about legal identity.
- Publish the transparency material people and regulators look for: registrations, governance, bye-laws, annual/audit reports, notices, rates/schemes, grievance route.
- Kannada-first, English-second, Hindi-third; mobile-first and low-bandwidth tolerant; WCAG 2.1 AA.
- Self-service information: eligibility, how to join, downloadable forms, rates, calculators, contact/branch details, notice board, status of public notices.
- Compliant with the laws that actually attach to a website today (SPDI Rules 2011, IT Act/IT Rules 2021, Companies Act s.92(3), trust/FCRA/tax disclosures where applicable), and structurally ready for DPDP Act 2023 + Rules 2025 (fully in force 13 May 2027).
- Secure by default, fast, cheap to run (~$0–30/month), and editable by non-technical staff without a deploy.
- Structured so a member portal can be added later without throwing away the design system, content model or URL structure.

## Non-goals (Phase 1)

- No member/customer accounts, login, dashboard, balances or statements.
- No online loan/membership application submission, no document upload by members, no payments or transactions.
- No card/bank data collection, no PCI scope, no digital-lending flows.
- No mobile/native app.
- No claim that the society is a "bank" or that deposits are DICGC/RBI-insured unless legally verified.

## Anti-goals (what would make this a failure)

- Presenting the three entities as one legal body, pooling their registration numbers, directors/trustees or accounts.
- Claiming RBI regulation, deposit insurance or "bank" status without an RBI licence.
- English-only content; stock photography; carousel-heavy "marquee" homepage; PDF dumps with no plain-language summary.
- Collecting personal data through forms without a standalone privacy notice, purpose and consent record.
- A site that needs a developer to publish a one-line notice.

---

## 3. Constraints

**Legal / regulatory**
- Three separate legal entities = three separate data fiduciaries under DPDP; consent, records and logs must not be silently pooled.
- Society: Karnataka Souharda Sahakari Act 1997 **or** Karnataka Co-operative Societies Act 1959 **or** Multi-State Co-op Societies Act 2002 — statute and regulator must be confirmed, because disclosures differ. Non-banking credit societies are **not** RBI-regulated and must not imply deposit insurance.
- Trust: registered trust deed, trustees, 12A/12AB + 80G (or new ss.332/354 URNs), NGO Darpan ID, FCRA details if applicable (FCRA 2026 amendments require website/social handles in FC-4).
- Company: Companies Act 2013 s.92(3) requires the annual return (MGT-7/A) on the website if one exists; CSR Rules Rule 9 if s.135 applies; POSH ICC order if applicable.
- Privacy: SPDI Rules 2011 apply now (published privacy policy, written consent for sensitive data, Grievance Officer, security programme); DPDP from 13 May 2027 needs standalone itemised notices, purpose-level consent, easy withdrawal, DPO/contact published, rights workflow ≤90 days, one-year log/data retention, 72-hour Board breach report.
- Security: CERT-In Directions 2022 — register a Point of Contact, report 20 incident categories within **6 hours**, NTP-synced clocks, **180-day logs retained in Indian jurisdiction**. No MSME exemption.
- Accessibility: Rights of Persons with Disabilities Act 2016 + IS 17802 (Part 1/2); target WCAG 2.1 AA and publish an accessibility statement.

**Audience**
- Karnataka, likely rural/semi-urban; Kannada-first; shared phones and low bandwidth are normal, not edge cases. ~57% of Indian internet users prefer Indian languages; 68% find local-language content more reliable.
- Distinct personas: existing/prospective member, trust beneficiary/donor, company counterparty/job seeker, regulator/journalist/auditor. Each needs a different "front door".

**Team / budget / time**
- Small team, limited maintenance capacity. Target ~6–10 weeks to first release, ~$0–30/month running cost.

**Unknowns that must be supplied by the client** (content blockers, not architecture blockers):
- Exact legal names, registration numbers, registration authorities, registered addresses and regulators of all three entities.
- Which statute governs the society; whether it holds an RBI banking licence; whether deposits are insured.
- Trust deed/objects, trustee list, tax approvals and validity dates, NGO Darpan ID, FCRA status.
- Company CIN, ROC, directors, whether CSR and POSH duties apply.
- Domain name, logo/brand assets, real photographs, existing reports/notices, named grievance officers and working phone/WhatsApp numbers.

---

## 4. Approaches considered

| Approach | Trade-off | Verdict |
|---|---|---|
| **A. Astro (static-first) + Sanity CMS**, monorepo, Cloudflare Pages | Zero JS by default → best LCP/INP and smallest attack surface; editors publish via Studio without deploys; content model is externalised. Two systems to maintain; portal added as a second app later. | **Chosen.** Best fit for a content-heavy, compliance-heavy, low-bandwidth public site; near-zero cost. |
| **B. Next.js + Postgres/Drizzle**, single app and deploy | One framework for public pages and future portal; server ready from day one. Heavier runtime and client JS for a brochure site; Vercel Pro ~$20/mo for team features. | Rejected for Phase 1 — pays for server capability not yet needed. |
| **C. WordPress + custom theme** | Easiest for non-technical editors; fastest launch; mature tooling. Plugin/PHP supply-chain risk, weak modelling of three legal entities, poor base for member PII later. | Rejected — short-term convenience at the cost of the Phase 2 foundation. |

Approach B remains a reasonable fallback if the team refuses to run two systems and wants a single deploy. WordPress is acceptable only as a throwaway interim site, not as the long-term platform.

---

## 5. Decided design

### 5.1 Platform and repository

- **Astro** static-first (`output: 'static'`), with per-route opt-in to SSR later for `/portal/*`. No client-side framework by default.
- **Sanity** managed CMS (Free tier initially: 20 seats, 2 public datasets, 10k documents). One dataset; roles limit who can publish per entity. **Call:** use managed Sanity for Phase 1 — self-hosting Directus would add infrastructure, backup and patching burden to a small team for no gain at this scale. Directus under the Open Innovation Grant remains a fallback if the client later requires self-owned data.
- **Single pnpm + Turborepo monorepo**, not three repos:

```
hasiru-shanti/
├─ apps/
│  ├─ site/                       # Astro, SSG + hybrid
│  │  ├─ src/
│  │  │  ├─ pages/
│  │  │  │  ├─ index.astro                 # "Which entity is for me?" chooser
│  │  │  │  ├─ [entity]/[...slug].astro    # /cooperative, /trust, /company
│  │  │  │  ├─ notices/, documents/, contact/, grievance/, verify/
│  │  │  │  └─ api/                        # contact form, revalidation hook
│  │  │  ├─ layouts/BaseLayout.astro       # one shell, `entity` prop
│  │  │  ├─ components/                    # Header, Footer, EntityNav, NoticeCard, EntityIdentity
│  │  │  ├─ config/entities.ts             # SINGLE source of truth for 3 entities
│  │  │  ├─ content.config.ts              # Zod schemas validating CMS data
│  │  │  └─ i18n/                          # kn / en / hi UI strings
│  │  └─ astro.config.mjs
│  ├─ studio/                               # Sanity schemas + desk structure
│  └─ portal/                               # Phase 2 placeholder, not built now
├─ packages/
│  ├─ ui/                                   # tokens + shared components
│  └─ config/                               # eslint, tsconfig, tailwind preset
├─ .github/workflows/                       # ci.yml, codeql.yml, dependabot.yml
└─ turbo.json
```

- **Entity config as data, not duplicated markup**: legal name, registration number, regulator, address, phone, grievance officer, accent colour, navigation and disclaimer live in `entities.ts` and the `entity` CMS document. Every page renders a visible entity identity block from this data.

### 5.2 Information architecture

```
/                         Umbrella home — "one family, three organisations"
├─ /cooperative/          Credit co-operative society
├─ /trust/                Trust
├─ /company/              Company
├─ /notices/              Dated, entity-tagged notices (AGM, elections, schemes, circulars)
├─ /documents/            Forms, bye-laws, annual reports, audit reports (entity-filtered)
├─ /verify/               Registration numbers + links to RCS/CRCS, MCA21, NGO Darpan, FCRA, IT utilities
├─ /grievance/            Named officers, escalation matrix, cybercrime reporting (1930 / cybercrime.gov.in)
├─ /contact/              Branches/offices, real phone numbers, email, WhatsApp
├─ /about/, /privacy/, /terms/, /accessibility/, /cookie-policy/
└─ /portal/               Reserved for Phase 2 (not built now)
```

**URL rule (call):** unprefixed paths are the Kannada default locale — `/` is the umbrella home, `/cooperative/`, `/notices/`, etc. English and Hindi use prefixes `/en/...` and `/hi/...`. Shared legal pages live once at `/privacy/`, `/terms/`, `/accessibility/`, etc.; each entity section links to them and adds an entity-specific notice banner rather than duplicating them under `/cooperative/privacy/`. Canonicals are self-referencing per locale; `hreflang` maps only locales that actually exist.

Each entity section contains: overview, governance (board/trustees/directors), services/products, rates or schemes, eligibility / how to join or apply, downloads, notices, and its own legal identity + grievance details. Shared pages (privacy, terms, accessibility) are authored once and rendered in all three sections with entity-specific notices where required.

Homepage must answer the routing question immediately:

> **Which one do you need?** · Savings, loans or membership → **Co-operative Society** · Support, schemes or donations → **Trust** · Services, business or employment → **Company**

Plus a short plain-language statement: *"These are three separate registered organisations. Your deposits are with the Society, not the Trust or the Company."*

### 5.3 Content model (Sanity)

Document types:

- `entity` — slug, legalName, registrationNo, registrationAuthority, regulator, registeredAddress, phone, grievanceOfficer, logo, accentColour, nav[].
- `page` — title, slug, entity (reference or `shared`), body (Portable Text), locale, seo. Shared pages authored once.
- `notice` — title, entity, date, pinned, body, attachment, locale.
- `document` — title, entity, file, classification, public flag, effectiveDate.
- `person` — name, role, entity[] (one person may serve multiple entities), photo, bio.
- `product` / `scheme` — name, entity, kind (deposit/loan/scheme/service), eligibility, documents, rates, locale.
- `siteSettings` — umbrella logo, footer, shared contact, social handles.

Validation with Zod in Astro content collections. Search: build-time Pagefind index with an `entity` facet; no server needed in Phase 1.

**Authoring workflow (call):** Kannada is the source of truth; English translation is required at launch for every public page and notice; Hindi is staged where translators are available. A page missing a translation renders a clearly labelled "not yet available in this language" stub linking to the Kannada version, and its `hreflang` entry is omitted. Entity publishers edit only their own entity's content; shared legal pages are edited by a site administrator after legal review (see §7).

### 5.4 Design and UX direction

- **Kannada-first**: `/` is Kannada, `/en/` and `/hi/` are prefixes; no IP-based auto-redirect; `hreflang` + canonical on every page. Self-hosted Noto Sans Kannada with system fallback, body ≥16px, line-height ≥1.5, 200% zoom without loss, 50–90 characters per line.
- **Mobile-first, low bandwidth**: prerendered HTML, no hero video, no heavy carousel/marquee, AVIF/WebP responsive images with alt text, readable with CSS unavailable, safe at 320px, 48×48px touch targets, one clear CTA per screen.
- **Trust signals from real material**: real branch/staff/member photos with captions and dates, registration numbers, regulator links, named contacts, "years in operation", audit reports. No stock photography.
- **Accessibility**: semantic headings, skip link, visible focus, keyboard and screen-reader operability, labelled forms, captions/transcripts, sufficient contrast, published accessibility statement and feedback route. Target WCAG 2.1 AA; obtain a VPAT/ACR when a vendor is engaged.
- **Consistent chrome**: shared utility bar (language toggle, notices, emergency/cybercrime helpline), shared header/footer, but per-entity identity block and navigation variant. Every notice/photo visibly tagged to its entity.
- **Forms**: contact/enquiry only in Phase 1, minimal fields, save/resume not needed, acknowledgement message, no member data. Rate-limited, spam-protected, delivered via transactional email (Resend free tier) — no database.

### 5.5 Compliance content set (Phase 1 must-publish)

1. Umbrella **"Our legal entities"** page — brand is not a legal entity; exact registered names, numbers, authorities, addresses, regulators, and which entity provides each service.
2. Clear **"not a bank / not DICGC-insured"** statement unless verified otherwise.
3. Co-operative: registered bye-laws + amendments, registered office address, board/office-bearers, AGM/election details, annual report and audited accounts, member-rights/information notice, dispute route (s.70–71 / Ombudsman where applicable).
4. Trust: objects/trust deed details, trustees, registration number, 12A/12AB + 80G (or ss.332/354 URN) with validity, NGO Darpan ID, FCRA status and audited foreign-contribution statement if applicable, annual report, donation policy naming the exact receiving entity.
5. Company: CIN, ROC, registered address, directors, annual return MGT-7/A, CSR policy + committee + projects if s.135 applies, POSH ICC order if applicable.
6. Site-wide: privacy notice (SPDI-compliant now, DPDP-structured for 2027), terms of use, cookie notice blocking non-essential cookies before set, grievance/Data Protection contact with response SLAs, cybercrime reporting page, accessibility statement, `security.txt`, registration-verification page.
7. RTI page **only if** a legal determination says the society is a public authority (fact-specific — do not assume).

### 5.6 Security architecture (Phase 1)

- HTTPS/TLS 1.2+ with HSTS; secure headers (CSP, X-Frame-Options, Referrer-Policy, Permissions-Policy); no mixed content.
- Cloudflare CDN/WAF/DDoS in front of everything; edge rate limiting on the contact endpoint.
- **No member data collected** in Phase 1 — this removes most DPDP/PCI/RBI exposure. Contact form data is transient email, covered by a standalone privacy notice and purpose-limited consent checkbox (not pre-ticked).
- CERT-In Point of Contact registered; written incident runbook covering the 6-hour reporting clock and DPDP's without-delay/72-hour clock even before they are triggered; NTP-synced logging; log retention decision documented to keep 180 days in Indian jurisdiction (verify Cloudflare/host log-residence terms).
- Dependency scanning (Dependabot), SAST (CodeQL), secret scanning + push protection, pinned action SHAs, least-privilege `GITHUB_TOKEN`, OIDC over stored cloud keys.
- **Contact form (call):** enquiries are routed per entity using the entity config (one inbox per entity, supplied by the client); the email body records purpose, timestamp and the affirmative consent statement, so consent is evidenced without a database. No member data is stored.
- Sanity roles: one publisher per entity, no shared accounts; CMS backups/restores verified by the platform.
- **CERT-In:** a named Point of Contact must be registered before launch (client-supplied, §7). Phase 1 has no application-server logs; if Cloudflare/host edge logs cannot be retained in India for 180 days at free-tier cost, budget a separate low-cost log sink before launch.
- Phase 2 foundations kept in mind but not built: passkeys/WebAuthn primary + email OTP fallback (no SMS), TOTP for staff, Argon2id passwords if used, RBAC + per-entity RLS with `entity_id` on every scoped table, append-only audit logs, object-level access checks, encrypted offline backups, no PAN storage.

### 5.7 CI/CD and environments

```
PR → pnpm lint + typecheck + Vitest + Playwright smoke → Astro build
   → Cloudflare Pages preview URL (noindex)
   → CodeQL + dependency review + gitleaks → required review → merge
main → production deploy via GitHub Environment "production" with required reviewers
nightly → dependency PRs, Lighthouse/CWV check, CMS restore smoke test
```

Environments: local → preview (per PR) → production. CMS content is never copied from production into preview. Secrets live in platform environment variables, never in the repo.

### 5.8 Performance, SEO and analytics

- All public pages prerendered and CDN-cached; target LCP ≤2.5s, INP ≤200ms, CLS ≤0.1 at p75.
- `sitemap.xml` generated at build with all locales and entities; `robots.txt`; canonical URLs.
- JSON-LD: `Organization` for umbrella with `subOrganization` for the three entities, `WebSite`, `BreadcrumbList`, `Article`/`NewsArticle` for notices. Validate with Rich Results Test.
- Privacy-friendly analytics only (no PII, consent-gated if non-essential cookies are used), Core Web Vitals field monitoring.
- External-link interstitial for payment/regulator portals ("You are leaving hasirushanti.org") — standard in credit unions and a useful trust signal.

### 5.9 Cost (Phase 1)

Domain ~$10–20/year; Cloudflare Pages Free; Sanity Free ($0) or Directus self-host under grant; R2 free tier for assets; Resend free tier; GitHub free tier. Realistic total **$0–30/month**. Revisit at Phase 2 (DB ~$15–25/mo, email ~$20/mo).

### 5.10 Roadmap

- **Phase 1 (this design, ~6–10 weeks):** entity config + CMS schemas → design system and three section templates → compliance content set → bilingual content → CI/CD, WAF, SEO, analytics → launch.
- **Phase 2 (later, ~3–6 months):** member portal with Postgres + Better Auth (passkeys/OTP), RLS, document upload, loan-application state machine, audit logs, RBAC, DR test with two tenants.
- **Phase 3 (later, ~9–18 months):** payments via a regulated provider, no card storage, step-up transaction authorization, ledger/reconciliation, annual penetration test, mobile app only after APIs stabilise.

---

## 6. What is left to the builder

- All implementation choices not fixed above (CSS approach, component libraries, exact page templates, animation, font loading strategy, test tooling).
- Translations of UI strings and legal/entity names into Kannada and Hindi, with native-speaker review.
- Final Sanity field details and desk structure, as long as they satisfy §5.3.
- Specific analytics provider and cookie behaviour, subject to §5.6/§5.8.

## 7. Open items requiring the client's answer (not builder decisions)

1. Exact legal names, registration numbers, registration authorities and regulators of all three entities.
2. Which statute governs the society; RBI licence status; deposit-insurance truth.
3. Trust registration, trustees, tax approvals/URNs, NGO Darpan ID, FCRA status.
4. Company CIN/ROC/directors; applicability of CSR and POSH duties.
5. Domain name, logo/brand assets, real photography, existing reports/notices.
6. Named grievance officers and working phone/email/WhatsApp contacts.
7. Confirmation that Phase 1 collects **no** member data (design assumes this).
8. Which legal entity is the website **publisher and data fiduciary** for site-wide collection — this determines the name/number on every legal page, the Grievance Officer, domain ownership and the JSON-LD `Organization`.
9. A named **legal sign-off owner** for statutory claims, and who makes the fact-specific RTI/public-authority determination.
10. A named **CERT-In Point of Contact** to register before launch.
11. Document corpus: born-digital vs scanned Kannada PDFs, approximate volume/size, and whether an old domain or social pages exist that need redirects.
12. CMS preference: managed Sanity (the design call) vs self-hosted Directus if the client prefers data ownership and qualifies for the grant.
