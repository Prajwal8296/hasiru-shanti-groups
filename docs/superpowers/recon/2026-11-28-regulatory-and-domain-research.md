# Regulatory and domain research (web)

**Date:** 2026-11-28 · **Purpose:** resolve the open questions in `docs/superpowers/specs/2026-11-28-society-erp-design.md` without bothering the client. Sources are public web pages; confidence is stated per finding.

## 1. Society identity and governing law — high confidence

- Public web results identify **"Hasiru Shanti Souharda Credit Co Operative Society Ltd, Davangere"** (Economic Times topic page; Instagram job alert; LinkedIn profile of a branch manager at "Hasiru shanti co society", Karnataka). The Hubco demo itself brands as "Hashiru Shanthi Credit co operative society LTD".
- **"Souharda" means it is registered under the Karnataka Souharda Sahakari Act, 1997** (Karnataka Act 17 of 2000), the self-regulation regime, not the Karnataka Co-operative Societies Act 1959. This matches the public-site design's leading hypothesis.
- Karnataka State Souharda Federal Co-operative Ltd (**KSSFC Ltd**, Bengaluru) is the apex self-regulatory body established in 2001 for supervision, audit and guidance of registered Souharda cooperatives. Oversight also involves the **Registrar** and the **Director of Co-operative Audit** (who maintains the approved auditor panel).
- **Sources:** `souharda.coop/regulatory/souharda-act/` (statutory highlights, act/rules/gazette downloads); `indiankanoon.org/doc/95254857/` (full Act); `economictimes.indiatimes.com/topic/hasiru-shanti-souharda-credit-co-operative-society-ltd-davangere`; `html.duckduckgo.com/html/?q=%22Hasiru+Shanti%22+society+bangalore`.

## 2. Statutory reporting — high confidence on the Act, medium on exact templates

Indian Kanoon, **Section 33 of the Karnataka Souharda Sahakari Act, 1997** (as substituted by Act 4 of 2013 and amended by Act 34 of 2014) requires:
- annual audit **before 1 September** following the close of the cooperative year, by an auditor/audit firm from the Director of Co-operative Audit's approved panel;
- board to prepare annual financial statements — receipts and payments / income and expenditure, **profit and loss and balance sheet with schedules** — and present them for audit **within 30 days** of year end;
- audit to examine overdue debts, physical verification/valuation of assets and liabilities, cash and securities, profit/loss, transparency-law compliance, and NABARD/RBI instructions where applicable;
- audit report sent to the cooperative, the **Federal cooperative**, the **Registrar**, the **Director of Co-operative Audit**, and financing bank/agency; action-taken report to the general meeting before 25 September and to the Registrar/Federal/Director within 30 days of that meeting.
- Souharda Federal publishes an **audit report format** for Souharda cooperatives, with variants by working capital (above/below ₹10 lakh). The Directorate of Co-operative Audit also lists a "Souharda Credit" audit-report format.
- **Important correction:** `NDH-3`, `NDH-4`, `CRAR`, `NPA classification`, `Form G` and `IND-AS amortisation` in the Hubco demo are oriented to **Nidhi companies / banking-sector filings** (NDH forms are MCA filings under the Companies Act for Nidhi companies — confirmed via multiple compliance sites, e.g. `taxhint.in/nidhi-company-compliance/`). They are **not core Souharda cooperative requirements**. Keep them as optional/export templates, not as the compliance backbone.
- **Sources:** `indiankanoon.org/doc/118661140/` (s.33); `souharda.coop/Audit_Report_Format.html` (search index; direct URL now 404); `souharda.coop/download/auditguidelines/English AR Format for coops having working capital above10 Lakh.docx`; `sahakaradarpana.kar.nic.in/auditreports.html` (search snippet listing Souharda Credit format).

## 3. Financial rules — low confidence / cannot be researched

Interest rates, compounding, maturity calculations, penalties, charge schedules, EMI methodology and posting rules are **set by each society's own bye-laws and board resolutions**. Searches for Souharda credit-society rate schedules returned only the Act, model bye-laws and regulator pages — no public rate card for this society.
**Implication:** the system must treat all rates/charges as **configuration**, ship with no money-moving defaults enabled, and require an explicit verified configuration step before go-live. This is a data-entry task for the society's accountant, not a code task.

## 4. Data and cutover — no public evidence

Nothing public about the society's live Hubco data, exports, or parallel-run plans. Treat as **clean start with an import pipeline designed in**, and add a cutover checklist to Phase 0.

## 5. Entity scope — medium confidence

The demo, its PWA name, and the public web identity all point to the **credit co-operative society only**. The trust and company belong to the umbrella group and are described in the public-site docs but are not part of the Hubco society demo. Build the ERP for the society; trust/company accounting would be a separate future product decision.

## 6. Reddit / X check — no usable evidence

Searches surfaced only vendor promotional posts about "credit cooperative society software" and no substantive practitioner discussion; direct Reddit fetches were blocked (403 / shell page). No design conclusion is based on Reddit or X.
